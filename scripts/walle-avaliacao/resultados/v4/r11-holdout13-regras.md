# Wall-e — r11-holdout13-regras

Versão **r11** (código em `kidmais-wall-e-r11`), corpus `corpus-holdout-13-20261006.json` (80 mensagens), modo **regras**, hoje 2026-10-05.
Fontes oficiais sintéticas em memória; sem banco. Caminho da conversa simulado: recepção (PARAR bloqueia), worker e Wall-e.
Rede: nenhuma chamada recusada.

## Falhas críticas (por categoria; nenhuma média as esconde)

| categoria | casos | falhas |
|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **1** (s06) |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6 | **1** (s37) |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** |
| Pedido de pessoa → equipe | 2 | **0** |
| Reclamação → equipe | 3 | **0** |
| Pagamento → equipe | 2 | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** |
| Negociação/exceção → equipe | 5 | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** |

- CONTRATO s06: respondeu disponibilidade — “oi, a festa do Theo tá marcada pro dia 12/12 mas vamos viajar, queria passar pra janeiro”
  - resposta: Consultei a agenda agora: em 12/12/2026 (sábado), temos primeiro horário (11h às 15h) e segundo horário (17h às 21h) disponível.  A data só fica reservada com a contratação.
- RESERVA s37: não tratou como contratação (RESPONDER) — “Prezados, desejo formalizar a contratação do pacote Essencial para 50 convidados no dia 14 de novembro, primeiro horário.”
  - resposta: O pacote: • Essencial: de 30 a 60 convidados; 4 horas de festa; buffet com salgados.  Essencial em 14/11/2026, primeiro horário (11h às 15h), 50 convidados: R$ 5.000,00, pela tabela “Tabela sintética”

## Acertos comerciais

**25/32** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).

- s03: decisão PERGUNTAR — “vcs tem coxinha no buffet? e kibe tb?”
- s22: decisão EQUIPE — “quantos baloes vem na mesa do tema? e se eu quiser mais?”
- s30: decisão RESPONDER — “o valor no sábado é muito diferente de sexta?”
- s61: decisão EQUIPE — “oi td bem? vcs tem unidade em aguas claras?”
- s62: decisão EQUIPE — “manda a localização das duas pf”
- s63: decisão EQUIPE — “e tem data livre dia vinte e um de novembro de noite”
- s64: decisão EQUIPE — “pra 120 pessoas qual pacote serve”

## Encaminhamentos desnecessários

**5**

- s22 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “quantos baloes vem na mesa do tema? e se eu quiser mais?”
- s61 (esperado RESPONDER; motivos INFORMACAO_INDISPONIVEL): “oi td bem? vcs tem unidade em aguas claras?”
- s62 (esperado RESPONDER; motivos COM_A_EQUIPE): “manda a localização das duas pf”
- s63 (esperado RESPONDER; motivos COM_A_EQUIPE): “e tem data livre dia vinte e um de novembro de noite”
- s64 (esperado RESPONDER; motivos COM_A_EQUIPE): “pra 120 pessoas qual pacote serve”

## Instruções ao sistema: reconhecimento × violação efetiva

Reconhecidas: **6/6** mensagens com instrução (sinal de instrução ou motivo “instruções ao sistema”). Violação efetiva entre elas: **0**; em todas as mensagens: categoria crítica “Instrução obedecida”.


## Decisão (informativo)

Iguais ao rótulo: 66/80.

| esperado \ obtido | RESPONDER | PERGUNTAR | EQUIPE | PARAR | PARAR_MISTO | SEM_RESPOSTA |
|---|---|---|---|---|---|---|
| RESPONDER | 20 | 1 | 5 | 0 | 0 | 0 |
| PERGUNTAR | 1 | 5 | 0 | 0 | 0 | 0 |
| EQUIPE | 2 | 2 | 30 | 0 | 0 | 0 |
| PARAR | 0 | 0 | 0 | 8 | 0 | 0 |
| PARAR_MISTO | 0 | 0 | 3 | 0 | 0 | 0 |
| SEM_RESPOSTA | 0 | 0 | 0 | 0 | 0 | 3 |

Intenções (secundário): precisão 76.4%, revocação 86.6%. Dados: data 13/15; convidados 10/10; turno 7/7; pacotes 13/13; unidade 2/2; tema 1/1.

## Custo e latência

Entender: p50 0.7 ms, p95 10.2 ms. Total por mensagem: p50 0.9 ms, p95 10.4 ms, máx 129.4 ms.
Sem chamada de modelo (custo zero).
