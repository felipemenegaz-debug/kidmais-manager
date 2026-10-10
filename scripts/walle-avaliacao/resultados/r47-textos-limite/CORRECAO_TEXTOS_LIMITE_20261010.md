# Correção dos achados M1–M3 e B6 da revisão de `62497b1` (10/10/2026)

Escopo e preservação:
- Não houve rodada nova de inteligência.
- Nada foi feito fora da máquina: sem push, PR remota, merge remoto, deploy, migration persistente, chamada paga, envio real, E2a ou leitura remota.
- Preservados: `62497b1` e a branch `whatsapp/walle-r47-limite-silencio-20261010`, `e66f727`, `5b428a7`, `aeedb19`, `4ee88a0`, `c2f7e47`, `f3c78bb` (r47), PR #80 (`a9e2d55`), `1f938d2`, demos e Painel.
- **Bloqueio do S11 mantido.**
- D2/D3: só dados sintéticos, também em staging.

## 1. Branch e SHA final

| Item | Valor |
|---|---|
| Base | `62497b15b67eb4b9380d3555dd9d87d9a25eeebc` (intocada) |
| Branch | `whatsapp/walle-r47-textos-limite-20261010` (local, sem upstream) |
| Worktree | `C:\Users\Glass\.codex\worktrees\0997\kidmais-walle-r47-textos` |
| Commits | `1ec01b4` textos e comentários (M1/B6) · `1fed2e0` descrição da PR (M3) |
| **SHA final congelado** | **`1fed2e09aafa4e4db64f29bf3ef4a19d8a84d8a0`** |

**Diff `62497b1..1fed2e0`:** 7 arquivos, +34/−14 (`diffs/`).

Nenhuma lógica foi alterada:
- 1 texto de interface;
- 2 comentários;
- 4 documentos.

## 2. M1/B6 — o limite esgotado vai para a equipe em silêncio

| Arquivo | Antes | Agora |
|---|---|---|
| `components/admin/atendimento/ConfiguracaoAtendimento.tsx` (ajuda do limite) | "vai para a equipe com uma mensagem fixa de encaminhamento" | "vai para a equipe em silêncio: o cliente não recebe nenhuma mensagem automática" |
| `docs/WHATSAPP_ROTEIRO_HOMOLOGACAO.md` | H9a juntava 8b (modelo) e 8d (limite) com "recebe o texto fixo" | H9a só para o modelo indisponível; **H9a2 novo**: limite em 1, segunda mensagem em silêncio, motivo "Limite diário…", aparelho sem mensagem nova |
| `docs/WHATSAPP_ATIVACAO_STAGING.md` (H9) | "encaminha sem chamar o modelo" | "vai para a equipe em silêncio: sem modelo e sem mensagem fixa" |
| `docs/WHATSAPP_RESPOSTAS_INICIAIS.md` (linha 9) | "Falha da IA, orçamento ou limite" | "Falha da IA ou orçamento"; o limite não envia o texto |
| `lib/whatsapp/atendimento/core.ts:17` (comentário de `MENSAGEM_ENCAMINHAMENTO`) | "modelo, orçamento ou limite" | "modelo indisponível ou orçamento recusado"; o limite não usa este texto |
| `lib/whatsapp/atendimento/worker.ts` (comentário de `encaminharSemModelo`) | incluía "limite de respostas atingido" | o limite não passa por aqui (`encaminharPorLimite`) |

## 3. M2 — prova antes/depois com o mesmo conteúdo

Detalhes em `NOTA_INSUFICIENCIA_ANTES_M1.md` e `prova-antes-depois/`.

- **Mesmo teste nos dois lados:** blob `5e726c27c497374a13d7232b5aab2f8b68d74f42` (extraído de `cdbad2c`), sha256 do arquivo executado `6117b553f272bfecca0492e59717f194e12a458bdbcc3990a18ff74b7ad0fe37`.
- **Mesma seleção:** blob `badfcd4`.

| | SHA | UTC | Executor / script externo | Resultado |
|---|---|---|---|---|
| Antes | `e66f727` | 04:40:00–04:40:13 | 1 / 0 | **FALHA** S1 (esperado 1, obtido 2: saiu o texto fixo) |
| Depois | `1fed2e0` | 04:40:23–04:40:36 | 0 / 0 | **PASS** |

As evidências antigas (`r47-limite-silencio/antes-e66f727/`) foram preservadas sem alteração.

## 4. M3 — descrição da PR

Em `docs/PR_WALLE_R47_FINAL.md`:
- título e resumo passam a listar as migrations desta entrega: **060, 065, 076, 077 e 078**;
- **esta PR não aplica migrations**;
- **o estado do banco de staging não foi verificado**;
- **o E2a de 04/10 é histórico** e não autoriza aplicação atual;
- só serão aplicadas as cinco que um **E2a novo e datado** mostrar ausentes, com autorização, backup e restauração comprovada;
- **números livres não são reserva entre sessões**;
- nenhuma menção restante a "060–078" como lista a aplicar.

O relatório preservado ganhou `../r47-limite-silencio/RETIFICACAO_CORRECAO_M1_20261010.md`.

## 5. Gates no SHA final `1fed2e0` (sequenciais)

Todos os gates rodaram com árvore `[]` antes e depois, e a HEAD continuou `1fed2e0`.

| Gate | Comando | UTC | Código | Resultado |
|---|---|---|---|---|
| Unitárias | node22 `--test` (31 arquivos) | 04:41:26–04:41:44 | 0 | 662/662 |
| Estática | `npm run check:v1:static` | 04:41:44–04:43:50 | 0 | 2713 + 103 testes, 0 erros de TS, lint com 0 erros e 1 aviso pré-existente |
| Equivalência | `int-comparar-textos.mjs` (r47 × worktree, sem rede) | 04:43:51–04:44:00 | 0 | 3990 mensagens, 0 diferentes |
| Pausas dos corpora | `pausas-motivos.mjs` | 04:44:00–04:44:01 | 0 | 136/136, mesmo motivo |
| PostgreSQL (todas as suítes) | `gate-pg.ps1` → `pg-suites.ps1` → `regressao-v1-postgres.cjs` | 04:44:31–04:49:07 | executor 0 · script externo 0 | PASS: 66 arquivos, 377/377; cluster removido |

**Tentativa abortada (registrada):** uma primeira chamada do gate PostgreSQL completo (~04:44Z) foi recusada pelo PowerShell antes de executar ("falta um argumento" para `-Somente` vazio).
- Nenhum cluster foi criado e nenhum teste rodou.
- O script de gate foi corrigido, e a execução válida está acima.
- Detalhes em `gates-1fed2e0/pg-tentativa-abortada.txt`.

Os logs UTF-16 foram convertidos para UTF-8, sem alterar o conteúdo. Os arquivos `.log` foram renomeados para `.txt`.

## 6. Bloqueadores restantes

1. **S11 (Painel):** mantido até haver evidência atual da sessão do Painel.
2. **Autorização para push e PR.** Antes, é preciso:
   - reler o staging remoto (a cópia local é `6de4442`, sem fetch nesta tarefa);
   - reler o auto-deploy do Render;
   - reconferir os números 076–078 (livres não são reserva).
3. **CI e revisão humana.**
4. **Homologação em staging:**
   - deploy autorizado;
   - E2a novo e datado;
   - aplicação, com autorização própria, backup e restauração comprovada, só das migrations desta entrega (060, 065, 076, 077, 078) que estiverem ausentes;
   - roteiros U1–U10 e P1–P8, incluindo H9a2;
   - Gupshup #277630, E0 e E3;
   - **D2/D3: só contatos e arquivos sintéticos**.
5. **Modo IA:** D1–D4.
6. **Produção:** fora do escopo.
