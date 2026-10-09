# Revisão final da integração `c2f7e47` (Wall-e r47 + staging), 09/10/2026

Sem rodada nova de inteligência. Sem push, merge, deploy, migration persistente ou envio. `f3c78bb` e a PR #80 (`a9e2d55`)
preservadas. **S11 do Painel: bloqueio mantido** (sem evidência atual; a sessão do Painel é dona).

Contexto: [INTEGRACAO_WALLE_R47_20261009.md](INTEGRACAO_WALLE_R47_20261009.md) ·
[HOMOLOGACAO_WALLE_R47_20261009.md](HOMOLOGACAO_WALLE_R47_20261009.md) · rascunho da PR:
[PR_WALLE_R47_RASCUNHO.md](PR_WALLE_R47_RASCUNHO.md).

**Atualização (09/10, noite):** H1 e M1–M4 corrigidos e provados em `4ee88a0` — ver
[CORRECOES_INTEGRACAO_WALLE_R47_20261009.md](CORRECOES_INTEGRACAO_WALLE_R47_20261009.md). D1–D4 seguem pendentes para a
ativação real; o veredito abaixo descreve `c2f7e47`.

**Veredito (em `c2f7e47`): NÃO pronta para PR.** Um achado HIGH confirmado por execução (rollback da 077 fora de ordem) e quatro MEDIUM
precisam de correção ou de decisão explícita antes do push (§2.1).

---

## 0. Leituras desta revisão [VERIFICADO 09/10, 21:39–21:47Z, só leitura]

| Item | Valor |
|---|---|
| `staging` | **`41bd4e5`** (avançou desde a integração; 1 commit **só de docs**: ensaio de assinatura rodada 5 e teto de build; sem migration; nenhum arquivo em comum com a integração) |
| `production` / `main` | `4af8b38` / `9765965` |
| PR #80 head | `a9e2d55` (inalterada) |
| Render — web staging `srv-daif418ae00c73e8k2gg` | branch `staging`, **auto-deploy OFF**, previews OFF; build = `npm ci && check:v1:static && build`; start = `init-staging-data.cjs && npm start` (sem migrations: o script não executa SQL); deploy LIVE `dep-db4llfgm7kps73ca2pkg` em `9ddb955` (21:27Z) |
| Render — cron staging `crn-db493i142hec73ahmoe0` | branch `staging`, auto-deploy OFF (assinatura; não usa o atendimento) |
| Render — web produção `srv-dak77m2d0e5s73b8rkkg` | branch `production`, auto-deploy OFF |
| Teto de builds do Render | US$ 10/mês, US$ 5 gastos antes do ensaio (registro do staging, não lido no painel). Cada deploy consome minutos de pipeline. |
| Números 076–078 | livres em **156 branches remotas**, **148 heads de PR** e nas 77 worktrees locais deste clone (fora as do atendimento) |

---

## 1. Cobertura da PR #80 e da fase B

### 1.1 PR #80 (`ff095cf..a9e2d55`: 59 commits, 84 arquivos, +7.146/−8)

Conferência arquivo a arquivo (`pr80-cobertura`): **31 idênticos**, **51 evoluídos** (r35 → r47), **2 renomeados** (os
postchecks `20261004_064_*` são os `20261009_076_*`), **0 ausentes**. Todos os **191 nomes de teste** da PR existem na
integração; os **17 códigos de erro** da PR existem (a integração tem 24).

| Funcionalidade da PR #80 | Commits | Na integração |
|---|---|---|
| Fila, webhook durável, worker, tela, migration 060 | `a7ac6bd`, `9ef4cb8` | incluída; 060 **idêntica** |
| Receptor único, envio 2xx Gupshup, encaminhamento sem modelo, limites | `9ef4cb8` | incluída |
| Correções da revisão (sem 503 eterno, saída vencida não sai, entrada atrasada não duplica, contato mascarado no servidor) | `a588185` | incluída (testes presentes) |
| Resposta revogada não sai; configuração travada ao gravar | `2395935`, `a55aed8` | incluída |
| Encerrar cancela pendentes, confirmação, foco, contador por direção | `c091b02`, `e44eb63`, `f88a84e`, `ba14dc0`, `25f1efd`, `fd7b131` | incluída |
| Mensagens prontas (fase A), prévia presa à conversa, foco da biblioteca | `e44eb63`, `62f2e10`, `730ba89` | incluída; migration **064 → 076** (só o número muda) |
| Nome e número do contato, migration 065 | `48034b5`, `090e7df` | incluída; 065 igual exceto 2 comentários |
| "Voltar às conversas" no celular | `9145e1d` | incluída |
| Empresa ativa explícita com a 063 do painel; seleção pendente; acesso antes da configuração | `ba9f8c4`, `d623c5b`, `cfc98c9`, `e11d7a7` | incluída |
| Data do modelo no formato do cliente | `0cc0758` | incluída |
| **Mostrar/Ocultar senha no login administrativo** | `9c396da` | **superada pelo staging** (`249cf86`): a integração mantém a versão do staging (`app/admin/login/page.tsx`, com `aria-pressed`); a da #80 não entra |
| Documentação (16 docs) | vários | incluída (evoluída) |

### 1.2 Fase B (`1f938d2`, commit local sem push, pai `a9e2d55`)

`1f938d2` **não é ancestral** de `c2f7e47`: o conteúdo entrou reaplicado e renumerado (066 → 071 → 074 → **077**). Os 30
arquivos foram conferidos:

| Funcionalidade da fase B | Arquivos (fase B → integração) | Na integração |
|---|---|---|
| Migration de mídia das prontas + checks + down destrutivo | `20261005_066_*` → `20261009_077_*` | **incluída**; SQL idêntico exceto o número nas mensagens (066→077, 064→076); down exige `kidmais.rollback_077_descartar_midias` e `_descartar_prontas_midia` |
| Envio preso à versão da prévia (`FOR SHARE`, 409 `ATENDIMENTO_PRONTA_MIDIA_ALTERADA`) | `service.ts`, `erros.ts` | incluída (e estendida à 078: só `PUBLICADA`) |
| Foto/vídeo no transporte Gupshup (`image {originalUrl, previewUrl, caption}`, `video {url, caption}`) | `transporte.ts` | incluída |
| Biblioteca completa: busca, categorias, favoritas, atalhos ampliados | `prontas.ts`, `prontas-servico.ts`, `MensagensProntas.tsx` | incluída (evoluída: estados, arquivos da 078) |
| Tela: anexo marcado na recusa, foco em "Remover anexo" | `AtendimentoWhatsapp.tsx`, `anexo-versao.test.ts` | incluída |
| Testes da 066 (PostgreSQL, coexistência, unitário) | `migration-066*`, `coexistencia-066*` → `migration-077*`, `coexistencia-077*` | incluídos; **0 nomes de teste ausentes** |
| Inventário e seleção de suítes | `check-migrations.mjs`, `production.test.mjs`, `regressao-v1-selecao.cjs` | incluída (como 077) |

**Ausente da fase B: nada.** As linhas não idênticas são evolução posterior (r35–r47), não remoção.

---

## 2. Revisão do diff integrado (`9ddb955..c2f7e47`, produto: 109 arquivos)

Quatro revisões independentes, só de leitura (migrations; permissões/isolamento; webhook/fila/desligamento; proteção
de dados), e conferência própria dos achados principais. "Confirmado" = reproduzido por execução ou lido diretamente.

### 2.1 Achados que bloqueiam a PR (corrigir ou aceitar explicitamente)

| # | Sev. | Achado | Evidência | Correção proposta |
|---|---|---|---|---|
| **H1** | **HIGH** | **O down da 077 não recusa com a 078 aplicada.** O comentário da 078 diz que falha fechado, mas o `DROP COLUMN midia_tipo` derruba junto a FK da própria tabela. Resultado: estado misto (arquivos, `estado`, `finalidade`, `origem_grupo_id` ficam; mídia da 077 sai); depois o down da 078 quebra e o precheck da 077 aceitaria reaplicar. | **Confirmado por execução** (cluster descartável, inventário integrado, tabelas vazias): `down 077: CONCLUIU`; objetos depois: `arquivos=true, prontas_estado_078=true, prontas_midia_077=false`. Rollback `20261009_077_*_down.sql:30-35`; comentário `078:25-26`. | Guarda no down da 077: recusar se `to_regclass('public.whatsapp_atendimento_arquivos')` existir ou se houver colunas da 078; corrigir o comentário; teste PostgreSQL "down fora de ordem recusa". |
| **M1** | MEDIUM | **O down da 060 não recusa com 065/076/077/078 presentes.** Com tabelas vazias conclui; prontas/arquivos ficam órfãos e o down da 077 passa a falhar. | **Confirmado por execução**: `down 060: CONCLUIU`; depois `down 077: relation "whatsapp_atendimento_mensagens" does not exist`. `060_down:17-21,37-41`. | Guarda: recusar se existir `whatsapp_atendimento_mensagens_prontas`, `_arquivos` ou a coluna `nome_perfil`; mesmo padrão no rollback_precheck da 060; teste. |
| **M2** | MEDIUM | **Resumo da conversa lê o turno sem empresa** (`configuracao_agenda` é por empresa/unidade desde a 062): a tela da equipe pode mostrar nome/horário do turno de outra empresa. O cliente não é afetado (as fontes do Wall-e usam o repositório com escopo). | Lido: `walle/resumo.ts:30` `... FROM configuracao_agenda WHERE codigo=$1 AND ativo ...`; correto em `fontes-postgres.ts:64,128`. | Usar `listarConfiguracoesAgendaAtivas(tx, escopo)`; teste com o mesmo código em duas empresas. |
| **M3** | MEDIUM | **Com a IA global desligada (`INTELIGENCIA_ENABLED`), a fila para inteira, mas a recepção continua marcando mensagens como automáticas**: conversas ficam em IA sem o texto de encaminhamento e são respondidas horas depois quando a IA volta (dentro das 24 h). Nem o modo regras roda. | Lido: `modelo.ts:16` `if (!inteligenciaAtiva(process.env)) return { estado: 'DESLIGADO' ...`; `service.ts:109` não consulta a chave. | Ou a recepção considera a chave (não automático → equipe), ou o processador segue com encaminhamento/regras quando a IA global está desligada. Teste. |
| **M4** | MEDIUM | **Entrada sem prazo de validade** (só a saída tem 15 min): com worker parado ou `config.ativo` desligado com fila, o Wall-e pode responder uma mensagem de horas atrás como atual. | Lido (revisão): `worker.ts:23` aplica o prazo só a `SAIDA`. | Prazo para entrada PENDENTE (ex.: além de N min → equipe sem resposta automática). Decisão de produto + teste. |

### 2.2 Proteção de dados (decisão antes da ativação real; não bloqueiam a PR com o canal desligado)

| # | Sev. | Achado | Evidência | Encaminhamento |
|---|---|---|---|---|
| D1 | MEDIUM | **Máscara antes do modelo incompleta**: passam CPF com espaços, telefone sem DDD, CEP/endereço e nomes; dados de saúde de criança ("meu filho … tem APLV") podem ir ao provedor externo. O modo padrão é `MODELO`. | Lido: `core.ts:45-50`; `walle/porta.ts:19-20`. | **Ativar só em `WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO=regras`** até ampliar a máscara e decidir provedor/transferência internacional (LGPD arts. 11, 14, 33). |
| D2 | MEDIUM | **Sem retenção nem exclusão** de conversas, mensagens, `nome_perfil`, `passagem.ultimaMensagem` (500 caracteres brutos); FKs sem `ON DELETE`: pedido do titular exige SQL manual em cadeia. | Lido: `060:57-101`, `065:30`; `resolver.ts:862`. | Procedimento de exclusão/anonimização por contato e prazo de retenção antes de produção. |
| D3 | MEDIUM | **Arquivos da biblioteca imutáveis e públicos por token sem expiração/revogação**; arquivar a pronta não invalida o link; fotos de festa tendem a ter crianças. | Lido: `078:76-82` (trigger bloqueia UPDATE/DELETE), `arquivos-publico.ts:9-22`. | Revogação (rota confere pronta PUBLICADA ou token rotacionável) e exclusão controlada antes de produção. |
| D4 | LOW | Caminho sem Wall-e (fase B) envia ao modelo o histórico de 24 h (até 8 entradas), não só a mensagem atual. | `worker.ts:84,93`. | Documentar ou limitar. |

### 2.3 Demais achados (LOW/INFO, não bloqueiam)

- **Migrations:**
  - `origem_id` (060) e `origem_grupo_id` (078) são FKs de coluna única, sem empresa/ambiente; as demais são compostas. O serviço impede a mistura de empresas, mas fica uma brecha de defesa em profundidade.
  - Usuários referenciados sem amarra de membership no banco.
  - A 078 não tem rollback_postcheck.
  - Os postchecks conferem menos do que as migrations afirmam.
  - O precheck da 078 conta restrições sem filtrar tabela.
  - Os downs de 060/065/076 não dizem que apagam dados de **todas** as empresas, ao contrário dos de 077/078.
  - O comentário de 04/10 na 065 cita a 076.
  - O teste do inventário não fixa os checks esperados de 065/076–078.
  - A suíte `coexistencia-staging` cita só 064/066–070 do staging. A coexistência com 071–075 está coberta pela prova de catálogo, mas não por suíte.
- **Permissões:**
  - O ADMINISTRATIVO vê rascunhos e links públicos da biblioteca (`?gerenciar=1`).
  - Qualquer papel assume, encerra ou devolve a conversa de outro atendente (com versão e auditoria).
  - O semáforo de upload é ocupado antes da autenticação.
  - A rota pública carrega o conteúdo (até 16 MB) antes de conferir o token.
  - O menu "Atendimento WhatsApp" aparece para todas as empresas; o servidor bloqueia.
- **Webhook/fila:**
  - O status do template de OTP passa a ser gravado em `whatsapp_atendimento_status` com a recepção ligada. Com o banco fora, o webhook responde 503 a esses status e o Gupshup tenta de novo. O OTP não consome status, e `lib/identidade`, `parser.ts` e `correlacao.ts` não mudaram.
  - Falha assíncrona de entrega não devolve a conversa à equipe.
  - `respostasPor24h` conta grupos (até 10 saídas cada).
  - As chaves de ambiente só valem após reinício; desligamento **imediato** = `config.ativo` na tela, assumir/encerrar, PARAR.

### 2.4 Conferido sem problema (resumo)

- **Tenant:**
  - a empresa vem só de `WHATSAPP_ATENDIMENTO_EMPRESA_ID`;
  - a empresa ativa da sessão é conferida, com `withTenantTransaction`/`provarTenant` reutilizados;
  - o papel vem da membership;
  - toda consulta por id leva `empresa_id` + `ambiente`, exceto M2;
  - as FKs compostas recusam ids de outra empresa.
- **CSRF:** `exigirApiAdminCrmDisponivel` em todas as rotas novas; nenhum arquivo de `lib/http`, `lib/saas`, `lib/autenticacao` ou `lib/assinatura` mudou.
- **Webhook:**
  - segredo em tempo constante;
  - sem segredo, 503 (fail-closed);
  - corpo de até 64 KB;
  - receptor único;
  - lista de contatos fail-closed em staging;
  - deduplicação por `externa_id`.
- **Fila:**
  - `SKIP LOCKED`, uma tarefa por conversa;
  - **sem reenvio automático** (INCERTO e FALHOU não reprocessam);
  - timeouts de 10 s (Gupshup) e 15 s (modelo);
  - falha do modelo leva à equipe;
  - configuração alterada revoga a saída gerada.
- **PARAR e pausa:** PARAR vale mesmo com a automação desligada; a pausa persistente trava o envio e o "retomar".
- **Modelo:**
  - JSON estrito com enums;
  - tudo revalidado sem modelo;
  - fatos (preço, agenda, contrato) vêm do domínio;
  - nenhum prompt persistido;
  - nenhum `console.*` com dados;
  - segredos nunca em logs nem em respostas.
- **Migrations:**
  - `empresa_id`/`ambiente` NOT NULL em todas as tabelas novas;
  - `lock_timeout`;
  - prechecks fail-closed;
  - nenhuma reescrita de tabela grande;
  - nada fora do atendimento é alterado.
- **Deploy:** `init-staging-data.cjs`, `package.json` e o proxy não mudam na integração.

---

## 3. Provas: o que é cada uma

### 3.1 Executadas (local, cluster descartável, sem rede)

| Prova | SHA | Resultado |
|---|---|---|
| Unitárias | `c2f7e47` | 608/608 |
| `check:v1:static` | `c2f7e47` | PASS (2.696 + 103) |
| `check:v1:postgres` completo | `82770d1` (difere de `c2f7e47` só por um comentário fora das suítes) | 60 arquivos, 371 testes, 0 falhas |
| Código do staging (`9ddb955`) com o inventário integrado | — | 48 arquivos, 359 testes, 0 falhas |
| Catálogo: schema integrado fora do atendimento = staging | — | igual (5.612 linhas) |
| Downs **na ordem** 078→077→076→065→060 | — | schema exato do staging |
| **Downs fora de ordem** (esta revisão) | — | **077 e 060 não recusam (H1, M1)** |

**Limites da prova de rollback (tabelas vazias):**
- não exercita as decisões destrutivas com dados nem a recusa com fila ativa; esses casos são cobertos pelas suítes `migration-076/077/078`, que rodam no cluster descartável, não em dados reais;
- não mede tempo de lock nem volume;
- não prova a ordem com dados de mídia/PDF;
- não prova a restauração de backup;
- não substitui E2a nem o postcheck no banco real.

O H1 mostra que "na ordem certa funciona" não basta: os downs precisam recusar fora de ordem.

### 3.2 Equivalência (não é execução no ambiente real)

- `c2f7e47` × `f3c78bb`:
  - 3.990 mensagens, 0 diferenças: regras em h1–h47 e as leituras gravadas da IA real h44/h45/h47;
  - mesmos 233 arquivos;
  - 51.065 linhas idênticas, descontada a renumeração.
- PR #80 e fase B contidas (§1).

### 3.3 Avaliação real

- IA real r47 × h47 (`mv1egh8a`), rodada pelo Felipe **em `f3c78bb`**:
  - 0 críticas, 29/29, 68/68 chamadas;
  - aa52 não crítico.
- Vale para `c2f7e47` **por equivalência** (3.2), não por execução nova.
- Catálogo **sintético**.
- Nenhuma avaliação com dados reais da Kidmais.

### 3.4 Pendências externas (nenhuma resolvida)

- **Gupshup: BLOQUEADO.** Autenticação real e Partner API pendentes (chamado #277630). O envio 2xx só foi comprovado em teste anterior. **Não tratar como desbloqueado.** Alternativa Twilio: sem adaptador.
- **E0** (receptor único) e **E3** (OTP público funcional) no ambiente-alvo: não verificados.
- **Bancos de staging/produção:** estado não verificado. A 060/065/076–078 nunca foi aplicada em banco persistente.
- **S11 do Painel:** bloqueio mantido.
- **Dados reais da Kidmais**, `AI_BUDGET_JSON` da capacidade `whatsapp_atendimento` e variáveis do ambiente.
- **Revisão humana e CI da PR.**
- **Orçamento de build do Render.**

---

## 4. Verificações antes do push

| # | Verificação | Como | Estado agora |
|---|---|---|---|
| P1 | Corrigir H1, M1, M2, M3 (e decidir M4) em commits próprios na branch de integração; testes novos | local | **pendente** |
| P2 | Atualizar com `origin/staging` atual (`41bd4e5`, só docs, hoje) e repetir **todos** os gates no SHA final (unitárias, estática, PostgreSQL completo, comportamento × r47, prova de catálogo e downs fora de ordem) | local | pendente |
| P3 | **Reserva 076/077/078** registrada com as outras sessões, relida imediatamente antes do push (branches, PRs, worktrees) | leitura | livres às 21:47Z; **reserva não registrada** |
| P4 | **Render relido** imediatamente antes: web/cron de staging e produção com auto-deploy OFF e branches corretas. Um push em branch nova não dispara deploy; o merge em `staging` também não, enquanto o auto-deploy estiver OFF. Confirmar que nenhum serviço acompanha a branch nova. | Render | OFF às 21:4xZ |
| P5 | Orçamento de build: CI do GitHub ok; **nenhum deploy** sem autorização (o teto do Render é compartilhado com o ensaio de assinatura) | decisão | — |
| P6 | **S11 do Painel** com evidência atual da sessão dona | Felipe / sessão Painel | **bloqueado** |
| P7 | Decisão da PR: **PR nova** a partir da integração e fechar a #80 sem merge (recomendado), ou atualizar a #80 | Felipe | pendente |
| P8 | Autorização explícita de push (branch `whatsapp/integracao-walle-r47-20261009` ou nome final) | Felipe | pendente |
| P9 | Conferir que o diff da PR não leva artefatos locais (`.local-ux/`, logs, `node_modules`) e que `.gitignore` cobre | local | a fazer no SHA final |
| P10 | Depois do push: CI verde **no SHA exato**; revisão humana; só então merge (autorização separada) | GitHub | — |
| P11 | Migrations: só depois do merge e com E2a datada para 076–078, backup com restauração comprovada e autorização explícita | Felipe | — |
