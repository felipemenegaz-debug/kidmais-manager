# Convite, recuperação e cadastro: scrypt fora da transação e limite sem IP (22/10/2026)

Estado: **implementação LOCAL**, sem commit, push, PR, deploy, env ou banco real. Branch `codex/acessos-scrypt-fora-tx-20261022`, base `staging` `f2cd0fc`. Aguarda revisão independente.

**Depende da branch do login** (`codex/login-limite-pool-20261022`, `docs/LOGIN_LIMITE_ORIGEM_POOL_20261022.md`), que ainda não tem commit. Neste clone, o diff dela foi aplicado por cima de `f2cd0fc` e está no **índice** (`git diff --cached`). O trabalho desta tarefa está **fora do índice** (`git diff` mais os arquivos novos). O patch aplicado está em `ambientes-locais/acessos-scrypt-20261022/base-login-pool.diff` (sha256 `a7042283…02eee`), junto com os 4 arquivos novos do login. Esta tarefa usa duas partes do login:

- `chaveDaOrigem` (`lib/http/origem-cliente.ts`);
- `consumirLimite` com `LEAST(janela_iniciada_em, now())`, sem a corrida da CHECK de datas.

Por isso, a branch do login precisa ser integrada antes.

Diretriz de Felipe (22/10/2026): uso legítimo nunca espera nem é bloqueado; a proteção fica em quem erra.

## O que estava errado

O login já tinha sido corrigido. Os três fluxos públicos abaixo ainda tinham os dois defeitos que o login tinha:

| Fluxo | Arquivo | scrypt dentro da transação | Sem IP confiável |
|---|---|---|---|
| Aceitar convite | `lib/acessos/convites.ts` (`aceitarConvite`) | Sim, `conferirSenha` (conta existente) ou `criarHashSenha` (conta nova). Durante o scrypt, ficavam travados o usuário, a empresa, o convite e as linhas de limite da origem e da conta. | Chave única `ORIGEM_NAO_VERIFICADA`, 30 / 900 s para todos. Consultar e aceitar somavam na mesma janela. |
| Redefinir senha | `lib/acessos/recuperacao.ts` (`redefinirSenhaComToken`) | Sim, `criarHashSenha`. Ficavam travados o pedido, o usuário e a linha da origem. | Chave única, 10 / 900 s para todos. |
| Pedido de recuperação | idem (`processarPedidoPublico`) | Não há scrypt. | Chave única, 10 / h para todos. |
| Pedido de cadastro | `lib/cadastro/publico.ts` (`processarPedidoCadastro`) | Sim, `criarHashSenha`. Ficava travada a linha da origem. | Chave única, 10 / h para todos. |
| Confirmar cadastro | idem (`confirmarCadastro`) | Não há scrypt (o hash veio do pedido). | Chave única, 30 / 900 s para todos. |

No Render, o IP é conhecido, e cada IP tem a própria chave. A chave única só aparece fora do Render, ou com uma topologia inesperada (a origem é recusada; ver o doc do login). Nesse caso, a 31ª consulta de convite, a 11ª redefinição ou o 11º cadastro de **qualquer pessoa** recebia 429. E cada scrypt (~128 MiB, N=131072, no máximo 2 em paralelo) segurava uma conexão do pool e as travas. Isso inclui o tempo na fila do semáforo de scrypt.

## Desenho aplicado (o mesmo do login)

### 1. scrypt sem conexão presa

Cada fluxo com scrypt passa a ter três fases:

1. **Prévia**, numa transação curta. Consome os limites e lê o estado, sem travar convite, empresa, usuário nem pedido. Token falso, excesso de tentativas ou dados incompletos encerram aqui e **nunca custam um scrypt** (regra que já existia).
2. **scrypt sem conexão**, com zero transações abertas.
3. **Gravação**, noutra transação curta. Ela trava as linhas na mesma ordem de antes e **revalida** o que pode ter mudado durante o scrypt:

| Fluxo | Revalidação na gravação | Se mudou |
|---|---|---|
| Aceite, conta existente | A conta relida com `FOR UPDATE` tem de ter o mesmo id, estar ativa e ter o **mesmo `senha_hash`** que foi conferido (o critério do login). | Recusa genérica (400), auditada como `CONVITE_ACEITE_RECUSADO`. Nada é gravado. |
| Aceite, conta nova | O e-mail continua sem conta. | 409 `CONFLITO`: "abra o link de novo e confirme com a senha dessa conta". O convite segue pendente. Antes, essa corrida terminava em violação de unicidade (500). |
| Aceite (ambos) | Convite pendente, não expirado, mesma empresa e mesmo e-mail; empresa ativa; vínculo; vaga; `UPDATE … expira_em > clock_timestamp()`. | As mesmas respostas de antes (410, 409). |
| Redefinir | O pedido continua aberto (`FOR UPDATE OF r, u`). | 410 `LINK_INVALIDO`. A senha não muda. |
| Pedido de cadastro | O e-mail continua sem conta. | Vira "conta existente": a pessoa recebe o aviso para entrar. Nenhum pedido pendente é gravado. |

O limite da conta no aceite com conta existente (5 / 900 s, **a mesma chave do login**) passou para a prévia, antes do scrypt. Antes, ele era consumido na mesma transação, também antes do scrypt.

### 2. Sem IP confiável: nunca a chave única

O helper novo `lib/acessos/limite-origem.ts` (`consumirOrigem`) decide a chave do limite:

- **Com IP:** a regra do fluxo, **por IP**, sem mudança nos números. IPv6 é agrupado por /64 (`chaveDaOrigem`), como no login. Para IPv4, a chave é idêntica à anterior, e as janelas em curso continuam valendo.
- **Sem IP, fluxos que recebem um link** (consultar e aceitar convite, redefinir, confirmar cadastro): a **mesma regra, contada pelo próprio link** (o hash do token), na namespace `<fluxo>-sem-origem`. Quem tem o link não divide a janela com ninguém. Adivinhar um token de 32 bytes não é viável, e o scrypt só roda para token válido.
- **Sem IP, fluxos que enviam e-mail para um endereço digitado** (pedido de recuperação e pedido de cadastro): um **teto global alto, 300 por hora** (`TETO_PEDIDOS_SEM_ORIGEM`), só como proteção contra envio em massa. O limite por e-mail (3 / h em cada fluxo) continua valendo. Uma chave global é inevitável aqui: sem IP, nada mais distingue quem pede para 300 endereços diferentes. Esse teto só existe fora do Render ou com a topologia inesperada.
- As chaves sem origem usam uma namespace nova. As linhas antigas da chave única nunca mais são lidas e expiram sozinhas. Não há migration.

| Fluxo | Com IP (inalterado) | Sem IP (antes) | Sem IP (agora) |
|---|---|---|---|
| Consultar / aceitar convite | 30 / 900 s por IP | 30 / 900 s para todos | 30 / 900 s por link |
| Redefinir senha | 10 / 900 s por IP | 10 / 900 s para todos | 10 / 900 s por link |
| Pedido de recuperação | 10 / h por IP + 3 / h por e-mail | 10 / h para todos + e-mail | **300 / h** global + 3 / h por e-mail |
| Pedido de cadastro | 10 / h por IP + 3 / h por e-mail | 10 / h para todos + e-mail | **300 / h** global + 3 / h por e-mail |
| Confirmar cadastro | 30 / 900 s por IP | 30 / 900 s para todos | 30 / 900 s por link |

### 3. `lib/cadastro/publico.ts`, revisado

- `processarPedidoCadastro`: tinha o scrypt dentro da transação. Agora segue as três fases. O e-mail de conta existente sai sem nenhum scrypt, como antes, porque a prévia detecta a conta. Isso não muda o que a resposta revela: ela sai antes do processamento (`after`).
- `confirmarCadastro`: não tem scrypt, só a chave sem IP, agora por link.
- `cadastrarEmpresa`: não tem scrypt nem origem. O limite é por usuário. Sem mudança.

## O que NÃO mudou (de propósito)

- Os números por IP dos quatro fluxos.
- O custo do scrypt e o semáforo de 2.
- As mensagens e os códigos de resposta, com uma exceção: a nova resposta 409 da corrida "conta criada durante o aceite", que antes era 500.
- A ordem das travas na gravação: usuário → empresa → convite → vínculo.
- O comportamento do pedido de recuperação com conta, sem conta, recente ou acima do limite.

## Pendências e decisões para Felipe (fora deste escopo)

1. **Convites com IP, 30 / 900 s, consulta e aceite na mesma janela.** Uma empresa que aceite convites em grupo, do mesmo escritório (mesmo NAT), esgota a janela com ~15 pessoas em 15 minutos: abrir o link e aceitar consomem 2 tentativas por pessoa. Pela diretriz, vale considerar contar só falhas ou subir o teto, como no login. **Não alterado**: muda números de produto.
2. **`lib/acessos/senha-propria.ts` (troca da própria senha, autenticada)** ainda roda dois scrypts dentro da transação, com a sessão e o usuário travados. Esse fluxo não tem chave global: o limite é por usuário. O volume é baixo, mas cada troca segura uma conexão por ~2 scrypts. O mesmo desenho se aplica.
3. `lib/assinatura/webhook-asaas.ts` e `lib/http/limite-publico.ts` (em memória) ainda usam `ORIGEM_NAO_VERIFICADA` sem IP. Ver a tabela "Outros usos" do doc do login. Não há scrypt nesses fluxos.

## Validação local (22/10/2026)

Todos os comandos rodaram com `env -u KIDMAIS_HOMOLOGACAO_DATABASE_URL -u DATABASE_URL`. As evidências estão em `ambientes-locais/acessos-scrypt-20261022/`.

### Unitários

`lib/acessos/scrypt-fora-transacao.test.ts` (novo, 8 testes, banco dublado) cobre:

- a escolha da chave de origem: por IP, IPv6 /64, por link ou teto global; e nenhum `ORIGEM_NAO_VERIFICADA` nos três arquivos;
- 0 transações abertas no scrypt do aceite (conta nova e conta existente), da redefinição e do pedido de cadastro;
- as travas só na gravação;
- as corridas: senha trocada, conta desativada ou removida, conta criada, token usado;
- acima do limite: nenhum scrypt e nenhuma leitura.

`lib/acessos/convites-empresa.test.ts`: 2 testes ajustados ao desenho novo.

- Na expiração ao concluir, a prévia confirma (1 commit) e só a gravação desfaz.
- O convite que muda durante o scrypt é recusado na gravação, depois de 1 scrypt (antes eram 0), e sem nenhuma gravação.

Resultado: `lib/acessos/*.test.ts` + cadastro + http + autenticação, **168/168**.

### PostgreSQL descartável

Suíte nova `lib/acessos/acessos-scrypt.postgres.test.ts`, registrada em `scripts/regressao-v1-selecao.cjs` com o modelo `079`.

- Cluster próprio em 127.0.0.1:55917, `kidmais_descartavel`, com a identidade provada. Ele foi encerrado e o diretório **removido** ao final.
- O pool é **real**: 10 conexões, espera de 10 s.

**8/8, em 2 rodadas seguidas** (`execucao-2.log`, `execucao-3.log`):

1. 20 aceites simultâneos (10 contas novas e 10 existentes), da mesma empresa e do mesmo IP → 20 OK. A prova direta usa AsyncLocalStorage: **0 transações abertas no scrypt nos 20**.
2. Senha trocada **por outra conexão durante o scrypt**, com `statement_timeout` de 5 s: a troca passa, porque nada está travado. O aceite é recusado e nada é gravado. Com a senha nova, o aceite passa.
3. O e-mail ganha conta durante o scrypt do aceite de conta nova → 409. O convite segue pendente e há uma única identidade.
4. 10 redefinições simultâneas → 0 transações no scrypt. Um token invalidado durante o scrypt → 410, e a senha fica intacta.
5. 5 pedidos de cadastro → 0 transações no scrypt. Uma conta criada durante o scrypt → aviso de conta existente, e nenhum pedido pendente é gravado.
6. Sem IP:
   - 35 links de convite consultados → 35 OK;
   - o mesmo link 30 vezes → 29 OK e 1 429 (a janela é do link);
   - 12 redefinições, 12 pedidos de recuperação e 12 cadastros → todos OK;
   - nenhuma linha da antiga chave única.
7. Sem IP, no teto global (300) → o pedido de cadastro e o de recuperação param, sem scrypt e sem envio. Com IP, o pedido segue.
8. Com IP:
   - a 31ª consulta do mesmo /64 → 429, com a linha em 30 e bloqueada;
   - outro IP segue entrando.

**Controle positivo:** a mesma suíte, com os três arquivos da base (`staging`), falha nos 8 testes (`controle-base.log`):

- 1 transação aberta no scrypt;
- `57014` (statement timeout), porque a base mantém o usuário travado durante o scrypt;
- `23505` (500) na corrida de conta nova;
- `{ OK: 30, 429: 5 }` sem IP;
- IPv6 sem agrupar.

**Regressão pertinente na árvore final** (`regressao-pertinente.log`): `PASS` nos 5 arquivos/estados.

| Suíte | Modelo | Resultado |
|---|---|---|
| esta suíte | 079 | 8/8 |
| `login-origem` | atual | 7/7 |
| `login-origem` | 063 | 7/7 |
| `cadastro-069` | — | 14/14 |
| `painel-063` | — | 34/34 (convites, recuperação e senhas pelo painel) |

### Regressão estática e outros checks

`npm run check:v1:static`: **PASS** (3286/3286 + 103/103, lint, TypeScript e build; `check-v1-static.log`). O único aviso de lint é preexistente, em `lib/inteligencia/skills/catalogo.ts`. Antes, os SVGs do acervo foram regravados sem CRLF, como manda o doc do login.

`npx tsc --noEmit` e o ESLint dos arquivos tocados também passaram, e `git diff --check` está limpo.

## Riscos e rollback

- **Duas transações em vez de uma.** Entre a prévia e a gravação, o estado pode mudar. Toda decisão que vale é tomada de novo na gravação, com as travas, e a suíte PG prova as corridas com outra conexão agindo no meio do scrypt. O custo extra é uma ida ao banco a mais por aceite, redefinição ou cadastro.
- **Conta existente com senha errada:** a auditoria de recusa agora fica na transação de gravação (antes, na única transação). O conteúdo é o mesmo.
- **Limite por link sem IP:** um link válido nas mãos de terceiros não ganha nada além do que já tinha. O scrypt continua limitado a 10 ou 30 tentativas por link a cada 15 min.
- **Rollback:** reverter o commit. Não há migration. As linhas novas (`*-sem-origem`) expiram sozinhas.
