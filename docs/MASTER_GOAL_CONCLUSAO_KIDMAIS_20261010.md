# Master goal — concluir o site de venda e a integração Kidmais Manager

Autor: Felipe. Preparado em 10/10/2026, horário de São Paulo.

## Objetivo

Concluir o site de venda integrado ao Kidmais Manager: corrigir o problema do perfil existente da Kidmais, preservar seu acesso e gratuidade permanente, concluir contratação e renovação, aplicar os planos efetivos no servidor, homologar os fluxos e preparar a liberação comercial em produção. Publicar somente a candidata validada e dentro das autorizações específicas concedidas para cada operação.

Este documento prepara a continuação do goal existente. Não é autorização de consulta, concessão, restauração, migração ou publicação. O pedido desta rodada é preparar o master goal; não executar suas operações pendentes.

## Estado de partida

- Checkout, pagamento Asaas sandbox, callback, acesso, Fundador, repetição idempotente e cancelamento já têm evidência de ensaio publicado em staging. Reutilizar as evidências válidas; revalidar quando a candidata mudar.
- Schema comercial 074/075 homologado em staging. E-mail sintético enviado no runtime Render, repetição deduplicada e recebimento único confirmado por Felipe. Isso não conclui renovação persistida/publicada.
- Limites de pessoas implementados; faltam os ensaios físicos de concorrência. Diferenciação dos demais módulos e franquias comerciais ainda incompletas.
- Produção: domínio `manager.kidmaisfestas.com`, serviço `srv-dak77m2d0e5s73b8rkkg`; último commit LIVE conferido `4af8b38e52c8b8c5724ade980d900face0c73562`. Revalidar metadados antes de operações futuras.
- Empresa de código `kidmais`: ID `7e990a2b-e64b-4630-9aae-4646fe936ede`, ATIVA. Perfil associado único: `ef9fc17a-d1e5-4ed3-b7ff-043f8eb6c3c8`, código `EMP-e9123ab8`.
- Mary tem Gestão ativa, mas nenhuma concessão de perfil. Felipe tem as quatro capacidades e é o administrador elegível conferido. Não há prova de concessão anterior à Mary.
- Perfil vigente sem CNPJ preenchido, sem rascunho e sem logo na última revisão aplicada, ou sem revisão aplicada. Histórico ainda não consultado; não afirmar que houve apagamento nem que os dados estão preservados.
- Consulta das últimas 30 revisões desse perfil está preparada e aguarda autorização. As sessões de diagnóstico anteriores foram encerradas e não podem ser reutilizadas.

Referências: [conclusão da integração](CONCLUSAO_INTEGRACAO_20261009.md), [diagnóstico do perfil](PERFIL_ACESSO_PRODUCTION_20261010.md), [matriz dos planos](MATRIZ_RECURSOS_PLANOS_20261010.md).

## Decisões já tomadas — não perguntar novamente

- Teste de 15 dias; escolher o plano ao assinar, depois de iniciar o teste.
- Essencial: R$ 197/mês e 3 pessoas; Profissional: R$ 347/mês e 10 pessoas; Premium: R$ 597/mês e pessoas ilimitadas. Anual: dez mensalidades.
- Vaga conta Gestão, usuários ativos e convites pendentes válidos; pessoa ativa não conta novamente pelo convite.
- Preservar quem já estiver acima do limite e impedir novos convites.
- Fundador automático: 40% por 12 meses, limitado às 20 vagas da oferta. Depois, preço normal com aviso 30 dias antes por e-mail e no sistema.
- Kidmais Festas, CNPJ informado `20.119.900/0001-60`, é o buffet real existente e não será cobrada. Preservar acesso e vincular gratuidade permanente ao ID conferido/aprovado, sem conceder por documento autodeclarado ou consumir vaga Fundador.
- Destinatário autorizado dos testes de e-mail: `felipemenegaz@gmail.com`. Reutilizar a confirmação de recebimento já obtida; pedir nova confirmação apenas para um novo teste necessário.

## Ordem de execução e critérios de aceite

| Etapa | Trabalho | Quando está concluída |
|---|---|---|
| 1 — Perfil e acesso | Executar a leitura de histórico após aprovação; localizar a revisão que contenha os dados/logo relatados. Diagnosticar eventual associação divergente. Preparar recuperação mínima e auditada; definir quais capacidades Mary deve receber. | Fonte dos dados identificada; recuperação aprovada aplicada sem sobrescrever outras empresas; acesso de Felipe preservado; acesso pretendido de Mary comprovado. Se não houver fonte recuperável, registrar a investigação e obter de Felipe a decisão sobre reposição, sem inventar dados ou logo. |
| 2 — Gratuidade da Kidmais | Confirmar com Felipe o tenant identificado; preparar concessão permanente auditada, revisar assinatura/obrigações existentes no escopo autorizado e aprovar a operação exata. | Isenção persistida para somente a empresa correta; acesso mantido; nenhuma cobrança gerada para ela; nenhum preço/plano/permissão de outras empresas alterado; não ocupa Fundador. |
| 3 — Planos e recursos | Implementar matriz no servidor para financeiro, orçamento e horário nobre; manter permissões e isolamento. Fechar definições de franquias IA/WhatsApp antes de habilitá-las. | APIs, ações IA e caminhos públicos respeitam o plano; trial usa recursos disponíveis; legado/isentos preservados; oferta corresponde ao que pode ser entregue. Em breve e adicionais não habilitados permanecem claramente assim. |
| 4 — Vagas e reservas | Preparar e aprovar ensaio PostgreSQL isolado: duas conexões disputando última vaga, aceite, reenvio vencido, cancelamento/expiração, rollback e excedentes. Validar liberação de reserva Fundador só com cobrança comprovadamente invalidada. | Evidência de concorrência real: uma reserva na última vaga, sem duplicidade ou perda de acesso; aceite não duplica ocupação; falha reverte efeitos; teto Fundador preservado e nenhuma liberação cega por timeout. |
| 5 — Renovação completa | Aviso persistido e tela autenticada; mensal/anual no Asaas sandbox; falhas de e-mail/provedor, resposta perdida, repetição, cancelamento e recuperação. Preparar executor limitado às fixtures antes de rotina geral. | Aviso único no prazo, visível no sistema; preço regular aplicado na data correta sem alterar período já pago; recuperação sem duplicidade; cancelamento respeitado; dados de outras empresas preservados. Cenário acelerado declarado, sem contornar relógio/triggers de empresas existentes. |
| 6 — Operação e liberação | Fechar termos/canais/remetente/domínio comercial, configurações próprias de produção, candidata, migrations, proteção da Kidmais, plano de recuperação e promoção por PR. Obter aprovação concreta da operação de produção. | Candidata homologada e revisada; publicação aprovada realizada; health e validações permitidas aprovados; rotina de avisos/renovação autorizada e operacional; documentação de suporte e recuperação entregue. Sem teste funcional de escrita em produção. |

Etapas locais independentes podem avançar enquanto uma operação aguarda aprovação. O problema do perfil não deve impedir a preparação dos testes ou do código dos planos, mas bloqueia a liberação comercial completa até resolução.

## Pendências comerciais a esclarecer uma vez

Agrupar perguntas relacionadas quando forem necessárias à implementação, usando propostas concretas e efeitos claros:

- Capacidades de Mary: apenas consultar, consultar/editar/aplicar, ou também administrar concessões. Gestão não substitui a concessão explícita do perfil.
- Franquias: unidade, quantidade, período e excedentes de Copiloto, importações e WhatsApp. Não equiparar teto técnico de custo à franquia comercial; não prometer consumo ilimitado sem definição.
- Prazos pós-vencimento: confirmar se os valores propostos no código (regularização de 7 dias e somente leitura de 60 dias) são a política pretendida. Não tratá-los como aprovados só por serem padrão.
- Condições de suporte, implantação e adicionais. Upgrade/downgrade continuam indisponíveis até definir tratamento de dados/recursos e cobrança; não inventar proporcionalidade.

## Forma de trabalho para avançar com menos interrupções

Continuar automaticamente análise local, preparação de arquivos, correções e testes isolados sem efeitos externos no escopo. Não encerrar uma etapa apenas com uma proposta quando sua implementação local puder avançar. Preservar alterações preexistentes.

Antes de pedir autorização operacional, terminar o pacote revisável: alvo e ambiente exatos, SQL/comando/commit, efeitos, validações, duração/custo quando relevante, critérios de parada e recuperação. Agrupar operações previsíveis da mesma etapa em uma aprovação com cada ação enumerada, quando seus alvos e efeitos já estiverem definidos. Reutilizar aprovações válidas da mesma ação/alvo; não repetir perguntas comerciais resolvidas.

Uma aprovação limitada a uma sessão/consulta já encerrada não autoriza outra; preparação do master goal não amplia essas permissões. Não pedir autorização genérica para operações futuras ainda indefinidas. Se uma etapa depender de aprovação, continuar o trabalho independente e informar apenas a pendência real.

Para código: testes pertinentes, ESLint, TypeScript e build; diff revisado antes de commit/push em staging. Para documentação: revisão e diff check. Revalidar branch/auto-deploy do Render antes de publicar Git ou fazer deploy. Não fazer force-push ou promover diretamente branches protegidas pelo processo.

## Limites operacionais

Aplicar [OPERACAO_AGENTES.md](OPERACAO_AGENTES.md). Produção não é ambiente de testes. Banco local real `kidmais_manager` continua proibido. Consultas de negócio, SQL de escrita, migrations, restore, concessões, mudanças de env/rede/segredos, ativação de rotina e deploy precisam do escopo explícito correspondente. Não publicar segredos ou carregar credenciais reais por conveniência; apenas injeção segura no processo aprovado.

Staging: web `srv-daif418ae00c73e8k2gg`, cron `crn-db493i142hec73ahmoe0`, PostgreSQL `dpg-daidko3m8hqs73ce4jt0-a` / `kidmais_staging_1z91`. Produção: web `srv-dak77m2d0e5s73b8rkkg`, PostgreSQL `dpg-dak750gae00c73fudmg0-a` / `kidmais_production`. Workspace `tea-daidbj95efls73d2bcf0`. São referências conferidas, não permissão de executar operações.

## Regra de conclusão

Marcar o master goal concluído somente depois dos seis critérios de aceite, inclusive a liberação aprovada. Preparação do pacote de produção não equivale a publicação. Uma etapa aprovada não autoriza as seguintes. Havendo decisão/autorização pendente ou item essencial sem evidência, manter conclusão pendente e indicar o requisito preciso.

Entregar ao final: mudanças e candidata publicada, URL, evidências por critério, resultado dos testes, isenção e acesso da Kidmais, funcionamento dos avisos/renovação e procedimento de recuperação. Se uma funcionalidade for explicitamente adiada por Felipe, atualizar a oferta e o escopo antes de concluir; não reclassificar pendências como opcionais por iniciativa do agente.

## Estado do mecanismo de goals

O thread já possui um goal inacabado, cujo status retornado é blocked. A ferramenta permite completar/bloquear/pausar, mas não editar o objetivo ou retomá-lo por status; também recusa criar outro enquanto houver um inacabado. Não marcar o anterior completo para contornar essa limitação. Este master goal é o plano de continuação preparado, sem criação concorrente, novo orçamento ou alegação de conclusão.
