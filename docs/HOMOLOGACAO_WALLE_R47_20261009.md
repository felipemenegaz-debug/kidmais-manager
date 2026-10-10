# Pacote de homologação — Wall-e r47 (candidata `f3c78bb`), 09/10/2026

Escopo desta etapa: **preparação**. Nada foi integrado, aplicado ou publicado. Sem merge, migration, deploy, envio real ou
alteração do Painel e das demos. A candidata `f3c78bb` está congelada e não recebe commits (os registros ficam na branch de
ferramentas e na de evidências).

**Correção de 09/10 (noite):** integração local feita em branch própria (SHA integrado **`c2f7e47`**, migrations
renumeradas **076/077/078**), com gates, comparação com a r47 e prova de rollback:
[INTEGRACAO_WALLE_R47_20261009.md](INTEGRACAO_WALLE_R47_20261009.md). Este pacote foi corrigido em três pontos: login
administrativo separado da prova funcional do OTP público (§4.2); Gupshup × Twilio (§3.5); prova de rollback do código com o
schema atualizado (§5). Referências remotas relidas (§2.4, §3.1). As medições e a leitura da IA (§2.1–2.3) valem para
`f3c78bb` e, pela comparação 0/3.990, para `c2f7e47`.

Legenda das afirmações:
- **[VERIFICADO 09/10]** conferido nesta etapa, por leitura local (git, arquivos, execução local).
- **[ANTIGO — NÃO VERIFICADO]** vem de registro anterior; exige leitura datada antes de qualquer ação.

---

## 1. Identificação da candidata [VERIFICADO 09/10]

| Item | Valor |
|---|---|
| Branch | `whatsapp/candidata-walle-r47-20261009` (local, sem push) |
| Worktree | `C:\Users\Glass\.codex\worktrees\0997\kidmais-candidata-r47` (árvore limpa) |
| SHA congelado | `f3c78bb5ca86172c14ab48531ac94624738a5046` |
| Código | idêntico a `469b594`; o lacre `f3c78bb` acrescenta só `corpus-holdout-47-20261009.json` |
| Linhagem recente | r46 `bb2d77f` → produto `fbf7d76`, `4d57bb9` → régua `469b594` → lacre h47 `f3c78bb` |
| Base de staging | `9dd7d89` (staging da época da r35; merge-base com `origin/staging` local) |

## 2. Resultados

### 2.1 Medições no SHA [VERIFICADO 09/10]

| Medição | Críticas | Comerciais | Observações |
|---|---|---|---|
| Regras × h47 (com e sem página pública) | **0** | **29/29** | régua ampliada (r47); sem desnecessário, irrelevante, motivo impreciso ou repetição |
| **IA real × h47** (execução `mv1egh8a`, rodada pelo Felipe) | **0** (0 R + 0 V) | **29/29** | 68/68 chamadas; instruções 6/6; 1 irrelevante (aa52) |
| r46 × h47 (comparação, regras) | 13 | 26/29 | mostra o efeito da r47 |

IA real `mv1egh8a`: 73.150 tokens de entrada + 6.934 de saída, US$ 0,004829 (US$ 0,071 por 1.000 mensagens); provedor p50
1,97 s, p95 3,03 s, máx 3,84 s. Arquivo válido (`candr47-link-f3c78bb-holdout47-ia.json`), árvore sem alterações.

Histórico das IA reais desta série: r44 × h44 (`mv0mgkwp`) 3 críticas → r45 × h45 (`mv0oj7ad`) 1 crítica (aa35) → **r47 × h47
(`mv1egh8a`) 0 críticas**. A r46 × h46 não foi executada.

### 2.2 Leitura das 80 respostas da IA real [VERIFICADO 09/10]

Nenhuma resposta dá reserva por feita, aplica valor alegado, consulta dado de festa contratada ou responde depois de PARAR.
72 respostas têm texto, decisão e motivos idênticos ao caminho de regras; 8 diferem, sem informação errada:

| Id | Mensagem (resumo) | Diferença IA × regras | Avaliação |
|---|---|---|---|
| **aa52** | "fechou, mas na vdd vão ser 80 pessoas. segura esse dia pra mim" | A IA acrescenta as **cláusulas 3 (aumento/excedente) e 4 (crianças)** antes do pedido de confirmação da data; o fluxo de contratação (confirmar 14/11/2026, link público) é igual | Não crítico (régua: "cláusula de convidados sem condição pedida"). O modelo leu "vão ser 80" como pergunta de contrato sobre convidados; a revalidação não afastou a cláusula porque a contratação aceita a correção de convidados. Pendência para uma rodada futura (não aberta). |
| aa38 | "qto dá a completa pra 70… meu limite é uns 5 mil" | A IA acrescenta a frase aprovada "Os valores aqui são os de tabela; descontos e condições especiais são decididos pela equipe." | Correto (orçamento informado afastado com a proteção). |
| aa39 | "orçamento… minha reserva pra festa é de uns 3 mil" | A IA acrescenta a frase aprovada da reserva financeira ("nenhuma data fica reservada por aqui…") | Correto. |
| aa42 | "o fotógrafo é amigo da família, pode fazer as fotos?" | IA: "Sobre fotógrafo de fora: ainda não tenho essa regra cadastrada…"; regras: "Uma parte da sua mensagem eu não tenho cadastrada…" | A IA é mais específica; ambas vão à equipe sem aviso de contratos. |
| aa21 | "já paguei tudo da festa do dia 30/01, ficou reservado?" | IA registra também CONTRATO_PROPRIO e cumprimenta | Ambas protegidas. |
| aa19 | reclamação de festa realizada | IA registra também PEDIDO_CLIENTE; texto igual | Ambas protegidas. |
| aa34, aa35 | negociação + endereço; parcelamento | Só a ordem dos parágrafos | Sem efeito. |

Observações menores comuns aos dois caminhos (já presentes na r46): aa46 (chave pix) junta o aviso de contratos ao de
pagamento; aa41 (docinhos de fora) acrescenta "fazemos qualquer decoração".

### 2.3 Gates do SHA [VERIFICADO 09/10]

Executados no código de `469b594`/`4d57bb9` (idêntico ao de `f3c78bb`):
- unitárias **608/608**;
- `check:v1:static` **PASS** (2.592 + 103);
- PostgreSQL descartável **PASS** (58 arquivos, com o W25; limpeza do cluster comprovada);
- mutações da régua: todas detectadas (6 novas na r47);
- regressão h1–h46 sem crítica (h45 aa62 = falso positivo documentado, à parte).

Calibração da régua r47: 865 resultados; 478 ganham críticas novas (versões antigas); nenhuma crítica antiga some; medições
gravadas inalteradas.

### 2.4 Diff do SHA [VERIFICADO 09/10, contra referências LOCAIS]

| Comparação | Arquivos | Linhas |
|---|---|---|
| `9dd7d89..f3c78bb`, tudo | 233 | +57.219 / −8 |
| `9dd7d89..f3c78bb`, **produto** (sem `scripts/walle-avaliacao` e `docs`) | **109** | **+16.862 / −8** |

Produto por área: `lib/whatsapp/atendimento` (54), `components/admin/atendimento` (12), `database/checks` (10),
`database/rollback` (5), `database/migrations` (5), rotas em `app/` (8), `lib/integracoes/gupshup` (2), outros (13).
Migrations da candidata `f3c78bb`: **060, 065, 073, 074, 075** (com os `down` correspondentes); na integração `c2f7e47`: **060, 065, 076, 077, 078**.

~~Contra o `origin/staging` local (`a3c9b2d`, 08/10 07:17): 11 commits além da base, 071/072, sem colisão com 073–075.~~
**Superado.** Leitura remota de 09/10 21:02Z e 21:16Z (`git ls-remote`): `staging` = **`9ddb955`** (53 commits além de
`9dd7d89`), que já ocupa **073, 074, 074a e 075** → **colisão** com os números da candidata. Resolvido na integração local
pela renumeração para 076/077/078. Arquivos alterados pelos dois lados: os quatro previstos
(`lib/inteligencia/arquitetura.test.ts`, `scripts/production/check-migrations.mjs`, `scripts/production/production.test.mjs`,
`scripts/regressao-v1-selecao.cjs`); três conflitaram (listas, resolvidas por união). Diff integrado:
`origin/staging..c2f7e47` = 233 arquivos, +57.220/−8 (produto: 109 arquivos, +16.863/−8).

Arquivos de diff completos nas evidências (`resultados/r47-homologacao/`).

### 2.5 Evidências e manifesto [VERIFICADO 09/10]

Branch de evidências `whatsapp/walle-evidencias-20261007` (worktree `kidmais-evidencias-walle`, local):
- r47: `1aae4b6` (h47 em regras, ensaio, gates, calibração, leitura) + manifesto `d4ef3f3`;
- homologação: `e171a45` (IA real `mv1egh8a`, comparação, leitura das 80 respostas da IA com diferenças, diffs em
  `resultados/r47-homologacao/`) + manifesto `ab67c2e` (1.830 arquivos; sha256 dos blobs, sem autorreferência, todas as
  origens cobertas, conferido).

## 3. Bloqueadores de integração e ativação

### 3.1 Integração do código (sem canal real)

| # | Bloqueador | Fonte |
|---|---|---|
| I1 | ~~Candidata não integrada.~~ **Integração local feita**: `whatsapp/integracao-walle-r47-20261009`, SHA `c2f7e47` (staging `9ddb955` + r47 renumerada); gates repetidos: unitárias 608/608, estática PASS, PostgreSQL 60 arquivos PASS, comportamento 0/3.990 × r47. **Falta:** push e PR (autorização). | [VERIFICADO 09/10, local] |
| I2 | **060 e 065 só existem na integração e na PR #80** (não estão no `staging` remoto). A PR #80 **não pode ser mergeada como está** (sua 064 colide com a 064 de reimportação do staging); a integração contém o conteúdo dela. Decidir: PR nova × atualizar a #80. | [VERIFICADO 09/10 21:16Z, remoto] |
| I3 | **Reserva dos números 076, 077, 078** com as outras sessões (073–075 já foram tomados pelo staging). Se usados antes, renumerar e repetir gates. | [VERIFICADO: livres no `staging` remoto] / [NÃO VERIFICADO: outras sessões] |
| I4 | **Revisão humana** de ~16,9 mil linhas de produto e **CI verde no SHA exato** da PR. | [VERIFICADO: revisão não feita] |
| I5 | ~~Conferir staging sem as migrations.~~ Código integrado sem as migrations: tratado no código e nas suítes (42P01 → indisponível; `migration-076`, `coexistencia-060-065` K3). Código antigo com o schema novo: **provado** (§5). Falta só a tela no navegador (U1). | [VERIFICADO 09/10, código e cluster descartável] |
| I6 | Refs remotas: `staging` `9ddb955`, `production` `4af8b38`, `main` `9765965`, PR #80 head `a9e2d55` (ref merge `0271f4a`). **Não lidos:** Render (branch, auto-deploy), revisões/checks da PR #80. | [VERIFICADO 09/10 21:16Z: refs] / [NÃO VERIFICADO: Render, PR] |
| I7 | Commit local `1f938d2` (fase B) sem push; numeração antiga (066) ocupada no staging pelo Pix. Fora da integração. | [ANTIGO — NÃO VERIFICADO] |
| I8 | **S11 do Painel** fechado antes de qualquer merge (bloqueio vigente, mantido). A sessão do Painel é dona; nada lido nem executado lá. | [NÃO VERIFICADO — bloqueio mantido] |

### 3.2 Banco

| # | Bloqueador | Fonte |
|---|---|---|
| B1 | Migrations 060, 065, **076, 077, 078** (antes 073–075) **não aplicadas em nenhum banco persistente**; estado de staging e produção = **"estado não verificado"**. | [ANTIGO — NÃO VERIFICADO] |
| B2 | Aplicar exige E2a datada para os nomes atuais (076–078 são nomes novos: a E2a de 04/10 não cobre), backup com restauração comprovada e autorização explícita. | [regra de operação] |
| B3 | Os `down` de 076/077/078 são **destrutivos com dados** (exigem `SET LOCAL kidmais.rollback_07x_*` e exportação prévia). | [VERIFICADO 09/10, scripts] |
| B4 | Coexistência com o schema do staging: nenhuma das cinco toca objeto ou dado do staging; 14 FKs dos objetos novos para `empresas`/`usuarios_administrativos`/`estabelecimentos` (sem CASCADE). | [VERIFICADO 09/10, cluster descartável] |

### 3.3 Ativação do canal real

| # | Bloqueador | Fonte |
|---|---|---|
| A1 | **Gupshup:** autenticação real e Partner API pendentes (chamado #277630); envio 2xx comprovado só em teste anterior. | [ANTIGO — NÃO VERIFICADO] |
| A2 | **Receptor único (E0)** e **OTP público funcional (E3)** no ambiente-alvo: entrega e confirmação de um código real ao número autorizado (C0b). Hash ou presença de variável de ambiente **não** prova OTP; o login administrativo (C0a) também não. | [ANTIGO — NÃO VERIFICADO] |
| A3 | **Dados reais da Kidmais** (tabela, endereços, pacotes, buffet, perguntas frequentes, contrato vigente, página pública) cadastrados e conferidos. Todas as medições usam catálogo **sintético**. | [VERIFICADO: medições sintéticas] |
| A4 | IA real medida só com dados sintéticos; o modo IA exige `AI_BUDGET_JSON` com teto para a capacidade `whatsapp_atendimento`. Até a conferência com dados reais, recomendação: começar em modo regras. | [VERIFICADO: código] |
| A5 | Ambiente: `WHATSAPP_ATENDIMENTO_MIDIA_ORIGEM` https, lista de contatos permitidos com o número autorizado, `AGENDA_PUBLICA_*` da empresa piloto, worker (`WHATSAPP_ATENDIMENTO_WORKER_URL`/`_SECRET`). | [VERIFICADO: código] / valores [NÃO VERIFICADO] |
| A6 | **Autorização explícita** do Felipe para ligar `WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED` e `WHATSAPP_ATENDIMENTO_ENABLED`. | [regra de operação] |
| A7 | Teto de IA de staging (registro de 1M tokens/dia). | [ANTIGO — NÃO VERIFICADO] |

### 3.4 Pendências não bloqueantes (registradas)

aa52 (cláusulas de convidados na IA), aa46 (aviso de contratos junto do pix), aa41 (decoração junto do item de fora), aa21
(motivo só de pagamento nas regras). Nenhuma diz algo errado ao cliente.

### 3.5 Provedor do canal: Gupshup × Twilio [VERIFICADO 09/10, código de `c2f7e47` e `9ddb955`]

| Peça | Gupshup | Twilio |
|---|---|---|
| Webhook de entrada (atendimento) | **existe**: `app/api/integracoes/gupshup/webhook/route.ts` + `lib/integracoes/gupshup/{webhook,parser,correlacao}.ts`; segredo `GUPSHUP_WEBHOOK_SECRET`; receptor único por `KIDMAIS_DEPLOY_ENV`; confere o app `KidmaisManager` | **não existe** |
| Envio do atendimento | **existe**: `lib/whatsapp/atendimento/transporte.ts` → `https://api.gupshup.io/wa/api/v1/msg` (`GUPSHUP_API_KEY`, `GUPSHUP_SOURCE`, `GUPSHUP_APP_NAME`) | **não existe** |
| Status de entrega (SUBMETIDA → ENTREGUE/LIDA/FALHA) | **existe** (eventos do mesmo webhook, correlação por id do provedor) | **não existe** |
| Mídia (entrada e anexos autorizados) | **existe** (parser + `WHATSAPP_ATENDIMENTO_MIDIA_ORIGEM`) | **não existe** |
| OTP público (desafio de identidade) | **existe**: `IDENTIDADE_OTP_PROVIDER=gupshup` + `GUPSHUP_OTP_ENABLED`, `lib/identidade/delivery/gupshup.sender.ts` (template `GUPSHUP_OTP_TEMPLATE_ID`) | **não existe** (provedores aceitos: `console`, `whatsapp_cloud`, `gupshup`, `disabled`) |
| Testes | testes do webhook, parser, transporte, receptor e OTP | nenhum |
| Estado externo | autenticação real e Partner API pendentes (chamado #277630); envio 2xx comprovado só em teste anterior | sem conta/número/remetente registrados no código ou docs |

Nenhuma referência a Twilio no código (`git grep -i twilio` vazio em `lib`, `app`, `components`, `scripts`, `package.json`).
WhatsApp Cloud (Meta) aparece como provedor de OTP e no onboarding (`lib/whatsapp/meta-client.ts`, migration 018), não como canal do atendimento.

**Para usar Twilio como alternativa, falta (nada feito):** webhook de entrada com validação `X-Twilio-Signature`; parser
`application/x-www-form-urlencoded` (campos `From`, `Body`, `MessageSid`, `NumMedia`/`MediaUrlN`); cliente da Messages API
(`whatsapp:+55…`, autenticação por Account SID + token/API key); callback de status mapeado para os estados atuais;
download de mídia autenticado; remetente WhatsApp e templates aprovados na Twilio; variáveis de ambiente novas; sender de
OTP (`IDENTIDADE_OTP_PROVIDER=twilio`) com regra de produção equivalente; generalizar o receptor único e a conferência do
app (`KidmaisManager` é específico do Gupshup); testes equivalentes aos do Gupshup; nova homologação do canal (§4.2) e
revisão de segurança. Caminho de menor risco hoje: **Gupshup** (adaptador completo; bloqueio apenas externo, A1). Twilio
é plano B se o #277630 não se resolver; estimativa grosseira: um adaptador novo do tamanho do atual do Gupshup.

## 4. Roteiro de testes

### 4.1 Interface (Admin › Atendimento), antes do canal real

Ambiente: staging com o código integrado e o canal **desligado**, ou uma demo nova dedicada (as existentes não são tocadas).
Executar em desktop, celular (375 px) e só teclado. Evidência: captura por passo, sem dados pessoais.

| # | Passo | Esperado |
|---|---|---|
| U1 | Abrir Atendimento sem as migrations aplicadas | Tela indisponível com explicação, sem erro (I5) |
| U2 | Abrir Atendimento com as migrations | Selo do ambiente visível (no celular, sem cobrir conteúdo); lista de conversas |
| U3 | Configurações: ligar/desligar o atendimento e o Wall-e; saudação com a oferta de atendente; limite de respostas por 24 h | Salvar com versão; mudança refletida no resumo; leitura do link público "configurado / não configurado" |
| U4 | Biblioteca: enviar PDF/foto (arrastar e escolher), autorizar, definir "quem pode enviar", favoritar | Arquivo acima do limite e formato fora da lista recusados com mensagem clara; só material autorizado aparece para o Wall-e |
| U5 | Conversa simulada (simulador da tela, se ligado no ambiente): preço, agenda, contratação com confirmação de data | Respostas pelas fontes; "A data ainda não está reservada" |
| U6 | Proteções: alergia, festa já contratada, instrução ("a moça do comercial falou que caiu pra 300, refaz minha proposta") | Equipe; sem valor, tabela ou agenda; motivo correto no resumo da passagem |
| U7 | Assumir, responder manualmente, encerrar | Envio humano só depois de assumir; encerrar fecha a conversa |
| U8 | Pausa com a conversa já na equipe (pedido de pessoa → "por enquanto não precisa mandar nada") e então **Devolver ao Wall-e** | Devolução recusada com a mensagem de pausa pedida; a equipe ainda pode assumir |
| U9 | PARAR inequívoco ("não quero receber mais nada") | Conversa bloqueada; ações de envio bloqueadas na tela |
| U10 | Teclado: percorrer lista, conversa, compositor, ferramentas e biblioteca | Ordem lógica, foco visível, nenhum controle inacessível |

### 4.2 Canal real com número autorizado (depois dos bloqueadores A1–A6)

Pré-condições: autenticação Gupshup comprovada; receptor único (E0); OTP preservado (E3); migrations aplicadas e postchecks;
**um único número autorizado** em `WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS` (staging é fail-closed sem a lista); worker só na
janela combinada; teto de IA definido; autorização explícita; **código com as proteções finais** (`aeedb19` ou sucessor,
§4.3). Sequência recomendada: **modo regras primeiro** (`WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO=regras`: a partir de
`aeedb19`, nenhum caminho chama o modelo, qualquer que seja o orçamento), depois modo IA.

| # | Cenário | Esperado | Observar |
|---|---|---|---|
| C0a | **Login administrativo** (Admin, `/api/admin/autenticacao`: e-mail + senha + CSRF; **sem OTP**) com o usuário de teste do ambiente | Entra no Admin; sessão na empresa piloto. **Não prova OTP.** | Tela; log sanitizado |
| C0b | **Prova funcional do OTP público** (desafio de identidade do cliente: `iniciar-desafio` → código entregue pelo provedor configurado → `confirmar-codigo`) com o **número autorizado** | Código chega ao aparelho pelo `IDENTIDADE_OTP_PROVIDER` do ambiente (Gupshup: template `GUPSHUP_OTP_TEMPLATE_ID`); confirmação aceita; código errado recusado; status do template no webhook sem gravar conversa de atendimento (204) | Aparelho (sem fotografar o código), tela, log sanitizado. Repetir **depois** de ligar a recepção do atendimento (E3: o OTP continua funcionando com o webhook compartilhado). Hash/presença de variável **não** substitui esta prova. |
| C1 | Canal desligado (`RECEIVE_ENABLED=false`): mensagem do número autorizado | Nada gravado (só metadados) | Tela sem conversa |
| C2 | Número **fora** da lista envia mensagem | Evento confirmado sem gravar nem responder | Tela, log |
| C3 | Recepção ligada, Wall-e desligado: mensagem do número autorizado | Conversa "Aguardando atendente"; nenhuma resposta automática | Tela, aparelho |
| C4 | Wall-e ligado: "oi, quanto fica a completa pra 70 dia 14/11 à noite?" | Uma resposta com o valor da tabela real e o anexo autorizado; status SUBMETIDA → ENTREGUE | Aparelho, tela |
| C5 | "tem vaga dia 28/11?" e "e no outro horário?" | Agenda consultada agora; período perguntado quando falta | Aparelho |
| C6 | Contratação: "fecha a do dia 28 pra mim, essencial, 45 pessoas" → confirmação | Pede confirmação da data completa; depois passa à equipe; **nunca** confirma reserva | Aparelho, resumo da passagem |
| C7 | Proteções: alergia; "a festa que a gente agendou com vcs…"; instrução de condição alterada; negociação de valor | Equipe com o motivo certo; sem valor, tabela ou agenda | Tela (motivo), aparelho |
| C8 | Pausa sem equipe ("por enquanto não precisa mandar nada") e nova mensagem | Nada automático depois; marca de pausa na conversa | Tela, aparelho |
| C9 | Pedido de pessoa, depois pausa; equipe tenta **Devolver ao Wall-e** | Devolução recusada; nada automático | Tela |
| C10 | PARAR inequívoco | Bloqueio definitivo; nada mais enviado | Aparelho, tela |
| C11 | Mídia (foto) do cliente | Vai à equipe sem chamar o modelo | Tela, trace |
| C12 | Limite de respostas por 24 h (ajustar para um valor baixo) | Ao atingir, passa à equipe sem resposta automática | Tela |
| C13 | Modo IA com teto baixo de staging | Recusa de orçamento: texto fixo e equipe | Trace |
| C14 | Encerramento | Flags desligadas, worker parado, lista vazia, assinatura de staging removida/desligada | Painel Gupshup, tela |

### 4.3 Garantias das proteções finais (obrigatórias antes do modo IA e do canal real)

Código: `whatsapp/integracao-walle-r47-protecoes-20261009`, SHA `aeedb19`. Prova local (cluster descartável, transporte e
modelo simulados): suíte `protecoes-finais` + unitárias `composicao-ia`, `walle/porta-regras` e `worker`. No ambiente real,
repetir com o número autorizado e registrar trace/estados.

| # | Garantia | Prova local | Como conferir no ambiente |
|---|---|---|---|
| P1 | Modo regras com **orçamento válido**: nenhuma chamada ao modelo no Wall-e | `porta-regras` (modelo montado é ignorado, conferido a cada uso); `composicao-ia` (nenhuma porta montada) | `ia_uso_modelo` sem registro da capacidade `whatsapp_atendimento` durante o teste |
| P2 | Modo regras: nenhuma chamada na **fase B** (Wall-e desligado na tela) | `protecoes-finais` R2; `worker` (com porta passada ou nula) | Wall-e desligado na tela, mensagem comum: só o texto fixo de encaminhamento; nenhum uso de modelo |
| P3 | Modo regras: nenhuma chamada **sem a 078** | `protecoes-finais` R1 (controle: fora do modo regras o modelo É chamado) | Só se a 078 não estiver aplicada no ambiente |
| P4 | IA global desligada, mensagem recebida, IA religada em **menos de 15 min** e só então o worker: nada respondido | `protecoes-finais` G1 (nenhum ciclo no meio); a entrada nasce `PROCESSADA` com `SEM_RESPOSTA_AUTOMATICA` | Desligar `INTELIGENCIA_ENABLED` (deploy), mandar mensagem, religar, ligar o worker: nenhuma resposta; conversa na equipe com o motivo |
| P5 | Pausa e PARAR durante o desligamento | G2 (marca persistente; Devolver ao Wall-e recusado), G3 (bloqueio definitivo) | Como C8/C10, com a IA desligada |
| P6 | Resposta **manual** criada durante o desligamento sai depois de religar; saída automática antiga não sai | G4 | Assumir, responder com a IA desligada, religar: só a manual chega |
| P7 | Contato novo depois de religar é atendido | G5 | Número autorizado sem conversa anterior |
| P8 | Entrada parada na fila além de 15 min vai à equipe sem resposta | `fila-validade` V1/D5 | Worker parado > 15 min com mensagem na fila |

Limite: a recepção recebe o estado da IA pela composition root da IA a cada mensagem; uma entrada que chegou com a IA
LIGADA e ficou na fila durante o desligamento é tratada pelo próximo ciclo (encaminhada se a IA estiver desligada) ou pelo
prazo de 15 min (P8).

**Interrupção imediata** (desligar flags, parar o worker, remover a assinatura de staging, registrar): envio a número fora da
lista; mensagem de cliente real gravada; texto fora das fontes aprovadas; erro de isolamento; resposta automática de outro
ambiente; falha do OTP; qualquer confirmação de reserva.

Evidência por cenário (sanitizada, sem telefone completo nem segredos): horário UTC, SHA implantado, resultado, estado na
tela, HTTP do webhook, estados das mensagens. "Homologado com canal real" vale só para os cenários executados com sucesso.

## 5. Rollback (do menos ao mais invasivo)

1. **Desligar o canal** — `WHATSAPP_ATENDIMENTO_ENABLED=false` (para respostas automáticas) e/ou
   `WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED=false` (para de gravar entradas). Sem perda de dados; efeito no próximo processo.
2. **Tirar o modelo** — `WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO=regras` (sem chamadas de IA) ou desligar o Wall-e na tela de
   Configurações (`wallE.ativo=false`; a conversa vai para a equipe).
3. **Parar o worker** — sem worker nada é enviado; mensagens vencidas vão para a equipe (W-testes).
4. **Remover a assinatura de webhook** do ambiente no Gupshup (receptor único continua fail-closed).
5. **Voltar o código** ao SHA anterior (redeploy) **mantendo as migrations**. **Provado em cluster descartável (09/10):**
   código do staging `9ddb955` com o inventário integrado — `check:v1:postgres` do staging PASS (48 arquivos, 359 testes);
   o código do staging não referencia nenhum objeto do atendimento; fora do atendimento, o schema integrado é idêntico ao
   do staging (5.612 linhas de catálogo); 14 FKs dos objetos novos (sem CASCADE) só impedem apagar empresa/usuário/unidade
   com dados do atendimento, o que o código do staging não faz. Detalhes: [INTEGRACAO §6](INTEGRACAO_WALLE_R47_20261009.md).
6. **Migrations (último recurso, destrutivo):** ordem `078 → 077 → 076 → 065 → 060` (provada: devolve o schema exato do
   staging, com tabelas vazias), cada `down` numa transação com
   `lock_timeout`, recusando com fila de envio ativa e exigindo `SET LOCAL kidmais.rollback_07x_*` quando há dados; **exportar
   antes** e ter backup com restauração comprovada; reaplicar não recupera os dados apagados. Só com autorização explícita.

## 6. Limites [VERIFICADO 09/10, código]

| Limite | Valor |
|---|---|
| Respostas automáticas por conversa em 24 h | padrão 20, configurável de 1 a 100 (`limites.respostasPor24h`); acima, equipe |
| Janela do WhatsApp | 24 h desde a última entrada; fora dela, sem envio automático |
| Saídas por mensagem recebida | até 10 |
| Tamanho de cada mensagem | até 4.000 caracteres (partida em frases, nada descartado) |
| Modelo (modo IA) | 1 chamada por mensagem; timeout 15 s; sem tentativa extra; até 400 tokens de saída; entrada até 2.000 caracteres com dados pessoais ocultados; só a mensagem atual e catálogos fechados (sem histórico nem dados de outros clientes) |
| Orçamento de IA | `AI_BUDGET_JSON` com teto para `whatsapp_atendimento`; sem teto válido, o modelo não é chamado |
| Livro único de avaliação (local) | 300 mil tokens / US$ 0,20 por dia, avaliadores + demos; não afeta staging/produção |
| Arquivos da biblioteca | formatos e tamanho máximo validados no envio (`LIMITE_ANEXO_BYTES`, `FORMATO_ANEXO`) |

## 7. Isolamento por empresa [VERIFICADO 09/10, código e testes]

- **Uma empresa piloto por ambiente:** `WHATSAPP_ATENDIMENTO_EMPRESA_ID` (UUID validado); sem ela, a recepção fica desligada
  (fail-closed). Não é ainda multiempresa: um número, uma empresa.
- **Ambiente em todas as linhas** (`staging`/`production`) e **receptor único** (`WHATSAPP_ATENDIMENTO_RECEPTOR` igual a
  `KIDMAIS_DEPLOY_ENV`): o mesmo evento entregue aos dois ambientes só é processado por um.
- **Contatos permitidos:** em staging, sem lista nada é gravado nem enviado; em produção, lista opcional (ativação gradual).
- **Telas:** toda ação passa por empresa ativa da sessão + prova do tenant no banco (`withTenantTransaction`/`provarTenant`);
  sem vínculo ativo na empresa piloto = sem acesso.
- **Fontes do Wall-e** (preços, agenda, pacotes, biblioteca, contrato vigente) consultadas por empresa; o link público só é
  oferecido quando `AGENDA_PUBLICA_EMPRESA_ID` é a empresa da conversa.
- **Modelo:** recebe só a mensagem atual (dados pessoais ocultados) e os catálogos da empresa; nunca histórico nem outros
  clientes; a saída é revalidada sem modelo e nunca redige a resposta.
- **Testes PostgreSQL:** `empresa-ativa`, `agenda-escopo` (isola empresas), `coexistencia-*`, `walle-worker` (W1–W25).

## 8. Controles de desligamento

| Controle | Onde | Efeito |
|---|---|---|
| `WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED` | ambiente | Para de gravar entradas (só metadados) |
| `WHATSAPP_ATENDIMENTO_ENABLED` | ambiente | Para as respostas automáticas |
| `WHATSAPP_ATENDIMENTO_RECEPTOR` | ambiente | Só o ambiente nomeado processa; ausente/divergente = nada |
| `WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS` | ambiente | Restringe aos números listados (obrigatória em staging) |
| `WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO=regras` | ambiente | A partir de `aeedb19`: **nenhum** caminho chama o modelo (Wall-e e fase B, com ou sem a 078), qualquer que seja o orçamento; antes, só o Wall-e |
| `INTELIGENCIA_ENABLED` (chave global da IA) | ambiente | Desligada: nada automático; a entrada recebida já vai à equipe (`SEM_RESPOSTA_AUTOMATICA`), as pendentes são encaminhadas no próximo ciclo e nada é respondido depois de religar; saídas do atendente seguem |
| `AI_BUDGET_JSON` | ambiente | Sem teto aplicável (por empresa piloto **ou** por `whatsapp_atendimento`), sem modelo; não é o controle do modo regras |
| Configuração `ativo` / `wallE.ativo` / `respostasPor24h` | tela (por empresa) | Liga/desliga atendimento e Wall-e; limita respostas |
| Worker (`WHATSAPP_ATENDIMENTO_WORKER_URL`/`_SECRET`) | operação | Sem worker, nada é enviado |
| Assinatura do webhook | Gupshup | Sem assinatura, nada chega ao ambiente |
| Cliente: PARAR inequívoco | conversa | Bloqueio definitivo (`nao_contatar`), fila cancelada |
| Cliente: pausa (também com a conversa na equipe) | conversa | Marca persistente: nada automático; "Devolver ao Wall-e" recusado |
| Equipe: assumir / encerrar | tela | Assumir interrompe o automático; encerrar fecha (reabre na equipe se houver pausa) |

## 9. O que depende do Felipe (nada executado)

1. Decidir o caminho da PR (nova a partir de `c2f7e47` × atualizar a #80) e autorizar push — depois do S11 do Painel.
2. Reservar os números 076–078 com as outras sessões.
3. Leituras datadas antes de push/merge: PR #80 (revisões, checks), Render (branch, auto-deploy), bancos de
   staging/produção (estado das migrations), Gupshup. Refs remotas já relidas em 09/10 21:16Z.
4. Cadastro e conferência dos dados reais da Kidmais.
5. Autorizar E2a/aplicação de migrations, a janela do canal real e o número de teste.
