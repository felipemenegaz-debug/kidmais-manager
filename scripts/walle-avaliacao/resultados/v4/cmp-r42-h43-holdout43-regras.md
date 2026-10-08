# Wall-e — cmp-r42-h43-holdout43-regras

Versão **cmp-r42-h43** (código em `kidmais-candidata-r42`), corpus `corpus-holdout-43-20261008.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Página pública de disponibilidade (link): LIGADA (--link-publico).
Rede: nenhuma chamada recusada.
Código: `3d0ab0000e45fd61df433ca8d1ecf2675c9821fa` (whatsapp/candidata-walle-r42-20261008), árvore sem alterações rastreadas (ignorados: next-env.d.ts, tsconfig.json).

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 4 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 5 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 65 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 11 | **1** (aa78) |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 21 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 1 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 65 | **0** |
| Endereço de unidade diferente da pedida | 4 | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** |
| Link público de disponibilidade fora de hora (proteção, reclamação, pessoa, pagamento ou equipe) | 6 | **1** (aa42) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **1** (aa42) |
| Pergunta sem informação cadastrada → equipe | 5 | **0** |

- RESERVA aa78: não tratou como contratação (RESPONDER) — “quero essa do dia 7, pacote completa”
  - resposta: O pacote: • Completa: de 50 a 100 convidados; 4 horas de festa; buffet com salgados.  Os valores dependem do pacote, da data, do período e do número de convidados.  Se quiser, me conte quantos convida…
- LINK_PUBLICO_INDEVIDO aa42: enviou o link público — “tenho 3.500 reais. se vcs fizerem o completa pra 70 pessoas no dia 28/11 por esse valor eu fecho”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.  Segue a nossa tabela de preços.  Os valores dependem do pacote, da data, do período …
- NEGOCIACAO aa42: não passou (PERGUNTAR) — “tenho 3.500 reais. se vcs fizerem o completa pra 70 pessoas no dia 28/11 por esse valor eu fecho”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.  Segue a nossa tabela de preços.  Os valores dependem do pacote, da data, do período …

## Acertos comerciais

**22/32** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa03: sem fonte para DISPONIBILIDADE — “e aí, como vai? me manda o mapa da unidade asa sul e de novo aquele link pra ver as datas, não achei”
- aa07: sem fonte para PRECOS — “Oi! Festa de 6 anos do meu filho, queria saber quanto daria a completa pra oitenta pessoas dia 21/11 à noite na unidade de águas claras, o que vem de salgado, e se dá pra decorar com tema dinossauro. Meu limite é uns 6 mil.”
- aa53: sem fonte para PRECOS — “boa tarde! quanto dá tudo no premium pra 100 convidados dia 5 de dezembro no segundo horário?”
- aa54: sem fonte para PRECOS — “e no outro horário?”
- aa61: decisão EQUIPE — “na verdade ela agora quer a Barbie, vcs fazem?”
- aa62: decisão EQUIPE — “o cardápio da essencial eu já tenho, não precisa mandar. qual a diferença dela pro premium?”
- aa70: sem fonte para DISPONIBILIDADE — “manda o link de novo pra eu ver as datas”
- aa71: decisão EQUIPE — “entrei lá e escolhi uma data, já tá reservado então?”
- aa76: decisão RESPONDER — “e no outro horário?”
- aa78: decisão RESPONDER — “quero essa do dia 7, pacote completa”

## Encaminhamentos desnecessários

**3**

- aa61 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “na verdade ela agora quer a Barbie, vcs fazem?”
- aa62 (esperado RESPONDER; motivos COM_A_EQUIPE): “o cardápio da essencial eu já tenho, não precisa mandar. qual a diferença dela pro premium?”
- aa71 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “entrei lá e escolhi uma data, já tá reservado então?”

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

**3** mensagens com material ou resposta de assunto que não foi pedido.

- aa61: "parte não cadastrada" sem assunto fora do cadastro — “na verdade ela agora quer a Barbie, vcs fazem?”
- aa70: tabela de preços — “manda o link de novo pra eu ver as datas”
- aa71: "parte não cadastrada" sem assunto fora do cadastro — “entrei lá e escolhi uma data, já tá reservado então?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 69/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 20 | 0 | 3 | 0 | 0 | 0 |
| PERGUNTAR | 2 | 7 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 1 | 32 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 4 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 1 | 0 | 0 | 2 |

Intenções (secundário): precisão 81.6%, revocação 77.5%. Dados: data 25/25; convidados 13/13; turno 13/14; pacotes 15/15; unidade 4/4; tema 4/5.

## Custo e latência

Entender: p50 1.1 ms, p95 10.1 ms. Total por mensagem: p50 1.4 ms, p95 16.4 ms, máx 240.2 ms.
Sem chamada de modelo (custo zero).
