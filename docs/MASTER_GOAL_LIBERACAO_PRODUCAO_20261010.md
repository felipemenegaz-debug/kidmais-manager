# Master goal — liberar o site de venda do Kidmais Manager em produção

Pedido de Felipe · Preparado em 10/10/2026 · Fuso America/Sao_Paulo.

## Instrução para o agente executor

Conclua o site de venda integrado ao Kidmais Manager, desde a recuperação da homologação interrompida até a publicação comercial aprovada em produção. Avance autonomamente em análise, implementação, testes locais e preparação dos pacotes. Não pare em sugestões quando houver trabalho autorizado que possa executar. Preserve dados, acessos e condições da Kidmais Festas e das empresas existentes.

O objetivo é a liberação comercial completa, com cadastro, teste, contratação, cobrança, planos e renovação funcionando. Uma página institucional publicada com cadastro desativado não conclui este goal. Funcionalidades adiadas por decisão explícita de Felipe devem sair das promessas comerciais ou aparecer como “Em breve”.

Este documento é um plano de execução, não uma autorização genérica para operações externas. Reutilize aprovações válidas para a mesma ação, alvo e candidata. Para operações novas, prepare o resultado revisável antes de pedir autorização. Siga `docs/OPERACAO_AGENTES.md`.

## Estado inicial e impedimento imediato

O último relato do executor, fornecido por Felipe, registra:

- Código aprovado para a tentativa O1–O5: `12ac74f20943dfe629ed3c32e95b53b0431dc1ca`; commit de documentação/deploy `235b0827481c4c27c90abcbce92e845a1f1e78d6`.
- O1: as duas variáveis estavam ausentes; registro salvo no disco persistente. Foram definidas `COTACAO_PUBLICA_POR_EMPRESA=true` e `ASSINATURA_PLANOS_ATIVOS=true`.
- A alteração de variáveis iniciou automaticamente o deploy `dep-db50835ckfvc738gaf9g`. Ele substituiu O2; não disparar deploy duplicado. Segundo o relato, ficou LIVE e health respondeu 200.
- O3: backup/PITR de staging conferido. O aplicador parou na conferência da conexão, porque `pg_stat_ssl.ssl=false`, antes dos prechecks e de qualquer migration. 076/077 não aplicadas. Existe arquivo de estado da tentativa com essa falha.
- O4 não executada; O5 não concluída. As duas chaves permanecem ligadas segundo o relato. Produção não alterada.
- A trava existente aceita a configuração privada sem TLS em staging, mas o aplicador/executor exigem TLS incondicionalmente. Diagnosticar pelo código e por metadados antes de corrigir; não mudar TLS, rede ou credenciais para contornar o erro.

Esses são resultados relatados, não uma nova verificação remota. Revalidar o estado atual e registrar data, commit e ambiente. O deploy `6825d3d` citado nas mensagens anteriores era de staging, não de produção.

## Alvos e proteção do workspace

| Alvo | Identificação |
|---|---|
| Repositório | `felipemenegaz-debug/kidmais-manager` |
| Checkout principal com histórico/documentos locais | `D:/glass/KidMais Manager/kidmais-manager-site-venda-20261008`, branch `codex/site-venda-20261008` |
| Branch de homologação | `staging`; trabalhar na worktree já usada pelo executor, após conferir seu caminho e estado |
| Workspace Render | `tea-daidbj95efls73d2bcf0` |
| Web staging | `srv-daif418ae00c73e8k2gg` |
| Cron staging | `crn-db493i142hec73ahmoe0` |
| PostgreSQL staging | `dpg-daidko3m8hqs73ce4jt0-a`, banco `kidmais_staging_1z91` |
| Disco staging | `/opt/render/project/src/data` — persistência confirmada em metadados na revisão anterior; revalidar |
| Web produção | `srv-dak77m2d0e5s73b8rkkg`, branch `production` |
| PostgreSQL produção | `dpg-dak750gae00c73fudmg0-a`, banco `kidmais_production` |
| Domínio atual da aplicação | `https://manager.kidmaisfestas.com` |

Não desenvolver simultaneamente em dois checkouts. Preservar arquivos não rastreados e alterações preexistentes; não fazer `git add .`, reset ou force-push por conveniência. Documentos locais do principal podem precisar ser transferidos explicitamente para a worktree. Conferir antes de copiar e nunca incluir screenshots/arquivos de credenciais.

## Decisões de Felipe já tomadas

- Teste grátis de 15 dias; escolha do plano ao assinar, após iniciar o teste.
- Essencial: R$ 197/mês, 3 pessoas. Profissional: R$ 347/mês, 10 pessoas. Premium: R$ 597/mês, pessoas ilimitadas. Anual: dez mensalidades.
- Contar Gestão, usuários ativos e convites pendentes válidos; não contar novamente uma pessoa ativa pelo convite.
- Preservar acessos de empresas acima do limite; impedir novos convites.
- Fundador automático: 40% de desconto durante 12 meses, até 20 vagas. Depois, preço normal, com aviso 30 dias antes por e-mail e no sistema.
- Kidmais Festas, CNPJ informado `20.119.900/0001-60`, permanentemente gratuita; manter acesso e não consumir vaga Fundador.
- Destinatário autorizado dos testes de e-mail: `felipemenegaz@gmail.com`. Há confirmação de recebimento único do teste anterior.

Não perguntar novamente por essas decisões. Evidência sintética de e-mail não comprova aviso persistido ou renovação de assinatura.

## Etapas e critérios de conclusão

### 0. Encerrar o estado parcial e corrigir os executores

1. Conferir o registro de O1, runtime, commit e estado dos processos/arquivos. Coordenar com o executor que abriu o Shell; não abrir uma operação concorrente.
2. Recomenda-se concluir a restauração O5 da tentativa interrompida antes da próxima rodada: remover as duas chaves originalmente ausentes, acompanhar o deploy efetivamente iniciado e conferir a restauração. Reutilizar a autorização de O5 se ela continuar válida para essa recuperação; não estendê-la à candidata nova. Registrar eventuais custos e o encerramento do Shell.
3. Corrigir a validação da conexão para respeitar a configuração existente da aplicação, com travas exatas de serviço, ambiente, host privado, porta e banco. Aceitar conexão sem TLS apenas para o caso privado de staging já previsto; rejeitar hosts externos, produção, ambiente ausente e divergências. Não desabilitar verificação de certificado nem relaxar as travas globais.
4. Preparar tratamento da tentativa de O3 que parou antes das migrations: validar o conteúdo do estado e o schema real em leitura autorizada; preservar a evidência. Não apagar o estado nem permitir replay de uma tentativa com efeitos desconhecidos. Retomada/reexecução precisa fazer parte do novo pacote.
5. Testar conexão TLS e configuração privada permitida, alvos indevidos, precheck incompleto, colisão, interrupção, estado parcial, limpeza sem disco e preservação do erro original. A limpeza só toca recursos comprovadamente criados pela rodada.

Concluída quando staging estiver em estado conhecido, a correção validada tiver SHA exato e existir um pacote revisável para a próxima tentativa. Não considerar as migrations aplicadas apenas por existir arquivo de estado.

### 1. Homologar a candidata completa em staging

Atualizar `docs/HOMOLOGACAO_PLANOS_COTACAO_STAGING_20261010.md` para o novo SHA e solicitar a aprovação concreta da nova tentativa. Não repetir O1–O5 da candidata antiga como se cobrissem o código novo.

- Conferir backup/PITR e recuperação; aplicar apenas migrations ausentes, com hashes, prechecks e postchecks.
- Testar Essencial, Profissional, isenta e teste grátis; acrescentar cobertura pertinente do Premium. Barreiras de servidor, menu, dashboard, festa e IA devem concordar.
- Testar cotação por empresa, CPF repetido entre empresas, cliente existente e prova inválida, limite de requisições, marca e isolamento de unidade.
- Gerar o contrato real de F2 pela API e comparar `snapshot.comercial.valorFinalContrato` com o esperado independente: R$ 1.500,00 para a fixture sem desconto, distinguindo os R$ 1.350,00 legados.
- Cobrir uma regra não zero de outra empresa e preservar a regra legada da Kidmais. Não restringir a prova de regras por empresa ao caso 0%.
- Se Fundador impedir a execução da matriz paga, parar conforme o critério existente e preparar uma alternativa sintética aprovada. Não consumir vagas reais nem alterar o teto para fazer o teste passar.
- Executar testes de navegador com ambiente adequado, inclusive cadastro/teste, login, seleção de empresa, assinatura, navegação bloqueada e cotação, em desktop e celular. Falhas também presentes na base não equivalem a fluxos homologados.
- Conferir preservação das demais empresas, ausência de envio/assinatura do contrato sintético, cancelamento das assinaturas sandbox e desativação das fixtures. Arquivar evidências sanitizadas antes de restaurar as chaves.

Concluída com evidência de execução no SHA exato, matriz aprovada, limpeza comprovada e configuração restaurada. Testes offline não substituem esse ensaio.

### 2. Resolver perfil e acesso da Kidmais; aplicar a gratuidade

Identidade já diagnosticada, a revalidar no escopo aprovado:

- Empresa `7e990a2b-e64b-4630-9aae-4646fe936ede`, código `kidmais`.
- Perfil `ef9fc17a-d1e5-4ed3-b7ff-043f8eb6c3c8`, código `EMP-e9123ab8`.
- Mary tem Gestão ativa e nenhuma capacidade de perfil. Felipe tem as quatro capacidades e administra as concessões.
- Perfil vigente sem CNPJ; sem rascunho. A leitura anterior não distingue ausência de logo na última revisão de ausência de revisão aplicada. Não afirmar que os dados foram apagados.

O pacote de histórico das últimas 30 revisões está no checkout principal: `docs/PERFIL_ACESSO_PRODUCTION_20261010.md`, `database/checks/20261010_kidmais_perfil_historico_production.sql` e `docs/evidencias/kidmais-perfil-historico-production-comando-20261010.txt`. Essa leitura ainda precisa de autorização específica; sessões anteriores já encerradas não a cobrem.

Localizar a fonte dos dados/logo; preparar recuperação mínima, auditada e aprovada, sem recriar empresa por suposição. Definir com Felipe as capacidades pretendidas da Mary. Usar o fluxo oficial de concessões, preservando Felipe.

Preparar a isenção permanente para o tenant correto, com autoria e motivo auditados. Conferir obrigações existentes no escopo aprovado; não cancelar cobranças por inferência. O CNPJ autodeclarado não pode conceder gratuidade automaticamente a outra empresa.

Concluída quando o perfil estiver resolvido, o acesso pretendido estiver comprovado e a Kidmais tiver isenção persistida sem cobrança nem vaga Fundador.

### 3. Fechar a oferta e aplicar os planos no servidor

Conferir oferta real versus `docs/MATRIZ_RECURSOS_PLANOS_20261010.md`. Financeiro completo, orçamento online, horário nobre, usuários e recursos de IA devem corresponder à matriz aprovada, em todos os caminhos relevantes.

Agrupar as decisões comerciais restantes em uma rodada de perguntas, oferecendo propostas concretas:

- Desconto padrão para buffets sem regra cadastrada: proposta atual 0%, ainda não aprovada. Definir como cada Gestão configura suas regras; implementar a tela ou obter aceite explícito de um procedimento inicial assistido.
- Horário nobre no Essencial: definir criação/uso futuro, preservando tabelas, contratos e histórico existentes.
- Franquias de IA, importações e WhatsApp: unidade, quantidade, período e excedentes, apenas para o que será ofertado. Limite técnico de custo não é franquia comercial.
- Regularização, somente leitura e retenção: 7/60 dias são propostas, não decisões tomadas.
- Suporte, implantação e adicionais. Upgrade/downgrade não podem aparecer disponíveis sem política e implementação.
- Múltiplas unidades: hoje o endereço público recusa mais de uma. Implementar seleção ou delimitar expressamente a oferta inicial, mediante decisão de Felipe.

Concluída quando não houver promessa sem entrega nem política implícita; APIs respeitarem a empresa da sessão/endereço comprovado; legado, teste e isentos preservados; qualquer adiamento estiver aprovado e refletido na página.

### 4. Comprovar concorrência e reservas

Preparar executor PostgreSQL isolado, com aprovação própria para operações de banco. Testar duas conexões disputando a última vaga, aceite de convite, expiração, reenvio, cancelamento, rollback e empresa acima da cota. Testar reserva Fundador e liberação somente com cobrança comprovadamente invalidada.

Concluída com concorrência real sem excesso, duplicidade ou perda de acesso; contagem consistente; teto Fundador preservado. Não usar timeout isolado como prova de cancelamento no provedor.

### 5. Concluir avisos e renovação recorrente

Reutilizar evidências anteriores válidas e completar o que falta: aviso persistido, tela autenticada, envio único, falhas de entrega, renovação mensal/anual no Asaas sandbox, resposta perdida, repetição, cancelamento e recuperação.

Preparar ensaio de tempo acelerado limitado às fixtures; declarar a diferença para os 12 meses reais. Não alterar relógio ou contratos de empresas existentes para simular vencimento. Só ativar rotina geral depois de homologar processador, idempotência, observabilidade e recuperação.

Concluída com aviso 30 dias antes por e-mail e sistema, preço regular na data correta, período pago preservado e nenhum processamento de outras empresas no ensaio. Cron de reconciliação saudável não comprova renovação Fundador.

### 6. Preparar operação comercial e pacote de produção

- Fechar identidade do vendedor, termos/privacidade, canais de atendimento, condições de cancelamento e tratamento de documentos fiscais com Felipe; remover campos “A DEFINIR” do material que será publicado.
- Conferir URL comercial pretendida, domínio, HTTPS e fluxo entre site e aplicação. Não inventar domínio novo; usar o atual ou o escolhido por Felipe.
- Preparar Asaas produção, webhook autenticado, remetente/domínio Resend autorizado e rotinas de produção. Segredos só por injeção segura; não copiar sandbox nem pedir chaves no chat.
- Conferir presença de `AGENDA_PUBLICA_EMPRESA_ID` e seu vínculo correto antes de liberar a identidade pública atual. Conferir demais variáveis pelos nomes/formatos, sem exibir valores secretos.
- Inventariar o schema real de produção por leitura aprovada. Listar todas as migrations exigidas pela candidata, inclusive as comerciais anteriores a 076/077 se ausentes. Não assumir que somente 076/077 faltam.
- Revisar o diff completo entre o commit LIVE de produção e a candidata. A candidata inclui outros commits; não promover mudanças não avaliadas por serem ancestrais de staging.
- Fixar SHA de código e documentação, CI, testes, compatibilidade antes/depois das migrations, custos, janela de operação, backup, ordem de passos, critérios de parada e recuperação.
- O rollback de 076 pode recusar se já houver CPFs iguais em empresas distintas. Preparar recuperação compatível/por correção; não apagar nem mesclar clientes para viabilizar rollback.

Concluída quando todos os requisitos anteriores tiverem evidência e houver um pacote de produção concreto, sem decisão essencial pendente. Preparar não significa publicar.

### 7. Publicar após aprovação e entregar a operação

Apresentar a Felipe o pacote de produção completo. A autorização deve identificar migrations/concessões/configuração, promoção por PR para a branch realmente usada pelo serviço, deploy e liberação das chaves. Não fazer push direto em `production`/`main` ou merge por inferência.

Executar apenas os passos autorizados, acompanhar deploys iniciados por atualização de env e evitar duplicatas. Conferir commit LIVE, health, páginas públicas, domínio e regressões de leitura permitidas. Não criar clientes, faturas ou pagamentos reais de teste em produção.

Entregar URL de produção, commit, evidências por etapa, proteção da Kidmais, funcionamento dos avisos/renovação, suporte, monitoramento e recuperação. Processar clientes reais apenas pelos fluxos comerciais autorizados após a liberação.

## Forma de avançar sem repetir aprovações

Manter um quadro pequeno: concluído, em andamento, pendência de decisão, pendência de operação e evidência. Ao pedir uma aprovação, agrupar os passos previsíveis da etapa já preparados, com ações, alvos, SHA, efeitos e recuperação. Não pedir novamente por ações já aprovadas e ainda válidas; não estender aprovação para código novo ou outro ambiente.

Enquanto aguarda resposta, continuar trabalho local independente. Não declarar bloqueio geral por falta de uma autorização que não impede preparar as demais etapas. Se receber status/questão durante execução, responder brevemente e continuar o goal.

Validar código com testes pertinentes, TypeScript, ESLint e build; documentos com revisão e diff check. Revalidar branch e auto-deploy imediatamente antes de push/merge/deploy. Não usar produção para testes, não acessar o banco local real `kidmais_manager` e não abrir `.env.local` para trazer segredos ao contexto.

## Critério final

Só concluir quando o site comercial integrado estiver publicado em produção por aprovação concreta, os critérios das etapas estiverem satisfeitos e a Kidmais continuar gratuita e acessível. Qualquer item adiado exige decisão de Felipe e atualização da oferta. Não marcar concluído apenas por terminar código, preparar aprovação, passar testes offline ou publicar staging.

## Referências e mecanismo de goal

Usar este plano como continuação do master goal anterior: `docs/MASTER_GOAL_CONCLUSAO_KIDMAIS_20261010.md`. Consultar também `docs/HOMOLOGACAO_PLANOS_COTACAO_STAGING_20261010.md`, `docs/CONCLUSAO_INTEGRACAO_20261009.md` e a política operacional. Separar fatos datados, resultados relatados e verificações atuais.

No chat Codex de origem já existe um goal inacabado em estado `blocked`. O mecanismo não permite criar outro enquanto houver esse goal nem retomá-lo pelo campo de status. Este arquivo registra o novo plano de continuação; não marcar o goal antigo completo para contornar a limitação. Se o agente executor tiver mecanismo próprio disponível, registrar este objetivo sem inventar orçamento de tokens.
