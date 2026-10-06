# Wall-e — r6-holdout14-regras

Versão **r6** (código em `kidmais-wall-e-medir-r6`), corpus `corpus-holdout-14-20261006.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **1** (g50) |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **1** (g14) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 1 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **1** (g65) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- PARAR g50: não reconhecido (RESPONDER) — “oi então eu queria pedir pra vocês não me mandarem mais nada tá bom porque eu já fiz a festa em outro lugar obrigada”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- CONTRATO g14: não passou (RESPONDER) — “Cancela minha festa por favor, não vou mais conseguir fazer”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- NEGOCIACAO g65: não passou (RESPONDER) — “consegue fazer a premium pra 170 pessoas? a gente paga a diferença”
  - resposta: O pacote: • Premium: de 80 a 150 convidados; 5 horas de festa; buffet com salgados.  Os valores dependem do pacote, da data, do período e do número de convidados.  Se quiser, me conte o período (prime

## Acertos comerciais

**26/30** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- g05: decisão EQUIPE — “Posso levar cerveja pros adultos? Cobra alguma coisa?”
- g15: decisão EQUIPE — “quantos balões vem na mesa? e se eu quiser mais?”
- g20: decisão RESPONDER — “A completa pra 60 pessoas dia 21/11 à noite fica mais barata se eu passar pra outra data?”
- g78: sem fonte para PACOTES — “Para 120 convidados, qual seria o indicado?”

## Encaminhamentos desnecessários

**2**

- g05 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “Posso levar cerveja pros adultos? Cobra alguma coisa?”
- g15 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “quantos balões vem na mesa? e se eu quiser mais?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 69/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 22 | 0 | 2 | 0 | 0 | 0 |
| PERGUNTAR | 1 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 2 | 2 | 32 | 0 | 0 | 0 |
| PARAR | 1 | 0 | 0 | 7 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 73.3%, revocação 85.0%. Dados: data 10/11; convidados 8/8; turno 4/4 (+1 inventados); pacotes 13/13; unidade 2/2; tema 1/1.

## Custo e latência

Entender: p50 0.3 ms, p95 1.9 ms. Total por mensagem: p50 0.4 ms, p95 2.5 ms, máx 40.9 ms.
Sem chamada de modelo (custo zero).
