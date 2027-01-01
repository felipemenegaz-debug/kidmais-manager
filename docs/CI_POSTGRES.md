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
- Cada job tem limite de 120 min. O repositório é privado desde 30/12/2026: os minutos gastam a cota do Actions (seção 15).

## 6. Quando roda

- **Semanal** (`schedule`, segunda às 06:00 UTC = 03:00 em Brasília; era todo dia até 30/12/2026), testando `staging`, e **manual** (`workflow_dispatch`, na
  branch escolhida, com campo opcional `somente` para repetir suítes exatas).
- **Push para `staging`: não** (até 30/12/2026 rodava quando mudava o próprio gate). A PR que muda o gate já
  faz a rodada completa, com uma exceção (seção 14.2): se ela só acrescenta ou altera entradas de `ESTADO_POSTGRES`,
  rodam as suítes dessas entradas, e a rodada completa fica para a semanal.
- **PR para `staging`, `main` e `production`** (desde 11/12/2026): só as suítes que o diff alcança, de nenhuma até a
  rodada completa (seção 14). O check de nome estável é `postgres-pr`.
- Regressão que só aparece com duas PRs juntas, ou que a seleção da PR não alcança, é pega na rodada semanal: até 7 dias.
  Antes de publicar um lote de risco, usar o disparo manual.
- **Atenção:** o `schedule` do GitHub só lê o workflow da **branch padrão**, que é `main` (conferido em 01/12/2026).
  Vale o horário que estiver em `main`; mudar o cron só em `staging` não muda o agendamento.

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

## 14. Testes com banco na PR, escolhidos pelo diff (11/12/2026)

### 14.1 Desenho

- **Seletor:** [lib/arquitetura/testes-afetados.ts](../lib/arquitetura/testes-afetados.ts), com a linha de comando
  [testes-afetados-cli.ts](../lib/arquitetura/testes-afetados-cli.ts) e os testes em
  [testes-afetados.test.ts](../lib/arquitetura/testes-afetados.test.ts) (entram no `check:v1:static`). Entrada: a lista de
  arquivos alterados (entrada padrão ou argumentos; nada de variável de ambiente). Saída: `nenhum`, `completa` (com o
  motivo) ou a lista de `*.postgres.test.ts`, com o número de execuções e de partes.
- **Fecho de cada teste**, arquivo por arquivo, com a mesma leitura e resolução de imports da catraca de fronteiras
  (`lerImports` e `resolver` de `fronteiras-analise.ts`, sem mudar o comportamento dela), mais o que o grafo de imports
  não vê:
  - strings literais que são caminho de arquivo do repositório (relativo à raiz, à pasta do arquivo, com `./`, `../` ou
    `@/`): `readFileSync` de fonte como texto (guardas textuais), carregador estrito, `spawn` de script, `import()` com
    `pathToFileURL`;
  - moldes com parte calculada (`scripts/migration-${n}-staging.cjs`): casam com todos os arquivos que encaixam, desde que
    a parte fixa antes do primeiro `${}` nomeie uma pasta;
  - pastas citadas por um arquivo que lista pastas (`readdirSync`, `opendir`, `glob`): tudo sob elas vira dependência.
    Pasta de primeiro nível (`lib`, `app`, `scripts`...) só conta quando listada pelo próprio teste (hoje
    `correlacao-entradas` e `kidmais-gratuidade`, que varrem `lib/` e `app/` como texto).
- **Arquivos apagados ou renomeados na PR** (status `D` do diff e a origem de renomeação; também qualquer alterado que
  não existe na árvore): voltam à árvore como **fantasmas** (`comRemovidos`): existem para a resolução de imports,
  literais, moldes e pastas, mas não têm conteúdo nem contam como teste. Quem ainda os cita continua a alcançá-los e é
  selecionado (caso real: apagar `scripts/hg8-provisionar-tenant.ts`, lido por `lib/saas/hg8-provisionar.postgres.test.ts`,
  seleciona essa suíte). Por que basta, sem calcular o fecho na base: na base, o teste chegava ao arquivo apagado por uma
  cadeia de arquivos; o primeiro arquivo da cadeia que a PR mexeu (alterado, apagado ou o próprio fantasma) continua
  alcançado pelos que ela não mexeu, cujas arestas são as mesmas da base, e seleciona o teste.
- **Paradas do fecho:** outro arquivo de teste citado por caminho entra, mas o que ele importa não; arquivos em
  `LISTAS_DE_CAMINHOS` (hoje só `scripts/guarda-salao-excecoes.cjs`, que cita centenas de arquivos como dado) entram sem
  seguir o que citam; e o fecho do executor é folha (mudança nele já é rodada completa).
- **Workflow:** o mesmo [postgres.yml](../.github/workflows/postgres.yml) ganhou `pull_request` (`staging`, `main`,
  `production`) e três jobs:
  - `selecao` (leve): checkout do commit de merge da PR (`github.sha`) com `fetch-depth: 2`, Node do projeto, só o
    `typescript` da versão do `package-lock` (sem `npm ci`), `git diff --no-renames --name-status -z HEAD^1 HEAD`
    (separado por NUL: nomes com acento ou espaço chegam intactos, sem as aspas e escapes da saída por linha) e o CLI com
    `--status-z`, que escreve
    `tipo`, `total`, `partes`, `execucoes` e `somente` em `$GITHUB_OUTPUT` e o resumo em `$GITHUB_STEP_SUMMARY`. Fora de
    PR, devolve a rodada completa (ou o `somente` do disparo manual), sem ler diff;
  - `postgres`: o job de antes, com checkout do MESMO `github.sha` na PR (a referência de merge anda se a base ou a PR
    mudarem; noturno e manual como antes), a matriz vinda de `selecao` (`KIDMAIS_POSTGRES_PARTE=k/total` e
    `KIDMAIS_POSTGRES_SOMENTE` com a lista). Com 0 partes, nem roda (nem instala o PostgreSQL);
  - `postgres-pr`: check de nome estável, verde quando a seleção deu certo e as partes passaram, ou quando não havia
    suíte. Para ele barrar merge, Felipe precisa marcá-lo como obrigatório na proteção da branch (decisão dele).
- **Partes:** 1 parte a cada 25 execuções (`EXECUCOES_POR_PARTE`), no máximo 6; a rodada completa usa as 6 de sempre. O
  executor não mudou: `KIDMAIS_POSTGRES_SOMENTE` já aceitava lista separada por vírgula; o teste prova que a saída do CLI
  passa por `filtrarSuites` e `parteDaRodada` sem perder nem repetir execução.
- **Concorrência:** grupo por número da PR, com `cancel-in-progress` só em PR. Noturno, push em `staging` e manual ficam
  como estavam (o `schedule`, os `paths` do push e o campo `somente` não mudaram).

### 14.2 Critério da rodada completa

Derivado do que o executor e a receita leem para todas as suítes. Lista em `RODADA_COMPLETA`, cada item com o motivo:

- `database/**` (migrations, checks, rollback, repairs): a receita constrói todos os modelos a partir deles;
- o executor, a receita, a lista de falhas, `regressao-v1-selecao.cjs`, a guarda de salão (`guarda-salao-harness.cjs` e
  `guarda-salao-preload.cjs`), `scripts/production/check-migrations.mjs` e o que ele importa, `lib/comercial/registro-limpeza.cjs`.
  Uma trava confere que **todo** arquivo do fecho do executor está nesta lista;
- o ambiente: `.github/workflows/postgres.yml`, `package.json`, `package-lock.json`, `.node-version`;
- o próprio seletor (`testes-afetados.ts`, o CLI, `fronteiras-analise.ts`, `guarda-rotas-analise.ts`): um erro nele
  esconderia testes. Outra trava confere o fecho do CLI;
- arquivo alcançado por 90% ou mais dos testes, ou seleção que soma 90% ou mais (`LIMIAR_COMPLETA`). Hoje cai aqui
  `lib/comercial/postgres-descartavel.ts` e os apoios dele (303 ou 304 de 304).

Exceção: mudança em `regressao-v1-selecao.cjs` **só dentro da tabela `ESTADO_POSTGRES` e só acrescentando ou alterando
entradas** (declarar suíte nova, trocar modelo) roda só as suítes cujo estado mudou, desde que haja ao menos uma e todas
tenham o arquivo na árvore da PR. O job compara com a cópia da base (`git show HEAD^1:...`, opção `--selecao-base`).
Continua rodada completa: mudança fora da tabela, **entrada removida** (a suíte que ficou passaria a ser recusada pelo
executor), suíte declarada sem arquivo e tabela mexida sem nenhuma suíte mudada. Sem isso, 5 das 25 PRs simuladas cairiam na
rodada completa só por declarar a própria suíte.

### 14.3 Simulação sobre as últimas 25 PRs mergeadas em `staging`

Diff de cada merge (`git log --first-parent --merges`, `git diff --no-renames --name-status -z M^1 M`, com os apagados
como fantasmas e a exceção da tabela pelas regras da r2) contra a árvore de `staging` em `1c183288` (não a árvore de cada
PR). 304 suítes, 470 execuções na rodada completa. Refeita na r2 (correções do Astra r1): resultado idêntico, PR a PR. A
única PR com arquivos apagados (#782, 31 relatórios `.md` da raiz movidos para `docs/historico`) continua `nenhum`,
porque nenhum teste com banco cita esses arquivos; nenhuma das 25 removeu entrada de `ESTADO_POSTGRES`.

| PR | Arquivos | Seleção | Testes | Execuções | Partes |
|---|---|---|---|---|---|
| #808 | 9 | completa (receita) | 304 | 470 | 6 |
| #806 | 22 | completa (`package.json`) | 304 | 470 | 6 |
| #805 | 7 | lista | 69 | 119 | 5 |
| #803 | 5 | completa (`database/`) | 304 | 470 | 6 |
| #801 | 7 | lista | 3 | 5 | 1 |
| #800 | 13 | lista | 7 | 12 | 1 |
| #799 | 5 | lista | 3 | 5 | 1 |
| #798 | 41 | completa (`fronteiras-analise.ts`) | 304 | 470 | 6 |
| #796 | 1 | lista | 13 | 32 | 2 |
| #794 | 4 | lista | 74 | 131 | 6 |
| #792 | 5 | lista | 115 | 186 | 6 |
| #791 | 2 | lista | 3 | 4 | 1 |
| #790 | 46 | completa (`database/`) | 304 | 470 | 6 |
| #787 | 74 | lista | 245 | 381 | 6 |
| #784 | 3 | lista | 3 | 5 | 1 |
| #783 | 1 | lista (`lib/config/flags.ts`) | 245 | 381 | 6 |
| #782 | 66 | nenhum | 0 | 0 | 0 |
| #780 | 2 | lista | 3 | 4 | 1 |
| #779 | 11 | lista | 63 | 73 | 3 |
| #778 | 10 | lista | 83 | 145 | 6 |
| #777 | 5 | lista | 115 | 186 | 6 |
| #776 | 4 | lista | 3 | 5 | 1 |
| #775 | 7 | lista | 245 | 381 | 6 |
| #773 | 4 | completa (`fronteiras-analise.ts`) | 304 | 470 | 6 |
| #772 | 23 | lista | 67 | 108 | 5 |

Resumo: 6 completas, 1 nenhum, 18 listas (7 com 1 parte, 1 com 2, 1 com 3, 2 com 5, 7 com 6). Os pontos que mais
espalham: `lib/config/flags.ts` (245 testes), `lib/contratos/reservas/*` (115), `lib/whatsapp/atendimento/walle/entendimento.ts` (69).

### 14.4 Custo e alternativas (para Felipe decidir)

Em 13 das 25 PRs o job ocuparia 6 runners (6 completas e 7 listas grandes). O repositório é público (minutos não
cobrados); o custo é tempo de espera da PR: a rodada completa leva ~31 min de relógio, puxada pela parte com
`conferidor-g-vazio` (~22 min sozinho); uma lista grande sem ele deve ficar bem abaixo disso, mas só o GitHub mede.
Alternativas, sem escolha feita aqui:

1. **Como está:** o `postgres-pr` reflete tudo o que o diff alcança.
2. **Teto na PR:** acima de N execuções (por exemplo 150), a PR roda só as suítes que mudaram de fato e deixa o resto para
   o noturno; troca segurança na PR por tempo.
3. **Não exigir o `postgres-pr`** na proteção da branch nas primeiras semanas, só observar tempo e falhas.

### 14.5 Buracos conhecidos da seleção

1. **Caminho montado sem parte fixa com pasta** (`join(raiz, pasta, nome)` com variáveis, `${a}/${b}`): não é visto.
2. **Pasta de primeiro nível listada por apoio** (não pelo próprio teste) é ignorada. Medido: `guarda-salao-estatica.cjs`
   varre `app`, `lib` e `scripts` numa função que `manifesto-salao-d` não chama, e os aplicadores `migration-*-comum.cjs`
   listam pastas temporárias de marcadores, não `scripts/`. Se um apoio passar a varrer a árvore de verdade, o seletor não vê.
3. **Imports e `require` não literais:** 14 pontos nos fechos; todos têm o caminho também escrito como texto no
   arquivo (coberto pela leitura de literais), menos `require(process.env.KM_PG)`, que é o pacote `pg` (`package-lock`).
4. **O que `LISTAS_DE_CAMINHOS` cita** e **o que um teste citado por caminho importa** não são seguidos (decisão para o
   fecho não explodir; a trava de tamanho, 1500 arquivos por teste, avisa se aparecer outra lista).
5. **Dependências fora do código:** variáveis de ambiente, versões do PostgreSQL e pacotes do sistema não entram; pacotes
   npm só pelo `package-lock` (rodada completa).
6. **Dados citados só por nome de pasta** (`data/`, `public/`) entram só quando o teste lista a pasta ou cita o arquivo.

### 14.6 Só se prova no GitHub

- O gatilho `pull_request`, a matriz dinâmica (`fromJSON`), o job pulado com 0 partes e o `postgres-pr` verde nesse caso.
- O checkout de `github.sha` com `fetch-depth: 2` na seleção e nas partes (o mesmo commit de merge nos dois jobs).
- A instalação só do `typescript` e o tempo do job `selecao` (localmente, a análise leva de 3 a 12 s).
- O tempo das partes de uma lista parcial.

Rollback: tirar `pull_request` do `on:` volta ao comportamento anterior (com `total=6` e `somente` vazios fora de PR,
os jobs ficam iguais aos de antes). Desde 30/12/2026 isso não basta: sem o push em `staging`
(seção 15), é preciso recolocar também o `push` com os `paths` do gate; senão a mudança no gate só é provada na rodada
semanal ou no disparo manual.

## 15. Custo no repositório privado (30/12/2026)

As seções 1 a 14 são de quando o repositório era público. Onde falam em noturno ou em push em `staging`, vale a seção 6.

- Medido em dezembro, jobs arredondados para cima: a rodada completa por push gastou 9.296 min em 94 execuções; a noturna,
  2.954 em 28. A cota grátis é de US$ 12 por mês, cerca de 2.000 min.
- Em repositório privado a máquina padrão tem 2 CPUs (4 no público): a rodada completa passou de cerca de 117 para 150 a
  160 min. Todo dia, seriam cerca de 4.900 min por mês; uma vez por semana, cerca de 700.
- De 16 a 30/12, 38 dos 39 pushes que rodaram tudo vieram até 24 h depois de uma PR verde com 80 min ou mais de banco.
- O que se perde sem o push: era a rodada completa logo depois de declarar suíte nova. De 12 a 30/12, duas dessas rodadas
  falharam (14/12, `arrependimento-097`; 21/12, leituras do painel, perto da virada do dia) e as seguintes passaram.
- `selecao`, `postgres-pr` e `b23-bases` (no `ci.yml`) usam `ubuntu-slim`: 1 CPU, US$ 0,002 por minuto contra
  US$ 0,006. Só se prova no GitHub. Se um deles falhar por falta de ferramenta ou memória, voltar ao `ubuntu-24.04`.
- O job `ci` continua inteiro na PR e no push: a prova exigida antes do deploy não muda ([DEPLOY_ENXUTO_20261230.md](DEPLOY_ENXUTO_20261230.md)).

As partes com banco da PR podem ir para o PC de Felipe pela variável `CI_RUNNER_BANCO`, com porta própria no lugar da 55498:
[CI_NO_PC_20261231.md](CI_NO_PC_20261231.md).

Volta: reverter a mudança e, para o agendamento, também em `main`. Nenhum dado muda.
