# Kidmais Intelligence — AI V1.1: consultas compostas (encerramento da etapa)

**Situação:** etapa ENCERRADA em 01/10/2026, com o smoke do PR 6.4.3 verde em staging.
**Staging:** `9d9aba9` (merge do #50). **Production:** inalterada — sem autorização de alteração.
Próxima funcionalidade: aguardando definição. O UX segue em worktree separada (Codex); o formato visual das
respostas não mudou nesta etapa.

## 1. O que a etapa entrega

Pedidos que combinam fatos de uma mesma festa/contrato — por exemplo, "me diz o cliente e se o contrato da festa
que vem aí está pago" — são respondidos com **todos os fatos pedidos, vindos do Core, da âncora certa**, numa
única resposta de leitura. Nenhum valor é calculado ou inventado pelo modelo e nenhuma escrita foi adicionada.

Fluxo: regras → JEV → Planner (regras; modelo só com composição e sem plano por regra) → **complemento
determinístico do plano** → validação fechada → executor (Policy + Tenant Context por passo) → composição
determinística da resposta de leitura → completude.

## 2. PRs da etapa (todos em `staging`, merge commit)

| PR | Assunto | Merge |
|---|---|---|
| #42 (5.5) | Core Reads: saldo do contrato, próxima parcela, último contrato | `caca7e4` |
| #43 (6) | Planner + Multi-tool Executor (plano fechado, Policy por passo, Human Gate) | `9cab7ac` |
| #44 (6.1) | Planner por modelo: `recursoFinal` nulo aceito; `objetivo` em enum fechado | `5d9d57d` |
| #45 (6.2) | CONTEXTO só com tela/foco reais; trace da parada antes da 1ª leitura | `1c6347a` |
| #46 (6.3) | Pedido composto chega ao Planner por modelo antes do auxiliar; "evento" temporal | `7604dcd` |
| #47 (6.4) | Resultados intermediários conservados; composição determinística; completude | `480bcf2` |
| #48 (6.4.1) | Marca `resposta` no fim/listagem é ignorada, não recusa o plano | `e551e1f` |
| #49 (6.4.2) | Entrada só de passo que produz o tipo (`produz` no registro); fonte no trace | `bc0a2d3` |
| #50 (6.4.3) | Complemento determinístico do plano antes da execução; matriz de aceite | `9d9aba9` |

## 3. Regras de segurança e de dados (estado final)

- **Plano fechado** (`lib/inteligencia/planejador/plano.ts`): até 5 passos; ids só via `entradaDe` (passo anterior
  que DECLARA produzir o tipo, ou tela/foco revalidados no Core); id literal, tool fora do catálogo, campo extra,
  referência para frente, navegação/ação fora do fim ⇒ plano rejeitado sem nenhuma leitura.
- **Complemento** (`planejador/completar.ts`): antes de executar, confere se as leituras na resposta cobrem os
  fatos pedidos; faltando, e havendo referência inequívoca ao mesmo contrato na cadeia, acrescenta
  `relacoes_*`/`resumir_contrato`/`saldo_contrato` (ou marca a relação) e **revalida o plano inteiro**. Sem fonte,
  navegação/ação no fim ou limite de passos ⇒ não completa.
- **Fatos e quem os fornece:** cliente ⇒ relações (com o fato "Cliente:") ou `resumir_cliente`; situação do
  contrato ⇒ só `resumir_contrato`; pago/quitado/saldo ⇒ só `saldo_contrato` (posição oficial). Forma de
  pagamento, contrato assinado ou valor contratado **nunca** significam "pago"; `proxima_parcela` não comprova
  quitação.
- **Composição** (`planejador/composicao.ts`): só em resposta de leitura; mesmo contrato `RespostaLeitura`; uma
  festa/contrato/cliente por resposta (senão recusa); limites do schema de saída revalidados — excedeu ⇒ recusa
  inteira, nada truncado. Navegação, proposta (Human Gate), recusa e erro mantêm seus contratos; execução
  interrompida nunca vira sucesso.
- **Completude:** fato pedido e não obtido ⇒ ausência explícita ("Não consegui obter: …") e estado `atencao`.
  Uma ausência correta é segura, mas **não** conta como sucesso quando dados e capacidades existem.
- **Modelo:** recebe texto minimizado, tipos (nunca ids) de tela/foco, catálogo filtrado com `produz`, e
  `fatosPedidos` com as capacidades que fornecem cada fato. Workload `PLANEJAR` (tier ECONOMY). No máximo 2
  passos com modelo por pedido.
- **Trace do plano:** origem, motivo, objetivo, passos (capacidade, fonte da entrada, resultado, duração),
  parada e motivo, `composicao` (leituras, solicitados, faltando) e `complemento` (acrescentados, marcados,
  impossível) — só códigos, sem PII, nomes, valores, ids do Core ou texto do pedido.

## 4. Verificação

- **Matriz de aceite** (`lib/inteligencia/planejador/aceite.test.ts`, fixture isolada): caminho do modelo
  (5 redações × 6 planos completos/incompletos × quitado/parcial/sem posição = 90), caminho das regras (frases do
  smoke + variações + fatos separados × 3 cenários = 30), festa em foco, ambiguidade, ausência, recusa por
  Policy, isolamento entre empresas, casos não completáveis (sem fonte, limite de passos, navegação no fim) e o
  JEV distinguindo "está quitada?" (consulta) de "quite/registre/estorne" (mutação).
- **Gates do #50** (checkout limpo): `test:inteligencia` 358/358, `test:ia-demo` 34/34, benchmark 64/76 sem diff
  (0 violações), `check:v1:static`, checagem dos PRs de IA, tsc, eslint e UI de navegação.
- **Smoke em staging (`9d9aba9`)**, com modelo real (`gpt-6-luna`):
  - frases exatas do smoke pelas regras e três variações pelo Planner por modelo: todos os fatos pedidos,
    âncora correta, `faltando: []`, valores conferidos com o painel financeiro do Core;
  - recusa por outra empresa e de mutação ("quite o contrato…") sem nenhuma leitura; festa inexistente ⇒
    "Não encontrei…" (EXECUTADO); "a próxima festa está quitada?" ⇒ posição oficial, com o complemento acrescentando
    `relacoes_festa` e `saldo_contrato`;
  - custo típico: regras 0–1 chamada de modelo (JEV); Planner por modelo 1–2 chamadas, ~3,4–4,1 mil tokens,
    US$ 0,0003–0,0005 por pedido.

## 5. Limitações conhecidas

1. **Dados de staging** não distinguem todos os cenários (uma festa, contrato quitado, Contas a receber vazio):
   parcial, sem posição e "outro contrato com situação diferente" estão provados só pela fixture.
2. **Complemento com o modelo real:** com `fatosPedidos`, o modelo real já planejou completo nos casos do smoke;
   o complemento de planos INCOMPLETOS do modelo está provado pela matriz (provedor fake). Ao vivo ele atuou no
   caminho das regras.
3. O complemento só fecha lacunas **dentro da cadeia** do plano; não corrige um modelo que ancore na festa errada
   (isso continua dependendo da validação e das regras).
4. **Respostas podem trazer fatos a mais** do que o pedido (ex.: "está quitada?" inclui o resumo da festa;
   "está pago?" pelas regras pode incluir o resumo do contrato).
5. **Mensagem de recusa de "quitar":** "quite o contrato…" é recusado corretamente, mas o texto diz "Entendi
   que você quer registrar um contrato…" (comportamento anterior, fora do escopo da etapa).
6. **Formato visual** inalterado (lista de fatos); linguagem natural/Response Composer não fazem parte da etapa.
7. Um plano incompleto que não pode ser completado com segurança é respondido com a ausência explícita — seguro,
   mas não conta como sucesso.

## 6. Notas de operação (staging)

- Deploy de staging só com autorização explícita, pela variável neutra `STAGING_DEPLOY_NONCE` (o `trigger_deploy`
  é negado); auto-deploy do Render OFF em staging e production, conferido antes de cada merge.
- Cada deploy troca a instância e derruba a sessão admin: o smoke exige novo login do operador.
- Chamadas manuais a `/api/admin/inteligencia/conversa` exigem o header `x-csrf-token` (de `/api/admin/autenticacao`).
- O trace de cada pedido aparece nos logs do Render com o prefixo `[Kidmais Inteligência]`.
