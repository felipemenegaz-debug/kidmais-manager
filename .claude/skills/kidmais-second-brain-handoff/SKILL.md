---
name: kidmais-second-brain-handoff
description: Gera, ao final de um marco do Kidmais Manager, uma nota curta para o Second Brain do usuário — decisão tomada, regra nova, dívida conhecida e próximo passo no roadmap. Use quando o usuário pedir uma nota de fechamento de marco/PR para levar a outro sistema; nunca grava em nenhum sistema externo por conta própria.
---

# Kidmais Second Brain Handoff

Aplica [kidmais-safe-engineering](../kidmais-safe-engineering/SKILL.md) por cima. Só monta o
texto da nota — não grava em nenhum sistema externo (Second Brain, Notion, etc.) a menos que o
usuário autorize explicitamente naquele momento e diga onde.

## Estrutura da nota (curta, escaneável)

- **Decisão tomada**: o que foi decidido e por quê, em 1-2 frases.
- **Regra nova**: se o marco introduziu uma regra/invariante persistente (ex.: "empresa_id de
  fechamento é imutável"), registrar aqui.
- **Dívida conhecida**: o que ficou pendente deliberadamente (ex.: "criação pública de fechamento
  continua bloqueada até Tenant Context público existir").
- **Próximo passo no roadmap**: qual gate/PR vem a seguir, referenciando
  `docs/ROADMAP_IMPORTACAO_CONTRATOS_HISTORICOS.md` quando aplicável.
- **Docs que precisam de atualização**: lista de arquivos, se algum ficou desatualizado pelo
  marco.

## Não fazer

- Não enviar a nota para nenhum destino automaticamente.
- Não incluir dado sensível de cliente, secret ou credencial na nota.
