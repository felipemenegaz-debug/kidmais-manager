# Resolução da colisão de migrations do atendimento (10/10/2026)

Escopo e preservação:
- Trabalho só local. Não houve:
  - push, PR remota ou merge remoto;
  - deploy, E2a ou migration persistente;
  - chamada paga ou envio real;
  - alteração de arquivos do Painel;
  - mensagem a outras sessões.
- Preservados: `c9213868` (branch `whatsapp/walle-r47-integra-cf1b9e7-20261010`), as candidatas anteriores, PR #80 (`a9e2d55`), `1f938d2` e as demos.
- **Bloqueio do S11 mantido.**
- D2/D3: só dados sintéticos, também em staging.

## 1. Branch e SHA final

| Item | Valor |
|---|---|
| Base | `c9213868f0f42e830909ba231a0dd184f315b216` (intocada) |
| Branch | `whatsapp/walle-r47-renumera-20261010` (local, sem upstream) |
| Worktree | `C:\Users\Glass\.codex\worktrees\0997\kidmais-walle-r47-renumera` |
| Commits | `eb533b7` renumeração · `b400d1d` merge do staging `5a626ea` · `b467b94` inventário do staging + suíte de coexistência · `d09e5f1` PR · `c0d1a10` merge do staging `235b082` · `8975988` PR |
| Staging integrado | `235b0827481c4c27c90abcbce92e845a1f1e78d6` (igual ao remoto às 09:10Z e 09:18Z) |
| **SHA final congelado** | **`89759885022053f5d3688f25a1c71882770179ec`** |

## 2. Decisão de numeração

- **Colisão:** o staging criou `20261010_076_cpf_por_empresa` e `20261010_077_regras_pagamento_empresa`.
- **Renumeradas:** só as duas do atendimento que colidiam.
  - 076 (mensagens prontas) → **077a**;
  - 077 (mídia) → **077b**.
- **Por que a 078 foi mantida:** a 078 (Wall-e) **não colide**. Ela exige a 060, a 076/077a e a 077/077b. Com 077a/077b, ela continua depois das duas, tanto na ordem explícita do inventário quanto na ordem de nome dos arquivos.
- **Alternativa descartada:** 079/080 com a 078 mantida deixaria a 078 antes das suas dependências. Seria preciso renumerar também a 078 para algo como 080/081, e a regra pedia preservar o que não colide.
- **Padrão do projeto:** sufixo de letra já existe para ids próprios: 006a, 055a–d e 074a (esta última, do staging, não tem relação com a 074).
- Correspondência completa em `NOTA_CORRESPONDENCIA_MIGRATIONS_20261010.md` e na descrição da PR.

### Atualizado (`diffs/renumeracao-*`, 55 arquivos + 15 renomeações)

- **Inventário:**
  - `check-migrations.mjs`: lista, checks, autorização, pendências e histórico;
  - `production.test.mjs`.
- **Arquivos SQL:** up, down, postchecks, prechecks de rollback e guardas da 060, 065, 077a, 077b e 078.
- **Flags de rollback:** `kidmais.rollback_077a_*` e `kidmais.rollback_077b_*`.
- **Código e testes:**
  - presença de recursos (`recursos077b`, `ATALHOS_077B`, `TIPOS_077B`);
  - testes e seleção PostgreSQL;
  - textos de erro;
  - `FUNCOES_ATENDIMENTO`, que não conta mais 076/077 como do atendimento.
- **Histórico preservado:** o comentário histórico do inventário foi mantido e ganhou a etapa de 10/10. As evidências antigas não foram alteradas.

## 3. Integração do staging e defeito encontrado

- **Merges:** `5a626ea` (relido às 09:03Z) e `235b082` (09:09Z) entraram sem conflito; o remerge-diff dos dois está vazio.
- **Defeito do staging:** em `5a626ea`, o inventário **não registrava a própria 076/077**. O próprio staging falha 8 testes de `production.test.mjs` nesse SHA (conferido numa worktree temporária, já removida).
  - Corrigido em `b467b94`: as duas entram no inventário com checks padrão, autorização explícita e pendência.
  - Resultado: 37/37.

## 4. Coexistência com CPF e regras de pagamento por empresa

### Banco: suíte nova `coexistencia-cpf-pagamento`, modelo 063

| Etapa | O que prova |
|---|---|
| Y1–Y2 | Atendimento primeiro e o staging por cima: postchecks dos dois lados; o atendimento fica idêntico. |
| Y3 | Dados sintéticos do staging: o mesmo CPF fictício (`00000000191`) em duas empresas e uma regra de pagamento própria. O CPF repetido na mesma empresa é recusado. |
| Y4 | Rollback de todo o atendimento (078 → 077b → 065 → 077a → 060). **Depois de cada down**, os dados e objetos da 076/077 ficam idênticos (impressão digital de dados, restrições, índices e gatilhos) e o postcheck da 076 passa. |
| Y5 | A outra ordem: atendimento reaplicado depois do staging. |
| Y6 | Os downs do staging falham fechado com dados e nada é removido dos dois lados. |
| Y7 | Sem os dados que os bloqueiam, os downs do staging não tocam o atendimento; o staging reaplicado volta com os mesmos objetos. |

**Controle negativo** (`gates-89759885/originais/controle-negativo-*`):
- um `DELETE FROM empresa_regras_pagamento` foi injetado **temporariamente** no down da 077a;
- a suíte **falhou** em "Y4 sem 077a" (código do executor 1);
- o arquivo foi restaurado, com o blob igual ao versionado e a árvore limpa.

### Código (`semantica/coexistencia-codigo.txt`)

- O atendimento não usa CPF nem regras de pagamento.
- `buscarClientesPorContatoExato` não mudou; só a busca por CPF da identidade pública mudou de escopo.
- O preço do Wall-e (`calcularResumoComercial`) não mudou.
- Desconto no Pix continua sendo negociação, passada à equipe.

## 5. Gates no SHA final `8975988` (sequenciais)

Todos rodaram com árvore `[]` antes e depois, e a HEAD continuou `8975988`.

| Gate | UTC | Código | Resultado |
|---|---|---|---|
| Unitárias (31 arquivos) | 09:10:10–09:10:28 | 0 | 662/662 |
| `check:v1:static` | 09:10:29–09:12:26 | 0 | 2757 + 103 testes, 0 erros de TS, lint com 0 erros e 1 aviso pré-existente |
| Equivalência com r47 (f3c78bb; h1–h47 + IA gravada h44/h45/h47; sem rede) | 09:12:27–09:12:36 | 0 | 3990 mensagens, 0 diferentes |
| Pausas dos corpora | 09:12:36–09:12:37 | 0 | 136/136 |
| PostgreSQL (todas as suítes) | 09:12:42–09:17:05 | executor 0 · script externo 0 | **67 arquivos, 378/378**; cluster removido |
| Build | 09:17:17–09:17:27 | 0 | compilado; 65/65 páginas (o staging moveu o `favicon` para `public/`) |
| Controle negativo (fora dos gates) | 09:17:42–09:17:54 | executor **1** (esperado) | falha em "Y4 sem 077a" |

### Provas pertinentes dentro do PostgreSQL

| Tema | Suítes |
|---|---|
| Isolamento | `migration-060`, `empresa-ativa`, `agenda-escopo`, `tenant-festa`, `hg8-*` |
| Pausa e limite | `pausa-limite`, `limite-silencio` |
| Fila | `fila-validade`, `encerrar-concorrencia`, `protecoes-finais`, `walle-worker` |
| Coexistência | `coexistencia-060-065`, `coexistencia-077b`, `coexistencia-staging`, **`coexistencia-cpf-pagamento`** |
| Rollback | `rollback-ordem`, `migration-077a`/`077b`/`078` |

`iteracao-pre-commit/` guarda a execução exploratória da suíte nova, antes do commit e com a árvore em merge. Ela não é gate.

## 6. Logs

- **Originais:** `originais/` guarda cada log byte a byte, protegido pelo `.gitattributes` com `-text`; sha256 e tamanho em `HASHES-ORIGINAIS.txt`.
- **Cópias normalizadas:** ficam em `normalizados/`, e `TRANSFORMACOES-NORMALIZADOS.txt` registra a codificação, o BOM e o fim de linha alterados em cada uma.

## 7. Decisão de prontidão local

**Colisão resolvida e integração com o staging atual aprovada localmente.** Todos os gates passaram em `8975988`; a coexistência com CPF e regras de pagamento está provada nas duas ordens, com controle negativo.

**Publicação: bloqueada.** Motivos:
1. **S11 sem conclusão comprovada:** E1–E6 pendentes desde 05/10.
2. **Autorização de push e PR.** Imediatamente antes, é preciso:
   - reler o staging, que avança a cada poucos minutos;
   - reler o Render;
   - reconferir 077a/077b/078 (livres não são reserva).
3. CI e revisão humana.
4. Homologação:
   - E2a novo e datado;
   - o banco de staging pode já ter a 076/077 do staging (há script de aplicação O3), estado não verificado;
   - migrations desta entrega (060, 065, 077a, 077b, 078) só com autorização, backup e restauração comprovada;
   - U1–U10 e P1–P8 com o H9a2;
   - Gupshup #277630, E0 e E3;
   - **D2/D3 só com dados sintéticos**.
5. Modo IA: D1–D4.
6. Produção: fora do escopo.
