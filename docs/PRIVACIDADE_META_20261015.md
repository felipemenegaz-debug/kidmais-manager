# Privacidade para o cadastro Meta — minuta publicada em staging em 15/10/2026

## Estado e escopo

**Minuta publicada em staging e conferida sem login.** Esta entrega amplia o aviso já existente em `/privacidade` para revisão do responsável e revisão jurídica. Não representa aprovação Meta, liberação para dados reais ou política definitiva.

Autorização: Felipe confirmou os dados de identificação e contato propostos e respondeu “pode fazer” à preparação local. A responsável informada é Mary Marra Menegaz – EPP, nome fantasia KidMais Festas; os dados constam do texto canônico. Não houve consulta cadastral oficial. Demerzel Labs não foi indicada como responsável.

Base: `origin/staging` em `eb6ca81`, worktree `kidmais-manager-privacidade-meta-20261015`, branch `codex/privacidade-meta-20261015`. O checkout histórico `kidmais-manager-site-venda-20261008` tinha texto anterior e alterações locais; foi preservado.

Até a preparação local não houve push, merge ou deploy. Em seguida Felipe pediu “termine tudo e me de a url da Política de Privacidade”, autorizando concluir a disponibilização pública desta página. Alvo desta entrega: staging existente, sem promoção para produção. Não inclui DNS, banco, configuração de provedor ou envio de informações à Meta/Gupshup. Não foram lidas credenciais reais.

## Implementação

### Publicação solicitada em 15/10/2026

- PR [#165](https://github.com/felipemenegaz-debug/kidmais-manager/pull/165), commit `e11d49324aa989a585763de536eeb13b899b269d`, merge em staging `6557272583459e9802816c3905f720f0443321b4`.
- CI GitHub `38732074122` aprovado: regressão estática, ESLint, TypeScript, build e verificadores operacionais/OTP/convites. Revisão técnica independente aprovou a minuta para staging; não é revisão jurídica.
- Render reconfirmado imediatamente antes do merge: staging `srv-daif418ae00c73e8k2gg`, branch staging, auto-deploy OFF; produção na branch production, auto-deploy OFF.
- Base publicada antes da atualização: `eb6ca81354c73d5d50cacc702bcd2322d5898e56`, igual à base da candidata. Sem mudanças de outras tarefas no intervalo.
- Deploy manual `dep-db8c9p2vcj2c738vra40`, commit `6557272`, iniciado em 15/10/2026 09:19:48 BRT e **live às 09:27:58 BRT**. Build Render aprovado em Node 22.23.2.
- Conferência pública no navegador sem login: versão `2026-10-15-minuta4`, fingerprint `0b2e6d8cd7aa`, identificação, novo e-mail, OpenAI, ausência de exclusão automática e seção `exclusao-de-dados` presentes. Captura `privacidade-publicada.jpg` no diretório de visualizações desta conversa.
- Smoke HTTP somente leitura aprovado (health 200); consulta de logs de erro após início do estado live retornou zero resultados na janela consultada. Não comprova entrega WhatsApp, exclusão de dados nem revisão jurídica.
- URL: https://kidmais-manager-staging.onrender.com/privacidade. Permanecem banner de minuta, pendências e exigência de revisão jurídica D11. Nenhuma promoção para produção, migration, alteração de env ou envio à Meta.
- Recuperação, se necessária: avaliar retorno ao commit anterior `eb6ca81`; rollback não está autorizado automaticamente por esta documentação.

- `lib/cadastro/documentos-legais.ts`: identificação do responsável; dados e finalidades; cookies de acesso; clientes dos buffets; crianças e dados sensíveis; WhatsApp e IA; prestadores; transferências internacionais; retenção; direitos e instruções para exclusão por e-mail.
- `app/privacidade/page.tsx`: descrição da página nos metadados.
- `components/cadastro/DocumentoLegal.tsx`: seção de direitos com âncora `/privacidade#exclusao-de-dados`. Mantida `/privacidade#tratamento-de-dados`.
- `lib/cadastro/cadastro.test.ts`: verifica que um cadastro novo não aceita a versão anterior da privacidade.

O banner de minuta e os campos `[A DEFINIR]` foram mantidos. Nenhuma garantia de anonimização completa, expiração automática universal ou exclusão em aparelhos/terceiros foi introduzida.

### Informações posteriores fornecidas por Felipe

Ainda em 15/10/2026, Felipe informou uso de **Render, Gupshup/Meta e IA com clientes reais**, identificou **OpenAI** como provedora de IA e confirmou **“sem exclusão automática”** para conversas do WhatsApp. A minuta foi ajustada para refletir esse relato: não afirma mais que a operação efetiva está restrita a testes nem que exista exclusão automática. Resend/Asaas não foram confirmados como ativos; o inventário completo permanece pendente. Não foram verificadas configurações remotas, contratos, região, retenção da OpenAI ou rotinas em execução.

**Divergência operacional aberta:** `PRIVACIDADE_ATENDIMENTO_D1_D4.md` registra restrição a dados sintéticos/contatos controlados e pendências D1–D4/R6. O relato de uso real não comprova resolução dessas pendências. A atualização do aviso não altera flags, autorizações, controles técnicos ou aquela documentação histórica e não representa liberação adicional de uso real. É necessário reconciliar o estado operacional e as decisões registradas; a minuta não deve ocultar o uso que foi informado enquanto isso.

## Versões e integridade

| Documento | Versão | SHA-256 do texto canônico |
| --- | --- | --- |
| Privacidade anterior | `2026-10-13-minuta` | `f86da4d4521931af5221a2268a3291967fd5f04c7016e309ddb17d8879d69940` |
| Primeira minuta local (histórico) | `2026-10-15-minuta` | `e666f47968f8c07f348a26a669602aae5406b758c19d668e254df406a858d0c2` |
| Revisão OpenAI (histórico local) | `2026-10-15-minuta2` | `94ccbea9d86523286cd88c9d109bf787e00ac240a89ed16591bb2c87dde52721` |
| Revisão sem exclusão automática (histórico local) | `2026-10-15-minuta3` | `301a9c617259a4927b4df5f8b41bb651ad09a98920186893683baca2e6727383` |
| Privacidade atual, novo contato | `2026-10-15-minuta4` | `0b2e6d8cd7aa76672c757fc8b1537cd77baaea0bb8c5675bcb6a986c81780ae4` |
| Termos, sem alteração | `2026-10-13-minuta` | `b79f469969a540bd7a644565745756bf3ccc62e0c470be1a3b6a398805d3b37d` |

As funções de hash e persistência de aceites não mudaram. Aceites históricos não foram regravados; nenhuma migration é necessária. A comparação de versão existente passa a recusar novos pedidos com a versão antiga da privacidade.

## Validação local

- Testes `node --experimental-strip-types --test lib/cadastro/cadastro.test.ts`: **6/6 PASS**, com banco simulado.
- TypeScript `tsc --noEmit --incremental false`: **PASS**.
- ESLint nos quatro arquivos de código alterados: **PASS**.
- `npm.cmd run build`: **PASS**, incluindo TypeScript e geração estática de `/privacidade` e `/termos`. A tentativa inicial no sandbox ficou parada; foi interrompida e a repetição fora do sandbox concluiu. Não houve deploy.
- `git diff --check`: **PASS**.
- Navegador local em `http://localhost:3186/privacidade`: página acessível sem login, versão e impressão digital correspondentes; identificação, banner de minuta e seção de exclusão visíveis. A âncora de exclusão foi conferida. Layout existente preservado; sem nova homologação visual mobile.
- Revisão independente somente leitura da primeira minuta: um ajuste editorial solicitado, para abranger todo o Atendimento WhatsApp na restrição de homologação; corrigido e conferido. Essa descrição factual foi posteriormente atualizada pelo relato de Felipe. A revisão incremental de `minuta2` não encontrou novos problemas técnicos e distinguiu uso declarado de verificação operacional. Não equivale a aprovação jurídica ou autorização de publicação.

Ambiente de validação: Node `24.20.0`, Next `16.3.4`. O `package.json` exige Node `22.23.2`; não foi alegada validação nessa versão. Instalação com `npm ci --ignore-scripts`, sem alteração do lockfile; o npm reportou 9 vulnerabilidades nas dependências existentes (8 high, 1 critical), não investigadas ou corrigidas nesta alteração textual.

## O que falta antes da versão definitiva

1. Concluir acordo de tratamento e responsabilidades plataforma/empresa cliente; confirmar finalidades e bases legais, com avaliação específica para dados sensíveis e de menores.
2. Verificar por ambiente os prestadores informados como ativos, dados compartilhados, países e mecanismos de transferência internacional, inclusive condições da OpenAI. Reconciliar uso real declarado com as pendências D1–D4/R6. O relato de uso e a presença da integração no código não atestam controles ou configuração remota.
3. Definir prazos de retenção para conta, contratos, logs, backups, controles de não contato e registros de exclusão; documentar o procedimento de retenção e exclusão e, se houver futura automação, validar sua execução. A ausência atual de exclusão automática foi informada por Felipe; não equivale a uma decisão de guarda ilimitada. Não inventar prazo para preencher a minuta.
4. Concluir inventário de cookies/armazenamento e definição sobre encarregado quando aplicável.
5. Concluir revisão jurídica (D11), elaborar nova versão definitiva e revisar o impacto sobre os aceites.
6. Publicar e conferir a URL sem login. O pedido posterior de Felipe autoriza disponibilizar esta página no staging existente; não remove a revisão jurídica D11 nem transforma a minuta em texto definitivo. A existência da URL não garante aprovação Meta.

## Fontes e evidências

- Código: `lib/acessos/email.ts` (Resend), `lib/assinatura/asaas.ts`, `lib/whatsapp/atendimento/transporte.ts`, `lib/identidade/delivery/gupshup.sender.ts`, `lib/inteligencia/modelos/openai-compativel.ts`, rotas de autenticação e confirmação do cadastro.
- Contexto técnico: `CADASTRO_PUBLICO_E6_20261007.md`, `PRIVACIDADE_ATENDIMENTO_D1_D4.md`, `OPERACAO_AGENTES.md`.
- [ANPD — direitos dos titulares](https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados/direito-dos-titulares).
- [ANPD — Resolução 19, transferências internacionais](https://www.gov.br/anpd/pt-br/acesso-a-informacao/institucional/atos-normativos/regulamentacoes_anpd/resolucao-cd-anpd-no-19-de-23-de-agosto-de-2024).
- [Gupshup — obter Solution ID na Meta](https://partner-docs.gupshup.io/docs/get-solution-id-from-meta).

A página pública de staging foi inicialmente observada com versão `2026-10-13-minuta`, impressão digital `f86da4d45219`. A publicação acima a substituiu pela minuta4; os registros de etapas locais abaixo preservam o histórico anterior ao deploy.

### Revalidação da minuta3

Após as informações sobre OpenAI e ausência de exclusão automática: testes 6/6, ESLint dos dois arquivos modificados nesta revisão, build com TypeScript e `git diff --check` PASS. Conferidos hash dos termos intacto e HTML compilado com a nova impressão digital, OpenAI e ausência de exclusão automática. Prévia reiniciada em localhost:3186 e recarregada no navegador, exibindo `2026-10-15-minuta3` e o parágrafo atualizado. Revisão independente incremental sem novos problemas técnicos; sugestão documental sobre não pressupor automação incorporada. Nenhuma publicação externa.

### Atualização do canal de privacidade

Felipe indicou `glass@demerzellabs.com.br` para privacidade/exclusão. As duas referências na política foram atualizadas e a versão passou a `2026-10-15-minuta4`. Termos e contato de cancelamento permaneceram intactos. Endereço informado, sem teste de recebimento nem nomeação de encarregado. Testes de cadastro 6/6, ESLint, build com TypeScript e revisão independente incremental PASS. Nenhuma publicação externa ou alteração no Google Workspace.

### Preferência comercial sobre histórico (registro)

Felipe informou que considera melhor manter o histórico por mais tempo. Nenhum prazo foi escolhido e nenhuma guarda ilimitada foi aprovada. A preferência não altera a minuta3 ou a configuração de exclusão. Próximo passo: justificar os períodos por categoria/finalidade e definir revisão e atendimento de pedidos, distinguindo histórico útil, evidências contratuais e conteúdo desnecessário. Ver [orientação oficial sobre duração do tratamento](https://www.gov.br/dnit/pt-br/acesso-a-informacao/tratamento-de-dados-pessoais/perguntas-frequentes-sobre-a-lgpd-e-atuacao-da-agencia-nacional-de-protecao-de-dados-anpd/4-adequacao-a-lgpd/4-5-por-quanto-tempo).

## Verificação do procedimento de exclusão — 15/10/2026

**Resultado: funções parciais disponíveis no código; não há comprovação de exclusão integral de um titular.** Inspeção e testes simulados, sem banco, dados reais, serviços externos ou alteração funcional. A minuta4 foi preservada.

| Área | Evidência | Limite relevante |
| --- | --- | --- |
| Cadastro do cliente | `lib/clientes/services/lixeira.ts` muda status para INATIVO; `lib/clientes/lixeira.test.ts` confirma preservação de ID, vínculos e histórico | A ação chamada EXCLUIR na lixeira não elimina os dados pessoais; não usar como prova de atendimento integral ao titular |
| Conversa WhatsApp | `excluirDadosConversa` em `lib/whatsapp/atendimento/privacidade.ts` emite exclusão de mensagens/status/conversa e desvincula auditoria | SQL inspecionado, não executado nesta etapa; controles de não contato/pausa/equipe, hashes contra reentrega e auditoria podem permanecer; tarefas em andamento adiam a exclusão |
| Arquivos da biblioteca | Função específica de revogação, separada da conversa; conteúdo e link tratados pelo procedimento próprio | Excluir conversa não remove arquivos da biblioteca; cópias de destinatários, provedores e backups não são alcançadas |
| Acesso à função | Gestão da empresa ativa, senha recente e confirmação EXCLUIR; busca pelo número completo | Requer schema 082; instalação em ambiente real não foi consultada |
| Conta com restrição comercial | A rota de privacidade passa pela guarda comercial; `decidirPaywall` retorna 402 para POST em SOMENTE_LEITURA/BLOQUEADO | R9 permanece: pedido via e-mail pode ser recebido, mas o fluxo para sua execução nessas contas não está resolvido |

### Validação executada

`node --experimental-strip-types --test components/admin/atendimento/privacidade-tela.test.ts lib/clientes/lixeira.test.ts scripts/whatsapp-atendimento-retencao.test.mjs`: **29/29 PASS, zero pulados**. Tela usa API e reautenticação simuladas; lixeira usa executor de banco falso; script usa transporte HTTP falso. Cobrem confirmações, senha incorreta, restauração, isolamento por empresa, preservação de histórico e configuração/chamada simulada de retenção. Não comprovam a execução de DELETE no PostgreSQL nem o funcionamento em staging/produção.

Adicionalmente, execução da função pura `decidirPaywall` confirmou **402** para POST de privacidade nos dois estados comerciais restritos. Sem banco ou HTTP.

Os testes PostgreSQL existentes (`privacidade.postgres.test.ts` e `revogacao-envio.postgres.test.ts`) foram apenas consultados. Não foram executados: demandam alvo descartável identificado e autorização específica para operações de banco conforme `OPERACAO_AGENTES.md`. Não houve alteração de schema, flags de IA ou retenção.

### Procedimento proposto para revisão

1. Receber em `glass@demerzellabs.com.br`, registrar o pedido e confirmar a identidade com informações proporcionais. Não pedir senha ou código de verificação.
2. Identificar a empresa responsável, os números/e-mails vinculados e as categorias abrangidas pelo pedido. Quem acompanha operacionalmente o pedido ainda precisa ser definido.
3. Inventariar separadamente cadastro, conversa, arquivos, contratos, pagamentos e demais registros. Avaliar quais dados precisam ser preservados e por qual fundamento; não decidir pela lixeira automaticamente.
4. Para WhatsApp, quando autorizado e disponível, usar a função específica de privacidade; tratar arquivos por revogação própria. Se houver processamento, aguardar e repetir com verificação. Não afirmar conclusão sem conferir o resultado.
5. Registrar os dados removidos, os preservados e suas razões, além do encaminhamento a provedores/backups quando aplicável; responder ao solicitante. Não prometer remoção de cópias no aparelho de destinatários.

**Próxima entrega técnica a definir:** procedimento para eliminar/anonimizar os dados pessoais do cadastro sem destruir registros que precisem ser preservados, e caminho autorizado para pedidos de empresas com acesso comercial restrito (R9). Preparar critérios e testes de isolamento antes de implementar ou executar exclusão em banco. Uma frase na política não resolve essas lacunas.

## Consulta de teste Meta pelo Postman — 15/10/2026

A pedido explícito de Felipe, criada no workspace interno do Postman a coleção `KidMais - Testes Meta WhatsApp`, com `Listar numeros WhatsApp - teste Meta`, GET `https://graph.facebook.com/v25.0/{WABA_ID}/phone_numbers`. WABA e número conferidos na tela do aplicativo em análise. Criado e selecionado ambiente `KidMais Meta - teste`; Authorization Bearer referencia `{{META_ACCESS_TOKEN}}`.

Felipe gerou o token pelo painel Meta; seu valor foi transferido diretamente ao valor local da variável no Postman, sem saída textual, arquivo ou compartilhamento como valor da equipe. Vault bloqueado, não desbloqueado. Tokens não estão neste documento; a validade do token temporário não é permanente.

Consulta real executada pela UI do Postman: **200 OK**, 1,12 s, resposta lista `Test Number`, número correspondente ao teste e plataforma `CLOUD_API`. Captura sem token: `postman-meta-consulta-200.jpg` no diretório de visualizações da conversa. Não é resposta de exemplo da documentação. Não houve envio de mensagem, criação de template, submissão de análise ou alteração de permissões pelo agente. Contador Meta conferido após a chamada ainda `0 de 1`; o próprio diálogo informa até 24 h para reconhecimento. Sucesso HTTP e reconhecimento do requisito são estados distintos. Diálogo fechado sem salvar alterações.


## Modelo de teste criado para gravação — 15/10/2026

**Modelo criado durante gravação (15/10):** Felipe respondeu “gravando”. Pela UI do Gerenciador do WhatsApp, criado `kidmais_confirmacao_reserva_teste_20261015`, categoria Utilidade, idioma pt_BR, na Test WhatsApp Business Account. Corpo de confirmação de reserva com quatro variáveis e exemplos fictícios; sem mídia, botões ou envio de mensagens. Após travamento inicial, página recuperada e criação concluída. Resultado conferido na lista: **Em análise**, ID `1465990385427527`, seis modelos ao todo. Captura `modelo-kidmais-criado.jpg` no diretório de visualizações desta conversa. Solicitado parar/salvar a gravação e anexar o MP4 para conferência; vídeo ainda não recebido/revisado/uploadado. Submissão de modelo é distinta da submissão de análise do app, que não foi executada. Contador de chamada management não foi reconferido nesta etapa.


**Vídeo recebido em 16/10/2026:** `Gopshup1.mp4` atual tem 31,04 s, 3110×1896, e foi conferido por amostragem de quadros a cada 3 s. Mostra Meta/Try it out ao lado do WhatsApp, autorização, disparo e nova mensagem recebida; não mostra Gerenciador de modelos nem criação do template. Evidência relacionada a messaging, não ao vídeo de management solicitado na etapa anterior. Token aparece no painel e no exemplo de requisição; não enviar esta cópia sem ocultação. Conteúdo do secret não transcrito. Nenhum upload ou submissão executado; gravação da criação de modelo continua pendente de recebimento.


**Nova demonstração de modelo (16/10/2026):** após Felipe confirmar novamente “gravando”, criado pela UI `kidmais_confirmacao_reserva_demo_20261016`, Utilidade/pt_BR, na conta de teste. ID `2881249665595282`. Corpo de confirmação de reserva com quatro variáveis, exemplos sintéticos Cliente Teste/RES-DEMO-002/21-11-2026/18h e rodapé de ambiente de teste. Criação confirmada na lista como **Em análise**, sete modelos no total; o modelo anterior de 15/10 apareceu agora Ativo — Qualidade pendente. Nenhuma mensagem enviada ou análise do app submetida. Captura sem token `modelo-demo-20261016-criado.jpg` no diretório de visualizações da conversa. Felipe orientado a parar e salvar a gravação como Gupshup-modelos.mp4; arquivo ainda não recebido nem revisado. Não afirmar que a captura gravou a área correta sem conferir o MP4.


**Conferência da nova captura (16/10/2026):** recebido `20261016-0400-23.2062739.mp4`, 88,23 s, 3812×1906. Amostragem de quadros a cada 6 s mostra painel Meta/Try it out quase todo o tempo e chat/formulário de análise ao final; não mostra criação do modelo. O modelo foi efetivamente criado via navegador integrado, mas a gravação capturou outra janela/aba. Portanto, não é evidência de management. Próxima tentativa deve validar visualmente a área do navegador integrado antes de criar qualquer outro modelo, para evitar repetição de templates sem prova. Token visível no painel: não uploadar original. Nenhum upload ou envio à revisão executado nesta conferência.


**Regravação com página correta selecionada (16/10/2026):** após nova confirmação “gravando”, criado `kidmais_reserva_gravacao_20261016`, ID `1100116759661592`, Utilidade/pt_BR na conta de teste. Confirmados toast de envio e status **Em análise** na lista com oito modelos. Quatro variáveis com exemplos sintéticos, rodapé de teste; nenhuma mensagem enviada ou análise do app submetida. Captura `modelo-gravacao-final-criado.jpg` no diretório de visualizações da conversa. Antes da gravação, aba do navegador integrado foi conferida e sua imagem exibida. Felipe orientado a parar/salvar o vídeo; conteúdo do MP4 ainda aguarda recebimento e validação, sem presumir captura correta.


**Vídeo de modelos conferido (16/10/2026):** `20261016-0403-51.4490100.mp4`, 100,80 s, 1976×1878, H.264/AAC. Quadros a cada 6 s e conferência ampliada mostram página correta, escolha Utilidade, nome `kidmais_reserva_gravacao_20261016`, idioma pt_BR, corpo e amostras sintéticas, envio, toast de confirmação e lista Em análise. Não observado token nas telas amostradas. Evidência adequada do fluxo de criação de modelo pelo WhatsApp Manager para a solicitação management; não garante aprovação Meta nem comprova fluxo dentro do KidMais. Cópia integral sem edições `Gupshup-modelos-conferido.mp4` no diretório de visualizações, original preservado. Orientado upload no campo de screencast de whatsapp_business_management; nenhum upload ou envio final executado nesta etapa.


**Avanço do rascunho Meta (16/10/2026):** por pedido “próximo passo, pode terminar”, conferida página Teste: whatsapp_business_messaging e whatsapp_business_management **Concluída**; manage_app_solution e business_management ainda 0/1. Justificativa de parceria e caixa previamente marcada pelo usuário preservadas/salvas, sem concluir requisito faltante. No Explorador do mesmo app, GET v26.0 me/assigned_applications retornou data vazia sem erro (399 ms); GET me/businesses?fields=id,name retornou (#100) Missing Permission (254 ms). Token existente tem somente escopos WhatsApp exibidos; não ampliado nem regenerado. Conteúdo do token não persistido em documentação. Requisito reconhecido para parceria ainda não comprovado após nova consulta; Meta informa até 24 h.

Retirada apenas do pedido de análise a permissão whatsapp_business_manage_events: UI confirma que trata eventos de compras/leads para anúncios, uso não demonstrado. As demais solicitações permanecem, sem revogar permissões do app nem alterar soluções. Em configurações básicas, removido URL indevido facebook.com de Termos de Serviço, trocado link de exclusão para /privacidade e adicionada plataforma Website com URL de staging; toast As alterações foram salvas conferido. Isso habilitou os campos de instruções do analista. Texto de rascunho inserido descreve fielmente vídeos pelas ferramentas Meta e parceria em configuração; não alega fluxo comprovado dentro do KidMais.

Tratamento de dados: responsável Mary Marra Menegaz - EPP (KidMais Festas), Brasil, e Sim para operadores preenchidos com informações anteriores. Modal de fornecedor pede nome, categoria e todos os países de processamento/acesso remoto; não preenchido com suposições. Pergunta assíncrona enviada a Felipe sobre pedidos de segurança nacional nos últimos 12 meses e práticas efetivas de legitimidade/contestação/minimização/registro; resposta pendente. Não selecionadas declarações desconhecidas. Cadastro individual dos fornecedores, países, FB Login e acesso de teste do analista ainda não concluídos. Código local contém Embedded Signup (components/admin/WhatsappConfiguracao.tsx), mas disponibilidade/configuração no serviço não validada. Nenhuma análise submetida, publicação do app, mensagem ou novo template nesta rodada. Capturas meta-testes-reconhecidos-20261016.jpg e meta-instrucoes-rascunho-20261016.jpg no diretório de visualizações. Pendências impedem declarar conclusão total.


**Declarações confirmadas por Felipe (16/10/2026):** respondeu “Não. nenhuma.” à pergunta sobre compartilhamento de dados Meta com autoridades por segurança nacional nos últimos 12 meses e práticas existentes para esses pedidos. Registrados no rascunho Meta Não (requests-3) e Nenhuma das opções acima (requests-4), mantendo demais práticas desmarcadas. Sem interpretação de que a empresa esteja proibida de responder. Fornecedores/países, teste business_management e acesso do analista continuam pendentes; não submetido.


**Conferência adicional e bloqueio de autorização (16/10/2026):** leitura Render get_service do staging srv-daif418ae00c73e8k2gg confirmou região virginia (EUA), branch staging e auto-deploy no. Sem alteração na infraestrutura. Render cadastrado e salvo no formulário Meta, categoria Soluções e serviços de TI, incluindo armazenamento/processamento na nuvem, país EUA, com base na região verificada e política oficial https://render.com/privacy-update. Isso não encerra verificação de outros operadores/locais remotos.

Explorador: opção Configurations mostrou configuração 2195372597859430 (Embedded Signup), tipo System User Token, escopos whatsapp_business_management, whatsapp_business_messaging e business_management. Solicitado ao usuário autorizar geração; usuário mostrou tela de adicionar/verificar número de WhatsApp, não confirmação de token. Orientação anterior abriu onboarding completo e foi corrigida: não inserir telefone nem avançar; fechar popup. Nenhum novo número verificado, token gerado ou acesso ampliado pelo agente. Necessário caminho de token apropriado sem onboarding indesejado; teste business_management segue sem conclusão.

Felipe respondeu “Não sei” sobre regiões configuradas em Gupshup/OpenAI e existência de conta de demonstração sem dados reais. Não inferir configurações padrão nem inventar credenciais/países. Política pública Gupshup menciona EUA, Europa e Ásia (https://www.gupshup.io/en/privacy-policy), sem lista suficiente dos países efetivos desta conta; contrato/configuração precisa ser verificado. Análise não finalizada/submetida. Perguntas de autoridades já respondidas e salvas conforme registro anterior. Evidência de Render salvo: meta-operador-render-20261016.jpg.


**Alternativa de login preparada (16/10/2026):** em Login do Facebook para Empresas > Configurações, iniciado assistente de nova configuração com nome Teste Meta Business Manager, variação Geral, Token de acesso do usuário (sem ativos). Lista de permissões nessa variação oferece business_management e manage_app_solution; ambas selecionadas, demais desmarcadas. **Não clicado Criar** e nenhum novo token concedido. Diferente da configuração Embedded Signup existente, esta variação não usa o cadastro incorporado de telefone. Solicitada confirmação específica antes de criar configuração com novos escopos de acesso; testes GET seguem posteriores à criação e autorização. Captura meta-configuracao-geral-preparada.jpg. Não afirmar funcionamento do login nem conclusão de testes antes de executá-los.


**Configuração Geral criada com aprovação específica (16/10/2026):** Felipe respondeu Sim, criar essa configuração. Clicado Criar e confirmado modal Teste Meta Business Manager foi criado com sucesso, ID `2356533848433310`. Variação Geral, token de usuário, escopos business_management e manage_app_solution, sem seleção de ativos. Configuração anterior de Embedded Signup preservada. Explorador atualizado, modo Configurations selecionado e nova configuração conferida como ativa na UI. Ainda não gerado token com essa configuração nem repetidas consultas; próxima etapa é o próprio Felipe clicar Generate Access Token e concluir a autorização na janela Meta, sem compartilhar valor no chat. Captura meta-configuracao-geral-criada.jpg. Não afirmar que chamadas foram reconhecidas ou que análise foi enviada.


**Novos testes executados após autorização do usuário (16/10/2026):** Felipe confirmou token gerado pela configuração Geral 2356533848433310. Sem ler/imprimir o valor, executadas pela UI do Explorador v26.0: GET me/businesses?fields=id,name retornou portfólio Kidmais Manager Staging, ID1591095999057604 (652 ms); GET me/assigned_applications retornou app Kidmais Manager Staging, ID1622943079270352 e URL de staging (502 ms). Sem erros nas duas respostas; substitui o bloqueio anterior Missing Permission para a consulta de negócios. Captura da segunda resposta recortada antes da coluna do token: meta-teste-solution-sucesso.jpg. Não salvo token em relatório, arquivo ou nova variável de equipe. Leitura da página Teste após as chamadas ainda mostra manage_app_solution 0/1 e business_management 0/1; WhatsApp messaging/management Concluída. Aviso Meta até 24h para refletir testes; resposta bem-sucedida não equivale a contador reconhecido. Não repetir chamadas sem causa. Ainda faltam fornecedores/países e acesso do analista, além de concluir campos de permissões; análise não submetida.


**Continuação da revisão (16/10/2026):** Felipe confirmou especificamente a declaração de uso permitido de public_profile. Caixa marcada e Salvar executado; cartão mudou para Editar. Evidência meta-public-profile-salvo.jpg. Em business_management, salva e reaberta a justificativa em rascunho sobre consulta de portfólios e contas WhatsApp autorizadas; texto distingue consulta de teste realizada e demonstração dentro do KidMais ainda pendente. Nenhum vídeo anexado a essa permissão e declaração de concordância mantida desmarcada. Contador exibido ainda 0/1. Evidência meta-business-rascunho-salvo.jpg. Solicitação não submetida.

Consulta oficial OpenAI: https://developers.openai.com/api/docs/guides/your-data informa residência por projeto, limitações de processamento regional e dados de sistema fora da região; endpoint global não comprova restrição territorial. Não é possível concluir a lista completa de países desta conta apenas pelo país da sede ou pela documentação geral. Gupshup/OpenAI permanecem pendentes de configuração/contrato aplicável e locais de acesso remoto. Não preenchidos países por suposição. Próximo passo operacional: demonstrar o fluxo de conexão e seleção dos ativos empresariais dentro do KidMais para business_management, com acesso de teste sem dados reais; disponibilidade ainda não validada. Registros de Render e declarações de autoridades preservados.

**Acesso para demonstração conferido (16/10/2026):** navegação somente de leitura no staging /admin/configuracoes/whatsapp redirecionou para /admin/login; não há sessão administrativa autenticada nessa aba. Solicitado ao usuário entrar diretamente com conta de demonstração sem dados reais ou informar inexistência dessa conta. Nenhuma senha solicitada no chat, credencial criada, consulta SQL, alteração de integração ou gravação executada. Após Felipe entrar, a UI mostrou Sem empresa ativa: sessão válida, mas sem acesso ativo a empresa/configuração WhatsApp. Felipe confirmou possuir outra conta de demonstração; próximo passo é trocar para essa conta vinculada a empresa fictícia. Nenhuma alteração de vínculo/permissão executada; fluxo e gravação permanecem pendentes.

**Tela de conexão acessível após troca de conta (16/10/2026):** sessão com papel Gestão e empresa Kidmais ativa; acesso /admin/configuracoes/whatsapp confirmado. A UI informa Aguardando conclusão na Meta, Nenhuma conexão WhatsApp está ativa neste ambiente, exige confirmação de senha e orienta usar somente número secundário controlado em staging, nunca o oficial. Botão Conectar desabilitado enquanto senha não preenchida; Testar e Desconectar indisponíveis. Felipe confirmou possuir número secundário sob seu controle com WhatsApp Business App. Não preenchida senha, iniciado OAuth, autorizado ativo, conectado telefone nem enviada mensagem pelo agente. Conta ativa não comprova isolamento de dados para acesso do analista; não compartilhar credenciais desta conta com Meta por inferência. Próximo passo humano: reautenticar diretamente na tela, iniciar gravação sem capturar a senha e abrir fluxo oficial; decisões de autorização/seleção de ativos precisam ser conferidas na janela Meta.
