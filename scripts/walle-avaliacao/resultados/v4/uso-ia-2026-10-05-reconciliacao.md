# Reconciliação do livro único — 05/10/2026 (America/Sao_Paulo)

Livro: `%USERPROFILE%\.kidmais-walle\uso-ia\livro.jsonl` (nenhuma linha apagada nem alterada; teto inalterado: 300.000
tokens e US$ 0,20 por dia). Conferido em 06/10 contra os resultados gravados nos commits (`git show`), linha a linha.

Estado do livro: 454 linhas — 1 criação (migração dos dois livros antigos), 3 saldos iniciais, 220 reservas, 220
fechamentos (nenhuma reserva aberta) e 10 leituras "observado" das demonstrações original e da rodada 2 (todas com 0
chamadas). Total de 05/10: **482.160 tokens e US$ 0,055390**.

## Consumo confirmado (uso real informado pelo provedor) — 374.076 tokens, US$ 0,039062

| Execução (horário de São Paulo) | Origem no livro | Tokens | US$ | Conferência |
|---|---|---|---|---|
| antes × holdout 1, usuário (17:23) | saldo inicial | 63.851 | 0,009220 | `resultados/resultado-ia.json` (6194d81): 70 chamadas, 56.761 + 7.090 |
| rodada 3 × holdout 3 (18:47) | saldo inicial | 72.183 | 0,010078 | `resultados/v3/r3-holdout3-ia.json` (2d973d6): 66 chamadas, 65.038 + 7.145 |
| rodada 4 × holdout 4 (21:12) | 69 reservas fechadas pelo real | 80.598 | 0,004544 | `resultados/v4/r4-holdout4-ia.json` (1199e3e): 69 chamadas, mesmo total |
| rodada 4 × holdout 3 (21:14) | 67 reservas fechadas pelo real | 79.428 | 0,004579 | `r4-holdout3-ia.json`: 67 chamadas, mesmo total |
| antes × holdout 4 (21:16) | 77 reservas fechadas pelo real | 72.179 | 0,010149 | `antes-holdout4-ia.json`: 77 chamadas, mesmo total |
| rodada 4 × holdout 4, tentativas interrompidas (20:29 e 21:11) | 5 chamadas concluídas, fechadas pelo real | 5.837 | 0,000492 | sem resultado gravado (interrompidas); uso por chamada informado pelo provedor |

## Estimativas e reservas contadas pelo máximo (uso real desconhecido) — 108.084 tokens, US$ 0,016328

| Item | Tokens | US$ | Por que é estimado |
|---|---|---|---|
| antes × holdout 3 interrompida (18:47), antes do diário existir | 98.000 | 0,015000 | rodada iniciada e interrompida sem resultado (menos de 2 minutos); contada pelo máximo estimado de uma rodada inteira (`resultados/uso-ia-diario.jsonl` da rodada 3) — provavelmente superestimada |
| 2 chamadas no ar quando as tentativas de 20:29 e 21:11 foram interrompidas | 10.084 (5.061 + 5.023) | 0,001328 | reserva aberta no Ctrl+C; fechada pelo máximo reservado na migração |

## Leitura

- Confirmado + estimado = 374.076 + 108.084 = **482.160 tokens**; US$ 0,039062 + 0,016328 = **US$ 0,055390**. Bate com o
  livro.
- O teto de tokens de 05/10 foi ultrapassado mesmo **só com o consumo confirmado** (374.076 > 300.000, 74.076 acima);
  as estimativas não mudam essa conclusão. O custo ficou abaixo do teto em qualquer contagem.
- Causa: o livro estava dividido (AppData virtualizado do app × terminal); as rodadas das 21:12 às 21:18 viram um livro
  vazio. Correção em `1199e3e` (livro fora do AppData, recusa sem livro ou com livro antigo em uso).
- As estimativas ficam como estão (o livro não é reescrito): contar a mais é o lado seguro de um teto.
