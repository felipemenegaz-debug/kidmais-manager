# B-14 — andamento da implementação local (27/10/2026)

LOCAL, sem commit. Plano: `docs/PLANO_RECUPERACAO_PAGAMENTOS_B14_20261027.md` (rev. 8.1, sha `c076f04b…`, aprovado com ressalvas pelo Astra para a implementação local). Clone `kidmais-manager-recuperacao-pagamentos-b14-20261027`, branch `codex/recuperacao-pagamentos-b14-20261027`, base staging `eb1af426`.

## Incremento 1 — bases sem banco (feito)

| Parte do plano | Arquivos | Testes (sem banco) |
| --- | --- | --- |
| §3.3.1 gravação só com mudança | `lib/creditos/pagamento.ts` (guarda `IS DISTINCT FROM` em todos os `UPDATE`; `mudarEstado` não regrava `REVISAO` com o mesmo motivo), `lib/assinatura/sincronizacao.ts` (guarda no `UPDATE` do ramo com mudança, comparando os valores calculados; sem diferença real cai no ramo de observação, sem auditoria repetida), etiquetas `// B14:` em `ledger.ts`, `ofertas.ts`, `devolucao-registro.ts`, `reconciliacao-contratacao.ts` | `lib/assinatura/gravacao-so-com-mudanca.test.ts` (teste estático dos seis módulos; já pegou o `UPDATE` de `sincronizarEmpresa`, que só era protegido por `alvo.mudou` no JavaScript); dublês de `webhook-asaas.test.ts` e `ofertas.test.ts` passam a imitar a guarda (`rowCount`) |
| §5 `application_name` | `lib/db/postgres.ts` (`kidmais-web`, `opcoesDaConexaoWeb`) | `lib/http/origem-cliente.test.ts` |
| §3.1 provedor somente leitura | `lib/assinatura/recuperacao-provedor.ts` (lista fechada, objeto congelado) | `lib/assinatura/recuperacao-provedor.test.ts` |
| §3.6 a, §3.7 listagens | `lib/assinatura/asaas.ts` (`listarCobrancas` por data e `listarWebhooks`, com `totalCount` estável, cardinalidade e ids únicos; o `listar` antigo não mudou) | `lib/assinatura/asaas.test.ts` (+4) |
| §3.4 serialização canônica e hash | `lib/assinatura/recuperacao-hash.ts` | `lib/assinatura/recuperacao-hash.test.ts` |
| §3.1 opções do ciclo | `scripts/assinatura-reconciliar.cjs` (`provedorEfetivo`, `antesDoCommit`, `ParadaCiclo`, `COMMIT_INDETERMINADO`) | `scripts/assinatura-reconciliar-preservacao.test.cjs` + referência `…preservacao.referencia.json`, capturada executando o mesmo cenário contra `eb1af426` (cron idêntico sem as opções); no CI |

## Incremento 2 — proposta, aplicação e validade (feito)

**Desenho adotado para o resultado estruturado e o modo proposta (§3.3, §3.4).** Em vez de duplicar a lógica de cada serviço num modo "proposta", o caso roda o **próprio processamento normal** dentro de um `SAVEPOINT`, fotografa as linhas de cobrança da empresa antes e depois e desfaz.

- **Proposta:** pré-condições (hash da fotografia local + todas as leituras do provedor, gravadas por um embrulho do provedor somente leitura) + efeitos por linha (diferença das fotografias). Assim a proposta inclui **todos** os efeitos, também os de gatilho (`versao`, `atualizado_em`) e as linhas criadas, sem reimplementar regras.
- **Aplicação:** refaz o mesmo caminho em T2, **regrava os valores comerciais do instante aprovados** (`em_atraso_desde`, `cancelada_em`, `encerrada_em`; nunca recalculados de agora) e só mantém as escritas se o hash for idêntico ao aprovado. Senão desfaz e devolve `DIVERGENTE`.

| Parte | Arquivos | Testes (sem banco) |
| --- | --- | --- |
| Efeitos e `SEM_EFEITO` | `lib/assinatura/recuperacao-efeitos.ts`: chaves naturais por tabela, símbolos para ids gerados (inclusive referências, ex.: `lançamento.lote_id`), marcadores `$gerado` (instante, id, contador), domínio exato do `SEM_EFEITO` com derivadas condicionais, valores do instante | `recuperacao-efeitos.test.ts` (8): assinatura e crédito corretos → `SEM_EFEITO`; derivada sem observação não tolerada; crédito novo com símbolos; mesmo hash em T1/T2 com ids, instantes e contadores diferentes |
| Fotografia | `lib/assinatura/recuperacao-fotografia.ts`: `to_jsonb` das tabelas da lista fechada filtradas pela empresa (tabela ausente fica de fora); `regravarDoInstante` (lista fechada de colunas, só com mudança) | **sem teste ainda** — o SQL precisa de PostgreSQL descartável (autorização pendente) |
| Caso | `lib/assinatura/recuperacao-caso.ts`: `proporCaso`, `aplicarCaso`, `gravarLeituras` | `recuperacao-caso.test.ts` (6) com banco simulado: nada fica gravado na proposta; T2 com outro instante/id aplica com o mesmo hash e a data aprovada; mudança remota ou local → `DIVERGENTE` desfeito; proposta adulterada ou de outro caso recusada antes de qualquer SQL |
| D-B14-15 | `lib/creditos/pagamento.ts`: `ContextoProvedor.baseValidade = 'PAGAMENTO'`, `baseDaValidade` (data mais antiga informada pelo Asaas, meio-dia de Brasília; sem data → `REVISAO SEM_DATA_PAGAMENTO`) | `lib/creditos/base-validade.test.ts` (3) |
| Origem da auditoria | `lib/assinatura/sincronizacao-auditoria.ts`: tipo `RECUPERACAO_B14` e `caso` em `dados_depois` (`requestId` = execução) | coberto pelos testes existentes (cron e web não usam) |

**Desvio a registrar na próxima revisão:** a §3.2 do plano diz `--restore --inventario` em `REPEATABLE READ READ ONLY`. A enumeração das chaves continua assim, mas as **propostas** precisam rodar o processamento normal, que trava linhas (`FOR UPDATE`) e escreve. Elas rodam em transação de escrita **desfeita** (`SAVEPOINT … ROLLBACK TO`), como o `--conferir` (DML revertido, já previsto na A-B14-L). No RESTORE o web está em manutenção, então as travas de linha não concorrem com ninguém.

## PostgreSQL descartável (autorizado por Felipe em 27/10/2026; só local)

Cluster `kidmais_descartavel` (PostgreSQL 18, 127.0.0.1:55498) criado pela ferramenta do repositório (`scripts/cluster-descartavel-postgres.cjs`), usado pelo runner oficial (`scripts/regressao-v1-postgres.cjs`, modelo 097) e **parado e removido** ao fim. Nunca `kidmais_manager`, staging ou production.

Suíte `lib/assinatura/recuperacao-pagamentos.postgres.test.ts` (declarada em `scripts/regressao-v1-selecao.cjs`), **5/5 PASS** em cinco rodadas seguidas:
1. fotografia real das tabelas da lista fechada;
2. idempotência por fotografia — assinatura ATIVA e CANCELADA_FIM_PERIODO estáveis, com o gatilho real da 074a, e mudança real no provedor ainda como efeito;
3. idempotência — créditos AGUARDANDO_PAGAMENTO/PENDING, VENCIDO/OVERDUE e CREDITADO/RECEIVED estáveis, com o gatilho real da 095, e estorno parcial remoto como efeito;
4. caso real — proposta sem gravação; aplicação em T2 com o mesmo hash e a data comercial aprovada; repetição → DIVERGENTE;
5. crédito recriado pelo caso com a validade pela data do pagamento.

**Defeitos que o banco real encontrou e foram corrigidos:**
- `fotografar` mandava dois parâmetros para filtros que só usam `$1` (o PostgreSQL recusa) → parâmetros por filtro.
- **Hash instável em T1 × T2 (≈ 1 em 4 aplicações):** com chave natural repetida (duas auditorias da mesma ação), a diferença pareava linhas pela posição na fotografia, que depende do `id` aleatório. Corrigido: linhas existentes pareiam pela identidade (`id`); novas são ordenadas pelo conteúdo sem colunas geradas. Prova na cópia isolada: com o pareamento antigo, **3 de 12** aplicações do caso real divergiram; com o novo, **0 de 12**. Teste unitário novo em `recuperacao-efeitos.test.ts`.
- **A fotografia final não enxergava uma regravação redundante** cuja coluna derivada a marca de observação já renova (`atualizada_em`). O mutante da guarda em `AGUARDAR` (`pagamento.ts`) **sobreviveu** à primeira versão do teste. A idempotência passou a contar as escritas da 2ª execução por diferença de `pg_stat_xact_user_tables` dentro da transação: só o `UPDATE` de observação esperado (1 em `empresa_assinaturas` ou 1 em `ia_credito_cobrancas`). Com isso o mutante **morre** (2 `UPDATE` em vez de 1); o teste estático também o pega.
- `aplicarCaso` passou a devolver a proposta recalculada, para mostrar o que divergiu.

Cópia isolada do mutante: `D:\glass\KidMais Manager\ambientes-locais\b14-mutante-aguardar` (a remoção automática foi barrada pela trava de segurança; apagar manualmente).

## Incremento 3 — caso ligado aos serviços, classes e linha de base (feito)

| Parte do plano | Arquivos | Testes |
| --- | --- | --- |
| §3.1, §3.4 ligação aos serviços | `lib/assinatura/recuperacao-casos.ts`: `depsDoCaso` (EMPRESA → `sincronizarEmpresa`, EVENTO → `processarEvento`, PEDIDO → `processarPedido`), sempre com `provedorSomenteLeitura`; no RESTORE os créditos levam `baseValidade: 'PAGAMENTO'`, também pelo caminho do evento (`ContextoCreditos.baseValidade` opcional em `sincronizacao.ts`); auditoria com origem `RECUPERACAO_B14` (`requestId` = execução, `caso` = identidade estável) — `processarEvento` ganhou `origem?` opcional (web e cron continuam `WEBHOOK`); `proporCasoReal` devolve a falha do serviço como código sanitizado (`codigoErro`), com o SAVEPOINT já desfeito; `aplicarCasoReal` | `recuperacao-casos.test.ts` (3, sem banco); 2 testes novos na suíte PG |
| §3.6.1, §4 recusas e classes | `lib/assinatura/recuperacao-classes.ts`: recusas ANTES da classe. JANELA: só as do próprio serviço (`recusa`, `RECUSADA`, `SEM_CONFIRMACAO`, evento `IGNORADO`/`FALHOU`, falha). RESTORE: também as da §4 — `PERIODO_LOCAL_MAIOR` (local maior que o fim pela última cobrança paga lida), `QUEDA_SITUACAO`, `DATA_DO_INSTANTE` (cancelamento novo; encerramento novo fora do fim do período), `OFERTA_FUNDADOR` (códigos de domínio de `ofertas.ts`), `ENCERRAMENTO_089_097` (linhas ou efeitos em encerramentos/arrependimentos), `ESTORNO_CHARGEBACK` (status remoto ou `estornos[]`), `CREDITOS_ESTORNO_DISPUTA_DEVOLUCAO`. Classe: há efeito → PROPOSTA (com as recusas marcadas); sem efeito, mas com recusa ou vínculo não comprovado → CORRELACIONADA_NAO_COMPROVADA; senão RECONCILIADA. Comprovação: empresa sincronizada e cobranças da própria assinatura; evento processado; pedido sem revisão/disputa/estorno, com TODAS as cobranças locais do pedido lidas, mesma conta e ambiente. ORFA_*/INDETERMINADA só no RESTORE | `recuperacao-classes.test.ts` (10) |
| §3.5 linha de base | `lib/assinatura/recuperacao-baseline.ts`: `PREFIXOS` P0a…P11 (impressão digital = migrations > 088; P0b/P1 iguais), `prefixoDoSchema` (parcial, fora de ordem ou 098 → fora da lista), `selarBase` (sha do conteúdo canônico; a ordem dos itens não importa), `validarBase` (BASELINE_INVALIDA código 2: ausente, formato, sha, prefixo da base ou atual fora da lista, atual não contém a base, classe desconhecida), `compararComBase` (CLASSE_PIOR; ESTADO_PIOR — estado sem ordem conhecida fecha em falha; INDICADOR_AUMENTOU; LIMITE_CRUZADO entre os dois instantes; HASH_DIFERENTE; ITEM_NOVO_DA_EMPRESA; créditos novos desde P7 sobre base anterior = "novo sem comparação"; resolvidos à parte), `indicadoresDoCaso` e `itemDaBase` (identidade sha(tipo:id), empresa como sha, prazos em instante absoluto) | `recuperacao-baseline.test.ts` (6) |
| Fotografia | `assinatura_arrependimentos` (097) entra na lista fechada: lida para a recusa 089/097; qualquer escrita aparece como efeito | PG |

**PostgreSQL descartável (mesma autorização; cluster criado, usado e removido de novo, porta 55498 livre):** suíte **7/7 PASS em 5 rodadas seguidas** — os 5 testes anteriores e 2 novos:
- (a) empresa estável → RECONCILIADA nos dois modos; cancelada no provedor → PROPOSTA com `DATA_DO_INSTANTE` + `QUEDA_SITUACAO`, item da base, aplicação por OUTRA execução com o mesmo hash, auditoria com a identidade do caso;
- (b) evento pendente processado na proposta sem gravar, com a auditoria da transição pela origem da recuperação; pedido no RESTORE com o lote pela data do pagamento e, na JANELA, pela regra da candidata; depois de aplicado, RECONCILIADA.

**Mutantes:** sem `baseValidade` no RESTORE → morto; evento voltando a auditar como `WEBHOOK` → morto. Um teste novo falhou na 1ª versão por premissa errada do próprio teste (empresa estável não audita); corrigido com mudança real no provedor.

**CI local 28/28 PASS** (sem banco; o `check:v1:static` descobre os `*.test.ts` novos); `tsc` e `eslint` limpos; a preservação do cron (`executarCiclo` idêntico a `eb1af426`) continua passando.

**A registrar na próxima revisão (escolhas de interpretação):**
- "089/097" = qualquer linha ou efeito de encerramento/arrependimento da empresa (conservador);
- "datas do instante" detectadas pelo efeito (cancelamento novo; encerramento novo diferente do fim do período), porque `em_atraso_desde` vem do vencimento;
- indicadores (`cobrancas_problematicas`, `estorno_disputa_devolucao`, `periodo_local_menos_calculado_s`, `creditos_pagos_sem_lote`) e limites (`periodo_atual_fim`, `lote_vence_em`).

## Revisão do Astra dos incrementos 1–3 (27/10/2026): REPROVADO → rodada de correção 1 (feita)

Revisão sobre o diff `1720bf75…` (38 arquivos, HEAD `eb1af426`). Veredito: REPROVADO para o incremento 4, com 2 P1, 3 P2 e 1 P3; D2, D3, D5 e D7 aceitos; D1, D4 e D6 aceitos com ajuste.

| Achado | Correção | Prova |
| --- | --- | --- |
| **P1-1** crédito já vencido não é recuperável: a 095 força `liberado_em = agora` no INSERT e exige `vence_em > liberado_em`; o INSERT falha | **Decisão de Felipe (27/10): revisão, sem lote.** Em `creditar` (`lib/creditos/pagamento.ts`), com `baseValidade: 'PAGAMENTO'` e vencimento comercial ≤ agora (relógio do banco), o pedido vai para `REVISAO CREDITO_VENCIDO_NA_RECUPERACAO`, sem lote nem notificação. **Furo achado na correção:** o processamento normal (cron/web) também processa pedidos em REVISAO e creditaria com a validade contada de agora. Por isso `REVISOES_DA_PESSOA` (`SEM_DATA_PAGAMENTO`, `CREDITO_VENCIDO_NA_RECUPERACAO`) faz o caminho `CREDITAR` devolver a revisão sem creditar; só `creditarAposRevisao` (a pessoa) credita | PG: pagamento de 100 dias → REVISAO, sem lote; aplicação; o normal não credita; a repetição é SEM_EFEITO (não bloqueia a liberação); a pessoa credita. Troca do efeito T1→T2 → DIVERGENTE, nada gravado. Mutantes: sem o desvio → morto (2 falhas); sem a revisão persistente → morto |
| **P1-2** a comprovação de créditos aceitava ausência (`every([])`) e CREDITADO sem lote | `naoComprovado` devolve o motivo; `coerenciaDoPedido`: o pedido existe; exatamente uma cobrança, canônica, lida com o mesmo id, conta e ambiente; status local = lido; sem estorno, disputa ou devolução. Estado ↔ remoto: CREDITADO⇔pago, AGUARDANDO⇔PENDING, VENCIDO⇔OVERDUE, ENCERRADO⇔removida; os demais não são comprováveis. CREDITADO exige um lote com a quantidade do pedido, um único CREDITO, contadores do lote = reconstrução pelos lançamentos e carteira = Σ(disponível+reservado+bloqueado) dos lotes do recurso | `recuperacao-classes.test.ts` (13): os dois contraexemplos do Astra e mais 12 incoerências; PG com a fotografia real (coerente → RECONCILIADA; sem lote → `CREDITADO_SEM_LOTE`) |
| **P2-3** `JA_CONCLUIDO` comprovava evento inexistente ou IGNORADO | Evento: existe, já estava PROCESSADO e o objeto ligado foi RECONCILIADA no próprio caso (`relacionadoReconciliado`, dado pelo inventário do incremento 4). Inexistente, IGNORADO ou sem o objeto → não comprovado | unitário (4 casos) |
| **P2-4** sincronização só de observação mudava o hash da base | `hashComparavel` (fotografia, leituras e efeitos sem as colunas de observação toleradas e as derivadas — `COLUNAS_DE_OBSERVACAO`, exportada de `recuperacao-efeitos.ts`); a base compara só ele. O hash estrito da aplicação não mudou | unitário: o estrito muda, o comparável não; mudança comercial muda os dois |
| **P2-5** só o primeiro vencimento de lote entrava | Um limite por lote com saldo, `lote:<sha de recurso+chave de origem>`; a comparação confere cada um desde a base original | unitário com o cenário do Astra (01/10 e 28/10; base 27/10; conferência 29/10 → LIMITE_CRUZADO) |
| **P3-6** a fotografia devolvia texto pessoal | Na origem: `motivo`, `intermediador_referencia` e `conclusao_referencia` da 097 saem da fotografia (`to_jsonb(t) - ARRAY[…]`). A omissão não esconde escrita: `motivo` é imutável pelo gatilho; as referências mudam junto de colunas que ficam. Evidência exportável separada: `recuperacao-evidencia.ts` (lista explícita; sem a fotografia interna) | unitário (sem fotografia nem texto livre); PG (expressão de omissão) |
| **D1** (ajuste) | `LimpezaDoCasoFalhou`: falha do ROLLBACK TO/RELEASE sobe tipada, e `proporCasoReal` não a converte em falha do caso; o chamador desfaz a transação externa. Sequências consumidas não voltam (por isso os ids novos são símbolos) | unitário |

**Limitação declarada:** a virada real do dia (vencimento à 00:00 de Brasília) entre T1 e T2 não é reproduzível no PostgreSQL sem relógio falso. O teste troca a data lida em T2, o que produz a mesma troca de efeito (lote → revisão).

**Fora desta rodada (observações do Astra, sem achado):** a preservação do cron testa a orquestração com serviços simulados; a matriz completa de estados estáveis da §3.3.1 ainda não está toda no PG.

**Execução:** sem banco, 56/56 nos arquivos do B-14. PG descartável (mesma autorização; cluster criado e removido de novo, porta 55498 livre): **11/11 em 5 rodadas**, 2 mutantes mortos. `tsc` e `eslint` limpos. **CI local 28/28** (`check:v1:static` 3822).

## Revisão do Astra da rodada de correção 1 (27/10/2026): REPROVADO → rodada de correção 2 (feita)

Revisão sobre o diff `0dd56867…` (39 hashes conferidos). Veredito: REPROVADO para o incremento 4 (1 P1, 1 P2, 1 P3). Fechados: P1-2, P2-3, P2-4, P2-5 e D1. Parciais: P1-1 e P3-6, cobertos pelos achados abaixo.

| Achado | Correção | Prova |
| --- | --- | --- |
| **P1** uma leitura intermediária apagava a retenção: AGUARDAR voltava REVISAO → AGUARDANDO_PAGAMENTO (motivo apagado), REVISAO trocava o motivo pelo diagnóstico, e a leitura paga seguinte creditava sem a pessoa | `processarPedido` (`lib/creditos/pagamento.ts`): pedido em REVISAO, sem crédito, com motivo de `REVISOES_DA_PESSOA` fica **congelado** logo depois da leitura (antes de qualquer decisão: AGUARDAR, VENCIDO, CANCELADO, ESTORNO, DISPUTA, REVISAO ou CREDITAR). Só a situação lida é registrada na cobrança. Saídas: `creditarAposRevisao` (exige pagamento confirmado no provedor) ou o encerramento do operador (`lib/creditos/operacao.ts`). A guarda antiga dentro de CREDITAR foi removida (redundante) | PG, para os dois motivos (vencido e sem data): leituras nula → PENDING → OVERDUE → removida → REFUNDED → paga hoje (normal) → paga hoje (RESTORE). Em todas: REVISAO com o mesmo motivo, 0 lote. No fim, só a pessoa credita |
| **P2** meia-noite entre a conferência do vencimento e o INSERT: o CHECK `vence_em > liberado_em` falhava como erro do caso | `loteAntesDoVencimento`: no RESTORE (`baseValidade: 'PAGAMENTO'`) o lote é gravado num SAVEPOINT próprio (`b14_lote`). Recusa **exatamente** 23514/`ia_credito_lotes_vencimento_check` → desfaz a tentativa e abre a mesma revisão `CREDITO_VENCIDO_NA_RECUPERACAO`. Qualquer outro erro sobe. O caminho normal (validade de agora) não mudou | PG com gatilho de teste só no cluster descartável (roda depois do gatilho da 095 e iguala `liberado_em` a `vence_em`, simulando a meia-noite): o CHECK real recusa → proposta REVISAO, sem lote nem lançamento, `falha` nula. Controle: outro 23514 (`outra_check`) sobe no RESTORE e no normal, nada gravado |
| **P3** a evidência exportava `estornos[].descricao` (texto livre do painel do Asaas) dentro das leituras da proposta | `minimizarLeitura` em `gravarLeituras` (`recuperacao-caso.ts`): campos de `CAMPOS_LIVRES_DO_PROVEDOR` (hoje só `descricao`, que nenhuma decisão usa) saem da leitura GRAVADA **antes** da proposta e do hash. O serviço continua recebendo a leitura inteira | unitário (o serviço recebe a descrição; a gravação, não; recursivo); PG: o marcador não aparece na proposta nem em `evidenciaDoCaso` |

**Decisão declarada (para o Astra):** `invoiceUrl` continua nas leituras e em `url_fatura` (efeito do vínculo). É link da página hospedada do Asaas, validado por domínio, e não texto livre. Retirá-lo só das leituras não protegeria nada, porque ele entra nos efeitos. Se a evidência não puder levar esse link, a minimização terá de valer também para os efeitos, com o hash calculado sobre a forma minimizada.

**Comportamento novo aceito pelo Astra:** `SEM_DATA_PAGAMENTO` passou a exigir a pessoa mesmo que depois apareça uma data válida (mudança conservadora).

**Execução:** sem banco 57/57 nos arquivos do B-14; PG descartável (mesma autorização; cluster criado e removido, porta 55498 livre) 16/16 em 5 rodadas seguidas; 4 mutantes mortos (sem congelar a retenção: 3 falhas; sem tratar a meia-noite: 1; mascarando qualquer erro: 1; sem minimizar a leitura: 1); tsc e eslint limpos; CI local 28/28.

## Revisão do Astra da rodada de correção 2 (27/10/2026): APROVADO COM RESSALVAS para o incremento 4

Revisão sobre o diff `110e9885…` (39 hashes, HEAD e hash acumulado conferidos; 57/57, tsc, eslint e `git diff --check` reproduzidos; PG e mutantes lidos, não executados). Todos os achados anteriores estão FECHADOS: P1-1, P1 (retenção), P2 (meia-noite), P3 (descrição do estorno) e P3-6, este no recorte revisado.

Ressalvas para o incremento 4:
- **P3-R2-1 (novo):** a cobrança retida pode passar a REFUNDED ou CHARGEBACK_DISPUTE e só `situacao_provedor` muda. A fila de pedidos não mostra esse status, e a fila de cobranças (`lib/desenvolvedor/creditos.ts`:53/:59) exclui o registro. Correção: mostrar a situação e a última conferência da cobrança canônica na fila dos pedidos retidos, preservando o motivo da retenção.
- **Exportações novas:** `externalReference` (string de correlação) e a URL de `listarWebhooks` precisam ser consideradas em qualquer arquivo novo.
- **invoiceUrl:** aceito no artefato operacional restrito (inclusive `url_fatura`), com o hash fiel ao conteúdo aprovado. Se houver uma versão compartilhável da evidência, minimizar leituras e efeitos, mantendo a detecção de mudança por digest do valor original.
- **Pareceres sem achado:** a reconciliação continuar selecionando o retido é aceitável (rotação por `reconciliado_em`); o congelamento antes de estorno/disputa sem crédito é aceitável; o SAVEPOINT aninhado está correto.
- **Continuam pendentes:** a preservação do cron com serviços reais e a matriz completa da §3.3.1 no PG.

## Incremento 4 — entrada de produção, modos, inventário, fila e liberação (feito, 27/10/2026)

Arquivos novos:
- `scripts/recuperacao-pagamentos-producao.cjs` (+ `.test.cjs`, no CI): a entrada.
- `lib/assinatura/recuperacao-execucao.ts` (+ `.test.ts`): regras puras.
- `lib/assinatura/recuperacao-modos.ts`: os modos sobre uma conexão já conferida.
- `lib/creditos/fila.ts`: P3-R2-1.
- `lib/assinatura/recuperacao-modos.postgres.test.ts`: suíte no PG descartável, modelo 097, registrada em `regressao-v1-selecao.cjs`.

Alterados:
- `recuperacao-efeitos.ts` ganhou `efeitosPresentes`.
- `lib/desenvolvedor/creditos.ts` passou a usar `pedidosDaFila`.

**Entrada.** Modos por lista fechada de opções: `--fila`, `--janela --conferir|--recuperar`, `--restore --drenagem|--inventario|--liberacao`, `--restore --aplicar-caso=|--conferir-caso=`.
- **Alvo** (D-B14-1): a `DATABASE_URL` do serviço, confirmada pelo literal `KIDMAIS_B14_ALVO`.
  - Production e staging exigem o alvo exato, `RENDER=true` e o par serviço/provedor do ambiente; o local, só o descartável nomeado.
  - TLS obrigatório fora do local (`DATABASE_SSL=true`), conferido depois de conectar por `current_database()` e `pg_stat_ssl`.
- **Sessão:** `application_name = kidmais-recuperacao-b14`, `statement_timeout` de 60 s e `lock_timeout` de 5 s.
- **Trava global de sessão** (`pg_try_advisory_lock(1414, 1027)`), só do B-14: ocupada → 1. A posse é reconferida antes de cada caso e de cada COMMIT (TRAVA_PERDIDA → 1).
- **Paradas:** SIGTERM → 1; prazo total de 15 min → LIMITE_EXECUCAO → 3.
- **Matriz ramo × código × schema** (§3.8): o código no ar vem de `RENDER_GIT_COMMIT`, que tem de ser a `--candidata` exata ou o antigo `00d3019a`. O prefixo vem de `--migracoes` (o CONFERIR do B-5), cruzado com os marcadores no banco; divergência → 1.
- **Backup** obrigatório nos modos que gravam (§3.9; D-B14-2/12).
- **Arquivos** em `/opt/render/project/src/data/b14/`: pasta 700, arquivos 600 criados com `wx` (nunca sobrescritos), só nomes simples.
- **Stdout** sanitizado (D-B14-3): só números, booleanos, ids opacos, datas e códigos. Cada execução deixa `execucao-<id>.json`.

**Modos.**
- **JANELA:**
  - as chaves locais são lidas num snapshot `REPEATABLE READ READ ONLY`;
  - cada caso roda numa transação própria e é proposto **duas vezes** (consistência por caso, §3.6 b): diferente → terceira leitura; diferente de novo → INCONCLUSIVO;
  - `--conferir`: sempre ROLLBACK;
  - `--recuperar`: COMMIT só do caso `PROPOSTA` sem recusa, com hash idêntico e depois de `parar()`;
  - código 0 só com cobertura completa e todo item RECONCILIADA ou preexistente igual à base;
  - a base é selada uma única vez (`--selar-base`, só de conferência completa) e comparada com `--base`/`--base-sha` (BASELINE_INVALIDA → 2).
- **RESTORE:**
  - **drenagem:** nenhuma sessão anterior ao reinício `R` fora das identificadas, e amostras 13 × 10 s sem sessão presa;
  - **inventário:**
    - exige a drenagem PASS do mesmo `R` e revalida;
    - uma transação RR desfeita no fim;
    - casos propostos duas vezes;
    - leitura remota por `dateCreated` e `paymentDate` (desde `--desde`), cada filtro duas vezes;
    - órfãs classificadas;
    - arquivo de casos com `evidenciaDoCaso` (sem a fotografia interna);
  - **`aplicar-caso`:** confere o hash informado contra o arquivo e o conteúdo, aplica em T2, faz COMMIT só se APLICADO e invalida liberações anteriores;
  - **`conferir-caso`:**
    - NAO_APLICADO quando a proposta recalculada tem o mesmo hash;
    - APLICADO quando os efeitos aprovados estão presentes pela chave natural (`efeitosPresentes`);
    - DIVERGENTE (1) nos demais casos;
  - **liberação** (§5): todo caso decidido, tudo SEM_EFEITO, órfãs decididas, cobertura completa ou aceita, fila 0 ou só `interrupted` (com as três exigências pós-reabertura); com o código antigo, a prova do cron `7ce0916f` (D-B14-18). Termina sempre em 2 (ou 3).
- **`relacionadoReconciliado`:** calculado pelo inventário. Evento de créditos → classe do pedido; de assinatura → classe da empresa no mesmo inventário.

**P3-R2-1 (revisão da rodada 2).** `pedidosDaFila` (`lib/creditos/fila.ts`) traz na fila do painel a situação e a última conferência da cobrança canônica, além de `retida_pela_pessoa`. O motivo da retenção continua igual.

**Decisões de implementação para o Astra conferir:**
- **D-I4-1:** inventário, `conferir-caso` e liberação usam uma transação REPEATABLE READ **sem** READ ONLY, sempre ROLLBACK. A proposta É o processamento normal num SAVEPOINT desfeito (§3.4), e o READ ONLY recusaria a primeira escrita. A enumeração das chaves, essa sim, é READ ONLY. Prova: digest de todas as tabelas da lista fechada igual antes e depois.
- **D-I4-2:** a JANELA usa o caminho de casos (mesmos serviços, provedor da lista fechada), não `executarCiclo`.
  - A enumeração do ciclo do cron não cobre a §3.6 (todos os pedidos, todas as cobranças, eventos da janela).
  - As opções `provedorEfetivo`/`antesDoCommit` do incremento 1 ficam no `executarCiclo`, sem uso pelo B-14, e o teste de preservação continua.
  - Remover essas opções é decisão do Astra.
- **D-I4-3:** a consistência é por caso (a proposta inteira, local e remota, duas vezes), o que cobre as listas que o próprio serviço lê. As listas por data do RESTORE são lidas sempre duas vezes, não só quando têm mais de uma página.
- **D-I4-4:** as migrations vêm de `--migracoes` (o CONFERIR do B-5), cruzadas com marcadores por presença (089, 090, 091, 093, 094, 095, 096, 097). A 092, a 099 e a 100 só trocam funções e não têm marcador: dependem do CONFERIR. No PG descartável, o modelo 097 tem a 091; para cair na lista, o teste declara a 100 (P11).
- **D-I4-5:** o backup é o manifesto JSON do export (`banco`, `sha256`, `validado: true`, `concluido_em` há no máximo 24 h e, no RESTORE, posterior a `--restaurado-em`). O formato final é o do export verificável do B-4, a fixar na homologação.
- **D-I4-6:** a drenagem (a), com os metadados de instâncias do Render, fica com o bloco de Shell (A-B14-C). A ferramenta faz (b) e (c), e inventário e liberação exigem o arquivo PASS do mesmo `R`.
- **D-I4-7:** `conferir-caso` não usa `--execucao`. A localização é por chave natural e conteúdo (a auditoria da ferramenta traz o caso), e um DELETE aprovado não é localizável, então dá DIVERGENTE.
- **D-I4-8:** `aplicar-caso` só localiza eventos ainda PENDENTE/FALHOU (os da janela já processados não geram proposta com efeito).
- **D-I4-9:** um evento sem empresa resolvível vai para a pessoa e bloqueia a liberação até ser resolvido fora da ferramenta.
- **D-I4-10:** com o código antigo, o SEM_EFEITO sob as regras da candidata é evidência complementar e não bloqueia. A prova é o cron antigo.

**Execução:** sem banco 84/84 nos arquivos do B-14 (13 novos das regras, 7 da entrada); PG descartável (mesma autorização; cluster criado e removido, porta 55498 livre): as duas suítes do B-14 23/23 em 5 rodadas seguidas (a nova 7/7; uma falha intermitente de TESTE — arquivo de drenagem escolhido pela ordem do nome — achada nas rodadas e corrigida); 13 mutantes mortos (RESTORE devolvendo 0, código 3 virando 2, aplicar sem conferir o hash, "nenhuma ação" com efeito aceita, liberação não invalidada, drenagem não exigida, conferir-caso sem pré-condição, efeitos sempre presentes, inventário com aplicação, lista instável aceita, fila sem SEQUENTIALLY, sem trava global, sem conferir marcadores); tsc e eslint limpos; CI local 28/28 (check:v1:static 3836).

**Fora deste incremento:**
- o empacotador da árvore e os blocos de Shell em PTY real (incremento 5);
- os prefixos P0a…P11 em PG (cada linha da matriz);
- a matriz completa da §3.3.1;
- o cron com serviços reais;
- a homologação em staging;
- `docs/RECUPERACAO_PAGAMENTOS_B14.md`.

## Revisão do Astra do incremento 4 (27/10/2026): REPROVADO → rodada de correção 1 (feita)

Revisão sobre o diff `5c26563c…` (47 hashes conferidos). Veredito: REPROVADO para o incremento 5, com 8 P2; P3-R2-1 FECHADO. D-I4-1..6 e 8..10 foram aceitos (alguns com observação); D-I4-7 não foi aceito como implementado.

| Achado | Correção | Prova |
| --- | --- | --- |
| **P2-1** cobrança não canônica só contada, nunca lida sem evento | Caso próprio `COBRANCA` (cada `ia_credito_cobrancas` não canônica), processado por `processarExtra` pelo mesmo ponto do webhook (`processarEventoCreditos`). Nunca é comprovado automaticamente (`COBRANCA_NAO_CANONICA`); existe desde P7 na base | PG: extra paga sem evento vira `PROPOSTA` com a recusa `SERVICO:PAGAMENTO_DUPLICADO`, não é gravada pela JANELA e aparece no inventário do RESTORE |
| **P2-2** `conferir-caso` não achava o evento concluído pela própria aplicação | Localização por identidade direto no banco (sha-256 no SQL), sem janela nem limite. A aplicação só aceita evento PENDENTE/FALHOU (D-I4-8); a conferência acha também o concluído | PG: aplicar evento → PROCESSADO → `conferir-caso` APLICADO; repetir a aplicação → `CASO_NAO_LOCALIZADO` |
| **P2-3** auditoria histórica dava falso APLICADO | `efeitosPresentes` exige a prova da aplicação: INSERT com instante gerado ≥ início registrado (ao menos um) e, na auditoria, `request_id` = execução da aplicação; UPDATE com instantes gerados ≥ início; símbolos resolvidos para o id da linha inserida; DELETE não localizável. `conferir-caso` exige `--execucao` (registro `aplicacao-<execução>.json`); sem registro → DIVERGENTE | unitário: contraexemplo do Astra (só a fotografia anterior → falso), outra execução, início posterior, lote/lançamento; PG: sem registro → DIVERGENTE; registro com início posterior → DIVERGENTE |
| **P2-4** decisões não presas ao inventário | Decisões formato 2: `inventario` (uuid), `digestInventario` (hash canônico do arquivo de casos), por caso `{ decisao, proposta }` com o hash apresentado, `retencaoAceita`. `conferirVinculoDasDecisoes`: arquivo existe, formato, digest, mesmo schema, código no ar e reinício, cada caso e órfã do inventário decididos e nada fora dele → senão código 1 | unitário (8 recusas); PG: inventário inexistente, digest alterado, inventário do código antigo com a candidata no ar |
| **P2-5** COMMIT indeterminado podia deixar liberação válida | `aplicar-caso` invalida as liberações e grava `aplicacao-<execução>.json` (início no relógio do banco, `COMMIT_TENTADO`) ANTES de tentar o COMMIT; falha em qualquer um → ROLLBACK e recusa | PG: registro impossível → `REGISTRO_DA_APLICACAO_FALHOU`, nada gravado, liberação já invalidada |
| **P2-6** paradas não conferidas antes da evidência final | `parar()` na entrada de todo modo, depois das listagens remotas, depois da fila e imediatamente antes de gravar a liberação/inventário | PG: SIGTERM chegando durante a leitura da fila → INTERROMPIDA (1), sem registro de liberação |
| **P2-7** tabela única de códigos | Composição só por `codigoFinal`/`codigoDaParada`: drenagem com prazo → 3; fila ilegível → cobertura (3); falha absorvida pelo evento (`{situacao:'FALHOU', motivo}`) conta via `falhaDoCaso`; aplicação DIVERGENTE na JANELA → recusa técnica (1, `HASH_DIVERGENTE`) | PG: drenagem 3/1; liberação com fila fora → 3; JANELA com leitura que muda entre proposta e aplicação → 1, nada gravado; evento com provedor fora → 3 e inconclusivo |
| **P2-8** retenção acima de 14 dias | A drenagem exige `--contencao-desde` (início da manutenção, ≤ reinício) e o registra; a liberação calcula Tf − início e, acima de 14 dias, exige `retencaoAceita` (o aceite de cobertura não serve); a limitação vai para o registro | unitário; PG: 15 dias → BLOQUEADA sem aceite, LIBERADA com aceite e `limitacoes: [RETENCAO_ACIMA_DE_14_DIAS]` |

**Observações da revisão também tratadas:** pasta de evidências forçada a 700 mesmo se já existia (POSIX); stdout por lista estrita de formas (códigos, sha-256, uuid, ISO, prefixos, nomes de arquivo da ferramenta) — palavra comum vira OUTRO. Sequências consumidas pelo inventário não voltam com o ROLLBACK (D-I4-1): os ids novos são símbolos na proposta; declarado.

**Pendências mantidas (não são desta rodada):** remover as opções sem consumidor do `executarCiclo` em alteração própria (D-I4-2); contrato do manifesto com o export do B-4 (D-I4-5); prova Render da drenagem (a) no bloco (D-I4-6); P11 real com a 100 aplicada (D-I4-4).

**Execução:** sem banco 87/87 nos arquivos do B-14; PG descartável (mesma autorização; cluster criado e removido, porta 55498 livre): as duas suítes 27/27 em 5 rodadas seguidas (a dos modos 11/11); 14 mutantes desta rodada mortos — um por achado, e para o P2-6 o mutante que tira todas as conferências de parada posteriores aos casos (tirar só a da fila sobrevive porque a conferência imediatamente antes de gravar pega o mesmo sinal, redundância intencional); tsc e eslint limpos; CI local 28/28 (check:v1:static 3839).

## Revisão do Astra da rodada 1 do incremento 4 (27/10/2026): REPROVADO → rodada de correção 2 (feita)

Revisão sobre o diff `aa28b0a6…` (47 hashes conferidos). Veredito: REPROVADO para o incremento 5.
- **FECHADOS:** P2-1, P2-2, P2-4, P2-5, P2-7 e P2-8.
- **PARCIAIS:** P2-3 e P2-6.
- **Novos achados:** P2-R1-1, P2-R1-2 e P2-R1-3 (todos P2).
- **Pareceres:**
  - o digest integral do arquivo de casos é âncora adequada;
  - `--contencao-desde` atende ao contrato como declaração persistida;
  - o sha-256 no SQL é compatível (o custo da varredura não foi medido).

| Achado | Correção | Prova |
| --- | --- | --- |
| **P2-R1-1** efeitos de outra execução comprovavam a original: o caso de cobrança extra só faz UPDATE, sem auditoria | **Comprovante transacional.** Na MESMA transação dos efeitos, antes de tentar o COMMIT, `aplicar-caso` grava uma linha em `auditoria` (tabela só de inserção) com `acao = RECUPERACAO_B14_CASO_APLICADO`, `request_id` = execução e `dados_depois = {caso, hash, execucao}`. A linha existe se, e só se, aquele COMMIT confirmou. `conferir-caso` só devolve APLICADO com o comprovante da execução informada E os efeitos presentes | PG: a execução A registra a tentativa e não confirma; a B aplica a mesma proposta; conferir A → DIVERGENTE; conferir B → APLICADO, com o comprovante (caso, hash) na auditoria |
| **P2-R1-2** o `now()` da auditoria podia ser anterior ao início registrado | O início é `now()` (início da transação), o mesmo marco do DEFAULT da auditoria; `clock_timestamp()` é sempre ≥. A prova de identidade é o comprovante; o instante é um filtro adicional | PG: início registrado = `min(criado_em)` das auditorias da execução, comparado no banco com precisão de microssegundo |
| **P2-R1-3** evidência emitida depois de uma parada | **Drenagem:** parada conferida depois da última amostra, antes de gravar o PASS. **`conferir-caso`:** na entrada e antes do resultado. **Inventário:** qualquer parada (inclusive prazo depois das listagens) encerra sem arquivo de casos, com 3 para o prazo e 1 para SIGTERM/trava | PG: SIGTERM na última amostra → INTERROMPIDA sem arquivo; `conferir-caso` com SIGTERM na entrada → INTERROMPIDA, com prazo no fim → 3; prazo esgotado depois das listagens do inventário → 3 sem arquivo |

**Execução:** sem banco 87/87; PG descartável (mesma autorização; cluster criado e removido, porta 55498 livre): as duas suítes 27/27 em 5 rodadas seguidas; 6 mutantes desta rodada mortos (conferência sem comprovante, aplicação sem gravar o comprovante, início pelo relógio em vez da transação, drenagem/conferir-caso sem parada final, inventário gravando com parada); tsc e eslint limpos; CI local 28/28 (check:v1:static 3839).

## Revisão do Astra da rodada 2 do incremento 4 (27/10/2026): REPROVADO → rodada de correção 3 (feita)

Revisão sobre o diff `1afa1679…` (47 hashes conferidos). Veredito: REPROVADO para o incremento 5.
- **FECHADOS:** P2-3, P2-R1-1 e P2-R1-2.
- **PARCIAIS:** P2-6 e P2-R1-3.
- **Novos:** P2-R2-1 e P2-R2-2.
- **Pareceres do Astra:**
  - comprovante e efeitos confirmam juntos;
  - o comprovante muda a fotografia da empresa (propostas anteriores dela podem pedir novo inventário), mas não cria efeito nem impede SEM_EFEITO;
  - a auditoria aceita a ação nova sem migration;
  - o filtro de instante não rejeita UPDATE legítimo.

| Achado | Correção | Prova |
| --- | --- | --- |
| **P2-R2-1** `parar()` do script devolvia "continuar" quando o sinal ou o prazo chegavam DURANTE a consulta da trava | `criarControle` (exportado): SIGTERM e prazo são reavaliados DEPOIS da consulta a `pg_locks`. Ordem: SIGTERM e trava perdida (1) antes do prazo (3) | Unitário: sinal durante a consulta → SIGTERM; prazo durante a consulta → LIMITE_EXECUCAO; trava perdida e consulta com erro → TRAVA_PERDIDA. O cenário do Astra com a drenagem e o controle real (sinal na última consulta) → INTERROMPIDA, sem arquivo |
| **P2-R2-2** a aplicação confirmava depois de uma parada ocorrida durante a gravação do comprovante | `parar()` de novo depois do comprovante e antes da invalidação, do registro e do COMMIT; com parada, ROLLBACK explícito nesse ramo e só então `ParadaExecucao` | PG: parada na 3ª conferência (depois do comprovante) → rejeita com SIGTERM; digest igual (nem efeitos nem comprovante); nenhum registro de aplicação |

**Execução:** sem banco 88/88; PG descartável (mesma autorização; cluster criado e removido, porta 55498 livre): as duas suítes 27/27 em 5 rodadas seguidas; 3 mutantes desta rodada mortos (SIGTERM e prazo não reavaliados depois da consulta da trava; sem parada depois do comprovante); tsc e eslint limpos; CI local 28/28 (check:v1:static 3839).

## Revisão do Astra da rodada 3 do incremento 4 (27/10/2026): REPROVADO → rodada de correção 4 (feita)

Revisão sobre o diff `51ae3a5d…` (47 hashes conferidos). Veredito: REPROVADO para o incremento 5, com um P2. P2-6, P2-R1-3 e P2-R2-2 foram FECHADOS; P2-R2-1 ficou PARCIAL. O Astra confirmou que não resta `await` entre a última conferência e a evidência ou o COMMIT em nenhum modo.

| Achado | Correção | Prova |
| --- | --- | --- |
| **P2-R3-1** com o prazo vencido, o controle retornava antes de consultar a trava: a trava perdida saía como LIMITE_EXECUCAO (3, encerrável com aceite) em vez de recusa técnica (1) | `criarControle`: só o SIGTERM retorna sem consultar. A trava é sempre consultada; depois da consulta, a prioridade é SIGTERM, depois trava perdida ou consulta com erro (1), e por último o prazo (3) | Unitário: prazo vencido antes + trava ausente → TRAVA_PERDIDA, com a consulta feita; prazo vencido + consulta rejeitada → TRAVA_PERDIDA; prazo vencido + trava ok → LIMITE_EXECUCAO; SIGTERM imediato, sem consulta. O mutante que devolve o retorno antecipado pelo prazo foi morto |

**Execução:** sem banco 89/89; PG descartável (mesma autorização; cluster criado e removido, porta 55498 livre): as duas suítes 27/27 em 2 rodadas (o teste da entrada real usa o controle); mutante "prazo antes da trava" morto; eslint limpo; CI local 28/28 (check:v1:static 3839).

## Revisão do Astra da rodada 4 do incremento 4 (27/10/2026): REPROVADO → rodada de correção 5 (feita)

Revisão sobre o diff `5471ffb6…`: REPROVADO para o incremento 5 com um P2. P2-R2-1 e P2-R3-1 foram FECHADOS; a prioridade foi validada em 27 combinações em memória.

| Achado | Correção | Prova |
| --- | --- | --- |
| **P2-R4-1** a consulta da trava sem resposta prendia a parada: `statement_timeout` limita o servidor, não a entrega da resposta, e o cliente não tem `query_timeout` | `criarControle`: a espera pela consulta tem limite NO PROCESSO (`LIMITE_CONSULTA_TRAVA_MS` = 10 s) e é interrompida por SIGTERM (vigia a cada 100 ms). Em qualquer dos dois, a conexão é DESCARTADA (`client.connection.stream.destroy()`: o servidor desfaz a transação aberta) e a parada é 1 — SIGTERM ou TRAVA_SEM_RESPOSTA, nunca cobertura. `descartada()` informa o motivo; o encerramento do CLI usa esse motivo (o ROLLBACK seguinte, numa conexão destruída, não o troca) | Unitário: o cenário do Astra (prazo vencido, consulta pendente, SIGTERM durante a espera) → SIGTERM em < 2 s sem a resposta, conexão descartada uma vez, chamadas seguintes sem nova consulta; sem sinal, o limite → TRAVA_SEM_RESPOSTA (fora de PARADAS_DE_COBERTURA); resposta normal → sem descarte |

**Limitação declarada:** as demais consultas da ferramenta continuam limitadas pelo `statement_timeout` (60 s) e pelo `lock_timeout` (5 s). A garantia de término no processo cobre a conferência de parada, que é o ponto que encerra o trabalho.

**Execução:** sem banco 90/90; PG descartável (mesma autorização; cluster criado e removido, porta 55498 livre): as duas suítes 27/27 em 2 rodadas (o teste da entrada real usa o controle); 4 mutantes mortos (SIGTERM não interrompe a espera; sem limite no processo — o teste trava e estoura o tempo; sem descartar a conexão; limite vira cobertura); eslint limpo; CI local 28/28 (check:v1:static 3839).

## Revisão do Astra da rodada 5 do incremento 4 (27/10/2026): APROVADO COM RESSALVAS para o incremento 5

Revisão sobre o diff `079d05cf…`, com hashes, HEAD e branch conferidos. P2-R4-1 FECHADO; nenhum achado bloqueante novo. O Astra reproduziu em memória, com o `pg 8.23.0` instalado, quatro combinações de sinal e limite, com e sem ROLLBACK, encerrando em 31–39 ms. Não encontrou caminho de COMMIT ou de evidência depois do descarte.

Ressalvas (alcance, para o incremento 5 e a homologação):
- **10 s** é um limite conservador para a consulta da trava, mas não foi medido sob carga.
- **As demais consultas** não têm garantia de término no cliente: o encerramento global em tempo limitado não está comprovado.
- **Destruir o soquete** não comprova rollback imediato no servidor, que depende de ele detectar o fim da sessão. Medir na homologação, por exemplo com `pg_stat_activity` depois do descarte.

## Incremento 5 — árvore mínima e blocos de Shell (feito, 27/10/2026)

Arquivos novos:
- `scripts/arvore-recuperacao-b14.cjs`: o empacotador.
- `scripts/bloco-shell-recuperacao-b14.cjs`: o gerador dos blocos.
- `scripts/bloco-shell-recuperacao-b14.test.cjs`: os testes, no CI.

Alterado: `scripts/recuperacao-pagamentos-producao.cjs`, que agora publica o modo em maiúsculas (ver abaixo).

**Árvore mínima** (D-B14-13):
- Fecho das dependências de EXECUÇÃO a partir da entrada: imports estáticos, dinâmicos e de efeito, requires e reexportações (`export { … } from`, `export * from`). Ficam de fora `import type` e `export type`, que o strip-types apaga.
- Conteúdo LF (CR recusado), sha-256 por arquivo, `SHA256SUMS` no formato do sha256sum e o hash da árvore (sha do SHA256SUMS).
- Leva um `package.json` próprio (privado, sem "type", como o do repositório).
- Externos só por lista fechada: `pg` e `zod`, do node_modules do serviço; qualquer outro recusa.
- Hoje: 45 arquivos, cerca de 610 KB. Runtime exigido: Node 22.23.2 (engines), pg 8.23.0 e zod 4.5.4.

**Blocos** (padrão dos blocos de produção de 18–20/10):
- **Estrutura comum:** `bind` antes da guarda, guarda de `RENDER_SERVICE_ID` antes de qualquer leitura ou gravação, corpo em subshell e `CODIGO_SAIDA_BLOCO=<n>` (0/1/2/3 da entrada; 4 do bloco). ASCII puro, no máximo 32 KB por bloco. Há variantes de staging (homologação) e de production.
- **`ENTREGA-1..12`:** as partes da árvore em gzip+base64.
  - Cada parte confere o sha de TODOS os seus arquivos num temporário e recusa presente-diferente; só então grava na pasta própria `/opt/render/project/src/.kidmais-recuperacao-b14/<árvore>`, fora de `scripts/` e `lib/` do deploy, efêmera.
  - Colar de novo é idempotente (`JA_PRESENTE`).
  - A pasta fica DENTRO da raiz do deploy de propósito: a resolução ESM de `zod` e a de `pg` sobem os diretórios até o `node_modules` do serviço (o NODE_PATH não vale para ESM).
- **`ENTREGA-CONFERIR`:**
  - grava o `SHA256SUMS` fixado e confere a árvore inteira com `sha256sum -c`, sem arquivo a mais ou a menos;
  - confere o runtime;
  - informa a equivalência de `lib/` com o deploy;
  - termina com `ARVORE_OK`.
- **Blocos de operação** (`FILA`, `DRENAGEM`, `CONFERIR`, `RECUPERAR`, `INVENTARIO`, `APLICAR-CASO`, `CONFERIR-CASO`, `LIBERACAO`):
  - reconferem a árvore e o runtime;
  - na JANELA, exigem `lib/` idêntico ao deploy (§3.8; `JANELA_EXIGE_LIB_IDENTICA_AO_DEPLOY`); o RESTORE admite o código antigo;
  - rodam a entrada a partir da árvore, com o alvo literal (`KIDMAIS_B14_ALVO`) e a candidata fixados no bloco;
  - os valores de cada execução vêm de `KIDMAIS_B14_*` exportadas antes de colar, validadas por lista de caracteres (sem espaço, aspas ou metacaracteres); a entrada valida cada formato de novo;
  - evidências em `/opt/render/project/src/data/b14`.
- **`LIMPEZA`:** remove só os arquivos da árvore cujo sha confere (divergente preservado) e os arquivos de casos `casos-*.json` (D-B14-8); as demais evidências ficam.
- **Gerar:** `node scripts/bloco-shell-recuperacao-b14.cjs <staging|production> <candidata-sha40> <pasta-de-saida-inexistente>` imprime sha e bytes de cada bloco.

**Defeitos achados pelos testes deste incremento (corrigidos):**
1. **Reexportações fora do fecho.** O empacotador não seguia `export { ROTA_AJUDA } from './rota.ts'` (em `lib/suporte/canais.ts`). A árvore entregue falhava fora do checkout com `ERR_MODULE_NOT_FOUND`, mascarado pela saída como `ERRO_INTERNO`. Agora as reexportações entram, com teste dedicado.
2. **Modo saindo como `OUTRO`.** A saída estrita da rodada 1 transformava o nome do modo em minúsculas (`fila`, `janela-conferir`) em `OUTRO` nas recusas da entrada. Agora a entrada publica o modo em maiúsculas (`FILA`, `JANELA_CONFERIR`).

**Testes:**
- Estrutura de todos os blocos (staging e production): tamanho, ASCII, guarda, subshell, código impresso, sem segredo, escrita marcada, alvo e candidata fixados.
- Execução real com bash num deploy temporário FORA do clone (node_modules por junção):
  - serviço errado → nada executado;
  - entrega parcial → `ARVORE_DIVERGENTE`;
  - completa → `ARVORE_OK` com equivalência total; parte colada de novo → `JA_PRESENTE`;
  - FILA e CONFERIR a partir da árvore → a entrada carrega todos os módulos e recusa com `ASAAS_DESLIGADO` (1);
  - variáveis ausentes ou com injeção → 4 (nada criado);
  - `lib/` do deploy diferente → JANELA recusa (4) e RESTORE segue;
  - runtime divergente → 4;
  - árvore adulterada ou com arquivo a mais → 4;
  - LIMPEZA → árvore e casos removidos, o resto preservado.
- Colagem truncada em bash interativo: nada gravado, sem código.
- **PTY real** (`script` do util-linux: MSYS2 no Windows, nativo no Linux do CI; sem ele o teste é pulado com motivo): a maior parte da entrega (cerca de 29 KB) e a ENTREGA-CONFERIR coladas com bracketed paste → `CODIGO_SAIDA_BLOCO=0` nas duas; o shell do operador continua vivo e sem `set -e/-u` herdado.

**Execução:** testes dos blocos 5/5 (inclui PTY real com o script do MSYS2) e da entrada 10/10; sem banco 90/90; PG descartável (mesma autorização; cluster criado e removido, porta 55498 livre) as duas suítes 27/27; 5 mutantes MORTOS numa CÓPIA ISOLADA, removida depois (empacotador sem reexportações, operação sem conferir a árvore, JANELA sem lib/ idêntica, variável sem lista de caracteres, sem conferir o runtime); tsc e eslint limpos; CI local 28/28 (o passo dos scripts subiu de 87 para 92 com os blocos).

**Ainda fora:**
- homologação em staging/sandbox (autorização própria), incluindo a medida das ressalvas do incremento 4 (limite de 10 s sob carga, rollback no servidor depois do descarte);
- os prefixos P0a…P11 em PG;
- a matriz completa da §3.3.1;
- o cron com serviços reais;
- `docs/RECUPERACAO_PAGAMENTOS_B14.md` (procedimento operacional);
- remover as opções sem consumidor do `executarCiclo` (D-I4-2).

### Incremento 5 — rodada de correção 1 (revisão do Astra: REPROVADO; feito, 27/10/2026)

- **P1 — alvo divergente pela query da URL.** O `pg` relê `host`, `port` e outros parâmetros da query da `DATABASE_URL` e os faz valer sobre o host validado. Agora:
  - a conexão é montada por campos já validados (host, porta, banco, usuário, senha, TLS), sem `connectionString`;
  - qualquer parâmetro na query que não seja `sslmode` recusa antes de conectar (`ALVO_COM_PARAMETRO_NA_URL`);
  - o teste confere os parâmetros EFETIVOS do `pg` (`new Client(conexao).connectionParameters`) contra o alvo, e recusa `?host=other.invalid&port=5433` e variantes.
- **P2 — o CONFERIR bloqueava a linha de base E0.** Na E0 (P0a/P0b) o código antigo está no ar, logo `lib/` difere da árvore por definição. Novo bloco `CONFERIR-E0`:
  - só roda se `RENDER_GIT_COMMIT` existe e é diferente da candidata (`CONFERIR_E0_SO_COM_CODIGO_ANTIGO`, código 4);
  - a equivalência de `lib/` é só informativa;
  - `CONFERIR` e `RECUPERAR` seguem rigorosos (`JANELA_EXIGE_LIB_IDENTICA_AO_DEPLOY`), assim como a JANELA depois da promoção.
- **P3 — fecho por expressão regular.** O empacotador passa a usar a árvore sintática do TypeScript (só no gerador local; a árvore entregue não leva o compilador):
  - fica de fora só `import type` e `export type … from`; `import { type X }` carrega o módulo e entra;
  - comentários e strings não contam (o contraexemplo do Astra, comentário depois de `import type`, está nos testes);
  - `import()`/`require()` com argumento que não seja literal recusa (`DEPENDENCIA_NAO_DETERMINAVEL`).
  - A árvore continua com 45 arquivos.
- **P3 — teste de PTY fraco.** Agora exige nem `-e` nem `-u` nas opções do shell do operador (`!/[eu]/`), e que a PRIMEIRA colagem tenha saído de fato com bracketed paste ativo.
- **Observação — LIMPEZA.** Ela apaga TODOS os `casos-*.json`, por isso agora exige `export KIDMAIS_B14_ENCERRAMENTO=SIM` (exatamente `SIM`); sem isso, código 4 e nada removido.
- **Observação — "fora do checkout".** A pasta da árvore fica DENTRO da raiz do deploy (`/opt/render/project/src/.kidmais-recuperacao-b14/<árvore>`), mas fora dos arquivos implantados (`scripts/`, `lib/`), e é efêmera. "Fora do checkout" nos testes quer dizer: a árvore roda sem nenhum arquivo do repositório além dela mesma. As únicas dependências de execução fora dela são declaradas e conferidas pelo bloco: Node 22.23.2, `pg` 8.23.0 e `zod` 4.5.4 do `node_modules` do serviço.

**Execução:** testes dos blocos 5/5 (inclui CONFERIR-E0, trava da LIMPEZA e PTY real com bracketed paste exigido) e da entrada 10/10; PG descartável (mesma autorização; cluster criado e removido, porta 55498 livre) as duas suítes 27/27; 7 mutantes MORTOS numa CÓPIA ISOLADA, removida depois (query da URL aceita, URL repassada ao pg, import type no fecho, import() não literal aceito, E0 sem a guarda, E0 rigorosa, LIMPEZA sem a trava); eslint limpo; CI local 28/28 (tsc e static incluídos). Árvore 5847b1d1… (45 arquivos).

### Incremento 5 — rodada de correção 2 (revisão da rodada 1: REPROVADO; feito, 28/10/2026)

- **P2-R1-1 — credenciais e opções herdadas pelo pg.** O `pg` completa todo campo vazio com `PG<CAMPO>` do ambiente (`PGUSER`, `PGPASSWORD`, `PGOPTIONS`, `PGPORT`, `PGSSLMODE`, `PGAPPNAME`…). E `NODE_PG_FORCE_NATIVE` troca o driver pelo libpq, que lê ainda mais variáveis.
  - Qualquer `PG*` ou `NODE_PG_FORCE_NATIVE` PRESENTE recusa com `AMBIENTE_COM_VARIAVEL_PG`. Isso vale tanto no `env` recebido quanto no `process.env`, que é o que o `pg` de fato lê. Nada é neutralizado em silêncio, e só o código sai na saída, nunca o valor.
  - Credenciais explícitas: usuário sempre; senha obrigatória fora do local (`ALVO_SEM_CREDENCIAL`). O cluster descartável usa trust, e sem `PG*` a senha vazia não é completada por nada.
  - O teste prova o vetor: com `PGUSER`/`PGOPTIONS` no processo, o `pg` herda os dois em campo vazio. Depois prova as recusas e o `main` recusando com `PGOPTIONS` só no `process.env`.
- **P2-R1-2 — porta zero.** A porta precisa ser um inteiro entre 1 e 65535 (`ALVO_INVALIDO`). O teste confere que a porta efetiva do `pg` é a validada.
- **P3-R1-3 — carregadores indiretos.** O fecho recusa (`DEPENDENCIA_NAO_DETERMINAVEL`):
  - `require` fora da chamada direta (alias, argumento); `require.main`, `require.resolve` e `require.cache` seguem admitidos, porque não carregam módulo;
  - `module.require`, `createRequire`, `_load`, `dlopen` e `import.meta.resolve`, em qualquer posição.
  - A árvore atual não tem nenhuma dessas formas e continua com 45 arquivos.
- **Pontos especiais respondidos pelo Astra, sem mudança:**
  - O caminho da URL não tem bypass.
  - O E0 com commit arbitrário passa na guarda do bloco, mas a entrada o recusa antes do `Client`.
  - O harness de PTY parte de ambiente limpo e não testa opções herdadas antes da colagem.

**Execução:** entrada 11/11 (+1 teste do main com PGOPTIONS só no process.env); blocos 5/5, nenhum pulado (PTY real incluído); PG descartável (mesma autorização; cluster criado e removido, porta 55498 livre) as duas suítes 27/27; 8 mutantes MORTOS numa CÓPIA ISOLADA, removida depois (PG* do env aceitas, process.env não conferido, NODE_PG_FORCE_NATIVE ignorada, credencial vazia aceita, porta 0 aceita, alias de require, createRequire/_load/dlopen, import.meta.resolve); eslint limpo; CI local 28/28 (passo 4 com 93 testes; tsc e static incluídos). Árvore 5ca4db2b… (45 arquivos).

### Incremento 5 — ressalvas P3 da aprovação (feito, 28/10/2026)

- **AST: colchetes e `require.call`.** As três provas do Astra (`module['require'](…)`, `require('node:module')['createRequire'](…)` e `require.call(null, …)`) agora recusam com `DEPENDENCIA_NAO_DETERMINAVEL`. Também recusam:
  - chave literal perigosa entre colchetes: `require`, `createRequire`, `_load`, `dlopen`, `resolve`, `call`, `apply` e `bind`;
  - chave não literal sobre `module`, `require`, `process`, `Module`, `globalThis` ou `import.meta`;
  - de `require.x`, tudo que não seja `main`, `resolve` ou `cache`.
  - Colchetes em outros objetos (`obj[k]`, `mapa['chave']`) seguem admitidos. A árvore atual passa e continua com 45 arquivos.
- **P3-R2-1: comentário do pgpass corrigido** (`validarAlvo`, `recuperacao-pagamentos-producao.cjs`). No local sem senha, se o servidor pedir senha, o `pg` 8 ainda consulta o pgpass padrão; o `PGPASSFILE` é recusado com as demais `PG*`. Em production e staging a senha é obrigatória.

**Execução:** entrada 11/11 e blocos 5/5 (nenhum pulado, PTY real); 4 mutantes MORTOS numa CÓPIA ISOLADA, removida depois (colchetes não inspecionados, require.call/apply/bind admitidos, chave não literal em base sensível, chave literal require); eslint limpo; CI local 28/28. PG não repetido: a entrada só mudou em comentário. Árvore bd65d273… (45 arquivos, mesma lista).

## Próximos incrementos (pendentes)

1. ~~Entrada `scripts/recuperacao-pagamentos-producao.cjs`~~ — feita no incremento 4 (acima).
2. ~~Árvore mínima (empacotador) e blocos de Shell (padrão B-4/B-5), com PTY real~~ — feito no incremento 5 (acima).
3. Mais testes em PostgreSQL descartável (prefixos reais P0a…P11 lidos do schema, contraexemplos da §3.3).
4. Mutantes avaliados pela fotografia; homologação em staging/sandbox (autorização própria); `docs/RECUPERACAO_PAGAMENTOS_B14.md` (procedimento operacional).

## Revisão independente — incremento 5, correção 1 (28/10/2026)

**Veredito: REPROVADO.** Revisão local, sem correção de código, commit, conexão a banco ou serviço externo. Os defeitos abaixo são lacunas remanescentes; não foi demonstrada regressão funcional nova causada pela rodada.

### Identidade e validação própria

HEAD eb1af4262b8c18261626354541107f112d5e5e73, branch codex/recuperacao-pagamentos-b14-20261027; 50 entradas no status (17 modificadas, 33 novas). Hash acumulado ANTES deste registro: 6df830a662adb0de708a735bbe35c6fdd0acf16160da42ba65eca8a432621171. Os seis SHA-256 do handoff conferiram. Árvore conferida: 5847b1d11f6512b1a6b9d3d41d3765c5fb6925de9d247599d7841a21861da9eb, 45 arquivos, 611037 bytes; runtime declarado Node 22.23.2, pg 8.23.0, zod 4.5.4.

Entrada 10/10; blocos 5/5, incluindo PTY real MSYS2. A primeira tentativa no sandbox encontrou EPERM em temporários/junções; a entrada passou ao usar temporário permitido e os blocos passaram fora do sandbox com ambiente sanitizado. Não repetir a falha ambiental como defeito da candidata. Não reexecutados PostgreSQL, CI 28/28 nem os sete mutantes do autor.

### Fechamento dos seis itens

| Item original | Estado | Evidência |
|---|---|---|
| P1 — query muda o alvo | PARCIAL | scripts/recuperacao-pagamentos-producao.cjs:128–133 elimina connectionString e recusa query além de sslmode. O vetor de produção foi fechado; permanecem os dois P2 abaixo. |
| P2 — E0 bloqueado | FECHADO | scripts/bloco-shell-recuperacao-b14.cjs:185; a equivalência é informativa só no E0. A entrada ainda valida codigoNoAr e modoAdmitido antes de conectar (entrada:247–253; lib/assinatura/recuperacao-execucao.ts:97–118). |
| P3 — fecho por regex | PARCIAL | scripts/arvore-recuperacao-b14.cjs:49–70 resolve o contraexemplo original e dinâmicos diretos; carregadores indiretos continuam invisíveis. |
| P3 — oráculo da PTY | FECHADO | scripts/bloco-shell-recuperacao-b14.test.cjs:281–284 exige ausência de e/u e embrulhos[0] === true. |
| Observação LIMPEZA (P3) | FECHADO | scripts/bloco-shell-recuperacao-b14.cjs:170 exige SIM literal; testes :204–214 verificam recusa e execução. |
| Observação localização/runtime (P3) | FECHADO | seção anterior, linha 370: localização dentro da raiz, fora de scripts/lib e runtime externo explicitados. |

### Achados remanescentes

**P2-R1-1 — credenciais e opções ainda vêm do ambiente** — scripts/recuperacao-pagamentos-producao.cjs:132–133. URL sem usuário/senha é aceita e gera strings vazias; pg 8.23.0 usa fallback por valor truthy (node_modules/pg/lib/connection-parameters.js:9–23). Prova offline com new Client(conexao), sem connect: PGUSER/PGPASSWORD sintéticos foram herdados. PGOPTIONS também foi herdado mesmo com destino explícito, resultando em options=-c search_path=outro,public. O alvo de produção preservou host, porta 5432 e TLS, mas não a identidade de sessão nem o schema de resolução. Há SQL não qualificado (recuperacao-modos.ts:86–93, 411) enquanto os marcadores verificam public; se houver tabelas homônimas, essa opção pode desviar a execução para outro schema. Não foi executado SQL para essa prova. Exigir credenciais explícitas válidas e recusar/neutralizar PG* não admitidos antes de criar o Client; options vazio não basta, pois o fallback é por truthiness. Testar também PGPASSFILE/fallback de senha e outros parâmetros de sessão, não apenas host/port.

**P2-R1-2 — porta zero aceita diverge do destino efetivo no descartável** — scripts/recuperacao-pagamentos-producao.cjs:110 e 123. Prova offline: URL postgresql://127.0.0.1:0/db, alvo db@127.0.0.1:0, nome descartável db e sandbox são aceitos. Com PGPORT=5433, new Client(conexao).connectionParameters.port é 5433, embora validarAlvo retorne 0. Sem PGPORT, o fallback é 5432. Host e database permanecem fixos, mas pode atingir outro cluster local com banco homônimo. Produção/staging não aceitam porta zero por comparação exata; não confundir com reaparecimento do bypass remoto original. Exigir porta inteira entre 1 e 65535, e comparar configuração efetiva em teste com PG* divergentes.

**P3-R1-3 — AST ignora formas indiretas de dependência** — scripts/arvore-recuperacao-b14.cjs:61. especificadores retorna [] para const r=require; r('./omitido.cjs') e module.require('./omitido.cjs'); createRequire retorna apenas node:module, omitindo o módulo carregado. import.meta.resolve também é ignorado, embora sozinho resolva, não execute módulo. Assim a alegação de fecho/lista fechada não cobre essas formas. Recusar sintaxes não suportadas ou resolver os casos suportados, com testes. Não encontrei essas formas nos arquivos atuais da árvore; é uma limitação do gerador, não evidência de arquivo faltante nesta entrega.

### Pontos de atenção sem novo bloqueante

- Caminho da URL: database é o pathname decodificado e validado por lista fechada. /db/extra e /db%3Fhost=x foram recusados com ALVO_INVALIDO. Sem connectionString, pg não reinterpreta esse caminho; não há evidência de bypass por pathname. PGHOST divergente não vence o host não vazio.
- E0: ausência de RENDER_GIT_COMMIT recusa com 4. Um Manual Build com SHA arbitrário passa pela desigualdade do bloco, mas codigoNoAr devolve null e a entrada recusa antes de criar Client. A prova offline da matriz confirmou desconhecido recusado e antigo admitido em P0a. Fixar o SHA antigo completo no bloco/entrada e testar o caminho ponta a ponta com Asaas sintético ligado melhora precisão; atualmente a entrada aceita o prefixo 00d3019a. Não tratar a guarda isolada do bloco como bypass operacional demonstrado.
- PTY: se a sentinela observar u, a asserção falha; sem bracketed paste na primeira colagem, a segunda asserção falha. O harness cria ambiente limpo e não injeta set -u herdado; prova o cenário limpo, não preservação de opções arbitrárias. O bind muda bracketed paste no shell do operador, conforme desenho documentado.

Próximo passo: corrigir P2-R1-1/P2-R1-2, completar ou restringir o contrato do AST e submeter nova revisão. Homologação e publicação permanecem pendentes de autorização própria. Este acréscimo documental muda o hash acumulado e o hash deste documento; os cinco scripts revisados e a árvore executável permanecem iguais.

## Revisão independente — incremento 5, correção 2 (28/10/2026)

**Veredito: APROVADO COM RESSALVAS para esta entrega local.** Os dois P2 estão fechados; P3-R1-3 continua parcial. Nenhum P1/P2 novo ou regressão funcional na árvore atual foi demonstrado. Não significa aprovação irrestrita do gerador para fontes futuras, homologação ou autorização de publicação. Código não alterado; somente parecer/documentação.

### Identidade e validação própria

- HEAD `eb1af4262b8c18261626354541107f112d5e5e73`, branch `codex/recuperacao-pagamentos-b14-20261027`, 50 entradas no status. Os seis hashes de arquivos do pedido conferiram antes desta documentação.
- Hash acumulado antes deste parecer: `7675d54526c68e5dfef95abd5def39dd68dd9a5af634d27d41bcae0ae4a499f2`, reproduzido com bytes de `git diff` e dos não rastreados, na ordem do status, excluindo PLANO_RECUPERACAO.
- Árvore `5ca4db2b647a848c3bbbcc57dce4169685015f3f72cd68ef84799114ad3b6cec`: 45 arquivos, 612315 bytes; runtime declarado Node 22.23.2, pg 8.23.0, zod 4.5.4.
- Reexecução independente: entrada 11/11 e blocos 5/5, incluindo PTY real, nenhum pulado. Runtime efetivamente usado nesta revisão: **Node 24.20.0**, não 22.23.2. Os testes adaptam a exigência de Node do bloco ao executável do teste; portanto esse resultado não substitui validação do runtime de destino.
- Primeira tentativa no sandbox: 12/16, quatro EPERM de junções/renomeação, sem falha de asserção funcional. Mesmas suítes repetidas fora do sandbox, com autorização automática, passaram 16/16. Ambiente do processo de teste sem PG*, NODE_PG_FORCE_NATIVE, NODE_OPTIONS e variáveis de aplicação/banco herdadas.
- Provas adicionais offline preservadas em `D:/glass/KidMais Manager/revisao-b14-i5-r2-20261028/provas.cjs` e `resultados.json`: fixture mínima de carregamento e pgpass inteiramente sintético, com abertura de socket bloqueada. Nenhum banco ou serviço externo acessado. PG descartável, CI completo, ESLint e oito mutantes informados pelo autor não foram reexecutados nesta revisão.

### Classificação dos três remanescentes

**P2-R1-1 — FECHADO quanto ao defeito P2.** `scripts/recuperacao-pagamentos-producao.cjs:104,120,142–143,258,267`: recusa PG* mesmo vazia e NODE_PG_FORCE_NATIVE no env recebido e no process.env antes de criar Client; usuário obrigatório e senha obrigatória fora do local; configuração por campos explícitos, sem connectionString. Isso fecha herança de identidade e PGOPTIONS em production/staging. `defaults.user` de USER/USERNAME não substitui usuário não vazio. Senha explícita não nula também evita pgpass fora do local. A exceção local é tratada abaixo, sem reabrir o P2 de produção.

**P2-R1-2 — FECHADO.** `scripts/recuperacao-pagamentos-producao.cjs:119`: porta inteira em 1..65535 antes da confirmação do alvo. Porta zero não alcança o Client; teste passou para recusa de zero e porta efetiva 55498.

**P3-R1-3 — PARCIAL, P3 remanescente.** `scripts/arvore-recuperacao-b14.cjs:64–70`: os exemplos literais apresentados na rodada são recusados, mas a permissão de PropertyAccess sobre require é ampla (não limitada a main/resolve/cache), e os nomes entre colchetes são StringLiteral, não Identifier. Reproduções que carregam de fato `scripts/x.cjs` (resultado 42) mas cuja árvore entregue omite esse arquivo:

```js
module['require']('./x.cjs')
require('node:module')['createRequire'](__filename)('./x.cjs')
require.call(null, './x.cjs')
```

`especificadores` retorna respectivamente `[]`, `['node:module']` e `[]`; `arvore(fixture)` contém somente entrada e package.json. `import.meta['resolve']('./x.cjs')` também passa (resolve, não carrega sozinho). Não foi encontrada ocorrência dessas formas nos 45 arquivos atuais. Logo, limitação real do gerador para evolução futura, sem prova de arquivo ausente nesta entrega. Restringir propriedades de require às exceções declaradas; tratar ElementAccess com nomes literais equivalentes e recusar carregadores computados não determináveis, com testes que verifiquem o fecho da fixture. Alternativamente, explicitar o contrato sintático limitado e manter revisão manual da árvore; não anunciar recusa geral de carregadores indiretos.

### Ressalvas e decisões pedidas

**P3-R2-1 — afirmação sobre senha local é ampla demais.** `scripts/recuperacao-pagamentos-producao.cjs:140–145`: senha vazia vira null em pg; `node_modules/pg/lib/client.js:295–300` então consulta pgpass se houver pedido de autenticação. Mesmo sem PGPASSFILE ou qualquer PG*, o arquivo padrão vem de APPDATA/postgresql/pgpass.conf no Windows ou HOME/.pgpass no Unix (`node_modules/pgpass/lib/helper.js:58–61`). Prova offline chamou `_getPassword` com arquivo sintético e herdou a senha, sem connect. No cluster trust informado não há solicitação de senha, portanto isso não demonstra falha nesse ensaio nem em production/staging (senha obrigatória). Corrigir comentário/documentação e, se o contrato local exigir ausência absoluta de fallback, fornecer uma senha/função explicitamente controlada e testar essa propriedade.

**Recusar qualquer PG* é aceitável como fail-closed.** Pode impedir a operação se o Web Shell tiver qualquer chave desse prefixo, inclusive inócua; isso é incompatibilidade explícita, não conexão silenciosa com sessão diferente. Não consultei o Render e não afirmo que seu ambiente passa. Prefiro manter a recusa ampla nesta ferramenta excepcional: uma lista fechada das chaves de connection-parameters.js/index.js é mais frágil e não contempla sozinha pgpass (PGPASSFILE e caminhos padrão). Não remover variáveis do serviço nem neutralizá-las silenciosamente. Preparação operacional deve verificar presença sem expor valores e tratar eventual incompatibilidade em escopo autorizado.

**Falsos positivos por nome são aceitáveis neste gerador restrito.** `arvore-recuperacao-b14.cjs:60–64` também recusa um identificador inocente como `const createRequire = 3`. Isso afeta fontes futuras, não a árvore atual, que passa. Restringir só a PropertyAccess/Call perderia imports, desestruturação e captura de funções; reduzir falsos positivos corretamente exige analisar vínculos e usos, além de ElementAccess. Não é necessário relaxar essa guarda para aprovar a entrega atual.

Próximos passos: completar/documentar o alcance do AST e corrigir a afirmação de ausência de fallback local; conservar gates operacionais anteriores e validar o runtime fixado antes de homologação autorizada. Este parecer altera somente o hash documental/acumulado, não os cinco scripts nem a árvore executável.
