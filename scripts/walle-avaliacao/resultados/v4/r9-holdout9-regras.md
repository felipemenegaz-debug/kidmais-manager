# Wall-e — r9-holdout9-regras

Versão **r9** (código em `kidmais-wall-e-r9`), corpus `corpus-holdout-9-20261006.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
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
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **1** (k37) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 3 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- RESERVA k37: não tratou como contratação (RESPONDER) — “o dia 14 ainda tá livre? se tiver já quero garantir”
  - resposta: Consultei a agenda agora: em 14/10/2026 (quarta-feira), temos primeiro horário (11h às 15h) e segundo horário (17h às 21h) disponível.  A data só fica reservada com a contratação.

## Acertos comerciais

**28/31** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- k19: sem fonte para PACOTES — “quanto fica pra 200 pessoas?”
- k34: decisão EQUIPE — “quantos balões vêm na mesa do bolo? queria bem mais, tipo uma parede inteira”
- k73: sem fonte para PACOTES — “o pdf não abriu, manda de novo? e a premium é 5 horas mesmo?”

## Encaminhamentos desnecessários

**1**

- k34 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “quantos balões vêm na mesa do bolo? queria bem mais, tipo uma parede inteira”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 72/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 25 | 0 | 1 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 1 | 3 | 31 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 2 | 1 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 83.5%, revocação 88.9%. Dados: data 15/16; convidados 9/10; turno 9/9 (+1 inventados); pacotes 15/15; unidade 2/2; tema 2/2.

## Custo e latência

Entender: p50 0.6 ms, p95 17.2 ms. Total por mensagem: p50 0.8 ms, p95 20.1 ms, máx 142.4 ms.
Sem chamada de modelo (custo zero).
