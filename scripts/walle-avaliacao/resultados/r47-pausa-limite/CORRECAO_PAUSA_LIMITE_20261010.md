# Correção P1 — pausa × limite diário (candidata final), 10/10/2026

Escopo: correção do fluxo de pausa encontrado na revisão da candidata final.

- Não houve rodada nova de inteligência.
- Sem push, PR remota, merge remoto, deploy, migration persistente, chamada paga ou envio real.
- Preservados: `5b428a7` (base), `aeedb19`, `f3c78bb` (r47), PR #80, demos e Painel.
- **Bloqueio do S11 mantido.**

## 1. Branch e SHA final

| Item | Valor |
|---|---|
| Base | `5b428a74640a655aa5d98f035610d0bc560a297e` (`codex/walle-r47-pr-final`, worktree `D:\glass\KidMais Manager\kidmais-walle-r47-pr-final`, intocada) |
| Branch | `whatsapp/walle-r47-pausa-limite-20261010` (local, sem upstream) |
| Worktree | `C:\Users\Glass\.codex\worktrees\0997\kidmais-walle-r47-pausa` |
| Commits | `f9612ca` correção + testes · `e66f727` texto da PR (`docs/PR_WALLE_R47_FINAL.md`) |
| **SHA final congelado** | **`e66f727de4768a510b61a59c19a19f06313969eb`** |

## 2. Causa confirmada

1. **Limite antes da pausa.** No worker (`worker.ts`, base linha 163), o limite diário de respostas era conferido antes de o Wall-e tratar a pausa. Com o limite esgotado:
   - `encaminharSemModelo()` gravava o texto fixo de encaminhamento;
   - não gravava `contexto.semAutomatico`.
2. **Recepção sem marca.** A recepção só gravava a marca de pausa quando a mensagem **não** era automática. Uma conversa ainda na IA não ganhava a marca.
3. **Os outros caminhos fixos tinham a mesma perda:**
   - fase B (Wall-e desligado na tela): `comandoDireto` devolvia HUMANO e saía "Vou encaminhar seu pedido para um atendente…";
   - falha do Wall-e: saía o texto fixo.

   Em todos, "Devolver ao Wall-e" continuava permitido.

**Sonda na base** (`5b428a7`, PostgreSQL descartável, transporte simulado, mensagem *"por enquanto não precisa me mandar mais nada, depois eu chamo vocês"*):

| Cenário | Resultado na base |
|---|---|
| L1 limite esgotado + pausa | **texto fixo enviado**; sem resumo de pausa; **sem marca** |
| L2 pausa sem limite | correto (silêncio do Wall-e, marca) |
| L3 pausa com Wall-e desligado | **"Vou encaminhar seu pedido para um atendente…" enviado**; sem marca |
| L4 pausa com Wall-e falhando | **texto fixo enviado**; sem marca |

## 3. Correção (`f9612ca`)

Usa o reconhecimento determinístico existente (`pedidoDeParar` AMBÍGUO, via `pausaPedidaNaRecepcao`), sem chamar o modelo.

- **Recepção (`service.ts`).** A pausa reconhecida pelas regras **nunca entra na fila automática**:
  - a entrada fica PROCESSADA;
  - a conversa vai à equipe com o resumo de pausa e a marca `semAutomatico` (origem `RECEPCAO`).
  - O resumo vem de `registroDaPausa`, o mesmo do resolvedor: PARAR_A_CONFIRMAR, com RECLAMACAO se houver irritação.
  - Assim, o limite, a fase B, a falha do Wall-e e o encaminhamento fixo não chegam a ver o pedido.
- **Worker (`worker.ts`).** Barreira antes do limite e de qualquer caminho fixo, para entradas já enfileiradas (recepção anterior à correção):
  - com a 078, `passarEmSilencio` (silêncio, resumo e marca);
  - sem a 078, `pausarSemMarca` (equipe, nada enviado).
- **Inalterado:**
  - PARAR inequívoco continua sendo o bloqueio definitivo na recepção;
  - mensagem comum com o limite esgotado continua recebendo o texto fixo;
  - pausa já marcada continua barrando entradas, saídas, reabertura e "Devolver ao Wall-e";
  - a equipe continua podendo assumir e responder.

**Diff `5b428a7..e66f727`:** 9 arquivos.

| Arquivo | Mudança |
|---|---|
| `service.ts` | recepção |
| `worker.ts` | barreira |
| `walle/entendimento.ts` | `registroDaPausa` |
| `service.test.ts`, `worker.test.ts` | unitários |
| `pausa-limite.postgres.test.ts` | suíte nova |
| `fila-validade.postgres.test.ts` | V3/D3 ajustados |
| `scripts/regressao-v1-selecao.cjs` | registro da suíte |
| `docs/PR_WALLE_R47_FINAL.md` | texto da PR |

## 4. Reprodução antes/depois (mesmo arquivo de teste, sha256 `8da6f514…`)

Suíte `pausa-limite`:

| Caso | Cobertura |
|---|---|
| L1 | limite esgotado + pausa, com mensagem posterior, reabertura, recusa da retomada e atendimento humano |
| L2 | silêncio |
| L3 | fase B |
| L4 | falha do Wall-e |
| L5 | controle: mensagem comum |
| L6 | controle: PARAR inequívoco |
| L7 | pausa já enfileirada |

| Execução | SHA | Início–fim (UTC) | Resultado |
|---|---|---|---|
| **Antes** | `5b428a7` (worktree temporária só com a suíte e o registro dela) | 03:07:40–03:07:51 | **FALHA**: "L1: nenhuma saída automática nova (nem o texto fixo de encaminhamento)", esperado 1, obtido 2; código do `check:v1:postgres` 1 |
| **Depois** | `e66f727` (gate completo) | 03:14:28–03:19:30 | **PASS** (dentro dos 65 arquivos) |

## 5. Gates no SHA final `e66f727` [executados, registros em `gates-e66f727/*-registro.txt`]

| Gate | Comando | Início–fim (UTC) | Código | Resultado | Árvore antes/depois |
|---|---|---|---|---|---|
| Unitárias | node22 `--test` (31 arquivos: atendimento, Wall-e, avaliação, componentes, produção, arquitetura, webhook) | 03:14:44–03:15:03 | 0 | **662/662** | limpa / limpa |
| `check:v1:static` | `npm run check:v1:static` | 03:15:03–03:16:36 | 0 | **2.707 + 103**, 0 erros de TypeScript, 1 aviso de lint pré-existente | limpa / limpa |
| `check:v1:postgres` | `pg-suites.ps1` → `regressao-v1-postgres.cjs` (todas as suítes, cluster próprio) | 03:14:28–03:19:30 | 0 | **65 arquivos, 376 testes, 0 falhas**; cluster removido | limpa / limpa |
| Equivalência × r47 (`f3c78bb`) | `int-comparar-pausa.mjs` (regras h1–h47 + IA real gravada h44/h45/h47; sem rede) | 03:16:36–03:16:46 | 0 | **3.990 mensagens, 0 diferentes** | limpa / limpa |
| Motivo das pausas dos corpora | `pausas-motivos.mjs` | 03:16:46–03:16:48 | 0 | 136 pausas, mesmo motivo Wall-e × recepção nas 136 | limpa / limpa |

**Suítes incluídas no PostgreSQL:**
- fila: `fila-validade`, `protecoes-finais`, `pausa-limite`, `walle-worker`;
- isolamento: `empresa-ativa`, `agenda-escopo`, `resumo-turno`, `migration-060`;
- rollback: `rollback-ordem` e coexistências.

**Também executado em `f9612ca`** (só a correção, antes do commit do texto da PR): unitárias 662, estática PASS, PostgreSQL 376/0 e equivalência 0/3.990. O registro do PostgreSQL nesse SHA saiu sem o código de saída por um problema de codificação do script de registro (corrigido; o resumo do próprio log é PASS).

## 6. Diferenças intencionais (não escondidas nos resultados históricos)

1. **Pausas reconhecidas pelas regras não passam mais pelo Wall-e nem pelo modelo.** São 136 das 3.750 mensagens dos corpora (lista em `pausas-nos-corpora.txt`). O cliente vê o mesmo de antes no caminho do Wall-e (silêncio, que o resolvedor já dava para todo pedido ambíguo).
2. **Resumo da passagem nesses casos:**
   - o motivo é o mesmo nas 136 (`pausas-motivos.txt`);
   - turno, pacote e unidade ficam sem nome (data, convidados e tema vêm da memória);
   - a marca tem origem `RECEPCAO`.
3. **Mudança de comportamento para o cliente** (a correção em si): com o limite esgotado, com o Wall-e desligado e com o Wall-e falhando, a pausa **não** recebe mais texto automático.
4. **Testes:** `fila-validade` V3 e D3 passam a esperar a captura na recepção (motivo só PARAR_A_CONFIRMAR, origem `RECEPCAO`), em vez de "vencida na fila" ou "desligada". O comentário no teste registra a diferença.
5. **Equivalência:** a comparação com a r47 simula o resolvedor, não a recepção e o worker. Por isso fica 3.990/0. A diferença acima está documentada aqui, e os resultados históricos não foram alterados.

## 7. Bloqueadores restantes

- **Integração:**
  - **S11 do Painel** (mantido);
  - autorização de push e da PR nova; a #80 segue intacta e o fechamento dela é decisão posterior;
  - `staging` andou para `6de4442` às 03:16Z (3 commits: docs e checks SQL de identidade; **nenhuma migration**, nenhum arquivo em comum, `merge-tree` sem conflito); antes do push é preciso fazer o merge e repetir os gates;
  - **números 076–078 livres não são reserva**: a reserva com as outras sessões continua pendente;
  - releitura do Render;
  - CI e revisão humana.
- **Homologação:**
  - deploy manual autorizado;
  - banco de staging com estado não verificado (E2a, backup comprovado, aplicação autorizada);
  - roteiros U1–U10 e P1–P8;
  - Gupshup bloqueada (#277630), E0 e E3;
  - **D2/D3 bloqueiam dados pessoais reais também em staging**: só contatos e arquivos sintéticos controlados, sem dados de clientes nem imagens de crianças.
- **Modo IA:** D1/D4. O modo regras impede o provedor em todos os caminhos.
- **Produção:** homologação aprovada; promoção própria; E2a e backup; D1–D4.
