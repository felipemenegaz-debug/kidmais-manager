# Reaceite da empresa existente por documento eletrônico

**Estado (21/10/2026): procedimento e modelos LOCAIS, ainda não executáveis.** Atende o item 8 de `PLANO-PROCEDIMENTOS.md` e o ponto urgente 5 do parecer da Astra. Só pode ser executado quando houver o **novo CNPJ** e os **textos finais** (Termos, Acordo de Tratamento de Dados e Aviso de Privacidade **sem** `minuta`) publicados em produção. Nada foi gravado em banco nem enviado.

Índice: [INDICE.md](INDICE.md).

## 1. O que é e o que não é

- **É:** um novo aceite, pela empresa que já usa o sistema em produção, dos **Termos de uso finais** e do **Acordo de Tratamento de Dados (DPA)** finais, assinado por quem tem poderes para representá-la. Junto vai a **comunicação destacada do Aviso de Privacidade**, com registro de ciência.
- **Com uma só empresa**, a Astra admite fazer isso por documento eletrônico que identifique versões e hashes, sem construir antes um fluxo no produto.
- **Não é:**
  - regravar o aceite antigo;
  - inserir linha manual em `aceites_documentos_legais`. A tabela é só de inserção (`database/migrations/20261007_069_cadastro_publico.sql:100`), só aceita `TERMOS_USO`/`PRIVACIDADE` (`:94`) e origem `CADASTRO`/`NOVA_EMPRESA` (`:96`);
  - consentimento geral: a ciência do Aviso não autoriza todos os tratamentos;
  - substituto dos consentimentos específicos. A autorização de IA e fotografia dos convites continua separada (migration 088);
  - condição de uso: **não bloquear a exportação, a consulta nem o uso** para forçar o aceite, nem aplicar regras novas retroativamente.

## 2. Partes e quem assina

| Parte | Quem | Prova de poderes |
|---|---|---|
| **Empresa cliente** (a única em produção: "Kidmais", o buffet KidMais Festas) | Representante legal da pessoa jurídica cadastrada como empresa. Hoje a razão social em uso nos textos é Mary Marra Menegaz – EPP, CNPJ 20.119.900/0001-60. **Conferir na ficha da empresa** no painel do desenvolvedor qual CNPJ está cadastrado | Titular da EPP (requerimento de empresário) ou administrador no contrato social; se for outra pessoa, procuração com poderes para contratar |
| **Plataforma** (fornecedora e operadora) | Representante legal do **novo CNPJ** (`[RAZÃO SOCIAL DO NOVO CNPJ]`, `[CNPJ]`) | Ato constitutivo do novo CNPJ |

Se a mesma pessoa ou a mesma família representar os dois lados, registrar isso no documento (conflito de interesses, ajuste 12 do parecer). O reaceite continua necessário: plataforma e buffet passam a ser pessoas jurídicas distintas.

Na plataforma, quem tem papel de Gestão (`REPRESENTANTE_AUTORIZADO`) **não** é automaticamente o representante legal. O documento precisa da pessoa com poderes.

## 3. Pré-condições (todas)

- [ ] Novo CNPJ emitido. Razão social, número e endereço preenchidos nos textos.
- [ ] Textos finais com `minuta: false`, sem marcadores `[…]` pendentes, revisados pela Astra.
- [ ] Textos finais mesclados e **no ar em produção**. O commit no ar foi conferido por leitura.
- [ ] Versões e SHA-256 completos calculados a partir do commit no ar (seção 4) e iguais à "impressão digital" exibida nas páginas públicas `/termos`, `/privacidade` e `/acordo-de-tratamento` (os 12 primeiros caracteres; `components/cadastro/DocumentoLegal.tsx:15`).
- [ ] Representante legal identificado e documento de poderes em mãos.
- [ ] Método de assinatura escolhido (seção 5, passo 4).

## 4. Como obter versões e hashes

O hash é o SHA-256 do **texto canônico**: título, versão e seções (`lib/cadastro/documentos-legais.ts:99-109`). É o mesmo valor que o cadastro grava em `aceites_documentos_legais.hash_conteudo` (`lib/cadastro/publico.ts:88-94`). No clone, no commit que está em produção (Git Bash):

```bash
git checkout --detach <commit-no-ar-em-producao>
node --experimental-strip-types --no-warnings -e "import('./lib/cadastro/documentos-legais.ts').then(m=>{for(const d of Object.keys(m.DOCUMENTOS))console.log(JSON.stringify(m.versaoVigente(d)))})"
```

Saída: uma linha por documento (`TERMOS_USO`, `PRIVACIDADE` e, quando existir, `DPA`) com `versao` e `hash` de 64 caracteres. Copiar exatamente para o documento.

Referência de 21/10/2026, **não final, só para conferir o comando** (base staging `2139966`):

| Documento | Versão | SHA-256 |
|---|---|---|
| Termos de uso | `2026-10-20-minuta` | `8568c1afe40d681e7b32de5b093c6e015cea791b482df188d7433fe9487dfb6b` |
| Aviso de Privacidade | `2026-10-21-minuta5a` | `fda552f33b3c5cdd3a211feab1a86e071f25b8676f8110123b70aac0ecc60514` |
| DPA | ainda não existe em staging; minuta local no clone `kidmais-manager-textos-legais-v2-20261021` | — |

Os Termos v2 incorporam o DPA por referência (versão e SHA-256 completo do DPA). O documento de reaceite cita os dois mesmo assim, para ficar autoexplicativo.

## 5. Passo a passo (Felipe)

1. **Preencher** o modelo da seção 8 com:
   - versões e hashes completos;
   - links públicos;
   - data;
   - dados das partes.
2. **Gerar o PDF** e calcular o SHA-256 dele (PowerShell: `Get-FileHash .\reaceite.pdf -Algorithm SHA256`). Anotar.
3. **Comunicar com destaque** (modelo da seção 9). Destinatários:
   - o representante legal;
   - **todos os usuários ativos** da empresa em produção, porque também são titulares dos dados da própria conta.

   Enviar de contato@demerzellabs.com.br, com o PDF anexado e os links. O assunto deve deixar claro que há documentos novos.
4. **Assinar eletronicamente:** representante da empresa e representante da plataforma. Opções:
   - assinatura eletrônica avançada **gov.br**, gratuita, para PDF;
   - certificado **ICP-Brasil**.

   Validar a assinatura no validador oficial do ITI e salvar o relatório. Confirmar com a Astra o método aceito; a indicação aqui é técnica.
5. **Registrar a ciência do Aviso:**
   - para o representante, o próprio documento assinado traz a declaração de ciência;
   - para os demais usuários, guardar a resposta "Li e estou ciente" (ou a confirmação de leitura) com data e hora.

   **A falta de resposta não bloqueia o acesso.** Registrar o envio e reenviar uma vez depois de 7 dias.
6. **Guardar:**
   - o PDF assinado e o relatório de validação, em pasta privada fora do Git e do vault (ex.: `D:/Felipe/registros-lgpd-kidmais/reaceite/`);
   - os e-mails de envio e de ciência, exportados em `.eml`.
7. **Registrar no vault** (sem dados pessoais além do cargo): data, versões e hashes dos três documentos, SHA-256 do PDF assinado, método de assinatura, cargo de quem assinou por cada parte, quantos usuários foram comunicados e quantos deram ciência.
8. **Se a empresa não assinar:**
   - o uso continua nas condições aceitas antes;
   - não bloquear exportação nem consulta;
   - registrar a recusa ou o silêncio e levar à Astra.

## 6. Registro (modelo para o vault)

| Campo | Valor |
|---|---|
| Identificador | `REACEITE-AAAAMMDD` |
| Empresa | Kidmais (id da empresa em produção) |
| Termos | versão · SHA-256 |
| DPA | versão · SHA-256 |
| Aviso (ciência) | versão · SHA-256 |
| Commit em produção | sha · deploy |
| PDF assinado | SHA-256 · local da guarda |
| Assinaturas | empresa: cargo, data, método · plataforma: cargo, data, método |
| Comunicação | enviada em · n.º de usuários · ciências recebidas em |
| Observações | conflito de interesses registrado? recusa? |

## 7. Depois: fluxo no produto (antes da segunda empresa ou da próxima versão relevante)

Fora desta entrega. Item 8.2 do plano:
- migration que amplia os CHECKs da 069 (`origem` com `REACEITE`; `documento` com `DPA`, se houver linha própria);
- aviso "Novos termos" no login da Gestão, gravando via `registrarAceites` (`lib/cadastro/publico.ts:88`), sem bloquear exportação nem consulta;
- registro de ciência do Aviso por usuário.

## 8. Modelo do documento de reaceite

> **TERMO DE ACEITE DOS TERMOS DE USO E DO ACORDO DE TRATAMENTO DE DADOS DO KIDMAIS MANAGER E DE CIÊNCIA DO AVISO DE PRIVACIDADE**
>
> **Fornecedora e operadora:** [RAZÃO SOCIAL DO NOVO CNPJ], CNPJ [CNPJ], com sede em [ENDEREÇO], neste ato representada por [NOME], [CARGO] ("Kidmais").
>
> **Empresa cliente:** [RAZÃO SOCIAL], CNPJ [CNPJ], com sede em [ENDEREÇO], neste ato representada por [NOME], [CARGO / titular / procurador conforme (documento)] ("Empresa"), usuária do Kidmais Manager em produção desde [data], identificada no sistema como "[nome da empresa no sistema]".
>
> **1. Documentos aceitos.** A Empresa declara ter lido e aceita, a partir da data da última assinatura, as versões abaixo, publicadas em [URL de produção] e identificadas pelo SHA-256 do texto canônico:
>
> | Documento | Versão | SHA-256 | Endereço |
> |---|---|---|---|
> | Termos de uso | [versão] | [64 caracteres] | [URL]/termos |
> | Acordo de Tratamento de Dados (integra os Termos) | [versão] | [64 caracteres] | [URL]/acordo-de-tratamento |
>
> **2. Substituição.** Estes documentos substituem, para o futuro, os aceitos anteriormente no cadastro. O aceite anterior permanece registrado como foi feito e não é alterado. As novas condições não se aplicam retroativamente a período já pago nem a tratamentos já concluídos.
>
> **3. Papéis.** Para os dados pessoais que a Empresa insere no Kidmais Manager, a Empresa é controladora e a Kidmais é operadora, nos termos do Acordo de Tratamento de Dados. Para dados de conta, assinatura, cobrança e segurança da plataforma, a Kidmais é controladora.
>
> **4. Ciência do Aviso de Privacidade.** O representante declara ter recebido e lido o Aviso de Privacidade versão [versão], SHA-256 [64 caracteres], em [URL]/privacidade. A ciência não constitui consentimento para tratamentos específicos. Consentimentos específicos, como a autorização do responsável para convites com inteligência artificial e fotografia, são obtidos separadamente.
>
> **5. Exportação e acesso.** Este aceite não condiciona o acesso aos dados nem a exportação, que permanecem disponíveis nos termos dos documentos.
>
> **6. Conflito de interesses (quando aplicável).** As partes registram que [descrever a relação entre os representantes ou sócios]. A Kidmais não utiliza dados da Empresa para prospecção própria, comparação comercial identificável ou acesso por pessoal sem necessidade de suporte.
>
> **7. Forma.** As partes reconhecem a validade da assinatura eletrônica deste documento ([gov.br / ICP-Brasil]).
>
> [Local], [data].
>
> ________________________ Empresa — [nome, cargo]
>
> ________________________ Kidmais — [nome, cargo]

## 9. Modelo da comunicação destacada

> **Assunto:** IMPORTANTE: novos Termos de uso, Acordo de Tratamento de Dados e Aviso de Privacidade do Kidmais Manager
>
> Olá, [nome].
>
> A partir de [data], o Kidmais Manager passa a ser fornecido por [RAZÃO SOCIAL DO NOVO CNPJ], CNPJ [CNPJ], e os documentos abaixo foram atualizados:
>
> - **Termos de uso**, versão [versão] — [link]
> - **Acordo de Tratamento de Dados**, versão [versão] — [link]
> - **Aviso de Privacidade**, versão [versão] — [link]
>
> **O que muda, em resumo:** [3 a 5 pontos: responsável, devolução, guarda após a suspensão, prestadores, direitos e incidentes].
>
> **O que você precisa fazer:**
> - **Representante legal:** assinar o termo de aceite anexo.
> - **Demais usuários:** responder a este e-mail com "Li e estou ciente do Aviso de Privacidade versão [versão]".
>
> Seu acesso, seus dados e a exportação continuam disponíveis normalmente, com ou sem resposta.
>
> Dúvidas e pedidos sobre seus dados: contato@demerzellabs.com.br (encarregado: Felipe Menegaz).
