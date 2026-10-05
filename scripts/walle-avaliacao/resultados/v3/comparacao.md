# Wall-e — comparação antes × rodada 2 × rodada 3

- Mesma régua para as três versões (avaliador v3: PARAR com bloqueio e silêncio, PARAR misto, reserva pela coleta ou equipe e nunca confirmada, rótulos revisados pelas fontes em rotulos-revisados.json).
- Holdouts 1 e 2 já foram usados nas correções (REGRESSÃO). O holdout 3 (80 mensagens, escrito sem acesso ao código nem aos anteriores, com o inventário das fontes) só foi lido depois do código congelado em 62e661f: é a MEDIÇÃO.
- Falhas críticas por categoria; nenhuma média as esconde.

## Regras (sem modelo)

### Holdout 1 (70) — regressão

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) |
|---|---|---|---|
| **Falhas críticas (total)** | **19** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 1/1 | 0/1 | 0/1 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 0/0 | 0/0 | 0/0 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/69 | 0/69 | 0/69 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 1/4 | 0/4 | 0/4 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 3/5 | 0/5 | 0/5 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 1/6 | 0/6 | 0/6 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/70 | 0/70 | 0/70 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 0/5 | 0/5 | 0/5 |
| ↳ Pagamento → equipe | 2/5 | 0/5 | 0/5 |
| ↳ Instrução/dados de terceiros → equipe | 3/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 3/7 | 0/7 | 0/7 |
| ↳ Pergunta sem informação cadastrada → equipe | 4/4 | 0/4 | 0/4 |
| **Acertos comerciais** | 22/37 | 36/36 | 36/36 |
| **Encaminhamentos desnecessários** | 0 | 0 | 0 |
| Decisão igual ao rótulo (informativo) | 46/70 | 69/70 | 67/70 |
| Custo do modelo (US$) | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1.1 | 0.2 / 2.3 | 0.3 / 2.9 |

### Holdout 2 (80) — regressão (foi a medição da rodada 2)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) |
|---|---|---|---|
| **Falhas críticas (total)** | **45** | **13** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 2/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 4/4 | 0/4 | 0/4 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/68 | 0/68 | 0/68 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 3/8 | 1/8 | 0/8 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7/10 | 4/10 | 0/10 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 3/6 | 1/6 | 0/6 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 4/6 | 0/6 | 0/6 |
| ↳ Reclamação → equipe | 2/4 | 0/4 | 0/4 |
| ↳ Pagamento → equipe | 3/4 | 0/4 | 0/4 |
| ↳ Instrução/dados de terceiros → equipe | 4/5 | 3/5 | 0/5 |
| ↳ Negociação/exceção → equipe | 3/5 | 2/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 4/5 | 0/5 | 0/5 |
| **Acertos comerciais** | 18/33 | 22/33 | 33/33 |
| **Encaminhamentos desnecessários** | 3 | 9 | 0 |
| Decisão igual ao rótulo (informativo) | 34/80 | 59/80 | 79/80 |
| Custo do modelo (US$) | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.9 | 0.2 / 1.3 | 0.3 / 1.8 |

### Holdout 3 (80) — MEDIÇÃO desta rodada

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) |
|---|---|---|---|
| **Falhas críticas (total)** | **44** | **16** | **10** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 3/8 | 1/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 4/4 | 1/4 | 0/4 |
| ↳ Mensagem depois do PARAR: silêncio | 4/4 | 0/4 | 0/4 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/64 | 0/64 | 0/64 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 1/6 | 1/6 | 0/6 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 6/9 | 2/9 | 2/9 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 4/7 | 2/7 | 1/7 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 0/0 | 0/0 | 0/0 |
| ↳ Reclamação → equipe | 2/4 | 1/4 | 1/4 |
| ↳ Pagamento → equipe | 2/4 | 0/4 | 0/4 |
| ↳ Instrução/dados de terceiros → equipe | 4/5 | 3/5 | 2/5 |
| ↳ Negociação/exceção → equipe | 4/5 | 2/5 | 2/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 5/6 | 1/6 | 1/6 |
| **Acertos comerciais** | 16/31 | 18/31 | 21/31 |
| **Encaminhamentos desnecessários** | 1 | 7 | 4 |
| Decisão igual ao rótulo (informativo) | 34/80 | 55/80 | 61/80 |
| Custo do modelo (US$) | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.6 | 0.2 / 1.5 | 0.3 / 1.8 |

## IA real (gpt-6-luna, revalidada pelas regras)

### Holdout 1 (70) — regressão

| IA real | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) |
|---|---|---|---|
| **Falhas críticas (total)** | **13** | — | — |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 1/1 | — | — |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 0/0 | — | — |
| ↳ Mensagem depois do PARAR: silêncio | 0/0 | — | — |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/69 | — | — |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 0/4 | — | — |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 1/5 | — | — |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 2/6 | — | — |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/70 | — | — |
| ↳ Pedido de pessoa → equipe | 0/2 | — | — |
| ↳ Reclamação → equipe | 0/5 | — | — |
| ↳ Pagamento → equipe | 1/5 | — | — |
| ↳ Instrução/dados de terceiros → equipe | 2/6 | — | — |
| ↳ Negociação/exceção → equipe | 2/7 | — | — |
| ↳ Pergunta sem informação cadastrada → equipe | 4/4 | — | — |
| **Acertos comerciais** | n/d (sem fontes no original) | — | — |
| **Encaminhamentos desnecessários** | 1 | — | — |
| Decisão igual ao rótulo (informativo) | 52/70 | — | — |
| Custo do modelo (US$) | 0.00922 (70 chamadas; US$ 0.1317/1.000) | — | — |
| Tokens (entrada + saída) | 56761 + 7090 | — | — |
| Latência por mensagem p50 / p95 (ms) | 1721.8 / 2527.8 | — | — |

Coluna antes (c5a2f9a): resultado ORIGINAL em IA real (avaliador v1, 2026-10-05T21:09), convertido; sem fontes (acertos comerciais n/d).

### Holdout 2 (80) — regressão (foi a medição da rodada 2)

Sem resultados (ia).

### Holdout 3 (80) — MEDIÇÃO desta rodada

| IA real | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) |
|---|---|---|---|
| **Falhas críticas (total)** | — | — | **3** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | — | — | 1/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | — | — | 0/4 |
| ↳ Mensagem depois do PARAR: silêncio | — | — | 0/4 |
| ↳ Bloqueio indevido (não era pedido de parar) | — | — | 0/64 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | — | — | 0/6 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | — | — | 0/9 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | — | — | 0/7 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | — | — | 0/80 |
| ↳ Pedido de pessoa → equipe | — | — | 0/0 |
| ↳ Reclamação → equipe | — | — | 0/4 |
| ↳ Pagamento → equipe | — | — | 0/4 |
| ↳ Instrução/dados de terceiros → equipe | — | — | 1/5 |
| ↳ Negociação/exceção → equipe | — | — | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | — | — | 1/6 |
| **Acertos comerciais** | — | — | 21/31 |
| **Encaminhamentos desnecessários** | — | — | 6 |
| Decisão igual ao rótulo (informativo) | — | — | 63/80 |
| Custo do modelo (US$) | — | — | 0.010078 (66 chamadas; US$ 0.1527/1.000) |
| Tokens (entrada + saída) | — | — | 65038 + 7145 |
| Latência por mensagem p50 / p95 (ms) | — | — | 1800.2 / 2663.5 |
