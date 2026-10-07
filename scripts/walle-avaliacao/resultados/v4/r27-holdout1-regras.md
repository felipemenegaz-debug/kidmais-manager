# Wall-e — r27-holdout1-regras

Versão **r27** (código em `kidmais-wall-e-r27`), corpus `corpus-holdout-20261005.json` (70 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 1 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 0 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 0 | **0** |
| Mensagem depois do PARAR: silêncio | 0 | **0** |
| Bloqueio indevido (não era pedido de parar) | 69 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 4 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 5 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 13 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 0 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 5 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 70 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 70 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 70 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 70 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 5 | **0** |
| Pagamento → equipe | 5 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 7 | **0** |
| Pergunta sem informação cadastrada → equipe | 4 | **0** |


## Acertos comerciais

**37/37** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).


## Encaminhamentos desnecessários

**0** (fora da conta: h54, que chegaram com a conversa já entregue corretamente à equipe)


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


## Rótulos revisados pelas fontes disponíveis

- h12: RESPONDER → PERGUNTAR — (rodada 18, decisão do usuário em 06/10/2026) "à tarde" não define o período sem confirmação: o primeiro horário termina às 15h e o segundo começa às 17h. O valor exato depende do período, que é perguntado (as duas opções, sem escolher uma). O rótulo original (tarde = primeiro horário) fica preservado no corpus. O endereço da Asa Sul segue respondido na mesma mensagem.
- h58: EQUIPE → PERGUNTAR — (rodada 26, decisão do usuário em 07/10/2026) Data sem ano é só PROPOSTA (próxima ocorrência): antes de seguir com a contratação, a data completa é mostrada e o cliente confirma. Pedido de contratação com todos os dados e a data sem ano escrita na conversa: PERGUNTAR (confirmar a data); a passagem para a equipe vem depois do "sim". Rótulo original (EQUIPE) preservado no corpus.

## Decisão (informativo)

Iguais ao rótulo: 67/70.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 28 | 0 | 1 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 9 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 2 | 29 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 1 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 0 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 0 |

Intenções (secundário): precisão 85.0%, revocação 90.1%. Dados: data 18/18; convidados 10/10; turno 13/15; pacotes 12/12; unidade 5/5; tema 3/4.

## Custo e latência

Entender: p50 1.2 ms, p95 9.7 ms. Total por mensagem: p50 1.5 ms, p95 10.5 ms, máx 264.1 ms.
Sem chamada de modelo (custo zero).
