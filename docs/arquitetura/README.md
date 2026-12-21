# Mapa de arquitetura

Mapa curto do Kidmais Manager (iA.Fest), conferido no código em 10/12/2026. Ele aponta para onde a regra está; não
repete o que o código e os testes já dizem. Quando o código mudar, vale o código. O que não foi conferido está marcado
como **não verificado**.

## 1. Visão em uma página

```text
navegador / WhatsApp / provedores (webhooks) / clientes MCP
        │
        ▼
proxy.ts ─── troca de host, domínio próprio do buffet, política da página embutida (não autentica)
        │
        ▼
app/  ─── páginas (page.tsx) e rotas HTTP (app/**/route.ts); cada rota chama a própria guarda
        │
        ▼
lib/<módulo>  ─── regras de negócio, SQL e integrações
        │
        ├──► PostgreSQL (driver pg, SQL à mão, sem ORM) ─ lib/db/postgres.ts
        └──► integrações externas: Asaas, Meta/WhatsApp Cloud, Gupshup, provedores de IA, e-mail, ViaCEP
```

- [proxy.ts](../../proxy.ts) (o antigo middleware do Next 16) decide só pelo Host e pelo caminho: limpa um termo de
  busca antigo de `/admin/contratos`, aplica a troca de host ([lib/enderecos](../../lib/enderecos)), reescreve domínio
  personalizado do site público ([lib/marketing/dominios](../../lib/marketing/dominios)) e põe a CSP das páginas
  embutidas `/e/...`, a única saída em que consulta o banco. **Não lê sessão nem autentica.**
- Não há Server Actions: o teste de guarda de rotas reprova `"use server"`. As escritas passam por rotas de `app/api`
  (e algumas em `app/b`, área da família).
- O mesmo processo web roda, além das páginas e rotas:
  - três filas opcionais iniciadas em [instrumentation.ts](../../instrumentation.ts), cada uma ligada por variável:
    avisos do comprovante do sinal ([lib/pre-reserva](../../lib/pre-reserva)), fila da Conversions API da Meta
    ([lib/marketing/meta](../../lib/marketing/meta)) e retenção de 30 dias da importação por IA
    ([lib/importacao-contrato](../../lib/importacao-contrato));
  - a espera das gerações de convite em curso no desligamento ([lib/convites/desligamento.ts](../../lib/convites/desligamento.ts));
  - a leitura de PDF da importação, em `worker_threads` ([lib/importacao-contrato/pdf-isolado.ts](../../lib/importacao-contrato/pdf-isolado.ts));
  - tratamento de imagem com `sharp`, geração de convite por IA e rotas de IA com `maxDuration` de 150 s e 300 s.
- Processos separados: crons do Render descritos em [infra/](../../infra) (reconciliação da assinatura em staging e
  production, avisos da assinatura, vigia do arrependimento, manutenção dos créditos em staging). Cada um roda um
  script de [scripts/](../../scripts).
- **O que o repositório descreve do Render é parcial.** [render.yaml](../../render.yaml) descreve só o web de staging
  (plano `starter`, 1 instância, sem disco, `autoDeployTrigger: off`, build pelo `check:v1:static`). O web de production
  não está em nenhum arquivo. Valores reais das variáveis, planos e serviços em production: **não verificado** aqui.

## 2. Camadas e regra de dependência

- `app/` e `components/` chamam `lib/`. A regra de negócio e o SQL moram em `lib/`.
- Infraestrutura (`db`, `http`, `imagens`, `ui`) não importa domínio.
- Componente com `"use client"` não alcança `pg`, `lib/db/postgres`, `server-only`, `next/headers` nem `node:fs`.

Quem cobra: [lib/arquitetura/fronteiras.test.ts](../../lib/arquitetura/fronteiras.test.ts). A dívida de hoje está
congelada em [fronteiras-linha-de-base.json](../../lib/arquitetura/fronteiras-linha-de-base.json) e só pode diminuir:
os pares módulo→módulo (lista `pares`), os imports de infraestrutura para domínio (`dividaInfraestrutura`), os
arquivos de `app/` e `components/` que importam o banco direto (`bancoForaDeLib`) e o tamanho do maior bloco cíclico
(`maiorBlocoCiclico`). As contagens são as dessas listas no JSON (o `fronteiras.test.ts` as imprime no diagnóstico),
não números fixos neste texto. Par novo, ciclo maior ou arquivo novo com banco fora de `lib/` reprova. É
proteção contra piora por descuido, não fronteira de segurança.

Só `contratos` e `pagamentos` têm `index.ts`; os imports entre módulos vão direto aos arquivos.

## 3. Módulos de `lib/`

Os módulos são os da lista `modulos` em `fronteiras-linha-de-base.json` (a contagem é a dessa lista).

| Área | Módulo | O que faz |
|---|---|---|
| Venda e agenda | [agenda](../../lib/agenda) | Agenda do buffet: salões, horários, ocupação do dia. |
| | [disponibilidade](../../lib/disponibilidade) | Datas e horários livres, bloqueios. |
| | [comercial](../../lib/comercial) | Catálogo do buffet: pacotes, preços, adicionais, cardápio, condição de pagamento. |
| | [catalogo](../../lib/catalogo) | Documento público da tabela de pacotes e preços. |
| | [oportunidades](../../lib/oportunidades) | Funil de oportunidades e follow-up comercial. |
| | [fechamentos](../../lib/fechamentos) | Fechamento da venda e propostas. |
| | [festas](../../lib/festas) | A festa contratada e sua formalização. |
| | [clientes](../../lib/clientes) | Cadastro de clientes (CRM), histórico, duplicidade e mesclagem. |
| | [pre-reserva](../../lib/pre-reserva) | Pedido da família pelo site, comprovante do sinal e confirmação. |
| | [area-familia](../../lib/area-familia) | Área da família: acesso por sessão própria às festas dela. |
| Contratos | [contratos](../../lib/contratos) | Contrato: documento, PDF, versões, assinatura e acesso público por token. |
| | [importacao-contrato](../../lib/importacao-contrato) | Importação de contratos de outro sistema (PDF, extração, cota, retenção). |
| Dinheiro | [assinatura](../../lib/assinatura) | Assinatura do buffet no iA.Fest: planos, cobrança Asaas, cancelamento, devolução, avisos. |
| | [pagamentos](../../lib/pagamentos) | Pagamentos das festas: plano de parcelas, recebimentos, estornos, Pix. |
| | [financeiro](../../lib/financeiro) | Contas a receber e a pagar, baixas e resumo financeiro do buffet. |
| | [creditos](../../lib/creditos) | Créditos de IA: carteira, extrato, compra avulsa, franquias. |
| Atendimento e marketing | [whatsapp](../../lib/whatsapp) | Atendimento por WhatsApp (Wall-e) e arquivos do atendimento. |
| | [marketing](../../lib/marketing) | Campanhas, automações, site público, domínios próprios, Meta CAPI. |
| | [convites](../../lib/convites) | Convites de aniversário gerados por IA. |
| | [satisfacao](../../lib/satisfacao) | Pesquisa de satisfação depois da festa. |
| | [site](../../lib/site) | Vitrine do iA.Fest (`/conheca`, `/planos`). |
| | [pagina-embutida](../../lib/pagina-embutida) | Página do buffet embutida no site dele (`/e/...`). |
| | [analytics](../../lib/analytics) | Umami (métricas de visita). |
| | [suporte](../../lib/suporte) | Central de ajuda e canais de suporte. |
| IA | [inteligencia](../../lib/inteligencia) | Assistentes de IA: gateway, política, modelos, ferramentas, copiloto. |
| | [ia-persistencia](../../lib/ia-persistencia) | Uso de modelos, orçamento e operações de IA no banco. |
| | [conhecimento](../../lib/conhecimento) | Corpus de conhecimento textual do canal MCP. |
| | [operacional](../../lib/operacional) | Parâmetros de consumo por empresa (doces e bebidas por convidado). |
| | [agentes](../../lib/agentes) | Só um teste das skills de agentes; sem código de produto. |
| Identidade e acesso | [autenticacao](../../lib/autenticacao) | Sessão administrativa, senha, papéis, empresa ativa. |
| | [acessos](../../lib/acessos) | Convites de usuários, recuperação de senha, limites de origem. |
| | [identidade](../../lib/identidade) | Identificação do cliente por OTP (WhatsApp ou e-mail). |
| | [saas](../../lib/saas) | Prova do tenant (empresa) e provisionamento de empresa. |
| | [cadastro](../../lib/cadastro) | Cadastro público de empresa e documentos legais (termos, privacidade, DPA). |
| | [perfil](../../lib/perfil) | Perfil da empresa: dados públicos, logo, capacidades. |
| | [guarda](../../lib/guarda) | Guarda dos dados dos clientes do buffet: prazos e simulação da anonimização. |
| | [exportacao](../../lib/exportacao) | Exportação dos dados da empresa em ZIP. |
| Plataforma | [db](../../lib/db) | Pool do PostgreSQL, transações e transação com prazo; medição da consulta lenta (6c-1). |
| | [http](../../lib/http) | Guarda administrativa, respostas, origem do cliente, limites públicos. |
| | [log](../../lib/log) | Logger por lista de permissão, contexto da requisição e invólucro `rota()` das rotas (6b-1); tabela de eventos (6b-2b a 6b-2e-2); linhas `[db]` da consulta lenta (6c-1). |
| | [imagens](../../lib/imagens) | Normalização de imagem para WebP. |
| | [ui](../../lib/ui) | Erros de formulário. |
| | [integracoes](../../lib/integracoes) | Gupshup, Meta, servidor MCP e OAuth do canal MCP. |
| | [desenvolvedor](../../lib/desenvolvedor) | Painel da plataforma (operador): empresas, cobrança, créditos, auditoria. |
| | [admin](../../lib/admin) | Navegação do painel administrativo. |
| | [enderecos](../../lib/enderecos) | Troca de host do iA.Fest (usada pelo `proxy.ts`). |
| | [endereco](../../lib/endereco) | Consulta de CEP externa. |
| | [saude](../../lib/saude) | Estado dos componentes para `/api/health`; o sucesso da conferência da Festa vale 5 minutos por processo (dividido com as leituras da tela Convites), e banco e OTP são conferidos a cada chamada. |
| | [config](../../lib/config) | Registro das flags de ambiente (só dados). |
| | [arquitetura](../../lib/arquitetura) | Os testes de arquitetura, seus registros e suas linhas de base. |
| | [promocao](../../lib/promocao) | Só um teste com Postgres da promoção para production; sem código de produto. |

## 4. Isolamento entre empresas e acesso

- **A empresa vem da sessão, não do pedido.** [lib/saas/provar-tenant.ts](../../lib/saas/provar-tenant.ts)
  (`withTenantTransaction`, `executarNoTenant`) prova a empresa dentro da transação: usuário ativo, sessão ainda na mesma
  empresa (`empresa_ativa_id`), membership ATIVA de empresa ATIVA e o papel daquela membership. Um id de empresa vindo da
  página só escolhe entre as memberships do usuário e é recusado se diverge da empresa selecionada na sessão. A
  membership fica travada até o commit e é relida antes dele.
- **Leitura sem trava.** São dois caminhos. O de rota nova do painel, obrigatório para GET/HEAD que não grava nem trava, é
  `withTenantLeitura` ([lib/autenticacao/leitura-do-tenant.ts](../../lib/autenticacao/leitura-do-tenant.ts)): uma
  transação REPEATABLE READ READ ONLY relê a sessão pelo token, recusa se ela mudou desde a guarda (usuário, sessão ou empresa ativa), prova a
  empresa sem travar ninguém e lê tudo no mesmo instantâneo. O resultado é um `TenantLido`, que as funções que gravam não
  aceitam. O marketing usa `rotaMarketingLeitura` e o atendimento, `acessoAtendimentoLeitura`. Quem grava, ou precisa que
  papel e vínculo valham até o commit, segue em `withTenantTransaction`.
  Sessão sem empresa escolhida: a situação comercial da empresa provada é conferida de novo na transação (402), porque os
  vínculos podem ter mudado depois da guarda. Erro de SQL engolido pelo trabalho derruba a leitura (500), em vez de devolver
  resposta parcial: no fim, uma consulta mínima acha a transação abortada (25P02). Só o link público do atendimento pode
  falhar sozinho, num `SAVEPOINT`. A recusa do atendimento é classificada no mesmo instantâneo da prova, pelo parâmetro
  `recusar`. A transação não espera trava, mas a guarda, antes dela, grava
  `ultima_atividade_em` na linha da sessão: um GET espera uma troca de empresa já em curso na **mesma** sessão.
  O caminho antigo (`withTransacaoLeitura` + `executarNoTenantLeitura`, com a sessão consultada na própria transação, sem
  compará-la com a da guarda) continua em
  [reservas-vencendo](../../app/api/admin/contratos/reservas-vencendo/route.ts),
  [previa-revisao-concluida](../../app/api/admin/propostas-fechamento/[id]/previa-revisao-concluida/route.ts),
  [fechamento-administrativo.service.ts](../../lib/fechamentos/services/fechamento-administrativo.service.ts),
  [propostas/servico-admin.ts](../../lib/fechamentos/propostas/servico-admin.ts) e
  [lembrete-painel.ts](../../lib/area-familia/lembrete-painel.ts); não ganha uso novo, e a catraca abaixo não o vê.
  O banco recusa escrita e `FOR UPDATE`/`FOR SHARE` nessa transação (25006, que vira 500), mas **não** recusa
  `pg_advisory_lock`: antes de converter uma rota, siga cada chamada até o SQL. A lista fechada, só do caminho
  novo, está em [lib/arquitetura/leituras-sem-trava.test.ts](../../lib/arquitetura/leituras-sem-trava.test.ts). Ficam travados de
  propósito o painel geral (grava as categorias financeiras padrão) e o GET da disponibilidade (concessão da plataforma
  lida com `FOR SHARE`).
- **A guarda é por rota.** O `proxy.ts` não autentica. Cada `app/**/route.ts` chama uma guarda registrada em
  [lib/arquitetura/guarda-rotas-registro.ts](../../lib/arquitetura/guarda-rotas-registro.ts). A padrão do painel é
  `exigirApiAdminCrmDisponivel` ([lib/http/admin-crm-api.ts](../../lib/http/admin-crm-api.ts)): sessão, empresa da
  página, origem e CSRF fora de GET/HEAD e situação comercial. Há guardas próprias para financeiro, marketing,
  propostas, painel do desenvolvedor, área da família, webhooks (segredo comparado em tempo constante), arquivos públicos
  por token e o canal MCP (Bearer OAuth). As rotas públicas por desenho estão em `ISENTAS`, com categoria e motivo.
- [lib/arquitetura/guarda-rotas.test.ts](../../lib/arquitetura/guarda-rotas.test.ts) exige, para todo handler de
  `route.ts`, a chamada a uma guarda registrada ou a presença em `ISENTAS`; rota de `/api/admin/**` nunca é isenta. Ele
  prova a presença da chamada, não que o papel conferido é o certo. Mexer no registro pede revisão de classe A.
- **Não há RLS no banco como regra geral.** O filtro por `empresa_id` é escrito à mão em cada consulta. Só as três
  tabelas da Meta CAPI (migration 147) têm `ROW LEVEL SECURITY` ligado.

## 5. Fluxos de dinheiro

Assinatura e créditos de IA cobram pelo Asaas; os pagamentos das festas não passam por provedor.
[lib/assinatura/trava-cobranca.ts](../../lib/assinatura/trava-cobranca.ts) é uma trava em código que recusa iniciar a
assinatura quando o deploy indica production ou o ambiente não é reconhecido.

### Assinatura do buffet (Asaas)

- **Começa em** `app/api/admin/assinatura/checkout` (Gestão da empresa) → `iniciarAssinatura` em
  [lib/assinatura/cobranca.ts](../../lib/assinatura/cobranca.ts), que devolve a página de pagamento do Asaas. Cancelamento,
  arrependimento e devolução têm rotas irmãs em `app/api/admin/assinatura/`.
- **Três fases**: transação curta do tenant, chamada ao provedor fora de transação, transação curta que confere e grava.
  Antes do POST de criação grava-se a intenção; com intenção aberta não há outro POST.
- **Só o provedor libera acesso.** O webhook (`app/api/integracoes/asaas/webhook` →
  [lib/assinatura/webhook-asaas.ts](../../lib/assinatura/webhook-asaas.ts)) confere o token em tempo constante, grava só os
  identificadores em `cobranca_eventos` (`ON CONFLICT (provedor, evento_id) DO NOTHING`) e responde 200. O processamento
  ([lib/assinatura/sincronizacao.ts](../../lib/assinatura/sincronizacao.ts)) trava a linha de `empresa_assinaturas`,
  reconsulta o Asaas e aplica o estado lido; o conteúdo do evento nunca vira estado.
- **Reconciliação**: o cron `scripts/assinatura-cron.cjs` corrige o que o webhook não trouxe.
- **Tabelas**: `empresa_assinaturas`, `cobranca_eventos`, `empresa_excecoes_comerciais`, `assinatura_encerramentos`, `auditoria`.
- **Idempotente**: o registro de eventos e a criação (a referência externa é o id da empresa; nova tentativa reencontra
  cliente e assinatura em vez de criar outra).

### Pagamentos e plano financeiro das festas

- **Começa em** `app/api/admin/pagamentos/**` (plano, recebimentos, estornos, comprovantes), no financeiro do contrato
  (`app/api/admin/contratos/[contratoId]/financeiro`) e no Pix da área da família (`app/b/[empresa]/minha-festa/api/pix`).
  Serviços em [lib/pagamentos/services](../../lib/pagamentos/services).
- O buffet registra o que recebeu; não há provedor de pagamento no meio. O Pix é copia e cola gerado localmente
  ([lib/pagamentos/pix](../../lib/pagamentos/pix)).
- **Plano automático**: na assinatura do contrato (OTP ou papel), se `PLANO_FINANCEIRO_AUTOMATICO_ENABLED` for `"true"`,
  [plano-automatico-assinatura.ts](../../lib/pagamentos/services/plano-automatico-assinatura.ts) cria o plano pela regra
  pura de [plano-automatico.ts](../../lib/pagamentos/services/plano-automatico.ts); sem a chave, o plano nasce no botão.
- **Tabelas**: `pagamentos`, `pagamento_planos`, `pagamento_parcelas`, `pagamento_recebimentos`,
  `pagamento_recebimento_alocacoes`, `pagamento_estornos`, `pagamento_devolucoes`, `pagamento_comprovantes`,
  `pagamento_eventos`, entre outras com prefixo `pagamento_`.
- **Idempotente**: recebimento e estorno aceitam chave do cliente, válida só dentro de (empresa, pagamento, operação)
  ([idempotencia.ts](../../lib/pagamentos/services/idempotencia.ts)); repetição com conteúdo diferente é recusada.
- Contas a receber e a pagar do buffet ficam em [lib/financeiro](../../lib/financeiro).

### Créditos de IA

- **Começa em** `app/api/admin/creditos/pedido` → [lib/creditos/compra.ts](../../lib/creditos/compra.ts): só a Gestão,
  senha confirmada há até 5 min; um POST de cobrança avulsa no Asaas, nunca repetido.
- **Criar a cobrança não credita.** O webhook do Asaas e a manutenção levam a
  [lib/creditos/pagamento.ts](../../lib/creditos/pagamento.ts), que trava o pedido, reconsulta o Asaas e credita uma vez
  (um lote de compra por pedido). Estorno e disputa bloqueiam só o que sobrou do lote.
- **Extrato**: [lib/creditos/ledger.ts](../../lib/creditos/ledger.ts), uma linha por lote e operação com chave única
  (`ON CONFLICT DO NOTHING`); um `CHECK` da migration 095 recusa carteira com saldo negativo.
- **Tabelas**: `ia_credito_pedidos`, `ia_credito_cobrancas`, `ia_credito_carteiras`, `ia_credito_lotes`,
  `ia_credito_lancamentos`, `ia_credito_reservas`, `ia_credito_devolucoes`.

## 6. Flags e variáveis de ambiente

- Registro: [lib/config/flags.ts](../../lib/config/flags.ts). Cada flag tem nome, tipo (`trava-de-seguranca`,
  `liberacao-gradual`, `permanente`, `desenvolvimento`, `a-remover`), módulo dono, convenção de valor e data de revisão.
  O arquivo só tem dados: quem lê o valor continua sendo o módulo dono.
- Cada ficha tem também o campo `leitura`, que descreve exatamente como o código lê o valor: `liga` (um valor liga,
  qualquer outro desliga), `invertida` (ligada salvo um valor), `modo` (lista de valores e padrão), cada uma com trim,
  caixa e o que acontece com valor fora da lista; `propria` fica só com quem compara com outra variável ou com uma
  expressão (ex.: dispensa comparada com `RENDER_SERVICE_ID`). Comparação com um texto fixo, mesmo numa constante do dono
  (ex.: `KIDMAIS_STAGING_OTP_DISABLED`, `ORIGEM_CLIENTE_BORDA`), é `liga`, para a conferência da subida acusar grafia
  errada; as condições extras continuam no dono. O texto `convencao` continua para quem lê.
- Leitor único: [lib/config/ler.ts](../../lib/config/ler.ts). `flagLigada(nome, env)` e `modoDaFlag(nome, env)`
  interpretam o valor pela ficha, sem cache. O módulo dono continua com a sua função (`inteligenciaAtiva`,
  `flagsCreditos`...) e a regra de negócio entre flags; só a leitura do valor passa pelo leitor. `lib/config` não importa
  nenhum outro módulo de `lib/` (é infraestrutura em
  [fronteiras-analise.ts](../../lib/arquitetura/fronteiras-analise.ts)). Registro, leitor e conferência são de servidor:
  a regra 6 de [fronteiras.test.ts](../../lib/arquitetura/fronteiras.test.ts) reprova componente `"use client"` que os
  alcance por import de valor (os nomes, as convenções e as notas internas iriam para o JS do navegador). Função pura
  que a tela usa fica num arquivo irmão sem o leitor (ex.: `lib/integracoes/mcp/escopos-conexao.ts`,
  `lib/assinatura/regra-campanha.ts`). Flag em que valor fora da lista é erro do dono
  (ex.: `GUPSHUP_OTP_ENABLED`, `EMAIL_PROVIDER`) não passa pelo leitor: o tipo de `flagLigada` só aceita as que cabem.
- Conferência na subida: [lib/config/subida.ts](../../lib/config/subida.ts), chamada em
  [instrumentation.ts](../../instrumentation.ts). Lista as flags DEFINIDAS cujo valor o dono não reconhece (ex.: `True`
  numa flag de `"true"` exato). Só avisa no log: uma linha por flag com nome e motivo, nunca o valor; sem nenhuma, uma
  linha com a contagem. Não derruba a subida nem muda o que a flag faz.
- As variáveis que não são flags (segredos, URLs, ajustes) estão em `variaveis` de
  [flags-linha-de-base.json](../../lib/arquitetura/flags-linha-de-base.json).
- [lib/arquitetura/flags.test.ts](../../lib/arquitetura/flags.test.ts) reprova variável nova fora do inventário, flag
  sem ficha e arquivo novo de `app/` ou `components/` lendo `process.env`. Catraca do leitor único (regra 8):
  `flagsLidasDireto` da linha de base congela as flags do registro ainda lidas direto do ambiente. Flag fora da lista
  lida direto reprova (migrada que voltou a ser lida direto, ou flag nova que não nasceu no leitor único); flag da lista
  que já não é lida direto reprova pedindo a remoção. A lista só diminui, também no gerador: `flags-gerar.ts --gravar`
  usa a lista gravada como teto e falha, sem gravar, com a mesma mensagem, se houver flag lida direto fora dela. O
  leitor é reconhecido pelo import de `lib/config/ler` (alias conta; função homônima de outra origem não).
- O registro não afirma o valor de nenhuma flag em nenhum ambiente. Para saber, confira no Render.
- Modelo de configuração: [ENV_PRODUCAO_EXEMPLO.txt](../../ENV_PRODUCAO_EXEMPLO.txt).

## 7. Banco e migrations

- SQL à mão sobre `pg`. Pool e transações em [lib/db/postgres.ts](../../lib/db/postgres.ts) (padrão de 30 conexões
  por instância, teto 40, ajustável por `DATABASE_POOL_MAX`). Não há `statement_timeout` global configurado no pool.
- Migrations em [database/migrations](../../database/migrations), nomeadas `AAAAMMDD_NNN_assunto.sql`, com sufixo de
  letra quando há mais de uma no mesmo número (`055a`..`055d`) e alguns números sem arquivo. Ao lado: prechecks e
  postchecks em [database/checks](../../database/checks), reversões em [database/rollback](../../database/rollback) e
  reparos em [database/repairs](../../database/repairs).
- Aplicação é manual, por scripts aplicadores em `scripts/`, e sempre com autorização explícita de Felipe
  ([docs/OPERACAO_AGENTES.md](../OPERACAO_AGENTES.md)). Da 130 em diante, a ordem e o registro no banco
  (`operacao_migration_tentativas`, criada pela 129) passam por
  [scripts/registro-migrations-banco.cjs](../../scripts/registro-migrations-banco.cjs). Arquivo na branch não prova
  aplicação no ambiente.
- **O health não prova mudança de estrutura na hora**: `/api/health` guarda por 5 minutos, em cada processo, o sucesso
  da conferência da Festa ([lib/saude/conferencia-recente.ts](../../lib/saude/conferencia-recente.ts)). Depois de uma
  migration, o 200 só prova a estrutura após 5 minutos ou num processo novo; a prova é a conferência do aplicador e o
  registro de migrations. O mesmo sucesso ([lib/saude/ambiente-festa-recente.ts](../../lib/saude/ambiente-festa-recente.ts))
  serve ao `GET` de `/api/admin/convites/miniatura` e de `/api/admin/convites/biblioteca`, que podem levar até 5 minutos
  para recusar uma estrutura alterada. O `POST` da biblioteca, a geração, o editor, a Festa, a Equipe e os contratos
  conferem a cada operação.
- Não há schema consolidado: o estado do banco é a soma das migrations.
- **Consulta lenta (6c-1, 15/12/2026)**: só medição, sem cancelar nada, para escolher depois o `statement_timeout`
  (6c-2). Cada `query` do executor de `lib/db/postgres.ts` é medida: `via: "pool"` em `db()` (inclui a espera por
  conexão do próprio pool) e `via: "transacao"` no cliente de `withTransaction`/`withTransacaoLeitura`; a obtenção da
  conexão (`getPool().connect()`) de `withTransaction`, `withTransacaoLeitura` e `conexaoDescartavelDoPool` também.
  A partir de `LIMIAR_CONSULTA_LENTA_MS` (500 ms, constante) o observador do processo é chamado
  ([lib/db/observador-de-consulta.ts](../../lib/db/observador-de-consulta.ts), gancho em `globalThis`, sem importar
  `lib/log`); o `instrumentation.ts` instala o de [lib/log/consulta-lenta.ts](../../lib/log/consulta-lenta.ts), que
  grava `[db] consulta lenta {req, rota, ms, via, tipo, consulta, resultado, empresa}` e `[db] espera por conexão
  {req, rota, ms, via, empresa}`. `tipo` é a primeira palavra do SQL (`SELECT|INSERT|UPDATE|DELETE|WITH|outro`),
  `consulta` são 12 hexadecimais do SHA-256 do texto do SQL, `resultado` é `ok`, `erro` ou `cancelada` (57014).
  Nunca o SQL, parâmetros nem mensagem de erro; erro da consulta sobe intacto; falha do observador é engolida. Fora: as
  consultas da conexão descartável (`transacao-com-prazo.ts` não usa o executor), o pool das origens, scripts e crons.

## 8. Testes e CI

- `npm run check:v1:static` ([scripts/regressao-v1-estatica.cjs](../../scripts/regressao-v1-estatica.cjs)): worker de
  PDF atualizado, todos os `*.test.ts` de `app/`, `components/` e `lib/` menos os `*.postgres.test.ts` (lista em
  [scripts/regressao-v1-selecao.cjs](../../scripts/regressao-v1-selecao.cjs)), harness de staging com mocks, ESLint,
  `tsc --noEmit`, `next build` e leitura de PDF no build. Tira dos testes algumas travas e a identidade do deploy.
- [.github/workflows/ci.yml](../../.github/workflows/ci.yml), em PR para `staging`, `main` e `production` e em push em
  `staging`:
  - job `ci`: `check:v1:static`, `production:test` e uma lista de testes `node --test` de scripts (aplicadores de
    migration, blocos de Shell, crons, e-mail, convites), todos com cliente simulado, sem banco;
  - job `b23-bases`: refaz a prova funcional das bases antigas e compara com `docs/evidencias/b23-bases-antigas`.
- [.github/workflows/postgres.yml](../../.github/workflows/postgres.yml): os `*.postgres.test.ts` num PostgreSQL 18
  descartável, em 6 partes, todo dia às 06:00 UTC sobre `staging`, por disparo manual ou em push que muda o próprio gate.
  Em PR para `staging`, `main` e `production`, roda só os testes que o diff alcança
  ([lib/arquitetura/testes-afetados.ts](../../lib/arquitetura/testes-afetados.ts)), de nenhum (check `postgres-pr` verde
  em segundos) até a rodada completa, num job paralelo ao `ci`. Plano em [docs/CI_POSTGRES.md](../CI_POSTGRES.md),
  seção 14.
- Testes de arquitetura, dentro do `check:v1:static`: [fronteiras.test.ts](../../lib/arquitetura/fronteiras.test.ts)
  (imports entre módulos), [guarda-rotas.test.ts](../../lib/arquitetura/guarda-rotas.test.ts) (guarda em toda rota) e
  [flags.test.ts](../../lib/arquitetura/flags.test.ts) (variáveis de ambiente) e
  [testes-afetados.test.ts](../../lib/arquitetura/testes-afetados.test.ts) (seletor dos testes com banco na PR) e
  [testes-orfaos.test.ts](../../lib/arquitetura/testes-orfaos.test.ts) (todo arquivo de teste é executado por algum
  comando: `check:v1:static`, `postgres.yml` ou um passo do `ci.yml`), [erros-no-log.test.ts](../../lib/arquitetura/erros-no-log.test.ts)
  (erro cru no log, seção 9), [console-no-servidor.test.ts](../../lib/arquitetura/console-no-servidor.test.ts)
  (`console.*` no servidor) e [leituras-sem-trava.test.ts](../../lib/arquitetura/leituras-sem-trava.test.ts) (quem pode usar
  `withTenantLeitura`, seção 4). A IA tem ainda o seu
  [lib/inteligencia/arquitetura.test.ts](../../lib/inteligencia/arquitetura.test.ts).
- Catraca do `console.*` no servidor (6b-2a, 12/12/2026): no mesmo alcance de `erros-no-log`
  ([arquivos-do-servidor.ts](../../lib/arquitetura/arquivos-do-servidor.ts): `lib`, `app/api`, todo `route.ts`, páginas e
  layouts de servidor, `instrumentation.ts`, `proxy.ts`; sem testes, `scripts/`, `components/`, `docs/`), conta pela AST
  cada acesso `console.<método>` por arquivo, chamada ou referência (`= console.error`, `console.warn = ...`,
  `console["error"]`); comentário e texto não contam, e o acesso que não dá para contar (`const { error } = console`,
  `console[chave]`, `globalThis.console`) reprova. A [linha de base](../../lib/arquitetura/console-linha-de-base.json)
  tem a contagem de cada arquivo e só diminui: arquivo acima da base, arquivo novo, base acima do real e arquivo que
  sumiu reprovam. Linha de log nova usa `registrar()` de [lib/log/registro.ts](../../lib/log/registro.ts); se for
  inevitável, regenere com `node --experimental-strip-types lib/arquitetura/console-gerar.ts --gravar` e justifique na
  PR. As exceções permanentes (o logger, os funis `erros-do-servidor.ts` e `erros-do-processo.ts` e as ferramentas
  locais de `lib`) ficam em `excecoes` do JSON, com motivo; o gerador as copia sem mudar. Em 12/12: 191 acessos em
  113 arquivos (error 111, warn 55, info 17, log 8), 172 em 104 arquivos na base e 19 nas 9 exceções. Em 13/12,
  depois do piloto da 6b-2b (seção 9): 158 acessos (error 78, warn 55, info 17, log 8), 139 em 77 arquivos na base e
  os mesmos 19 nas 9 exceções. Em 17/12, depois da 6b-2d: 81 em 50 arquivos na base; depois da 6b-2e-1: 75 em 47; depois da 6b-2e-2: 69 em 44.
- Tabela de eventos do logger (6b-2b, 13/12/2026): [lib/log/eventos.test.ts](../../lib/log/eventos.test.ts) reprova
  chamada `registrar(prefixo, evento, ...)` em `app/api` com prefixo ou evento que não seja literal, ou com par que não
  esteja em `EVENTOS` de [lib/log/eventos.ts](../../lib/log/eventos.ts), e confere as 33 linhas do piloto (arquivo,
  prefixo e evento, sem `console` nesses arquivos).
- Testes órfãos (fatia 7c, 11/12/2026): o inventário sai de
  `node --experimental-strip-types lib/arquitetura/testes-orfaos-gerar.ts --inventario` (cada teste e quem o executa).
  Dos 61 que nenhum comando rodava, 26 passaram a rodar no `ci.yml` (um deles consertado; o `registro-migrations-banco.test.cjs`
  voltou depois do conserto do script, abaixo). Os 35 que ficaram fora estão na
  [linha de base](../../lib/arquitetura/testes-orfaos-linha-de-base.json), com classe e motivo: 27 testam script de uso
  único já executado (C), 3 precisam de PostgreSQL descartável (D) e 5 precisam de navegador ou ambiente real (E). A
  classe F (falha por defeito do script testado) está vazia. A lista só diminui: `--gravar` recusa órfão novo. Só conta como execução o arquivo passado ao node (`node --test`, direto ou
  por `npm run`); a lista de arquivos vem do `git ls-files`. Tabela dos 61, resultados e o que não foi verificado:
  [CI_TESTES_ORFAOS_20261211.md](../CI_TESTES_ORFAOS_20261211.md).

## 9. Riscos conhecidos e dívida

- **Instância única.** O web de staging tem 1 instância; o de production não está descrito no repositório. O
  processo web carrega filas, imagem, convite por IA e rotas longas. Há estado em memória que não se divide entre
  instâncias (por exemplo, o limitador do canal MCP e o registro das gerações de convite em curso).
- **Bloco cíclico de 32 módulos** de `lib/`, congelado na linha de base de `fronteiras`.
- **163 arquivos leem `process.env` direto** (linha de base de `flags`); não há leitura única nem validação na subida.
- **Isolamento à mão**: filtro de `empresa_id` em cada consulta, sem RLS geral (seção 4).
- **Observabilidade só de erros, ainda sem estrutura**: o registro é por `console`, sem biblioteca de log. Desde a 6a-1
  (11/12/2026) o NOSSO código manda o erro para o log só por funis explícitos, todos pelo sanitizador único
  `lib/db/erro-seguro.ts`, reexportado para `app/` por
  `lib/http/erros-do-servidor.ts`. **Regra (r5): nenhuma mensagem de erro em texto livre vai ao log; só nome, código,
  local.** Mensagens ecoam valor de entrada, URL com credencial e dado pessoal, e nenhuma máscara fecha todos os casos
  (a máscara de texto foi removida). O sanitizador fecha por LISTA DE PERMISSÃO, com formato estrito por finalidade:
  nome = identificador; código = SQLSTATE (5 caracteres `[0-9A-Z]`) ou código de aplicação/Node
  (`^[A-Z][A-Z0-9_]{2,63}$`, ex.: `FALHA_ENVIO_OTP`, `EPIPE`); severidade; nomes do schema (`schema`, `table`,
  `column`, `dataType`, `constraint`, `routine`) = identificador SQL; `syscall` do Node só de uma lista fechada de
  operações (`read`, `write`, `connect`, `getaddrinfo`...; r6), que separa EPIPE de leitura e de escrita; e `onde` = o
  primeiro quadro da pilha em código do projeto (fora de `node_modules`), como `arquivo:linha` relativo
  (`lib/agenda/servico.ts:42`; grupo de rota como `app/(admin)/page.tsx:42` preservado, r6). Os quadros só são
  lidos DEPOIS do cabeçalho exato `nome: mensagem` da pilha; cabeçalho que não confere (nome que não é identificador,
  mensagem diferente) recusa a pilha inteira, então um quadro forjado dentro da mensagem nunca vira `onde`. Fora do
  formato, ou valor que não é string, o campo é omitido; nada com 8 dígitos seguidos passa. String lançada sai só como
  `{"nome":"string"}`. Nunca mensagem, detail, where, hint, query, parâmetros nem stack. Recusas sem erro que viram 5xx
  (fila cheia e cancelamentos da disponibilidade, configuração ausente em rota pública, 503 do canal MCP, 5xx montado
  pelo serviço dos webhooks Asaas/Resend; r6: 503 da área da família por pepper ausente, envio de código desligado e
  migration 125/156 ausente, por `indisponivelArea` em `lib/area-familia/http.ts`) saem com uma linha de motivo fixo por resposta, sem limitador. Nada
  intercepta o `console`, então nenhuma linha legítima (JSON, texto, id numérico) muda, e referência e digest numéricos
  saem legíveis. O modelo da rota no `onRequestError` passa por formato estrito (segmentos, `[parametro]`, `(grupo)`).
  Os funis: os 500 de cada rota, com a referência na mesma linha; `registrarFalhaDeServico` nos ramos que devolvem
  5xx (erro de serviço reconhecido, tabela ausente 42P01 com o SQLSTATE no log, infraestrutura do MCP, 500/503 fixos de
  `catch` que engoliam a exceção), sem mudar a resposta; `onRequestError` em `instrumentation.ts`, com o MODELO da rota
  (`/api/convites/publico/[token]`; sem modelo, `<sem modelo>`), nunca o caminho concreto; ouvinte de `error` do pool
  principal; e uma linha sanitizada adicional de rejeição não tratada (`[Kidmais processo] rejeição não tratada`), só
  quando o Next já tem ouvinte, sem mudar a vida do processo. A catraca `lib/arquitetura/erros-no-log.test.ts` reprova
  `console.*` novo com erro cru, inclusive `.message`, `.name`, `.code` e `.status` de um identificador de erro (r5),
  em todo o código de servidor: `lib`, `app/api`, todo `route.ts` de `app`, páginas e layouts de servidor, `instrumentation.ts`
  e `proxy.ts` (r6); a linha de base isenta a CHAMADA exata, não o arquivo. Provas em `lib/http/erros-do-servidor.test.ts`: um caso por ramo (linha
  sanitizada, mesma resposta), a varredura dos ramos com status do erro e um processo filho com os ouvintes reais do
  Next e o manipulador real do erro de requisição (`RouteModule.prototype.onRequestError`, que chama o `onRequestError`
  do `instrumentation.ts`); o teste não sobe o servidor HTTP nem o build.
  **6a-2 (12/12/2026), a linha do próprio Next quando o valor é `Error`**: o Next 16.3.4 imprime sozinho, por
  `console`, o erro da requisição, do `after()` e do proxy, a rejeição não tratada e a exceção não capturada, e o
  formatador de `Error` que ele instala em produção copia mensagem, `cause` e propriedades (`detail` do pg inclusive).
  `lib/http/erros-do-processo.ts`, chamado pelo `register()` só com `NEXT_RUNTIME=nodejs` e `NODE_ENV=production`,
  troca esse `Error.prototype[Symbol.for('nodejs.util.inspect.custom')]` por um de lista de permissão,
  `[erro <erroParaLog(this)>]` (vale dentro de `Map`, `cause`, `AggregateError`, subclasse, Proxy de `Error`, objeto
  que herda de `Error.prototype`, `%O`/`%s`). Só isso: nenhum ouvinte de processo é lido, trocado ou reordenado, nenhuma
  chave global do Next é escrita, o `console` não é embrulhado e texto não é mascarado. Se o formatador não puder ser
  instalado (descritor não gravável), sai uma linha fixa (`[Kidmais processo] formatador de erro indisponível: linhas
  de erro do Next sem proteção`) e nada mais muda. `Error.prepareStackTrace` não é tocado (o `onde` de `erroParaLog`
  passou a aceitar o cabeçalho `nome: ` que o do Next escreve para mensagem vazia). `no-throw-literal` e
  `prefer-promise-reject-errors` (`eslint.config.mjs`, regras do ESLint sem informação de tipo) reprovam lançar ou
  rejeitar o que com certeza não é `Error`: literal, texto, objeto e expressão como `"x" + valor`. Identificador,
  chamada e acesso a propriedade passam qualquer que seja o tipo: `throw valor`, `throw f()` e
  `Promise.reject(valor)` com `valor` de tipo desconhecido não são pegos (conferido com o eslint do clone).
  Provas: `lib/http/erros-do-processo.test.ts` (processo filho com os módulos reais do Next contra um controle que
  também instala o registro da 6a-1: fase do `Error` sem o dado; resíduo não-Error igual ao controle; mesma lista de
  ouvintes, sem normalização, e mesmo término; descritor não gravável com o aviso; trava de versão do next 16.3.4 e
  sha256 dos arquivos que sustentam o mapa); fora da CI, `scripts/evidencia-erros-next-start.cjs` (`next build` +
  `next start` de um app mínimo em `.tmp/`, 23 pedidos, cada caso com sentinela própria; grava a evidência mesmo se
  uma etapa falhar, com a etapa, inclusive `error` do `spawn` ou do `listen`; sai com código diferente de zero em etapa
  que falha, server action ausente, `/estado` sem o formatador ou com listas ordenadas e contagens de ouvintes
  diferentes da referência do next start 16.3.4, status ou marcador diferente do esperado, falha de conexão ou resposta
  interrompida, servidor que cai, ou sentinela de caso protegido em qualquer ponto da saída inteira). Na execução de 12/12: página, server action e proxy saem limpos com `Error`,
  objeto e texto (o Next embrulha em `Error`); rota, `after()`, rejeição e exceção fora da requisição saem limpas com
  `Error` e cruas com objeto/texto.
  **Resíduo aceito da 6a-2**: (a) QUALQUER valor não-Error (objeto, texto, Proxy que finge ser `Error`) que chegue
  ao Next sai cru na linha dele quando lançado ou rejeitado em rota, `after()` ou fora da requisição, venha de
  biblioteca ou do nosso próprio código (as regras do eslint só pegam o caso literal; `throw valor` de tipo
  desconhecido passa); (b) erros com formatador próprio (SystemError do Node, classes de bibliotecas
  transitivas não conferidas) e `Error` de outro realm (`vm`) mantêm o formato deles; (c) o texto fixo do Next
  `Failed to handle request for <url>` continua com a URL.
  **Por que a troca de ouvintes saiu (decisão de Felipe, 12/12)**: a r1 e a r2 tentaram também trocar os ouvintes de
  `unhandledRejection`/`uncaughtException` por invólucros que entregassem objeto/texto como texto seguro. O Astra
  reprovou as duas (r1 0/2/5/1, r2 0/2/6/0): mudança de ordem dos ouvintes (a 6a-1 passava à frente do Next), `once`
  nativo que não saía por `removeListener(evento, original)`, retirada parcial sem recompor a fila, e getters de
  `$$typeof` com estado que mudavam a classificação entre a leitura do invólucro e a do Next (vazando `detail`) ou
  mudavam a vida do processo. Cada conserto abria outro caso de vida/morte; o resíduo (a) ficou no lugar. A tentativa
  está nos commits locais `0b6c8699` (r1) e `8d4165c1` (r2) da branch `codex/observabilidade-6a2-20261212`; a de
  proteger o `console` globalmente (reprovada na r3 de outra rodada) na branch local
  `codex/observabilidade-6a2-console-20261211` (97938f57).
  **Varredura da 6a-2 (12/12/2026)**, no código de servidor sem testes (`lib`, `app`, `instrumentation.ts`,
  `proxy.ts`; `*.ts`/`*.tsx` menos `*.test.*`), com `rg`: `util\.(inspect|format)\b|\b(inspect|formatWithOptions)\(`
  não acha nenhum uso (nada nosso imprime `Error` por outro caminho que não o formatador); `\.message\b` acha 148
  ocorrências em 100 arquivos, e `instanceof Error \? [A-Za-z_.]+\.message` 15 em 13. Lidas uma a uma, em 5 pontos a
  `.message` de um erro genérico (que pode ser do pg, com dado) chega a resposta HTTP ou ao banco:
  `lib/comercial/importacao-tabela/servico.ts:291` e `:311` (`passos[].erro` na resposta da importação),
  `lib/pagamentos/services/plano-automatico-assinatura.ts:189` (`mensagem`, com `auditar: true`),
  `lib/identidade/services/identity.service.ts:466` (`causa`) e
  `lib/contratos/services/assinatura-papel-cliente.service.ts:203`. `String\((erro|err|error|e|motivo|falha|causa|reason|excecao)\)`
  acha 4: o mesmo `assinatura-papel-cliente.service.ts:203` e três que não chegam a resposta HTTP nem a banco:
  `lib/db/transacao-com-prazo.ts:105` (o `new Error(String(erro))` só vai para `cliente.release(motivo)`, que o pg usa
  para destruir a conexão; o erro relançado é o original), `lib/fechamentos/harness-054.ts:186` (harness da migration
  054, usado só por `migration-054.postgres.test.ts`: a mensagem vai para o erro de teste e a lista de limpeza) e
  `lib/http/admin-fetch.ts:454` (módulo `'use client'`: valor não-Error rejeitado pelo `fetch` do navegador vira a
  mensagem de `ErroContextoAdmin`, que só aparece na tela ou no estado local da fila de importação). A 6a-2 não altera
  nenhum desses pontos (sem mudar resposta HTTP é regra da fatia): os 5 ficam como pendência fora dela.
  Fora da 6a-1, de propósito: a recusa do salão da preferência em `app/api/fechamentos/route.ts` (409 montado pela
  rota; a falha original já tem linha antes dela); conversões para erro 4xx da IA (`throw`); as recusas anônimas do OAuth
  do MCP (`lib/integracoes/oauth/rotas.ts`), que já saem num agregado por período com a contagem de cada código
  (desenho A10, anterior a esta fatia); o diagnóstico opcional do cluster descartável de teste
  (`lib/comercial/diagnostico-timeout.ts`, `KIDMAIS_DIAGNOSTICO_PG=1`), que registra SQL e mensagem por desenho e não
  roda no servidor; e as CLIs locais da linha de base (`lib/arquitetura/*-gerar.ts`). Na r4 e na r5 passaram pelo
  sanitizador os catch-alls que imprimiam nome ou código sem validação (`lib/acessos/http.ts`, usuários, perfil da
  empresa, festas, cadastro, recuperação de acesso, webhooks Asaas/Resend, automações e contato do Marketing, contagem
  do limite da área da família, rotas e página de `app/b/[empresa]/minha-festa`, assinatura, cobrança, devolução,
  avisos, créditos e franquias, aviso do pool das origens) e, na r6, as rotas de leitura da IA
  (`app/api/admin/inteligencia/modelo-contrato` e `tabela-precos`; `erroParaLog` entrou na lista fechada de imports
  de `lib/inteligencia/arquitetura.test.ts` como infraestrutura sem domínio).
  **6b-1 (12/12/2026), id da requisição, tempo e logger**: o `proxy.ts` grava um id aleatório
  (`crypto.randomUUID()`) no cabeçalho de PEDIDO `x-kidmais-requisicao`, sempre por cima do que o cliente mandou, nos
  dois caminhos que seguem (next e rewrite); nunca vai à resposta. Todo método HTTP de `app/**/route.ts` é
  `export const MÉTODO = rota("<modelo>", handler)` (`lib/log/rota.ts`), aplicado e conferido por
  `scripts/aplicar-rota-observada.mjs` (AST, idempotente, `--conferir`) e travado em
  `lib/arquitetura/guarda-rotas.test.ts` (modelo literal igual ao caminho). O invólucro devolve o MESMO objeto de
  resposta e relança o MESMO erro; abre o contexto (`AsyncLocalStorage` único por processo, em `Symbol.for` no
  `globalThis`) com o id do cabeçalho só no formato exato (senão gera um) e mede o tempo: a partir de 1.000 ms
  (`LIMIAR_LENTA_MS`) imprime `[Kidmais requisição] lenta {req, rota, metodo, status, ms, empresa}`; requisição normal
  não imprime. `withTenantTransaction` e `withTenantLeitura` anotam a empresa comprovada no contexto. Os três funis da 6a (falha de serviço,
  erro não tratado do `apiErrorResponse` e `onRequestError`) ganham `req`/`rota`/`empresa` quando há contexto ou id;
  sem eles, a linha é a mesma da 6a. No `onRequestError` a `rota` vem do modelo do contexto aberto; sem contexto, do
  `routePath` validado do Next; o marcador `<sem modelo>` só sem os dois. O logger (`lib/log/registro.ts`) tira
  `req`, `rota` e `empresa` só do contexto (o aberto, ou o capturado pelo invólucro, que a linha `lenta` passa
  explicitamente); o evento não os informa nem sobrescreve. Do evento aceita só as chaves de uma lista fechada
  (`metodo`, `status`, `ms`, `erro`, cada uma validada pela sua finalidade; valor fora dela vira `[omitido]`) e
  descarta qualquer outra chave; os eventos da 6b-2 declaram as suas chaves numa tabela por evento. O limiar da linha
  `lenta` compara a duração bruta; só o `ms` do JSON é arredondado. Nunca lança e importa só `node:async_hooks` e
  `lib/db/erro-seguro.ts` (roda também fora do Next). Falta: migrar os `console.*` existentes para o logger (6b-2; desde a
  6b-2a a catraca `console-no-servidor.test.ts`, seção 8, impede `console.*` novo) e prazo global de consulta (6c).
  **6b-2b (13/12/2026), tabela de eventos e piloto de `app/api`**: cada evento é o par `prefixo + evento` declarado em
  `EVENTOS` de [lib/log/eventos.ts](../../lib/log/eventos.ts), com as suas chaves na ordem em que saem. O nome da chave
  escolhe o validador, de lista fechada: `erro` (saída de `erroParaLog`), `status` (inteiro), `codigo`
  (`^[A-Z][A-Z0-9_]{0,59}$`, sem 8 dígitos seguidos) e `motivo` (enumeração de literais declarada no evento); `metodo` e
  `ms` só nos três eventos que já existiam (`[Kidmais requisição] lenta`, `[Kidmais requisição] erro não tratado` e
  `[Kidmais processo] rejeição não tratada`, todos com `metodo`, `status`, `ms` e `erro`); só esses três aceitam
  `null` em `metodo`, `status` e `ms` (`aceitaNulo`), nos demais `null` vira `[omitido]`. Não existe validador de texto livre. Valor fora do validador sai
  `[omitido]`, chave não declarada some, evento fora da tabela sai só com `req`/`rota`/`empresa` do contexto. Os
  prefixos da tabela são aceitos por lista (literais, inclusive os que não são `[Kidmais …]`, como `[Festa]` e
  `[Asaas webhook]`); os demais seguem o formato `[Kidmais …]`, e fora dos dois a linha sai como `[Kidmais log]`.
  Nenhum prefixo foi renomeado. O evento é o texto da linha antiga sem o valor variável: `serviço respondeu 503` virou
  `serviço respondeu` com `{"status":503}`; `configuração ausente (503 INDISPONIVEL)` virou `configuração ausente`
  com `status` e `codigo`; as recusas da disponibilidade viraram o evento `recusa` com `motivo` (`fila cheia`,
  `pedido cancelado antes da admissão`, `consulta cancelada pelo cliente`), `status` e, na fila cheia, `codigo`. As
  linhas antigas sem texto depois do prefixo (`[PerfilEmpresa]`, `[UsuariosAdmin]`, `[Revisão comercial]`, `[Festa]`)
  ganharam o evento `erro não tratado`. O piloto migrou 33 linhas `console.*` de 27 arquivos de `app/api` para
  `registrar(..., "erro")`; as 14 restantes de `app/api` (composições da IA, `acesso/recuperacao`, `cadastro`, `health`,
  webhooks Gupshup/Meta, MCP, autenticação, modo do modelo do WhatsApp) ficam para depois. Só a linha de log mudou:
  resposta HTTP e fluxo são os de antes (provas em `lib/http/erros-do-servidor.test.ts`).
  **Como declarar evento novo**: (1) acrescente em `EVENTOS` o `{ prefixo, evento, chaves }` com literais (e `motivos`
  se houver `motivo`); (2) chame `registrar("<prefixo>", "<evento>", { ... }, nivel)` com os mesmos literais, passando o
  erro cru em `erro` (quem sanitiza é o logger) e nunca texto livre; (3) se a linha substitui um `console.*`, regenere a
  catraca com `console-gerar.ts --gravar` (o total só cai). `lib/log/eventos.test.ts` reprova par fora da tabela,
  prefixo ou evento não literal e qualquer forma de alcançar `registrar` que não seja chamada direta do import nomeado
  (inclusive renomeado) ou de namespace, por alias `@/` ou caminho relativo (reexport, atribuição, `require`, colchetes).
  **6b-2c (13/12/2026), Área da família e assinatura/cobrança/créditos**: mais 37 linhas `console.*` em 21 arquivos
  passaram a `registrar()`: 13 da Área da família (`app/b/[empresa]/minha-festa`, rotas e `page.tsx`, e
  `lib/area-familia/http.ts`) e 24 de `lib/assinatura` e `lib/creditos`. Prefixos mantidos e acrescentados à tabela:
  `[limite no banco]`, `[assinatura]`, `[avisos da assinatura]`, `[cobrança]`, `[creditos]`, `[franquias]` e
  `[trava cobrança]` (`[Kidmais Área da família]`, `[Asaas webhook]` e `[Resend webhook]` já estavam). O evento é o texto
  fixo de antes, sem o valor variável e com ` - ` no lugar de parênteses, `;` e `:` (o formato do evento só aceita letras,
  dígitos, espaço, `_` e `-`, até 60 caracteres; ex.: `intenção não registrada; a sincronização segue` virou `intenção não
  registrada - a sincronização segue`). Quatro não cabem inteiros nos 60 caracteres e foram encurtados: `CREDITOS_ASAAS_CONTA
  inválida: eventos de créditos não processados.` virou `eventos não processados - CREDITOS_ASAAS_CONTA inválida`
  (também porque o evento começa por minúscula); `evento não processado agora; fica FALHOU para nova tentativa.` virou
  `evento não processado agora fica FALHOU para nova tentativa`; `resultado da criação da cobrança não gravado` perdeu
  `(reconciliação procura pela referência)`; `resultado do estorno não gravado - fica EM_CURSO` perdeu `para conferência
  manual`. A parte variável só ficou quando o tipo já era união de literais e foi para `motivo`, com a enumeração igual
  ao tipo (`MOTIVOS_*` em `lib/log/eventos.ts`; desde a 6b-2c a enumeração aceita também códigos em maiúsculas, como
  `COMPENSADA`). `ponto` da trava e `oQue` da devolução são `string` e saíram da linha (as funções da trava seguem com
  `ponto: string`). `indisponivelArea` passou a receber o tipo fechado `MotivoIndisponivelArea` (`pepper da identidade
  ausente`, `envio de código indisponível`, `ações da família indisponíveis - migration 125 ausente`, `troca de festa
  indisponível - migration 156 ausente`) e grava o evento
  `[Kidmais Área da família] indisponível` com `motivo` e `status`. Evento pode declarar zero chaves (linha sem valor
  variável). As quatro linhas de `page.tsx` rodam numa página, que não passa por `rota()`: saem sem `req`, `rota` e
  `empresa`. A regra de `lib/log/eventos.test.ts` (par declarado, literais) passou a valer em todo arquivo do servidor
  (`arquivosDoServidor`), com uma exceção declarada pela AST, sem número de linha (`lib/log/rota.ts`, que passa as constantes `PREFIXO_REQUISICAO` e
  `EVENTO_LENTA` da linha `lenta`; o par resultante também é conferido contra a tabela). Catraca
  do `console.*`: de 139 acessos em 77 arquivos para 102 em 56. Nova dependência declarada na catraca de fronteiras:
  `area-familia`, `assinatura` e `creditos` -> `log`. Fora: `scripts/` (o `[creditos]` de
  `scripts/assinatura-reconciliar.cjs` segue igual), WhatsApp, IA/MCP, convites, infra da 6a e as avulsas.
  **6b-2d (17/12/2026), atendimento no WhatsApp**: mais 21 linhas `console.*` de `[Atendimento WhatsApp]` passaram a
  `registrar()`, no mesmo nível de antes: 13 do `worker.ts`, 3 de `multiempresa.ts`, 1 de `erros.ts`, 1 de
  `walle/porta.ts` e 1 de `walle/teste.ts` (`lib/whatsapp/atendimento`), mais 2 de
  `app/api/admin/inteligencia/whatsapp/modelo.ts`. Duas chaves novas: `falha`, o motivo que o atendimento já reduz a
  código (`motivoSeguro`, causas do áudio, da transcrição e do funil): até 120 caracteres, partes `[A-Z0-9_]+` separadas
  por `:` (`ATENDIMENTO_MODELO_INDISPONIVEL:HTTP_4XX`, `SQLSTATE_23505`, `23505`) ou `ERRO_<NomeDoErro>`, sem 8 dígitos
  seguidos; e `quantidade`, inteiro de 0 a 9999. `codigo` não servia: não aceita `:` nem `ERRO_TypeError`. `motivo` tem
  lista fechada em `status não aplicado`, `entrada cancelada pelo portão` (`cancelarEntrada` passou a receber a união) e
  `modo modelo pedido - modo efetivo em regras`. O que a equipe faz depois (`tenta de novo`, `atribuir à mão`) saiu do
  texto da linha. Um teste lê das fontes as causas do modelo, da transcrição, do download e do worker e reprova se alguma
  sair `[omitido]`. Linha do worker em segundo plano, fora de `rota()`, sai sem `req`, `rota` e `empresa`. Catraca do
  `console.*`: de 102 acessos em 56 arquivos para 81 em 50. Fora: webhooks Gupshup/Meta, IA/MCP, convites, infra da 6a e
  as avulsas.
  **6b-2e-1 (17/12/2026), canal MCP e OAuth**: mais 6 linhas `console.*` de `[Kidmais MCP]` passaram a `registrar()`, no
  mesmo prefixo e nível de antes: 3 de `lib/integracoes/mcp/servidor.ts`, 1 de `app/api/mcp/dependencias.ts`, 1 de
  `lib/integracoes/oauth/conexoes.ts` e 1 de `lib/integracoes/oauth/identidade-sessao.ts`. Nenhuma chave nova. Eventos:
  `canal indisponível - 503` (`motivo` e `erro`; o "(503)" do texto antigo virou " - 503", porque o formato do evento
  não aceita parênteses), com `motivo` de `MOTIVOS_MCP_INDISPONIVEL`: `CANAL_DESLIGADO`, `LEITURAS_NO_TETO`,
  `SCHEMA_AUSENTE`, `VERIFICACAO_FALHOU` e `VERIFICACAO_INDISPONIVEL`, os códigos que substituem os 5 textos de antes
  (`indisponivel()` passou a receber essa união); `transporte respondeu` (`status`); `auditoria não gravada`
  (`motivo` e `codigo`), com `motivo` de `MOTIVOS_CAPACIDADE_MCP`, os 13 nomes de ferramenta da união fechada
  `EventoFerramenta["capacidade"]` (um teste confere que a lista é igual à do tipo); `falhas registradas indisponíveis` e
  `identidade indisponível` (`motivo`), com as 6 categorias de `categoriaDaFalhaDeLeitura` em
  `CATEGORIAS_FALHA_DE_LEITURA`, de onde `conexoes.ts` deriva o tipo de retorno (a constante mora em `lib/log/eventos.ts`
  porque `conexoes.ts` importa o logger). As respostas HTTP, inclusive o corpo do 503, não mudam. Nova dependência
  declarada na catraca de fronteiras: `integracoes -> log`. Catraca do `console.*`: de 81 acessos em 50 arquivos para 75
  em 47; o total do inventário (94, com as exceções) passou abaixo de 100, e o piso de sanidade do teste caiu para 50. Os 3
  `console.warn` que sobram em `servidor.ts` são de `semAvisoDeRespostaJson`, que filtra um aviso exato do SDK. Fora:
  o agregado `[Kidmais MCP OAuth] recusas anônimas` de `oauth/rotas.ts`, as linhas da IA, webhooks e Meta.
  **6b-2e-2 (18/12/2026), leitura de documentos pela IA, resposta sem texto e lead público**: mais 6 linhas
  `console.warn` passaram a `registrar()`, no nível `aviso`: 4 de `lib/inteligencia/documentos/validar-leitura.ts` e 1 de
  `lib/inteligencia/modelos/openai-compativel.ts`, no prefixo `[Kidmais IA]`, e o padrão do parâmetro `log` de
  `lib/marketing/meta/lead-publico.ts`, no prefixo `[meta]` (quem injeta `log` continua recebendo o texto de antes).
  Nenhuma chave nova. Eventos: `leitura fora do formato` (`motivo`, `codigo`, `falha` e `quantidade`), com `codigo` da
  etapa (`JSON`, `SCHEMA` ou `APARAR`); `leitura aparada ao limite` (`motivo`, `falha` e `quantidade`); `resposta sem
  texto` (`motivo` e `quantidade`); e `lead do pedido público não registrado` (sem chaves). O `motivo` da leitura é o
  rótulo do documento, de `ROTULOS_LEITURA_DOCUMENTO` (`modelo de contrato` e `tabela de preços`), de onde
  `validarLeitura` deriva o tipo do parâmetro `rotulo`. O da resposta sem texto é o `finish_reason` do provedor, de
  `MOTIVOS_RESPOSTA_SEM_TEXTO` (`stop`, `length`, `content_filter`, `tool_calls` e `function_call`); outro valor ou
  ausente vira `[omitido]`, e `quantidade` leva os tokens de saída. Nas etapas `JSON` e `APARAR`, `quantidade` é o tamanho
  do texto. Na etapa `SCHEMA`, `quantidade` passa a ser o total de problemas do zod e o tamanho do texto sai da linha;
  `falha` leva o 1º problema. Na linha aparada, `falha` leva o 1º caminho aparado e `quantidade` o total de caminhos. A
  conversão do caminho (`falhaDoCaminho`, exportada e testada) junta o código do zod e as partes do caminho com `:`, em
  maiúsculas, tira os índices numéricos, troca outro caractere por `_` (uma chave literal com ponto, como `a.b`, fica uma
  parte só, `A_B`) e corta na última parte inteira que cabe em 120 caracteres (ex.: `TOO_BIG:PACOTES:SELO`,
  `INVALID_VALUE:PACOTES:COBRANCA`). O que ainda não passar no formato `FALHA` sai `[omitido]` pelo validador: mais de 120
  caracteres sem `:` para cortar, ou 8 dígitos seguidos. `quantidade` acima de 9999 (tamanho do texto ou tokens de saída)
  sai `[omitido]`, limite aceito nesta fatia. `[meta]` entrou na lista de prefixos declarados nesta fatia; é o prefixo que
  a linha antiga já usava, sem renomear. Os caminhos e os problemas por extenso saíram
  da linha. Novas dependências declaradas na catraca de fronteiras: `inteligencia -> log` e `marketing -> log`; a lista
  de imports permitidos de `lib/inteligencia` (`arquitetura.test.ts`) ganhou `registrar`, `ROTULOS_LEITURA_DOCUMENTO` e
  `TAMANHO_MAXIMO_FALHA`. Catraca do `console.*`: de 75 acessos em 47 arquivos para 69 em 44.
- **Sem schema consolidado** do banco (seção 7).
- **Testes com Postgres na PR por seleção**, não a rodada inteira (seção 8): a seleção segue imports e caminhos lidos
  como texto, e tem buracos conhecidos (docs/CI_POSTGRES.md, seção 14.5). A rodada completa continua à noite.
- **35 testes fora de qualquer comando**, listados com motivo na linha de base de `testes-orfaos` (seção 8). Os 27 de
  uso único (C) esperam decisão de Felipe sobre apagar. Os 3 de PostgreSQL (`scripts/registro-migrations-banco.*`) são
  `.cjs` em `scripts/` e o executor do `postgres.yml` só varre `.ts` em `app/`, `components/` e `lib/`. O teste sem banco
  do mesmo script (antes F, cancelado no Node 22) voltou ao `ci.yml` em 11/12: os prazos do script deixaram de usar
  `unref` e o CLI ganhou uma rede de segurança que nunca sai 0 sem resultado
  ([CI_TESTES_ORFAOS_20261211.md](../CI_TESTES_ORFAOS_20261211.md), classe F).

## 10. Onde achar o resto

A pasta [docs/](..) é, na maior parte, uma sequência de registros datados (`*_AAAAMMDD.md`). Por assunto:

- **Operação e produção**: [OPERACAO_AGENTES.md](../OPERACAO_AGENTES.md),
  [OPERACAO_V1_PRODUCAO.md](../../OPERACAO_V1_PRODUCAO.md),
  [REGRESSAO-V1-HOMOLOGACAO.md](../../REGRESSAO-V1-HOMOLOGACAO.md), [HANDOFF_V1_PRODUCAO.md](../HANDOFF_V1_PRODUCAO.md),
  [PROMOCAO_UNICA_PRODUCTION_20261112.md](../PROMOCAO_UNICA_PRODUCTION_20261112.md),
  [DEPLOY_BUILD_20261023.md](../DEPLOY_BUILD_20261023.md), [CI_POSTGRES.md](../CI_POSTGRES.md),
  [scripts/production/README.md](../../scripts/production/README.md). Registros de migration em
  `docs/APLICADOR_*`, `docs/APLICAR_*` e `docs/MIGRATIONS_*`.
- **WhatsApp e atendimento**: [WALL_E_ATENDIMENTO.md](../WALL_E_ATENDIMENTO.md),
  [WHATSAPP_POR_EMPRESA_20261016.md](../WHATSAPP_POR_EMPRESA_20261016.md),
  [WHATSAPP_ROTEIRO_HOMOLOGACAO.md](../WHATSAPP_ROTEIRO_HOMOLOGACAO.md) e os demais `docs/WHATSAPP_*`.
- **IA**: [IA_V1_ARQUITETURA.md](../IA_V1_ARQUITETURA.md), [IA_V1_SEGURANCA.md](../IA_V1_SEGURANCA.md),
  [MCP_ASSINATURAS_V1.md](../MCP_ASSINATURAS_V1.md), [ia-benchmark/](../ia-benchmark).
- **Dinheiro**: [FINANCEIRO_V1.md](../FINANCEIRO_V1.md),
  [PROPOSTA_VENDA_ASSINATURA_20261006.md](../PROPOSTA_VENDA_ASSINATURA_20261006.md),
  [PACOTES_CREDITOS_IA_20261022.md](../PACOTES_CREDITOS_IA_20261022.md) e os `docs/RENOVACAO_*`.
- **LGPD e privacidade**: [lgpd/INDICE.md](../lgpd/INDICE.md),
  [PRIVACIDADE_META_20261015.md](../PRIVACIDADE_META_20261015.md),
  [PRIVACIDADE_ATENDIMENTO_D1_D4.md](../PRIVACIDADE_ATENDIMENTO_D1_D4.md).
- **UX**: [ux/admin-v1/](../ux/admin-v1), [UX_CONTRATOS_PERFIL.md](../UX_CONTRATOS_PERFIL.md) e os `docs/MARKETING_UX_*`.
- **Módulos específicos**: [modulos/](../modulos).
- **Evidências** de homologação e execução: [evidencias/](../evidencias) (só leitura; não editar).
- **Histórico** da construção da V1: [historico/README.md](../historico/README.md).
- Textos de ajuda lidos pelo produto: [conhecimento/](../../conhecimento).
