# Roadmap — Importação Inteligente de Contratos Históricos

## Master Goal

"Deixar o Core e o Kidmais Intelligence prontos para Importação Inteligente de Contratos
Históricos com isolamento multi-tenant, preservação do documento original, revisão humana e
nenhuma escrita autônoma pela IA."

Este documento é o roadmap persistente da trilha. Não detalha implementação de gates futuros — o
detalhamento técnico de cada gate ganha sua própria doc quando chegar a vez (mesmo padrão de
`MIGRATION_053_INTEGRIDADE_TENANT_FECHAMENTO.md` para o Gate 1 / PR-A). Ver também
[CLAUDE.md](../CLAUDE.md) para os princípios gerais do módulo de IA e os Human Gates
(READ/SUGGEST/CONFIRM/DENY) que se aplicam a todos os gates de IA abaixo.

## Regras persistentes (não renegociáveis por PR)

- IA nunca escreve diretamente no banco. Fluxo obrigatório: LLM → tool tipada → serviço de domínio
  → persistência.
- Extração de documento é `SUGGEST`; importação final é `CONFIRM` (Human Gate explícito, sem
  envio/gravação automática).
- Documento assinado original é imutável — nunca reescrito, nunca substituído silenciosamente.
- Pagamento contratado ≠ pagamento comprovado. Nunca inferir um a partir do outro; cada um tem sua
  própria evidência.
- Pagamento previsto ≠ pagamento pago. Parcela prevista num contrato histórico não vira
  recebimento; quitação só com evidência própria.
- Pacote histórico não pode ser recalculado pelo catálogo atual (preço, desconto ou regra vigente)
  — um contrato histórico preserva os valores da época, como snapshot.
- OCR/LLM só entra depois de a importação manual (Gate 4) estar correta e testada. Extração
  automática nunca é o primeiro caminho a funcionar.

## GATE 1 — Core Tenant

- [x] PR-A — integridade tenant em Fechamento/Comercial —
      [migration 053](MIGRATION_053_INTEGRIDADE_TENANT_FECHAMENTO.md)
- [ ] PR-B1 — `empresa_id` explícito em Clientes e Fechamentos (em revisão, não aplicado —
      [migration 054](MIGRATION_054_EMPRESA_ID_CLIENTES_FECHAMENTOS.md))
- [ ] PR-B2 — CPF por empresa (`UNIQUE(empresa_id, cpf)`, substituindo o índice global)
- [ ] PR-C — propagação tenant-safe para Contratos/Festas/Pagamentos/Agenda, e Tenant Context
      público explícito (resolver empresa/estabelecimento **antes** de procurar pacote — nunca o
      inverso). Inclui reabrir a criação de fechamento público/administrativo, hoje bloqueada por
      `CATALOGO_PUBLICO_INDETERMINADO` (ver `docs/MIGRATION_054_EMPRESA_ID_CLIENTES_FECHAMENTOS.md`).

## GATE 2 — Document Foundation

- [ ] documento original imutável
- [ ] storage privado
- [ ] hash/metadados
- [ ] rascunho de importação

## GATE 3 — Import Engine

- [ ] cliente existente / matching
- [ ] contrato histórico
- [ ] festa histórica/futura
- [ ] parcelas previstas
- [ ] snapshot histórico

## GATE 4 — Manual Import

- [ ] fluxo completo sem IA
- [ ] Human Gate

## GATE 5 — Extraction

- [ ] texto de PDF
- [ ] scan/imagem
- [ ] validações determinísticas

## GATE 6 — AI

- [ ] extractor estruturado
- [ ] preenchimento de rascunho
- [ ] revisão humana
- [ ] confirmação

## Precedência

Em conflito entre este roadmap e `AGENTS.md`/`CLAUDE.md`/`docs/OPERACAO_AGENTES.md`, os três
últimos têm precedência. Este documento não concede autorização operacional — só ordena o
trabalho.
