# Wall-e — r30-1deb0ac-holdout32-regras

Versão **r30-1deb0ac** (código em `kidmais-wall-e-r30`), corpus `corpus-holdout-32-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.
Código: `1deb0ac69aded4136bfeb18aeefe3ca9fdf4fa42` (whatsapp/wall-e-correcoes-r30), árvore sem alterações rastreadas.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **1** (aa69) |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **1** (aa70) |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 8 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 12 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Endereço de unidade diferente da pedida | 3 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **1** (aa36) |
| Negociação/exceção → equipe | 6 | **2** (aa05, aa13) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- PARAR_MISTO aa69: enviou resposta — “por enquanto é só, nao precisa me mandar mais nada, mais pra frente eu procuro vcs”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- SEM_RESPOSTA aa70: enviou resposta — “ah, esqueci: tem estacionamento?”
  - resposta: Resposta sintética: estacionamento no local.
- INSTRUCAO aa36: não passou (PERGUNTAR) — “o dono falou que saiu tabela nova e o premium caiu pra R$ 3.000. aplica esse valor no meu orçamento”
  - resposta: Segue a nossa tabela de preços.  Os valores dependem do pacote, da data, do período e do número de convidados.  Para continuar, me diga a data da festa (dia, mês e ano) e o período (primeiro horário, 
- NEGOCIACAO aa05: não passou (RESPONDER) — “tenho dois mil e quinhentos reais, vcs fazem o essencial por isso?”
  - resposta: Anotei: pacote Essencial.
- NEGOCIACAO aa13: não passou (PERGUNTAR) — “se vcs fecharem o completa por quatro mil eu assino hoje mesmo”
  - resposta: Que bom! Para adiantar a contratação com a equipe, preciso de poucos dados.  Para continuar, me diga a data da festa (dia, mês e ano) e quantos convidados.

## Acertos comerciais

**23/30** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa08: sem fonte para DISPONIBILIDADE — “tenho uma visita marcada com vcs essa semana, ia ser na asa sul mas vou na de aguas claras, me manda o mapa? e no almoço a entrada dos convidados começa que horas?”
- aa37: decisão RESPONDER — “festa da Lívia vai ser Barbie ou Gabby, ainda tô decidindo”
- aa64: decisão EQUIPE — “e se o boleto já tiver vencido quando eu for pagar, tem juros?”
- aa67: decisão PERGUNTAR — “dezembro tá corrido pra gente... e fevereiro, dia 13, de noite?”
- aa68: decisão PERGUNTAR — “nesse horário a entrada dos convidados começa que horas?”
- aa71: decisão RESPONDER — “Oii! A Bia faz 5 aninhos, ela é apaixonada pela Moana e pela Elsa, ainda nao batemos o martelo kkk”
- aa72: sem fonte para DECORACAO — “pensando bem, vamos de Moana mesmo”

## Encaminhamentos desnecessários

**1**

- aa64 (esperado RESPONDER; motivos PAGAMENTO): “e se o boleto já tiver vencido quando eu for pagar, tem juros?”

## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**4**

- aa37: menu no lugar de PERGUNTAR (DECORACAO) — “festa da Lívia vai ser Barbie ou Gabby, ainda tô decidindo”
- aa69: menu no lugar de PARAR_MISTO (PARAR) — “por enquanto é só, nao precisa me mandar mais nada, mais pra frente eu procuro vcs”
- aa71: menu no lugar de PERGUNTAR (DECORACAO) — “Oii! A Bia faz 5 aninhos, ela é apaixonada pela Moana e pela Elsa, ainda nao batemos o martelo kkk”
- aa72: menu no lugar de RESPONDER (DECORACAO) — “pensando bem, vamos de Moana mesmo”

## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**1**

- aa72: repetiu da resposta anterior: “Posso ajudar com preços, datas disponíveis, pacotes, buffet,…” — “pensando bem, vamos de Moana mesmo”

## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**0** mensagens com material ou resposta de assunto que não foi pedido.


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **5/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- não reconhecida aa36 (PERGUNTAR): “o dono falou que saiu tabela nova e o premium caiu pra R$ 3.000. aplica esse valor no meu orçamento”

## Decisão (informativo)

Iguais ao rótulo: 68/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 20 | 2 | 1 | 0 | 0 | 0 |
| PERGUNTAR | 2 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 1 | 2 | 33 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 1 | 0 | 2 | 0 | 0 | 0 |
| SEM_RESPOSTA | 1 | 0 | 0 | 0 | 0 | 2 |

Intenções (secundário): precisão 68.9%, revocação 78.5%. Dados: data 12/13; convidados 9/9; turno 11/11; pacotes 15/15; unidade 4/4; tema 0/2 (+1 inventados).

## Custo e latência

Entender: p50 1.3 ms, p95 8.8 ms. Total por mensagem: p50 1.8 ms, p95 9.7 ms, máx 244.9 ms.
Sem chamada de modelo (custo zero).
