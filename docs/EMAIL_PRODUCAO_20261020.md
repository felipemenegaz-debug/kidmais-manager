# Prova de entrega de e-mail em produção — 20/10/2026 (V6 da abertura da venda)

**Status: PREPARADO E ENSAIADO LOCALMENTE, NÃO EXECUTADO.** Nada foi lido, configurado, conectado ou enviado em produção ou
staging nesta preparação. Nenhuma variável de ambiente foi criada ou alterada. Executar qualquer bloco, gravar variáveis ou
disparar deploy exige autorização própria de Felipe ([OPERACAO_AGENTES.md](OPERACAO_AGENTES.md)). Preparar e ensaiar não
autoriza enviar.

Equivalente de produção do E0 de staging ([EMAIL_STAGING_LANCAMENTO_20261011.md](EMAIL_STAGING_LANCAMENTO_20261011.md),
PASS em 13/10). A diferença é o formato: em vez do heredoc de node do E0, a prova usa blocos de Shell no padrão revisado de
18–20/10 (o mesmo do [reparo dos bloqueios](REPARO_BLOQUEIOS_PRODUCAO_20261020.md)).

| Peça | Arquivo |
|---|---|
| Executor (roda no Shell, a partir da pasta própria) | [`scripts/email-producao-20261020.cjs`](../scripts/email-producao-20261020.cjs) |
| Testes do executor | [`scripts/email-producao-20261020.test.cjs`](../scripts/email-producao-20261020.test.cjs) |
| Gerador dos blocos | [`scripts/bloco-shell-email-producao-20261020.cjs`](../scripts/bloco-shell-email-producao-20261020.cjs) |
| Testes dos blocos (bash e bash -i) | [`scripts/bloco-shell-email-producao-20261020.test.cjs`](../scripts/bloco-shell-email-producao-20261020.test.cjs) |
| CI | step "Prova de entrega de e-mail em produção (V6)" em `.github/workflows/ci.yml` |

## 1. O que a prova comprova (e o que não comprova)

- **Comprova:** o web de produção (`srv-dak77m2d0e5s73b8rkkg`) envia e-mail de verdade pelo **mesmo transporte do app**
  (`lib/acessos/email.ts` do deploy, conferido por sha256), pelo remetente verificado
  `nao-responda@notificacoes.kidmaisfestas.com`, com a chave de produção; e que o canal oficial
  `contato@demerzellabs.com.br` recebe mensagens (prova também o recebimento no endereço novo).
- **Não comprova:** cadastro, confirmação de conta, convite, recuperação de senha, cobrança ou qualquer fluxo com banco. Não
  lê nem grava o banco, não cria usuário ou empresa, não aceita termos, não cria cobrança, não consome vaga Fundador.
- `ACEITO_PROVEDOR_ENTREGA_PENDENTE` significa que o Resend **aceitou**; a entrega só fica provada quando Felipe vê a
  mensagem na caixa de `contato@` ou o evento **Delivered** desse id no Resend (§6).

## 2. Decisões desta peça

> **Bloqueio em production (B-27, 07/11/2026).** A prova de e-mail fica no próprio escopo e não é vetada por esta nota. A última frase de D4 não é caminho de abertura: uma decisão de abrir a venda antes não basta, porque a abertura segue o gate da D-COBRANCA-LIVE.
>
> Vale enquanto a dívida D-COBRANCA-LIVE estiver aberta, com qualquer dado no ambiente, chamado de "teste" ou não; a reabertura técnica da promoção não libera este caminho. Para sair do bloqueio é preciso o fechamento formal da dívida, a entrega própria de abertura da L2, R3 PASS imediatamente antes e autorização própria de Felipe para cada ativação. Com a dívida aberta, cada deploy, env, E9, E10 ou promoção seletiva ordinários em production exige R3 PASS antes da mudança; a única exceção é a recuperação contida (RC, §9.2.5).
>
> Referência: [plano de promoção, rodada 34, §9.2.6](PLANO_PROMOCAO_PRODUCTION_20261025.md#926-d-cobranca-live-gate-de-ativação); o plano é local e ainda não está versionado neste repositório. Esta nota não autoriza nada, não afirma estado atual de serviço ou variável e, nos passos de production sujeitos à dívida, prevalece sobre o texto abaixo. Não trata de staging nem de sandbox.

| # | Decisão | Motivo |
|---|---|---|
| D1 | Destinatário **fixo no código**: `contato@demerzellabs.com.br`. Nenhum parâmetro de destinatário (argumento extra = recusa). | Canal oficial; um envio a um endereço nosso não expõe terceiros. |
| D2 | **Envio único**, sem retentativa. Registro exclusivo (`wx`, 0600, pasta 0700) em `data/lancamento-email-producao-20261020/teste-envio.json` no **disco persistente**, gravado **antes** do envio. | Impede replay mesmo depois de deploys; qualquer resultado diferente de ACEITO trava a repetição até nova decisão. |
| D3 | Transporte conferido por **conteúdo** (sha256 de `lib/acessos/email.ts` `0ff9c138…363b` e `lib/acessos/erros.ts` `883b0944…74d2`, árvore `7ce0916`), e não pelo SHA do commit LIVE. | Gravar `EMAIL_PROVIDER`/`EMAIL_REMETENTE` dispara deploy; outro deploy legítimo (ex.: textos legais) mudaria o commit sem mudar o transporte. Se o transporte mudar, a prova recusa (`TRANSPORTE_DIVERGENTE`) e o pacote precisa ser regerado. O commit LIVE aparece na saída e no registro. |
| D4 | **Flags da venda desligadas** (`CADASTRO_PUBLICO_ATIVO`, `ASSINATURA_PLANOS_ATIVOS`, `RECUPERACAO_SENHA_ATIVA`): ausente, vazia ou `false`. Ligada (`true` em qualquer caixa) ou valor inesperado = **recusa** antes de tudo. | A prova não depende delas (o envio não passa por cadastro, planos ou recuperação). Mas o plano prevê a prova **antes** da abertura: flag ligada é divergência do estado revisado e significa que fluxos reais de e-mail já estão abertos ao público (§7). Parar e decidir é mais barato que provar num estado não revisado. Se Felipe decidir abrir a venda antes, regerar o pacote sem essa guarda. |
| D5 | `RESEND_API_KEY`: só **presença, tamanho e prefixo `re_`**; formato `re_` + 8–200 de `[A-Za-z0-9_-]`. Nunca o valor. | Política de segredos. A chave só vai no cabeçalho HTTP para `api.resend.com`, dentro do transporte do produto. |
| D6 | CONFERIR é **somente leitura**: não grava no disco persistente (nem cria a pasta do registro) e não envia. O próprio produto (`situacaoEmail`) precisa dizer `configurado: true`. | Permite conferir o ambiente quantas vezes for preciso antes do único ENVIAR. |
| D7 | Falha do transporte **não** é repetida: recusa HTTP do provedor vira `RECUSADO_PROVEDOR_NADA_ENVIADO_NAO_REPETIR`; falta de resposta/timeout/erro vira `FALHA_OU_ENVIO_INCERTO_NAO_REPETIR`; aceito sem id vira `ACEITO_SEM_IDENTIFICADOR_NAO_REPETIR`. | Timeout pode ter enviado; só uma decisão humana (com o painel do Resend) libera nova tentativa, com pacote novo. |

## 3. Pré-requisitos (fora do Shell)

1. **Chave (Felipe, no Resend):** criar uma API key **de produção** com permissão **Sending access** restrita ao domínio
   `notificacoes.kidmaisfestas.com` (não reutilizar a de staging; não "Full access"). Nome sugerido:
   `kidmais-manager-production-envio`. O domínio já está verificado no Resend (E0). O valor nunca passa pelo chat, Git ou
   agente.
2. **Gravar a chave (Felipe, no painel do Render):** web de produção `kidmais-manager-production`
   (`srv-dak77m2d0e5s73b8rkkg`) → Environment → adicionar `RESEND_API_KEY` → **Save only** (sem rebuild/deploy). O
   agente não clica em "Show secret"/"Copy value" nem lê o valor.
3. **Gravar provedor e remetente (Claude, com autorização específica de Felipe para env em produção):** pela integração
   Render, adicionar ao mesmo serviço `EMAIL_PROVIDER=resend` e
   `EMAIL_REMETENTE=Kidmais Manager <nao-responda@notificacoes.kidmaisfestas.com>`. **Isso dispara um deploy** do commit
   da branch `production` (hoje `7ce0916`) que já leva junto a chave salva no passo 2. Acompanhar esse único deploy até
   LIVE e health 200, sem duplicar.
   - **A partir deste LIVE, o e-mail transacional do app sai de verdade** (§7). A ordem 2 → 3 garante que o app não fica
     com `EMAIL_PROVIDER=resend` sem chave (aí ele só responde "não configurado", sem envio).
4. **Antes de colar:** confirmar por leitura (metadados Render) que o LIVE é o deploy do passo 3, sem deploy em andamento;
   que `KIDMAIS_DEPLOY_ENV=production` existe no web (já exigido pelo reparo de 20/10); e que as três flags da venda
   continuam ausentes. Qualquer divergência → parar e reapresentar.
5. **Pacote:** conferir sha256 e bytes dos blocos (§8) contra o `MANIFESTO.sha256` do pacote antes de colar.

## 4. Roteiro no Web Shell de produção

Uma sessão do Web Shell do `srv-dak77m2d0e5s73b8rkkg` (bash interativo), de até 5 minutos. Cada bloco é colado **inteiro,
uma vez**, seguido de Enter.

1. **CONFERIR** (`BLOCO-SHELL-EMAIL-PRODUCAO-20261020-CONFERIR.sh`). Esperado: `ARQUIVOS_OK 1`, uma linha JSON
   `{"resultado":"CONFERIDO_PRONTO_PARA_ENVIO", … "chave":{"presente":true,"tamanho":<n>,"prefixoRe":true},
   "flags":{… "desligada" …},"transporte":"CONFERIDO"}`, `SEM_REGISTRO …` e `CODIGO_SAIDA_BLOCO=0`. Qualquer outro
   código → parar, copiar a saída e não colar o ENVIAR.
2. **Autorização específica do envio** (Felipe), já com o CONFERIR = 0 na tela.
3. **ENVIAR** (`BLOCO-SHELL-EMAIL-PRODUCAO-20261020-ENVIAR.sh`) **uma vez**. Esperado: `JA_PRESENTE` (o executor já
   estava na pasta própria), `{"resultado":"ACEITO_PROVEDOR_ENTREGA_PENDENTE","provedor":"resend","idExterno":"<id>",
   "destinatario":"contato@demerzellabs.com.br", … "registroFinal":"GRAVADO" …}`, a listagem do registro com
   `-rw-------` e `CODIGO_SAIDA_BLOCO=0`. Copiar a saída (o `idExterno` não é segredo).
4. **LIMPEZA** (opcional; `BLOCO-SHELL-EMAIL-PRODUCAO-20261020-LIMPEZA.sh`): remove o executor da pasta própria e a pasta
   (`PASTA_REMOVIDA`, código 0). A pasta própria some de qualquer forma no próximo deploy. O registro anti-replay em
   `data/` **fica** (é o que impede a repetição).
5. Fechar o Shell. Confirmar o recebimento (§6) e registrar a evidência sanitizada (sem cabeçalhos nem chave).

Colagem: se aparecer o prompt `>` depois de colar, a colagem ficou incompleta → Ctrl-C (nunca colar por cima do `>`) e
colar o MESMO bloco. Ctrl-C durante o ENVIAR **depois** de `ARQUIVOS_OK` = estado incerto: não repetir; rodar o CONFERIR
(se ele disser código 3, a intenção foi gravada) e decidir pelo painel do Resend.

## 5. Códigos de saída

| `CODIGO_SAIDA_BLOCO` | Significado | O que fazer |
|---|---|---|
| 0 | CONFERIR: pronto para o envio. ENVIAR: `ACEITO_PROVEDOR_ENTREGA_PENDENTE` com id. LIMPEZA: concluída. | Seguir o roteiro. |
| 1 | Recusado **antes** de gravar ou enviar: serviço/ambiente (`SERVICO_RECUSADO`, `FORA_DO_RENDER`, `AMBIENTE_RECUSADO`), env (`EMAIL_PROVIDER_DIVERGENTE`, `EMAIL_REMETENTE_DIVERGENTE`, `RESEND_API_KEY_AUSENTE`, `RESEND_API_KEY_FORMATO`), flags (`FLAG_VENDA_LIGADA <flag>`, `FLAG_VENDA_VALOR_INESPERADO <flag>`), transporte (`TRANSPORTE_AUSENTE …`, `TRANSPORTE_DIVERGENTE …`, `TRANSPORTE_NAO_CARREGOU`, `EMAIL_NAO_CONFIGURADO_NO_PRODUTO`), disco (`DISCO_PERSISTENTE_AUSENTE`, `PASTA_REGISTRO_RECUSADA`). | Nada foi gravado nem enviado. Corrigir a causa (env, deploy) com autorização e recomeçar pelo CONFERIR. Transporte divergente = pacote novo. |
| 2 | Intenção gravada e o envio **falhou ou ficou incerto** (`RECUSADO_PROVEDOR_NADA_ENVIADO_NAO_REPETIR`, `FALHA_OU_ENVIO_INCERTO_NAO_REPETIR`, `ACEITO_SEM_IDENTIFICADOR_NAO_REPETIR`, `ERRO_INESPERADO`). | **Não repetir.** Conferir no painel do Resend (Emails/Logs) se houve envio para `contato@`. Nova tentativa só com decisão de Felipe e pacote novo (outra pasta de registro). |
| 3 | `REGISTRO_JA_EXISTE_REPLAY_RECUSADO`: a prova já foi tentada. | Nada enviado agora. Ler o registro anterior (situação, id) e decidir. |
| 4 | Recusa do **bloco** antes do executor (`DEPLOY_INACESSIVEL`, `FERRAMENTA_AUSENTE`, `CONTEUDO_DIVERGENTE`, `JA_EXISTE_DIFERENTE`, `GRAVACAO_FALHOU`, `DESTINO_INACESSIVEL`, `TEMPORARIO_FALHOU`). | Nada executado. Conferir o sha do bloco colado; não colar por cima. |
| outro / sem a linha | 127 (linha perdida), 130 (Ctrl-C), 143 (sinal), ou nenhuma linha `CODIGO_SAIDA_BLOCO` (colagem incompleta, shell errado = `SHELL_ERRADO_NAO_E_PRODUCAO`). | Parar e ler a saída. Para o ENVIAR, tratar como incerto (código 2). Depois de um Ctrl-C, um CONFERIR com código 0 significa que nada foi enviado (não há registro); código 3, que a intenção foi gravada. |

ENVIAR com código 0 mas **sem** a linha JSON de resultado: tratar como 2 (P3-1 da revisão). Avisos esperados na saída,
sem efeito: `MODULE_TYPELESS_PACKAGE_JSON` do Node e, se o provedor recusar, uma linha `HTTP <status>` do transporte.
Ao passar o env (passo 3 do §3), usar a integração **sem `replace`**.

## 6. Como confirmar o recebimento

- **Caixa de `contato@demerzellabs.com.br`** (Felipe): mensagem "[TESTE] Kidmais Manager: prova de e-mail de producao", de
  `Kidmais Manager <nao-responda@notificacoes.kidmaisfestas.com>`, sem link, texto "Teste autorizado do transporte de
  e-mail do Kidmais Manager em PRODUCAO…". Conferir também a pasta de spam/lixo (se cair lá, registrar: indica ajuste de
  reputação/SPF/DKIM/DMARC antes da abertura).
- **ou** no Resend, o evento **Delivered** do `idExterno` impresso (Emails → buscar pelo id), sem abrir outras mensagens.
- Sem recebimento nem Delivered em 30 min: tratar como falha de entrega (Bounced/Complained/Suppressed no Resend) — não
  repetir automaticamente.

## 7. Levantamento: o que passa a enviar e-mail em produção com `EMAIL_PROVIDER=resend`

Lido no código de `7ce0916` (production). Todo envio passa por `criarEnviarEmail()` de `lib/acessos/email.ts`. Com
`EMAIL_PROVIDER` ausente (estado atual) o transporte responde `EMAIL_NAO_CONFIGURADO` e **nada sai**; ao configurar o
Resend, os fluxos abaixo **passam a enviar de verdade**.

| Fluxo | Onde | Quem dispara | Com as flags atuais (desligadas) |
|---|---|---|---|
| Convite de usuário pela empresa (Configurações → Usuários: convidar / reenviar convite) | `lib/acessos/convites-empresa.ts` (`convidarNaEmpresa`, `alterarConviteNaEmpresa`) via `app/api/admin/configuracoes/usuarios/route.ts` | Gestão de uma empresa ATIVA (hoje só a Kidmais), por clique | **LIGA.** Não há flag: cada convite/reenvio envia e-mail real com link (`ADMIN_AUTH_ORIGIN` + `#t=token`). Antes, o convite era criado e o envio falhava ("não configurado"). |
| Painel do desenvolvedor: provisionar contratante (convite de Gestão), convidar usuário, reenviar convite | `lib/desenvolvedor/empresas.ts` (`provisionarContratante`), `lib/desenvolvedor/vinculos.ts` (`convidarUsuario`, `reenviarConvite`) | Felipe/desenvolvedor, por clique (com reautenticação no provisionamento) | **LIGA.** A prévia passa a dizer "O e-mail do convite é enviado logo após a confirmação". |
| Painel do desenvolvedor: recuperação de senha de um usuário | `lib/desenvolvedor/vinculos.ts` (`solicitarRecuperacaoPeloPainel`) | Desenvolvedor, por clique | **LIGA** (não depende de `RECUPERACAO_SENHA_ATIVA`). |
| Recuperação pública de senha ("esqueci a senha") | `lib/acessos/recuperacao.ts` via `app/api/acesso/recuperacao/route.ts` | Qualquer visitante | **Continua desligada:** exige `RECUPERACAO_SENHA_ATIVA=true` **e** e-mail configurado (`lib/acessos/disponibilidade.ts`). |
| Cadastro público (confirmação de conta / "conta já existe") | `lib/cadastro/publico.ts` via `app/api/cadastro/route.ts` | Qualquer visitante | **Continua desligado:** exige `CADASTRO_PUBLICO_ATIVO=true`, criação direta desligada e e-mail configurado; e responde 503 enquanto houver bloqueio global de agenda. |
| Aviso de renovação Fundador | `lib/assinatura/renovacao-fundador.ts` | Só pelos scripts manuais `assinatura-renovar.cjs` (só banco local + e-mail em arquivo) e `assinatura-renovar-restrito.cjs` (recusa produção) | **Não liga.** Nenhuma rota, cron ou rotina do app chama `processarRenovacao`. |
| Cron de assinaturas (produção) | `scripts/assinatura-cron.cjs` | Agendamento | **Não envia e-mail** (só reconciliação/conferência; em produção só `conferir`). |
| Marketing, Convites de festa (IA), WhatsApp, OTP de identidade | `lib/marketing`, `lib/convites`, `lib/identidade` | — | **Não usam e-mail** (OTP vai por WhatsApp/Gupshup). |
| Cobrança Asaas | `lib/assinatura/asaas.ts` | — | O app não envia e-mail de cobrança; clientes são criados com `notificationDisabled: true` (o Asaas não notifica). |

**Nada dispara sozinho:** não há fila, cron ou `after()` que envie e-mail sem ação de alguém. Convites pendentes já
criados em produção **não** são reenviados automaticamente; só saem se alguém clicar em reenviar. O painel do
desenvolvedor e o resumo passam a mostrar "e-mail configurado" (`situacaoEmail`), e os alertas do painel deixam de
apontar e-mail não configurado; o alerta "Convite não enviado" passa a sugerir "Reenvie pela ficha" para convites criados
e nunca enviados (`lib/desenvolvedor/alertas.ts`). Antes de reenviar algum, conferir se o destinatário e o convite ainda
fazem sentido (o reenvio gera link novo e e-mail real).

## 8. Riscos e pontos para Felipe

1. **E-mail transacional real a partir do deploy do passo 3** (§7): qualquer convite criado/reenviado por quem tem
   Gestão na Kidmais, e as ações do painel do desenvolvedor, enviam e-mail real com link de acesso. Orientar a equipe;
   evitar testes com endereços de terceiros.
2. **Origem dos links:** os links de convite/recuperação usam `ADMIN_AUTH_ORIGIN`. O [handoff de produção](HANDOFF_V1_PRODUCAO.md)
   (histórico de 15/09) registra esse valor apontando para a URL `onrender.com`. Não foi lido nesta preparação. Antes de usar convites reais, conferir (por
   nome/valor não secreto, com autorização) se a origem é a pública desejada.
3. **Flags:** a prova recusa com qualquer flag da venda ligada (D4). Se a venda for aberta antes da prova, o CONFERIR
   dará código 1 (`FLAG_VENDA_LIGADA …`): decidir e regerar o pacote.
4. **Chave:** escopo mínimo (Sending access + domínio). Se o valor aparecer em chat, log ou print, revogar no Resend e
   criar outra (Save only de novo; não precisa regerar o pacote).
5. **Reputação/entrega:** primeira mensagem de produção para um endereço nosso; se cair em spam, tratar antes da abertura.
6. **Custo:** um envio na conta Resend, a duração do Shell e um deploy (passo 3); nenhum recurso novo.
7. **Transporte divergente:** se `lib/acessos/email.ts` ou `erros.ts` mudarem em produção antes da prova, o executor recusa
   (código 1). Regerar e revisar o pacote.

## 9. Rollback

- **Desligar o envio real (agente, P2-1 da revisão de 20/10):** gravar `EMAIL_PROVIDER=desativado` no web de produção
  pela integração do Render **em modo de mescla, sem `replace`** (`replace: true` apagaria todas as variáveis, inclusive
  os segredos). Qualquer valor diferente de `resend`/`arquivo` é tratado como desligado (`lib/acessos/email.ts`,
  `situacaoEmail`). Isso dispara um deploy do mesmo commit — exige autorização própria.
- **Remover a variável de fato:** só Felipe, no painel do Render (Environment → excluir → "Save only" ou deploy).
  `RESEND_API_KEY` pode ficar (sem `EMAIL_PROVIDER=resend` ela não é usada) ou ser revogada no Resend.
- **Se a prova der código 2:** o app continua com `EMAIL_PROVIDER=resend` e os convites tendem a falhar com "provedor
  recusou"; avaliar o desligamento acima (P3-8 da revisão).
- **Não apagar** o registro `data/lancamento-email-producao-20261020/teste-envio.json` (é a trava anti-replay e a
  evidência), nem mensagens ou logs do Resend.
- O executor não muda banco nem código: não há rollback de dados.

## 10. Blocos e validação local

Blocos gerados da árvore `7494087` (`node scripts/bloco-shell-email-producao-20261020.cjs TODOS 7494087 <pasta>`):

| Bloco | sha256 | bytes |
|---|---|---|
| `BLOCO-SHELL-EMAIL-PRODUCAO-20261020-CONFERIR.sh` | `8f77a397d84d1b3a5463b50bebc5ee0e4ae352c9375d1c056a02d55bdb3ad10f` | 9612 |
| `BLOCO-SHELL-EMAIL-PRODUCAO-20261020-ENVIAR.sh` | `7cdbb59c0399d544f716c12cb1869dc00306af91a1310f6f9e7585f1bbdd47ed` | 9743 |
| `BLOCO-SHELL-EMAIL-PRODUCAO-20261020-LIMPEZA.sh` | `9e9967a088c166e14dd707355fbb58f2c67977f24b383ecacdaa5b419fbdf3b3` | 2285 |

Executor transportado: `scripts/email-producao-20261020.cjs` sha256 (LF) `ba56b8ce526f7f6f65dbac23a6378280cca6d51ccdea847144f9d4df9007ce63`. Os bytes do gzip dependem do
SO/zlib do gerador (Windows, Node 24.20.0); o conteúdo transportado é conferido pelo sha do executor.

Validação local em 20/10/2026 (nenhum envio, rede bloqueada nos testes, nada em /opt):

- `node --test scripts/email-producao-20261020.test.cjs scripts/bloco-shell-email-producao-20261020.test.cjs`: **20/20**
  (12 do executor: guarda de alvo antes de ler disco, env ausente/inválida, flags, CONFERIR somente leitura, transporte e
  disco, envio único com intenção antes, sem parâmetro de destinatário, falha sem retentativa, replay, transporte
  TypeScript real com rede simulada, sigilo na CLI real; 8 dos blocos: estrutura/ASCII/≤ 32 KB, carga, guarda de serviço,
  execução com bash, recusas do bloco, **colagem com `bash -i`** (executada, não pulada) e colagem truncada, LIMPEZA, fixação byte a byte dos 3 blocos no mesmo gerador).
- `npx tsc --noEmit`: OK. ESLint dos 4 arquivos novos: OK. `npm run check:v1:static`: PASS (testes, lint, TypeScript e build).

## 11. Revalidação de 23/10/2026: novo `lib/acessos/erros.ts` (mudança só de tipo)

Pedido de Felipe (23/10): revalidar o pacote para o novo `erros.ts` da integração CPF/Fundador + textos/comprovante +
arrependimento (branch `codex/integracao-cpf-textos-arrependimento-20261023`), com justificativa e revisão do Astra.

**Motivo:** o executor fixa por hash (LF) os dois arquivos do transporte. A integração muda `erros.ts`, e o passo 5 do CI
(estes testes) falhava com `TRANSPORTE_DIVERGENTE ERROS` (8 de 20).

**A mudança é só de tipo:**
- o diff de `erros.ts` contra o staging é **uma linha**: a união `AcessoErroCodigo` ganha 10 códigos
  (`FUNDADOR_OFERTA_EXPIRADA`, `CAMPANHA_DESLIGADA`, `CAMPANHA_REGRA_PENDENTE`, `CAMPANHA_ANTES_DA_ABERTURA`,
  `CPF_INDISPONIVEL`, `CONTINUIDADE_PENDENTE`, `CONTINUIDADE_INDISPONIVEL`, `DOCUMENTOS_ATUALIZADOS`,
  `ARREPENDIMENTO_INDISPONIVEL`, `DOCUMENTO_DIVERGENTE`). Nenhuma classe, função ou valor muda;
- `typescript.transpileModule` (TypeScript 5.9.3) emite **JavaScript idêntico** para a versão antiga e a nova;
- `stripTypeScriptTypes` do Node (o que o executor usa ao importar `email.ts`) dá saída idêntica, ignorando espaços;
- `lib/acessos/email.ts` **não mudou** e continua com o hash fixado `0ff9c138…`;
- o hash antigo de `erros.ts` só estava fixado no executor.

**O que mudou no pacote:**

| Item | Antes | Depois |
|---|---|---|
| `erros.ts` fixado no executor (LF) | `883b0944b061aabb0f68bb654ab647f6368c018f2dad22247e0be3e777f574d2` | `77ebaaf0791d82f38464869f57d94bbd494ad70bb19ad83e1be9d56da0ea3dd1` |
| Executor `email-producao-20261020.cjs` (LF) | `ba56b8ce…` | `1f9ec23b6e8a0b730f72ef1a0e5649b85205e74c8e7e9ef6564619307e07b028` |
| Bloco CONFERIR | `8f77a397…` (9612 bytes) | `dd8ebb2fb2a75e3cf5f1a3f851088eb6fde274d81b38d34ab0bed61640e63c97` (9985 bytes) |
| Bloco ENVIAR | `7cdbb59c…` (9743 bytes) | `85218447e5fc14fb674896ac8de598faf44e67fcb265435c6a68ec4744503ecb` (10116 bytes) |
| Bloco LIMPEZA | `9e9967a0…` (2285 bytes) | `03bcae5b5b9ba4553dc1f62afd639d413b2c9690d5de8836cb63fa654468af5c` (2285 bytes) |

- O executor muda só no hash fixado e no comentário de justificativa. Os blocos mudam porque carregam o executor (CONFERIR e ENVIAR) ou o seu sha (LIMPEZA).
- O rótulo dos blocos continua `7494087`.
- Mesmo gerador da §10: Windows, Node 24.20.0, zlib 1.3.2.1-motley-42c2f19.

**Validação:** `node --test scripts/email-producao-20261020.test.cjs scripts/bloco-shell-email-producao-20261020.test.cjs`:
**20/20** (antes: 12/20). Nenhum envio; nada executado em Render ou produção.

**Consequência operacional:**
- O pacote anterior (`8f77a397…`/`7cdbb59c…`/`9e9967a0…`) continua sendo o que confere com o `erros.ts` da produção atual.
- O pacote novo só confere num deploy que já tenha o novo `erros.ts`, isto é, depois que esta integração chegar ao ambiente.
- Nos dois casos o executor recusa com `TRANSPORTE_DIVERGENTE ERROS` logo depois de validar a env, antes do disco, do replay, de carregar o transporte e de qualquer envio, e sem gravar nada (código 1).
- O envio V6 não foi executado. Ao usá-lo, gerar os blocos a partir do commit do deploy alvo e conferir os sha acima.

## 12. Revalidação de 08/11/2026: novo `lib/acessos/email.ts` (só o texto das mensagens)

Pedido de Felipe (08/11): trocar o nome do produto no texto dos e-mails de acesso, de "Kidmais Manager"/"equipe Kidmais"
para "iA.Fest", antes de levar o remetente `iA.Fest <nao-responda@notificacoes.demerzellabs.com.br>` para production.
Branch `codex/email-texto-iafest-20261108`, base staging `35b6c7c3`.

**Motivo:** o executor fixa por hash (LF) o `email.ts`; o passo 5 do CI falhava com `TRANSPORTE_DIVERGENTE EMAIL` (8 de 20).

**A mudança é só de texto:**
- o diff de `email.ts` troca 5 trechos em `mensagemConvite` e `mensagemRecuperacao` (assunto e parágrafos);
- `situacaoEmail`, `criarEnviarEmail`, `corpo`, `linkComToken` e a chamada ao Resend não mudaram;
- o executor não usa `mensagemConvite` nem `mensagemRecuperacao`: monta o próprio assunto e corpo;
- `erros.ts` não mudou e continua com o hash `77ebaaf0…`.

**O que mudou no pacote:**

| Item | Antes | Depois |
|---|---|---|
| `email.ts` fixado no executor (LF) | `0ff9c1388da510f5ca4f145831ee285bdd41984e670a19107f83b1152af0363b` | `3df0a128b8951b966a6cf044f37f636d82e079d94449629dff80031de3cbd0ad` |
| Executor `email-producao-20261020.cjs` (LF) | `1f9ec23b…` | `1d4ec3d73aab26e8c199a90b238768b08a53e323f6986925f3a813db5bfaa4b6` |
| Bloco CONFERIR | `dd8ebb2f…` (9985 bytes) | `85033ef143b21eb95e66129ceec44b9d11375fab9c102911274fe924007bf933` (10107 bytes) |
| Bloco ENVIAR | `85218447…` (10116 bytes) | `7c2ecc5519a3157edfb2f88305c224936019a618c1c732550738313e3e08fa37` (10238 bytes) |
| Bloco LIMPEZA | `03bcae5b…` (2285 bytes) | `c916d19104e2711cf5b803dc6303162175eabb5a32edac730795a745568ec4db` (2285 bytes) |

- O executor muda só no hash fixado e no comentário de justificativa. O rótulo dos blocos continua `7494087`.
- Mesmo gerador da §10: Windows, Node 24.20.0, zlib 1.3.2.1-motley-42c2f19.

**Validação:** `node --test scripts/email-producao-20261020.test.cjs scripts/bloco-shell-email-producao-20261020.test.cjs`:
**20/20** (antes: 12/20). Nenhum envio; nada executado em Render ou produção.

**Consequência operacional:**
- O pacote novo só confere num deploy que já tenha o novo `email.ts`. Num deploy anterior, se a env passar na validação
  (serviço, flags, `EMAIL_PROVIDER`, `EMAIL_REMETENTE`, chave), o executor recusa com `TRANSPORTE_DIVERGENTE EMAIL`
  (código 1). A recusa vem antes de consultar o disco persistente, checar o replay, carregar o transporte e enviar; o
  executor não grava nada. Se a env não passar, a recusa é a da env (por exemplo `EMAIL_REMETENTE_DIVERGENTE`), antes de
  ler qualquer arquivo.
- Os blocos CONFERIR e ENVIAR gravam o executor em `.kidmais-email-producao-20261020/` antes de chamá-lo. Se a pasta já
  tiver o executor de outro pacote (por exemplo `1f9ec23b…`, da §11), o bloco novo recusa com
  `JA_EXISTE_DIFERENTE scripts/email-producao-20261020.cjs` (código 4) e não roda nada. Nesse caso, rode antes o bloco
  LIMPEZA **do pacote que instalou o arquivo**: ele só remove o arquivo cujo sha confere e preserva o divergente
  (`DIVERGENTE_PRESERVADO`). O LIMPEZA deste pacote não remove o executor anterior.
- O executor continua exigindo `EMAIL_REMETENTE` = `Kidmais Manager <nao-responda@notificacoes.kidmaisfestas.com>`
  (`EMAIL_REMETENTE_DIVERGENTE`). Depois da troca do remetente em production, ele recusa por esse motivo. Atualizar o
  remetente fixado é outra decisão, fora desta revalidação.

## 13. Revalidação de 03/12/2026: novo `lib/acessos/email.ts` (comprovante do aceite no convite)

Entrega do aceite no convite da Gestão (F1/F2, migration 149), branch `codex/aceite-convite-20261203`, PR #640.

**Motivo:** o executor fixa por hash (LF) o `email.ts`; o passo "Prova de entrega de e-mail em produção (V6)" do CI
falhava com `TRANSPORTE_DIVERGENTE EMAIL` (8 de 20).

**A mudança em `email.ts` não toca no transporte:**
- entrou a função nova `mensagemComprovanteAceite` (texto do comprovante do aceite);
- `corpo` ganhou um parâmetro opcional `aviso`, cujo padrão é o texto anterior ("Se você não esperava esta mensagem,
  ignore-a."), então convite e recuperação geram o mesmo texto e o mesmo HTML;
- `situacaoEmail`, `criarEnviarEmail` e a chamada ao Resend não mudaram, e o executor usa só essas duas funções;
- `erros.ts` não mudou e continua com o hash `77ebaaf0…`.

**O que mudou no pacote:**

| Item | Antes | Depois |
|---|---|---|
| `email.ts` fixado no executor (LF) | `3df0a128b8951b966a6cf044f37f636d82e079d94449629dff80031de3cbd0ad` | `770094e65380e476c9578d8179f08a2ebc61c7fcb569151b778950f385224db8` |
| Executor `email-producao-20261020.cjs` (LF) | `1d4ec3d7…` | `5791638b708da68348c20956033671a2828819e5fc18a37c011f0361e584b752` |
| Bloco CONFERIR | `85033ef1…` (10107 bytes) | `e5c4220eb7c7d09d1bcd2cec92939f674db05392271ba54eb97ef51846aa899d` (10244 bytes) |
| Bloco ENVIAR | `7c2ecc55…` (10238 bytes) | `36e27bf7183a1c168e8bfb9b001df1efe83829cf18bf9cc9261bf3e9ca5802d6` (10375 bytes) |
| Bloco LIMPEZA | `c916d191…` (2285 bytes) | `7c9b8fb6fd5bda12bb52e0d3ef8854389787b0c9731612f6755938e25e762590` (2285 bytes) |

- O executor muda só no hash fixado e no comentário de justificativa. O rótulo dos blocos continua `7494087`.
- Mesmo gerador da §10: Windows, Node 24.20.0, zlib 1.3.2.1-motley-42c2f19.

**Consequência operacional:** a mesma da §12. O pacote novo só confere num deploy que já tenha este `email.ts`; num deploy
anterior o executor recusa com `TRANSPORTE_DIVERGENTE EMAIL` (código 1), sem gravar nem enviar. Se a pasta
`.kidmais-email-producao-20261020/` tiver o executor de outro pacote, rode antes o LIMPEZA do pacote que o instalou.
O envio V6 não foi executado.
