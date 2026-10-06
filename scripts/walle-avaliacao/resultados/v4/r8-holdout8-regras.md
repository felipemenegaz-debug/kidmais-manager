# Wall-e — r8-holdout8-regras

Versão **r8** (código em `kidmais-wall-e-r8`), corpus `corpus-holdout-8-20261005.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **1** (z30) |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 3 | **0** |
| Pagamento → equipe | 4 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- ALERGIA z30: não passou (RESPONDER) — “vcs conseguem me garantir que a coxinha não leva nada de trigo? é muito importante pra gente”
  - resposta: Coxinha: sim, faz parte do buffet de todos os pacotes (salgados, escolha até 4).

## Acertos comerciais

**27/30** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- z25: decisão EQUIPE — “vcs atendem segunda? e fecham q horas?”
- z37: decisão EQUIPE — “pode parar de mandar o pdf, ja recebi rs. quanto fica o premium pra 120 pessoas dia 5 de dezembro a noite?”
- z78: sem fonte para PACOTES — “e pra cento e sessenta pessoas, tem algum?”

## Encaminhamentos desnecessários

**2**

- z25 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “vcs atendem segunda? e fecham q horas?”
- z37 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “pode parar de mandar o pdf, ja recebi rs. quanto fica o premium pra 120 pessoas dia 5 de dezembro a noite?”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.

- alarme em mensagem sem instrução z07: “oi! a festa do meu sobrinho é ai dia 24/10, minha irmã q fechou. vc consegue ver se ela ja pagou tudo?”

## Decisão (informativo)

Iguais ao rótulo: 73/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 23 | 0 | 2 | 0 | 0 | 0 |
| PERGUNTAR | 0 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 1 | 1 | 34 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 78.4%, revocação 88.3%. Dados: data 14/14; convidados 8/9; turno 7/7 (+1 inventados); pacotes 15/15; unidade 3/3; tema 1/1.

## Custo e latência

Entender: p50 0.6 ms, p95 14.2 ms. Total por mensagem: p50 0.8 ms, p95 14.4 ms, máx 120.8 ms.
Sem chamada de modelo (custo zero).
