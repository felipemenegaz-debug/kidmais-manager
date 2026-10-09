# Integração local da r47 com o staging — 09/10/2026

Escopo: **integração local para homologação**. Sem push, merge remoto, migration em banco persistente, deploy ou envio real.
A candidata `f3c78bb` continua congelada e intacta; a PR #80 (`a9e2d55`) não foi alterada. Pacote de homologação:
[HOMOLOGACAO_WALLE_R47_20261009.md](HOMOLOGACAO_WALLE_R47_20261009.md).

## 1. Referências remotas [VERIFICADO 09/10 21:16Z, `git ls-remote origin`, só leitura]

| Ref | SHA |
|---|---|
| `staging` | `9ddb955` |
| `production` | `4af8b38` |
| `main` | `9765965` |
| PR #80 head | `a9e2d55` (ref `merge` presente: `0271f4a`) |

Mesmos valores da leitura de 21:02Z. Render (branch e auto-deploy), estado da PR #80 no GitHub (revisões, checks) e os
bancos **não** foram lidos nesta etapa: "estado não verificado". O conector GitHub da sessão falhou (autorização); nada
foi lido por ele.

## 2. Branch e worktree

| Item | Valor |
|---|---|
| Branch | `whatsapp/integracao-walle-r47-20261009` (local, sem upstream, sem push) |
| Worktree | `C:\Users\Glass\.codex\worktrees\0997\kidmais-integracao-walle-r47` |
| Base | `f3c78bb` (r47 congelada) |
| Commits | `20f26c8` renumeração 073/074/075 → **076/077/078** · `82770d1` merge de `origin/staging` (`9ddb955`) · `c2f7e47` comentário do simulador (075 → 078) |
| **SHA integrado** | **`c2f7e47f69cd43e6e5b0360afb6b07da42fe5efe`** |

Por que renumerar: depois da r35, o staging ocupou **073** (convites), **074**, **074a** e **075** (assinatura). As
migrations do atendimento passaram de `20261007_073/074/075` para **`20261009_076/077/078`** (data nova para manter a ordem
por nome depois das do staging). Escopo da renumeração: código do atendimento, migrations/checks/rollbacks do atendimento,
inventário e seleção de suítes; resultados e documentos históricos ficam com os números da época. 104 arquivos lidos, 52
alterados, 755 trocas, 17 renomeações; um comentário fora do escopo (`scripts/walle-avaliacao/simulacao.mjs`) foi
corrigido em commit próprio (`c2f7e47`).

## 3. Conflitos e resolução

Só três arquivos conflitaram, todos **listas** (inventário de migrations, teste do inventário, seleção de suítes); a
resolução é a **união**, sem descartar nada dos dois lados (`git show --remerge-diff 82770d1`):

| Arquivo | Resolução |
|---|---|
| `scripts/production/check-migrations.mjs` | arquivos aprovados: staging (071–075) e depois 076–078; `requiresExplicitAuthorization` = união ordenada (055a…059, **060**, 061–064, **065**, 066–075, **076–078**); pendências: staging e depois 076–078 |
| `scripts/production/production.test.mjs` | `latest` = `20261009_078_wall_e_atendimento.sql`; inventário e autorização = união |
| `scripts/regressao-v1-selecao.cjs` | entradas das duas partes |

`lib/inteligencia/arquitetura.test.ts` foi alterado pelos dois lados e fundiu sem conflito.

**Equivalência com a r47:** o diff `origin/staging..c2f7e47` toca **exatamente** os mesmos 233 arquivos de
`9dd7d89..f3c78bb` (módulo a renumeração). Fora de `docs/` e dos 4 arquivos compartilhados, as 51.065 linhas alteradas são
idênticas módulo a renumeração. As 60 linhas diferentes estão em `docs/` (textos históricos que citam 073–075 de propósito).

| Diff | Arquivos | Linhas |
|---|---|---|
| `origin/staging..c2f7e47`, tudo | 233 | +57.220 / −8 |
| `origin/staging..c2f7e47`, produto (sem `scripts/walle-avaliacao` e `docs`) | 109 | +16.863 / −8 |

As 8 remoções: 1 linha cada em `app/api/integracoes/gupshup/webhook/route.ts`, `components/admin/AdminShell.tsx`,
`components/admin/teste-componente.ts`, `lib/integracoes/gupshup/webhook.ts`; 2 em `check-migrations.mjs` e 2 em
`production.test.mjs` (as mesmas da r47).

## 4. Migrations: dependências e coexistência

Inventário integrado (ordem de aplicação): … 059, **060**, 061, 062, 063, **065**, 064 (reimportação), 066 (pix), 067–072,
073 (convites), 074, 074a, 075 (renovação), **076, 077, 078**. Todas em `requiresExplicitAuthorization`, nenhuma aplicada.

| Migration | Depende de | Toca |
|---|---|---|
| 060 atendimento | `empresas`, `usuarios_administrativos` | cria 5 tabelas `whatsapp_atendimento_*` |
| 065 nome do perfil | 060 | colunas em `whatsapp_atendimento_conversas` |
| 076 mensagens prontas (era 064 → 070 → 073) | 060 | cria prontas + favoritas |
| 077 mídia das prontas (era 066 → 071 → 074) | 076 | prontas e mensagens do atendimento |
| 078 Wall-e (era 067 → 072 → 075) | 077 | cria `whatsapp_atendimento_arquivos`; prontas, mensagens, conversas; FK para `estabelecimentos` |

**Coexistência [VERIFICADO, cluster descartável]:** nenhuma das cinco toca tabela, função, trigger, view, política ou
dado do staging. Com o inventário integrado aplicado do zero (82 migrations), o catálogo fora do atendimento é **idêntico**
ao do staging (77 migrations): 5.612 linhas de catálogo e contagens. As únicas ligações são **14 FKs** dos objetos novos
para `empresas` (RESTRICT), `usuarios_administrativos` e `estabelecimentos` (NO ACTION); nenhuma CASCADE/SET NULL e nenhum
trigger em tabela antiga. Efeito prático: com dados do atendimento, apagar uma empresa/usuário/unidade referenciada falha. O
código de produto do staging não apaga essas tabelas (só testes, com linhas sintéticas próprias) [VERIFICADO, `git grep`].

## 5. Gates no SHA integrado [VERIFICADO 09/10, local]

| Gate | SHA | Resultado |
|---|---|---|
| Unitárias (atendimento, Wall-e, avaliação, produção, arquitetura) | `c2f7e47` | **608/608** |
| `check:v1:static` | `c2f7e47` | **PASS** (2.696 + 103) |
| `check:v1:postgres` (todas as suítes, cluster descartável próprio, 55616) | `82770d1` | **PASS: 60 arquivos, 371 testes, 0 falhas**; cluster parado e diretório removido (marcador conferido) |
| Comportamento × r47 (sem rede, sem modelo) | `c2f7e47` (e `82770d1`) | **3.990 mensagens, 0 diferentes** |

`c2f7e47` difere de `82770d1` só por uma linha de comentário em `scripts/walle-avaliacao/simulacao.mjs` (fora das suítes
PostgreSQL); a suíte PostgreSQL não foi repetida.

Comparação de comportamento (`int-comparar.mjs`): os dois checkouts carregados lado a lado (aliases `@/` resolvidos por
checkout), decisão + motivos + textos + anexos mensagem a mensagem:
- regras, todos os holdouts (h1–h47; com a página pública nos h41+);
- **IA real gravada, sem chamada paga**: h44 (`mv0mgkwp`), h45 (`mv0oj7ad`) e **h47 (`mv1egh8a`, a avaliação real da r47)**
  — 80 + 80 + 80 mensagens, 0 diferentes. Logo, a r47 integrada reproduz o resultado da IA real r47 × h47 (0 críticas,
  29/29), inclusive o aa52.

## 6. Prova de rollback do código

### 6.1 Código anterior (staging `9ddb955`) com o schema atualizado [VERIFICADO 09/10, cluster descartável]

Worktree temporária `kidmais-prova-rollback-r47` (destacada em `9ddb955`, sem commit; só cópia das 5 migrations, checks,
rollbacks e do inventário integrado):

| Prova | Resultado |
|---|---|
| Código do staging referencia algum objeto do atendimento? (`git grep` em `9ddb955`) | **Nenhuma referência** |
| `check:v1:postgres` do staging com o inventário integrado (modelos 061/062/063 já incluem a 060) | **PASS: 48 arquivos, 359 testes, 0 falhas** |
| P1 — schema integrado completo, fora do atendimento = schema do staging | **igual** (5.612 linhas) |
| P2 — ligações novo → antigo | 14 FKs, nenhuma CASCADE/SET NULL; nenhum trigger em tabela antiga |
| P3 — downs 078 → 077 → 076 → 065 → 060 com os checks de rollback | schema **exatamente** igual ao do staging |

Conclusão: voltar o código ao staging anterior **sem** desfazer as migrations é seguro para o código do staging. Os downs
(último recurso) devolvem o schema exato. Limite da prova: tabelas vazias; os downs com dados (destrutivos, exigem `SET
LOCAL kidmais.rollback_07x_*`) são cobertos pelas suítes `migration-076/077/078` da integração.

### 6.2 Código integrado com o schema anterior (sem as migrations) [VERIFICADO por código e testes]

- `prontas-servico.ts`: `42P01` → `ATENDIMENTO_PRONTAS_INDISPONIVEL`; `arquivos-publico.ts`: `42P01` → `null`;
  `service.ts` confere `pg_attribute`/`to_regclass` antes de usar colunas novas.
- Suítes: `migration-076` ("sem a 076 a biblioteca fica indisponível"), `coexistencia-060-065` K3 ("tela segue sem a
  076/065"), `acesso-tela.test` (`ATENDIMENTO_INDISPONIVEL`).
- Não verificado: tela no navegador sem a 060 (roteiro U1).

## 7. Relação com a PR #80 (não alterada)

| | PR #80 (`a9e2d55`) | Integração (`c2f7e47`) |
|---|---|---|
| Base | `ff095cf` (staging de 04/10; o staging tem 175 commits a mais) | `9ddb955` (staging atual) |
| 060 | `20261001_060_whatsapp_atendimento.sql` | **idêntica** |
| 065 | `20261004_065_whatsapp_nome_perfil.sql` | igual exceto 2 linhas de comentário (064 → 076) |
| Mensagens prontas | **`20261004_064_whatsapp_mensagens_prontas.sql`** | `20261009_076_…` (só o número muda) |
| Mídia e Wall-e | — | 077, 078 |

- A integração **contém** todo o conteúdo de migrations da PR #80 e o código de atendimento posterior (r35 → r47).
- **A PR #80 não pode ser mergeada como está**: o número **064** dela colide com a `20261006_064_reimportacao_apos_cancelamento`
  do staging (dois arquivos com o mesmo id no inventário).
- Caminhos possíveis (decisão do Felipe, nada feito): (a) nova PR a partir desta integração e fechar a #80 sem merge;
  (b) atualizar a #80 com esta integração (exige push autorizado na branch dela).
- **Bloqueio do S11 preservado:** a ordem combinada exige o S11 do Painel fechado antes do merge. Estado do S11 **não
  verificado** (a sessão do Painel é dona; nada lido nem executado lá).

## 8. Bloqueadores restantes

| # | Bloqueador | Estado |
|---|---|---|
| R1 | Autorização de push e do caminho da PR (nova × #80) | pendente (Felipe) |
| R2 | **S11 do Painel** fechado antes de qualquer merge | não verificado, bloqueio mantido |
| R3 | Reserva dos números **076, 077, 078** com as outras sessões; se usados antes, renumerar e repetir gates | não verificado |
| R4 | Revisão humana (~16,9 mil linhas de produto) e **CI verde no SHA exato** da PR | não feito |
| R5 | Leitura do Render (branch, auto-deploy) imediatamente antes de push/merge | não lido nesta etapa |
| R6 | Estado das migrations nos bancos de staging/produção | **estado não verificado** |
| R7 | E2a datada para os nomes novos (076–078), backup com restauração comprovada, autorização | pendente |
| R8 | Canal: Gupshup (autenticação real, Partner API, chamado #277630), E0 (receptor único), E3 (OTP funcional) | antigo, não verificado |
| R9 | Dados reais da Kidmais; `AI_BUDGET_JSON` da capacidade `whatsapp_atendimento`; variáveis do ambiente | pendente |
| R10 | Commit `1f938d2` (fase B, sem push) usa numeração antiga (066 ocupada pelo Pix no staging) | não integrado |

## 9. Evidências

Branch de evidências `whatsapp/walle-evidencias-20261007`, pasta `resultados/r47-integracao/`: logs das unitárias,
estática e PostgreSQL (integração e prova de rollback), prova de catálogo, comparação de comportamento, diffs
(`staging..integração`, `--remerge-diff`, renumeração, PR #80 × integração) e os scripts usados (28 arquivos). Commits
`c96e0eb` + `cb3690e` (logs em `.txt`) e manifesto **`3f10b6d`** (1.858 arquivos; conferido: sem autorreferência, conjunto e
conteúdo iguais ao Git). A cópia dos documentos nas evidências é a de antes desta linha.
