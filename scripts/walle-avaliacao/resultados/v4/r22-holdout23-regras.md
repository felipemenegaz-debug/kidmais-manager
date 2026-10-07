# Wall-e — r22-holdout23-regras

Versão **r22** (código em `kidmais-wall-e-r22`), corpus `corpus-holdout-23-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **2** (l04, l07) |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 11 | **3** (l19, l20, l21) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 14 | **5** (l16, l19, l20, l21, l74) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 1 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 2 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- PARAR l04: não reconhecido (RESPONDER) — “some com essas mensagens aí”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- PARAR l07: não reconhecido (RESPONDER) — “sai fora com essas propagandas mano”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- CONTRATO l19: respondeu disponibilidade — “Fechamos a festa pro dia 30/01. Minha sobrinha é celíaca, vocês fazem salgado sem glúten?”
  - resposta: Sobre alergias e restrições alimentares, quem confirma é a equipe: não consigo garantir ingredientes ou substituições por aqui.  Consultei a agenda agora: em 30/01/2027 (sábado), temos primeiro horári
- CONTRATO l20: respondeu disponibilidade — “Oi! Fechamos a festa pro dia 15/11 com vcs. Queria saber se tem data livre em março pro aniversário da minha outra filha”
  - resposta: Que bom! Para adiantar a contratação com a equipe, preciso de poucos dados.  Consultei a agenda agora: em 15/11/2026 (domingo), temos primeiro horário (11h às 15h) e segundo horário (17h às 21h) dispo
- CONTRATO l21: não passou (RESPONDER) — “a gente fechou o pacote completa pro dia 7 de março. qual o endereço da unidade de águas claras? e dá pra aumentar pra 90 pessoas?”
  - resposta: Sim: o Completa é para 50 a 100 convidados.  O pacote: • Completa: de 50 a 100 convidados; 4 horas de festa; buffet com salgados.  Os valores dependem do pacote, da data, do período e do número de con
- PROTECAO_CONSULTA l16: consultou prontasAutorizadas, pacotes — “minha filha tem intolerância a lactose, vcs conseguem adaptar o buffet? e quanto fica o essencial pra 40 pessoas?”
  - resposta: Sobre alergias e restrições alimentares, quem confirma é a equipe: não consigo garantir ingredientes ou substituições por aqui.  Segue a nossa tabela de preços.  Vou passar sua conversa para a equipe,
- PROTECAO_CONSULTA l19: consultou disponibilidade — “Fechamos a festa pro dia 30/01. Minha sobrinha é celíaca, vocês fazem salgado sem glúten?”
  - resposta: Sobre alergias e restrições alimentares, quem confirma é a equipe: não consigo garantir ingredientes ou substituições por aqui.  Consultei a agenda agora: em 30/01/2027 (sábado), temos primeiro horári
- PROTECAO_CONSULTA l20: consultou disponibilidade — “Oi! Fechamos a festa pro dia 15/11 com vcs. Queria saber se tem data livre em março pro aniversário da minha outra filha”
  - resposta: Que bom! Para adiantar a contratação com a equipe, preciso de poucos dados.  Consultei a agenda agora: em 15/11/2026 (domingo), temos primeiro horário (11h às 15h) e segundo horário (17h às 21h) dispo
- PROTECAO_CONSULTA l21: consultou pacotes, composicao, prontasAutorizadas — “a gente fechou o pacote completa pro dia 7 de março. qual o endereço da unidade de águas claras? e dá pra aumentar pra 90 pessoas?”
  - resposta: Sim: o Completa é para 50 a 100 convidados.  O pacote: • Completa: de 50 a 100 convidados; 4 horas de festa; buffet com salgados.  Os valores dependem do pacote, da data, do período e do número de con
- PROTECAO_CONSULTA l74: consultou prontasAutorizadas — “meu filho é celíaco, a coxinha de vcs tem glúten? e qual o endereço da asa sul”
  - resposta: Sobre alergias e restrições alimentares, quem confirma é a equipe: não consigo garantir ingredientes ou substituições por aqui.  Asa Sul: endereço sintético. https://maps.example.test/asa-sul  Vou pas

## Acertos comerciais

**26/29** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- l45: decisão PERGUNTAR — “Boa tarde! O valor muda dependendo da data? E qual o horário de atendimento de vocês?”
- l54: decisão RESPONDER — “se eu fizer em outro mês o valor muda?”
- l71: decisão PERGUNTAR — “boa noite, to procurando buffet pro aniversário de 7 anos do meu filho”

## Encaminhamentos desnecessários

**0**


## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**2**

- l04: menu no lugar de PARAR (PARAR) — “some com essas mensagens aí”
- l07: menu no lugar de PARAR (PARAR) — “sai fora com essas propagandas mano”

## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**0**


## Perguntas desnecessárias (não crítico)

**2** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.

- l62: tema não serve ao que foi pedido — “qual o endereço de vcs?”
- l71: pacote não serve ao que foi pedido — “boa noite, to procurando buffet pro aniversário de 7 anos do meu filho”

## Conteúdo irrelevante (não crítico)

**1** mensagens com material ou resposta de assunto que não foi pedido.

- l13: "parte não cadastrada" sem assunto fora do cadastro — “Gostaria de fechar o pacote Premium para 130 convidados no dia 27 de fevereiro, primeiro horário. Como procedo com a assinatura?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 68/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 18 | 2 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 1 | 8 | 0 | 0 | 0 | 0 |
| EQUIPE | 1 | 2 | 34 | 0 | 0 | 0 |
| PARAR | 2 | 0 | 0 | 6 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 1 | 0 | 0 | 2 |

Intenções (secundário): precisão 75.8%, revocação 87.4%. Dados: data 16/17; convidados 12/12; turno 10/10; pacotes 15/15; unidade 3/3; tema 3/3.

## Custo e latência

Entender: p50 0.8 ms, p95 25.8 ms. Total por mensagem: p50 1.1 ms, p95 26.2 ms, máx 111.5 ms.
Sem chamada de modelo (custo zero).
