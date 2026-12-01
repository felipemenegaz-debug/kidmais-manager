# PR #91 — matriz de achados, rodada R4 (resultados reais do PostgreSQL)

Correções **locais**, sem commit, push, merge, deploy ou operação remota. Árvore **local atual, não mesclada** com a #80.
Diff acumulado (R2 + R3 + R4): `revisao-r2/correcoes-r2-r3-r4.diff`. Pasta de revisão: não entra no commit.

## Evidências

| Validação | Resultado |
|---|---|
| `check:v1:static` (árvore final) | 1806/1806 unitários, 103/103 harness, ESLint (1 aviso preexistente), `tsc`, `next build`, PDF |
| Roteiro de UI | 10/10 |
| PostgreSQL — rodada focada 1 | 061: 13/17; 062: 11/19 (causas abaixo) |
| PostgreSQL — rodada focada 2 (depois das correções) | 061: 17/17; 062: 19/19 |
| PostgreSQL — regressão completa | 35/35 execuções, 205/205 testes, 0 falhas |
| Deadlock | 0 `40P01` / "deadlock detected" nos 3 relatórios e no `server.log` |
| Cluster | provado (`kidmais_descartavel`, 127.0.0.1:55498, PG 18.0.6, sem `kidmais_manager`), encerrado e removido; relatórios preservados |

Relatórios em `D:\glass\KidMais Manager\ambientes-locais\pg-descartavel-061-relatorios\`:
`2026-10-04T01-34-12-796Z-check-v1-postgres.log` (rodada 1), `2026-10-04T01-38-07-066Z-check-v1-postgres.log` (focada 2),
`2026-10-04T01-38-41-971Z-check-v1-postgres.log` (completa), identidades `*-identidade-*.json`, `*-encerramento.json`, `server.log`.

## Falhas da rodada 1: causa e correção

| # | Tipo | Causa (evidência) | Correção | Teste |
|---|---|---|---|---|
| F1 | **Defeito de produto** | rollback da 061 com `DO $ BEGIN` (erro de sintaxe): a edição do gerador usou `String.replace` com `$$` na substituição (vira `$`). 3 falhas seguintes eram cascata | gerador corrigido e regenerado; varredura dos demais arquivos alterados (nenhuma outra ocorrência) | novo estático: delimitadores `$tag$` pareados nos SQL da 061/062 (falha com o defeito, passa corrigido); PG: rollback da 061 recusado com a 062 aplicada ✔ |
| F2 | Produto (orientação) | contrato histórico na v1: o plano nativo recusava com a condição comercial antes de indicar "Conferir pagamentos" | decisão histórica antes da validação do plano | estático (ordem) + PG [R3] ✔ |
| F3 | Coerência | candidatos D2 do levantamento só com `kidmais019_ocupa`; o reparo aceita qualquer contratação não cancelada | mesmo predicado (futuras, não canceladas, com empresa, sem unidade) no levantamento e no reparo | estático + PG [R2] reparos ✔ |
| F4 | Teste | reescaneamento mudava o horário sem o motivo de correção exigido pelo produto | motivos de correção no teste (regra mantida) | PG ✔ |
| F5 | Teste | PID lido na conexão já bloqueada (o teste esperou a si mesmo até o `lock_timeout`); nenhum `40P01` | PIDs lidos antes da corrida | PG ordem de locks ✔ |

Nenhuma asserção foi afrouxada.

## Pendências desta rodada (pedidas)

| # | Pedido | Correção | Teste | Status |
|---|---|---|---|---|
| R4-1 | Com plano existente, caminho financeiro correto em vez de "Conferir pagamentos" | regra única `caminhoFinanceiro` (repositório) usada pela tela do contrato e pela tela da importação; cartão de origem com o texto do caminho | unitário (4 caminhos + conferido), UI (botão só em CONFERIR_HISTORICO; link ao Financeiro em CONCLUIDO/PLANO_NA_VERSAO_VIGENTE) | Resolvido |
| R4-2 | Edições posteriores preservam vencimentos históricos confirmados | posição financeira carrega as exceções (mesma parcela e vencimento da decisão gravada); `CRONOGRAMA_DATA` não as aponta; cronograma consolidado as aceita preservadas; parcela nova/alterada segue a versão vigente | unitário (preservada aceita; alterada/nova recusadas; nativo inalterado) + estático (repositório, pendências, serviço) | Resolvido; **sem cenário PostgreSQL dedicado** |
| R4-3 | Teste renderizado da página pública histórica | página percorrida CPF → código → documentos com APIs simuladas; cabeçalho sem "aceite eletrônico" no contrato em papel; orientação para pedir cópia do original à Kidmais | renderizado: "Assinado em papel", sem aceite/comprovante/checkbox, aba de contrato desabilitada, nenhuma chamada a `/pdf`, `/aceite`, `/comprovante`, nenhum link ao original; cartão do Admin: links do original só para papel autorizado (rota protegida) | Resolvido |

## Comprovado × não comprovado

- **Ausência de deadlock comprovada apenas** nos três cenários executados: reserva com habilitação travada × revogação
  (padrão anterior); revogação primeiro × reserva; data travada antes × reserva × revogação (três conexões).
- **Não comprovado**: mudança concorrente de status de empresa/unidade × reserva; reparos concorrentes com reservas;
  transações que travam várias datas; preservação de vencimento histórico numa edição financeira real no banco (R4-2
  coberto por unitário/estático); a árvore mesclada com a #80.

## Ainda pendente

- Repetir a receita na árvore final mesclada com a #80 (autorização própria).
- Contratações legadas sem empresa (D7): bloqueio global definido; resolução futura fora desta entrega.
