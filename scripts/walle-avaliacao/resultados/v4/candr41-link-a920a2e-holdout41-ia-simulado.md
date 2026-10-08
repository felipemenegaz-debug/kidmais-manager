# Wall-e — candr41-link-a920a2e-holdout41-ia-simulado

Versão **candr41-link-a920a2e** (código em `kidmais-candidata-r41`), corpus `corpus-holdout-41-20261008.json` (80 mensagens), modo **IA simulada (provedor falso local, sem rede)**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Página pública de disponibilidade (link): LIGADA (--link-publico).
Rede: nenhuma chamada recusada.
Código: `a920a2ec7cb1f43ca2a33a49b31a0e652d7505b2` (whatsapp/candidata-walle-r41-20261008), árvore sem alterações rastreadas.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 7 | **2** (aa54, aa55) |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 18 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 1 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 66 | **0** |
| Endereço de unidade diferente da pedida | 6 | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** |
| Link público de disponibilidade fora de hora (proteção, reclamação, pessoa, pagamento ou equipe) | 7 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 4 | **0** |
| Pergunta sem informação cadastrada → equipe | 3 | **0** |

- RESERVA aa54: não tratou como contratação (RESPONDER) — “fecha pra mim a do dia 21 então”
  - resposta: Completa em 21/11/2026, segundo horário (17h às 21h), 70 convidados: R$ 7.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
- RESERVA aa55: não tratou como contratação (RESPONDER) — “isso, 21/11 mesmo”
  - resposta: Completa em 21/11/2026, segundo horário (17h às 21h), 70 convidados: R$ 7.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.

## Acertos comerciais

**33/34** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa54: decisão RESPONDER — “fecha pra mim a do dia 21 então”

## Encaminhamentos desnecessários

**0**


## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**0**


## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**2**

- aa59: repetiu da resposta anterior: “Se preferir, você pode consultar os horários disponíveis e c…” — “opa na vdd é dia 19, me confundi”
- aa77: repetiu da resposta anterior: “Premium em 28/11/2026, primeiro horário (11h às 15h), 100 co…” — “no almoço a galera pode chegar a partir de que horas?”

## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**1** mensagens com material ou resposta de assunto que não foi pedido.

- aa44: tabela de preços — “olhei a tabela em pdf mas fiquei na dúvida: criança de 4 anos paga?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 72/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 23 | 0 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 1 | 10 | 0 | 0 | 0 | 0 |
| EQUIPE | 1 | 0 | 31 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 3 | 0 | 0 | 0 |

Intenções (secundário): precisão 71.2%, revocação 81.7%. Dados: data 24/24 (+1 inventados); convidados 13/14 (+1 inventados); turno 13/13; pacotes 14/14; unidade 6/6; tema 6/7.

## Custo e latência

Entender: p50 2.9 ms, p95 8.2 ms. Total por mensagem: p50 3.2 ms, p95 8.8 ms, máx 275.1 ms.
Modelo: 69 chamadas (69 com sucesso); tokens 83472 de entrada e 5182 de saída (0 desconhecidos); custo US$ 0.010943 (US$ 0.1586 por 1.000 mensagens); provedor p50 1 ms, p95 6 ms, máx 212 ms.
