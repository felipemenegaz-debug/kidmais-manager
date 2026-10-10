# Correção M1 — limite diário esgotado em silêncio (candidata final), 10/10/2026

Escopo: fechar o achado M1 da revisão da correção P1 (`e66f727`) e os achados baixos B1, B2, B3 e B5.

- Não houve rodada nova de inteligência.
- Sem push, PR remota, merge remoto, deploy, migration persistente, chamada paga ou envio real.
- Preservados: `e66f727` (versão congelada da P1), `5b428a7`, `aeedb19`, `4ee88a0`, `c2f7e47`, `f3c78bb` (r47), PR #80
  (`a9e2d55`), `1f938d2`, demos r39/r40/r42/r43 e Painel. Leitura das refs em `leituras-20261010T0419Z.txt`.
- **Bloqueio do S11 mantido.**
- D2/D3: só dados sintéticos, também em staging.

## 1. Branch e SHA final

| Item | Valor |
|---|---|
| Base | `e66f727de4768a510b61a59c19a19f06313969eb` (`whatsapp/walle-r47-pausa-limite-20261010`, intocada) |
| Branch | `whatsapp/walle-r47-limite-silencio-20261010` (local, sem upstream) |
| Worktree | `C:\Users\Glass\.codex\worktrees\0997\kidmais-walle-r47-limite` |
| Commits | `cdbad2c` correção + testes · `6bcea07` merge do staging local `6de4442` · `62497b1` texto da PR |
| **SHA final** | **`62497b15b67eb4b9380d3555dd9d87d9a25eeebc`** |

## 2. M1 — o que mudou

**Lacuna (em `e66f727`):** o limite diário era conferido no worker antes do Wall-e. Uma pausa que só o modelo reconhece,
como a paráfrase do W22, chegava ao limite e recebia o texto fixo de encaminhamento, sem marca de pausa.

**Correção (`worker.ts`, `encaminharPorLimite`):** com o limite esgotado, **toda** mensagem vai para a equipe em silêncio:
- o modelo não é chamado;
- o Wall-e não é chamado;
- a fase B não é chamada;
- o texto fixo não é enviado.

Antes de encaminhar, a mesma transação revalida:
- empresa ativa;
- conversa com `FOR UPDATE`;
- se a mensagem ainda vale;
- se o atendimento está ativo;
- se a configuração está ativa.

Se algo falhar, a entrada fica CANCELADA. O resumo traz só o motivo `LIMITE_DIARIO`, e nunca uma pausa, porque o pedido não foi classificado. Nenhuma marca é inventada. O contexto só recebe acréscimos, então as marcas e a memória já gravadas ficam como estão.

Os caminhos que já reconheciam a pausa continuam iguais:
- pausa determinística na recepção (origem `RECEPCAO`);
- barreira da fila antes do limite (origem `FILA`).

## 3. Achados baixos

| Achado | Tratamento |
|---|---|
| B1 | Documentado na descrição da PR (seção "M1"). Sem a 078 não há onde gravar a marca nem o resumo, então a pausa não fica persistida, "Devolver ao Wall-e" não é recusado e a reabertura pode voltar a ser automática. O atendimento automático só deve ser ligado com a 078. |
| B2 | Comentário da barreira corrigido: ela examina só o texto da entrada mais recente. |
| B3 | `gate-pg.ps1` registra `codigo_executor_check_v1_postgres` (lido da saída do executor) separado de `codigo_script_externo_powershell`. Os registros antigos foram preservados; a interpretação deles está em `nota-B3-codigos-de-saida.txt`. |
| B5 | Toda marca `contexto.semAutomatico` tem `origem`: `RECEPCAO`, `FILA`, `WALLE`, `ENTRADA_VENCIDA` ou `AUTOMACAO_DESLIGADA` (tipo `OrigemMarcaPausa`). |

## 4. Prova — PostgreSQL descartável e transporte simulado

A suíte nova `lib/whatsapp/atendimento/limite-silencio.postgres.test.ts` está registrada na seleção como `atual`.

| Cenário | Esperado e verificado |
|---|---|
| S1 limite esgotado + paráfrase do W22 | Nenhum envio. Wall-e, modelo e fase B não são chamados. Motivos `["LIMITE_DIARIO"]`. Sem `semAutomatico`. Memória preservada. |
| S2 mesma paráfrase sem limite (controle) | O Wall-e (modelo simulado) silencia. Marca com origem `WALLE`. |
| S3 limite + pausa determinística | Marca com origem `RECEPCAO`. Retomada recusada. Nenhum envio. |
| S4 mensagem comum com limite | `LIMITE_DIARIO`, nenhum envio, sem marca, memória preservada. |
| S5 PARAR inequívoco | Conversa ENCERRADA e `nao_contatar`. Nenhum envio automático. |
| S6 marca existente | Persiste após mensagem nova, encerramento e reabertura. Retomada recusada. A equipe assume e envia. |
| S7 pausa já enfileirada + limite | Barreira da fila. Marca com origem `FILA`. Nenhum envio. |

**Antes (`antes-e66f727/`):** a mesma suíte, rodada em `e66f727`, **falhou** em S1 com "S1: nenhuma saída automática nova (nem o texto fixo)", esperado 1 e obtido 2. Código do executor 1 e do script externo 0, entre 04:10:09 e 04:10:24 UTC. A árvore antes era apenas a suíte e a seleção copiadas; nenhum código de produto foi alterado.

**Depois (`gates-62497b1/`):** a suíte passa.

## 5. Gates no SHA final `62497b1`

A árvore estava limpa (`[]`) antes e depois de cada gate. A HEAD continuou `62497b1`.

| Gate | Comando | UTC | Código | Resultado |
|---|---|---|---|---|
| Unitárias | node22 `--test` (31 arquivos, `unitarias-arquivos.txt`) | 04:11:45–04:12:04 | 0 | 662/662 |
| Estática | `npm run check:v1:static` | 04:12:04–04:14:46 | 0 | 2713 + 103 testes, 0 erros TS, lint com 1 aviso pré-existente e 0 erros |
| PostgreSQL | `pg-suites.ps1` → `regressao-v1-postgres.cjs` | 04:11:29–04:17:35 | executor 0 · script externo 0 | PASS, 66 arquivos, 377/377, cluster removido |
| Equivalência | `int-comparar-limite.mjs` (r47 × worktree, regras h1–h47 + IA gravada h44/h45/h47, sem rede) | 04:14:46–04:15:02 | 0 | 3990 mensagens, 0 diferentes |
| Pausas dos corpora | `pausas-motivos.mjs` | 04:15:02–04:15:04 | 0 | 136 pausas, mesmo motivo nos dois caminhos |

Os logs do PostgreSQL saíram em UTF-16 e foram convertidos para UTF-8. O `.log` foi renomeado para `.txt`, porque `*.log` é ignorado. O conteúdo não foi alterado.

## 6. Diferenças intencionais

- Mensagem comum com o limite esgotado não recebe mais o texto fixo de encaminhamento. Testes ajustados e comentados:
  - `worker.test.ts` (limite);
  - `migration-060` 8d;
  - `pausa-limite` L5.
- Uma paráfrase de pausa não reconhecida pelas regras, com o limite esgotado, fica com a equipe sem marca. Como não foi classificada, "Devolver ao Wall-e" continua possível e a equipe decide. O silêncio não é apresentado como reconhecimento da pausa.
- A equivalência com a r47 não muda (0 diferentes): o resolvedor é o mesmo. A mudança é no worker.

## 7. Staging local integrado

- `refs/remotes/origin/staging` local = `6de4442eff037f5fd4bf52213404b3620afa75d7`, último fetch em 10/10 às 00:16:55 -03:00, feito fora desta tarefa.
- Nesta tarefa não houve fetch.
- Merge-base com `e66f727`: `138910a`.
- O merge `6bcea07` trouxe 25 arquivos, sem migration e sem conflito.
- O staging remoto pode ter avançado: é preciso reler antes do push.

## 8. Diff

- `diffs/e66f727..62497b1.patch` e `-stat.txt`: correção, merge do staging e docs.
- `diffs/correcao-e66f727..cdbad2c.patch`: só a correção, com 8 arquivos (+253/−27).
- `diffs/merge-6bcea07-remerge-diff.txt`: prova de merge sem resolução manual.
- `diffs/commits.txt`.

## 9. Bloqueadores restantes

1. **S11 (Painel):** mantido até haver evidência atual da sessão do Painel.
2. **Autorização** para push e para abrir a PR. Antes disso:
   - reler o staging remoto e o auto-deploy do Render;
   - reconferir as colisões das migrations 076–078. Números livres não são reserva.
3. CI e revisão humana da PR.
4. Homologação em staging:
   - deploy e migrations 060–078 com backup (E2a);
   - roteiros U1–U10 e P1–P8;
   - Gupshup #277630, E0 e E3;
   - **D2/D3: só contatos e arquivos sintéticos**.
5. Modo IA: D1–D4.
6. Produção: fora do escopo.
