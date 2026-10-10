# Nota de correspondência — números das migrations do atendimento (10/10/2026)

As evidências históricas desta branch de evidências **não foram alteradas**. Elas usam os números da época.

| Conteúdo | origem (#80 / fase B / Wall-e) | 1ª renumeração | 07/10 | 09/10 | **10/10 (atual)** |
|---|---|---|---|---|---|
| mensagens prontas | 064 | 070 | 073 | 076 | **077a** |
| mídia das prontas | 066 | 071 | 074 | 077 | **077b** |
| Wall-e | 067 | 072 | 075 | 078 | **078** (mantida) |

## Quais números cada pasta usa

| Pastas | Números |
|---|---|
| `r47-*` anteriores a `r47-renumera-89759885`: `r47-integracao`, `r47-correcoes`, `r47-protecoes`, `r47-entrega`, `r47-revisao-final`, `r47-pausa-limite`, `r47-limite-silencio`, `r47-textos-limite`, `r47-integra-cf1b9e7` | 076/077/078 |
| anteriores a 09/10 | 073/074/075 |

## Arquivos e flags renomeados

| Antes | Agora |
|---|---|
| `20261009_076_*` | `20261009_077a_*` |
| `20261009_077_*` | `20261009_077b_*` |
| `kidmais.rollback_076_descartar_prontas` | `kidmais.rollback_077a_descartar_prontas` |
| `kidmais.rollback_077_descartar_midias` | `kidmais.rollback_077b_descartar_midias` |
| `kidmais.rollback_077_descartar_prontas_midia` | `kidmais.rollback_077b_descartar_prontas_midia` |
| suítes `migration-076`, `migration-077` e `coexistencia-077` | `migration-077a`, `migration-077b` e `coexistencia-077b` |

## Números do staging, desde 10/10

Os números **076** e **077** são do staging:
- `20261010_076_cpf_por_empresa`;
- `20261010_077_regras_pagamento_empresa`.

## Reserva de números

Não existe mecanismo de reserva no repositório:
- o inventário explícito (`scripts/production/check-migrations.mjs`) só reconhece arquivos;
- os comentários de coordenação, como "065 kept, reserved by staging", são registros informais.

O número fica com quem publica primeiro no staging. Números livres numa leitura não são reserva entre sessões. Nenhuma mensagem foi enviada a outras sessões.
