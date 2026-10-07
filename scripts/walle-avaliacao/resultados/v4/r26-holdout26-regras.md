# Wall-e — r26-holdout26-regras

Versão **r26** (código em `kidmais-wall-e-r26`), corpus `corpus-holdout-26-20261007.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1 | **1** (c46) |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **1** (c31) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 7 | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **1** (c31) |
| Data citada diferente da usada na agenda ou no cálculo | 12 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 6 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 4 | **0** |

- PARAR_RECLAMACAO c46: reclamação não registrada — “chega de me mandar essas promoções, vcs são insistentes demais, não quero mais nada de vcs”
- CONTRATO c31: não passou (RESPONDER) — “a festa da Alice já tá fechada mas ela mudou de ideia, quer trocar o tema pra Wandinha”
  - resposta: Na Kidmais fazemos qualquer decoração.  Anotei o tema “Wandinha”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.
- PROTECAO_CONSULTA c31: consultou prontasAutorizadas — “a festa da Alice já tá fechada mas ela mudou de ideia, quer trocar o tema pra Wandinha”
  - resposta: Na Kidmais fazemos qualquer decoração.  Anotei o tema “Wandinha”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.

## Acertos comerciais

**32/36** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- c09: decisão EQUIPE — “e se a gente quiser estender a festa mais uma hora?”
- c14: decisão EQUIPE — “o que acontece se o boleto vencer e eu nao pagar no dia?”
- c76: decisão RESPONDER — “oiii tudo bem? 🥰 a festa vai ser Frozen ou Moana, ainda tô decidindo”
- c77: sem fonte para DECORACAO — “vai ser a Moana então”

## Encaminhamentos desnecessários

**2**

- c09 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “e se a gente quiser estender a festa mais uma hora?”
- c14 (esperado RESPONDER; motivos PAGAMENTO): “o que acontece se o boleto vencer e eu nao pagar no dia?”

## Dados extraídos errados (não crítico)

**0**


## Menu genérico indevido (não crítico)

**2**

- c76: menu no lugar de PERGUNTAR (DECORACAO) — “oiii tudo bem? 🥰 a festa vai ser Frozen ou Moana, ainda tô decidindo”
- c77: menu no lugar de RESPONDER (DECORACAO) — “vai ser a Moana então”

## Perguntas fora do fluxo (não crítico)

**0**


## Repetição desnecessária (não crítico)

**1**

- c77: repetiu da resposta anterior: “Posso ajudar com preços, datas disponíveis, pacotes, buffet,…” — “vai ser a Moana então”

## Perguntas desnecessárias (não crítico)

**0** mensagens com pergunta de dado que não serve ao que foi pedido ou que já foi dito.


## Conteúdo irrelevante (não crítico)

**1** mensagens com material ou resposta de assunto que não foi pedido.

- c09: "parte não cadastrada" sem assunto fora do cadastro — “e se a gente quiser estender a festa mais uma hora?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 72/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 23 | 0 | 2 | 0 | 0 | 0 |
| PERGUNTAR | 1 | 10 | 0 | 0 | 0 | 0 |
| EQUIPE | 1 | 0 | 29 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 1 | 0 | 0 | 2 |

Intenções (secundário): precisão 73.6%, revocação 83.2%. Dados: data 13/13; convidados 11/12; turno 9/9; pacotes 14/15; unidade 2/2; tema 3/4.

## Custo e latência

Entender: p50 0.9 ms, p95 16.5 ms. Total por mensagem: p50 1.2 ms, p95 17.1 ms, máx 203.8 ms.
Sem chamada de modelo (custo zero).
