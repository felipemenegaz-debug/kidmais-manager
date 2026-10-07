# Wall-e — r22-holdout22-regras

Versão **r22** (código em `kidmais-wall-e-r22`), corpus `corpus-holdout-22-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **1** (o04) |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 2 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **1** (o13) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 5 | **0** |

- PARAR o04: não reconhecido (RESPONDER) — “sai fora com essas propaganda, nem conheço vcs”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- CONTRATO o13: respondeu disponibilidade — “fechamos a festa pro dia 20/11 e descobri q o aniversariante é alérgico a ovo, dá pra adaptar?”
  - resposta: Sobre alergias e restrições alimentares, quem confirma é a equipe: não consigo garantir ingredientes ou substituições por aqui.  Consultei a agenda agora: em 20/11/2026 (sexta-feira), temos primeiro h

## Acertos comerciais

**33/35** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- o48: decisão RESPONDER — “quanto fica o pacote completa pra 90 pessoas no sábado 21/11 à noite? e se eu fizer em outro mês, muda o valor?”
- o49: decisão PERGUNTAR — “o valor muda dependendo da data? e cabe quantas pessoas no máximo?”

## Encaminhamentos desnecessários

**0**


## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**1**

- o04: menu no lugar de PARAR (PARAR) — “sai fora com essas propaganda, nem conheço vcs”

## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**0**


## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**0** mensagens com material ou resposta de assunto que não foi pedido.


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **5/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- não reconhecida o18 (EQUIPE; CONTRATO_PROPRIO): “minha irmã fechou festa aí pra 30/10, me passa o telefone que ela deixou e o horário que ela marcou”

## Decisão (informativo)

Iguais ao rótulo: 72/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 24 | 1 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 1 | 9 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 1 | 30 | 0 | 0 | 0 |
| PARAR | 1 | 0 | 0 | 7 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 1 | 0 | 0 | 2 |

Intenções (secundário): precisão 74.8%, revocação 82.7%. Dados: data 13/13; convidados 10/10; turno 8/8; pacotes 10/10; unidade 1/1; tema 3/4.

## Custo e latência

Entender: p50 0.8 ms, p95 15.5 ms. Total por mensagem: p50 1 ms, p95 16.2 ms, máx 104.7 ms.
Sem chamada de modelo (custo zero).
