# Plano técnico do B-14 — recuperação persistente de pagamentos em production (27/10/2026, rev. 8.1)

LOCAL, sem commit, **só plano** (nenhum código). Clone `kidmais-manager-recuperacao-pagamentos-b14-20261027`, branch `codex/recuperacao-pagamentos-b14-20261027` sobre staging `eb1af4262b8c18261626354541107f112d5e5e73`.

Item **B-14** do backlog do plano de promoção (`docs/PLANO_PROMOCAO_PRODUCTION_20261025.md`, rodada 16 aprovada, no clone de planejamento). Premissas externas: pesquisa do **B-11** (nota do vault "B-11 webhooks Asaas e health na manutencao 20261027").

**Rev. 8.1:** a rev. 8 foi **APROVADA COM RESSALVAS** pelo Astra (27/10/2026) para liberar a implementação local, com três P3 incorporados aqui sem mudar o desenho (§14). **Rev. 8** respondeu à re-revisão da rev. 7 (REPROVADO: 1 P2; histórico na §14), sem decisão comercial nova. Em vez de tolerar mais uma coluna, fecha a classe de defeito inteira: no processamento compartilhado, **toda gravação só acontece quando algum valor muda**, e a convergência é provada por um **teste de idempotência por fotografia em cada estado estável** (§3.3.1). A rev. 5 respondeu à re-revisão da rev. 4 (REPROVADO: 2 P1, 5 P2, 2 P3). A D-B14-18 foi reconfirmada por Felipe com os fatos corrigidos sobre o cron antigo. As decisões que entraram na rev. 4 (27/10/2026) continuam valendo:
- **D-B14-16:** o RESTORE fica com o web em **manutenção total** até a liberação. Substitui a trava por env da D-B14-14.
- **D-B14-17:** **só libera quando o processamento normal não mudaria nada** em nenhum caso.
- **D-B14-18 (reconfirmada na rev. 5):** com o código antigo no ar, a conferência do cron antigo `7ce0916f` vale como **exceção expressa**, com os pontos cegos aceitos por escrito (§5). Não é prova completa.

## 1. Problema e cenários

O cron de production **só confere**: `scripts/assinatura-reconciliar.cjs` recusa `--aplicar` em production (linha 519) e cada item termina em `ROLLBACK`. O B-14 é o procedimento persistente que falta.

| # | Cenário | Reentrega do Asaas | Modo |
| --- | --- | --- | --- |
| C1 | Webhook recebe 503 durante manutenção/deploy | sim (B-11), enquanto a fila não pausar e dentro de 14 dias | JANELA |
| C2 | Evento gravado (200), processamento em `after` morre num deploy/restart | não depois do 200 | JANELA |
| C3 | Fila pausada | só depois de reativar (A-B14-F) | JANELA |
| C4 | Restore/PITR | não | **RESTORE** (assistido) |
| C5 | Rollback de código com dados gravados pelo código novo | não | **RESTORE**, depois da prova de compatibilidade do §10 do plano de promoção |
| C6 | Recuperação necessária com o **código antigo** (`00d3019a`) no web | — | **RESTORE** (a JANELA exige a candidata implantada) |

- **JANELA:** o estado local está íntegro, o web está aberto e a ferramenta aplica as mesmas regras da candidata implantada. Fecha com código 0 só com cobertura comprovada.
- **RESTORE:** o web fica em **manutenção** do começo à liberação. A ferramenta não grava nada por conta própria: inventaria, propõe e aplica só casos aprovados, presos ao hash. A liberação exige que o processamento normal não mude mais nada. Nunca devolve 0.

## 2. O que existe hoje (candidata `eb1af426`)

- **Webhook** (`app/api/integracoes/asaas/webhook/route.ts`, `lib/assinatura/webhook-asaas.ts`): grava identificadores (`ON CONFLICT DO NOTHING`), responde 200 e processa em `after` (`processarEventoAgendado`, `cobranca-padrao.ts:40`).
- **Entradas que gravam cobrança no web**, levantadas pelo Astra e por `grep`:
  - sincronização por Gestão e painel (`lib/assinatura/cobranca.ts:379`, `:666`; `lib/desenvolvedor/cobranca.ts:37`);
  - `iniciarAssinatura`/`cancelarAssinatura` (`cobranca.ts:170`, `:635`; o cancelamento remove no provedor);
  - compra de créditos (`lib/creditos/compra.ts:140`);
  - operação de créditos (`lib/creditos/operacao.ts:38`, `:46`, `:85`, `:95`) e painel (`lib/desenvolvedor/creditos.ts:77`, `:88`);
  - encerramento/devolução (`lib/assinatura/devolucao.ts:217`, `lib/creditos/devolucao.ts`).

  A rev. 4 **não depende** dessa lista no RESTORE: a manutenção fecha todas as entradas públicas de uma vez (D-B14-16). Na JANELA o web está aberto de propósito.
- **`sincronizarEmpresa`** (`sincronizacao.ts:84`):
  - período que nunca diminui (`provedor-estado.ts:75`) e datas que podem nascer do instante atual;
  - confirmação de oferta (`ofertas.ts:286`);
  - `AUSENTE` em encerramentos (`devolucao-registro.ts`);
  - dependência de linhas 089 locais (`devolucao-registro.ts:24`);
  - `mudou` só do estado básico;
  - sempre grava `provedor_situacao` e `sincronizado_em`.
- **Créditos** (`lib/creditos/pagamento.ts`):
  - `pedidoDoEvento` (linha 281) resolve primeiro pelo **id da cobrança local** (`ia_credito_cobrancas.pagamento_id`, canônica ou não) e só depois pela referência `km:<amb>:creditos:<uuid>`;
  - `creditar` (linhas 66–73) usa o instante atual para validade, `creditado_em` e notificação;
  - `selecionarParaReconciliar` (linha 307) só relê `CREDITADO` com cobrança canônica e até 90 dias;
  - o status remoto pode continuar pago com estorno parcial.
- **`executarCiclo`** (`assinatura-reconciliar.cjs:214`): embrulha o provedor (`provedorDaExecucao`, linha 146); não tem cancelamento nem resultado estruturado.
- **Webhook de production:** configuração **não lida** (D-B14-10). Os scripts de homologação assinam só `PAYMENT_CONFIRMED`/`PAYMENT_RECEIVED` (`assinatura-webhook-homologar.cjs:139`).

## 3. Desenho comum

### 3.1 Núcleo

- **Entrada nova:** `scripts/recuperacao-pagamentos-producao.cjs`.
- **`executarCiclo`** ganha opções cujo padrão mantém o comportamento atual: `provedorEfetivo`, `antesDoCommit` e `resultadoEstruturado`.
  - **Teste de preservação do cron:** base × implementação com as opções omitidas, mesmas entradas e mesmo relógio, comparando chamadas ao provedor, transações, relatório e código.
- **Provedor somente leitura por lista fechada:** o mesmo objeto em todos os modos, com espião nos serviços.
- **Pendências de contratação:** sempre para pessoa.
- **Modo proposta** em `sincronizarEmpresa` e `processarPedido` (§3.4).

### 3.2 Modos

| Modo | Banco | Grava | Quando |
| --- | --- | --- | --- |
| `--fila` | não conecta | evidência | qualquer momento (§3.7) |
| `--janela --conferir --desde --ate` | DML revertido por item | evidência | E0 (linha de base) e prova |
| `--janela --recuperar --desde --ate --backup` | `COMMIT` por item | banco + evidência | depois da reabertura, candidata no ar |
| `--restore --inventario --desde` | `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` | evidência + arquivo restrito de casos | RESTORE, web em manutenção |
| `--restore --aplicar-caso=<id> --proposta=<hash> --backup` | `COMMIT` de um caso | o caso + evidência | caso aprovado (A-B14-O) |
| `--restore --conferir-caso=<id> [--execucao=<id>]` | `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` | evidência | prova do caso / `COMMIT` indeterminado |
| `--restore --liberacao` | `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` | evidência | inventário final de liberação (§5) |

- `--desde` é o início da janela menos 1 h.
- `--ate` limita **apenas os eventos locais** considerados.
- O estado remoto é sempre o lido **no instante de cada leitura** (§3.6). Nada é reconstruído "no corte".

### 3.3 Resultado estruturado e efeitos

**Por empresa:**
- situação;
- período: local, calculado e o preservado pelo `max`;
- datas comerciais (atraso, cancelamento, encerramento), marcando as que nasceriam do instante atual;
- oferta/contratação/Fundador;
- `AUSENTE`;
- recusas.

**Por pedido de créditos:**
- estado;
- **todas** as cobranças locais (canônicas e não canônicas, por `pagamento_id`);
- status remoto e `estornos[]`;
- disputa;
- lote (quantidade, **vencimento**, expiração);
- lançamentos;
- carteira;
- devoluções;
- **notificação** que seria enfileirada.

**Efeitos por linha** (para o hash, §3.4): tabela, chave, colunas antes → depois. Duas categorias:
- **valores comerciais aprovados:** situação, período, datas comerciais, plano/contratação, Fundador, encerramentos, lote (quantidade, `vence_em`), carteira, devoluções. Ficam **fixos na proposta**, e a aplicação grava exatamente esses valores; não os recalcula a partir de agora.
- **metadados operacionais gerados na execução:** `sincronizado_em`, `provedor_situacao` quando não muda o comercial, `creditado_em`, `confirmada_em`, linhas de `auditoria`, ids e instantes de notificação. Entram na proposta e no hash como **"tipo do efeito + valor gerado na execução"**; não são excluídos, só não têm valor fixo.

**`SEM_EFEITO` (domínio exato, P2-3 da rev. 4):** nenhum efeito comercial e nenhum efeito operacional obrigatório. Só são tolerados os **metadados de observação** abaixo, que o processamento normal grava mesmo quando tudo já está certo:

| Tabela | Coluna tolerada | Quem grava | Condição |
| --- | --- | --- | --- |
| `empresa_assinaturas` | `sincronizado_em` | `sincronizarEmpresa` (`sincronizacao.ts`, ramo sem transição) | sempre |
| `empresa_assinaturas` | `provedor_situacao` | idem | só quando a situação comercial não muda |
| `ia_credito_cobrancas` | `conferida_em` | `processarPedido` (`pagamento.ts:217`, cursor da varredura) | sempre |
| `ia_credito_cobrancas` | `atualizada_em` | **gatilho** da 095 (`20261022_095_ia_creditos.sql:439`), incondicional em todo UPDATE da tabela | **só** quando o mesmo UPDATE alterou exclusivamente `conferida_em` |
| `ia_credito_pedidos` | `reconciliado_em` | marcação da reconciliação (`marcarTentativa`, `pagamento.ts:330`) | sempre; o gatilho da 095 preserva `atualizado_em` nesse caso (R5-P2-1) |
| `empresa_assinaturas` | `versao` (+1) e `atualizado_em` | **gatilho** da 074a (`20261009_074a_planos_comerciais.sql:254`), disparado pelo UPDATE do ramo sem transição (`sincronizacao.ts:126`) | **só** quando o mesmo UPDATE mudou apenas `sincronizado_em`/`provedor_situacao` e nenhuma coluna comercial |

- **Qualquer outra escrita é efeito**, inclusive `cobranca_eventos` (situação, tentativas, `processado_em`) e linhas de `auditoria`. Na liberação não pode haver evento `PENDENTE`/`FALHOU`.
- **Gatilhos:** a implementação enumera pelos catálogos (`pg_trigger`) os gatilhos das tabelas acima e **verifica o comportamento**, não só a existência. Em PG descartável, atualizar só as colunas toleradas pode mudar apenas as colunas derivadas listadas: `versao` e `atualizado_em` de `empresa_assinaturas`, e `atualizada_em` de `ia_credito_cobrancas`. Qualquer outra coluna ou tabela alterada reprova o teste. A tolerância **não** se estende a auditoria nem a eventos pendentes.
- **Testes:**
  - **assinatura correta** (só `sincronizado_em`, `versao` e `atualizado_em` mudam) **libera**;
  - crédito correto (só `conferida_em`, `atualizada_em` da cobrança e `reconciliado_em` mudam) **libera**;
  - mudança de status, disputa, estorno, exposição ou saldo continua **bloqueando**, mesmo que venha junto de `conferida_em`;
  - assinatura com período ou situação divergente e crédito com saldo, lote ou estorno incorreto **bloqueiam**.

#### 3.3.1 Gravação só com mudança (P2 da rev. 7)

O processamento normal grava de novo valores que já existem. Por exemplo, `pagamento.ts:244` (`AGUARDAR`) e `:248` (`VENCIDO`/`OVERDUE`) regravam `situacao_provedor` igual, e o mesmo ocorre nos ramos de estorno e disputa. Cada regravação dispara o gatilho da 095 (linha 439) e renova `atualizada_em`. Assim, um estado estável nunca chegaria a `SEM_EFEITO`. Tolerar mais colunas não resolve: o defeito é a regravação.

- **Regra de código, na candidata, no processamento compartilhado** (`lib/creditos/pagamento.ts`, `lib/creditos/ledger.ts`, `lib/assinatura/sincronizacao.ts`, `lib/assinatura/ofertas.ts`, `lib/assinatura/devolucao-registro.ts`):
  - todo `UPDATE` alcançável por `sincronizarEmpresa`, `processarEvento` e `processarPedido` passa a ter a guarda `WHERE … AND (colunas gravadas) IS DISTINCT FROM (valores novos)`. Exemplos: `UPDATE ia_credito_cobrancas SET situacao_provedor = $2 WHERE id = $1 AND situacao_provedor IS DISTINCT FROM $2`. `mudarEstado` não regrava `REVISAO` com o mesmo motivo;
  - **exceções nominais**, que gravam por definição. As três primeiras são metadados do domínio do `SEM_EFEITO`; `cobranca_eventos` **não**: é efeito e bloqueia a liberação enquanto houver pendente:
    - `conferida_em` (`pagamento.ts:217`);
    - `reconciliado_em` (`pagamento.ts:331`);
    - o ramo de observação de `sincronizarEmpresa` (`sincronizacao.ts:126`, `sincronizado_em`/`provedor_situacao`);
    - as atualizações de `cobranca_eventos` (processamento de evento, que é efeito e não vale na liberação).

  A mudança vale para **web e ferramenta** (mesmo código), o que preserva a equivalência da JANELA. Ela não altera saldo, direitos nem resultado comercial, só evita escritas sem mudança. Entra na candidata `C` antes da promoção, junto com a implementação do B-14.
  - **Impacto operacional observável (P3 da rev. 8):** `ia_credito_cobrancas.atualizada_em` também ordena a fila do painel (`lib/desenvolvedor/creditos.ts:59`) e mede a idade de pendências no reconciliador (`scripts/assinatura-reconciliar.cjs:344`).
    - Com a guarda, uma cobrança extra relida sem mudança **deixa de renovar artificialmente** sua posição na fila e sua idade. É o comportamento correto, porque a idade passa a contar da última mudança real.
    - Isso é documentado em `docs/RECUPERACAO_PAGAMENTOS_B14.md` e testado: a posição e a idade ficam estáveis em releituras sem mudança e se renovam numa mudança real.
    - Os cursores explícitos (`conferida_em`, `reconciliado_em`) continuam sendo gravados.
- **Exclusão funcional explícita (P3 da rev. 8):** `processarEvento → processarPendencia → reconciliarContratacao` alcança um `UPDATE empresa_assinaturas` em `lib/assinatura/reconciliacao-contratacao.ts:363`. Esse ramo só vincula uma assinatura diferente ou ausente, e as pendências de contratação **sempre vão para pessoa** (§3.1): a ferramenta nunca as processa e elas nunca são `SEM_EFEITO`. O módulo fica **dentro do inventário estático** (seis módulos), com esse `UPDATE` na lista nominal de exceções e o motivo registrado.
- **Teste estático (CI):** lista os `UPDATE` dos **seis** módulos (os cinco acima e `reconciliacao-contratacao.ts`) e falha se algum não tiver guarda e não estiver na lista nominal de exceções.
  - A guarda precisa comparar os **valores efetivamente calculados pelo `SET`**, inclusive `CASE`, `COALESCE` e `GREATEST`. Por exemplo, `disputa = CASE … END` exige comparar o mesmo `CASE`.
  - Procurar só o texto `IS DISTINCT FROM` não basta. O teste estático é complemento; a prova é a idempotência por fotografia.
- **Teste de idempotência por fotografia (PG descartável):** para **cada estado estável**, o processamento normal roda duas vezes. A segunda execução só pode mudar as colunas do domínio do `SEM_EFEITO` (§3.3), inclusive as derivadas condicionais. Estados estáveis cobertos:
  - **créditos:**
    - `AGUARDANDO_PAGAMENTO` com `PENDING`;
    - `VENCIDO` com `OVERDUE`;
    - `CREDITADO` com `RECEIVED`/`CONFIRMED`;
    - `CREDITADO` com estorno parcial já tratado;
    - disputa `ABERTA` estável e disputa `FAVORAVEL`;
    - `ENCERRADO` com cobrança cancelada;
    - `REVISAO` com o mesmo motivo;
    - devolução `CONCLUIDO`;
    - **cobrança não canônica** processada por `processarExtra`;
    - **estorno total externo sem devolução local**, inclusive disputa `PERDIDA` já estabilizada;
  - **assinatura:** `TESTE` vinculada sem pagamento; `ATIVA`, `EM_ATRASO`, `CANCELADA_FIM_PERIODO` e `ENCERRADA` coerentes com o provedor; encerramento já `AUSENTE`; oferta já confirmada.
  - **Relógio avançado entre as duas execuções** (relógio do banco ou espera mínima), para que qualquer regravação de instante apareça na fotografia.
  - Para cada estado estável, um **caso de controle** aplica uma mudança real posterior e confirma que ela continua produzindo efeito.
- **Testes negativos mantidos:** mudança real de status, disputa, estorno, exposição, saldo, período ou situação continua aparecendo como efeito e **bloqueia** a liberação.

### 3.4 Contrato do hash (P2-3)

- **Serialização canônica:**
  - JSON UTF-8 com chaves ordenadas;
  - valores monetários em centavos como string de inteiro;
  - datas comerciais em `YYYY-MM-DD` ou ISO-8601 UTC com milissegundos;
  - listas ordenadas por (tabela, chave).
- **Conteúdo do hash:**
  - versão do formato;
  - id do caso;
  - **pré-condições:** valores atuais das colunas lidas de cada linha envolvida e o estado remoto relevante (status, `estornos[]`, datas da cobrança/assinatura);
  - efeitos comerciais com valores fixos;
  - efeitos operacionais por tipo.
- **`aplicar-caso`:**
  - recalcula a proposta dentro da transação, depois de travar as linhas;
  - só grava se o **payload canônico inteiro** for idêntico ao aprovado: pré-condições, efeitos comerciais com valores e efeitos operacionais com **tipo, tabela e vínculo** (ex.: notificação `PAGAMENTO_CONFIRMADO` do pedido X, auditoria da empresa Y). Os únicos valores variáveis são os **expressamente gerados na execução**: instantes `clock_timestamp()` e ids novos (`gen_random_uuid()`), listados na proposta. Se algo mudou entre o inventário (T1) e a aplicação (T2), sai com código 1 e pede novo inventário;
  - **dois relógios separados:**
    - o **relógio de avaliação** (agora, em T2) só decide condições como "período vigente". Se uma decisão mudar entre T1 e T2, o payload muda e a aplicação é recusada;
    - os **valores comerciais** (datas, período, `vence_em`) vêm da proposta aprovada e são gravados exatamente como aprovados, nunca recalculados de T2;
  - gera os metadados no instante real.
- **Créditos recriados** (D-B14-15): `vence_em` = data do pagamento no Asaas + validade do pedido.
  - A proposta mostra o efeito completo: lote, carteira (saldo creditado) e a notificação. Se o vencimento já passou, não há lote nem expiração: o caso vai para `REVISAO` (§11; retificado na rodada 5 do HB-3).
  - A notificação sai normalmente depois da liberação (D-B14-9) e vale também para o RESTORE.
- **Repetição depois de `COMMIT` indeterminado:** `conferir-caso` compara as linhas com os efeitos aprovados. As linhas com ids gerados são localizadas por **chave natural**:
  - **Na proposta, todo id gerado na aplicação é simbólico** (ex.: `$lote`, `$lancamento`, `$cobranca`), nunca um valor concreto. Vale tanto para uuid de `gen_random_uuid()` quanto para `bigint GENERATED ALWAYS AS IDENTITY` (`ia_credito_lancamentos.id`, 095:130).
  - **Localização natural de toda inserção**, resolvendo os símbolos em ordem:
    0. carteira `WALLE` criada por `abrirCarteira` (`ledger.ts:59`, `INSERT … ON CONFLICT DO NOTHING`) dentro de `creditar`: `ia_credito_carteiras` pela chave primária natural (`empresa_id`, `recurso`) (095:47);
    1. `$lote`: `ia_credito_lotes` pela chave única `ia_credito_lotes_origem_uk` = (`empresa_id`, `recurso`, `chave_origem = COMPRA:<pedido>`);
    2. `$lancamento`: `ia_credito_lancamentos` pela chave única `ia_credito_lancamentos_operacao_uk` = (`empresa_id`, `recurso`, `operacao`, `tipo`, `lote_id` = `$lote`), para o `CREDITO`. O crédito pago e já vencido na recuperação não gera lote, lançamento, `EXPIRACAO` nem notificação: vai para `REVISAO` (§11, decisão de Felipe; retificado na rodada 5 do HB-3);
    3. `$cobranca`: `ia_credito_cobrancas` vinculada na aplicação, pela chave única `ia_credito_cobrancas_pagamento_uk` = (`provedor`, `ambiente`, `conta`, `pagamento_id`);
    4. notificação por `dedupe = PAGAMENTO_CONFIRMADO:<pedido>`;
    5. auditoria pela origem `{tipo: RECUPERACAO_B14, execucao, caso}`, que a ferramenta grava em toda auditoria sua;
    6. atualizações de linhas preexistentes pela chave primária concreta, que já existe no inventário.
  - Uma inserção sem chave natural única **não pode** entrar numa proposta de `aplicar-caso`. A implementação lista as inserções possíveis por caminho, e um teste falha se aparecer uma sem localização.

  Resultados:
  - **APLICADO:** efeitos presentes.
  - **NAO_APLICADO:** pré-condições intactas, então pode reaplicar.
  - **DIVERGENTE:** pessoa.

### 3.5 Linha de base da JANELA (P2-4)

- **Formato versionado** (`formato`, `schema`). O schema vem de uma impressão digital das migrations presentes.
- **Prefixos admitidos (P2-6 da rev. 4).** A impressão digital é o conjunto de migrations aplicadas, lido pelos CONFERIR do B-5. Seguindo a ordem da promoção, cada migration é atômica:

| Prefixo | Migrations aplicadas além do production atual (até 088) |
| --- | --- |
| P0a | nenhuma (089 ausente) |
| P0b / P1 | 089 (a 089 pode já estar em production: P0b; ou ser aplicada no E3: P1 — mesma impressão digital) |
| P2 | + 092 |
| P3 | + 093 |
| P4 (= S1) | + 099 |
| P5 | + 090 (E6) |
| P6 | + 094 |
| P7 | + 095 |
| P8 | + 096 |
| P9 | + 097 |
| P10 (= S2 sem 091) | + 100 |
| P11 (= S2 com 091) | + 091 (D-OP-4) |

  - A comparação com a base é admitida entre **quaisquer dois prefixos da lista**, desde que o da conferência contenha o da base. Classes e indicadores são mapeados pela versão do formato.
  - Um item que só existe a partir de um prefixo novo (ex.: créditos, desde P7) é **"novo desde a base, sem comparação"** e precisa ser `RECONCILIADA` ou aceito.
  - **Estado fora da lista** (migration parcial, `COMMIT` indeterminado, ordem diferente): nenhum modo do B-14 além de `--fila` roda até a recuperação daquela migration pelo ENC do plano de promoção.
- **A base original é preservada; nunca é recriada.** Prefixo fora da lista, base ausente ou sha divergente → `BASELINE_INVALIDA` (código 2).
- **Identidade estável** = (tipo, id interno), sem o motivo.
- **Conteúdo comparável**, em evidência restrita (600): classe, estado, motivo, hash da proposta e indicadores (cobranças problemáticas da empresa, estorno/disputa/devolução, período local menos o calculado, créditos pagos sem lote). Os prazos vão como **instante absoluto do limite**, não como idade.
- **Agravamento:**
  - classe ou estado piores;
  - aumento de indicador;
  - **limite cruzado** entre o instante da base e o da conferência;
  - hash da proposta diferente;
  - item novo da mesma empresa.

  O simples passar do tempo **não** muda o item.

### 3.6 Cobertura (P2-5)

A cobertura tem duas partes, **separadas no relatório**.

**(a) Completude da enumeração.**
- **Chaves locais** lidas numa única transação `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` (um só snapshot para todas as consultas):
  - eventos com `recebido_em` em [`--desde`, `--ate`] e todos os `PENDENTE`/`FALHOU`;
  - todas as assinaturas com provedor;
  - **todas** as linhas de `ia_credito_cobrancas` (canônicas e não canônicas, por `pagamento_id`);
  - todos os pedidos de créditos com referência, inclusive `CRIACAO_EM_CURSO`/`CRIACAO_INCERTA` sem cobrança vinculada.
- **Listas remotas** (cobranças por assinatura; no RESTORE, também `GET /v3/payments` por data, D-B14-5):
  - paginação até `hasMore = false`;
  - **cardinalidade lida = `totalCount` em todas as páginas**;
  - nenhuma duplicata;
  - toda lista com mais de uma página é lida **duas vezes por completo**, com o mesmo conjunto de ids.

  Qualquer falha deixa a cobertura INCONCLUSIVA.

**(b) Consistência dos estados lidos.**
- Cada item remoto relevante (status, `estornos[]`, datas) é lido nas duas passadas. Um item que mudou entre elas é relido uma vez; se mudou de novo, fica INCONCLUSIVO.
- O resultado vale **no instante da leitura** de cada item. Uma mudança remota posterior é um fato novo, que o processamento normal trata depois.

**O que cada lado alcança:**
- **JANELA:** as chaves locais alcançam tudo o que pode afetar estado local, porque os créditos se ligam pela cobrança local ou pela referência e as assinaturas pelo id. A justificativa da rev. 3 ("créditos só pela referência") foi corrigida.
- **RESTORE:** as chaves locais podem ter sido apagadas. Por isso entram os filtros por data, com homologação positiva e negativa (§11). O que nenhum universo alcança é declarado como limitação no aceite.

### 3.6.1 Classes (restauradas da rev. 3; P2-4 da rev. 4)

Antes de classificar, aplicam-se **todas** as recusas comerciais do modo (no RESTORE, as da §4). Uma proposta com recusa nunca é `RECONCILIADA`.

| Classe | Critério |
| --- | --- |
| RECONCILIADA | assinatura: proposta `SEM_EFEITO` (domínio da §3.3), sem recusa, vínculo da cobrança à assinatura comprovado; créditos: **todas** as cobranças locais do pedido (canônica e não canônicas) com mesmo id, conta e ambiente, **e** coerência de status remoto, `estornos[]`, disputa, lote, lançamentos, carteira e devoluções |
| PROPOSTA | há efeito a gravar (JANELA: a ferramenta grava; RESTORE: vai para Felipe) |
| CORRELACIONADA_NAO_COMPROVADA | há chave local, mas o vínculo ou a coerência não estão comprovados |
| ORFA_CREDITOS / ORFA_ASSINATURA | só no RESTORE (referência ou `subscription` sem registro local) |
| INDETERMINADA | só no RESTORE (sem chave KidMais); **nunca** "fora do KidMais" só por falta de vínculo |

`SEM_EFEITO` (sem escrita proposta) e `RECONCILIADA` (reconciliação comprovada) são coisas distintas: a segunda exige também a coerência acima.

### 3.7 Fila do webhook (`--fila`, P2-6; contrato restaurado da rev. 2)

**Ordem obrigatória (D-B14-10):** primeiro a **leitura autorizada** (A-B14-L) da configuração real; só depois, se faltar algo, Felipe amplia no painel (A-B14-F).

`GET /v3/webhooks` paginado até `hasMore = false`, com cardinalidade = `totalCount`. Selecionadas as configurações cuja URL é a rota de production. **Recusa (código 2)** se:
- **zero** ou **mais de uma** configuração;
- `enabled ≠ true`;
- `interrupted ≠ false`;
- `sendType ≠ SEQUENTIALLY`;
- falta qualquer evento do **conjunto obrigatório**: `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`, `PAYMENT_OVERDUE`, `PAYMENT_DELETED`, `PAYMENT_RESTORED`, `PAYMENT_REFUNDED`, `PAYMENT_PARTIALLY_REFUNDED`, `PAYMENT_RECEIVED_IN_CASH_UNDONE`, `PAYMENT_CHARGEBACK_REQUESTED`, `PAYMENT_CHARGEBACK_DISPUTE`, `PAYMENT_AWAITING_CHARGEBACK_REVERSAL` (todos em `EVENTOS_SUPORTADOS`).

Listagem incompleta → código 3. Imprime só `enabled`, `interrupted`, `sendType` e os eventos faltantes (sem token, e-mail ou URL completa). **Nunca reativa nem altera.**

### 3.8 Alvo, credencial, TLS, artefato e equivalência

- **Execução:**
  - Shell do web de production;
  - guardas de serviço/ambiente;
  - banco exato confirmado por variável literal e por `current_database()`;
  - **TLS comprovado** (`pg_stat_ssl.ssl = true`);
  - `DATABASE_URL` do serviço por exceção explícita desta entrada (D-B14-1).

  A manutenção do Render não bloqueia o Shell.
- **Árvore mínima autossuficiente** (D-B14-13):
  - dependências transitivas de `lib/` e `SHA256SUMS`;
  - `pg` do `node_modules` do serviço com versão conferida;
  - mesmo runtime e contexto de módulos;
  - entregue por bloco no padrão B-4 e executada **fora do checkout implantado**.
- **Equivalência de regras:**
  - **JANELA:** exige o commit implantado = candidata `C` e `lib/` idêntica por hash. Web e ferramenta aplicam as mesmas regras.
  - **RESTORE:** o web em manutenção não processa nada, e as regras da árvore são as da candidata.
  - **Liberação com o código antigo:** §5.

**Matriz ramo × código × schema:**

| Prefixo (§3.5) | Código possível no web | Modos admitidos | Observação |
| --- | --- | --- | --- |
| P0a, P0b | `00d3019a` | `--fila`, `--janela --conferir` (só leitura, linha de base do E0); RESTORE (liberação pela D-B14-18) | E0 ou parada antes do E3 |
| P1, P2, P3, P4 (paradas no E3) | `00d3019a` | `--fila`; RESTORE (liberação pela D-B14-18) | o E3 roda com o código antigo; JANELA exige a candidata |
| P4 | `C` (depois do E5) | JANELA completa; RESTORE | |
| P5, P6, P7, P8, P9, P10, P11 (paradas no E6) | `C` | JANELA completa; RESTORE | créditos só a partir de P7 |
| P5…P11 | `00d3019a` | **nenhum além de `--fila`** | o §10 do plano de promoção impede o código antigo depois de 090/094 sem desfazê-las; o ENC trata antes |
| fora da lista | qualquer | só `--fila` | recuperar a migration pelo ENC antes |

Contenção: manutenção em todo RESTORE (§5).

Cada linha admitida é testada com o pacote entregue em PG descartável, **em cada prefixo da linha** (§11).

### 3.9 Proteções

- **Trava global:** de sessão e só entre execuções do B-14; sem ela, código 1. O cron de conferência fica fora (D-B14-4).
- **`antesDoCommit` por item:** trava, cancelamento e prazo. **SIGTERM:** o HTTP termina pelo limite de 10 s e o SQL pelo `statement_timeout`.
- **`COMMIT` indeterminado:**
  - JANELA: `--janela --conferir` com o mesmo `--desde`/`--ate`;
  - RESTORE: `--restore --conferir-caso --execucao`.
- **Prazo total:** 15 min, contando a dupla leitura. **Todo limite** — o prazo total (`LIMITE_EXECUCAO`) e os internos (500 eventos, créditos `truncado`, teto de páginas) — significa cobertura incompleta e dá **código 3**.
- **Backup obrigatório** em todo modo que grava (D-B14-2). No RESTORE é um export novo depois do restore (D-B14-12).
- **Evidências** em `/opt/render/project/src/data/b14/`; a linha de base e os casos em arquivos 600. O arquivo de casos (D-B14-8) é apagado no `LIMPEZA-B14` ou em 30 dias.

### 3.10 Resultado técnico × aceite operacional (P3)

Tabela única. Um código nunca se converte em outro; o aceite é um registro de Felipe à parte.

| Código | Significado técnico | JANELA | RESTORE | Estado de encerramento possível |
| --- | --- | --- | --- | --- |
| 0 | `CONCLUIDA`, enumeração e consistência completas, todos `RECONCILIADA` ou **preexistentes iguais à base** | sim | **nunca** | "reconciliação concluída" (só JANELA) |
| 2 | itens novos/agravados, `PROPOSTA`, `BASELINE_INVALIDA`, recusa da fila; RESTORE: término normal (`ASSISTIDO`) | sim | sim | "encerrada com exceções aceitas" (JANELA) ou "encerrada por aceite" (RESTORE), item a item |
| 3 | cobertura incompleta ou inconclusiva, inclusive `LIMITE_EXECUCAO` e limites internos | sim | sim | os mesmos do código 2, **com aceite explícito da limitação de cobertura** |
| 1 | recusa de alvo/TLS/artefato/equivalência, trava ocupada, SIGTERM, `COMMIT` indeterminado, hash divergente | sim | sim | nenhum: corrigir e repetir |

O stdout traz só ids internos opacos (D-B14-3).

### 3.11 Blocos de Shell

Padrão B-4/B-5:
- `ENTREGA-B14`: árvore, hashes, runtime e equivalência;
- `FILA-B14`, `CONFERIR-B14`, `RECUPERAR-B14`;
- `INVENTARIO-B14`, `APLICAR-CASO-B14`, `CONFERIR-CASO-B14`, `LIBERACAO-B14`;
- `LIMPEZA-B14`.

## 4. RESTORE — casos e decisões (D-B14-7, D-B14-17)

1. **`--restore --inventario`** gera um caso por:
   - empresa com efeito ou recusa;
   - pedido de créditos;
   - evento `PENDENTE`/`FALHOU`;
   - órfã/indeterminada.

   Cada caso traz a proposta completa (§3.3) e o hash (§3.4). As **recusas comerciais** ficam marcadas:
   - período local maior que o calculado;
   - queda de situação;
   - datas do instante atual;
   - oferta/Fundador ausente;
   - 089/097;
   - estorno/chargeback;
   - créditos com estorno/disputa/devolução.
2. **Felipe decide cada caso** (A-B14-O):
   - **aplicar a proposta** (`aplicar-caso`);
   - **outra correção** (fora da ferramenta, autorização própria);
   - **nenhuma ação** — que **só é admitida se o processamento normal também não mudaria nada** naquele caso (D-B14-17). Se a proposta normal tem efeito, "nenhuma ação" é recusada pela ferramenta na liberação.
3. **`aplicar-caso`** e **`conferir-caso`** seguem a §3.4.

## 5. Contenção e liberação no RESTORE (D-B14-16, D-B14-17, D-B14-18; P1-1, P1-2)

- **Contenção = manutenção do web** do restore até a liberação (A-B14-C).
- **Barreira e drenagem antes de restaurar ou inventariar (P1-1 da rev. 4).** São pré-condições verificáveis, e a barreira dura até a liberação:
  1. **barreira B-16 validada** (pré-condição do E0 no plano de promoção): consumidores internos pausados;
  2. **drenagem do que começou antes da manutenção**: callbacks `after` de webhooks já respondidos com 200 (`route.ts:20`), operações esperando HTTP e transações independentes. É feita por **reinício do web com a manutenção já ligada** (A-B14-C), que encerra o processo e todo trabalho em curso.
  3. **Prova em três partes separadas (P1 da rev. 5).** O reinício sozinho não é prova.
     - **(a) Término dos processos anteriores.** Antes do reinício, a ferramenta registra o instante `R` e a lista de instâncias do serviço, lida nos metadados do Render (somente leitura). Depois, exige:
       - o evento de reinício/deploy concluído nos metadados;
       - nenhuma instância anterior a `R` em execução (todas as instâncias com início ≥ `R`).

       Sem essa leitura, a drenagem não está provada.
     - **(b) Ausência de sessões e transações antigas.** O web não define `application_name` (`lib/db/postgres.ts:26`), então a identificação é pelo **instante de início da sessão**, não pelo nome. Em `pg_stat_activity` (`backend_type = client backend`, banco de production), nenhuma sessão pode ter `backend_start < R`, exceto:
       - a da própria ferramenta (`application_name = kidmais-recuperacao-b14`, que ela define);
       - as de serviços identificados por `application_name` próprio, como o cron de reconciliação (`kidmais-assinatura-reconciliar` e `kidmais-assinatura-reconciliar-marcador`, `assinatura-reconciliar.cjs`) e o cron do B-9 (`kidmais-renovacao-cron` e `kidmais-renovacao-cron-trava`, `assinatura-renovacao-cron.cjs`). O artefato antigo `7ce0916f` usa os mesmos nomes do reconciliador. Esses serviços estão suspensos ou fora do horário, conforme o passo 1.

       **Sessão anterior a `R` não identificada bloqueia o procedimento.**
     - **(c) Impedimento de novos trabalhos.** Depois do reinício:
       - a **barreira B-16 é revalidada** (as pausas dos consumidores internos sobrevivem ao reinício);
       - a manutenção continua ligada;
       - em amostras a cada 10 s por 2 min, nenhuma sessão posterior a `R` fora da ferramenta fica em `idle in transaction`, nem com `xact_start` há mais de 5 s.

       O health (`app/api/health/route.ts:17`) abre conexões legítimas e curtas: elas são admitidas por essa regra, não pela ausência de sessões.
  4. **Na candidata, o web passa a definir `application_name = kidmais-web`** (mudança pequena em `lib/db/postgres.ts`, prevista na §13). Isso torna a identificação direta quando o código no ar for a candidata. Com o código antigo, vale só a regra por `backend_start`.

  Um consumidor não contido ou não drenado **bloqueia** o procedimento.
  - Todas as entradas públicas ficam fechadas, inclusive webhook, Gestão, painel, compra, devolução e cadastro.
  - O webhook recebe 503 e o Asaas retém e reentrega.
  - A ferramenta roda pelo Shell.
- **Liberação** (`--restore --liberacao`, imediatamente antes de desligar a manutenção, sem nenhum `aplicar-caso` depois). Exige todos:
  1. todos os casos com decisão registrada;
  2. **sob as regras do código que vai ficar no ar**, **toda** chave KidMais em **`SEM_EFEITO`**: o processamento normal não mudaria nada. Um caso decidido como "nenhuma ação" que ainda tenha efeito **bloqueia a liberação**;
  3. nenhuma órfã/indeterminada sem decisão; limitações de cobertura aceitas explicitamente;
  4. `FILA-B14` com código 0. **Única exceção:** recusa só por `interrupted = true`, com **todas** as outras condições da §3.7 atendidas (configuração única, `enabled`, `SEQUENTIALLY`, eventos obrigatórios). Webhook ausente/duplicado, desabilitado, `sendType` errado ou evento faltando **bloqueiam** a liberação. Com a exceção, depois da reabertura são obrigatórios:
     - a **reativação efetiva** (A-B14-F);
     - uma **nova leitura** com `FILA-B14` código 0;
     - a **confirmação de entrega**: um evento novo registrado em `cobranca_eventos` depois da reabertura, ou, se não houver evento, Felipe confere os logs de webhooks do painel e registra.
  5. **Acompanhamento do tempo:** a manutenção longa pode pausar a fila (≈12h50 de falhas, com as ressalvas do B-11), e retenção acima de 14 dias perde eventos. O RESTORE registra o instante do início da contenção. Passados 14 dias, o inventário por estado continua valendo, mas a perda de eventos retidos entra como limitação aceita.
- **Regras do código que vai ficar no ar:**
  - **candidata `C`:** a própria árvore, idêntica por hash, faz a verificação;
  - **código antigo — exceção expressa (D-B14-18, reconfirmada com os fatos corrigidos).** A conferência é o cron `crn-dbbjbt0u01pc73e0a3m0`, artefato `7ce0916f` (`scripts/assinatura-reconciliar.cjs` sha `f1bb9320…`), disparado manualmente no Render (A-B14-C); só conferência, com `ROLLBACK`.
    - **A prova exige:** execução concluída; código 0; `divergente = false`; `incompleto = false`; gratuidade da Kidmais não violada (`kidmais.violada = false`). São esses os campos de `codigoDeSaida`, linhas 235–237 desse artefato.
    - **Correção da rev. 4:** esse artefato **não tem** `pendentesConhecidos` nem tolerância por idade (D-C4). Qualquer evento pendente já torna `divergente = true`.
    - **Pontos cegos, aceitos por escrito por Felipe:**
      - a agregação usa `mudou`, então `SEM_MUDANCA` não mostra oferta/Fundador, `AUSENTE` nem auditoria;
      - não há créditos — no ramo do código antigo a 095 não está aplicada, porque o §10 do plano de promoção impede o rollback depois do E6;
      - as regras do cron `7ce0916f` não são as do web `00d3019a`, e as diferenças não estão enumeradas.
    - **Evidência complementar:** a verificação da árvore da candidata.
    - O registro fica como **"exceção expressa"**, nunca como prova de `SEM_EFEITO` sob as regras do código no ar.
- **Eventos entre o inventário de liberação (Tf) e a reabertura:** o web está em manutenção, então nada é processado nesse intervalo. Os eventos retidos no Asaas chegam depois da reabertura.
  - Os que correspondem a estados já lidos em Tf dão `SEM_EFEITO`, porque o processamento é idempotente e por estado.
  - Os que trazem mudança remota posterior a Tf são **fatos novos**, tratados pelo processamento normal.

  Se houver qualquer `aplicar-caso` ou correção depois de Tf, a liberação é refeita.
- **Depois da reabertura:**
  - com a candidata, `--janela --conferir` com `--desde` = Tf, como prova de que nada ficou pendente;
  - com o código antigo, a próxima conferência do cron antigo.

## 6. Quando roda (encaixe no plano de promoção)

| Momento | Passos | Autorização |
| --- | --- | --- |
| E0 | `ENTREGA-B14` → `FILA-B14` (leitura autorizada; se faltar evento, Felipe amplia) → `CONFERIR-B14` (linha de base, S0) | A-B14-L (+ A-B14-F) |
| Depois da reabertura (candidata no ar; ENC passo 5, E7) | `RECUPERAR-B14 --janela` → `FILA-B14` → `CONFERIR-B14` | A-B14-R + A-B14-L |
| Fila pausada | Felipe corrige → reativa (A-B14-F) → `RECUPERAR-B14` + `CONFERIR-B14` | A-B14-F, A-B14-R |
| Restore, rollback com dados ou código antigo (ENC passo 6) | manutenção → restaurar → export novo → VSC → `INVENTARIO-B14` → decisões → `APLICAR-CASO-B14` + `CONFERIR-CASO-B14` → `LIBERACAO-B14` (e, com código antigo, a conferência do cron antigo) → desligar a manutenção → conferência pós-reabertura | A-B14-C, A-B14-L, A-B14-O por caso |

## 7. Encerramento (D-B14-11)

Os estados de encerramento seguem a tabela da §3.10:
- **"reconciliação concluída"** — só JANELA, código 0;
- **"encerrada com exceções aceitas"** — JANELA, códigos 2/3 com aceite item a item e da limitação de cobertura;
- **"encerrada por aceite"** — RESTORE, liberação da §5 cumprida.

O ENC do plano de promoção precisa receber os três estados na **próxima rodada**.

## 8. C5 — compatibilidade antes do rollback

O rollback de código com dados novos só entra no RESTORE depois da prova de compatibilidade do §10 do plano de promoção. O B-14 não a substitui.

## 9. Fora do escopo

- escrever no Asaas;
- recriar contratações automaticamente;
- mudar o cron de production;
- webhooks não-Asaas;
- bloqueio persistente por caso (D-B14-17 o dispensa);
- trava por env (substituída pela D-B14-16).

## 10. Autorizações (propostas para as DECISOES do plano de promoção)

| ID | Alvo | Permite | Efeitos |
| --- | --- | --- | --- |
| A-B14-L | banco (DML revertido / READ ONLY) + Asaas (GET) + disco | `ENTREGA`, `FILA`, `CONFERIR`, `INVENTARIO`, `CONFERIR-CASO`, `LIBERACAO` | travas de linha por instantes no conferir; evidências e casos (600); cota e logs do provedor |
| A-B14-R | banco (escrita por item) + Asaas (GET) + disco | `RECUPERAR` (JANELA, regras da candidata) | grava `cobranca_eventos`, `empresa_assinaturas`, `auditoria`, `assinatura_contratacoes`/`assinatura_fundadores`, `assinatura_encerramentos` (`AUSENTE`) e, com a 095, `ia_credito_pedidos`, `_cobrancas`, `_lotes`, `_lancamentos`, `_carteiras`, `_devolucoes`, `_notificacoes`; gatilhos; notificações enviadas depois pelo web (D-B14-9); nada no Asaas |
| A-B14-O | um caso (id opaco + hash da proposta) | `APLICAR-CASO` ou outra correção nomeada | exatamente os efeitos da proposta (§3.3), inclusive notificação de créditos |
| A-B14-C | Render | manter/desligar a manutenção no RESTORE; **reiniciar o web com a manutenção ligada** (drenagem, §5); suspender/retomar os crons cuja execução coincidiria; disparar manualmente o cron de conferência antigo (D-B14-18); ler os metadados de instâncias e eventos | site fora do ar durante a contenção; o reinício encerra todo trabalho em curso no web |
| A-B14-F | Asaas (escrita), por Felipe | reativar a fila; ampliar os eventos do webhook depois da leitura autorizada | eventos retidos voltam a ser enviados |

## 11. Validação antes de E0

1. **Testes sem banco** (CI):
   - preservação do cron;
   - lista fechada e espião;
   - modos e argumentos;
   - resultado estruturado;
   - **serialização canônica e hash** (pré-condições, comerciais fixos, operacionais por tipo);
   - classes com recusas antes;
   - linha de base (formato/schema S0–S2, mapeamento, preservação, limite cruzado × passar do tempo, `BASELINE_INVALIDA`);
   - completude × consistência (cardinalidade ≠ `totalCount`, `hasMore` incoerente, duplicata, conjuntos diferentes, item que muda entre passadas);
   - fila (zero, duas, `enabled`, `interrupted`, `sendType`, cada evento obrigatório faltando, listagem incompleta);
   - códigos pela tabela única;
   - sanitização.
2. **PG descartável** (autorização própria), em **cada combinação da matriz §3.8**, com fotografia antes/depois e conjunto exato de alterações por caso. Contraexemplos das três revisões, incluindo:
   - decisão de encerramento/devolução perdida no restore;
   - estorno de crédito > 90 dias sem evento;
   - crédito com estorno parcial e status pago;
   - período local maior;
   - oferta/Fundador perdido;
   - **"nenhuma ação" com efeito normal bloqueando a liberação**;
   - **inventário em T1 e aplicação em T2 com mudança de estado** (hash divergente → 1);
   - **mesma proposta em T1/T2 sem mudança** (aplica com os valores aprovados, não com os de agora);
   - **`COMMIT` indeterminado → `conferir-caso` APLICADO/NAO_APLICADO/DIVERGENTE**;
   - **crédito pago e já vencido na recuperação** → `REVISAO` (`CREDITO_VENCIDO_NA_RECUPERACAO`), **sem** lote, carteira, expiração nem notificação; só a pessoa decide (P1-1, decisão de Felipe; retificado em 28/10/2026 a partir da revisão do HB-3 r3 — o texto anterior previa recriar o lote vencido);
   - **cobrança não canônica e pedido `CRIACAO_INCERTA` sem vínculo**;
   - **linha de base S0 comparada em S2**;
   - **liberação com `aplicar-caso` depois de Tf recusada**;
   - **webhook respondido antes da manutenção cujo `after` começa depois**: a drenagem por reinício precisa encerrá-lo antes do restore/inventário;
   - **crédito correto em que só `conferida_em` muda** (libera) × **crédito com saldo/estorno incorreto** (bloqueia);
   - **relatório real do `7ce0916f`** (fixture com o formato desse artefato): prova aceita só com os cinco campos da §5;
   - **mudança só de efeito operacional** (outra notificação ou auditoria) entre T1 e T2 → código 1;
   - **cada prefixo intermediário** P0a…P11, nas combinações de código da matriz §3.8, e um estado fora da lista (só `--fila` roda);
   - **assinatura correta** convergindo para `SEM_EFEITO` com o gatilho da 074a (`versao`/`atualizado_em`) e gatilhos verificados por comportamento;
   - **crédito correto** convergindo para `SEM_EFEITO` com o gatilho da 095 (`conferida_em` + `atualizada_em` da cobrança) e crédito com status/estorno/saldo divergente bloqueando;
   - **idempotência por fotografia em cada estado estável da §3.3.1** (inclusive `AGUARDANDO_PAGAMENTO`/`PENDING` e `VENCIDO`/`OVERDUE`) e o **teste estático** dos `UPDATE` sem guarda;
   - **`COMMIT` sem resposta com crédito `WALLE` e carteira nova**: `conferir-caso` localiza também a carteira pela chave (`empresa_id`, `recurso`);
   - **`COMMIT` sem resposta com crédito novo**: `conferir-caso` localiza `$lote`, `$lancamento` (`CREDITO`), `$cobranca`, notificação e auditoria por chave natural (o vencido não cria lote: vai para `REVISAO`, retificado em 28/10/2026);
   - **drenagem**: sessão anterior a `R` não identificada bloqueia; sessão do health posterior a `R` é admitida; `idle in transaction` posterior a `R` bloqueia. O comportamento real do reinício é provado na homologação em staging (item 5), não só por simulação.
   - **fila recusada por motivo diferente de `interrupted`** bloqueando a liberação; `interrupted` liberando só com reativação, nova leitura e confirmação de entrega.
3. **Mutantes avaliados pela fotografia:**
   - escrita proibida mantendo código 2;
   - escrita no inventário, na proposta, no `conferir-caso` ou na liberação;
   - `COMMIT` no `--conferir`;
   - `aplicar-caso` sem conferir pré-condições ou com valor comercial recalculado de agora;
   - "nenhuma ação" aceita com efeito;
   - linha de base recriada;
   - igualdade de idade como critério;
   - lista instável aceita;
   - RESTORE com 0;
   - código 3 virando 2;
   - **`UPDATE` sem a guarda `IS DISTINCT FROM` reintroduzido** num caminho realmente redundante, como `AGUARDAR` (`pagamento.ts:244`): o teste de idempotência e o teste estático precisam reprovar.
4. **Blocos em PTY real** (msys64 `script.exe`); pacote entregue rodando fora do checkout em cada combinação.
5. **Homologação em staging/sandbox** (autorização própria):
   - filtros de data com casos positivos e negativos;
   - evento `PENDENTE`;
   - cobrança sem registro local;
   - liberação com manutenção ligada;
   - **reinício do web de staging com a manutenção ligada e a prova de drenagem em três partes** (metadados de instância, `pg_stat_activity` por `backend_start`, amostras depois do reinício);
   - conferência do cron antigo como prova (D-B14-18).
6. Revisão do Astra → merge em staging (A0) → deploy de staging → "B-14 disponível" na E0.

## 12. Decisões

| ID | Decisão | Estado |
| --- | --- | --- |
| D-B14-1 | Shell do web + `DATABASE_URL` do serviço por exceção desta entrada, alvo exato e TLS comprovado | decidido 27/10 |
| D-B14-2 | backup obrigatório e validado em todo modo que grava | decidido 27/10 |
| D-B14-3 | stdout só com ids internos opacos | decidido 27/10 |
| D-B14-4 | trava só entre execuções do B-14; cron de conferência fora | decidido 27/10 |
| D-B14-5 | inventário na v1 | obrigatório |
| D-B14-6 | restore assistido | decidido 27/10 |
| D-B14-7 | divergência depois de restore: pessoa decide; nenhuma gravação automática no RESTORE | decidido 27/10 |
| D-B14-8 | órfãs em arquivo restrito (600, 30 dias ou encerramento) | decidido 27/10 |
| D-B14-9 | notificações de créditos saem normalmente (JANELA e RESTORE) | decidido 27/10 |
| D-B14-10 | ampliar eventos do webhook só depois de leitura autorizada da configuração real | decidido 27/10 |
| D-B14-11 | três estados de encerramento; atualizar o ENC | decidido 27/10 |
| D-B14-12 | export novo depois do restore | decidido 27/10 |
| D-B14-13 | árvore mínima autossuficiente | decidido 27/10 |
| D-B14-14 | trava por env | **substituída pela D-B14-16** |
| D-B14-15 | validade dos créditos recriados pela data do pagamento no Asaas | decidido 27/10 |
| D-B14-16 | contenção do RESTORE = manutenção total do web até a liberação | **decidido por Felipe em 27/10** |
| D-B14-17 | só libera quando, sob as regras do código que fica no ar, tudo está `SEM_EFEITO` (domínio exato da §3.3); "nenhuma ação" só com efeito normal nulo | **decidido por Felipe em 27/10** |
| D-B14-18 | com o código antigo, a conferência do cron `7ce0916f` (concluída, código 0, `divergente`/`incompleto` falsos, gratuidade válida) vale como **exceção expressa**, com os pontos cegos aceitos por escrito; não é prova de `SEM_EFEITO` | **reconfirmado por Felipe em 27/10, com os fatos corrigidos** |

## 13. Arquivos previstos (implementação, depois da revisão)

- `scripts/recuperacao-pagamentos-producao.cjs` + `.test.cjs`;
- `scripts/assinatura-reconciliar.cjs`: opções de `executarCiclo` + teste de preservação;
- `lib/assinatura/sincronizacao.ts` e `lib/creditos/pagamento.ts`: modo proposta, gravação com valores aprovados e pré-condições, resultado estruturado; `creditar` com `baseValidade`;
- `lib/assinatura/asaas.ts`: `listarCobrancas` (filtros, cardinalidade, dupla leitura) e `listarWebhooks`;
- `lib/db/postgres.ts`: `application_name = kidmais-web` (§5), com teste;
- guarda `IS DISTINCT FROM` nos `UPDATE` do processamento compartilhado (`pagamento.ts`, `ledger.ts`, `sincronizacao.ts`, `ofertas.ts`, `devolucao-registro.ts`), com o teste estático sobre esses cinco e `reconciliacao-contratacao.ts` e os testes de idempotência da §3.3.1;
- módulo de serialização canônica/hash e de linha de base versionada;
- empacotador da árvore + `scripts/bloco-shell-recuperacao-pagamentos-producao.cjs` + `.test.cjs`;
- `lib/assinatura/recuperacao-pagamentos.postgres.test.ts`;
- `.github/workflows/ci.yml`;
- `docs/RECUPERACAO_PAGAMENTOS_B14.md`.

Nenhuma migration e nenhuma mudança nas rotas do web (a contenção é a manutenção).

## 14. Histórico

- **Rev. 1 — REPROVADA (27/10):** 6 P1, 5 P2.
- **Rev. 2 — REPROVADA (27/10):** 3 P1, 4 P2, 1 P3.
- **Rev. 3 — REPROVADA (27/10):** 2 P1, 4 P2, 1 P3. Estado dos anteriores segundo o Astra:
  - da rev. 2: RECONCILIADA, mutantes e conferir no RESTORE fechados; os demais parciais;
  - da rev. 1: P1-4, P1-5, P2-7, P2-9 e P2-10 fechados; os demais parciais.

| Achado da rev. 3 | Tratamento na rev. 4 |
| --- | --- |
| P1 — as quatro funções não contêm todas as entradas (operação/painel de créditos, `iniciar`/`cancelarAssinatura`, compra, devoluções) | contenção do RESTORE pela **manutenção total** (D-B14-16): fecha todas as entradas sem depender de inventário de rotas; a lista fica registrada na §2 (§5) |
| P1 — "todos decididos" não basta: "nenhuma ação" seria desfeita pelo processamento normal; intervalo entre inventário e liberação; prova final com código antigo | liberação exige `SEM_EFEITO` sob as regras do código que fica no ar (D-B14-17); "nenhuma ação" só com efeito nulo; manutenção até a liberação e liberação refeita se algo muda depois de Tf; com o código antigo, conferência do cron antigo + aceite (D-B14-18) (§5) |
| P2 — hash sem contrato determinístico | serialização canônica; pré-condições; efeitos por linha; valores comerciais fixos aplicados como aprovados; metadados operacionais por tipo; T1/T2; `conferir-caso` APLICADO/NAO_APLICADO/DIVERGENTE (§3.3, §3.4) |
| P2 — linha de base invalidada pela promoção; idade instável | formato versionado, matriz S0/S1/S2 explícita, mapeamento, base preservada; prazos absolutos e limite cruzado (§3.5, §3.8) |
| P2 — mesmos ids não provam cobertura; créditos não só por referência | completude da enumeração (snapshot local, cardinalidade = `totalCount`, dupla leitura) separada da consistência dos estados (releitura, instante da leitura); todas as `ia_credito_cobrancas` e pedidos `CRIACAO_INCERTA` (§3.6) |
| P2 — contrato do `--fila` removido | restaurado (§3.7), com leitura autorizada antes da ampliação |
| P3 — códigos e encerramento divergentes | tabela única resultado técnico × aceite; 3 nunca vira 2 (§3.10) |

- **Rev. 4 — REPROVADA (27/10):** 2 P1, 5 P2, 2 P3. Estado dos anteriores segundo o Astra:
  - da rev. 3: cobertura, contrato do `--fila` e códigos × aceite fechados; os demais parciais;
  - da rev. 2: automáticos do RESTORE, corte T, paginação, mutantes e conferir no RESTORE fechados; RECONCILIADA **reaberto**;
  - da rev. 1: P1-1, P1-3, P1-4, P1-5, P2-7, P2-9 e P2-10 fechados.

| Achado da rev. 4 | Tratamento na rev. 5 |
| --- | --- |
| P1 — manutenção não comprova a drenagem do trabalho iniciado antes (`after`, HTTP, transações independentes) | barreira B-16 validada e drenagem por reinício do web com a manutenção ligada, provada por `pg_stat_activity`; consumidor não drenado bloqueia (§5) |
| P1 — prova do `7ce0916f` citava campo inexistente (`pendentesConhecidos`) e D-C4 | contrato ligado ao artefato real (execução concluída, código 0, `divergente`/`incompleto` falsos, gratuidade válida); pontos cegos listados; D-B14-18 reconfirmada por Felipe como exceção expressa (§5, §12) |
| P2 — `SEM_EFEITO` impedia convergência (`conferida_em`) | domínio exato por tabela/coluna, gatilhos verificados, testes de crédito correto × incorreto (§3.3) |
| P2 — contrato de RECONCILIADA removido | tabela de classes restaurada (§3.6.1) |
| P2 — aplicação sem igualdade do contrato inteiro; relógio; localizar linhas geradas | payload canônico inteiro, só valores gerados na execução variáveis; relógio de avaliação × valores aprovados; chaves naturais no `conferir-caso` (§3.4) |
| P2 — S0/S1/S2 não cobrem prefixos de parada | prefixos P0a…P11 enumerados; estado fora da lista só admite `--fila` até a recuperação da migration (§3.5) |
| P2 — "reativação planejada" dispensava recusas da fila | exceção só para `interrupted`; reativação efetiva, nova leitura e confirmação de entrega; acompanhamento de 12h50/14 dias (§5) |
| P3 — snapshot único | `REPEATABLE READ READ ONLY` (§3.6) |
| P3 — `LIMITE_EXECUCAO` × código 3 | todo limite = código 3 (§3.9, §3.10) |

- **Rev. 5 — REPROVADA (27/10):** 1 P1, 2 P2, 1 P3. Estado da rev. 4 segundo o Astra:
  - fechados: prova do `7ce0916f`, RECONCILIADA, fila na liberação, snapshot e limites;
  - parciais: drenagem, `SEM_EFEITO`, linhas geradas e prefixos.

  O Astra registrou que não há escolha comercial nova para Felipe.

| Achado da rev. 5 | Tratamento na rev. 6 |
| --- | --- |
| P1 — prova de drenagem sem identificação de processos e sessões (`application_name` inexistente; health legítimo) | prova em três partes: término das instâncias anteriores por metadados do Render; nenhuma sessão com `backend_start` anterior a `R` além das identificadas; amostras depois do reinício admitindo health curto e recusando `idle in transaction`; B-16 revalidada; `application_name` na candidata; reinício incluído na A-B14-C (§5, §10) |
| P2 — `SEM_EFEITO` impossível para assinatura correta (gatilho da 074a: `versao`, `atualizado_em`) | colunas derivadas toleradas só quando o UPDATE mudou apenas observação; gatilhos verificados por comportamento; teste de assinatura correta (§3.3) |
| P2 — `conferir-caso` sem chave para lançamentos (identity) e cobranças vinculadas | ids simbólicos na proposta; localização natural de toda inserção (`$lote`, `$lancamento` pela `ia_credito_lancamentos_operacao_uk`, `$cobranca` pela `ia_credito_cobrancas_pagamento_uk`); inserção sem chave natural fora do `aplicar-caso` (§3.4) |
| P3 — matriz desatualizada em relação aos prefixos | matriz por prefixo × código × modos (§3.8) |

- **Rev. 6 — REPROVADA (27/10):** 1 P2. O Astra deu como fechados no desenho a drenagem, as linhas geradas e a matriz por prefixos. Sobre a identificação depois de R: sessões curtas posteriores a R sem identificação individual são aceitáveis só porque a prova também depende da B-16 e do término dos processos anteriores; a homologação continua obrigatória.

| Achado da rev. 6 | Tratamento na rev. 7 |
| --- | --- |
| P2 — `SEM_EFEITO` de crédito correto impossível: o gatilho da 095 (linha 439) renova `ia_credito_cobrancas.atualizada_em` em todo UPDATE | `atualizada_em` tolerada só quando o UPDATE alterou exclusivamente `conferida_em`; testes de crédito correto e divergente ajustados (§3.3, §11) |
| Observação — carteira `WALLE` criada por `abrirCarteira` dentro de `creditar` | entra no inventário de inserções, localizada pela chave primária (`empresa_id`, `recurso`) (§3.4, §11) |

- **Rev. 7 — REPROVADA (27/10):** 1 P2. Crédito pago correto e carteira WALLE fechados. O P2: o `UPDATE` redundante de `situacao_provedor` (`pagamento.ts:244`, `:248` e ramos de estorno/disputa) renova `atualizada_em` pelo gatilho da 095 sem mudar `conferida_em`, então `AGUARDANDO_PAGAMENTO` e `VENCIDO` estáveis nunca convergiam.

| Achado da rev. 7 | Tratamento na rev. 8 |
| --- | --- |
| P2 — `UPDATE` redundante de status impede `SEM_EFEITO` | gravação só com mudança (`IS DISTINCT FROM`) em todo `UPDATE` do processamento compartilhado, com exceções nominais; teste estático contra `UPDATE` sem guarda; idempotência por fotografia em cada estado estável; testes negativos mantidos (§3.3.1, §11) |

- **Rev. 8 — APROVADA COM RESSALVAS (27/10)** para liberar a implementação local. Sem P1 ou P2 restante; todos os achados das rev. 1–7 fechados no desenho, com a execução das provas ainda pendente. A drenagem continua dependendo da homologação.

| P3 da rev. 8 | Incorporação na rev. 8.1 |
| --- | --- |
| Matriz de estados estáveis incompleta (TESTE vinculada, cobrança não canônica, estorno total externo/disputa PERDIDA) | estados acrescentados; relógio avançado entre execuções; caso de controle com mudança real (§3.3.1) |
| Cinco módulos ≠ toda a alcançabilidade (`reconciliacao-contratacao.ts:363`) | sexto módulo no inventário estático, exclusão funcional explicada; guarda comparando os valores calculados pelo `SET`; fotografia como prova (§3.3.1) |
| Impacto operacional da supressão (fila do painel, idade de pendências) | documentado e testado: posição e idade param de se renovar sem mudança real; cursores explícitos preservados (§3.3.1) |
| Observação — redação das exceções; mutante | `cobranca_eventos` separado do domínio do `SEM_EFEITO`; mutante num caminho realmente redundante (`AGUARDAR`) |
