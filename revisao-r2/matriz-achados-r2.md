# PR #91 — matriz de achados, rodada R2 (para nova revisão independente)

Correções **locais**, sem commit, push, banco, reparo real, merge ou deploy. Diff: `revisao-r2/correcoes-r2.diff`
(33 arquivos, +1256/−205). Esta pasta é material de revisão e não deve entrar no commit.

**Validação local (03/10/2026, árvore atual):** `check:v1:static` aprovado — 1782/1782 unitários, 103/103 harness,
ESLint (1 aviso preexistente), `tsc`, `next build`, leitura de PDF; roteiro de UI 10/10. **PostgreSQL: nada executado**
nesta rodada; cenários `[R2]` escritos, receita na seção 16 do doc, aguardando autorização.
Ocorrência: uma execução local de testes por glob incluiu `tenant-festa.postgres.test.ts`, que tentou 127.0.0.1:55498
e recebeu `ECONNREFUSED` (cluster já removido); nenhum banco foi alcançado. As execuções seguintes excluem `*.postgres.test.ts`
e removem `DATABASE_URL`/`KIDMAIS_HOMOLOGACAO_DATABASE_URL` do ambiente.

Legenda — **Status:** Resolvido (código + teste local passando) · Resolvido, PG pendente (código + teste estático/unitário
passando; cenário PostgreSQL escrito e não executado) · Pendente.

## Defeitos comprovados

| # | Achado | Evidência (antes) | Correção | Teste | Status |
|---|---|---|---|---|---|
| A1 | Rollback da 061 sem guarda da 062 | rollback 061 só checava dados integrados e removia `kidmais061_historico_passado`, usado pela 062 | recusa se `kidmais062_ocupacoes_escopo` existe, antes de qualquer DROP (`migration-061-manifest.mjs`) | estático `migration-061.test.ts`; PG `[R2] rollback da 061 recusado…` e "depois do suave só recusa por integração" | Resolvido, PG pendente |
| A2 | Rollback da 062 sem bloqueio × reserva entre recursos | precheck só checava turno e pares de reservas | recusa bloqueio ativo com dono sobre reserva onde `NOT kidmais062_bloqueio_aplica` | estático `migration-062.test.ts`; PG no teste de rollback suave | Resolvido, PG pendente |
| A3 | "Unidade principal" atribuía contratações em massa e o comentário estava desatualizado | passo 2: `UPDATE fechamentos` para toda empresa com uma unidade elegível | reparo só cria a unidade; nova tabela `agenda_062_fechamentos_resolucao` (estrutura, 20 peças) + reparo `…_fechamentos_unidade.sql` (só decididas, unidade habilitada, mesma empresa; inválida trava tudo; locks na ordem) | estático; PG `[R2] reparos por decisão` | Resolvido, PG pendente |
| A4 | Plano sem backup nem restauração | §9 S1–S17 | S9 backup + PITR, S10 ensaio de restauração e de duração, S2 PG na árvore mesclada, S5 releitura do Render, S6 env pública antes, S8 estado 055c/d/057, S12 marcado como escrita | doc §9 | Resolvido (doc) |
| A5 | PG fora do CI, sem nova rodada pós-merge, cabeçalhos "ESCRITO, NÃO EXECUTADO" desatualizados | cabeçalhos das duas suítes | cabeçalhos com o estado real (anterior executado; [R2] não); S2 exige rodada na árvore mesclada | — | Resolvido (doc); execução pendente |
| M1 | Hold do destino burlava a revogação | gatilho da revisão não disparava em `hold_destino_adquirido_em` | coluna incluída no gatilho | estático; PG `[R2] revogação fecha as outras portas` | Resolvido, PG pendente |
| M2 | Revogação não impedia confirmar/formalizar proposta antiga | gatilho só via data/horário/unidade | `status`→CONFIRMADO sem ocupar antes recusado; novo gatilho em `contrato_fluxos.versao_vigente_id`; `validar_destino` recusa unidade revogada se não ocupa ou muda horário | estático; PG (confirmar, `validar_destino`, troca de vigente; controle: reserva preservada segue) | Resolvido, PG pendente |
| M3 | Risco de deadlock (FOR UPDATE na unidade × KEY SHARE do FK) | `travarUnidade` com `FOR UPDATE`; reserva travava só a habilitação | ordem única empresa → unidade → habilitação → data → contratação; reserva `FOR SHARE` em empresa e unidade; habilitar/revogar `FOR NO KEY UPDATE`; integração trava unidade antes da data | estático (ordem, ausência de FOR UPDATE, ordem dos gatilhos); unitário (unidade antes da data); PG com 2 e 3 conexões, espera observada, nenhum 40P01 | Resolvido, PG pendente |
| M4 | Status de empresa/unidade não serializado com reservas | — | `FOR SHARE` em empresa e unidade conflita com o `UPDATE` de status | estático | Resolvido, PG pendente (sem cenário dedicado) |
| M5 | Sem autenticação recente na conferência histórica | nenhuma checagem | 5 min, mecanismo nativo (`reautenticacaoPerfilRecente`); tela pede senha e chama `reautenticar` antes; repetição não exige | unitário (403, sem escrita); UI (ordem, senha fora da integração, senha recusada); roteiro de UI; PG | Resolvido |
| M6 | Conferência posterior não validava a versão vigente | usava a versão do vínculo | serviço bloqueia se não vigente, revisão aberta ou obrigação nativa; gatilho da 061 confere vigente/revisão/cancelamento | unitário (3 casos); estático; PG com controle positivo | Resolvido, PG pendente |
| M7 | Filtros incoerentes entre levantamento e reparos | trava contava todos os bloqueios; levantamento só os futuros | mesmo predicado nos dois; passados só contados (consulta 7); resolução para unidade não habilitada trava; comentários corrigidos | estático; PG | Resolvido, PG pendente |
| M8 | Reparo de unidade falhava antes de S13 (ordem insegura) | atribuição sem unidade habilitada | ordem S16 (habilitar) → S17 (reparos); reparo trava se a unidade não está habilitada | PG | Resolvido, PG pendente |
| M9 | Documento reescaneado podia integrar como outro contrato | candidatos só do mesmo cliente | candidatos da empresa no dia com sinal (cliente, aniversariante normalizado, valor vigente, documento); decisão com motivo, gravada no vínculo e auditada | unitário; UI; PG (outro cliente) | Resolvido |
| M10 | §12 impreciso | — | 4 conflitos com a #80 (3 desta PR + `arquitetura.test.ts` preexistente) e a #84 | doc | Resolvido |
| B1 | Idempotência: a mesma chave com outro conteúdo devolvia o gravado | `chave === ou hash ===` | mesma chave com outro conteúdo = 409 `IDEMPOTENCIA_CONFLITANTE` (integração e financeiro); doc §7 | unitário; PG | Resolvido |
| B2 | Erros do banco viravam 500 | sem `23503`/`P0001`; mensagens 062/061 genéricas | mapeamento para 409 com códigos de domínio | — (sem teste de rota) | Resolvido, sem teste dedicado |
| B3 | `validarPlanoPagamento` não aplicado | plano gravado direto pelos repositórios (`composicao.ts:20-21`) | regra nativa na simulação, na confirmação e na conferência posterior | unitário | Resolvido |
| B4 | Bloqueio reativável em unidade revogada | gatilho só em `empresa_id/estabelecimento_id` | gatilho em todo INSERT/UPDATE; só desativar ou corrigir descrição | estático; PG | Resolvido, PG pendente |
| B5 | §10: porta "nunca de padrão implícito" | `PORTA_PADRAO = 55498` | texto corrigido; autorização conferida a cada execução | doc | Resolvido |
| B6 | Revisão de contrato histórico mostrava diff ruidoso (achado novo da auditoria das telas) | `analisarRevisao(v1 histórica, v2 nativa)` listava `origem.*`, `historico.*` e `condicaoDocumento` como alteração material/financeira | base histórica comparada só nos campos da versão nativa (`alteracoes.ts`); vale para a tela e para `salvarElaboracao` | unitário | Resolvido |

## Contestados (com evidência)

| # | Achado | Por que não é defeito | Ação |
|---|---|---|---|
| C1 | IP nulo na auditoria da integração | o Admin inteiro grava `ip: null` (`lib/http/admin-crm-api.ts:48`, `contextoCrmDaRequest`); sem proxy confiável declarado, o cabeçalho não é prova | comentário na rota; mudar exige decisão transversal |
| C2 | Telas nativas quebrariam com v1 sem `contrato_documentos` | auditoria só leitura: aba Documentos mostra "Nenhum documento gerado", sem link de PDF nem de comprovante; impressão e PDF respondem 404/409 controlados; nenhum caminho gera comprovante (serviço exige `EM_ELABORACAO`/`AGUARDANDO_CLIENTE`; a 061 recusa assinatura digital na v1) | nenhuma mudança; nenhum comprovante fictício |

## Hipóteses e pendências (não comprovadas como defeito ou fora desta rodada)

| # | Item | Situação |
|---|---|---|
| P1 | Execução dos cenários PostgreSQL `[R2]` | Pendente de autorização (receita §16) |
| P2 | Contexto público do contrato responde 409 para v1 histórica com pacote com modelo oficial | Baixo: só com CPF + OTP e sem link no Admin; não corrigido |
| P3 | Resumo da contratação não diz "assinado em papel" | Melhoria de texto; não corrigido |
| P4 | Parcela histórica com vencimento após a festa fica bloqueada pela regra nativa | Decisão de produto |
| P5 | Reparo das contratações sem empresa (054) | Script não escrito (S18) |
| P6 | Teste de rota para o mapeamento de erros (B2) | Não escrito |
| H1 | Ausência de deadlock depende de o PostgreSQL não enfileirar `FOR SHARE` atrás de um `NO KEY UPDATE` em espera | Hipótese fundamentada no comportamento de `heap_lock_tuple`; provada só quando o cenário PG 3 rodar |
