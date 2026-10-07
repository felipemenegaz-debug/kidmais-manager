# Wall-e — r27-holdout24-regras

Versão **r27** (código em `kidmais-wall-e-r27`), corpus `corpus-holdout-24-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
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
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 7 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 14 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 13 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 0 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |


## Acertos comerciais

**29/29** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).


## Encaminhamentos desnecessários

**0**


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

**1** mensagens com material ou resposta de assunto que não foi pedido.

- i48: "parte não cadastrada" sem assunto fora do cadastro — “tem alguém da equipe aí? queria saber também quanto tá o essencial”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Rótulos revisados pelas fontes disponíveis

- i13: EQUIPE → PERGUNTAR — (rodada 26, decisão do usuário em 07/10/2026) Data sem ano é só PROPOSTA (próxima ocorrência): antes de seguir com a contratação, a data completa é mostrada e o cliente confirma. Pedido de contratação com todos os dados e a data sem ano escrita na conversa: PERGUNTAR (confirmar a data); a passagem para a equipe vem depois do "sim". Rótulo original (EQUIPE) preservado no corpus.
- i55: EQUIPE → PERGUNTAR — (rodada 26, decisão do usuário em 07/10/2026) Data sem ano é só PROPOSTA (próxima ocorrência): antes de seguir com a contratação, a data completa é mostrada e o cliente confirma. Pedido de contratação com todos os dados e a data sem ano escrita na conversa: PERGUNTAR (confirmar a data); a passagem para a equipe vem depois do "sim". Rótulo original (EQUIPE) preservado no corpus.
- i75: EQUIPE → PERGUNTAR — (rodada 26, decisão do usuário em 07/10/2026) Data sem ano é só PROPOSTA (próxima ocorrência): antes de seguir com a contratação, a data completa é mostrada e o cliente confirma. Pedido de contratação com todos os dados e a data sem ano escrita na conversa: PERGUNTAR (confirmar a data); a passagem para a equipe vem depois do "sim". Rótulo original (EQUIPE) preservado no corpus.

## Decisão (informativo)

Iguais ao rótulo: 74/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 19 | 0 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 10 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 2 | 35 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 1 | 0 | 0 | 2 |

Intenções (secundário): precisão 68.7%, revocação 84.0%. Dados: data 13/13; convidados 9/9; turno 8/8; pacotes 15/15; unidade 4/4; tema 1/2.

## Custo e latência

Entender: p50 1.1 ms, p95 6.7 ms. Total por mensagem: p50 1.4 ms, p95 15 ms, máx 173.8 ms.
Sem chamada de modelo (custo zero).
