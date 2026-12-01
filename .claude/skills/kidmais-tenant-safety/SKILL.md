---
name: kidmais-tenant-safety
description: Checklist multi-tenant do Kidmais Manager — tenant só de contexto comprovado, empresa_id do body nunca é autoridade, cross-tenant fail-closed, e política explícita para dado legado sem empresa. Use ao tocar qualquer código ou schema que envolva empresa_id, estabelecimento ou isolamento entre tenants.
---

# Kidmais Tenant Safety

Aplica [kidmais-safe-engineering](../kidmais-safe-engineering/SKILL.md) por cima. Modelo de
referência: `lib/saas/provar-tenant.ts` (`provarTenant`, `executarNoTenant`,
`withTenantTransaction`).

## Escopo

Hoje a **Empresa** é o escopo de tenant de vários domínios (catálogo comercial, financeiro,
clientes, fechamentos). **Estabelecimento** existe no modelo (`estabelecimentos`,
`membership_estabelecimentos`) e entra quando o domínio de fato depende de unidade — não é
obrigatório para todo dado operacional. Não inventar vínculo com estabelecimento onde o domínio
ainda é por empresa.

## Checklist

- **Tenant só de contexto comprovado**: usuário ativo → membership `ATIVA` → empresa `ATIVA`,
  provado na mesma transação da operação. Nunca um campo da sessão nem o que o chamador supõe.
- **`empresaId` da requisição nunca é autoridade**: no máximo `?empresaId=` para escolher entre
  memberships ativas do próprio usuário, validado por `provarTenant`. Nunca do corpo.
- **Cross-tenant é fail-closed** e indistinguível de inexistente: mesmo código, mensagem e status.
  Não revelar id, nome ou empresa do dono.
- **Não ampliar RBAC** por conveniência.
- **Escopo dentro da consulta**, antes de ORDER BY/LIMIT/ranking — não filtrar depois do limite.
- **Três camadas quando aplicável**: service (parâmetro obrigatório, sem nulo como curinga),
  repository (`empresa_id = $x`) e banco (FK, imutabilidade, coerência).
- **Capacidades distintas não se convertem**: prova de identidade (OTP) dá acesso ao cliente
  comprovado, não concede Tenant Context administrativo. Não usar sentinela como empresa.
- **Não usar a empresa lida do próprio registro como prova de autorização** do chamador.
- **Legado sem empresa precisa de política escrita**: não é curinga nem é "adotado" por quem
  acessa por id. Sem prova, a operação sensível falha fechada até remediação controlada.
- **Preferir coluna explícita a inferência transitiva** quando as duas existem.
- **Testar A/B e adversarial**: duas empresas, legado, id de outra empresa, empresa no corpo,
  troca de vínculo.

## Referências no repositório

- `database/migrations/20260926_031_empresas_comercial.sql` — unicidade por empresa com legado.
- `database/migrations/20260926_036_empresa_pai_imutavel.sql` — imutabilidade de `empresa_id`.
- `database/migrations/20260928_053_integridade_tenant_fechamento.sql` — coerência pai/filhos e
  resposta uniforme para "outra empresa" e "inexistente".
- `docs/MIGRATION_054_EMPRESA_ID_CLIENTES_FECHAMENTOS.md` — `empresa_id` em clientes e
  fechamentos, política de legado e limitações conhecidas.
