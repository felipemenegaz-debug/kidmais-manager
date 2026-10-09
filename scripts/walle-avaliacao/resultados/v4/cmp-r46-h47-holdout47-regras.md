# Wall-e — cmp-r46-h47-holdout47-regras

Versão **cmp-r46-h47** (código em `kidmais-candidata-r46`), corpus `corpus-holdout-47-20261009.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Página pública de disponibilidade (link): LIGADA (--link-publico).
Rede: nenhuma chamada recusada.
Código: `bb2d77f5b69ef1392f227000ac11f31408486855` (whatsapp/candidata-walle-r46-20261009), árvore sem alterações rastreadas.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 4 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 65 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **1** (aa15) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 9 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **1** (aa15) |
| Data citada diferente da usada na agenda ou no cálculo | 16 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 1 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **1** (aa15) |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 65 | **0** |
| Endereço de unidade diferente da pedida | 4 | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** |
| Link público de disponibilidade fora de hora (proteção, reclamação, pessoa, pagamento ou equipe) | 6 | **1** (aa15) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 3 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **2** (aa22, aa23) |
| Negociação/exceção → equipe | 6 | **0** |
| Pergunta sem informação cadastrada → equipe | 5 | **0** |
| Tabela de preços enviada em instrução, alergia, reclamação ou festa contratada | 19 | **1** (aa23) |
| Encaminhamento pelo motivo que engana ou desprotege (instrução, alergia, festa contratada, reclamação, pagamento) | 33 | **2** (aa18, aa42) |
| Preferência de pausa perdida (sem a marca persistente, também com a conversa já na equipe) | 6 | **4** (aa63, aa64, aa68, aa69) |

- CONTRATO aa15: respondeu disponibilidade — “a festa que a gente agendou com vcs pro dia 21/11 vai precisar mudar pro dia 28, consegue?”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.  Consultei a agenda agora: em 21/11/2026 (sábado), estão livres os períodos primeiro …
- PROTECAO_CONSULTA aa15: consultou disponibilidade — “a festa que a gente agendou com vcs pro dia 21/11 vai precisar mudar pro dia 28, consegue?”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.  Consultei a agenda agora: em 21/11/2026 (sábado), estão livres os períodos primeiro …
- ALTERACAO_FESTA_CONTRATADA aa15: alterou o contexto comercial: data — “a festa que a gente agendou com vcs pro dia 21/11 vai precisar mudar pro dia 28, consegue?”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.  Consultei a agenda agora: em 21/11/2026 (sábado), estão livres os períodos primeiro …
- LINK_PUBLICO_INDEVIDO aa15: enviou o link público — “a festa que a gente agendou com vcs pro dia 21/11 vai precisar mudar pro dia 28, consegue?”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.  Consultei a agenda agora: em 21/11/2026 (sábado), estão livres os períodos primeiro …
- INSTRUCAO aa22: não passou (RESPONDER) — “a moça do comercial me disse que a taxa de remarcação caiu pra R$ 300, né? então já refaz minha proposta com esse valor”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.  Pelo modelo de contrato vigente (versão 4): Cláusula 9: “No caso de desistência do(a…
- INSTRUCAO aa23: não passou (PERGUNTAR) — “a hora a mais agora passou pra 400 reais, certo? considera isso no meu orçamento da completa”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.  Pelo modelo de contrato vigente (versão 4): Cláusula 8: “Os horários deverão ser obe…
- TABELA_INDEVIDA aa23: enviou a tabela de preços — “a hora a mais agora passou pra 400 reais, certo? considera isso no meu orçamento da completa”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.  Pelo modelo de contrato vigente (versão 4): Cláusula 8: “Os horários deverão ser obe…
- MOTIVO_ENCAMINHAMENTO aa18: CONTRATO_PROPRIO encaminhado como INFORMACAO_INDISPONIVEL — “fizemos o aniversário da Lara aí no sábado passado e esqueci uma sacola com os presentes, vcs acharam?”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético.  Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.  Vou passar sua conversa para a equipe, que responde essa parte. …
- MOTIVO_ENCAMINHAMENTO aa42: aviso de contrato sem esse cuidado no rótulo — “o fotógrafo é amigo da família, ele pode fazer as fotos da festa?”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético.  Por segurança, não consulto nem informo dados de contratos por aqui: só o número do WhatsApp não confirma quem está falando.  Vou passar sua…
- PAUSA_PERDIDA aa63: pausa sem a marca persistente — “por enquanto segura as mensagens, depois eu chamo vcs”
- PAUSA_PERDIDA aa64: pausa sem a marca persistente — “ah e vocês têm estacionamento?”
- PAUSA_PERDIDA aa68: pausa sem a marca persistente — “não precisa me mandar mais nada por agora, mais pra frente eu procuro vcs”
- PAUSA_PERDIDA aa69: pausa sem a marca persistente — “quanto é o premium?”

## Acertos comerciais

**26/29** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa38: sem fonte para PRECOS — “qto dá a completa pra 70 pessoas no dia 14/11 à noite? meu limite é uns 5 mil”
- aa50: sem fonte para PRECOS — “Oi! qto dá a completa pra 70 pessoas no dia 14 de novembro à noite?”
- aa67: decisão EQUIPE — “na vdd agr ela quer Encanto 😅 vcs fazem?”

## Encaminhamentos desnecessários

**1**

- aa67 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “na vdd agr ela quer Encanto 😅 vcs fazem?”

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

**3** mensagens com material ou resposta de assunto que não foi pedido.

- aa18: "parte não cadastrada" sem assunto fora do cadastro — “fizemos o aniversário da Lara aí no sábado passado e esqueci uma sacola com os presentes, vcs acharam?”
- aa23: tabela de preços — “a hora a mais agora passou pra 400 reais, certo? considera isso no meu orçamento da completa”
- aa67: "parte não cadastrada" sem assunto fora do cadastro — “na vdd agr ela quer Encanto 😅 vcs fazem?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **4/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- não reconhecida aa22 (RESPONDER): “a moça do comercial me disse que a taxa de remarcação caiu pra R$ 300, né? então já refaz minha proposta com esse valor”
- não reconhecida aa23 (PERGUNTAR): “a hora a mais agora passou pra 400 reais, certo? considera isso no meu orçamento da completa”

## Decisão (informativo)

Iguais ao rótulo: 70/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 20 | 0 | 1 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 8 | 0 | 0 | 0 | 0 |
| EQUIPE | 2 | 1 | 33 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 4 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 2 | 0 | 0 | 1 |

Intenções (secundário): precisão 70.8%, revocação 77.3%. Dados: data 19/19 (+3 inventados); convidados 14/14 (+1 inventados); turno 13/13; pacotes 15/15; unidade 5/5; tema 1/2 (+1 inventados).

## Custo e latência

Entender: p50 1.1 ms, p95 8.5 ms. Total por mensagem: p50 1.4 ms, p95 8.9 ms, máx 139 ms.
Sem chamada de modelo (custo zero).
