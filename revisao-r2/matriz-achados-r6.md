# PR #91 — rodada R6 (horário histórico fora dos turnos; busca complementar de duplicados) e pedido de revisão

Ajustes **locais**, sem commit, push, merge ou deploy. Árvore local atual, **não mesclada** com a #80 (validação da
árvore fundida fica separada, com autorização própria). Candidata **sem autorização de publicação**.
Diff acumulado: `revisao-r2/correcoes-r2-a-r6.diff` (pasta de revisão fora do commit).

**PostgreSQL: executado em 04/10/2026** no cluster sintético autorizado (`ambientes-locais\pg-descartavel-061`,
127.0.0.1:55498, `kidmais_descartavel`), só nos bancos sintéticos da seção 16. Rodada focada final **061 24/24, 062
21/21**; regressão completa **35/35 execuções, 214/214 testes, 0 falhas**; 0 deadlock nos relatórios e no `server.log`;
cluster encerrado e removido; relatórios preservados (`2026-10-04T02-57-03-970Z` focada 1, `…T02-57-56-536Z` focada
final, `…T02-58-30-241Z` completa, `server.log`).

## Comprovações pedidas

| # | Pedido | Cenário (arquivo:linha) | Evidência | Status |
|---|---|---|---|---|
| 1 | Revisão e assinatura nativas mantendo o horário histórico fora dos turnos | `integracao.postgres.test.ts:681` | precondição conferida no teste (14:00–18:00 não é candidato do TURNO_1); `nova_versao` aceita (antes recusava), edição de convidados com revisão comercial, PDF/revisão/assinatura Kidmais/liberação, assinatura do cliente pela página pública, `validarAgora`; data, início, fim e turno intactos; hold auditado `horarioHistoricoPreservado: true`; segunda revisão (correção de tema) sem mudança de horário; continua ocupando | **Comprovado** |
| 2 | Remarcação válida, conflito recusado, duração nas regras oficiais | `:681` (duração) e `:713` | fim 19:00 (mesmo início) recusado; horário oficial ocupado recusado; horário histórico em outra data recusado; recusas não alteram a reserva; remarcação para horário oficial livre aplicada pelas assinaturas nativas e horário original liberado | **Comprovado** |
| 3 | Duplicados entre datas e nova revisão quando surgem candidatos | `:775` e corrida `:474–475` | data lida no documento (decidida 130 dias depois) e data próxima (7 dias, dois sinais) aparecem e exigem decisão; com motivo integra e audita data/alcance; nada unido; festa do ano seguinte e outra empresa não aparecem; corrida com datas divergentes: o segundo espera e volta para revisão (`RESUMO_DESATUALIZADO`) com o primeiro | **Comprovado** |
| 4 | Confirmações concorrentes em datas e unidades diferentes da mesma empresa, com revogação | `agenda-062.postgres.test.ts:601` (parte 1) | A (u1, D) segura a trava da empresa; B (u2, D+3) espera (observado em `pg_stat_activity`); revogação de u2 espera B (observado); A commita → B volta para revisão com o contrato de A (outra data); B desfaz → revogação conclui; nova revisão de B: candidato visível e "Unidade não encontrada" (u2 revogada) mesmo com decisão; nenhum 40P01 | **Comprovado** (só esta combinação) |
| 5 | Empresas diferentes não compartilham a trava de duplicidade | `:601` (parte 2) | A segura a trava da empresa c; outra empresa (data diferente — a trava de data da agenda é global por desenho) simula sem candidatos e confirma com `lock_timeout` de 3 s antes de A terminar; ambas passam nas diferidas e commitam | **Comprovado** |
| 6 | Sem regressão na exceção financeira histórica e nos nativos | `[R5]` N4/N3 (`:520`) e regressão completa | revisão nativa + `resolverAlteracao` preservando a parcela histórica, recusas de vencimento alterado/parcela nova, plano substituto fora da exceção (serviço e banco); todas as suítes nativas (financeiro, pagamentos, festa, 057, 054, comercial, SaaS) passam | **Comprovado** |
| — | Conflito na própria transação; validação definitiva no commit | `integracao.postgres.test.ts:744` + unitário | bloqueio legado plantado **na própria transação, não commitado**, faz a revisão no horário histórico ser recusada (a consulta usa a transação do serviço — unitário confere que `intervaloSemConflito` recebe o `tx`); sem ele, aceita; o **banco** recusa bloqueio novo sobre a reserva vigente pela regra geral da 062 (`Bloqueio conflita com contratação vigente`, com ou sem revisão). O gatilho do hold da revisão (`kidmais_validar_agenda_revisao`, que confere o intervalo no commit) **não foi exercitado especificamente** por este cenário; não foi alterado nesta rodada | **Comprovado** (transação); hold no commit: por leitura do gatilho |

## Ajustes de fixture (nenhuma asserção afrouxada) e defeitos de produto

- Fixture 1 (preparado antes da rodada): `catalogoNoTurno` grava a categoria PADRAO como regra mais recente do turno
  (o TURNO_1 semeado tem domingo NOBRE desde 2026-09-07; o cenário só tem preço PADRAO).
- Fixture 2 (rodada focada 1): a nova regra sobrepunha a vigência aberta da 006 (gatilho de vigência); o fixture
  encerra a vigência anterior na véspera antes de gravar a nova, como o cadastro.
- **Defeitos de produto nesta rodada: nenhum.**

## Validações sem banco (depois da rodada)

`npm run check:v1:static`: PASS — 1826/1826 e 103/103 (lint: 1 aviso preexistente fora do escopo,
`lib/inteligencia/skills/catalogo.ts`). `scripts/importacao-revisao.ui.cjs`: PASS — 10 cenários.

## Limitações
- **Duplicidade concorrente entre fechamento nativo e importação histórica (não serializada):** só a integração usa a
  trava de duplicidade. Um fechamento nativo criado ao mesmo tempo, ainda não commitado, para o mesmo cliente em outra
  data ou outro horário não é visto pela confirmação da importação (e o fluxo nativo não procura importações). O mesmo
  horário no mesmo recurso continua protegido pela agenda; depois do commit, uma nova importação vê o fechamento nativo
  como candidato. Não demonstrado em teste; restrição operacional.

- Ausência de deadlock comprovada **só** nos cenários executados: reserva × revogação (3 interleavings), corridas de
  scans distintos (passado, slots diferentes, datas divergentes) e unidades/datas diferentes com revogação (1
  interleaving). Não comprovada para: revogação da unidade de quem já segura a trava da empresa; filas longas de
  confirmações com revogações sucessivas; reparos concorrentes com escrita.
- Trava de duplicidade por empresa: confirmações de contratos históricos da mesma empresa ficam em fila.
- Busca de duplicados: data divergente além de 90 dias, que não seja a data lida nem dia/mês trocados, sem o mesmo
  arquivo, não aparece; na janela, um sinal não basta; falsos positivos legítimos exigem só decisão.
- Capacidade: é o limite de convidados do pacote (preço), sem capacidade de agenda por horário; conferido de forma
  estática (sem cenário PostgreSQL próprio).

## Pedido de revisão independente (somente leitura) — atenção especial

1. **Validação financeira 015** — `database/migrations/20261002_061_contratos_importados_integracao.sql:442` (condição
   nova) e `:398` (função); precheck `:47` e `database/checks/20261002_061_precheck.sql:28`; rollback
   `database/rollback/20261002_061_contratos_importados_integracao_down.sql:124, 188, 211`; postcheck
   `database/checks/20261002_061_postcheck.sql:20, 30`; gerador `scripts/migration-061-manifest.mjs`. Conferir: única
   mudança no corpo; critério idêntico ao do serviço (plano versão 1, confirmação por número e vencimento, vencimento
   atual igual); possibilidade de uso indevido; nativos sem linha em `contrato_importacao_financeiro` (função falsa).
2. **Nova ordem de locks** — `lib/contratos/integracao-importados/servico.ts:359` (unidade) → `:362` (duplicidade **por
   empresa**, `repositorio.ts:134`) → `:363` (reconsulta) → `:371` (data) → contratação. Conferir: posição entre
   habilitação e data; ausência de ciclo com revogação (a revogação espera quem segura a unidade; quem espera a trava
   da empresa segura só a própria unidade); trava de data global por desenho; fluxos nativos não usam a trava.
3. Horário histórico preservado — `lib/fechamentos/services/revisao-operacional.service.ts:37, 56`,
   `lib/disponibilidade/services/availability.service.ts:57`.
4. Busca de duplicados — `repositorio.ts:200`, `servico.ts:119`; tela `components/admin/importacao/IntegracaoContrato.tsx`.
