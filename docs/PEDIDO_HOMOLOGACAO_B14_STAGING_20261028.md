# Pedido de homologação do B-14 em staging/sandbox (28/10/2026, rev. 2 — PREPARAÇÃO, nada autorizado)

Documento local. Nada aqui foi executado em staging, production, GitHub (além de leitura) ou Asaas. Ele prepara a
homologação do item 5 da §11 do plano (`docs/PLANO_RECUPERACAO_PAGAMENTOS_B14_20261027.md`, rev. 8.1) e lista o que
falta ANTES de pedir as autorizações.

## 1. Onde estamos

- Implementação local: incrementos 1–5 aprovados pelo Astra; o 5 está **APROVADO COM RESSALVAS**. Os dois P3 da aprovação (AST com colchetes e `require.call`, e o comentário do pgpass) foram corrigidos em 28/10 e **ainda não foram conferidos pelo Astra**.
- Clone `kidmais-manager-recuperacao-pagamentos-b14-20261027`, branch `codex/recuperacao-pagamentos-b14-20261027`, base `eb1af426`, sem commit.
- Árvore mínima `bd65d273…`: 45 arquivos, Node 22.23.2, pg 8.23.0, zod 4.5.4.

## 2. Bloqueios achados nesta preparação (antes de qualquer pedido)

Leituras feitas: `git fetch` de `staging` e `production` e comparação local. Não houve consulta ao Render, a banco ou ao Asaas.

| ID | Bloqueio | Evidência | O que resolve |
| --- | --- | --- | --- |
| HB-1 | **O schema do staging está fora da lista de prefixos do B-14.** `PREFIXOS` (`lib/assinatura/recuperacao-baseline.ts:23`) vai de P0a a P11 (089, 092, 093, 099, 090, 094, 095, 096, 097, 100, 091). O staging já tem 102, 103 e 105 aplicadas (27/10) e o código de 104/106 (#258, `db8d083b`, 28/10). `prefixoDoSchema` devolve `null`, então no staging a entrada só admite `--fila`: CONFERIR, RECUPERAR, INVENTARIO, APLICAR-CASO, CONFERIR-CASO e LIBERACAO recusam com `SCHEMA_FORA_DA_LISTA` (código 1). | `git ls-tree origin/staging database/migrations/`; memória das aplicações em staging (102/103 e 105 aplicadas em 27/10; 104/106 a confirmar) | **D-HML-1** (abaixo) + uma rodada de código com revisão do Astra |
| HB-2 | ~~A lista provavelmente está velha para production.~~ **Corrigido na rev. 2: não está.** A D-ESC-3 = (a) (Felipe, 27/10) deixa 102/103 **fora desta promoção**, com o código dormente, e 104/105/106 não constam do plano de promoção. P0a…P11 é exatamente a cadeia do runbook (089, 092, 093, 099 → código → 090, 094, 095, 096, 097, 100, 091). | `PLANO_PROMOCAO_PRODUCTION_20261025_DECISOES.md:21`; plano de promoção :345 | nada a mudar para production |
| HB-3 | **A §11 põe a homologação depois dos itens 2 e 3**, que ainda estão abertos: matriz PG em cada prefixo, matriz da §3.3.1 e mutantes avaliados pela fotografia. | doc de implementação, "Ainda fora" e "Próximos incrementos" | **incremento 6** (local, PG descartável já autorizado) |
| HB-4 | O procedimento operacional `docs/RECUPERACAO_PAGAMENTOS_B14.md` não existe. | — | incremento 6 |
| HB-5 | O runtime de destino (Node 22.23.2) nunca foi exercitado; os testes rodaram em Node 24.20.0. | `node -v` local | baixar o Node 22.23.2 portátil (pedir antes) ou aceitar a conferência da ENTREGA-CONFERIR no próprio staging |
| HB-6 | Não se sabe se o web de staging tem alguma variável `PG*` ou `NODE_PG_FORCE_NATIVE`. Se tiver, toda conexão recusa (`AMBIENTE_COM_VARIAVEL_PG`, decisão aceita pelo Astra). | — | passo H3.0 (só nomes, nunca valores) |
| HB-7 | A branch está 30 commits atrás do staging (`db8d083b`). | `git rev-list --count` | merge do staging na branch antes do PR. Sobreposição só em `.github/workflows/ci.yml` e `scripts/regressao-v1-selecao.cjs`, ambos com acréscimos. Nenhum `lib/` da árvore mudou no staging, e o lock tem o mesmo pg 8.23.0 e zod 4.5.4. |

## 3. Decisões pedidas a Felipe

- **D-HML-1 — lista de prefixos** (rev. 2; a rev. 1 partia do HB-2 errado). Fato: no staging, além de P11, estão 102, 103 e 105 (aplicadas) e talvez 104/106. Nenhuma delas cria ou altera tabela do domínio do B-14:
  - 102: `agenda_saloes` e as tabelas de itens e fotos dos salões;
  - 103: uma linha em `adicional_categorias`;
  - 105: as tabelas `mcp_oauth_*`;
  - 104/106: revisão da agenda e salão preferido.

  Opções:
  - **A' — não serve:** "estender com a ordem da promoção" não muda nada, porque a promoção é exatamente P0a…P11 e o staging continuaria fora da lista.
  - **B (recomendada):** um prefixo de homologação `PH`, aceito **só** quando o ambiente for `sandbox`: P11 mais as migrations neutras listadas por número **e** pela impressão digital do conteúdo (sha do arquivo). O teste estático prova que nenhuma delas toca as tabelas da fotografia; em production, `PH` recusa sempre. Prova o caminho de production no estado P11 com as tabelas reais, e o neutro fica restrito ao sandbox.
  - **C:** homologar no staging só `--fila` e a entrega. Não prova JANELA nem RESTORE, e o item 5 da §11 fica aberto.
  - **D:** homologar num banco de staging restaurado em P11 (cópia, sem 102+). Exige restore e infraestrutura própria, com autorização mais pesada.
- **D-HML-2 — massa de teste no sandbox.** Os casos do item 5 (filtros de data positivos e negativos, evento `PENDENTE`, cobrança sem registro local) pedem cobranças no Asaas **sandbox** e, em alguns casos, linhas criadas ou removidas no banco de staging. Isso é escrita no sandbox e no staging, com autorização própria. A alternativa é homologar só com o que já existe no staging (TESTE S3 e similares) e registrar o que não foi coberto.
- **D-HML-3 — ensaio do RESTORE no staging.** Inclui ligar a manutenção do web de staging e **reiniciá-lo com a manutenção ligada** (a prova de drenagem em três partes), com o site de staging fora do ar durante o ensaio. Também é preciso definir qual cron faz no staging o papel do `7ce0916f` (D-B14-18). Proposta: o cron de reconciliação de staging, disparado manualmente, só conferência.

## 4. Roteiro proposto (depois de HB-1 a HB-4 resolvidos)

Cada passo tem o seu critério de PASS. Qualquer código diferente do esperado faz PARAR e ler.

| Passo | O quê | Onde | Autorização | PASS |
| --- | --- | --- | --- | --- |
| H0 | Incremento 6 (prefixo PH só em sandbox, se D-HML-1 = B; matriz PG; mutantes por fotografia; procedimento) + Astra | local | já coberta (local + PG descartável) | Astra APROVADO |
| H1 | Merge do staging na branch, commit, push, PR para `staging` | GitHub | **push + PR** | CI do GitHub verde; diff só com os arquivos do B-14 |
| H2 | Merge e deploy do web de staging. O código fica inerte, porque nada roda sem os blocos. | GitHub + Render | **merge + deploy staging** | deploy live com o commit do PR; health ok. Rollback: o deploy anterior. |
| H3.0 | Shell do web de staging: `env \| cut -d= -f1 \| grep -E '^(PG\|NODE_PG_FORCE_NATIVE)' \|\| echo SEM_PG` (só nomes) | Render Shell | **A-B14-L (staging)** | `SEM_PG`; senão parar (HB-6) |
| H3 | ENTREGA-1..N + ENTREGA-CONFERIR, gerados para `staging` com a candidata = commit do deploy | Render Shell | A-B14-L (staging) | `ARVORE_OK`, runtime v22.23.2, `EQUIVALENCIA_LIB … diferentes=0` |
| H4 | FILA (GET dos webhooks no sandbox) | Shell + Asaas sandbox (leitura) | A-B14-L (staging) | código 0 ou a exceção `interrupted` da §3.7 documentada |
| H5 | CONFERIR com `--selar-base`, depois CONFERIR com `--base` (linha de base sem agravamento); filtros de data positivos e negativos | Shell + banco de staging (DML revertido) | A-B14-L (staging) | códigos 0/2/3 conforme a §3.10; base selada; comparação sem `BASELINE_INVALIDA` |
| H6 | RECUPERAR em staging sobre os casos da D-HML-2, com export novo antes | Shell + banco de staging (escrita) | **A-B14-R (staging)** + D-HML-2 | código 0; CONFERIR depois sem divergência |
| H7 | Ensaio do RESTORE: manutenção → reinício → DRENAGEM → INVENTARIO → decisões → APLICAR-CASO/CONFERIR-CASO (um caso) → LIBERACAO → conferência pelo cron (D-HML-3) → desligar a manutenção | Render + Shell + banco de staging | **A-B14-C (staging)**, A-B14-L, **A-B14-O por caso** | drenagem nas três partes; liberação só com tudo `SEM_EFEITO`; site de volta |
| H8 | Medir as ressalvas do incremento 4: limite de 10 s da consulta da trava sob carga, e rollback no servidor depois do descarte da conexão (`pg_stat_activity`) | Shell + banco de staging | A-B14-L (staging) | medida registrada; sem transação presa |
| H9 | LIMPEZA com `KIDMAIS_B14_ENCERRAMENTO=SIM` e o registro final | Shell | A-B14-L (staging) | `LIMPEZA_FIM`; só `casos-*.json` e a árvore removidos |

**Fora da homologação:** qualquer passo em production, escrita no Asaas de production, e a 098 (pausada).

## 5. O que pedir depois

Quando H0 estiver aprovado, o pedido de autorização terá, por passo:
- o commit;
- os sha e os bytes de cada bloco gerado para `staging`;
- as variáveis `KIDMAIS_B14_*` de cada colagem;
- o que cada passo grava;
- o rollback.

As aprovações históricas (rev. 8.1, incrementos) não autorizam nenhum desses passos.
