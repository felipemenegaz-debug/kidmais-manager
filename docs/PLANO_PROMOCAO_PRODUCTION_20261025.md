# Plano da promoção ampla staging → production — 25/10/2026

Estado: **PLANO LOCAL — rodada 9** (rodadas 1 a 6 REPROVADAS; rodadas 7 e 8 APROVADAS COM RESSALVAS, P3 documentais tratados na rodada 9 na revisão independente de 25/10/2026; correções na §14). Nenhuma operação externa foi executada por esta preparação. Este documento não autoriza merge, deploy, migration, SQL, backup, restore, mudança de env/cron/flags ou teste em banco. Cada etapa do runbook (§9) exige autorização explícita de Felipe para o alvo, a ação e o SHA nomeados, depois da revisão independente ([handoff](PLANO_PROMOCAO_PRODUCTION_20261025_HANDOFF_REVISAO.md)).

Checkout desta preparação: `kidmais-manager-planejamento-production-20261025`, branch local `codex/planejamento-production-20261025` criada sobre `d29a292a54f7b4bd8b5614e4535d303cb23f0dfc`, clone com `core.autocrlf=false`, **sem commit**. Documentos irmãos:

- [Decisões e autorizações](PLANO_PROMOCAO_PRODUCTION_20261025_DECISOES.md)
- [Handoff da revisão independente](PLANO_PROMOCAO_PRODUCTION_20261025_HANDOFF_REVISAO.md)
- Evidências brutas sanitizadas: [`docs/evidencias/promocao-production-20261025/`](evidencias/promocao-production-20261025/)
- Análise de partida (fora do repo): `D:/glass/KidMais Manager/planejamento-production-20261025/ANALISE.md`

Legenda de evidência usada em todo o documento:

- **VERIFICADO** — conferido nesta sessão por GitHub REST público, Render MCP (somente leitura), git local ou GET `/api/health`.
- **LIDO** — consta em relatório, nota do vault ou documento técnico; não reconferido aqui.
- **DESCONHECIDO** — não há evidência atual; não inferir.

> **Rodada 21 (01/11/2026, só documental): a 099 já está aplicada em production.** Em 31/10/2026 a 099 foi aplicada fora desta janela pelo aplicador de production publicado no E-1 (#288, `733e39ad`; resultado `APLICADA_POSTCHECK_PASS`, reconferido `JA_APLICADA_POSTCHECK_PASS`), com as telas no E-2 (#290, `5bdd5ac4`). Nesta promoção a 099 é **pré-condição já aplicada**: o B-4 não a transporta (rodada 16 do B-4, #293 LIVE em staging `5d2f710a`: 22 arquivos em 5 partes, modos `CONFERIR-092-093`/`APLICAR-092-093`; `CONFERIR-099`/`APLICAR-099` recusados com `MODO_DESCONHECIDO`), o E3 não a aplica, nenhuma etapa a desfaz ou reaplica (pode haver convites avulsos em uso), e a conferência dela é a do aplicador do artefato live (`node scripts/migration-099-production.cjs --conferir-099` → `JA_APLICADA_POSTCHECK_PASS`), com o marcador `data/convites-avulsos-099-producao/migration-099.json` (disco persistente) preservado. Seções alteradas: §3, §5, §8.2, §9 (orçamento, E2c, E3), §10, §12, §14; decisões D-OP-2, A2c, A4. **Fora desta rodada:** a base live de production deixou de ser `4ef9adb6` (#285 `21f86be8`, #288 `733e39ad`, #290 `5bdd5ac4`); §2.7, B-14/B-23, E5/ENC/§10/A1/A6 (deploy de primeira linha) ainda citavam `4ef9adb6`: tratado na rodada 23.

> **Rodada 23 (01/11/2026, só documental): base live de production = `5bdd5ac4` (#290, `dep-dbj64imtlv9c73cb98jg`, live 31/10 21:59:28Z).** VERIFICADO (Render MCP, leitura, 01/11): web production live com `5bdd5ac4`; antes `733e39ad` (#288, `dep-dbj2l8nlk1mc7383lh8g`) e `21f86be8` (#285, `dep-dbitet0473hc73ajfuk0`); `4ef9adb6` (`dep-dbi6k87lk1mc73feclu0`) desativado às 12:07Z de 31/10; cron production segue em `7ce0916f` (`dep-dbbjbtgu01pc73e0a4h0`). Onde o plano diz "código de production anterior", "artefato live" ou "primeira linha de recuperação", vale `5bdd5ac4` (§2.8). O B-14 **não aceita** essa base hoje: **B-23b** (§12) bloqueia o E0.

> **Rodada 25 (05/11/2026, só documental): ramo G-VAZIO.** Felipe aprovou D-VZ-1 e D-VZ-2: production com domínio de cobrança vazio promove sem o B-14, com barreira comercial contínua até a recuperação de pagamentos estar pronta (D-COBRANCA-LIVE). Contrato na §9.2; base e composição vigentes na §2.9; estado do backlog na §11.2. Conferidor e trava **ainda não existem**. Promoção **NO-GO**; D-B23g-0 continua. **Rodada 26 (05/11/2026, só documental):** trata o parecer REPROVADO da rodada 25 (3 P2 + 1 P3), reescrevendo a §9.2. **Rodada 27 (05/11/2026, só documental):** trata o parecer REPROVADO da rodada 26 (2 P2 + 2 P3): saídas do ENC e estados classificados. **Rodada 28 (05/11/2026, só documental):** trata o parecer REPROVADO da rodada 27 (4 P2): ponto S em duas dimensões, controles com dado preservado, cancelamento externo e cadastro. **Rodada 29 (05/11/2026, só documental):** trata o parecer REPROVADO da rodada 28 (2 P2 + 2 P3): função única de conformidade e pontos de entrada guardados.

> **Rodada 35 (09/11/2026, só documental): migration 118 (cota de leitura de documentos da importação de contratos, L2).** A 118 foi aplicada em staging em 08/11/2026 e a árvore de staging já leva o código da L2 (#354). Com esse código e sem a 118, o envio de documento da importação de contratos responde 503 `COTA_INDISPONIVEL` antes de ler, e a dispensa `IMPORTACAO_COTA_DISPENSADA` só vale para o web de staging (lista fechada no código). A 118 entra na §4.6 e no grupo **Neutras** da §5; o aplicador de production é o **B-28** (LOCAL, sem commit); a janela é a **D-ESC-8**, decisão de Felipe. Promoção **NO-GO**, sem mudança.

> **Rodada 36 (09/11/2026, só documental): parecer r1 do Astra sobre a rodada 35 e o B-28 (0 P1; código: 4 P2 e 2 P3; plano: 2 P2 e 1 P3).** A D-ESC-8 passa a ligar cada opção ao transporte do aplicador, à etapa do runbook (E3/A4, E6/A7 ou janela própria A-118), ao estado esperado da 118 no B-5 e a uma parada na E4b; os limites de trava e o ponto do 503 foram corrigidos (§4.6). O B-28 foi corrigido LOCAL (§12). Promoção **NO-GO**, sem mudança.

> **Rodada 37 (09/11/2026, só documental): parecer r2 do Astra (código: 1 P2 e 1 P3; plano: 1 P2).** O estado esperado da 118 no B-5 passa a variar por **opção × fase** (B-29), inclusive na E2c-RECONFERIR do E5b; o B-28 passa a **recusar por padrão** servidor sem certificado verificado, com CA confiável/pin no handshake ou a exceção D-118-TLS registrada (decisão nova de Felipe). Promoção **NO-GO**, sem mudança.

> **Rodada 38 (09/11/2026; código B-28 rodada 4, LOCAL): D-118-TLS.** Felipe escolheu (a). O certificado interno do Render é autoassinado (verify-ca/verify-full não suportados na rede interna), então o aplicador passa a autenticar o servidor por **canal ligado SCRAM-SHA-256-PLUS por padrão**: sem nenhuma variável nova e sem depender do suporte do Render. CA/pin e a exceção registrada continuam como alternativas. Promoção **NO-GO**, sem mudança.

> **Rodada 39 (09/11/2026; código B-28 rodada 5, LOCAL): parecer r4 do Astra (código: 1 P3; plano: 1 P2).** A garantia do canal ligado foi corrigida: o impostor completo recebe a prova SCRAM e pode testar a senha offline (residual D-118-TLS-R, pendente de Felipe). O aplicador recusa um segundo desafio SCRAM (`CANAL_FORA_DE_ORDEM`). Promoção **NO-GO**, sem mudança.

> **Rodada 45 (10/11/2026, só documental): B-29 (c) revisado.** Astra (10/11) APROVOU COM RESSALVA (0 P1, 0 P2, 1 P3: faltava cenário negativo da matriz no E5b); P3 corrigido LOCAL: teste `MATRIZ_VAZIA_COM_LINHAS` no E5b, agregador 43/43, ESLint 0, 17/17 mutantes (P17 = E5b ignora a matriz). Sem commit. Promoção **NO-GO**.
>
> **Rodada 44 (09/11/2026, só documental): B-29 na opção (c) implementado LOCAL, aguarda revisão do Astra.** O B-5 ganhou o modo `--conferir-b5-estado-pos-e3` (bloco `CONFERIR-B5-ESTADO-POS-E3`) para a E2c-RECONFERIR do E5b: prefixo de depois do E3 (089, 092 e 093 `completa`; 091 e 094 `ausente`; 100 `sem_094`; **118 `ausente`**). Sem ele, a E5b pararia sempre (os modos do E1 e da E2c esperam 089/092/093 ausentes). E1 e E2c não mudam. Promoção **NO-GO**.
>
> **Rodada 43 (09/11/2026, só documental): D-ESC-8 = (c).** Felipe informou `CONTRACT_IMPORT = false` em production e escolheu a opção (c): a 118 entra na **E6 (A7)**, do artefato `M`, depois da 100 e antes da 091, sem deploy extra nem transporte (o B-30 deixa de ser necessário). O grupo deve continuar **desligado** até o fim da E6; a leitura informada por Felipe não substitui a da E4b, que continua obrigatória (liberado na E4b = parar antes do E5). O B-29 passa a ser implementado para a opção (c). Promoção **NO-GO**.
>
> **Rodada 42 (09/11/2026, só documental): D-118-TLS-R = (a).** Felipe aceitou o residual do canal ligado, confirmando que a senha do web de production é a gerada pelo Render. Vale a regra por fase: `CANAL_PROVA_EXPOSTA` (ou login travado sem prefixo) = parar e girar a credencial do web. O código B-28 r6 e o delta r41 foram APROVADOS pelo Astra (parecer r6, 0 achados). Promoção **NO-GO**: falta a D-ESC-8 e os demais gates.

> **Rodada 41 (09/11/2026; código B-28 rodada 6, LOCAL): parecer r5 do Astra (código e plano: 1 P2 compartilhado).** A garantia do canal ligado passa a ser **por fase**: depois de repassado o desafio SCRAM, qualquer falha (não só a assinatura falsa) pode ter exposto a prova. O aplicador prefixa toda falha do login com `CANAL_ANTES_DA_PROVA` ou `CANAL_PROVA_EXPOSTA`, e o bloco manda girar a credencial do web na segunda. Promoção **NO-GO**, sem mudança.

> **Rodada 40 (09/11/2026, só documental): exceção D-B19-EXP.** Felipe aceitou que `bb65640a` recuse a exportação completa do aplicativo (503 `EXPORTACAO_INVENTARIO_DESATUALIZADO`) enquanto rodar sobre a 093. O registro atende ao P3 B19A-R2-OP da revisão do B-19 ampliado r2. Os 4 estados afetados, a duração e o dump/PITR estão na §10. A classificação "seguro com a exceção" está no ENC (§9.1, passo 3) e na §9.2.7. Promoção **NO-GO**, sem mudança.

---

## 1. Retrato remoto revalidado (VERIFICADO)

Leituras de 25/10/2026 entre 10:50Z e 10:59Z (07:50–07:59 BRT). Workspace Render `tea-daidbj95efls73d2bcf0`; repo `felipemenegaz-debug/kidmais-manager` (público; REST sem token, porque o conector GitHub falhou na sessão com erro de autorização).

### 1.1 Branches (git `fetch` 10:50Z e REST)

| Ref | SHA completo | Árvore |
| --- | --- | --- |
| `origin/production` | `00d3019ade199ce609eab296050e07f4b379e87b` (merge da #232, 09:33:50Z) | `0296e6c0b70d0634a3140d7952e0299b8fbdcde4` |
| `origin/staging` | `d29a292a54f7b4bd8b5614e4535d303cb23f0dfc` (merge da **#234**, 10:46:57Z) | `fb88ff5e4f7f77fa5102c4817d285c6980eea651` |
| merge-base | `7a4936699413a3843ba1a8e02b6704cb13f5fafd` (#206) | — |

**Mudança em relação ao retrato de referência (07:44 BRT):** a #234 (agenda com um salão + migration 100) **foi mergeada em staging às 10:46:57Z** (merge `d29a292a`, head `8056167419651784754a44d12224b09d2bcd6413`). Staging agora tem **202** commits exclusivos (eram 199); production continua com **5**. A migration 100 continua **não aplicada** segundo o título da PR; nenhuma evidência de aplicação foi encontrada.

### 1.2 Serviços e deploys (Render MCP)

| Serviço | ID | Branch / auto-deploy | Deploy live | Commit live | Observação |
| --- | --- | --- | --- | --- | --- |
| Web production | `srv-dak77m2d0e5s73b8rkkg` | `production` / OFF | `dep-dbetngivcj2c73e4reeg` (live, terminou 10:47:24Z) | `00d3019a…` | 1 instância `0.5c-512mb`, disco `dsk-dakalm142hec739sqrt0` 1 GB em `/opt/render/project/src/data`; build `npm ci --include=dev && npm run check:v1:static && npm run build`; health `/api/health`; maintenance OFF |
| Web production — anterior | — | — | `dep-dbd7knt9fdbs73anitt0` (deactivated às 10:47:24Z) | `67e35812ec4ca8ff32f48d9daaa63fa0f72de542` | referência de recuperação de código, sujeita a §10 |
| Web staging | `srv-daif418ae00c73e8k2gg` | `staging` / OFF | `dep-dbetsaq9lscs73849e90` (**live às 10:58:25Z**, manual) | `d29a292a…` | o deploy anterior `dep-dbetade7bikc73bdtsag` (`6c16a965`) foi desativado; este deploy foi disparado por outra sessão, não por esta |
| Cron production | `crn-dbbjbt0u01pc73e0a3m0` (`kidmais-assinatura-reconciliar-production`) | `production` / OFF | `dep-dbbjbtgu01pc73e0a4h0` | `7ce0916f672f4dad9c8bc5e25d5abc6cdf53f824` | `0 9 * * *`; start `node scripts/assinatura-cron.cjs`; build roda `assinatura-cron.test.cjs` e `assinatura-reconciliar.test.cjs`; última execução bem-sucedida 2026-10-25T09:01:01Z |
| Cron staging | `crn-db493i142hec73ahmoe0` | `staging` / OFF | `dep-dbeldq4s728c73ck9ut0` | `03500dfbab22c5b6f002827d11a8992645c7f0ac` | a cada 5 min (registro do vault; schedule não relido) |

Deploys em curso às 10:59Z: **nenhum** nos quatro serviços (o de staging terminou live às 10:58:25Z).

Revalidação final às 11:09:22Z: `git ls-remote` com os mesmos heads (`production` `00d3019a…`, `staging` `d29a292a…`); deploys live inalterados (`dep-dbetngivcj2c73e4reeg`, `dep-dbetsaq9lscs73849e90`); health de production 200; PRs abertas só #168, #144, #128, #80.

**Atualização às 11:45Z (rodada 4):** staging avançou de novo. A **#235** (`fix(contratos): lista guarda filtro e busca, cancelado e aba por contrato (O-1 a O-3)`, commit `68c983e0`) foi mergeada às 11:45:22Z: `origin/staging` = `05a9df639b5e61b6c6ed2f9833ce971ef939b1ab`, árvore `0e6a5f10bbadf07b7f7e3c6396be60e7d7832a65`. Deploy de staging `dep-dbeunocs728c73dh1jq0` em **build_in_progress** desde 11:45:37Z, disparado por outra sessão; production inalterada (`dep-dbetngivcj2c73e4reeg`, `00d3019a`). CI do novo head **não verificado** (REST pública com limite de taxa excedido às 11:46Z). Delta `d29a292a..05a9df63`: 6 arquivos de Contratos (`ContratoAdmin.tsx`, `ListaContratos.tsx`, `contrato-url.ts` e três testes), sem migration.

**Atualização às 12:21Z (rodada 8):** durante a revisão da rodada 7 entraram em staging a **#236** (12:18:47Z — aplicador manual da 100 **em staging** e CONFERIR da 092–094 reconhecendo o corpo da 100; merge `523cae51`) e a **#237** (12:19:26Z — situação atual do benefício Fundador para a Gestão e o desenvolvedor; inclui o commit `99428cf9`). `origin/staging` = `54598a921875e7102a689f526f7a6687cf8d2d4f`, árvore `75b186068ac714034802a9334958b2adb2eebaed`. Deploy de staging `dep-dbev7nnb9u1s73b2tdog` em **build_in_progress** desde 12:19:42Z, disparado por outra sessão; o live continuava `dep-dbeunocs728c73dh1jq0` (`05a9df63`). CI `push` de `54598a92` (run 40192595309) **em andamento** às 12:20Z — não verificado como concluído. Production inalterada. Nenhuma evidência de aplicação da 100 em staging. Delta `05a9df63..54598a92`: 24 arquivos, +1 807/−17, sem migration nova (só o check `database/checks/20261025_094_integridade_apos_100.sql`).

**Atualização às 12:47Z (rodada 9):** CI `push` de `54598a92` (run 40192595309) **completed/success** às 12:26:37Z (registrado pela revisão da rodada 8); deploy de staging `dep-dbev7nnb9u1s73b2tdog` **live** às 12:31:14Z (Render MCP, conferido); heads inalterados às 12:47:25Z (`production` `00d3019a`, `staging` `54598a92`).

### 1.3 Health (GET, 10:54Z e 10:59Z)

- Production `https://manager.kidmaisfestas.com/api/health`: HTTP 200, `status: ready`, database/festa/otp `ready`.
- Staging `https://kidmais-manager-staging.onrender.com/api/health`: HTTP 200, `status: degraded`, database/festa `ready`, **otp `unavailable`** (já registrado em 24/10; não investigado aqui).
- O health não informa SHA; o commit live vem só do Render.

### 1.4 PRs e CI (REST)

| Item | Estado |
| --- | --- |
| #234 → staging | **closed/merged** 10:46:57Z, merge `d29a292a`; CI `pull_request` do head `80561674` = success (run 40185737777) |
| CI `push` de `d29a292a` | **success** (run 40186183388, 10:52:09Z) |
| CI `push` de `6c16a965` (#233) | success (10:14:46Z) |
| #232 → production | merged 09:33:51Z (`00d3019a`); CI `pull_request` do head `4af73d1e` = success (run 40179624552). O push em `production` **não** dispara CI (lista vazia para `00d3019a`) |
| PRs abertas | #168, #144, #128, #80 — todas contra staging, antigas, **fora** da candidata |

### 1.5 Separação dos quatro planos

| Plano | Production | Staging |
| --- | --- | --- |
| Branch | `00d3019a` | `d29a292a` |
| Artefato implantado (web) | `00d3019a` | `d29a292a` |
| Artefato implantado (cron) | `7ce0916f` (5 dias atrás do web) | `03500dfb` (atrás do web) |
| Banco | **DESCONHECIDO nesta fase.** Registros (LIDO) indicam até 088 em production, 089 não aplicada; nenhum banco consultado | **DESCONHECIDO nesta fase.** Registros (LIDO): 089–097 e 099 aplicadas; 098 e 100 não |
| Candidata | ainda **não congelada** (§11) | — |

---

## 2. Diff completo e simulação da composição (VERIFICADO, git local)

### 2.1 Diff entre as árvores finais

`git diff origin/production origin/staging` (árvores `0296e6c0…` → `fb88ff5e…`): **509 arquivos, +43 888 / −1 213 linhas**. Inventário completo em [`diff-name-status.txt`](evidencias/promocao-production-20261025/diff-name-status.txt) e [`diff-numstat.txt`](evidencias/promocao-production-20261025/diff-numstat.txt). A lacuna do conector (300 arquivos) está fechada.

Maiores áreas: `components/admin` 43, `lib/assinatura` 38, `app/api` 30, `database/checks` 29, `lib/agenda` 25, `public/site` 19, `lib/inteligencia` 19, `lib/creditos` 19, `lib/comercial` 17, `lib/fechamentos` 13, `lib/disponibilidade` 12, `database/migrations` 11 (090–100), `database/rollback` 11. Também mudam `render.yaml` (só o serviço de staging), `.github/workflows/ci.yml`, `scripts/production/check-migrations.mjs` e `scripts/production/production.test.mjs`.

### 2.2 Histórico

- Exclusivos de production (5): `aeca2c27` (#200), `67e35812` (#209), `b6c2d6bc` e `4af73d1e` (cherry-picks de Contratos fases 1 e 2) e `00d3019a` (merge #232). Lista: [`log-production-exclusivos.txt`](evidencias/promocao-production-20261025/log-production-exclusivos.txt).
- Exclusivos de staging (202): [`log-staging-exclusivos.txt`](evidencias/promocao-production-20261025/log-staging-exclusivos.txt); mapa PR → áreas/migrations: [`pr-areas.txt`](evidencias/promocao-production-20261025/pr-areas.txt).
- Cherry-picks da #232 reconciliados por `git patch-id --stable`: `b6c2d6bc` ≡ `83fd19a1` (staging, #226) e `4af73d1e` ≡ `786be0ba` (staging, #230).
- **Achado de processo (corrigido na rodada 2):** nove commits do site público entraram na primeira linha de staging pelo branch `codex/iafest-identidade-20261023` (merges `fe0878dd`, `502fe155`, `509485f0`) **sem PR associada**, conferido commit a commit pela REST (`commits/<sha>/pulls`, 11:23Z): `aaaf2696`, `1de567d3`, `69707d0c`, `53b02951`, `5b4ee9e3`, `c8529e3a`, `2a9e2dbe`, `4dccb120`, `e4fcf9a4` (identidade iA.Fest, cabeçalho, módulos/Marketing e documentação do site). Os outros commits do mesmo intervalo **têm PR**: `af993353` (#215), `f2badf52` (#216) e `d40ef460` (#217). A ausência de PR nos merges não prova ausência nos commits incorporados; a lista acima é a que vale. Os nove levam a mudança de marca do site público para production. Ver §3, linha "Site público".

### 2.3 Simulação de merge (`git merge-tree --write-tree`, sem commit)

`git merge-tree --write-tree origin/production origin/staging` → código 1, árvore com conflitos `e40c78f10af764663bdebd4682455759d5011795`. Saída: [`merge-tree-simulacao.txt`](evidencias/promocao-production-20261025/merge-tree-simulacao.txt).

- (Histórico, referência `d29a292a`; a referência atual está na §2.4.) 5 conflitos **add/add**, todos de Contratos: `components/admin/ListaContratos.tsx`, `components/admin/lista-contratos-tela.test.ts`, `lib/contratos/services/lista-contratos.ts`, `lib/contratos/services/lista-contratos.test.ts`, `lib/contratos/services/lista-contratos.postgres.test.ts`. Causa: a #232 copiou a fase 2 antes da #233 (P3-R1) alterar os mesmos arquivos em staging. O blob de production é **idêntico** ao de staging antes da #233 (`6c16a965^1`), então a resolução correta é a versão de staging (= production + #233).
- Auto-merge sem conflito: `revisao-pos-assinatura.test.ts` e `scripts/regressao-v1-selecao.cjs`.
- (Histórico, `d29a292a`.) Resolvendo os 5 conflitos com os blobs de staging num índice temporário, a árvore resultante é **`fb88ff5e…`, idêntica à árvore de staging**. Logo: (a) nenhuma mudança exclusiva de production se perde; (b) a composição não introduz conteúdo novo além de staging; (c) a PR `staging → production` vai mostrar esses 5 conflitos e precisa resolvê-los **a favor de staging**, conferindo depois que a árvore do merge é a árvore aprovada. Não usar reset nem substituição de árvore.
- Ressalva: a igualdade vale para `d29a292a`. Se staging avançar, refazer a simulação (§11).

### 2.4 Re-simulação com `05a9df63` (rodada 4, VERIFICADO)

`git merge-tree --write-tree origin/production 05a9df63` → código 1, agora com **7** conflitos, todos de Contratos: os 5 anteriores mais `components/admin/ContratoAdmin.tsx` e `components/admin/contrato-tela-interacao.test.ts` (a #235 alterou arquivos que a #232 copiou). Os blobs de production desses dois são idênticos aos de `d29a292a` (antes da #235). Resolvendo os 7 com os blobs de staging num índice temporário, a árvore resultante é **`0e6a5f10…`, idêntica à de staging** — mesma conclusão: nada exclusivo de production se perde. Diff production..staging agora: **513 arquivos**, +44 035 / −1 228; 204 commits exclusivos de staging. Saída: [`merge-tree-simulacao-05a9df63.txt`](evidencias/promocao-production-20261025/merge-tree-simulacao-05a9df63.txt). As listas `diff-name-status.txt`/`diff-numstat.txt` continuam sendo as de `d29a292a`; os 6 arquivos da #235 completam o inventário.

### 2.5 Re-simulação com `54598a92` (rodada 8, VERIFICADO)

`git merge-tree --write-tree origin/production 54598a92` → código 1, os **mesmos 7** conflitos de Contratos da §2.4 (as #236/#237 não tocam esses arquivos). Resolvendo-os com os blobs de staging num índice temporário, a árvore é **`75b18606…`, idêntica à de staging**. Diff production..staging: **525 arquivos**, +45 825 / −1 228; 211 commits exclusivos de staging. Saída: [`merge-tree-simulacao-54598a92.txt`](evidencias/promocao-production-20261025/merge-tree-simulacao-54598a92.txt). As §2.1–2.4 continuam como histórico das referências anteriores.

---

### 2.6 Re-simulação com `9ea280ae` (rodada 14, VERIFICADO)

Staging avançou depois do pacote aprovado: #239 (concorrência otimista da agenda, `c2222218`), #240 (B-9, renovação Fundador agendada, `4026b15a`), #241 (salões: 102 apresentação e 103 serviços comuns, `58c54518`), #242 (exceção TLS interna da entrada do B-9, `2923920e`) e #243 (link da apresentação dos salões, `9ea280ae`). `git merge-tree --write-tree origin/production origin/staging` (staging `9ea280ae`, production `00d3019a`) → código 1, os **mesmos 7** conflitos de Contratos da §2.4/§2.5; árvore de merge `fa5483bd…`; 223 commits exclusivos; 584 arquivos diferentes. Saída: [`merge-tree-simulacao-9ea280ae.txt`](evidencias/promocao-production-20261025/merge-tree-simulacao-9ea280ae.txt). A candidata continua **não congelada**; as §3/§4 seguem referenciadas a `54598a92`, salvo os acréscimos da rodada 14 (B-9, 102/103).

### 2.7 Re-simulação com `d8943742` contra production `4ef9adb6` (rodada 17, VERIFICADO, git local, 30/10/2026)

- **Heads (`git fetch` 30/10):** staging `d89437422b35575e51a247f72aa4d2f6a8b79782` (#273) e production `4ef9adb6830f0816f8a2f2ae0c98e16b8357db61` (#274: o painel visual promovido de forma seletiva, live às 10:07Z, `dep-dbi6k87lk1mc73feclu0`).
- **Histórico:** 296 commits exclusivos de staging e 7 de production (`00d3019a`/#232 e `4ef9adb6`/#274 com os seus commits); `git diff --stat` dá **913 arquivos**.
- **Simulação** (`git merge-tree --write-tree origin/production origin/staging`, árvore `522041042f9c24b6f552dc243a6e256fdba60196`): **11 conflitos, todos em Contratos** (`app/api/admin/contratos/painel/route.ts`, `components/admin/ContratoAdmin.tsx`, `components/admin/ListaContratos.tsx`, 3 testes de `components/admin/`, `lib/contratos/services/leituras-tela{,.test}.ts` e `lista-contratos{,.test,.postgres.test}.ts`).
- **Composição:** fora dos 11 arquivos em conflito, a árvore simulada é **igual** à de staging. Os 8 arquivos da #274 entram iguais aos de staging (a #273 trouxe o mesmo conteúdo). Resolvidos os 11 a favor de staging, a composição = árvore de staging de `d8943742`.
- **Candidata:** a §2.6 (`9ea280ae`, 7 conflitos) vira histórico. A candidata segue **não congelada**: a consolidação B-1…B-6 não está aprovada (§11.1).
- **Base de production mudou (rodada 18, R17-F2):** `4ef9adb6` = `00d3019a` + #274, que muda só 8 arquivos (`components/admin/AdminShell.tsx`, `LogoEmpresa.tsx`, `shell.module.css`, 2 PNGs de `public/assets/iafest/` e 3 roteiros `scripts/painel-*-ui.cjs`). Nada em `lib/`, migrations ou schema (VERIFICADO: `git diff --name-only 00d3019a 4ef9adb6`).
  - **Comportamento de schema:** para efeito de código antigo × schema (§4.2, §5, §8.2), `4ef9adb6` se comporta como `00d3019a`; onde essas seções dizem "código `00d3019a`", as provas rodam com `4ef9adb6`.
  - **Artefatos operacionais (histórico; rodada 23: base live `5bdd5ac4`, §2.8):** foram atualizados nesta rodada (E5, ENC, §10, A1, A6). A recuperação de código de primeira linha passava a `dep-dbi6k87lk1mc73feclu0`.
  - **B-14:** a ferramenta de recuperação **não** aceita a base nova; reabertura no **B-23**.

### 2.8 Re-simulação com staging `5d2f710a` contra production `5bdd5ac4` (rodada 23, VERIFICADO, git local, 01/11/2026)

- **Heads (`git fetch` 01/11):** staging `5d2f710a0591ce8a8400e93f983906964836b697` (#293) e production `5bdd5ac47a7f2e8b25892eeadb4e49398e593af1` (#290); merge-base `7a4936699413a3843ba1a8e02b6704cb13f5fafd`; 330 commits exclusivos de staging e 14 de production; `git diff --stat` dá **973 arquivos**.
- **`git merge-tree --write-tree`:** **16 conflitos** = os 11 de Contratos da §2.7 + **5 novos** vindos de #288/#290: `.github/workflows/ci.yml`, `components/convites/ConviteEditor.tsx`, `scripts/production/check-migrations.mjs`, `scripts/production/production.test.mjs`, `scripts/regressao-v1-selecao.cjs`. Resolução a favor de staging, como na §2.7. Nos 5 novos, as linhas de production ausentes em staging são de **representação**: o `ci.yml` de staging roda os mesmos testes (`lib/convites/biblioteca.test.cjs`, `scripts/migration-099.test.cjs`, `scripts/bloco-shell-099.test.cjs`; linhas 78–81) em passos agrupados de outro jeito; `check-migrations.mjs` de staging já declara a 099 (linha 168) e a lista de autorização inclui a 099 (linha 276); `regressao-v1-selecao.cjs` só muda o descartável de `lib/convites/avulsos-099.postgres.test.ts` (089 em production, 098 em staging); `ConviteEditor.tsx`: todas as linhas novas de production estão em staging (conferência por linha, INFERÊNCIA de equivalência). **Rodada 24 (P3 da r23):** resolver os 16 conflitos a favor de staging **não** dá, sozinho, árvore igual a staging: o merge incorpora automaticamente `docs/CONVITES_AVULSOS_PRODUCTION_20261031.md`, exclusivo de production (VERIFICADO: ausente em `origin/staging`, presente em `origin/production`; reproduzido pelo Astra em clone isolado). Destino: **levar o documento a staging antes do congelamento** (PR só de documentação), para que a árvore de `C` o contenha; os gates de igualdade do E0 e do E4 (árvore do merge = árvore de `C`) continuam exigidos e são reconferidos na candidata congelada.
- **O que `5bdd5ac4` muda desde `4ef9adb6` (47 arquivos):** `21f86be8` (#285) só UI (logo do buffet; nenhum arquivo em `lib/`, `app/api/` ou migrations); `733e39ad` (#288) a migration 099, checks/rollback e o aplicador de production da 099 (`scripts/migration-099-*.cjs`, `bloco-shell-099.cjs`), sem mudar o app; `5bdd5ac4` (#290) telas e API de Convites (`app/admin/convites/*`, `app/api/admin/convites/{route,biblioteca,miniatura}`, `lib/convites/*`, `lib/admin/navegacao.ts`, `lib/desenvolvedor/convites-geracoes.ts`, componentes do painel). **Não** toca `lib/assinatura`, `lib/creditos`, `scripts/assinatura-*`, `render.yaml` nem a entrada do cron.
- **Comportamento de schema:** para código antigo × schema (§4.2, §4.5, §5, §8.2), `5bdd5ac4` = `4ef9adb6` + Convites avulsos, que **exige** a 099 (já aplicada). As provas do "código antigo" passam a rodar com `5bdd5ac4` sobre schema até a 088 + 099 (INFERÊNCIA por nomes de arquivo: nenhum arquivo de preços, agenda, festas ou assinatura mudou; a prova fica no B-19/§8.2).
- **Artefatos operacionais (esta rodada):** E0, E5, ENC, §10, A1, A5, A6 e handoff. A recuperação de código de primeira linha passa a `dep-dbj64imtlv9c73cb98jg` (`5bdd5ac4`). Voltar para antes de `5bdd5ac4` tira as telas de Convites com avulsos possivelmente em uso; voltar para antes de `733e39ad` não desfaz a 099 (o schema continua) e só é segunda linha.
- **B-14:** a lista fechada `CODIGOS_ANTIGOS` em staging `5d2f710a` tem só `00d3019a` e `4ef9adb6` (`lib/assinatura/recuperacao-execucao.ts:117-120`; VERIFICADO): com `5bdd5ac4` no ar o CLI de production recusa com `CODIGO_NO_AR_DESCONHECIDO`. A regra da lista (comentário em `recuperacao-execucao.ts:108-116`: o diff desde `00d3019a` não pode tocar `lib/`, `app/api/`, migrations, `scripts/assinatura-*` nem o cron) **não** é satisfeita por `5bdd5ac4` (toca `lib/convites`, `lib/admin`, `lib/desenvolvedor`, `app/api/admin/convites` e a migration 099). A 099 não está entre os `MARCADORES` que o B-14 confere em production (`recuperacao-execucao.ts:79-88`: 089–091, 093–097). → **B-23b** e **D-B23-1**.

### 2.9 Base vigente e composição em 05/11/2026 (rodada 25)

Conferido por `git ls-remote`, objetos locais de `kidmais-manager-b23f-20261105` (sem checkout nem fetch) e Render MCP, somente leitura. Substitui, como estado atual, as referências a `5bdd5ac4`; as seções anteriores ficam como histórico.

| Item | Valor |
| --- | --- |
| `production` e web | `bb65640a1aee9571ddf2eaa992f7aab9a085cf22` (#340), deploy live `dep-dbmb1h142hec73e5toj0` (`service_updated`, 05/11 16:37:51Z). Mesmo commit do `dep-dbm8up6417fc73bn2t3g`. VERIFICADO |
| `staging` | `753e065d1549b3dde4830c369e7e5a99b00f241b`. VERIFICADO. A candidata **não** está congelada |
| Crons de production | Avisos `crn-dbkt25m7bikc73fqhlh0` (`--aplicar`, 09:00 e 21:00 UTC, em `6564e7aa`); reconciliação `crn-dbbjbt0u01pc73e0a3m0` (09:00 UTC, em `7ce0916f`). Serviço e agenda VERIFICADOS; commits LIDOS. A listagem não traz `lastSuccessfulRunAt` para eles, ao contrário dos crons de staging: **DESCONHECIDO** se concluem com sucesso |
| Composição simulada `bb65640a` × `753e065d` | Merge-base `7a493669`; 48 commits só em production; 407 só em staging; 1110 arquivos diferentes; **66 caminhos em conflito** (`evidencias/promocao-production-20261025/merge-tree-simulacao-753e065d-bb65640a.txt`), incluindo `lib/assinatura/cobranca-padrao.ts`, `paywall.ts`, `sincronizacao.ts` e `scripts/production/check-migrations.mjs`. Era 16 em `5d2f710a` × `5bdd5ac4` |
| Schema de production (Felipe, 05/11, Shell) | 089 ausente; 099 e 105 completas; PG 18. 090–097, 100, 102–104 e 106–117: **sem leitura** |
| Migrations na árvore de staging depois da 100 | 102–109, 112, 114, 116, 117, **118** (rodada 35; staging: aplicada 08/11/2026, §4.6). A §4.5 e o B-19 cobriam até a 109: a prova da candidata sem as demais não existe; para a 118, a §4.6 registra o efeito (503 na importação) |
| Serviços no workspace (`list_services`) | 8: web e cron de reconciliação nos dois ambientes; avisos de production; renovação, manutenção de créditos e **worker de atendimento** em staging (`srv-dblbmf6gekts73fubo9g`, com auto-deploy). A frase da §9 "não há worker separado" vale só para production |

A base mudou desde a análise de compatibilidade da §10 e da §7.1. Até o B-19 reavaliar, **não se presume** que `bb65640a` tenha a mesma compatibilidade provada para `5bdd5ac4` com o schema do E3.

## 3. Matriz por módulo / PR

Fonte do mapa PR → arquivos: VERIFICADO (git). Estado de homologação: LIDO (vault/relatórios), salvo indicação. "Candidato" = está na árvore `fb88ff5e` e será levado pela promoção ampla; não significa liberado comercialmente.

| Módulo | PRs | Migrations | Production hoje | Homologação em staging (LIDO) | Classificação proposta |
| --- | --- | --- | --- | --- | --- |
| Exportação em blocos | #207 | — | não | smoke 24/10 PASS (créditos + exportação); ensaio de capacidade em cgroup | **Candidato** |
| Login por IP real / origem / pool | #208, #212, #213, #214 | — | não | G1-A e G1-B aprovados **em staging** (23/10); G2 (pool) **não feito** | **Candidato** (código). `ORIGEM_CLIENTE_BORDA` e `DATABASE_POOL_MAX` de production: **pendentes de G1/G2 próprios** (§6) |
| IA prepara contratação com pacotes próprios (1d) | #210 | — | não | teste 24/10 da agenda OK; IA/assistente **pendente** (conta de teste) | **Candidato, pendente de homologação dirigida** |
| Agenda por unidade, preços por quantidade, capacidade | #211, #215, #218, #229 | 092→093→094 | não | 092–094 aplicadas em staging (#215); teste 24/10 OK; CONFERIR final da trilha #215 **sem registro de PASS localizado** | **Candidato**, depende da trilha de production de 092–094 (inexistente, §4) |
| Agenda com um salão (uma festa por horário) | #234 | 100 | não | mergeada 10:46Z e live em staging 10:58Z **sem a 100**; revisão local delta 4 APROVADO COM RESSALVAS; aplicador 100 inexistente; homologação **não feita** | **Pendente de homologação — bloqueante da promoção ampla da agenda** |
| Salões combinados | #223, #224, #227 | 098 | não | código dormente (modo 094); **098 PAUSADA por Felipe** | Código vai junto com a árvore (dormente); **098 fora do escopo** |
| Documentos por empresa / tela do cliente / importação | #216 (inclui `f2badf52`), #217 (inclui `d40ef460`), #219, #220 | — | não | live staging; `COTACAO_PUBLICA_POR_EMPRESA` ligada em staging; contrato OK | **Candidato** (flag de production DESCONHECIDA, §6) |
| Site público iA.Fest, galeria/recursos | 9 commits sem PR (lista na §2.2), #220 | — | não | "publicado em staging" segundo os próprios commits de doc | **Candidato com decisão explícita**: troca a marca da vitrine pública em production; revisar os 9 commits, que nunca passaram por PR |
| CPF, Fundador, textos, comprovante, arrependimento | #221, #228, #231 | 090, 091, 096, 097 | não | 090/091/096/097 aplicadas em staging (23/10); smokes 097, 096 e CPF PASS; Fundador O1/O3 live staging; `ASSINATURA_PLANOS_ATIVOS` e `ASSINATURA_CPF_ATIVO` **ligadas em staging** | **Candidato (código + schema) com flags comerciais DESLIGADAS** em production. Liberação comercial bloqueada por marcadores da prestadora e renovação Fundador (§6, §7) |
| Créditos de IA | #222 | 095 | não | 095 aplicada em staging; smoke flags off PASS; catálogo demonstrativo **sem aprovação de produção** | **Candidato (schema + código com venda/consumo desligados)** |
| Convites avulsos (galeria, criação avulsa) | #225 | 099 (**antes** do código) | não | 099 aplicada em staging 24/10 23:58Z (APLICADA_POSTCHECK_PASS); smoke autenticado sem escrita | **Candidato**, dependia de aplicador de production da 099 (inexistente até 31/10, §4). **Rodada 21: 099 aplicada em production em 31/10/2026 (E-1 #288) e telas no E-2 #290, fora desta janela** |
| Contratos — tela (fase 1) e lista (fase 2) | #226, #230 (cópias na #232) | — | **sim** (deploy `dep-dbetngivcj2c73e4reeg`, 10:47Z) | live staging; production sem aceite logado registrado | **Já em production**; conferência logada pendente |
| Contratos — data anômala (P3-R1) | #233 | — | não | live staging desde 10:19Z | **Candidato** |
| Contratos — ajustes O-1 a O-3 (filtro/busca preservados, cancelado, aba por contrato) | #235 | — | não | mergeada 11:45Z; deploy de staging em andamento às 11:45Z; homologação **não verificada** | **Candidato, pendente de conferência logada** |
| Aplicador da 100 em staging e CONFERIR 092–094 com o corpo da 100 | #236 | (ferramenta; 100 continua não aplicada) | não | mergeado 12:18Z; execução em staging **não registrada** | **Candidato (ferramenta de staging)**: fecha a parte de staging do B-3; production continua sem aplicador da 100 e da 092–094 |
| Situação do benefício Fundador (Gestão e desenvolvedor) | #237 | — | não | mergeado 12:19Z; homologação **não verificada** | **Candidato, pendente de conferência logada** (só leitura de situação; não implementa a renovação, B-9 continua) |
| Infra de build / render.yaml | #213, #214 | — | não se aplica | `render.yaml` só declara o serviço de staging | **Sem efeito automático em production**; o build de production é configurado no painel (§6) |
| PRs abertas antigas | #168, #144, #128, #80 | — | não | — | **Fora do escopo** (não mergeadas) |

### 3.1 Trabalho local que mudaria a candidata (VERIFICADO por `git status`, sem ler conteúdo além dos nomes)

| Clone | Estado | Efeito se entrasse | Corte proposto |
| --- | --- | --- | --- |
| `kidmais-manager-beneficio-fundador-20261025` | **atualizado na rodada 8:** o commit `99428cf9` entrou em staging pela **#237** (12:19:26Z) | deixa de ser trabalho local: está na referência atual | **Dentro** da referência `54598a92` (ver §3) |
| `kidmais-manager-emails-cobranca-20261019` | 22 sujos: migration **087** (avisos de assinatura), `scripts/assinatura-avisos.cjs`, mudanças em renovação/sincronização | nova migration + novo processo de envio | **Fora**; 087 não está em staging; número 087 fica fora de ordem em relação a 088–100 e exige revisão própria |
| `kidmais-manager-acessos-scrypt-20261022` | 19 sujos sobre `f2cd0fc` (scrypt fora da transação) | muda autenticação/convites/recuperação/cadastro; base antiga, precisa reintegrar sobre a regra de origem da #212 | **Fora** |
| `kidmais-manager-saloes-fase1-20261023` | 42 sujos sobre `b3735a9` | superado pela #223 | **Fora** (não usar) |
| `kidmais-manager-pacotes-erros-20261022` | 6 sujos sobre `0420c91` | desconhecido | **Fora** |
| `kidmais-manager-piloto-20261022` | HEAD `3348f803` não é ancestral de staging; `docs/PILOTO_GRATUITO_20261022.md` e o commit `35a429b7` existem em staging | provável integração por outro commit | **Fora**; conferir só se alguém pedir o piloto |

Nenhum desses trabalhos foi incorporado. A candidata é exclusivamente a árvore remota de staging.

---

## 4. Matriz das migrations 089–100

Fonte: SQL, checks, rollbacks, aplicadores e código da candidata `d29a292a`. Nenhum banco consultado. **Rastreabilidade por linha na §4.4** (leitura direta do autor × leitura delegada × relatório): "VERIFICADO" nesta seção não significa que o autor releu tudo pessoalmente. **Não existe tabela central de migrations:** o estado de cada uma só se prova pelo catálogo (CONFERIR do aplicador) e pelo marcador JSON exclusivo (`wx`) no disco persistente.

Regras comuns: cada SQL abre `BEGIN; SET LOCAL lock_timeout='5s'; statement_timeout='60s'`; aplicadores leem em `BEGIN TRANSACTION READ ONLY` (30 s); modos `plano` (sem conexão), `--conferir-0NN` (só leitura) e `--aplicar-0NN-autorizado --backup <registro>`; códigos 0 ok / 1 recusa antes de conectar / 2 falha / 3 recusaria; privilégios avaliados como `current_user` (o Render entra com `SET role`); **nenhum aplicador executa o down**. Os aplicadores de production existentes fixam `RENDER=true`, `RENDER_SERVICE_ID=srv-dak77m2d0e5s73b8rkkg`, `KIDMAIS_DEPLOY_ENV=production`, `DATABASE_SSL=true`, host privado do banco de production, banco `kidmais_production`, TLS ≥ 1.2, identidade no servidor e disco montado.

### 4.1 Hashes (sha256 do conteúdo LF; blob git)

| Migration | sha256 da migration | blob | Precheck / postcheck / down (blob) |
| --- | --- | --- | --- |
| 089 | `8c7c1f4dc36cc6ef7978572195fd9ff41ce12507730703b51fc5d18198602ba1` | `f5d92eec` | `46fdca2e` / `ea5aee7b` / `c069fae4` — **já idênticos em `origin/production`** |
| 090 | `c2d8a277ec8d4ea31d75506df71c378665520390adece375111b0c46647a5161` | `3d46c427` | `db51c3bd` / `37346a51` / `43ed60dc` |
| 091 | `dd175ec1fb1c8db3154d9c1ec8da4efc75b98d9149bb9c35aa508ba79cf2228c` | `85ef1994` | `fb5c325a` / `172c412c` / `9fcbf5de` |
| 092 | `9fab4b45111d59af352851656f875600336584e7372ba6f65512643266600071` | `dd9741b7` | `0e7a0eac` / `e3f735b3` / integ `374e7900` / `2eacecb6` |
| 093 | `68eb102f9923cc7b3ffcb67871f97c6c74092a9bd7940a3b0482fef36e38446d` | `43ab6e86` | `47c7f667` / `90b1ae72` / integ `99d8b547` / `cc8e8f04` |
| 094 | `2dd526c8e09a0a933b40d8aacc9c36ac89e30b7d76ca796344bbd9d4904e9b93` | `2264829b` | `4447e494` / `afabfdb7` / integ `cfe5c6d5` / `f9fb027a` |
| 095 | `f6e030754225a696721e1d505259513b272e7f0b3fa52cdac9d8f18376cb4f61` | `62a53d5f` | `8a1a78ab` / `04b07663` / `c468b43a` |
| 096 | `08e096dba939a7807e4789f5f1e50eb772b86cb6db7fb41a6d5794db83dccf84` | `a0dc5ca1` | `62148daf` / `aba1340c` / `922c1bf3` |
| 097 | `bc206a5f2932d28d50ee1477a5d12a728df6e61a495838dde94b0e1e38323768` | `d5be4012` | `2ea3f99f` / `a50216be` / `70c23cef` |
| 098 | (PAUSADA — só registro) | `0599ef13` | `d011fdb1` / `80fcc0a5` / retrato `20c1e000` / `05f46425` |
| 099 | `3cbff37dfd4ad5e2272f7f8989e1f5131197c6244c071402075c0e1aa8c12ee5` | `b714fb72` | `262df4fd` / `b7ffc718` / `b7805d13` |
| 100 | `3e0a19fecde436f3549a876c5e73009bf4cffc3d0d51cb52c19d7ed7255d3f39` | `1946801f` | `aabdaf5e` / `a51dd589` / integ `469b1ee6` / `6aab82fb` |

`scripts/production/check-migrations.mjs` da candidata reconhece 089–100 no inventário aprovado e exige autorização explícita (reconhecer ≠ aplicada). Comentários do inventário estão desatualizados ("nunca aplicada fora dele" para 089–094; "NOT VALID" para a 091, cujo SQL valida os CHECKs) — backlog B-10.

### 4.2 Matriz operacional

| Mig. | O que faz | Dependências reais | Locks / dados | Privilégio | Aplicador production | Estado (LIDO) | Código antigo (`00d3019a`) com o schema novo | Candidata sem a migration | Down |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 089 | tabela `assinatura_encerramentos` + guarda/gatilhos | 067/068/074a | só CREATE; FKs curtas | CREATE, REFERENCES | **existe** (`migration-089-production.cjs`, já implantado em `00d3019a`) + `bloco-shell-089` | staging: aplicada (CONFERIR 23/10 `JA_APLICADA_POSTCHECK_PASS`); production: **não aplicada** em 22/10 (#209 "sem 089"); atual DESCONHECIDO | compatível (o código já detecta) | funciona (detecção `to_regclass`) | recusa se houver pedido; DROP sem perda quando vazia |
| 090 | campanha Fundador; altera `assinatura_fundadores` | 074a/075; recusa vaga fora 1–20 | **ACCESS EXCLUSIVE** em `assinatura_fundadores`; CHECK validado; índices não concorrentes; backfill `LEGADO` | dono de `assinatura_fundadores` | **existe** (`migration-090-production.cjs`, só na candidata) | staging: aplicada 23/10 | **QUEBRA a concessão Fundador**: `origin/production:lib/assinatura/ofertas.ts:147` insere sem `origem` → guarda `'090: origem da concessão obrigatória.'` | funciona (`schemaCampanhaInstalado`) | recusa com campanha ou concessão não-LEGADO |
| 091 | documento CPF; troca CHECKs em 5 tabelas; continuidades; **gatilho de DV em INSERT** de `empresa_assinaturas` e `assinatura_fundadores` | 067/068/069/074a; nomes de constraints | **ACCESS EXCLUSIVE** em 5 tabelas de assinatura/cadastro; CHECKs validados (varredura) | dono das 5 tabelas | **existe** | staging: aplicada 23/10 | **condicional (corrigido na rodada 2):** os CHECKs só alargam, mas o gatilho novo recusa INSERT com documento de DV inválido (`migration 091:74-86`). Documento legado com formato aceito e DV inválido, copiado pelo código antigo da assinatura para uma concessão Fundador, passa a ser recusado. Existência desses registros em production: DESCONHECIDA (B-15). **Rodada 10:** a 091 roda no E6, com o código novo (o aplicador de production declara "código primeiro"); este efeito sobre o código antigo só importa num rollback de código depois do E6 | funciona (`CPF_INDISPONIVEL`) | recusa com CPF, `TITULAR_PF` ou continuidade |
| 092 | preço `PONTO`; **redefine `kidmais_047_lacunas_escopo`** | 006/029/047 | **ACCESS EXCLUSIVE** em `precos_pacote`, `fechamento_pacote_snapshots`; CHECKs validados | dono das duas tabelas e da função | **NÃO existe** (só staging) | staging: aplicada (#215) | compatível enquanto não houver linha `PONTO` (INFERÊNCIA) | **gravar preço por quantidade falha** (CHECK); a candidata insere `'PONTO'` sem detectar (`lib/comercial/pacote-precos.ts:353`) | recusa com linha PONTO |
| 093 | agenda por unidade; tabelas novas; colunas em `configuracao_agenda` | 062 | **ACCESS EXCLUSIVE** em `configuracao_agenda`; FKs | dono de `configuracao_agenda` | **NÃO existe** | staging: aplicada (#215) | compatível (defaults neutros) | funciona (detecção) | recusa com configuração/salões; **sem guarda contra a 094 presente** (ordem 100 → 094 → 093) |
| 094 | capacidade/salão da festa; **redefine 3 funções 019/062** | 093, 062 | **ACCESS EXCLUSIVE** em `fechamentos`, `fechamento_revisoes` | dono das tabelas e das 3 funções | **NÃO existe** | staging: aplicada (#215); CONFERIR final sem PASS localizado | **QUEBRA o módulo Festa e o health**: o manifesto `lib/festas/estrutura-019.ts` de production só aceita os conjuntos 019/061/062; após a 094 nenhum conjunto confere → `Migration 019 não validada` → `/api/health` 503 com `FESTA_ENABLED=true` | funciona (detecção); a candidata traz o conjunto 094 | recusa com salão gravado ou festas simultâneas |
| 095 | 11 tabelas de créditos, guarda e 22 gatilhos; **sem seed** | 068, 073/084 | só CREATE | CREATE, REFERENCES | **existe** | staging: aplicada 23/10 (CONFERIR final PASS 24/10) | compatível (tabelas novas) | funciona (motor legado; compra 503) | recusa com qualquer registro |
| 096 | versões de documentos legais + comprovantes | 069/074a | só CREATE; prova md5 com corte | CREATE, REFERENCES | **existe** | staging: aplicada 23/10 | compatível | funciona (sem comprovante) | recusa com versão/comprovante |
| 097 | arrependimentos (protocolo KA-) | 068 | só CREATE | REFERENCES | **existe** | staging: aplicada 23/10 | compatível | funciona (tela aponta canal oficial; rotas 503) | recusa com manifestação |
| 098 | salões combinados; redefine 3 corpos da 094 | 093/094 exatos | ALTER em `agenda_saloes` | dono | só staging | **PAUSADA por Felipe; não aplicada** | — | código dormente (modo 094) | — |
| 099 | convites avulsos: vínculo nulo, CHECK, índice, **redefine 2 funções (073/088)** | 073/088 com corpos exatos | **ACCESS EXCLUSIVE** em `convites`, `convite_ia_autorizacoes` (inclui link público/RSVP durante a transação); CHECK validado; índice não concorrente | dono (aplicador **não confere**) | **existe desde 31/10/2026** (E-1 #288; já usado: 099 aplicada em production, rodada 22); antes, só staging | staging: aplicada 24/10 23:58:51Z (`APLICADA_POSTCHECK_PASS`, 2 convites preservados) | compatível pelas evidências (INSERT/UPDATE antigos preenchem o vínculo completo); **risco**: o gatilho novo exige que `versao_contrato_id` pertença ao contrato da festa em todo UPDATE, e o precheck não procura convites que violem isso | **criar/vincular avulso falha**; não há detecção nem flag | recusa com avulso/autorização de festa nula |
| 100 | `CREATE OR REPLACE kidmais094_conflito_ocupacao`: POR_HORARIO passa a `>= 1` | corpo **exato** da 094 (`b6aac1c0…`); **recusa a 098** | só catálogo da função; sem dados | dono da função (INFERÊNCIA) | **staging: entregue pela #236** (`migration-100-staging.cjs`, `bloco-shell-100.cjs`); **production: ausente** (B-3) | **não aplicada** em ambiente nenhum (aplicação e homologação em staging pendentes) | não se aplica (só existe após 094) | funciona (servidor já recusa capacidade ≠ 1); lacuna só no banco para linhas legadas com capacidade > 1 | restaura o corpo da 094 se o atual for `805cd427…` |

### 4.3 Pontos que a matriz impõe

1. **098 PAUSADA** — nada de RETRATO/CONFERIR/APLICAR. Risco de baseline registrado: o RETRATO de staging de 25/10 deu DIVERGENTE (deriva da agenda: 8 nomes, 2 gatilhos e 3 CHECKs ausentes; LIDO). Staging, portanto, **não serve de referência de schema** para production nas tabelas de agenda; a referência precisa sair das migrations da candidata num PG isolado (§8) e do CONFERIR de production.
2. **(histórico até 31/10/2026; rodada 22: a 099 já foi aplicada em production pelo aplicador do E-1 #288 e não faz parte desta janela)** **099 antes do código:** o aplicador de staging não serve (alvo fixo, `conexao-staging.cjs`, TLS que recusa `DATABASE_SSL_REJECT_UNAUTHORIZED=false`, usado em production; sem `--backup`, sem conferência de dono, códigos só 0/1). Falta o par production no padrão 097. E o artefato implantado até 30/10 (`00d3019a`) — assim como o atual `4ef9adb6`, cujas mudanças em `scripts/` são só os 3 roteiros de UI `scripts/painel-{multi,reauth,troca-sessao}-ui.cjs`, nenhum aplicador (§2.7; rodada 20) — não contém nenhum aplicador 099: rodar a 099 antes do código exige um mecanismo de entrega (§5, D-OP-2).
3. **100 depois da 094** e só sem a 098. **Histórico (até a #236):** não havia aplicador da 100, e o CONFERIR/integridade 092–094 falhava depois dela, porque comparava `kidmais094_conflito_ocupacao` com o corpo da 094 (`b6aac1c0…`) e o corpo novo é `805cd427…`. **Atual (#236, rodada 8):** a #236 entregou, só para staging, `scripts/migration-100-{comum,staging}.cjs`, `scripts/bloco-shell-100.cjs` e a integridade composta (`database/checks/20261025_094_integridade_apos_100.sql`, escolhida pelo `migration-092-094-comum.cjs` quando o corpo da regra de conflito é exatamente `805cd427…`; qualquer outro corpo cai na integridade da 094 e recusa). **Falta para production:** aplicador de production da 100 e o de 092–094 (B-1), que precisam reutilizar essa integridade composta e os hashes atualizados. O `planoEtapas` da 092–094 não mudou: a separação 092/093 × 094 do B-1 continua necessária. Comportamento esperado agora: o CONFERIR aceita os corpos legítimos (`b6aac1c0…` da 094 ou `805cd427…` da 100, este com `PASS_CORPO_100`) e recusa qualquer outro, preservando os demais checks.
4. **092–094 sem aplicador de production:** criar `migration-092-094-production.cjs` no modelo 089-production e acrescentar `production` ao `bloco-shell-092-094.cjs`, com testes; **não** adaptar o de staging por substituição textual (o TLS e a identidade são diferentes).
5. **CI:** os testes `scripts/migration-090/091/096/097.test.cjs` e `bloco-shell-090/091/096/097.test.cjs` **não são chamados** pelo `ci.yml` nem por `check:v1:static`/`production:test` (VERIFICADO por grep). Foram executados localmente pelos implementadores (LIDO); na candidata final precisam rodar (backlog B-6).
6. **Sem prova de restauração:** todos os downs recusam quando há dados; a recuperação de dados depois do uso é restore/PITR ou correção para frente (§10).

### 4.4 Rastreabilidade das afirmações da matriz (rodada 2)

Legenda: **D** = leitura direta do autor nesta sessão; **L** = leitura delegada a revisor somente leitura (relatório não reconferido pelo autor, salvo indicação); **R** = relatório/vault; **Rev** = confirmado também pela revisão independente de 25/10.

| Afirmação | Origem |
| --- | --- |
| Hashes sha256 das migrations (§4.1) | D (095/096/097/099), L (demais) + Rev (11 hashes conferidos) |
| 089 já presente e idêntica em production; aplicador 089 de production | L |
| 090 quebra o INSERT Fundador do código antigo | D (`origin/production:lib/assinatura/ofertas.ts:147`) + Rev |
| 091: CHECKs alargam; gatilho de DV em INSERT | D (`migration 091:74-86`) + Rev (achado do DV) |
| 092: candidata grava `PONTO` sem detecção | D (`lib/comercial/pacote-precos.ts:353`) + Rev |
| 093 compatível nos dois sentidos | L |
| 094 derruba o manifesto Festa/health do código antigo | D (`lib/festas/estrutura-019.ts` nas duas refs; `lib/festas/ambiente.ts:12`) + Rev |
| 095/096/097: só CREATE; detecção na candidata; downs recusam com dados | L |
| 099: aplicador de staging com advisory lock + ACCESS EXCLUSIVE; precheck só checa vínculo nulo | D (`scripts/migration-099-staging.cjs:55-60`, precheck) |
| 099: código antigo compatível; gatilho novo endurece todo UPDATE | L + Rev |
| 100: exige corpo `b6aac1c0…`, recusa 098; CONFERIR 092–094 falha depois dela | L + Rev |
| Núcleo 092–094 executa todas as ausentes numa sequência | D (`scripts/migration-092-094-comum.cjs:145-156, 218-228`) + Rev |
| Privilégios exigidos por migration | L |
| Locks por migration | L (semântica do PostgreSQL marcada como inferência) |
| Estado de aplicação em staging/production | R |

### 4.5 Migrations 102–109 que staging ganhou depois da rodada 16 (rodada 17, 30/10/2026)

**Fonte:**
- **Código:** SQL, checks, rollbacks, aplicadores e código de `d8943742`, num clone LF isolado, com leitura delegada a um revisor somente leitura e os pontos decisivos relidos pelo autor (marcados **D**).
- **Código antigo:** `origin/production` (`4ef9adb6`) lido pelo autor. **Rodada 23:** o live é `5bdd5ac4`; o diff `4ef9adb6..5bdd5ac4` só toca Convites/painel (§2.8), nenhum dos caminhos citados nesta seção; as conclusões valem para `5bdd5ac4` (INFERÊNCIA por nomes de arquivo; prova no B-19).
- **Estado de aplicação:** registros do vault e da memória (**R**). Nenhum banco consultado.
- **101:** não existe na árvore; o número está reservado para o envio do link de contrato, LOCAL (`scripts/production/check-migrations.mjs:169-170`).

| Mig. | sha256 (LF) / blob | O que faz | Exige / recusa | Locks / privilégio | Aplicadores | Estado (R) | Candidata **sem** a migration | Código de production (`5bdd5ac4` desde a rodada 23; leitura original em `4ef9adb6`) **com** a migration | Down |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 102 | `27de259d…` / `5ee10744` | apresentação dos salões | 093; recusa a 098 | ALTER `agenda_saloes` | staging (`migration-102-103-*`); **production: nenhum** | staging: aplicada 27/10 | dormente: 409 `RECURSO_INDISPONIVEL`, parcial 503 (rodada 14) | n/a (código antigo não tem agenda por salão) | recusa com dados |
| 103 | `990e48a0…` / `18741de1` | categoria Serviços (1 linha global) | — | INSERT | staging | staging: aplicada 27/10 | dormente (idem) | compatível | recusa com uso |
| 104 | `9802e07e…` / `6e580d6f` | `fechamento_revisoes.hash_versao`; versão 2 põe o salão no hash da revisão | 094 + corpo exato da função de hash da 016 (`104:19-33`) | ACCESS EXCLUSIVE em `fechamento_revisoes`; re-hash de todas as revisões dentro da transação (`104:35-36,79-83`), custo cresce com as linhas | staging (`migration-104-106-*`); **production: nenhum** | staging: aplicada 28/10 | dormente: `hashVersaoInstalada` (**D** `lib/agenda/salao-festa.ts:401`); o INSERT só usa a coluna se existir (`revisao.repository.ts:97-100`) | **QUEBRA o código de production** (rodada 18, R17-F1): a 104 troca `kidmais_hash_revisao_operacional` (SQL :47), que entra na assinatura estrutural da Festa (`origin/production:lib/festas/estrutura-016.ts:31-32`); `lib/festas/ambiente.ts:11` só aceita a assinatura atual → "Estrutura incompatível", módulo Festa 503 e health 503 com `FESTA_ENABLED` (`app/api/health/route.ts:19`). A candidata aceita as duas assinaturas (`estrutura-016.ts:52-59`). O default 1 preserva o valor do hash das revisões, não a definição da função | recusa com revisão versão 2 |
| 105 | `e1ddedd8…` / `7bf13267` | OAuth do canal MCP (6 tabelas novas) | `usuarios_administrativos`, `empresas`, `memberships` | só CREATE; FKs | staging e **production** (`migration-105-production*.cjs`, #269) | staging: aplicada 27/10 | dormente, com duas formas (rodada 18, R17-F4): o transporte `/api/mcp` responde 503 **antes do banco** com `MCP_ENABLED` off (**D** `lib/integracoes/mcp/config.ts:8,59`); a **gestão administrativa de conexões** (listar/revogar) consulta `mcp_oauth_concessoes` mesmo com o canal desligado (`lib/integracoes/oauth/conexoes.ts:4-8`) e, sem a 105, converte 42P01/42703/42883 em `SchemaMcpAusente` → 503 explícito (**D** `oauth/postgres.ts:34-40`, `app/api/admin/mcp/conexoes/route.ts:22`): detecção **reativa**, depois da tentativa SQL | compatível (tabelas novas) | recusa com concessão/auditoria |
| 106 | `6d012b99…` / `5499a399` | `fechamentos.salao_preferido_id` + gatilhos | 094, **102**, 093 (`106:23-29`) | ACCESS EXCLUSIVE em `fechamentos`; índice não concorrente | staging; **production: nenhum** | staging: aplicada 28/10 | dormente: `preferidoInstalado` (**D** `salao-festa.ts:101`); pedido com preferência → 409 `SALAO_INDISPONIVEL` | compatível (coluna anulável) | recusa com preferência gravada |
| 107 | `01431b70…` / `6d57e916` | repara a deriva do schema da agenda 005 (nada faz em schema canônico) | agenda 005; recusa forma desconhecida | ACCESS EXCLUSIVE em `bloqueios_agenda`, `configuracao_agenda`; CHECKs varrem a tabela | staging (`migration-107-108-*`, #270); **production: nenhum** | staging: não aplicada (**relatado**; ausência **não comprovada**: o PH do B-14 só confere os marcadores neutros 102/104/105/106, `recuperacao-execucao.ts:91-105`; rodada 18, R17-F3) | sem efeito no código (só pré-requisito da 108) | INFERÊNCIA: compatível | só o registrado; recusa com a 108 |
| 108 | `eaeca1d9…` / `35fc5e94` | salões combinados (098 rebaseada) | 093, 094, 100, **102, 104, 106, 107**; **recusa a 098 histórica** | ACCESS EXCLUSIVE em `agenda_saloes`; gatilhos em `contratos`; troca 3 funções | staging; **production: nenhum** | staging: não aplicada (**relatado**; ausência não comprovada, como a 107) | dormente: `estado-combinados` AUSENTE; **ANTIGA (098 presente) e PARCIAL recusam** (**D** `lib/agenda/estado-combinados.ts:12,84`) | **ordem obrigatória:** código novo antes, depois 107, depois 108 (**D** `108:12-13`) | recusa com combinado |
| 109 | `dbc47a65…` / `89a669eb` | renovação SUBSTITUTA (janela de aviso perdida) | 075 íntegra só pelo precheck externo | **ACCESS EXCLUSIVE** em `assinatura_renovacoes`; sem `statement_timeout` próprio | **nenhum na árvore** (o de staging está aprovado LOCAL, sem commit); production: nenhum | staging: **não aplicada** | modo 075: `capacidadeRenovacao` '075' (**D** `lib/assinatura/renovacao-schema.ts:69-71`); substituição desligada, janela perdida vira alerta | **QUEBRA o código de production** (**D** `109:5`; `origin/production:lib/assinatura/renovacao-repositorio.ts:40` tem `ON CONFLICT (contratacao_id)`, que perde o índice inferível) | recusa com SUBSTITUIDA; exige o código compatível |

**Consequências para esta promoção:**
1. **Nenhuma das 102–109 entra nesta janela.** Todas deixam a candidata **dormente** sem elas (detecção por catálogo, flag ou modo 075), e só a 105 tem aplicador de production. O conjunto de migrations da promoção continua 089–097, 099 e 100 (091 condicionada, D-OP-4). Decisões **D-ESC-4…D-ESC-7**.
2. **Ordem futura** (janelas próprias, depois desta promoção):
   - **Salões:** 102/103 → 104 → 106 → 107 → 108. A 106 exige a 102 e a 108 exige 102/104/106/107. A 104 e a 108 só **depois** do código novo em production: a 104 quebra o manifesto Festa do código antigo (rodada 18) e a 108 manda código → 107 → 108. Depois da 104, rollback de código para o antigo exige o down dela (recusa com revisão versão 2).
   - **MCP:** 105, em janela própria, com o aplicador que já existe (`migration-105-production.cjs:3-5`).
   - **Renovação:** 109, só depois do código novo em production e antes do `aplicar` do cron da renovação (E8c), se a D-P5/janela perdida exigir a substituição.
3. **098 em production:**
   - **Por que importa:** a candidata classifica a 098 histórica como ANTIGA e **recusa** os caminhos da agenda que leem o estado dos combinados (`salao-festa.ts:280`, `disponibilidade.repository.ts:383`).
   - **Evidência hoje:** a 098 nunca teve aplicador de production e está PAUSADA (§4.2), mas o B-5 exclui a 098 nominalmente, então o E1 **não prova** a ausência. Ver B-21.
4. **Inventário:** `check-migrations.mjs` reconhece 098–109 como "exige autorização explícita" (não lê estado) e mantém a 098 na lista aprovada, embora a 108 a recuse (B-10 ampliado).
5. **Configuração:** `MCP_ENABLED` precisa estar desligada em production (D-CFG-3); ligar sem a 105 leva a erro de tabela ausente (INFERÊNCIA). Mesmo desligada, a tela de conexões consulta o banco e responde 503 explícito sem a 105 (rodada 18).

### 4.6 Migration 118 (rodada 35, 09/11/2026)

**Fonte:** SQL, checks, núcleo comum e aplicadores no clone `kidmais-manager-aplicador-118-production-20261109` (base staging `30028874`, LF); estado de staging pelos registros do vault (**R**: aplicação de 08/11/2026 e homologação L1+L2 de 09/11/2026, H1–H6 PASS). Nenhum banco de production consultado.

| Campo | 118 |
| --- | --- |
| Arquivo / sha256 (LF) | `database/migrations/20261104_118_importacao_cotas.sql` / `a2414dec0d9e78aa…` |
| O que faz | cota de leitura de documentos da importação de contratos (L2): só **cria** 2 tabelas, 2 índices, 3 funções e 2 gatilhos |
| Exige / recusa | `empresas`; `ia_documentos` com `UNIQUE (id, empresa_id)` (055c); recusa presença parcial dos próprios objetos (precheck e SQL) |
| Locks / privilégio | FKs para `empresas` e `ia_documentos`: SHARE ROW EXCLUSIVE nas duas até o fim da transação. O aplicador espera **no máximo 5 s** para obter as travas (`lock_timeout`); depois de obtidas, escritas em `empresas` e uploads (`ia_documentos`) esperam o **fim da transação da 118**, inclusive as verificações antes do `COMMIT` (preservação, índices e postcheck; `statement_timeout` de 60 s por comando). Papel efetivo: o **dono** das duas tabelas (rodada 36: e a sessão é a credencial do web, §12 B-28) |
| Aplicadores | staging: `migration-118-staging.cjs` (usado em 08/11); **production: `migration-118-production.cjs` + `bloco-shell-118-production.cjs` (B-28, LOCAL, sem commit)** sobre o mesmo núcleo `migration-118-comum.cjs` |
| Estado (R) | staging: aplicada 08/11/2026 (PITR conferido; marcador do registro com hora errada, já anotado no vault); production: **DESCONHECIDO** (o B-5 não lê a 118; `check-migrations.mjs` só a lista como "exige autorização explícita") |
| Candidata **sem** a 118 | com o grupo `CONTRACT_IMPORT` liberado (`AI_CONTRACT_IMPORT_ENABLED` e a lista de empresas): o envio de documento recebe e valida os bytes e responde 503 `COTA_INDISPONIVEL` **antes de gravar o documento e de extrair** (`lib/inteligencia/documentos/upload.ts:129-142`; rodada 36, P3 do parecer r1); a dispensa `IMPORTACAO_COTA_DISPENSADA` só aceita `srv-daif418ae00c73e8k2gg` (staging, `lib/inteligencia/flags.ts:108`); com o grupo desligado, nada muda. Estado em production: **DESCONHECIDO** (lido na E4b, rodada 36) |
| Código de production (`5bdd5ac4`) **com** a 118 | compatível: o código antigo não lê os objetos novos |
| Down | `database/rollback/20261104_118_importacao_cotas_down.sql`: só sem histórico (recusa com qualquer linha de cota); depois do primeiro uso, o rollback operacional é desligar `CONTRACT_IMPORT` (nunca a dispensa); o aplicador nunca roda o down |

**Consequências:**
1. A 118 é **neutra** (§5): pode entrar antes do código novo, com o código antigo rodando, ou na mesma janela. A recomendação (D-ESC-8) é aplicá-la **antes ou junto** do deploy de qualquer árvore que leve a L2 a production, para que a importação nunca responda 503.
2. **Transporte e etapa (rodada 36, P2 do parecer r1):** o aplicador de production só existe numa árvore nova; o bloco atual (`bloco-shell-118-production.cjs`) **só confere** arquivos já implantados, não os transporta. O B-28 depende só de 6 arquivos (aplicador, `migration-118-comum.cjs`, `migration-092-094-comum.cjs` e os 3 SQL), nenhum da L2, e o `PLANO` de production não exige a L2 publicada. Cada opção da D-ESC-8 tem transporte, etapa, estado esperado no B-5 e parada próprios:
   - **(a) janela própria antes (A-118):** artefato **só de ferramentas** sobre o live de production (os 6 arquivos, sem a L2), com PR, revisão e deploy próprios (≈ 10–11 min de indisponibilidade, como D-OP-2 (b)); depois CONFERIR → autorização A-118 → PITR → APLICAR → CONFERIR. Na promoção, a 118 já é **pré-condição aplicada**: o B-5 passa a esperar `118: completa` (os 7 objetos com o postcheck) e continua recusando parcial ou divergente (B-29).
   - **(b) E3 (A4):** depois da 093, com `aplicador-pre`/`aplicador-pos` como as demais; exige um **bloco de transporte novo** no padrão do B-4 (arquivos por sha), que não existe (B-30). B-5 por fase (B-29): `ausente` no E1 e na E2c inicial; `completa` (7 objetos + postcheck) a partir do fim do E3, inclusive na E2c-RECONFERIR do E5b.
   - **(c) E6 (A7):** do artefato `M`, depois da 100 e antes da 091; entre o E5 e a aplicação a importação responde 503 se o grupo estiver liberado. Só vale com o grupo **desligado** na E4b ou com a indisponibilidade aceita por escrito na D-ESC-8. B-5 por fase (B-29): `ausente` no E1, na E2c e na E2c-RECONFERIR do E5b; `completa` depois do E6.
   - **(d) adiar:** a 118 fica fora; a E4b exige o grupo desligado e ele fica desligado em production até a aplicação, em janela futura (A-118).
   - **Parada comum (E4b):** ler o valor efetivo do grupo `CONTRACT_IMPORT` na instância live (só o booleano, como a D-CFG-3). Liberado + 118 não aplicada até o E5 + D-ESC-8 sem indisponibilidade aceita = **parar antes do E5**.
3. **Sem plano confirmado, a cota só mede** (`planoConfirmado` lê `empresa_assinaturas` e `assinatura_contratacoes`): no ramo VAZIO, com cobrança vazia, a 118 não recusa ninguém por cota; só passa a contar leituras.
4. **Prova LOCAL do B-28 (rodada 36):** unidade 8/8 e bloco 12/12 (PITR conferido também na CLI direta e no `executar`, pelo relógio do processo; sessão = credencial do web; 118 presente escrevível pelo papel do web) e PG descartável PASS em **quatro** esquemas: **hoje** (088 + 099 + 105; só 089 ausente e 099/105 completas são lidos, o resto é premissa), **prefixo do E3** (089, 092, 093 + 099 + 105), **pós-r34** (089–097 e 100, na ordem do runbook) e **pós-E6 com a 091 adiada** (D-OP-4 (b)). Recusas sem efeito pela impressão ampliada (ACLs, colunas, gatilhos e funções completos); 118 presente com outro dono ou sem EXECUTE = FALHA na conferência e na aplicação; cota reservada, consumida e lida **pela conexão do web** (credencial → `SET ROLE` dono, não superusuário).

---

## 5. Ordem código × schema × cron

Derivada da matriz (não da numeração):

| Grupo | Migrations | Por quê |
| --- | --- | --- |
| **A — antes do código novo** | **099** (exigência registrada; **já aplicada em production em 31/10/2026, fora da janela — rodada 21**); **092** (a candidata grava `PONTO` sem detectar) | compatíveis com o código antigo |
| **Neutras** (antes ou depois) | 089, 093; **118** (rodada 35, §4.6; etapa conforme a D-ESC-8: A-118 antes, E3/A4, E6/A7 ou adiada, com a parada da E4b, rodada 36) | compatíveis com o código antigo e detectadas pela candidata (a 118: sem ela, a importação com a L2 responde 503) |
| **B — depois do código novo** | **090**, **094** (o código antigo quebra), 095/096/097 (ordem declarada nos SQL: código primeiro) e **091** (rodada 10: o aplicador de production declara "código primeiro" e só existe no artefato novo; **condicionada ao B-15**) | o código antigo não pode estar rodando |
| **C — depois da 094** | **100** | exige o corpo exato da 094 |
| **Cron** | depois de A e B | o cron antigo gera alarmes falsos e fica cego (§7) |

Consequências:

- **Ponto sem volta do código:** depois de 090 ou 094, voltar o web para `00d3019a`/`67e35812` **derruba o health (503) e a concessão Fundador**. A partir daí, rollback de código exige primeiro o down dessas migrations (só possível sem dados novos) ou correção para frente (§10).
- **Entrega dos aplicadores do grupo A:** o artefato live (`5bdd5ac4` desde 31/10, §2.8; antes `4ef9adb6`/`00d3019a`, com os mesmos aplicadores da 089) tem o aplicador da 089 e o da 099 (chegou com o E-1 #288 e já foi usado), mas não o de 092/093. Opções (decisão D-OP-2; na origem, para 092 e 099):
  - **(a) Bloco autossuficiente de transferência** com os arquivos do aplicador conferidos por sha (precedente: backup P1 de 11/10). Sem deploy extra; exige revisão do bloco.
  - **(b) Deploy intermediário** de uma árvore só com ferramentas (mais uma janela de indisponibilidade).
  - **(c) Desvio controlado:** deploy do código com o web em manutenção e 092/093 logo depois, antes de liberar o tráfego (na origem, 092/099; contrariava a exigência "099 antes do deploy"). Precisa de decisão explícita.
- **Rodada 21:** a 099 foi aplicada em 31/10/2026 pelo próprio aplicador de production publicado no E-1 (#288), o que cumpre "099 antes do código" sem o B-4; o B-4 transporta só 092/093 (#293). A recomendação abaixo foi ajustada para isso (rodada 22).
- Recomendação: **(a)** para 092/093 (entrega pelo B-4; a 099 saiu na rodada 21); 089/093 também podem ir antes do código. A 091 **não** (rodada 10, P3-R2-1 da revisão do B-4): o aplicador de production dela declara "código primeiro" e só existe no artefato novo; ela vai para o E6. As de B e C rodam do artefato novo (os aplicadores 090/091/095/096/097 só existem nele).
- **Separação obrigatória 092/093 × 094 (P1 da revisão):** o núcleo atual `scripts/migration-092-094-comum.cjs` (`planoEtapas`, linha 145; laço de execução, linha 223) aplica **todas** as migrations ausentes da trilha numa única execução. Um adaptador de production que reutilize esse núcleo como está levaria a 094 para E3, com o código antigo rodando, e derrubaria o health. B-1 tem de criar duas execuções distintas — uma limitada a 092/093 (E3) e outra só da 094 (E6) — com argumentos, autorizações, marcadores e testes separados, e provar por teste que a execução de E3 jamais alcança a 094 (inclusive quando 092/093 já estão completas).
- No banco de production a lacuna da 100 é praticamente nula (INFERÊNCIA): a 093 cria `capacidade` com default 1 e a candidata recusa capacidade ≠ 1; ainda assim a 100 alinha o banco à decisão "uma festa por horário" e deve entrar na mesma janela.

---

## 6. Configuração e ativação

**Limite de evidência:** o Render MCP desta sessão não lê variáveis de ambiente. O estado das envs de production é **DESCONHECIDO** em todas as linhas; "registro" é LIDO no vault. Padrões e efeitos vêm do código da candidata (VERIFICADO em `lib/creditos/config.ts`, `lib/http/origem-cliente.ts`, `lib/db/postgres.ts`; demais por leitura delegada).

Regra do plano: **o deploy da candidata não muda env.** Toda mudança de env é etapa própria, com autorização própria; no Render ela pode disparar deploy mesmo com auto-deploy OFF.

| Variável | Padrão na candidata | Registro (LIDO) | Valor pretendido | Pré-requisito para mudar | Efeito do deploy sem mudar env |
| --- | --- | --- | --- | --- | --- |
| `ORIGEM_CLIENTE_BORDA` | ausente ⇒ origem `null` (só `render-cloudflare-sobrescreve` com `RENDER=true` aceita o IP) | ligada em staging após G1-A/G1-B | **não definir** | G1 próprio de production aprovado | **Muda comportamento:** hoje production usa o último XFF; sem a env a candidata roda o login sem limite por origem (só limites por fluxo). Decisão D-CFG-1 |
| `DATABASE_POOL_MAX` | **30** (teto 40); era 10 | staging 20; G2 não feito | **conferir por nome e, se ausente, fixar explicitamente o valor vigente (10) antes do deploy** — etapa E4b do runbook | G2 de production; limite de conexões do banco | Se ausente e sem E4b, o pool triplica (10 → 30) no deploy. Decisão D-CFG-2 |
| `DATABASE_CONNECTION_TIMEOUT_MS` | 10000 (era 5000) | staging 10000 | manter o vigente | — | baixo risco |
| `ASSINATURA_CAMPANHA_FUNDADOR_ATIVA` | desligada (só `true` liga) | — | **desligada** | renovação (§7.2), marcadores (§6.1), decisão comercial | nenhum sem campanha 090 ativada (vale a regra LEGADO de 20 vagas) |
| `ASSINATURA_CPF_ATIVO` | desligada | ligada em staging | **desligada** | 091, marcadores, decisão | nenhum |
| `ASSINATURA_CONTINUIDADE_ATIVA` | desligada | — | **desligada** | 091, decisão | nenhum |
| `ASSINATURA_COMPROVANTE_EMAIL` | desligada | — | **desligada** | 096 + e-mail V6 em production | nenhum (comprovante na tela continua) |
| `ASSINATURA_PLANOS_ATIVOS`, `ASSINATURA_ESTORNO_ATIVO` | já existem (`novosPlanosLigados` exige `true` + Asaas pareado) | planos ligada em staging | **manter o vigente** (DESCONHECIDO) | — | conferir por nome antes. **Com `ASSINATURA_PLANOS_ATIVOS=true` e sem campanha 090 ativada, a candidata continua concedendo vagas Fundador LEGADO** (`lib/assinatura/ofertas.ts:108-114`, INSERT `origem = LEGADO` em `:171`), com qualquer valor de `ASSINATURA_CAMPANHA_FUNDADOR_ATIVA` — igual ao código atual de production |
| `CREDITOS_*_ATIVO/ATIVA` (catálogo, compra, consumo Convites/Wall-e, estorno) | desligadas | desligadas em staging | **desligadas** | catálogo aprovado para production; decisão | nenhum. Catálogo vigente = `CATALOGO_DEMO` `PROPOSTA-20261022-DEMO`, `aprovacao: null`: recusado em production mesmo com a flag |
| `CREDITOS_CATALOGO_APROVADO` | ausente ⇒ venda recusada | — | **não definir** | catálogo aprovado | nenhum |
| `CREDITOS_ASAAS_CONTA` | `padrao` | — | não definir | — | valor inválido desliga créditos no webhook/cron |
| `KIDMAIS_DEPLOY_ENV` | ausente com `RENDER=true` ⇒ tratado como production | — | confirmar por nome que vale `production` | — | comportamento seguro se ausente |
| `COTACAO_PUBLICA_POR_EMPRESA`, `MARKETING_SITES_PUBLICOS` | já existem | cotação ligada em staging | manter | decisão | nenhum |
| `SITE_*` | sem env ⇒ "a definir" | `SITE_ATENDIMENTO_EMAIL` aplicada em production 20/10 | manter | novo CNPJ | assunto passa a citar iA.Fest |
| `FESTA_ENABLED` | — | production `true` (health festa ready) | manter | — | liga a validação do manifesto no health (ordem da 094) |
| Convites avulsos | **sem flag, sem detecção** | — | — | 099 antes | telas novas aparecem no deploy |
| `KIDMAIS_RECONCILIAR_MODO` / `..._SCHEMA_VALIDADO` (cron) | `aguardando`/`conferir`; trava `074-075` | definição `infra/` nasce `aguardando` | **não mudar** | §7 | modo vigente DESCONHECIDO |
| `KIDMAIS_VIGIA_MODO` | `aguardando` | serviço vigia **não existe** no Render (VERIFICADO) | não criar | decisão própria | nenhum |
| `render.yaml` | só o web de staging | — | — | — | merge em production não muda o serviço; build de production é o do painel |

### 6.1 Textos legais com marcadores — achado de exposição

`lib/cadastro/documentos-legais.ts` da candidata tem **33 marcadores distintos no arquivo-fonte**; a revisão independente contou **32 nos documentos renderizados** (um marcador do fonte não aparece no texto publicado). Production: 0. Tipos: prestadora (`[RAZÃO SOCIAL DO NOVO CNPJ]`, `[CNPJ]`, `[ENDEREÇO]`), `[DECISÃO PENDENTE…]`, cerca de 13 `[CONTROLE AINDA NÃO IMPLEMENTADO…]` (inclui o aviso de renovação Fundador e o e-mail do comprovante), cerca de 13 `[EVIDÊNCIA PENDENTE…]` e `[AVALIAÇÃO JURÍDICA PENDENTE…]`. As rotas `/termos`, `/privacidade`, `/acordo-de-tratamento` (nova) e `/documentos/[documento]/[versao]` **não têm flag**: o deploy publica as minutas com os marcadores destacados no domínio de production. A marca pública muda para iA.Fest, também sem flag. Decisão D-COM-1.

---

## 7. Cron/reconciliador de production e renovação Fundador

### 7.1 Compatibilidade durante a transição

- O cron de production roda o artefato `7ce0916f` (VERIFICADO). `scripts/assinatura-cron.cjs` em production aceita só `aguardando` (sai sem conectar) ou `conferir` (simulação `BEGIN … ROLLBACK`, sem `--aplicar`, mutações no Asaas proibidas): **não cobra, não renova, não grava**. A cobrança recorrente é do Asaas.
- Modo vigente DESCONHECIDO (env não legível). Última execução bem-sucedida: 2026-10-25T09:01:01Z.
- A branch `production` já tem reconciliador mais novo que `7ce0916f`. Qualquer "Manual Build" do cron hoje já mudaria o comportamento: o Render implanta o último commit da branch.
- O cron novo exige de forma dura só a 068 e a trava `074-075`; 089/090/091/095/096/097 são detectadas por tabela (migration parcial quebraria a consulta).

Riscos do cron **antigo** depois do web novo e das migrations, se o modo for `conferir` (INFERÊNCIA do código):

1. alarme falso por devolução (089/097): sem filtro de cobranças devolvidas → `MUDOU_ENCERRADA_PARA_ATIVA`, saída 2;
2. alarme falso por créditos (095): referência `km:<amb>:creditos:<uuid>` → cast `::uuid` falha; só ocorre com evento de créditos pendente (não esperado com créditos desligados);
3. cegueira: não vê arrependimento 097 vencido, devolução vencida nem `RENOVACAO_NAO_REMOVIDA` (remoção manual no Asaas);
4. Fundador com oferta vencida (D3) "confirmado" na simulação sem sinal;
5. não verificado: gatilhos 089–097 recusando UPDATEs do código antigo na simulação.

Recomendação: **atualizar o cron de production em etapa própria (E8), depois do web novo e das migrations**, mantendo o modo vigente, confirmando antes por nome qual é. Não criar o vigia nem mudar agenda/modo. Lacuna: o "Manual Build" implanta o *latest*; a etapa confirma o head de `production` imediatamente antes e o commit real do deploy.

### 7.2 Renovação Fundador — achado CONFIRMADO

- **Histórico — código de production `00d3019a` e candidata anterior ao B-9 (até `54598a92`); rodada 15:** `processarRenovacao` (`lib/assinatura/renovacao-fundador.ts`) **não é chamada por rota, cron ou rotina**. Chamadores: `scripts/assinatura-renovar.cjs` (sandbox), `scripts/assinatura-renovar-restrito.cjs` (recusa produção) e homologação. O texto legal marca o aviso como "existe só como script manual".
- A assinatura nasce no Asaas com o valor com desconto; só `processarRenovacao` troca o valor.
- No fim do benefício (12 meses após a confirmação) (INFERÊNCIA): sem aviso de 30 dias; o Asaas segue cobrando o desconto; para vencimento ≥ `beneficio_fim`, `pagamentoDaOferta` espera o valor regular → `PAGAMENTO_OFERTA_DIVERGENTE` → evento FALHOU, período não avança, conferência alarma; correção manual.
- **Impacto (corrigido na rodada 2):** a justificativa da rodada 1 ("com flags desligadas não há venda Fundador nova") estava errada. A campanha desligada **não** impede concessões: sem campanha 090 ativada, `situacaoFundador` cai no ramo LEGADO e a reserva insere `origem = LEGADO` enquanto houver vaga das 20 (`ofertas.ts:108-114`, `:171`). Quem impede novas concessões é `ASSINATURA_PLANOS_ATIVOS` diferente de `true` (fecha a contratação inteira) — estado em production DESCONHECIDO. O mesmo vale para o código atual de production: **a lacuna de renovação já existe hoje em production**, independentemente desta promoção.
- **Consequência (corrigida na rodada 3; descreve o código pré-B-9, rodada 15):** a promoção técnica pode seguir separada da campanha 090, mas o prazo de B-9 **não é** `beneficio_fim`. O código pré-B-9 só envia o aviso **num único dia**: `limiteAviso = diasAntes(primeiraDataRegular)` (30 dias, `lib/assinatura/renovacao-fundador.ts:42` e `:128-131`); antes dele responde `AGUARDANDO_AVISO`, depois dele `JANELA_AVISO_PERDIDA` e vai para revisão. Exemplo da revisão: benefício terminando em 09/10/2027 e primeira execução em 08/10/2027 → janela perdida; o limite era 09/09/2027. Portanto:
  - B-5 fornece, por leitura autorizada e sem dados pessoais, a **menor `primeiraDataRegular`** entre as concessões confirmadas de production (equivalente à menor data de cobrança regular) e a quantidade de concessões cuja janela de aviso **já passou**;
  - B-9 precisa estar implantado e **executando de hora em hora** (D-B9-2; rodada 14: substitui o "diariamente" anterior) antes de `menor primeiraDataRegular − 47 dias` (D-COM-5, rodada 14: a janela de aviso abre em −33, D-B9-5, e a margem de 14 dias conta dessa abertura), e a primeira execução real precisa ser conferida;
  - **Candidata atual (staging `9ea280ae`, com o B-9; rodada 15):** o aviso sai numa janela de vários dias, de −33 a −30 (D-B9-5; a meia-noite do −30 continua sendo o limite real, pela guarda da 075), e o modo agendado (`modoAgendado`) devolve `ALERTA_<motivo>` sem gravar `REVISAO` nem suspender a geração no provedor (D-B9-3); os alertas fazem a execução sair com código 2 (D-B9-2).
  - **Prazo (rodada 15):** a condição de prazo da §1.1 do plano do B-9 (`−30 −14`, isto é −44; sha `3c36f446…`) está **substituída pela D-COM-5: vale −47**.
  - **Estado do B-9 (rodada 14):** implementado e mergeado em staging (#240, `4026b15a`; #242, `2923920e`, exceção TLS da entrada). Entrada `scripts/assinatura-renovacao-cron.cjs` num **cron próprio por ambiente** (D-B9-1), modos `aguardando`/`simular`/`aplicar`; em production, `aplicar` só a partir de `KIDMAIS_RENOVACAO_PRODUCAO_DESDE=<AAAA-MM-DD>` (antes disso, ou sem a variável, `simular`). Em production entra pela etapa E8c (abaixo), depois da promoção.
  - janelas já perdidas (se B-5 achar alguma) têm tratamento explícito decidido por Felipe antes de B-9 entrar em production (contato manual e decisão comercial de manter o desconto ou cobrar o regular com novo aviso), sem alteração silenciosa de assinatura.
  - Decisão D-COM-4: assumir a continuidade LEGADO com esse prazo, ou fechar novas concessões até B-9. Ativar a campanha 090 continua bloqueado até B-9.
- A visibilidade do benefício entrou em staging pela **#237** (12:19:26Z, inclui `99428cf9`) e faz parte da referência atual `54598a92`; não está em production e não resolve a renovação (B-9 continua).

---

## 8. Plano de validação da candidata composta

Nada abaixo foi executado nesta etapa. Cada item com banco precisa de autorização própria e alvo isolado declarado.

### 8.1 Sem banco (local, permitido pela política após congelar a candidata)

1. CI do SHA final: run do workflow `CI` com conclusão `success` no **SHA exato** (check runs, não status combinado). A branch `production` não roda CI no push: vincular à árvore candidata e ao head da PR `staging → production`.
2. Num clone LF próprio com `npm ci`: todos os passos do `ci.yml` com código de saída de cada um, **mais** os testes que o CI não chama: `scripts/migration-090.test.cjs`, `-091`, `-096`, `-097` e `scripts/bloco-shell-090/091/096/097.test.cjs`, e os testes novos dos aplicadores de production 092–094/099/100 (backlog).
3. `npx tsc --noEmit`, ESLint, `npm run check:v1:static` (termina com `next build`) e `npm run production:test` (inventário até a 100).
4. Perfil de env tipo Render production (`NODE_ENV=production`, `RENDER=true`, `KIDMAIS_DEPLOY_ENV=production`, sem segredos reais) nos testes do build, como no incidente #180.
5. Conferência da árvore: a árvore do merge simulado (`git merge-tree` da **candidata congelada**, resolvendo **todos** os conflitos que a simulação listar a favor de staging — hoje 16 em `5d2f710a` × `5bdd5ac4`, §2.8; eram 11 em `d8943742` × `4ef9adb6`, §2.7, e 7 em `05a9df63` e 5 em `d29a292a`) deve ser igual à da candidata.

### 8.2 PostgreSQL isolado (a autorizar depois; cluster descartável por tarefa, porta própria)

1. **Cadeia de production:** schema reproduzido até a 088 (sem 087, que não existe no repo) **+ 099 (rodada 21: aplicada em production em 31/10, antes das demais)** → aplicar na ordem do runbook (089, 092, 093 → código → 090, 094, 095, 096, 097, 100, 091), rodando CONFERIR e postcheck de cada aplicador de production com alvo simulado. Provar: o CONFERIR 092–094 com a integridade composta reconhece exatamente `805cd427…` após a 100 e falha em qualquer outro corpo.
2. **Schemas intermediários com o código certo:** código `00d3019a` contra 088+grupo A (deve funcionar); candidata contra 088+grupo A (funciona, com recusa esperada só onde depende de B); candidata contra o schema final. Controle negativo: código `00d3019a` contra schema com 090/094 deve reproduzir a quebra (manifesto Festa, concessão Fundador), provando o ponto sem volta.
3. **Separação 092/093 × 094 (B-1):** com 092–094 ausentes, a execução de E3 aplica só 092/093 e o CONFERIR mostra a 094 ausente; com 092/093 completas, a execução de E3 não faz nada além de conferir; só a execução de E6 aplica a 094.
4. **091 com documento legado de DV inválido (B-15):** a **candidata** (caminho normal, a 091 roda no E6) e, para o cenário de rollback de código depois do E6, o código `00d3019a`, tentando concessão Fundador com esse documento depois da 091 → medir a recusa; definir o tratamento operacional.
5. **(histórico; rodada 21: a 099 já foi aplicada em production em 31/10 pelo aplicador B-2)** **099 com dados antigos:** convite cujo `versao_contrato_id` não pertence ao contrato da festa → medir o efeito do gatilho novo; acrescentar ao precheck de production (backlog B-2).
6. Downs: cada down na ordem inversa com tabelas vazias (sucesso) e com dados (recusa), incluindo 100 → 094 → 093.
7. **091 adiada (rodada 11):** (a) candidata contra o schema final **sem** a 091, com flags comerciais desligadas — as mesmas suítes do item 8, sem regressão; (b) aplicação posterior da 091 (CONFERIR → APLICAR → CONFERIR pelo aplicador de production com alvo simulado) sobre o schema final com dados gravados pela candidata nesse estado, e o down dela em seguida (sucesso sem dados de CPF; recusa com eles).
8. Suítes de domínio: isolamento por empresa, login/pool (pool pequeno real; scrypt fora da transação não está na candidata), agenda/preços/cotação/fechamento (POR_HORARIO com a 100, hold/remarcação — ressalva P3 da revisão delta 4), IA 1d com pacotes `P_`, Contratos (lista com data anômala), exportação em blocos, CPF/Fundador/097/096 com flags off e on, Convites avulsos (criar, vincular, consentimento) e créditos com flags off.

### 8.3 Staging (antes de production; escrita só com autorização)

1. Aplicador da 100 de staging e integridade composta já mergeados (#236) → aplicar a 100 em staging (autorização própria) → CONFERIR 092–094 com `PASS_CORPO_100` → homologar "uma festa por horário" (Felipe logado).
2. Conferência logada do que foi mergeado sem homologação dirigida: #210 (IA 1d), #229, #233, #234, **#235 (Contratos O-1 a O-3: filtro e busca preservados na lista, contrato cancelado, aba por contrato)**, **#237 (situação do benefício Fundador na Gestão e no desenvolvedor)**, site iA.Fest.
3. G2 do pool com uso real (CPU/conexões do banco) — insumo para production.

### 8.4 Production (sem dados de negócio criados)

**Leitura estrita (sem nenhuma escrita):**

- `GET /api/health` antes e depois de cada etapa (database/festa/otp `ready`).
- Logs sanitizados da janela (erros de inicialização, `Migration 019 não validada`, 5xx).
- Autenticação negativa **somente leitura**: rotas administrativas sem sessão → 401. **Removido na rodada 2:** o login com credencial inválida não é somente leitura — antes de conferir a senha, `loginAdmin` grava/atualiza `limites_autenticacao` e, na recusa, registra `ADMIN_LOGIN_RECUSADO` (`lib/autenticacao/service.ts:167-193`); repetições podem bloquear o identificador. Se for desejado, vira operação de escrita com autorização própria, identificador controlado e uma única tentativa.

**Navegação autenticada — NÃO é somente leitura (corrigido nas rodadas 3 e 4):** toda requisição administrativa autenticada, inclusive GET/HEAD, executa `UPDATE sessoes_administrativas SET ultima_atividade_em=…` (`lib/http/admin-crm-api.ts:44`). O login bem-sucedido também grava: reserva/atualização de `limites_autenticacao` antes da senha, limpeza do limite do identificador, criação da sessão, revogação da sessão anterior quando houver, e auditoria `ADMIN_LOGIN`/`ADMIN_REAUTENTICACAO` (`lib/autenticacao/service.ts:167-176` e `:202-209`). Encerrar a sessão não desfaz esses registros. **No navegador (rodada 5):** o GET inicial de autenticação grava o cookie CSRF quando não há sessão válida (`app/api/admin/autenticacao/route.ts:70-73`), e o login substitui os cookies de sessão e CSRF (`:109-110`). **Logout** revoga a sessão e grava auditoria `ADMIN_LOGOUT` (`lib/autenticacao/service.ts:228-232`). **Seleção de empresa**, se a conta exigir: POST que revoga a sessão atual, cria outra com novo CSRF e grava `ADMIN_EMPRESA_SELECIONADA` (`lib/autenticacao/empresa-ativa.ts:17-23`) — incluída na A7b somente para a empresa da própria conta de Felipe, sem trocar para outra empresa. É navegação funcional **sem mutações de negócio**, com escritas técnicas de sessão reconhecidas, que exige autorização própria (A7b) e é feita por Felipe com a própria conta:

- Dashboard, Festas, Agenda (visualizar), Contratos (lista e tela), Configurações, Assinatura (sem contratar), Convites (galeria, sem criar), páginas legais.
- Proibido em production: criar festa, contrato, convite, pagamento, contratação, crédito ou qualquer smoke de escrita.

---

## 9. Runbook proposto (artefato de revisão — NÃO executar)

Alvos fixos: web `srv-dak77m2d0e5s73b8rkkg` (`kidmais-manager-production`, `manager.kidmaisfestas.com`), cron `crn-dbbjbt0u01pc73e0a3m0`, workspace `tea-daidbj95efls73d2bcf0`, branch `production`. Candidata `C` = SHA a congelar (§11). Cada etapa: **autorização própria** com alvo + SHA + ação; revalidação por leitura imediatamente antes (heads, árvore, deploys em curso, auto-deploy OFF, manutenção). Comandos de banco só pelos aplicadores revisados, colados no Shell do web de production; nenhuma credencial em texto.

**Escritores e janela.** Instância única com disco: todo deploy tem indisponibilidade (≈ 10–11 min no deploy de 25/10, 10:36→10:47Z). Não há zero downtime nem rollback sem perda. Escritores: (1) web — UI, site/cotação/RSVP públicos, webhooks (Asaas, Meta/WhatsApp, Gupshup) e filas processadas no próprio web (Convites/IA, Marketing); (2) cron de production às 09:00 UTC (simulação, abre transações); (3) Shell humano. Não há worker separado em production (VERIFICADO em `list_services`, 05/11; staging tem o worker de atendimento, §2.9). **Rodada 25:** há também o cron de avisos de production, às 09:00 e 21:00 UTC (§2.9), que a barreira do B-16 precisa cobrir; a janela evita também 20:30–21:30 UTC. Proposta: janela fora de 08:30–09:30 UTC, em horário de baixo uso, com **maintenance mode do Render** durante E3–E7 (autorização própria, D-OP-1).

**Pré-condições da janela (rodada 2, bloqueantes):**

- **Ramo G-VAZIO (rodada 25):** o item seguinte vale só no ramo COM-DADOS. No ramo VAZIO, B-11b, barreira comercial e G-VAZIO P3 são a pré-condição, conforme a §9.2.
- **B-11 + B-14 resolvidos antes de E3.** O cron de production **não persiste** a reconciliação: tanto `7ce0916f` quanto a candidata recusam `--aplicar` em production e cada item termina em `ROLLBACK` (`scripts/assinatura-reconciliar.cjs:214`). "Conciliar pelo cron depois" não corrige nada. Um pagamento cujo webhook se perca na janela, ou cujo registro se perca num restore, precisa de um **procedimento persistente autorizado** (B-14): reentrega/reprocessamento dos eventos do Asaas, idempotência comprovada, conferência no Asaas e critério de encerramento. Sem B-14, não há janela; encurtar a manutenção não substitui a recuperação.
- **Barreira de escritores (B-16; corrigida na rodada 3; desenho rev. 4.1 APROVADO pelo Astra em 31/10/2026 e implementado LOCAL, `ambientes-locais/b16-20261031/PLANO-B16-BARREIRA-ESCRITORES.md`):** a garantia é a **barreira operacional validada**: manutenção, crons suspensos, chamadores conhecidos bloqueados por classe de destino (privado, loopback ou desconhecido bloqueia) e término comprovado dos processos antigos. `scripts/barreira-drenagem.cjs` é **detector complementar**, com lacunas declaradas, e afirma "nada publicado entre leituras encadeadas", não "nada escrito". O inventário de iniciadores do web (`scripts/barreira-escritores-inventario.cjs` + `.json`; ocorrência nova sem classificação reprova o CI) não achou, em `21f86be8` nem em `c37eab3b`, escritor que comece sem HTTP de entrada. Três chamadores seguem **desconhecidos e bloqueiam** até o E1-B16: o worker de marketing (só loopback, contorna a manutenção), o do atendimento e o chamador da retenção. O E1-B16 traz a lista de processos da instância, as contagens por caminho, o nome efetivo, `track_*`, `max_prepared_transactions` e a declaração de Felipe. Itens em processamento nas filas **não** são resíduo: a recuperação de cada módulo os resolve antes da janela (E2b-LIMPAR) e, dentro dela, qualquer um bloqueia. Drenagem natural que não termina em 2 min → parar. Em cada migration: `aplicador-pre` (RECHECAR encadeado) e `aplicador-pos` com a regra (a) limitada ao DML (catálogo e reescrita como lacuna listada). **Cada cadeia termina num `FECHAR`**: a do E3 no fim do E3 (antes do E4) e a do E5b depois da última migration do E6. Qualquer código ≠ 0 **bloqueia a cadeia** (nenhum gate posterior é aceito nela) e a janela para. Entre o `FECHAR` da cadeia do E3 e a `drenagem` da cadeia do E5b **não há intervalo medido** (lacuna declarada: merge e deploy, sem migration). L é heurística medida: no local, ≈ 10 s com sessão ociosa aberta no PG 18; em staging, no ensaio A-B16-S. **Sem o ensaio A-B16-S e o E1-B16, a janela segue bloqueada.**
- **Health durante a manutenção:** confirmar antes (B-11) se o health check do deploy do Render atravessa o maintenance mode. A alternativa "E5 sem manutenção" só vale se B-11 provar que é necessária, e então o **checkpoint E5→E6** passa a ser obrigatório: religar a manutenção, reaplicar a pausa dos consumidores internos (B-16), conferir a drenagem e só depois começar a E6. Se a barreira não puder ser restabelecida e comprovada, a E6 não começa (parada segura no fim de E5, com código novo e schema do grupo A). **Rodada 25:** no ramo VAZIO, E5 sem manutenção é proibido, salvo pela condição da §9.2.4.
- **Orçamento total da janela (corrigido na rodada 4):** 120 min do início de E3 ao fim de E7: E3 ≤ 20, E4/E4b ≤ 10, E5 ≤ 20, E5b ≤ 10, E6 ≤ 35, E7 ≤ 25 (soma = 120; rodada 10: os 5 min da 091 passaram do E3 para o E6). Rodada 21: com a 099 fora do E3, o E3 tem duas execuções (089 e 092/093) e **mantém o teto de 20 min** (folga não redistribuída; a soma, o checkpoint do E5b e os demais tetos não mudam). A pausa dos consumidores internos (E2b) e a colagem do B-4 (E2c, rodada 11) acontecem **antes** do relógio da janela e só abrem E3 quando conferidas. A E2d (B-16) tem teto próprio de 13 min (calculado 10 + 3·L); cada `RECHECAR` e cada `FECHAR` (o do fim do E3, dentro do orçamento do E3, e o do fim do E6) têm teto de 3 min. A D-B16-4 decide se a E2d entra no relógio e registra também a **indisponibilidade total**, de `T0` até a manutenção OFF. Em E5b, antes de autorizar E6, conferir o **tempo restante**: se faltarem menos de 60 min (E6 + E7), não iniciar E6 e encerrar pela parada segura do fim de E5. Estouro em qualquer etapa → parar no checkpoint seguro mais próximo (fim de E3, ou fim de E5 sem E6) e seguir o **ENC (§9.1)**.

| Etapa | Ação | Pré-condições | Checkpoint de sucesso | Parar se | Limite | Recuperação após a etapa |
| --- | --- | --- | --- | --- | --- | --- |
| **E0** Preparação (sem tocar production) | Backlog B-1…B-6, B-10, B-11b, B-12, B-15 (reescopo da §9.2.7), B-16, **B-25, B-26 e B-27** implementado/resolvido (rodada 25: no ramo VAZIO, B-9, B-11a, B-14 e B-23* saem pela §9.2.7; a E0 não lê production, e o primeiro G-VAZIO é o P1 da E1), revisado e mergeado em staging (com deploy de staging das ferramentas, autorização própria); **B-12 com restauração provada**; **B-17 com acesso de validação sob contenção comprovado**; **B-19 PASS na candidata final e B-22 provado (tentativa de deploy concorrente recusada); B-23 só no ramo COM-DADOS (rodada 25); L2 e pré-condições C3 ensaiadas em staging ou PG descartável, e contingência da §9.2.5 demonstrada (§9.2.4; a aquisição de C2 e a leitura de L1 ficam para a preparação da E1)**; 100 homologada em staging; G1/G2 decididos; candidata `C` congelada; PR `staging → production` aberta com **todos** os conflitos da simulação da candidata congelada resolvidos a favor de staging (hoje 66 em `753e065d` × `bb65640a`, §2.9; eram 16 em `5d2f710a` × `5bdd5ac4`, §2.8) | revisão independente APROVADO | CI `success` no head; árvore do merge = árvore de `C` | qualquer divergência de árvore; B-12, B-25 ou B-26 sem conclusão | — | nada a reverter |
| **E1** Inventário somente leitura do banco de production | **Antes do P1: aquisição dos controles C2 e leitura de L1 (rodada 26, §9.2.4). G-VAZIO P1 depois do B-5 (§9.2.3; A-VZ-1).** CONFERIR do aplicador 089 (artefato atual) **primeiro** — a saída dele registra `papel_trocado` e é a evidência que vincula a previsão do B-5 (rodada 14) — e conferências somente leitura entregues por bloco autossuficiente para **089–097, 099 e 100 (098 excluída nominalmente)**, **mais a classificação do estado dos combinados (B-21, rodada 18), pelo mesmo critério de `lib/agenda/estado-combinados.ts`: esperado AUSENTE; ANTIGA ou PARCIAL = parar; NOVA = parar e reconciliar o escopo, nunca passar em silêncio; a saída fica guardada nas evidências e vinculada a `C`** (B-5 ampliado, §9.2.7, `scripts/bloco-shell-conferencia-b5-producao.cjs`, alinhado em 09/11 ao B-5 r9: **11 partes** e depois **um só** bloco de ramo, `CONFERIR-B5-COM-CONTA` ou `CONFERIR-B5-SEM-CONTA`, o confirmado pelo registro separado do provedor da §9.2.2, **nunca os dois**; `export KIDMAIS_B5_PAPEL_TROCADO_ESPERADO=sim` **só** se o CONFERIR da 089 desta mesma sessão mostrou `papel_trocado: true`, com as duas saídas guardadas lado a lado nas evidências; **o B-5 não lê o Asaas** — sem `ASAAS_*`, sem `fetch`, sem GET; a conferência do provedor é separada e fica com Felipe; substitui a leitura por GET da decisão de 26/10), as contagens de B-15 (DV legado) e a menor `primeiraDataRegular` das concessões Fundador confirmadas, calculada pela **mesma regra** do código (`primeiraRenovacaoRegular(primeiroVencimento, beneficioFim, ciclo)`, `lib/assinatura/renovacao-fundador.ts:53`), com cobertura de **todas** as concessões confirmadas (contagem total = contagem calculada) e a contagem de janelas de aviso já passadas; sem dados pessoais (no B-5 ampliado, as datas vêm só de `assinatura_renovacoes`, sem provedor; zero concessões confirmadas = parte vazia, `SEM_CONCESSAO_CONFIRMADA`; uma ou mais = ramo COM-DADOS e resultado PARAR, `FUNDADOR_CONFIRMADAS_RAMO_COM_DADOS`, com os prazos D-COM-5 calculados). **Parar** se alguma concessão confirmada não tiver as datas necessárias ou se `menor primeiraDataRegular − 47 dias` (abertura da janela de aviso em −33, D-B9-5, menos a margem de 14 dias; D-COM-5, rodada 14) já tiver passado (prazo de B-9 vencido → decisão D-COM-4 antes de seguir) | autorização de leitura do banco (A1) | estado de cada migration = **prefixo ampliado esperado antes do E3** (§9.2.2, §9.2.7; B-5 r9): base 088, mais 099 e 105 `completa` (105 conferida pela integridade, pela estrutura e pela relação de catálogo `RELACAO_105`); 089–097 `ausente`, 100 `sem_094`, as existentes de 102–118 `ausente` (110, 111, 113 e 115 não existem) e a 108 `AUSENTE` pelo B-21; qualquer outra coisa = `PREFIXO_DIVERGENTE` (código 3) ou divergência documentada; data e contagens de B-5 completas | estado parcial, identidade divergente, `papel_trocado` inesperado, DV inválido sem decisão D-OP-4 registrada (rodada 11: **adiar a 091 nesta janela é tratamento válido**; Felipe decide no E1, com registro na nota do vault e nas evidências, e confirma no E5b), datas ausentes ou prazo de B-9 vencido; **G-VAZIO ≠ PASS ou L1 fora do esperado (F-A)** | 10 min | nada |
| **E2** Backup integral | PITR conferido no painel (hora UTC); dump custom no disco persistente + `pg_restore --file=/dev/null` + SHA-256 (padrão P1 de 11/10) | disco com espaço; ≤ 24 h antes de E3 | `BACKUP_CUSTOM_CONFERIDO_SEM_RESTORE` + registro | falha de dump/leitura | 10 min de Shell | nada a reverter; restauração **não provada** (B-12) |
| **E2b** Pausa dos chamadores e E2b-LIMPAR (B-16 §3 e §4.1) | (1) suspender os chamadores privados ou de loopback do inventário operacional, sem reinício automático, e conferir com `barreira-drenagem.cjs processos` e a lista permitida do E1-B16; (2) **E2b-LIMPAR**: resolver os itens presos das filas pela recuperação de cada módulo até `barreira-drenagem.cjs filas` dar zero. Os caminhos são `recuperarPosses` do marketing pelo processador, a próxima execução da retenção, `reconciliarGeracoesParadas` dos convites (→ INCERTA) e o worker do atendimento (→ INCERTO). Item que o módulo não resolve = decisão de Felipe sobre o item, fora do B-16, e a janela não começa | B-16 validado em staging (ensaio A-B16-S) e E1-B16; autorização A3b | `processos` PASS e `filas` = 0 numa mesma leitura | chamador privado, loopback ou desconhecido ativo; item que o módulo não resolve | 30 min (fora da janela) | retomar os consumidores (A3b) e encerrar sem janela  **Em qualquer parada: ENC (§9.1).** |
| **E2c** Colagem do B-4 e reconferência (rodada 11) | depois do E2 (o registro do backup existe) e de qualquer deploy decorrente do E2b: no Shell da instância **live**, colar as PARTES do B-4 (`bloco-shell-entrega-grupo-a-producao.cjs`), rodar `CONFERIR-092-093` (só leitura; monta a pasta própria e confere cada arquivo por sha256; rodada 21: o B-4 não tem mais modo da 099), conferir a **pré-condição 099** pelo aplicador do artefato live (`node scripts/migration-099-production.cjs --conferir-099`, só leitura) e repetir a conferência somente leitura do B-5 (`CONFERIR-B5-ESTADO`, sem documentos nem Asaas; mesma regra de previsão do papel trocado do E1), **que inclui a classificação dos combinados do B-21 (rodada 19), com a saída guardada e vinculada a `C` e a esta janela**, que é o que mostra a 091 (o artefato antigo não tem o CONFERIR dela) e o estado das demais | E2 e E2b concluídas; deploy live = o do E2b (ou o de antes, se não houve); autorização A2c | partes e montagem conferidas na instância live; 092/093/091/094 no estado esperado (ausentes, salvo registro); **099 aplicada: `JA_APLICADA_POSTCHECK_PASS` e marcador `data/convites-avulsos-099-producao/migration-099.json` presente (rodada 21)**; combinados = **AUSENTE** (B-21); `CODIGO_SAIDA_BLOCO=0` nas conferências; G-VAZIO P2 PASS (rodada 25) | parte ou montagem recusada; instância/deploy diferente do esperado; 099 com resultado diferente de `JA_APLICADA_POSTCHECK_PASS` ou marcador ausente (rodada 21; nunca aplicar nem desfazer a 099 nesta janela); 091 ou 094 presente sem registro; combinados em qualquer estado diferente de AUSENTE (B-21); conferência com código ≠ 0 | 15 min (fora da janela) | nada no banco; LIMPEZA do B-4 opcional; se a instância mudar depois, repetir a E2c  **Em qualquer parada: ENC (§9.1).** |
| **E2d** Barreira e drenagem (B-16 §4.2) | manutenção ON (`T0`; C1 suspenso e sem sessões; chamadores privados/loopback ausentes) → `barreira-drenagem.cjs natural` (≤ 2 min) → reinício `R` com a manutenção ligada e prova de término em 3 partes: (a) sem sobreposição de instâncias, conferida no ensaio; (b) metadados do evento e da nova instância; (c) `drenagem --instancia-desde`. Depois: E2c-RECONFERIR e `drenagem`, que abre a cadeia de leituras | E2, E2b e E2c concluídas; L medido no A-B16-S (versão efetiva, margem 2×); autorização própria | `drenagem` com código 0 e cadeia aberta; G-VAZIO P3 PASS imediatamente antes do primeiro APLICAR (rodada 25) | qualquer código ≠ 0 (1 FALHA, 3 INCONCLUSIVO); teto estourado | 13 min (calculado 10 + 3·L; teto escolhido; D-B16-4 decide se entra no relógio) | manutenção OFF depois do health `ready`, retomada dos chamadores (A3b), sem janela  **Em qualquer parada: ENC (§9.1).** |
| **E3** Grupo A + neutras (código antigo rodando) | **Rodada 36: a 118 entra aqui só com D-ESC-8 = (b), depois da 093 e com o transporte do B-30.** manutenção ON desde a E2d (`T0`); em cada migration, `aplicador-pre --k N` antes do APLICAR (RECHECAR encadeado, filas zeradas, `processos`) e `aplicador-pos --k N --conjunto` depois (B-16 §5.5: DML fora do conjunto reprova; catálogo e reescrita são lacuna listada); 089 → 092/093, cada uma CONFERIR → APLICAR → CONFERIR. **A 099 não roda no E3** (rodada 21: aplicada em production em 31/10/2026; pré-condição conferida na E2c). **092/093 pela execução limitada de B-1, que não alcança a 094.** **A 091 não roda no E3** (rodada 10: vai para o E6). Depois da última migration do E3, ainda com a manutenção ON, **`FECHAR` da cadeia do E3** (B-16): a cobertura da cadeia termina nessa leitura, que pega a escrita publicada depois do último `S_pós` | E1, E2, E2b, **E2c**, **E2d** (cadeia aberta), B-11b, L1 vigente e G-VAZIO P3 PASS (rodada 25; B-14 só no ramo COM-DADOS); aplicador 092/093 entregue por D-OP-2 e montado na E2c (B-4 sem a 099, #293 `5d2f710a`: 22 arquivos, 5 partes; 099 `JA_APLICADA_POSTCHECK_PASS` na E2c; o registro do backup do E2 é exigido pelos blocos APLICAR); se a instância mudou depois da E2c, os blocos acusam e a E2c se repete antes de continuar; **uma repetição depois do início do E3 consome o orçamento corrente** (não reinicia o relógio) | postcheck PASS e marcador de cada uma; CONFERIR confirma **094 ausente**; health `ready`; `FECHAR` da cadeia do E3 PASS; G-VAZIO P4 PASS (rodada 25; falha = F-B) | código 2/3, lock_timeout, estado parcial, 094 presente, 091 presente sem registro de aplicação autorizada (visto pelo B-5 na E2c), qualquer código ≠ 0 do B-16 (a cadeia fica BLOQUEADA) | 5 min por migration; 20 min total | parar na migration que falhou (transação atômica); as anteriores são compatíveis com o código antigo: manter. Down só se não houver dados novos. **A 099 nunca é desfeita nem reaplicada nesta janela** (rodada 21; pode haver convites avulsos em uso). **Encerramento após parada:** com a cadeia do E3 ABERTA, `FECHAR` dela antes de tudo; com a cadeia BLOQUEADA, não há `FECHAR` possível: registrar o bloqueio (`bloqueio.json`) e decidir no ENC; depois, manutenção OFF após health `ready` e retomada dos consumidores (A3b)  **Em qualquer parada: ENC (§9.1).** |
| **E4** Merge da PR | merge fixado no head aprovado | árvore = `C`; **B-21 = AUSENTE** registrado no E1 e repetido na E2c desta janela, para esta `C` (rodada 18) | merge SHA `M`, árvore de `M` = árvore de `C` | árvore diferente | — | revert da PR (não força)  **Em qualquer parada: ENC (§9.1).** |
| **E4b** Pool antes do deploy | **(D-ESC-8, rodada 36) ler o valor efetivo do grupo `CONTRACT_IMPORT` na instância live, por bloco que imprime só o booleano; liberado com a 118 ainda ausente e sem indisponibilidade aceita na D-ESC-8 = parar antes do E5.** conferir por nome se `DATABASE_POOL_MAX` existe no web de production; **(D-CFG-3, rodada 18) conferir o valor efetivo de `MCP_ENABLED` na instância live, por bloco de Shell que imprime só o booleano `process.env.MCP_ENABLED === "true"` (esperado `false`; saber que o nome existe não prova o valor; `true` = parar)**; se `DATABASE_POOL_MAX` estiver ausente, definir o valor aprovado (vigente: 10) — **mudança de env com efeito de deploy**: fazê-la de modo que o deploy decorrente seja o próprio E5 ou, se o Render disparar deploy do commit anterior, aguardar live e conferir | D-CFG-2 decidida; autorização própria | env presente com o valor aprovado; nenhum deploy inesperado do código novo | deploy inesperado ou valor divergente | 10 min | repor o estado anterior da env (com deploy)  **Em qualquer parada: ENC (§9.1).** |
| **E5** Deploy web | "Manual Build" do commit `M` (confirmar head antes e commit real depois) | E3 e E4b concluídas; nenhuma outra env alterada | deploy live com `M`; health `ready`; logs sem erro | build falhou → o anterior continua live; health 503 | 20 min | código anterior: `dep-dbmb1h142hec73e5toj0` (`bb65640a`, rodada 25, §2.9; compatibilidade com o schema do E3 a reavaliar no B-19; volta só por RC ou decisão registrada e com R1, porque lá valem só L1 e C2, sem L2). Histórico: `dep-dbj64imtlv9c73cb98jg` (`5bdd5ac4`, rodada 23, §2.8 — antes `dep-dbi6k87lk1mc73feclu0`/`4ef9adb6` e `dep-dbetngivcj2c73e4reeg`/`00d3019a`, que tirariam as telas de Convites), compatível com o schema de E3 (inclui a 099 e os avulsos)  **Em qualquer parada: ENC (§9.1).** |
| **E5b** Checkpoint de barreira | **Rodada 44 (D-ESC-8 = (c)): a E2c-RECONFERIR usa o bloco `CONFERIR-B5-ESTADO-POS-E3` (`--conferir-b5-estado-pos-e3`), não o `CONFERIR-B5-ESTADO`: 089/092/093 `completa`, 091/094 e 118 `ausente`; qualquer outro prefixo = PARAR.** **Rodada 37: a E2c-RECONFERIR roda o B-5 com o estado da 118 desta fase (B-29): `completa` se a 118 entrou no E3 (D-ESC-8 = (b)) ou antes (a); `ausente` em (c) e (d).** religar a manutenção (se desligada para o deploy), refazer a barreira do B-16 com `T0'`/`R'` (chamadores ausentes, `natural`, prova de término, E2c-RECONFERIR e `drenagem` numa **nova cadeia**, aberta só depois do `FECHAR` PASS da cadeia do E3); conferir o tempo restante da janela (≥ 60 min) e confirmar a D-OP-4 (091 aplicar no fim do E6 ou adiar), com registro | E5 live e saudável; `FECHAR` da cadeia do E3 PASS | barreira ativa, drenagem comprovada e tempo suficiente; L1 e L2 lidas e G-VAZIO P5 PASS (rodada 25; falha = F-B) | barreira não restabelecida ou tempo < 60 min | 10 min | **parada segura no fim de E5** (código novo + schema do grupo A, compatíveis): com a cadeia do E5b ABERTA, `FECHAR` dela antes; BLOQUEADA, registrar o bloqueio e decidir no ENC; manutenção OFF após health `ready`, retomada dos consumidores (A3b) e registro do estado para decidir a nova janela de E6  **Em qualquer parada: ENC (§9.1).** |
| **E6** Grupo B + C (código novo rodando) | **Rodada 36: com D-ESC-8 = (c), a 118 entra depois da 100 e antes da 091, do artefato `M`.** 090 → **094 pela execução separada de B-1** → 095 → 096 → 097 → 100 → **091 por último (rodada 11; só com D-OP-4 = aplicar, com B-15 limpo ou tratamento decidido; senão fica adiada, com `ASSINATURA_CPF_ATIVO` desligada)**, com `aplicador-pre`/`aplicador-pos` (B-16) em cada uma e **`FECHAR`** depois da última, antes da manutenção OFF | E5b concluído | postchecks PASS; CONFERIR 091 `JA_APLICADA_POSTCHECK_PASS` (ou 091 ausente registrada como adiada); CONFERIR 092–094 com integridade composta PASS; health `ready` (manifesto 094) | qualquer falha; health 503. **Exceção da 091 (última; rodada 12):** o aplicador da 091 só devolve `migracaoCommitada` (que não prova rollback) e pode sair com código 1 por falha do marcador — **nenhuma saída isolada autoriza "adiada"**. Depois de qualquer saída ≠ 0 do APLICAR da 091, ainda sob contenção, rodar o CONFERIR da 091: `PRONTA_PARA_APLICAR` (estado `ausente`) = registrar como adiada (marcador preservado) e seguir para o E7; `JA_APLICADA_POSTCHECK_PASS` = estado **estrutural** aplicado, mas **não** prova de preservação (rodada 13): a comparação corte + contagens/md5 antes × depois só existe dentro do APLICAR (`scripts/migration-091-comum.cjs:184`) e o CONFERIR não a refaz. Só seguir se a saída ou o marcador do APLICAR registrarem a prova concluída (`APLICADA_POSTCHECK_PASS`); com `PRESERVACAO_DIVERGENTE` ou prova inconclusiva (a falha ocorreu depois da migration e antes do resultado) = ENC, como validação obrigatória falhada/pendente, resolvida antes de reabrir; `RECUSARIA` (inclusive `APLICACAO_PARCIAL_091`), `FALHA` ou sem saída = ENC. Em todos os casos: preservar a saída e o marcador da tentativa e **nunca** repetir o APLICAR automaticamente. O CONFERIR adicional consome os 5 min da 091 e os 35 min do E6, sem reiniciar o relógio (os limites internos de conexão e de consulta do aplicador não são prazo total); estouro = ENC | 5 min por migration; 35 min total | **ponto sem volta do código**: após 090/094, voltar código exige down antes (só sem dados) ou restore; no ramo VAZIO, §9.2.5 (F-B, F-C), sem B-14; no ramo COM-DADOS, pagamentos do intervalo pela recuperação homologada  **Em qualquer parada: ENC (§9.1).** |
| **E7** Verificação e encerramento | health, logs e autenticação negativa estrita; navegação autenticada de Felipe com escritas técnicas de autenticação/sessão (§8.4, autorização A7b); manutenção OFF só depois do `FECHAR` PASS da cadeia do E5b/E6 (a do E3 já foi fechada no fim do E3; cadeia BLOQUEADA não fecha: a manutenção só sai pelo ENC, com o bloqueio registrado); **retomada dos consumidores internos** (A3b) e conferência de que voltaram a processar | E6 PASS | matriz §8.4 PASS; consumidores retomados; G-VAZIO S antes da manutenção OFF, P7 depois da retomada, P8 em T+24 h e P9 semanal (rodadas 25 e 26); **barreira comercial segue ativa e a dívida D-COBRANCA-LIVE consta aberta no aceite** | regressão funcional; consumidor não retoma | 25 min | correção para frente; down + código anterior só se nenhum dado novo; restore como último recurso  **Em qualquer parada: ENC (§9.1).** |
| **E8a** Cron — deploy | (rodada 25: no ramo VAZIO, E8a e E8b seguem a D-VZ-6; há dois crons de production, §2.9) conferir o modo vigente por nome; "Manual Build" do cron com head = `M` | E7 PASS | deploy live com `M` (build com os testes do cron) | build falhou | 15 min | redeploy do artefato `dep-dbbjbtgu01pc73e0a4h0` (`7ce0916f`) só com autorização; o cron não grava em production |
| **E8b** Cron — primeira execução diária | ler, sem disparar, o resultado da primeira execução agendada às 09:00 UTC seguinte (status e logs sanitizados) | E8a live | execução concluída; nenhum `ERRO_*` novo atribuível à candidata | `ERRO_*` novo, timeout | até 09:30 UTC do dia seguinte; responsável: Felipe (com o agente lendo logs) | voltar o artefato do cron (autorização) e investigar; não muda dados |
| **E8c** Cron do B-9 em production (rodada 14) | **Rodada 25: no ramo VAZIO, adiada por decisão explícita (D-VZ-7), pendente de ativação (§9.2.6, §9.2.7); não criar o cron enquanto a dívida estiver aberta.** Fora disso: depois de E8a/E8b e da promoção que leva o B-9 à branch `production`: criar o cron `kidmais-assinatura-renovacao-production` (`0 * * * *`, D-B9-2) em `aguardando`, com as variáveis por **nome** (as da reconciliação mais as de e-mail); depois `simular` e conferir a primeira execução; depois `aplicar` com `KIDMAIS_RENOVACAO_PRODUCAO_DESDE`, **antes** de `menor primeiraDataRegular − 47 dias` (D-COM-5, data do B-5) | E8b PASS; **homologação da entrada nova em sandbox APROVADA** (plano do B-9 `3c36f446…`, "Staging" passo 2: aviso −33, retentativa, preço, alerta forçado, trava sobreposta e interseção com uuid fora da seleção, em `simular` e `aplicar`), com evidência registrada e vinculada ao artefato `M` (o mesmo commit, ou um commit sem diferença para `M` em `scripts/assinatura-renovacao-cron.cjs` e `lib/assinatura/renovacao-*`); a condição de prazo da §1.1 do plano do B-9 (`−30 −14`, isto é −44; sha `3c36f446…`) está **substituída pela D-COM-5: vale −47**; janelas já perdidas tratadas por decisão de Felipe; autorizações separadas **A8c-1** (criar em `aguardando`), **A8c-2** (`simular`) e **A8c-3** (`aplicar`, com escrita no banco, e-mail e Asaas), todas vinculadas ao mesmo artefato revisado `M` (rodada 15) | **execução válida (rodada 16)** = relatório com `"execucao":"CONCLUIDA"`, `"codigo":0` e `"alertas":[]` e saída do processo 0; `EXECUCAO_SOBREPOSTA` (sai com código 0, `processadas: 0`, sem alertas — `lib/assinatura/renovacao-agendada.ts:122`, §2.2 do plano do B-9) **não valida o gate, qualquer que seja o código**, e conta só como tentativa: a conferência espera a próxima execução. Primeira execução válida em `simular`; depois a primeira execução válida em `aplicar`, conferida no mesmo dia, **com o relatório provando modo efetivo `aplicar`** (`"modo":"aplicar"` e `"rebaixadoParaSimular":false` na linha JSON da entrada; não rebaixado para `simular` por falta ou data futura de `KIDMAIS_RENOVACAO_PRODUCAO_DESDE`) | alerta ou código 2; **código 1** (recusa ou erro antes do relatório; `INTERROMPIDA` por SIGTERM); código 2 inclui `TRAVA_PERDIDA` e `LIMITE_EXECUCAO`; `EXECUCAO_SOBREPOSTA` repetida sem execução válida no dia (outra execução segurando a trava: investigar antes de seguir); **interrupção** (execução cancelada, queda, encerramento abrupto) ou **saída ausente**; modo efetivo diferente do autorizado; prazo do B-9 vencido | por etapa; responsável: Felipe (agente lendo logs) | parar as próximas execuções (`aguardando` ou suspender o cron) e, se houver execução em curso, cancelá-la (pode ser abrupto). **Antes de qualquer retomada (obrigatório; `docs/PLANO_RENOVACAO_AGENDADA_B9_20261025.md` (rev. 3.1, staging `9ea280ae`), §4 "Reversão" passo 3 e §2.2):** uma execução em `simular`; conferir cada registro em `AVISANDO` (envio incerto: consultar o provedor de e-mail pelo id, se houver) e em `APLICANDO` (`precoRemoto` do relatório e o Asaas); decisão de Felipe caso a caso, registrada; só então voltar a `aplicar`. Avisos aceitos e PUTs feitos **não** são desfeitos automaticamente |
| **E9** Configuração (cada uma separada, futura) | `ORIGEM_CLIENTE_BORDA` após G1; pool após G2 | G1/G2 aprovados | env aplicada; deploy decorrente live | — | — | remover a env (deploy) |
| **E10** Liberações comerciais | **fora desta promoção**: CPF, Fundador/campanha, créditos, comprovante por e-mail, vigia | **D-COBRANCA-LIVE fechada, com entrega própria de abertura da L2 (§9.2.6), e R3 PASS (rodadas 25 e 26)** + decisões comerciais + B-9 + textos finais | — | — | — | desligar a flag |

### 9.1 Procedimento comum de encerramento (ENC)

Vale para **toda** saída entre E2b e E7 — sucesso, parada por critério, falha de build/merge/env, estouro de tempo ou interrupção. Nenhuma saída termina sem passar por aqui. Responsável: Felipe, com o agente lendo metadados/logs; cada ação externa usa as autorizações já nomeadas (A3, A3b, A6, A7, A-B14) ou uma nova, se a recuperação exigir algo fora delas.

1. **Congelar.** Não iniciar migration, deploy ou mudança de env novos. Registrar hora UTC, etapa, comando e saída (código e mensagem nomeada). Saída ausente = resultado desconhecido: não repetir.
2. **Identificar o estado efetivo**, sem inferir um plano pelo outro: deploy live e commit (Render); estado de cada migration pelo CONFERIR somente leitura dos aplicadores; marcadores no disco; manutenção (ON/OFF); consumidores internos (pausados/ativos); health.
3. **Classificar** (preliminar até a VSC do passo 4 terminar; a classificação final usa o resultado dela; o estado inicial do ENC é sempre tratado como contido). Termos de B-14 usados aqui: **"B-14 disponível"** = procedimento implementado, revisado e validado, com autorização A-B14 vigente (pré-condição de E0); **"reconciliação da janela concluída"** = B-14 executado para os eventos de cobrança desta janela até o critério de encerramento do próprio procedimento. **No ramo VAZIO (rodada 25), estes dois termos dão lugar à §9.2.5.**
   - **Seguro** — combinação compatível, health `ready` **e nenhuma regressão funcional ou validação obrigatória em aberto**: as verificações da §8.4/E7 que se aplicam ao estado efetivo foram executadas e passaram (o health só cobre banco, manifesto Festa e OTP; não cobre Contratos, autenticação, agenda etc.). Combinações compatíveis: código de production anterior (`bb65640a` desde 05/11, §2.9; antes `5bdd5ac4`, `4ef9adb6` e `00d3019a`) com schema até o grupo A (E2b–E4b, ou E5 com build falho e anterior live); código `M` com qualquer prefixo completo de B/C (E5–E7, inclusive migration de E6 que falhou de forma atômica, porque a candidata detecta as ausentes); a 091 é a última do E6 e pode faltar — adiada pela D-OP-4 ou com o CONFERIR dela confirmando o estado `ausente` depois de uma falha (rodada 12) — sem quebrar o prefixo (sem ela o CPF é recusado com `CPF_INDISPONIVEL`; estado provado pela §8.2 item 7); deploy de env (E4b) falho com o anterior live e valor de env conhecido. Quando o código efetivo é o anterior e o schema só tem o grupo A, a verificação aplicável é a leitura estrita da §8.4 (o comportamento é o já em produção).
     **Exceção aceita D-B19-EXP (rodada 40; decisão de Felipe em 09/11/2026, B-19 ampliado r2).** `bb65640a` sobre um schema com a 093 recusa a exportação completa do aplicativo. A resposta é 503 `EXPORTACAO_INVENTARIO_DESATUALIZADO`, porque as 4 tabelas da 093 (`agenda_escopo_config`, `agenda_saloes`, `configuracao_agenda_saloes`, `pacote_saloes`) não estão no inventário dele.
     - É regressão funcional **conhecida e aceita**: só ela não torna inseguro nenhum dos 4 estados da §10 ("Exportação completa com `bb65640a` sobre a 093"). Com ela o estado é classificado como **"seguro com a exceção D-B19-EXP"**, e o ENC registra a exceção, o início (hora UTC do COMMIT da 093 ou da volta do código) e o fim.
     - Na VSC, a exportação recusada não conta como verificação falhada. Todas as outras verificações da §8.4/E7 continuam valendo.
     - O dump do E2 e o PITR do runbook continuam preservados e são a proteção dos dados nesse período: a exportação do aplicativo não é o backup.
     - A exceção cobre só esse 503. Qualquer outra falha da exportação, ou outra regressão, segue a regra geral ("inseguro").
   - **Inseguro** — código antigo com 090 ou 094 aplicada; código antigo com a 091 aplicada sem B-15 limpo (recusas de DV no INSERT, §4.2); 091 aplicada com `PRESERVACAO_DIVERGENTE` ou prova de preservação inconclusiva (rodada 13); migration em estado parcial ou COMMIT indeterminado; health 503; **regressão funcional conhecida ou verificação obrigatória falhada/não executada** (salvo a exceção D-B19-EXP acima, e só ela); consumidores que não retomam; eventos de cobrança possivelmente não entregues **sem B-14 disponível** (ramo COM-DADOS); **no ramo VAZIO, G-VAZIO sem PASS, controle perdido ou estado atual ilegível, salvo a precedência da §9.2.5 para `S-REG` e `S-HIST` (rodadas 25 e 27)**.
4. **Validação sob contenção (VSC) — antes de qualquer reabertura.** Com a manutenção ainda ON e os consumidores pausados, executar a matriz do estado efetivo por um **acesso de validação comprovado e autorizado** (B-17), separado da reabertura pública:
   - código de production anterior (`bb65640a` desde 05/11, §2.9; antes `5bdd5ac4`, `4ef9adb6` e `00d3019a`) com schema até o grupo A: leitura estrita da §8.4 — health (loopback serve) **e** rota administrativa sem sessão → **401 com origem/cabeçalhos aceitos** (403 por origem não conta);
   - código `M` com qualquer prefixo de B/C: leitura estrita **e** a navegação autenticada da §8.4, por Felipe, coberta pela A7b (que vale para a VSC do ENC, inclusive antes de E7).
   O resultado entra na classificação do passo 3 (verificação aprovada → pode ser "seguro"; falhada → "inseguro"). **Sem acesso de validação comprovado (B-17), a janela não começa** (bloqueio de E0); o ENC nunca reabre para "testar em público". **Ramo VAZIO (rodada 26):** o ponto S roda depois da VSC e antes da reabertura, em toda saída, no prefixo efetivo.
5. **Se seguro (reabertura):** health `ready` → retomar os consumidores internos (A3b; se o mecanismo for env, aguardar o deploy decorrente live e saudável) → conferir que voltaram a processar → desligar a manutenção (A3) → health e logs. **Depois da reabertura** (a reentrega de webhooks precisa do web aberto): se B-11/B-14 indicarem eventos não entregues na janela, executar a reconciliação da janela com B-14 (A-B14). O **encerramento definitivo** da janela — registro do estado final (código, schema, consumidores, manutenção, reconciliação) na nota do vault e nas evidências — só acontece com a **reconciliação da janela concluída** ou com o registro de que não houve evento não entregue. Uma falha da reconciliação não fecha o serviço por si só, mas mantém a janela aberta, com responsável (Felipe) e pendência registrada. **Ramo VAZIO (rodadas 25 e 27):** a reabertura técnica não libera cobrança; o encerramento definitivo tem as variantes `E-V`, `E-D` e `E-P` da §9.2.5, e o cancelamento da promoção é registro separado.
6. **Se inseguro: manter contido** — manutenção ON e consumidores pausados — até a recuperação, seguida de nova VSC (passo 4), reclassificar o estado como seguro. Recuperações: deploy do código compatível, down autorizado (só sem dados novos), correção para frente (repetindo as verificações afetadas) ou **restore**. No ramo de restore a ordem é: restaurar → identificar código/schema efetivos → VSC → reabrir pelo passo 5, **com B-14 disponível e A-B14 vigente** → reconciliar a janela com B-14 → encerramento definitivo. A reconciliação é condição do encerramento definitivo, **nunca** requisito para reabrir (a reentrega depende do web aberto). Condição de saída da contenção: passo 3 dar "seguro" com a VSC aprovada. Se a contenção passar de 60 min, Felipe decide e registra a comunicação a clientes; a contenção nunca é encerrada só por tempo. **Ramo VAZIO (rodadas 25 e 26):** §9.2.5: F-A, F-B, F-C, recuperação contida (RC), resultados do ponto S e tabela de saída por estado efetivo; "seguro" neste ramo inclui os casos da precedência da §9.2.5, e só eles (rodada 27); restore ou down nunca apagam dado de cobrança recém-descoberto; não se conta zero depois do restore como prova.
7. **Uma janela por vez.** Uma nova janela só começa com o estado final registrado e a revisão do motivo da parada.

Artefatos de comando (para revisão, sem execução): os blocos já existentes `scripts/bloco-shell-089/090/091/095/096/097.cjs` (modo production) e o comando P1 `docs/evidencias/backup-production-comando-codex-20261011.txt` servem de modelo; os de 092–094/100 e as conferências de E1 dependem do backlog (o da 099 já foi usado em production em 31/10; rodada 22). Não há comando pronto para colar nesta entrega, de propósito.

### 9.2 Ramo G-VAZIO: promoção com o domínio de cobrança vazio (rodadas 25 a 33)

**Natureza.** Este texto muda o contrato do plano; não executa nada. D-VZ-1 e D-VZ-2 foram aprovadas por Felipe em 05/11/2026 sobre a direção que o Astra aprovou com ressalvas (`ambientes-locais/revisao-dominio-vazio-r1-astra/RELATORIO.md`). D-VZ-4 a D-VZ-7 foram decididas por Felipe em 06/11/2026, depois da aprovação documental da rodada 32, cada uma pela opção recomendada. O conferidor, a trava e os ensaios desta seção **não existem**. Nenhum G-VAZIO PASS foi emitido; as contagens de 05/11 são contexto, não gate. Promoção **NO-GO**. D-B23g-0 continua valendo até decisão própria de Felipe (D-VZ-4). A rodada 26 trata os achados de `ambientes-locais/revisao-plano-r25-astra/RELATORIO.md`; a rodada 27, os de `ambientes-locais/revisao-plano-r26-astra/RELATORIO.md`; a rodada 28, os de `ambientes-locais/revisao-plano-r27-astra/RELATORIO.md`; a rodada 29, os de `ambientes-locais/revisao-plano-r28-astra/RELATORIO.md`.

#### 9.2.1 Os dois ramos

- **Ramo VAZIO.** A promoção não depende do B-14 enquanto o predicado (§9.2.2) der PASS em todos os pontos (§9.2.3) e os controles (§9.2.4) estiverem de pé. Onde o runbook, o ENC ou a §10 pedem "B-14 disponível", "A-B14" ou "reconciliação da janela", vale a §9.2.5.
- **Ramo COM-DADOS.** Qualquer dado de cobrança, efeito externo incerto ou necessidade de iniciar teste ou venda antes do fechamento da D-COBRANCA-LIVE. **Não existe caminho pronto neste ramo:** B-14, B-23, nova base r3 e H-completa não estão implementados nem homologados para production. Entrar nele, antes de escrever, cancela a promoção até a D-COBRANCA-LIVE fechar (F-A); depois de escrever, segue o F-B. A saída técnica dos dois está na §9.2.5.

Não há limiar nem "quase vazio". Os defeitos anteriores do B-14 continuam reais e pendentes (§9.2.6); este ramo só os deixa fora do caminho executado, sem aceite retroativo.

#### 9.2.2 Predicado: matriz fechada

Cada objeto recebe **dois resultados separados**.

- **Estrutura:** `PRESENTE_ESPERADA`, `AUSENTE_ESPERADA_COMPROVADA` ou `FALHA/INCONCLUSIVO`. Migration parcial é FALHA. Erro, tabela ilegível e falta de privilégio nunca viram zero.
- **Domínio:** `VAZIA` ou `CLASSIFICADA`. `CLASSIFICADA` só vale para os objetos marcados na matriz, com a prova ali definida; qualquer outro objeto com linha é FALHA. Nenhuma contagem é filtrada por empresa ou situação.

**Régua da estrutura: o prefixo efetivo.** O conferidor recebe o prefixo pelos marcadores dos aplicadores e o compara com o catálogo, migration por migration; não deduz o prefixo do que encontrar. Assim, a ausência intencional de uma etapa futura é aceita, e a ausência causada por aplicação parcial não é.

| Estado efetivo | Prefixo além de 099 e 105 | Observação |
| --- | --- | --- |
| Antes do E3, ou F-A | nenhum | 089 ausente confirmada em 05/11; as demais pelo B-5 |
| E3 parado ou concluído, E4, E5, E5b | 089, depois 092/093, na ordem aplicada | Inclui cancelamento depois do E3 |
| E6 parado ou concluído | o anterior + prefixo de 090, 094, 095, 096, 097, 100, 091 | 091 pode estar adiada por D-OP-4 |
| Depois de down | prefixo reduzido pelo marcador do down | Sem marcador = INCONCLUSIVO |
| Restore em destino isolado | prefixo registrado para o ponto escolhido | Divergência = INCONCLUSIVO |
| Prefixo impossível de declarar (F-C) | — | O conferidor só relata o catálogo; não emite PASS |

Tabelas: VERIFICADAS em `753e065d` (`database/migrations`). Estado em production: só 067, 068, 074a e 089 têm leitura parcial (05/11, Felipe); o resto é **DESCONHECIDO** até o B-5.

| Grupo | Objetos (migration) | Domínio exigido | Regra |
| --- | --- | --- | --- |
| Núcleo | `empresa_assinaturas` (067), `cobranca_eventos` (068), `assinatura_fundadores`, `assinatura_contratacoes` (074a), `assinatura_renovacoes` (075), `assinatura_avisos` (087, qualquer situação) | VAZIA | Sem exclusão por "não há assinatura": a fila de avisos referencia empresa |
| Encerramento e contratação | `assinatura_encerramentos` (089), `assinatura_comprovantes` (096), `assinatura_arrependimentos` (097) | VAZIA, se presente | A FK para pai vazio não dispensa a leitura |
| Campanha | `assinatura_campanhas` (090) | VAZIA, se presente | Rascunho também proibido neste ramo (escolha conservadora) |
| Créditos pagos | `ia_credito_pedidos`, `ia_credito_cobrancas`, `ia_credito_devolucoes` (095) | VAZIA, se presente | Linha = ramo COM-DADOS. Disputas ficam em `ia_credito_cobrancas.disputa` |
| Créditos gerais | `ia_credito_carteiras`, `_lotes`, `_lancamentos`, `_reservas`, `_reserva_lotes`, `_cortesias`, `_cortes`, `_notificacoes` (095) | VAZIA, se presente | **Neste ramo nenhum crédito é emitido, pago ou gratuito:** consumo desligado (L1), cortesia na guarda, manutenção e corte em C2. Havendo linha, o relatório abre `ia_credito_lotes.origem`: `COMPRA` ou `pedido_id` = COM-DADOS; `FRANQUIA`, `CORTESIA` ou `LEGADO` = barreira perdida. As duas são FALHA |
| Fora do escopo | `ia_credito_franquias_ciclo`, `ia_credito_franquia_pendencias` (116) | — | Estrutura AUSENTE em todo prefixo; presente = parar e reconciliar o escopo |
| Isenções | `assinatura_isencoes` (074a) | CLASSIFICADA | Pode haver linha. A tabela não tem tipo nem situação (D-VZ-8). Prova: contagem total **e** hash de colunas estáveis sem dado pessoal (`empresa_id`, `concedida_por`, `concedida_em`; contagem não prova imutabilidade; `documento_verificado` e `motivo` ficam fora). No P1, cada linha recebe classificação de Felipe. Depois, qualquer mudança de contagem ou hash = FALHA |
| Exceções comerciais | `empresa_excecoes_comerciais` (067) | CLASSIFICADA, **só em estado terminal** | Terminal: `revogada_em` preenchida, `valida_ate` vencida na leitura ou `tipo = EXTENSAO_TESTE`. Exceção vigente de outro tipo = FALHA, porque `revogar-excecao` a altera sem exigir assinatura, e sem L2 em `bb65640a` ou em rollback. Antes do corte do P1 ela pode chegar a terminal por vencimento ou por revogação que Felipe decida e registre; depois do corte, não. Mesma prova por contagem, hash e classificação |
| Continuidades | `empresa_documento_continuidades` (091) | CLASSIFICADA, **só `CONCLUIDA`** | `PENDENTE_PROVEDOR` = FALHA, porque `concluir-continuidade` a altera sem consultar assinatura nem provedor. `CONCLUIDA` é terminal: o gatilho da 091 recusa outra transição. Mesma prova por contagem, hash e classificação |
| Histórico de cadastro | `cadastros_empresas` (069) | CLASSIFICADA | **Registro de criação concluída, não fila.** É inserido na mesma transação do teste (`publico.ts:347,352`) e não aceita UPDATE. Com o núcleo vazio, qualquer linha é inconsistência: FALHA até Felipe explicar no P1. Aumento = FALHA |
| Cadastro em andamento | `cadastros_publicos` (069), por `situacao` | CLASSIFICADA; **do P3 em diante, sem `PENDENTE` não expirado** | A rota de confirmação não passa pela L1: um `PENDENTE` válido ainda pode virar `CONFIRMADO` ou `SUBSTITUIDO`, e classificar não impede o uso do link. Por isso, medido no P1 e, no P3, `PENDENTE` não expirado = FALHA. O caminho é o vencimento natural (24 h, `VALIDADE_CADASTRO_HORAS`), sem apagar evidência. A margem vem antes do corte do P1 e fora da janela, contada da expiração efetiva do último pedido admitido, com o trabalho em curso já terminado; confirmação depois do corte reprova pela auditoria. Do P3 em diante, a contagem por situação não muda; qualquer mudança = FALHA, porque `SUBSTITUIDO` na confirmação não gera auditoria. `CONFIRMADO` antigo só é registrado: não cria assinatura, e a criação da empresa passa pela guarda de `publico.ts:272` |
| Auditoria | desde o corte do P1, com o mesmo corte: contagem por ação e contagem das linhas com `origem = COBRANCA` | nenhuma ação das listas | Relatório em três classes, todas param e vão a R1: **efeito aceito:** `ASSINATURA_*`, `COBRANCA_*`, `CREDITOS_*`, `COMERCIAL_*`, `RENOVACAO_*`, `AVISO_ASSINATURA_*`, `ARREPENDIMENTO_REGISTRADO`, `ENCERRADA`, `EMPRESA_CADASTRADA_PUBLICO`, `CADASTRO_CONFIRMADO`; **efeito incerto:** `*_SEM_CONFIRMACAO`; **tentativa recusada:** `COBRANCA_WEBHOOK_RECUSADO`, `ASSINATURA_SINCRONIZACAO_RECUSADA`. As duas últimas classes têm precedência sobre os padrões amplos. Tentativa recusada nunca é reportada como escrita aceita, e efeito aceito significa ocorrência no domínio auditado, não pagamento. Ação com `origem = COBRANCA` fora das listas = FALHA até ser classificada e a matriz revista. Nunca exigir `auditoria = 0`: login e VSC escrevem nela. Ausência de auditoria não prova nada sozinha |
| Excluídos, lista fechada | `contratos`, `contrato_*`, `modelos_contrato_empresa`, `pagamento_*` (financeiro das festas, inclusive `contrato_assinaturas` e `pagamento_credito_reservas`, que não são assinatura do SaaS); `marketing_campanhas`; `mcp_oauth_pedidos`; `plataforma_empresas_cadastro`, `empresa_representacoes`, `aceites_documentos_legais` (cadastro e aceite: não cobram sem os iniciadores da §9.2.4) | — | Fora do predicado, cobertos pelo backup e pela recuperação gerais |

**Regra de fechamento.** Qualquer tabela do catálogo cujo nome case com `assinatura|cobranca|credito|contrat|fundador|arrepend|comprovante|renovac|plano|campanh|excec|isenc|continuid|devolu|encerr|aviso|cadastro|asaas|checkout|pedido|fatura` e não esteja acima é FALHA estrutural. Tabela nova exige revisão da matriz.

**Trabalho em curso não está na matriz.** Uma chamada que já passou por `publico.ts:272` pode estar rodando sem linha visível. A prova é do B-16: filas, processos, reinício `R` e término comprovado na E2d, antes do P3. Antes disso, P1 e P2 só observam.

**Protocolo de leitura.** Uma transação `REPEATABLE READ READ ONLY`, para a fotografia ser coerente. A saída traz:

- identidade: banco, servidor, versão, artefato em execução, prefixo declarado e classificação de cada migration;
- papel: `session_user`, `current_user`, `rolsuper`, `rolbypassrls`, `relrowsecurity` e `relforcerowsecurity` por objeto, porque RLS que possa induzir zero é FALHA (nenhum `ENABLE ROW LEVEL SECURITY` apareceu nas migrations de cobrança; é preciso provar no alvo);
- início e fim em UTC, ponto do runbook e saída completa com SHA-256, só agregados.

`READ ONLY` limita este leitor e não contém os outros escritores. Como complemento, compara `n_tup_ins` e `n_tup_del` com a leitura anterior, para acusar linha criada e apagada entre pontos; a lacuna é o reset de estatísticas, que deve ser relatado. **Validade:** o PASS vale para aquele ponto e termina no próximo evento de barreira. Não é trava.

**Provedor.** Conferência separada, registrada por ponto:

- **Sem conta de production:** declaração de Felipe de que a conta não existe, com data e o que foi olhado.
- **Com conta:** identificar conta, ambiente e escopo; todas as páginas e situações de assinaturas, cobranças e checkouts capazes de cobrar, não só ativos; webhooks configurados, fila e reentregas; operações manuais ou de outro integrador. Painel ou GET vale; GET exige autorização própria e a chave **não entra no web** para isso.
- "Ainda não" ou "chave ausente" não prova nada. Declaração manual vale neste ramo se disser o que foi visto e quando. Consulta de objetos atuais não prova todo o histórico (limite declarado; retenção do provedor não pesquisada).

#### 9.2.3 Pontos de leitura

A E0 continua "sem tocar production": aprova artefatos e ensaios. A aquisição dos controles e a primeira leitura real acontecem na preparação da E1, sob a A1 ampliada (A-VZ-1). Até o E5 o conferidor chega à instância pelo mecanismo de entrega por colagem com conferência de sha (D-OP-2), porque `bb65640a` não o contém.

| Ponto | Quando | Falha |
| --- | --- | --- |
| P1 | E1, depois do B-5 ampliado: predicado, provedor, L1 e linha de base | F-A |
| P2 | E2c, depois do backup | F-A |
| P3 | Fim da E2d, com a barreira ativa, imediatamente antes do primeiro APLICAR do E3 | F-A |
| P4 | Depois do `FECHAR` da cadeia do E3 | F-B |
| P5 | E5b, com a barreira refeita, antes da primeira migration do E6 | F-B |
| S | **Saída do ENC, em qualquer caminho:** depois da VSC e antes de desligar a manutenção, no prefixo efetivo, sem exigir etapa cancelada. No caminho normal, depois do `FECHAR` do E6. Resultado: `S-PASS`, `S-REG`, `S-HIST` ou `S-FALHA` | §9.2.5 |
| P7 | Depois da retomada dos consumidores e da manutenção OFF, em toda reabertura | F-B |
| P8 | T+24 h da reabertura | F-B |
| P9 | Semanal, até a D-COBRANCA-LIVE fechar (detector depois do P8; D-VZ-6) | F-B |
| R1 | Depois de qualquer troca ou perda de barreira: env, deploy, nova instância, manutenção, consumidor | Conforme a escrita já ocorrida |
| R2 | Antes de rollback, down ou restore, se o banco estiver legível | F-B ou F-C |
| R3 | Antes de cada deploy, env, E9, E10 ou promoção seletiva **ordinários** em production, com a dívida aberta | Bloqueia a mudança, exceto RC (§9.2.5) |

**Intervalo E3→E5b.** Continua sem medição do B-16 (lacuna declarada). P4 e P5 sozinhos não o cobrem: o que cobre é a contenção contínua (manutenção, consumidores pausados, crons suspensos, trava de deploy do B-22, L1) registrada no intervalo. Se ela cair, vale R1.

**Detector não é barreira.** Nenhum ponto impede uma escrita; todos só a descobrem depois. O P9 semanal dá uma latência programada de observação, se a coleta ocorrer e o efeito ainda for observável; não garante descobrir todo efeito transitório em sete dias, porque reset de contadores e retenção de logs e do provedor podem deixar o resultado inconclusivo.

**Depois do S.** P7, P8, P9, R1 e R3 usam a função de conformidade da §9.2.5, a mesma do S, na base que ele fixou.

#### 9.2.4 Controles da barreira comercial

**Dono:** Felipe. **Início:** registro antes do P1, com hora, responsável e provas. **Fim:** só com a D-COBRANCA-LIVE fechada; não termina com a promoção, com a retomada dos consumidores nem com a reabertura técnica. Fora do esperado = perda de contenção (§9.2.5, resposta imediata).

Em cada estado, cada caminho pertence a **uma** classe: a classe descreve a garantia naquele estado. A garantia de uma classe não se estende às outras.

**L1, configuração** (web e cada cron, por rótulo, sem valor). `CADASTRO_PUBLICO_ATIVO`, `ASSINATURA_PLANOS_ATIVOS`, `ASSINATURA_CAMPANHA_FUNDADOR_ATIVA`, `CREDITOS_CATALOGO_ATIVO`, `CREDITOS_COMPRA_ATIVA`, `CREDITOS_FRANQUIA_PLANO_ATIVO`, `CREDITOS_CONVITES_CONSUMO_ATIVO`, `CREDITOS_WALLE_CONSUMO_ATIVO`, `ASSINATURA_CONTINUIDADE_ATIVA` desligadas; `ASAAS_API_KEY` e `ASAAS_WEBHOOK_TOKEN` ausentes. Lido em 05/11 só no web e só para cadastro (INATIVO) e chave (AUSENTE); o resto é DESCONHECIDO.

**L2, trava em código** (B-25, a implementar). **Nesta entrega ela é permanentemente fechada em production.** Não há variável, constante ou manifesto que a abra: a abertura é entrega futura própria, dentro da D-COBRANCA-LIVE. A recusa vem antes de qualquer efeito, dentro da transação do iniciador. Fica fechada se **qualquer** sinal indicar production: `current_database()` = `kidmais_production`, `RENDER_SERVICE_ID` = `srv-dak77m2d0e5s73b8rkkg`, `KIDMAIS_DEPLOY_ENV` = `production`, ou ambiente não reconhecido. Só abre com staging declarado **e** banco e serviço que não sejam de production, ou em execução local. Sinais contraditórios = fechada. L2 protege as entradas da classe C1 e os pontos de entrada guardados da §9.2.5, e **só a partir de `M`**. Com domínio vazio, ela é defesa adicional sobre as entradas C3; com LDT, é o controle delas. A recusa em production é incondicional: não consulta a LDT.

**Classe C1: guarda no aplicativo.** Recusa demonstrada em ensaio.

| Entrada | Em `bb65640a` | Em `M` | Efeito protegido | Até `M` e em rollback | A partir de `M` |
| --- | --- | --- | --- | --- | --- |
| `POST /api/cadastro` (rota, antes do `after()`) | sim | sim | pedido em `cadastros_publicos` | L1 | L1 + L2 |
| `POST /api/cadastro/empresa` (`publico.ts:272,347`) | sim | sim | teste, cadastro | L1 | L1 + L2 |
| Painel, `iniciar-teste` (`comercial.ts:161`) | não existe | sim | teste | — | L2 (**sem flag hoje**) |
| Painel, `registrar-continuidade` (`continuidade.ts:40`) | não existe | sim | continuidade. **Exige linha em `empresa_assinaturas` com `documento_teste`** (`continuidade.ts:48–51`), logo o núcleo VAZIA já a recusa; L2 é defesa adicional | — | L1 + L2 |
| Painel, `concluir-continuidade` (`continuidade.ts:100`) | não existe | sim | conclusão de continuidade. Não consulta assinatura nem provedor: exige `PENDENTE_PROVEDOR`, que a matriz proíbe; L2 é defesa adicional | — | L1 + L2 |
| `POST /api/admin/assinatura/checkout` (`cobranca.ts:170`, `ofertas.ts`) | sim | sim | contratação, Fundador | L1 | L1 + L2 |
| `POST /api/admin/creditos` (`compra.ts:82`) | não existe | sim | pedido pago | — | L1 + L2 |
| Painel, cortesia (`desenvolvedor/creditos.ts:81`) | não existe | sim | crédito gratuito | — | L2 |
| `POST /api/integracoes/asaas/webhook` (`webhook-asaas.ts:96`) | sim | sim | evento, via `sincronizacao.ts:191`, antes de resolver a empresa | L1 (503 sem configuração) | L1 + L2, sem INSERT |

**Classe C2: controle operacional de acesso.** **Não há recusa técnica aqui.** L2 não alcança estes caminhos, e os detectores só veem depois.

| Caminho | Controle | Aquisição e prova | Continuidade |
| --- | --- | --- | --- |
| SQL direto e scripts (`assinatura-*`, ensaios, `creditos-manutencao`, `creditos-corte-legado`) pelo Shell ou com credencial de banco | Operações de negócio proibidas em production; só as ações autorizadas do runbook (aplicadores, conferidores, RC). Shell e credencial só com Felipe | Antes do P1: declaração de quem tem acesso ao workspace do Render e à credencial do banco, e `ipAllowList` do banco, se aplicável | Repetida em R3 e em cada P9. Vale igual em `bb65640a`, em rollback e depois do P8 |
| Painel do provedor e outro integrador | Proibido criar assinatura, cobrança ou checkout; cancelamento só por RC-E (§9.2.5). Sem chave entregue a serviço | Declaração do provedor por ponto (§9.2.2) | Idem |
| Env e serviço no Render (ligar flag, pôr chave, criar cron de renovação, manutenção de créditos ou vigia) | Só Felipe; nada disso enquanto a dívida estiver aberta. Agentes sem operação em production | Lista de serviços e rótulos de L1 antes do P1 | R3, R1, P9. Deploy na janela: D-OP-5 e B-22 |
| Crons existentes, avisos `crn-dbkt25m7bikc73fqhlh0` e reconciliação `crn-dbbjbt0u01pc73e0a3m0` | D-VZ-6 | Suspensão **e** prova de que a execução ativa terminou: suspender a agenda não prova drenagem | R1 e P9 |

Limite assumido: um ato humano deliberado com acesso legítimo não é impedido. O que existe é redução de quem pode, registro e detecção.

**Classe C3: fora por pré-condição de domínio.** Cada linha nomeia a pré-condição que o código realmente exige e o que a garante; não se presume que toda pré-condição seja um objeto VAZIA. Com a matriz em PASS, estas entradas não criam nem alteram estado do domínio. Se a garantia cair, a classe cai junto: é FALHA da matriz ou de L1. Dado preservado derruba a garantia de propósito, e aí vale a "C3 com LDT" da §9.2.5.

| Entrada | Pré-condição real | Garantida por | Evidência |
| --- | --- | --- | --- |
| Painel, estender teste e conceder exceção | Assinatura existente | `empresa_assinaturas` VAZIA | "Empresa sem cobrança", `servico.ts` nas duas árvores |
| Painel, `revogar-excecao` | Exceção vigente de tipo revogável; **não exige assinatura** | Exceções só em estado terminal (§9.2.2), inclusive em `bb65640a` e em rollback, onde é a única barreira do aplicativo | `revogarExcecao`, `servico.ts` nas duas árvores: recusa revogada, vencida e `EXTENSAO_TESTE` |
| `POST /api/cadastro/confirmar` (`confirmarCadastro`), nas duas árvores | `PENDENTE` não expirado com o link. **Sem L1 e sem L2** | Matriz: nenhum `PENDENTE` não expirado do P3 em diante; L1 na rota do pedido impede novo | `publico.ts`: pedido inexistente, expirado ou não `PENDENTE` devolve link inválido, sem escrita em `cadastros_publicos` |
| Arrependimento (Gestão e painel) | Assinatura | `empresa_assinaturas` VAZIA | `arrependimento.ts:125,238` |
| Encerramento e devolução | Assinatura paga e provedor | `empresa_assinaturas` VAZIA, L1 | `devolucao.ts` ("Não há assinatura paga") |
| Cancelamento, sincronizar cobrança, liberar intenção, recuperar vínculo | Provedor configurado | L1 (`ASAAS_API_KEY` ausente) | `cobranca.ts`, `desenvolvedor/cobranca.ts`, `comercial.ts`: recusa sem provedor |
| Devolução de crédito e operações sobre pedido | Pedido existente | `ia_credito_pedidos` VAZIA | `creditos/devolucao.ts:71`, `creditos/operacao.ts` |
| `POST /api/integracoes/resend/webhook` (`receberWebhookResend`), nas duas árvores | `RESEND_WEBHOOK_SECRET` configurada, assinatura Svix válida **e** linha com o identificador externo: renovação `AVISADA` ou aviso `ENVIADO` | `assinatura_renovacoes` e `assinatura_avisos` VAZIAS. L1 não cobre esta entrada: não lê essa variável | `renovacao-entrega.ts:81–108,117–153`, `avisos-repositorio.ts:115–134` |
| Processamento de evento, `after()` do webhook | Evento registrado | `cobranca_eventos` VAZIA; webhook em C1 | Só depois do webhook |

**Quem altera os objetos CLASSIFICADA,** lido em `lib` e `app` das duas árvores, sem contar testes e o harness de testes:

| Objeto | Escritores | Classe |
| --- | --- | --- |
| `assinatura_isencoes` | Nenhum no aplicativo; só scripts de ensaio | C2 |
| `empresa_excecoes_comerciais` | `estenderTeste` e `concederExcecao`; `revogarExcecao`. O gatilho da 067 só admite a revogação e recusa DELETE; vencimento e `EXTENSAO_TESTE` são terminais pelo serviço, não pelo gatilho, e SQL direto fica em C2 | C3 |
| `empresa_documento_continuidades` | `registrarContinuidade` e `concluirContinuidade`, as duas só em `753e065d` | C1 |
| `cadastros_empresas` | `cadastrarEmpresa` (`publico.ts`) | C1 |
| `cadastros_publicos`, novo pedido | `processarPedidoCadastro`: `SUBSTITUIDO` do anterior e INSERT, depois da rota | C1 |
| `cadastros_publicos`, fim do envio | Mesma função, depois do e-mail: `SUBSTITUIDO` na falha, contador de envios no sucesso. Trabalho em curso: o término é prova do B-16 antes do P3 | C1, com B-16 |
| `cadastros_publicos`, confirmação | `confirmarCadastro`: `SUBSTITUIDO` (conta já existe, sem auditoria) ou `CONFIRMADO` (cria identidade e sessão, com auditoria) | C3 |

**O inventário vale para estas duas árvores.** A candidata final repete o inventário, entrada por entrada; nova entrada sem classe reprova.

**E5 sem manutenção.** Proibido neste ramo, salvo se o B-11b provar que é necessário **e** a L2 estiver provada no artefato `M` **e** a L1 for lida antes de abrir.

**Demonstrações exigidas.** Na E0, em staging ou PG descartável: L2 nas entradas C1 com ambiente de production simulado e sinais contraditórios; pré-condições C3, inclusive `revogar-excecao` em linha terminal e `confirmarCadastro` com pedido expirado, nas duas árvores; L2 nos pontos de entrada guardados, com a linha presente, inclusive callback e reentrega autenticados do Resend com aviso `ENVIADO` e renovação `AVISADA`, sem mudança de linha nem auditoria; contingência da §9.2.5. Na preparação da E1, em production: aquisição de C2 e leitura de L1. **Faltando alguma, este ramo não serve.**

#### 9.2.5 Falhas, recuperação contida e saída do ENC

Substituem, no ramo VAZIO, os termos "B-14 disponível" e "reconciliação da janela". VSC e contenção do ENC não mudam.

**Três registros separados.** **Reabertura técnica:** manutenção OFF, pela tabela de saída. **Cancelamento da promoção:** decisão, que pode vir antes da reabertura. **Fechamento do incidente:** encerramento definitivo, em uma das variantes abaixo. Um não implica os outros, e nenhum fecha a D-COBRANCA-LIVE nem libera cobrança.

**Resposta imediata a perda de barreira ou a G-VAZIO sem PASS, com o sistema aberto.** A contenção do ENC é obrigatória, sem depender de L1 ou L2, que podem ser justamente o que falhou:

1. Manutenção ON, consumidores pausados, crons suspensos.
2. Ler artefato em execução, rótulos de L1, serviços e acessos de C2.
3. R1, ou F-C se não houver leitura.
4. Se foi só a barreira, sem dado novo: repor o alvo fechado (por RC, se exigir env ou deploy), VSC, S e reabrir. Se houve dado: F-A, se nada foi escrito pela promoção; senão, F-B.

**Ramos.**

- **F-A, falha antes de qualquer escrita (P1 a P3).** Nenhuma migration. Promoção cancelada; D-COBRANCA-LIVE vira pré-requisito. O dado encontrado é preservado e tratado pelo dono; não se remove para "voltar ao vazio". Com dado, a saída é a linha "dado encontrado antes de escrever" da tabela; RC só se houver ação a fazer em production.
- **F-B, falha depois de escrever (P4 em diante, R1, R2, P9).** Estado **inseguro** e contido. Preservar saída, evidências e os dados novos antes de qualquer ação. Felipe decide por escrito entre correção para frente, com tratamento do dado encontrado, e recuperação homologada para aquele estado, ambas por RC. **Não há reabertura por tempo nem pela promessa de uma r3.**
- **F-C, leitura impossível (banco danificado, privilégio perdido, sem saída).** Resultado INCONCLUSIVO. Não se declara ausência de perda. Se a causa for configuração ou privilégio, corrigir por RC e reler. Se não for: preservar o que existir; restaurar **em destino isolado** o ponto escolhido, pelo caminho provado no B-12, e rodar o conferidor lá; aplicar o critério de cobertura.
- **Restore e down nunca apagam a descoberta.** Antes de down ou restore: R2, ou F-C se não for legível. Havendo dado de cobrança no intervalo, ele é exportado e preservado antes, e o caminho é o F-B. Contar zero **depois** do restore não vale como prova.

**RC, recuperação contida: a única exceção ao R3.** Permite deploy, env, down, restore ou cancelamento externo (RC-E, abaixo) **sem** G-VAZIO PASS, para repor a barreira sem dado novo ou para sair de F-A, F-B ou F-C quando houver ação a fazer. Exige todos:

1. Sistema contido, ou recontido antes.
2. Autorização A-VZ-3 nomeando alvo, ação, artefato e evidência esperada, para aquela ação.
3. Evidências e dados novos preservados antes.
4. Nenhuma liberação comercial. O **alvo fechado** da L1 não muda: a RC pode corrigir um valor efetivo divergente para fechá-lo (desligar flag, retirar chave), nunca o contrário. Nunca abre a L2 nem liga flag, chave ou cron gravador.
5. Depois da ação: identificar o estado efetivo, VSC e conferidor no prefixo efetivo, sem assumir PASS.

RC não pode obter zero eliminando dado. Ela não serve para promoção, ativação nem correção sem relação com a falha.

**RC-E, cancelamento externo.** É a única mutação admitida no provedor. Quem faz é Felipe, no painel do provedor; a chave não entra no web nem em serviço, então nada se habilita para o aplicativo. Sem conta no provedor, não se aplica.

1. A-VZ-3 nomeia conta, ambiente, tipo e identificador do objeto, a ação e a evidência esperada. A ação é só cancelar: nunca criar, reativar ou alterar valor.
2. Antes: listagem completa (§9.2.2) e o objeto registrados na evidência.
3. Depois: releitura do objeto e nova listagem, mostrando identidade, cancelamento e nenhuma próxima cobrança.
4. Resposta incerta ou releitura divergente: contido, sem repetir. Nova tentativa só depois de reler e com nova autorização.
5. Fila e reentregas: eventos pendentes listados na evidência. O webhook segue fechado, então nada é processado; o que ficou pendente entra no TD e na dívida. Fila que não possa ser conferida = contido.
6. Estorno e devolução ficam fora: decisão própria de Felipe.

Sem autorização nomeada, ou se o painel não permitir cumprir estes passos, o estado fica contido até uma entrega própria de recuperação externa.

**Ponto S: estado atual e histórico, nesta ordem.** Aceitar risco histórico não dispensa a segurança atual, e a releitura atual não apaga o histórico.

**Base, exclusiva.** Havendo LDT vigente registrada, a base é LDT; sem ela, é VAZIO. Com LDT vigente não existe `A-VAZIO`, sejam quais forem as linhas. A LDT só se registra se houver linha fora do vazio ou ocorrência de auditoria proibida a tratar.

**Função de conformidade atual.** É uma só, para S, P7, P8, P9, R1 e R3. Em ordem:

1. **Comum às duas bases:** estrutura no prefixo efetivo, papel e RLS, barreira restabelecida, estados terminais de exceções e continuidades, regras de `cadastros_publicos`, nenhum objeto não admitido com linha. Falhou: `A-FALHA`.
2. **Domínio:** para objeto nominalmente na LDT, "exatamente as linhas da LDT" **substitui** a exigência da matriz, só para ele. Os demais seguem a matriz.
3. **Auditoria:** ocorrência proibida desde o corte do P1 reprova, exceto as identificadas uma a uma na LDT. Não há novo corte.
4. **Resultado:** base VAZIO, `A-VAZIO`. Base LDT com LDT válida, `A-LDT`. Qualquer outro caso, `A-FALHA`.

**Histórico.** `H-COBERTO` exige ponto inicial conforme identificado, contenção contínua registrada desde ele e, se houve F-C ou perda de barreira, o critério de cobertura abaixo. Faltando, `H-NAO`.

| Estado atual | Histórico | Resultado |
| --- | --- | --- |
| `A-FALHA` | qualquer | `S-FALHA`. **Nenhuma decisão reabre** |
| `A-VAZIO` | `H-COBERTO` | `S-PASS` |
| `A-LDT` | `H-COBERTO` | `S-REG` |
| `A-VAZIO` ou `A-LDT` | `H-NAO` | `S-HIST`, com a base e o marcador **perda não descartada** |

Cada leitura tem um único resultado. O marcador não sai por releitura: só se resolve dentro da D-COBRANCA-LIVE.

**Depois do S.** Não conforme = F-B. O marcador aparece em todo relatório e não muda o resultado. R3 conforme vale só para mudança ordinária, nunca para promoção. Mudança de código com base LDT exige provar antes a guarda no código novo: rollback para código sem ela volta a `A-FALHA`.

**LDT, linha de base do dado tratado.** Fixada antes do S, depois de preservar o dado e a evidência. Por objeto: contagem, situação e hash de colunas estáveis, sem dado pessoal. Por auditoria: cada ocorrência tratada, com identificador da linha, ação e hora, ligada ao TD. Esse conjunto não vale como cobertura histórica. É válida só com TD concluído e guarda demonstrada. Mudança prevista no TD e autorizada gera nova LDT, vinculada a esse delta, sem substituir as anteriores. Qualquer outra mudança = F-B.

**C3 com LDT.** Preservar linha torna presente a pré-condição que sustentava a C3, e mudar a régua do detector não recoloca a barreira. O controle é a guarda em pontos de entrada, não entrada por entrada.

**Admitidos na LDT nesta entrega:** `empresa_assinaturas`, `cobranca_eventos`, `assinatura_fundadores`, `assinatura_contratacoes`, `assinatura_renovacoes`, `assinatura_avisos`, `assinatura_encerramentos`, `assinatura_comprovantes`, `assinatura_arrependimentos`.

**Não admitidos:** `assinatura_campanhas` e todas as tabelas `ia_credito_*`. Linha neles = `A-FALHA`, contido até entrega própria: carteira nova muda o motor de consumo de Convites, e o ledger tem escritores demais para este desenho.

**Pontos de entrada guardados.** Com L2, a recusa alcança **toda operação mutadora** de cada um:

| Ponto de entrada | Alcance, em `753e065d` |
| --- | --- |
| `operarComercial` (`/api/desenvolvedor/empresas/[id]`) | Todas as operações: teste, exceções, continuidades, `arrependimento-registrar`, `-comunicar`, `-concluir`, `recuperar-vinculo` |
| `operarCreditos` (`/api/desenvolvedor/creditos`) | Todas as mutadoras, inclusive `concluir_devolucao`, `concluir_cobranca_extra` e `resolver_bloqueio`. `simular_corte` é leitura e fica fora |
| `sincronizarCobrancaEmpresa` (`POST /api/desenvolvedor/empresas/[id]/cobranca`) | A função |
| `liberarIntencaoCobranca` (`POST /api/desenvolvedor/empresas/[id]/cobranca/pendencias`) | A função. O `GET` da mesma rota é leitura e fica fora |
| `/api/admin/assinatura/` `arrependimento`, `cancelamento`, `checkout`, `devolucao` | Métodos mutadores |
| `/api/admin/creditos`, `/api/admin/creditos/devolucao` | Métodos mutadores |
| `receberWebhookResend` (`POST /api/integracoes/resend/webhook`, nas duas árvores) | `registrarFalhaEntrega`: renovação `AVISADA` para `REVISAO` ou, sem renovação correspondente, por `registrarDevolucaoAviso`, aviso `ENVIADO` para `DEVOLVIDO`, com as auditorias. A recusa é o primeiro passo da transação, antes de localizar linha, e responde 503, nunca 2xx. Autenticação, corpo inválido e evento que não é de falha seguem com as respostas atuais |
| Webhook do Asaas e cadastro | Já em C1 |

A guarda fica nas funções, não na rota inteira: `PATCH` de cadastro, implantação, suspensão e representação em `/api/desenvolvedor/empresas/[id]` não são operações comerciais e seguem como estão.

**Escritores fora desses pontos.** Três casos, cada um com seu controle:

- **Execução por operador:** crons e scripts de renovação, avisos e reconciliação ficam em C2.
- **Trabalho já iniciado:** `after()` do webhook do Asaas, atrás dele, e pós-commit (`comPosCommit`, `enviarCopiaComprovante`, envio da entrega de renovação) têm o término provado pelo B-16 antes do S; a LDT é fixada só depois.
- **Entrada externa futura:** callback ou reentrega do Resend não é trabalho drenável, porque pode chegar a qualquer momento depois do S. O controle é a guarda, sem depender de `RESEND_WEBHOOK_SECRET`; L1 não muda e nenhuma configuração é alterada.

Escritor de objeto admitido sem ponto guardado nem C2, no inventário da candidata, tira o objeto da lista de admitidos. Esse inventário parte dos escritores, não das rotas já conhecidas, e inclui as rotas públicas de integração.

**Falha de entrega não registrada.** Com a L2 fechada, aviso preservado segue `ENVIADO`, ou renovação `AVISADA`, mesmo que o e-mail tenha voltado. O provedor pode esgotar as reentregas recusadas ou desativar o endpoint. Essas linhas não provam notificação. A conciliação fica para a entrega que abrir a L2, dentro da D-COBRANCA-LIVE.

**Efeito na reabertura, por renovação `AVISADA` preservada.** Ele existe já na reabertura técnica, não só na abertura comercial:

- **Tela da Gestão** (`AssinaturaAcoes.tsx:118–123` em `753e065d`, `:104–114` em `bb65640a`): continua anunciando a data, o valor futuro, que o aviso foi enviado e que é possível cancelar antes da renovação. Não mostra a necessidade de revisão, mesmo com a data vencida, com o provedor ausente ou com o cancelamento recusado pela L2.
- **Fila do painel** (`renovacao-operacao.ts:53–62`, em `753e065d`): seleciona `REVISAO`, `AVISANDO` com problema e `APLICANDO` parado. `AVISADA` não gera alerta.

Aviso `ENVIADO` não tem esse efeito: nenhuma tela o lê, e o motor não o reenvia.

**Promessas visíveis, por assinatura preservada, com ou sem `AVISADA`.** As telas seguem prometendo ações que a guarda recusa, mesmo com os botões ocultos por cobrança indisponível. Exemplo nas duas árvores: `AssinaturaEncerramento.tsx:148–151` anuncia cancelamento, restituição integral nos 7 dias e, no anual, encerramento antecipado com devolução proporcional; esse pedido é o `POST /api/admin/assinatura/devolucao`, recusado pela guarda. O exemplo é ponto de partida, não limite: o TD inventaria, no artefato efetivo e para o estado de cada linha, as promessas visíveis e os pedidos bloqueados.

**Decisão de Felipe antes do S, por renovação `AVISADA` e por assinatura preservada.** Uma destas, registrada no TD com o critério da VSC da empresa afetada:

| Opção | O que é | Critério da VSC |
| --- | --- | --- |
| (a) Aceitar | A comunicação e a fila ficam como estão, com o efeito declarado | Tela igual à descrita no TD |
| (b) Atender fora da ferramenta | Comunicação ou atendimento à Gestão, com canal e conteúdo registrados. Diz como receber e encaminhar o pedido, sem chamar entradas guardadas e sem prometer execução por RC-E | Tela igual à descrita no TD, e registro da comunicação |
| (c) Corrigir a apresentação | Artefato próprio por RC, antes da reabertura | Tela nova conferida no artefato efetivo |

Sem a decisão, o TD não fecha. Corrigir a linha é outra coisa: segue RC, autorização própria e nova LDT. Esta entrega não marca `REVISAO` automaticamente. Devolução e estorno dependem de decisão e autorização próprias, e o RC-E não se amplia para eles.

**Código sem a guarda, inclusive `bb65640a` e rollback.** Base LDT = `A-FALHA`. Contido até um artefato com a guarda chegar por RC, com identidade e ensaio próprios; a prova de `M` não se herda. A promoção continua cancelada ou encerrada.

A guarda é demonstrada com a linha presente, em staging ou PG descartável, no artefato efetivo. Enquanto a guarda bloquear o arrependimento, o cancelamento e o encerramento antecipado com devolução pela ferramenta, o TD registra o canal de atendimento fora dela, por decisão de Felipe; esse canal não chama as entradas guardadas, e cancelamento no provedor só por RC-E.

**TD, tratamento do dado.** Todos:

1. Decisão escrita de Felipe, por linha: preservar ou corrigir para frente. Nunca apagar para voltar ao vazio.
2. Nenhum efeito futuro sem dono: provedor listado (§9.2.2) sem assinatura, cobrança ou checkout capaz de cobrar, ou cancelados por RC-E; fila de webhooks conferida; crons gravadores suspensos.
3. Compatibilidade: o código efetivo opera com as linhas encontradas, e a VSC inclui a empresa afetada, com os critérios dos itens 6 e 7.
4. Só objetos admitidos, com a guarda demonstrada no código efetivo.
5. Pós-commit do incidente com término provado.
6. Avisos `ENVIADO` e renovações `AVISADA` preservados listados, com a falha de entrega fora do registro enquanto a L2 estiver fechada. Para cada renovação, o efeito na tela e na fila e a decisão de Felipe, com o critério da VSC (§9.2.5, "Decisão de Felipe antes do S").
7. Para cada assinatura preservada, as promessas visíveis e os pedidos bloqueados no artefato efetivo, e a decisão de Felipe, com o critério da VSC (§9.2.5, "Promessas visíveis").

**Barreira restabelecida.** L1 no alvo fechado, lida por rótulo; C2 reafirmado; crons suspensos; artefato em execução identificado; L2 provada, se o código for `M`; declaração do provedor.

**Precedência sobre o §9.1.** "G-VAZIO sem PASS" deixa de classificar como inseguro **só** com `S-REG` ou `S-HIST` e VSC aprovada. Todos os demais critérios de inseguro do §9.1 passo 3 continuam valendo: combinação incompatível, migration parcial, health 503, regressão e verificação falhada. Assim, o passo 6 do §9.1 continua sendo a regra: só sai de contenção o estado que resultar seguro.

**Saída do ENC por estado efetivo.** Em todas, a barreira comercial continua e nenhuma libera cobrança. Sem a condição, o sistema fica contido. Em qualquer linha com `H-NAO`, vale a linha do `S-HIST`.

| Estado efetivo | Condição da reabertura técnica | S exigido | Fechamento do incidente | Promoção |
| --- | --- | --- | --- | --- |
| **Sucesso:** E6 e E7 concluídos no prefixo final (091 pode estar adiada por D-OP-4), domínio vazio | §9.1 passo 3 "seguro", VSC | `S-PASS` no prefixo final | `E-V` | Concluída; dívida comercial aberta |
| Cancelada antes de escrever, domínio vazio | Identidade conferida, VSC do código anterior | `S-PASS` no prefixo inicial | `E-V` | Cancelada |
| Parada ou cancelada depois do E3, E5 ou prefixo parcial do E6 compatível, domínio vazio | §9.1 passo 3 "seguro", VSC | `S-PASS` no prefixo efetivo | `E-V` | Nova janela por decisão |
| Prefixo incompatível ou migration parcial | RC até um estado compatível; depois a linha aplicável | Conforme a linha | Conforme a linha | Conforme a linha |
| Depois de down ou restore, domínio vazio | VSC | `S-PASS` | `E-V` | Nova janela por decisão |
| Dado encontrado antes de escrever (F-A) | Barreira restabelecida (RC, só se houver ação), TD, LDT, VSC do artefato efetivo | `S-REG` | `E-D` | Cancelada; D-COBRANCA-LIVE é pré-requisito |
| Dado depois de escrever (F-B) | RC concluída até estado compatível, barreira restabelecida, TD, LDT, VSC | `S-REG` | `E-D` | Encerrada; D-COBRANCA-LIVE com prioridade |
| Estado atual `A-VAZIO` ou `A-LDT`, intervalo sem cobertura | Barreira restabelecida, VSC e decisão escrita de Felipe aceitando **"perda não descartada"**, com a comunicação da §9.1. Com base LDT, também TD e LDT | `S-HIST` | `E-P` | Cancelada ou encerrada |
| `A-FALHA` | **Não há saída.** Nem aceitação de risco reabre; RC até cair em outra linha | `S-FALHA` | Aberto | Cancelada |

**Encerramento definitivo, por variante.** Sempre com a declaração do provedor registrada.

- `E-V`: `S-PASS`, P7 e P8 conformes.
- `E-D`: `S-REG`, P7 e P8 conformes, TD concluído.
- `E-P`: `S-HIST`, P7 e P8 conformes à base dele, mais a decisão de Felipe. Fecha o incidente por decisão, sem afirmar ausência de perda; P7 e P8 não provam o intervalo, e o marcador passa à D-COBRANCA-LIVE.

Em `E-D` e `E-P`, o P9 segue a função de conformidade até a dívida fechar. Nova janela só depois da D-COBRANCA-LIVE. P7 ou P8 não conforme depois da reabertura = F-B, com recontenção.

**Critério de cobertura do F-C.** Intervalo = da última leitura legível com PASS até a nova leitura. "Sem perda de cobrança" só com **todos**:

1. **Barreira:** registro contínuo no intervalo de manutenção, consumidores e crons; eventos do Render sem deploy nem mudança de env não registrados; C2 reafirmado para o intervalo, porque logs de C1 e eventos do Render não auditam SQL direto nem ato humano no provedor.
2. **Ponto restaurável:** conferidor PASS no destino isolado, no ponto restaurado, com hora conhecida.
3. **Entradas:** logs do web cobrindo sem lacuna, do ponto restaurado até o fim, todas as entradas C1, sem escrita aceita. Lacuna ou retenção menor que o intervalo reprova.
4. **Externo:** sem conta do provedor, declaração; com conta, listagem completa (§9.2.2) ao fim do intervalo, cobrindo operações incertas.

Faltou um: **"perda não descartada"**. Declaração ou log acessível, sozinhos, não bastam, e o PASS do banco restaurado não prova o intervalo inteiro.

**Contingência comprovada antes da janela:** B-12 com leitura do conferidor no destino isolado; retenção de logs do web maior que janela + ENC, medida; acesso a eventos do Render; declaração do provedor exequível. Se faltar, o ramo VAZIO não serve.

#### 9.2.6 D-COBRANCA-LIVE: gate de ativação

**Dono:** Felipe. **Regra:** vale para qualquer dado no ambiente, chamado de "teste" ou não. Enquanto aberta, os caminhos abaixo seguem bloqueados pelos controles da §9.2.4 e a reabertura técnica não os libera.

**Dependentes:** cadastro e criação de teste; piloto e conversão; contratação; campanha 090 e concessão LEGADO (D-COM-4, primeira data e −47); créditos pagos, cortesia, consumo e franquia por plano; credenciais e integrações que habilitem criação externa (chave, token e webhook do Asaas); crons gravadores (avisos, renovação B-9/E8c, manutenção de créditos, vigia).

**Fecha somente com:**

1. Procedimento implementado, revisado, ensaiado e entregue para o código, schema e runtime efetivos em production naquele momento. Pode ser o B-14 adaptado ou alternativa equivalente com cobertura revisada.
2. Cobertura de janela e de restore; critério de retomada; eventos órfãos e tardios; idempotência; fila; avisos. Toda LDT e toda "perda não descartada" registradas na §9.2.5 entram nesta cobertura. A entrega é conciliada antes de retomar qualquer processador que use `AVISADA` ou `aviso_enviado_em` como pré-condição, porque eles não provam notificação; verifica-se também o estado do endpoint do Resend e o que ainda é recuperável.
3. Os achados pendentes da nova base r2 tratados: falha técnica não selável, admissão e H-completa, contenção e crons, schema, runtime.
4. Artefatos e evidências com hash, em manifesto versionado; mudança relevante de código, schema ou runtime invalida o manifesto.
5. **Entrega própria de abertura da L2,** revisada, que define quem valida o manifesto, o vínculo com a identidade efetiva e a invalidação, com recusa antes de efeito. Ensaio: manifesto ausente ou divergente, identidade contraditória, runtime ou schema alterado. Até ela existir, a L2 não abre.
6. Decisão sobre os caminhos C2 no novo estado (quem acessa, e como se detecta).
7. Autorização própria de Felipe para cada ativação. R3 PASS imediatamente antes.

**Recusa demonstrada vale para as entradas da L2.** C2 é controle operacional, com o limite declarado; a dívida não promete impossibilidade técnica de ativação manual.

**Consumidores que apontam para esta dívida:** §9/E8c, §9/E10, §9.1, §10, §11, §12, decisões A-VZ e, no B-27, `docs/CADASTRO_PUBLICO_E6_20261007.md`, `docs/PILOTO_GRATUITO_20261022.md`, `docs/LANCAMENTO_VENDA_20261011.md`, `docs/COBRANCA_ASAAS_SANDBOX_20261007.md`, `docs/PACOTES_CREDITOS_IA_20261022.md`, `docs/CRON_ASSINATURA_PRODUCAO_20261020.md`, `docs/AVISOS_ASSINATURA_EMAIL_20261020.md` e `docs/PLANO_RENOVACAO_AGENDADA_B9_20261025.md`. O vault é índice. O aceite da promoção técnica lista esta dívida como aberta, com os bloqueios persistentes.

#### 9.2.7 Efeito sobre o backlog

| Item | Efeito neste ramo | Condição ou limite |
| --- | --- | --- |
| B-14, entrega em production, H8/H9 | Fora da promoção | Código inerte em staging. Sem entrega nem execução. **Não é capacidade de recuperação pronta**; entra na dívida |
| B-23, B-23b, B-23e a B-23g, B-24, nova base r1/r2/r3, H-completa, cadeia Q | Suspensos | `CODIGOS_ANTIGOS` segue sem `bb65640a`. A recusa não é só a lista: `codigoNoAr` aceita antes a igualdade com a candidata informada; com a 105 declarada, `prefixoDoSchema` não admite production; o CLI confere código e schema antes da trava de avisos. Não omitir a 105 para forçar prefixo |
| B-11a, reentrega de webhooks do Asaas | Suspensa condicionalmente | Só com provedor e fila cobertos pelo G-VAZIO. Webhooks de Meta, Gupshup e Resend não entram nesta dispensa |
| **B-11b, health sob manutenção** | **Continua bloqueante** | Afeta deploy, E5/E5b, contenção e recuperação, com zero cobrança ou não |
| B-9, E8c | Prazo por carteira não aplicável enquanto o G-VAZIO vigorar | E8c pode ser adiada por decisão explícita (D-VZ-7) e fica **pendente de ativação**. B-9 segue pré-condição da campanha 090. Abertura LEGADO liga em D-COM-4, primeira data e −47. Não conta como concluída por processar zero casos |
| B-15 | Inventário legado de assinatura e Fundador com resultado vazio, condicionado ao G-VAZIO | Prova artificial de documento legado marcada não aplicável com justificativa, sem valer como prova geral. Continuam: compatibilidade estrutural da 091 (CHECKs de `cadastros_empresas`, `solicitacoes_acesso_empresa`, `empresa_representacoes`; lock de cinco tabelas; continuidades), origens futuras (`plataforma_empresas_cadastro`), D-OP-4, preservação, classificação do COMMIT e down |
| B-5 | **Pré-condição, ampliado** | Cobre os objetos da matriz, com 090–097, 100, 102–104 e 106–117 no alvo. A parte Fundador e Asaas resulta vazia e sem GET se não houver conta |
| B-19 | Mantido e ampliado | Candidata sem 102–104, 106–109, 112, 114, 116 e 117, com 105 presente (§2.9). Inclui L2 e compatibilidade de `bb65640a` com o schema do E3. **Rodada 40:** a exportação completa de `bb65640a` sobre a 093 é recusada (503); Felipe aceitou essa indisponibilidade em 09/11/2026 (D-B19-EXP), sem corrigir o inventário antigo. Estados, duração, dump/PITR e classificação "seguro com a exceção" estão na §10 e no ENC (§9.1, passo 3) |
| B-22 | Mantido, com rodada nova | Inventário do r20 não cobre os serviços novos (§2.9) |
| B-1 a B-4, B-6, B-8, B-10, B-12, B-13, B-16, B-17, B-21 | Sem mudança de requisito | Estado real na §11.2; B-16 e B-17 não encolhem: a empresa é real. Backup, restauração, contenção, health, VSC, composição e CI independem de cobrança |

`ASSINATURA_AVISOS_EMAIL` não precisa ser desligada para o G-VAZIO. O estado fica registrado e entra na D-VZ-6.

---

## 10. Recuperação por estágio

Separação obrigatória: **rollback de código** (deploy de um artefato anterior), **rollback de schema** (down de uma migration, que recusa quando há dados) e **restore** (PITR ou dump, que descarta tudo o que foi gravado depois do ponto escolhido). Instância única com disco: cada troca de código também tem indisponibilidade.

| Momento | Código | Schema | Restore | Dados produzidos que se perdem ou ficam órfãos |
| --- | --- | --- | --- | --- |
| Após E3 | não mudou | downs possíveis enquanto vazios; preferível manter (compatíveis, **com a exceção D-B19-EXP**: com a 093, a exportação completa de `bb65640a` fica indisponível; ver abaixo); **nunca o da 099** (rodada 21: aplicada antes da janela, possivelmente com convites avulsos) | desnecessário | nenhum relevante |
| Após E5 (sem E6) | voltar para `bb65640a` (`dep-dbmb1h142hec73e5toj0`; rodada 25, §2.9; as afirmações de compatibilidade desta linha foram feitas para `5bdd5ac4` e serão reavaliadas no B-19; histórico `5bdd5ac4`/`dep-dbj64imtlv9c73cb98jg`, rodada 23; `4ef9adb6`/`dep-dbi6k87lk1mc73feclu0` só como histórico: tiraria as telas de Convites) | manter E3 (e a 099, sempre) | desnecessário | convites avulsos continuam acessíveis (telas de `5bdd5ac4`); os registros de Convites gravados pela candidata **são lidos** por `5bdd5ac4` (inclusive `publicado`, validado por `conteudoSchema` no caminho público, `lib/convites/service.ts:632` em `5bdd5ac4`) e continuam compatíveis: o formato persistido não muda, a alteração de domínio preenche `local`, já aceito pelo código antigo, e biblioteca, consentimento e famílias são iguais; sem a 095 a candidata usa o motor legado (rodada 24, P3 da r23; análise estática do Astra, prova no PG isolado do B-19/§8.2); preços `PONTO` gravados não são lidos pelo código antigo (INFERÊNCIA); **exportação completa do aplicativo indisponível enquanto `bb65640a` rodar sobre a 093 (exceção D-B19-EXP, abaixo)** |
| Após E6 | **não** voltar o código sem antes desfazer 094/090 (e a 091, se aplicada: com ela, o código antigo passa a ter recusas de DV no INSERT — B-15) | down 091 → 100 → 097 → 096 → 095 → 094 → 090 (inverso do E6 da rodada 11) só sem dados (094 recusa com salão gravado/festas simultâneas; 091 recusa com CPF, `TITULAR_PF` ou continuidade; 090 recusa com campanha) | PITR para antes de E6/E5 se necessário | tudo o que o web gravou após o ponto: festas, contratos, pagamentos/webhooks, convites, arrependimentos, comprovantes. Restore exige recuperar o estado de cobranças pelo **procedimento persistente B-14** (o cron só detecta a divergência; em production termina em ROLLBACK) e comunicação a clientes |
| Após E8a/E8b | cron: artefato `7ce0916f` | — | — | nenhum (simulação) |

**Exportação completa com `bb65640a` sobre a 093: exceção D-B19-EXP (rodada 40).**

- **Decisão.** Felipe decidiu em 09/11/2026 **aceitar** a indisponibilidade, sem corrigir o inventário antigo (B-19 ampliado r2: `ambientes-locais/b19-ampliado-20261109/LEIA-PRIMEIRO-r2.md`, B19A-R2; o P3 B19A-R2-OP da revisão `REVISAO-INDEPENDENTE-R2-20261109.md` §1 pede este registro).
- **Comportamento.** O gerador de `bb65640a` recusa a exportação **inteira** com 503 `EXPORTACAO_INVENTARIO_DESATUALIZADO`, porque as 4 tabelas da 093 não estão no inventário dele. É fail-closed, sem perda de dado demonstrada.
- **Inventário da candidata.** A árvore de staging lista as 4 tabelas em `lib/exportacao/entidades.ts` (lido em `308dba9b`).
- **Estados afetados**, todos com a exportação completa indisponível enquanto durarem:
  1. a janela E3 → E5, com o código antigo rodando sobre o schema com a 093;
  2. parada ou ENC depois do E3 que mantenha o código antigo e o schema do E3: parada no E3, no E4/E4b ou antes do deploy do E5;
  3. rollback do código para `bb65640a` depois do E5, sem o E6, inclusive a parada segura no fim do E5 se o código voltar;
  4. qualquer outro encerramento que deixe `bb65640a` sobre um schema com a 093, **inclusive depois do E6**: o E6 não muda isso.
- **Duração.**
  - No caminho previsto (estado 1): do COMMIT da 093 no E3 até o E5 live. Os orçamentos somam até 50 min (E3 20 min, E4b 10 min, E5 20 min), mais o merge do E4, que não tem orçamento próprio.
  - Nos estados 2 a 4: **sem prazo**. A indisponibilidade dura até um código com a 093 no inventário ficar live (a candidata `M`) ou até uma entrega própria corrigir o inventário antigo, que a decisão não prevê.
  - O ENC registra início e fim (§9.1, passo 3).
- **Proteção.** O dump do E2 e o PITR do runbook continuam preservados e valendo em todos os 4 estados.
- **Classificação.** Na saída do ENC, cada um dos 4 estados é **"seguro com a exceção D-B19-EXP"**, desde que todas as outras verificações aplicáveis tenham passado (§9.1, passo 3). Este registro precede o uso de qualquer desses rollbacks ou encerramentos como estado compatível.
- **O que continua sem prova.** As 8 suítes PASS do E3 no B-19 não provam compatibilidade integral, nem o ciclo completo dos Convites gravados pela candidata e lidos no rollback.

**099 em qualquer recuperação (rodada 21):** a 099 foi aplicada em 31/10/2026, antes da janela; todo ponto de restore desta janela (backup do E2, PITR) já a contém, e o código live também depende dela (telas do E-2). Restore para antes de 31/10 ou down da 099 não fazem parte de nenhuma recuperação desta promoção.

**Ramo VAZIO (rodada 25):** as menções a B-14 nesta seção valem para o ramo COM-DADOS. No ramo VAZIO: R2 antes da recuperação, F-A, F-B ou F-C e RC da §9.2.5, e barreira comercial mantida. O G-VAZIO dispensa só a recuperação de cobrança; backup, restore e comunicação valem para os demais dados.

**Reconciliação depois de qualquer recuperação (rodada 2):** o cron de production só **detecta** divergências; não corrige. Depois de um rollback de código, de um restore ou de uma janela com webhooks perdidos, a correção do estado local de cobranças exige o procedimento persistente B-14 (reentrega/reprocessamento idempotente com conferência no Asaas e critério de encerramento). Restore sem B-14 deixa pagamentos reais sem registro.

**Histórico (25/10–30/10):** `67e35812` (`dep-dbd7knt9fdbs73anitt0`) deixou de ser o artefato imediatamente anterior: a recuperação de código de primeira linha era `dep-dbetngivcj2c73e4reeg` (`00d3019a`, live desde 10:47:24Z, sem aceite logado registrado). Qualquer uso exige autorização e revalidação de compatibilidade com o schema do momento. **Rodada 18:** production recebeu a #274 em 30/10 (`4ef9adb6`, `dep-dbi6k87lk1mc73feclu0`, live 10:07:38Z); a recuperação de código de primeira linha passava a ser esse deploy (histórico; **rodada 23:** primeira linha `dep-dbj64imtlv9c73cb98jg`/`5bdd5ac4`, §2.8), e `dep-dbetngivcj2c73e4reeg` virava segunda linha. A diferença `00d3019a..4ef9adb6` são 8 arquivos de painel e roteiros de UI, sem `lib/` nem migrations (§2.7).

---

## 11. Candidata, escopo e bloqueios

**Candidata: NÃO congelada.** Referência de trabalho atualizada na rodada 8: `54598a921875e7102a689f526f7a6687cf8d2d4f` (#237), árvore `75b186068ac714034802a9334958b2adb2eebaed`; antes `05a9df63`/`0e6a5f10` (rodada 4) (composição com production verificada = mesma árvore). A referência anterior `d29a292a`/`fb88ff5e` vale para as evidências das rodadas 1–3. Staging avançou quatro vezes durante esta preparação: mais um motivo para congelar só depois do backlog. Motivos concretos para não congelar:

1. A trilha operacional exige código novo **na própria árvore** (aplicadores de production 092–094/099/100, integridade composta, testes no CI): a candidata final necessariamente terá outro SHA.
2. A #234 (agenda com um salão) não está homologada; o aplicador de staging da 100 foi entregue pela #236, mas a aplicação em staging e a homologação estão pendentes, e o aplicador de production da 100 não existe.
3. Decisões abertas que mudam o que é publicado: exposição das minutas com marcadores e da marca iA.Fest (D-COM-1); site iA.Fest sem PR (D-COM-2); origem/pool (D-CFG-1/2).

**Escopo recomendado:** promoção ampla da árvore de staging (todos os módulos "candidato" da §3), com **todas as flags comerciais desligadas**, 098 fora, e agenda com um salão incluída **somente depois** de homologada em staging com a 100. Corte alternativo, se Felipe quiser antecipar: não há corte limpo da agenda (a #234 já está mergeada sobre a #211); cortar exigiria revert em branch própria e nova homologação — não recomendado.

**Dependências bloqueantes (técnicas):**

- B-1 aplicador de production 092–094 + bloco + testes;
- B-2 aplicador de production 099 (padrão 097) com precheck da versão do contrato e conferência de dono (**usado em 31/10/2026**: 099 aplicada em production pelo E-1 #288; rodada 22);
- B-3 aplicador de production da 100 e uso da integridade composta 094+100 nos aplicadores de production (a parte de staging veio na #236);
- B-4 mecanismo de entrega dos aplicadores do grupo A antes do código (D-OP-2);
- B-1 com **execuções separadas 092/093 (E3) e 094 (E6)** e prova de que E3 não alcança a 094;
- B-5 conferência somente leitura do estado 089–097, 099 e 100 (098 excluída) em production (E1);
- B-11b, B-25, B-26 (ramo VAZIO, §9.2) — bloqueiam a janela; B-11a e B-14 só no ramo COM-DADOS (rodada 25);
- B-12 restauração provada do backup — bloqueia E0;
- B-17 acesso de validação sob contenção (VSC) comprovado em staging — bloqueia E0;
- B-15 inventário de DV legado antes da 091; B-16 drenagem;
- B-6 CI chamando os testes de 090/091/096/097 (aplicadores e blocos) e os novos;
- homologação da 100 e da #234 em staging; revisão independente deste plano.

**Dívida de ativação (rodada 25):** D-COBRANCA-LIVE (§9.2.6) não bloqueia a promoção técnica no ramo VAZIO, mas bloqueia teste, venda e crédito pago em production depois dela. A D-VZ-2 prevalece sobre a frase seguinte: nenhuma pendência comercial libera ativação com a dívida aberta.

**Pendências comerciais (separadas; não bloqueiam a promoção técnica com as flags comerciais off, exceto o prazo de B-9 da D-COM-4):** textos finais sem marcadores e novo CNPJ; aprovação do catálogo de créditos; agendamento da renovação Fundador (B-9) e visibilidade do benefício; prova de e-mail V6 para comprovante; vigia de arrependimento; Asaas de production para créditos.

### 11.1 Estado do backlog em 30/10/2026 (rodada 17; R = registros do vault, salvo indicação)

| Item | Estado |
| --- | --- |
| B-1…B-6 | aprovados nos clones de origem; **composição sobre staging não aprovada** (rodada 18, R17-F3). Registro do vault em 30/10: consolidação **PAUSADA** por conflitos com a 107/108, o B-6 fora, aguardando decisão de Felipe. Felipe escolheu, em 30/10, que outra sessão siga com ela; os arquivos do clone `kidmais-manager-consolidacao-b1-b6-20261030` mudaram entre 10:15 e 10:30Z, com os conflitos resolvidos segundo o `docs/CONSOLIDACAO_B1_B6_20261030.md` do clone (lido, não registrado no vault, sem CI nem revisão). O núcleo 092–094 e os blocos herdam a 107/108 (o núcleo recusa a 108 parcial também em production). B-1, B-3, B-4 e B-5 pedem revisão focal nova |
| B-9 | staging ENCERRADO 29/10; production do B-9 (PUTs, janela perdida, 109) aprovado LOCAL e #271 em staging; o aplicador 109 de staging aprovado LOCAL, sem commit |
| B-11 | pesquisa feita; health × manutenção segue como teste B-11b |
| B-12 | pendente (operação autorizada) |
| B-13 | a confirmar: a 100 está aplicada em staging desde 25/10 (`PASS_CORPO_100`, R); não achei registro da homologação da #234 nem das provas do B-13 |
| B-14 | **staging:** H1–H7b; **H7b PASS 30/10** (LIBERACAO `2923488c` LIBERADA, CONFERIR/FILA 0), com desvio de deploy na janela; correção EVENTO_SEM_EMPRESA na #272. Faltam H8/H9 (LIMPEZA) e o F1 de production (sem conta Asaas). **Production: NÃO disponível** (rodada 18, R17-F2): `CODIGO_ANTIGO = '00d3019a'` (`lib/assinatura/recuperacao-execucao.ts:108`) não reconhece a base `4ef9adb6`, e o CLI recusa com `CODIGO_NO_AR_DESCONHECIDO` antes de abrir o PG (`scripts/recuperacao-pagamentos-producao.cjs:263-266`) → **B-23**. **Rodada 23:** a lista do B-23 (`00d3019a`, `4ef9adb6`) não inclui a base live `5bdd5ac4`, que também não cumpre a regra da lista (§2.8) → **B-23b**; production **NÃO disponível** de novo. O H7b é PASS histórico de staging, não prontidão de production |
| B-15 | pendente (parte do B-5/E1) |
| B-16 | **31/10/2026: desenho rev. 4.1 APROVADO (Astra); implementação LOCAL sem commit, rodada 1 REPROVADA pelo Astra (5 P2 + 2 P3) e rodada 2 LOCAL**: inventário sintático de iniciadores com gate de inicialização; cadeia que bloqueia em qualquer código ≠ 0; janela de DRENAGEM e tetos impostos; filas qualificadas; contadores em BigInt; sem exceção de xmin; `FECHAR` da cadeia do E3 antes da troca; testes sem banco, PG descartável N-1…N-17c + E-2/E-2b/E-2c + transição E3→E5b e mutantes 45/45; L local ≈ 10 s. Pendentes: E1-B16, ensaio A-B16-S, D-B16-1/3/4 e o (a) nos aplicadores (D-B16-5; até lá vale a regra (c)). Antes: parcialmente provado em staging: contenção + crons suspensos + drenagem (H7/H7b). **Lição: a trava de deploys falhou duas vezes** (H7: #269/#270; H7b: #273); em production precisa de mecanismo, não só aviso (B-22) |
| B-17 | pendente. **Hipótese a ensaiar** (rodada 18, R17-F3): o SSH do Render no serviço foi usado no passo 12 do H7b às 10:15Z, **com a manutenção já desligada** (09:51:45Z). Não prova HTTP por loopback sob manutenção, nem o 401 com origem aceita, nem cookies seguros; todas essas provas continuam pendentes |
| B-18 | fora (D-ESC-3) |

### 11.2 Estado do backlog em 05/11/2026 (rodada 25)

Presença de arquivo: VERIFICADA em `753e065d`. Revisões e estados: LIDOS em memória e vault; "sem registro" quer dizer que não localizei, não que não ocorreu. Prevalece sobre a §11.1 como estado atual.

| Item | Estado | Falta para o ramo VAZIO |
| --- | --- | --- |
| B-1, B-3 | Aplicadores 092–094 e 100 de production presentes em staging | Revisão focal sobre a composição: sem registro |
| B-2 | Usado: 099 completa em production | — |
| B-4 | Bloco do grupo A presente | Regerar da árvore final |
| B-5 | Bloco presente | Ampliar pela §9.2.2 e §9.2.7 |
| B-6 | `ci.yml` cita testes 090–097 | Reconferir na candidata |
| B-9 | Staging encerrado | Pendente de ativação (§9.2.7) |
| B-10, B-13 | A confirmar: sem registro | Confirmar |
| B-11 | Reentrega: suspensa condicionalmente. **B-11b sem resolver** (teste em staging, autorização própria) | B-11b |
| B-12 | Pendente: sem registro de prova | Prova, com leitura do conferidor no destino isolado |
| B-14 | Staging inerte, H8/H9 abertos | Fora do ramo; dívida |
| B-15 | Pendente | Reescopo da §9.2.7 |
| B-16 | **Não está em staging** (`scripts/barreira-drenagem.cjs` ausente de `753e065d`). Rodada 9 **REPROVADA** pelo Astra em 05/11 (3 P2; registro do vault) | Revisão, merge, A-B16-S, E1-B16, D-B16-1/3/4/5 |
| B-17 | Pendente | Prova em staging |
| B-19 | Pendente | Ampliado |
| B-21 | Definido na rodada 19 | Reconferir no B-5 ampliado |
| B-22 | r20 APROVADA em 03/11, A-B22-E sem registro de execução. O r20 esperava 6 serviços; há **8** | Rodada nova e A-B22-E |
| B-23*, B-24, nova base | Suspensos | — |
| B-25, B-26, B-27 | **Não existem** (§12) | Tudo |
| Composição e `C` | Não congelada; 66 conflitos (§2.9) | Resolver e congelar por último |

---

## 12. Backlog técnico gerado por este plano

| ID | Item | Tipo |
| --- | --- | --- |
| B-1 | `scripts/migration-092-094-production.cjs` no modelo 089-production (TLS de production, identidade no servidor, DIR próprio, `--backup`), `production` no `bloco-shell-092-094.cjs`, testes. **Duas execuções distintas**: uma limitada a 092/093 (argumento próprio, marcador próprio, autorização de E3) e outra só da 094 (E6); teste que prova que a execução de E3 nunca alcança a 094, inclusive com 092/093 já completas | implementação + revisão |
| B-2 | Aplicador de production 099 + comum (plano, estado parcial, dono, `--backup`, códigos 0–3, JSON); precheck acrescenta convites com `versao_contrato_id` fora do contrato da festa | implementação + revisão (rodada 21: **usado** — 099 aplicada em production em 31/10/2026 pelo E-1 #288) |
| B-3 | Aplicador de **production** da 100 (o de staging e a integridade composta `20261025_094_integridade_apos_100.sql` vieram na #236) e uso dessa integridade composta no aplicador de production da 092–094; rollback 100 coordenado com código | implementação + revisão |
| B-4 | Bloco autossuficiente de transferência dos aplicadores do grupo A conferidos por sha (ou decisão por deploy intermediário) | implementação + revisão (rodada 21: **só 092/093**; #293 LIVE em staging `5d2f710a`, 22 arquivos, 5 partes) |
| B-5 | Conferência somente leitura agregada de 089–097, 099 e 100 (098 excluída nominalmente) para production, mais a menor `primeiraDataRegular` das concessões Fundador confirmadas pela regra `primeiraRenovacaoRegular` (`renovacao-fundador.ts:53`), com cobertura de todas as confirmadas, a contagem de janelas de aviso já perdidas e parada com datas ausentes ou prazo vencido (prazo de B-9), sem dados de negócio identificáveis. **Rodada 14:** implementado LOCAL (clone `kidmais-manager-conferencia-b5-production-20261026`, re-revisão APROVADA COM RESSALVAS, P3 fechado local); lê o Asaas só por GET (primeiro vencimento; A1 ampliada); previsão de papel trocado vinculada ao CONFERIR da 089 do E1; **prazo em −47 implementado e APROVADO na revisão de 27/10 (diff `1a75cd43…`; rodada 15)**. **09/11 (B-5 ampliado, §9.2.7):** substituído pelo B-5 ampliado LOCAL (clone `kidmais-manager-b5-ampliado-20261108`, r9 APROVADA COM RESSALVAS, sem commit): sem leitura do Asaas (a leitura por GET acima não vale mais), 11 partes e um bloco por ramo (`CONFERIR-B5-COM-CONTA` / `CONFERIR-B5-SEM-CONTA`), prefixo ampliado e 105 por catálogo; ver a linha do E1 | implementação + revisão |
| B-6 | `ci.yml` com `migration-090/091/096/097.test.cjs`, `bloco-shell-090/091/096/097.test.cjs` e os novos | implementação |
| B-7 | Se D-COM-1 pedir: corte técnico para não publicar as minutas com marcadores em production | decisão + implementação |
| B-8 | G1 de production (inventário + G1-A/G1-B) e G2 (pool) com medição | operação autorizada |
| B-9 | Agendamento revisado da renovação Fundador, executando de hora em hora (D-B9-2; rodada 14); prazo: implantado e com primeira execução conferida antes de `menor primeiraDataRegular − 47 dias` (data de B-5; D-COM-5, rodada 14). **Rodada 14:** mergeado em staging (#240, #242); em production pela E8c; tratamento explícito das janelas já perdidas; a margem de 14 dias é antecedência de implantação e **não** garante o envio: a revisão de B-9 precisa provar que o agendamento de hora em hora cobre a janela de −33 a −30 (D-B9-5; a meia-noite do −30 continua sendo o limite real) e como a falha é detectada no mesmo dia; obrigatório antes de ativar a campanha 090. **Rodada 25: prazo por carteira não aplicável enquanto o G-VAZIO vigorar; pendente de ativação (§9.2.7)** | implementação + revisão |
| B-18 | 102 (apresentação dos salões) e 103 (categoria Serviços): **sem aplicador** (nem de staging nem de production) na árvore `9ea280ae`; estado em staging não verificado nesta rodada (sem leitura de banco). A candidata detecta a ausência (409 `RECURSO_INDISPONIVEL`; parcial = 503). **D-ESC-3 = (a), decidido por Felipe em 27/10/2026: fora desta promoção; estado da 102/103 no banco de production NÃO verificado (rodada 15: o B-5 não as consulta e o `check-migrations` só reconhece os arquivos).** **B-18a — conferência somente leitura da 102/103 (definida na rodada 15; a construir na janela própria, autorização própria de leitura de production, nunca dentro do E1):** 102 — as 13 colunas novas de `agenda_saloes` (`convidados_minimo` … `conteudo_versao`, migration `27de259d…`; 103 `990e48a0…`), as tabelas `agenda_salao_itens_catalogo`, `agenda_salao_itens` e `agenda_salao_fotos`, as funções `kidmais102_*` e os gatilhos `*_102_*`, por catálogo (`pg_attribute`, `pg_class`, `pg_proc`, `pg_trigger`); 103 — a linha de dados `adicional_categorias` com `codigo = 'SERVICOS'` (ausente; presente e ativa; presente fora do padrão: inativa, arquivada ou nome divergente, que o precheck da 103 recusa). Saída: só contagens e `AUSENTE`/`COMPLETA`/`PARCIAL` por migration, sem dados de negócio. Até ela rodar, o estado é **"fora do escopo; não verificado"**, nunca "ausência verificada". O código vai dormente (a candidata responde `RECURSO_INDISPONIVEL`); a 102/103 terão janela própria, com aplicadores de staging/production e homologação (a 102 depende da 093 e recusa a 098; a 103 só insere uma linha global). Não bloqueia esta promoção | janela própria (fora desta promoção) |
| B-10 | Corrigir comentários do inventário (`check-migrations.mjs`: 089–094 "nunca aplicada fora", 091 "NOT VALID") | documentação |
| B-11 | Confirmar reentrega de webhooks do Asaas sob 503/manutenção, risco de pausa da fila e se o health check do deploy atravessa o maintenance mode — **rodada 25: B-11b (health sob manutenção) continua bloqueando; B-11a (reentrega do Asaas) suspensa no ramo VAZIO, §9.2.7** | pesquisa + teste |
| B-12 | Prova de restauração do dump P1 num destino isolado autorizado | operação autorizada |
| B-13 | Ressalva P3 da revisão delta 4 da #234: provas da 100 para hold/remarcação, cfg distinta e unidades | testes |
| B-14 | Procedimento persistente de recuperação de pagamentos (reentrega/reprocessamento de eventos do Asaas, idempotência, conferência no Asaas, critério de encerramento), com autorização operacional própria — **bloqueia a janela no ramo COM-DADOS; no ramo VAZIO, fora da promoção e dentro da D-COBRANCA-LIVE (rodada 25)** | implementação + revisão |
| B-15 | Inventário somente leitura de documentos legados com DV inválido em `empresa_assinaturas` e prova em PG isolado do efeito do gatilho da 091 sobre a **candidata** (caminho normal: a 091 roda no E6) e sobre o código antigo (só para o cenário de rollback de código depois do E6); tratamento operacional decidido sem alterar dados silenciosamente. Alimenta a D-OP-4 (decidida no E1, confirmada no E5b): aplicar a 091 no fim do E6 ou adiá-la (rodadas 10–11). **Rodada 25: reescopo da §9.2.7, sem dispensar a compatibilidade estrutural da 091** | implementação + operação autorizada |
| B-16 | (31/10: rev. 4.1 aprovada; implementação LOCAL na rodada 2; ver §11) Barreira de escritores: inventário de todos os consumidores internos/agendadores do web, mecanismo validado em staging que impede novos inícios durante o intervalo crítico, drenagem conferida antes de cada migration e checkpoint E5b — **bloqueia a janela** se não validado | implementação + revisão |
| B-17 | Acesso de validação sob contenção: comprovar em staging um caminho que alcance a aplicação com a manutenção ligada, sem reabrir o tráfego público, servindo à leitura estrita (health, 401) e à navegação autenticada da §8.4 (corrigido na rodada 8: um GET por loopback no Shell prova só o **health**; a recusa 401 da rota administrativa depende da guarda de origem, que no Render exige `x-forwarded-proto=https` e Host igual à origem administrativa configurada — `lib/http/admin-origin.ts:62-70` — e responde **403** antes da sessão sem esses cabeçalhos; uma resposta 403 **não** satisfaz a prova. B-17 tem de comprovar as duas coisas separadamente: health por loopback **e** 401 com origem/cabeçalhos aceitos; e, para a navegação autenticada, os cookies `__Host-` exigem a origem administrativa segura). Se o maintenance mode do Render não permitir esse caminho, definir e revisar outra barreira equivalente (ex.: bloqueio de tráfego público com exceção controlada) — **bloqueia E0** | pesquisa + implementação + revisão |
| B-19 | Prova em PG isolado (§8.2) de que a **candidata final** roda no schema final desta promoção (089–097, 099 e 100, **com e sem a 091**) **sem** 102–109. É gate do E0 (rodada 18, R17-F5). Cobre: (1) os **fluxos normais** que precisam continuar funcionando (agenda, fechamento/revisão, Festa e health, assinatura/renovação em modo 075, contratos); (2) as recusas da ausência: 409 `RECURSO_INDISPONIVEL` (102/103), `hashVersaoInstalada` falso (104), 503 do transporte MCP com `MCP_ENABLED` off **e** GET/revogação administrativos de conexões com a 105 ausente (503 `SchemaMcpAusente`, rodada 18), `preferidoInstalado` falso e 409 `SALAO_INDISPONIVEL` (106), estado dos combinados AUSENTE (107/108) e modo 075 da renovação (109). **Rodada 25: ampliado pela §9.2.7 (ausências 102–104, 106–109, 112, 114, 116 e 117; 105 presente; L2; compatibilidade de `bb65640a` com o schema do E3)** | testes |
| B-20 | Aplicadores de **production** de 104/106, 107/108 e 109: janelas próprias **depois** desta promoção, não a bloqueiam. A 109 precede o `aplicar` do cron da renovação em production se a substituição for exigida | implementação + revisão (futuro) |
| B-21 | Prova somente leitura de que a 098 histórica **não** está em production. A candidata recusaria a agenda no estado ANTIGA. **Mecanismo fixado (rodada 19, R18-F2): ampliar o B-5**, nos dois blocos `CONFERIR-B5` (E1; desde 09/11, o bloco do ramo `CONFERIR-B5-COM-CONTA` ou `CONFERIR-B5-SEM-CONTA`) e `CONFERIR-B5-ESTADO` (E2c), com a classificação do estado dos combinados pelo mesmo critério de `lib/agenda/estado-combinados.ts` (só contagens e o estado). Esperado AUSENTE; ANTIGA, PARCIAL ou NOVA = parar (NOVA pede reconciliar o escopo). A saída fica guardada nas evidências, vinculada a `C` e à janela; vale no E1 e na E2c da mesma janela. **Bloqueia o E4** | implementação + revisão |
| B-22 | Trava mecânica de deploy durante a janela (staging nos ensaios e production na promoção). **Critério de aceite** (rodada 18, R17-F5), em que conferir o SHA entre colagens só detecta a mudança e não a impede:<br>• **mecanismo** escolhido (D-OP-5);<br>• **abrangência:** web e crons do ambiente, deploy manual, redeploy, Resume, rollback, mudança de env que dispara deploy, merge na branch;<br>• **responsável;**<br>• **aquisição e liberação** registradas;<br>• **prova:** uma tentativa concorrente de deploy **recusada** num ensaio em staging.<br>Sem essa prova, a janela fica bloqueada | processo + implementação + revisão |
| B-23 | **Compatibilizar o B-14 com a base de production vigente** (rodada 18, R17-F2): trocar `CODIGO_ANTIGO = '00d3019a'` (`recuperacao-execucao.ts:108`) por uma **lista fechada revisada** de bases antigas (`00d3019a`, `4ef9adb6`), cada uma com a prova de que o diff até ela não toca `lib/assinatura`, `lib/creditos`, migrations nem a entrada do cron (rodada 23: o código, `recuperacao-execucao.ts:108-116`, usa um critério mais largo — `lib/`, `app/api/`, migrations, `scripts/assinatura-*`, cron; a divergência entre os dois textos entra no B-23b) (a prova do cron antigo `7ce0916f`, D-B14-18, continua igual). Também revisar a matriz de modos (`modoAdmitido`), os blocos (`bloco-shell-recuperacao-b14.cjs`), as evidências de recuperação e os artefatos de rollback. Exige PR, revisão focal e homologação mínima em staging. **Regra nova:** depois de congelar `C`, **nenhuma promoção seletiva** para `production` sem refazer o B-23 e a §2.7, porque cada promoção seletiva muda a base antiga. **Bloqueia o E0 só no ramo COM-DADOS (rodada 25: suspenso)** | implementação + revisão |
| B-23b | **Base live `5bdd5ac4` no B-14** (rodada 23): a lista `CODIGOS_ANTIGOS` não a aceita e a regra atual (diff desde `00d3019a` sem `lib/`, `app/api/`, migrations, `scripts/assinatura-*` e cron) não a admite (§2.8). Decisão **D-B23-1 = (a)**, critério funcional (Felipe, 01/11/2026), com prova que cobre o grafo de imports **incluindo dependências transitivas** e os **efeitos de SQL/gatilhos** das migrations da base sobre os objetos de cobrança e recuperação (rodada 24, Astra na r23); depois, entrada nova com prova revisada, testes (incluindo SHA com o mesmo prefixo = recusa), revisão do Astra, merge e deploy de staging, e **recongelar a candidata** (blocos e manifestos anteriores deixam de valer). Qualquer deploy seletivo novo em production antes da janela repete este item. **Bloqueia o E0 só no ramo COM-DADOS (rodada 25: suspenso)** | decisão + implementação + revisão |
| B-25 | **Trava de cobrança (L2, §9.2.4), permanentemente fechada em production nesta entrega:** recusa antes de efeito nas entradas C1, inclusive pedido de cadastro, `registrar-continuidade` e `concluir-continuidade`, e em todos os pontos de entrada guardados (§9.2.5), inclusive o webhook do Resend, incondicional em production, por `current_database()`, serviço, `KIDMAIS_DEPLOY_ENV` e ambiente não reconhecido; sinais contraditórios fecham. Sem variável, constante ou manifesto que abra. Staging declarado e local seguem funcionando. Prova: cada entrada C1, webhook do Asaas sem INSERT, webhook do Resend sem mudança de linha nem auditoria, serviço de production rotulado como staging. Mecanismo: D-VZ-5. Muda a candidata: vem antes de congelar `C`. **Bloqueia a E0 do ramo VAZIO** | implementação + revisão |
| B-26 | **Conferidor G-VAZIO (§9.2.2–§9.2.3):** script somente leitura da matriz fechada, com prefixo efetivo, estrutura e domínio separados, hash dos objetos classificados, estados terminais de exceções e continuidades, estado atual e histórico separados, resultados `S-PASS`, `S-REG`, `S-HIST` e `S-FALHA`, função única de conformidade, base exclusiva, ocorrências de auditoria tratadas, objetos não admitidos, marcador de perda não descartada, `PENDENTE` não expirado e contagem por situação de `cadastros_publicos`, classes da auditoria, regra de fechamento por nome, protocolo, papel, identidade e códigos 0/1/3, leitura de L1 por rótulo, entrega para `bb65640a` por colagem conferida, registro da declaração do provedor. Prova em PG descartável para cada estado de prefixo, parcial, RLS induzindo zero e tabela nova. Revisão própria. **Bloqueia a E1 do ramo VAZIO** | implementação + revisão |
| B-27 | Nota de bloqueio com link para a §9.2.6 nos runbooks de cadastro, piloto, venda, Asaas, créditos, crons e renovação (lista na §9.2.6), mais os documentos do B-14 com a nota de escopo. Requer commit próprio | documentação |
| B-28 | **Aplicador de production da 118** (rodadas 35–36, §4.6): `scripts/migration-118-production.cjs` e `scripts/bloco-shell-118-production.cjs` sobre o núcleo comum de staging, sem mudança nele. Identidade no desenho da 105 (TLS, rede privada, nenhum superusuário, papel dono de `empresas` e `ia_documentos`) e, desde a rodada 36: a **sessão é a credencial da `DATABASE_URL`** do web; com a 118 presente, o papel do web é **dono das 2 tabelas e executa as 2 funções** (senão `WEB_SEM_ESCRITA_NA_118`); o PITR é conferido pelo bloco (relógio do Shell) **e** pelo aplicador na CLI direta e no `executar` (relógio do processo, data real, 0–120 min, referência com conteúdo). **Autenticação do servidor (rodada 37, P2 do parecer r2):** com `DATABASE_SSL_REJECT_UNAUTHORIZED=false` o aplicador **recusa antes de conectar** (`TLS_SEM_VERIFICACAO_RECUSADO`), salvo (1) `KIDMAIS_118_TLS_CA` com certificado confiável, verificado **no handshake** (antes da mensagem de inicialização), e `KIDMAIS_118_TLS_PIN` opcional para fixar a folha; ou (2) a exceção `KIDMAIS_118_TLS_EXCECAO="D-118-TLS <AAAA-MM-DD> Felipe aceita servidor sem certificado verificado"`, registrada na saída e no marcador (decisão D-118-TLS). Handshake real provado com servidor TLS local (outra CA recusada, folha não fixada recusada, nenhum byte de aplicação enviado). **Rodada 38 (D-118-TLS = (a), código r4):** o modo padrão passa a ser o **canal ligado**: o login TEM de ser SCRAM-SHA-256-PLUS (tls-server-end-point), com a assinatura do servidor conferida. Só quem guarda o verificador SCRAM da credencial do web assina, e a prova leva o hash do certificado que o cliente viu. Senha em claro, MD5, SCRAM sem PLUS, "autenticado" sem SASL, SASL fora de ordem e desafio repetido ou ausente são recusados antes de o cliente reagir; nenhuma consulta sai em caso algum. A garantia sobre a **prova é por fase** (rodada 41): só antes de o desafio ser repassado nenhuma senha ou prova sai; o mesmo código (`CANAL_NAO_AUTENTICADO`, `CANAL_FORA_DE_ORDEM`) pode vir antes ou depois da prova, por isso vale o prefixo de fase, não o código. **Residual (rodada 39, P2 do parecer r4; RFC 5802 §9):** o canal ligado impede que um impostor ou intermediário complete o login, receba consulta ou dado. Mas um impostor que ofereça o PLUS e mande um desafio SCRAM válido **recebe a prova do cliente (ClientProof)** antes de a assinatura falsa ser recusada. Com ela, pode testar palpites da senha do web **offline**. Prova zero para impostor só com CA/pin confiável. A aceitação desse residual é a decisão **D-118-TLS-R**: **Felipe escolheu (a) em 09/11/2026** (senha do web gerada pelo Render; rodada 42). Regra operacional por **fase** (rodada 41, P2 do parecer r5): toda falha do login no canal ligado sai com prefixo. `CANAL_ANTES_DA_PROVA …` = parar; saíram só o SSLRequest, a inicialização e, no máximo, a resposta inicial do SASL (nonce, nada derivado da senha). `CANAL_PROVA_EXPOSTA …` = o desafio já foi repassado e a prova pode ter saído, qualquer que seja o fim (assinatura falsa, `SCRAM channel binding check failed`, Ok prematuro, repetição, fechamento, timeout) → parar, não repetir e girar a credencial do web antes de qualquer nova tentativa. Login travado ou falha de conexão sem um desses prefixos (exceto `CANAL_LIGADO_INDISPONIVEL`, antes de conectar) conta como prova exposta. Prova local contra PostgreSQL 18 real com TLS autoassinado: direto conecta; um intermediário com outro certificado é recusado **pelo servidor** (`SCRAM channel binding check failed`); o controle sem channel binding passa pelo intermediário (o ataque que o canal fecha); senha MD5 é recusada. **Limite:** só a conferência na janela mostra se o Postgres do Render oferece o PLUS. Se não oferecer, o aplicador recusa antes de enviar senha ou prova (`CANAL_ANTES_DA_PROVA CANAL_SEM_PLUS`) e a D-118-TLS volta a Felipe (pin com confirmação do suporte ou exceção registrada). LOCAL no clone `kidmais-manager-aplicador-118-production-20261109`, sem commit; aguarda revisão do Astra | implementação (feita LOCAL) + revisão + PR + deploy da árvore + autorização |
| B-29 | **Rodada 45: Astra (10/11) APROVOU COM RESSALVA (0 P1, 0 P2, 1 P3: faltava cenário negativo da matriz no E5b); P3 corrigido LOCAL: teste `MATRIZ_VAZIA_COM_LINHAS` no E5b, agregador 43/43, ESLint 0, 17/17 mutantes (P17 = E5b ignora a matriz). Pronto para commit/PR para staging quando Felipe pedir.** **Rodada 44: linha (c) IMPLEMENTADA LOCAL (clone `kidmais-manager-b5-pos-e3-20261109` (branch `codex/b5-pos-e3-20261109` sobre staging `afeef387`), sem commit), aguarda revisão do Astra. Modo `--conferir-b5-estado-pos-e3`/bloco `CONFERIR-B5-ESTADO-POS-E3` no E5b; `completa` da 118 depois do E6 fica com o CONFERIR do B-28 (o B-5 não roda depois do E6). Testes: agregador 43/43, blocos 13/13 (contagem do TODOS corrigida e repetida), ESLint; PG 18 descartável 9 execuções (E3→E5b passa; 118, 094 ou 091 antes da E6 = PARAR; E3 incompleto = PARAR); 16/16 mutantes.** **Rodada 43: D-ESC-8 = (c); implementar a linha (c) e manter a recusa das outras opções.** **B-5 por opção × fase (rodadas 36–37):** o conferidor B-5 (hoje `118: ausente` antes do E3, `conferencia-b5-producao.cjs:79`, clone LOCAL do B-5) recebe o estado esperado da 118 por **opção da D-ESC-8 e fase**: (a) `completa` no E1, na E2c e na E2c-RECONFERIR; (b) `ausente` no E1 e na E2c inicial, `completa` a partir do fim do E3 (E2c-RECONFERIR do E5b e depois); (c) `ausente` no E1, na E2c e na E2c-RECONFERIR, `completa` depois do E6; (d) `ausente` em todas. `completa` = 7 objetos com o postcheck; parcial, divergente ou **presença inesperada para a fase** continuam recusados. Testes obrigatórios: a sequência E3→E5b em (b) e E5b→E6 em (c), com a recusa da presença fora da fase. Mudança no clone do B-5, com revisão própria | implementação + revisão |
| B-30 | **DISPENSADO na rodada 43 (D-ESC-8 = (c)).** **Transporte da 118 para o E3 (rodada 36):** só com D-ESC-8 = (b). Bloco no padrão do B-4 que transporta os 6 arquivos do B-28 por sha para o disco da instância live e os confere antes do CONFERIR. Não existe | implementação + revisão |
| D-COBRANCA-LIVE | Gate de ativação (§9.2.6), com entrega própria de abertura da L2. **Não bloqueia a promoção técnica no ramo VAZIO; bloqueia toda ativação de cobrança em production** | implementação + revisão + ensaio |

---

## 13. Verificado × lido e GO/NO-GO desta fase

**Verificado nesta sessão:** branches, árvores e merge-base; diff completo (509 arquivos); simulação de merge e reconciliação dos cherry-picks por patch-id; mapa PR → arquivos; PRs abertas/fechadas e CI dos SHAs listados; serviços, deploys live, ausência de deploy em curso às 10:59Z e detalhes de build/disco/instância no Render; existência dos serviços (vigia inexistente); health de production e staging; hashes das migrations; presença/ausência de aplicadores; leitura direta dos pontos de ordem (manifesto Festa, INSERT Fundador antigo, INSERT `PONTO`, pool padrão 30, origem, créditos, aplicador 099); trabalhos locais por `git status`.

**Lido em relatórios (não reconferido):** estado de aplicação das migrations em staging e production; homologações e smokes em staging; G1-A/G1-B; deriva do RETRATO 098 em staging; envs ligadas em staging; aplicação da 088 em production.

**Desconhecido:** estado atual do banco de production; envs de production (inclusive modo do cron e `DATABASE_POOL_MAX`); limite de conexões do banco de production; restaurabilidade real de um dump.

**GO** para: revisão independente deste plano (rodada 2) e implementação local do backlog B-1…B-6, B-9, B-10, B-13, B-14 (desenho), B-15 (parte de PG isolado, quando autorizada) e B-16 em branches próprias (sem publicação).
**NO-GO** para: qualquer operação em production (merge, deploy, migration, leitura de banco, env, cron, manutenção) e para congelar a candidata, até os bloqueios da §11 serem resolvidos e a revisão aprovar. Isto não é diagnóstico de indisponibilidade: production está saudável no health de 10:59Z.

**Rodada 45 (10/11/2026):** só documental: Astra (10/11) APROVOU COM RESSALVA (0 P1, 0 P2, 1 P3: faltava cenário negativo da matriz no E5b); P3 corrigido LOCAL: teste `MATRIZ_VAZIA_COM_LINHAS` no E5b, agregador 43/43, ESLint 0, 17/17 mutantes (P17 = E5b ignora a matriz). NO-GO para qualquer operação.

**Rodada 44 (09/11/2026):** só documental: B-29 (c) implementado LOCAL (clone `kidmais-manager-b5-pos-e3-20261109` (branch `codex/b5-pos-e3-20261109` sobre staging `afeef387`), sem commit); GO só para a revisão do Astra. NO-GO para qualquer operação.

**Rodada 43 (09/11/2026):** só documental: D-ESC-8 = (c) (Felipe; `CONTRACT_IMPORT = false` informado por ele). GO só para implementar e revisar LOCAL o B-29 na opção (c). B-30 dispensado. A E4b continua lendo o grupo; NO-GO para qualquer operação.

**Rodada 42 (09/11/2026):** só documental: D-118-TLS-R = (a). B-28 r6 aprovado (parecer r6). A D-ESC-8, o B-29 e o B-30 seguem com decisão ou autorização própria; NO-GO.

**Rodada 41 (09/11/2026):** GO só para a revisão da correção do parecer r5 (B-28 r6: garantia e regra de parada por fase). A D-118-TLS-R, a D-ESC-8, o B-29 e o B-30 seguem com decisão ou autorização própria.

**Rodada 40 (09/11/2026):** só documental (D-B19-EXP na §10, no ENC e na §9.2.7). Não muda nenhum gate; NO-GO.

**Rodada 39 (09/11/2026):** GO só para a revisão das correções do parecer r4 (B-28 r5). A D-118-TLS-R (residual), a D-ESC-8, o B-29 e o B-30 seguem com decisão ou autorização própria.

**Rodada 38 (09/11/2026):** GO só para a revisão do canal ligado (B-28 r4). A D-ESC-8, o B-29 e o B-30 seguem com autorização própria.

**Rodada 37 (09/11/2026):** GO só para a revisão das correções do parecer r2. Decidir a D-118-TLS (CA/pin ou exceção) e a D-ESC-8, mudar o B-5 (B-29) e construir o B-30 seguem com autorização própria.

**Rodada 36 (09/11/2026):** GO só para a revisão das correções do parecer r1 (B-28 e este delta). Ler `CONTRACT_IMPORT` em production, decidir a D-ESC-8, mudar o B-5 (B-29) e construir o transporte (B-30) seguem com autorização própria.

**Rodada 35 (09/11/2026):** GO só para a revisão do B-28 e deste delta. Aplicar a 118 em production, ler o banco ou a env de production e abrir PR seguem **sem autorização**.

**Rodada 25 (05/11/2026):** GO só para a revisão independente desta rodada. Implementar B-25 e B-26, tirar D-B23g-0, congelar `C`, ler production ou operar qualquer coisa continuam **sem autorização**. Estado da empresa real, RLS, envs dos crons e demais migrations: DESCONHECIDOS.

---

## 14. Histórico da revisão

**Rodada 1 — REPROVADO** (revisão independente, 25/10/2026, estado remoto conferido às 11:19Z sem mudanças). Composição Git reproduzida pelo revisor em clone próprio (509 arquivos, árvore `fb88ff5e`); 18 hashes do pacote e 11 hashes de migrations conferidos. Achados e tratamento nesta rodada 2 (cada um reconferido no código pelo autor antes de corrigir):

| Achado | Tratamento |
| --- | --- |
| P1-1 — B-1 não separava 092/093 de 094 (o núcleo aplica todas as ausentes) | §5 e B-1 exigem duas execuções e teste que prova que E3 não alcança a 094; E3/E6 ajustadas |
| P1-2 — cron indicado como recuperação não persiste (ROLLBACK em production) | B-14 novo, bloqueante; §9 pré-condições; §10 parágrafo de reconciliação; "conciliar pelo cron depois" removido da §9 (a menção na linha "Após E6" da §10 ficou e só foi corrigida na rodada 3) |
| P2-3 — campanha desligada não impede concessões LEGADO | §7.2 reescrita; §6 linha de `ASSINATURA_PLANOS_ATIVOS`; B-9 com prazo; D-COM-4 nova |
| P2-4 — fixação do pool ficava depois do deploy | etapa E4b antes de E5; D-CFG-2 e autorização A5b |
| P2-5 — login inválido classificado como somente leitura grava no banco | removido da §8.4; vira escrita com autorização própria, se desejado |
| P2-6 — compatibilidade da 091 incompleta (DV no INSERT) | linha 091 da §4.2 "condicional"; B-15; 091 condicionada em E3 |
| P2-7 — drenagem, health na manutenção, orçamento da janela e E8 | B-16; pré-condições da §9; orçamento de 120 min; E8 dividida em E8a (deploy) e E8b (primeira execução às 09:00 UTC, prazo e responsável) |
| P3-8 — classificação dos commits sem PR | 9 commits sem PR enumerados; `f2badf52` (#216), `d40ef460` (#217), `af993353` (#215) |
| P3-9 — VERIFICADO sem rastreabilidade | §4.4 com origem por afirmação |
| Observações: B-12 fora de E0; autorizações de deploy de staging, G1/G2 e B-12; 098 nas expressões agregadas; benefício Fundador agora com commit; 32 × 33 marcadores | B-12 bloqueia E0; autorizações A0a/A0d/A-G1/A-G2 nas decisões; "089–097, 099 e 100 (098 excluída)"; §3.1 atualizada; §6.1 explica a diferença |

**Rodada 2 — REPROVADO** (re-revisão, estado remoto conferido às 11:35Z sem mudanças; 19/19 hashes do pacote conferidos). Fechados: P1-1, P2-4, P2-6, P3-9; P3-8 corrigido (REST parcial por limite público). Achados e tratamento na rodada 3 (reconferidos no código pelo autor):

| Achado | Tratamento |
| --- | --- |
| P2-1 — prazo de B-9 por `beneficio_fim` perde a janela de aviso (aviso só no dia `primeiraDataRegular − 30`) | §7.2, B-5, B-9 e D-COM-4: prazo pela menor `primeiraDataRegular − 30 − 14 dias`, execução diária conferida, tratamento das janelas já perdidas |
| P2-2 — navegação autenticada da §8.4 grava `ultima_atividade_em` | §8.4 separada em leitura estrita × navegação autenticada com escrita técnica de sessão, autorização A7b |
| P2-3 — B-16 só confere ausência momentânea | B-16 exige inventário e mecanismo validado que impeça novos inícios (inclusive consumidores internos); sem ele a janela fica bloqueada; checkpoint E5b entre E5 e E6 |
| P2-4 — §10 ainda mandava reconciliar pelo cron | linha "Após E6" trocada por B-14; §14 corrigida |
| P3-5 — benefício Fundador "sem commit" na §7.2 | §7.2 harmonizada com a §3.1 (`99428cf9`) |

**Rodada 3 — REPROVADO** (re-revisão, estado remoto igual às 11:42Z; 20/20 hashes conferidos). Fechados: R2 P2-4 (recuperação pelo cron) e R2 P3-5. Achados e tratamento na rodada 4 (reconferidos no código pelo autor):

| Achado | Tratamento |
| --- | --- |
| P2-1 — E1/A1 ainda pediam o mínimo de `beneficio_fim` | E1 e A1 harmonizados com B-5: menor `primeiraDataRegular` pela regra `primeiraRenovacaoRegular` (`renovacao-fundador.ts:53`), cobertura de todas as concessões confirmadas, contagem de janelas perdidas, parada com datas ausentes ou prazo vencido |
| P2-2 — E5b levava a soma a 130 min | orçamento redistribuído (25 + 10 + 20 + 10 + 30 + 25 = 120); E5b só libera E6 com ≥ 55 min restantes |
| P2-3 — pausa dos consumidores sem autorização nem retomada | etapa E2b (pausa fora do relógio, com eventual deploy), autorização A3b (pausa, reaplicação e retomada), retomada em E7 e nos encerramentos após parada em E3 e em E5b |
| P2-4 — A7b subdescrevia as escritas do login | §8.4 e A7b listam limites de autenticação, limpeza do limite, sessão, revogação da anterior e auditoria; encerrar a sessão não desfaz |

Registro da rodada 4: staging avançou para `05a9df63` (#235, Contratos O-1 a O-3) às 11:45:22Z, depois da re-revisão da rodada 3; retrato (§1.2), re-simulação (§2.4), matriz (§3) e referência da candidata (§11) atualizados. As evidências das rodadas 1–3 continuam referentes a `d29a292a`.

**Rodada 4 — REPROVADO** (1 P2 + 2 P3; 22/22 hashes; CI de `05a9df63` success, run 40190197620, 11:52:56Z; deploy de staging `dep-dbeunocs728c73dh1jq0` live às 11:56:45Z — dados da revisão). Fechados: R3 P2-1 (prazo Fundador em E1/A1) e R3 P2-2 (orçamento). Tratamento na rodada 5 (reconferido no código pelo autor):

| Achado | Tratamento |
| --- | --- |
| P2-1 — saídas por falha (E4, E4b, E5, E6) sem encerramento completo; manutenção/consumidores podiam ficar presos | §9.1 ENC: procedimento comum referenciado por todas as saídas E2b–E7, com estado efetivo, classificação seguro/inseguro, retomada e contenção com condição de saída explícita; A3/A3b apontam para o ENC |
| P3-2 — referências operacionais com os números de `d29a292a` | §8.1 item 5, E0 e A5 exigem todos os conflitos da simulação da candidata congelada (hoje 7); §2.3 e handoff marcam os números antigos como históricos; #235 incluída na §8.3 |
| P3-3 — efeitos da autenticação no navegador, no logout e na seleção de empresa | §8.4 e A7b completas; seleção de empresa só para a empresa da própria conta |

**Rodada 5 — REPROVADO** (1 P2 + 1 P3; 23/23 hashes; estado remoto igual às 12:05–12:07Z). Fechados: R4 P3-2 e R4 P3-3. Tratamento na rodada 6:

| Achado | Tratamento |
| --- | --- |
| P2-1 — ENC classificava como seguro com health `ready` mesmo com regressão funcional conhecida | "Seguro" exige as verificações aplicáveis da §8.4/E7 executadas e aprovadas; regressão conhecida ou verificação falhada/não executada é "inseguro"; a saída exige correção e repetição da verificação afetada |
| P3-2 — "B-14 concluído" com dois sentidos | termos separados: "B-14 disponível" (pré-condição, entra na classificação) × "reconciliação da janela concluída" (após a reabertura, condição do encerramento definitivo); ordem recuperação → reabertura → reconciliação → encerramento explícita |

**Rodada 6 — REPROVADO** (2 P2 no ENC; 24/24 hashes; remoto igual às 12:13–12:14Z). Tratamento na rodada 7:

| Achado | Tratamento |
| --- | --- |
| P2-1 — verificações exigidas antes da reabertura sem caminho durante a manutenção; A7b restrita a E7 | passo 4 novo: validação sob contenção (VSC) por acesso comprovado (B-17, bloqueia E0), matriz por estado efetivo, separada da reabertura pública; A7b passa a cobrir a VSC do ENC antes de E7 |
| P2-2 — ramo de restore exigia reconciliar antes de sair da contenção | ordem explícita: restaurar → identificar → VSC → reabrir com B-14 disponível e A-B14 vigente → reconciliar → encerramento definitivo; reconciliação nunca é requisito para reabrir |

**Rodada 7 — APROVADO COM RESSALVAS** (1 P3; 25/25 hashes; R6 P2-1 e P2-2 fechados; sem regressão nas rodadas 1–5). Na rodada 8: P3 do B-17 corrigido (health por loopback × 401 com origem aceita; 403 não conta) e incorporadas as #236/#237, que entraram em staging durante a revisão (retrato §1.2, re-simulação §2.5, matriz §3/§3.1, §4.3, §7.2, §8.3, §11 e B-3).

**Rodada 8 — APROVADO COM RESSALVAS** (2 P3 documentais; 27/27 hashes; re-simulação reproduzida: 7 conflitos, árvore `75b18606`, 525 arquivos, 211 commits; #236 conferida estaticamente — integridade composta aceita exatamente `805cd427…` e recusa outros corpos; B-3 reduzido e B-1 necessário confirmados; #237 só leitura, sem gravação, migration, configuração ou agendamento). Rodada 9, só documental: linha da 100 na §4.2 e motivo 2 da §11 com o aplicador de staging entregue pela #236; §4.3 item 3 separado em histórico × atual; checklist do handoff apontando para §2.5 e para o comportamento esperado da integridade composta; retrato com CI e deploy da #237 concluídos.

**Rodada 10 — só documental (26/10/2026): a 091 sai do E3 e vai para o E6.** Origem: P3-R2-1 da re-revisão do B-4 (APROVADO COM RESSALVAS), que bloqueia o uso operacional da entrega do grupo A enquanto o plano mandar a 091 para o E3. Fatos: o aplicador de production da 091 (`scripts/migration-091-production.cjs:2-3`) declara "depois do deploy do código que a usa (ordem: código primeiro)"; o artefato `00d3019a` não o contém (conferido nos objetos git na revisão do B-4); a candidata funciona sem a 091 (`CPF_INDISPONIVEL`). Mudanças:

| Ponto | Antes | Agora |
| --- | --- | --- |
| §5 grupos | 091 "neutra", condicionada ao B-15 | 091 no grupo **B** (código primeiro), ainda condicionada ao B-15 |
| §4.2 linha 091 | efeito sobre o código antigo no caminho normal | efeito sobre o código antigo só no rollback de código depois do E6 |
| E3 | 089 → 091 (se B-15 limpo) → 092 → 093 → 099; 25 min | 089 → 092/093 → 099; 20 min; para se a 091 aparecer presente sem aplicação autorizada |
| E6 | 090 → 094 → 095 → 096 → 097 → 100; 30 min | 090 → **091 (só com B-15 limpo ou tratamento decidido; senão adiada, com `ASSINATURA_CPF_ATIVO` desligada)** → 094 → 095 → 096 → 097 → 100; 35 min |
| Orçamento e E5b | 25 + 10 + 20 + 10 + 30 + 25; E6 só com ≥ 55 min | 20 + 10 + 20 + 10 + 35 + 25 = 120; E6 só com ≥ 60 min; E5b registra a decisão do B-15 sobre a 091 |
| B-15 | prova do gatilho sobre o código antigo | prova sobre a candidata (caminho normal) e sobre o código antigo (só rollback); decide em E5b se a 091 entra |
| ENC | combinações compatíveis | código `M` com prefixo de B/C inclui a 091 adiada |
| §10 Após E6 | down 100 → 094 → 090 | down 100 → 097 → 096 → 095 → 094 → 091 → 090, só sem dados; a 091 aplicada também impede voltar o código sem down |
| §8.2 | cadeia 089, 091, 092, 093, 099 → código → 090… | 089, 092, 093, 099 → código → 090, 091, 094…; B-15 testado na candidata e no código antigo |
| Decisões A4/A7 | 091 em A4 (E3) | 091 em A7 (E6), condicionada |

Nada mais muda; tabelas das rodadas anteriores ficam como histórico (a da rodada 3 ainda cita 25/30/55 min). O transporte do B-4 continua só com 092/093 e 099.

**Rodada 10 — APROVADO COM RESSALVAS** (4 P3 documentais; P3-R2-1 do B-4 fechado; os 5 hashes, os 29 do SHA256SUMS e o delta conferidos, inclusive aplicado ao contrário; "código primeiro" confirmado no aplicador, no núcleo e no SQL da 091; 090 × 091 independentes; candidata detecta a ausência da 091; uso operacional do B-4 liberado do ponto de vista documental). Retrato remoto não revalidado nessa revisão. Tratamento na rodada 11 (só documental):

| Achado | Tratamento |
| --- | --- |
| P3-1 — o E1 parava a janela inteira com DV legado sem tratamento, embora adiar só a 091 fosse possível | E1: só para sem decisão **D-OP-4** registrada; adiar a 091 é tratamento válido; Felipe decide no E1 e confirma no E5b, com registro na nota do vault e nas evidências |
| P3-2 — falha da 091 no E6 parava também 094–100 | a 091 passa para o **fim** do E6 (090 → 094 → 095 → 096 → 097 → 100 → 091); falha atômica dela = adiada, e segue para o E7; COMMIT indeterminado = ENC; §10 com down 091 → 100 → 097 → 096 → 095 → 094 → 090; cadeia da §8.2 ajustada |
| P3-3 — estado "091 adiada" sem prova nem autorização futura; ENC sem o caso do código antigo com a 091 | §8.2 item 7 novo (candidata × schema final sem a 091; aplicação posterior da 091 com dados da candidata e o down dela); decisão D-OP-4 e autorização **A7-091** (janela própria, backup, B-16, VSC, ENC); ENC: com a 091 no fim, a falta dela não quebra o prefixo; "inseguro" passa a incluir código antigo com a 091 aplicada sem B-15 limpo |
| P3-4 — colagem do B-4 sem etapa própria | etapa **E2c** fora do relógio (depois do E2 e de qualquer deploy do E2b; 15 min): PARTES do B-4 na instância live, `CONFERIR-092-093`, `CONFERIR-099` e a conferência B-5, que é o que mostra a 091 no artefato antigo; autorização **A2c**; o E3 exige a E2c e manda repeti-la se a instância mudar |

**Rodada 11 — APROVADO COM RESSALVAS** (2 P3 documentais; P3-1 e P3-4 da rodada 10 fechados, P3-2 e P3-3 parcialmente; 5 hashes e 30/30 do SHA256SUMS conferidos; o delta revertido reproduziu os hashes da rodada 10; contagem correta do delta: 29 adições e 15 remoções, não "40 linhas"). Retrato remoto não revalidado. Tratamento na rodada 12 (só documental):

| Achado | Tratamento |
| --- | --- |
| P3-1 — a exceção da 091 no E6 usava `DESFEITA_PELO_SERVIDOR`/`INDETERMINADO`, que o aplicador da 091 não devolve (só `migracaoCommitada`, que não prova rollback; o código 1 pode vir de falha do marcador) | nenhuma saída isolada autoriza "adiada": depois de qualquer saída ≠ 0, o CONFERIR da 091 sob contenção classifica — `PRONTA_PARA_APLICAR` (ausente) = adiada; `JA_APLICADA_POSTCHECK_PASS` = aplicada; `RECUSARIA`/`FALHA`/sem saída = ENC. A ENC passou a usar o mesmo critério. A alternativa (classificação explícita do COMMIT no aplicador da 091 como entrega bloqueante) não foi adotada |
| P3-2 — a A7-091 não exigia renovar o B-15 nem a decisão | A7-091 e D-OP-4 (b): B-15 renovado na janela futura e nova decisão registrada de aplicar, com inventário limpo ou tratamento aprovado, antes do APLICAR; o CONFERIR da 091 não substitui o B-15; marcador anterior só renomeado por decisão de Felipe; `ASSINATURA_CPF_ATIVO` continua desligada |
| Observação — repetir a E2c depois do início do E3 | consome o orçamento corrente, sem reiniciar o relógio (linha do E3) |

**Rodada 12 — APROVADO COM RESSALVAS** (1 P3 documental novo; P3-1 e P3-2 da rodada 11 fechados, e com eles o P3-2 e o P3-3 da rodada 10; 5 hashes, a referência do núcleo da 091 e 31/31 do SHA256SUMS conferidos; delta revertido reproduziu os hashes da rodada 11; contagem correta do delta: 16 adições, contando 2 linhas vazias, e 8 remoções). Tratamento na rodada 13 (só documental):

| Achado | Tratamento |
| --- | --- |
| P3 — o CONFERIR da 091 confirma o estado, mas não substitui a prova de preservação (corte + contagens/md5 antes × depois, só no APLICAR, `migration-091-comum.cjs:184`); com `PRESERVACAO_DIVERGENTE` o E6 seguiria por `JA_APLICADA_POSTCHECK_PASS` | exceção do E6: o CONFERIR resolve só a classificação estrutural; seguir exige a prova concluída registrada pelo APLICAR; `PRESERVACAO_DIVERGENTE` ou prova inconclusiva = ENC (validação obrigatória falhada/pendente), entrando no "inseguro"; saída e marcador preservados; nunca repetir o APLICAR automaticamente; a A7-091 herda a regra |
| Observação — tempo do CONFERIR adicional | consome os 5 min da 091 e os 35 min do E6, sem reiniciar o relógio; os limites internos do aplicador não são prazo total; estouro = ENC |


**Rodada 13 — APROVADO, sem achados** (P3 da rodada 12 fechado; 32/32 hashes; o delta revertido reproduziu a rodada 12). Melhoria editorial opcional não aplicada: citar no runbook os campos do marcador da 091 (`resultado` × `situacao`).

**Rodada 14 — só documental (27/10/2026): incorpora o B-5, a 102/103, o B-9 já em staging e o prazo do B-9 em −47.** Pedido de Felipe depois da re-revisão do B-5 (APROVADO COM RESSALVAS). Mudanças:

| Ponto | Antes | Agora |
| --- | --- | --- |
| §2.6 (novo) | candidata referenciada a `54598a92` | re-simulação em `9ea280ae` (#239–#243): os mesmos 7 conflitos de Contratos, árvore `fa5483bd…`, 223 commits, 584 arquivos; candidata segue não congelada |
| E1 / A1 | banco somente leitura; B-5 sem mecanismo para a data do Fundador | A1 inclui o **Asaas de production por GET** (cobrança de confirmação, decisão de Felipe de 26/10); E1 roda o CONFERIR da 089 **primeiro** e a previsão `KIDMAIS_B5_PAPEL_TROCADO_ESPERADO=sim` só vale se essa saída, na mesma sessão, mostrou `papel_trocado: true`, com as duas saídas guardadas lado a lado |
| E2c | "conferência somente leitura do B-5" | `CONFERIR-B5-ESTADO` (sem documentos nem Asaas), mesma regra de papel trocado |
| Prazo do B-9 | −30 −14 = −44 | **−47** (D-COM-5, Felipe 27/10): a margem de 14 dias conta da abertura da janela de aviso (−33, D-B9-5) |
| B-9 | "executando diariamente"; só no backlog | de hora em hora (D-B9-2); mergeado em staging (#240, #242); **E8c** nova (cron próprio em production: `aguardando` → `simular` → `aplicar` com `KIDMAIS_RENOVACAO_PRODUCAO_DESDE`) e autorização **A8c** |
| 102/103 | fora do plano | **B-18** (sem aplicador; estado em staging não verificado) e **D-ESC-3 = (a)**, decidido por Felipe em 27/10: fora desta promoção, com o código dormente; janela própria depois |
| B-5 | só a definição | implementado LOCAL (re-revisão APROVADA COM RESSALVAS); **ajuste pendente: reportar −47** |

Pendências abertas por esta rodada: ajustar o B-5 para −47; nada executado. (D-ESC-3 decidida por Felipe em 27/10: opção (a).)

**Rodada 14 — REPROVADO** (2 P2 e 2 P3; o ajuste do B-5 para −47 foi APROVADO na mesma revisão). E1 continua bloqueado por A1 não concedida, pela entrega revisada dos blocos e pelos pré-requisitos de E0.

**Rodada 15 — só documental (27/10/2026): corrige os achados da rodada 14.**

| Achado | Tratamento |
| --- | --- |
| P2 — A8c não descrevia as escritas em `assinatura_renovacoes` nem separava criar infraestrutura, `simular` e `aplicar` | DECISOES: **A8c-1** (Render: serviço novo em `aguardando`, envs por nome), **A8c-2** (`simular`: leitura de banco e Asaas, sem e-mail, sem PUT e sem gravação) e **A8c-3** (`aplicar`: grava `assinatura_renovacoes` — intenções `AVISANDO`/`APLICANDO`, tentativas e estados — antes da janela de envio, e-mail real e PUT no Asaas), cada uma vinculada ao mesmo artefato revisado `M`; a E8c cita as três |
| P2 — a E8c parava o cron, mas não definia a recuperação antes da retomada | E8c: recuperação obrigatória antes de voltar a `aplicar`, pela §4 "Reversão" passo 3 do plano do B-9 (execução em `simular`; `AVISANDO` conferido no provedor de e-mail pelo id; `APLICANDO` pelo `precoRemoto` e pelo Asaas; decisão de Felipe caso a caso, registrada; nada é desfeito automaticamente); paradas incluem código 1, interrupção, saída ausente e modo efetivo diferente do autorizado; sucesso exige relatório com modo efetivo `aplicar`, sem rebaixamento para `simular` |
| P3 — a D-ESC-3 prometia evidência de ausência da 102/103 que o E1 não entrega | D-ESC-3 e B-18: **fora do escopo do E1; estado da 102/103 no banco de production não verificado** (o B-5 não as consulta e o `check-migrations` só reconhece arquivos); a conferência somente leitura vai para a janela própria |
| P3 — §7.2 descrevia a candidata anterior ao B-9 | os dois parágrafos marcados como histórico de `00d3019a` e da candidata pré-B-9; novo item "Candidata atual" (`9ea280ae`): janela −33..−30, `ALERTA_<motivo>` no modo agendado sem `REVISAO`, código 2 nos alertas |
| Observação — A1/Asaas | A1 explicita uma requisição GET por concessão confirmada (máx. 20), consumo de cota e registro nos logs de acesso do provedor; 401/403/429/timeout ou resposta inválida = cobrança ilegível → PARAR, sem repetir na mesma janela |
| Observação — estado do B-5 | backlog do B-5: prazo em −47 implementado e APROVADO (diff `1a75cd43…`) |
| Correção de contagem (rodada 16) | o delta da rodada 15 tem 36 adições (4 vazias) e **12** remoções (plano 26/5, decisões 6/4, handoff 4/3, por `git apply --numstat`), não 10 |
| P2 (2º parecer da rodada 14) — a E8c não exigia a homologação prévia do B-9 em sandbox | pré-condição da E8c e coluna de artefato de A8c-1/2/3: **homologação da entrada nova em sandbox APROVADA** (plano do B-9 `3c36f446…`, "Staging" passo 2: aviso −33, retentativa, preço, alerta forçado, trava sobreposta e interseção com uuid fora da seleção, em `simular` e `aplicar`), com evidência registrada e vinculada ao artefato `M` (o mesmo commit, ou um commit sem diferença para `M` em `scripts/assinatura-renovacao-cron.cjs` e `lib/assinatura/renovacao-*`) |
| P3 (2º parecer) — recuperação da E8c terminava na interrupção | coberto pelo P2 da recuperação acima (simular antes de retomar, estados `AVISANDO`/`APLICANDO` conferidos, decisão caso a caso) |
| P3 (2º parecer) — ausência da 102/103 sem procedimento | B-18a define a conferência somente leitura (objetos da 102 por catálogo e a linha `SERVICOS` da 103), com autorização própria, fora do E1; até lá "fora do escopo; não verificado" |
| P3 (2º parecer) — o plano do B-9 (§1.1, linha 50) conserva −44 | o documento do B-9 é de staging e não é alterado nesta rodada; E8c, §7.2 e D-COM-5 declaram a substituição: vale −47 |

Nada executado.

**Rodada 15 — REPROVADO** (1 P2; 35/35 hashes, reversão do delta e LF conferidos; A8c-1/2/3, homologação sandbox, recuperação, B-18a, §7.2, A1 e −47 conferidos sem achado).

**Rodada 16 — só documental (27/10/2026): corrige o P2 da rodada 15.**

| Achado | Tratamento |
| --- | --- |
| P2 — a E8c aceitaria `EXECUCAO_SOBREPOSTA` (código 0, `processadas: 0`, sem alertas) como primeira execução válida, inclusive com `"modo":"aplicar"` e `"rebaixadoParaSimular":false`; o plano associava "trava sobreposta" ao código 1 | E8c e A8c-2/A8c-3: execução válida = `"execucao":"CONCLUIDA"`, `"codigo":0` e `"alertas":[]` e saída 0, nas duas primeiras execuções verificadas (`simular` e `aplicar`); `EXECUCAO_SOBREPOSTA` não valida o gate em nenhum código e só conta como tentativa; código 1 = recusa/erro antes do relatório ou `INTERROMPIDA` (SIGTERM); código 2 inclui `TRAVA_PERDIDA` e `LIMITE_EXECUCAO` (`renovacao-agendada.ts:177`) |
| Contagem do delta da rodada 15 | 36 adições e 12 remoções (registrado na tabela da rodada 15) |

Nada executado.

**Rodada 16 — APROVADO pelo Astra** (27/10/2026; registro no vault).

**Rodada 17 — só documental (30/10/2026): 102–109, re-simulação em `d8943742` × `4ef9adb6` e estado do backlog.** Pedido de Felipe ("O que falta para atualizarmos production toda?" e a consolidação B-1…B-6). Mudanças:

| Ponto | Antes | Agora |
| --- | --- | --- |
| §2.7 (novo) | re-simulação em `9ea280ae` (7 conflitos) | `d8943742` × `4ef9adb6`: 11 conflitos, todos de Contratos; resolvidos a favor de staging, árvore = staging; 913 arquivos, 296 commits |
| §4.5 (novo) | matriz só até a 100 (+102/103 na B-18) | matriz 102–109 (hashes, locks, aplicadores, estado, candidata sem a migration, código antigo com ela, down); 109 **quebra** o código de production (`ON CONFLICT (contratacao_id)`), 108 exige ordem código → 107 → 108 e recusa a 098 |
| Escopo de migrations | 089–097, 099, 100 (+091 condicionada) | **inalterado**; 104/106, 105, 107/108 e 109 **fora** (D-ESC-4…7), código dormente |
| §11.1 (novo) | — | estado do backlog em 30/10 (B-1…B-6 em consolidação; B-14 disponível com H7b PASS; B-16 parcial; B-13 a confirmar; B-17 com caminho SSH a avaliar) |
| §12 | B-1…B-18 | + **B-19** (prova dormente sem 102–109), **B-20** (aplicadores futuros), **B-21** (ausência da 098 em production; bloqueia E4), **B-22** (trava mecânica de deploy) |
| DECISOES | D-ESC-3 | + D-ESC-4 (104/106), D-ESC-5 (105), D-ESC-6 (107/108), D-ESC-7 (109), D-CFG-3 (`MCP_ENABLED` off); **todas (a), decididas por Felipe em 30/10/2026** |

Nada executado. Leituras: git local (fetch de staging e production) e metadados do Render (deploys de production e staging). Nenhum banco, env, teste com banco, commit ou publicação.

**Rodada 17 — REPROVADO pelo Astra** (30/10/2026; 0 P1, 2 P2, 3 P3; 38/38 hashes; reversão aos hashes da r16 e simulação com 11 conflitos reproduzidas). Decisões D-ESC-4…7 e D-CFG-3 = (a) mantidas.

**Rodada 18 — só documental (30/10/2026): corrige os achados da rodada 17.**

| Achado | Tratamento |
| --- | --- |
| R17-F1 (P2): a 104 quebra a validação estrutural da Festa no código antigo | §4.5, linha da 104: **QUEBRA o código de production**, porque troca `kidmais_hash_revisao_operacional`, que entra na assinatura de `estrutura-016.ts` (`ambiente.ts:11` → Festa 503 e health 503); ordem futura: 104 só depois do código novo, rollback exige o down dela. D-ESC-4 = (a) mantida |
| R17-F2 (P2): o B-14 só reconhece `00d3019a` como base antiga | §2.7: base nova `4ef9adb6` (8 arquivos de UI, sem `lib/` nem migrations), artefatos operacionais atualizados (E5, ENC, §10, A1, A6; primeira linha `dep-dbi6k87lk1mc73feclu0`); §11.1: B-14 **não disponível para production**; **B-23** novo (lista fechada revisada de bases antigas, matriz de modos, blocos, evidências; regra: nenhuma promoção seletiva depois de congelar `C` sem refazer o B-23 e a §2.7); E0 exige o B-23 |
| R17-F3 (P3): as evidências provavam menos do que o texto dizia | 107/108 "não aplicada" passa a **relatado, ausência não comprovada** (o PH só confere 102/104/105/106); B-17: o SSH foi usado **com a manutenção desligada**, então é hipótese a ensaiar; B-1…B-6: registro **PAUSADA**, retomada noutra sessão por escolha de Felipe, composição **não aprovada** |
| R17-F4 (P3): `MCP_ENABLED` off não evita banco em todos os caminhos | §4.5, linha da 105: transporte 503 antes do banco; a gestão de conexões consulta e converte o erro em `SchemaMcpAusente` 503 (detecção reativa); B-19 cobre GET/revogação administrativos sem a 105 |
| R17-F5 (P3): gates novos fora do runbook; aceite da trava indefinido | E0 exige B-19 PASS na candidata final, B-22 provado e B-23; E1 inclui a classificação dos combinados (B-21: AUSENTE esperado; ANTIGA/PARCIAL/NOVA = parar); E4 exige B-21 AUSENTE no E1 e na E2c para `C`; E4b confere o valor efetivo de `MCP_ENABLED` (booleano pelo Shell); B-19 cobre os fluxos normais, com e sem a 091; B-22 com critério de aceite (mecanismo, abrangência, responsável, aquisição/liberação, tentativa concorrente recusada) e **D-OP-5** nova |

Nada executado.

**Rodada 18 — APROVADO COM RESSALVAS pelo Astra** (30/10/2026; 0 P1, 0 P2, 2 P3; 39/39 hashes; reversão reproduziu os hashes da r17). R17-F1…F4 fechados; F5 parcial.

**Rodada 19 — só documental (30/10/2026): corrige os 2 P3 da rodada 18.**

| Achado | Tratamento |
| --- | --- |
| R18-F1: referências antigas apresentadas como atuais | §4.3 e §5: `4ef9adb6` é o artefato live (`00d3019a` até 30/10, mesmos aplicadores); §8.1, E0 e A5: 11 conflitos em `d8943742` × `4ef9adb6` (§2.7), com 7/5 como histórico; §10: a frase de `dep-dbetngivcj2c73e4reeg` marcada como histórico; handoff item 2 → §2.7, item 7 qualificado como pré-B-9, item 8 → primeira linha `dep-dbi6k87lk1mc73feclu0` |
| R18-F2: B-21 e MCP não sincronizados com a E2c e as autorizações | B-21 com mecanismo fixado (B-5 ampliado nos blocos `CONFERIR-B5` e `CONFERIR-B5-ESTADO`; qualquer estado ≠ AUSENTE = parar; saída vinculada a `C` e à janela); E2c (ação, checkpoint e "parar se") e A1/A2c com a mesma classificação; A5b e D-CFG-3 com a leitura booleana efetiva de `MCP_ENABLED`, sem autorizar mudança; E4b explicita que o "se ausente, definir 10" é do `DATABASE_POOL_MAX` |

Nada executado.

**Rodada 19 — APROVADO COM RESSALVAS pelo Astra** (30/10/2026; R18-F1 e R18-F2 fechados; 1 P3 novo; 40/40 hashes; reversão reproduziu a r18).

**Rodada 20 — só documental (30/10/2026):** P3 da rodada 19. A §4.3 dizia que `4ef9adb6` não muda `scripts/`; muda 3 roteiros de UI (`painel-*-ui.cjs`), nenhum aplicador. Frase corrigida; a conclusão sobre os aplicadores não muda. Nada executado.

**Decisão (30/10/2026):** Felipe decidiu **D-OP-5 = (c)**: acesso de deploy ao Render só dele durante a janela, sessões de agente sem ferramenta de deploy, registro de aquisição e liberação, e proteção das branches `staging`/`production` no GitHub. A decisão só vale depois da prova de recusa do B-22 em staging. Nada executado.

**Rodada 21 — só documental (01/11/2026): a 099 já aplicada em production.** Em 31/10/2026 a 099 foi aplicada fora da janela (E-1 #288 aplicador; E-2 #290 telas) e o B-4 saiu dela (rodada 16 do B-4, APROVADA pelo Astra; #293 LIVE em staging `5d2f710a`). O plano passa a tratá-la como pré-condição já aplicada: aviso no topo; §3 (linha de Convites avulsos) e §5 (grupo A, D-OP-2) com o registro; §8.2 item 1 com a cadeia real (até a 088 + 099 → 089, 092, 093 → código; a 099 não toca objetos de 089/092/093: tabelas `convites`/`convite_ia_autorizacoes` e as funções `convite_validar_vinculo`/`convite_ia_autorizacao_validar`, contra `assinatura_encerramentos`, `kidmais_047_lacunas_escopo` e `kidmais093_mesma_empresa` — conferido por leitura dos SQL, sem banco) e item 5 como histórico; §9: orçamento (E3 mantém 20 min com duas execuções), E2c (`CONFERIR-092-093` + `--conferir-099` do aplicador live; 099 esperada `JA_APLICADA_POSTCHECK_PASS` com marcador; outro resultado = parar) e E3 (089 → 092/093; 099 nunca aplicada nem desfeita); §10 (sem down da 099; restore desta janela já contém a 099). O ENC (§9.1) não citava a 099 e não muda. Decisões: D-OP-2, A2c e A4. **Fora desta rodada (registrado, sem tratamento):** a base live de production mudou depois de `4ef9adb6` (#285 `21f86be8`, #288 `733e39ad`, #290 `5bdd5ac4`); §2.7, B-14/B-23 e os artefatos E5/ENC/§10/A1/A6 pedem rodada própria. §12: B-2 e B-4 com o estado. Linhas da §14 que ainda citam a 099 no E3 ou no B-4 são histórico. Nada executado.

**Rodada 21 — APROVADO COM RESSALVAS pelo Astra** (01/11/2026; 0 P1; 1 P3 documental; 43/43 hashes; reversão reproduziu `9f1afa44…`/`bcf04358…`/`4ab4fbcb…`). P2 **preexistente** fora do delta: base live `5bdd5ac4` × `4ef9adb6` em E5/ENC/§10/A6 e B-23 — não bloqueia a r21, **bloqueia a execução** até rodada própria.

**Rodada 22 — só documental (01/11/2026): P3 da rodada 21.** Referências antigas da 099 fora da §14 viram estado atual ou histórico marcado: §3 (Convites avulsos: "dependia… inexistente até 31/10"), §4.2 (aplicador de production da 099 **existe desde 31/10**, já usado), §4.3 item 2 (marcado como histórico), §5 (artefato live sem o de 092/093; opção (c) e recomendação (a) para 092/093), §9 (artefatos de comando), §11 (B-2 usado); decisões D-OP-2 (enunciado e opção (c) para 092/093); handoff item 4 (histórico). As menções restantes são estado real (hash da §4.1, rastreabilidade da §4.4, ordem "099 antes" da §6, B-5/B-19 que leem a 099 como aplicada) ou histórico da §14. O P2 da base live continua pendente para rodada própria. Nada executado.

**Rodada 23 — só documental (01/11/2026): P2 preexistente da rodada 21 (base live de production).** VERIFICADO no Render (leitura): web production live com `5bdd5ac4` (#290, `dep-dbj64imtlv9c73cb98jg`), cron em `7ce0916f`. Mudanças: aviso no topo; **§2.8 nova** (re-simulação `5d2f710a` × `5bdd5ac4`: 973 arquivos, 330/14 commits, **16 conflitos** = 11 de Contratos + 5 de #288/#290, todos de representação, resolvidos a favor de staging; diff `4ef9adb6..5bdd5ac4` sem `lib/assinatura`, `lib/creditos`, `scripts/assinatura-*` nem cron; schema: `5bdd5ac4` exige a 099); §2.7 "Artefatos operacionais" marcado como histórico; §4.5 código antigo; §5 artefato live; §8.1 item 5 e E4 com 16 conflitos; E0 com o B-23b; ENC com `5bdd5ac4` como código anterior (3 pontos); §10 primeira linha `dep-dbj64imtlv9c73cb98jg` (sem voltar para antes de `5bdd5ac4`, que tiraria Convites); §11.1 B-14 **não disponível** para production de novo; E5 com `dep-dbj64imtlv9c73cb98jg`; §12: B-23 com a divergência entre o texto do plano e o critério do código, e **B-23b** novo (bloqueia o E0). Decisões: A1, A5, A6 e **D-B23-1** nova (pendente de Felipe). Handoff: itens 2 e 8 e o item da rodada 23. Nada executado.

**Decisão (01/11/2026):** Felipe decidiu **D-B23-1 = (a)**: a regra da lista de bases antigas do B-14 passa a um critério funcional (o diff desde `00d3019a` não toca os caminhos de cobrança e recuperação nem um marcador do B-14, com prova pelo grafo de imports), e `5bdd5ac4` entra na lista pelo B-23b, com revisão e recongelamento da candidata. O B-23b continua bloqueando o E0 até ser implementado, revisado, mergeado e implantado em staging. Nada executado.

**Rodada 23 + D-B23-1 — APROVADO COM RESSALVAS pelo Astra** (01/11/2026; 0 P1, 0 P2 novos, 3 P3 documentais; 47/47 hashes; reversões reproduziram a r23 e a r22; git e Render conferidos). D-B23-1 (a) adequada como direção; a prova do B-23b deve cobrir **dependências transitivas** e **efeitos de SQL/gatilhos** nos objetos de cobrança e recuperação, além do grafo de imports. O B-23b continua bloqueando o E0.

**Rodada 24 — só documental (01/11/2026): os 3 P3 da rodada 23.** §2.8: a árvore do merge não é igual a staging por causa de `docs/CONVITES_AVULSOS_PRODUCTION_20261031.md` (só em production); destino = levar a staging antes do congelamento; gates de igualdade do E0/E4 mantidos. §10 (após E5 sem E6): o código antigo **lê** os registros de Convites da candidata; a justificativa passa a ser compatibilidade dos dados (`lib/convites/service.ts:632`). §4.5: cabeçalho da tabela com `5bdd5ac4` e a leitura original em `4ef9adb6`. B-23b: prova ampliada (transitivas e SQL/gatilhos). Nada executado.

**Rodada 25 — só documental (05/11/2026): ramo G-VAZIO.** D-VZ-1 e D-VZ-2 aprovadas por Felipe sobre a direção aprovada com ressalvas pelo Astra. Tratamento das condições (a) a (g) da revisão `revisao-dominio-vazio-r1-astra/RELATORIO.md`: (a) §9.2.2; (b) §9.2.3 e §9.2.4; (c) §9.2.5 e ENC; (d) §9.2.6, §11, E10, E8c, B-25 e B-27; (e) §9.2.7 e §12; (f) §2.9 e §11.2; (g) banner, §9.2 e decisões D-VZ-1 a D-VZ-7. Achados novos desta rodada: 66 conflitos na composição; B-16 fora de staging; 8 serviços no workspace contra 6 do B-22 r20; base `bb65640a` sem reavaliação de compatibilidade; crons de production sem `lastSuccessfulRunAt` na listagem. As referências históricas a `5bdd5ac4` fora das linhas editadas continuam como histórico. Nada executado.

**Rodada 25 — REPROVADA pelo Astra** (05/11/2026; 0 P1, 3 P2, 1 P3; estratégia mantida; `revisao-plano-r25-astra/RELATORIO.md`). P3: o manifesto da rodada 25 tem 50 entradas e 1 linha de comentário, não 51 entradas.

**Rodada 26 — só documental (05/11/2026): os 3 P2 e o P3.** P2-R25-01: §9.2.2 com estrutura e domínio separados, régua por prefixo efetivo, `cadastros_empresas` como histórico, `cadastros_publicos` como cadastro em andamento, trabalho em curso na prova do B-16, créditos gerais VAZIA neste ramo com `origem` e `disputa` fixadas, ações de auditoria nomeadas, exclusões em lista fechada com regra por nome. P2-R25-02: §9.2.4 em classes C1, C2 e C3; L2 permanentemente fechada, sem manifesto; identidade por vários sinais; abertura como entrega própria na §9.2.6; recusa demonstrada só em C1. P2-R25-03: §9.2.5 com RC como única exceção ao R3, resposta imediata à perda de barreira, ponto S no lugar do P6, tabela de saída por estado efetivo e critério de cobertura do F-C; P9 semanal na §9.2.3. Estado do B-16 corrigido na §11.2. Nada executado.

**Rodada 26 — REPROVADA pelo Astra** (05/11/2026; 0 P1, 2 P2, 2 P3; estratégia mantida; `revisao-plano-r26-astra/RELATORIO.md`).

**Rodada 27 — só documental (05/11/2026): os 2 P2 e os 2 P3.** P2-R26-01: §9.2.5 separa reabertura técnica, cancelamento da promoção e fechamento do incidente; ponto S com quatro resultados; LDT, TD e barreira restabelecida definidos; precedência limitada sobre o critério "inseguro" do §9.1; tabela de saída com caminho para F-A com dado; estado atual ilegível nunca reabre; encerramento em `E-V`, `E-D` e `E-P`; RC corrige L1 só em direção ao alvo fechado. P2-R26-02: exceções só em estado terminal e continuidades só `CONCLUIDA`; `revogar-excecao` em C3 e `concluir-continuidade` em C1; C3 com pré-condição real e garantia; inventário de escritores dos objetos CLASSIFICADA; `ASSINATURA_CONTINUIDADE_ATIVA` em L1. P3-R26-01: auditoria em três classes, com `RENOVACAO_*`, `AVISO_ASSINATURA_*` e cobertura por `origem = COBRANCA`. P3-R26-02: pré-condição de `registrar-continuidade` corrigida. Observações do parecer: exceção do runbook em C2, latência do P9 e alcance dos logs no F-C. Nada executado.

**Rodada 27 — REPROVADA pelo Astra** (05/11/2026; 0 P1, 4 P2, 0 P3 novos; estratégia mantida; `revisao-plano-r27-astra/RELATORIO.md`).

**Rodada 28 — só documental (05/11/2026): os 4 P2.** P2-R27-01: ponto S em duas dimensões, atual primeiro e histórico depois, com uma tabela que dá um único resultado; função de comparação única para P7, P8, P9, R1 e R3; marcador de perda não descartada não sai por releitura. P2-R27-02: "C3 com LDT": cada objeto preservado nomeia as entradas que reabre e o controle; L2 nessas entradas a partir de `M`; em `bb65640a` ou rollback, contido até entrega própria, com controle de acesso possível só no painel. P2-R27-03: RC-E, cancelamento externo por Felipe no painel do provedor, com alvo nomeado, releitura e resposta incerta contida. P2-R27-04: nenhum `PENDENTE` não expirado do P3 em diante, por vencimento natural; contagem por situação fixa; pedido, fim do envio e confirmação com classe própria. Nada executado.

**Rodada 28 — REPROVADA pelo Astra** (05/11/2026; 0 P1, 2 P2, 2 P3; estratégia mantida; `revisao-plano-r28-astra/RELATORIO.md`).

**Rodada 29 — só documental (05/11/2026): os 2 P2 e os 2 P3.** P2-R28-01: base exclusiva; função única de conformidade em S e sucessores; na LDT, a regra substitui a matriz só nos objetos nominais; ocorrências de auditoria tratadas identificadas uma a uma, sem novo corte. P2-R28-02: inventário por pontos de entrada guardados, com toda operação mutadora; lista fechada de objetos admitidos; `assinatura_campanhas` e `ia_credito_*` não admitidos; pós-commit na prova do B-16. Sem a guarda, base LDT é `A-FALHA`: saiu a opção de controle de acesso no painel. P3-R28-01: linha de sucesso na tabela de saída. P3-R28-02: definição de L2 e classe por estado. Nada executado.

**Rodada 29 — REPROVADA pelo Astra** (06/11/2026; 0 P1, 1 P2, 1 P3; P2-R28-01 e os dois P3 anteriores resolvidos; `revisao-plano-r29-astra/RELATORIO.md`).

**Rodada 30 — só documental (06/11/2026): o P2 e o P3.** P2-R29-01: `receberWebhookResend` entra nos pontos guardados e na C3, nas duas árvores, com recusa no início da transação e resposta 503; escritores fora dos pontos separados em execução por operador, trabalho já iniciado e entrada externa futura; prova com callback e reentrega; falha de entrega não registrada listada no TD. P3-R29-01: rotas de `sincronizarCobrancaEmpresa` e `liberarIntencaoCobranca` separadas. Também: `simular_corte` e `GET` de pendências fora da guarda, guarda nas funções e não na rota inteira, VSC do artefato efetivo na tabela de saída. Nada executado.

**Rodada 30 — REPROVADA pelo Astra** (06/11/2026; 0 P1, 1 P2, 0 P3; Resend e rota resolvidos; `revisao-plano-r30-astra/RELATORIO.md`).

**Rodada 31 — só documental (06/11/2026): o P2.** P2-R30-01: efeito de `AVISADA` preservada na tela da Gestão e na fila do painel, já na reabertura técnica; decisão de Felipe antes do S, por renovação, entre aceitar, atender fora da ferramenta ou corrigir a tela, com critério na VSC; conciliação da entrega antes de retomar processadores, e estado do endpoint do Resend na §9.2.6. Também: canal de atendimento cobre o cancelamento recusado pela L2; alvos do Resend são alternativos; a recusa com 503 vale só para a guarda. Nada executado.

**Rodada 31 — REPROVADA pelo Astra** (06/11/2026; 0 P1, 1 P2, 0 P3; P2-R30-01 resolvido; `revisao-plano-r31-astra/RELATORIO.md`).

**Rodada 32 — só documental (06/11/2026): o P2.** P2-R31-01: promessas visíveis por assinatura preservada, com ou sem `AVISADA`, inventariadas no artefato efetivo a partir do encerramento anual com devolução proporcional; a decisão de Felipe antes do S passa a cobri-las, com critério na VSC; o atendimento não chama entradas guardadas nem promete execução por RC-E; devolução e estorno fora do RC-E. Nada executado.

**Rodada 32 — APROVADA pelo Astra no escopo documental** (06/11/2026; 0 P1, 0 P2, 0 P3; `revisao-plano-r32-astra/RELATORIO.md`).

**Rodada 33 — só registro (06/11/2026):** Felipe decidiu D-VZ-4 (b), D-VZ-5 (a), D-VZ-6 (a) e D-VZ-7 (a). O contrato da §9.2 não muda. As decisões não autorizam implementação nem operação: suspender crons, promover recortes e implementar B-25, B-26 e B-27 seguem com autorização própria. Promoção NO-GO.

**Rodada 34 — só registro (07/11/2026):** D-VZ-8, decidida por Felipe sobre o achado R1-03 do parecer da B-26 r1: como `assinatura_isencoes` não tem tipo nem situação, a prova da §9.2.2 passa a ser contagem total, hash das colunas estáveis e classificação de cada linha por Felipe no P1; depois disso, qualquer mudança de contagem ou hash é FALHA. Sem coluna, categoria ou migration nova. Alteração só em `documento_verificado` ou `motivo` não é detectada por essa prova, limite aceito pela decisão. A decisão não autoriza implementação nem operação além do já autorizado para a B-26, e a revisão do Astra sobre o texto ainda não ocorreu. Promoção NO-GO.

**Rodada 35 — só documental (09/11/2026):** entrada da migration 118. Cabeçalho, §2.9 (lista de migrations depois da 100), §4.6 nova, §5 (118 nas Neutras), §12 (B-28), §13 (nota de GO) e D-ESC-8 nas decisões. O B-28 foi implementado LOCAL e provado em PG descartável nos dois esquemas de production modelados. Nenhuma operação. Promoção NO-GO.

**Rodada 36 — só documental (09/11/2026):** correções do parecer r1 do Astra (rodada 35 e B-28 REPROVADOS para uso; 0 P1). Plano: D-ESC-8 com transporte, etapa (A-118, E3/A4, E6/A7 ou adiada), estado esperado no B-5 (B-29), transporte do E3 (B-30) e parada na E4b; limites de trava e ponto do 503 corrigidos na §4.6; E3, E4b e E6 com a nota da 118. Código (B-28, LOCAL): PITR também na CLI direta, sessão = credencial do web, 118 presente escrevível pelo web, referência do PITR com conteúdo, impressão ampliada, quatro modelos de production e cota pela conexão do web. Risco residual do DNS declarado no B-28. Nenhuma operação. Promoção NO-GO.

**Rodada 37 — só documental (09/11/2026):** correções do parecer r2 do Astra (B-28 e r36 REPROVADOS para uso; 0 P1). Plano: B-29 com a matriz opção × fase (inclusive a E2c-RECONFERIR do E5b) e os testes E3→E5b e E5b→E6; nota no E5b; B-28 sem risco residual aberto: recusa por padrão sem certificado verificado, com CA/pin no handshake ou exceção D-118-TLS registrada; decisão D-118-TLS nova. Código (B-28, LOCAL): modo TLS, teste de handshake real e impressão completa das políticas com prova de sensibilidade. Nenhuma operação. Promoção NO-GO.

**Rodada 38 — D-118-TLS (09/11/2026):** Felipe escolheu (a). Como o certificado interno do Render é autoassinado, o B-28 r4 (LOCAL) autentica o servidor por canal ligado SCRAM-SHA-256-PLUS por padrão; CA/pin e exceção registrada ficam como alternativas. A D-ESC-8 continua pendente. Nenhuma operação. Promoção NO-GO.

**Rodada 39 — parecer r4 (09/11/2026):** o código foi APROVADO COM RESSALVAS (1 P3: desafio SCRAM duplicado gerava duas provas, agora recusado) e o plano r38 REPROVADO (1 P2: garantia "nenhuma prova sai" valia só para os atalhos; o impostor completo recebe o ClientProof). Garantia corrigida, residual registrado como D-118-TLS-R e regra de parada com rotação da credencial. Nenhuma operação. Promoção NO-GO.

**Rodada 45 — B-29 (c) revisado (10/11/2026):** Astra (10/11) APROVOU COM RESSALVA (0 P1, 0 P2, 1 P3: faltava cenário negativo da matriz no E5b); P3 corrigido LOCAL: teste `MATRIZ_VAZIA_COM_LINHAS` no E5b, agregador 43/43, ESLint 0, 17/17 mutantes (P17 = E5b ignora a matriz). Evidências `b5-pos-e3-r2.diff`, `mutantes-r2.log`, `teste-agregador-r2.log`, `eslint-r3.log` e `SHA256SUMS-r2` em `ambientes-locais/b5-pos-e3-20261109/`. Nenhuma operação. Promoção NO-GO.

**Rodada 44 — B-29 (c) LOCAL (09/11/2026):** modo E5b do B-5 (`--conferir-b5-estado-pos-e3`, bloco `CONFERIR-B5-ESTADO-POS-E3`) no clone `kidmais-manager-b5-pos-e3-20261109` (branch `codex/b5-pos-e3-20261109` sobre staging `afeef387`), sem commit. Achado que motivou: com o E3 aplicado, os modos do E1 e da E2c davam `PREFIXO_DIVERGENTE 089/092/093:completa` (única divergência, provada em PG). Validação LOCAL: agregador 43/43, blocos 13/13 (contagem do TODOS corrigida e repetida), ESLint, sonda PG 18 descartável (9 execuções, 0 fora de READ ONLY, 0 escrita), 16/16 mutantes. Evidências em `ambientes-locais/b5-pos-e3-20261109/`. Nenhuma operação. Promoção NO-GO.

**Rodada 43 — D-ESC-8 (09/11/2026):** parecer do Astra APROVOU o delta documental r41→r42 (0 achados). Felipe informou `CONTRACT_IMPORT = false` em production e escolheu a opção (c): a 118 na E6, depois da 100 e antes da 091, do artefato `M`; grupo desligado até o fim da E6; B-30 dispensado; B-29 na opção (c) (B-5: `ausente` no E1, na E2c e na E2c-RECONFERIR do E5b; `completa` depois do E6). Nenhuma operação. Promoção NO-GO.

**Rodada 42 — D-118-TLS-R (09/11/2026):** parecer r6 do Astra APROVOU o código B-28 r6 e o delta r41 da 118 (0 P1/P2/P3). Felipe escolheu a opção (a) da D-118-TLS-R, confirmando que a senha do web de production é a gerada pelo Render. Nenhuma operação. Promoção NO-GO.

**Rodada 41 — parecer r5 (09/11/2026):** código e plano r39 REPROVADOS pelo mesmo P2: o impostor que recebe o ClientProof pode encerrar com Ok prematuro (ou fechar, repetir, esperar o timeout), e o bloco ainda dizia "nada foi enviado" para `CANAL_NAO_AUTENTICADO`, com rotação só para duas mensagens. Correção (B-28 r6, LOCAL): toda falha do login leva o prefixo de fase `CANAL_ANTES_DA_PROVA` ou `CANAL_PROVA_EXPOSTA`; bloco, comentário, B-28, D-118-TLS e D-118-TLS-R falam por fase; qualquer falha depois da prova (ou login travado sem prefixo) manda parar e girar a credencial. Regressões: desafio válido → prova → Ok prematuro, e fechamento depois da prova. Nenhuma operação. Promoção NO-GO.
