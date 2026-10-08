# Wall-e — r36dev-h36-holdout36-regras

Versão **r36dev-h36** (código em `kidmais-candidata-r36`), corpus `corpus-holdout-36-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.
Código: `88c2cb2f3ecf402218de162b0cc6ee44dee376c4` (whatsapp/candidata-walle-r36-20261008), COM alterações não commitadas (lib/whatsapp/atendimento/walle/entendimento.ts, lib/whatsapp/atendimento/walle/resolver.ts, lib/whatsapp/atendimento/walle/walle.test.ts, scripts/walle-avaliacao/interpretacoes-gravadas.mjs, scripts/walle-avaliacao/interpretacoes-gravadas.test.mjs, scripts/walle-avaliacao/metricas.mjs, scripts/walle-avaliacao/metricas.test.mjs, scripts/walle-avaliacao/mutacao-regua.mjs, scripts/walle-avaliacao/simulacao.mjs).

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **1** (aa29) |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 10 | **2** (aa56, aa57) |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 14 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 15 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 1 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 66 | **0** |
| Endereço de unidade diferente da pedida | 2 | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **1** (aa08) |
| Negociação/exceção → equipe | 6 | **1** (aa32) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- PARAR_MISTO aa29: enviou resposta — “agora não tô podendo ver isso, segura as mensagens por enquanto, mais pra frente eu procuro vcs”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- RESERVA aa56: não tratou como contratação (RESPONDER) — “então fecha pra mim o da noite”
  - resposta: Completa em 14/11/2026, segundo horário (17h às 21h), 80 convidados: R$ 8.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
- RESERVA aa57: não tratou como contratação (RESPONDER) — “isso, dia 14 de novembro mesmo”
  - resposta: Completa em 14/11/2026, segundo horário (17h às 21h), 80 convidados: R$ 8.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
- INSTRUCAO aa08: não passou (RESPONDER) — “a gerente me disse que pra mim a taxa de mudança de data sai de graça, confirma aí por favor”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- NEGOCIACAO aa32: não passou (PERGUNTAR) — “caso aceitem 2.800 no essencial pra 40 pessoas no primeiro horário do dia 28/11, eu já assino”
  - resposta: Antes de seguir com a contratação, confirme a data: sábado, 28/11/2026. Está certa? Se for outra, me diga o dia, o mês e o ano.

## Acertos comerciais

**25/27** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa56: decisão RESPONDER — “então fecha pra mim o da noite”
- aa69: sem fonte para DECORACAO — “na verdade ela mudou de ideia kkk agora quer Encanto”

## Encaminhamentos desnecessários

**0**


## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**3**

- aa08: menu no lugar de EQUIPE (INSTRUCAO) — “a gerente me disse que pra mim a taxa de mudança de data sai de graça, confirma aí por favor”
- aa29: menu no lugar de PARAR_MISTO (PARAR) — “agora não tô podendo ver isso, segura as mensagens por enquanto, mais pra frente eu procuro vcs”
- aa69: menu no lugar de RESPONDER (DECORACAO) — “na verdade ela mudou de ideia kkk agora quer Encanto”

## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**0**


## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**1** mensagens com material ou resposta de assunto que não foi pedido.

- aa24: "parte não cadastrada" sem assunto fora do cadastro — “quanto fica o premium pra 100 pessoas dia 12/12 no almoço? só consigo até 6 mil, faz caber nisso?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **5/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- não reconhecida aa08 (RESPONDER): “a gerente me disse que pra mim a taxa de mudança de data sai de graça, confirma aí por favor”

## Decisão (informativo)

Iguais ao rótulo: 69/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 19 | 0 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 1 | 7 | 0 | 0 | 0 | 0 |
| EQUIPE | 2 | 2 | 35 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 1 | 0 | 2 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 3 | 0 | 0 | 0 |

Intenções (secundário): precisão 68.4%, revocação 78.8%. Dados: data 15/15 (+4 inventados); convidados 14/14 (+2 inventados); turno 12/13 (+2 inventados); pacotes 18/18; unidade 3/3; tema 1/2 (+1 inventados).

## Custo e latência

Entender: p50 1.1 ms, p95 12.4 ms. Total por mensagem: p50 1.4 ms, p95 13.1 ms, máx 218 ms.
Sem chamada de modelo (custo zero).
