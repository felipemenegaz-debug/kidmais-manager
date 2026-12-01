---
name: kidmais-postgres-migration
description: Padroniza migrations críticas do Kidmais Manager — fluxo precheck/up/postcheck/testes/rollback, banco descartável só com autorização, e proibição de correção silenciosa de dados. Use ao planejar ou escrever qualquer migration SQL neste repositório (database/migrations, database/checks, database/rollback).
---

# Kidmais Postgres Migration

Aplica [kidmais-safe-engineering](../kidmais-safe-engineering/SKILL.md) por cima; esta skill só
acrescenta o que é específico de migration. Autoridade operacional:
[docs/OPERACAO_AGENTES.md](../../../docs/OPERACAO_AGENTES.md).

## Fluxo padrão (o seguido pelas migrations 029 a 053 deste repositório)

1. **Precheck** (`database/checks/<data>_<nº>_precheck.sql`, só leitura): confere pré-requisitos e
   conta qualquer inconsistência que tornaria a migration insegura. Aborta (`RAISE EXCEPTION`) em
   qualquer ambiguidade — nunca corrige.
2. **Migration up** (`database/migrations/<data>_<nº>_<nome>.sql`): idempotente na checagem de
   pré-condição (falha se já aplicada), transacional (`BEGIN`/`COMMIT`), `SET LOCAL lock_timeout`
   quando fizer `LOCK TABLE`. Nunca apaga nem reescreve histórico para "corrigir" dado incompatível
   — se encontrar incompatibilidade, aborta com a mesma lógica do precheck.
3. **Postcheck** (`database/checks/<data>_<nº>_postcheck.sql`, só leitura): confere que os
   objetos (triggers, funções, constraints, FKs) existem com a definição exata esperada, e que
   contagem de linhas bate com o esperado (nenhuma perda de dado).
4. **Testes adversariais e de regressão**: caminho legítimo continua funcionando; tentativa de
   violar o invariante novo é recusada; concorrência quando aplicável (`FOR SHARE`/`FOR UPDATE`,
   `pg_blocking_pids`).
5. **Rollback** (`database/rollback/<data>_<nº>_<nome>_down.sql`): remove só o que a própria
   migration criou (`DROP ... IF EXISTS`), nunca apaga linha.
6. **Estado final declarado**: ao terminar o ciclo, declarar explicitamente se o banco descartável
   ficou limpo (mesmo estado de antes da migration) ou não.

Ver `database/migrations/20260926_036_empresa_pai_imutavel.sql` e
`database/migrations/20260928_053_integridade_tenant_fechamento.sql` como referência de estilo
(nomenclatura `kidmais_<nº>_<função>`, `SET search_path = pg_catalog, pg_temp`, sem
`SECURITY DEFINER`).

## Regras não negociáveis

- Banco descartável só com autorização explícita, informando host, porta e database antes de
  qualquer execução.
- Nunca usar `kidmais_manager` real, nem staging, nem produção, para testar migration.
- Precheck e migration abortam em ambiguidade — nunca escolhem "a primeira linha" nem inventam
  dado para destravar.
- Migration não corrige, não apaga e não reatribui dado histórico incompatível sem decisão humana
  explícita e documentada.
- Postcheck confere comportamento e objetos, não só presença — mesmo critério (schema, tabela,
  gatilho, função, eventos, colunas, `ENABLED`, sem `WHEN`) usado pelo precheck e pela migration.
