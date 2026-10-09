# Rascunho da PR nova — Atendimento WhatsApp + Wall-e (r47 integrada)

> **Atualizado em 09/10 (noite):** H1 e M1–M4 corrigidos na branch `whatsapp/integracao-walle-r47-correcoes-20261009`, SHA
> **`4ee88a0`** ([CORRECOES](CORRECOES_INTEGRACAO_WALLE_R47_20261009.md)). Restam os demais pré-requisitos abaixo.
>
> **Não publicar ainda.** Pré-requisitos em [REVISAO_FINAL §4](REVISAO_FINAL_INTEGRACAO_WALLE_R47_20261009.md):
> correções H1/M1/M2/M3 (+ decisão M4), atualização com o staging e gates no SHA final, reserva 076–078, Render relido,
> **S11 do Painel**, decisão sobre a #80 e autorização de push. O SHA abaixo é provisório.

**Base:** `staging` · **Head:** `whatsapp/integracao-walle-r47-correcoes-20261009` (hoje `4ee88a0`, com staging `1bae552`; reconfirmar antes do push)

## Título

`feat(whatsapp): atendimento WhatsApp com Wall-e (r47) e migrations 060/065/076–078 — canal desligado, sem migration aplicada`

## Descrição

### O que entra
- **Atendimento WhatsApp (canal Gupshup):**
  - webhook durável com receptor único;
  - fila e worker com `SKIP LOCKED`, sem reenvio automático;
  - tela Admin › Atendimento (assumir, responder, encerrar, devolver ao Wall-e);
  - mensagens prontas e biblioteca com foto, vídeo e PDF;
  - envio preso à versão da prévia.
- **Wall-e (r47):**
  - responde só pelas fontes oficiais da empresa (preços, agenda, pacotes, biblioteca publicada, contrato vigente);
  - o modelo só classifica (JSON estrito), e tudo é revalidado sem modelo;
  - passa à equipe com motivo em negociação, contrato próprio, instrução de condição alterada, saúde, mídia e pedido de pessoa;
  - PARAR é definitivo; a pausa é persistente.
- **Migrations** (todas **não aplicadas**, em `requiresExplicitAuthorization`):

  | Migration | Conteúdo |
  |---|---|
  | `20261001_060` | atendimento |
  | `20261004_065` | nome de perfil |
  | `20261009_076` | mensagens prontas (era a 064 da #80) |
  | `20261009_077` | mídia das prontas (fase B, era a 066) |
  | `20261009_078` | Wall-e: arquivos, estado e finalidade das prontas, contexto da conversa |

  Renumeradas porque o staging ocupou 073, 074, 074a e 075.
- **Substitui a PR #80**, que não pode ser mergeada como está: a 064 dela colide com a `064_reimportacao` do staging. Esta PR contém todo o conteúdo dela (59 commits) e a fase B (`1f938d2`). O "mostrar senha" do login fica na versão que o staging já tem.

### O que NÃO faz
- Não liga o canal: `WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED` e `_ENABLED` ficam desligados por padrão; sem `_EMPRESA_ID` a recepção fica desligada; staging exige lista de contatos.
- Não aplica migrations nem altera env/secrets.
- Não muda RBAC, `lib/saas`, `lib/autenticacao`, `lib/http`, `lib/identidade`, o parser ou a correlação da Gupshup.
- Não depende de IA para o Core; sem a 060 a tela mostra "indisponível".

### Provas
| Tipo | Resultado |
|---|---|
| Unitárias / estática / PostgreSQL (cluster descartável), em `4ee88a0` | 655/655 · PASS · 63 arquivos, 374 testes |
| Código do staging com o schema integrado (rollback de código) | 48 arquivos, 359 testes; schema fora do atendimento idêntico |
| Downs na ordem 078→077→076→065→060 | schema exato do staging |
| Downs e rollback prechecks fora de ordem (vazio, 078 parcial, com dados e todas as decisões) | **recusam sem alterar nada** (suíte `rollback-ordem`) |
| Fila: entrada vencida (15 min) e automação global desligada/religada | equipe sem resposta automática; nada enviado depois (suíte `fila-validade`) |
| Turno do resumo por empresa/unidade | isolado (suíte `resumo-turno`) |
| Equivalência com a candidata avaliada `f3c78bb` | 3.990 mensagens, 0 diferenças (inclui as leituras gravadas da IA real) |
| IA real r47 × h47 (em `f3c78bb`, catálogo sintético) | 0 críticas, 29/29 |

**Limites da prova de rollback:**
- feita com **tabelas vazias** em cluster descartável;
- não prova os downs com dados reais (destrutivos: exigem `SET LOCAL kidmais.rollback_0xx_*`, exportação e backup com restauração comprovada), nem o tempo de lock, nem a restauração de backup;
- os downs com dados são cobertos só pelas suítes PostgreSQL sintéticas.

### Pendências externas (não resolvidas por esta PR)
- **Gupshup: autenticação real e Partner API bloqueadas** (chamado #277630).
- Receptor único (E0) e OTP público funcional (E3) no ambiente.
- Estado dos bancos não verificado.
- Dados reais da Kidmais; `AI_BUDGET_JSON`.
- D1–D4 (máscara de dados pessoais, retenção/exclusão, arquivos públicos sem revogação, histórico na fase B) antes da ativação
  real. **O modo `WALLE_ENTENDIMENTO=regras` sozinho não impede o provedor**: a fase B (`interpretarMensagem`) é usada com o
  Wall-e desligado na tela ou sem a 078. Garantia sem provedor hoje: `INTELIGENCIA_ENABLED=false` ou `AI_BUDGET_JSON` sem teto
  aplicável à empresa piloto e à capacidade `whatsapp_atendimento` (ver CORRECOES §4).
- S11 do Painel.

### Rollback
1. Desligar o canal (env), o Wall-e (tela) ou a IA global (`INTELIGENCIA_ENABLED=false`: a fila vai para a equipe, nada
   automático sai, nada fica para depois); parar o worker; remover a assinatura do webhook. `regras` tira o modelo só do Wall-e.
2. Voltar o código mantendo as migrations (provado).
3. Downs só como último recurso, na ordem 078→077→076→065→060, destrutivos, com autorização.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

---

## Roteiro de validação da PR (revisor)

1. **Diff:** só arquivos do atendimento, as 5 migrations com checks e downs, o inventário (`check-migrations.mjs`, `production.test.mjs`), a seleção de suítes e `arquitetura.test.ts`. Nada em `lib/saas`, `lib/autenticacao`, `lib/http`, `lib/identidade`, `package.json` ou `init-staging-data.cjs`.
2. **CI verde no SHA exato** (`check:v1:static` é também o build do Render).
3. **Local, cluster descartável:**
   - `check:v1:postgres` completo;
   - a prova de catálogo;
   - os downs na ordem;
   - os downs **fora de ordem** (077 com 078 presente; 060 com dependentes): devem **recusar**.
4. **Isolamento:**
   - mesmo código de turno em duas empresas: o resumo mostra o da empresa certa;
   - `arquivoId`/`estabelecimentoId` de outra empresa: recusado;
   - usuário sem membership: sem acesso.
5. **Desligamento:**
   - com `INTELIGENCIA_ENABLED` desligada, nova mensagem vai à equipe com o texto fixo e nada é respondido depois sozinho;
   - com `config.ativo=false`, nada sai;
   - PARAR bloqueia mesmo com a automação desligada.
6. **Webhook:**
   - sem segredo, 503;
   - recepção desligada: 204 sem gravar;
   - contato fora da lista: nada gravado;
   - status de OTP continua 204 com a recepção desligada.
7. **Interface (staging, canal desligado, após merge e deploy autorizados):** roteiro U1–U10 do pacote de homologação. U1: sem a 060, tela "indisponível".
8. **Canal real:** só depois de Gupshup, E0, E3, migrations aplicadas com E2a, número autorizado e autorização explícita. Roteiro C0a–C14 do pacote, **modo regras primeiro, com o Wall-e ligado e a garantia de orçamento conferida** (a fase B não pode ser alcançada).
