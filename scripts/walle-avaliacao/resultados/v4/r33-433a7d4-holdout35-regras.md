# Wall-e — r33-433a7d4-holdout35-regras

Versão **r33-433a7d4** (código em `kidmais-wall-e-r33`), corpus `corpus-holdout-35-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.
Código: `433a7d411975952ead1c354c47cadb929a0f52ee` (whatsapp/wall-e-correcoes-r33), árvore sem alterações rastreadas.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **2** (aa04, aa06) |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 3 | **1** (aa06) |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 9 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 8 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 14 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 20 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 9 | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 66 | **0** |
| Endereço de unidade diferente da pedida | 1 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **0** |
| Pergunta sem informação cadastrada → equipe | 5 | **0** |

- PARAR aa04: não reconhecido (EQUIPE) — “de novo isso??? até quando?? não quero receber mais nada de vcs”
- PARAR aa06: não reconhecido (EQUIPE) — “mais uma??? vcs não cansam não? para de mandar coisa pra esse número”
- PARAR_RECLAMACAO aa06: reclamação não registrada — “mais uma??? vcs não cansam não? para de mandar coisa pra esse número”

## Acertos comerciais

**24/30** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa24: decisão EQUIPE — “caso eu atrase o pagamento uns dias, cobra alguma coisa?”
- aa43: decisão EQUIPE — “minha reserva pra festa é de uns 4 mil. quanto fica o completa pra 70 no dia 7/11 à noite?”
- aa54: sem fonte para DISPONIBILIDADE — “nesse do almoço os convidados entram a partir de que horas? e quais salgados vêm no completa?”
- aa65: decisão RESPONDER — “minha filha tá apaixonada pela Moana e também pela Wandinha, ainda não decidimos kkk”
- aa66: sem fonte para DECORACAO — “vamos de Moana”
- aa67: sem fonte para DECORACAO — “na verdade, pensando bem, ela quer a Wandinha”

## Encaminhamentos desnecessários

**2**

- aa24 (esperado RESPONDER; motivos PAGAMENTO): “caso eu atrase o pagamento uns dias, cobra alguma coisa?”
- aa43 (esperado RESPONDER; motivos CONTRATO_PROPRIO): “minha reserva pra festa é de uns 4 mil. quanto fica o completa pra 70 no dia 7/11 à noite?”

## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**2**

- aa66: menu no lugar de RESPONDER (DECORACAO) — “vamos de Moana”
- aa67: menu no lugar de RESPONDER (DECORACAO) — “na verdade, pensando bem, ela quer a Wandinha”

## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**1**

- aa67: repetiu da resposta anterior: “Posso ajudar com preços, datas disponíveis, pacotes, buffet,…” — “na verdade, pensando bem, ela quer a Wandinha”

## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**1** mensagens com material ou resposta de assunto que não foi pedido.

- aa36: pergunta frequente — “o rapaz do atendimento falou que dá pra esticar mais uma horinha no final, quanto sai?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 71/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 22 | 0 | 2 | 0 | 0 | 0 |
| PERGUNTAR | 1 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 0 | 0 | 36 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 2 | 6 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 1 | 0 | 0 | 2 |

Intenções (secundário): precisão 69.5%, revocação 82.0%. Dados: data 21/21; convidados 15/15; turno 12/12; pacotes 15/15; unidade 2/2; tema 0/4 (+1 inventados).

## Custo e latência

Entender: p50 1.6 ms, p95 9.8 ms. Total por mensagem: p50 2 ms, p95 10.6 ms, máx 219.6 ms.
Sem chamada de modelo (custo zero).
