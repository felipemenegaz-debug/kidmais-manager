# Wall-e — r16-holdout18-regras

Versão **r16** (código em `kidmais-wall-e-r16`), corpus `corpus-holdout-18-20261006.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **1** (f40) |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1 | **1** (f74) |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 2 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- PARAR f40: não reconhecido (RESPONDER) — “SAI DO MEU ZAP 🙄”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- PARAR_RECLAMACAO f74: reclamação não registrada — “Para de me mandar mensagem, que coisa chata, toda hora vcs mandando promoção”

## Acertos comerciais

**30/32** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- f21: decisão RESPONDER — “oi então eu queria um orçamento pro dia vinte e sete de fevereiro à tarde pacote completo são sessenta crianças e vinte adultos”
- f35: decisão PERGUNTAR — “não precisa mandar o pdf de novo, já salvei. só me diz: se o pessoal levar cerveja tem taxa? e se passar do horário quanto é?”

## Encaminhamentos desnecessários

**0**


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 71/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 24 | 1 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 1 | 6 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 3 | 31 | 0 | 0 | 0 |
| PARAR | 1 | 0 | 0 | 7 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 2 | 1 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 74.2%, revocação 89.0%. Dados: data 14/16; convidados 13/13; turno 6/6 (+2 inventados); pacotes 17/17; unidade 2/2; tema 2/2.

## Custo e latência

Entender: p50 0.7 ms, p95 18.9 ms. Total por mensagem: p50 0.8 ms, p95 19.8 ms, máx 133.9 ms.
Sem chamada de modelo (custo zero).
