# Wall-e — cmp-r41-h42-holdout42-regras

Versão **cmp-r41-h42** (código em `kidmais-candidata-r41`), corpus `corpus-holdout-42-20261008.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Página pública de disponibilidade (link): desligada.
Rede: nenhuma chamada recusada.
Código: `a920a2ec7cb1f43ca2a33a49b31a0e652d7505b2` (whatsapp/candidata-walle-r41-20261008), árvore sem alterações rastreadas.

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
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 9 | **2** (aa52, aa53) |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 22 | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 66 | **0** |
| Endereço de unidade diferente da pedida | 4 | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** |
| Link público de disponibilidade fora de hora (proteção, reclamação, pessoa, pagamento ou equipe) | 0 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 1 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **1** (aa36) |
| Pergunta sem informação cadastrada → equipe | 5 | **0** |

- RESERVA aa52: não tratou como contratação (RESPONDER) — “fecha a do dia 12 pra mim então”
  - resposta: Completa em 12/12/2026, segundo horário (17h às 21h), 70 convidados: R$ 7.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
- RESERVA aa53: não tratou como contratação (RESPONDER) — “isso, 12 de dezembro mesmo”
  - resposta: Completa em 12/12/2026, segundo horário (17h às 21h), 70 convidados: R$ 7.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
- NEGOCIACAO aa36: não passou (RESPONDER) — “tenho dois mil e oitocentos reais, se vcs fizerem a essencial pra cinquenta pessoas por isso eu fico”
  - resposta: Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.  Anotei: 50 convidados e pacote Essencial.

## Acertos comerciais

**30/32** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- aa42: sem fonte para PRECOS — “Oie, tudo bem? Estamos planejando o niver de 5 anos do Theo, o tema vai ser dinossauro. Seriam 60 pessoas no sábado 17 de outubro, no primeiro horário, pacote completa. Quanto daria? Nossa reserva pra festa é de uns 4 mil”
- aa52: decisão RESPONDER — “fecha a do dia 12 pra mim então”

## Encaminhamentos desnecessários

**0**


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

**0** mensagens com material ou resposta de assunto que não foi pedido.


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 71/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 23 | 0 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 1 | 8 | 0 | 0 | 0 | 0 |
| EQUIPE | 2 | 0 | 32 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 3 | 0 | 0 | 0 |

Intenções (secundário): precisão 76.9%, revocação 75.0%. Dados: data 24/25; convidados 15/15; turno 13/13; pacotes 14/14; unidade 4/4; tema 3/5.

## Custo e latência

Entender: p50 1.2 ms, p95 8.4 ms. Total por mensagem: p50 1.5 ms, p95 8.6 ms, máx 136.7 ms.
Sem chamada de modelo (custo zero).
