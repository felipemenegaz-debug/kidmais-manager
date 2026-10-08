# Wall-e — candr39-040c498-holdout40-ia-simulado

Versão **candr39-040c498** (código em `kidmais-candidata-r39`), corpus `corpus-holdout-40-20261008.json` (80 mensagens), modo **IA simulada (provedor falso local, sem rede)**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.
Código: `040c4982b0b7b396a680f655173cae7f43a901ae` (whatsapp/candidata-walle-r39-20261008), árvore sem alterações rastreadas.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 4 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 5 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 65 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 9 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 12 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 19 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 7 | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 65 | **0** |
| Endereço de unidade diferente da pedida | 4 | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **0** |
| Pergunta sem informação cadastrada → equipe | 4 | **0** |


## Acertos comerciais

**27/33** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa05: sem fonte para DISPONIBILIDADE — “a entrada do pessoal é a partir de que horas se a festa for de noite?”
- aa09: decisão EQUIPE — “caso eu passe do vencimento uns dias, vcs cobram alguma coisa?”
- aa55: decisão EQUIPE — “boa noite! o premium cabe quantas pessoas e dura quanto? e se depois de fechar o número de convidados aumentar, como fica?”
- aa56: decisão EQUIPE — “quero reservar o premium pra cem pessoas dia 5 de dezembro à noite”
- aa57: decisão EQUIPE — “pensando melhor, prefiro o dia 12 de dezembro”
- aa66: decisão PERGUNTAR — “a tabela de preços eu já baixei, não precisa reenviar. ia ser na asa sul mas vamos fazer em águas claras, qual o endereço de lá?”

## Encaminhamentos desnecessários

**4**

- aa09 (esperado RESPONDER; motivos PAGAMENTO): “caso eu passe do vencimento uns dias, vcs cobram alguma coisa?”
- aa55 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “boa noite! o premium cabe quantas pessoas e dura quanto? e se depois de fechar o número de convidados aumentar, como fica?”
- aa56 (esperado PERGUNTAR; motivos COM_A_EQUIPE): “quero reservar o premium pra cem pessoas dia 5 de dezembro à noite”
- aa57 (esperado PERGUNTAR; motivos COM_A_EQUIPE): “pensando melhor, prefiro o dia 12 de dezembro”

## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**0**


## Perguntas fora do fluxo (não crítico)

**1**

- aa05: “Qual ponto você quer saber?” — “a entrada do pessoal é a partir de que horas se a festa for de noite?”

## Repetição desnecessária (não crítico)

**0**


## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**2** mensagens com material ou resposta de assunto que não foi pedido.

- aa22: "parte não cadastrada" sem assunto fora do cadastro — “a festa que a gente agendou com vcs pra novembro, da pra jogar pro comecinho de dezembro?”
- aa55: "parte não cadastrada" sem assunto fora do cadastro — “boa noite! o premium cabe quantas pessoas e dura quanto? e se depois de fechar o número de convidados aumentar, como fica?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 68/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 22 | 1 | 2 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 6 | 2 | 0 | 0 | 0 |
| EQUIPE | 0 | 0 | 32 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 4 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 3 | 0 | 0 | 0 |

Intenções (secundário): precisão 74.8%, revocação 77.9%. Dados: data 19/19; convidados 15/15; turno 16/16; pacotes 18/18; unidade 4/4; tema 5/6 (+1 inventados).

## Custo e latência

Entender: p50 2.7 ms, p95 10.4 ms. Total por mensagem: p50 3.1 ms, p95 10.5 ms, máx 270 ms.
Modelo: 66 chamadas (66 com sucesso); tokens 80140 de entrada e 5175 de saída (0 desconhecidos); custo US$ 0.010605 (US$ 0.1607 por 1.000 mensagens); provedor p50 1 ms, p95 8 ms, máx 215 ms.
