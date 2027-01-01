# Promoção única staging → production (roteiro de 12/11/2026)

> Gerado por `node scripts/promocao-production-ordem.cjs --roteiro`. Não editar à mão: mudar os dados em `scripts/promocao-production-ordem.cjs` e gerar de novo (o teste confere).

**Isto é um roteiro, não uma autorização.** Nada aqui foi executado em production nem em staging. Cada passo continua exigindo, na hora: a autorização específica de Felipe, o backup restaurável registrado (dump conferido + PITR; export funcional não substitui) e os pré-requisitos do plano do próprio aplicador (`node <aplicador>`, sem argumentos, imprime o plano sem conectar).

## Regras da cadeia

- Onde: Web Shell do web de production (`srv-dak77m2d0e5s73b8rkkg`), com a árvore implantada trazendo os aplicadores, os núcleos e os SQL. Os blocos de Shell conferem o sha256 de cada arquivo implantado antes de rodar.
- Cada passo tem três fases, nesta ordem: **CONFERIR** (só leitura) → **APLICAR** (uma vez; marcador exclusivo no disco persistente) → **CONFERIR** de novo.
- **Qualquer código de saída diferente de 0 para a cadeia.** Não repetir o passo, não seguir para o próximo: copiar a saída e o marcador e decidir com Felipe. `proximoPasso()` deste script devolve PARAR nesses casos.
- A 098 é histórica e **nunca** entra (a 102 e a 108 recusam se ela existir). A 099 e a 105 já estão em production.
- As PELO_REGISTRO (129, 130, 131, 132, 133, 134, 135, 136, 138, 139, 140, 143, 144, 145, 147, 149, 150, 148, 151, 152, 153, 146, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 167, 168, 169, 166, 170, 172, 171, 173, 177, 176, 178, 180, 175, 181, 182, 183, 185, 186, 187, 188, 189, 190) ficam **fora desta cadeia**: bootstrap da 129 e cada uma das outras só por `scripts/registro-migrations-banco.cjs`, com o registro de tentativas no banco no lugar do marcador em disco; o genérico recusa aplicá-las (ID_PELO_REGISTRO).
- **SEM_APLICADOR** (nenhuma): enquanto houver migration sem aplicador de production, a cadeia **não termina CONCLUIDA**. Depois do último passo, `proximoPasso()` devolve PARAR MIGRATION_SEM_APLICADOR com a lista, e a promoção fica incompleta até Felipe decidir.
- O aplicador da 092–094 de production tem dois escopos: 092-093 e 094. O 094 exige antes o deploy do código novo.
- Os adaptadores de `scripts/migration-102-103-production.cjs`, `scripts/migration-104-106-production.cjs`, `scripts/migration-107-108-production.cjs`, `scripts/migration-109-production.cjs` são do outro lote desta promoção: os comandos deles abaixo usam as flags do núcleo e precisam ser conferidos contra o adaptador entregue.

## Colagem interrompida de um bloco de Shell

Os blocos de Shell de production desligam a colagem com colchetes (bracketed paste) do readline na primeira linha, guardam o valor anterior na variável `__kmbp` e o restauram na última. Se o bloco for colado pela metade (prompt `>`) e cancelado com Ctrl-C, essa última linha não roda: a colagem com colchetes fica desligada e `__kmbp` fica na sessão. O aplicador não rodou. Antes de colar de novo o MESMO bloco, inteiro, restaurar e limpar com:

```bash
[ -z "$__kmbp" ] || bind "set enable-bracketed-paste $__kmbp" 2>/dev/null; unset __kmbp
```

É o mesmo comando do fim dos blocos. Com `__kmbp` vazia (cancelado antes da primeira linha, ou bloco que não guarda o valor) ele não muda nada; para religar à mão: `bind 'set enable-bracketed-paste on'`. Na dúvida, fechar o Shell e abrir outro tem o mesmo efeito. Se a colagem chegou a imprimir alguma saída do aplicador, tratar como passo executado: ler a saída e rodar o CONFERIR do passo antes de qualquer decisão.

## O que cada resultado significa

| Código | Significado | O que fazer |
|---|---|---|
| 0 | PLANO, PRONTA_PARA_APLICAR, APLICADA_POSTCHECK_PASS ou JA_APLICADA (conferência PASS) | seguir para a próxima fase |
| 1 | recusa do aplicador ANTES de conectar (alvo, disco, backup, argumentos, marcador de tentativa anterior, chave ligada na 117) | parar; nada foi enviado ao banco |
| 2 | FALHA registrada no marcador | parar; ler `commit`/`commits` na saída e rodar o CONFERIR do passo antes de qualquer decisão |
| 3 | conferência RECUSARIA | parar; ler o motivo; nada foi escrito |
| 4 | recusa do bloco de Shell (arquivo divergente, backup não informado, destino) | parar; o aplicador não rodou |
| outro ou sem a linha `CODIGO_SAIDA_BLOCO` | linha perdida, sinal ou colagem incompleta | parar e ler |

Situação do COMMIT numa FALHA: `NAO_COMMITADA` (o COMMIT nunca foi enviado: nada aplicado), `CONFIRMADO` (aplicado; a falha veio depois), `DESFEITA_PELO_SERVIDOR` (o servidor recusou o COMMIT: nada aplicado) e `INDETERMINADO` (sem resposta do COMMIT: só o CONFERIR diz se aplicou). Em todos os casos o marcador impede a repetição; retomar exige decisão de Felipe e o marcador anterior renomeado, nunca apagado.

## Regra de volta

- **Antes da 094** (passos 089, 090, 091, 092-093): voltar ao deploy anterior basta.
- **Da 094 em diante**: restaurar o backup registrado ou corrigir para a frente. O down de cada migration (`database/rollback/`) nunca é executado pelos aplicadores e só vale com autorização própria e nas condições do próprio arquivo.

## Fora da cadeia

| Migration | Situação | Motivo |
|---|---|---|
| 098 | EXCLUIDA | salões combinados HISTÓRICA: nunca entra na cadeia; a 102 e a 108 recusam se ela existir (a 108 é a 098 rebaseada) |
| 099 | JA_APLICADA | convites avulsos: já está em production |
| 105 | JA_APLICADA | canal MCP por assinatura: já está em production; fica fora do aplicador da 104–106 |
| 129 | PELO_REGISTRO | registro de tentativas no banco: bootstrap único por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-129-bootstrap-autorizado --backup "<registro-do-backup>" |
| 130 | PELO_REGISTRO | pré-reserva manual; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-130-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 131 | PELO_REGISTRO | agenda da pré-reserva; exige a 130; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-131-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 132 | PELO_REGISTRO | Wall-e fatia 1a: vínculo do contato do funil com a conversa e pendência da captura (o código só captura com ela); exige 082, 085 e, no registro, a 131; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-132-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 133 | PELO_REGISTRO | ocupações da agenda por empresa (função nova; o código funciona sem ela); exige a 131; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-133-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 134 | PELO_REGISTRO | marca Cliente/Interna da contratante (tabela nova; o código funciona sem ela); exige a 133; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-134-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 135 | PELO_REGISTRO | consumo mensal do Wall-e pela Meta (tabela nova + carga do mês sob LOCK); exige a 060; PORTÃO DE DEPLOY: código novo LIVE no web e no worker, nenhum gravador antigo vivo (procedimento do vault; sem a declaração a 135 recusa); exige a 134 no registro; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-135-autorizado --backup "<registro-do-backup>" --portao-135 "<registro da conferência do deploy>" (o registro faz o SET LOCAL kidmais.portao_135 na transação do corpo; o genérico recusa) |
| 136 | PELO_REGISTRO | campanha com destino no site externo (coluna nova com padrão falso; o código funciona sem ela); exige a 085 e, no registro, a 134; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-136-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 138 | PELO_REGISTRO | liberação de unidades por empresa pelo painel (tabela nova; o código funciona sem ela); exige, no registro, a 136; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-138-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 139 | PELO_REGISTRO | regime de várias unidades por empresa com ATIVAÇÃO FECHADA (tabela vazia com guarda; os predicados da agenda passam a ler o regime e, vazio, devolvem o mesmo; o código não lê a tabela); exige, no registro, a 138; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-139-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 140 | PELO_REGISTRO | composição das unidades no regime (U2b para N unidades: empresa no regime habilita qualquer unidade própria menos a principal, que é a unidade nula; o número de unidades fica com o serviço; com o regime vazio nada muda); exige, no registro, a 139; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-140-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 143 | PELO_REGISTRO | agenda H-2: minutos "depois" do ajuste do início (coluna nova nula e dois CHECKs; trava configuracao_agenda até o COMMIT: fora do horário de uso); SEQUÊNCIA: 1) código H-2a LIVE em todas as réplicas (web e worker), nenhuma H-1 viva; 2) a 143; 3) só então a H-2b; PISO DE VOLTA depois da 143 = H-2a, nunca a H-1 (a H-1 lê só o "antes": com 0/60 gravado tiraria o +30 e o +60 da disponibilidade); exige a 005 e, no registro, a 136; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-143-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 144 | PELO_REGISTRO | áudio do cliente no WhatsApp vira texto (três colunas novas nulas e um gatilho em whatsapp_atendimento_mensagens; o código funciona sem elas); exige a 060 e, no registro, a 143; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-144-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 145 | PELO_REGISTRO | comprovante do sinal enviado pela família (duas tabelas novas com gatilhos de guarda; o código funciona sem elas e a função fica desligada sem PRE_RESERVA_COMPROVANTE=on); exige a 130 e a 131 e, no registro, a 136; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-145-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 147 | PELO_REGISTRO | Conversions API da Meta por empresa (três tabelas novas: configurações, cursores e eventos; altera fechamentos com UNIQUE (empresa_id, id) e cria índices em pre_reserva_recebimentos, contratos e contrato_versoes; o código funciona sem elas e a função fica desligada sem META_CAPI_EMBUTIDO=on); exige, no registro, a 145; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-147-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 149 | PELO_REGISTRO | origem CONVITE_GESTAO no aceite dos textos legais (troca só o CHECK aceites_origem_check da 069, mais largo; o código funciona sem ela e, sem ela, o convite não pede o aceite pela empresa); exige a 069 e, no registro, a 145; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-149-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 150 | PELO_REGISTRO | bloqueio só da unidade principal no regime (D1: cria o helper kidmais150_principal_ou_fora e troca o predicado kidmais062_bloqueio_aplica e kidmais062_unidade_ativa(); fora do regime e com o regime vazio nada muda); exige, no registro, a 140; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-150-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 148 | PELO_REGISTRO | follow-up comercial pelo MCP (troca o CHECK de escopos das 3 tabelas OAuth, mais largo, com oportunidades:read e oportunidades:write, e cria a coluna oportunidades_acoes.rascunho_followup; trava as 3 tabelas OAuth e oportunidades_acoes por instantes, só catálogo); os dois CHECKs entram NOT VALID e o registro os aceita validados ou não; o VALIDATE CONSTRAINT dos 4 CHECKs (comandos no cabeçalho da migration) é passo SEPARADO, opcional, fora do registro e sem nenhum aplicador, por decisão de Felipe; rollback em fases em database/rollback/20261202_148_*; exige a 122 e a 126 e, no registro, a 150; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-148-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 151 | PELO_REGISTRO | fechamento negociado por link, dados (quatro tabelas novas de proposta com gatilhos de guarda e versão publicada imutável; em fechamentos, base_preco com padrão TABELA, proposta_id e proposta_versao_id com CHECK, FK composta e índice único parcial, e origem PROPOSTA_NEGOCIADA; base_preco também na fotografia; trava fechamentos e a fotografia em ACCESS EXCLUSIVE até o COMMIT, com a varredura de validação: fora do horário de uso; o código funciona sem ela); exige a 043, a 053, a 061, a 078 e a 147 e, no registro, a 148; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-151-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 152 | PELO_REGISTRO | fbc da Meta CAPI (coluna opcional com CHECK somente para Lead, sem atualização de linhas; ACCESS EXCLUSIVE na fila durante a validação); exige a 147 e, no registro, a 151; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-152-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 153 | PELO_REGISTRO | promoções de pagamento por empresa (tabela nova empresa_promocoes_pagamento com gatilho que recusa períodos ativos sobrepostos; nenhuma tabela existente é alterada; o código funciona sem ela); exige a 031 e, no registro, a 152; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-153-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 146 | PELO_REGISTRO | reserva do horário ao liberar o contrato (F4a: duas tabelas novas, contrato_reservas_horario e contrato_reservas_controle, com gatilhos de guarda e quatro funções kidmais146_; troca os corpos de kidmais094_ocupacoes e kidmais133_ocupacoes_escopo com o ramo RESERVA_CONTRATO; tabela vazia = nada muda na agenda; trava pre_reserva_recebimentos, fechamentos e configuracao_agenda em SHARE UPDATE EXCLUSIVE até o COMMIT; as chaves estrangeiras das tabelas novas pegam SHARE ROW EXCLUSIVE em fechamentos, contratos, contrato_versoes, estabelecimentos, agenda_saloes, configuracao_agenda e memberships (nenhuma aponta para empresas, apesar do cabeçalho da migration), então escritas nessas tabelas esperam até o COMMIT (leitura segue livre); com a chave CONTRATO_RESERVA_AO_LIBERAR desligada o código não grava reserva); exige, no registro, a 150; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-146-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 154 | PELO_REGISTRO | promoção como desconto no pacote por data (três colunas novas com padrão em empresa_promocoes_pagamento: percentual no pacote, dias da semana e base festa/fechamento, e uma coluna nova em fechamento_revisoes, desconto_titulo, texto nulo, com o título da cotação da revisão operacional preparada; troca o CHECK de percentuais e o gatilho/função sem sobreposição da 153 pelos da 154; nenhuma linha muda de valor; o código confere o catálogo antes de usar as colunas novas); com ela, a evidência vigente da 153 é o postcheck da 154; exige, no registro, a 153; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-154-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 155 | PELO_REGISTRO | sites onde o buffet embute a página pública (tabela nova pagina_embutida_origens, até 3 origens por empresa; nenhuma tabela existente é alterada; o código funciona sem ela e, sem linha, ninguém embute); exige a 031 e, no registro, a 146; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-155-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 156 | PELO_REGISTRO | área da família, várias festas do mesmo contratante (em area_familia_sessoes: coluna nova nula origem_sessao_id, validacao_id nulo só com origem, motivos de revogação novos, a prova da 123 só na raiz, gatilhos de filha válida e de cascata, e o corpo novo de kidmais_123_festa_pessoas_validar(); nenhuma linha muda; o código confere o catálogo antes de mostrar a troca de festa); exige, no registro, a 154, e a 123 e a 125 pelo precheck; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-156-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 157 | PELO_REGISTRO | eliminação controlada da importação por IA (tabela nova ia_eliminacoes, imutável; colunas eliminado_em e eliminacao_id em ia_documentos, ia_documento_originais, ia_extracoes e ia_importacoes; o conteudo do original passa a aceitar nulo e o UNIQUE do hash vira índice só dos vivos; os gatilhos da 055c e da 064 passam às guardas da 157, que só deixam passar a eliminação feita pela função kidmais_157_eliminar_documento; nenhuma linha muda; o ALTER TABLE pega ACCESS EXCLUSIVE nas tabelas ia_ até o COMMIT; o código com ia_eliminacoes no inventário da exportação é publicado antes); exige a 055c, a 055d, a 061 e a 064 e, no registro, a 155; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-157-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 158 | PELO_REGISTRO | eliminação da leitura revisada da importação concluída (duas funções novas, kidmais_158_importacao_concluida e kidmais_158_dados_eliminados; troca os corpos de kidmais_157_e_eliminacao e kidmais_157_eliminar_documento e o CHECK ia_importacoes_eliminacao_check, que passa a aceitar a IMPORTADA marcada sem leitura; nenhuma linha muda; o ALTER TABLE pega ACCESS EXCLUSIVE em ia_importacoes até o COMMIT; sem a 158 a rotina segue como na 157); exige, no registro, a 157; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-158-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 159 | PELO_REGISTRO | triagem de oportunidades (troca o CHECK de status, nenhuma linha muda, ACCESS EXCLUSIVE em marketing_contatos até o COMMIT). Exige a 085, a 122 e, no registro, a 158. Aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-159-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 160 | PELO_REGISTRO | lembrete de aniversário (fidelidade 3b): tabela nova aniversario_lembrete_autorizacoes (FKs RESTRICT, índice único da aberta por criança), oito funções kidmais160_*, gatilhos BEFORE INSERT/UPDATE na tabela nova e AFTER de encerramento técnico em fechamentos, contratos, festas, aniversariantes, contrato_fluxos e clientes, e o CHECK de area_familia_eventos.tipo com LEMBRETE_AUTORIZADO e LEMBRETE_DESLIGADO; nenhuma linha muda; ACCESS EXCLUSIVE em area_familia_eventos e SHARE ROW EXCLUSIVE nas seis tabelas dos gatilhos até o COMMIT. PORTÃO DE DEPLOY: o gatilho em festas muda a assinatura de Festa e um build sem a assinatura da 160 responde 503 no módulo Festa; SEQUÊNCIA: 1) código com a assinatura da 160 (lib/festas/estrutura-016.ts) LIVE em todas as instâncias (web e worker), nenhum build anterior vivo; 2) só então a 160; PISO DE VOLTA depois da 160 = esse código (sem a declaração a 160 recusa). Exige a 123 e a 125 e, no registro, a 159. Aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-160-autorizado --backup "<registro-do-backup>" --portao-160 "<registro da conferência do deploy>" (o registro faz o SET LOCAL kidmais.portao_160 na transação do corpo; o genérico recusa) |
| 161 | PELO_REGISTRO | link do cliente na área da família: tabelas novas cliente_links_area (um link ativo por cliente e empresa, só o SHA-256 do token, sem data) e area_familia_link_eventos (trilha só de acréscimo), seis funções kidmais161_*, gatilhos nas duas tabelas novas e AFTER UPDATE OF status em clientes (cadastro mesclado perde o link); nenhuma linha muda; SHARE ROW EXCLUSIVE em clientes e nas tabelas referenciadas até o COMMIT. PORTÃO DE DEPLOY: a exportação completa de um build que não classifica as duas tabelas novas responde 503 assim que elas existem, mesmo com a chave desligada, e com ela no banco o código de acesso da família passa a levar o link que o pediu, formato que um build anterior não confirma; SEQUÊNCIA: 1) código com o inventário da 161 (lib/exportacao/entidades.ts) LIVE em todas as instâncias (web e worker), nenhum build anterior vivo; 2) só então a 161; PISO DE VOLTA depois da 161 = esse código (sem a declaração a 161 recusa), e também depois do rollback da 161: ele exige kidmais.rollback_161_codigo e avisa a hora até a qual esse código fica no ar, para vencerem os códigos de acesso já pedidos. Exige a 123, a 125 e a 156 e, no registro, a 160. Aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-161-autorizado --backup "<registro-do-backup>" --portao-161 "<registro da conferência do deploy>" (o registro faz o SET LOCAL kidmais.portao_161 na transação do corpo; o genérico recusa) |
| 162 | PELO_REGISTRO | atribuição de anúncios no WhatsApp: duas tabelas novas vazias (marketing_whatsapp_protocolos, o protocolo opaco de 24 h do clique no site, e whatsapp_atendimento_origens, a origem comprovada da mensagem recebida, que some com ela) e o CHECK marketing_atrib_capturada_tem_campanha, que passa a aceitar CAPTURADO sem campanha só para META_ANUNCIO e GOOGLE no canal WHATSAPP; nenhuma linha muda; ACCESS EXCLUSIVE em marketing_atribuicoes e SHARE ROW EXCLUSIVE nas tabelas referenciadas até o COMMIT; o código confere o catálogo a cada uso e funciona sem ela; exige a 080 e a 085 e, no registro, a 160; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-162-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 163 | PELO_REGISTRO | a ocupação da festa avalia a formalização só do contrato dela: troca o corpo de kidmais019_ocupa(uuid), que para festa não confirmada avaliava kidmais019_formalizacao em todos os contratos do sistema a cada chamada; mesmo resultado, assinatura, volatilidade e privilégios; nenhuma linha muda e nenhuma tabela é travada. PORTÃO DE DEPLOY: o módulo Festa e o /api/health conferem o corpo desta função e um build sem o conjunto 163 responde 503; SEQUÊNCIA: 1) código com o conjunto 163 (lib/festas/estrutura-019.ts) LIVE em todas as instâncias (web e worker), nenhum build anterior vivo; 2) só então a 163; PISO DE VOLTA depois da 163 = esse código (sem a declaração a 163 recusa). Exige o conjunto 124 do módulo Festa e, no registro, a 160 (independente da 161 e da 162). Aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-163-autorizado --backup "<registro-do-backup>" --portao-163 "<registro da conferência do deploy>" (o registro faz o SET LOCAL kidmais.portao_163 na transação do corpo; o genérico recusa) |
| 164 | PELO_REGISTRO | contrato com a página das assinaturas num arquivo só: contrato_documentos.categoria passa a aceitar CONTRATO_ASSINADO, coluna nova documento_origem_id (FK composta para o contrato da mesma versão, obrigatória só nessa categoria), índice único de um por versão, função kidmais164_contrato_assinado_coerente e gatilho BEFORE INSERT só dessa categoria (mesma versão, revisão e retrato, as duas assinaturas do mesmo documento e os bytes do original preservados); nenhuma linha muda; ACCESS EXCLUSIVE em contrato_documentos até o COMMIT; o código confere o catálogo a cada uso e funciona sem ela; exige a 013 e, no registro, a 162; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-164-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 165 | PELO_REGISTRO | ordem fixa das junções na formalização do contrato: ALTER FUNCTION SET join_collapse_limit = 1 em kidmais019_formalizacao(uuid,uuid), kidmais061_conferencia_historica(uuid,uuid) e kidmais124_papel_cliente(uuid,uuid), para o PostgreSQL não gastar a primeira consulta de cada conexão procurando a ordem das junções; nenhum corpo muda (o módulo Festa confere o prosrc: sem portão de deploy), mesmo resultado, dono e privilégios; nenhuma linha muda e nenhuma tabela é travada; exige as definições vigentes da 061 e da 124 e, no registro, a 163 (independente da 161, da 162 e da 164); aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-165-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 167 | PELO_REGISTRO | equipe da festa (M02-F1): CREATE TABLE prestadores, festa_vagas, festa_designacoes e festa_equipe_eventos (profissionais da empresa, vagas, titulares com histórico e eventos com chave de idempotência por empresa); só cria tabelas novas, com dois gatilhos de conferência só nelas (cadeia festa → contrato → fechamento → empresa), sem mudar tabela existente; nenhuma linha muda; o código roda com e sem a 167 (catálogo) e a tela fica atrás de EQUIPE_ENABLED; exige a 009, a 013, a 016 e a 043 e, no registro, a 165 (independente da 166, de outra frente); aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-167-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 168 | PELO_REGISTRO | reservas e convites da equipe (M02-F2): CREATE TABLE festa_vaga_reservas, festa_vaga_ofertas, festa_vaga_aceites e festa_equipe_convite_eventos (reservas em ordem por vaga com aprovação pelos termos, oferta com prazo e só o hash do link, aceite imutável e eventos com chave de idempotência por empresa); nas tabelas existentes, quatro gatilhos (AFTER UPDATE em contrato_fluxos e em fechamentos encerram as ofertas abertas quando a festa é remarcada ou muda de unidade ou salão; AFTER UPDATE em festa_vagas desfaz as aprovações quando os termos da vaga mudam; BEFORE UPDATE em festa_designacoes impede trocar empresa, vaga ou profissional da escala citada por um aceite) e a chave única kidmais168_designacoes_aceite_uk (empresa_id, vaga_id, prestador_id, id) em festa_designacoes, com o índice criado na aplicação; nenhuma coluna existente muda; travas até o COMMIT: ACCESS EXCLUSIVE em festa_designacoes (ADD CONSTRAINT UNIQUE: leitura e escrita da escala esperam) e SHARE ROW EXCLUSIVE em contrato_fluxos, fechamentos e festa_vagas (CREATE TRIGGER) e nas referenciadas pelas FKs novas (festa_vagas, festa_designacoes, prestadores, usuarios_administrativos), com lock_timeout de 5 s; sem CONCURRENTLY: o registro aplica o corpo numa transação só (CREATE INDEX CONCURRENTLY não roda em transação) e festa_designacoes é da 167, pequena; aplicar fora do horário de uso; nenhuma linha muda; o código roda com e sem a 168 (catálogo) e a tela fica atrás de EQUIPE_ENABLED; exige a 167 e, no registro, a 167; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-168-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 169 | PELO_REGISTRO | regra de equipe por pacote (M02-F1c.1): CREATE TABLE equipe_regras, equipe_regra_faixas, equipe_regra_funcoes e equipe_regra_faixa_funcoes (uma regra por empresa e revisão concreta do pacote, faixas de convidados inclusivas sem sobreposição garantidas pelo banco com EXCLUDE int4range, funções com folga e valor padrão e quantidades por faixa); CREATE EXTENSION IF NOT EXISTS btree_gist (o precheck confere que está disponível e, se ainda não instalada, que quem aplica tem CREATE no banco; o rollback não a remove); na tabela existente, só a chave única de apoio kidmais169_pacotes_empresa_id_uk (empresa_id, id) em pacotes, alvo da FK composta da regra, com o índice criado na aplicação (o id já é a chave primária: nenhuma linha é recusada); nenhuma coluna existente muda; sem funções e sem gatilhos; travas até o COMMIT: ACCESS EXCLUSIVE em pacotes (ADD CONSTRAINT UNIQUE: leitura e escrita dos pacotes esperam) e as das FKs novas nas referenciadas (empresas, usuarios_administrativos, pacotes), com lock_timeout de 5 s; sem CONCURRENTLY: o registro aplica o corpo numa transação só e pacotes é pequena; aplicar fora do horário de uso; nenhuma linha muda; o código roda com e sem a 169 (catálogo) e a tela fica atrás de EQUIPE_ENABLED; exige a 167 e, no registro, a 168; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-169-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 166 | PELO_REGISTRO | Pix das parcelas pela conta Asaas do buffet, confirmado com um clique (C1): tabelas novas empresa_pix_provedor, pix_provedor_rotas, parcela_cobrancas_pix, pix_provedor_eventos, pix_a_conferir, pix_cobranca_vistos e pix_conciliacao_rodadas (vazias, RLS forçada nas cinco de empresa), onze funções kidmais166_*, gatilhos de integridade nas tabelas novas e de invalidação AFTER nas tabelas financeiras (parcelas, planos, cronogramas, recebimentos, alocações, estornos, devoluções, ajustes, pagamentos e contratos); pagamento_eventos não muda (sem ator SISTEMA); nenhuma linha muda; travas fortes nas tabelas financeiras até o COMMIT; sem a 166 o código segue como hoje (só o QR estático); chegou depois da 169 (ordem de chegada, não a do nome) e é independente da 167, da 168 e da 169; exige a 013 e a 015 e, no registro, a 169; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-166-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 170 | PELO_REGISTRO | recibo da equipe sugerida (M02-F1c.2): troca, com o MESMO nome, o CHECK kidmais167_eventos_tipo_check de festa_equipe_eventos pela lista da 167 mais SUGESTAO_APLICADA (mais largo: toda linha existente continua válida); trava festa_equipe_eventos em ACCESS EXCLUSIVE só durante o ALTER, até o COMMIT; nenhuma coluna, tabela, índice, função ou gatilho muda e nenhuma linha muda; o código roda com e sem a 170 (catálogo; sem ela o botão de criar as vagas sugeridas fica indisponível) e a tela fica atrás de EQUIPE_ENABLED; chegou depois da 166 (ordem de chegada) e é independente dela; exige a 167 e a 169 e, no registro, a 166; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-170-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 172 | PELO_REGISTRO | fornecedores da festa (M02-F6): CREATE TABLE fornecedores, festa_fornecimentos e fornecedor_eventos (cadastro de fornecedores por empresa, o que cada um fornece para a festa com valor combinado opcional e situação, e o histórico), com duas funções kidmais172_* e dois gatilhos de conferência só nas tabelas novas (festa pela cadeia festa → contrato → fechamento → empresa); nenhuma tabela, coluna, restrição ou gatilho existente muda; sem conta a pagar; travas até o COMMIT só as das FKs novas nas referenciadas (empresas, festas, usuarios_administrativos), com lock_timeout de 5 s; nenhuma linha muda; o código roda com e sem a 172 (catálogo) e a tela fica atrás de EQUIPE_ENABLED; exige a 009, a 013, a 016 e a 043 e, no registro, a 170; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-172-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 171 | PELO_REGISTRO | aplicativo do freelancer (M02-F5a): CREATE TABLE equipe_pessoas (conta única por CPF, sem empresa; menor de 16 recusado e 16 ou 17 só com o responsável), equipe_app_links (link pessoal de 72 h com até 2 ativações, só o hash), equipe_pessoa_vinculos (pessoa ligada ao cadastro do profissional da 167), equipe_app_sessoes (sessão do aparelho de até 30 dias, só o hash) e equipe_app_eventos (histórico); nenhuma função, nenhum gatilho, nenhuma tabela existente alterada e nenhuma linha existente muda; as FKs pedem SHARE ROW EXCLUSIVE em prestadores e usuarios_administrativos durante a criação, até o COMMIT; o código roda com e sem a 171 (catálogo) e as rotas ficam atrás de uma chave desligada por padrão; chegou depois da 172 (ordem de chegada) e é independente dela; exige a 167 e, no registro, a 172; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-171-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 173 | PELO_REGISTRO | revisões de nome do WhatsApp, tabela whatsapp_revisoes_nome sem mudar tabelas existentes. Exige a 171 no registro. Aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-173-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 177 | PELO_REGISTRO | opção do buffet de somar o Pix à vista ao desconto do dia: ADD COLUMN pix_avista_soma_dia boolean NOT NULL DEFAULT false em empresa_regras_pagamento; nenhum buffet é ligado (a Gestão liga em Configurações › Descontos), nenhuma linha muda e nenhum fechamento, condição ou contrato muda; trava empresa_regras_pagamento em ACCESS EXCLUSIVE só durante o ALTER, até o COMMIT, com lock_timeout de 5 s (tabela com no máximo uma linha por empresa, sem reescrita); o código roda com e sem a 177 (sem ela a opção não aparece e a conta é a de sempre); chegou depois da 173 (ordem de chegada) e é independente dela; exige a 077 e, no registro, a 173; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-177-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 176 | PELO_REGISTRO | prazo de quitação do Pix parcelado (D-BX-5): tabela nova empresa_pix_prazo_quitacao (dias antes da festa por empresa, 0 a 30, sem linha = 7) e coluna nova anulável contrato_versoes.prazo_quitacao_pix_dias com CHECK (copiada só quando o contrato nasce; nula = limite no dia da festa); nenhuma linha muda; ACCESS EXCLUSIVE em contrato_versoes até o COMMIT; nenhum gatilho, função ou restrição existente muda; o código confere o catálogo a cada uso e funciona sem ela; lock_timeout de 5 s; exige a 009, a 013 e a 031 e, no registro, a 177; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-176-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 178 | PELO_REGISTRO | cadastro do freelancer pelo aplicativo (M02-F5b): CREATE TABLE equipe_cadastro_codigos (código que o buffet divulga, um por empresa), equipe_cadastro_pedidos (pedido da pessoa, com os dados apagados na decisão; menor de 16 recusado) e equipe_pessoa_enderecos (endereço da conta do aplicativo); nenhuma função, nenhum gatilho, nenhuma tabela existente alterada e nenhuma linha existente muda; as FKs pedem SHARE ROW EXCLUSIVE em empresas, prestadores, usuarios_administrativos e equipe_pessoas durante a criação, até o COMMIT; o código roda com e sem a 178 (catálogo) e as rotas ficam atrás da chave do aplicativo; exige a 167 e a 171, e não a 176; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-178-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 180 | PELO_REGISTRO | histórico de festas do freelancer e base da nota (M02-F5b): CREATE TABLE equipe_historico_inicio (uma linha, a hora em que o registro começou), equipe_escala_fatos (o que aconteceu em cada escala, com contestação) e equipe_escala_fato_eventos (histórico do registro); nenhuma função, nenhum gatilho, nenhuma tabela existente alterada e nenhuma linha existente muda; as FKs pedem SHARE ROW EXCLUSIVE em festa_designacoes, usuarios_administrativos e equipe_pessoas durante a criação, até o COMMIT; o código roda com e sem a 180 (catálogo) e as rotas ficam atrás da chave do aplicativo; exige a 168 e a 171; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-180-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 175 | PELO_REGISTRO | chamada em lote da equipe (M02 tela B, B1a): ALTER TABLE festa_vaga_ofertas ADD COLUMN chamada_id (nula), estado ESPERA (CHECKs de estado e de fim da 168 trocados por versões kidmais175_* mais largas; toda linha existente continua válida), CHECK de que ESPERA só existe em chamada, chave única (empresa_id, id, festa_id, prestador_id) em festa_vaga_ofertas, FK do aceite trocada para ela (o aceite de chamada pode ocupar outra vaga igual; o gatilho BEFORE INSERT kidmais175_aceites_da_chamada recusa vaga diferente fora de chamada), índice único da oferta aberta ou em espera trocado e dois índices parciais novos, e o CHECK de tipos de festa_equipe_convite_eventos com CHAMADA_CRIADA, APROVACAO_PELO_PADRAO, OFERTA_EM_ESPERA e ESPERA_REABERTA, e o corpo da função de gatilho kidmais168_remarcacao_encerra_ofertas() trocado para encerrar também a ESPERA na remarcação; trava festa_vaga_ofertas, festa_vaga_aceites e festa_equipe_convite_eventos em ACCESS EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; nenhuma linha muda; o código roda com e sem a 175 (catálogo; sem ela chamar pessoas, reabrir a espera e mais vagas iguais respondem 503) e a tela fica atrás de EQUIPE_ENABLED; exige a 168 e, no registro, a 180 (provisória); aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-175-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 181 | PELO_REGISTRO | origem SESSAO_APP no convite da equipe (M02 tela B, B1b): troca, com nomes novos kidmais181_*, os dois CHECKs de origem da 168 (festa_vaga_aceites aceita POSSE_DO_LINK ou SESSAO_APP; festa_equipe_convite_eventos ganha SESSAO_APP sem usuario_id) por versões mais largas (toda linha existente continua válida); nenhuma coluna, índice, função, gatilho ou linha muda; trava festa_vaga_aceites e festa_equipe_convite_eventos em ACCESS EXCLUSIVE (leituras também esperam) até o COMMIT; a operação é curta, sem reescrever linhas além da validação dos dois CHECKs; o código roda com e sem a 181 (sem ela, responder pelo aplicativo dá 503 e o link segue igual) e a rota fica atrás da chave do aplicativo; exige a 168 e a 171 e, no registro, a 175; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-181-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 182 | PELO_REGISTRO | horário da vaga da equipe em minuto cheio (M02 tela B, B1b-2): acrescenta só o CHECK validado kidmais182_vagas_minuto_check em festa_vagas (inicio e fim com segundos e microssegundos zerados); recusa, sem corrigir nada, se houver vaga fora do minuto cheio (corrigir é decisão de Felipe); nenhuma coluna, índice, função, gatilho ou linha muda; trava festa_vagas em ACCESS EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 182 (sem ela, duas vagas só formam o mesmo turno com início e fim iguais até o microssegundo; horários que diferem só em segundos ou microssegundos ficam em grupos separados); exige a 167 e, no registro, a 181; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-182-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 183 | PELO_REGISTRO | excluir a própria conta no aplicativo do freelancer (M02-F5b, melhoria 4): em equipe_pessoas, cpf, nome, email, telefone e nascimento passam a aceitar nulo (só na conta excluída, pelo CHECK kidmais183_pessoas_exclusao_check) e entram as colunas excluida_em e menor_na_exclusao, nulas; os CHECKs de motivo de equipe_app_links e de tipo de equipe_app_eventos da 171 são trocados, com nomes novos kidmais183_*, por versões mais largas (toda linha existente continua válida); nenhuma linha, índice, função ou gatilho muda; trava as três tabelas em ACCESS EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 183 (sem ela, o Perfil mantém o pedido por e-mail e excluir responde 503); exige a 171 e a 181 e, no registro, a 182; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-183-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 185 | PELO_REGISTRO | evento da limpeza por prazo dos profissionais sem autor (D-EF-8): em festa_equipe_eventos, usuario_id passa a aceitar nulo, só no evento em que a rotina removeu os dados pelo fim do prazo (CHECK validado kidmais185_eventos_autor_check: PRESTADOR_ATUALIZADO com dados.remocao.origem = PRAZO); todo outro evento continua exigindo autor; nenhuma linha, índice, função ou gatilho muda; trava festa_equipe_eventos em ACCESS EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 185 (sem ela a limpeza só conta, não apaga) e a rotina fica atrás de EQUIPE_LIMPEZA_PRAZO, desligada por padrão; exige a 167 e a 170 e, no registro, a 170; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-185-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 186 | PELO_REGISTRO | orçamento com 2 ou 3 opções no mesmo link: tabela nova vazia proposta_fechamento_opcoes (quais versões da proposta negociada formam o conjunto, a ordem, o nome que a família vê e a recomendada), com três funções e três gatilhos só nela (imutável com a versão publicada; conjunto de 2 ou 3, com uma recomendada e publicado por inteiro, conferido no COMMIT; sem TRUNCATE); proposta_fechamento_versoes ganha só um índice único, alvo da ligação, e nenhuma coluna, função, gatilho ou linha existente muda; o índice e a FK travam proposta_fechamento_versoes para escrita (até SHARE ROW EXCLUSIVE) até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 186 (sem ela, a proposta de um pacote segue igual e a de opções responde NAO_INSTALADO) e montar opções fica atrás de ORCAMENTO_OPCOES_ENABLED, desligada por padrão; exige a 151 e, no registro, a 151; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-186-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 187 | PELO_REGISTRO | porta da festa (chegada dos convidados): três tabelas novas vazias, porta_regras_empresa (regra do buffet sobre quem não paga, uma linha por versão), festa_porta_regras (a regra que vale na festa) e festa_chegadas (cada chegada marcada, só quantidades e só acréscimo; desfazer é outra linha), com três funções e cinco gatilhos só nelas; nenhuma tabela, coluna, função, gatilho ou linha existente muda; as FKs travam empresas, usuarios_administrativos, festas, convites e convite_familias em SHARE ROW EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 187 e fica atrás de PORTA_FESTA_ENABLED, desligada por padrão; exige a 016, a 056, a 073 e a 074 e, no registro, a 185; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-187-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 188 | PELO_REGISTRO | pausas e liberações dos lembretes: duas tabelas novas vazias, lembrete_pausas (mensagem ou família que a equipe pediu para não enviar; voltar só preenche desfeita_em) e lembrete_liberacoes (Pix que a equipe conferiu e não foi pago, um fato por linha, só acréscimo; nunca é recebimento), com três funções e quatro gatilhos só nelas; nenhuma tabela, coluna, função, gatilho ou linha existente muda; as FKs travam empresas, usuarios_administrativos, clientes, pagamento_parcelas, festas, pix_a_conferir e parcela_cobrancas_pix em SHARE ROW EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 188 e fica atrás de LEMBRETES_ENABLED, desligada por padrão; nada é enviado; exige a 016, as parcelas e a 166 e, no registro, a 187; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-188-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 189 | PELO_REGISTRO | visita e degustação marcadas pelo cliente: cinco tabelas novas vazias, visita_configuracoes (horários por unidade, um para visita e outro para degustação), visita_periodos, visita_dias_fechados, visitas (o pedido, a resposta e o resultado, sem nome nem telefone) e visita_links (só o hash de cada link), sem função nem gatilho; oportunidades_acoes ganha só a UNIQUE (empresa_id, id), que a trava em ACCESS EXCLUSIVE até o COMMIT; nenhuma coluna, função, gatilho ou linha existente muda; as FKs travam empresas, estabelecimentos, usuarios_administrativos, marketing_contatos e fechamentos em SHARE ROW EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 189 e fica atrás de VISITAS_ENABLED, desligada por padrão; exige a 043, a 085, a 122 e a 147 e, no registro, a 147; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-189-autorizado --backup "<registro-do-backup>" (o genérico recusa) |
| 190 | PELO_REGISTRO | conferência da contagem da festa e cobrança separada: uma tabela nova vazia, festa_conferencias (a contagem que a Gestão viu, a decisão sobre os convidados a mais e, quando cobra, a entrada avulsa de Contas a receber; só números e só aceita ser cancelada, uma vez, sem recebimento), com duas funções e dois gatilhos só nela; nenhuma tabela, coluna, função, gatilho ou linha existente muda; as FKs travam empresas, usuarios_administrativos, festas e financeiro_entradas_manuais em SHARE ROW EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 190 e fica atrás de PORTA_FESTA_ENABLED, desligada por padrão; exige a 120 e a 187 e, no registro, a 187; aplicar só por scripts/registro-migrations-banco.cjs --ambiente production --aplicar-190-autorizado --backup "<registro-do-backup>" (o genérico recusa) |

## Ordem e comandos

### 1. 089 — pedidos de cancelamento e devolução da assinatura, com protocolo

- Aplicador: `scripts/migration-089-production.cjs`
- CONFERIR: `node scripts/migration-089-production.cjs --conferir-089`
- APLICAR: `node scripts/migration-089-production.cjs --aplicar-089-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-089-production.cjs --conferir-089`
- Bloco de Shell: `node scripts/bloco-shell-089.cjs production <CONFERIR|APLICAR> <rotulo>`
- Volta: deploy anterior basta

### 2. 090 — campanha Fundador em duas fases

- Aplicador: `scripts/migration-090-production.cjs`
- CONFERIR: `node scripts/migration-090-production.cjs --conferir-090`
- APLICAR: `node scripts/migration-090-production.cjs --aplicar-090-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-090-production.cjs --conferir-090`
- Bloco de Shell: `node scripts/bloco-shell-090.cjs production <CONFERIR|APLICAR> <rotulo>`
- Volta: deploy anterior basta

### 3. 091 — documento fiscal CPF/CNPJ do contratante

- Aplicador: `scripts/migration-091-production.cjs`
- CONFERIR: `node scripts/migration-091-production.cjs --conferir-091`
- APLICAR: `node scripts/migration-091-production.cjs --aplicar-091-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-091-production.cjs --conferir-091`
- Bloco de Shell: `node scripts/bloco-shell-091.cjs production <CONFERIR|APLICAR> <rotulo>`
- Volta: deploy anterior basta

### 4. 092-093 — preço por quantidades cheias (092) e configuração da agenda por unidade (093); recusa se a 094 já estiver presente

- Aplicador: `scripts/migration-092-094-production.cjs`
- CONFERIR: `node scripts/migration-092-094-production.cjs --conferir-092-093`
- APLICAR: `node scripts/migration-092-094-production.cjs --aplicar-092-093-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-092-094-production.cjs --conferir-092-093`
- Bloco de Shell: `node scripts/bloco-shell-092-094.cjs production <CONFERIR-092-093|APLICAR-092-093> <rotulo>`
- Volta: deploy anterior basta

### 5. 094 — capacidade, limite do dia e intervalo na regra de conflito; exige 092 e 093 completas

**Antes deste passo:** o código NOVO já implantado em production (regra vigente: sistema em manutenção, código novo no ar primeiro, depois a cadeia inteira na ordem; a 092–093 vêm antes da 094 e a 094 exige o código novo, que o aplicador da 092–094 não reconhece sem ele).

- Aplicador: `scripts/migration-092-094-production.cjs`
- CONFERIR: `node scripts/migration-092-094-production.cjs --conferir-094`
- APLICAR: `node scripts/migration-092-094-production.cjs --aplicar-094-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-092-094-production.cjs --conferir-094`
- Bloco de Shell: `node scripts/bloco-shell-092-094.cjs production <CONFERIR-094|APLICAR-094> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 6. 095 — créditos de IA: carteiras, lotes, extrato, compra avulsa e devolução

- Aplicador: `scripts/migration-095-production.cjs`
- CONFERIR: `node scripts/migration-095-production.cjs --conferir-095`
- APLICAR: `node scripts/migration-095-production.cjs --aplicar-095-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-095-production.cjs --conferir-095`
- Bloco de Shell: `node scripts/bloco-shell-095.cjs production <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 7. 096 — comprovante da contratação e arquivo das versões dos documentos legais

- Aplicador: `scripts/migration-096-production.cjs`
- CONFERIR: `node scripts/migration-096-production.cjs --conferir-096`
- APLICAR: `node scripts/migration-096-production.cjs --aplicar-096-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-096-production.cjs --conferir-096`
- Bloco de Shell: `node scripts/bloco-shell-096.cjs production <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 8. 097 — manifestações do direito de arrependimento

- Aplicador: `scripts/migration-097-production.cjs`
- CONFERIR: `node scripts/migration-097-production.cjs --conferir-097`
- APLICAR: `node scripts/migration-097-production.cjs --aplicar-097-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-097-production.cjs --conferir-097`
- Bloco de Shell: `node scripts/bloco-shell-097.cjs production <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 9. 100 — agenda com um salão: troca o corpo de kidmais094_conflito_ocupacao; exige o corpo exato da 094

- Aplicador: `scripts/migration-100-production.cjs`
- CONFERIR: `node scripts/migration-100-production.cjs --conferir-100`
- APLICAR: `node scripts/migration-100-production.cjs --aplicar-100-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-100-production.cjs --conferir-100`
- Bloco de Shell: `node scripts/bloco-shell-100.cjs production <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 10. 102-103 — apresentação do salão (102) e categoria Serviços nos adicionais (103); a 102 recusa a 098

- Aplicador: `scripts/migration-102-103-production.cjs` — **do outro lote; conferir as flags contra o adaptador entregue**
- CONFERIR: `node scripts/migration-102-103-production.cjs --conferir-102-103`
- APLICAR: `node scripts/migration-102-103-production.cjs --aplicar-102-103-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-102-103-production.cjs --conferir-102-103`
- Bloco de Shell: `node scripts/bloco-shell-102-103-production.cjs <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 11. 104-106 — versão do hash da revisão operacional (104) e salão de preferência do cliente (106); a 105 não entra

- Aplicador: `scripts/migration-104-106-production.cjs` — **do outro lote; conferir as flags contra o adaptador entregue**
- CONFERIR: `node scripts/migration-104-106-production.cjs --conferir-104-106`
- APLICAR: `node scripts/migration-104-106-production.cjs --aplicar-104-106-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-104-106-production.cjs --conferir-104-106`
- Bloco de Shell: `node scripts/bloco-shell-104-106-production.cjs <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 12. 107-108 — reparo da deriva da agenda (107) e salões combinados rebaseados (108); a 108 recusa a 098

- Aplicador: `scripts/migration-107-108-production.cjs` — **do outro lote; conferir as flags contra o adaptador entregue**
- CONFERIR: `node scripts/migration-107-108-production.cjs --conferir-107-108`
- APLICAR: `node scripts/migration-107-108-production.cjs --aplicar-107-108-autorizado --backup "<registro-do-backup>" --drenagem "<registro-da-drenagem>"`
- CONFERIR de novo: `node scripts/migration-107-108-production.cjs --conferir-107-108`
- Bloco de Shell: `node scripts/bloco-shell-107-108-production.cjs <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 13. 109 — renovação substituta do B-9; quebra o código anterior: código compatível antes

- Aplicador: `scripts/migration-109-production.cjs` — **do outro lote; conferir as flags contra o adaptador entregue**
- CONFERIR: `node scripts/migration-109-production.cjs --conferir-109`
- APLICAR: `node scripts/migration-109-production.cjs --aplicar-109-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-109-production.cjs --conferir-109`
- Bloco de Shell: `node scripts/bloco-shell-109-production.cjs <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 14. 114 — trava da configuração da agenda nos gatilhos da 019 (KD114); sem checks externos, a prova é do núcleo

- Aplicador: `scripts/migration-114-production.cjs`
- CONFERIR: `node scripts/migration-114-production.cjs --conferir-114`
- APLICAR: `node scripts/migration-114-production.cjs --aplicar-114-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-114-production.cjs --conferir-114`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 114 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 15. 112 — cliente pessoa jurídica; trava clientes pelo tempo da transação

- Aplicador: `scripts/migration-112-production.cjs`
- CONFERIR: `node scripts/migration-112-production.cjs --conferir-112`
- APLICAR: `node scripts/migration-112-production.cjs --aplicar-112-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-112-production.cjs --conferir-112`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 112 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 16. 116 — franquias de IA por plano e ciclo; CREDITOS_FRANQUIA_PLANO_ATIVO continua desligada

- Aplicador: `scripts/migration-116-production.cjs`
- CONFERIR: `node scripts/migration-116-production.cjs --conferir-116`
- APLICAR: `node scripts/migration-116-production.cjs --aplicar-116-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-116-production.cjs --conferir-116`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 116 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 17. 117 — atendimento WhatsApp multiempresa; o núcleo recusa com WHATSAPP_ATENDIMENTO_MULTIEMPRESA ligada

- Aplicador: `scripts/migration-117-production.cjs`
- CONFERIR: `node scripts/migration-117-production.cjs --conferir-117`
- APLICAR: `node scripts/migration-117-production.cjs --aplicar-117-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-117-production.cjs --conferir-117`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 117 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 18. 118 — cota de leitura de documentos da importação de contratos; backup no formato "PITR <AAAA-MM-DDTHH:MMZ> <referencia>"

- Aplicador: `scripts/migration-118-production.cjs`
- CONFERIR: `node scripts/migration-118-production.cjs --conferir-118`
- APLICAR: `node scripts/migration-118-production.cjs --aplicar-118-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-118-production.cjs --conferir-118`
- Bloco de Shell: `node scripts/bloco-shell-118-production.cjs <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 19. 120 — financeiro P2: liquidações de entradas e reversões de saídas

- Aplicador: `scripts/migration-generico-production.cjs` (genérico, lista fechada)
- CONFERIR: `node scripts/migration-generico-production.cjs --conferir 120`
- APLICAR: `node scripts/migration-generico-production.cjs --aplicar-autorizado 120 --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-generico-production.cjs --conferir 120`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 120 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 20. 121 — financeiro P2: abertura do financeiro e conferências

- Aplicador: `scripts/migration-generico-production.cjs` (genérico, lista fechada)
- CONFERIR: `node scripts/migration-generico-production.cjs --conferir 121`
- APLICAR: `node scripts/migration-generico-production.cjs --aplicar-autorizado 121 --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-generico-production.cjs --conferir 121`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 121 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 21. 110 — pesquisa de satisfação pós-festa

- Aplicador: `scripts/migration-generico-production.cjs` (genérico, lista fechada)
- CONFERIR: `node scripts/migration-generico-production.cjs --conferir 110`
- APLICAR: `node scripts/migration-generico-production.cjs --aplicar-autorizado 110 --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-generico-production.cjs --conferir 110`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 110 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 22. 111 — pesquisa de satisfação: links de avaliação e auditoria; exige a 110

- Aplicador: `scripts/migration-generico-production.cjs` (genérico, lista fechada)
- CONFERIR: `node scripts/migration-generico-production.cjs --conferir 111`
- APLICAR: `node scripts/migration-generico-production.cjs --aplicar-autorizado 111 --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-generico-production.cjs --conferir 111`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 111 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 23. 115 — índice (empresa_id, data_evento) em fechamentos no lugar do índice da 054

- Aplicador: `scripts/migration-generico-production.cjs` (genérico, lista fechada)
- CONFERIR: `node scripts/migration-generico-production.cjs --conferir 115`
- APLICAR: `node scripts/migration-generico-production.cjs --aplicar-autorizado 115 --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-generico-production.cjs --conferir 115`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 115 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 24. 123 — área da família F1: pessoas, links e sessões da área "Minha festa"; exige a 112

- Aplicador: `scripts/migration-generico-production.cjs` (genérico, lista fechada)
- CONFERIR: `node scripts/migration-generico-production.cjs --conferir 123`
- APLICAR: `node scripts/migration-generico-production.cjs --aplicar-autorizado 123 --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-generico-production.cjs --conferir 123`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 123 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 25. 122 — funil de oportunidades: ações comerciais, marcos de etapa, resumos diários e perdas; trava marketing_contatos e fechamentos por instantes

- Aplicador: `scripts/migration-122-production.cjs`
- CONFERIR: `node scripts/migration-122-production.cjs --conferir-122`
- APLICAR: `node scripts/migration-122-production.cjs --aplicar-122-autorizado --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-122-production.cjs --conferir-122`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 122 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 26. 124 — assinatura do cliente em papel (PAPEL_CLIENTE): tabela contrato_assinaturas_papel; troca o CHECK de método de aceite e dois corpos da 061

- Aplicador: `scripts/migration-generico-production.cjs` (genérico, lista fechada)
- CONFERIR: `node scripts/migration-generico-production.cjs --conferir 124`
- APLICAR: `node scripts/migration-generico-production.cjs --aplicar-autorizado 124 --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-generico-production.cjs --conferir 124`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 124 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 27. 125 — área da família F3: avisos de pagamento, pendências da família e aviso fixo; troca o CHECK de tipo dos eventos da 123 e gatilhos de autoria

- Aplicador: `scripts/migration-generico-production.cjs` (genérico, lista fechada)
- CONFERIR: `node scripts/migration-generico-production.cjs --conferir 125`
- APLICAR: `node scripts/migration-generico-production.cjs --aplicar-autorizado 125 --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-generico-production.cjs --conferir 125`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 125 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 28. 126 — escopo MCP clientes:read: troca o CHECK de escopos das 3 tabelas OAuth da 105; trava por instantes as 3 tabelas

- Aplicador: `scripts/migration-generico-production.cjs` (genérico, lista fechada)
- CONFERIR: `node scripts/migration-generico-production.cjs --conferir 126`
- APLICAR: `node scripts/migration-generico-production.cjs --aplicar-autorizado 126 --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-generico-production.cjs --conferir 126`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 126 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 29. 127 — guarda dos clientes 1a: marca de saída das campanhas por telefone/e-mail, gatilhos e carga inicial; trava por instantes clientes, marketing_contato_preferencias e whatsapp_atendimento_conversas

- Aplicador: `scripts/migration-generico-production.cjs` (genérico, lista fechada)
- CONFERIR: `node scripts/migration-generico-production.cjs --conferir 127`
- APLICAR: `node scripts/migration-generico-production.cjs --aplicar-autorizado 127 --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-generico-production.cjs --conferir 127`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 127 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

### 30. 128 — dados fora do disco: tabela das regras legadas da agenda e coluna com os bytes do PDF público; trava por instantes documentos_publicos

- Aplicador: `scripts/migration-generico-production.cjs` (genérico, lista fechada)
- CONFERIR: `node scripts/migration-generico-production.cjs --conferir 128`
- APLICAR: `node scripts/migration-generico-production.cjs --aplicar-autorizado 128 --backup "<registro-do-backup>"`
- CONFERIR de novo: `node scripts/migration-generico-production.cjs --conferir 128`
- Bloco de Shell: `node scripts/bloco-shell-promocao-production.cjs 128 <CONFERIR|APLICAR> <rotulo>`
- Volta: restaurar o backup ou corrigir para a frente

## Pendências conhecidas deste roteiro

- Nenhum passo foi ensaiado em PostgreSQL real por este lote: os adaptadores novos e o genérico têm só testes com cliente simulado.
- Regra vigente de deploy: sistema em manutenção, código novo implantado primeiro e depois a cadeia inteira de migrations na ordem deste roteiro; a 092–093 vêm antes da 094 e a 094 exige o código novo já no ar (o que vale nesta ordem). Como e quando a árvore com os aplicadores chega ao web de production é decisão do plano de promoção, não deste roteiro.
