# Regressão PostgreSQL no CI — plano técnico (01/12/2026)

Objetivo: a regressão `*.postgres.test.ts` (`npm run check:v1:postgres`) roda sozinha no GitHub Actions, sem
afrouxar nenhuma das travas que impedem rodar contra um banco real. Hoje ela só roda quando alguém sobe um cluster
descartável na própria máquina. O workflow novo é `.github/workflows/postgres.yml`. O job `ci` (`ci.yml`) não muda.

Estado: implementado e provado localmente (seção 8). **Nada foi publicado.** O workflow só roda no GitHub depois do
sim de Felipe para push e PR.

## 1. Números conferidos no clone (base `cd76b0bd`)

| Item | Valor |
|---|---|
| Arquivos `*.postgres.test.ts` em `app/`, `components/`, `lib/` | 257 |
| Execuções (cada arquivo roda no estado declarado e nos de `tambem`) | 400 |
| Modelos de banco distintos usados (receita) | 68 |
| Arquivos que testam isolamento entre empresas de forma explícita (outra empresa, cross-tenant, isolamento) | 129 |

O "cerca de 253 / 121" da análise de 30/11 era uma contagem anterior; os números acima são os desta base.

## 2. Como o executor cria os bancos

- `scripts/regressao-v1-postgres.cjs` lê a lista de suítes e o estado de cada uma em `scripts/regressao-v1-selecao.cjs`
  (`ESTADO_POSTGRES`: modelo `descartavel`, às vezes `rollback`, `tambem`, `limiteMs`, `semGuardaSalao`).
- A receita (`scripts/regressao-v1-postgres-receita.cjs`) constrói, do schema vazio, **um banco-modelo por estado**
  (`kidmais_v1_modelo_<estado>`), aplicando as migrations do inventário aprovado em ordem, com os prechecks e postchecks.
- Antes de **cada** suíte, os bancos de trabalho (`kidmais_pacotes_v1_descartavel` e `_rollback`) são apagados e
  recriados com `CREATE DATABASE ... TEMPLATE <modelo>`. Uma suíte nunca depende de banco deixado por outra.
- Uma suíte por processo (`node --experimental-strip-types --test <arquivo>`), com limite de 15 min (ou o `limiteMs`
  declarado). Ao fim, a suíte não pode deixar conexão aberta nem violar a guarda de escritores de salão.
- Travas (todas mantidas): opt-in `KIDMAIS_POSTGRES_DESCARTAVEL`; porta só com a autorização literal
  `127.0.0.1:<porta>/kidmais_pacotes_v1_descartavel`; `DATABASE_URL` e qualquer `PG*` removidas antes de conectar;
  antes de qualquer escrita o servidor tem de responder `cluster_name = kidmais_descartavel`, endereço `127.0.0.1`, a
  porta autorizada, papel `kidmais_descartavel`, sem pedir senha e sem o banco `kidmais_manager`.

## 3. Versão do PostgreSQL

**PostgreSQL 18.** Os clusters locais são 18 e o script local recusa outra versão. O `initdb` usa
`--locale-provider=builtin --builtin-locale=C.UTF-8`, que só existe a partir da 17. O CI confere `server_version_num`
de 18 antes de rodar.

## 4. Como o CI sobe o banco e como ele é reconhecido

Um `services: postgres` do Actions **não serve sem afrouxar as travas**: o contêiner responde pelo IP da rede do
Docker e pela porta 5432 de dentro dele (o executor exige `127.0.0.1` e a porta autorizada) e não aceita
`-c cluster_name=...`. Contêiner próprio na rede do host resolveria isso, mas a suíte
`lib/assinatura/conferidor-g-vazio.postgres.test.ts` roda `pg_dump`/`pg_restore` do `BINDIR` que o servidor informa,
caminho que só existe dentro do contêiner.

Desenho escolhido: cada job instala o PostgreSQL 18 no runner pelos pacotes oficiais (PGDG), sem cluster automático,
e cria o cluster descartável com **o mesmo `initdb` e o mesmo `postgresql.conf` do script local**
(`scripts/pg-descartavel-061.cjs`): só `127.0.0.1`, porta 55498, `cluster_name = 'kidmais_descartavel'`,
`lc_messages = 'C'`, `trust`. O cluster vive no diretório temporário do job e morre com a máquina.

O cluster do CI é reconhecido **pelas mesmas travas** de um cluster local: o workflow dá o opt-in e a autorização
literal da porta, e a receita prova a identidade antes de criar o primeiro banco. Não há variável ou desvio "modo CI"
no código: um job que apontasse para outro servidor seria recusado do mesmo jeito que na máquina local.

## 5. Tempo da rodada e divisão em partes

- Referência histórica: 235 execuções em 66 min (30/10/2026, cluster local, máquina sem carga).
- Medição desta tarefa (Windows, 400 execuções, uma por vez): **153 min no total**. São 86 min dentro das suítes,
  6 min para construir os 68 modelos e cerca de 61 min de restauração dos bancos por `TEMPLATE` e de partida de
  processos (≈ 9 s por execução). A suíte mais longa é `conferidor-g-vazio` (22 min); as outras ficam abaixo de 100 s.
- Estimativa no CI: cerca de 25 min por parte em média, mais a instalação. A parte que contém `conferidor-g-vazio`
  deve passar de 40 min. Os números reais por parte só aparecem no GitHub (seção 11).
- A rodada é dividida em **6 partes paralelas** (`KIDMAIS_POSTGRES_PARTE=k/6`, matriz do workflow). As execuções são
  ordenadas pelo modelo e cortadas em blocos contíguos de tamanho quase igual, para cada parte construir poucos
  modelos. As partes são disjuntas e juntas cobrem tudo (teste em `scripts/regressao-v1-postgres-falhas.test.cjs`).
- Cada job tem limite de 120 min. O repositório é público, então os minutos dos runners padrão não são cobrados.

## 6. Quando roda

- **Noturno** (`schedule`, 06:00 UTC = 03:00 em Brasília), testando `staging`, e **manual** (`workflow_dispatch`, na
  branch escolhida, com campo opcional `somente` para repetir suítes exatas).
- **Push para `staging` só quando muda o próprio gate** (o workflow, o executor, a receita, o seletor ou a lista de
  falhas): a mudança no gate se prova nele mesmo, e a primeira rodada acontece no merge em `staging`.
- **Push para `staging` em geral: não por enquanto.** A rodada inteira ocupa 6 runners por dezenas de minutos (seção 8); o
  sinal noturno pega a regressão no dia seguinte. Se Felipe quiser no push, basta acrescentar
  `push: branches: [staging]` ao `on:` — os pushes em `staging` não disparam deploy (Render com auto-deploy OFF em
  29/09/2026), então o único custo é tempo de runner.
- **Atenção:** o `schedule` do GitHub só lê o workflow da **branch padrão**, que é `main` (conferido em 01/12/2026).
  O noturno e o botão "Run workflow" só aparecem depois que este arquivo chegar a `main` pela promoção normal. Até lá,
  a rodada acontece pelo push em `staging` que muda o gate (inclusive o merge desta mudança).

## 7. Suítes que dependem de relógio ou de carga

O CI roda uma suíte por vez numa máquina dedicada, sem outras sessões disputando CPU e disco — que é a causa
registrada das instabilidades locais. Mesmo assim, estas merecem atenção quando falharem:

| Suíte | Por quê |
|---|---|
| `lib/assinatura/transacao-com-prazo.postgres.test.ts` | prazos reais de rede (proxy TCP que engole comandos); sob build concorrente o COMMIT chegou a 1,2–1,5 s (31/10: 3 de 40). |
| `lib/comercial/pacotes-v1-remediacao.postgres.test.ts` | disputas de trava com `lock_timeout = '800ms'`. |
| `lib/assinatura/renovacao-agendada.postgres.test.ts` | processos filhos com SIGKILL no meio do envio e retomada. |
| `lib/assinatura/conferidor-g-vazio.postgres.test.ts` | ~25 min; limite próprio de 40 min; mede contadores antes e depois (2 × ≥1,1 s) e usa `pg_dump`/`pg_restore`. |
| 53 arquivos com `pg_sleep`, `statement_timeout` ou `lock_timeout` | concorrência e travas (aplicadores de migration, OAuth, créditos, agenda). |

Não há repetição automática: uma falha instável aparece vermelha e se repete pelo disparo manual com `somente`. Se a
noite mostrar instabilidade recorrente, a decisão (repetir uma vez e mostrar "passou na 2ª") fica para depois, com dados.

## 8. Rodada local desta tarefa

Ver a seção 13, "Resultado da rodada local", no fim deste documento.

## 9. Falhas conhecidas

- Lista explícita em `scripts/regressao-v1-postgres-falhas.cjs`: arquivo, modelo, nome do teste, trecho da mensagem,
  motivo e desde quando.
- O executor grava um relatório JUnit por execução e só classifica como **FALHA CONHECIDA** quando *todas* as falhas
  daquela execução batem com itens da lista e o processo terminou sozinho (sem limite estourado, conexão aberta ou
  violação da guarda). Qualquer outra falha no mesmo arquivo continua vermelha. Falha conhecida aparece no resumo com a
  marca `conh` e não reprova o job.
- A lista só diminui: item que volta a passar ("CONHECIDA PASSOU") ou some do relatório ("CONHECIDA AUSENTE") reprova a
  rodada até ser removido; e o teste estático trava um teto (`TETO`), que só sobe com mudança visível e decisão de Felipe.
- Limite: a asserção que falha interrompe o resto do mesmo teste; o que viria depois dela não é verificado enquanto o
  item estiver na lista.

## 10. O que muda no código

| Arquivo | Mudança |
|---|---|
| `.github/workflows/postgres.yml` | workflow novo (seções 4–6). |
| `scripts/regressao-v1-selecao.cjs` | `parteDaRodada` (`KIDMAIS_POSTGRES_PARTE`); teste novo entra no `check:v1:static`. |
| `scripts/regressao-v1-postgres.cjs` | aplica a parte; reporter JUnit por suíte (além do spec na saída); classificação das falhas conhecidas; tempo de cada modelo; JSON de resultados opcional (`KIDMAIS_POSTGRES_RESULTADOS`). |
| `scripts/regressao-v1-postgres-falhas.cjs` | lista de falhas conhecidas, leitor do JUnit e classificação (puros). |
| `scripts/regressao-v1-postgres-falhas.test.cjs` | testes sem banco: partes, JUnit (fixo e gerado pelo node em uso), classificação, teto da lista. |
| `scripts/regressao-v1-estatica.test.cjs` | a asserção "uma suíte por processo" passa a aceitar os dois reporters (mesmo arquivo único no fim). |

Nenhuma suíte `*.postgres.test.ts` foi alterada. Nenhuma trava de alvo foi afrouxada.

## 11. Só se prova no GitHub

- Que o script PGDG e o pacote `postgresql-18` instalam no `ubuntu-24.04` e que o `initdb` com locale builtin sobe.
- As suítes no Linux (caminhos, permissões, sinais como o SIGKILL da renovação agendada, `pg_dump` do `BINDIR`).
- O Node do projeto (`.node-version` 22.23.2) no lugar do Node local (24).
- O tempo real de cada parte num runner de 4 vCPU e o equilíbrio entre as partes.
- O disparo noturno (depende de o arquivo estar na branch padrão).

## 12. Rollback

Apagar `.github/workflows/postgres.yml` desliga tudo. As mudanças no executor são compatíveis. Sem
`KIDMAIS_POSTGRES_PARTE`, a rodada local roda tudo como antes e só ganha três coisas:

- o relatório JUnit;
- as linhas de tempo dos modelos;
- a marca `conh` nas 12 falhas listadas.

Para voltar ao comportamento antigo de reprovar por elas, basta esvaziar a lista.

## 13. Resultado da rodada local (01/12/2026)

Cluster descartável próprio, com PostgreSQL 18.0.6 (`server_version_num` 180006) em `127.0.0.1:55871`, criado pelo
script local da tarefa. O cluster foi apagado ao final e os relatórios ficaram em
`ambientes-locais/pg-descartavel-ci-postgres-20261130-relatorios/`. A rodada foi feita na base `cd76b0bd` com o
executor novo, em Node 24 no Windows.

| Item | Resultado |
|---|---|
| Rodada completa | 400 execuções em 153 min (00:25 → 02:58) |
| Passaram | 387 |
| Falharam | 13 execuções, em 8 arquivos |
| Falhas da base | 11 execuções (12 asserções): repetidas com o **executor original de `cd76b0bd`**, mesmo resultado; entram na lista de falhas conhecidas |
| Falhas por carga | 2: `marketing/pedidos-acoes` [086] e `atendimento/coexistencia-060-065` [063], ambas `canceling statement due to statement timeout`; passaram na repetição; **não** entram na lista |
| Falhas novas causadas por esta mudança | nenhuma |
| Prova da classificação | repetição dos 8 arquivos (13 execuções) com o executor novo e a lista preenchida: 11 `conh` (FALHA CONHECIDA), 2 `ok`, saída 0 |

Falhas da base (todas em `scripts/regressao-v1-postgres-falhas.cjs`, com o motivo):

| Arquivo [modelo] | Teste / asserção | Motivo resumido |
|---|---|---|
| `assinatura/comprovante-096` [089] | 4. identidade "segue por marcador" | o texto já traz a razão social real; o teste espera o marcador |
| `assinatura/comprovante-096` [089] | 5. cópia por e-mail `FALHOU` ≠ `ENVIADO` | provável efeito do teste 4 (a investigar) |
| `guarda/mapa-dados` [130] | colunas fora do mapa | `operacao_migration_tentativas` (130) sem classificação no mapa |
| `promocao/candidata-dormente-b19` [b14-P10, b14-P11] | `500 !== 503` | sem a 105, a rota responde 500 em vez de 503 (a investigar) |
| `promocao/candidata-dormente-b19` [b14-P12 e 3 variações] | "105 presente: lista (vazia), canal desligado" | lista de conexões diferente do esperado (a investigar) |
| `atendimento/multiempresa-fontes` [112] | caso 10 | bloqueio de agenda criado sem a trava de configuração |
| `atendimento/sem-fonte` [082] | dependência não prevista `node:crypto` | o módulo agora importa `node:crypto`; o carregador estrito do teste não prevê |
| `atendimento/walle/walle-worker` [atual] | W15 | a resposta não explica a pendência como o teste espera |

Saíram da lista depois (a tabela acima é o retrato de 01/12/2026; a lista no script é a fonte atual):

- `mapa-dados` [130], em 01/12/2026: a coluna nova foi classificada em `lib/guarda/mapa-dados.ts` (#581).
- `sem-fonte` [082], em 01/12/2026: o teste passa o `node:crypto` real ao `service.ts`, como `resultado.postgres` e
  `service.test` já faziam desde `eb38e563`.
- `candidata-dormente-b19` [b14-P10, P11, P12 e 3 variações], em 02/12/2026: desde `a924a75d` (tela de assistentes
  conectados) a rota de conexões também usa `leitorDeFalhasDaPessoa`, `ajudaDisponivel` e `transacaoDaIdentidade`, e a
  leitura devolve `falhasDisponiveis`. Sem as três na simulação a rota caía em 500; o teste agora as simula e espera o campo.
- `comprovante-096` [089] testes 4 e 5, em 02/12/2026: desde os textos legais R-5 (`b4997343`) a identidade da Kidmais é a
  Demerzel Labs (`IDENTIFICACAO_KIDMAIS`), não mais o marcador `[RAZÃO SOCIAL DO NOVO CNPJ]`. Por decisão de Felipe o teste 4
  passou a esperar a identidade real; o 5 só falhava porque o 4 parava antes de guardar a empresa e a oferta que ele usa.

Mudou de mensagem (continua na lista):

- `multiempresa-fontes` [112] caso 10, em 03/12/2026: desde "liberar agenda com mais de um salão" (rev. 3), bloqueio de
  agenda, festa e contrato exigem a trava da configuração da empresa na mesma transação (`lib/agenda/trava-configuracao.ts`).
  O teste agora a toma como a entrada (nos bloqueios e na ficha de contratação), como `agenda-062` já fazia. Com isso o
  teste anda e para mais adiante, em "10-P: B lista o próprio pacote": o Wall-e não responde à empresa B (lotes
  `SEM_TAREFA`). Isso é comportamento do atendimento multiempresa, não do teste; fica para a frente do Wall-e.

As três falhas que o pedido citava, e o que a rodada mostrou sobre cada uma:

- **Caso 10:** continua falhando.
- **W15:** continua falhando.
- **Gratuidade de apoio:** passou, porque foi corrigida no #277.

As falhas novas da base que esta rodada encontrou são `comprovante-096`, `mapa-dados`, `candidata-dormente-b19` e
`sem-fonte`. Elas apareceram depois de 30/11. Corrigi-las é trabalho à parte, e nenhuma suíte foi alterada aqui.
