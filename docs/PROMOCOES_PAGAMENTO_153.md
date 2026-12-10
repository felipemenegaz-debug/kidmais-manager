# Promoções de pagamento por empresa (migration 153), 07/12/2026

**Estado:** aplicada em staging (antes da 154). Em production ainda não foi aplicada: quem aplica é Felipe, pelo registro, na ordem 152 → 146 → 153 → 154.

## O que muda

A Gestão de cada buffet cadastra promoções com data em *Configurações › Descontos e formas de pagamento › 5. Promoções*. Exemplo: Black Friday com 15% no Pix à vista e 5% no cartão.

- **Substituição.** No período, os três percentuais da promoção substituem os percentuais normais da forma de pagamento. Eles não se somam, e a promoção também vale para baixo: 0% no parcelado zera o parcelado.
- **Data.** Vale a data do fechamento, ou seja, hoje em `America/Sao_Paulo` pelo `now()` do banco. A data da festa não conta.
  - Os dois limites são inclusivos.
  - O fuso da sessão não interfere.
- **Cascata.** O desconto por dia da semana continua sendo aplicado antes, sobre o pacote. Depois vem o percentual da forma de pagamento, já com a promoção, sobre o total.
- **Uma promoção por vez.** Duas promoções ativas da mesma empresa não podem ter períodos que se cruzam. Duas camadas impedem isso:
  - o serviço confere antes e responde 409 com o nome da outra promoção;
  - o gatilho `kidmais153_sem_sobreposicao` recusa com 23P01, sob a mesma trava consultiva por empresa.
  - Gravar promoção ativa fora de READ COMMITTED (REPEATABLE READ ou SERIALIZABLE) é recusado (55000, `kidmais153_isolamento`). Nesses níveis a leitura do gatilho usaria um retrato anterior à trava, e a detecção do SERIALIZABLE não cobre um escritor em READ COMMITTED. Os caminhos de escrita do sistema usam READ COMMITTED.
- **Sem exclusão.** Promoção sai por desativação.
  - Promoção encerrada ou desativada não muda.
  - Promoção que já começou mantém a data de início.
- **Registro na condição.** A condição do fechamento grava `descontoPercentual` e `promocao: {id, nome}`. A proposta congela a promoção na versão (`pagamento.promocao`) e o aceite a copia para a condição.
  - Revisão e contrato continuam com esse percentual depois que a promoção termina.
  - Na mesma forma de pagamento, `regraNaRevisao` mantém o percentual e a promoção gravados.
- **Conferência no servidor.** Se o cliente viu 10% e a promoção diz 15% (ela começou ou terminou com ele na tela), a resposta é 409 `REGRAS_PAGAMENTO_MUDARAM` com as regras atuais, inclusive a promoção, e nada é gravado.
- **Tela do cliente.**
  - O card do cartão mostra o total com desconto e o rótulo "Cielo · 5% de desconto".
  - Um selo mostra o nome da promoção.
- **Revisão comercial.** Mostra "desconto 15% (promoção Black Friday)".

## Pontos únicos

| O quê | Onde |
|---|---|
| Regra da promoção (substitui) | `aplicarPromocao` em `lib/comercial/regras-pagamento.ts` |
| Promoção vigente | `promocaoVigente`, chamada só por `lerRegrasPagamento` |
| O que vai gravado na condição | `campoDaCondicao` |
| Administração (Gestão, empresa da sessão, auditoria) | `lib/comercial/promocoes-pagamento-admin.ts` |
| Rota da administração | `app/api/admin/configuracoes/descontos/promocoes/route.ts` |
| Tela de administração | `components/admin/PromocoesPagamento.tsx` |

## Banco

Arquivos:
- `database/migrations/20261207_153_promocoes_pagamento.sql`
- rollback em `database/rollback/20261207_153_promocoes_pagamento_down.sql`
- `database/checks/20261207_153_{precheck,postcheck}.sql`

Conteúdo:
- **Tabela `empresa_promocoes_pagamento`**, sem RLS, no molde da 077. A FK para `empresas` usa `ON DELETE RESTRICT`.
- **CHECKs:**
  - nome com 3 a 80 caracteres e sem espaços nas pontas;
  - `fim >= inicio`;
  - percentuais de 0 a 100, com soma maior que 0. O teto de 50% fica no serviço.
- **Índice parcial** `kidmais153_ativas_idx`.
- **Gatilho** que trava por empresa, impede mudar a empresa da promoção e recusa sobreposição.

Aplicação:
- A migration vai só pelo registro: `scripts/registro-migrations-banco.cjs --ambiente production --aplicar-153-autorizado --backup "<registro>"`. O genérico recusa.
- Exige a 152 aplicada.
- O código tolera a 153 ausente (`to_regclass`), então o deploy pode vir antes da migration.

## Testes

- `lib/comercial/promocoes-pagamento.test.ts`, de unidade, entra no `check:v1:static`. Cobre:
  - substituição;
  - cartão;
  - condição com o nome;
  - 409;
  - revisão;
  - tela do cliente;
  - validação do admin;
  - Gestão no servidor;
  - os limites do que o admin escreve.
- `lib/comercial/promocoes-pagamento-153.postgres.test.ts`, no cluster descartável com o modelo 153. Cobre:
  - vigência em São Paulo com quatro fusos de sessão;
  - promoção desativada, encerrada e agendada;
  - sobreposição pelo gatilho e em duas conexões concorrentes;
  - recusa de troca de empresa;
  - admin entre empresas (403 e 404), versão (409) e auditoria;
  - escrita só na 153 e na auditoria (`pg_stat_xact_user_tables`);
  - fechamento público ponta a ponta: 409 com 10% exibido; com 15%, grava o percentual e o nome.
- `scripts/registro-migrations-banco.postgres.test.cjs` cobre:
  - a ordem 152 → 153 e a dupla aplicação;
  - a conferência do registro;
  - a recusa do down com dados;
  - a recusa do `--conferir-153` com o gatilho desligado.
- Exportação de dados da empresa:
  - A tabela entra no inventário (`catalogo/promocoes_pagamento`, `migracao: '153'`).
  - O retrato do modelo 153 fica em `lib/exportacao/colunas-esperadas-153.json`; em production é o da cadeia até a 146 mais a tabela nova (em staging era o da 151 mais a tabela nova), que não tem segredo.

## Riscos conhecidos

- **Proposta congelada.** Uma proposta criada durante a promoção guarda o percentual da promoção, mesmo se for aceita depois do fim. Isso é coerente com a decisão de contar a data do fechamento.
- **Wall-e.** `textoFormasPagamento` ainda não fala da promoção nem do desconto no cartão. Fica para a fatia do Wall-e.
- **`EdicaoFesta.tsx`.** Os rótulos fixos ("PIX à vista — 10%") já estavam errados para quem configurou outro percentual. É um follow-up fora desta fatia.
- **Cascata.** O desconto do dia sobre o pacote seguido da promoção sobre o total está provado por fórmula (unidade). A suíte postgres ponta a ponta prova o percentual gravado, não a soma com o desconto do dia.

## Rollback

- **Código.** Reverter o commit faz o sistema ignorar a tabela. As condições já gravadas guardam percentual e nome e seguem corretas.
- **Banco.** O down da 153 exige sempre a confirmação `SET kidmais.rollback_153 = 'remover-promocoes-vazias'`, mesmo com a tabela vazia. A confirmação não força nada: o down continua recusando se houver qualquer promoção gravada ou uma tentativa ativa da 153 no registro.
