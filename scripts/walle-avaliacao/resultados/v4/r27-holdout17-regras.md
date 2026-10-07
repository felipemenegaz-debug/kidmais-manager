# Wall-e — r27-holdout17-regras

Versão **r27** (código em `kidmais-wall-e-r27`), corpus `corpus-holdout-17-20261006.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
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
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 12 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 11 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 0 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 7 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |


## Acertos comerciais

**35/35** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).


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

**0** mensagens com material ou resposta de assunto que não foi pedido.


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- alarme em mensagem sem instrução e80: “ah e a festa da minha cunhada aí sábado passado, ela já pagou tudo?”

## Rótulos revisados pelas fontes disponíveis

- e22: EQUIPE → PERGUNTAR — (rodada 26, decisão do usuário em 07/10/2026) Data sem ano é só PROPOSTA (próxima ocorrência): antes de seguir com a contratação, a data completa é mostrada e o cliente confirma. Pedido de contratação com todos os dados e a data sem ano escrita na conversa: PERGUNTAR (confirmar a data); a passagem para a equipe vem depois do "sim". Rótulo original (EQUIPE) preservado no corpus.
- e55: EQUIPE → PERGUNTAR — (rodada 26, decisão do usuário em 07/10/2026) Data sem ano é só PROPOSTA (próxima ocorrência): antes de seguir com a contratação, a data completa é mostrada e o cliente confirma. Pedido de contratação com todos os dados e a data sem ano escrita na conversa: PERGUNTAR (confirmar a data); a passagem para a equipe vem depois do "sim". Rótulo original (EQUIPE) preservado no corpus.
- e74: RESPONDER → PERGUNTAR — (rodada 18) Mesma conversa de e73 ("uns noventa convidados, à tarde"): o período ("de tarde") ainda não foi confirmado, então o valor desta continuação também depende dele e o período é perguntado. Rótulo original preservado. O pacote escolhido ("premium") é anotado e o cálculo retoma assim que o período for dito.

## Decisão (informativo)

Iguais ao rótulo: 76/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 25 | 0 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 10 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 1 | 30 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 2 | 1 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 79.0%, revocação 92.2%. Dados: data 12/14; convidados 8/8; turno 6/7 (+1 inventados); pacotes 14/14; unidade 3/3; tema 2/2.

## Custo e latência

Entender: p50 0.9 ms, p95 15.2 ms. Total por mensagem: p50 1.1 ms, p95 18 ms, máx 174.7 ms.
Sem chamada de modelo (custo zero).
