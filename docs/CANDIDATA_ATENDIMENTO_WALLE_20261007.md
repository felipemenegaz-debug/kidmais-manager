# Candidata de integração LOCAL — Atendimento WhatsApp + Wall-e (07/10/2026)

Branch local `whatsapp/candidata-walle-20261007`, worktree `C:\Users\Glass\.codex\worktrees\0997\kidmais-candidata-walle`.
Nada foi publicado: sem push, sem merge remoto, sem deploy, sem migration ou SQL em banco persistente. A r27 congelada
(`whatsapp/wall-e-correcoes-r27`, `8cfb645`) e as suas evidências não foram alteradas.

## 1. Base reconfirmada (leitura do GitHub por `git fetch`, 07/10/2026 ~06:00 -03)

| Referência | Commit | Observação |
|---|---|---|
| `origin/staging` | `755e5fe` | PR #123 (venda por assinatura), 07/10 05:19 — **100 commits** desde a base antiga |
| `origin/production` | `79d955d` | PR #105, 06/10 21:59 |
| `origin/main` | `9765965` | 22/09 |
| PR #80 `whatsapp/atendimento-ia-v1` | `a9e2d55` | **não mesclada**; continua sobre `ff095cf` |
| Base comum da nossa linha com staging | `ff095cf` | staging de 04/10 |

**Limites operacionais** (`docs/OPERACAO_AGENTES.md`):
- Leitura do GitHub e trabalho local são permitidos.
- Push, merge, deploy, migrations, SQL de escrita, troca de `DATABASE_URL`, env e segredos exigem autorização explícita
  do Felipe, para o alvo e a ação.
- O banco real `kidmais_manager` nunca é usado.
- O S11 e o runner da sessão Painel não são tocados.
- O estado dos bancos de staging e de produção fica como **"estado não verificado"**: esta entrega não leu nem aplicou
  nada neles.

## 2. Composição

| Commit | O que é |
|---|---|
| `8cfb645` | r27 congelada (holdout 27: 0 falhas críticas; §4.28) |
| `8543c06` | Pendências do holdout 27, corrigidas em branch própria `whatsapp/wall-e-r27-pendencias` (§4.29; **não medidas** por holdout novo) |
| `050cdb0` | Merge local de `origin/staging` (`755e5fe`) + renumeração das migrations do atendimento |
| `68b61ea` | Avaliação em IA real preparada (não executada), ensaio simulado, função sem uso removida |

## 3. Diff acumulado (candidata × `origin/staging`)

- 212 commits; 1.735 arquivos; +4.387.821 / −7 linhas.
- **Evidência de avaliação:** `scripts/walle-avaliacao/resultados` tem 1.542 arquivos, +4.347.004 linhas e 119 MB.
  Junto vêm corpora, estresse, avaliador e régua (73 arquivos, +22 mil linhas).
- **Produto:** 56 arquivos em `lib` (+11.085), 13 em `components` (+1.363), 10 em `app` (+239), 20 em `database`
  (+1.034, 5 migrations com rollbacks e checks), 17 em `docs` (+4.663) e o worker
  `scripts/whatsapp-atendimento-worker.mjs`.
- **Arquivos alterados pelos dois lados:** 7. Os outros 259 arquivos vindos de staging ficaram idênticos a
  `origin/staging`.

## 4. Migrations

**Colisão encontrada:** staging passou a usar a 064 (reimportação), a 066 (Pix), a 067 (modelo comercial), a 068
(cobrança) e a 069 (cadastro público). A nossa linha usava a 064 (prontas), a 066 (mídia) e a 067 (Wall-e) com conteúdo
diferente. O postcheck da 067 colidia até no nome do arquivo.

**Renumeração na candidata** (é uma proposta: os números precisam ser reservados com as outras sessões antes de
publicar):

| Antes (PR #80 / fase B / Wall-e) | Candidata | Dependência |
|---|---|---|
| `20261001_060_whatsapp_atendimento` | **mantida** (staging não tem 060) | base do atendimento |
| `20261004_064_whatsapp_mensagens_prontas` | `20261007_070_whatsapp_mensagens_prontas` | 060 |
| `20261004_065_whatsapp_nome_perfil` | `20261004_065_whatsapp_nome_perfil` | 060 |
| `20261005_066_whatsapp_prontas_midia` | `20261007_071_whatsapp_prontas_midia` | 060, 070 |
| `20261006_067_wall_e_atendimento` | `20261007_072_wall_e_atendimento` | 060, 070, 071 |

O que acompanhou a renumeração:
- rollbacks e postchecks;
- as chaves de decisão do rollback (`kidmais.rollback_07x_*`, antes `rollback_06x_*`);
- as suítes (`migration-07x`, `coexistencia-060-065`, `coexistencia-071`);
- o código de erro `ATENDIMENTO_RECURSO_072_INDISPONIVEL`;
- os campos internos da API da tela (`recursos071`, `r072`);
- os textos da tela ("migration 072").

A detecção de schema é feita pelo catálogo (colunas e tabelas), não pelo número. Os resultados de medição gravados não
foram reescritos e continuam citando a numeração antiga.

**Rollback:**
- Ordem: 072 → 071 → 065/070 → 060.
- O down da 070 falha fechado com a 071 presente.
- **O down da 071 é destrutivo** (apaga a mídia das respostas e as prontas de foto e vídeo).
- Com dados dos recursos do Wall-e no banco (arquivos, PDFs, rascunhos, várias saídas, memória ou passagem), o down
  da 072 exige a decisão explícita `kidmais.rollback_072_descartar = 'sim'`.

**Inventário** (`scripts/production/check-migrations.mjs`): é a união. As migrations 060 e 070–072 exigem autorização
explícita, como as de staging.

## 5. Compatibilidade

**Conflitos resolvidos:**
- `app/admin/login/page.tsx`: os dois lados criaram "mostrar senha". Ficou a versão de staging.
- `database/checks/20261006_067_postcheck.sql`: ficou o de staging. O do Wall-e virou `20261007_072_postcheck.sql`.
- `check-migrations.mjs`, `production.test.mjs` e `regressao-v1-selecao.cjs`: união das duas listas.

**Mescla automática:** `components/admin/AdminShell.tsx` e `lib/inteligencia/arquitetura.test.ts`. Os dois passaram
nos testes e no build.

**Dependência nova de staging:** `qrcode-generator` 2.0.4 (MIT). No node_modules local ela foi copiada de uma
instalação local da mesma versão, sem download.

**Coexistência do schema integrado:**
- **Comprovada:** aplicação conjunta no banco da demo. Foram aplicados o modelo 063, depois as 064/066/067/068/069 de
  staging (pré e postchecks) e as 070/065/071/072 (postchecks), sem erro.
- **Não testada:** rollback cruzado entre as migrations de staging e as do atendimento no mesmo banco.

## 6. Gates (locais)

| Gate | Commit | Resultado |
|---|---|---|
| `check:v1:static` | `050cdb0` | PASS — 2452/2452 + 103/103, lint 0 erros (2 avisos), TypeScript, build |
| `check:v1:static` | `68b61ea` | PASS — 2452/2452 + 103/103, lint, TypeScript, build |
| PostgreSQL descartável, **todas** as suítes do repositório (as de staging inclusive) | `050cdb0` | PASS — 56 execuções em 50 arquivos; porta 55616; limpeza comprovada |
| Suítes do atendimento, Wall-e e avaliador | `68b61ea` | 422/422 |
| Inventário de migrations (`production.test.mjs`) | `050cdb0` | 37/37 |
| Demo: schema integrado + fumaça (valor, mês novo, confirmação da data, passagem) | `68b61ea` | ok |

O CI do GitHub **não rodou**: a candidata é local.

Entre `050cdb0` e `68b61ea`, o código mudou só pela remoção de uma função sem uso. Por isso o PostgreSQL não foi
repetido.

## 7. Avaliação com IA real (preparada; não executada)

- `scripts/walle-avaliacao/avaliar-candidata-ia.ps1` roda a candidata contra o holdout 27 e o holdout 26 com as travas
  do avaliador:
  - branch conferida;
  - livro único conferido antes de pedir a chave;
  - chave só em prompt oculto e só no ambiente do processo filho;
  - rede só para a OpenAI;
  - nenhum banco.
- **Ensaio `-Simular`** (sem rede, nada no livro): 0 falhas críticas nos dois holdouts; ~88 mil tokens e ~US$ 0,011
  por rodada.
- **Livro único em 07/10:** 0 de 300 mil tokens e US$ 0,00 de 0,20. As duas rodadas (~176 mil tokens, ~US$ 0,021)
  cabem, se nada mais for gasto antes.
- Para executar, o Felipe roda no terminal dele (a chave é pedida mascarada):
  `powershell -ExecutionPolicy Bypass -File scripts\walle-avaliacao\avaliar-candidata-ia.ps1`.

## 8. Demo isolada da candidata

Detalhes em `.local-ux/wall-e/demo/LEIA-ME.md`, fora do Git:
- **Endereços:** banco 127.0.0.1:55620 (base `kidmais-demo-walle-candidata-20261007-de9d19`), tela em
  http://localhost:3150 e celular simulado em http://127.0.0.1:3151.
- **Modo:** regras, sem custo.
- **Proteções:** transporte simulado. As demos r18 (55590/3130/3131) e r21 (55600/3140/3141) são protegidas e
  continuam no ar.

## 9. Pendências do holdout 27

Registradas e corrigidas na §4.29 de `docs/WALL_E_ATENDIMENTO.md`, na branch `whatsapp/wall-e-r27-pendencias`:
- "vença" passa a ser vencimento (cláusula 7);
- "horinha" passa a ser horários (cláusula 8);
- "entrada" como lugar deixa de ser sinal; a frase do sinal fora de contexto passa a ser conteúdo irrelevante na régua;
- a oferta "pago X… topa?" passa a ser negociação.

A medição da r27 não mudou.

## 10. Bloqueadores para publicação

1. **Numeração das migrations:** 070–072 são proposta local. Precisam ser reservadas com as outras sessões, porque
   staging criou a 068 e a 069 hoje. Se alguém usar 070+ antes, é preciso renumerar de novo e repetir os gates.
2. **Caminho de publicação:** a PR #80 (`a9e2d55`) não está mesclada e ficou 100 commits atrás de staging. Falta
   decidir como publicar (atualizar a PR #80, que exige push autorizado, ou abrir uma PR nova). A ordem de gates do GOAL
   da PR #80 continua: S11 do Painel encerrado, merge, Validar, novo E2a, backup com restauração comprovada e aplicação.
   O estado atual do S11 precisa ser confirmado com a sessão Painel.
3. **Artefatos de avaliação no diff:** 119 MB e 4,35 milhões de linhas em `scripts/walle-avaliacao/resultados`. Falta
   decidir o que vai para staging; a recomendação é só avaliador, régua, holdouts e um resumo, com o resto numa branch
   ou arquivo de evidências.
4. **Migrations 060 e 070–072:** não foram aplicadas em nenhum banco persistente por esta entrega, e o estado de
   staging e produção é "não verificado". Aplicar exige leitura datada (E2a), backup com restauração comprovada e
   autorização explícita. O down da 071 é destrutivo.
5. **Rollback cruzado** entre staging e atendimento no mesmo banco: não testado.
6. **Canal WhatsApp:**
   - a autenticação real e a Partner API do Gupshup estão pendentes (chamado #277630);
   - faltam o receptor único (E0) e o OTP preservado (E3);
   - não ativar antes da comprovação.
7. **IA real não medida na candidata:** o script está pronto e falta rodar com a chave. Até lá, publicar só no modo
   regras (`WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO=regras`).
8. **Pendências do h27:** foram corrigidas depois de ler o holdout e não têm medição independente. Antes de publicar,
   é preciso um holdout novo ou aceitar explicitamente a correção só com regressão.
9. **Pré-requisitos de ambiente** (§7 e §8 de `docs/WALL_E_ATENDIMENTO.md`):
   - `WHATSAPP_ATENDIMENTO_MIDIA_ORIGEM` em https;
   - orçamento de IA (`AI_BUDGET_JSON`) para o modo IA;
   - autorização material por material na Biblioteca;
   - cadastro real da Kidmais (tabela de preços, endereços, pacotes, buffet, perguntas frequentes, contrato vigente).
   Hoje só existem dados sintéticos.
10. **Revisão e CI:**
    - falta revisão humana do código de produto (~13,7 mil linhas em `lib`, `components`, `app` e `database`) e do
      merge;
    - o CI do GitHub precisa rodar no SHA exato antes do merge;
    - o Render (branch e auto-deploy) precisa ser revalidado por leitura antes de qualquer merge.

**Não bloqueia:** na mesma resposta, a pergunta de confirmação da data aparece antes do valor recalculado (UX; vista
na fumaça da demo).
