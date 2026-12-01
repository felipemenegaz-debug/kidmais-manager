---
name: kidmais-safe-engineering
description: Regras gerais de engenharia segura do Kidmais Manager — confirmação de ambiente, preservação de trabalho do usuário, fail-closed em tenant/RBAC, e limites de acesso a produção/banco/secrets. Use no início de qualquer tarefa não trivial neste repositório, e referencie a partir de outras skills do Kidmais em vez de repetir estas regras.
---

# Kidmais Safe Engineering

Autoridade: [AGENTS.md](../../../AGENTS.md), [CLAUDE.md](../../../CLAUDE.md) e
[docs/OPERACAO_AGENTES.md](../../../docs/OPERACAO_AGENTES.md). Esta skill não substitui esses
documentos nem duplica seu conteúdo — consolida os pontos que se repetem em toda tarefa. Em
conflito, os documentos-fonte e as restrições explícitas da tarefa têm precedência.

## Antes de alterar qualquer coisa

- Ler `AGENTS.md` e `docs/OPERACAO_AGENTES.md` antes de qualquer tarefa envolvendo GitHub, Render,
  banco, deploy, staging ou produção.
- Confirmar worktree, branch, HEAD e `git status`. Se a tarefa citar uma base esperada, conferir
  que o HEAD bate exatamente.
- Preservar alterações preexistentes do usuário. Investigar estado desconhecido antes de descartar
  ou sobrescrever; preferir mover/renomear a apagar.
- Usar branch/worktree próprios da tarefa; não misturar mudanças alheias ao escopo no mesmo commit.

## Limites de acesso

- **Banco real `kidmais_manager`: proibido.** A política não prevê autorização que libere seu uso
  como origem de teste, restore ou deploy. Não confundir com um clone isolado autorizado.
- **Banco de produção nunca é usado para teste**, nem com autorização para outra operação.
- Migration, SQL de escrita, restore, delete ou troca de `DATABASE_URL` — em qualquer ambiente,
  inclusive descartável — exigem autorização explícita para aquele alvo e aquela ação, com host,
  porta e database confirmados. Autorização genérica ("pode testar", "pode seguir", um GO de
  handoff) não basta, e autorização para preparar arquivos não autoriza executá-los.
- Não tocar produção sem autorização explícita para o alvo e a ação — ver
  `docs/OPERACAO_AGENTES.md`.
- Não ler nem trazer ao contexto secrets, `.env.local` ou qualquer valor de credencial.
- Não fazer push, merge, deploy ou migration em banco real automaticamente.

## Regra de parada

Se ambiente, tenant, banco, branch, workspace ou alcance da autorização estiver ambíguo, parar
antes de escrever e perguntar. Leituras permitidas e trabalho local independente podem continuar.

## Tenant e RBAC

- Core e IA falham fechado em tenant/RBAC. Nunca inferir tenant do payload — só de contexto
  comprovado (checklist completo em `kidmais-tenant-safety`).
- Não ampliar RBAC nem relaxar isolamento existente para facilitar uma tarefa.

## Ao final

Reportar testes executados (e os que não puderam ser executados, com o motivo), riscos conhecidos
e como reverter. Nunca afirmar que um teste passou sem tê-lo executado.
