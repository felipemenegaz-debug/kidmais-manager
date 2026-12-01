# Troca de empresa do painel — plano do PR próprio, revisão 7 (08/11/2026)

**Estado: PROPOSTA r7.** Nada implementado. r1–r6 foram **REPROVADAS** pelo Astra; o parecer r6 apontou 6 P2 e 3 P3, sem
P1. A r7 mantém:

- a **rotação de token da base** na troca e na reautenticação;
- a sucessora presa à **tentativa** (ID + tipo);
- a barreira de cookie no **servidor**: uma tentativa sem sucesso comprovado é encerrada, e a sucessora dela fica morta
  mesmo que o cookie chegue depois.

A r7 muda **quem autoriza o encerramento**. Na r6 eram o token e o CSRF do navegador, que podem ter sido substituídos
por outra sessão (P2-1) ou ter vencido com a origem (P2-2). Agora é um **segredo da tentativa**, guardado só na aba: o
POST leva o hash, e o encerramento leva o segredo. O encerramento passa a funcionar sem cookie, sem CSRF e depois do
prazo da origem.

Com isso, a cerca por `contexto_versao` e a ação `conferir-contexto` deixam de ser necessárias e saem do plano. O
registro da tentativa faz o papel da cerca: uma tentativa encerrada nunca mais efetiva, porque o mesmo `tentativa_id`
não pode ser gravado duas vezes. A migration 119 deixa de alterar `sessoes_administrativas` e cria uma tabela nova.

Sem push, deploy, banco real, migration aplicada ou cluster.

- Clone: `kidmais-manager-troca-empresa-20261108`, branch `codex/troca-empresa-20261108`, sem commit.
- Base: `origin/staging` em `9691392c`.
- Ponto de partida: `ambientes-locais/troca-empresa-separada-20261108/troca-completa-r9-sobre-308dba9b.patch`. Ele não
  aplica sobre `9691392c` por causa do #352; o rebase é manual (E0).
- Requisitos: os sete pareceres do PR MCP e os pareceres r1–r6 deste plano (vault, nota "Troca de empresa PR proprio
  plano 20261108").

## 0. Resposta ao parecer r6

| Achado r6 | Onde fecha na r7 |
| --- | --- |
| P1 (não confirmado) — D-TE-9 deve explicitar o estado devolvido e exigir linhagem antes de revogar | §4.1.4 e D-TE-9: o encerramento não aceita mais token revogado. Ele exige o segredo da tentativa e revoga só a `sucessora_id` gravada naquela linha, na mesma transação que a criou. O estado devolvido (`ENCERRADA`, `NAO_HAVIA`, `JA_SUBSTITUIDA`) só chega a quem tem o segredo, e isso está escrito em D-TE-9. |
| P2-1 outra sessão no navegador impede o encerramento | §4.1.4: o encerramento autentica pelo segredo, não pelo cookie. Com o cookie de B instalado, a aba encerra A do mesmo jeito. C3/C6/R2d/R5b esperam esse comportamento, e S10 prova que o cookie não interfere. |
| P2-2 renovação sobrevive ao prazo da barreira; saída aos 8 s | §4.1.4: não há prazo da origem no encerramento. Vale enquanto existir a linha da tentativa, que não é expurgada neste PR. Na saída, aos 8 s a página navega com `NAO_CONFIRMADA`, a pendência fica na aba e o login a resolve antes de mostrar o formulário (§4.2.5). R4 e R12 cobrem a fronteira (commit pouco antes de `expira_em` da origem). |
| P2-3 cerca com validade antiga | A cerca saiu do plano. Na troca e na fase 3, a validade é **reavaliada num comando novo depois de obter as travas** (§4.1.2). S5 tem barreira durante a espera pela trava, com expiração nesse intervalo. |
| P2-4 fila não cobre a confirmação nem todos os donos da marca | §4.2.3: uma **fila de rotação** por aba para troca, renovação e senha própria (`PerfilSenha`). A marca passa a ter dono (`handle`). Falha ou divergência na confirmação do 2xx volta à resolução da tentativa, sem descartar a página. Só o `handle` dono libera o POST de negócio. |
| P2-5 reconciliação do cadastro perde o ramo `propria`; identidade no GET | §4.2.4: a reconciliação é um POST com `{ chave, documentoHash }` que cobre os dois ramos da base (`repetido` por chave e `propria` por documento). Ele leva `x-kidmais-sessao` da sessão esperada; a guarda devolve 409 se o cookie mudou. |
| P2-6 buffer do guardião sem "fechar" e anotação vencida | §4.5: o buffer tem três estados (`intocado`, `pedido(d)`, `fechado`). Um pedido aberto antes da condução entra no buffer. A anotação do roteador guarda a entrada, é apagada por qualquer travessia que a base pare, e só é entregue se a entrada atual for a anotada. Mesma página sem pedido não anota. |
| P3 travas | §4.1.6: a fase 3 trava **usuário → sessão**, e a reserva da origem é acertada fora da transação, como hoje. S12 cruza o encerramento com renovação, logout, senha própria e suspensão real (063). |
| P3 prova de navegador | §7: controle sem encerramento que demonstra a aplicação tardia do cabeçalho (build de teste sem aborto); R2c com gancho de PG que segura o commit; BFCache com sessão diferente na mesma empresa. |
| P3 migration e mutantes | §4.1.1: o ramo idempotente valida a definição antes de voltar; S11 cobre tabela incompatível. Novos mutantes: barreira tardia, tipo com ID igual, sessão com empresa igual. |

## 1. Base relevante

- **Validade da sessão:** `consultarSessao` (`lib/autenticacao/service.ts:25–45`), com `FOR UPDATE OF u,s` quando trava.
- **Troca:** `selecionarEmpresaAtiva` (`lib/autenticacao/empresa-ativa.ts:7–31`).
- **Renovação:** `loginAdmin(..., oldToken)` (`service.ts:163–225`). A fase 3 trava o usuário só se a senha bateu e
  recusa antes de conferir `oldToken`.
- **Senha própria:** `trocarPropriaSenha` (`lib/acessos/senha-propria.ts:64–80`) trava sessão (u,s) e depois usuário. O
  cliente (`components/admin/PerfilSenha.tsx:34–47`) usa `iniciarRenovacaoDeSessao`/`confirmarRenovacao`.
- **Marca global:** `renovacaoEmCurso` (`lib/http/contexto-empresa-cliente.ts:41–65`). `concluirRenovacaoDeSessao`
  descarta a página em qualquer divergência.
- **Cadastro:** idempotente por `(usuario_id, chave)`. Com outra chave e o mesmo documento, devolve a empresa pelo ramo
  `propria`, sem gravar a chave nova (`lib/cadastro/publico.ts:300–316`).
- **Guardião:** `components/admin/marketing/protecao-saida.ts:220–360`, mais `mostrarEntradaAtual` (`:350–356`).
- **Guarda:** `exigirApiAdminCrmDisponivel` (`lib/http/admin-crm-api.ts:32–50`). O CSRF de dupla submissão da rota vem
  antes da guarda (`route.ts:82–85`).

## 2. Contrato do protocolo

**Tabela nova** `tentativas_sessao` (migration 119):

| Coluna | Uso |
| --- | --- |
| `tentativa_id uuid PRIMARY KEY` | Gerado pela aba. |
| `tipo text NOT NULL` | `TROCA` ou `RENOVACAO`. |
| `origem_id uuid NOT NULL` | Sessão de origem. |
| `segredo_hash text NOT NULL` | SHA-256, em base64url, do segredo da aba. |
| `estado text NOT NULL` | `EFETIVADA` ou `ENCERRADA`. |
| `sucessora_id uuid NULL UNIQUE` | Sessão criada pela tentativa. |
| `criado_em timestamptz NOT NULL DEFAULT clock_timestamp()` | |
| `encerrado_em timestamptz NULL` | |

**Segredo.** A aba gera 32 bytes aleatórios (`crypto.getRandomValues`) por tentativa e os guarda em `sessionStorage`
junto com a tentativa. O POST leva só o hash; o segredo só sai no encerramento. O servidor nunca guarda o segredo.

**Troca:** `selecionar-empresa { empresaId, sessaoId, tentativaId, segredoHash }`.

- Na transação da base, depois das travas e da revalidação: `INSERT … ON CONFLICT (tentativa_id) DO NOTHING RETURNING`.
- Sem linha devolvida (a tentativa já existe, encerrada ou repetida) → 409 `TENTATIVA_ENCERRADA`, sem efeito.
- Sessão do cookie ≠ `sessaoId` → 409 `CONTEXTO_MUDOU`, sem efeito.
- Senão segue a base, grava `sucessora_id` e responde 2xx `{ csrf, sessaoId, tentativaId }`.

**Renovação:** `reautenticar { senha, sessaoId, tentativaId, segredoHash }`, com o mesmo registro e tipo `RENOVACAO`. O
2xx mantém `renovacao { anterior, atual }`.

**Encerramento:** `encerrar-tentativa { tentativaId, tipo, origemId, segredo }` (§4.1.4).

**GET da sessão.** Devolve também a `tentativa { id, tipo, origemId }` cuja `sucessora_id` é a sessão do cookie, ou
`null`.

## 3. Decisões a pedir a Felipe

| ID | Pergunta | Recomendação |
| --- | --- | --- |
| **D-TE-0** | Quando a troca ou a renovação efetiva no servidor e a aba não consegue comprovar que recebeu a sessão nova, a sessão nova daquela tentativa é **encerrada** e a pessoa vai ao login, com o aviso "A troca de empresa pode ter sido concluída, mas não foi confirmada. Entre de novo." Não há recuperação. Se o cookie novo chegou e foi comprovado pelo ID e pelo tipo da tentativa, a aba segue sem login. | Aceitar. |
| **D-TE-9** | O encerramento é autorizado pelo **segredo da tentativa** guardado na aba. Quem tem o segredo pode: (a) impedir que aquela tentativa efetive; (b) revogar a sessão criada por ela; (c) saber se ela tinha efetivado, se já foi substituída ou se nunca existiu. O segredo não dá acesso a dados nem cria sessão. Para obtê-lo, é preciso ler o `sessionStorage` da aba, o que já equivale a controlar a página. Aceita? | Aceitar. |
| D-TE-1 | Autoriza mudar `route.ts`, `empresa-ativa.ts`, `service.ts` (precedência e ordem de travas da fase 3, revalidação, registro), `admin-crm-api.ts` (código do 401), a rota de cadastro (conferência) e `PerfilSenha` (fila de rotação)? | Sim. |
| D-TE-2 | Autoriza a migration aditiva **119** (só `CREATE TABLE`; reconferir o número em todos os clones antes de congelar), testada só em PG descartável? O rollback é só de código, e a tabela fica. Aplicar em staging é outra autorização. | Sim. |
| D-TE-5 | Seletor de empresa no consentimento MCP, voltando ao mesmo pedido? | Sim. |
| D-TE-6 | "Permitir" em voo quando a troca começa: não segue ao assistente; aviso de resultado incerto. | Aceitar. |
| D-TE-7 | O cadastro usa o protocolo, com "cadastro em curso" e "empresa criada"? | Sim. |
| D-TE-8 | Cluster PG descartável próprio e prova local com `next start` atrás de um proxy que retém pedido, cabeçalhos ou corpo, mais um build de teste com ganchos (sem aborto; commit retido)? | Sim. |

## 4. Escopo

### 4.1 Servidor (depende de D-TE-0/1/2/9)

#### 4.1.1 Migration 119

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SELECT pg_advisory_xact_lock(hashtext('migration-119'));
DO $$ BEGIN
  IF to_regclass('public.tentativas_sessao') IS NOT NULL THEN
    -- Ramo idempotente: confere a definição inteira (colunas, tipos, nulidade, padrões, PK, UNIQUE, CHECKs) contra o
    -- catálogo antes de voltar; qualquer diferença falha.
    PERFORM conferir_definicao_119();   -- função temporária definida no mesmo arquivo e removida no fim
    RETURN;
  END IF;
  CREATE TABLE tentativas_sessao (
    tentativa_id uuid PRIMARY KEY,
    tipo text NOT NULL CHECK (tipo IN ('TROCA','RENOVACAO')),
    origem_id uuid NOT NULL,
    segredo_hash text NOT NULL CHECK (segredo_hash ~ '^[A-Za-z0-9_-]{43}$'),
    estado text NOT NULL CHECK (estado IN ('EFETIVADA','ENCERRADA')),
    sucessora_id uuid NULL UNIQUE,
    criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
    encerrado_em timestamptz NULL
  );
  -- Sem CHECK ligando estado e sucessora_id: a linha EFETIVADA nasce antes da sucessora, na mesma transação, e o
  -- teste S1 confere que nenhuma linha EFETIVADA comitada fica sem sucessora_id.
END $$;
COMMIT;
```

- **Sem trava na tabela quente.** Não toca `sessoes_administrativas`, então não há trava exclusiva sobre ela nem
  reescrita.
- **Sem chaves estrangeiras.** A linha é escrita pelo servidor na mesma transação que cria a sessão. A tabela não é
  usada como prova de autorização sozinha: o encerramento só revoga.
- **Exportação.** O inventário (`lib/exportacao/exportacao.test.ts:79`) ganha `tentativas_sessao` entre as tabelas
  excluídas, como `sessoes_administrativas`.
- **Expurgo.** Não há neste PR (§9). A linha é pequena e fica.
- **Rollback.** Só de código; a tabela fica. Reaplicar é o ramo idempotente.

#### 4.1.2 Troca e renovação

**Revalidação depois das travas.** Na troca e na renovação, logo depois de obter as travas, um comando novo reavalia
`VALIDADE_SESSAO_SQL`. O texto é único, extraído de `consultarSessao`, e o comando lê a linha travada com relógio e
snapshot novos:

```sql
SELECT (<VALIDADE_SESSAO_SQL>) AS valida FROM sessoes_administrativas s JOIN usuarios_administrativos u ON u.id = s.usuario_id WHERE s.id = $1
```

Assim, uma expiração ou revogação ocorrida durante a espera pela trava é vista. `valida = false` → `SESSAO_INVALIDA`.

**Troca** (`selecionarEmpresaAtiva`):

1. `consultarSessao(token, tx, true)`, como na base;
2. revalidação;
3. `id ≠ sessaoId` → 409 `CONTEXTO_MUDOU`;
4. registro da tentativa (`INSERT … ON CONFLICT DO NOTHING`); sem linha → 409 `TENTATIVA_ENCERRADA`;
5. `provarTenant`, revogação e criação da sucessora, como na base;
6. `UPDATE tentativas_sessao SET sucessora_id = …`.

**Renovação** (`loginAdmin` com `oldToken`). Há uma pré-checagem sem trava antes da fase 1 (sessão do cookie =
`sessaoId`; tentativa ainda inexistente); divergência → 409 sem consumir limite. A fase 3, na ordem **usuário →
sessão**:

1. trava o usuário dono da sessão (`SELECT … FROM usuarios_administrativos WHERE id = (SELECT usuario_id FROM
   sessoes_administrativas WHERE token_hash = $1) FOR UPDATE`), seja qual for o resultado da senha;
2. `consultarSessao(oldToken, tx, true)`, que só volta a pegar a trava do usuário que a transação já tem;
3. revalidação → inválida: `SESSAO_INVALIDA`;
4. `id ≠ sessaoId` ou usuário diferente → `SESSAO_INVALIDA`;
5. registro da tentativa; sem linha → 409 `TENTATIVA_ENCERRADA`;
6. só então a senha: `!valid`, conta inativa ou hash mudado → `SENHA_INCORRETA`. A transação desfaz o registro da
   tentativa, então a aba pode reusar o ID.
7. sucesso: rotação da base, `sucessora_id`, `limparLimite`.

A reserva da origem continua sendo acertada **fora** da transação, como hoje.

| Desfecho | Auditoria | Reserva da origem | Identificador |
| --- | --- | --- | --- |
| 409 na pré-checagem | — | não reservada | não consumido |
| `SESSAO_INVALIDA` (fase 3) | `ADMIN_REAUTENTICACAO_SESSAO_INVALIDA` | devolvida | consumido (corrida, declarada) |
| 409 `CONTEXTO_MUDOU`/`TENTATIVA_ENCERRADA` (fase 3) | `ADMIN_REAUTENTICACAO_RECUSADA_CONTEXTO` | devolvida | consumido (corrida, declarada) |
| `SENHA_INCORRETA` | `ADMIN_LOGIN_RECUSADO` | falha confirmada | consumido |
| sucesso | `ADMIN_REAUTENTICACAO` | devolvida | limpo |
| 429 | — | — | — (`Retry-After`) |

#### 4.1.3 GET da sessão

Junto com a sessão, lê `tentativas_sessao WHERE sucessora_id = s.id` (índice único) e devolve `tentativa { id, tipo,
origemId }` ou `null`. Não muda nada.

#### 4.1.4 Encerramento

`encerrar-tentativa { tentativaId, tipo, origemId, segredo }`.

- **Autorização:** `verificarOrigem` (cabeçalho `Origin`), sem cookie, sem CSRF e sem a guarda. A ação não usa
  autoridade do ambiente; quem autoriza é o segredo.
- **Transação:**
  1. `INSERT INTO tentativas_sessao (tentativa_id, tipo, origem_id, segredo_hash, estado, encerrado_em) VALUES (…,
     'ENCERRADA', clock_timestamp()) ON CONFLICT (tentativa_id) DO NOTHING RETURNING`.
     - Inserida → **`NAO_HAVIA`**: a tentativa nunca efetivou e, a partir daqui, não efetiva mais.
     - Se uma troca da mesma tentativa ainda não comitou, o `INSERT` espera e depois cai no passo 2.
  2. Senão: `SELECT … FOR UPDATE` da linha. `segredo_hash`, `tipo` ou `origem_id` diferentes → 404 genérico, sem
     efeito. A resposta é igual à de "não existe", para quem não tem o segredo.
  3. `estado = 'ENCERRADA'` → devolve o resultado gravado (idempotente).
  4. `estado = 'EFETIVADA'`:
     - trava a `sucessora_id`;
     - se a sucessora não foi revogada, revoga (auditoria `ADMIN_TENTATIVA_ENCERRADA`) → **`ENCERRADA`**;
     - se já foi revogada por uma rotação dela mesma (existe uma tentativa cujo `origem_id` é a sucessora) →
       **`JA_SUBSTITUIDA`**: o cookie chegou e alguma aba já seguiu a partir dele;
     - se já foi revogada por outra causa → `ENCERRADA`.
     - Grava `estado = 'ENCERRADA'`, `encerrado_em` e o resultado.
- **Sem prazo da origem.** Vale enquanto existir a linha. Revogar uma sessão expirada não tem efeito, mas a resposta
  continua correta.
- **Limite:** o encerramento só revoga ou registra. Nunca cria sessão, nunca devolve credencial, nunca lê dados.
- **Força bruta.** O segredo tem 256 bits. A rota aceita no máximo 20 encerramentos por minuto por IP, só para conter
  carga.

Depois de `NAO_HAVIA`, `ENCERRADA` ou `JA_SUBSTITUIDA`, o servidor garante que não existe sessão válida criada por
aquela tentativa e ainda não usada.

#### 4.1.5 Corte do protocolo, rollout e rollback

- **Tabela presente:** troca ou renovação sem `tentativaId`/`segredoHash` → 409 `ATUALIZE_A_PAGINA`.
- **Sem a tabela:** troca, renovação e encerramento → 409 `PROTOCOLO_INDISPONIVEL`; o seletor fica indisponível.
- **Ordem:** migration → deploy.
- **Janela residual, declarada:** um POST legado retido pode chegar a uma instância antiga durante o deploy, efetivar e
  entregar o cookie, sem registro de tentativa.
  - A aba nova não reconhece essa sucessora, e o encerramento responde `NAO_HAVIA`.
  - Nessa janela, a barreira de cookie e a garantia de liberação não valem. O resultado é contexto mudado (a rede
    `x-kidmais-sessao` devolve 409), nunca dados cruzados.
- **Clientes antigos com o build novo:** o shell antigo mostra o erro do 409, e a renovação antiga devolve falha ao
  consumidor (C7). A recarga automática fica só no cliente novo.
- **Rollback:** redeploy do build anterior, com a tabela mantida.

#### 4.1.6 Travas

- **Troca:** u,s da origem (base) → linha da tentativa (`INSERT`) → empresa (`provarTenant`, base) → sucessora (criada
  na própria transação).
- **Renovação:** usuário → sessão → linha da tentativa → sucessora.
- **Encerramento:** linha da tentativa → sucessora. Não trava a origem nem o usuário.

Ninguém trava uma linha de tentativa depois de travar uma sessão já existente que não seja a própria origem. A sucessora
só é visível depois do commit da tentativa, então não há ciclo. S12 cruza o encerramento com troca, renovação, logout,
senha própria e a suspensão real que dispara a 063. O ciclo da base entre troca e suspensão continua no §9, separado
deste resultado.

### 4.2 Cliente

#### 4.2.1 Transporte e barreira

- **Transporte próprio** (`lib/http/protocolo-contexto.ts`): `AbortController`, sem `x-kidmais-sessao`, sem as esperas
  do `adminFetch`. Ao vencer o prazo da tela (6 s; 10 s na renovação), aborta. O aborto não é barreira: só encerra a
  espera.
- **GET primeiro.** Toda decisão começa por uma leitura da sessão.
- **Sucesso comprovado** só quando a `tentativa` do cookie atual tem o mesmo **ID**, o mesmo **tipo** e a mesma
  **origem** da aba.
- **Sem sucesso comprovado,** a tentativa termina com `encerrar-tentativa` antes de liberar, ir ao login ou sair. O
  encerramento funciona com qualquer cookie, ou sem cookie.
- **Encerramento sem resposta, 5xx ou 429:** a tentativa fica pendente, com bloqueio, "Conferir de novo" e Sair (§4.2.5).

#### 4.2.2 Troca: decisão

A tentativa `{ tentativaId, segredo, sessaoId, empresaOrigem, alvo, destino, inicio }` é gravada em `sessionStorage`
antes do POST e removida só em desfecho terminal, por comparar-e-apagar do `tentativaId`.

**Resposta do POST:**

| Resposta | Ação |
| --- | --- |
| 2xx | GET: cookie desta tentativa → destino. Senão → encerramento. |
| 409 `CONTEXTO_MUDOU` | Terminal sem efeito (a tentativa não foi registrada). GET: mesma sessão e empresa = origem → libera com aviso neutro; outra → encerramento (para registrar a tentativa como encerrada) e contexto mudado. |
| 409 `TENTATIVA_ENCERRADA` | Terminal sem efeito. GET decide, como no 409 `CONTEXTO_MUDOU`. |
| 409 `ATUALIZE_A_PAGINA`/`PROTOCOLO_INDISPONIVEL`, 400 | Terminal sem efeito; recarga ou seletor indisponível. |
| Qualquer outra (401, 403, 409 da guarda, 429, 5xx, rede, prazo, corpo inválido) | GET → cookie desta tentativa → destino; senão → encerramento. |

**Resposta do encerramento:**

| Resposta | Cookie (GET) | Ação |
| --- | --- | --- |
| `NAO_HAVIA` | origem válida | Terminal: libera a tela intacta. |
| `NAO_HAVIA` | outra sessão válida | Terminal: aviso "Outra sessão está ativa neste navegador" e regra de contexto mudado. |
| `NAO_HAVIA` | `usuarioId: null` | Terminal: "Sua sessão terminou. Entre novamente." |
| `ENCERRADA` | qualquer | Terminal: login com o aviso de D-TE-0. Se o GET mostra outra sessão válida, o aviso é "A troca não foi confirmada; outra sessão está ativa neste navegador", e vale a regra de contexto mudado. |
| `JA_SUBSTITUIDA` | qualquer | Terminal: o cookie da troca chegou e outra aba já seguiu a partir dele. Contexto mudado. |
| 404 | — | Impossível com o segredo certo: tratado como corpo inválido (bloqueio) e registrado. |
| 5xx, rede, 429 | — | Bloqueio, com o prazo de `Retry-After`. |

**Recarga:** com tentativa na aba, o shell resolve pela tabela antes de liberar.

#### 4.2.3 Fila de rotação e renovação

**Fila de rotação por aba** (`lib/http/fila-rotacao.ts`). Troca, renovação e senha própria entram na mesma fila; só uma
roda por vez. Cada execução recebe um **`handle`**. A marca `renovacaoEmCurso` passa a guardar o `handle`:

- `iniciarRenovacaoDeSessao(handle)`;
- `cancelarRenovacaoDeSessao(handle)` e `concluirRenovacaoDeSessao(handle, …)` só agem se o `handle` for o dono.

`PerfilSenha` passa a chamar `executarNaFila('senha-propria', …)`. O fluxo dele não ganha registro de tentativa (fora
do escopo), mas deixa de mexer na marca de outra execução.

**Renovação** (`reautenticarSessao`):

- **Pendência.** `renovacaoPendente { tentativaId, segredo, consumidorId, sessaoId, inicio }` é gravada em
  `sessionStorage` antes do POST. `consumidorId` é gerado por chamada.
- **2xx.**
  1. GET.
  2. Cookie com a tentativa desta chamada → `concluirRenovacaoDeSessao(handle, …)` → `{ ok: true }`.
  3. GET com falha ou divergente → **não** descarta a página: vai à resolução (novo GET; senão encerramento), como no
     caso da resposta perdida.
- **Perdida ou ambígua.** GET: cookie desta tentativa → concluir → `{ ok: true }`. Senão, encerramento:
  - `NAO_HAVIA` com origem válida → `{ ok: false }` "Não confirmada; confirme a senha de novo.";
  - `ENCERRADA` → login com o aviso;
  - `JA_SUBSTITUIDA` → contexto mudado;
  - bloqueio → `{ ok: false }` "Não foi possível confirmar agora", e a pendência continua.
- **401 e 409.**
  - `SENHA_INCORRETA` → senha incorreta;
  - `SESSAO_INVALIDA` → GET + encerramento;
  - 409 → `{ ok: false }` "A sessão mudou; confirme a senha de novo.";
  - 429 → `{ ok: false, aguardarSegundos }`.
- **Pendência sem execução em memória** (recarga, ou chamada nova depois de um `{ ok: false }`). Antes do próprio POST,
  a chamada resolve a pendência: cookie daquela tentativa → `reconciliarRenovacao(pendencia)`, que registra a sucessora
  como sessão da página quando o contexto é a origem. Para o consumidor atual, o resultado é `{ ok: false, motivo:
  'RECONCILIADA' }`. Senão, encerramento. Na carga, o shell faz o mesmo sem consumidor.
- **Só o `handle` dono devolve `{ ok: true }`.** A ação de negócio de outro consumidor nunca é liberada.
- **Prazo do limite.** `ResultadoReautenticacao.aguardarSegundos`; o adaptador do desenvolvedor devolve `{ erro,
  aguardarSegundos } | null`.

#### 4.2.4 Cadastro

- **Antes do POST de criação:** `cadastroEmCurso { chave, documentoHash, usuarioId, sessaoId }` em `sessionStorage`.
  `documentoHash` é SHA-256 do documento normalizado; o documento não é guardado.
- **Conferência:** `POST /api/cadastro/empresa/conferir { chave, documentoHash }`, pela guarda, com `x-kidmais-sessao`
  = `sessaoId` esperado. Cookie de outra sessão → 409 da guarda. O servidor aplica os **dois ramos** da base para o
  usuário da sessão: `repetido` por `chave` e `propria` por documento (comparando o SHA-256 de `c.documento`), com as
  mesmas condições de vínculo ativo. Devolve `{ empresaId }` ou `{ empresaId: null }`. Nada vai em URL.
- **Carga com `cadastroEmCurso`:**
  - GET da sessão; `usuarioId` diferente → descarta com aviso, sem adotar;
  - mesma conta e sessão diferente (renovação legítima) → atualiza o `sessaoId` esperado e segue;
  - conferência: empresa → `empresa-criada`; `null` → formulário com a **mesma chave**; 409 → GET de novo (uma vez) e
    nova decisão; falha → "Não foi possível conferir o cadastro" com "Conferir de novo".
- **Envio preso à sessão:** depois da reautenticação, o GET precisa mostrar `sessaoId = renovacao.atual` e o mesmo
  usuário. O POST de criação leva `x-kidmais-sessao`.
- **Depois da criação:** `empresaCriada` gravado antes de qualquer `await`; seleção pelo protocolo; estados `aberta |
  nao-aberta | login | pendente`; nunca volta ao formulário.
- **Limpeza:** em `aberta`, outra conta ou login com aviso.

#### 4.2.5 Saída

`sair.ts` não espera a troca. Com tentativa de troca ou de renovação pendente:

1. aborta;
2. encerramento com o segredo (independe do cookie);
3. GET;
4. logout da sessão válida, se houver;
5. 401/403/409 do logout → no máximo uma nova leitura e nova decisão.

Classificação:

- `CONFIRMADA`: encerramento terminal e nenhuma sessão válida no final;
- **aos 8 s** sem esse estado: `NAO_CONFIRMADA`. A página navega ao login **com a pendência preservada** na aba.

**Login como resolvedor.** A página de login, ao carregar com tentativa ou renovação pendente na aba, executa o
encerramento e o logout antes de mostrar o formulário. Se o encerramento continuar indisponível, mostra "Não foi
possível confirmar o encerramento da sessão anterior" com "Tentar de novo" e mantém o formulário acessível, repetindo o
encerramento em segundo plano até a resposta. Um login novo nessa situação não é bloqueado.

### 4.3 Portão único de navegação

Sem mudança desde a r4: marca obrigatória, precedência saída > endereço final > condução > consumidores, inventário (38
arquivos + `location.hash` + `Link`), teste estático e página condenada.

### 4.4 Modais nativos

Sem mudança desde a r4: 7 modais com dono, vetos antes de fechar, `fecharPelaTroca`, Importação e teste estático. O
diálogo do pedido de saída do editor é fechado visualmente no início da condução, mas o pedido continua **no buffer**
(§4.5).

### 4.5 Guardião durante a condução

O guardião roda inteiro durante a condução. Só duas saídas mudam.

**1. Buffer de `aoTentarSair`**, com três estados:

- `intocado`;
- `pedido(d)`;
- `fechado` (recebeu `null`).

Regras do buffer:

- **Início.** Se havia pedido aberto no início da condução, o buffer começa em `pedido(atual)`.
- **`temPedido()`** responde verdadeiro quando o pedido real está aberto **ou** o buffer está em `pedido(d)`.
- **Cada chamada** substitui o estado do buffer.
- **Entrega, ao liberar:**
  - `intocado` → nada;
  - `pedido(d)` → `aoTentarSair(d)`, que reabre o diálogo;
  - `fechado` → `aoTentarSair(null)`, que fecha um pedido que existia.

**2. Anotação do roteador.** O `popstate` que a base entregaria ao roteador (sem proteção, proteção liberada, proteção
sem índice) é parado. A anotação guarda a entrada: a `key` com a Navigation API, ou o índice e a URL sem ela.

- **Atualização.** Toda travessia substitui a anotação. Uma travessia que a base **para** (retorno corretivo, mesma
  página sem pedido, volta à entrada protegida) **apaga** a anotação, sem criar outra.
- **Entrega, ao liberar.** Se o buffer está `intocado` e existe anotação, `mostrarEntradaAtual()` é chamado **só se a
  entrada atual for a anotada**. Se não for, não há entrega: outra travessia passou por cima.

Quando o desfecho navega, buffer e anotação são descartados.

### 4.6 BFCache

- **`pagehide`, sempre no painel:**
  - oculta o conteúdo;
  - incrementa a geração do documento;
  - aborta o transporte do protocolo vivo e marca a tentativa `interrompida`.
- **`pageshow` com `persisted === true`:** nada aparece até a resolução.
  - **Com tentativa:** o painel de recuperação, num `<dialog>` aberto por último, resolve pelo §4.2.2/§4.2.3 (GET +
    encerramento). Respostas de gerações anteriores são descartadas.
  - **Sem tentativa:** GET. Reexibe só se **`sessaoId` e empresa** forem os do documento. Sessão diferente na mesma
    empresa (renovação em outra aba), empresa diferente ou `usuarioId: null` → regra de contexto mudado. Falha →
    recuperação com "Conferir de novo" e Sair.
- **Sem recarga** no retorno.
- **Plano de BFCache.** Este é o contrato que o plano "Retorno do bfcache no painel inteiro 20261106" adota se entrar
  depois. Se entrar antes, este PR estende o tratador dele.

### 4.7 Convites, oferta e consentimento

Sem mudança desde a r4.

### 4.8 Fora do escopo

Staging, deploy, production, expurgo de `tentativas_sessao`, registro de tentativa na senha própria, endereços F2b e o
§9.

## 5. Ordem de implementação

| Etapa | Conteúdo | Pronto quando |
| --- | --- | --- |
| E0 | Rebase manual da r9 sobre `9691392c` | Suítes da r9, `lib/http` e `lib/enderecos` verdes sem PG; `tsc` |
| E1 | 119, revalidação, troca, renovação (ordem e precedência), registro, encerramento, GET, corte, conferência do cadastro | S1–S14 |
| E2 | Transporte, decisões, fila de rotação, renovação, cadastro, saída, login como resolvedor | C1–C12 |
| E3 | Portão, página condenada, inventário | C13–C16 |
| E4 | Modais, guardião, BFCache | C17–C22 |
| E5 | Convites, oferta, consentimento | C23–C27 |
| E6 | Verificação final, mutantes, prova em Chrome, documentação | §6 e §7 |

## 6. Testes

### 6.1 Servidor, em PG descartável, só com dados sintéticos

Barreiras: `pg_blocking_pids`; um gancho de teste que segura uma transação antes do `COMMIT`; cada par nas duas ordens.

| ID | Caso | Esperado |
| --- | --- | --- |
| S1 | Troca certa | Sucessora; linha `EFETIVADA` com `sucessora_id`; um `Set-Cookie`; GET da sucessora devolve a tentativa. |
| S2 | Troca com `sessaoId` errado | 409 `CONTEXTO_MUDOU`; sem linha; sem sucessora. |
| S3 | Encerramento antes da troca | `NAO_HAVIA`; troca 409 `TENTATIVA_ENCERRADA`; origem intacta. |
| S4 | Troca segura antes do `COMMIT` × encerramento, nas duas ordens | Troca primeiro → encerramento espera → `ENCERRADA`, sucessora revogada. Encerramento primeiro → troca 409, sem sucessora. |
| S5 | Troca/renovação esperando a trava da origem enquanto outra transação a segura; expiração da origem (relógio de teste) e senha própria durante a espera | Revalidação → `SESSAO_INVALIDA`; sem linha e sem sucessora. |
| S6 | S3–S5 com a renovação | Iguais; tabela de desfechos do §4.1.2 (auditoria, reserva, identificador). |
| S6b | Renovação com `sessaoId` divergente | `SESSAO_INVALIDA`. |
| S6c | Senha própria trocada durante o scrypt | `SESSAO_INVALIDA`, sem `ADMIN_LOGIN_RECUSADO`. |
| S6d | Senha errada | `SENHA_INCORRETA`; linha da tentativa desfeita (o mesmo ID ainda registra depois). |
| S7 | Encerramento com segredo errado; com tipo errado e ID certo; com origem errada | 404 sem efeito; linha intacta. |
| S8 | Dois POSTs da mesma tentativa | Uma sucessora; o outro 401 (origem revogada) ou 409 `TENTATIVA_ENCERRADA`. |
| S9 | Sem `tentativaId`/`segredoHash`, com a tabela; sem a tabela | 409 `ATUALIZE_A_PAGINA`; 409 `PROTOCOLO_INDISPONIVEL`. |
| S10 | Encerramento com o cookie de outra conta, sem cookie e depois de `expira_em` da origem (renovação comitada perto do prazo) | `ENCERRADA` nos três; a sucessora da renovação (com 8 h novas) revogada. |
| S11 | Migration: tabela criada; idempotente; tabela com uma coluna de tipo diferente, sem um CHECK ou sem o UNIQUE → falha; exportação | Verdes. |
| S12 | Encerramento × renovação, × logout da sucessora, × senha própria (revoga todas), × suspensão real da empresa (063), × toque da guarda na sucessora, nas duas ordens | Sem `40P01`; estado final escrito por ordem. |
| S13 | Corte entre builds, com POST legado que efetiva e entrega cookie | Como o §4.1.5 declara. |
| S14 | `JA_SUBSTITUIDA`: sucessora usada para outra troca antes do encerramento | `JA_SUBSTITUIDA`; a sessão neta intacta. |
| S15 | Limites: pré-checagem não consome; corrida consome exatamente um; sucesso limpa; `SENHA_INCORRETA` confirma a falha | Contagens nas tabelas. |
| S16 | Conferência do cadastro: chave gravada; outra chave com o mesmo documento (ramo `propria`); outra conta; vínculo inativo | `empresaId`, `empresaId`, `null`, `null`. |

### 6.2 Sem PG

| ID | Caso |
| --- | --- |
| C1 | Rota: schemas, códigos, segredo nunca enviado no POST, encerramento sem cookie/CSRF, conferência do cadastro sem dado na URL. |
| C2 | Cada linha das tabelas do §4.2.2, com a tela bloqueada nos estados intermediários. |
| C3 | Cookie de outra conta durante a resolução: o encerramento sai com o segredo e não usa o CSRF dela. |
| C4 | Recarga com tentativa: cada desfecho. |
| C5 | Nenhum login, liberação ou saída confirmada sem encerramento terminal quando não há sucesso comprovado. |
| C6 | Cookie de outra operação com a mesma origem e a mesma empresa → não é sucesso; **tipo diferente com ID igual** → não é sucesso. |
| C7 | Cliente antigo com o build novo; cliente novo recarrega. |
| C8 | Cadastro na página real: corpo perdido; recarga antes do corpo; ramo `propria` (outra chave); outra conta entre `confirmarRenovacao` e o GET; **cookie trocado entre o GET da sessão e a conferência** (409 → nova leitura); falha da conferência. Zero criações extras. |
| C9 | Renovação nos 15 pontos diretos e em 2 consumidores do adaptador: perda; duas chamadas concorrentes; recarga com pendência; recuperação por outro consumidor; **2xx com GET de confirmação falho ou divergente** (resolução, sem descartar). Qual POST de negócio saiu (0 ou 1), e de quem. |
| C10 | Contrato HTTP: `SENHA_INCORRETA` × `SESSAO_INVALIDA` × 409; `aguardarSegundos`. |
| C11 | `PerfilSenha` na fila: senha própria concorrente com uma renovação na mesma aba; nenhum `handle` apaga a marca de outro. |
| C12 | Saída: encerramento → GET → logout; aos 8 s `NAO_CONFIRMADA` com pendência preservada; login resolve antes do formulário e repete em segundo plano. |
| C13 | Portão: precedência, marca ausente, marca antiga. |
| C14 | Opções do roteador. |
| C15 | Teste estático do inventário. |
| C16 | Página condenada. |
| C17 | Vetos antes de fechar; Importação. |
| C18 | Guardião, afirmando destino, fechamento e histórico: pedido **preexistente** mantido e reentregue; pedido preexistente **fechado** durante a condução (entrega `null`); saída com a Navigation API; volta corretiva (apaga a anotação); mesma página sem pedido (não anota); sem a API, volta ao editor; proteção liberada; sem índice; entrada sem `__NA`; anotação **superada** por outra travessia; outro documento; dois ciclos. |
| C19 | Buffer e anotação descartados quando o desfecho navega. |
| C20 | BFCache com tentativa: aborto no `pagehide`; resolução no `pageshow`; resposta antiga descartada; recuperação acima de modal. |
| C21 | Teste estático de `showModal`. |
| C22 | BFCache sem tentativa: logout em outra aba; troca em outra aba; **renovação em outra aba (mesma empresa, sessão diferente)** → nada reexibido; mesmas sessão e empresa → reexibe. |
| C23 | Convites: prazo único. |
| C24 | Oferta com rota e versão iguais e dono trocado. |
| C25 | Consentimento: seletor. |
| C26 | Permitir em voo: ordem gravação → navegação; 404. |
| C27 | Permitir em voo com exceção do transporte. |

Mais:

- suítes da r9 rebaseadas, `lib/http`, `lib/enderecos`, `lib/integracoes/mcp`, `lib/exportacao`, `lib/autenticacao`,
  `lib/cadastro`, `lib/acessos`, `components/admin`, `components/desenvolvedor`, assistente e suporte;
- `tsc`, ESLint, `next build`, `check:v1:static` (3 falhas conhecidas de CRLF) e `git diff --check`.

### 6.3 Mutantes, um por vez, em cópia isolada, com controle verde

| Mutante | Morto por |
| --- | --- |
| Troca não compara `sessaoId` | S2 |
| Troca sem registro (`ON CONFLICT`) | S3 |
| Troca sem revalidação depois da trava | S5 |
| Renovação sem revalidação | S5 |
| Fase 3 trava sessão antes do usuário | S12 (ordem) |
| Fase 3 confere a senha antes da sessão | S6c |
| Renovação não compara `sessaoId` | S6b |
| Encerramento sem conferir o segredo | S7 |
| Encerramento sem conferir o tipo | S7 |
| Encerramento exige cookie | S10 |
| Encerramento com prazo da origem | S10 |
| Encerramento revoga sucessora sem `EFETIVADA` | S14 |
| GET sem a tentativa | S1, C6 |
| Recuperação sem comparar o tipo | C6 |
| Recuperação só por origem e empresa | C6 |
| **Barreira tardia retirada** (sem encerramento antes do login) | R2a (controle positivo) e C5 |
| Sem corte | S9 |
| Conferência do cadastro sem o ramo `propria` | S16, C8 |
| Conferência do cadastro sem `x-kidmais-sessao` | C8 |
| 401 da renovação sem código | C10 |
| Pré-checagem ausente | S15 |
| 2xx da renovação descarta a página quando o GET falha | C9 |
| `cancelarRenovacaoDeSessao` sem conferir o `handle` | C11 |
| Recuperação libera a ação de outro consumidor | C9 |
| Saída confirma sem encerramento | C12 |
| Buffer converte `fechado` em nada | C18 |
| Anotação entregue fora da entrada anotada | C18 |
| `temPedido()` ignora o buffer | C18 |
| **BFCache compara só a empresa** | C22 |
| Marca opcional no portão | C13 |
| Modal fechado antes dos vetos | C17 |
| Resposta de geração anterior aplicada | C20 |
| Espera de 4 s fora do prazo | C23 |
| Oferta sem conferir o dono | C24 |
| Aviso do consentimento depois da navegação | C26 |

## 7. Roteiro de prova em navegador

- **Navegador e servidor:** Chrome real com build de produção. `next start` atrás do proxy TLS local, PG descartável e
  cookies reais.
- **Proxy:** em `/api/admin/autenticacao`, retém o pedido, os cabeçalhos ou o corpo, e libera os cabeçalhos retidos num
  ponto escolhido.
- **Build de teste com dois ganchos, desligados em produção pelo build:**
  - `SEM_ABORTO`: o transporte não aborta, e os cabeçalhos liberados depois da decisão chegam a ser aplicados;
  - `COMMIT_RETIDO`: uma trava consultiva no PG segura o `COMMIT` da troca até um sinal.
- **Oráculo:** 200 antes de cada caso.

| ID | Montagem | Passos | Esperado |
| --- | --- | --- | --- |
| R1 | Real | Troca normal A→B | Painel em B. |
| R2a-controle | Real + `SEM_ABORTO`, encerramento desligado | Cabeçalhos retidos até depois da decisão, depois liberados | O Chrome aplica o cookie tardio; GET mostra a sucessora **válida**. Prova que o cenário existe. |
| R2a | Real + `SEM_ABORTO` | Os mesmos passos, com encerramento | Encerramento `ENCERRADA` → login com aviso; cabeçalhos liberados → cookie da sucessora instalado; GET → `usuarioId: null` (sucessora revogada). |
| R2b | Real | Cabeçalhos entregues, corpo retido | GET mostra a sucessora desta tentativa → painel em B sem login. |
| R2c | Real + `COMMIT_RETIDO` | Prazo vence com o commit retido; encerramento começa e espera; commit liberado | Encerramento `ENCERRADA`; login com aviso. |
| R2d | Real | Outra aba (outra conta) faz login enquanto os cabeçalhos desta estão retidos | Encerramento com o cookie da outra conta → `ENCERRADA`; aviso de outra sessão; a outra conta continua conectada. |
| R3 | Real | Pedido retido | `NAO_HAVIA`; tela em A; pedido atrasado 409; nenhuma sucessora. |
| R4 | Real | Assinatura de contrato com a renovação em R2a, R2b, R3 e R2d, e com a renovação comitada a 30 s do `expira_em` da origem e cabeçalhos retidos além dele | Login sem assinatura; uma assinatura; senha de novo e uma assinatura; não enviada; na fronteira, `ENCERRADA` depois do prazo da origem. |
| R5a | Real | R3 e recarregar | Shell bloqueado até o desfecho. |
| R5b | Real | Outra conta entra entre o 403 e a resolução | Encerramento pelo segredo; aviso; a outra sessão intacta. |
| R5c | Real | Outra conta entra entre o GET e a repetição | 403 da dupla submissão no POST → GET → encerramento pelo segredo. |
| R6 | Real | Consentimento com resposta retida; destino em 404 | Nenhuma ida ao assistente; aviso no destino. |
| R7 | Simulada | Assistente lento + troca | Nenhuma navegação do assistente. |
| R8 | Simulada | Editor com pedido aberto → "Trocar mesmo assim" → durante uma troca recusada: Voltar, Avançar, voltar ao editor, Voltar de novo; com e sem Navigation API; entrada sem `__NA`; dois ciclos | Depois: pedido com o destino da última travessia, ou fechado se a pessoa voltou ao editor por último; rascunho preservado; histórico conferido. |
| R9 | Simulada | Convites | Termina no prazo. |
| R10 | Simulada | Oferta | Descartada. |
| R11 | Real | Consentimento, seletor e Permitir | Mesmo ID de pedido; concessão para a empresa nova. |
| R12a | Real + `SEM_ABORTO` | Sair com cabeçalhos retidos, liberados depois | `CONFIRMADA`; depois da liberação, GET `usuarioId: null`. |
| R12b | Real | Sair com corpo retido | Logout da sucessora → `CONFIRMADA`. |
| R12c | Real | Sair com o encerramento indisponível (proxy derruba) | Aos 8 s `NAO_CONFIRMADA`; o login mostra o aviso, repete e encerra quando o proxy volta. |
| R12d | Real | Ida e volta entre documentos: troca pendente; sem pendência e logout em outra aba; troca em outra aba; renovação em outra aba; `persisted === true` com o transporte real | Primeiro quadro sem conteúdo; resolução sem recarga; nada reexibido nos três casos de outra aba; recuperação acima de modal; 375 px sem rolagem horizontal. |

**Não exercido localmente:** staging, Render, clientes reais e a janela de rollout (S13 cobre os contratos).

## 8. Decisões minhas para o Astra contestar

1. **Segredo da tentativa em vez do token antigo** (D-TE-9). O registro substitui a cerca por versão; a migration
   deixa de tocar a tabela de sessões.
2. **Registro sem expurgo neste PR.**
3. **Login como resolvedor** quando a saída não confirma.
4. **Senha própria** entra na fila de rotação, mas sem registro de tentativa.
5. **Conferência do cadastro por `documentoHash`,** em vez de guardar o documento.
6. **Ganchos de teste** (`SEM_ABORTO`, `COMMIT_RETIDO`) só no build de teste.

## 9. Seguimentos fora deste PR (problemas da base)

- CSV e links diretos com o cookie de outra aba (`components/admin/ExportacaoDados.tsx:14,53–54`).
- Logout antigo entregue depois apaga cookies de um login de outra aba (`route.ts:90–95`).
- Possível deadlock suspensão (063) × troca (`database/migrations/20261004_063_painel_desenvolvedor.sql:53–71`,
  `lib/saas/provar-tenant.ts:51–64`).
- Empresa efetiva com `empresa_ativa_id` nulo (`lib/autenticacao/contexto.ts:23–29`).
- Expurgo de `tentativas_sessao`: só depois de `expira_em` máximo de qualquer sucessora (8 h) e sem linha `EFETIVADA`
  ligada a sessão viva.
- Registro de tentativa na troca de senha própria.
