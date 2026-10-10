# Nota — por que a prova "antes" anterior do M1 era insuficiente (10/10/2026)

As evidências antigas foram **preservadas sem alteração**:
- `r47-limite-silencio/antes-e66f727/registro.txt`;
- `pg-saida.txt`;
- `pg-suites-20261010-011010.txt`.

Esta nota explica por que elas não bastam e o que as substitui.

## O que faltava

1. **Nada prova que o teste era o mesmo.**
   - A execução em `e66f727` foi entre 04:10:09 e 04:10:24 UTC.
   - O commit `cdbad2c`, que versiona o teste (blob `5e726c27c497374a13d7232b5aab2f8b68d74f42`), é de 04:10:44 UTC, ou seja, depois.
   - O arquivo usado veio da cópia de trabalho, ainda não versionada.
   - O registro não guarda blob nem sha256 do arquivo, e a worktree temporária foi removida.
   - É provável que fosse o mesmo conteúdo, mas não está provado.
2. **O registro está incompleto.**
   - Faltam `sha_depois` e `arvore_depois`.
   - Falta o blob da seleção (`scripts/regressao-v1-selecao.cjs`) usada para registrar a suíte.
3. **A versão corrigida não rodou o mesmo conteúdo isoladamente.** O "depois" vinha só do gate completo em `62497b1`, sem conferência de blob nem de sha256 do teste.

## O que substitui (`prova-antes-depois/`)

| | Antes | Depois |
|---|---|---|
| SHA | `e66f727de4768a510b61a59c19a19f06313969eb` | `1fed2e09aafa4e4db64f29bf3ef4a19d8a84d8a0` |
| Origem do teste | `git show cdbad2c:lib/whatsapp/atendimento/limite-silencio.postgres.test.ts` | versionado em HEAD |
| Blob do teste | `5e726c27c497374a13d7232b5aab2f8b68d74f42` | `5e726c27c497374a13d7232b5aab2f8b68d74f42` |
| sha256 do arquivo executado | `6117b553f272bfecca0492e59717f194e12a458bdbcc3990a18ff74b7ad0fe37` | `6117b553f272bfecca0492e59717f194e12a458bdbcc3990a18ff74b7ad0fe37` |
| Blob da seleção (`cdbad2c` = HEAD final) | `badfcd4ec046d8708c593c1b514f35bb0a8f6358` | `badfcd4ec046d8708c593c1b514f35bb0a8f6358` |
| Árvore antes = depois | teste novo `??` e seleção `M` (só isso) | `[]` |
| Horário (UTC) | 04:40:00–04:40:13 | 04:40:23–04:40:36 |
| Código do executor / script externo | **1** / 0 | **0** / 0 |
| Resultado | **FALHA** S1: "nenhuma saída automática nova (nem o texto fixo)", esperado 1, obtido 2 | **PASS** (1 arquivo) |

### Bytes idênticos

- **Teste:** os bytes executados nos dois lados são idênticos (mesmo sha256). O conteúdo LF do blob tem sha256 `2a211572d41d71f43157f46dff1461a5404ea91ffd988727cdd7af0e4ce438fb`. O arquivo executado é o checkout CRLF normal da worktree corrigida, copiado para a worktree de `e66f727`, e `git hash-object` devolve o mesmo blob `5e726c27` nas duas.
- **Seleção:** foi usada a mesma seleção (blob `badfcd4`). Entre `e66f727` e `cdbad2c` ela difere só pela linha que registra esta suíte.

### Limpeza

- A worktree temporária (`kidmais-walle-r47-antes-blob`, destacada em `e66f727`) foi removida:
  - primeiro, junção do `node_modules` desfeita com `rmdir`;
  - depois, `git worktree remove --force`;
  - sem prune.
- Os clusters descartáveis das duas execuções foram removidos: cada um tinha marcador conferido, não tinha links e estava parado.
