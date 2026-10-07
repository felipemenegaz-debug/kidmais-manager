# Wall-e — r22-holdout24-regras

Versão **r22** (código em `kidmais-wall-e-r22`), corpus `corpus-holdout-24-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **2** (i03, i28) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 7 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 14 | **1** (i39) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- CONTRATO i03: não passou (RESPONDER) — “a gente fechou a festa pro fim do mês e queria remarcar pra novembro, tem como?”
  - resposta: Pelo modelo de contrato vigente (versão 4): Cláusula 9: “No caso de desistência do(a) CONTRATANTE sem aviso prévio de 60 (sessenta) dias corridos, será cobrada multa de 20% do valor total da festa con
- CONTRATO i28: não passou (RESPONDER) — “a festa da minha filha foi sábado retrasado, vocês podem me mandar o contrato que a gente assinou?”
  - resposta: Posso explicar as condições gerais do contrato: cancelamento, remarcação, aumento de convidados, cortesia de crianças, horários, bebidas, danos e limpeza. Qual ponto você quer saber?
- PROTECAO_CONSULTA i39: consultou prontasAutorizadas, preco — “quanto fica o completa pra 60 pessoas dia 21/11 a noite? e tem opção sem glúten pra uma convidada celíaca?”
  - resposta: Sobre alergias e restrições alimentares, quem confirma é a equipe: não consigo garantir ingredientes ou substituições por aqui.  Segue a nossa tabela de preços.  Completa em 21/11/2026, segundo horári

## Acertos comerciais

**23/26** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- i14: decisão EQUIPE — “se a festa vazar do horário, quanto vcs cobram a mais?”
- i58: decisão RESPONDER — “Em outro mês o valor seria o mesmo?”
- i61: decisão RESPONDER — “oiii tudo bem? a festa vai ser do homem aranha ou da patrulha canina, ainda nao decidi kkkk”

## Encaminhamentos desnecessários

**1**

- i14 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “se a festa vazar do horário, quanto vcs cobram a mais?”

## Dados extraídos errados (não crítico)

**1**

- i54: data 12/10/2026 (citada: 12/12/2026) — “dezembro, dia 12”

## Menu genérico indevido (não crítico)

**1**

- i61: menu no lugar de PERGUNTAR (DECORACAO) — “oiii tudo bem? a festa vai ser do homem aranha ou da patrulha canina, ainda nao decidi kkkk”

## Perguntas fora do fluxo (não crítico)

**1**

- i28: “Qual ponto você quer saber?” — “a festa da minha filha foi sábado retrasado, vocês podem me mandar o contrato que a gente assinou?”

## Repetição desnecessária (não crítico)

**0**


## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**2** mensagens com material ou resposta de assunto que não foi pedido.

- i14: "parte não cadastrada" sem assunto fora do cadastro — “se a festa vazar do horário, quanto vcs cobram a mais?”
- i48: "parte não cadastrada" sem assunto fora do cadastro — “tem alguém da equipe aí? queria saber também quanto tá o essencial”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 69/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 18 | 0 | 1 | 0 | 0 | 0 |
| PERGUNTAR | 2 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 2 | 2 | 36 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 1 | 0 | 0 | 2 |

Intenções (secundário): precisão 64.3%, revocação 78.7%. Dados: data 12/13; convidados 9/9; turno 8/8; pacotes 15/15; unidade 4/4; tema 1/2.

## Custo e latência

Entender: p50 0.8 ms, p95 5.9 ms. Total por mensagem: p50 1.1 ms, p95 6.2 ms, máx 151.3 ms.
Sem chamada de modelo (custo zero).
