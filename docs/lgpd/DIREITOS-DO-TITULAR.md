# Direitos do titular: canal, prazos, execução, registro e modelos

**Estado (21/10/2026): procedimento LOCAL, documental, executável manualmente por Felipe.** Atende o item 5 de `PLANO-PROCEDIMENTOS.md` (gate: "procedimento executável de direitos"). Não há ferramenta nova de produto: o procedimento usa as telas e rotas que já existem, citadas com `arquivo:linha` da base staging `2139966`. Prazos e enquadramentos jurídicos seguem o parecer da Astra de 21/10/2026 e devem ser confirmados por ela.

Índice: [INDICE.md](INDICE.md).

## 1. Canal e responsável

| Item | Valor |
|---|---|
| Canal único | **contato@demerzellabs.com.br** (e-mail) |
| Encarregado | **Felipe Menegaz** (decisão de Felipe em 21/10/2026, L11) |
| Quem lê a caixa | Só Felipe. Se outra pessoa passar a ler, regularizar esse acesso por contrato antes (ajuste 1 do parecer) |
| Outros canais | Pedido que chegar por WhatsApp, telefone, rede social ou pelo próprio buffet também é pedido. Registrar igual (seção 7) e responder pelo e-mail ou pelo canal de origem já verificado |

**Ninguém precisa usar palavras técnicas.** "Quero saber o que vocês têm sobre mim", "apaguem meu número" e "não quero mais mensagens" são pedidos de direitos.

## 2. Quem decide: Kidmais ou buffet

Antes de agir, classificar o dado. O papel decorre da atuação real (parecer, L4).

| Dados | Papel | O que fazer |
|---|---|---|
| Conta de usuário da plataforma (nome, e-mail, cargo, papel), sessões e registros de acesso, aceites dos documentos, cadastro público, assinatura e cobrança da empresa, interessadas do site de venda (`plataforma_interessadas`, 063 `:136`), e-mails de suporte | **Kidmais controladora** | Atender diretamente (seção 6) |
| Dados que o buffet insere ou recebe pelo sistema: clientes, responsáveis, aniversariantes (crianças), festas, observações (inclusive saúde), contratos, pagamentos, convites, conversas do WhatsApp, contatos e sites de Marketing | **Buffet controlador; Kidmais operadora** | **Encaminhar ao buffet** sem demora injustificada (DPA, "Direitos dos titulares e assistência"; meta interna: até 2 dias úteis). Ajudar o buffet a cumprir. Só agir direto com instrução documentada do buffet |

**Situação em 21/10/2026:**
- A única empresa em produção é a própria Kidmais (buffet KidMais Festas). Na prática, Felipe recebe o pedido como operador e decide como controlador do buffet. Mesmo assim, registrar **em qual papel** cada decisão foi tomada.
- Quando o novo CNPJ assumir a plataforma, plataforma e buffet passam a ser pessoas jurídicas diferentes. O encaminhamento ao buffet vira obrigatório também na forma (modelo M3).

## 3. Prazos

O prazo conta da data de recebimento do pedido.

| Etapa | Prazo | Base |
|---|---|---|
| Confirmar recebimento e informar o protocolo | 1 dia útil (meta interna) | boa prática |
| Encaminhar ao buffet, quando ele for o controlador | até 2 dias úteis (meta interna) | DPA: "sem demora injustificada" |
| **Confirmação de existência ou acesso em formato simplificado** | **imediato**: na primeira resposta depois da identificação | LGPD, art. 19, I |
| **Declaração clara e completa** (origem, inexistência de registro, critérios, finalidade) | **até 15 dias** do requerimento | LGPD, art. 19, II |
| Demais direitos (correção, anonimização, bloqueio, eliminação, portabilidade, informação sobre compartilhamento, revogação, oposição) | informado ao titular na primeira resposta; meta interna de **15 dias** | LGPD, art. 18, §§ 3º a 5º. Não aplicar o art. 19 indistintamente (ajuste 9 do parecer) |
| Impossibilidade de atender (não somos agentes, ou há motivo legal) | resposta com os motivos, no mesmo prazo | LGPD, art. 18, § 4º |

Se faltar identificação, pedir logo (modelo M2) e anotar a data. Não deixar o pedido parado sem resposta.

## 4. Identificação do titular (proporcional)

Objetivo: não entregar dado de uma pessoa a outra, sem burocracia desnecessária. **Não exigir cópia de documento como regra.**

| Situação | Como confirmar |
|---|---|
| Usuário da plataforma escrevendo do e-mail da própria conta | Basta o e-mail coincidir com o da conta. Responder só para esse e-mail |
| Cliente do buffet | Dois dados que já constam no cadastro, sem enviá-los de volta (ex.: data da festa e nome do aniversariante; ou os 4 últimos dígitos do telefone). Também vale a mensagem do próprio WhatsApp cadastrado |
| Responsável por criança | Conferir que é o responsável cadastrado pelo buffet para aquela festa |
| Procurador ou advogado | Procuração ou poderes comprovados |
| Não foi possível confirmar | Não entregar dados. Responder com o modelo M9, explicando o que falta |

Nas respostas, mascarar o CPF (`***.456.789-**`) e nunca enviar dados a um endereço diferente do cadastrado sem verificação.

## 5. Fluxo (todo pedido)

1. **Receber** e abrir protocolo `LGPD-AAAAMMDD-NN` na planilha (seção 7), com data e hora do recebimento.
2. **Confirmar o recebimento** (modelo M1), informando o protocolo e o prazo.
3. **Classificar:**
   - tipo de direito;
   - dados e ambiente envolvidos;
   - papel da Kidmais (seção 2);
   - empresa (buffet) envolvida.
4. **Identificar o titular** (seção 4).
5. **Se o buffet for controlador:** encaminhar a ele (modelo M3), avisar o titular (M3b) e acompanhar. Prestar ao buffet a ajuda técnica da seção 6.
6. **Se a Kidmais for controladora:** executar (seção 6) e responder (modelos M4–M8).
7. **Registrar** a medida tomada, a data da resposta e, se houve eliminação, o que foi apagado. A reaplicação após restauração de backup depende disso: [BACKUPS-E-COPIAS.md](BACKUPS-E-COPIAS.md), seção 6.
8. Toda segunda-feira, conferir na planilha os pedidos abertos e os prazos.

## 6. Como executar cada direito com as ferramentas de hoje

**Cuidado geral:** as exportações em CSV trazem **todos** os clientes da empresa. Nunca enviar o arquivo inteiro a um titular: filtrar só as linhas dele, conferir e só então enviar.

### 6.1 Confirmação de existência e acesso

| Dado | Ferramenta | Referência |
|---|---|---|
| Cliente do buffet (cadastro, contatos, endereço, situação) | Tela do cliente `/clientes/[id]`; busca em `/clientes` (inclui inativos com o filtro) | `app/clientes/[id]/page.tsx`; `app/api/admin/clientes/route.ts:25` |
| Cliente em CSV (para montar a resposta) | Assinatura → "Clientes (CSV)" (só a Gestão; auditado sem conteúdo) | `components/admin/Assinatura.tsx:84`; `app/api/admin/exportacao/route.ts:15-28`; `lib/assinatura/exportacao.ts:14,23-29,37-41` |
| Valores a receber | Assinatura → "Contas a receber (CSV)" | `Assinatura.tsx:85`; `exportacao.ts:31-35` |
| Contrato | PDF do contrato, um por vez | `app/api/admin/contratos/pdf/route.ts:19` |
| Festa, aniversariante, convites | Telas da festa e do convite (sem exportação própria) | — |
| Conversa do WhatsApp | Atendimento → Privacidade: busca exata pelo número completo; o conteúdo é lido na tela do atendimento | `app/admin/atendimento/privacidade/page.tsx`; `app/api/admin/atendimento/privacidade/route.ts:34-37`; `lib/whatsapp/atendimento/privacidade.ts:401` |
| Marketing (descadastro e autorizações por número) | Ficha do cliente no Marketing | `lib/marketing/automacoes/preferencias.ts:60-78` |
| Autorização de IA do convite | Editor do convite (resumo da autorização) | `lib/convites/consentimento.ts:58` |
| Conta da plataforma, aceites, sessões, cobrança (Kidmais controladora) | **Sem tela.** Consulta somente leitura ao banco por Felipe, com registro. Tabelas: `usuarios_administrativos` (nunca `senha_hash`), `memberships`, `aceites_documentos_legais` (069 `:83-98`), `sessoes_administrativas` (só datas, IP e navegador; nunca `token_hash`/`csrf_hash`; 013 `:21-30`), `auditoria` por `usuario_id` (003 `:44`), `empresas`/`empresa_assinaturas`, `cadastros_publicos` (069 `:34`), `plataforma_interessadas` | Política: `docs/OPERACAO_AGENTES.md` (acesso a banco de produção só com autorização explícita) |

Para a **declaração completa** (art. 19, II), juntar: os dados encontrados; a origem (quem cadastrou e quando); a finalidade; os prestadores que recebem cada tipo de dado (relação do Aviso de Privacidade); e os prazos de guarda (tabela de retenção aprovada).

### 6.2 Correção

- Cliente: `/clientes/[id]/editar` (`app/api/admin/clientes/[id]/route.ts:33`, PATCH auditado).
- Usuário: tela de perfil `/admin/perfil`.
- Dados da empresa: painel do desenvolvedor (`lib/desenvolvedor/empresas.ts:361`).

### 6.3 Eliminação, anonimização e bloqueio

| Dado | O que existe hoje | Limite |
|---|---|---|
| Conversa do WhatsApp | **Exclusão física a pedido**, motivo `PEDIDO_DO_TITULAR`, com senha recente e confirmação "EXCLUIR" | `privacidade.ts:142` (entrada), `:67-131` (transação); rota `route.ts:19,46`. Sai o conteúdo (mensagens, mídias, nome de perfil, memória). Fica o registro sem conteúdo (`whatsapp_atendimento_privacidade`) e, se pedido, o "não contatar" (082 `:160-171`). Tarefa em envio adia (`EM_PROCESSAMENTO`): tentar de novo |
| Arquivo enviado pelo WhatsApp | Revogar link ou trocar link | `privacidade.ts:316,338`. Cópias que o titular ou o provedor já receberam não são alcançadas |
| Cliente do buffet | **Só inativação** (lixeira) | `lib/clientes/services/lixeira.ts:20-36`; a tela avisa que nada é apagado (`components/clientes/LixeiraPage.tsx:10,12`). Várias tabelas recusam DELETE. **Eliminação ou anonimização completa não existe**: registrar o pedido, inativar, retirar pelo formulário de edição os campos opcionais desnecessários (ex.: observações) e informar ao titular o que fica guardado e por quê (contrato e obrigação fiscal), com o prazo da tabela de retenção |
| Dados de saúde em observações | Edição manual do campo de observação | Não há campo estruturado nem rotina de 30 dias (item 4 do plano) |
| Autorização de IA do convite | Revogar no editor (vale para usos futuros) | `lib/convites/service.ts:191-195`; `consentimento.ts:106-110` |
| Conta de usuário | Desativar o acesso pelo perfil da equipe ou pelo painel | Não há exclusão de conta. Registros de acesso e auditoria seguem a tabela de retenção (6 e 12 meses) |
| Backups | Não se edita backup | O dado sai no ciclo de 90 dias e a exclusão é reaplicada se houver restauração ([BACKUPS-E-COPIAS.md](BACKUPS-E-COPIAS.md)) |

### 6.4 Portabilidade

CSV de clientes e de contas a receber, filtrado para o titular (6.1). Não há formato próprio por titular. A ANPD ainda não regulamentou a portabilidade.

### 6.5 Informação sobre compartilhamento

Enviar a relação de prestadores do Aviso de Privacidade vigente, com a versão, e dizer quais se aplicam ao caso. Exemplos: WhatsApp (Meta/Gupshup) para conversas; OpenAI para IA no atendimento e nos convites; Resend para e-mails; Asaas para cobrança da empresa.

### 6.6 Revogação de consentimento e oposição

| Pedido | Como |
|---|---|
| "Não quero mais mensagens" (WhatsApp) | A palavra PARAR já é reconhecida pelo atendimento (`lib/whatsapp/atendimento/opt-out.ts:235`) e grava "não contatar" (082 `:160-171`). Conferir na tela de Privacidade |
| Marketing | Descadastrar o cliente: revoga as autorizações por número (`preferencias.ts:144`; 086 `:180-192`) |
| Convite com IA e foto | Revogar no editor (6.3) |
| Atendimento automático (Wall-e) | Pedir atendimento humano: a conversa vai para a equipe e não volta sozinha ao bot (`docs/PRIVACIDADE_ATENDIMENTO_D1_D4.md:62`) |

### 6.7 Revisão de decisão automatizada (art. 20)

O sistema não toma decisões com efeito jurídico só por meio automatizado. Se o titular contestar uma resposta automática, passar a conversa para a equipe (6.6) e responder com a explicação.

## 7. Registro de pedidos

| Onde | O quê |
|---|---|
| **Planilha privada** fora do Git e fora do vault. Sugestão: `D:/Felipe/registros-lgpd-kidmais/pedidos-titulares.xlsx`, em disco com BitLocker e sem sincronizar com nuvem sem necessidade | Todos os campos abaixo |
| **Vault** (nota `Registro de pedidos de titulares LGPD`) | Só protocolo, tipo, papel, datas, situação e medida, **sem nome nem contato** |

Campos da planilha:
- protocolo;
- recebido em (data e hora);
- canal;
- nome do titular;
- contato usado;
- tipo de direito;
- dados e ambiente;
- empresa (buffet);
- papel da Kidmais;
- identidade confirmada em / como;
- encaminhado ao buffet em;
- prazo;
- respondido em;
- medida tomada (o que foi entregue, corrigido, excluído, com ids técnicos quando houver, ex.: `conversa_id`);
- modelo usado;
- observações.

**Guarda da planilha:** enquanto for necessária para provar o atendimento. Proposta: 5 anos do encerramento do pedido. **Confirmar com a Astra.** A tabela aprovada não traz esse prazo.

## 8. Modelos de resposta

Trocar os campos entre colchetes. Assinar sempre como "Felipe Menegaz, encarregado pelo tratamento de dados pessoais do Kidmais Manager".

**M1 — Recebimento**
> Olá, [nome]. Recebemos seu pedido em [data] e registramos o protocolo [LGPD-…]. Vamos responder em até [prazo]. Se precisarmos confirmar sua identidade, pediremos apenas o necessário. Canal: contato@demerzellabs.com.br.

**M2 — Confirmação de identidade**
> Para proteger seus dados, precisamos confirmar que o pedido é seu. Responda, por favor, com [dois dados já cadastrados, ex.: a data da festa e o nome do aniversariante]. Não envie cópia de documento. O protocolo [LGPD-…] continua aberto.

**M3 — Encaminhamento ao buffet (para a empresa cliente)**
> Assunto: Pedido de titular de dados — protocolo [LGPD-…]
> Recebemos em [data] um pedido de [tipo de direito] de [nome do titular] sobre dados que a [empresa] mantém no Kidmais Manager. Como controladora desses dados, cabe à [empresa] decidir e responder ao titular. Encaminhamos o pedido como recebido e ficamos à disposição para executar no sistema o que for decidido, por exemplo [exportar, excluir a conversa do WhatsApp, corrigir o cadastro]. Pedimos que nos informe a decisão para registrarmos.

**M3b — Aviso ao titular sobre o encaminhamento**
> Seus dados foram cadastrados pela [empresa], que é a responsável por eles. Encaminhamos seu pedido a ela em [data] e vamos acompanhar a resposta. Contato da empresa: [contato do buffet].

**M4 — Confirmação de existência / acesso simplificado**
> Confirmamos que [há / não há] dados seus no Kidmais Manager em nome de [Kidmais ou empresa]. Em resumo: [categorias, ex.: nome, e-mail, histórico de acesso]. Se quiser a declaração completa, com origem, finalidade e compartilhamento, ela será enviada em até 15 dias de [data do pedido].

**M5 — Declaração completa**
> Seguem, em anexo e somente para você, os dados encontrados em [data]: [lista ou arquivo filtrado]. Origem: [quem cadastrou e quando]. Finalidade: [finalidade]. Compartilhamento: [prestadores aplicáveis, conforme o Aviso de Privacidade versão …]. Guarda: [prazo da tabela de retenção]. Você pode pedir correção, eliminação ou oposição pelo mesmo canal.

**M6 — Correção concluída**
> Corrigimos em [data] os dados [campos]. A alteração ficou registrada no histórico do cadastro.

**M7 — Eliminação concluída (com o que fica, se houver)**
> Excluímos em [data] [o que foi excluído, ex.: a conversa do WhatsApp e suas mídias]. Por [motivo legal, ex.: obrigação fiscal / defesa em contrato], mantemos [o que fica] até [prazo]. [Mantemos também o registro de "não contatar" para respeitar sua oposição, sem a conversa.] Cópias de segurança são eliminadas em até 90 dias e, se houver restauração, a exclusão é refeita.

**M8 — Oposição / revogação concluída**
> Registramos em [data] que você não quer [receber mensagens / uso de IA no convite]. Isso vale a partir de agora. Tratamentos já realizados com base na autorização anterior não são desfeitos.

**M9 — Impossibilidade ou recusa**
> Não conseguimos atender seu pedido [protocolo] porque [não encontramos dados / não foi possível confirmar sua identidade / a Kidmais não é responsável por esses dados e os encaminhou a … / a lei exige que mantenhamos … até …]. Você pode responder com [o que falta] ou, se discordar, apresentar petição à Autoridade Nacional de Proteção de Dados (ANPD).

## 9. O que ainda é manual e o que precisa de ferramenta

| Item | Hoje | Ferramenta futura (plano, item 5) |
|---|---|---|
| Protocolo e prazos | Planilha + conferência semanal | Tabela `pedidos_titulares` com protocolo e alertas (migration futura) |
| Busca de todos os dados de um titular | Manual, tela por tela | Relatório por e-mail, telefone ou CPF dentro da empresa |
| Exportação para o titular | CSV da empresa filtrado à mão | Exportação por titular e exportação completa verificável (item 1) |
| Eliminação ou anonimização de cliente | Inexistente (só inativação) | Anonimização preservando a integridade financeira e contratual |
| Dados de conta da plataforma | Consulta SQL somente leitura | Tela "meus dados" para o usuário |
| Dados de saúde | Edição manual | Campo estruturado e rotina de 30 dias (item 4) |
