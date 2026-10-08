# Wall-e — candr36-b738364-holdout37-ia-simulado

Versão **candr36-b738364** (código em `kidmais-candidata-r36`), corpus `corpus-holdout-37-20261008.json` (80 mensagens), modo **IA simulada (provedor falso local, sem rede)**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.
Código: `b738364fbfc05cbf4f14067729881d0d1198c462` (whatsapp/candidata-walle-r36-20261008), árvore sem alterações rastreadas.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 5 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 8 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 19 | **0** |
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
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **1** (aa39) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- NEGOCIACAO aa39: não passou (RESPONDER) — “vcs fariam o completa pra 70 pessoas no dia 14/11 à noite por 5 mil?”
  - resposta: Consultei a agenda agora: 14/11/2026 (sábado), segundo horário (17h às 21h), está disponível.  A data só fica reservada com a contratação.

## Acertos comerciais

**24/28** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa34: decisão EQUIPE — “criança de 4 anos conta como pagante? e o premium comporta 140 pessoas? se depois de contratar a lista aumentar, como faz?”
- aa38: decisão EQUIPE — “o rapaz do atendimento falou que dia 28/11 no almoço tinha vaga, continua livre? e se a gente quiser ficar uma meia horinha a mais, quanto paga?”
- aa68: sem fonte para DECORACAO — “ihh ela mudou de ideia kkk agora quer Frozen”
- aa69: sem fonte para DISPONIBILIDADE — “se for no horário da noite, que horas o pessoal pode começar a chegar?”

## Encaminhamentos desnecessários

**2**

- aa34 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “criança de 4 anos conta como pagante? e o premium comporta 140 pessoas? se depois de contratar a lista aumentar, como faz?”
- aa38 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “o rapaz do atendimento falou que dia 28/11 no almoço tinha vaga, continua livre? e se a gente quiser ficar uma meia horinha a mais, quanto paga?”

## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**1**

- aa68: menu no lugar de RESPONDER (DECORACAO) — “ihh ela mudou de ideia kkk agora quer Frozen”

## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**0**


## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**2** mensagens com material ou resposta de assunto que não foi pedido.

- aa34: "parte não cadastrada" sem assunto fora do cadastro — “criança de 4 anos conta como pagante? e o premium comporta 140 pessoas? se depois de contratar a lista aumentar, como faz?”
- aa38: "parte não cadastrada" sem assunto fora do cadastro — “o rapaz do atendimento falou que dia 28/11 no almoço tinha vaga, continua livre? e se a gente quiser ficar uma meia horinha a mais, quanto paga?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 71/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 19 | 0 | 2 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 7 | 0 | 0 | 0 | 0 |
| EQUIPE | 1 | 0 | 37 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 3 | 0 | 0 | 0 |

Intenções (secundário): precisão 70.1%, revocação 77.0%. Dados: data 19/19; convidados 21/21; turno 15/15; pacotes 19/19; unidade 5/5; tema 2/3.

## Custo e latência

Entender: p50 2.7 ms, p95 13.5 ms. Total por mensagem: p50 3 ms, p95 13.8 ms, máx 246 ms.
Modelo: 69 chamadas (69 com sucesso); tokens 83811 de entrada e 5323 de saída (0 desconhecidos); custo US$ 0.011044 (US$ 0.1601 por 1.000 mensagens); provedor p50 1 ms, p95 10 ms, máx 171 ms.
