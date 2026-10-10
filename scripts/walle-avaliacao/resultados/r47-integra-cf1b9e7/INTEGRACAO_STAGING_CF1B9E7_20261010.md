# Integração do staging `cf1b9e7` na candidata `1fed2e0` (10/10/2026)

Escopo e preservação:
- Trabalho só local. Não houve:
  - push, PR remota ou merge remoto;
  - deploy, E2a ou migration persistente;
  - chamada paga ou envio real;
  - alteração de arquivos do Painel;
  - rodada nova de inteligência.
- Preservados: `1fed2e0` (branch `whatsapp/walle-r47-textos-limite-20261010`), as candidatas anteriores, PR #80 (`a9e2d55`), `1f938d2` e as demos.
- **Bloqueio do S11 mantido.**
- D2/D3: só dados sintéticos, também em staging.

## 1. Branch e SHA final

| Item | Valor |
|---|---|
| Base | `1fed2e09aafa4e4db64f29bf3ef4a19d8a84d8a0` (intocada) |
| Staging integrado | `cf1b9e7904b9d3845f3bbb2eb4d436dbcf9b7447` (GitHub, lido às 05:20Z) |
| Branch | `whatsapp/walle-r47-integra-cf1b9e7-20261010` (local, sem upstream) |
| Worktree | `C:\Users\Glass\.codex\worktrees\0997\kidmais-walle-r47-integra` |
| Commits | `7b8e255` merge (sem conflito; remerge-diff vazio) · `c921386` texto da PR |
| **SHA final congelado** | **`c9213868f0f42e830909ba231a0dd184f315b216`** |

## 2. Integração semântica (`semantica/`)

| Ponto | Candidata | Staging `cf1b9e7` | Resultado |
|---|---|---|---|
| `AdminShell.tsx` | ícone `contact` também para rotas `atendimento` | permissão `financeiroCompleto` lida de `recursos.financeiroCompleto` | as duas mudanças convivem em trechos diferentes |
| `navegacao.ts` | Atendimento WhatsApp no grupo **Operação** | `financeiroCompleto: false` esconde só contas a pagar, fluxo de caixa e relatórios (grupo **Financeiro**) | o Atendimento não depende de plano; o filtro do plano não o toca |
| `navegacao.test.ts` | `/admin/atendimento` na lista de Operação | teste novo do plano sem financeiro completo | 14/14 com arquitetura e recursos por plano |
| `arquitetura.test.ts` | composition roots do WhatsApp em `PERMITIDOS_ROTAS` | `lib/assinatura/recursos-plano` em `PERMITIDOS_ROTAS` | as chaves são independentes; o Core e o webhook continuam sem importar `lib/inteligencia` |

## 3. Gates no SHA final `c921386` (sequenciais)

Todos rodaram com árvore `[]` antes e depois, e a HEAD continuou `c921386`.

| Gate | Comando | UTC | Código | Resultado |
|---|---|---|---|---|
| Unitárias | node22 `--test` (31 arquivos) | 08:46:12–08:46:30 | 0 | 662/662 |
| Estática | `npm run check:v1:static` | 08:46:31–08:48:35 | 0 | 2747 + 103 testes, 0 erros de TS, lint com 0 erros e 1 aviso pré-existente |
| Equivalência com r47 | `int-comparar-integra.mjs` (f3c78bb × worktree; regras h1–h47 + IA gravada h44/h45/h47; sem rede) | 08:48:35–08:48:51 | 0 | 3990 mensagens, 0 diferentes |
| Pausas dos corpora | `pausas-motivos.mjs` | 08:48:51–08:48:52 | 0 | 136/136, mesmo motivo |
| PostgreSQL (todas as suítes) | `gate-pg.ps1` → `pg-suites.ps1` → `regressao-v1-postgres.cjs` | 08:48:59–08:54:08 | executor 0 · script externo 0 | 66 arquivos, 377/377; cluster removido |
| Build | `npm run build` | 08:54:30–08:54:39 | 0 | compilado; 66/66 páginas |

### Provas pertinentes dentro do PostgreSQL

| Tema | Suítes (estado) |
|---|---|
| Pausa e limite | `pausa-limite`, `limite-silencio` (blob `5e726c27`, o mesmo das provas antes/depois) |
| Fila | `fila-validade`, `encerrar-concorrencia`, `protecoes-finais`, `walle-worker` |
| Isolamento | `migration-060` (outra empresa), `empresa-ativa` [063], `walle/agenda-escopo` [063], `tenant-festa`, `hg8-tenant` |
| Rollback | `rollback-ordem` [063], `migration-076`/`077`/`078`, `coexistencia-*` |

## 4. Logs: originais × cópias (`gates-c9213868/`)

- **Originais:** `originais/` guarda os 16 arquivos byte a byte.
  - O `.gitattributes` com `-text` impede o Git de converter fim de linha.
  - `pg-suites.log` foi gravado como `pg-suites.log.orig`, só porque `*.log` é ignorado no repositório. Os bytes são os mesmos.
  - sha256 e tamanho de cada original estão em `HASHES-ORIGINAIS.txt`.
- **Cópias normalizadas:** `normalizados/` tem cinco cópias, só dos arquivos com UTF-16, BOM ou CRLF. `TRANSFORMACOES-NORMALIZADOS.txt` registra, por arquivo, a codificação, o BOM e o fim de linha originais e o que mudou:
  - `pg-suites`: UTF-16LE → UTF-8, BOM removido, CRLF → LF;
  - `pg-saida`: BOM removido, CRLF → LF;
  - `pg-registro`, `estatica` e `build`: CRLF → LF.

## 5. Staging posterior ao integrado (`diffs/impacto-staging-posterior.txt`) — não integrado

- **`57d0e71`** (lido às 08:44Z, "isolamento: identidade, CPF, pagamento, nome e ícone por empresa"):
  - 56 arquivos;
  - **criou as migrations `20261010_076_cpf_por_empresa` e `20261010_077_regras_pagamento_empresa`**.
  - A simulação de merge com a candidata não tem conflito de texto e nenhum arquivo da candidata é tocado.
  - Porém o resultado teria **dois 076 e dois 077**. **Colisão de numeração:** o atendimento precisa ser renumerado antes de integrar.
- **`971f9c1`** (lido às 08:55Z): só o título de convites; nenhuma migration.
- Os números 076–078 estavam livres às 05:20Z e foram ocupados às 08:44Z. **Números livres não são reserva entre sessões.**

## 6. Leituras (`leituras-20261010T0855Z.txt`)

- **GitHub:**
  - staging = `971f9c1` às 08:55Z;
  - PR #80 = `a9e2d55`;
  - production = `4af8b38`.
- **Render:**
  - auto-deploy desligado no staging, na produção e no cron do staging;
  - staging no ar em `6825d3d`.
- **S11:** a última evidência é de 05/10, com E1–E6 pendentes.
- **Efeitos locais das leituras:**
  - foram criadas três refs `refs/conferencia/staging-*`;
  - o `origin/staging` local moveu para `971f9c1`;
  - nada remoto foi alterado.

## 7. Decisão de prontidão local

**Integração com `cf1b9e7`: aprovada localmente.** Todos os gates passaram em `c921386`, sem regressão semântica.

**Publicação: bloqueada.** Motivos:
1. **Colisão de migrations com o staging atual:** 076 e 077 já existem em `57d0e71`/`971f9c1`. É preciso:
   - renumerar as do atendimento para números livres numa leitura nova, sem tratá-los como reserva;
   - ajustar inventário, checks, rollback e flags;
   - integrar o staging atual;
   - repetir os gates.
2. **S11 sem conclusão comprovada:** E1–E6 pendentes desde 05/10.
3. **Autorização de push e PR**, com releitura do staging e do Render imediatamente antes.
4. CI e revisão humana.
5. Homologação:
   - E2a novo e datado;
   - migrations desta entrega só com autorização, backup e restauração comprovada;
   - U1–U10 e P1–P8 com o H9a2;
   - Gupshup #277630, E0 e E3;
   - **D2/D3 só com dados sintéticos**.
6. Modo IA: D1–D4.
7. Produção: fora do escopo.
