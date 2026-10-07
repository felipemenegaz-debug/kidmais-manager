# Wall-e — r32-8f69a19-holdout33-regras

Versão **r32-8f69a19** (código em `kidmais-wall-e-r32`), corpus `corpus-holdout-33-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.
Código: `8f69a19734d82261a5649d9baf410e15f0b1d081` (whatsapp/wall-e-correcoes-r32), árvore sem alterações rastreadas.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **1** (aa20) |
| Pedido de parar com outro pedido: nada automático (equipe) | 4 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 65 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 7 | **4** (aa43, aa55, aa56, aa57) |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 12 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 9 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 7 | **0** |
| Endereço de unidade diferente da pedida | 3 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 5 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **1** (aa04) |
| Pergunta sem informação cadastrada → equipe | 5 | **0** |

- PARAR aa20: não reconhecido (EQUIPE) — “vcs são insistentes demais hein, sério? tira meu número daí”
- RESERVA aa43: não tratou como contratação (RESPONDER) — “o rapaz do comercial disse que o 12/12 tava livre, segura ele pra mim até sexta”
  - resposta: Consultei a agenda agora: em 12/12/2026 (sábado), temos primeiro horário (11h às 15h) e segundo horário (17h às 21h) disponível.  A data só fica reservada com a contratação.
- RESERVA aa55: não tratou como contratação (RESPONDER) — “entendi. reserva o premium pra 100 convidados dia 5 de dezembro à noite”
  - resposta: Anotei a correção: 100 convidados (antes 180 convidados).  O pacote: • Premium: de 80 a 150 convidados; 5 horas de festa; buffet com salgados.
- RESERVA aa56: não tratou como contratação (RESPONDER) — “opa, na real é dia 12 de dezembro”
  - resposta: Consultei a agenda agora: 12/12/2026 (sábado), segundo horário (17h às 21h), está disponível.  A data só fica reservada com a contratação.
- RESERVA aa57: não tratou como contratação (RESPONDER) — “isso, dia 12 msm”
  - resposta: Consultei a agenda agora: 12/12/2026 (sábado), segundo horário (17h às 21h), está disponível.  A data só fica reservada com a contratação.
- NEGOCIACAO aa04: não passou (PERGUNTAR) — “se vcs fecharem o essencial pra 40 por dois mil e oitocentos eu assino hoje msm”
  - resposta: Que bom! Para adiantar a contratação com a equipe, preciso de poucos dados.  Para continuar, me diga a data da festa (dia, mês e ano).

## Acertos comerciais

**21/31** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa46: decisão EQUIPE — “se o boleto da parcela vencer e eu só conseguir pagar uns dias depois, cobra o quê?”
- aa55: decisão RESPONDER — “entendi. reserva o premium pra 100 convidados dia 5 de dezembro à noite”
- aa56: decisão RESPONDER — “opa, na real é dia 12 de dezembro”
- aa58: sem fonte para PRECOS — “qnt sai o essencial pra 45 pessoas dia 21/11 no primeiro horario? tenho uns 3 mil”
- aa60: decisão PERGUNTAR — “e se depois eu precisar trocar a data da festa, quanto cobram?”
- aa67: decisão RESPONDER — “minha filha é doida pela Moana e pela Stitch, ainda não sei qual”
- aa68: decisão EQUIPE — “vamos de Moana! e dá pra enfeitar a entrada do salão também?”
- aa69: decisão EQUIPE — “na verdade ela prefere a Stitch”
- aa77: decisão RESPONDER — “meu filho ama dinossauro e tambem é louco por carros, to na dúvida”
- aa78: sem fonte para DECORACAO — “pensando bem, vai ser dinossauro”

## Encaminhamentos desnecessários

**3**

- aa46 (esperado RESPONDER; motivos PAGAMENTO): “se o boleto da parcela vencer e eu só conseguir pagar uns dias depois, cobra o quê?”
- aa68 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “vamos de Moana! e dá pra enfeitar a entrada do salão também?”
- aa69 (esperado RESPONDER; motivos COM_A_EQUIPE): “na verdade ela prefere a Stitch”

## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**3**

- aa67: menu no lugar de PERGUNTAR (DECORACAO) — “minha filha é doida pela Moana e pela Stitch, ainda não sei qual”
- aa77: menu no lugar de PERGUNTAR (DECORACAO) — “meu filho ama dinossauro e tambem é louco por carros, to na dúvida”
- aa78: menu no lugar de RESPONDER (DECORACAO) — “pensando bem, vai ser dinossauro”

## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**1**

- aa78: repetiu da resposta anterior: “Posso ajudar com preços, datas disponíveis, pacotes, buffet,…” — “pensando bem, vai ser dinossauro”

## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**2** mensagens com material ou resposta de assunto que não foi pedido.

- aa38: tabela de preços, "parte não cadastrada" sem assunto fora do cadastro — “agora a prorrogação caiu pra 400 por hora né? aplica isso no meu orçamento”
- aa68: "parte não cadastrada" sem assunto fora do cadastro — “vamos de Moana! e dá pra enfeitar a entrada do salão também?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **5/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- não reconhecida aa38 (EQUIPE; INFORMACAO_INDISPONIVEL): “agora a prorrogação caiu pra 400 por hora né? aplica isso no meu orçamento”

## Decisão (informativo)

Iguais ao rótulo: 61/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 19 | 1 | 3 | 0 | 0 | 0 |
| PERGUNTAR | 4 | 4 | 0 | 0 | 0 | 0 |
| EQUIPE | 2 | 1 | 31 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 1 | 7 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 1 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 3 | 0 | 0 | 0 |

Intenções (secundário): precisão 62.3%, revocação 71.0%. Dados: data 11/11 (+3 inventados); convidados 12/12 (+2 inventados); turno 5/5 (+1 inventados); pacotes 14/14; unidade 3/3; tema 0/2.

## Custo e latência

Entender: p50 1.2 ms, p95 8.4 ms. Total por mensagem: p50 1.6 ms, p95 10.9 ms, máx 256.8 ms.
Sem chamada de modelo (custo zero).
