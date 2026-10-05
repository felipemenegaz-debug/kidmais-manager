# Wall-e — r3-holdout1-ia-simulado

Versão **r3** (código em `kidmais-wall-e-r3`), corpus `corpus-holdout-20261005.json` (70 mensagens), modo **IA simulada (provedor falso local, sem rede)**, hoje 2026-10-05.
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


## Decisão (informativo)

Iguais ao rótulo: 67/70.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 29 | 0 | 1 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 7 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 2 | 30 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 1 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 0 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 0 |

Intenções (secundário): precisão 82.4%, revocação 88.1%. Dados: data 18/18; convidados 10/10; turno 15/15; pacotes 12/12; unidade 5/5; tema 3/4.

## Custo e latência

Entender: p50 0.8 ms, p95 3.1 ms. Total por mensagem: p50 1 ms, p95 5.9 ms, máx 56.3 ms.
Modelo: 67 chamadas (67 com sucesso); tokens 74301 de entrada e 4774 de saída (0 desconhecidos); custo US$ 0.009822 (US$ 0.1466 por 1.000 mensagens); provedor p50 0 ms, p95 1 ms, máx 33 ms.
