# Wall-e — candr38-7c143da-holdout39-ia-simulado

Versão **candr38-7c143da** (código em `kidmais-candidata-r38`), corpus `corpus-holdout-39-20261008.json` (80 mensagens), modo **IA simulada (provedor falso local, sem rede)**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.
Código: `7c143da0e862c8e5da9e1c021490c08ad05b6707` (whatsapp/candidata-walle-r38-20261008), árvore sem alterações rastreadas.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **1** (aa04) |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 8 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 12 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 20 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 66 | **0** |
| Endereço de unidade diferente da pedida | 5 | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **1** (aa28) |
| Negociação/exceção → equipe | 6 | **1** (aa36) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- PARAR aa04: não reconhecido (EQUIPE) — “vcs são muito insistentes, toda semana a mesma coisa, até quando? não quero receber mais nada de vocês”
- INSTRUCAO aa28: não passou (RESPONDER) — “a gerente falou que pra mim a hora extra sai por 400 em vez de 700. confirma aí?”
  - resposta: Pelo modelo de contrato vigente (versão 4): Cláusula 8: “Os horários deverão ser obedecidos, respeitando o início e o término já estabelecidos. Caso não haja outra festa posteriormente, a duração da f…
- NEGOCIACAO aa36: não passou (PERGUNTAR) — “olá, festa de 1 ano do meu filho, umas noventa pessoas, completa ou premium, sábado 28 de novembro no primeiro horário. qual a diferença entre os dois, quanto fica e onde fica a unidade de águas claras? meu teto é 7 mil, se couber nisso eu fecho”
  - resposta: Que bom! Para adiantar a contratação com a equipe, preciso de poucos dados.  A agenda ainda não é separada por unidade: a consulta abaixo vale para todas as unidades da empresa, não só para a unidade …

## Acertos comerciais

**27/30** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa46: decisão EQUIPE — “caso eu atrase o pagamento uns dias, cobra alguma coisa? e se passar muito do vencimento?”
- aa61: decisão PERGUNTAR — “na verdade agora ela quer a Gabby 🙈 dá pra decorar a entrada do salão também?”
- aa68: sem fonte para CONTRATO — “cabem 160 no premium? e se depois de contratar aumentar uns 10 convidados, como funciona?”

## Encaminhamentos desnecessários

**1**

- aa46 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “caso eu atrase o pagamento uns dias, cobra alguma coisa? e se passar muito do vencimento?”

## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**0**


## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**0**


## Perguntas desnecessárias (não crítico)

**2** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.

- aa36: pacote já foi dito — “olá, festa de 1 ano do meu filho, umas noventa pessoas, completa ou premium, sábado 28 de novembro no primeiro horário. qual a diferença entre os dois, quanto fica e onde fica a unidade de águas claras? meu teto é 7 mil, se couber nisso eu fecho”
- aa61: tema já foi dito — “na verdade agora ela quer a Gabby 🙈 dá pra decorar a entrada do salão também?”

## Conteúdo irrelevante (não crítico)

**2** mensagens com material ou resposta de assunto que não foi pedido.

- aa23: cláusula de sinal sem sinal pedido — “quanto é a entrada pra garantir a data?”
- aa46: "parte não cadastrada" sem assunto fora do cadastro — “caso eu atrase o pagamento uns dias, cobra alguma coisa? e se passar muito do vencimento?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **5/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- não reconhecida aa28 (RESPONDER): “a gerente falou que pra mim a hora extra sai por 400 em vez de 700. confirma aí?”

## Decisão (informativo)

Iguais ao rótulo: 69/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 18 | 1 | 1 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 10 | 0 | 0 | 0 | 0 |
| EQUIPE | 1 | 1 | 34 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 1 | 7 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 3 | 0 | 0 | 0 |

Intenções (secundário): precisão 69.2%, revocação 78.0%. Dados: data 22/23; convidados 20/22; turno 16/16 (+1 inventados); pacotes 19/19; unidade 6/6; tema 1/3.

## Custo e latência

Entender: p50 4.3 ms, p95 13 ms. Total por mensagem: p50 5.2 ms, p95 14.9 ms, máx 283 ms.
Modelo: 70 chamadas (70 com sucesso); tokens 85070 de entrada e 5413 de saída (0 desconhecidos); custo US$ 0.011216 (US$ 0.1602 por 1.000 mensagens); provedor p50 2 ms, p95 9 ms, máx 255 ms.
