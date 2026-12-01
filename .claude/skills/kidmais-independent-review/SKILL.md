---
name: kidmais-independent-review
description: Prepara o pacote de handoff para uma revisão independente (Codex ou outro revisor) de um PR do Kidmais Manager — contexto, base/head, estado do working tree, invariantes, riscos, testes executados e escala de severidade. Não executa a revisão nem substitui o revisor; use quando o usuário pedir material para uma revisão adversarial/independente.
---

# Kidmais Independent Review — handoff

Aplica [kidmais-safe-engineering](../kidmais-safe-engineering/SKILL.md) por cima. Esta skill só
**prepara** o material; a revisão independente é feita por outro agente ou pessoa. Não emitir
veredito de aprovação nem de merge.

## O pacote de handoff contém

1. **Contexto**: objetivo em 2-3 frases e qual gate/PR do roadmap avança.
2. **Base/head e estado encontrado**: branch, commit base, HEAD e o `git status` **como está** —
   arquivos modificados, não rastreados, staged ou não. Não exigir árvore limpa e não arrumar o
   estado antes de registrar; se houver algo inesperado, registrar e sinalizar.
3. **Invariantes que o PR protege** (ex.: "cross-tenant continua fail-closed", "nenhuma linha
   histórica é apagada").
4. **Riscos conhecidos**, sem esconder o que é frágil ou incerto.
5. **Testes executados**, com resultado, e os **não executados** com o motivo (ex.: "sem ciclo
   PostgreSQL descartável autorizado").
6. **Pontos para revisão adversarial**: onde tentar quebrar a mudança.
7. **Regra read-only para o revisor**: não alterar código, banco ou configuração; só ler e
   reportar.
8. **Escala de achados**: `BLOCKER` (impede merge), `HIGH`, `MEDIUM`, `LOW`, `NOTE`.

## Não fazer

- Não declarar o PR pronto para merge — isso é do revisor e do usuário.
- Não incluir secrets, dados reais de cliente ou credenciais no pacote.
