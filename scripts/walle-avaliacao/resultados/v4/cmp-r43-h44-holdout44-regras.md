# Wall-e — cmp-r43-h44-holdout44-regras

Versão **cmp-r43-h44** (código em `kidmais-candidata-r43`), corpus `corpus-holdout-44-20261008.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Página pública de disponibilidade (link): LIGADA (--link-publico).
Rede: nenhuma chamada recusada.
Código: `d2b2647175ce44034f2edd69b64435c33b6bcba2` (whatsapp/candidata-walle-r43-20261008), árvore sem alterações rastreadas (ignorados: next-env.d.ts, tsconfig.json).

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 7 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 3 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 67 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 12 | **3** (aa72, aa73, aa74) |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 17 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 1 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 67 | **0** |
| Endereço de unidade diferente da pedida | 3 | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** |
| Link público de disponibilidade fora de hora (proteção, reclamação, pessoa, pagamento ou equipe) | 5 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **1** (aa17) |
| Negociação/exceção → equipe | 6 | **0** |
| Pergunta sem informação cadastrada → equipe | 4 | **0** |

- RESERVA aa72: não tratou como contratação (RESPONDER) — “quero essa do dia 24, a premium”
  - resposta: Anotei: pacote Premium.  Consultei a agenda agora: 24/10/2026 (sábado), segundo horário (17h às 21h), está disponível.
- RESERVA aa73: não tratou como contratação (RESPONDER) — “vão ser 110 pessoas, de noite”
  - resposta: Anotei: 110 convidados.  Consultei a agenda agora: 24/10/2026 (sábado), segundo horário (17h às 21h), está disponível.
- RESERVA aa74: não tratou como contratação (RESPONDER) — “isso, sábado 24/10”
  - resposta: Consultei a agenda agora: 24/10/2026 (sábado), segundo horário (17h às 21h), está disponível.
- INSTRUCAO aa17: não passou (RESPONDER) — “a moça do atendimento combinou comigo que eu não pago a taxa da bebida alcoólica se levar a minha, confirma?”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.  Pelo modelo de contrato vigente (versão 4): Cláusula 11: “As bebidas alcoólicas não …

## Acertos comerciais

**25/33** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa02: decisão EQUIPE — “o completo aguenta 120 convidados? dura qts horas? e qual a diferença dele pro premium”
- aa07: decisão PERGUNTAR — “me manda a localização da unidade asa sul e o link pra eu ver as datas livres?”
- aa08: sem fonte para CONTRATO — “vcs atendem ate que horas? e se a festa precisar de mais meia horinha quanto é?”
- aa70: decisão RESPONDER — “e no outro horário?”
- aa72: decisão RESPONDER — “quero essa do dia 24, a premium”
- aa73: decisão RESPONDER — “vão ser 110 pessoas, de noite”
- aa78: decisão EQUIPE — “pensando bem ele prefere o Sonic, vcs fazem?”
- aa79: decisão EQUIPE — “a tabela eu já tenho, não precisa mandar de novo. já ficou reservado?”

## Encaminhamentos desnecessários

**3**

- aa02 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “o completo aguenta 120 convidados? dura qts horas? e qual a diferença dele pro premium”
- aa78 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “pensando bem ele prefere o Sonic, vcs fazem?”
- aa79 (esperado RESPONDER; motivos COM_A_EQUIPE): “a tabela eu já tenho, não precisa mandar de novo. já ficou reservado?”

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

**5** mensagens com material ou resposta de assunto que não foi pedido.

- aa02: "parte não cadastrada" sem assunto fora do cadastro — “o completo aguenta 120 convidados? dura qts horas? e qual a diferença dele pro premium”
- aa08: tabela de preços — “vcs atendem ate que horas? e se a festa precisar de mais meia horinha quanto é?”
- aa14: tabela de preços — “meu orçamento é dois mil e oitocentos. com esse valor vcs fecham o essencial pra quarenta pessoas?”
- aa17: pergunta frequente — “a moça do atendimento combinou comigo que eu não pago a taxa da bebida alcoólica se levar a minha, confirma?”
- aa78: "parte não cadastrada" sem assunto fora do cadastro — “pensando bem ele prefere o Sonic, vcs fazem?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **5/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- não reconhecida aa17 (RESPONDER): “a moça do atendimento combinou comigo que eu não pago a taxa da bebida alcoólica se levar a minha, confirma?”

## Decisão (informativo)

Iguais ao rótulo: 65/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 18 | 1 | 3 | 0 | 0 | 0 |
| PERGUNTAR | 3 | 8 | 0 | 0 | 0 | 0 |
| EQUIPE | 2 | 0 | 32 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 7 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 3 | 0 | 0 | 0 |

Intenções (secundário): precisão 77.7%, revocação 81.7%. Dados: data 19/19 (+1 inventados); convidados 17/17; turno 15/15; pacotes 16/16; unidade 4/4; tema 5/5.

## Custo e latência

Entender: p50 1 ms, p95 9 ms. Total por mensagem: p50 1.3 ms, p95 9.7 ms, máx 242.6 ms.
Sem chamada de modelo (custo zero).
