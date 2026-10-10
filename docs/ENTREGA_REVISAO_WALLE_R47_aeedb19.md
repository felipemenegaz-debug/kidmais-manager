# Entrega para revisão — candidata `aeedb19` (Wall-e r47 integrada), 10/10/2026

Escopo: preparação local. Sem push, merge, deploy, migration persistente ou envio real. PR #80 (`a9e2d55`) preservada.
**Bloqueio do S11 mantido.**

SHAs anteriores preservados:

| SHA | Etapa |
|---|---|
| `f3c78bb` | r47 congelada |
| `c2f7e47` | integração |
| `4ee88a0` | correções |
| `aeedb19` | proteções (candidata) |

Texto final da PR: [PR_WALLE_R47_FINAL.md](PR_WALLE_R47_FINAL.md).

## 1. Candidata

| Item | Valor |
|---|---|
| Branch | `whatsapp/integracao-walle-r47-protecoes-20261009` (local, sem upstream) |
| Worktree | `C:\Users\Glass\.codex\worktrees\0997\kidmais-integracao-walle-r47c` (árvore limpa) |
| **SHA exato** | **`aeedb197dd812fe7b69fcbe05dcd2e152e73e0a8`** |
| Linhagem | `f3c78bb` → `20f26c8` (renumeração) → `82770d1` (merge staging `9ddb955`) → `c2f7e47` → `5bfa692`/`64e4fe8`/`bb49035` (H1, M1–M4) → `4ee88a0` (merge `1bae552`) → `b6b3be7` (proteções) → `e690287` (merge `af05451`) → `aeedb19` (tipos) |

## 2. Gates no SHA final [VERIFICADO 10/10 por leitura dos logs e do manifesto]

| Gate | Log (evidências `r47-protecoes/gates-aeedb19/`) | Resultado |
|---|---|---|
| Unitárias | `unit.txt` | 660 testes, 660 pass, 0 fail |
| `check:v1:static` | `static.txt` | 2.705 + 103 pass, 0 fail; 0 erros de TypeScript; 1 aviso de lint pré-existente (`lib/inteligencia/skills/catalogo.ts`) |
| `check:v1:postgres` | `pg-saida.txt`, `pg-suites-20261009-214414.txt` | PASS, 64 arquivos, 375 testes, 0 falhas; saída 0; cluster removido |
| Equivalência × `f3c78bb` | `equivalencia-r47.txt` | 3.990 mensagens, 0 diferentes |

**Vínculo com o SHA:**
- o commit `aeedb19` é de 21:41:35 (−03);
- os logs foram gravados às 21:42 (unitárias), 21:43 (estática) e 21:48 (PostgreSQL);
- a worktree segue em `aeedb19`, limpa, sem commit posterior (reflog).

**Manifesto:**
- branch de evidências `whatsapp/walle-evidencias-20261007`: `514f3b8` + manifesto `6b65660`;
- 1.897 arquivos, `conferir` OK (sem autorreferência, conjunto e conteúdo iguais ao Git);
- os 4 logs de gate estão listados no manifesto.

## 3. Referências remotas [VERIFICADO 10/10 02:01Z, `git ls-remote` + `fetch`, só leitura]

| Ref | SHA | Observação |
|---|---|---|
| `staging` | **`d6ae0a9`** | Andou 3 commits além do `af05451` integrado: `27e0722` (teste de e-mail de renovação), `525d442` (docs), `d6ae0a9` (`feat(convites)`: cotas iniciais por festa). Nenhuma migration; nenhum arquivo em comum com a candidata; `git merge-tree aeedb19 origin/staging` sem conflito. |
| `production` | `4af8b38` | inalterado |
| `main` | `9765965` | inalterado |
| PR #80 | head `a9e2d55`, merge `0271f4a` | inalterada |

## 4. Colisões de migrations [VERIFICADO 10/10 02:02Z]

- Nenhuma migration com número 076–089 fora as do atendimento em:
  - **156 branches remotas**;
  - **148 heads de PR**, lidos em refs temporárias e removidos em seguida;
  - **75 worktrees locais** deste clone.
- Nenhuma branch remota contém as 076–078 do atendimento.
- O `staging` vai até a 075; o inventário da candidata é 055a… 075, 076, 077, 078, sem número duplicado.
- **A reserva com as outras sessões não está registrada** (bloqueador I3).

## 5. Render [VERIFICADO 10/10 ~02:02Z, leitura de metadados]

| Serviço | Branch | Auto-deploy | Previews | Build / start | Deploy LIVE |
|---|---|---|---|---|---|
| web staging `srv-daif418ae00c73e8k2gg` | `staging` | **OFF** | OFF | `npm ci && check:v1:static && build` / `init-staging-data.cjs && npm start` (sem migrations) | `1bae552` (via API, 22:02Z de 09/10) |
| cron staging `crn-db493i142hec73ahmoe0` | `staging` | **OFF** | — | testes da assinatura / `assinatura-cron.cjs` | última execução OK às 02:00Z |
| web produção `srv-dak77m2d0e5s73b8rkkg` | `production` | **OFF** | OFF | `npm ci && check:v1:static && build` / `npm start` | `4af8b38` |

**Consequências:**
- push de branch nova, abertura de PR e merge em `staging` **não disparam deploy** enquanto o auto-deploy estiver OFF;
- o deploy é manual e depende de autorização;
- o teto de build do Render (US$ 10/mês, registrado pelo staging) é compartilhado.

## 6. Diff consolidado (contra o `staging` integrado, base `af05451`)

| Recorte | Arquivos | Linhas |
|---|---|---|
| Tudo | 242 | +58.203 / −8 |
| **Produto** (sem `docs/` e `scripts/walle-avaliacao`) | **118** | **+17.846 / −8** |
| Ferramentas de avaliação, corpora e docs | 124 | +40.357 |

**Produto por área:**

| Área | Arquivos |
|---|---|
| `lib/whatsapp/atendimento` | 60 |
| `components/admin/atendimento` | 12 |
| `database/checks` | 12 |
| `database/migrations` | 5 |
| `database/rollback` | 5 |
| `app/api/admin` (atendimento e composition roots da IA) | 5 |
| `app/admin/atendimento` | 4 |
| `app/api/integracoes` (webhook e worker) | 2 |
| `lib/integracoes/gupshup` | 2 |
| `scripts/production` (inventário) | 2 |
| Menu admin (`lib/admin/navegacao*`, `AdminShell`) | 3 |
| Outros | `.gitignore` (exclui `scripts/walle-avaliacao/resultados/`), `scripts/whatsapp-atendimento-worker.mjs`, `scripts/regressao-v1-selecao.cjs`, `lib/inteligencia/arquitetura.test.ts`, `components/admin/teste-componente.ts`, `app/api/publico` |

**Fora do atendimento, a candidata altera só:**
- `.gitignore`;
- `app/api/admin/inteligencia/whatsapp/{automacao,modelo}.ts`;
- `app/api/integracoes/gupshup/{webhook,atendimento/processar}/route.ts`;
- `components/admin/{AdminShell.tsx,teste-componente.ts}`;
- `lib/admin/navegacao{,.test}.ts`;
- `lib/integracoes/gupshup/webhook{,.test}.ts`;
- `lib/inteligencia/arquitetura.test.ts`;
- `scripts/production/{check-migrations.mjs,production.test.mjs}`;
- `scripts/regressao-v1-selecao.cjs`;
- `scripts/whatsapp-atendimento-worker.mjs`.

**Higiene do diff:**
- nenhum `resultados/`, `.local-ux`, `node_modules`, `.env` ou `.next`;
- os resultados ficam só na branch de evidências.

**Cobertura reconferida em `aeedb19`:**
- **PR #80:** 191/191 nomes de teste; 17/17 códigos de erro; 060 idêntica; 065 igual exceto comentários; 064 → 076 só com o número trocado.
- **Fase B:** 127/127 nomes de teste; 066 → 077 só com o número trocado.

## 7. Limitações

1. **Provas locais:**
   - cluster descartável, dados sintéticos, transporte e modelo simulados;
   - rollback provado com tabelas vazias e dados sintéticos, sem lock em volume e sem restauração de backup.
2. **IA real só em `f3c78bb`** (catálogo sintético). Vale para `aeedb19` por equivalência (0/3.990), não por execução nova.
3. **Desligamento e fila:**
   - entrada que chegou com a IA **ligada** e ficou na fila durante o desligamento é tratada pelo ciclo seguinte ou pelo prazo de 15 min;
   - variáveis de ambiente só valem após reinício;
   - desligamento imediato só por `config.ativo`, assumir ou encerrar.
4. **Achados LOW/INFO da revisão não corrigidos:**
   - `origem_id`/`origem_grupo_id` com FK simples;
   - 078 sem rollback_postcheck;
   - postchecks parciais;
   - ADMINISTRATIVO vê rascunhos;
   - rota pública lê o conteúdo antes do token;
   - qualquer papel assume a conversa de outro;
   - falha assíncrona de entrega não devolve à equipe;
   - `respostasPor24h` conta grupos;
   - menu visível para todas as empresas.
5. **D1–D4 abertos** (bloqueiam o modo IA e a produção):
   - máscara de dados pessoais;
   - retenção e exclusão;
   - arquivos públicos sem revogação;
   - histórico enviado ao modelo na fase B.

## 8. Bloqueadores

### 8.1 Integração (antes do push e do merge em `staging`)

| # | Bloqueador | Estado |
|---|---|---|
| I1 | **S11 do Painel** fechado (sessão dona) | **bloqueado**, sem evidência atual |
| I2 | Autorização de push; decisão **PR nova** (recomendada) × atualizar a #80; fechar a #80 sem merge depois | pendente (Felipe) |
| I3 | Reserva das migrations **076–078** registrada com as outras sessões e relida antes do push | livres às 02:02Z; reserva não registrada |
| I4 | Atualizar com `staging` `d6ae0a9` (merge simulado sem conflito) e **repetir todos os gates** no SHA resultante | pendente; o SHA da PR deixa de ser `aeedb19` |
| I5 | Render relido imediatamente antes (auto-deploy OFF) | OFF às 02:02Z |
| I6 | CI verde no SHA exato e revisão humana: produto 118 arquivos; ferramentas, corpora e docs 124 | pendente |

### 8.2 Homologação (staging)

| # | Bloqueador |
|---|---|
| H1 | Deploy manual autorizado do SHA mergeado (o teto de build do Render é compartilhado) |
| H2 | Banco de staging com **estado não verificado**: E2a datada para 060/065/076–078, backup com restauração comprovada, aplicação autorizada com pré e postchecks |
| H3 | Roteiro de interface U1–U10 e garantias P1–P8 (pacote §4.1 e §4.3), primeiro com o canal desligado |
| H4 | Canal real: **Gupshup bloqueada** (autenticação e Partner API, #277630); E0; E3 (prova funcional do OTP público, C0b); número autorizado na lista; worker; modo regras primeiro |
| H5 | Dados reais da Kidmais cadastrados e conferidos |
| H6 | Antes do modo IA: D1 e D4 e `AI_BUDGET_JSON` da capacidade |

### 8.3 Produção

| # | Bloqueador |
|---|---|
| P1 | Homologação concluída e aprovada |
| P2 | Promoção `staging → production` por PR própria, com Render relido |
| P3 | Banco de produção com estado não verificado: E2a, backup e aplicação autorizada |
| P4 | D2 e D3 (retenção/exclusão e revogação de arquivos) antes de dados de clientes reais; base legal do `nao_contatar` |
| P5 | D1 e D4 antes do modo IA em produção |
| P6 | Ativação gradual (lista de contatos) e plano de desligamento (§8 do pacote) |

## 9. Evidências desta entrega

Branch de evidências, pasta `resultados/r47-entrega/`, contendo:
- leituras (refs remotas, colisões, Render);
- diff consolidado;
- os documentos.

Manifesto atualizado no commit seguinte.
