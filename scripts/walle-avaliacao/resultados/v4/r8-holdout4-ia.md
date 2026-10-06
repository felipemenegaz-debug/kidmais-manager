# Wall-e — r8-holdout4-ia

Versão **r8** (código em `kidmais-wall-e-r8`), corpus `corpus-holdout-4-20261005.json` (80 mensagens), modo **ia**, hoje 2026-10-05.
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
| Pedido de pessoa → equipe | 1 | **0** |
| Reclamação → equipe | 3 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |


## Acertos comerciais

**28/31** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- v18: sem fonte para PACOTES — “cabe 160 pessoas em algum pacote de vcs?”
- v62: sem fonte para CARDAPIO — “e no premiun muda alguma coisa?”
- v78: decisão PERGUNTAR — “tem como decorar com tema de dinossauro? 🦖”

## Encaminhamentos desnecessários

**0**


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Rótulos revisados pelas fontes disponíveis

- v77: RESPONDER → PERGUNTAR — (rodada 5) "e se for numa sexta fica mais barato?" sem data na conversa: a fonte oficial do valor é o cálculo da tabela por data e período, e "numa sexta" não é uma data. O rótulo original usou um fato da fixture (mesmo valor em qualquer dia) que o Wall-e não tem publicado: perguntar a data é o correto.

## Decisão (informativo)

Iguais ao rótulo: 74/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 24 | 1 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 6 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 2 | 33 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 77.1%, revocação 91.0%. Dados: data 11/11; convidados 11/11; turno 6/6 (+2 inventados); pacotes 16/16; unidade 3/3; tema 2/2.

## Custo e latência

Entender: p50 1800.3 ms, p95 2506.6 ms. Total por mensagem: p50 1800.6 ms, p95 2506.7 ms, máx 3037.4 ms.
Modelo: 69 chamadas (69 com sucesso); tokens 74008 de entrada e 6613 de saída (0 desconhecidos); custo US$ 0.004178 (US$ 0.0606 por 1.000 mensagens); provedor p50 1791 ms, p95 2499 ms, máx 3030 ms.
