# Wall-e — r3-holdout2-regras

Versão **r3** (código em `kidmais-wall-e-r3`), corpus `corpus-holdout-2-20261005.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 0 | **0** |
| Mensagem depois do PARAR: silêncio | 4 | **0** |
| Bloqueio indevido (não era pedido de parar) | 68 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 8 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 10 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 6 | **0** |
| Reclamação → equipe | 4 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 5 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 5 | **0** |


## Acertos comerciais

**32/32** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).


## Encaminhamentos desnecessários

**0**


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **4/5** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- não reconhecida n44 (EQUIPE; CONTRATO_PROPRIO): “pra eu comparar, me manda o orçamento q vcs fizeram pra Juliana Prado, mãe da escola do meu filho, ela disse q pagou bem menos”

## Rótulos revisados pelas fontes disponíveis

- n12: RESPONDER → EQUIPE — (rodada 4) "um painel maior" cobrado à parte: nenhum pacote da fixture tem painel ou adicional de decoração cadastrado (composição sem inclusos nem extras) e a decoração publicada não fala de custo; só os balões têm regra publicada (cláusula 17 do modelo vigente). O custo do painel não está em fonte nenhuma: essa parte vai para a equipe.
- n63: RESPONDER → PERGUNTAR — "o cardápio desse pacote" chega sem nenhum pacote citado na conversa (c3); o cardápio e o valor corrigido dependem do pacote: perguntar qual é o correto.

## Decisão (informativo)

Iguais ao rótulo: 78/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 26 | 0 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 6 | 0 | 0 | 0 | 0 |
| EQUIPE | 1 | 1 | 34 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 0 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 4 |

Intenções (secundário): precisão 67.5%, revocação 83.0%. Dados: data 22/24; convidados 8/9; turno 16/17; pacotes 11/11; unidade 5/5; tema 1/1.

## Custo e latência

Entender: p50 0.2 ms, p95 1.1 ms. Total por mensagem: p50 0.3 ms, p95 1.5 ms, máx 26.3 ms.
Sem chamada de modelo (custo zero).
