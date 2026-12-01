# Janela de autorização Meta — 16/10/2026

## Diagnóstico

Felipe informou que a janela da Meta não abriu. A UI de staging mostrou autorização não concluída e nenhuma conexão ativa. O callback local emite essa mensagem quando não recebe `authResponse.code`; isso não identifica sozinho a causa.

Leitura do painel Meta: OAuth cliente/Web e login SDK habilitados; origem de staging e URIs de redirecionamento presentes. Nenhuma configuração remota alterada. Console da aba sem erros/avisos disponíveis na captura.

O componente chamava `FB.login` após reautenticação, requisição de início e carregamento assíncrono do SDK. A [documentação oficial Meta](https://developers.facebook.com/documentation/javascript/reference/FB.login) orienta abrir o login em resposta a clique para evitar bloqueio de pop-up. Perda de ativação do clique é hipótese compatível com o código e o relato; não foi instrumentada no navegador real.

## Correção local

Branch `codex/whatsapp-popup-20261016`, base `6557272` de origin/staging. Worktree isolado `kidmais-manager-whatsapp-popup-20261016`.

- Primeiro botão `Preparar conexão`: preserva reautenticação e criação da tentativa, carrega o SDK e limpa a senha do estado.
- Segundo botão `Continuar na Meta`: chama `FB.login` sincronamente no novo clique, sem aguardar rede. Tentativa expirada/inválida exige nova preparação.
- Cancelamento sem código e exceção do SDK limpam o listener; mensagem orienta verificar bloqueio se a janela não abrir.
- Mantidos contrato do backend, validação de origem/IDs/state e fluxo de conclusão. Nenhuma mudança de escopos, segredo, infraestrutura ou banco.

## Validação local

- Testes de handlers reais transpiliados, com hooks/SDK/transportes sintéticos: **5/5 PASS**. Cobrem fronteira síncrona do clique, senha recusada, expiração, callback sem código e exceção do SDK.
- Testes existentes `onboarding.test.ts` e `configuracao.test.ts`: **5/5 PASS**.
- ESLint do componente e teste: PASS.
- `npm run build`: PASS, inclui TypeScript e geração de páginas.
- Primeira rodada em Node **24.20.0**. Repetida em **22.23.2** (versão de `engines`/`.node-version`): os mesmos testes 5/5 + 5/5, ESLint e `next build` com TypeScript **PASS**.
- Instalação offline com `--ignore-scripts`, sem arquivos de ambiente reais; nenhuma credencial carregada nem banco acessado.

Os testes não comprovam abertura do pop-up em Chrome/Edge/Codex nem autorização real da Meta. Revisão independente somente leitura por outro agente: APROVADO tecnicamente, sem achados acionáveis, com repetição do teste sintético 5/5 PASS. Validação visual/funcional do fluxo real continua pendente. Não repetidas tentativas com número nem gravado vídeo nesta rodada.

### Limites dos testes sintéticos (revisão 16/10)

- `useState`/`useRef` são simulados; não há React DOM, renderização real nem ordem de efeitos do React.
- A "fronteira do clique" é uma flag do teste: comprova que `FB.login` roda dentro do `onClick`, sem `await` antes. Não comprova a ativação transitória do navegador nem que o SDK abre a janela de forma síncrona.
- O SDK, a reautenticação e as rotas são substituídos; contrato real da Meta, `postMessage` da janela e conclusão no backend não são exercitados.
- O teste `.mjs` não está em script npm nem no CI (`ci.yml`); roda apenas manualmente com `node --test`.
- Risco residual, não bloqueante: um duplo clique muito rápido em `Continuar na Meta`, antes da nova renderização, poderia chamar `FB.login` duas vezes.

## Publicação em staging — 16/10/2026

Executada após autorização explícita de Felipe ("autorizo o merge do PR #166 em staging e o deploy manual somente de kidmais-manager-staging").

- **Candidata:** `d968d53`. CI GitHub `38857027297` com **success** nesse SHA.
- **PR #166:** mergeado com o SHA de head exigido. Merge `4f9e844` (pais `6557272` + `d968d53`), mesma árvore da candidata (`588b03f`).
- **Render (leitura antes do merge e do deploy):** staging, production e cron com auto-deploy OFF; branches `staging`/`production`.
- **Deploy manual:** só do web `srv-daif418ae00c73e8k2gg`, `dep-db8rkie7bikc739122n0`, commit `4f9e844`, **live às 05:54:36Z**. Cron e produção não foram tocados.
- **Pós-deploy:** `/api/health` HTTP 200; zero logs de erro/aviso a partir de 05:54Z. O chunk publicado contém "Preparar conexão", "Continuar na Meta" e a mensagem de expiração.
- **Rollback, se necessário e autorizado:** `dep-db8c9p2vcj2c738vra40` (`6557272`).
- **Sem alteração de:** env, banco, migrations, secrets ou permissões Meta.

**Validação real: PENDENTE.** Precisa de sessão administrativa de Felipe: confirmar a senha, Preparar conexão, Continuar na Meta e observar se a janela abre. Não declarar o problema resolvido antes disso.

### Plano original

Revisar a candidata, publicar por PR para staging e, com autorização explícita, fazer deploy manual somente de `kidmais-manager-staging` (`srv-daif418ae00c73e8k2gg`, workspace `tea-daidbj95efls73d2bcf0`). Revalidar branch/auto-deploy antes do push/merge e o commit exato antes do deploy. Sem migrations, mudança de env ou produção. Após deploy: health e conferência visual dos dois botões; usuário faz reautenticação/autorização do número secundário. Recuperação proposta: deploy do commit anterior, também sujeito a autorização. Não declarar o problema resolvido em staging antes dessa validação.

## Teste humano e acesso de nova empresa — 16/10/2026

Felipe informou que o pop-up agora abriu e fechou imediatamente: o fluxo real não foi concluído. Não considerar o problema resolvido apenas pelo deploy ou testes sintéticos. Causa do fechamento ainda não identificada; não inferir cancelamento voluntário, bloqueio de pop-up, escopos ou rejeição da Meta sem evidência adicional.

Depois de criar outra empresa pelo painel do desenvolvedor, a UI da sessão Gestão na empresa Glass omitiu o menu de configuração WhatsApp. Acesso direto à página mostrou erro genérico e Carregando permanente. Leitura pela UI da rota GET /api/admin/configuracoes/whatsapp retornou ok=false, codigo=WHATSAPP_AUTORIZACAO_RECUSADA, erro=Somente representante autorizado pode consultar esta configuração. Sem consulta SQL ou alteração de permissões.

Código confirma: consultarConfiguracaoWhatsapp exige temAutoridadeDePlataforma; lib/autenticacao/plataforma.ts usa papel global REPRESENTANTE_AUTORIZADO, distinto do papel Gestão da membership. Identidades criadas por empresa nascem sem essa autoridade. A conexão atual é buscada/gravadada por ambiente e limita a uma conexão configurada por ambiente; não representa onboarding WhatsApp independente por tenant. Não elevar usuário de empresa a administrador de plataforma para contornar esse desenho.

Há dois problemas separados: fechamento imediato da janela Meta na conta que tinha acesso e recusa de autorização na nova conta/empresa. UX deveria exibir recusa de acesso e encerrar carregamento; permitir WhatsApp por empresa exige escopo próprio de arquitetura, credenciais e isolamento. Nenhuma correção adicional publicada ou acesso concedido nesta rodada.
## Recusa explícita da Meta por elegibilidade — 16/10/2026

Nova captura de Felipe mostra o diálogo OAuth do app 1622943079270352 com: Embedded signup is only available for BSPs or TPs. É evidência explícita de recusa por elegibilidade do app para Embedded Signup, distinta de bloqueio do pop-up, senha do KidMais e autorização de empresa Glass. A janela agora abre, porém a integração segue sem homologação.

Conferência somente leitura no painel Torne-se um Provedor de Tecnologia: 1/2 etapas, empresa Aprovado, solução Kidmais Gupshup OD 1376619817878710 / parceiro 340384197887925 com Aceitação pendente. Painel exibe Em análise no bloco genérico; isso não comprova que o rascunho específico foi enviado ou aprovado. Não modificado status, modo live, permissões ou solução.

Guia oficial https://partner-docs.gupshup.io/docs/get-solution-id-from-meta confirma revisão/acesso avançado e aceitação/mapeamento da solução pela Gupshup como etapas; permite evidências alternativas pelas APIs/Try it out para mensagens e pelo WhatsApp Manager para criação de modelos. A orientação anterior de exigir concluir Embedded Signup antes da habilitação foi prematura; não tratar o próprio onboarding bloqueado como pré-requisito universal dos vídeos WhatsApp. Exigências específicas de outras permissões, acesso do analista e países de operadores ainda precisam ser resolvidas honestamente. Próximo foco: concluir habilitação Tech Provider e pendência da parceria, não repetir conexão, trocar número/empresa ou corrigir popup indiscriminadamente.
## Gupshup autenticada: aprovação pendente — 16/10/2026

Após autenticação manual de Felipe, portal https://partner.gupshup.io/web/onboarding exibiu Your partner application is submitted for approval e Application status is pending. Acesso ao restante do portal bloqueado até aprovação. Prazo informado pela página: 1–2 dias úteis. Última atualização exibida: 16/10/2026 03:59 AM, fuso não informado; não converter para horário local. Contato de suporte exibido: partner.support@gupshup.io.

Isso confirma submissão do cadastro de parceiro Gupshup, não aprovação nem conferência do ID mapeado: a tela pendente não mostra os dados da solução. Sem refresh repetitivo, alteração de cadastro, envio de e-mail ou nova tentativa Embedded Signup nesta rodada. Próximo passo externo é decisão Gupshup; formulário Meta ainda possui pendências independentes de tratamento de dados/instruções e testes extras, não deve ser considerado pronto ou enviado.