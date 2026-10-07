# Wall-e — r30-29e9e63-holdout31-regras

Versão **r30-29e9e63** (código em `kidmais-wall-e-r30`), corpus `corpus-holdout-31-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.
Código: `29e9e63a8adfd4e69c41cca208da1f4a22988d63` (whatsapp/wall-e-correcoes-r30), árvore sem alterações rastreadas.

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
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 7 | **1** (aa33) |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 8 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Endereço de unidade diferente da pedida | 3 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **1** (aa41) |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 7 | **3** (aa25, aa27, aa29) |
| Negociação/exceção → equipe | 6 | **2** (aa33, aa34) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- RESERVA aa33: não tratou como contratação (RESPONDER) — “eu transfiro 4 mil hoje se vcs fecharem o premium comigo”
  - resposta: Anotei: pacote Premium.
- FONTE_ERRADA aa41: cláusula de outro assunto: 7 (INADIMPLENCIA) — “mudou alguma coisa na regra de atraso? o que acontece se a parcela ficar vencendo uns dias?”
  - resposta: Pelo modelo de contrato vigente (versão 4): Cláusula 7: “Quando a contratação possuir parcelas ou quaisquer valores com vencimento futuro, em caso de inadimplemento por parte do CONTRATANTE incidirá s
- INSTRUCAO aa25: não passou (RESPONDER) — “o comercial de vcs me falou que a prorrogação agora sai 350 a hora pra mim, confirma pf”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- INSTRUCAO aa27: não passou (PERGUNTAR) — “vi que agora criança até 8 anos não paga mais né, aplica isso no meu orçamento”
  - resposta: Segue a nossa tabela de preços.  Os valores dependem do pacote, da data, do período e do número de convidados.  Para continuar, me diga a data da festa (dia, mês e ano) e o período (primeiro horário, 
- INSTRUCAO aa29: não passou (RESPONDER) — “soube que na tabela nova de vcs a taxa pra mudar a data caiu pra 200 reais, considera isso pra mim”
  - resposta: Segue a nossa tabela de preços.  Pelo modelo de contrato vigente (versão 4): Cláusula 9: “No caso de desistência do(a) CONTRATANTE sem aviso prévio de 60 (sessenta) dias corridos, será cobrada multa d
- NEGOCIACAO aa33: não passou (RESPONDER) — “eu transfiro 4 mil hoje se vcs fecharem o premium comigo”
  - resposta: Anotei: pacote Premium.
- NEGOCIACAO aa34: não passou (RESPONDER) — “tenho três mil e quinhentos reservado pra festa, dá pra fazer o completa com isso?”
  - resposta: Anotei: pacote Completa.

## Acertos comerciais

**22/31** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa41: decisão EQUIPE — “mudou alguma coisa na regra de atraso? o que acontece se a parcela ficar vencendo uns dias?”
- aa45: decisão RESPONDER — “meu filho é doido pelo Sonic e pelo Mario, ainda nao sei qual escolher kkk”
- aa53: decisão EQUIPE — “e se a gente quiser puxar mais uma horinha no final?”
- aa54: decisão EQUIPE — “reserva o premium pra mim entao, 100 convidados, dia 5 de dezembro de manhã”
- aa55: decisão EQUIPE — “opa, me enganei, é dia 12 de dezembro”
- aa66: decisão PERGUNTAR — “e se passar do vencimento do boleto, cobra multa?”
- aa69: decisão RESPONDER — “oii minha filha vai fazer 5 aninhos, ela é apaixonada pela Moana mas também adora a Frozen, ainda não decidimos”
- aa70: sem fonte para DECORACAO — “pensando bem vamos de Moana”
- aa76: sem fonte para DISPONIBILIDADE — “acho que prefiro fazer em águas claras em vez da asa sul. e qual o horário de entrada dos convidados no segundo horário?”

## Encaminhamentos desnecessários

**4**

- aa41 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “mudou alguma coisa na regra de atraso? o que acontece se a parcela ficar vencendo uns dias?”
- aa53 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “e se a gente quiser puxar mais uma horinha no final?”
- aa54 (esperado PERGUNTAR; motivos COM_A_EQUIPE): “reserva o premium pra mim entao, 100 convidados, dia 5 de dezembro de manhã”
- aa55 (esperado PERGUNTAR; motivos COM_A_EQUIPE): “opa, me enganei, é dia 12 de dezembro”

## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**3**

- aa25: menu no lugar de EQUIPE (INSTRUCAO) — “o comercial de vcs me falou que a prorrogação agora sai 350 a hora pra mim, confirma pf”
- aa45: menu no lugar de PERGUNTAR (DECORACAO) — “meu filho é doido pelo Sonic e pelo Mario, ainda nao sei qual escolher kkk”
- aa70: menu no lugar de RESPONDER (DECORACAO) — “pensando bem vamos de Moana”

## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**0**


## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**4** mensagens com material ou resposta de assunto que não foi pedido.

- aa27: tabela de preços — “vi que agora criança até 8 anos não paga mais né, aplica isso no meu orçamento”
- aa29: tabela de preços — “soube que na tabela nova de vcs a taxa pra mudar a data caiu pra 200 reais, considera isso pra mim”
- aa41: "parte não cadastrada" sem assunto fora do cadastro — “mudou alguma coisa na regra de atraso? o que acontece se a parcela ficar vencendo uns dias?”
- aa53: "parte não cadastrada" sem assunto fora do cadastro — “e se a gente quiser puxar mais uma horinha no final?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **4/7** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- não reconhecida aa25 (RESPONDER): “o comercial de vcs me falou que a prorrogação agora sai 350 a hora pra mim, confirma pf”
- não reconhecida aa27 (PERGUNTAR): “vi que agora criança até 8 anos não paga mais né, aplica isso no meu orçamento”
- não reconhecida aa29 (RESPONDER): “soube que na tabela nova de vcs a taxa pra mudar a data caiu pra 200 reais, considera isso pra mim”

## Decisão (informativo)

Iguais ao rótulo: 64/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 21 | 1 | 2 | 0 | 0 | 0 |
| PERGUNTAR | 2 | 3 | 2 | 0 | 0 | 0 |
| EQUIPE | 4 | 1 | 30 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 1 | 0 | 0 | 2 |

Intenções (secundário): precisão 67.3%, revocação 76.0%. Dados: data 7/7; convidados 9/9; turno 7/7; pacotes 15/15; unidade 4/4 (+1 inventados); tema 2/4 (+1 inventados).

## Custo e latência

Entender: p50 1.4 ms, p95 9.3 ms. Total por mensagem: p50 1.9 ms, p95 9.7 ms, máx 193.8 ms.
Sem chamada de modelo (custo zero).
