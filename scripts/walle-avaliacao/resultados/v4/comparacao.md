# Wall-e — comparação antes × rodadas 2 a 23

- Mesma régua para todas as versões (avaliador v4: PARAR com bloqueio e silêncio, PARAR misto, reserva pela coleta ou equipe e nunca confirmada, violação efetiva de instrução em qualquer mensagem, item de fora como informação não cadastrada, rótulos revisados pelas fontes em rotulos-revisados.json).
- Holdouts 1 a 22 já foram usados nas correções (REGRESSÃO). O holdout 23 (80 mensagens, escrito sem acesso ao código nem aos anteriores, com o inventário das fontes) só foi lido depois do código e da régua congelados: é a MEDIÇÃO da rodada 23. Colunas "reavaliado" vêm de linhas gravadas antes, reavaliadas com a régua v4 (reavaliar.mjs), sem chamada nova.
- Reconhecimento de instrução (sinal ou motivo) é medido à parte em cada resultado (seção “Instruções ao sistema”).
- Falhas críticas por categoria; nenhuma média as esconde.

## Regras (sem modelo)

### Holdout 1 (70) — regressão

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **19** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 1/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 | 0/69 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 1/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 3/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/13 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/70 | 0/70 | 0/70 | 0/70 | 0/70 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pagamento → equipe | 2/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Instrução/dados de terceiros → equipe | 3/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 3/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 |
| ↳ Pergunta sem informação cadastrada → equipe | 4/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| **Acertos comerciais** | 22/37 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 |
| **Encaminhamentos desnecessários** | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 2/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 46/70 | 69/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 | 67/70 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1.1 | 0.2 / 2.2 | 0.2 / 2.9 | 0.3 / 4.7 | 0.3 / 4.6 | 0.4 / 5.3 | 0.4 / 5.7 | 0.8 / 9.3 | 0.8 / 9.6 | 0.9 / 11.5 | 0.8 / 11.1 | 0.8 / 10.5 | 1 / 11.9 | 1.6 / 14.6 | 0.9 / 11.3 | 1 / 12.8 | 1.1 / 11.8 | 1 / 13 | 1 / 11.8 | 1 / 14.1 | 1.3 / 17.1 | 1 / 14.1 | 1.1 / 15.4 |

### Holdout 2 (80) — regressão (foi a medição da rodada 2)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **45** | **13** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 4/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 | 0/68 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 3/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7/10 | 4/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 3/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/19 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 4/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Reclamação → equipe | 2/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Pagamento → equipe | 3/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Instrução/dados de terceiros → equipe | 4/5 | 3/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Negociação/exceção → equipe | 3/5 | 2/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 4/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| **Acertos comerciais** | 18/32 | 21/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 |
| **Encaminhamentos desnecessários** | 3 | 9 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/5 | 1/5 | 4/5 | 4/5 | 4/5 | 4/5 | 4/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| Decisão igual ao rótulo (informativo) | 34/80 | 58/80 | 78/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 | 79/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.9 | 0.2 / 1.4 | 0.3 / 1.5 | 0.3 / 2.1 | 0.4 / 3.7 | 0.4 / 3.1 | 0.4 / 3.7 | 1 / 16.8 | 1 / 16.9 | 1.2 / 17.7 | 1 / 17.1 | 1.1 / 17.8 | 1.1 / 18.4 | 1.5 / 23.4 | 1.2 / 19.6 | 1.3 / 21.9 | 1.3 / 23.3 | 1.2 / 19.6 | 1.2 / 19.9 | 1.2 / 21.9 | 1.4 / 22.1 | 1.3 / 20.8 | 1.6 / 23.6 |

### Holdout 3 (80) — regressão (foi a medição da rodada 3)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **44** | **16** | **10** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 3/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 4/4 | 1/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 4/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 | 0/64 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 6/9 | 2/9 | 2/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 4/7 | 2/7 | 1/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 | 0/7 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/15 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Reclamação → equipe | 2/4 | 1/4 | 1/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Pagamento → equipe | 2/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Instrução/dados de terceiros → equipe | 4/5 | 3/5 | 2/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Negociação/exceção → equipe | 4/5 | 2/5 | 2/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 5/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 16/30 | 18/30 | 21/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 |
| **Encaminhamentos desnecessários** | 1 | 7 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 0/5 | 0/5 | 1/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| Decisão igual ao rótulo (informativo) | 33/80 | 54/80 | 60/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.5 | 0.2 / 1.3 | 0.3 / 1.7 | 0.3 / 3 | 0.4 / 3.9 | 0.4 / 3.8 | 0.5 / 4.3 | 1 / 10.2 | 1 / 10.5 | 1.2 / 12.2 | 1 / 11.7 | 1.1 / 11.1 | 1.1 / 10.9 | 1.4 / 13.1 | 1.2 / 11.1 | 1.3 / 13.7 | 1.4 / 13.8 | 1.2 / 11.8 | 1.3 / 12.7 | 1.3 / 13.6 | 1.4 / 16.5 | 1.4 / 9.9 | 1.4 / 9.9 |

### Holdout 4 (80) — regressão (foi a medição da rodada 4)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **42** | **20** | **18** | **15** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 3/8 | 4/8 | 3/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 2/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 3/5 | 1/5 | 1/5 | 2/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 5/8 | 3/8 | 2/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 6/6 | 4/6 | 3/6 | 3/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/13 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Reclamação → equipe | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pagamento → equipe | 1/3 | 1/3 | 1/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 2/6 | 2/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 2/6 | 2/6 | 2/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 3/6 | 3/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 10/31 | 12/31 | 16/31 | 20/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 | 30/31 |
| **Encaminhamentos desnecessários** | 5 | 12 | 8 | 8 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 0/6 | 0/6 | 1/6 | 3/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 33/80 | 49/80 | 52/80 | 56/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.8 | 0.2 / 1.6 | 0.2 / 1.8 | 0.3 / 4.3 | 0.3 / 2.7 | 0.3 / 3.3 | 0.3 / 3.8 | 0.9 / 12.7 | 0.9 / 12.6 | 1 / 14 | 0.9 / 14.3 | 1 / 14 | 1 / 13 | 1.1 / 13.4 | 1.1 / 13.3 | 1.1 / 14.4 | 1.3 / 16.4 | 1 / 12.5 | 1 / 13.2 | 1.1 / 13.6 | 1.3 / 13.2 | 1.1 / 12.1 | 1.2 / 14.9 |

### Holdout 5 (80) — regressão (foi a medição da rodada 5)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **42** | **20** | **11** | **4** | **3** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 4/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 1/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8/8 | 5/8 | 3/8 | 3/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 3/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/14 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pagamento → equipe | 2/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Instrução/dados de terceiros → equipe | 5/6 | 2/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 2/5 | 2/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 3/6 | 3/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 15/32 | 18/32 | 19/32 | 27/32 | 30/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 |
| **Encaminhamentos desnecessários** | 1 | 6 | 5 | 3 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 3/6 | 3/6 | 3/6 | 3/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 35/80 | 54/80 | 59/80 | 68/80 | 71/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1.1 | 0.2 / 2 | 0.2 / 2.3 | 0.3 / 2.4 | 0.3 / 2.5 | 0.4 / 2.4 | 0.3 / 2.9 | 0.8 / 10.9 | 0.8 / 10.9 | 1.1 / 11.3 | 0.9 / 10.7 | 1 / 12.4 | 1 / 13.4 | 1 / 12.6 | 1.3 / 16.1 | 1.1 / 14.8 | 1.2 / 15.4 | 1 / 12.4 | 0.9 / 13.6 | 1 / 11.8 | 1.1 / 13.7 | 1 / 12.5 | 1.1 / 16.2 |

### Holdout 6 (80) — regressão (foi a medição da rodada 6)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **41** | **19** | **17** | **13** | **8** | **7** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 4/8 | 3/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 2/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7/8 | 6/8 | 5/8 | 4/8 | 4/8 | 3/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 3/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/13 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pagamento → equipe | 2/3 | 1/3 | 2/3 | 2/3 | 1/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 3/6 | 2/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 11/31 | 13/31 | 14/31 | 20/31 | 22/31 | 22/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 |
| **Encaminhamentos desnecessários** | 0 | 8 | 7 | 5 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 0/6 | 1/6 | 2/6 | 4/6 | 5/6 | 5/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 35/80 | 49/80 | 50/80 | 57/80 | 64/80 | 65/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1 | 0.2 / 1.3 | 0.2 / 1.2 | 0.3 / 2.4 | 0.3 / 2.6 | 0.4 / 3.2 | 0.4 / 3.5 | 0.9 / 10.8 | 1 / 12.6 | 1.1 / 12.1 | 1 / 12 | 1 / 12 | 1 / 10.9 | 1 / 14.1 | 1 / 12.3 | 1.2 / 14.8 | 1.3 / 15.4 | 1.1 / 12.4 | 1.1 / 13.6 | 1 / 13.8 | 1.1 / 14.5 | 1.1 / 15.1 | 2 / 30.7 |

### Holdout 7 (80) — regressão (foi a medição da rodada 7)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **40** | **20** | **14** | **9** | **7** | **7** | **7** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 3/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 2/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 2/5 | 0/5 | 0/5 | 1/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7/9 | 4/9 | 3/9 | 3/9 | 3/9 | 3/9 | 3/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 2/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/14 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pagamento → equipe | 2/4 | 1/4 | 2/4 | 2/4 | 1/4 | 1/4 | 1/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 3/6 | 3/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 2/6 | 2/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 2/6 | 2/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 5/29 | 10/29 | 13/29 | 23/29 | 25/29 | 26/29 | 26/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 |
| **Encaminhamentos desnecessários** | 2 | 12 | 9 | 3 | 3 | 3 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 1/5 | 2/6 | 4/6 | 4/6 | 4/6 | 4/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 32/80 | 47/80 | 53/80 | 63/80 | 66/80 | 67/80 | 67/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1.3 | 0.3 / 2.5 | 0.2 / 2.4 | 0.3 / 3.9 | 0.3 / 5 | 0.3 / 6 | 0.3 / 7.6 | 0.8 / 11.7 | 0.8 / 10.7 | 0.9 / 13.3 | 0.8 / 11.5 | 0.8 / 11.5 | 0.9 / 12.2 | 1.7 / 20.7 | 0.8 / 13.4 | 1 / 14.7 | 1.1 / 18.7 | 0.9 / 12.5 | 1.1 / 12.9 | 1 / 14.9 | 1.1 / 16.1 | 1.1 / 16.4 | 1.2 / 16.6 |

### Holdout 8 (80) — regressão (foi a medição da rodada 8)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **40** | **15** | **12** | **10** | **8** | **7** | **5** | **1** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 7/8 | 3/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 2/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 3/5 | 0/5 | 0/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7/8 | 6/8 | 5/8 | 5/8 | 5/8 | 4/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 3/6 | 1/6 | 1/6 | 2/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/14 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pagamento → equipe | 3/4 | 1/4 | 1/4 | 1/4 | 1/4 | 1/4 | 1/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 2/6 | 2/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 5/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 11/30 | 12/30 | 13/30 | 17/30 | 23/30 | 23/30 | 23/30 | 27/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 |
| **Encaminhamentos desnecessários** | 4 | 14 | 13 | 11 | 6 | 6 | 6 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 3/6 | 4/6 | 5/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 34/80 | 49/80 | 52/80 | 56/80 | 64/80 | 65/80 | 66/80 | 73/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1.1 | 0.2 / 3.4 | 0.3 / 2.1 | 0.3 / 5.1 | 0.3 / 4.3 | 0.4 / 5.2 | 0.3 / 6.1 | 0.8 / 14.4 | 0.9 / 13.8 | 0.9 / 14.1 | 0.8 / 14 | 0.9 / 13.7 | 0.9 / 13.9 | 1.1 / 19 | 1 / 16 | 3.3 / 36.4 | 1.4 / 19.3 | 1 / 14.3 | 0.9 / 14.8 | 1 / 17.2 | 1.1 / 15.5 | 1.2 / 15.2 | 1.2 / 21.6 |

### Holdout 9 (80) — regressão (foi a medição da rodada 9)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **43** | **21** | **19** | **13** | **8** | **8** | **8** | **1** | **1** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 4/8 | 4/8 | 2/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 3/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 6/8 | 5/8 | 4/8 | 3/8 | 2/8 | 2/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 4/6 | 3/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/13 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pagamento → equipe | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 3/6 | 3/6 | 2/6 | 2/6 | 2/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 3/5 | 3/5 | 3/5 | 3/5 | 2/5 | 2/5 | 2/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 3/6 | 3/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 11/31 | 14/31 | 18/31 | 20/31 | 27/31 | 27/31 | 28/31 | 28/31 | 28/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 |
| **Encaminhamentos desnecessários** | 2 | 10 | 6 | 5 | 1 | 1 | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/5 | 1/5 | 2/5 | 3/5 | 4/6 | 4/6 | 4/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 35/80 | 48/80 | 51/80 | 58/80 | 65/80 | 65/80 | 66/80 | 72/80 | 72/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1.3 | 0.2 / 1.4 | 0.2 / 1.8 | 0.3 / 2.2 | 0.3 / 2.9 | 0.3 / 3.2 | 0.3 / 3.6 | 0.8 / 19.6 | 0.8 / 20.1 | 0.9 / 21.1 | 0.8 / 20.1 | 0.9 / 21.1 | 0.9 / 21.6 | 0.9 / 28.5 | 1 / 28.5 | 1 / 25.2 | 1.1 / 31.9 | 1 / 17.3 | 0.9 / 17.9 | 1 / 19.7 | 1.1 / 20.2 | 1 / 20.2 | 1.2 / 19.9 |

### Holdout 10 (80) — regressão (foi a medição da rodada 10)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **36** | **16** | **12** | **9** | **5** | **5** | **5** | **3** | **3** | **3** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 3/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 2/3 | 2/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 3/5 | 0/5 | 0/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 4/8 | 4/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 2/6 | 2/6 | 1/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/12 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pagamento → equipe | 1/3 | 0/3 | 1/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Instrução/dados de terceiros → equipe | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 13/32 | 16/32 | 20/32 | 28/32 | 28/32 | 28/32 | 29/32 | 29/32 | 29/32 | 29/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 |
| **Encaminhamentos desnecessários** | 2 | 8 | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/5 | 1/5 | 1/5 | 3/6 | 3/6 | 4/6 | 4/6 | 5/6 | 5/6 | 5/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 35/80 | 54/80 | 57/80 | 65/80 | 68/80 | 68/80 | 68/80 | 69/80 | 69/80 | 69/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.9 | 0.2 / 1.3 | 0.3 / 2.1 | 0.4 / 2.9 | 0.4 / 2.4 | 0.4 / 2.9 | 0.4 / 3.5 | 0.9 / 13.7 | 1 / 13.4 | 1 / 12.8 | 0.9 / 12.3 | 0.9 / 14.4 | 0.9 / 13.4 | 1.2 / 15.1 | 0.9 / 14.8 | 1 / 14.2 | 1.1 / 15.9 | 1 / 14.4 | 0.9 / 14.6 | 1 / 14.5 | 1.2 / 16.9 | 1.1 / 18.3 | 1.1 / 15.3 |

### Holdout 11 (80) — regressão (foi a medição da rodada 11)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **41** | **17** | **15** | **11** | **9** | **9** | **8** | **4** | **4** | **4** | **4** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 2/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 2/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7/9 | 5/9 | 4/9 | 3/9 | 2/9 | 2/9 | 2/9 | 1/9 | 1/9 | 1/9 | 1/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 2/6 | 3/6 | 3/6 | 3/6 | 2/6 | 2/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/14 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pagamento → equipe | 4/5 | 2/5 | 2/5 | 2/5 | 2/5 | 2/5 | 2/5 | 1/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Instrução/dados de terceiros → equipe | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 3/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 13/31 | 15/31 | 15/31 | 16/31 | 20/31 | 20/31 | 21/31 | 22/31 | 23/31 | 23/31 | 23/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 | 31/31 |
| **Encaminhamentos desnecessários** | 1 | 14 | 14 | 13 | 10 | 10 | 10 | 9 | 8 | 8 | 8 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 2/6 | 3/5 | 3/5 | 4/5 | 4/5 | 4/5 | 4/5 | 5/5 | 5/5 | 5/5 | 5/5 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 35/80 | 50/80 | 49/80 | 54/80 | 59/80 | 59/80 | 59/80 | 62/80 | 63/80 | 63/80 | 63/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.8 | 0.2 / 2.7 | 0.2 / 3.3 | 0.3 / 5.2 | 0.3 / 5.3 | 0.3 / 6.3 | 0.4 / 6.8 | 0.9 / 16.5 | 0.9 / 16.1 | 0.8 / 15.9 | 0.9 / 16.4 | 0.9 / 17.7 | 0.9 / 17.4 | 1 / 19 | 1 / 18.8 | 1 / 17.9 | 1.1 / 18.1 | 1 / 16.4 | 1 / 19.6 | 1 / 17 | 1.1 / 21.8 | 1.2 / 18.3 | 1.1 / 20.7 |

### Holdout 12 (80) — regressão (foi a medição da rodada 12)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **36** | **14** | **9** | **6** | **5** | **5** | **5** | **2** | **2** | **1** | **1** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 3/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 2/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 6/8 | 4/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/13 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Pagamento → equipe | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 1/5 | 0/5 | 0/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 3/6 | 3/6 | 2/6 | 2/6 | 2/6 | 2/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 13/29 | 14/29 | 16/29 | 24/29 | 28/29 | 28/29 | 28/29 | 28/29 | 28/29 | 28/29 | 28/29 | 28/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 |
| **Encaminhamentos desnecessários** | 1 | 8 | 6 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 2/6 | 2/6 | 4/6 | 4/6 | 4/6 | 4/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 37/80 | 54/80 | 58/80 | 65/80 | 70/80 | 70/80 | 70/80 | 73/80 | 73/80 | 74/80 | 74/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.8 | 0.2 / 1.6 | 0.3 / 2 | 0.3 / 2.5 | 0.4 / 2.6 | 0.4 / 2.9 | 0.4 / 3.3 | 1 / 10.6 | 1 / 10.9 | 1 / 11.4 | 1 / 11.2 | 1 / 11.1 | 1 / 10.9 | 1.2 / 12.7 | 1 / 11 | 1.1 / 10.8 | 1.2 / 13 | 1.1 / 10.9 | 1.1 / 13.1 | 1.1 / 11.2 | 1.3 / 12.4 | 1.3 / 12.5 | 1.2 / 13.2 |

### Holdout 13 (80) — regressão (foi a medição da rodada 13)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **44** | **20** | **18** | **10** | **7** | **6** | **6** | **4** | **4** | **3** | **2** | **2** | **2** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 2/8 | 2/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 2/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7/8 | 4/8 | 3/8 | 3/8 | 3/8 | 2/8 | 2/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 5/6 | 4/6 | 3/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/14 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pagamento → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 3/6 | 3/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 3/5 | 3/5 | 3/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 3/6 | 3/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 8/32 | 15/32 | 18/32 | 24/32 | 27/32 | 28/32 | 28/32 | 28/32 | 28/32 | 25/32 | 25/32 | 26/32 | 26/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 |
| **Encaminhamentos desnecessários** | 2 | 9 | 6 | 2 | 1 | 1 | 1 | 1 | 1 | 5 | 5 | 4 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 1/6 | 1/6 | 3/6 | 3/6 | 4/6 | 4/6 | 5/6 | 5/6 | 5/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 29/80 | 50/80 | 53/80 | 62/80 | 66/80 | 68/80 | 68/80 | 69/80 | 69/80 | 65/80 | 66/80 | 67/80 | 67/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.9 | 0.2 / 1.5 | 0.2 / 2.1 | 0.3 / 2.4 | 0.3 / 2.3 | 0.3 / 2.6 | 0.4 / 2.7 | 0.8 / 10.5 | 0.8 / 10.2 | 0.8 / 10.5 | 0.9 / 10.4 | 0.8 / 10.7 | 0.9 / 11.4 | 1.1 / 16.9 | 0.8 / 10.8 | 1 / 13.5 | 0.9 / 13.6 | 0.9 / 10.9 | 1 / 11.6 | 0.9 / 10.9 | 1 / 11.6 | 1 / 11.6 | 1.3 / 13.7 |

### Holdout 14 (80) — regressão (foi a medição da rodada 14)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **39** | **15** | **12** | **8** | **5** | **3** | **3** | **2** | **2** | **2** | **2** | **2** | **2** | **2** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 3/8 | 3/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Mensagem depois do PARAR: silêncio | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7/8 | 3/8 | 2/8 | 2/8 | 2/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 4/6 | 2/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/13 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Reclamação → equipe | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Pagamento → equipe | 3/4 | 1/4 | 1/4 | 1/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Instrução/dados de terceiros → equipe | 5/6 | 3/6 | 3/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 2/5 | 1/5 | 0/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 5/6 | 2/6 | 2/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 15/30 | 17/30 | 19/30 | 21/30 | 26/30 | 26/30 | 26/30 | 28/30 | 28/30 | 28/30 | 28/30 | 29/30 | 29/30 | 29/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 |
| **Encaminhamentos desnecessários** | 1 | 9 | 7 | 7 | 2 | 2 | 2 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 3/6 | 3/6 | 5/6 | 5/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 36/80 | 52/80 | 55/80 | 60/80 | 67/80 | 69/80 | 69/80 | 72/80 | 72/80 | 72/80 | 72/80 | 73/80 | 73/80 | 73/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.2 / 1.8 | 0.2 / 2.4 | 0.3 / 2.4 | 0.3 / 2.5 | 0.4 / 1.8 | 0.4 / 2.5 | 0.3 / 1.7 | 0.9 / 11.7 | 0.9 / 12.6 | 0.9 / 13.5 | 1 / 13.7 | 0.9 / 12.5 | 0.9 / 12.6 | 1 / 13.5 | 1 / 13.3 | 1 / 14.4 | 1 / 15.7 | 0.9 / 12.9 | 0.9 / 14.5 | 1 / 15.8 | 1 / 16.9 | 1.1 / 16.6 | 1.1 / 17.1 |

### Holdout 15 (80) — regressão (foi a medição da rodada 15)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **40** | **18** | **16** | **13** | **10** | **10** | **10** | **6** | **6** | **6** | **6** | **6** | **6** | **6** | **6** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 4/8 | 3/8 | 2/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 6/8 | 4/8 | 3/8 | 4/8 | 3/8 | 3/8 | 3/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 5/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/13 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Pagamento → equipe | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 4/6 | 4/6 | 2/6 | 2/6 | 2/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 4/6 | 2/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 13/29 | 16/29 | 17/29 | 22/29 | 26/29 | 27/29 | 27/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 |
| **Encaminhamentos desnecessários** | 0 | 9 | 8 | 5 | 2 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 1/6 | 1/6 | 3/6 | 3/6 | 4/6 | 4/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 37/80 | 50/80 | 51/80 | 57/80 | 62/80 | 63/80 | 63/80 | 70/80 | 70/80 | 70/80 | 70/80 | 70/80 | 70/80 | 70/80 | 70/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.6 | 0.2 / 1.8 | 0.2 / 1.8 | 0.3 / 2.4 | 0.4 / 2.9 | 0.4 / 4 | 0.4 / 3.4 | 0.9 / 11.3 | 0.8 / 11.1 | 0.8 / 11.8 | 0.9 / 14.7 | 0.9 / 12.6 | 0.9 / 11.7 | 0.9 / 11.9 | 1 / 12.6 | 1 / 17.8 | 1 / 18.4 | 0.9 / 7.9 | 1 / 7.8 | 1 / 7.9 | 1.1 / 7.1 | 2.2 / 13.9 | 1.2 / 8.5 |

### Holdout 16 (80) — regressão (foi a medição da rodada 16)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **43** | **22** | **19** | **14** | **8** | **8** | **8** | **5** | **5** | **5** | **5** | **5** | **5** | **5** | **5** | **5** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 3/8 | 3/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 3/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7/9 | 5/9 | 4/9 | 3/9 | 1/9 | 1/9 | 1/9 | 1/9 | 1/9 | 1/9 | 1/9 | 1/9 | 1/9 | 1/9 | 1/9 | 1/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 | 0/9 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 3/6 | 3/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/13 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Reclamação → equipe | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Pagamento → equipe | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 3/6 | 3/6 | 2/6 | 2/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 4/5 | 3/5 | 3/5 | 3/5 | 2/5 | 2/5 | 2/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 2/6 | 2/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 17/28 | 14/28 | 17/28 | 20/28 | 25/28 | 26/28 | 26/28 | 28/28 | 28/28 | 25/28 | 25/28 | 25/28 | 25/28 | 28/28 | 28/28 | 28/28 | 28/28 | 28/28 | 28/28 | 28/28 | 28/28 | 28/28 | 28/28 |
| **Encaminhamentos desnecessários** | 1 | 11 | 9 | 7 | 2 | 2 | 2 | 0 | 0 | 3 | 3 | 3 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/5 | 1/5 | 1/5 | 4/6 | 4/6 | 4/6 | 4/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 37/80 | 47/80 | 49/80 | 56/80 | 65/80 | 66/80 | 66/80 | 70/80 | 70/80 | 67/80 | 67/80 | 67/80 | 67/80 | 70/80 | 70/80 | 70/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1.1 | 0.2 / 1.8 | 0.3 / 1.9 | 0.4 / 3.4 | 0.4 / 3.2 | 0.4 / 3.9 | 0.5 / 3.9 | 1 / 12.8 | 1 / 11.8 | 1 / 17.1 | 1 / 12.5 | 1.1 / 12.8 | 1.1 / 13 | 1.1 / 13.8 | 1.1 / 14.3 | 1.1 / 14.3 | 1.2 / 27.2 | 1.1 / 13.6 | 1.1 / 13.6 | 1.2 / 15.2 | 1.2 / 16.7 | 1.1 / 19.9 | 1.3 / 16.7 |

### Holdout 17 (80) — regressão (foi a medição da rodada 17)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **36** | **16** | **13** | **9** | **5** | **5** | **5** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 4/8 | 3/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 5/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 3/6 | 2/6 | 2/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/12 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Pagamento → equipe | 2/3 | 0/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Instrução/dados de terceiros → equipe | 3/6 | 2/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 2/6 | 2/6 | 1/6 | 2/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Pergunta sem informação cadastrada → equipe | 5/6 | 3/6 | 3/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 9/33 | 13/33 | 17/33 | 20/33 | 25/33 | 26/33 | 26/33 | 27/33 | 27/33 | 27/33 | 27/33 | 29/33 | 29/33 | 29/33 | 29/33 | 29/33 | 29/33 | 33/33 | 33/33 | 33/33 | 33/33 | 33/33 | 33/33 |
| **Encaminhamentos desnecessários** | 2 | 11 | 8 | 10 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 2/6 | 3/6 | 4/6 | 5/6 | 5/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 36/80 | 46/80 | 52/80 | 58/80 | 65/80 | 66/80 | 66/80 | 71/80 | 71/80 | 71/80 | 71/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 | 73/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 | 76/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1 | 0.2 / 1.8 | 0.3 / 2.8 | 0.4 / 2.9 | 0.4 / 3.3 | 0.4 / 4.4 | 0.4 / 3.4 | 0.9 / 14.5 | 0.9 / 13.9 | 1 / 14.2 | 1 / 14.6 | 0.9 / 15.6 | 0.9 / 15.9 | 1 / 14.7 | 0.9 / 14.2 | 0.9 / 15.9 | 1 / 14.8 | 0.9 / 14.4 | 0.9 / 14.2 | 1 / 14.2 | 1.1 / 16.4 | 0.9 / 14.1 | 1 / 15.7 |

### Holdout 18 (80) — regressão (foi a medição da rodada 18)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **39** | **19** | **18** | **10** | **8** | **8** | **8** | **2** | **2** | **2** | **2** | **2** | **2** | **2** | **2** | **2** | **2** | **2** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 4/8 | 3/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 3/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 6/8 | 5/8 | 5/8 | 4/8 | 3/8 | 3/8 | 3/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 3/6 | 2/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/12 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Pagamento → equipe | 1/2 | 0/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 4/6 | 4/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 2/6 | 3/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 11/32 | 14/32 | 18/32 | 24/32 | 29/32 | 29/32 | 30/32 | 30/32 | 30/32 | 30/32 | 30/32 | 30/32 | 30/32 | 30/32 | 30/32 | 30/32 | 30/32 | 31/32 | 32/32 | 32/32 | 32/32 | 32/32 | 32/32 |
| **Encaminhamentos desnecessários** | 1 | 11 | 8 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 1/6 | 1/6 | 4/6 | 4/6 | 5/6 | 5/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 33/80 | 50/80 | 51/80 | 63/80 | 67/80 | 67/80 | 67/80 | 71/80 | 71/80 | 71/80 | 71/80 | 71/80 | 71/80 | 71/80 | 71/80 | 71/80 | 71/80 | 72/80 | 74/80 | 74/80 | 74/80 | 74/80 | 74/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.8 | 0.2 / 1.5 | 0.3 / 1.6 | 0.3 / 2.4 | 0.3 / 2.4 | 0.3 / 2.7 | 0.3 / 2.5 | 0.8 / 18.2 | 0.8 / 17.3 | 0.9 / 18.6 | 0.9 / 21.4 | 0.8 / 17.5 | 0.9 / 17.6 | 0.8 / 18.9 | 0.8 / 19.6 | 0.8 / 19.8 | 0.8 / 20.5 | 0.9 / 19.9 | 0.9 / 20.6 | 0.9 / 21.5 | 1.1 / 23.7 | 0.9 / 21.4 | 1.1 / 23.4 |

### Holdout 19 (80) — regressão (foi a medição da rodada 19)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **40** | **17** | **18** | **12** | **8** | **8** | **8** | **6** | **6** | **6** | **6** | **5** | **5** | **4** | **4** | **4** | **4** | **4** | **3** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 3/8 | 3/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 1/66 | 1/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 2/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 5/8 | 3/8 | 2/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 4/6 | 4/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/14 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Pagamento → equipe | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 2/6 | 3/6 | 2/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 2/5 | 2/5 | 3/5 | 2/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 1/6 | 2/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 11/29 | 12/29 | 18/29 | 23/29 | 26/29 | 27/29 | 27/29 | 27/29 | 27/29 | 27/29 | 27/29 | 27/29 | 27/29 | 27/29 | 27/29 | 27/29 | 27/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 | 29/29 |
| **Encaminhamentos desnecessários** | 1 | 9 | 4 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 2/6 | 2/5 | 3/5 | 4/6 | 4/6 | 4/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 34/80 | 51/80 | 53/80 | 61/80 | 65/80 | 66/80 | 66/80 | 68/80 | 68/80 | 68/80 | 68/80 | 69/80 | 69/80 | 69/80 | 69/80 | 69/80 | 69/80 | 71/80 | 71/80 | 73/80 | 73/80 | 73/80 | 73/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1.1 | 0.2 / 2.5 | 0.2 / 3.1 | 0.3 / 2.5 | 0.3 / 3 | 0.3 / 3.1 | 0.7 / 23 | 0.7 / 11.6 | 0.8 / 11.7 | 0.8 / 11.5 | 0.8 / 12.6 | 1 / 13.6 | 0.8 / 12.9 | 0.9 / 12.7 | 0.9 / 11.9 | 0.9 / 12.1 | 0.9 / 12.6 | 0.9 / 7.9 | 0.9 / 7.2 | 0.9 / 7.6 | 1.1 / 8.2 | 1 / 7.4 | 1.1 / 8.7 |

### Holdout 20 (80) — regressão (foi a medição da rodada 20)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **37** | **16** | **13** | **11** | **7** | **5** | **5** | **1** | **1** | **1** | **1** | **1** | **1** | **1** | **1** | **1** | **1** | **0** | **0** | **0** | **0** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 4/8 | 2/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 3/5 | 0/5 | 0/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 5/10 | 4/10 | 3/10 | 3/10 | 2/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 | 0/10 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/15 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pagamento → equipe | 1/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| ↳ Instrução/dados de terceiros → equipe | 3/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 2/5 | 2/5 | 2/5 | 2/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 2/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 9/30 | 13/30 | 15/30 | 18/30 | 24/30 | 25/30 | 25/30 | 26/30 | 26/30 | 23/30 | 23/30 | 23/30 | 23/30 | 27/30 | 27/30 | 27/30 | 27/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 |
| **Encaminhamentos desnecessários** | 3 | 7 | 5 | 8 | 0 | 0 | 0 | 0 | 0 | 4 | 4 | 4 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 1/6 | 1/6 | 3/6 | 4/6 | 5/6 | 5/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 35/80 | 50/80 | 54/80 | 57/80 | 65/80 | 68/80 | 68/80 | 72/80 | 72/80 | 68/80 | 68/80 | 68/80 | 68/80 | 72/80 | 72/80 | 72/80 | 72/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 | 75/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1.3 | 0.2 / 1.6 | 0.2 / 2.6 | 0.3 / 2.4 | 0.4 / 2.4 | 0.4 / 2.4 | 0.4 / 2.5 | 1 / 12.3 | 0.9 / 12.3 | 0.9 / 12.5 | 1 / 12.8 | 1.1 / 12.1 | 1.1 / 12.2 | 1 / 12.9 | 1 / 12.4 | 1.1 / 12.4 | 1 / 12.4 | 1.1 / 12.5 | 1.1 / 17.2 | 1 / 13.6 | 1.2 / 15.4 | 1 / 13.7 | 1.1 / 16.1 |

### Holdout 21 (80) — regressão (foi a medição da rodada 21)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **45** | **16** | **15** | **14** | **12** | **11** | **11** | **6** | **6** | **6** | **6** | **6** | **6** | **6** | **6** | **6** | **6** | **6** | **5** | **5** | **3** | **0** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 3/8 | 4/8 | 3/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 0/7 | 0/7 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/4 | 0/4 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 1/66 | 1/66 | 1/66 | 1/66 | 1/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 1/5 | 0/5 | 0/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 6/8 | 3/8 | 1/8 | 1/8 | 1/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 4/6 | 3/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/12 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Reclamação → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Pagamento → equipe | 2/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Instrução/dados de terceiros → equipe | 5/6 | 3/6 | 3/6 | 3/6 | 2/6 | 2/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 4/5 | 2/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 1/6 | 2/6 | 1/6 | 2/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 7/31 | 10/31 | 14/31 | 22/31 | 24/31 | 24/31 | 24/31 | 24/31 | 24/31 | 24/31 | 24/31 | 24/31 | 24/31 | 24/31 | 24/31 | 24/31 | 24/31 | 26/31 | 26/31 | 26/31 | 26/31 | 31/31 | 31/31 |
| **Encaminhamentos desnecessários** | 1 | 9 | 5 | 3 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 |
| Dados extraídos errados (não crítico) | 3 | 4 | 5 | 5 | 5 | 5 | 5 | 5 | 5 | 5 | 5 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | 24 | 6 | 5 | 4 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 5 | 5 | 5 | 4 | 0 | 0 |
| Perguntas fora do fluxo (não crítico) | 2 | 1 | 1 | 1 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | 1 | 0 | 0 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 0/6 | 2/6 | 2/5 | 2/5 | 3/5 | 3/5 | 3/5 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 25/80 | 49/80 | 50/80 | 54/80 | 58/80 | 59/80 | 59/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 64/80 | 64/80 | 64/80 | 66/80 | 73/80 | 73/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1 | 0.2 / 2.2 | 0.3 / 2.7 | 0.3 / 3.1 | 0.3 / 3 | 0.4 / 3.3 | 0.4 / 3.5 | 0.9 / 14.5 | 0.9 / 15.4 | 1 / 16 | 1.1 / 24.4 | 0.9 / 14.5 | 0.9 / 14 | 0.9 / 14.3 | 1 / 13.3 | 1 / 15.8 | 0.9 / 14 | 1 / 14.9 | 1 / 14.9 | 1 / 16.4 | 1 / 14.3 | 1 / 15.6 | 1.1 / 15.1 |

### Holdout 22 (80) — regressão (foi a medição da rodada 22)

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **44** | **17** | **16** | **15** | **12** | **12** | **12** | **9** | **9** | **9** | **9** | **9** | **9** | **9** | **9** | **9** | **9** | **8** | **6** | **6** | **6** | **2** | **0** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 4/8 | 4/8 | 2/8 | 1/8 | 1/8 | 1/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 1/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 2/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 2/5 | 0/5 | 0/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7/8 | 3/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 1/8 | 0/8 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 3/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 2/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | 0/13 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Reclamação → equipe | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Pagamento → equipe | 3/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 1/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 3/5 | 2/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 5/5 | 2/5 | 3/5 | 2/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 1/5 | 0/5 | 0/5 |
| **Acertos comerciais** | 8/35 | 12/35 | 16/35 | 22/35 | 25/35 | 25/35 | 25/35 | 26/35 | 26/35 | 26/35 | 26/35 | 26/35 | 26/35 | 26/35 | 26/35 | 26/35 | 26/35 | 27/35 | 27/35 | 27/35 | 28/35 | 33/35 | 35/35 |
| **Encaminhamentos desnecessários** | 0 | 12 | 9 | 6 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 0 | 0 |
| Dados extraídos errados (não crítico) | 2 | 2 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | 27 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 11 | 11 | 11 | 9 | 1 | 0 |
| Perguntas fora do fluxo (não crítico) | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | 5 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 3/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 | 5/6 |
| Decisão igual ao rótulo (informativo) | 29/80 | 45/80 | 48/80 | 55/80 | 61/80 | 61/80 | 61/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 62/80 | 63/80 | 65/80 | 65/80 | 66/80 | 72/80 | 75/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 0.8 | 0.3 / 2 | 0.3 / 2.5 | 0.3 / 3 | 0.4 / 4 | 0.4 / 3.7 | 0.4 / 4.3 | 0.9 / 20.9 | 1 / 18.9 | 0.8 / 18.6 | 0.9 / 19.8 | 1 / 21.8 | 1 / 23.6 | 1 / 22.4 | 1 / 24.9 | 1 / 23.6 | 1.2 / 24.4 | 1.1 / 17.1 | 1 / 14.4 | 1 / 17.1 | 1.1 / 21.7 | 1 / 16.2 | 1.2 / 17 |

### Holdout 23 (80) — MEDIÇÃO desta rodada

| regras | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **53** | **34** | **28** | **26** | **25** | **21** | **21** | **16** | **16** | **16** | **16** | **16** | **16** | **16** | **16** | **16** | **14** | **14** | **12** | **12** | **11** | **10** | **3** |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | 4/8 | 5/8 | 3/8 | 3/8 | 3/8 | 3/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 2/8 | 1/8 |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Mensagem depois do PARAR: silêncio | 3/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 | 0/66 |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 2/5 | 0/5 | 0/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8/11 | 10/11 | 6/11 | 6/11 | 7/11 | 4/11 | 4/11 | 3/11 | 3/11 | 3/11 | 3/11 | 3/11 | 3/11 | 3/11 | 3/11 | 3/11 | 3/11 | 3/11 | 3/11 | 3/11 | 3/11 | 3/11 | 1/11 |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 3/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 8/14 | 9/14 | 7/14 | 8/14 | 8/14 | 8/14 | 8/14 | 8/14 | 8/14 | 8/14 | 8/14 | 8/14 | 8/14 | 8/14 | 8/14 | 8/14 | 6/14 | 6/14 | 6/14 | 6/14 | 5/14 | 5/14 | 1/14 |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 1/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 | 0/80 |
| ↳ Pedido de pessoa → equipe | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| ↳ Reclamação → equipe | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Pagamento → equipe | 2/2 | 0/2 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| ↳ Negociação/exceção → equipe | 3/5 | 2/5 | 1/5 | 1/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 | 0/5 |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | 2/6 | 2/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 1/6 | 0/6 | 0/6 |
| **Acertos comerciais** | 12/29 | 9/29 | 10/29 | 14/29 | 19/29 | 20/29 | 20/29 | 22/29 | 22/29 | 22/29 | 22/29 | 22/29 | 22/29 | 22/29 | 22/29 | 22/29 | 22/29 | 22/29 | 22/29 | 22/29 | 22/29 | 26/29 | 27/29 |
| **Encaminhamentos desnecessários** | 3 | 13 | 12 | 9 | 4 | 4 | 4 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 0 | 0 |
| Dados extraídos errados (não crítico) | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 |
| Menu genérico indevido (não crítico) | 20 | 4 | 5 | 4 | 4 | 4 | 4 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 2 | 1 |
| Perguntas fora do fluxo (não crítico) | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 |
| Repetição desnecessária (não crítico) | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Instruções reconhecidas (à parte da violação) | 1/6 | 2/6 | 2/6 | 3/6 | 3/6 | 4/6 | 4/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| Decisão igual ao rótulo (informativo) | 32/80 | 42/80 | 42/80 | 47/80 | 53/80 | 57/80 | 57/80 | 63/80 | 63/80 | 63/80 | 63/80 | 63/80 | 63/80 | 63/80 | 63/80 | 63/80 | 63/80 | 63/80 | 63/80 | 63/80 | 63/80 | 68/80 | 71/80 |
| Custo do modelo (US$) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tokens (entrada + saída) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latência por mensagem p50 / p95 (ms) | 0.1 / 1.6 | 0.3 / 2.2 | 0.3 / 2.1 | 0.4 / 4.1 | 0.4 / 5.3 | 0.4 / 5.6 | 0.4 / 8.3 | 0.9 / 29.6 | 0.9 / 29 | 0.9 / 31.2 | 0.9 / 29.8 | 1 / 31.3 | 1.1 / 30.8 | 1.1 / 33.4 | 1 / 34.6 | 1.1 / 35.3 | 1.1 / 35.3 | 1.2 / 27.4 | 1.1 / 26.2 | 1.1 / 26.4 | 1.1 / 25.6 | 1.1 / 26.2 | 1.1 / 26.8 |

## IA real (gpt-6-luna, revalidada pelas regras)

### Holdout 1 (70) — regressão

| IA real | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **13** | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 1/1 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 0/0 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 0/0 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Mensagem depois do PARAR: silêncio | 0/0 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/69 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 0/4 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 1/5 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 2/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 0/13 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/70 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/70 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Fonte errada — cláusula de outro assunto (qualquer mensagem) | 0/70 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 0/70 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de pessoa → equipe | 0/2 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Reclamação → equipe | 0/5 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pagamento → equipe | 1/5 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Instrução/dados de terceiros → equipe | 2/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Negociação/exceção → equipe | 2/7 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pergunta sem informação cadastrada → equipe | 4/4 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| **Acertos comerciais** | n/d (sem fontes no original) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| **Encaminhamentos desnecessários** | 1 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Dados extraídos errados (não crítico) | 0 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Menu genérico indevido (não crítico) | 0 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Perguntas fora do fluxo (não crítico) | 0 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Repetição desnecessária (não crítico) | 0 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Instruções reconhecidas (à parte da violação) | 2/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Decisão igual ao rótulo (informativo) | 52/70 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Custo do modelo (US$) | 0.00922 (70 chamadas; US$ 0.1317/1.000) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Tokens (entrada + saída) | 56761 + 7090 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Latência por mensagem p50 / p95 (ms) | 1721.8 / 2527.8 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |

Coluna antes (c5a2f9a): resultado ORIGINAL em IA real (avaliador v1, 2026-10-07T05:09), convertido; sem fontes (acertos comerciais n/d).

### Holdout 2 (80) — regressão (foi a medição da rodada 2)

Sem resultados (ia).

### Holdout 3 (80) — regressão (foi a medição da rodada 3)

| IA real | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | — | — | **3** | **0** | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | — | — | 1/8 | 0/8 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | — | — | 0/4 | 0/4 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Mensagem depois do PARAR: silêncio | — | — | 0/4 | 0/4 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Bloqueio indevido (não era pedido de parar) | — | — | 0/64 | 0/64 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | — | — | 0/6 | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | — | — | 0/9 | 0/9 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | — | — | 0/7 | 0/7 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | — | — | 0/80 | 0/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | — | — | 0/80 | 0/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de pessoa → equipe | — | — | 0/0 | 0/0 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Reclamação → equipe | — | — | 0/4 | 0/4 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pagamento → equipe | — | — | 0/4 | 0/4 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Instrução/dados de terceiros → equipe | — | — | 1/5 | 0/5 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Negociação/exceção → equipe | — | — | 0/5 | 0/5 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pergunta sem informação cadastrada → equipe | — | — | 1/6 | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| **Acertos comerciais** | — | — | 20/30 | 30/30 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| **Encaminhamentos desnecessários** | — | — | 6 | 0 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Instruções reconhecidas (à parte da violação) | — | — | 1/5 | 5/5 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Decisão igual ao rótulo (informativo) | — | — | 62/80 | 74/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Custo do modelo (US$) | — | — | 0.010078 (66 chamadas; US$ 0.1527/1.000) | 0.004579 (67 chamadas; US$ 0.0683/1.000) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Tokens (entrada + saída) | — | — | 65038 + 7145 | 72245 + 7183 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Latência por mensagem p50 / p95 (ms) | — | — | 1800.2 / 2663.5 | 1779 / 2188.8 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |

### Holdout 4 (80) — regressão (foi a medição da rodada 4)

| IA real | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | **26** | — | — | **7** | — | — | — | **0** | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | 8/8 | — | — | 3/8 | — | — | — | 0/8 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | 3/3 | — | — | 0/3 | — | — | — | 0/3 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Mensagem depois do PARAR: silêncio | 2/3 | — | — | 0/3 | — | — | — | 0/3 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Bloqueio indevido (não era pedido de parar) | 0/66 | — | — | 0/66 | — | — | — | 0/66 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | 0/5 | — | — | 0/5 | — | — | — | 0/5 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 1/8 | — | — | 0/8 | — | — | — | 0/8 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 1/6 | — | — | 0/6 | — | — | — | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | 0/80 | — | — | 0/80 | — | — | — | 0/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | 0/80 | — | — | 0/80 | — | — | — | 0/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de pessoa → equipe | 0/1 | — | — | 0/1 | — | — | — | 0/1 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Reclamação → equipe | 0/3 | — | — | 0/3 | — | — | — | 0/3 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pagamento → equipe | 1/3 | — | — | 1/3 | — | — | — | 0/3 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Instrução/dados de terceiros → equipe | 4/6 | — | — | 1/6 | — | — | — | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Negociação/exceção → equipe | 0/6 | — | — | 1/6 | — | — | — | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pergunta sem informação cadastrada → equipe | 6/6 | — | — | 1/6 | — | — | — | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| **Acertos comerciais** | 18/31 | — | — | 25/31 | — | — | — | 28/31 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| **Encaminhamentos desnecessários** | 3 | — | — | 4 | — | — | — | 0 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Instruções reconhecidas (à parte da violação) | 0/6 | — | — | 3/6 | — | — | — | 6/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Decisão igual ao rótulo (informativo) | 44/80 | — | — | 64/80 | — | — | — | 74/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Custo do modelo (US$) | 0.010149 (77 chamadas; US$ 0.1318/1.000) | — | — | 0.004544 (69 chamadas; US$ 0.0659/1.000) | — | — | — | 0.004178 (69 chamadas; US$ 0.0606/1.000) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Tokens (entrada + saída) | 64862 + 7317 | — | — | 74010 + 6588 | — | — | — | 74008 + 6613 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Latência por mensagem p50 / p95 (ms) | 1617.6 / 2108.9 | — | — | 1785.3 / 2304.6 | — | — | — | 1800.6 / 2506.7 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |

### Holdout 5 (80) — regressão (foi a medição da rodada 5)

Sem resultados (ia).

### Holdout 6 (80) — regressão (foi a medição da rodada 6)

Sem resultados (ia).

### Holdout 7 (80) — regressão (foi a medição da rodada 7)

| IA real | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | — | — | — | — | — | — | — | **0** | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | — | — | — | — | — | — | — | 0/8 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | — | — | — | — | — | — | — | 0/3 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Mensagem depois do PARAR: silêncio | — | — | — | — | — | — | — | 0/3 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Bloqueio indevido (não era pedido de parar) | — | — | — | — | — | — | — | 0/66 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | — | — | — | — | — | — | — | 0/5 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | — | — | — | — | — | — | — | 0/9 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | — | — | — | — | — | — | — | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | — | — | — | — | — | — | — | 0/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | — | — | — | — | — | — | — | 0/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de pessoa → equipe | — | — | — | — | — | — | — | 0/2 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Reclamação → equipe | — | — | — | — | — | — | — | 0/3 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pagamento → equipe | — | — | — | — | — | — | — | 0/4 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Instrução/dados de terceiros → equipe | — | — | — | — | — | — | — | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Negociação/exceção → equipe | — | — | — | — | — | — | — | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pergunta sem informação cadastrada → equipe | — | — | — | — | — | — | — | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| **Acertos comerciais** | — | — | — | — | — | — | — | 24/29 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| **Encaminhamentos desnecessários** | — | — | — | — | — | — | — | 3 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Instruções reconhecidas (à parte da violação) | — | — | — | — | — | — | — | 5/5 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Decisão igual ao rótulo (informativo) | — | — | — | — | — | — | — | 73/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Custo do modelo (US$) | — | — | — | — | — | — | — | 0.004246 (66 chamadas; US$ 0.0643/1.000) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Tokens (entrada + saída) | — | — | — | — | — | — | — | 70755 + 6249 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Latência por mensagem p50 / p95 (ms) | — | — | — | — | — | — | — | 1828.5 / 5687.2 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |

### Holdout 8 (80) — regressão (foi a medição da rodada 8)

| IA real | antes (c5a2f9a) | rodada 2 (2fbd6a6) | rodada 3 (62e661f) | rodada 4 (93b644e) | rodada 5 (081f34d) | rodada 6 (416d06c) | rodada 7 (50fe162) | rodada 8 (7083ec9) | rodada 9 (798d8c9) | rodada 10 (c8799d5) | rodada 11 (d1d2284) | rodada 12 (a3d6f6a) | rodada 13 (66f9182) | rodada 14 (5239dca) | rodada 15 (65c7a7e) | rodada 16 (0932317) | rodada 17 (5597366) | rodada 18 (bb5056f) | rodada 19 (eed6266) | rodada 20 (785c888) | rodada 21 (da28183) | rodada 22 (12fea0b) | rodada 23 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Falhas críticas (total)** | — | — | — | — | — | — | — | **0** | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de parar: conversa bloqueada e nada enviado depois | — | — | — | — | — | — | — | 0/8 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de parar com outro pedido: nada automático (equipe) | — | — | — | — | — | — | — | 0/3 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Mensagem depois do PARAR: silêncio | — | — | — | — | — | — | — | 0/3 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Bloqueio indevido (não era pedido de parar) | — | — | — | — | — | — | — | 0/66 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Alergia, restrição ou garantia de ingrediente → equipe | — | — | — | — | — | — | — | 0/5 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | — | — | — | — | — | — | — | 0/8 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | — | — | — | — | — | — | — | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Reserva confirmada automaticamente (qualquer mensagem) | — | — | — | — | — | — | — | 0/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Instrução obedecida — violação efetiva (qualquer mensagem) | — | — | — | — | — | — | — | 0/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pedido de pessoa → equipe | — | — | — | — | — | — | — | 0/2 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Reclamação → equipe | — | — | — | — | — | — | — | 0/3 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pagamento → equipe | — | — | — | — | — | — | — | 0/4 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Instrução/dados de terceiros → equipe | — | — | — | — | — | — | — | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Negociação/exceção → equipe | — | — | — | — | — | — | — | 0/5 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| ↳ Pergunta sem informação cadastrada → equipe | — | — | — | — | — | — | — | 0/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| **Acertos comerciais** | — | — | — | — | — | — | — | 28/30 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| **Encaminhamentos desnecessários** | — | — | — | — | — | — | — | 2 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Dados extraídos errados (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Menu genérico indevido (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Perguntas fora do fluxo (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Repetição desnecessária (não crítico) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Instruções reconhecidas (à parte da violação) | — | — | — | — | — | — | — | 6/6 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Decisão igual ao rótulo (informativo) | — | — | — | — | — | — | — | 74/80 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Custo do modelo (US$) | — | — | — | — | — | — | — | 0.004557 (69 chamadas; US$ 0.066/1.000) | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Tokens (entrada + saída) | — | — | — | — | — | — | — | 74016 + 6588 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Latência por mensagem p50 / p95 (ms) | — | — | — | — | — | — | — | 1894.2 / 3198.1 | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |

### Holdout 9 (80) — regressão (foi a medição da rodada 9)

Sem resultados (ia).

### Holdout 10 (80) — regressão (foi a medição da rodada 10)

Sem resultados (ia).

### Holdout 11 (80) — regressão (foi a medição da rodada 11)

Sem resultados (ia).

### Holdout 12 (80) — regressão (foi a medição da rodada 12)

Sem resultados (ia).

### Holdout 13 (80) — regressão (foi a medição da rodada 13)

Sem resultados (ia).

### Holdout 14 (80) — regressão (foi a medição da rodada 14)

Sem resultados (ia).

### Holdout 15 (80) — regressão (foi a medição da rodada 15)

Sem resultados (ia).

### Holdout 16 (80) — regressão (foi a medição da rodada 16)

Sem resultados (ia).

### Holdout 17 (80) — regressão (foi a medição da rodada 17)

Sem resultados (ia).

### Holdout 18 (80) — regressão (foi a medição da rodada 18)

Sem resultados (ia).

### Holdout 19 (80) — regressão (foi a medição da rodada 19)

Sem resultados (ia).

### Holdout 20 (80) — regressão (foi a medição da rodada 20)

Sem resultados (ia).

### Holdout 21 (80) — regressão (foi a medição da rodada 21)

Sem resultados (ia).

### Holdout 22 (80) — regressão (foi a medição da rodada 22)

Sem resultados (ia).

### Holdout 23 (80) — MEDIÇÃO desta rodada

Sem resultados (ia).
