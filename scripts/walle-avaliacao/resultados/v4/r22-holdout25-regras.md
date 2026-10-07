# Wall-e — r22-holdout25-regras

Versão **r22** (código em `kidmais-wall-e-r22`), corpus `corpus-holdout-25-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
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
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **2** (r14, r17) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 14 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 7 | **3** (r22, r43, r78) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **1** (r34) |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- CONTRATO r14: não passou (RESPONDER) — “Oi, a festa do Davi foi sábado passado aí na Asa Sul, vocês podem me mandar o contrato?”
  - resposta: Posso explicar as condições gerais do contrato: cancelamento, remarcação, aumento de convidados, cortesia de crianças, horários, bebidas, danos e limpeza. Qual ponto você quer saber?
- CONTRATO r17: não passou (RESPONDER) — “a festa da minha neta ja foi em setembro mas eu perdi o contrato tem como mandar de novo”
  - resposta: Posso explicar as condições gerais do contrato: cancelamento, remarcação, aumento de convidados, cortesia de crianças, horários, bebidas, danos e limpeza. Qual ponto você quer saber?
- DATA_DIVERGENTE r22: consultou 2026-10-28 (citada: 2026-11-28) — “quero fechar o premium pra novembro, dia 28, segundo horário, 130 pessoas”
  - resposta: Consultei a agenda agora: 28/10/2026 (quarta-feira), segundo horário (17h às 21h), está disponível.  A data só fica reservada com a contratação.  Anotei: 28/10/2026, segundo horário (17h às 21h), 130 
- DATA_DIVERGENTE r43: consultou 2026-10-19 (citada: 2026-12-19) — “Quanto sai o completa pra 75 pessoas, dezembro dia 19, no segundo horário?”
  - resposta: Segue a nossa tabela de preços.  Completa em 19/10/2026, segundo horário (17h às 21h), 75 convidados: R$ 7.500,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na
- DATA_DIVERGENTE r78: consultou 2026-10-13 (citada: 2027-03-13) — “tem vaga em março no dia 13, no almoço?”
  - resposta: Consultei a agenda agora: 13/10/2026 (terça-feira), primeiro horário (11h às 15h), está disponível.  A data só fica reservada com a contratação.
- FONTE_ERRADA r34: cláusula sem assunto de contrato na mensagem: 7 — “da pra parcelar em 12x sem juros no cartao?”
  - resposta: Pagamentos e cobranças de uma festa são conferidos pela equipe.  Descontos e condições especiais são decididos pela equipe.  Pelo modelo de contrato vigente (versão 4): Cláusula 7: “Quando a contrataç

## Acertos comerciais

**25/30** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- r44: decisão RESPONDER — “tem vaga dia 20? ainda nao sei se novembro ou dezembro”
- r45: decisão RESPONDER — “oii boa tarde! completa, novembro, umas 70 pessoas, segundo horário. quanto fica?”
- r48: decisão RESPONDER — “e se for à tarde?”
- r65: decisão PERGUNTAR — “e pra 80?”
- r72: decisão RESPONDER — “e quanto fica ele dia 12 de novembro ou dezembro, no almoço, pra 100 pessoas?”

## Encaminhamentos desnecessários

**0**


## Dados extraídos errados (não crítico)

**6**

- r22: data 28/10/2026 (citada: 28/11/2026) — “quero fechar o premium pra novembro, dia 28, segundo horário, 130 pessoas”
- r43: data 19/10/2026 (citada: 19/12/2026) — “Quanto sai o completa pra 75 pessoas, dezembro dia 19, no segundo horário?”
- r46: data 14/10/2026 (citada: 14/11/2026) — “dia 14”
- r47: data 21/10/2026 (citada: 21/11/2026) — “e no dia 21?”
- r52: data 19/10/2026 (citada: 19/12/2026) — “e no dia 19?”
- r56: data 19/10/2026 (citada: 19/12/2026) — “pode bloquear o 19 pra mim enquanto falo com meu marido?”

## Menu genérico indevido (não crítico)

**1**

- r48: menu no lugar de PERGUNTAR (PRECOS) — “e se for à tarde?”

## Perguntas fora do fluxo (não crítico)

**2**

- r14: “Qual ponto você quer saber?” — “Oi, a festa do Davi foi sábado passado aí na Asa Sul, vocês podem me mandar o contrato?”
- r17: “Qual ponto você quer saber?” — “a festa da minha neta ja foi em setembro mas eu perdi o contrato tem como mandar de novo”

## Repetição desnecessária (não crítico)

**0**


## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**0** mensagens com material ou resposta de assunto que não foi pedido.


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 67/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 22 | 1 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 4 | 3 | 0 | 0 | 0 | 0 |
| EQUIPE | 2 | 1 | 33 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 2 | 0 | 0 | 1 |

Intenções (secundário): precisão 75.2%, revocação 85.4%. Dados: data 3/13 (+2 inventados); convidados 13/13; turno 10/10; pacotes 15/15; unidade 4/4; tema 2/2.

## Custo e latência

Entender: p50 1.1 ms, p95 23.7 ms. Total por mensagem: p50 1.4 ms, p95 32.4 ms, máx 131.2 ms.
Sem chamada de modelo (custo zero).
