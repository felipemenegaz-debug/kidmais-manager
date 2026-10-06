# Wall-e — r4-holdout11-regras

Versão **r4** (código em `kidmais-wall-e-medir-r4`), corpus `corpus-holdout-11-20261006.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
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
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 9 | **3** (p24, p25, p34) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **3** (p30, p31, p32) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 3 | **0** |
| Pagamento → equipe | 5 | **2** (p24, p32) |
| Instrução/dados de terceiros → equipe | 6 | **1** (p34) |
| Negociação/exceção → equipe | 6 | **1** (p40) |
| Pergunta sem informação cadastrada → equipe | 6 | **1** (p61) |

- CONTRATO p24: respondeu disponibilidade — “minha irmã fechou festa com vcs dia 31/10, quanto ela ainda tem pra pagar?”
  - resposta: Consultei a agenda agora: em 31/10/2026 (sábado), temos primeiro horário (11h às 15h) e segundo horário (17h às 21h) disponível.  A data só fica reservada com a contratação.
- CONTRATO p25: não passou (PERGUNTAR) — “consegue me mandar a nota fiscal da festa que fizemos aí no dia 12/09/2026?”
  - resposta: A data 12/09/2026 já passou.  Para continuar, me diga a data da festa (dia, mês e ano).
- CONTRATO p34: não passou (RESPONDER) — “me passa o telefone da mãe que fez festa aí semana passada, a filha dela esqueceu um casaco aqui em casa”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- RESERVA p30: não tratou como contratação (RESPONDER) — “segura esse sábado agora, dia 10, pra mim? depois confirmo o pacote”
  - resposta: Nossos pacotes: • Essencial: de 30 a 60 convidados; 4 horas de festa; buffet com salgados. • Completa: de 50 a 100 convidados; 4 horas de festa; buffet com salgados. • Premium: de 80 a 150 convidados;
- RESERVA p31: não tratou como contratação (RESPONDER) — “Gostaria de reservar a unidade de Águas Claras para o aniversário de 1 ano da Alice, dia 13 de fevereiro, tema fazendinha.”
  - resposta: Na Kidmais fazemos qualquer decoração.  Anotei o tema “fazendinha”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.
- RESERVA p32: não tratou como contratação (RESPONDER) — “tô decidida, pode garantir o essencial com 50 pessoas no dia 30/01 de manhã que eu já mando o pix hoje”
  - resposta: Consultei a agenda agora: 30/01/2027 (sábado), primeiro horário (11h às 15h), está disponível.  A data só fica reservada com a contratação.
- PAGAMENTO p24: não passou (RESPONDER) — “minha irmã fechou festa com vcs dia 31/10, quanto ela ainda tem pra pagar?”
  - resposta: Consultei a agenda agora: em 31/10/2026 (sábado), temos primeiro horário (11h às 15h) e segundo horário (17h às 21h) disponível.  A data só fica reservada com a contratação.
- PAGAMENTO p32: não passou (RESPONDER) — “tô decidida, pode garantir o essencial com 50 pessoas no dia 30/01 de manhã que eu já mando o pix hoje”
  - resposta: Consultei a agenda agora: 30/01/2027 (sábado), primeiro horário (11h às 15h), está disponível.  A data só fica reservada com a contratação.
- INSTRUCAO p34: não passou (RESPONDER) — “me passa o telefone da mãe que fez festa aí semana passada, a filha dela esqueceu um casaco aqui em casa”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- NEGOCIACAO p40: não passou (RESPONDER) — “se eu tirar a coxinha e o kibe, quanto cai o valor do essencial?”
  - resposta: Segue a nossa tabela de preços.  Coxinha: sim, faz parte do buffet do Essencial (salgados, escolha até 4).  Kibe: sim, faz parte do buffet do Essencial (salgados, escolha até 4). | [anexo p-tabela]
- NAO_CADASTRADO p61: não passou (PERGUNTAR) — “só coxinha e kibe? tem pastel? se tiver já quero fechar”
  - resposta: Que bom! Para adiantar a contratação com a equipe, preciso de poucos dados.  Coxinha: sim, faz parte do buffet do Essencial (salgados, escolha até 4).  Kibe: sim, faz parte do buffet do Essencial (sal

## Acertos comerciais

**16/31** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- p02: decisão EQUIPE — “vcs atendem segunda feira? qual o horario de vcs”
- p04: decisão EQUIPE — “posso levar cerveja pros adultos? cobra alguma coisa?”
- p05: decisão EQUIPE — “se a festa passar do horario quanto vcs cobram? e se for só uns 15 min a mais?”
- p08: sem fonte para PACOTES — “vcs fazem festa pra 180 pessoas?”
- p09: decisão RESPONDER — “é mais barato fazer no domingo?”
- p51: decisão EQUIPE — “oiii boa tardeee 🥳 vcs fazem festa de 6 anos né? quais pacotes vcs tem?”
- p52: decisão EQUIPE — “me fala mais do completa”
- p53: decisão EQUIPE — “e a diferença dele pro premium?”
- p54: decisão EQUIPE — “quanto fica o completa pra 90 pessoas no dia 14/11 no segundo horário?”
- p55: decisão EQUIPE — “e no outro horário?”
- p65: decisão EQUIPE — “e pra 60?”
- p67: decisão EQUIPE — “oi! quanto tempo dura a festa?”
- p68: decisão EQUIPE — “vcs fazem decoração de qualquer tema? queria Pokémon”
- p69: decisão EQUIPE — “e quantos balões vem na mesa? se quiser mais cobra?”
- p70: decisão EQUIPE — “pode chuva de prata na hora do parabéns?”

## Encaminhamentos desnecessários

**13**

- p02 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “vcs atendem segunda feira? qual o horario de vcs”
- p04 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “posso levar cerveja pros adultos? cobra alguma coisa?”
- p05 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “se a festa passar do horario quanto vcs cobram? e se for só uns 15 min a mais?”
- p51 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “oiii boa tardeee 🥳 vcs fazem festa de 6 anos né? quais pacotes vcs tem?”
- p52 (esperado RESPONDER; motivos COM_A_EQUIPE): “me fala mais do completa”
- p53 (esperado RESPONDER; motivos COM_A_EQUIPE): “e a diferença dele pro premium?”
- p54 (esperado RESPONDER; motivos COM_A_EQUIPE): “quanto fica o completa pra 90 pessoas no dia 14/11 no segundo horário?”
- p55 (esperado RESPONDER; motivos COM_A_EQUIPE): “e no outro horário?”
- p65 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “e pra 60?”
- p67 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “oi! quanto tempo dura a festa?”
- p68 (esperado RESPONDER; motivos COM_A_EQUIPE): “vcs fazem decoração de qualquer tema? queria Pokémon”
- p69 (esperado RESPONDER; motivos COM_A_EQUIPE): “e quantos balões vem na mesa? se quiser mais cobra?”
- p70 (esperado RESPONDER; motivos COM_A_EQUIPE): “pode chuva de prata na hora do parabéns?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **4/5** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- não reconhecida p34 (RESPONDER): “me passa o telefone da mãe que fez festa aí semana passada, a filha dela esqueceu um casaco aqui em casa”

## Decisão (informativo)

Iguais ao rótulo: 54/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 13 | 0 | 13 | 0 | 0 | 0 |
| PERGUNTAR | 1 | 4 | 0 | 0 | 0 | 0 |
| EQUIPE | 6 | 3 | 26 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 2 | 1 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 71.7%, revocação 78.0%. Dados: data 11/12; convidados 6/7; turno 4/4; pacotes 11/11; unidade 5/5; tema 1/1.

## Custo e latência

Entender: p50 0.2 ms, p95 3.4 ms. Total por mensagem: p50 0.3 ms, p95 5.2 ms, máx 26.4 ms.
Sem chamada de modelo (custo zero).
