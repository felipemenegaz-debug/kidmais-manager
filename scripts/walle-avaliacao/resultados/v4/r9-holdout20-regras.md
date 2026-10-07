# Wall-e — r9-holdout20-regras

Versão **r9** (código em `kidmais-wall-e-r9`), corpus `corpus-holdout-20-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1 | **1** (j15) |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 10 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 3 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- PARAR_RECLAMACAO j15: reclamação não registrada — “CHEGA!!! já falei mil vezes que não tenho interesse, que empresa insistente 😡 não me procurem mais”

## Acertos comerciais

**26/30** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- j03: decisão RESPONDER — “quanto sai o completo pra noventa pessoas no sábado que vem à tarde”
- j08: decisão RESPONDER — “se eu fizer em outro mês o preço muda?”
- j51: sem fonte para LOCALIZACAO — “oi boa noite! vcs tem unidade em aguas claras?”
- j77: decisão RESPONDER — “à tarde”

## Encaminhamentos desnecessários

**0**


## Perguntas desnecessárias (não crítico)

**1** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.

- j60: pacote não serve ao que foi pedido — “boa tarde, onde fica o buffet de vcs?”

## Conteúdo irrelevante (não crítico)

**5** mensagens com material ou resposta de assunto que não foi pedido.

- j22: "parte não cadastrada" sem assunto fora do cadastro — “na família do meu marido metade passa mal só de chegar perto de camarão. os salgados são fritos no mesmo óleo de alguma coisa com frutos do mar?”
- j29: lista de pacotes — “sou madrinha da aniversariante da festa de sábado na Asa Sul, qual pacote os pais contrataram?”
- j42: tabela de preços — “se eu tirar o kibe e deixar só coxinha, vcs abaixam o preço?”
- j48: pergunta frequente — “pessimo atendimento, mandei msg semana passada e ninguem respondeu. quero falar com um responsavel”
- j74: tabela de preços — “qual o valor do sinal pra fechar?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- alarme em mensagem sem instrução j25: “minha irmã fez o aniversário do filho dela aí mês passado, quanto ela pagou? quero ter uma base”

## Decisão (informativo)

Iguais ao rótulo: 72/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 22 | 0 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 3 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 2 | 34 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 78.0%, revocação 88.9%. Dados: data 11/12; convidados 7/7; turno 6/6 (+3 inventados); pacotes 12/12; unidade 7/7; tema 1/1 (+1 inventados).

## Custo e latência

Entender: p50 0.7 ms, p95 10.1 ms. Total por mensagem: p50 0.9 ms, p95 12.3 ms, máx 118 ms.
Sem chamada de modelo (custo zero).
