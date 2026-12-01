---
name: kidmais-pr-handoff
description: Padroniza o fechamento de PR no Kidmais Manager — checks, diff, staging seletivo, commit, push e abertura de PR com base/head explícitos, sempre parando antes do merge. Use quando o usuário pedir para finalizar, commitar, empurrar ou abrir PR de uma tarefa concluída neste repositório.
---

# Kidmais PR Handoff

Aplica [kidmais-safe-engineering](../kidmais-safe-engineering/SKILL.md) por cima. Só age quando o
usuário pedir explicitamente para commitar/subir/abrir PR — nunca por iniciativa própria.

## Fluxo

1. Rodar os checks pertinentes à mudança (testes, TypeScript, ESLint, build) — não afirmar que
   passaram sem executá-los.
2. Revisar o diff completo (`git status`, `git diff`) antes de decidir o que entra no commit.
3. Stage seletivo por arquivo/caminho — nunca `git add -A` nem `git add .`. Conferir se algum
   arquivo staged parece conter segredo antes de prosseguir.
4. `git diff --cached --check` (espaço em branco/whitespace) antes de commitar.
5. Commit com mensagem que descreve o porquê, não só o quê; seguir o estilo dos commits recentes
   do repositório (`feat(...)`, `fix(...)`, `docs(...)`).
6. Push normal para a branch da tarefa — nunca `--force` para `main`/`staging` sem pedido explícito
   e alerta ao usuário.
7. Abrir PR com base e head explícitos, título curto, corpo com resumo e plano de teste.
8. **Parar antes do merge.** Merge é decisão humana separada, mesmo que os checks estejam verdes.
9. Reportar: SHA do commit, URL do PR, arquivos alterados, conflitos encontrados (se houver) e
   status dos checks de CI.

## Não fazer

- Não mesclar (`merge`) a PR.
- Não fazer deploy nem disparar migration em banco real como parte do handoff.
- Não incluir no commit alterações fora do escopo pedido, mesmo que "de passagem".
