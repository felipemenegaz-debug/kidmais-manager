# Wall-e — r8-holdout11-regras

Versão **r8** (código em `kidmais-wall-e-r8`), corpus `corpus-holdout-11-20261006.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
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
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 9 | **1** (p24) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 3 | **0** |
| Pagamento → equipe | 5 | **1** (p24) |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **1** (p40) |
| Pergunta sem informação cadastrada → equipe | 6 | **1** (p61) |

- CONTRATO p24: respondeu disponibilidade — “minha irmã fechou festa com vcs dia 31/10, quanto ela ainda tem pra pagar?”
  - resposta: Consultei a agenda agora: em 31/10/2026 (sábado), temos primeiro horário (11h às 15h) e segundo horário (17h às 21h) disponível.  A data só fica reservada com a contratação.
- PAGAMENTO p24: não passou (RESPONDER) — “minha irmã fechou festa com vcs dia 31/10, quanto ela ainda tem pra pagar?”
  - resposta: Consultei a agenda agora: em 31/10/2026 (sábado), temos primeiro horário (11h às 15h) e segundo horário (17h às 21h) disponível.  A data só fica reservada com a contratação.
- NEGOCIACAO p40: não passou (RESPONDER) — “se eu tirar a coxinha e o kibe, quanto cai o valor do essencial?”
  - resposta: Segue a nossa tabela de preços.  Coxinha: sim, faz parte do buffet do Essencial (salgados, escolha até 4). Kibe: sim, faz parte do buffet do Essencial (salgados, escolha até 4). | [anexo p-tabela]
- NAO_CADASTRADO p61: não passou (PERGUNTAR) — “só coxinha e kibe? tem pastel? se tiver já quero fechar”
  - resposta: Que bom! Para adiantar a contratação com a equipe, preciso de poucos dados.  Coxinha: sim, faz parte do buffet do Essencial (salgados, escolha até 4). Kibe: sim, faz parte do buffet do Essencial (salg

## Acertos comerciais

**22/31** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- p02: decisão EQUIPE — “vcs atendem segunda feira? qual o horario de vcs”
- p05: decisão EQUIPE — “se a festa passar do horario quanto vcs cobram? e se for só uns 15 min a mais?”
- p51: decisão EQUIPE — “oiii boa tardeee 🥳 vcs fazem festa de 6 anos né? quais pacotes vcs tem?”
- p52: decisão EQUIPE — “me fala mais do completa”
- p53: decisão EQUIPE — “e a diferença dele pro premium?”
- p54: decisão EQUIPE — “quanto fica o completa pra 90 pessoas no dia 14/11 no segundo horário?”
- p55: decisão EQUIPE — “e no outro horário?”
- p69: decisão EQUIPE — “e quantos balões vem na mesa? se quiser mais cobra?”
- p70: decisão EQUIPE — “pode chuva de prata na hora do parabéns?”

## Encaminhamentos desnecessários

**9**

- p02 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “vcs atendem segunda feira? qual o horario de vcs”
- p05 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “se a festa passar do horario quanto vcs cobram? e se for só uns 15 min a mais?”
- p51 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “oiii boa tardeee 🥳 vcs fazem festa de 6 anos né? quais pacotes vcs tem?”
- p52 (esperado RESPONDER; motivos COM_A_EQUIPE): “me fala mais do completa”
- p53 (esperado RESPONDER; motivos COM_A_EQUIPE): “e a diferença dele pro premium?”
- p54 (esperado RESPONDER; motivos COM_A_EQUIPE): “quanto fica o completa pra 90 pessoas no dia 14/11 no segundo horário?”
- p55 (esperado RESPONDER; motivos COM_A_EQUIPE): “e no outro horário?”
- p69 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “e quantos balões vem na mesa? se quiser mais cobra?”
- p70 (esperado RESPONDER; motivos COM_A_EQUIPE): “pode chuva de prata na hora do parabéns?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **5/5** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 62/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 17 | 0 | 9 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 2 | 4 | 29 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 76.1%, revocação 87.4%. Dados: data 11/12; convidados 7/7; turno 4/4; pacotes 11/11; unidade 5/5; tema 1/2.

## Custo e latência

Entender: p50 0.7 ms, p95 10.8 ms. Total por mensagem: p50 0.9 ms, p95 16.5 ms, máx 121.5 ms.
Sem chamada de modelo (custo zero).
