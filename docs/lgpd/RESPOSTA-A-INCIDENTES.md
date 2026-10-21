# Resposta a incidentes de segurança com dados pessoais

**Estado (21/10/2026): procedimento LOCAL, documental.** Atende o item 11 de `PLANO-PROCEDIMENTOS.md` e o marcador do DPA "[CONTROLE AINDA NÃO IMPLEMENTADO: procedimento documentado de resposta a incidentes, com registro]". As referências legais (Resolução CD/ANPD nº 15/2024) são indicações técnicas a confirmar pela Astra. Nenhum painel, log ou banco foi consultado para escrever este documento.

Índice: [INDICE.md](INDICE.md).

## 1. O que é incidente

Qualquer evento, confirmado ou suspeito, que afete a **confidencialidade, integridade, disponibilidade ou autenticidade** de dados pessoais tratados pelo Kidmais Manager. Exemplos:
- credencial vazada;
- acesso indevido a uma conta ou a outra empresa;
- link de arquivo ou convite exposto;
- dado enviado ao destinatário errado, inclusive a um prestador ou provedor de IA fora do combinado;
- perda ou corrupção do banco;
- notebook perdido com cópia;
- e-mail enviado à pessoa errada;
- ataque a um prestador (Render, Asaas, Resend, OpenAI, Meta/Gupshup).

**Na dúvida, abrir o registro.** Abrir não obriga a comunicar; a decisão vem da avaliação (seção 4).

## 2. Papéis, contatos e relógio

| Papel | Quem | Contato |
|---|---|---|
| Responsável pela resposta e encarregado | Felipe Menegaz | contato@demerzellabs.com.br |
| Substituto | **Não há.** Lacuna registrada: se Felipe estiver indisponível, ninguém mais tem acesso administrativo a Render, Asaas, Resend, OpenAI e GitHub | — |
| Orientação jurídica | Astra | canal habitual |
| Buffet (empresa cliente) | Gestão cadastrada da empresa (painel do desenvolvedor → empresa → membros) | e-mail cadastrado |
| ANPD | Comunicação de incidente pelo canal oficial da ANPD (gov.br/anpd) | — |

**O relógio começa na ciência (T0):** o momento em que Felipe soube, ou deveria saber, que dados pessoais podem ter sido afetados. Anotar em UTC.

| Prazo a partir de T0 | Ação |
|---|---|
| imediato | abrir o registro, conter, preservar evidências |
| **até 24 horas** | **avisar o buffet** cujos dados foram afetados (meta contratual do DPA, seção "Incidentes de segurança"), mesmo com informação incompleta |
| **até 3 dias úteis** | quando a Kidmais for **controladora** (conta, cobrança, segurança da plataforma) e o incidente puder gerar risco ou dano relevante: **comunicar à ANPD e aos titulares** (Res. CD/ANPD nº 15/2024). Quando o dado for do buffet, a decisão e a comunicação são dele; a Kidmais entrega as informações para isso |
| depois | complementar as informações dentro do prazo do regulamento (confirmar com a Astra; o regulamento prevê complementação posterior) |
| sempre | manter o registro do incidente, comunicado ou não, por **no mínimo 5 anos** (Res. 15/2024) |

Agente de pequeno porte pode ter prazos diferenciados (Resolução CD/ANPD nº 2/2022). **Não contar com isso sem confirmação da Astra:** a regra interna é 24 horas para o buffet e 3 dias úteis para a ANPD.

## 3. Passo a passo

### 3.1 Detectar

Fontes de alerta:
- aviso de usuário ou de buffet;
- e-mail de prestador (Render, OpenAI, Meta, GitHub);
- `/api/health` fora do ar;
- erro anormal nos logs do Render;
- pico de uso de IA (`ia_uso_modelo`);
- ações estranhas na auditoria;
- segredo colado em chat, issue ou arquivo, como já ocorreu em 07/10 e 14/10.

### 3.2 Abrir o registro (primeiros 15 minutos)

Criar uma linha `INC-AAAAMMDD-NN` na nota do vault `Registro de incidentes LGPD` (seção 6) com:
- T0;
- como soube;
- o que se sabe;
- ambientes afetados (produção ou staging: staging também tem dados reais da equipe e de contatos permitidos).

Criar a pasta privada de evidências, fora do Git e do vault (ex.: `D:/Felipe/registros-lgpd-kidmais/incidentes/INC-…/`).

### 3.3 Conter (sem destruir evidência)

Antes de mudar algo, salvar o que pode sumir: trecho de log do Render, captura do painel, lista de sessões. Os logs do Render têm retenção limitada pelo plano.

| Situação | Contenção disponível hoje | Referência |
|---|---|---|
| Senha ou sessão de usuário comprometida | Trocar a senha (encerra **todas** as sessões do usuário) ou usar a recuperação de senha | `lib/acessos/senha-propria.ts:82`; `lib/acessos/recuperacao.ts:153`; `lib/autenticacao/service.ts:107` |
| Membro que não deveria ter acesso | Desativar o membro pelo perfil da equipe ou pelo painel | `lib/desenvolvedor/vinculos.ts` |
| Empresa usada indevidamente | Suspender a empresa no painel do desenvolvedor | `lib/desenvolvedor/empresas.ts:462` |
| Função vazando dados | Desligar por variável de ambiente no Render (gera novo deploy). Ver a tabela abaixo | `docs/OPERACAO_AGENTES.md` (só Felipe altera env de produção) |
| Link de arquivo do WhatsApp exposto | Revogar ou trocar o link | `lib/whatsapp/atendimento/privacidade.ts:316,338` |
| Site público de Marketing com dado indevido | Despublicar o site ou desligar `MARKETING_SITES_PUBLICOS` | — |
| Segredo vazado (API, banco, sessão) | Rotacionar no prestador e no Render, nesta ordem: criar novo → trocar env → conferir → revogar o antigo | `docs/ROTACAO_CREDENCIAIS_20261007.md` |
| Dado enviado a prestador indevido | Pedir exclusão ao prestador (modelo D) e desligar a integração | — |
| Banco corrompido ou apagado | PITR (**janela de 3 dias**: agir rápido) para instância nova, com plano e autorização próprios, e reaplicar as exclusões | `docs/MIGRATIONS_PRODUCTION_20261019_RECUPERACAO.md:94`; [BACKUPS-E-COPIAS.md](BACKUPS-E-COPIAS.md), seção 6 |
| Notebook ou disco perdido | Conferir BitLocker; encerrar sessões; rotacionar segredos que estavam no disco (`.env.local`) | — |

Variáveis para desligar funções:

| Função | Variável |
|---|---|
| Convites com IA | `CONVITES_IA_ENABLED` |
| IA administrativa | `INTELIGENCIA_ENABLED` |
| Atendimento WhatsApp | `WHATSAPP_ATENDIMENTO_ENABLED` e `WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED` |
| Cadastro público | `CADASTRO_PUBLICO_ATIVO` |
| Sites públicos de Marketing | `MARKETING_SITES_PUBLICOS` |
| E-mail | `EMAIL_PROVIDER=desativado` |

### 3.4 Avaliar o risco (até 24 horas)

Responder no registro:
1. Que dados? Quantos titulares? De quais empresas?
2. Houve acesso, cópia ou alteração **confirmados**, ou só exposição possível? Por quanto tempo?
3. Quem é o controlador de cada conjunto: Kidmais ou buffet?
4. Os dados estavam protegidos (hash, cifra, token)?
5. A contenção já eliminou o risco?

**Risco ou dano relevante** (Res. 15/2024): o incidente pode afetar significativamente interesses e direitos fundamentais dos titulares **e** envolve pelo menos um destes:
- dados sensíveis (ex.: saúde em observações);
- dados de **crianças** (aniversariantes, convites, fotografias);
- dados financeiros;
- dados de autenticação;
- dados protegidos por sigilo;
- tratamento em larga escala.

No Kidmais, quase todo incidente com dados do buffet toca crianças. Avaliar com cuidado e registrar a justificativa da conclusão, inclusive quando ela for "não comunicar".

### 3.5 Comunicar

| Para quem | Quando | Modelo |
|---|---|---|
| Buffet afetado | até 24 h de T0; complementar depois | A |
| ANPD | Kidmais controladora e risco relevante: até 3 dias úteis | B (campos) |
| Titulares | mesma condição, linguagem simples | C |
| Prestador envolvido | assim que preciso, para informação ou exclusão | D |

### 3.6 Erradicar, recuperar e encerrar

- Corrigir a causa, conferir que a contenção funcionou e religar o que foi desligado.
- Se houve restauração, reaplicar as exclusões ([BACKUPS-E-COPIAS.md](BACKUPS-E-COPIAS.md), seção 6).
- Encerrar o registro com lições aprendidas e atualizar este documento se o passo a passo falhou em algo.

## 4. Onde estão os logs e as ferramentas

**Leitura de banco de produção exige autorização explícita de Felipe** (`docs/OPERACAO_AGENTES.md`). Felipe pode autorizar a si mesmo durante um incidente, registrando o que leu. Agentes só leem com autorização dada para aquele incidente.

### 4.1 Sistema (Render e banco)

| Onde | O que tem | Como acessar |
|---|---|---|
| Render: web de produção `srv-dak77m2d0e5s73b8rkkg`, web de staging `srv-daif418ae00c73e8k2gg`, cron de assinatura | Logs da aplicação (webhooks gravam resumos sanitizados), eventos, deploys, métricas, Shell | Painel do Render, workspace `tea-daidbj95efls73d2bcf0` |
| Render: PostgreSQL de produção `dpg-dak750gae00c73fudmg0-a` e de staging `dpg-daidko3m8hqs73ce4jt0-a` | Recovery (PITR de 3 dias, exportações), conexões | Painel do Render |
| Tabela `auditoria` | Ações administrativas: ator, ação, entidade, IP, navegador, data | migration 003 `:44`; `lib/clientes/repositories/auditoria.repository.ts:31` |
| Painel do desenvolvedor → Atividade | Auditoria administrativa da plataforma por empresa e período | `app/desenvolvedor/atividade/page.tsx`; `lib/desenvolvedor/auditoria-consulta.ts` |
| `sessoes_administrativas` | Login, última atividade, expiração, revogação, IP e navegador por usuário | migration 013 `:21-30` |
| `limites_autenticacao` | Tentativas e bloqueios de login | 013 `:34-39` |
| `financeiro_auditoria` | Alterações financeiras | migration 052 `:126` |
| `whatsapp_atendimento_auditoria`, `whatsapp_atendimento_privacidade` | Eventos do atendimento; exclusões e revogações | migrations 060 `:92`, 082 `:128` |
| `ia_uso_modelo` | Uma linha por chamada de IA (empresa, provedor, modelo, tokens), **sem prompt nem resposta** | migration 055a `:73` |
| `convite_ia_autorizacoes` | Autorizações e revogações de IA nos convites | migration 088 `:31` |
| `aceites_documentos_legais` | Aceites com versão, hash, IP | migration 069 `:83` |

### 4.2 Prestadores

| Prestador | O que guarda de pessoal | Onde olhar e conter |
|---|---|---|
| **Render** (hospedagem, banco, disco) | Tudo | Painel: logs, Recovery, Shell; troca de env; suporte pelo painel; página de status do Render |
| **Asaas** (cobrança) | Razão social e CNPJ da empresa cliente, cobranças | Painel do Asaas: cobranças, logs de webhook, chaves de API (`ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN`) |
| **Resend** (e-mail) | E-mail, nome, empresa e links dos e-mails enviados | Painel do Resend: Emails (histórico de envios), API keys (`RESEND_API_KEY`), webhooks (`RESEND_WEBHOOK_SECRET`). Domínio `notificacoes.kidmaisfestas.com` |
| **OpenAI** (IA no atendimento, convites, importação) | Textos e imagens enviados. Pela documentação da API, logs de abuso podem guardar conteúdo por até 30 dias, com exceções | Plataforma da OpenAI: uso por projeto, chaves de API (`OPENAI_API_KEY`), configurações de dados; pedidos de privacidade pelo canal oficial da OpenAI |
| **Meta / WhatsApp Cloud API** e **Gupshup** | Telefones, mensagens, mídias | WhatsApp Manager (Meta Business), console da Gupshup; tokens no Render e credencial da empresa cifrada no banco |
| **Google Gemini** (só quando habilitado) | Pedido visual e imagens de referência | Console do Google, chave do projeto |
| **GitHub** | Código, sem dados de clientes | Alertas de segredo; histórico de commits; Actions |

## 5. Modelos

**A — Aviso ao buffet (até 24 h)**
> **Assunto:** Aviso de incidente de segurança — [INC-…]
>
> Informamos que em [data e hora de T0] tomamos ciência de um incidente que [envolve / pode envolver] dados que a [empresa] mantém no Kidmais Manager.
>
> - **O que aconteceu, até agora:** [descrição curta].
> - **Dados e titulares possivelmente afetados:** [categorias; quantidade estimada; se há dados de crianças ou de saúde].
> - **Período:** [início e fim conhecidos].
> - **O que já fizemos:** [contenção].
> - **O que recomendamos:** [ex.: trocar senhas, avisar clientes].
>
> Como controladora, a [empresa] avalia a comunicação à ANPD e aos titulares, em regra em três dias úteis. Enviaremos as informações complementares assim que apuradas, e as necessárias para essa comunicação. Contato: contato@demerzellabs.com.br (Felipe Menegaz, encarregado).

**B — Comunicação à ANPD (campos a reunir; envio pelo canal oficial)**
- identificação do controlador e do encarregado;
- data e hora da ocorrência (se conhecida) e da ciência;
- natureza do incidente e como foi descoberto;
- categorias e quantidade de titulares (indicar crianças e adolescentes);
- categorias de dados (indicar sensíveis);
- medidas técnicas e de segurança que protegiam os dados;
- riscos e consequências prováveis;
- medidas adotadas e previstas para reverter ou mitigar;
- se os titulares foram comunicados, quando e como;
- motivo de eventual demora;
- informações a complementar e previsão.

**C — Comunicação aos titulares**
> Olá, [nome]. Em [data] identificamos um problema de segurança que [afetou / pode ter afetado] [quais dados seus]. [O que aconteceu, em linguagem simples.] Já [medidas]. Recomendamos que você [ações]. Se tiver dúvidas ou quiser exercer seus direitos, escreva para contato@demerzellabs.com.br (encarregado: Felipe Menegaz).

**D — Pedido ao prestador**
> Identificamos em [data] um incidente envolvendo dados enviados à [prestador] pela conta/projeto [id]. Solicitamos: (1) confirmação de quais dados foram recebidos e onde estão armazenados; (2) registros de acesso do período [início–fim]; (3) a exclusão de [dados], quando não houver obrigação de guarda, com confirmação por escrito.

**E — Nota interna de encerramento**
> INC-… encerrado em [data]. Causa: […]. Dados afetados: […]. Comunicações: buffet em […], ANPD [sim/não, motivo], titulares [sim/não]. Lições: […]. Documentos alterados: […].

## 6. Registro de incidentes

Nota do vault: `02 - Kidmais Manager SaaS/07 - Roadmap/Registro de incidentes LGPD.md`. **Sem dados pessoais**: titulares só como categorias e quantidades. Evidências ficam na pasta privada.

Campos:
- id;
- T0 (ciência, em UTC);
- data da ocorrência;
- como foi detectado;
- ambiente;
- controlador (Kidmais ou buffet);
- dados e titulares (categorias e quantidades);
- crianças, saúde ou financeiro (sim ou não);
- contenção (o quê e quando);
- avaliação de risco e justificativa;
- buffet avisado em;
- ANPD comunicada em (ou motivo para não comunicar);
- titulares comunicados em;
- situação (ABERTO, EM AVALIAÇÃO, ENCERRADO);
- lições.

### Registros iniciais (abertos com esta entrega)

| Id | Fato | Situação |
|---|---|---|
| **INC-20261015-01** | Uso de IA (OpenAI) no atendimento WhatsApp com dados de clientes reais, relatado por Felipe em 15/10/2026. `docs/PRIVACIDADE_ATENDIMENTO_D1_D4.md` (11–12/10) dizia para não ligar o modo IA com dados reais antes de concluir D1–D4. A Astra pede apuração (ponto urgente 4) e lembra que divergência de recomendação interna não prova, sozinha, incidente notificável | **EM AVALIAÇÃO.** A apurar: empresa controladora; período; contatos e mensagens enviados (`ia_uso_modelo` dá a contagem, não o conteúdo); configuração da época (`WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO`, filtros); termos da OpenAI vigentes; se houve violação de segurança e risco relevante. Se não houver fundamento para conservar, pedir exclusão à OpenAI. Os 30 dias dos logs de abuso vencem por volta de 14/11/2026. Responsável: Felipe. Primeira revisão: até 28/10/2026 |
| **INC-20261014-01** | Credenciais do banco de **staging** coladas em chat de sessão de agente (`docs/ROTACAO_CREDENCIAIS_20261007.md`, exposição de 07/10; nova exposição da credencial v3 em 14/10) | **Proposta: ENCERRAR sem comunicação**, a confirmar por Felipe e pela Astra. Contenção: rotação v2→v3 e v3→v4 concluídas em 14/10/2026; a conferência da rotação v4 não observou uso da credencial antiga. Acesso ao banco restrito por lista de IPs. Registrar a decisão |

## 7. Exercício

A cada 6 meses, simular um caso, por exemplo "chave da OpenAI publicada no GitHub". Cronometrar até a contenção e a minuta do aviso ao buffet. Registrar como `INC-SIMULADO-…`.

## 8. O que ainda é manual e o que precisa de ferramenta

| Item | Hoje | Futuro |
|---|---|---|
| Detecção | Manual (avisos, leitura de logs) | Alertas: falhas de login em massa, pico de IA, erro de isolamento entre empresas, retenção sem rodar há mais de 48 h |
| Substituto | Nenhum | Segunda pessoa com acesso de emergência documentado |
| Logs | Retenção do Render conforme o plano; sem exportação contínua | Envio de logs a armazenamento com prazo de 6 meses (tabela de retenção) |
| Acesso de suporte | Sem trilha própria (item 10 do plano) | Registro de acesso de suporte |
| Registro | Nota do vault | Mantém-se manual (baixo volume) |
