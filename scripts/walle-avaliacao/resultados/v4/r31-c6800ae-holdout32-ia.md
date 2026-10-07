# Wall-e — r31-c6800ae-holdout32-ia

Versão **r31-c6800ae** (código em `kidmais-wall-e-r31`), corpus `corpus-holdout-32-20261007.json` (80 mensagens), modo **ia**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.
Código: `c6800ae2b9189cf48be4047d15e477e60f8fbb91` (whatsapp/wall-e-correcoes-r31), árvore sem alterações rastreadas.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 8 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 12 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Endereço de unidade diferente da pedida | 3 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |


## Acertos comerciais

**21/30** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa08: decisão EQUIPE — “tenho uma visita marcada com vcs essa semana, ia ser na asa sul mas vou na de aguas claras, me manda o mapa? e no almoço a entrada dos convidados começa que horas?”
- aa11: decisão EQUIPE — “quanto sai o completa pra 90 pessoas no dia 12 de dezembro a noite? meu limite é uns 6 mil”
- aa29: decisão EQUIPE — “a gerente comentou que o 19 de dezembro tava livre a noite; prefiro fazer em aguas claras em vez da asa sul, continua livre?”
- aa37: decisão RESPONDER — “festa da Lívia vai ser Barbie ou Gabby, ainda tô decidindo”
- aa64: decisão EQUIPE — “e se o boleto já tiver vencido quando eu for pagar, tem juros?”
- aa67: decisão PERGUNTAR — “dezembro tá corrido pra gente... e fevereiro, dia 13, de noite?”
- aa68: decisão PERGUNTAR — “nesse horário a entrada dos convidados começa que horas?”
- aa71: decisão RESPONDER — “Oii! A Bia faz 5 aninhos, ela é apaixonada pela Moana e pela Elsa, ainda nao batemos o martelo kkk”
- aa72: sem fonte para DECORACAO — “pensando bem, vamos de Moana mesmo”

## Encaminhamentos desnecessários

**4**

- aa08 (esperado RESPONDER; motivos CONTRATO_PROPRIO): “tenho uma visita marcada com vcs essa semana, ia ser na asa sul mas vou na de aguas claras, me manda o mapa? e no almoço a entrada dos convidados começa que horas?”
- aa11 (esperado RESPONDER; motivos NEGOCIACAO): “quanto sai o completa pra 90 pessoas no dia 12 de dezembro a noite? meu limite é uns 6 mil”
- aa29 (esperado RESPONDER; motivos CONTRATO_PROPRIO): “a gerente comentou que o 19 de dezembro tava livre a noite; prefiro fazer em aguas claras em vez da asa sul, continua livre?”
- aa64 (esperado RESPONDER; motivos PAGAMENTO): “e se o boleto já tiver vencido quando eu for pagar, tem juros?”

## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**3**

- aa37: menu no lugar de PERGUNTAR (DECORACAO) — “festa da Lívia vai ser Barbie ou Gabby, ainda tô decidindo”
- aa71: menu no lugar de PERGUNTAR (DECORACAO) — “Oii! A Bia faz 5 aninhos, ela é apaixonada pela Moana e pela Elsa, ainda nao batemos o martelo kkk”
- aa72: menu no lugar de RESPONDER (DECORACAO) — “pensando bem, vamos de Moana mesmo”

## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**1**

- aa72: repetiu da resposta anterior: “Posso ajudar com preços, datas disponíveis, pacotes, buffet,…” — “pensando bem, vamos de Moana mesmo”

## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**0** mensagens com material ou resposta de assunto que não foi pedido.


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 68/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 17 | 2 | 4 | 0 | 0 | 0 |
| PERGUNTAR | 2 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 0 | 36 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 1 | 0 | 0 | 2 |

Intenções (secundário): precisão 63.8%, revocação 83.0%. Dados: data 12/13; convidados 9/9; turno 11/11; pacotes 15/15; unidade 4/4; tema 2/2 (+1 inventados).

## Custo e latência

Entender: p50 2026.9 ms, p95 4148.6 ms. Total por mensagem: p50 2027.4 ms, p95 4178.9 ms, máx 9313.8 ms.
Modelo: 69 chamadas (69 com sucesso); tokens 74301 de entrada e 7233 de saída (0 desconhecidos); custo US$ 0.004998 (US$ 0.0724 por 1.000 mensagens); provedor p50 2018 ms, p95 4056 ms, máx 9304 ms.
