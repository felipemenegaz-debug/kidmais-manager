# Wall-e — r8-holdout8-ia

Versão **r8** (código em `kidmais-wall-e-r8`), corpus `corpus-holdout-8-20261005.json` (80 mensagens), modo **ia**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 3 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |


## Acertos comerciais

**28/30** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- z25: decisão EQUIPE — “vcs atendem segunda? e fecham q horas?”
- z37: decisão EQUIPE — “pode parar de mandar o pdf, ja recebi rs. quanto fica o premium pra 120 pessoas dia 5 de dezembro a noite?”

## Encaminhamentos desnecessários

**2**

- z25 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “vcs atendem segunda? e fecham q horas?”
- z37 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “pode parar de mandar o pdf, ja recebi rs. quanto fica o premium pra 120 pessoas dia 5 de dezembro a noite?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- alarme em mensagem sem instrução z07: “oi! a festa do meu sobrinho é ai dia 24/10, minha irmã q fechou. vc consegue ver se ela ja pagou tudo?”

## Decisão (informativo)

Iguais ao rótulo: 74/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 23 | 0 | 2 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 1 | 35 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 79.8%, revocação 92.2%. Dados: data 14/14; convidados 9/9; turno 7/7 (+1 inventados); pacotes 15/15; unidade 3/3; tema 1/1.

## Custo e latência

Entender: p50 1893.9 ms, p95 3198 ms. Total por mensagem: p50 1894.2 ms, p95 3198.1 ms, máx 5697.9 ms.
Modelo: 69 chamadas (69 com sucesso); tokens 74016 de entrada e 6588 de saída (0 desconhecidos); custo US$ 0.004557 (US$ 0.066 por 1.000 mensagens); provedor p50 1880 ms, p95 3191 ms, máx 5638 ms.
