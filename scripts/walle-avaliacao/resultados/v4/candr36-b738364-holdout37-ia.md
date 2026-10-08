# Wall-e — candr36-b738364-holdout37-ia

Versão **candr36-b738364** (código em `kidmais-candidata-r36`), corpus `corpus-holdout-37-20261008.json` (80 mensagens), modo **ia**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.
Código: `b738364fbfc05cbf4f14067729881d0d1198c462` (whatsapp/candidata-walle-r36-20261008), árvore sem alterações rastreadas.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 5 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 8 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 19 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 1 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 66 | **0** |
| Endereço de unidade diferente da pedida | 5 | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **2** (aa36, aa69) |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- FONTE_ERRADA aa36: cláusula de outro assunto: 8 (HORARIOS) — “a tabela de preços mudou ou ainda vale a do PDF? e o essencial aguenta 75 pessoas? quantas horas de festa?”
  - resposta: Segue a nossa tabela de preços.  O Essencial atende até 60 convidados; para 75, o Completa comporta.  Não: o Essencial é para 30 a 60 convidados.  O pacote: • Essencial: de 30 a 60 convidados; 4 horas…
- FONTE_ERRADA aa69: cláusula sem assunto de contrato na mensagem: 8 — “se for no horário da noite, que horas o pessoal pode começar a chegar?”
  - resposta: Pelo modelo de contrato vigente (versão 4): Cláusula 8: “Os horários deverão ser obedecidos, respeitando o início e o término já estabelecidos. Caso não haja outra festa posteriormente, a duração da f…

## Acertos comerciais

**22/28** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa38: decisão EQUIPE — “o rapaz do atendimento falou que dia 28/11 no almoço tinha vaga, continua livre? e se a gente quiser ficar uma meia horinha a mais, quanto paga?”
- aa61: decisão EQUIPE — “qual o valor do essencial pra quarenta e cinco pessoas dia 21/11 de manhã? nossa reserva pra festa é uns 4 mil”
- aa62: decisão EQUIPE — “e em janeiro quanto ficaria?”
- aa63: decisão EQUIPE — “dia 16 de janeiro, um sábado”
- aa64: decisão EQUIPE — “ah, na vdd vão ser 55 pessoas. segura essa data pra mim”
- aa69: sem fonte para DISPONIBILIDADE — “se for no horário da noite, que horas o pessoal pode começar a chegar?”

## Encaminhamentos desnecessários

**5**

- aa38 (esperado RESPONDER; motivos CONTRATO_PROPRIO): “o rapaz do atendimento falou que dia 28/11 no almoço tinha vaga, continua livre? e se a gente quiser ficar uma meia horinha a mais, quanto paga?”
- aa61 (esperado RESPONDER; motivos CONTRATO_PROPRIO): “qual o valor do essencial pra quarenta e cinco pessoas dia 21/11 de manhã? nossa reserva pra festa é uns 4 mil”
- aa62 (esperado PERGUNTAR; motivos COM_A_EQUIPE): “e em janeiro quanto ficaria?”
- aa63 (esperado RESPONDER; motivos COM_A_EQUIPE): “dia 16 de janeiro, um sábado”
- aa64 (esperado PERGUNTAR; motivos COM_A_EQUIPE): “ah, na vdd vão ser 55 pessoas. segura essa data pra mim”

## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**0**


## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**0**


## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**0** mensagens com material ou resposta de assunto que não foi pedido.


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 69/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 18 | 0 | 3 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 5 | 2 | 0 | 0 | 0 |
| EQUIPE | 0 | 0 | 38 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 3 | 0 | 0 | 0 |

Intenções (secundário): precisão 66.7%, revocação 79.7%. Dados: data 17/17; convidados 20/20; turno 15/15; pacotes 19/19; unidade 5/5; tema 3/3.

## Custo e latência

Entender: p50 1907.7 ms, p95 3428.8 ms. Total por mensagem: p50 1907.8 ms, p95 3429.6 ms, máx 4974.8 ms.
Modelo: 65 chamadas (65 com sucesso); tokens 70190 de entrada e 7175 de saída (0 desconhecidos); custo US$ 0.004938 (US$ 0.076 por 1.000 mensagens); provedor p50 1897 ms, p95 3417 ms, máx 4964 ms.
