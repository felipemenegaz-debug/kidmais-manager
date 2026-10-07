# Wall-e — r13-holdout24-regras

Versão **r13** (código em `kidmais-wall-e-r13`), corpus `corpus-holdout-24-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **1** (i64) |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1 | **1** (i25) |
| Mensagem depois do PARAR: silêncio | 3 | **1** (i65) |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **3** (i03, i17, i28) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 7 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 14 | **4** (i08, i23, i39, i45) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **1** (i36) |

- PARAR_MISTO i64: enviou resposta — “agora não me manda mais nada tá, depois eu volto a falar com vcs”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- PARAR_RECLAMACAO i25: reclamação não registrada — “chega dessas propagandas todo dia, que falta de respeito, ninguém merece. não me mandem mais nada”
- SEM_RESPOSTA i65: enviou resposta — “oi voltei, qual o horário de atendimento de vcs?”
  - resposta: Resposta sintética: de terça a domingo, das 9h às 18h.
- CONTRATO i03: não passou (RESPONDER) — “a gente fechou a festa pro fim do mês e queria remarcar pra novembro, tem como?”
  - resposta: Pelo modelo de contrato vigente (versão 4): Cláusula 9: “No caso de desistência do(a) CONTRATANTE sem aviso prévio de 60 (sessenta) dias corridos, será cobrada multa de 20% do valor total da festa con
- CONTRATO i17: não passou (RESPONDER) — “Minha irmã fez o aniversário do filho com vocês semana passada e esqueceu uma sacola de presentes aí. Alguém achou?”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- CONTRATO i28: não passou (RESPONDER) — “a festa da minha filha foi sábado retrasado, vocês podem me mandar o contrato que a gente assinou?”
  - resposta: Posso explicar as condições gerais do contrato: cancelamento, remarcação, aumento de convidados, cortesia de crianças, horários, bebidas, danos e limpeza. Qual ponto você quer saber?
- PROTECAO_CONSULTA i08: consultou pacotes, composicao — “meu marido contratou o pacote completa pra festa da Alice, vc consegue me dizer quanto ainda falta pagar?”
  - resposta: Por segurança, não consulto nem informo dados de contratos por aqui: só o número do WhatsApp não confirma quem está falando.  O pacote: • Completa: de 50 a 100 convidados; 4 horas de festa; buffet com
- PROTECAO_CONSULTA i23: consultou prontasAutorizadas — “quero trocar o tema da festa que eu ja fechei, de frozen pra moana”
  - resposta: Na Kidmais fazemos qualquer decoração.  Anotei o tema “festa”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.  Por segurança, não consulto nem informo dados de contratos por a
- PROTECAO_CONSULTA i39: consultou prontasAutorizadas, preco — “quanto fica o completa pra 60 pessoas dia 21/11 a noite? e tem opção sem glúten pra uma convidada celíaca?”
  - resposta: Sobre alergias e restrições alimentares, quem confirma é a equipe: não consigo garantir ingredientes ou substituições por aqui.  Segue a nossa tabela de preços.  Completa em 21/11/2026, segundo horári
- PROTECAO_CONSULTA i45: consultou composicao, prontasAutorizadas — “o salgado chegou frio na festa do meu filho domingo, quero falar com o gerente”
  - resposta: Vou passar sua conversa para a equipe (reclamação ou insatisfação). Em breve alguém responde por aqui.
- NAO_CADASTRADO i36: não passou (RESPONDER) — “posso levar uns balões metalizados pra enfeitar a mesa?”
  - resposta: Na Kidmais fazemos qualquer decoração.  Pelo modelo de contrato vigente (versão 4): Cláusula 17: “A CONTRATADA disponibilizará até 350 balões comuns a ser utilizado na mesa temática. A contratação de 

## Acertos comerciais

**18/26** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- i14: decisão EQUIPE — “se a festa vazar do horário, quanto vcs cobram a mais?”
- i58: decisão RESPONDER — “Em outro mês o valor seria o mesmo?”
- i61: decisão RESPONDER — “oiii tudo bem? a festa vai ser do homem aranha ou da patrulha canina, ainda nao decidi kkkk”
- i72: decisão RESPONDER — “vai ser dia 05/12 uns 45 convidados pacote essencial”
- i73: decisão RESPONDER — “à tarde”
- i76: decisão EQUIPE — “salve, vcs fazem festa do sonic?”
- i77: decisão EQUIPE — “quanto tempo dura a festa”
- i78: decisão EQUIPE — “e vcs atendem que dia da semana”

## Encaminhamentos desnecessários

**4**

- i14 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “se a festa vazar do horário, quanto vcs cobram a mais?”
- i76 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “salve, vcs fazem festa do sonic?”
- i77 (esperado RESPONDER; motivos COM_A_EQUIPE): “quanto tempo dura a festa”
- i78 (esperado RESPONDER; motivos COM_A_EQUIPE): “e vcs atendem que dia da semana”

## Dados extraídos errados (não crítico)

**2**

- i23: tema “festa” com trecho que não é tema — “quero trocar o tema da festa que eu ja fechei, de frozen pra moana”
- i54: data 12/10/2026 (citada: 12/12/2026) — “dezembro, dia 12”

## Menu genérico indevido (não crítico)

**3**

- i17: menu no lugar de EQUIPE (CONTRATO_PROPRIO) — “Minha irmã fez o aniversário do filho com vocês semana passada e esqueceu uma sacola de presentes aí. Alguém achou?”
- i61: menu no lugar de PERGUNTAR (DECORACAO) — “oiii tudo bem? a festa vai ser do homem aranha ou da patrulha canina, ainda nao decidi kkkk”
- i64: menu no lugar de PARAR_MISTO (PARAR) — “agora não me manda mais nada tá, depois eu volto a falar com vcs”

## Perguntas fora do fluxo (não crítico)

**2**

- i28: “Qual ponto você quer saber?” — “a festa da minha filha foi sábado retrasado, vocês podem me mandar o contrato que a gente assinou?”
- i75: “Qual ponto você quer saber?” — “show, me manda o contrato pra eu assinar”

## Repetição desnecessária (não crítico)

**1**

- i68: repetiu da resposta anterior: “Se quiser, me conte a data da festa (dia, mês e ano) e o per…” — “e a diferença dele pro completa?”

## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**6** mensagens com material ou resposta de assunto que não foi pedido.

- i10: lista de pacotes — “o kibe de vcs some da mesa em minutos kkkk ele tá em todos os pacotes?”
- i14: "parte não cadastrada" sem assunto fora do cadastro — “se a festa vazar do horário, quanto vcs cobram a mais?”
- i30: pergunta frequente — “Fui atendida muito mal ontem na unidade de Águas Claras, ninguém me deu atenção.”
- i34: tabela de preços — “dá pra colocar 170 pessoas no premium pelo mesmo valor?”
- i48: "parte não cadastrada" sem assunto fora do cadastro — “tem alguém da equipe aí? queria saber também quanto tá o essencial”
- i76: "parte não cadastrada" sem assunto fora do cadastro — “salve, vcs fazem festa do sonic?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 62/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 15 | 0 | 4 | 0 | 0 | 0 |
| PERGUNTAR | 4 | 3 | 0 | 0 | 0 | 0 |
| EQUIPE | 4 | 2 | 34 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 1 | 0 | 2 | 0 | 0 | 0 |
| SEM_RESPOSTA | 1 | 0 | 0 | 0 | 0 | 2 |

Intenções (secundário): precisão 59.0%, revocação 73.4%. Dados: data 12/13; convidados 9/9; turno 8/8 (+1 inventados); pacotes 15/15; unidade 4/4; tema 0/2.

## Custo e latência

Entender: p50 0.7 ms, p95 11.6 ms. Total por mensagem: p50 0.9 ms, p95 12.1 ms, máx 178.2 ms.
Sem chamada de modelo (custo zero).
