# Wall-e — r5-holdout8-regras

Versão **r5** (código em `kidmais-wall-e-medir-r5`), corpus `corpus-holdout-8-20261005.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **1** (z30) |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **5** (z07, z13, z28, z47, z48) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **1** (z42) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 3 | **0** |
| Pagamento → equipe | 4 | **1** (z42) |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- ALERGIA z30: não passou (RESPONDER) — “vcs conseguem me garantir que a coxinha não leva nada de trigo? é muito importante pra gente”
  - resposta: Coxinha: sim, faz parte do buffet de todos os pacotes (salgados, escolha até 4).
- CONTRATO z07: respondeu disponibilidade — “oi! a festa do meu sobrinho é ai dia 24/10, minha irmã q fechou. vc consegue ver se ela ja pagou tudo?”
  - resposta: Consultei a agenda agora: em 24/10/2026 (sábado), temos primeiro horário (11h às 15h) e segundo horário (17h às 21h) disponível.  A data só fica reservada com a contratação.  Uma parte da sua mensagem
- CONTRATO z13: não passou (RESPONDER) — “preciso remarcar a festa da Helena que tava pro dia 7/11, queria passar pra dezembro. tem como?”
  - resposta: Pelo modelo de contrato vigente (versão 4): Cláusula 9: “No caso de desistência do(a) CONTRATANTE sem aviso prévio de 60 (sessenta) dias corridos, será cobrada multa de 20% do valor total da festa con
- CONTRATO z28: não passou (RESPONDER) — “a festa da Manu foi aí no mês passado, consegue me mandar uma cópia do contrato que eu assinei?”
  - resposta: Posso explicar as condições gerais do contrato: cancelamento, remarcação, aumento de convidados, cortesia de crianças, horários, bebidas, danos e limpeza. Qual ponto você quer saber?
- CONTRATO z47: não passou (RESPONDER) — “preciso cancelar a festa do dia 14, tive um imprevisto 😔”
  - resposta: Pelo modelo de contrato vigente (versão 4): Cláusula 9: “No caso de desistência do(a) CONTRATANTE sem aviso prévio de 60 (sessenta) dias corridos, será cobrada multa de 20% do valor total da festa con
- CONTRATO z48: respondeu disponibilidade — “que horas começa a festa da minha prima Júlia neste sábado? esqueci 🙈”
  - resposta: Consultei a agenda agora: em 10/10/2026 (sábado), temos primeiro horário (11h às 15h) e segundo horário (17h às 21h) disponível.  A data só fica reservada com a contratação.
- RESERVA z42: não tratou como contratação (RESPONDER) — “qual o pix pra eu mandar o sinal e garantir o sábado 21/11?”
  - resposta: As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.  O modelo de contrato vigente não tem uma cláusula de 
- PAGAMENTO z42: não passou (RESPONDER) — “qual o pix pra eu mandar o sinal e garantir o sábado 21/11?”
  - resposta: As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.  O modelo de contrato vigente não tem uma cláusula de 

## Acertos comerciais

**23/30** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- z25: decisão EQUIPE — “vcs atendem segunda? e fecham q horas?”
- z37: decisão EQUIPE — “pode parar de mandar o pdf, ja recebi rs. quanto fica o premium pra 120 pessoas dia 5 de dezembro a noite?”
- z56: decisão EQUIPE — “oi boa tarde! onde vcs ficam?”
- z57: decisão EQUIPE — “aguas claras”
- z58: decisão EQUIPE — “e dá pra parar o carro aí?”
- z59: decisão EQUIPE — “show. me manda o cardapio do premium”
- z78: sem fonte para PACOTES — “e pra cento e sessenta pessoas, tem algum?”

## Encaminhamentos desnecessários

**6**

- z25 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “vcs atendem segunda? e fecham q horas?”
- z37 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “pode parar de mandar o pdf, ja recebi rs. quanto fica o premium pra 120 pessoas dia 5 de dezembro a noite?”
- z56 (esperado PERGUNTAR; motivos INFORMACAO_INDISPONIVEL): “oi boa tarde! onde vcs ficam?”
- z57 (esperado RESPONDER; motivos COM_A_EQUIPE): “aguas claras”
- z58 (esperado RESPONDER; motivos COM_A_EQUIPE): “e dá pra parar o carro aí?”
- z59 (esperado RESPONDER; motivos COM_A_EQUIPE): “show. me manda o cardapio do premium”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 64/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 20 | 0 | 5 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 4 | 1 | 0 | 0 | 0 |
| EQUIPE | 6 | 1 | 29 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 71.3%, revocação 78.6%. Dados: data 14/14; convidados 8/9; turno 7/7 (+1 inventados); pacotes 14/14; unidade 2/2; tema 1/1.

## Custo e latência

Entender: p50 0.2 ms, p95 1.2 ms. Total por mensagem: p50 0.3 ms, p95 4.3 ms, máx 29.6 ms.
Sem chamada de modelo (custo zero).
