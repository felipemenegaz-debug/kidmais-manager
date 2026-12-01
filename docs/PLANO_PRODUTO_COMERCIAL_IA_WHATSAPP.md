# Plano de produto para Comercial IA no WhatsApp

Registro de decisões e proposta de escopo em 30 de setembro de 2026. O próximo trabalho será o Comercial IA no WhatsApp, voltado a transformar conversas em oportunidades acompanhadas, propostas válidas e vendas verificáveis. A agenda configurável e o cadastro de fornecedores entram no planejamento para atender operações diferentes da KidMais sem tornar o sistema confuso.

Este documento registra planejamento. Não afirma que as funcionalidades futuras estão implementadas ou liberadas em produção. A definição da próxima implantação não substitui as autorizações operacionais específicas de [OPERACAO_AGENTES.md](OPERACAO_AGENTES.md).

## Decisões do usuário

- Comercial IA no WhatsApp será a próxima implantação.
- O administrador deve editar horários e quantidade de turnos e eventos; há casas de festas que vendem três festas por dia.
- O produto deve incluir cadastro de fornecedores, inclusive prestadores de serviços terceirizados, como decoração.
- O escopo deve priorizar vendas e manter a experiência simples.
- A UX deve ser humana e intuitiva, com o mínimo necessário de botões, campos e decisões. Esta orientação vale para todas as entregas, inclusive Comercial IA, agenda e fornecedores.

A seleção e a sequência das demais funcionalidades abaixo são recomendações de produto. Não representam aprovação de toda a lista de concorrentes nem compromisso de prazo.

## Critérios para escolher funcionalidades

Priorizar recursos que ajudem a converter uma oportunidade, evitem conflito de agenda ou falha na execução, melhorem o recebimento e sejam reutilizáveis por outras casas de festas. Cada nova função deve ter um lugar claro no fluxo existente, um usuário responsável e um resultado verificável.

Cobertura de concorrentes é referência para o backlog. Não é requisito para implantar todos os recursos ao mesmo tempo. Recursos opcionais devem aparecer conforme contratação, permissão e configuração da empresa, com dependências coerentes.

| Prioridade proposta | Funcionalidades | Motivo |
| --- | --- | --- |
| Próxima entrega comercial | Atendimento WhatsApp, caixa compartilhada, transferência humana, oportunidades, qualificação, consulta de agenda, proposta e métricas | Aproveitar os interessados que já chegam e acompanhar a conversão |
| Base da próxima entrega | Horários e limites configuráveis, contexto comprovado da empresa, conexão WhatsApp por empresa | Evitar que a IA ofereça horários ou condições de outra operação |
| Próxima entrega operacional pequena | Fornecedores e serviços vinculados à festa | Atender terceirização sem construir um sistema completo de compras |
| Evolução comercial seguinte | Acompanhamento autorizado, visitas, assinatura e sinal pendentes, alternativas de datas, lista de espera, adicionais | Recuperar negociações e remover obstáculos à contratação |
| Depois de validar uso | Recompra, indicação, campanhas para datas livres, origem de vendas e integração de conversões publicitárias | Gerar novas vendas e medir eficiência |
| Conforme demanda de clientes | Escalas, comandas, presença, repasses, portal ampliado, convites e confirmação de presença | Ampliar a operação sem sobrecarregar a primeira entrega |
| Adiar até demanda comprovada | Estoque completo, produção, compras automáticas, DRE por competência, OFX, decoração generativa, e-mail unificado e API pública ampla | São iniciativas maiores, com manutenção própria e menor relação imediata com a conversão |

Múltiplas unidades continuam como evolução estrutural. Não devem ser anunciadas como operação concluída antes de resolver os limites existentes de escopo por estabelecimento. Emissão fiscal não integra a proposta comercial inicial.

## Comercial IA no WhatsApp

### Resultado esperado

Um interessado entra em contato, a empresa correta é identificada, a conversa é registrada e acompanhada, a IA esclarece dúvidas e coleta dados necessários, uma proposta é calculada pelo Core e o atendimento indica um próximo passo. A equipe assume quando necessário e acompanha contrato e recebimento pelas fontes existentes.

Venda assistida pela IA não significa venda adicional causada pela IA. O ganho comercial precisa ser medido com comparações que considerem sazonalidade, disponibilidade, preço e investimento em mídia.

### Escopo inicial proposto

1. Conexão e roteamento de WhatsApp por empresa, com autenticação do provedor e isolamento.
2. Caixa compartilhada com mensagens, responsável, histórico, status e controle de quem atende.
3. Oportunidades ligadas ao contato, com estágio, origem disponível, próximo passo e motivo de perda.
4. IA para perguntas frequentes aprovadas, qualificação progressiva e orientação comercial.
5. Ferramentas externas limitadas para catálogo, preço calculado e disponibilidade da empresa.
6. Proposta com opções compatíveis, inclusões, adicionais, validade e próxima ação.
7. Transferência para humano com resumo, pausa da IA e retomada controlada.
8. Solicitação de visita; agendamento completo entra quando a agenda de visitas estiver pronta.
9. Métricas de atendimento, proposta, contratação e sinal recebido.

Estágios sugeridos: Novo contato, Em atendimento, Proposta enviada, Visita, Negociação, Contrato, Aguardando sinal, Ganho e Perdido. Uma visita é opcional; a oportunidade não precisa passar por todas as etapas. A classificação comercial não altera os estados jurídicos ou financeiros do Core.

Dados iniciais: data ou período, quantidade aproximada de convidados e preferências relevantes. Faixa de investimento é opcional. Cadastro documental completo fica para a contratação. Uma conversa pode originar mais de uma oportunidade; deduplicar mensagens não deve impedir o mesmo responsável de cotar duas festas.

### Aproveitamento da IA existente

Jev classifica intenção, completude e necessidade de atendimento humano. Demerzel coordena passos e ferramentas com limites. Skills fornecem conteúdo comercial aprovado por empresa. Serviços do Core continuam calculando preços, verificando disponibilidade e executando regras de negócio.

O modelo não calcula preço livremente, concede desconto especial, inventa disponibilidade ou declara pagamento confirmado. A recomendação de adicional deve excluir itens já inclusos no pacote e considerar disponibilidade e preço válidos.

Modo sugerir e modo responder automaticamente devem ser configurações explícitas. Automação de mensagens e ações permitidas requer política própria, previamente configurada por gestor autorizado, com auditoria e limites. Exceções comerciais e efeitos contratuais continuam no fluxo de aprovação aplicável. A proposta não remove o Human Gate atual silenciosamente.

### Dependências técnicas encontradas

- [canais.ts](../lib/inteligencia/canais.ts) prepara o canal WhatsApp, permite READ e SUGGEST, exige confirmação no Admin e não permite envio proativo.
- [webhook.ts](../lib/integracoes/gupshup/webhook.ts) recebe e valida eventos, mas não persiste conversas nem executa atendimento; [parser.ts](../lib/integracoes/gupshup/parser.ts) descarta conteúdo e está ligado ao app KidmaisManager.
- [onboarding.service.ts](../lib/whatsapp/onboarding.service.ts) controla conexão por ambiente e recusa uma segunda conexão configurada nesse ambiente. O SaaS exige vínculo confiável entre conexão e empresa.
- [autorizacao-tenant.ts](../lib/comercial/autorizacao-tenant.ts) mantém restrição de catálogo público sem empresa comprovada. Reavaliar cada caminho comercial externo antes de expô-lo à IA.
- A autorização de contato externo precisa ser própria; ele não herda membership administrativa nem acesso a outros clientes, documentos ou valores da empresa.
- Persistência de conteúdo, retenção e minimização de dados enviados a modelos precisam ser definidas para o canal externo. Não reaproveitar logs sanitizados como armazenamento de conversa.

Fluxo proposto: evento autenticado → empresa comprovada → registro durável → fila → orquestração → ferramenta autorizada → resposta validada → envio → status de entrega. Retries e eventos duplicados não podem repetir efeitos comerciais. Respostas humanas devem interromper os envios pendentes incompatíveis.

### Critérios de aceite da entrega

- Empresas distintas não acessam conversas, catálogo, preços ou oportunidades umas das outras.
- Eventos repetidos e reinício do processamento não duplicam resposta ou registro comercial.
- A IA usa cálculo comercial e disponibilidade oficiais; informação ausente gera pergunta ou encaminhamento.
- Contato externo consulta apenas o que está autorizado a ver; acesso contratual exige identificação adequada.
- Transferência para humano pausa a IA e conserva contexto suficiente para a equipe.
- Janela de atendimento, templates, autorização de contato, descadastro e limites de envio são verificados pelo sistema.
- Contrato, sinal e recebimento são acompanhados pelas fontes reais, sem declaração de conclusão apenas por texto do modelo.
- Custo por empresa e comportamento sem modelo disponível são verificáveis.
- Avaliações cobrem conversas completas, preço incorreto, agenda indisponível, mudança de data, dados ambíguos, exceção comercial e transferência.

## Configuração de horários e capacidade

### Requisito

Gestão com permissão de configurar a agenda poderá criar, editar, ordenar e desativar turnos, definir dias aplicáveis e horários, limitar eventos por dia e configurar intervalo operacional. A quantidade de turnos será derivada dos turnos ativos, evitando um número digitado que contradiga a lista.

Turnos, limite diário e simultaneidade são conceitos separados. Três festas por dia podem ocorrer em sequência em um único espaço. Eventos simultâneos só devem ser liberados com capacidade e espaços comprovados; aumentar o limite diário não autoriza sobreposição.

### Exemplo editável

| Turno | Início | Fim |
| --- | --- | --- |
| Manhã | 09:00 | 12:00 |
| Tarde | 13:00 | 16:00 |
| Noite | 17:00 | 20:00 |

O exemplo permite três festas de três horas, com uma hora entre elas. Não é um padrão obrigatório. A duração do pacote precisa caber na janela e respeitar preparação, desmontagem e limpeza. O cálculo deve definir um intervalo de ocupação consistente para não contar o mesmo buffer duas vezes.

### Interface proposta

Em Configurações → Agenda e horários, mostrar uma lista de turnos com Adicionar turno, dias da semana, início, fim e situação. Exibir o limite de eventos por dia e o intervalo operacional. Configurações de espaços e simultaneidade só aparecem quando esse recurso estiver suportado e habilitado.

Preço normal ou nobre, elegibilidade de pacote e desconto são regras vinculadas à configuração e à data; não devem depender de nomes fixos como almoço ou noite. Empresas devem ter configurações isoladas. Ao concluir multiestabelecimento, a mesma configuração será resolvida por unidade comprovada.

### Constatações no código

O serviço de disponibilidade já percorre registros de configuracao_agenda; aproveitar essa base. Existem, porém, padrões e caminhos ainda fixos:

- [agenda/regras.ts](../lib/agenda/regras.ts): dois horários e maximoFestasPorDia igual a 2.
- [comercial-schema.ts](../lib/fechamentos/comercial-schema.ts): horarioBase limitado a almoco ou noite.
- [fechamento-administrativo.service.ts](../lib/fechamentos/services/fechamento-administrativo.service.ts): mapeamento binário para TURNO_1 e TURNO_2.
- [agenda/disponibilidade.ts](../lib/agenda/disponibilidade.ts) e [descontos.ts](../lib/comercial/descontos.ts): regras associadas aos dois horários.
- [availability.service.ts](../lib/disponibilidade/services/availability.service.ts): consulta de períodos configurados, útil para a evolução.

A implementação deve rastrear todos os consumidores, formulários e documentos antes de substituir essas restrições. Constantes encontradas não provam que todos os caminhos impõem o mesmo limite.

### Critérios de aceite

- Uma empresa configura três turnos e vende três eventos sequenciais compatíveis sem alteração de código.
- Limite diário é aplicado junto com ocupação, duração, intervalo e conflitos.
- Duas tentativas concorrentes não confirmam o mesmo espaço e horário.
- Alterações de configuração têm vigência, versão e auditoria; não mudam horários de contratos assinados ou festas existentes.
- Propostas pendentes são revalidadas antes da confirmação quando a configuração mudar.
- Desativação de turno conserva vínculos e histórico; conflito com compromissos futuros exige tratamento explícito.
- Consultas da equipe e da IA usam a mesma fonte de disponibilidade.

## Fornecedores e serviços terceirizados

### Escopo inicial proposto

Cadastro por empresa com nome, identificação fiscal quando necessária, contato, categorias de serviço, observações e situação. Exemplos de categorias: decoração, fotografia, recreação, alimentação e locação de equipamentos. Permitir pessoa física ou jurídica, sem exigir todos os campos para criar um rascunho.

Na festa, vincular fornecedor, serviço, responsável interno, horário combinado, custo previsto, condições e situação: A cotar, Cotado, Confirmado, Entregue ou Cancelado. Registrar quem contrata e paga: casa de festas ou cliente. Isso evita atribuir ao buffet uma despesa que é do contratante.

Em Configurações → Fornecedores fica a manutenção do cadastro. Em Festas → Serviços terceirizados fica o uso no evento. Não criar outro item principal de navegação para esse cadastro.

### Integração com venda e financeiro

Uma decoração terceirizada pode ter custo de fornecedor e preço de venda diferentes. Registrar os dois de forma distinta, incluindo política de margem quando houver revenda. Uma cotação não é confirmação de disponibilidade do fornecedor.

O fornecedor confirmado pode originar uma conta a pagar pelo fluxo autorizado existente, quando a empresa for responsável pelo pagamento. Esse vínculo deve ser idempotente e auditado. Não criar conta automaticamente a cada edição, não efetuar pagamento e não compartilhar dados do cliente por iniciativa da IA.

A IA poderá preparar pedido de cotação e orientar pendências. Envio externo e contratação automática são evoluções posteriores, com política e autorização próprias. A primeira versão concentra cadastro, vínculo, custo e confirmação.

### Critérios de aceite

- Cadastro e vínculos são isolados por empresa e protegidos por permissão.
- Fornecedor inativo conserva histórico e não recebe novos vínculos sem regra explícita.
- A mesma festa aceita vários fornecedores e serviços.
- A equipe identifica responsável, prazo, confirmação, custo e quem paga.
- Cotação pendente não é apresentada como serviço garantido na proposta.
- Integração financeira não duplica obrigação e preserva o fluxo de cancelamento existente.

## Experiência simples e implantação progressiva

Navegação proposta com cinco áreas: Comercial, Agenda, Festas, Financeiro e Configurações. Comercial reúne Atendimento, Oportunidades e Clientes. Fornecedores aparecem na configuração e no contexto da festa. A IA entra como assistente nessas telas, sem exigir que o usuário escolha Jev, Demerzel, SDR ou Closer.

O painel diário deve mostrar o próximo passo: responder interessado, preparar proposta, acompanhar contratação ou confirmar fornecedor. Detalhes avançados ficam em seções opcionais. Permissões por usuário e recursos contratados pela empresa são verificações distintas e devem ser aplicadas também no servidor e nas ferramentas da IA.

### Diretriz obrigatória de UX

Reforçada pelo usuário em 30 de setembro de 2026: interface simples, humana e intuitiva, com o mínimo necessário de botões. A quantidade de recursos internos não deve se transformar em quantidade de escolhas visíveis para o usuário. A regra existente no Obsidian está em UX_Simplicidade_Administrativa.

- Apresentar uma ação principal por contexto sempre que possível, com nome que descreva o resultado: Enviar proposta, Salvar alterações ou Falar com a equipe.
- Mostrar ações secundárias no momento em que forem necessárias; agrupar as pouco frequentes sem esconder tarefas essenciais ou depender de ícones sem explicação.
- Pedir apenas informações indispensáveis à etapa. Calcular duração, total, quantidade de turnos e outros valores derivados no sistema.
- Usar linguagem do atendimento e da festa. IDs, tenant, escopo, flags, modelos, Jev, Demerzel e detalhes de processamento ficam fora do fluxo comum.
- Manter a conversa e o próximo passo como foco do atendimento. Oportunidade, proposta e histórico aparecem no contexto, sem exigir navegação por várias telas para responder.
- Oferecer configurações iniciais úteis e detalhes avançados progressivamente. Não exigir que o administrador compreenda a arquitetura para configurar horários ou cadastrar fornecedor.
- Explicar erros com orientação de correção e conservar o que o usuário digitou. Mostrar de forma clara se a mensagem foi enviada, falhou ou aguarda envio.
- Conservar confirmações exigidas pelo domínio e pelo Human Gate, apresentando efeito, valor e consequência de maneira humana. Simplificar a UX não elimina as regras de segurança.
- Respeitar celular, teclado, legibilidade e identificação textual das ações; redução de botões não pode prejudicar acessibilidade.

### Critérios de aceite da UX

Uma pessoa sem conhecimento técnico deve conseguir identificar a próxima ação, atender um interessado, localizar uma proposta, configurar três turnos e vincular um fornecedor à festa. Revisar esses percursos em celular e computador, com o mínimo de campos e ações necessário. Botões duplicados, escolhas técnicas e passos sem efeito útil devem ser removidos ou justificados antes da entrega.

Sequência recomendada dentro do próximo ciclo:

1. Resolver a agenda configurável e os escopos externos necessários ao comercial.
2. Entregar caixa WhatsApp, oportunidades, atendimento IA, proposta e transferência.
3. Entregar o cadastro enxuto de fornecedores e vínculo à festa, como incremento separado.
4. Validar uso real antes de acrescentar acompanhamento proativo e demais automações.

Fornecedores não precisam bloquear a primeira liberação do atendimento. Quando uma proposta incluir terceirização ainda não confirmada, encaminhar à equipe e informar essa condição.

## Métricas de produto

Medir tempo da primeira resposta útil, oportunidades com próximo passo, propostas válidas, visitas, contratos, sinais, motivos de perda, ticket, contribuição financeira quando disponível e custo de atendimento. Separar contratado, recebido e receita assistida pela IA. Definir a regra de oportunidade ganha sem alterar a formalização existente do Core.

A adoção deve ser validada com uma empresa diferente da KidMais, incluindo configuração de três turnos e serviço terceirizado. Não prometer aumento percentual de vendas antes de medir resultados.

## Referências e limites da pesquisa

Pesquisa pública realizada na conversa anterior; funcionalidades anunciadas não foram verificadas dentro dos produtos. A recomendação de prioridades é análise de produto, não uma classificação publicada pelos fornecedores.

- [Festech](https://www.festech.com.br/): comercial, operação, custos, compras e agentes.
- [Festeia](https://festeia.com.br/): atendimento WhatsApp, agenda e comunicação.
- [FestaCRM](https://festacrm.com/): oportunidades, propostas, atendimento e campanhas.
- [ClickFest](https://clickfest.com.br/landing/): referência indexada; acesso direto exibiu site suspenso durante a pesquisa.
- [FestPRO](https://www.festpro.com.br/): contratos, calendário, espaços e operação.
- [WhatsApp Flows](https://whatsappbusiness.com/products/whatsapp-flows/): experiências de coleta de dados e agendamento dentro da conversa.
- [Política do WhatsApp](https://whatsappbusiness.com/policy/): autorização de contato, templates, janela de atendimento e encaminhamento humano.
- [Gupshup julho de 2026](https://partner-docs.gupshup.io/changelog/july-2026): anúncio de disponibilidade geral de coexistência; verificar elegibilidade e limitações de sincronização.
- [Gupshup setembro de 2026](https://partner-docs.gupshup.io/changelog/september-2026): identificadores BSUID, mudanças anunciadas de cobrança e autenticação. Expansão anunciada não prova disponibilidade na conta do cliente.
- [Preços públicos Meta](https://whatsappbusiness.com/products/platform-pricing/): confirmar tabela aplicável antes de definir franquia; houve divergência entre essa página e mudanças anunciadas pelo Gupshup para 1 de outubro de 2026.
- [Avaliação de agentes](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents): testes de conversas e resultados ao longo de vários passos.

## Checklist de preparação

- [x] Registrar a próxima implantação e os requisitos do usuário.
- [x] Identificar restrições locais de turnos e do canal WhatsApp.
- [x] Delimitar fornecedores e funcionalidades adiadas.
- [ ] Conferir o estado do código e das migrations no início da implementação.
- [ ] Definir contratos de dados e permissões de oportunidades, conversas, conexões e agenda.
- [ ] Preparar migrations e plano de transição preservando compromissos existentes.
- [ ] Validar configuração do provedor, número, templates, preços e coexistência no alvo escolhido.
- [ ] Executar a implementação por incrementos com verificações de domínio, isolamento e conversa.
- [ ] Homologar agenda de três eventos, fornecedor terceirizado e atendimento completo.
- [ ] Implantar no ambiente autorizado com observação e recuperação preparadas.
