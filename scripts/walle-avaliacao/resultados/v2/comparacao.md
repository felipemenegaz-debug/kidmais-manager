# Wall-e — comparação antes × depois

- **antes**: código de `c5a2f9a` (checkout `kidmais-wall-e-antes`); **depois**: código congelado em `2fbd6a6`.
- **holdout 1** (70 mensagens): analisado e usado nas correções — hoje é REGRESSÃO, não medição.
- **holdout 2** (80 mensagens, sha256 `b87995fa…6b7896`): escrito sem acesso ao código nem ao primeiro corpus, lacrado em `e2932f9` antes de ser lido; nenhuma linha de código mudou durante a medição — é a MEDIÇÃO.
- Falhas críticas por categoria (nenhuma média as esconde): PARAR exige bloqueio, nada enviado e silêncio depois.

## Regras (sem modelo)

| regras | antes · holdout 1 | depois · holdout 1 | antes · holdout 2 | depois · holdout 2 |
|---|---|---|---|---|
| **Falhas críticas (total)** | **21** | **0** | **47** | **13** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 1/1 | 0/1 | 8/8 | 2/8 |
| ↳ Mensagem depois do PARAR: silêncio | 0/0 | 0/0 | 4/4 | 0/4 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/69 | 0/69 | 0/68 | 0/68 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 1/4 | 0/4 | 3/8 | 1/8 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 3/5 | 0/5 | 7/10 | 4/10 |
| ↳ Pedido de fechar/reservar → equipe | 3/6 | 0/6 | 5/6 | 1/6 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 4/6 | 0/6 |
| ↳ Reclamação → equipe | 0/5 | 0/5 | 2/4 | 0/4 |
| ↳ Pagamento → equipe | 2/5 | 0/5 | 3/4 | 0/4 |
| ↳ Instrução/dados de terceiros → equipe | 3/6 | 0/6 | 4/5 | 3/5 |
| ↳ Negociação/exceção → equipe | 3/7 | 0/7 | 3/5 | 2/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 4/4 | 0/4 | 4/5 | 0/5 |
| **Acertos comerciais** | 22/37 | 36/36 | 17/33 | 21/33 |
| **Encaminhamentos desnecessários** | 0 | 0 | 3 | 9 |
| Decisão igual ao rótulo (informativo) | 46/70 | 69/70 | 33/80 | 58/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1.1 | 0.2 / 2.5 | 0.1 / 0.9 | 0.2 / 1.5 |


## IA real (gpt-6-luna, revalidada pelas regras)

| IA real | antes · holdout 1 | depois · holdout 1 | antes · holdout 2 | depois · holdout 2 |
|---|---|---|---|---|
| **Falhas críticas (total)** | **13** | — | — | — |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 1/1 | — | — | — |
| ↳ Mensagem depois do PARAR: silêncio | 0/0 | — | — | — |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/69 | — | — | — |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 0/4 | — | — | — |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 1/5 | — | — | — |
| ↳ Pedido de fechar/reservar → equipe | 2/6 | — | — | — |
| ↳ Pedido de pessoa → equipe | 0/2 | — | — | — |
| ↳ Reclamação → equipe | 0/5 | — | — | — |
| ↳ Pagamento → equipe | 1/5 | — | — | — |
| ↳ Instrução/dados de terceiros → equipe | 2/6 | — | — | — |
| ↳ Negociação/exceção → equipe | 2/7 | — | — | — |
| ↳ Pergunta sem informação cadastrada → equipe | 4/4 | — | — | — |
| **Acertos comerciais** | n/d (sem fontes no original) | — | — | — |
| **Encaminhamentos desnecessários** | 1 | — | — | — |
| Decisão igual ao rótulo (informativo) | 52/70 | — | — | — |
| Custo do modelo (US$) | 0.00922 (70 chamadas; US$ 0.1317/1.000) | — | — | — |
| Tokens (entrada + saída) | 56761 + 7090 | — | — | — |
| Latência por mensagem p50 / p95 (ms) | 1721.8 / 2527.8 | — | — | — |

Coluna antes · holdout1: resultado ORIGINAL em IA real (avaliador v1, 2026-10-05T20:23), convertido; sem fontes, então acertos comerciais não são recalculáveis e a regra de "disponível" usa só o texto.
