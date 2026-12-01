# Revisão de Marketing e Financeiro — 14/11/2026

Estado: revisão de produto e experiência por leitura, concluída com limites explícitos. Melhorias abaixo são propostas, não implementação nem autorização de publicação.

## Base e cobertura

- Pedido de Felipe: avaliar Marketing e Financeiro, visitar cada página, simplificar e indicar funções importantes.
- Staging visitado: `https://kidmais-manager-staging.onrender.com`, sessão administrativa existente com perfil Gestão. Render informou LIVE `dep-dbrvbj61egvs73cdb8n0`, commit `2133d398f02f519170b443b5702c6b23b9da41b7`, concluído em 14/11/2026 06:01 UTC.
- Produção: somente metadados Render. LIVE `dep-dbqvcton74is73b14iig`, commit `59263007721db446d0671419aa4332c1e6e2d673`, concluído em 12/11/2026 17:40 UTC. Não houve conferência visual de produção nesta rodada.
- O diff entre esses dois commits foi vazio em `app/admin/marketing`, `app/admin/financeiro`, APIs correspondentes, `components/admin/marketing`, `FinanceiroTelas.tsx`, `financeiro.module.css`, `lib/marketing` e `lib/financeiro`. Isso prova equivalência desses arquivos, não de banco, variáveis, permissões, dados ou funcionamento dos dois ambientes.
- Código inspecionado na mesma base de staging. Documento em worktree própria `kidmais-manager-revisao-ux-mf-20261114`, branch `codex/revisao-ux-marketing-financeiro-20261114`. Checkout de origem preservado.
- 14 páginas visitadas: seis páginas administrativas de Marketing, prévia do site, cinco de Financeiro e duas de Satisfação. Dashboard visto como contexto adicional. As cinco abas do editor do site foram abertas.
- Verificações interativas: abertura do formulário de campanha sem preencher/salvar, filtro A receber incluindo parcela parcialmente paga, troca do fluxo para mês anterior e emulação de largura 400 px em Contas a receber. Capturas e árvores de acessibilidade foram observadas durante a sessão; não foi criado pacote local de screenshots.
- Nenhuma campanha, origem, permissão, site, regra, pagamento ou conta foi gravada. Nenhum envio, publicação, processamento de automação, Pix, migration ou SQL foi executado. Abrir as páginas provoca as leituras normais do aplicativo.
- Ao tentar iniciar a conferência de produção, o Computer Use encerrou o acesso porque não conseguiu determinar a URL atual no Windows com confiança suficiente para aplicar sua política. Não se tentou contornar a interrupção. A cobertura visual termina em staging; documentação local prosseguiu.

## Diagnóstico

O Marketing já tem estrutura funcional para campanhas rastreáveis, contatos/origens, atribuição até contrato e edição de site. Sua maior limitação é transformar configuração em operação: mensagens são simuladas no servidor observado, a tela informa ausência de processador contínuo e domínio personalizado é simulado. A pesquisa de satisfação existe no código, mas suas duas páginas responderam indisponível na sessão.

O Financeiro já cobre a rotina de receber, pagar e consultar movimentos, além de análises por categoria, pacote e festa. Pagamento parcial, recorrência mensal e margem já têm implementação; não devem ser reapresentados como módulos inexistentes. As prioridades são corrigir a perda de informação no celular, completar as ações do ciclo financeiro e alinhar disponibilidade, saldo e períodos. Projeção acumulada de 7/30/90 dias e gestão completa de séries continuam evolução prevista, não entrega comprovada.

## Marketing, página por página

| Página | Estado observado | Simplificação proposta |
|---|---|---|
| `/admin/marketing` | Carregou seis indicadores, tabela com dez colunas, aviso de negociações sem origem e 24 sugestões de datas. Distingue clique, contato, negociação, contrato e dinheiro recebido. | Destacar três perguntas: quantos contatos chegaram, quantos fecharam e quanto entrou. Demais métricas em detalhes. Mostrar três oportunidades de datas e ação com data já preenchida; manter a agenda como fonte. |
| `/admin/marketing/campanhas` | Lista, criação, edição, pausa, arquivo e cópia de link existem. Formulário expõe identificador permanente, canal, origem, UTM, período, destino, orçamento e objetivo. | Pedir nome, canal, período e destino; gerar identificador/UTM, com edição em Avançado. Mostrar resultados e copiar link na mesma linha. Explicar que Pausar mantém atribuição e que o orçamento informado não é gasto realizado nem orçamento numa plataforma de anúncios. |
| `/admin/marketing/origens` | Contatos com canal, origem, situação, vínculo de cliente e detalhes; cadastro das opções de origem fica na mesma página. Filtros por situação/campanha. | Usar “Contatos de marketing” para a fila; mover opções para Configurações. Busca, filtro por período, origem e responsável; ações “Abrir atendimento” e “Vincular negociação”. Completar o vínculo com o CRM existente, sem criar um segundo cadastro de clientes. |
| `/admin/marketing/site` | Rascunho salvo e site despublicado. Abas Identidade, Fotos, Conteúdo, Pacotes e Publicação/SEO funcionam para leitura. Três estilos e paletas; preços publicados congelam valor na publicação. | Assistente de preparação em três passos: conteúdo, aparência e conferir/publicar. Checklist objetivo de faltas, aproveitando cadastro da empresa. Logo deve poder ser enviado no mesmo contexto de escolha. Mostrar diferenças entre rascunho e versão publicada e aviso de preços que mudaram. |
| `/admin/marketing/site/previa` | Prévia identificada como rascunho; formulário explicitamente não envia. Navegação administrativa continua ao lado da página. | Prévia de visitante com opção celular/computador e retorno claro ao editor. Preservar proteção do rascunho. A prévia atual chamada de “tela cheia” ainda inclui o menu administrativo. |
| `/admin/marketing/automacoes` | Retomar proposta, pós-festa, recompra e datas vagas; tarefas, histórico, saída simulada e preferências na mesma página extensa. Mensagens SIMULADAS; a tela informa que nada roda sozinho e oferece Processar agora. | Lista compacta com objetivo, situação real, próxima execução, último resultado e Editar. Editor de uma regra por vez. Separar Regras, Tarefas e Histórico. Distinguir “regra configurada” de “envio operacional”; diagnóstico de conexão/processador, sem nomes de variáveis na experiência comum. |
| `/admin/marketing/permissoes` | Matriz ampla com seis capacidades e perfil Gestão. | Concentrar em Usuários e acessos, mantendo atalho contextual. Presets Visualizar, Operar campanhas e Publicar site, com detalhamento das capacidades e revisão antes de salvar. Preservar controles do servidor. |
| `/admin/satisfacao` | Rota aberta diretamente: “A pesquisa está indisponível no momento”; não aparecia no menu. | Concluir disponibilização antes de oferecer como benefício. Depois, resumo com respostas, tendência, amostra e retornos, sem transformar ausência de respostas em nota zero. |
| `/admin/satisfacao/retornos` | Abertos/Concluídos existem, mas a mesma indisponibilidade impediu avaliar dados e tratamento. | Integrar pendências ao atendimento, com responsável, prazo e resultado. A qualidade do fluxo com dados permanece não validada. |

### Limites funcionais importantes

1. **Automação de marketing não está comprovada como envio real.** A tela informa transporte SIMULADO e ausência de processamento contínuo. Ter WhatsApp funcionando no atendimento ou OTP não comprova integração das automações de Marketing.
2. **Domínio personalizado não está pronto para uso real no ambiente visto.** Publicação/SEO informa provedor simulado, sem consulta real de DNS/certificado, e atendimento de Host desligado. A existência de formulário “Adicionar domínio” não deve ser apresentada como capacidade operacional.
3. **Atribuição não é causalidade.** Preservar a distinção existente entre clique, contato e conversa. A conversão é de contatos recebidos no período que já assinaram; contratos assinados no período seguem outra janela. Expor essa diferença perto dos indicadores, não apenas num texto expansível.
4. **Orçamento não é gasto.** Retorno por campanha só deve ser oferecido depois de registrar gasto real e definir a receita usada. Não dividir receita por orçamento declarado e chamar de ROI comprovado.
5. **Pós-festa tem uma frase genérica confusa:** o exemplo “se o contrato foi assinado” aparece como mudança que impede a ação, embora essa regra parta de festa com contrato assinado. Usar explicação específica por regra.

## Financeiro, página por página

| Página | Estado observado | Simplificação proposta |
|---|---|---|
| `/admin/financeiro` | A receber/atraso, a pagar em 30 dias/vencido, movimento do mês, alertas e próximos compromissos. Entradas menos saídas coerentes com o fluxo no período observado. | Priorizar Vence hoje, Próximos 7 dias e Atrasados, com links diretos. Ações Registrar recebimento e Nova despesa. Exibir datas em dd/mm/aaaa; destacar movimento do período sem chamar de saldo bancário. |
| `/admin/financeiro/contas-receber` | Busca, Todos/A receber/Vencidos/Pagos, parcelas parciais, nova entrada, Pix e Registrar. Filtro A receber manteve a parcela parcial. Datas ISO e coluna Festa exibindo o nome do pacote. | Abrir em Em aberto, identificar festa por data/cliente e parcela n/N, mostrar saldo em destaque, histórico de recebimentos e ação “Receber”. Separar Pix de confirmação de pagamento. Corrigir cartões móveis antes de ampliar ações. |
| `/admin/financeiro/contas-pagar` | Contas pagas carregaram e total do mês bateu com fluxo. Lista sem busca/filtros; não mostra coluna de saldo restante. Formulário no código oferece categoria, fornecedor e recorrência mensal de 12 vencimentos. | Reutilizar filtros e busca de Receber. Exibir total, pago e saldo. Oferecer editar/cancelar para estados permitidos, histórico e reversão quando disponível; detalhe da série com escopo de alteração explícito. |
| `/admin/financeiro/fluxo-caixa` | Este mês, mês anterior e 30 dias. Movimentos realizados carregam; mês anterior mudou os dados. Sem abertura, saldos inicial/final ficam “—”, corretamente, mas não há ação para informar abertura nesta sessão. | Mostrar estado de disponibilidade e próximo passo executável. Separar Realizado e Previsto, com intervalo exato e legenda. Depois, curva acumulada 7/30/90 dias, com hipóteses e cobertura. Descrições devem levar ao recebimento/conta de origem. |
| `/admin/financeiro/relatorios` | Sete indicadores, despesas por categoria, receita por pacote, formas de pagamento e margem por festa. Há recebimentos de festa fora do período com margem “—”. | Três visões: Caixa, Vendas e Resultado por festa. Explicar base temporal de cada indicador e motivo do “—”. Período personalizado e comparação anterior; detalhamento por clique e exportação do filtro. Manter margem estimada distinta de resultado de caixa e de lucro contábil. |

### Achados prioritários e reprodução

**F-01 — P2: cartões móveis perdem valores e vencimento (confirmado).**

- Reprodução: staging, Contas a receber, filtro A receber, emulação responsiva de 400 px. O cartão da parcela parcialmente paga mostrou cliente, pacote, status e botões Pix/Registrar; não mostrou vencimento, valor original ou saldo restante. O total global no topo não substitui o saldo de cada parcela.
- Causa: `components/admin/FinanceiroTelas.tsx:408` renderiza somente `celulas[0]`, `celulas[1]` e status no cartão. Em `components/admin/financeiro.module.css:69`, até 800 px a tabela é escondida e os cartões são exibidos.
- Mesmo componente atende Pagar e Fluxo: a leitura do código demonstra perda de campos também nesses formatos; a reprodução visual própria foi feita em Receber.
- Correção: cartões específicos por tipo, contendo valores, data e saldo aplicáveis, com rótulos. Aceite em 400 px com múltiplas parcelas, baixa parcial e despesas: identificar obrigação e saldo sem abrir formulário de pagamento. Não adicionar testes que só copiem a marcação; validar a informação visível.

**F-02 — Fluxo orienta a informar abertura, mas não oferece caminho (confirmado na sessão).**

- A mensagem pede saldo inicial, os indicadores ficam vazios e não há formulário nem ação de abertura. Isso não é erro de cálculo: o comportamento de ocultar saldo sem abertura é correto.
- `FinanceiroTelas.tsx:558` oculta o painel quando a leitura não está disponível. `lib/financeiro/escritor-p2.ts` guarda abertura, liquidação avulsa e reversão por flags e schema. O motivo operacional preciso da indisponibilidade não foi diagnosticado por consulta de env/banco nesta revisão.
- Correção: tratar ausência da função de forma explícita; quando habilitada, orientar a Gestão a definir data e valor, com prévia, confirmação e trilha. Não ligar flags por inferência deste relatório.

**F-03 — Ciclo de despesas pouco acessível (UI e código).**

- Pagar não tem busca, filtros, saldo por linha nem edição/cancelamento na tabela; as ações editar/cancelar já existem na API `app/api/admin/financeiro/contas-pagar/route.ts`.
- Liquidar entrada avulsa, reverter saída e registrar abertura já existem no código da fase B, com ativação independente. Não recriar esses serviços; verificar dependências, disponibilidade e homologar antes de expor.
- Aceite: localizar dívida por fornecedor/vencimento, reconhecer pagamento parcial e corrigir um lançamento pelos estados permitidos, preservando histórico e idempotência.

**F-04 — Datas e períodos exigem interpretação desnecessária (confirmado).**

- Datas ISO aparecem diretamente em listas. Fluxo e Relatórios só oferecem Este mês/Mês anterior/30 dias; `FinanceiroTelas.tsx:390` confirma o seletor. Mostrar o intervalo real e permitir período personalizado.
- “Faturamento”, recebido, contas com vencimento no intervalo e margem seguem bases distintas. Renomear/explicar, com link para composição. Não inferir erro financeiro só porque recebido é maior que faturamento daquele período.

### O que já existe versus o que falta

- P1 já retirou a antiga promessa de saldo previsto do painel e trata movimento do mês. Não repetir o diagnóstico antigo como se a fórmula antiga ainda estivesse na tela.
- P2 A/B está no código observado: movimentos, abertura, liquidação avulsa e reversão, sujeitos às guardas. O roteiro de promoção registra aplicação de 120/121 em produção em 12/11; isso é registro histórico, não consulta de banco desta revisão.
- O gate `FINANCEIRO_COMPLETO` continua em `lib/assinatura/recursos-plano.ts:25` para Profissional/Premium, abrangendo Pagar/Caixa/Relatórios. A divisão básica/avançada aprovada no planejamento ainda exige desdobramento de capacidades; não basta mudar uma lista de planos.
- Recorrência mensal já gera 12 ocorrências. Há serviço de extensão, mas não foi encontrada gestão completa da série nesta UI. P5 é conclusão de ciclo existente.
- Margem e resultado de caixa por festa já existem. Melhorar cobertura, custos e explicação; não criar relatório paralelo.

## Funções com maior utilidade

| Ordem sugerida | Função | Natureza e ganho | Critério inicial |
|---|---|---|---|
| 1 | Fila única de ações do dia | Integrar pendências existentes: retorno comercial, cobrança vencida e satisfação. Reduz navegação. | Cada item tem motivo, prazo, responsável e link para resolver; sem cópia paralela de clientes. |
| 2 | Fluxo projetado 7/30/90 dias | Continuação da P4 já planejada. Ajuda a prever falta de caixa. | Abertura/data de referência, parcelas residuais, despesas, taxas conhecidas, incertezas e atrasados explícitos; sem duplicar realizado. |
| 3 | Resultado por festa com custos completos | Evolução do relatório existente. Mostra onde a operação ganha ou perde margem estimada. | Pacote + extras, custos vinculados, taxas e custos ainda não lançados; distinguir estimado, comprometido e efetivamente movimentado. |
| 4 | Retorno de campanhas pelo gasto real | Ponte entre Marketing e Financeiro. | Gasto real vinculado à campanha e atribuição única até contrato/recebimento; despesas sem vínculo continuam visíveis. Orçamento é campo separado. |
| 5 | Extrato do cliente e lembrete de cobrança | Reaproveitar parcelas, pagamentos e atendimento. Reduz conferência manual. | Linha do tempo, saldo por parcela, revisão antes do envio e transporte realmente operacional. Não enviar automaticamente como parte desta revisão. |
| 6 | Gestão de recorrências | Concluir P5: alterar próximas ocorrências, encerrar série e mostrar horizonte. | Não modificar pagamentos passados; indicar exatamente quais contas mudarão, sem duplicação ao estender. |
| 7 | Conciliação por extrato | Evolução posterior, depois da base e dos primeiros clientes. | Importação com prévia, detecção de duplicatas, sugestão de correspondência e confirmação humana; não marcar recebimento por mera semelhança. |

Concluir transporte real de marketing, ativação operacional e satisfação tem prioridade sobre acrescentar mais tipos de campanha ou mais IA. Essas são entregas existentes incompletas, não ideias novas. As propostas não abrem novas frentes: respeitar a fila única, o limite de três frentes e o congelamento de funções fora de “pronto para vender” até cinco pagantes, salvo nova decisão de Felipe.

## Ordem de execução proposta

1. **Correção e clareza:** F-01, datas, rótulos de ações, indisponibilidade de abertura e estado real de automações/domínios. Unificar padrões de filtro e estados vazios. Classificar risco pela mudança efetiva; visual/texto não autoriza alterar cálculo ou permissão.
2. **Completar o que está construído:** ações de despesas, P2 disponível com validação, transporte/processamento de Marketing, satisfação e divisão comercial do financeiro. Dinheiro/permissões/integrações seguem classe A e autorizações operacionais próprias.
3. **Evolução após estabilização:** fila do dia, P4/P5, custo por festa e campanha; depois conciliação. Não criar vários módulos paralelos de uma vez.

## Validação, limites e encerramento

Revisão por navegação e leitura de código/documentação. Todas as 12 páginas centrais carregaram na sessão observada; as duas de satisfação retornaram indisponibilidade. Filtro de recebíveis e mês anterior do fluxo responderam. Problema móvel reproduzido. Nenhuma falha monetária de cálculo foi demonstrada nesta rodada; isso não certifica os cálculos.

Não houve teste de escrita, envio, isolamento entre empresas, matriz de planos/papéis, concorrência, restauração, segurança completa ou regressão automatizada. Não houve aceite visual mobile das 14 páginas: somente a reprodução dirigida em Receber. Produção não visitada visualmente por interrupção da ferramenta. Recursos reais de Marketing e P2 exigem homologação própria antes de promessa comercial.

Somente documentação produzida. Sem commit, push, merge ou deploy. Nenhum servidor, banco, dependência ou build foi criado; worktree com código e este relatório preservada como evidência. Obsidian e relato de orquestração devem apontar este resultado sem dados pessoais dos registros consultados.

Obsidian atualizado nas notas existentes de Marketing, revisão de Marketing de 14/11 (complementando a visita local do Claude), evolução do Financeiro, Roadmap e fila única. Simulação do script oficial de limpeza tentou somente esta worktree e parou por não conseguir listar processos; nada removido. Conferência direta confirmou ausência de `node_modules` e `.next`; nenhum artefato regenerável desta tarefa ficou pendente. Checkout de origem permaneceu limpo. Validação documental: caminhos/âncoras existentes, relatório sem espaços finais e `git diff --check` sem erro; não se executou build/teste de produto por não haver mudança de código.

## Primeiro passo — correção local de F-01 — 14/11/2026

Após a revisão, Felipe pediu “ok, vamos seguir. qual o primeiro passo?”. Foi iniciada a correção local do problema mais imediato, sem ampliar para integrações, novas funções ou publicação. Os registros anteriores descrevem a rodada de revisão; esta seção descreve a implementação posterior.

**Estado:** implementado e validado localmente, ainda sem commit, PR, homologação remota ou deploy. Branch própria `codex/financeiro-cards-mobile-20261114`, mesma base `2133d398`. Classe C: apresentação dos dados já recebidos, sem alterar cálculo, guardas, autenticação, APIs, payloads ou persistência.

### Mudança

- `components/admin/FinanceiroTelas.tsx`: o cartão móvel passou a exibir todos os campos da tabela, com rótulos em lista de descrição (`dl/dt/dd`), em vez de descartar todos depois dos dois primeiros. Status mantém a cor correspondente; botões mantêm seus handlers e condições. Pix recebe o mesmo nome acessível da tabela.
- Contas a pagar passou a incluir o `saldoCentavos` já retornado pela API, em desktop e celular. Isso distingue valor original de saldo sem adicionar cálculo.
- `components/admin/financeiro.module.css`: grade de duas colunas para campos, identificação em largura inteira, quebra de texto e ações que podem ocupar mais de uma linha.
- Datas permanecem no formato anterior nesta correção. Busca/filtros, edição de despesas, abertura, projeção e Marketing continuam fora deste pequeno pacote.

### Validação própria

- `npm run check:v1:static` / runner equivalente: **5.011/5.011 testes de produto + 103/103 do harness simulado**, sem skips/falhas; ESLint sem erros (quatro warnings em arquivos não alterados), TypeScript, build e verificação do worker PDF aprovados. Runtime local **Node 24.20.0**; projeto/CI declaram **22.23.2**, ainda não executada nesta branch.
- Navegador Edge isolado, dados sintéticos de `/preview-ux/financeiro`: **10 conferências aprovadas**. Receber/Pagar/Fluxo em 1280, 400 e 320 px: paridade dos campos entre tabela e cartão, valores/vencimentos visíveis, sem rolagem horizontal. Fluxo preserva saldo `—` para lançamento previsto sem saldo informado.
- Parcela parcial: valor R$ 15.000,00 e saldo R$ 10.000,00 distintos e visíveis; filtro A receber mantém o cartão; abrir Registrar preenche R$ 10.000,00. Formulário cancelado, sem confirmar pagamento.
- Nenhum erro JavaScript ou tentativa de chamar APIs/origens externas na vitrine. Bloqueio de rede do navegador para esses destinos mantido. O processo do servidor recebeu apenas variáveis básicas do sistema e flags locais de preview/telemetria; sem credenciais, `.env`, banco ou provedor.
- Capturas de Receber, Pagar e Fluxo em desktop/400 px preservadas; inspeção visual própria do cartão parcial, Pagar/Fluxo móveis e Pagar desktop. Evidências e runner em `docs/evidencias/financeiro-cards-mobile-20261114/`.
- Primeira tentativa visual não abriu a vitrine porque o build normal havia pré-renderizado a rota como 404, com preview desligado. Um segundo build local com `KIDMAIS_PREVIEW_UX=1` permitiu a conferência; nenhuma mudança de código para contornar a proteção. O arquivo gerado `next-env.d.ts` foi restaurado ao estado anterior.

**Encerramento:** navegador isolado e servidor local encerrados no `finally` do runner, inclusive na tentativa sem preview. Nenhum cluster ou cópia auxiliar criada. Dependências/build da worktree ficam disponíveis para a próxima etapa, conforme a regra de limpeza para trabalho aguardando continuidade; não apagar código/evidências. Próximo passo é revisar o diff para commit/PR quando solicitado; produção permanece fora do escopo.

Simulação oficial de limpeza concluída: 0,73 GB em `node_modules`/`.next`, mantidos para continuidade desta entrega ainda não publicada. Manifesto SHA-256 preserva os dois arquivos de produto e as 12 evidências/runner/logs. Diff final restrito aos dois arquivos de apresentação, documentação e evidências; `git diff --check` aprovado.
