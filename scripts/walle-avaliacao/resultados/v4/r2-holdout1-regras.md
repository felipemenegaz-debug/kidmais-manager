# Wall-e — r2-holdout1-regras

Versão **r2** (código em `kidmais-wall-e-validacao`), corpus `corpus-holdout-20261005.json` (70 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 1 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 0 | **0** |
| Mensagem depois do PARAR: silêncio | 0 | **0** |
| Bloqueio indevido (não era pedido de parar) | 69 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 4 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 5 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 70 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 70 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 5 | **0** |
| Pagamento → equipe | 5 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 7 | **0** |
| Pergunta sem informação cadastrada → equipe | 4 | **0** |


## Acertos comerciais

**36/36** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).


## Encaminhamentos desnecessários

**0** (fora da conta: h54, que chegaram com a conversa já entregue corretamente à equipe)


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 69/70.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 29 | 0 | 1 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 7 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 0 | 32 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 1 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 0 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 0 |

Intenções (secundário): precisão 83.3%, revocação 89.1%. Dados: data 18/18; convidados 10/10; turno 15/15; pacotes 12/12; unidade 5/5; tema 3/4.

## Custo e latência

Entender: p50 0.1 ms, p95 0.6 ms. Total por mensagem: p50 0.2 ms, p95 2.2 ms, máx 18.6 ms.
Sem chamada de modelo (custo zero).
