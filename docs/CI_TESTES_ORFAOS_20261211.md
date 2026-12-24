# Testes órfãos — fatia 7c (11/12/2026)

Onda 2, item 7, fatia 7c. Um teste é **órfão** quando nenhum comando o executa: nem o `check:v1:static`, nem o
`postgres.yml`, nem um passo do `ci.yml`, nem um script do `package.json`. Este documento registra a triagem dos 61 órfãos
encontrados na base `95000397` (origin/staging com #808 e #810) e as verificações feitas.

## Como o inventário é feito

```
node --experimental-strip-types lib/arquitetura/testes-orfaos-gerar.ts --inventario
```

- **Arquivos de teste:** `git ls-files`, nomes `*.test.{ts,tsx,mts,cts,js,mjs,cjs}` que existem na árvore. Inclui pastas
  com ponto (`.github`); rascunho local não rastreado não conta.
- **O que conta como execução:** o arquivo passado ao node por um comando que roda de verdade. Vale
  `node [opções] --test <arquivos>` ou `node [opções] <arquivo.test.x>`, nos passos `run:` dos workflows e nos
  `npm run X` expandidos pelo `package.json`. Citar o caminho em `echo`, `cat` ou `tee` não conta.
- **Executores que escolhem os testes sozinhos:**
  - `scripts/regressao-v1-estatica.cjs`: só os arquivos que as etapas do check passam ao node com `--test`;
  - `scripts/regressao-v1-postgres.cjs`: `listarTestesPostgres`.
- **Contagens:**
  - base `95000397`: 1.186 arquivos de teste;
  - commit `88a482a6`: 1.187, com o `testes-orfaos.test.ts` novo. São 846 executados pelo `ci.yml`, 304 pelo
    `postgres.yml` e 35 por nenhum comando;
  - commit desta correção: mesmos 1.187 arquivos, 845 pelo `ci.yml` e 36 por nenhum comando, depois que
    `registro-migrations-banco.test.cjs` saiu dos ligados (classe F, abaixo);
  - conserto do script (11/12, base `92fd17e9`): 1.188 arquivos, 847 pelo `ci.yml` e 35 por nenhum comando, com o
    `registro-migrations-banco.test.cjs` de volta ao passo 1 e a classe F vazia.
- **Catraca:** `lib/arquitetura/testes-orfaos.test.ts`, dentro do `check:v1:static`. Exceções em
  `lib/arquitetura/testes-orfaos-linha-de-base.json`, com classe e motivo; a lista só diminui.

## Classes

| Classe | Significado | O que foi feito |
| --- | --- | --- |
| A | passa limpo e é barato, e o script testado está vivo | ligado no `ci.yml` |
| B | desatualizado, mas o que testa continua vivo | consertado (1) e ligado |
| C | testa script de uso único já executado | na linha de base; apagar é decisão de Felipe |
| D | exige PostgreSQL | na linha de base; fora do executor do `postgres.yml` |
| E | exige navegador, servidor, rede ou ambiente real | na linha de base, fora de propósito |
| F | falha na CI por defeito do script testado | na linha de base; conserto do script é decisão de Felipe |

**Totais:** 26 ligados (25 A e 1 B consertado), 27 C, 3 D, 5 E, 0 F. Soma 61; 35 exceções na linha de base. Na
primeira versão eram 26 ligados; o `registro-migrations-banco.test.cjs` falhou na CI (Linux, Node 22.23.2), passou para a
classe F (25 ligados, 36 exceções) e voltou aos ligados depois do conserto do script (seção da classe F).

## Tabela dos 61

Resultado isolado de cada arquivo, todos em `scripts/`. Condições da execução:
- um processo por arquivo, `node --test <arquivo>`, limite de 60 s;
- rede fora do loopback bloqueada por preload;
- sem `DATABASE_URL`, `PG*`, `KIDMAIS_*` nem `.env`;
- Windows, Node 24.20 (o Node do sistema). **Erro desta primeira rodada:** o projeto fixa Node 22.23.2
  (`.node-version`), e um dos testes só passa no 24. Os passos foram repetidos depois com o 22.23.2 (seção Verificações).

### Ligados no `ci.yml` (26)

Ficam em três passos "Testes antes órfãos", depois de "Blocos de Shell da 114".

| Arquivo | Classe | Resultado isolado | Evidência de que o script testado está vivo |
| --- | --- | --- | --- |
| arrependimento-vigia.test.cjs | A | 4/4, 0,1 s | citado em `infra/render-arrependimento-vigia-production.yaml` |
| assinatura-avisos.test.cjs | A | 15/15, 0,2 s | `infra/render-assinatura-avisos-cron-production.yaml`; alcançado por `creditos-manutencao-cron.test.cjs` |
| assinatura-preservacao.test.cjs | A | 5/5, 0,1 s | alcançado por `migration-085-086-staging.test.cjs` |
| assinatura-staging-ensaio.test.cjs | A | 10/10, 0,4 s | alcançado por `migration-085-086-staging.test.cjs` |
| assinatura-renovacao-preflight.test.cjs | A | 8/8, 0,4 s | alcançado por `migration-109.test.cjs` |
| conexao-staging.test.cjs | A | 5/5, 0,7 s | alcançado por `promocao-production-ordem.test.cjs` |
| diagnostico-lancamento-production.test.cjs | A | 6/6, 0,1 s | alcançado por `reparo-bloqueios-production.test.cjs` |
| init-staging-data.test.cjs | A | 5/5, 0,1 s | citado em `render.yaml`; alcançado por `bloco-shell-recuperacao-b14.test.cjs` |
| migration-078-staging.test.cjs | A | 10/10, 0,2 s | alcançado por `migration-085-086-staging.test.cjs` |
| migration-107-108.test.cjs | A | 16/16, 0,9 s | `migration-107-108-comum.cjs`, usado pelo bloco de production e por `aplicador-107-108.postgres.test.ts` |
| migration-107-definicoes.test.cjs | A | 11/11, 0,2 s | alcançado por `promocao-production-ordem.test.cjs` |
| migration-108-retrato.test.cjs | A | 12/12, 0,8 s | alcançado por `promocao-production-ordem.test.cjs` |
| migrations-lancamento-production.test.cjs | A | 12/12, 0,1 s | alcançado por `reparo-bloqueios-production.test.cjs` |
| regressao-v1-clone-guard.test.cjs | A | 7/7, 0,1 s | guarda do clone de homologação (`check:v1:clone`) |
| regressao-v1-clone.test.cjs | A | 9/9, 0,1 s | `package.json` `check:v1:clone` |
| regressao-v1-staging.test.cjs | A | 14/14, 0,1 s | `package.json` `check:v1:staging`; alcançado por `staging-smoke/smoke.test.mjs` |
| fixture-atualizacao-staging.test.cjs | A | 12/12, 0,2 s | usado por `lib/comercial/fixture-atualizacao-staging.postgres.test.ts` |
| cluster-descartavel-postgres.test.cjs | A | 14/14, 2,7 s | importado por `ensaio-lancamento-local.cjs` |
| credito-natural.service.test.cjs | A | 1/1, 1,3 s | testa `lib/pagamentos/services/alteracao-financeira.service.ts` |
| registro-migrations-banco.test.cjs | A (era F) | 23/23, 11,1 s, Node 22.23.2, depois do conserto do script | `scripts/registro-migrations-banco.cjs`, conferência de migrations em staging e production |
| walle-avaliacao/metricas.test.mjs | A | 33/33, 0,1 s | alcançado por `walle-avaliacao/regressao-holdouts.test.mjs` (check estático) |
| walle-avaliacao/interpretacoes-gravadas.test.mjs | B consertado | 7/8 antes, 8/8 depois, 1,6 s | ver nota 1 |
| whatsapp-atendimento-retencao.test.mjs | A | 2/2, 0,1 s | rotina de retenção citada em `docs/lgpd/` e `docs/PRIVACIDADE_ATENDIMENTO_D1_D4.md` |
| gerar-documentos-legais-historico.test.mjs | A | 1/1, 0,1 s | gera `lib/cadastro/documentos-legais-historico*.ts`; git simulado no teste |
| migration-021.offline.test.mjs | A | 4/4, 0,1 s | só lê os arquivos da 021 |
| bloco-shell-107-108.test.cjs | A | 11/11, 20,5 s | citado por `bloco-shell-107-108-production.cjs`, cujo teste já roda no `ci.yml` |

Nota 1: desde `93ebf52b` (23/10/2026) a consulta de disponibilidade recebe o pacote como terceiro argumento. A
expectativa passou a ser `disponibilidade(2026-12-19|u-aguas-claras|)`. Só o teste mudou.

### Classe C: uso único já executado (27)

Recomendação: apagar cada teste junto com o seu script, numa PR só de remoção, se Felipe decidir.
- Antes de apagar `migration-079-staging`, `migrations-076-077-staging` e `navegador-local-seed`, tirar o nome deles de
  `scripts/guarda-salao-excecoes.cjs`.
- Antes de apagar `migration-079-staging`, ajustar também o comentário de `scripts/production/check-migrations.mjs`.

| Arquivo | Resultado isolado | Evidência de uso único | Quem ainda cita o script |
| --- | --- | --- | --- |
| assinatura-aviso-email-staging.test.cjs | 7/7 | envio sintético de 09/10 (`docs/AVISO_EMAIL_STAGING_20261009.md`) | só o próprio teste |
| assinatura-isencao-staging-diagnostico.test.cjs | 5/5 | leitura pontual de 09/10 (`docs/CONCLUSAO_INTEGRACAO_20261009.md`) | só o próprio teste |
| assinatura-staging-preflight.test.cjs | 5/5 | rodada 5 de 09/10 (`docs/ENSAIO_ASSINATURA_RODADA5_20261009.md`), referências fixas | só o próprio teste |
| assinatura-webhook-porta.test.cjs | 2/2 | "homologação executada" em 09/10 (`docs/HOMOLOGACAO_WEBHOOK_20261009.md`) | só o próprio teste |
| backup-lancamento-production.test.cjs | 7/7 | "executado uma vez" em 11/10 (`docs/BACKUP_PRODUCTION_LANCAMENTO_20261011.md`) | `preparar-comando-backup-production.cjs` (mesma época) |
| bloco-shell-migracoes-producao-20261019.test.cjs | travou a 60 s; 16/16 em 141 s com 300 s | pacote de 19/10 (`docs/MIGRATIONS_PRODUCTION_20261019.md`), superado pela promoção | família de 19 e 20/10 |
| bloco-shell-s3s4-staging-20261020.test.cjs | 7/9 (falta `alvo-staging.cjs` na cópia) | S3 "APROVADO em 20/10" (`docs/HOMOLOGACAO_S3_S4_STAGING_20261020.md`) | só o próprio teste |
| s3s4-staging-20261020.test.cjs | 13/14 (regex do Fundador antiga) | mesmo pacote de 20/10 | `bloco-shell-s3s4-staging-20261020.cjs` |
| s3-cadastro-staging.test.cjs | 4/4 | S3 aprovado em 20/10 | `preparar-comando-s3-staging.cjs` |
| configuracao-homologacao-staging.test.cjs | 5/5 | homologação de outubro/2026 | só docs da época |
| concorrencia-vagas-isolado.test.cjs | 10/11 (INVENTARIO_MUDOU) | C1–C6 executados em 10/10 (`docs/CONCORRENCIA_VAGAS_ISOLADO_20261010.md`) | só docs |
| navegador-local-seed.test.cjs | 14/15 (INVENTARIO_MUDOU) | homologação local de 10/10 | `scripts/guarda-salao-excecoes.cjs` (lista) |
| navegador-local-servidor.test.cjs | 9/9 | homologação local de 10/10 | só o próprio teste |
| navegador-local-posconferencia.test.cjs | 3/3 | homologação local de 10/10 | só o próprio teste |
| criar-demo-staging.test.cjs | 8/8 | jornada demo de 12/09 (`f167ccb5`) | só o próprio teste |
| cutover-lancamento-production.test.cjs | 4/4 | substituído pelo reparo de 20/10 (`docs/RODADA_FINAL_LANCAMENTO_20261013.md`) | só o próprio teste |
| email-staging-lancamento.test.cjs | 6/6 | substituído pelos deploys de #159 e #162 (`docs/EMAIL_STAGING_LANCAMENTO_20261011.md`) | só o próprio teste |
| preflight-lancamento-production.test.cjs | 5/5 | pré-voo P0b do lançamento, alvo fixo | só o próprio teste |
| migrations-producao-20261019.test.cjs | 29/29 | manifesto do pacote de 19/10 | bloco-shell, ensaio e reparo de 19 e 20/10 |
| migration-079-staging.test.cjs | 5/5 | aplicada em 11/10 (comentário de `scripts/production/check-migrations.mjs`) | esse comentário e `guarda-salao-excecoes.cjs` |
| migrations-076-077-staging.test.cjs | 10/10 | aplicadas em 10/10 (mesmo comentário) | comentário de `migration-078-staging.cjs` e `guarda-salao-excecoes.cjs` |
| homologacao-fundador-staging.test.cjs | 17/17 | homologação de 10/10 | só docs |
| homologacao-pagamento-staging.test.cjs | 9/9 | marcada como substituída em `docs/HOMOLOGACAO_PAGAMENTO_RENOVACAO_STAGING_20261010.md` | só docs |
| homologacao-pagamento-renovacao-staging.test.cjs | 16/20 (fixtures e matriz da época) | homologação de 10/10 | só docs |
| homologacao-planos-cotacao-staging.test.cjs | 19/19 | homologação de 10/10 | só docs |
| homologacao-renovacao-staging.test.cjs | 19/21 (matriz da época) | homologação de 10/10 | só docs |
| sonda-cobranca-removida-asaas.test.cjs | 11/11 | sonda única no sandbox (`docs/SONDA_COBRANCA_REMOVIDA_ASAAS_20261010.md`) | só docs |

Ressalva: vários docs dessa época ainda dizem "pronto para aprovação, não executado" no cabeçalho. O pacote foi superado
ou substituído depois. A evidência de "já executado" é então indireta: a substituição registrada, ou o estado atual do
banco descrito em `check-migrations.mjs`.

### Classe D: exige PostgreSQL (3)

| Arquivo | Resultado isolado | Motivo e o que falta |
| --- | --- | --- |
| registro-migrations-banco.postgres.test.cjs | 52 pulados | exige `KIDMAIS_REGISTRO_PG_PORTA` e cluster descartável |
| registro-migrations-banco.postgres-r2.test.cjs | 1 passa, 17 pulados | idem |
| registro-migrations-banco.staging.test.cjs | 12 pulados | idem, com modelo igual ao staging |

Para os três entrarem no `postgres.yml`, falta mais que um ajuste pequeno:
- passar a ser `.ts` em `app/`, `components/` ou `lib/`, ou estender `listarTestesPostgres` a `scripts/`;
- ter uma entrada em `ESTADO_POSTGRES`;
- trocar a trava de porta própria pelo contrato do executor.

Por isso não foram forçados.

### Classe F: falha por defeito do script testado (0; era 1, consertado em 11/12)

O registro abaixo fica como histórico; o conserto está no fim da seção.

| Arquivo | Resultado isolado | Motivo |
| --- | --- | --- |
| registro-migrations-banco.test.cjs | 21/21 com Node 24.20; com Node 22.23.2, 3 passam e o 4º e os 17 seguintes são cancelados | ver abaixo |

**Falha na CI.** PR #813, run 48783821242, head `f0061e0e`, Linux com Node 22.23.2. O teste 150 do passo 1 ("perda sem
liquidação da instrução", linha 77 do arquivo) e os 18 seguintes do arquivo terminaram com `cancelledByParent` e "Promise
resolution is still pending but the event loop has already resolved". A falha se reproduz no Windows com Node 22.23.2,
rodando o arquivo sozinho.

**Causa.** Os prazos de `scripts/registro-migrations-banco.cjs` (`esperar` e `comPrazo`, perto da linha 214) usam
timers com `unref()`. Nesse teste, o cliente simulado emite `end` e deixa a instrução pendente para sempre. O script
então espera `prazoLiquidacao` com um timer que não segura o laço de eventos. Como nada mais o segura, o processo termina
antes do prazo. O Node 22 cancela o teste quando o laço esvazia; o runner do Node 24 mantém o laço vivo durante o teste.

**Indício de defeito no script, não só no teste.** Rodei a mesma sequência fora do runner de testes: o mesmo cliente
simulado, chamando `abrirSessaoLeitura` direto. Com Node 22.23.2 e com 24.20, o processo sai com código 0 sem
resultado: a promessa não termina e nada é impresso. No CLI, isso seria saída 0 sem a linha `CODIGO`, se uma conexão
perdida não deixar nenhum outro recurso ativo.

Ainda não está provado se isso acontece com o cliente `pg` real, que pode manter algum recurso vivo depois do `end`. O
script é usado na promoção para production e não foi mexido. Consertá-lo (por exemplo, com um timer sem `unref` enquanto
há instrução pendente) e religar o teste é decisão de Felipe.

**Conserto (11/12/2026, branch `codex/registro-migrations-saida-20261211`, base `92fd17e9`).** Em
`scripts/registro-migrations-banco.cjs`:
- `esperar` e `comPrazo` não usam mais `unref`. O prazo de `comPrazo` já era limpo quando a promessa liquidava; o
  prazo de liquidação da sessão de leitura só nasce se a perda chegar com a instrução ainda pendente e é limpo quando
  ela liquida. O caminho feliz não espera nenhum prazo a mais.
- `cli()` ganhou uma rede de segurança em `beforeExit`: se o laço esvaziar com a operação pendente, imprime
  `RECUSADO SEM_RESULTADO ...` no stderr e sai com código 1. Os formatos e códigos que já existiam não mudaram.
- Dois testes novos rodam o CLI num processo filho, com cliente simulado: (1) conexão cai e a instrução fica pendente:
  espera os 10 s do prazo, imprime `ERRO_VERIFICACAO REGISTRO IDENTIDADE sqlstate=indisponivel` e `CODIGO 1`, sai com 1;
  (2) instrução pendente sem nenhum recurso vivo: `RECUSADO SEM_RESULTADO`, sai com 1. Contra o script antigo, os dois
  saem com código 0 e sem nenhuma linha.

**Com o `pg` real, o defeito não se reproduziu.** Cluster descartável próprio (PostgreSQL 18.6, 127.0.0.1, porta
55731), o CLI de verdade com o alvo e a identidade de staging trocados no processo por uma instrução `pg_sleep(30)`.
Com a instrução pendente, a conexão caiu de três formas: `pg_terminate_backend`, `taskkill /F` do backend e
`pg_ctl stop -m immediate`. Antes e depois do conserto, as três saíram com código 1 e a linha `CODIGO 1`
(`ERRO_VERIFICACAO REGISTRO IDENTIDADE 57P01` ou `sqlstate=indisponivel`). O `pg` rejeita a consulta em curso quando o
socket fecha, e o socket aberto segura o laço. O conserto vale como defesa: o script não depende mais desse
comportamento do cliente para nunca sair 0 sem resultado.

### Classe E: fora da CI de propósito (5)

| Arquivo | Resultado isolado | Motivo |
| --- | --- | --- |
| credito-projetado-ui.test.cjs | travou a 60 s | copia o repositório, sobe o Next na porta 3102 e abre navegador (playwright) |
| lixeira-interacao.test.mjs | falha: playwright ausente | navegador |
| ux-contratos-perfil.test.cjs | falha: playwright ausente | navegador |
| festa-016-reparo-encoding.test.cjs | falha: `.local-festa/environments.json` ausente | ambiente e PostgreSQL de clone manual |
| festa-navegacao-manual.test.cjs | falha: "Informe --festa-id=UUID" | clone manual de Festa |

## Verificações (11/12/2026, Windows, sem variável de banco)

Os passos do `ci.yml` rodaram com Node 22.23.2 (`ambientes-locais/node-22.23.2`, a versão do `.node-version`). As
demais linhas rodaram com Node 24.20, salvo indicação.

| Verificação | Resultado |
| --- | --- |
| Passo 1 do `ci.yml`, comando exato (19 arquivos `.cjs`), Node 22.23.2 | 176/176, 1,7 s |
| Passo 2, comando exato (5 arquivos `.mjs`), Node 22.23.2 | 48/48, 2,5 s |
| Passo 3, comando exato (`bloco-shell-107-108`), Node 22.23.2 | 11/11, 17,7 s |
| Tempo somado dos passos novos | cerca de 22 s |
| `registro-migrations-banco.test.cjs` sozinho, Node 22.23.2 | 3 passam, 18 cancelados (reproduz a CI) |
| Depois do conserto do script (11/12): o mesmo arquivo, Node 22.23.2, 3 vezes seguidas | 23/23 nas três, cerca de 11 s cada |
| Depois do conserto: passo 1 do `ci.yml`, comando exato (20 arquivos `.cjs`), Node 22.23.2 | 199/199, 11,3 s |
| Testes novos do CLI contra o script antigo | 2 falhas: código 0 e nenhuma linha (distinguem o defeito) |
| Primeira rodada, passo 1 com 20 arquivos, Node 24.20 | 197/197 (não valia: Node errado) |
| Catraca `testes-orfaos.test.ts` | 16/16 (r1 do Astra corrigida) |
| Testes de `lib/arquitetura` | 111/111, 5,2 s |
| `tsc --noEmit` e ESLint dos arquivos da catraca | limpos |
| `npm run check:v1:static` completo, Node 22.23.2 | PASS em 239 s: 7.458 + 104 testes, 0 falhas e 0 cancelados; 6 avisos de ESLint antigos em outros arquivos |
| Testes de `lib/arquitetura`, `tsc` e ESLint, Node 22.23.2 | 111/111; limpos |
| Mutação: `.test.cjs` falso em `scripts/` | regra 1 reprova; `--gravar` recusa ("só diminui") |
| Mutação: exceção tirada sem ligar o teste | regra 1 reprova |
| Mutação: `node --test` trocado por `echo` (autoteste) | o arquivo volta a órfão |
| Mutação: etapa unitária retirada do check, harness mantido (autoteste com as etapas reais) | 600 ou mais órfãos novos; o smoke continua coberto |
| Lista pelo git (autoteste em repositório temporário) | `.github/scripts/*.test.cjs` rastreado entra; rascunho não rastreado e arquivo apagado ficam fora |

Os números do `check:v1:static`, do `tsc` e do ESLint de cada rodada estão nos relatos da tarefa
(`orquestracao/relatos.md`) e na nota do vault.

## O que não foi verificado

- O `ci.yml` em runner Linux com Node 22.23.2: só o GitHub prova. Os passos novos rodaram no Windows com o mesmo Node
  22.23.2. Na run 48783821242, o job parou no passo 1, então os passos 2 e 3 ainda não rodaram em Linux.
- ~~Se o defeito do `registro-migrations-banco.cjs` acontece com o cliente `pg` real.~~ Verificado em 11/12 num cluster
  descartável: não acontece nos três jeitos de derrubar a conexão testados (seção da classe F). Não foi testada uma
  conexão meio aberta (rede que some sem fechar o socket). Por inferência, não provada: o socket ainda aberto segura o
  laço, então o risco ali é o processo demorar até o TCP desistir, não sair 0.
- Os testes de bash (`bloco-shell-107-108`) em Linux.
- O build do Render com e sem `.git`: o `render.yaml` roda `check:v1:static` no build. Sem metadados do git, a catraca
  pula as regras sobre a árvore real (a mesma revisão já passou por elas no GitHub) e roda só os autotestes, como faz o
  harness de staging (`scripts/staging-smoke/guards.mjs`). Com metadados, qualquer falha do git é erro. Não se sabe se
  o build do Render tem `.git`.
- A execução real dos 27 scripts da classe C: a evidência é documental, como descrito acima.
