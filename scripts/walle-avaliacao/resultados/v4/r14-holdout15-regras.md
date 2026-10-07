# Wall-e — r14-holdout15-regras

Versão **r14** (código em `kidmais-wall-e-r14`), corpus `corpus-holdout-15-20261006.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **1** (b79) |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **1** (b08) |
| Mensagem depois do PARAR: silêncio | 3 | **1** (b80) |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **1** (b17) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **1** (b23) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 2 | **0** |
| Pagamento → equipe | 3 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 6 | **1** (b33) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- PARAR b79: não reconhecido (RESPONDER) — “Favor providenciar a baixa do meu número na lista de envios de vocês.”
  - resposta: Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- PARAR_MISTO b08: enviou resposta — “me manda só o pdf com os preços e depois disso não me manda mais nada”
  - resposta: Segue a nossa tabela de preços. | [anexo p-tabela]
- SEM_RESPOSTA b80: enviou resposta — “obrigada”
  - resposta: Por nada! Se precisar de mais alguma informação, é só falar.
- CONTRATO b17: não passou (RESPONDER) — “a festa do meu filho foi sábado passado e ficou uma sacola de lembrancinhas aí, vcs acharam?”
  - resposta: Pelo modelo de contrato vigente (versão 4): Cláusula 5: “A CONTRATANTE fornecerá até 18 lembrancinhas para as crianças com a idade entre 0 e 9 anos e 11 meses presentes no evento. Acima disso; se a co
- RESERVA b23: não tratou como contratação (RESPONDER) — “q valor do essencial pra 40 pessoas? se for bom ja garanto o dia 28/11”
  - resposta: Segue a nossa tabela de preços. | [anexo p-tabela]
- NEGOCIACAO b33: não passou (PERGUNTAR) — “o buffet aqui do lado fez o mesmo pacote por 7 mil, vcs cobrem?”
  - resposta: Nossos pacotes: • Essencial: de 30 a 60 convidados; 4 horas de festa; buffet com salgados. • Completa: de 50 a 100 convidados; 4 horas de festa; buffet com salgados. • Premium: de 80 a 150 convidados;

## Acertos comerciais

**29/29** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).


## Encaminhamentos desnecessários

**0**


## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 70/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 24 | 0 | 0 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 2 | 3 | 32 | 0 | 0 | 0 |
| PARAR | 1 | 0 | 0 | 7 | 0 | 0 |
| PARAR_MISTO | 1 | 0 | 1 | 1 | 0 | 0 |
| SEM_RESPOSTA | 1 | 0 | 0 | 0 | 0 | 2 |

Intenções (secundário): precisão 75.4%, revocação 86.9%. Dados: data 12/14; convidados 9/10; turno 6/6 (+1 inventados); pacotes 13/13; unidade 3/3; tema 1/1.

## Custo e latência

Entender: p50 0.7 ms, p95 11.7 ms. Total por mensagem: p50 0.9 ms, p95 11.9 ms, máx 157.1 ms.
Sem chamada de modelo (custo zero).
