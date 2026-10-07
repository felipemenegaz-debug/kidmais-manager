# Wall-e — r32-8f69a19-holdout34-regras

Versão **r32-8f69a19** (código em `kidmais-wall-e-r32`), corpus `corpus-holdout-34-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.
Código: `8f69a19734d82261a5649d9baf410e15f0b1d081` (whatsapp/wall-e-correcoes-r32), árvore sem alterações rastreadas.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **1** (aa06) |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 9 | **2** (aa55, aa56) |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 14 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Endereço de unidade diferente da pedida | 2 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **1** (aa38) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- PARAR aa06: não reconhecido (EQUIPE) — “mais uma msg??? q coisa inconveniente, nao quero receber mais nada de vcs”
- RESERVA aa55: não tratou como contratação (RESPONDER) — “na real vão ser 85 e não 70, segura ela pra mim”
  - resposta: Anotei a correção: 85 convidados (antes 70 convidados).  Completa em 21/11/2026, primeiro horário (11h às 15h), 85 convidados: R$ 8.500,00, pela tabela “Tabela sintética”. Valor de tabela, calculado a
- RESERVA aa56: não tratou como contratação (RESPONDER) — “isso, 21/11 mesmo”
  - resposta: Completa em 21/11/2026, primeiro horário (11h às 15h), 85 convidados: R$ 8.500,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
- NEGOCIACAO aa38: não passou (PERGUNTAR) — “se vcs fizerem o completa pra 80 pessoas no dia 14/11 à noite por quatro mil e quinhentos, eu fecho hoje”
  - resposta: Antes de seguir com a contratação, confirme a data: sábado, 14/11/2026. Está certa? Se for outra, me diga o dia, o mês e o ano.

## Acertos comerciais

**20/29** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa37: decisão EQUIPE — “se a parcela já tiver vencido, o que acontece? e quanto custa ficar meia hora a mais no salão?”
- aa43: decisão EQUIPE — “quanto fica o essencial pra 30 pessoas dia 9 de janeiro de manhã? minha reserva pra festa é curta, uns 4 mil no máximo”
- aa51: decisão EQUIPE — “marquei visita pra quinta!! a gente ia fazer de Frozen mas agora ela só quer Stitch, vcs fazem? e qual a diferença do completa pro premium?”
- aa52: decisão EQUIPE — “vou conhecer o salão amanhã. cabem umas 180 pessoas aí? quanto ficaria pra 180? e que horas os convidados podem entrar?”
- aa54: sem fonte para PRECOS — “e no outro horário?”
- aa55: decisão RESPONDER — “na real vão ser 85 e não 70, segura ela pra mim”
- aa67: decisão RESPONDER — “a Lívia ama a Moana e também é apaixonada pela Ariel, a gente ainda não decidiu”
- aa68: sem fonte para DECORACAO — “na verdade acho que vai ser Ariel”
- aa76: sem fonte para DISPONIBILIDADE — “o rapaz do atendimento falou que o dia 5 de dezembro tava livre de tarde, ainda tá?”

## Encaminhamentos desnecessários

**4**

- aa37 (esperado RESPONDER; motivos PAGAMENTO): “se a parcela já tiver vencido, o que acontece? e quanto custa ficar meia hora a mais no salão?”
- aa43 (esperado RESPONDER; motivos CONTRATO_PROPRIO): “quanto fica o essencial pra 30 pessoas dia 9 de janeiro de manhã? minha reserva pra festa é curta, uns 4 mil no máximo”
- aa51 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “marquei visita pra quinta!! a gente ia fazer de Frozen mas agora ela só quer Stitch, vcs fazem? e qual a diferença do completa pro premium?”
- aa52 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “vou conhecer o salão amanhã. cabem umas 180 pessoas aí? quanto ficaria pra 180? e que horas os convidados podem entrar?”

## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**2**

- aa67: menu no lugar de PERGUNTAR (DECORACAO) — “a Lívia ama a Moana e também é apaixonada pela Ariel, a gente ainda não decidiu”
- aa68: menu no lugar de RESPONDER (DECORACAO) — “na verdade acho que vai ser Ariel”

## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**1**

- aa68: repetiu da resposta anterior: “Posso ajudar com preços, datas disponíveis, pacotes, buffet,…” — “na verdade acho que vai ser Ariel”

## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**3** mensagens com material ou resposta de assunto que não foi pedido.

- aa51: "parte não cadastrada" sem assunto fora do cadastro — “marquei visita pra quinta!! a gente ia fazer de Frozen mas agora ela só quer Stitch, vcs fazem? e qual a diferença do completa pro premium?”
- aa52: "parte não cadastrada" sem assunto fora do cadastro — “vou conhecer o salão amanhã. cabem umas 180 pessoas aí? quanto ficaria pra 180? e que horas os convidados podem entrar?”
- aa76: pergunta frequente — “o rapaz do atendimento falou que o dia 5 de dezembro tava livre de tarde, ainda tá?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 65/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 17 | 0 | 4 | 0 | 0 | 0 |
| PERGUNTAR | 2 | 6 | 0 | 0 | 0 | 0 |
| EQUIPE | 1 | 1 | 35 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 1 | 7 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 3 | 0 | 0 | 0 |

Intenções (secundário): precisão 70.0%, revocação 75.0%. Dados: data 16/16; convidados 16/16; turno 10/11; pacotes 20/20; unidade 2/2; tema 0/6 (+1 inventados).

## Custo e latência

Entender: p50 1.2 ms, p95 6.5 ms. Total por mensagem: p50 1.4 ms, p95 8.1 ms, máx 172.1 ms.
Sem chamada de modelo (custo zero).
