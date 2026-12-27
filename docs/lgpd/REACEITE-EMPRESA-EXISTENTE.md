# Reaceite da empresa existente por documento eletrônico

**Estado (03/11/2026): procedimento e modelos LOCAIS, ainda não executáveis.** Versão de 21/10/2026 atualizada. O CNPJ da nova fornecedora já existe: **Demerzel Labs Ltda.**, CNPJ 69.938.612/0001-26. Falta publicar em produção os textos finais. Nada foi gravado em banco nem enviado.

Fonte de verdade: `lib/cadastro/documentos-legais.ts`. Os Termos dizem: "Enquanto o sistema não oferecer o novo aceite na própria tela, ele é formalizado por documento eletrônico enviado ao responsável cadastrado, que identifica as versões e as impressões digitais aceitas." Este procedimento executa essa regra.

Índice: [INDICE.md](INDICE.md).

## 1. Versões vigentes

| Documento | Versão | Endereço |
|---|---|---|
| Termos de uso do iA.Fest | `2026-12-10-termos` | `/termos` |
| Aviso de privacidade do iA.Fest | `2026-12-27-privacidade` | `/privacidade` |
| Acordo de Tratamento de Dados do iA.Fest (DPA) | `2026-12-10-dpa` | `/acordo-de-tratamento` |

As impressões digitais (SHA-256 do texto canônico) estão em `lib/cadastro/textos-legais/manifesto.json`. **Não copiar os hashes para este documento**: eles ainda podem mudar até a publicação. No dia do reaceite, ler os valores do manifesto **no commit que estiver em produção** (seção 4).

As versões 2026-12-10 (importação de contratos por IA, A3 do plano A, aprovadas por Felipe em 10/12/2026) mudam **os três documentos**. O Aviso descreve a importação (o que vai à OpenAI, sem filtros, inclusive a leitura do modelo de contrato e da tabela de preços da empresa; 30 dias sem atividade para a importação não concluída e para a leitura revisada e os trechos da concluída; o arquivo original da concluída fica com o contrato; pedidos), com linhas novas nas tabelas de finalidades e de retenção. O DPA ganhou uma instrução nova (encaminhar ao suboperador o contrato enviado e o modelo de contrato, sem filtros, e guardar ou eliminar nos prazos do Aviso) e uma **finalidade nova da OpenAI**, a leitura de contratos. A OpenAI **não é suboperadora nova**. Os Termos só mudam pela versão e pela impressão digital do DPA incorporado. Para quem já aceitou as versões 2026-12-02, vale a variante 9.4 (termo novo, comunicação curta); para os demais, o fluxo completo. A ativação da importação em production depende da seção 11.

Antes das 2026-12-10 vieram os Termos `2026-12-01-termos` (condição Fundador: 20% de desconto do 13º mês em diante, sem interrupção; variante 9.2), com o DPA `2026-11-17-dpa` e o Aviso `2026-11-17-privacidade` inalterados. Os Termos 2026-12-02 são os 2026-12-01 com a frase da transcrição de voz no parágrafo do atendimento com IA e o DPA 2026-12-02 incorporado. O Aviso 2026-12-07 é o 2026-12-02 com a área da família “Minha festa” (seção própria, cookie da sessão da família, até 12 h ou 30 dias com “lembrar”, e linha na tabela de retenção); Termos e DPA não mudaram.

As versões 2026-12-02 (transcrição das mensagens de voz do atendimento pelo WhatsApp) mudam **os três documentos**. O DPA ganhou uma instrução nova (encaminhar as mensagens de voz recebidas para transcrição) e uma **finalidade nova da OpenAI**, a transcrição de voz. A OpenAI **não é suboperadora nova**: já estava na relação de suboperadores do DPA 2026-11-17 (convites com IA e assistente do atendimento). Como o DPA mudou, os Termos ganharam versão nova (eles citam o DPA por versão e impressão digital). Para empresas clientes que precisam de reaceite, vale o fluxo completo (seções 4 a 9), inclusive para as que já aceitaram as versões 2026-11-17, os Termos 2026-11-25 ou os Termos 2026-12-01; as variantes 9.1 e 9.2 não se aplicam a elas. **Quem aceitou os Termos 2026-12-01 ainda precisa aceitar os 2026-12-02** para ter a transcrição: aqueles Termos incorporam o DPA 2026-11-17, sem a transcrição. Os Termos novos também trazem a mudança das tarifas da Meta (Termos 2026-11-25) e a condição Fundador dos Termos 2026-12-01. Para a empresa em que essas tarifas ainda não valem (último aceite das versões 2026-11-17, ou Termos 2026-11-25 aceitos com início ainda futuro), ou que já recebeu data de início futura para os Termos 2026-12-01 (variante 9.2), qualquer data de início já comunicada ou pactuada fica protegida na cláusula 1 do termo (seção 8) e a comunicação explica as mudanças (seção 9).

O Aviso `2026-12-07-privacidade` (área da família “Minha festa”) muda só o Aviso. O Aviso `2026-12-11-privacidade` é o 2026-12-10 com as várias festas na área da família (quem contratou mais de uma festa no mesmo buffet vê pela mesma entrada as festas abertas e, só para consulta, as anteriores dos últimos 5 anos, enquanto houver festa com a área aberta; o segundo responsável vê só a festa em que foi cadastrado), no parágrafo da área e na linha da tabela de retenção; Termos e DPA não mudaram. Para a empresa que já aceitou os Termos e o DPA 2026-12-10, vale a variante 9.3: só a comunicação, sem termo nem assinatura. A que aceitou os 2026-12-02 e ainda não assinou os 2026-12-10 recebe só a 9.4, que já traz a frase das várias festas (uma comunicação só); a 9.3 vale para ela apenas se não for assinar o termo novo agora.

O Aviso `2026-12-27-privacidade` é o 2026-12-25 com o Pix das parcelas pela conta do próprio buffet no Asaas: um parágrafo na seção da área da família, uma linha na matriz de finalidades, a frase dos prestadores e a relação de prestadores, em que o Asaas passa a ter uma linha para a assinatura e outra para a conta do buffet. Termos e DPA não mudaram. Precisa estar no ar em production antes de conectar o Asaas na KidMais. Texto aprovado por Felipe em 27/12/2026. No mesmo dia, ele dispensou a comunicação 9.3 desta versão, como na anterior.

O Aviso `2026-12-25-privacidade` é o 2026-12-24 com a conta do aplicativo da equipe: seção própria com o que a pessoa informa, o que cada buffet vê e a exclusão pelo Perfil (migration 183), o cookie da sessão, uma linha na matriz de finalidades e uma na tabela de retenção. Termos e DPA não mudaram. É a versão do Aviso que o aplicativo exige; ligar o aplicativo em production é outra decisão de Felipe. Texto, data, guarda do registro sem dados por até 5 anos e a Demerzel Labs como controladora dessa conta aprovados por Felipe em 24/12/2026, que também dispensou a comunicação 9.3 desta versão, como na anterior. A publicação em production, com o aplicativo ainda desligado, foi autorizada por ele em 26/12/2026.

O Aviso `2026-12-24-privacidade` é o 2026-12-16 com os profissionais que trabalham nas festas (D-EF-8): seção própria, uma linha na matriz de finalidades e uma na tabela de retenção. Termos e DPA não mudaram. Ordem de publicação: este Aviso vai ao ar em production junto com a Equipe, ou antes dela, porque a página do convite leva a essa seção. Texto e data aprovados por Felipe em 24/12/2026. Na mesma aprovação, ele dispensou a comunicação 9.3 desta versão, porque ainda não há buffet cliente contratado; nenhum termo nem assinatura. Este Aviso não descreve a conta que a própria pessoa cria no aplicativo do freelancer (CPF, nascimento, endereço e responsável): antes de ligar o aplicativo em production é preciso uma versão nova.

O Aviso `2026-12-16-privacidade` é o 2026-12-13 com o link do cliente na área da família (D-LC-10, migration 161): o link de quem contratou é do cadastro dele no buffet, o mesmo para todas as festas, e só muda quando o buffet gera outro; a equipe pode vê-lo e copiá-lo de novo, e cada vez fica registrada; o link e esse registro seguem a guarda do cadastro do cliente. Mudam, na seção da área da família, o parágrafo da entrada e o dos prazos, e a linha da área da família na tabela de retenção. Termos e DPA não mudaram. Ordem de publicação (D-LC-10): este Aviso vai ao ar em production antes de a chave do link do cliente ser ligada lá; a migration 161 vem antes da chave. Entre a publicação e a chave, o buffet ainda envia um link por festa. Felipe dispensou a comunicação 9.3 desta versão em 17/12/2026, porque ainda não há buffet cliente contratado; nenhum termo nem assinatura.

O Aviso `2026-12-13-privacidade` é o 2026-12-11 com o lembrete de aniversário (fidelidade 3b): o contratante pessoa física pode autorizar, na área “Minha festa”, o lembrete dos próximos aniversários da criança; a escolha registrada se encerra quando o responsável desliga (na área ou pedindo ao buffet), quando a criança ou o contrato da festa mudam e quando a data de nascimento é apagada; o uso para contato só acontece dentro do prazo de contato para campanhas, e o pedido para sair das campanhas impede o uso. Muda o parágrafo do lembrete na seção “Guarda dos dados dos clientes do buffet e campanhas”, a linha do lembrete na tabela de finalidades e a linha da área da família na tabela de retenção. Termos e DPA não mudaram: a frase do DPA “Enquanto o sistema não registrar essa autorização, ele não oferece lembrete de aniversário” continua verdadeira. Como nas versões 2026-12-07 e 2026-12-11, só o Aviso muda, e Felipe dispensou a comunicação 9.3 (decisão G-1 do plano da fidelidade 3b, 12/12/2026); nenhum termo nem assinatura.

**A transcrição depende da conferência da seção 10:** a chave `WHATSAPP_ATENDIMENTO_AUDIO` é global do ambiente e o worker não consulta o aceite da empresa. Depois de ligada, a própria empresa pode passar a ter transcrição sem nenhuma etapa do operador (ligando o assistente no painel ou mudando de plano). Por isso a chave só é ligada quando **toda empresa `ATIVA` alcançada** tem a evidência exigida pelo passo 2 da seção 10 para as versões 2026-12-02, qualquer que seja o plano ou o estado do assistente.

## 2. O que é e o que não é

- **É:** um novo aceite, pela empresa que já usa o sistema em produção, dos **Termos de uso** e do **Acordo de Tratamento de Dados** vigentes, assinado por quem tem poderes para representá-la. Junto vai a **comunicação destacada do Aviso de privacidade**, com registro de ciência.
- O DPA é incorporado aos Termos por referência (versão e SHA-256 completo do DPA estão no texto dos Termos). O documento de reaceite cita os dois mesmo assim, para ficar autoexplicativo.
- **Não é:**
  - regravar o aceite antigo (Termos: "o aceite anterior não é regravado");
  - inserir linha manual em `aceites_documentos_legais`. A tabela é só de inserção, só aceita `TERMOS_USO`/`PRIVACIDADE` e origem `CADASTRO`/`NOVA_EMPRESA` (migration 069);
  - consentimento geral: a ciência do Aviso não autoriza todos os tratamentos;
  - substituto dos consentimentos específicos. A autorização de IA e fotografia dos convites continua separada (migration 088);
  - condição de uso: **não bloquear a exportação, a consulta nem o uso** para forçar o aceite, nem aplicar regras novas retroativamente (Termos: "a falta do novo aceite não bloqueia a exportação dos dados").

## 3. Partes e quem assina

| Parte | Quem | Prova de poderes |
|---|---|---|
| **Empresa cliente** (cada empresa com aceite anterior às versões vigentes da seção 1; em 21/10 era só o buffet **Kidmais Festas**) | Representante legal da pessoa jurídica cadastrada. Para o buffet Kidmais Festas, a razão social usada até aqui era Mary Marra Menegaz – EPP, CNPJ 20.119.900/0001-60. **Conferir na ficha da empresa** no painel do desenvolvedor qual CNPJ está cadastrado | Titular da EPP (requerimento de empresário) ou administrador no contrato social; se for outra pessoa, procuração com poderes para contratar |
| **Contratante pessoa física** (cadastro por CPF, possível desde 17/11) | A própria pessoa cadastrada, assinando em nome próprio, identificada por nome e CPF. Conferir na ficha da empresa que o cadastro é por CPF | Nenhuma além da identificação na assinatura eletrônica (gov.br ou ICP-Brasil) |
| **Fornecedora e operadora** | Representante legal da **Demerzel Labs Ltda.**, CNPJ 69.938.612/0001-26, SCRN 704/705, Bloco D, Loja 12, Asa Norte, Brasília/DF, CEP 70730-640 | Ato constitutivo da Demerzel Labs |

Pessoas ligadas à Demerzel Labs atuam no buffet Kidmais Festas (DPA, "Uso próprio e confidencialidade"). Se a mesma pessoa ou a mesma família representar os dois lados, registrar isso no documento (cláusula 6 do modelo). O reaceite continua necessário: fornecedora e buffet são pessoas jurídicas distintas.

Na plataforma, quem tem papel de Gestão (`REPRESENTANTE_AUTORIZADO`) **não** é automaticamente o representante legal. O documento precisa da pessoa com poderes.

## 4. Pré-condições (todas)

- [x] CNPJ da Demerzel Labs emitido; razão social, número e endereço nos textos.
- [ ] Textos com `minuta: false` e sem marcadores `[…]` pendentes (`marcadoresPendentes` vazio), aprovados por Felipe. Não há parecer jurídico como condição; a decisão é de Felipe, com risco assumido.
- [ ] Textos mesclados e **no ar em produção**. O commit no ar foi conferido por leitura.
- [ ] Versões e SHA-256 lidos do `manifesto.json` desse commit e conferidos com o comando abaixo. A "impressão digital" exibida em `/termos`, `/privacidade` e `/acordo-de-tratamento` deve coincidir.
- [ ] Representante legal identificado e documento de poderes em mãos.
- [ ] Método de assinatura escolhido (seção 5, passo 4).

Como conferir os hashes, no clone, no commit em produção (Git Bash):

```bash
git checkout --detach <commit-no-ar-em-producao>
node --experimental-strip-types --no-warnings -e "import('./lib/cadastro/documentos-legais.ts').then(m=>{for(const d of Object.keys(m.DOCUMENTOS))console.log(JSON.stringify(m.versaoVigente(d)))})"
```

Saída: uma linha por documento (`TERMOS_USO`, `PRIVACIDADE`, `DPA`) com `versao` e `hash` de 64 caracteres. Os valores devem ser iguais aos do `manifesto.json` (entradas com as versões da seção 1). Se divergirem, parar. O hash é o mesmo que o cadastro grava em `aceites_documentos_legais.hash_conteudo` (`lib/cadastro/publico.ts`).

## 5. Passo a passo (Felipe)

1. **Preencher** o modelo da seção 8 com versões e hashes completos, links públicos, data e dados das partes.
2. **Gerar o PDF** e calcular o SHA-256 dele (PowerShell: `Get-FileHash .\reaceite.pdf -Algorithm SHA256`). Anotar.
3. **Comunicar com destaque e com antecedência** (modelo da seção 9; Termos, "Alterações destes Termos"). Destinatários:
   - o representante legal;
   - o responsável cadastrado;
   - **todos os usuários ativos** da empresa, porque também são titulares dos dados da própria conta.

   Enviar de **contato@demerzellabs.com.br**, com o PDF anexado e os links. O assunto deve deixar claro que há documentos novos.
4. **Assinar eletronicamente:** representante da empresa e representante da Demerzel Labs. Opções:
   - assinatura eletrônica avançada **gov.br**, gratuita, para PDF;
   - certificado **ICP-Brasil**.

   Validar a assinatura no validador oficial do ITI e salvar o relatório. A escolha do método é decisão de Felipe.
5. **Registrar a ciência do Aviso:**
   - para o representante, o documento assinado traz a declaração de ciência;
   - para os demais usuários, guardar a resposta "Li e estou ciente" (ou a confirmação de leitura) com data e hora. Ciência não é consentimento (Aviso, "Atualizações deste aviso").

   **A falta de resposta não bloqueia o acesso.** Registrar o envio e reenviar uma vez depois de 7 dias.
6. **Guardar** em pasta privada fora do Git e do vault (ex.: `D:/Felipe/registros-lgpd-iafest/reaceite/`):
   - o PDF assinado e o relatório de validação;
   - os e-mails de envio e de ciência, exportados em `.eml`.
7. **Registrar no vault** (sem dados pessoais além do cargo): seção 6.
8. **Se a empresa cliente não assinar o termo de reaceite:**
   - o uso continua nas condições aceitas antes, inclusive o atendimento pelo WhatsApp sem transcrição de voz;
   - não bloquear exportação nem consulta;
   - enquanto ela for uma empresa `ATIVA` alcançada e estiver sem aceite vigente conforme o passo 2 da seção 10, a chave `WHATSAPP_ATENDIMENTO_AUDIO` fica desligada em production, **qualquer que seja o plano dela ou o estado do assistente**. A própria empresa pode ligar o assistente ou mudar de plano depois, e a transcrição começaria sem nova conferência;
   - registrar a recusa ou o silêncio; Felipe decide o próximo passo.

## 6. Registro (modelo para o vault)

Nota do vault com o resumo do reaceite (uma linha por empresa), sem dados pessoais:

| Campo | Valor |
|---|---|
| Identificador | `REACEITE-AAAAMMDD-NN` |
| Empresa | id da empresa em produção |
| Termos | `2026-12-10-termos` · SHA-256 do manifesto |
| DPA | `2026-12-10-dpa` · SHA-256 do manifesto |
| Aviso (ciência) | `2026-12-27-privacidade` · SHA-256 do manifesto |
| Commit em produção | sha · deploy |
| PDF assinado | SHA-256 · local da guarda |
| Assinaturas | empresa: cargo, data, método · Demerzel Labs: cargo, data, método |
| Comunicação | enviada em · n.º de usuários · ciências recebidas em |
| Observações | conflito de interesses registrado? recusa? |

## 7. Depois: fluxo no produto (antes da próxima versão relevante)

Fora desta entrega:
- migration que amplia os CHECKs da 069 (`origem` com `REACEITE`; `documento` com `DPA`, se houver linha própria);
- aviso "Novos termos" no login da Gestão, gravando via `registrarAceites` (`lib/cadastro/publico.ts`), sem bloquear exportação nem consulta;
- registro de ciência do Aviso por usuário.

## 8. Modelo do documento de reaceite

> **TERMO DE ACEITE DOS TERMOS DE USO E DO ACORDO DE TRATAMENTO DE DADOS DO iA.Fest E DE CIÊNCIA DO AVISO DE PRIVACIDADE**
>
> **Fornecedora e operadora:** Demerzel Labs Ltda., CNPJ 69.938.612/0001-26, com sede no SCRN 704/705, Bloco D, Loja 12, Asa Norte, Brasília/DF, CEP 70730-640, neste ato representada por [NOME], [CARGO] ("Demerzel Labs").
>
> **Empresa cliente:** [RAZÃO SOCIAL], CNPJ [CNPJ], com sede em [ENDEREÇO], neste ato representada por [NOME], [CARGO / titular / procurador conforme (documento)] ("Empresa"), usuária do iA.Fest desde [data], identificada no sistema como "[nome da empresa no sistema]".
>
> *Se o Contratante for pessoa física (cadastro por CPF), usar no lugar do parágrafo acima:* **Contratante:** [NOME], CPF [CPF], com endereço em [ENDEREÇO], assinando em nome próprio ("Empresa", para os fins deste termo), usuário do iA.Fest desde [data], identificado no sistema como "[nome da empresa no sistema]".
>
> **1. Documentos aceitos.** A Empresa declara ter lido e aceita, a partir da data da última assinatura, as versões abaixo, publicadas em [URL de produção] e identificadas pelo SHA-256 do texto canônico:
>
> | Documento | Versão | SHA-256 | Endereço |
> |---|---|---|---|
> | Termos de uso | 2026-12-10-termos | [64 caracteres, do manifesto] | [URL]/termos |
> | Acordo de Tratamento de Dados (integra os Termos) | 2026-12-10-dpa | [64 caracteres, do manifesto] | [URL]/acordo-de-tratamento |
>
> *Escolha da cláusula 1 (conferir na preparação do termo, olhando a vigência das tarifas da Meta dos Termos 2026-11-25 para a Empresa na data da última assinatura). Usar o texto geral acima **só** se essas tarifas já valem para a Empresa no momento da preparação, pela vigência efetiva do que ela já aceitou (ela aceitou os Termos 2026-11-25 **ou** os Termos 2026-12-01, que também trazem essas tarifas, por termo assinado ou pelo cadastro, e a data de início que vale para ela já passou) **e** não há com ela data de início ainda futura comunicada ou pactuada para outra versão (por exemplo, termo ou comunicação da variante 9.2 dos Termos 2026-12-01). Assim o termo novo não antecipa nada. Em **qualquer outro caso**, usar a variante abaixo, seja qual for a versão aceita antes, inclusive quando ela serve só para preservar uma data futura da condição Fundador com as tarifas já em vigor: último aceite das versões 2026-11-17; Termos 2026-11-25 assinados com início ainda futuro; Termos 2026-12-01 assinados com início ainda futuro; ou comunicação com data de início futura já enviada (variante 9.1, variante 9.2 ou seção 9). Na dúvida, usar a variante: assinada depois da data, ela produz o mesmo efeito do texto geral.*
>
> *Variante: trocar "a partir da data da última assinatura" por "a partir da data definida no parágrafo seguinte" e acrescentar:* Para a Empresa, estas versões passam a valer na **mais tardia** entre a data de início comunicada, **[data de início comunicada]**, e a data da última assinatura deste termo. Até lá, valem os documentos aceitos anteriormente, nas condições e nas datas de início em que foram aceitos ([versões aceitas antes, por exemplo: Termos de uso 2026-11-17-termos e Acordo de Tratamento de Dados 2026-11-17-dpa; ou Termos de uso 2026-11-25-termos, a partir de [data pactuada], e Acordo de Tratamento de Dados 2026-11-17-dpa; ou Termos de uso 2026-12-01-termos, a partir de [data pactuada], e Acordo de Tratamento de Dados 2026-11-17-dpa]).
>
> *Preenchimento de [data de início comunicada]: nunca anterior a nenhuma data de início já comunicada ou pactuada com a Empresa (comunicação ou termo das variantes 9.1 e 9.2, comunicação anterior da seção 9); havendo mais de uma, a mais tardia. Sem nenhuma, é a data de início informada na comunicação da seção 9, com a antecedência dos Termos ("Alterações destes Termos"). A mesma data vai na comunicação.*
>
> **2. Substituição.** Estes documentos substituem, para o futuro, os aceitos anteriormente. O aceite anterior permanece registrado como foi feito e não é alterado. As novas condições não se aplicam retroativamente a período já pago nem a tratamentos já concluídos.
>
> **3. Papéis.** Para os dados pessoais que a Empresa insere ou recebe no iA.Fest, a Empresa é controladora e a Demerzel Labs é operadora, nos termos do Acordo de Tratamento de Dados. Para dados de conta, assinatura, cobrança, suporte e segurança da plataforma, a Demerzel Labs é controladora.
>
> **4. Ciência do Aviso de privacidade.** O representante declara ter recebido e lido o Aviso de privacidade versão 2026-12-27-privacidade, SHA-256 [64 caracteres, do manifesto], em [URL]/privacidade. A ciência não constitui consentimento para tratamentos específicos. Consentimentos específicos, como a autorização do responsável para convites com inteligência artificial e fotografia, são obtidos separadamente.
>
> **5. Exportação e acesso.** Este aceite não condiciona o acesso aos dados nem a exportação, que permanecem disponíveis nos termos dos documentos.
>
> **6. Conflito de interesses (quando aplicável).** As partes registram que [descrever a relação entre os representantes ou sócios]. A Demerzel Labs não utiliza dados da Empresa para prospecção própria, comparação comercial que identifique a Empresa ou seus clientes, ou acesso por pessoal sem necessidade de suporte. Os acessos de suporte são anotados em registro próprio (data, empresa, motivo e pessoa), disponível à Empresa a pedido.
>
> **7. Forma.** As partes reconhecem a validade da assinatura eletrônica deste documento ([gov.br / ICP-Brasil]).
>
> [Local], [data].
>
> ________________________ Empresa — [nome, cargo]
>
> ________________________ Demerzel Labs — [nome, cargo]

## 9. Modelo da comunicação destacada

> **Assunto:** IMPORTANTE: novos Termos de uso, Acordo de Tratamento de Dados e Aviso de privacidade do iA.Fest
>
> Olá, [nome].
>
> Publicamos novas versões dos documentos do iA.Fest:
>
> - **Termos de uso**, versão 2026-12-10-termos — [link]
> - **Acordo de Tratamento de Dados**, versão 2026-12-10-dpa — [link]
> - **Aviso de privacidade**, versão 2026-12-27-privacidade — [link]
>
> Para a sua empresa, elas passam a valer **somente depois que o termo de aceite anexo for assinado**[*, e nunca antes de [data de início comunicada]* (só quando o termo usa a variante da cláusula 1; ver abaixo)]. Até lá, continuam valendo os documentos que você já aceitou.
>
> **O que muda: transcrição das mensagens de voz do atendimento pelo WhatsApp.**
> - Com o assistente ligado, a mensagem de voz gravada pelo cliente no próprio WhatsApp (formato Ogg/Opus), com até 60 segundos e até 1 MiB, pode ser enviada **inteira** à OpenAI, que a converte em texto. O áudio não passa por filtro antes do envio: o que o cliente falar, inclusive informação de saúde, vai junto. A OpenAI já presta o serviço de IA do iA.Fest; a novidade é essa finalidade, a transcrição.
> - **O iA.Fest não guarda a gravação:** fica registrado na conversa o texto resultante, identificado como transcrito de áudio. A transcrição pode conter erros.
> - Em regra, a resposta automática a uma mensagem de voz transcrita inclui um aviso de transcrição.
> - Mensagens de voz mais longas ou maiores, em outro formato, ou de empresa sem o assistente ligado não são enviadas à OpenAI e passam para a sua equipe.
> - [Pontos adicionais, se houver, sempre conferidos no texto publicado.]
>
> **Também muda (2026-12-10): importação de contratos por IA.** Quando liberada para a sua empresa, a importação lê um contrato já assinado (PDF com texto, JPG ou PNG) e sugere os dados para cadastrar a festa. O texto extraído do contrato, ou a imagem inteira, vai à OpenAI **sem filtros**, junto com as cláusulas do modelo de contrato da sua empresa, se houver; PDF sem texto não é enviado. A leitura do modelo de contrato e a da tabela de preços também enviam esses arquivos à OpenAI. Nada entra no cadastro da festa sem a revisão de uma pessoa da sua empresa. Importação não concluída: tudo é eliminado depois de 30 dias sem atividade. Concluída: a leitura revisada e os trechos também são eliminados depois de 30 dias sem atividade; o arquivo original fica com o contrato da festa e segue a guarda dos contratos (sem festa vinculada, contada da conclusão da importação). Sua empresa é a controladora desses dados e deve informar os clientes dela.
>
> **Também muda no Aviso de privacidade (2026-12-07 e 2026-12-11): área da família “Minha festa”.** O Aviso passa a descrever a área em que o contratante da festa e um segundo responsável acompanham a festa pelo link pessoal enviado pelo buffet: entrada com CPF ou CNPJ e código de uso único por WhatsApp, cookie da sessão da família (até 12 h, ou 30 dias com “lembrar”), aviso de pagamento, pendências, contrato e comprovantes com os dados completos e fechamento da área 30 dias depois da festa. Quem contratou mais de uma festa no mesmo buffet vê pela mesma entrada as festas abertas e, só para consulta, as anteriores dos últimos 5 anos, enquanto houver festa com a área aberta. Termos e DPA não mudaram por isso.
>
> *[Só quando as tarifas da Meta dos Termos 2026-11-25 **ainda não estão em vigor** para a empresa (conferir pela vigência efetiva do que ela já aceitou: quem aceitou os Termos 2026-11-25 ou os Termos 2026-12-01 com a data de início já passada **já está** sob essas tarifas e **não** recebe este bloco, mesmo que o termo use a variante da cláusula 1 por outro motivo): incluir aqui os itens "Quem paga", "Teto", "Se a contagem não puder ser feita", "Contagem" e a última frase da comunicação da variante 9.1, sob o título* **Também muda: as tarifas do WhatsApp (Termos 2026-11-25)***, e a frase que couber:*
> - *quem ainda não aceitou versão dos Termos com essas tarifas (último aceite 2026-11-17):* Esta mudança de tarifas passa a valer para a sua empresa na mais tardia entre [data de início comunicada] e a data da assinatura do termo de aceite.
> - *quem já aceitou os Termos 2026-11-25 ou os Termos 2026-12-01 com início ainda futuro:* Esta mudança de tarifas já foi aceita pela sua empresa e passa a valer na data definida no termo que ela assinou, [data pactuada], como combinado; o novo termo não antecipa essa data.*]*
>
> *[Só quando a empresa ainda não tem os Termos 2026-12-01 em vigor (não os assinou, ou assinou com início ainda futuro): incluir aqui os itens "Antes", "Agora", "Interrupção", "Se a assinatura for encerrada e contratada de novo" e "O desconto Fundador não é cobrado de volta" da comunicação da variante 9.2, sob o título* **Também muda: a condição Fundador (Termos 2026-12-01), a seu favor***. Para quem assinou os Termos 2026-12-01 com início futuro, acrescentar:* Esta mudança já foi aceita pela sua empresa e passa a valer na data definida no termo que ela assinou, [data pactuada], como combinado; o novo termo não antecipa essa data.*]*
>
> **O que você precisa fazer:**
> - **Representante legal:** assinar o termo de aceite anexo.
> - **Demais usuários:** responder a este e-mail com "Li e estou ciente do Aviso de privacidade versão 2026-12-27-privacidade".
>
> Sem a assinatura, o atendimento pelo WhatsApp continua como hoje, sem transcrição de voz, e a importação de contratos por IA não é liberada para a sua empresa. Seu acesso, seus dados e a exportação continuam disponíveis normalmente, com ou sem resposta.
>
> Dúvidas e pedidos sobre seus dados: contato@demerzellabs.com.br (encarregado: Felipe Menegaz).

### 9.1 Variante para quem já aceitou as versões 2026-11-17 (só os Termos mudam)

**Superada pelas versões 2026-12-02**, que mudam também o DPA e o Aviso: usar o fluxo completo. Fica registrada para o caso de um termo dos Termos 2026-11-25 já enviado antes da publicação das 2026-12-02.

Usar com as empresas cujo aceite mais recente é dos Termos `2026-11-17-termos`: a fornecedora já era a Demerzel Labs e o DPA e o Aviso continuam nas mesmas versões. Ajustes em relação ao fluxo completo:

- **Termo de aceite (seção 8):**
  - título: "TERMO DE ACEITE DOS TERMOS DE USO DO iA.Fest" (sem "e do Acordo de Tratamento de Dados" e sem "de ciência do Aviso de privacidade");
  - cláusulas 1 e 2: **substituir** pelo texto abaixo. O aceite e a substituição tratam só dos Termos; o DPA aparece em frase separada, como documento que continua valendo, e não entra na lista aceita nem na substituição;
  - cláusula 4 (ciência do Aviso): **omitir** e renumerar as seguintes; o Aviso não muda;
  - as demais cláusulas e as assinaturas ficam como estão.

  > **1. Documento aceito e início.** A Empresa declara ter lido e aceita os Termos de uso abaixo, publicados em [URL de produção] e identificados pelo SHA-256 do texto canônico:
  >
  > | Documento | Versão | SHA-256 | Endereço |
  > |---|---|---|---|
  > | Termos de uso | 2026-11-25-termos | [64 caracteres, do manifesto] | [URL]/termos |
  >
  > Para a Empresa, estes Termos passam a valer na **mais tardia** entre a data de início comunicada, **[data de início comunicada]**, e a data da última assinatura deste termo. Até lá, valem os Termos de uso 2026-11-17-termos.
  >
  > O Acordo de Tratamento de Dados versão 2026-11-17-dpa, aceito pela Empresa em [data do aceite anterior], continua em vigor sem alteração e integra os Termos acima. Este termo não o aceita de novo nem o substitui.
  >
  > **2. Substituição.** Os Termos de uso 2026-11-25-termos substituem, a partir do início definido na cláusula 1 e para o futuro, apenas os Termos de uso 2026-11-17-termos. O aceite anterior permanece registrado como foi feito e não é alterado. As novas condições não se aplicam retroativamente a período já pago.

- **Passo 3 (destinatários):** o representante legal (ou, no cadastro por CPF, o próprio contratante) e o responsável cadastrado. Os usuários ativos não precisam receber, porque o Aviso não muda.
- **Passo 5 (ciência do Aviso):** **omitir**; não há nova ciência a registrar.
- **Passo 6 (guarda):** guardar o PDF assinado, o relatório de validação e o e-mail de envio da comunicação (`.eml`). Não há e-mails de ciência a guardar.
- **Passo 7 e seção 6 (registro):** na linha da empresa, "DPA" com `2026-11-17-dpa` e a anotação "mantido, aceito em [data]"; "Aviso (ciência)" com "não aplicável: Aviso 2026-11-17-privacidade mantido"; "Comunicação" com a data de envio, a data de início comunicada e "ciências: não aplicável"; em "Observações", a data em que os Termos 2026-11-25 passaram a valer para a empresa (a mais tardia entre a data comunicada e a última assinatura).
- **Vigência para cada contratante:** as novas condições de cobrança valem para ele na mais tardia entre a data de início comunicada e a última assinatura do termo de aceite, e essa data fica escrita no próprio termo (cláusula 1). Sem assinatura, vale o passo 8: o uso continua nas condições aceitas antes (Termos `2026-11-17-termos`).

> **Assunto:** IMPORTANTE: mudança nos Termos de uso do iA.Fest sobre as tarifas do WhatsApp
>
> Olá, [nome].
>
> Publicamos os **Termos de uso versão 2026-11-25-termos** — [link]. Para a sua empresa, eles passam a valer **somente depois que o termo de aceite anexo for assinado**, e nunca antes de [data de início, com antecedência de pelo menos (prazo) desta comunicação]. Até lá, continuam valendo os Termos 2026-11-17 que você já aceitou. O **Acordo de Tratamento de Dados** (2026-11-17-dpa) e o **Aviso de privacidade** (2026-11-17-privacidade) **continuam os mesmos** e não precisam de nova assinatura ou ciência.
>
> **O que muda:** só a cobrança das mensagens do atendimento pelo WhatsApp, quando ele usa o número da sua empresa conectado à conta do WhatsApp Business dela.
> - **Quem paga:** eventuais tarifas da Meta passam a ser cobradas pela Meta diretamente na conta do WhatsApp Business da sua empresa, pelo meio de pagamento cadastrado lá. Nos Termos 2026-11-17, essas tarifas estavam incluídas no plano, dentro do uso justo. A Demerzel Labs não paga nem repassa essas tarifas.
> - **Teto:** para manter o atendimento dentro da faixa sem tarifa da Meta, as respostas automáticas param ao atingir o limite mensal, de no máximo 1.000 mensagens, com aviso no painel a partir de 80% (800 no limite de 1.000). Depois disso só a equipe responde; as mensagens dela continuam contando e, acima da faixa sem tarifa, podem ser cobradas pela Meta na conta da sua empresa.
> - **Se a contagem não puder ser feita:** as respostas automáticas também param e só a equipe responde. Enquanto isso, as mensagens da equipe não entram na contagem nem geram aviso no painel, e podem ser cobradas pela Meta na conta da sua empresa conforme as regras dela.
> - **Contagem:** é uma estimativa do sistema, por empresa e por mês de São Paulo, das mensagens que ele registra para envio (equipe e automáticas, mesmo que depois falhem ou sejam canceladas). Quando a contagem começa no meio de um mês, ela parte das mensagens desse mês já registradas que não falharam nem foram canceladas. Mensagens enviadas pelo número fora do iA.Fest não entram.
> - A faixa sem tarifa e os valores são definidos pela Meta e podem mudar. Os códigos de verificação enviados pela Demerzel Labs não são cobrados.
>
> **O que você precisa fazer:** o representante legal (ou, no cadastro por CPF, o próprio contratante) assina o termo de aceite anexo. Sem a assinatura, o uso continua nas condições dos Termos 2026-11-17.
>
> Seu acesso, seus dados e a exportação continuam disponíveis normalmente, com ou sem resposta.
>
> Dúvidas: contato@demerzellabs.com.br.

### 9.2 Variante para quem já aceitou os Termos 2026-11-25 (só a condição Fundador muda)

**Superada pelas versões 2026-12-02**, que mudam também o DPA e o Aviso (transcrição das mensagens de voz): usar o fluxo completo, que já leva a condição Fundador dos Termos 2026-12-01. Fica registrada para o caso de um termo dos Termos 2026-12-01 já enviado antes da publicação das 2026-12-02.

Os Termos `2026-12-01-termos` mudam um único parágrafo: a condição Fundador. Antes, ao fim dos 12 meses com 40% de desconto, a assinatura seguia pelo preço vigente do plano. Agora, ela segue com 20% de desconto enquanto continuar ativa, sem interrupção. O texto define interrupção como o encerramento por cancelamento ou falta de pagamento. Um atraso pago antes do encerramento não é interrupção, e a formalização de CPF para CNPJ também não. Quem volta depois de uma interrupção mantém os 40% até o fim dos 12 meses originais e depois paga o preço do plano; no anual, essa nova contratação sai pelo preço do plano, sem o desconto Fundador. O DPA `2026-11-17-dpa` e o Aviso `2026-11-17-privacidade` não mudam.

A mudança só favorece o contratante. Em 01/12/2026 nenhuma condição Fundador foi vendida, porque a campanha ainda não abriu. Então, se os Termos 2026-12-01 forem publicados antes da primeira venda Fundador, ninguém precisa de reaceite por causa deles. Quem contratar a partir da publicação já os aceita na síntese da contratação.

Se houver reaceite (por exemplo, de empresa que aceitou os Termos 2026-11-25 e quer formalizar a nova versão), use o fluxo da variante 9.1 com o termo e a comunicação abaixo, já preenchidos. Passos 3, 5, 6 e 7 ficam como na 9.1, trocando "Termos 2026-11-25" por "Termos 2026-12-01" e "Termos 2026-11-17" por "Termos 2026-11-25" no registro.

**Termo de aceite (seção 8, com os ajustes da 9.1), cláusulas 1 e 2:**

> **1. Documento aceito e início.** A Empresa declara ter lido e aceita os Termos de uso abaixo, publicados em [URL de produção] e identificados pelo SHA-256 do texto canônico:
>
> | Documento | Versão | SHA-256 | Endereço |
> |---|---|---|---|
> | Termos de uso | 2026-12-01-termos | a67c15e1e24956ec9e10208e9e0f7e2f206bebf6f3616192695835c95bb27077 (conferir no manifesto antes de enviar) | [URL]/termos |
>
> Para a Empresa, estes Termos passam a valer na **mais tardia** entre a data de início comunicada, **[data de início comunicada]**, e a data da última assinatura deste termo. Até lá, valem os Termos de uso 2026-11-25-termos.
>
> O Acordo de Tratamento de Dados versão 2026-11-17-dpa, aceito pela Empresa em [data do aceite anterior], continua em vigor sem alteração e integra os Termos acima. Este termo não o aceita de novo nem o substitui.
>
> **2. Substituição.** Os Termos de uso 2026-12-01-termos substituem, a partir do início definido na cláusula 1 e para o futuro, apenas os Termos de uso 2026-11-25-termos. O aceite anterior permanece registrado como foi feito e não é alterado. As novas condições não se aplicam retroativamente a período já pago.

**Comunicação:**

> **Assunto:** iA.Fest: condição Fundador com 20% de desconto do 13º mês em diante
>
> Olá, [nome].
>
> Publicamos os **Termos de uso versão 2026-12-01-termos** — [link]. Para a sua empresa, eles passam a valer **somente depois que o termo de aceite anexo for assinado**, e nunca antes de [data de início]. Até lá, continuam valendo os Termos 2026-11-25 que você já aceitou. O **Acordo de Tratamento de Dados** (2026-11-17-dpa) e o **Aviso de privacidade** (2026-11-17-privacidade) **continuam os mesmos** e não precisam de nova assinatura ou ciência.
>
> **O que muda:** só a condição Fundador, e a seu favor.
> - **Antes:** 40% de desconto por 12 meses e, depois, o preço vigente do plano.
> - **Agora:** 40% de desconto por 12 meses e, depois, **20% de desconto sobre o preço vigente do plano enquanto a assinatura continuar ativa, sem interrupção**, com aviso de pelo menos 30 dias por e-mail antes da mudança de valor.
> - **Interrupção** é o encerramento da assinatura, por cancelamento ou por falta de pagamento. Atraso pago antes do encerramento não é interrupção, nem a formalização de CPF para CNPJ.
> - **Se a assinatura for encerrada e contratada de novo:** os 40% continuam até o fim dos 12 meses originais e, depois, vale o preço do plano. No anual, essa nova contratação sai pelo preço do plano, sem o desconto Fundador.
> - O desconto Fundador não é cobrado de volta em nenhuma hipótese, inclusive em cancelamento.
>
> **O que você precisa fazer:** o representante legal (ou, no cadastro por CPF, o próprio contratante) assina o termo de aceite anexo. Sem a assinatura, o uso continua nas condições dos Termos 2026-11-25.
>
> Seu acesso, seus dados e a exportação continuam disponíveis normalmente, com ou sem resposta.
>
> Dúvidas: contato@demerzellabs.com.br.

Antes de usar esta variante: confirmar com Felipe e seguir `docs/OPERACAO_AGENTES.md`. A publicação e o envio são operações remotas.

### 9.3 Variante para quem já aceitou as versões 2026-12-02 ou 2026-12-10 (só o Aviso muda)

Decisão de Felipe em 08/12/2026: a empresa que já aceitou os Termos `2026-12-02-termos` e o DPA `2026-12-02-dpa` **recebe só a comunicação** do Aviso `2026-12-07-privacidade`. Não há termo novo nem assinatura, porque Termos e DPA não mudaram. Em 11/12/2026 a variante passou a valer para o Aviso `2026-12-11-privacidade` (várias festas na área da família; decisão D-VF-3 de Felipe, 08/12/2026), também para quem já aceitou os Termos `2026-12-10-termos` e o DPA `2026-12-10-dpa`. Uma comunicação só cobre as duas mudanças. Ciência não é consentimento e a resposta não é condição para ligar a área da família.

- **Pré-condições (seção 4):** valem só o Aviso `2026-12-11-privacidade` no ar em production, o SHA-256 conferido no manifesto do commit no ar e a migration 156 CONCLUIDA no registro de production, com o postcheck PASS (sem a 156 a troca entre festas que a comunicação anuncia ainda não aparece). Representante com poderes e método de assinatura não se aplicam.
- **Passos 1, 2 e 4 (preencher o termo, gerar o PDF, assinar):** omitir.
- **Passo 3 (comunicar):** aos mesmos destinatários, de contato@demerzellabs.com.br, com a comunicação abaixo e sem anexo.
- **Passo 5 (ciência do Aviso):** pedir a todos os destinatários, inclusive o representante, a resposta "Li e estou ciente" e guardá-la com data e hora, se vier. Reenviar uma vez depois de 7 dias, como no passo 5. Sem resposta, nada muda no uso.
- **Passo 6 (guarda):** o e-mail de envio da comunicação e as ciências recebidas, em `.eml`.
- **Passo 7 (registro no vault, seção 6):** "Termos" e "DPA" com as versões já aceitas (2026-12-02 ou 2026-12-10) e a anotação "mantido, aceito em [data]"; "Aviso (ciência)" com `2026-12-11-privacidade` e o SHA-256 do manifesto; "PDF assinado" e "Assinaturas" com "não aplicável"; "Comunicação" com a data de envio, o n.º de usuários e as ciências recebidas.
- **Passo 8 (sem assinatura):** não se aplica; não há termo a assinar.

Comunicação:

> **Assunto:** Atualizamos o Aviso de privacidade do iA.Fest
>
> Olá, [nome].
>
> Publicamos o **Aviso de privacidade versão 2026-12-11-privacidade** — [link]/privacidade#area-familia. Os **Termos de uso** e o **Acordo de Tratamento de Dados** que a sua empresa já aceitou (versões [2026-12-02 ou 2026-12-10]) **continuam os mesmos** e não precisam de nova assinatura.
>
> **O que muda: área da família “Minha festa”.** O Aviso passa a descrever a área em que o contratante da festa e um segundo responsável acompanham a festa pelo link pessoal enviado pelo buffet: entrada com CPF ou CNPJ e código de uso único por WhatsApp, cookie da sessão da família (até 12 h, ou 30 dias com “lembrar”), aviso de pagamento, pendências, contrato e comprovantes com os dados completos e fechamento da área 30 dias depois da festa. Quem contratou mais de uma festa no mesmo buffet vê pela mesma entrada as festas abertas e, só para consulta, as anteriores dos últimos 5 anos (dados da festa, resumo dos pagamentos e documentos), enquanto houver festa com a área aberta; o segundo responsável vê só a festa em que foi cadastrado.
>
> **O que você precisa fazer:** nada para continuar usando o sistema. Se puder, responda “Li e estou ciente” para registrarmos a ciência. Ciência não é consentimento.
>
> Seu acesso, seus dados e a exportação continuam disponíveis normalmente, com ou sem resposta.
>
> Dúvidas e pedidos sobre seus dados: contato@demerzellabs.com.br (encarregado: Felipe Menegaz).

O envio é mensagem real a cliente: quem envia é Felipe.

### 9.4 Variante para quem já aceitou as versões 2026-12-02 (importação de contratos por IA)

As versões 2026-12-10 mudam o DPA (finalidade nova da OpenAI: leitura de contratos), e os Termos incorporam o DPA por versão e impressão digital. Por isso a empresa que já aceitou os Termos `2026-12-02-termos` e o DPA `2026-12-02-dpa` **assina termo novo** (seção 8, com as versões 2026-12-10) para ter a importação. A comunicação é curta.

- **Pré-condições (seção 4):** todas, com as versões 2026-12-10; quando a comunicação levar a frase das várias festas (Aviso `2026-12-11-privacidade`), também a migration 156 CONCLUIDA no registro de production, com o postcheck PASS.
- **Passos 1 a 8 (seção 5):** como no fluxo completo, com a comunicação abaixo no lugar da seção 9.
- **Sem a assinatura:** nada muda no uso; a empresa só fica sem a importação (seção 11).

Comunicação:

> **Assunto:** iA.Fest: novos Termos e Acordo de Tratamento de Dados (importação de contratos por IA)
>
> Olá, [nome].
>
> Publicamos novas versões dos documentos do iA.Fest: **Termos de uso** 2026-12-10-termos — [link]; **Acordo de Tratamento de Dados** 2026-12-10-dpa — [link]; **Aviso de privacidade** 2026-12-11-privacidade — [link]/privacidade. Para a sua empresa, elas passam a valer **somente depois que o termo de aceite anexo for assinado**.
>
> **O que muda: importação de contratos por IA.** Quando liberada para a sua empresa, a importação lê um contrato já assinado (PDF com texto, JPG ou PNG) e sugere os dados para cadastrar a festa.
> - O texto extraído do contrato, ou a imagem inteira, vai à OpenAI **sem filtros**, com os dados pessoais que estiverem nele, junto com as cláusulas do modelo de contrato da sua empresa, se houver. PDF sem texto não é enviado.
> - A leitura do modelo de contrato e a da tabela de preços da sua empresa, usadas para configurar o sistema, também enviam esses arquivos à OpenAI; eles não devem conter dados de clientes.
> - O arquivo e a leitura ficam guardados para a revisão; nada entra no cadastro da festa sem a revisão de uma pessoa da sua empresa.
> - Importação não concluída: o arquivo, a leitura e os dados em revisão são eliminados depois de 30 dias sem atividade; fica só um registro sem conteúdo. Concluída: a leitura revisada e os trechos também são eliminados depois de 30 dias sem atividade; o arquivo original fica com o contrato da festa e segue a guarda dos contratos (sem festa vinculada, contada da conclusão da importação).
> - Sua empresa é a controladora desses dados: cabe a ela informar os clientes e revisar o resultado antes de gravar, inclusive quando houver dados de crianças. Os clientes dela fazem os pedidos à sua empresa, que os encaminha a nós.
>
> **Também muda no Aviso de privacidade (2026-12-11): área da família “Minha festa”.** Quem contratou mais de uma festa no mesmo buffet vê pela mesma entrada as festas abertas e, só para consulta, as anteriores dos últimos 5 anos (dados da festa, resumo dos pagamentos e documentos), enquanto houver festa com a área aberta; o segundo responsável vê só a festa em que foi cadastrado. Termos e DPA não mudaram por isso.
>
> **O que você precisa fazer:**
> - **Representante legal:** assinar o termo de aceite anexo.
> - **Demais usuários:** responder a este e-mail com "Li e estou ciente do Aviso de privacidade versão 2026-12-11-privacidade".
>
> Sem a assinatura, nada muda no uso: só a importação de contratos por IA não é liberada para a sua empresa. Seu acesso, seus dados e a exportação continuam disponíveis normalmente, com ou sem resposta.
>
> Dúvidas e pedidos sobre seus dados: contato@demerzellabs.com.br (encarregado: Felipe Menegaz).

O envio é mensagem real a cliente: quem envia é Felipe.

## 10. Ativação da transcrição de voz (WHATSAPP_ATENDIMENTO_AUDIO)

A chave `WHATSAPP_ATENDIMENTO_AUDIO` é **global do ambiente**: ligada, vale para toda empresa com direito ao atendimento com IA e assistente ligado. O worker **não** confere as evidências do passo 2 por empresa. A conferência pré-publicação (`whatsapp-audio-transcricao`) só confere provedor e origem da transcrição (OpenAI na origem oficial `https://api.openai.com`).

Com a chave ligada, a transcrição começa para uma empresa **sem nenhuma etapa do operador** quando ela mesma liga o assistente no painel, conecta o número dela ou ganha direito ao atendimento com IA por mudança de plano. Por isso a conferência não se limita às empresas que hoje têm direito e assistente ligado: alcança **toda empresa que possa passar a ter transcrição por conta própria**.

Antes de ligar a chave em **production** (Felipe; nenhum agente liga a chave):

1. **Listar as empresas alcançadas:** **todas as empresas com status `ATIVA` no ambiente**, qualquer que seja o plano, o direito ao atendimento com IA, a conexão do WhatsApp ou o estado do assistente. Ficam fora só as restrições que o código aplica e cuja retirada depende do operador (conferidas em `lib/whatsapp/atendimento/worker.ts`, `multiempresa.ts` e `lib/desenvolvedor/empresas.ts`):
   - **empresa com status `SUSPENSA` ou `DESATIVADA`:** o worker só transcreve e responde para empresa com `empresas.status = 'ATIVA'` (portão `empresaAtivaPortao`). `SUSPENSA` só volta a `ATIVA` pela ação **Reativar** do painel do desenvolvedor (`alterarSituacaoEmpresa`, com reautenticação, motivo e código da empresa); para `DESATIVADA` o código não tem caminho de volta. Condição: com a chave ligada, **não reativar** empresa suspensa sem antes fazer, para ela, a conferência do passo 2;
   - **modo efetivo `PILOTO`** do atendimento (`WHATSAPP_ATENDIMENTO_MULTIEMPRESA` diferente de `true`, ou sem as tabelas da migration 117): só a empresa piloto (`WHATSAPP_ATENDIMENTO_EMPRESA_ID`) opera o atendimento (`empresaOperaAtendimento`); as demais ficam fora enquanto o modo for `PILOTO`. Condição: com a chave ligada, **não passar** para o modo `MULTI` nem trocar a empresa piloto sem antes fazer a conferência do passo 2 para todas as empresas `ATIVA` que passariam a ser alcançadas.

   Plano, concessão, assistente desligado e falta de conexão **não** são exceção: a própria empresa (ou uma mudança de plano) os altera sem passar por esta conferência.
2. **Conferir a evidência de cada empresa para as versões 2026-12-02.** Para empresas clientes, é obrigatório comprovar o aceite vigente. Para conta interna de teste da Demerzel Labs, conferir as condições da terceira evidência.
   - **Termo de aceite** das versões `2026-12-02-termos` e `2026-12-02-dpa` assinado pelas duas partes (seção 6) e já em vigor para ela (quando o termo usou a variante da cláusula 1, a data definida nela já passou).
   - **Cadastro que já incorporou as versões vigentes:** empresa criada pelo cadastro público depois da publicação das versões 2026-12-02, com aceite de origem `NOVA_EMPRESA` vinculado a ela em `aceites_documentos_legais`, de `TERMOS_USO` `2026-12-02-termos` com o hash do manifesto (os Termos incorporam o DPA `2026-12-02-dpa` por versão e hash). Aceite das versões 2026-12-10 (cadastro ou termo) também vale: o DPA 2026-12-10 mantém a transcrição. Aceite (no cadastro ou por termo) dos Termos `2026-12-01-termos` da condição Fundador **não** vale: eles incorporam o DPA `2026-11-17-dpa`, sem a transcrição. Empresa cliente criada pelo painel do desenvolvedor (provisionamento de contratante) **não** grava aceite da empresa na criação: precisa do termo de aceite.
   - **Conta interna de teste da Demerzel Labs.** A declaração do modelo da seção 10.1 vale como evidência para a ativação somente se **todas** as condições abaixo forem cumpridas:
     1. No painel do desenvolvedor, abrir **Contratantes** (`/desenvolvedor/empresas`), localizar a conta pelo código e conferir **Uso da empresa: Interna** na ficha. A ação **Marcar como interna…** da ficha, com motivo e confirmação, grava `uso = 'INTERNA'` para o `empresa_id` em `plataforma_empresas_uso` (migration 134). `lib/desenvolvedor/empresas.ts` grava a marca em `alterarUsoEmpresa` e lê o uso para a lista e a ficha. Sem a tabela ou sem linha para a empresa, o uso é `CLIENTE`.
     2. Conferir a declaração assinada eletronicamente pelo representante legal da Demerzel Labs (gov.br ou ICP-Brasil) e validar a assinatura conforme o passo 4 da seção 5. Conferir se o código coincide com o da ficha e se a declaração identifica a conta como própria da Demerzel Labs, sem cliente, contratante ou terceiro titular da conta, com dados de contratante fictícios. A declaração deve afirmar que a Demerzel Labs é a única responsável (controladora) pelos dados da conta. Conferir as versões e os SHA-256 completos dos Termos, do DPA e do Aviso vigentes conforme a seção 4. A declaração deve restringir o uso a testes da própria Demerzel Labs, com número de WhatsApp não divulgado a clientes e mensagens só de pessoas da Demerzel Labs ou previamente informadas do teste e da transcrição.
     3. Guardar a declaração assinada e o relatório de validação na mesma pasta privada dos termos (seção 5, passo 6). No registro de ativação (passo 5), identificar a declaração e o relatório como evidência da empresa.

   A declaração não vale para empresa de cliente nem para conta de demonstração entregue a terceiro. A marca `INTERNA` sozinha não é evidência. A ciência do Aviso `2026-12-02-privacidade` pelos demais usuários não é condição para ligar.
3. **Ligar só se todas as empresas alcançadas** (passo 1) tiverem a evidência exigida pelo passo 2 para as versões 2026-12-02. Assistente desligado ou falta de direito ao atendimento com IA **não** dispensa a conferência.
4. **Se alguma estiver pendente, a chave fica desligada** para o ambiente inteiro. A empresa pendente continua com o atendimento anterior: o assistente responde só mensagens de texto e as mensagens de voz passam para a equipe, sem envio à OpenAI. Acesso, consulta e exportação continuam normais (passo 8).
5. **Registrar a ativação** na nota da tarefa no vault. Anotar data e hora, a lista de empresas `ATIVA` e a evidência de cada uma, as empresas fora da lista e o motivo (status `SUSPENSA`/`DESATIVADA` ou modo `PILOTO`), e o resultado da conferência pré-publicação. Para cada evidência, anotar o termo assinado e a data de vigência, o aceite do cadastro e sua data, ou o código da conta interna, a data da conferência da marca `INTERNA` e as referências à declaração assinada e ao relatório de validação guardados na pasta privada.
6. **Depois de ligada:**
   - **mudança de plano**, concessão, assistente ligado ou número conectado por uma empresa já conferida dispensam nova conferência enquanto a evidência do passo 2 continuar válida;
   - **empresa nova pelo cadastro público** não exige nova conferência: o cadastro grava o aceite das versões vigentes (2026-12-02 ou posteriores; hoje, 2026-12-10);
   - **exigem a conferência do passo 2 antes**, porque passam pelo operador: reativar empresa suspensa, passar para o modo `MULTI` ou trocar a empresa piloto, e provisionar empresa pelo painel do desenvolvedor. Com a chave ligada, o provisionamento de empresa cliente exige o termo de aceite assinado. Para conta interna de teste, cumprir todas as condições do passo 2 antes de ela ser alcançada;
   - a evidência de conta interna perde a validade se a conta for cedida a cliente, usada em atendimento real ou perder a marca `INTERNA`. Se a conta já estiver alcançada ou vier a ser alcançada, desligar a chave para o ambiente inteiro até haver aceite vigente do contratante;
   - se uma empresa alcançada não tiver nenhuma das evidências aplicáveis do passo 2, desligar a chave para o ambiente inteiro até cumprir o passo 2.

### 10.1 Modelo da declaração de conta interna de teste da Demerzel Labs

> **DECLARAÇÃO DE CONTA INTERNA DE TESTE DA DEMERZEL LABS**
>
> A Demerzel Labs Ltda., por seu representante legal [nome e cargo], declara que a empresa de código [código da empresa] no iA.Fest é conta própria para testes, sem cliente, contratante ou terceiro titular da conta. Os dados de contratante cadastrados são fictícios. A Demerzel Labs é a única responsável (controladora) pelo tratamento dos dados da conta.
>
> Esta declaração refere-se aos documentos vigentes abaixo, identificados pela versão e pelo SHA-256 do texto canônico.
>
> | Documento | Versão | SHA-256 |
> |---|---|---|
> | Termos de uso | [versão vigente] | [SHA-256 completo dos Termos] |
> | Acordo de Tratamento de Dados (DPA) | [versão vigente] | [SHA-256 completo do DPA] |
> | Aviso de privacidade | [versão vigente] | [SHA-256 completo do Aviso] |
>
> A conta é usada exclusivamente para testes da própria Demerzel Labs. O número de WhatsApp da conta não é divulgado a clientes. As mensagens de teste são enviadas apenas por pessoas da Demerzel Labs ou por pessoas previamente informadas do teste e da transcrição de voz.
>
> [Local], [data].
>
> [Assinatura eletrônica do representante legal da Demerzel Labs, via gov.br ou ICP-Brasil]

## 11. Ativação da importação de contratos por IA (AI_CONTRACT_IMPORT_ENABLED)

A importação é ligada no ambiente por `INTELIGENCIA_ENABLED=true` e `AI_CONTRACT_IMPORT_ENABLED=true`. A diferença para a transcrição (seção 10): o operador escolhe as empresas pela `AI_TENANT_ALLOWLIST` (`grupoAtivoParaEmpresa` em `lib/inteligencia/flags.ts`). **Vazia ou ausente, a lista libera todas as empresas.** Com a lista definida e válida, só as empresas listadas têm a importação. Lista com qualquer entrada inválida (os ids vão separados por vírgula) bloqueia **todas** as empresas, e a mesma lista vale também para os grupos de leitura e de ações administrativas da IA: conferir a lista depois de gravar a variável. A própria empresa não entra na lista sozinha: mudar a lista é mudar variável do ambiente, papel do operador.

Antes de ligar em **production** (Felipe; nenhum agente liga a chave):

1. **Pré-requisitos do ambiente:**
   - textos 2026-12-10 no ar em production, com o SHA-256 conferido no manifesto do commit no ar (seção 4);
   - migrations 157 e 158 **registradas** no banco de production (conferir no registro de migrations, não pelo arquivo na branch); sem a 158, a leitura revisada da importação concluída não é eliminada em 30 dias, como os textos prometem;
   - `IMPORTACAO_RETENCAO_EMBUTIDA=on` (rotina de eliminação dos 30 dias);
   - conferência pré-publicação (`node --experimental-strip-types scripts/conferir-publicacao-textos-legais.mjs` no shell do serviço de production) sem falhas, inclusive os itens `documento-externo-destino` (com `AI_DOCUMENT_EXTERNAL_PROVIDER_ALLOWED=true`, só a OpenAI na origem oficial `https://api.openai.com`), `importacao-eliminacao` (eliminação ligada) e `importacao-integracao`. A conferência lê só o ambiente: a 157, a 158 e as evidências do passo 3 são conferidas à mão.
   - **envio externo de documentos:** `AI_DOCUMENT_EXTERNAL_PROVIDER_ALLOWED=true` libera, para **todas** as empresas e fora da `AI_TENANT_ALLOWLIST`, a leitura do modelo de contrato e a da tabela de preços (o mesmo caminho da importação). Por isso essa variável só fica `true` em production com a evidência 2026-12-10 de **toda** empresa `ATIVA` (seção 10, passo 2, com as versões 2026-12-10). Conferir o valor no painel do Render antes de começar; se já estiver `true`, desligar antes de publicar as 2026-12-10 e só religar com o reaceite de toda empresa `ATIVA`, salvo decisão expressa de Felipe registrada na nota da tarefa, com prazo para concluir o reaceite.
2. **Definir a `AI_TENANT_ALLOWLIST`** com os ids das empresas que vão receber a importação. Recomendado: nunca ligar com a lista vazia em production, porque ela alcançaria toda empresa do ambiente, inclusive as criadas depois.
3. **Conferir a evidência de cada empresa da lista para as versões 2026-12-10**, como no passo 2 da seção 10, trocando as versões:
   - termo de aceite das versões `2026-12-10-termos` e `2026-12-10-dpa` assinado pelas duas partes e já em vigor (variante 9.4 para quem tinha as 2026-12-02);
   - cadastro público feito depois da publicação das 2026-12-10, com aceite `NOVA_EMPRESA` de `TERMOS_USO` `2026-12-10-termos` e o hash do manifesto. Aceite das versões 2026-12-02 ou anteriores **não** vale: o DPA delas não tem a leitura de contratos;
   - conta interna de teste da Demerzel Labs: as condições da seção 10 (marca `INTERNA` e declaração da seção 10.1 com as versões e SHA-256 2026-12-10). Os contratos usados nela devem ser fictícios ou da própria Demerzel Labs.
   A ciência do Aviso pelos demais usuários não é condição para ligar.
4. **Ligar só com todas as empresas da lista conferidas.** Empresa pendente fica fora da lista; as demais seguem sem a importação, com acesso, consulta e exportação normais.
5. **Registrar a ativação** na nota da tarefa no vault: data e hora, a lista (por código da empresa, sem dados pessoais), a evidência de cada empresa, o registro da 157 e da 158 e o resultado da conferência pré-publicação.
6. **Depois de ligada:** acrescentar empresa à lista exige antes o passo 3 para ela. Se a evidência de uma empresa da lista deixar de valer (conta interna cedida a cliente, por exemplo), tirar a empresa da lista. Esvaziar a lista libera todas: só com todas as empresas `ATIVA` conferidas.
