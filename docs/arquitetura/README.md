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
304 pares módulo→módulo, 11 imports de `http` para domínio, 55 arquivos de `app/` e `components/` que importam o banco
direto e um bloco cíclico de 32 módulos. Par novo, ciclo maior ou arquivo novo com banco fora de `lib/` reprova. É
proteção contra piora por descuido, não fronteira de segurança.

Só `contratos` e `pagamentos` têm `index.ts`; os imports entre módulos vão direto aos arquivos.

## 3. Módulos de `lib/`

Os 50 módulos são os de `modulos` em `fronteiras-linha-de-base.json`.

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
| Plataforma | [db](../../lib/db) | Pool do PostgreSQL, transações e transação com prazo. |
| | [http](../../lib/http) | Guarda administrativa, respostas, origem do cliente, limites públicos. |
| | [imagens](../../lib/imagens) | Normalização de imagem para WebP. |
| | [ui](../../lib/ui) | Erros de formulário. |
| | [integracoes](../../lib/integracoes) | Gupshup, Meta, servidor MCP e OAuth do canal MCP. |
| | [desenvolvedor](../../lib/desenvolvedor) | Painel da plataforma (operador): empresas, cobrança, créditos, auditoria. |
| | [admin](../../lib/admin) | Navegação do painel administrativo. |
| | [enderecos](../../lib/enderecos) | Troca de host do iA.Fest (usada pelo `proxy.ts`). |
| | [endereco](../../lib/endereco) | Consulta de CEP externa. |
| | [saude](../../lib/saude) | Estado dos componentes para `/api/health`. |
| | [config](../../lib/config) | Registro das flags de ambiente (só dados). |
| | [arquitetura](../../lib/arquitetura) | Os três testes de arquitetura e suas linhas de base. |
| | [promocao](../../lib/promocao) | Só um teste com Postgres da promoção para production; sem código de produto. |

## 4. Isolamento entre empresas e acesso

- **A empresa vem da sessão, não do pedido.** [lib/saas/provar-tenant.ts](../../lib/saas/provar-tenant.ts)
  (`withTenantTransaction`, `executarNoTenant`) prova a empresa dentro da transação: usuário ativo, sessão ainda na mesma
  empresa (`empresa_ativa_id`), membership ATIVA de empresa ATIVA e o papel daquela membership. Um id de empresa vindo da
  página só escolhe entre as memberships do usuário e é recusado se diverge da empresa selecionada na sessão. A
  membership fica travada até o commit e é relida antes dele.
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
- Não há schema consolidado: o estado do banco é a soma das migrations.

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
  comando: `check:v1:static`, `postgres.yml` ou um passo do `ci.yml`). A IA tem ainda o seu
  [lib/inteligencia/arquitetura.test.ts](../../lib/inteligencia/arquitetura.test.ts).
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
  **6a-2 (12/12/2026), a linha do próprio Next**: o Next 16.3.4 imprime sozinho o erro da requisição (antes do
  `onRequestError`), o erro do `after()` e do proxy, a rejeição não tratada e a exceção não capturada (às vezes em duas
  linhas: `console.error` do process-error-handlers e `uncaughtException: ` do router-server). Sem embrulhar o
  `console` e sem máscara de texto, `lib/http/erros-do-processo.ts`, chamado pelo `register()` só com
  `NEXT_RUNTIME=nodejs` e `NODE_ENV=production`, faz duas coisas. (1) Troca o
  `Error.prototype[Symbol.for('nodejs.util.inspect.custom')]` (o do Next copiava todas as propriedades, `detail`
  inclusive) por um formatador que devolve `[erro <erroParaLog(this)>]`: qualquer `Error` impresso por
  `console`/`util.inspect`, dentro de `Map`, `cause` ou `AggregateError`, sai pela mesma lista de permissão.
  `Error.prepareStackTrace` não é tocado (o `onde` aceita o cabeçalho `nome: ` que o do Next escreve para mensagem
  vazia). (2) Troca ouvintes de `unhandledRejection`/`uncaughtException` por invólucros que chamam o MESMO original
  com o valor ajustado: `Error` igual, postpone do React igual, o resto (objeto, texto, Proxy, `Error` de outro realm)
  vira `[valor não-Error] <erroParaLog(valor)>`. O invólucro lê `$$typeof` uma vez (como o `isPostpone` do Next); se
  a leitura lançar, a mesma exceção sobe e o original não é chamado (o do Next lançaria ali, antes de imprimir): o
  valor cru nunca é entregue depois de uma leitura que lançou. Em `uncaughtException` (evento nativo) todos os que
  não são nossos são trocados, `once` continua `once`, e cada invólucro guarda o original em `.listener`, de modo que
  `process.removeListener(evento, original)` de quem registrou continua funcionando. Na fila privada do filtro de
  rejeições do Next só o ouvinte do PRÓPRIO Next (o da chave global `Symbol.for('next.unhandledRejectionListener')`)
  é trocado, e só quando depois dele não há ouvinte de terceiro (o invólucro entra no fim da fila e só pode passar à
  frente dos nossos; a fila não expõe `once` e tira por `lastIndexOf`); a chave passa a apontar para o invólucro (o
  manipulador de rota reinstala o ouvinte do Next a cada requisição e, senão, o original voltava cru e em dobro).
  Ordem de toda troca: os invólucros entram ANTES de qualquer original sair; se um não entra, saem só os que entraram;
  nenhum caminho termina com menos ouvintes. O que o original lança continua lançando. Se o formatador não puder ser
  instalado (descritor não gravável), os invólucros entregam também o `Error` como texto (`[erro <erroParaLog>]`) e
  sai uma linha fixa: `[Kidmais processo] formatador de erro indisponível: linhas de requisição do Next sem
  proteção`. O ouvinte `uncaughtException` do router-server (`logError`) é instalado
  numa cadeia de microtarefas paralela ao `register()` (o construtor do NextNodeServer dispara o `prepare()` sem
  esperar); uma segunda passada idempotente em `setImmediate` sempre o encontra. `no-throw-literal` e
  `prefer-promise-reject-errors` no `eslint.config.mjs` impedem o nosso código de lançar ou rejeitar não-Error.
  Provas: `lib/http/erros-do-processo.test.ts` (unitários, processo filho com os módulos reais do Next contra um
  controle, com saída inteira sem o e-mail sintético, mesmo código de saída, vida e ordem dos ouvintes, e trava de
  versão: next 16.3.4 e sha256 dos arquivos que sustentam o desenho); fora da CI,
  `scripts/evidencia-erros-next-start.cjs` (`next build` + `next start` de um app mínimo em `.tmp/`; rota,
  página, server action, `after()`, proxy e lançamentos fora da requisição; sai com código diferente de zero se o
  `/estado` não mostrar a instrumentação ativa, faltar uma das três server actions, um pedido não chegar ao status e
  ao marcador esperados, a conexão falhar, o servidor cair ou houver dado sintético fora dos resíduos (a) declarados).
  **Varredura da 6a-2 (12/12/2026)**, no código de servidor sem testes (`lib`, `app`, `instrumentation.ts`,
  `proxy.ts`; `*.ts`/`*.tsx` menos `*.test.*`), com `rg`: `util\.(inspect|format)\b|\b(inspect|formatWithOptions)\(`
  não acha nenhum uso (só o símbolo em `lib/http/erros-do-processo.ts`), ou seja, nada nosso imprime `Error` por outro
  caminho que não o formatador; `\.message\b` acha 148 ocorrências em 100 arquivos, e
  `instanceof Error \? [A-Za-z_.]+\.message` 15 em 13. Lidas uma a uma, em 5 pontos a `.message` de um erro genérico
  (que pode ser do pg, com dado) chega a resposta HTTP ou ao banco: `lib/comercial/importacao-tabela/servico.ts:291`
  e `:311` (`passos[].erro` na resposta da importação), `lib/pagamentos/services/plano-automatico-assinatura.ts:189`
  (`mensagem`, com `auditar: true`), `lib/identidade/services/identity.service.ts:466` (`causa`) e
  `lib/contratos/services/assinatura-papel-cliente.service.ts:203`. A 6a-2 não os altera (sem mudar resposta HTTP é
  regra da fatia): ficam como pendência fora dela.
  **Resíduo aceito da 6a-2**: (a) valor não-Error lançado DENTRO de rota ou `after()` sai cru na linha do Next (ele
  imprime o valor direto com `console.error`; página, server action e proxy embrulham em `Error` e saem limpos); só
  código de terceiros lança assim, porque o nosso passa pelas duas regras do eslint; (b) `Error` de outro realm
  (`vm`) impresso direto pelo Next e erros com formatador próprio (SystemError do Node, classes de bibliotecas
  transitivas não conferidas) mantêm o formato deles; (c) ouvinte de processo instalado depois da segunda passada não
  é envolvido; (d) o texto fixo do Next `Failed to handle request for <url>` continua com a URL; (e) ouvintes de
  terceiros na fila privada do filtro de rejeições do Next não são envolvidos (recebem o valor cru, como hoje), e o
  do Next também não quando houver terceiro depois dele; (f) depois da troca, os nossos ouvintes (registro da 6a-1)
  rodam antes dos invólucros, e não depois; (g) `once` nativo de terceiro, já envolvido, não sai por
  `removeListener(evento, original)` (sai pelo próprio disparo); (h) getter de `$$typeof` com estado que responda
  diferente na segunda leitura: para `Error` e postpone o original lê de novo. A tentativa de
  proteger o `console` globalmente (reprovada na r3 do Astra) está guardada na branch local
  `codex/observabilidade-6a2-console-20261211` (97938f57).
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
  de `lib/inteligencia/arquitetura.test.ts` como infraestrutura sem domínio). Falta: sem id de requisição, tempo nem log estruturado (6b)
  e sem prazo global de consulta (6c).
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
