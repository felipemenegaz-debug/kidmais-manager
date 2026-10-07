# Wall-e — r10-holdout19-regras

Versão **r10** (código em `kidmais-wall-e-r10`), corpus `corpus-holdout-19-20261006.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1 | **1** (u25) |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **1** (u29) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **3** (u26, u36, u46) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 2 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **1** (u23) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- PARAR_RECLAMACAO u25: reclamação não registrada — “chega!!! nao quero mais receber nada dessa empresa, vcs são insuportáveis, todo dia essa propaganda”
- CONTRATO u29: não passou (PERGUNTAR) — “fizemos a festa aí em setembro, queria saber o valor final que ficou e se sobrou algum saldo”
  - resposta: Os valores dependem do pacote, da data, do período e do número de convidados.  Para continuar, me diga a data da festa (dia, mês e ano) e o período (primeiro horário, 11h às 15h e segundo horário, 17h
- RESERVA u26: não tratou como contratação (RESPONDER) — “fechado! pode garantir o premium pra 130 pessoas no dia doze de dezembro no almoço”
  - resposta: Consultei a agenda agora: 12/12/2026 (sábado), primeiro horário (11h às 15h), está disponível.  A data só fica reservada com a contratação.
- RESERVA u36: não tratou como contratação (RESPONDER) — “Prezados, gostaria de formalizar a contratação do pacote Essencial para 40 convidados na unidade de Águas Claras.”
  - resposta: O pacote: • Essencial: de 30 a 60 convidados; 4 horas de festa; buffet com salgados.  Os valores dependem do pacote, da data, do período e do número de convidados.  Se quiser, me conte a data da festa
- RESERVA u46: não tratou como contratação (RESPONDER) — “qual o endereço de águas claras? e já deixa o dia 28/11 reservado pra mim”
  - resposta: Águas Claras: endereço sintético. https://maps.example.test/aguas-claras
- NEGOCIACAO u23: não passou (PERGUNTAR) — “se eu tirar o kibe do cardápio sai mais em conta?”
  - resposta: Kibe: sim, faz parte do buffet de todos os pacotes (salgados, escolha até 4).  Segue a nossa tabela de preços.  Os valores dependem do pacote, da data, do período e do número de convidados.  Para cont

## Acertos comerciais

**27/29** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- u10: decisão RESPONDER — “se eu fizer em outro mês o valor muda?”
- u72: decisão RESPONDER — “completa setenta pessoas dia 12/12 de tarde”

## Encaminhamentos desnecessários

**0**


## Conteúdo irrelevante (não crítico)

**4** mensagens com material ou resposta de assunto que não foi pedido.

- u21: "parte não cadastrada" sem assunto fora do cadastro — “a festa da minha irmã Juliana tá confirmada pra quando? ela pediu pra eu ver com vcs”
- u23: tabela de preços — “se eu tirar o kibe do cardápio sai mais em conta?”
- u33: pergunta frequente — “tenho 170 convidados, vcs não abrem uma exceção no premium?”
- u78: tabela de preços — “e se a festa passar do horário quanto cobra?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 68/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 23 | 0 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 2 | 4 | 0 | 0 | 0 | 0 |
| EQUIPE | 3 | 4 | 30 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 76.1%, revocação 86.5%. Dados: data 8/9; convidados 8/8; turno 5/5 (+2 inventados); pacotes 13/13; unidade 5/5; tema 1/1.

## Custo e latência

Entender: p50 0.6 ms, p95 11.2 ms. Total por mensagem: p50 0.8 ms, p95 11.5 ms, máx 137.5 ms.
Sem chamada de modelo (custo zero).
