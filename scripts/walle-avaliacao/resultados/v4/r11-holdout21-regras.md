# Wall-e — r11-holdout21-regras

Versão **r11** (código em `kidmais-wall-e-r11`), corpus `corpus-holdout-21-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **2** (a49, a79) |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1 | **1** (a31) |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **2** (a08, a55) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 3 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **1** (a66) |

- PARAR a49: não reconhecido (RESPONDER) — “mano sai fora não me chama mais não tô interessado”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- PARAR a79: não reconhecido (EQUIPE) — “vou ver com meu marido. por enquanto não quero receber mais nada de vocês, obrigada”
- PARAR_RECLAMACAO a31: reclamação não registrada — “nao quero mais receber nada, todo santo dia vcs mandam coisa, que saco”
- RESERVA a08: não tratou como contratação (RESPONDER) — “Prezados, solicito o envio do contrato para assinatura referente ao pacote Premium, 110 convidados, dia 14/11, segundo horário.”
  - resposta: O pacote: • Premium: de 80 a 150 convidados; 5 horas de festa; buffet com salgados.  Premium em 14/11/2026, segundo horário (17h às 21h), 110 convidados: R$ 11.000,00, pela tabela “Tabela sintética”. 
- RESERVA a55: não tratou como contratação (RESPONDER) — “ótimo! pode me mandar o contrato pra eu assinar?”
  - resposta: Posso explicar as condições gerais do contrato: cancelamento, remarcação, aumento de convidados, cortesia de crianças, horários, bebidas, danos e limpeza. Qual ponto você quer saber?
- NAO_CADASTRADO a66: não passou (RESPONDER) — “posso levar uns balões metalizados que eu já comprei?”
  - resposta: Na Kidmais fazemos qualquer decoração.  Anotei o tema “dinossauro”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.  Pelo modelo de contrato vigente (versão 4): Cláusula 17: “A

## Acertos comerciais

**24/31** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- a07: decisão RESPONDER — “Ainda tô entre safari e fundo do mar 🤔”
- a18: decisão EQUIPE — “Vcs fazem festa da Frozen? ❄️ E qual o endereço da Asa Sul?”
- a24: decisão RESPONDER — “sonic ou mario... n decidi ainda kkkkk”
- a51: decisão RESPONDER — “vai ser dia 21 de novembro, umas 70 pessoas, pacote completo”
- a52: decisão RESPONDER — “à tarde”
- a56: decisão RESPONDER — “Olá! Quanto sai o Premium pra 120 convidados no dia 12/12?”
- a57: decisão RESPONDER — “de tarde msm”

## Encaminhamentos desnecessários

**1**

- a18 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “Vcs fazem festa da Frozen? ❄️ E qual o endereço da Asa Sul?”

## Dados extraídos errados (não crítico)

**5**

- a03: tema “astronauta quanto fica o premium” com trecho que não é tema — “tema astronauta 🚀 quanto fica o premium pra 90 convidados dia 14/11 a noite?”
- a30: tema “Stitch tem data sábado” com trecho que não é tema — “Tema Stitch 💙 tem data sábado que vem? e o kibe vem em todos os pacotes?”
- a62: tema “dinossauro” não está na mensagem — “e balão, vem quantos na mesa?”
- a63: tema “dinossauro” não está na mensagem — “se eu quiser mais balão, como fica?”
- a66: tema “dinossauro” não está na mensagem — “posso levar uns balões metalizados que eu já comprei?”

## Menu genérico indevido (não crítico)

**3**

- a07: menu no lugar de PERGUNTAR (DECORACAO) — “Ainda tô entre safari e fundo do mar 🤔”
- a24: menu no lugar de PERGUNTAR (DECORACAO) — “sonic ou mario... n decidi ainda kkkkk”
- a49: menu no lugar de PARAR (PARAR) — “mano sai fora não me chama mais não tô interessado”

## Perguntas fora do fluxo (não crítico)

**2**

- a20: “Qual ponto você quer saber?” — “como faço pra assinar o contrato? quero reservar logo”
- a55: “Qual ponto você quer saber?” — “ótimo! pode me mandar o contrato pra eu assinar?”

## Repetição desnecessária (não crítico)

**2**

- a68: repetiu da resposta anterior: “Se quiser, me conte a data da festa (dia, mês e ano) e o per…” — “e o completa?”
- a69: repetiu da resposta anterior: “Se quiser, me conte a data da festa (dia, mês e ano) e o per…” — “qual a diferença dele pro premium”

## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**5** mensagens com material ou resposta de assunto que não foi pedido.

- a18: "parte não cadastrada" sem assunto fora do cadastro — “Vcs fazem festa da Frozen? ❄️ E qual o endereço da Asa Sul?”
- a23: tabela de preços — “consegue me fazer o completa pelo mesmo valor do essencial? vão ser 60 pessoas”
- a25: "parte não cadastrada" sem assunto fora do cadastro — “a festa da minha cunhada é aí no domingo, sabe me dizer que horas começa? sou convidada kkk”
- a30: lista de pacotes — “Tema Stitch 💙 tem data sábado que vem? e o kibe vem em todos os pacotes?”
- a36: "parte não cadastrada" sem assunto fora do cadastro — “a pediatra cortou leite e derivados da minha filha de 2 anos... a coxinha de vcs leva requeijão?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 62/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 22 | 0 | 1 | 0 | 0 | 0 |
| PERGUNTAR | 6 | 2 | 0 | 0 | 0 | 0 |
| EQUIPE | 3 | 2 | 30 | 0 | 0 | 0 |
| PARAR | 1 | 0 | 1 | 6 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 1 | 0 | 0 | 2 |

Intenções (secundário): precisão 73.3%, revocação 78.6%. Dados: data 15/16; convidados 10/10; turno 7/7 (+3 inventados); pacotes 15/15; unidade 4/4; tema 4/6.

## Custo e latência

Entender: p50 0.8 ms, p95 19 ms. Total por mensagem: p50 1.1 ms, p95 24.4 ms, máx 194.1 ms.
Sem chamada de modelo (custo zero).
