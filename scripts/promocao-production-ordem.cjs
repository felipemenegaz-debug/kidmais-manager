/* eslint-disable @typescript-eslint/no-require-imports */
// ORDEM da promoção de staging para production (12/11/2026): só DADOS e funções PURAS. Não conecta em nada, não lê env, não
// roda aplicador nenhum. É roteiro, não autorização: cada passo continua exigindo a autorização própria de Felipe, o backup
// registrado e os pré-requisitos do plano do próprio aplicador (`node <aplicador>` sem argumentos).
//   - a ordem é a do inventário (scripts/production/check-migrations.mjs, approvedFiles), a partir da 089;
//   - a 098 é HISTÓRICA e nunca entra (a 102 e a 108 recusam se ela existir); a 099 e a 105 já estão em production;
//   - o aplicador da 092–094 de produção só tem dois escopos (092-093 e 094): são dois passos, e o 094 exige antes o deploy
//     do código novo (regra do próprio aplicador, scripts/migration-092-094-production.cjs);
//   - 120, 121, 110, 111, 115 e 123 não têm aplicador próprio: passam pelo genérico (scripts/migration-generico-production.cjs);
//   - a 129 (bootstrap) e a 130+ ficam FORA desta cadeia (PELO_REGISTRO): vão por scripts/registro-migrations-banco.cjs;
//   - SEM_APLICADOR: migration no inventário sem aplicador de production. Fica fora da cadeia, que
//     NUNCA termina CONCLUIDA enquanto houver uma: no fim
//     `proximoPasso` devolve PARAR MIGRATION_SEM_APLICADOR com a lista, e cada EXECUTAR já leva `pendentesSemAplicador`;
//   - os adaptadores de 102–103, 104–106, 107–108 e 109 são do OUTRO lote da promoção (PENDENTES_DO_OUTRO_LOTE): este arquivo
//     só aponta o caminho combinado; as flags deles aqui são as do núcleo de cada um.
// Cada passo tem 3 fases, nesta ordem: CONFERIR (só leitura) → APLICAR → CONFERIR_DEPOIS. Qualquer código de saída
// diferente de 0, em qualquer fase, PARA a cadeia (1 recusa antes de conectar, 2 FALHA, 3 RECUSARIA, 4 recusa do bloco de
// Shell; qualquer outro valor ou ausência = parar e ler).
//   node scripts/promocao-production-ordem.cjs            → a ordem, em JSON
//   node scripts/promocao-production-ordem.cjs --roteiro  → docs/PROMOCAO_UNICA_PRODUCTION_20261112.md (texto gerado)
const assert = require('node:assert/strict');

const GENERICO = 'scripts/migration-generico-production.cjs';
/** Únicos aplicadores que podem faltar na árvore deste lote: são entregues pelo outro agente, em outro clone. */
const PENDENTES_DO_OUTRO_LOTE = Object.freeze(['scripts/migration-102-103-production.cjs', 'scripts/migration-104-106-production.cjs',
  'scripts/migration-107-108-production.cjs', 'scripts/migration-109-production.cjs']);
/** Regra de volta: antes de aplicar a 094, o deploy anterior basta; a partir dela, restaurar o backup ou corrigir para a frente. */
const PONTO_SEM_VOLTA_POR_DEPLOY = '094';
const FASES = Object.freeze(['CONFERIR', 'APLICAR', 'CONFERIR_DEPOIS']);

const proprio = (id, escopo, extra = {}) => ({id, situacao: 'APLICAR', migrations: [id], aplicador: `scripts/migration-${id}-production.cjs`,
  conferir: `--conferir-${id}`, aplicar: `--aplicar-${id}-autorizado`, bloco: `node scripts/bloco-shell-${id}.cjs production <CONFERIR|APLICAR> <rotulo>`, escopo, ...extra});
const doMeuLote = (id, escopo) => proprio(id, escopo, {bloco: `node scripts/bloco-shell-promocao-production.cjs ${id} <CONFERIR|APLICAR> <rotulo>`});
const grupo = (id, migrations, escopo, extra = {}) => proprio(id, escopo, {migrations, bloco: 'node scripts/bloco-shell-' + id + '-production.cjs <CONFERIR|APLICAR> <rotulo>', outroLote: true, ...extra});
const generico = (id, escopo) => ({id, situacao: 'APLICAR', migrations: [id], aplicador: 'generico', arquivo: GENERICO, conferir: `--conferir ${id}`, aplicar: `--aplicar-autorizado ${id}`,
  bloco: `node scripts/bloco-shell-promocao-production.cjs ${id} <CONFERIR|APLICAR> <rotulo>`, escopo});
/** 129 (bootstrap) e 130+ saem desta cadeia: vão pelo registro no banco, com fluxo e códigos próprios (sem marcador em disco). */
const REGISTRO = 'scripts/registro-migrations-banco.cjs';
const pelRegistro = (id, escopo) => ({id, situacao: 'PELO_REGISTRO', migrations: [id], aplicador: null, registro: REGISTRO, escopo});
const fora = (id, situacao, escopo) => ({id, situacao, migrations: [id], aplicador: null, escopo});
/** No inventário, sem aplicador de production: bloqueio visível no fim da cadeia (nunca CONCLUIDA), não "já resolvida". */
const semAplicador = (id, escopo) => fora(id, 'SEM_APLICADOR', escopo);
const congelar = p => Object.freeze({...p, migrations: Object.freeze(p.migrations)});

const ORDEM = Object.freeze([
  proprio('089', 'pedidos de cancelamento e devolução da assinatura, com protocolo'),
  proprio('090', 'campanha Fundador em duas fases'),
  proprio('091', 'documento fiscal CPF/CNPJ do contratante'),
  {id: '092-093', situacao: 'APLICAR', migrations: ['092', '093'], aplicador: 'scripts/migration-092-094-production.cjs', conferir: '--conferir-092-093', aplicar: '--aplicar-092-093-autorizado',
    bloco: 'node scripts/bloco-shell-092-094.cjs production <CONFERIR-092-093|APLICAR-092-093> <rotulo>', escopo: 'preço por quantidades cheias (092) e configuração da agenda por unidade (093); recusa se a 094 já estiver presente'},
  {id: '094', situacao: 'APLICAR', migrations: ['094'], aplicador: 'scripts/migration-092-094-production.cjs', conferir: '--conferir-094', aplicar: '--aplicar-094-autorizado',
    bloco: 'node scripts/bloco-shell-092-094.cjs production <CONFERIR-094|APLICAR-094> <rotulo>', escopo: 'capacidade, limite do dia e intervalo na regra de conflito; exige 092 e 093 completas',
    exigeAntes: 'o código NOVO já implantado em production (regra vigente: sistema em manutenção, código novo no ar primeiro, depois a cadeia inteira na ordem; a 092–093 vêm antes da 094 e a 094 exige o código novo, que o aplicador da 092–094 não reconhece sem ele)'},
  proprio('095', 'créditos de IA: carteiras, lotes, extrato, compra avulsa e devolução'),
  proprio('096', 'comprovante da contratação e arquivo das versões dos documentos legais'),
  proprio('097', 'manifestações do direito de arrependimento'),
  fora('098', 'EXCLUIDA', 'salões combinados HISTÓRICA: nunca entra na cadeia; a 102 e a 108 recusam se ela existir (a 108 é a 098 rebaseada)'),
  fora('099', 'JA_APLICADA', 'convites avulsos: já está em production'),
  proprio('100', 'agenda com um salão: troca o corpo de kidmais094_conflito_ocupacao; exige o corpo exato da 094'),
  grupo('102-103', ['102', '103'], 'apresentação do salão (102) e categoria Serviços nos adicionais (103); a 102 recusa a 098'),
  fora('105', 'JA_APLICADA', 'canal MCP por assinatura: já está em production; fica fora do aplicador da 104–106'),
  grupo('104-106', ['104', '106'], 'versão do hash da revisão operacional (104) e salão de preferência do cliente (106); a 105 não entra'),
  grupo('107-108', ['107', '108'], 'reparo da deriva da agenda (107) e salões combinados rebaseados (108); a 108 recusa a 098', {aposBackup: '--drenagem "<registro-da-drenagem>"'}),
  grupo('109', ['109'], 'renovação substituta do B-9; quebra o código anterior: código compatível antes'),
  doMeuLote('114', 'trava da configuração da agenda nos gatilhos da 019 (KD114); sem checks externos, a prova é do núcleo'),
  doMeuLote('112', 'cliente pessoa jurídica; trava clientes pelo tempo da transação'),
  doMeuLote('116', 'franquias de IA por plano e ciclo; CREDITOS_FRANQUIA_PLANO_ATIVO continua desligada'),
  doMeuLote('117', 'atendimento WhatsApp multiempresa; o núcleo recusa com WHATSAPP_ATENDIMENTO_MULTIEMPRESA ligada'),
  proprio('118', 'cota de leitura de documentos da importação de contratos; backup no formato "PITR <AAAA-MM-DDTHH:MMZ> <referencia>"',
    {bloco: 'node scripts/bloco-shell-118-production.cjs <CONFERIR|APLICAR> <rotulo>'}),
  generico('120', 'financeiro P2: liquidações de entradas e reversões de saídas'),
  generico('121', 'financeiro P2: abertura do financeiro e conferências'),
  generico('110', 'pesquisa de satisfação pós-festa'),
  generico('111', 'pesquisa de satisfação: links de avaliação e auditoria; exige a 110'),
  generico('115', 'índice (empresa_id, data_evento) em fechamentos no lugar do índice da 054'),
  generico('123', 'área da família F1: pessoas, links e sessões da área "Minha festa"; exige a 112'),
  // 122 (Funil de oportunidades) DEPOIS da 123 por decisão de Felipe (14/11/2026): Área da família antes do Funil.
  doMeuLote('122', 'funil de oportunidades: ações comerciais, marcos de etapa, resumos diários e perdas; trava marketing_contatos e fechamentos por instantes'),
  // 124 (assinatura do cliente em papel) DEPOIS da 122: substitui dois corpos da 061 (o precheck confere os hashes); cadeia 123 → 122 → 124.
  generico('124', 'assinatura do cliente em papel (PAPEL_CLIENTE): tabela contrato_assinaturas_papel; troca o CHECK de método de aceite e dois corpos da 061'),
  // 125 (área da família F3) DEPOIS da 124: exige a 123; cadeia 123 → 122 → 124 → 125.
  generico('125', 'área da família F3: avisos de pagamento, pendências da família e aviso fixo; troca o CHECK de tipo dos eventos da 123 e gatilhos de autoria'),
  // 126 (escopo MCP clientes:read, etapa 0b) DEPOIS da 125: exige só a 105 (já aplicada); vem ANTES do código da etapa 0b.
  generico('126', 'escopo MCP clientes:read: troca o CHECK de escopos das 3 tabelas OAuth da 105; trava por instantes as 3 tabelas'),
  // 127 (guarda dos clientes, fase 1a) DEPOIS da 126: exige só a 086 e a 060 (já aplicadas); vem ANTES do código que lê marketing_saidas_contato.
  generico('127', 'guarda dos clientes 1a: marca de saída das campanhas por telefone/e-mail, gatilhos e carga inicial; trava por instantes clientes, marketing_contato_preferencias e whatsapp_atendimento_conversas'),
  // 128 (dados fora do disco) DEPOIS da 127: exige só a 021 (já aplicada); vem ANTES do código que lê disponibilidade_config_legada (que tolera a ausência).
  generico('128', 'dados fora do disco: tabela das regras legadas da agenda e coluna com os bytes do PDF público; trava por instantes documentos_publicos'),
  pelRegistro('129', `registro de tentativas no banco: bootstrap único por ${REGISTRO} --ambiente production --aplicar-129-bootstrap-autorizado --backup "<registro-do-backup>"`),
  pelRegistro('130', `pré-reserva manual; aplicar só por ${REGISTRO} --ambiente production --aplicar-130-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('131', `agenda da pré-reserva; exige a 130; aplicar só por ${REGISTRO} --ambiente production --aplicar-131-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('132', `Wall-e fatia 1a: vínculo do contato do funil com a conversa e pendência da captura (o código só captura com ela); exige 082, 085 e, no registro, a 131; aplicar só por ${REGISTRO} --ambiente production --aplicar-132-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('133', `ocupações da agenda por empresa (função nova; o código funciona sem ela); exige a 131; aplicar só por ${REGISTRO} --ambiente production --aplicar-133-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('134', `marca Cliente/Interna da contratante (tabela nova; o código funciona sem ela); exige a 133; aplicar só por ${REGISTRO} --ambiente production --aplicar-134-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('135', `consumo mensal do Wall-e pela Meta (tabela nova + carga do mês sob LOCK); exige a 060; PORTÃO DE DEPLOY: código novo LIVE no web e no worker, nenhum gravador antigo vivo (procedimento do vault; sem a declaração a 135 recusa); exige a 134 no registro; aplicar só por ${REGISTRO} --ambiente production --aplicar-135-autorizado --backup "<registro-do-backup>" --portao-135 "<registro da conferência do deploy>" (o registro faz o SET LOCAL kidmais.portao_135 na transação do corpo; o genérico recusa)`),
  pelRegistro('136', `campanha com destino no site externo (coluna nova com padrão falso; o código funciona sem ela); exige a 085 e, no registro, a 134; aplicar só por ${REGISTRO} --ambiente production --aplicar-136-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('138', `liberação de unidades por empresa pelo painel (tabela nova; o código funciona sem ela); exige, no registro, a 136; aplicar só por ${REGISTRO} --ambiente production --aplicar-138-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('139', `regime de várias unidades por empresa com ATIVAÇÃO FECHADA (tabela vazia com guarda; os predicados da agenda passam a ler o regime e, vazio, devolvem o mesmo; o código não lê a tabela); exige, no registro, a 138; aplicar só por ${REGISTRO} --ambiente production --aplicar-139-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('140', `composição das unidades no regime (U2b para N unidades: empresa no regime habilita qualquer unidade própria menos a principal, que é a unidade nula; o número de unidades fica com o serviço; com o regime vazio nada muda); exige, no registro, a 139; aplicar só por ${REGISTRO} --ambiente production --aplicar-140-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('143', `agenda H-2: minutos "depois" do ajuste do início (coluna nova nula e dois CHECKs; trava configuracao_agenda até o COMMIT: fora do horário de uso); SEQUÊNCIA: 1) código H-2a LIVE em todas as réplicas (web e worker), nenhuma H-1 viva; 2) a 143; 3) só então a H-2b; PISO DE VOLTA depois da 143 = H-2a, nunca a H-1 (a H-1 lê só o "antes": com 0/60 gravado tiraria o +30 e o +60 da disponibilidade); exige a 005 e, no registro, a 136; aplicar só por ${REGISTRO} --ambiente production --aplicar-143-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('144', `áudio do cliente no WhatsApp vira texto (três colunas novas nulas e um gatilho em whatsapp_atendimento_mensagens; o código funciona sem elas); exige a 060 e, no registro, a 143; aplicar só por ${REGISTRO} --ambiente production --aplicar-144-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('145', `comprovante do sinal enviado pela família (duas tabelas novas com gatilhos de guarda; o código funciona sem elas e a função fica desligada sem PRE_RESERVA_COMPROVANTE=on); exige a 130 e a 131 e, no registro, a 136; aplicar só por ${REGISTRO} --ambiente production --aplicar-145-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('147', `Conversions API da Meta por empresa (três tabelas novas: configurações, cursores e eventos; altera fechamentos com UNIQUE (empresa_id, id) e cria índices em pre_reserva_recebimentos, contratos e contrato_versoes; o código funciona sem elas e a função fica desligada sem META_CAPI_EMBUTIDO=on); exige, no registro, a 145; aplicar só por ${REGISTRO} --ambiente production --aplicar-147-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('149', `origem CONVITE_GESTAO no aceite dos textos legais (troca só o CHECK aceites_origem_check da 069, mais largo; o código funciona sem ela e, sem ela, o convite não pede o aceite pela empresa); exige a 069 e, no registro, a 145; aplicar só por ${REGISTRO} --ambiente production --aplicar-149-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('150', `bloqueio só da unidade principal no regime (D1: cria o helper kidmais150_principal_ou_fora e troca o predicado kidmais062_bloqueio_aplica e kidmais062_unidade_ativa(); fora do regime e com o regime vazio nada muda); exige, no registro, a 140; aplicar só por ${REGISTRO} --ambiente production --aplicar-150-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  // 148 DEPOIS da 150: ordem de chegada do inventário (approvedFiles), não a do nome; no registro segue a 150 só por ordem.
  pelRegistro('148', `follow-up comercial pelo MCP (troca o CHECK de escopos das 3 tabelas OAuth, mais largo, com oportunidades:read e oportunidades:write, e cria a coluna oportunidades_acoes.rascunho_followup; trava as 3 tabelas OAuth e oportunidades_acoes por instantes, só catálogo); os dois CHECKs entram NOT VALID e o registro os aceita validados ou não; o VALIDATE CONSTRAINT dos 4 CHECKs (comandos no cabeçalho da migration) é passo SEPARADO, opcional, fora do registro e sem nenhum aplicador, por decisão de Felipe; rollback em fases em database/rollback/20261202_148_*; exige a 122 e a 126 e, no registro, a 150; aplicar só por ${REGISTRO} --ambiente production --aplicar-148-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('151', `fechamento negociado por link, dados (quatro tabelas novas de proposta com gatilhos de guarda e versão publicada imutável; em fechamentos, base_preco com padrão TABELA, proposta_id e proposta_versao_id com CHECK, FK composta e índice único parcial, e origem PROPOSTA_NEGOCIADA; base_preco também na fotografia; trava fechamentos e a fotografia em ACCESS EXCLUSIVE até o COMMIT, com a varredura de validação: fora do horário de uso; o código funciona sem ela); exige a 043, a 053, a 061, a 078 e a 147 e, no registro, a 148; aplicar só por ${REGISTRO} --ambiente production --aplicar-151-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('152', `fbc da Meta CAPI (coluna opcional com CHECK somente para Lead, sem atualização de linhas; ACCESS EXCLUSIVE na fila durante a validação); exige a 147 e, no registro, a 151; aplicar só por ${REGISTRO} --ambiente production --aplicar-152-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('153', `promoções de pagamento por empresa (tabela nova empresa_promocoes_pagamento com gatilho que recusa períodos ativos sobrepostos; nenhuma tabela existente é alterada; o código funciona sem ela); exige a 031 e, no registro, a 152; aplicar só por ${REGISTRO} --ambiente production --aplicar-153-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  // 146 DEPOIS da 153: ordem de chegada do inventário (approvedFiles), não a do número; no registro tem a 150 como antecessora.
  pelRegistro('146', `reserva do horário ao liberar o contrato (F4a: duas tabelas novas, contrato_reservas_horario e contrato_reservas_controle, com gatilhos de guarda e quatro funções kidmais146_; troca os corpos de kidmais094_ocupacoes e kidmais133_ocupacoes_escopo com o ramo RESERVA_CONTRATO; tabela vazia = nada muda na agenda; trava pre_reserva_recebimentos, fechamentos e configuracao_agenda em SHARE UPDATE EXCLUSIVE até o COMMIT; as chaves estrangeiras das tabelas novas pegam SHARE ROW EXCLUSIVE em fechamentos, contratos, contrato_versoes, estabelecimentos, agenda_saloes, configuracao_agenda e memberships (nenhuma aponta para empresas, apesar do cabeçalho da migration), então escritas nessas tabelas esperam até o COMMIT (leitura segue livre); com a chave CONTRATO_RESERVA_AO_LIBERAR desligada o código não grava reserva); exige, no registro, a 150; aplicar só por ${REGISTRO} --ambiente production --aplicar-146-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('154', `promoção como desconto no pacote por data (três colunas novas com padrão em empresa_promocoes_pagamento: percentual no pacote, dias da semana e base festa/fechamento, e uma coluna nova em fechamento_revisoes, desconto_titulo, texto nulo, com o título da cotação da revisão operacional preparada; troca o CHECK de percentuais e o gatilho/função sem sobreposição da 153 pelos da 154; nenhuma linha muda de valor; o código confere o catálogo antes de usar as colunas novas); com ela, a evidência vigente da 153 é o postcheck da 154; exige, no registro, a 153; aplicar só por ${REGISTRO} --ambiente production --aplicar-154-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('155', `sites onde o buffet embute a página pública (tabela nova pagina_embutida_origens, até 3 origens por empresa; nenhuma tabela existente é alterada; o código funciona sem ela e, sem linha, ninguém embute); exige a 031 e, no registro, a 146; aplicar só por ${REGISTRO} --ambiente production --aplicar-155-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('156', `área da família, várias festas do mesmo contratante (em area_familia_sessoes: coluna nova nula origem_sessao_id, validacao_id nulo só com origem, motivos de revogação novos, a prova da 123 só na raiz, gatilhos de filha válida e de cascata, e o corpo novo de kidmais_123_festa_pessoas_validar(); nenhuma linha muda; o código confere o catálogo antes de mostrar a troca de festa); exige, no registro, a 154, e a 123 e a 125 pelo precheck; aplicar só por ${REGISTRO} --ambiente production --aplicar-156-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('157', `eliminação controlada da importação por IA (tabela nova ia_eliminacoes, imutável; colunas eliminado_em e eliminacao_id em ia_documentos, ia_documento_originais, ia_extracoes e ia_importacoes; o conteudo do original passa a aceitar nulo e o UNIQUE do hash vira índice só dos vivos; os gatilhos da 055c e da 064 passam às guardas da 157, que só deixam passar a eliminação feita pela função kidmais_157_eliminar_documento; nenhuma linha muda; o ALTER TABLE pega ACCESS EXCLUSIVE nas tabelas ia_ até o COMMIT; o código com ia_eliminacoes no inventário da exportação é publicado antes); exige a 055c, a 055d, a 061 e a 064 e, no registro, a 155; aplicar só por ${REGISTRO} --ambiente production --aplicar-157-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('158', `eliminação da leitura revisada da importação concluída (duas funções novas, kidmais_158_importacao_concluida e kidmais_158_dados_eliminados; troca os corpos de kidmais_157_e_eliminacao e kidmais_157_eliminar_documento e o CHECK ia_importacoes_eliminacao_check, que passa a aceitar a IMPORTADA marcada sem leitura; nenhuma linha muda; o ALTER TABLE pega ACCESS EXCLUSIVE em ia_importacoes até o COMMIT; sem a 158 a rotina segue como na 157); exige, no registro, a 157; aplicar só por ${REGISTRO} --ambiente production --aplicar-158-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('159', `triagem de oportunidades (troca o CHECK de status, nenhuma linha muda, ACCESS EXCLUSIVE em marketing_contatos até o COMMIT). Exige a 085, a 122 e, no registro, a 158. Aplicar só por ${REGISTRO} --ambiente production --aplicar-159-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('160', `lembrete de aniversário (fidelidade 3b): tabela nova aniversario_lembrete_autorizacoes (FKs RESTRICT, índice único da aberta por criança), oito funções kidmais160_*, gatilhos BEFORE INSERT/UPDATE na tabela nova e AFTER de encerramento técnico em fechamentos, contratos, festas, aniversariantes, contrato_fluxos e clientes, e o CHECK de area_familia_eventos.tipo com LEMBRETE_AUTORIZADO e LEMBRETE_DESLIGADO; nenhuma linha muda; ACCESS EXCLUSIVE em area_familia_eventos e SHARE ROW EXCLUSIVE nas seis tabelas dos gatilhos até o COMMIT. PORTÃO DE DEPLOY: o gatilho em festas muda a assinatura de Festa e um build sem a assinatura da 160 responde 503 no módulo Festa; SEQUÊNCIA: 1) código com a assinatura da 160 (lib/festas/estrutura-016.ts) LIVE em todas as instâncias (web e worker), nenhum build anterior vivo; 2) só então a 160; PISO DE VOLTA depois da 160 = esse código (sem a declaração a 160 recusa). Exige a 123 e a 125 e, no registro, a 159. Aplicar só por ${REGISTRO} --ambiente production --aplicar-160-autorizado --backup "<registro-do-backup>" --portao-160 "<registro da conferência do deploy>" (o registro faz o SET LOCAL kidmais.portao_160 na transação do corpo; o genérico recusa)`),
  pelRegistro('161', `link do cliente na área da família: tabelas novas cliente_links_area (um link ativo por cliente e empresa, só o SHA-256 do token, sem data) e area_familia_link_eventos (trilha só de acréscimo), seis funções kidmais161_*, gatilhos nas duas tabelas novas e AFTER UPDATE OF status em clientes (cadastro mesclado perde o link); nenhuma linha muda; SHARE ROW EXCLUSIVE em clientes e nas tabelas referenciadas até o COMMIT. PORTÃO DE DEPLOY: a exportação completa de um build que não classifica as duas tabelas novas responde 503 assim que elas existem, mesmo com a chave desligada, e com ela no banco o código de acesso da família passa a levar o link que o pediu, formato que um build anterior não confirma; SEQUÊNCIA: 1) código com o inventário da 161 (lib/exportacao/entidades.ts) LIVE em todas as instâncias (web e worker), nenhum build anterior vivo; 2) só então a 161; PISO DE VOLTA depois da 161 = esse código (sem a declaração a 161 recusa), e também depois do rollback da 161: ele exige kidmais.rollback_161_codigo e avisa a hora até a qual esse código fica no ar, para vencerem os códigos de acesso já pedidos. Exige a 123, a 125 e a 156 e, no registro, a 160. Aplicar só por ${REGISTRO} --ambiente production --aplicar-161-autorizado --backup "<registro-do-backup>" --portao-161 "<registro da conferência do deploy>" (o registro faz o SET LOCAL kidmais.portao_161 na transação do corpo; o genérico recusa)`),
  pelRegistro('162', `atribuição de anúncios no WhatsApp: duas tabelas novas vazias (marketing_whatsapp_protocolos, o protocolo opaco de 24 h do clique no site, e whatsapp_atendimento_origens, a origem comprovada da mensagem recebida, que some com ela) e o CHECK marketing_atrib_capturada_tem_campanha, que passa a aceitar CAPTURADO sem campanha só para META_ANUNCIO e GOOGLE no canal WHATSAPP; nenhuma linha muda; ACCESS EXCLUSIVE em marketing_atribuicoes e SHARE ROW EXCLUSIVE nas tabelas referenciadas até o COMMIT; o código confere o catálogo a cada uso e funciona sem ela; exige a 080 e a 085 e, no registro, a 160; aplicar só por ${REGISTRO} --ambiente production --aplicar-162-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('163', `a ocupação da festa avalia a formalização só do contrato dela: troca o corpo de kidmais019_ocupa(uuid), que para festa não confirmada avaliava kidmais019_formalizacao em todos os contratos do sistema a cada chamada; mesmo resultado, assinatura, volatilidade e privilégios; nenhuma linha muda e nenhuma tabela é travada. PORTÃO DE DEPLOY: o módulo Festa e o /api/health conferem o corpo desta função e um build sem o conjunto 163 responde 503; SEQUÊNCIA: 1) código com o conjunto 163 (lib/festas/estrutura-019.ts) LIVE em todas as instâncias (web e worker), nenhum build anterior vivo; 2) só então a 163; PISO DE VOLTA depois da 163 = esse código (sem a declaração a 163 recusa). Exige o conjunto 124 do módulo Festa e, no registro, a 160 (independente da 161 e da 162). Aplicar só por ${REGISTRO} --ambiente production --aplicar-163-autorizado --backup "<registro-do-backup>" --portao-163 "<registro da conferência do deploy>" (o registro faz o SET LOCAL kidmais.portao_163 na transação do corpo; o genérico recusa)`),
  pelRegistro('164', `contrato com a página das assinaturas num arquivo só: contrato_documentos.categoria passa a aceitar CONTRATO_ASSINADO, coluna nova documento_origem_id (FK composta para o contrato da mesma versão, obrigatória só nessa categoria), índice único de um por versão, função kidmais164_contrato_assinado_coerente e gatilho BEFORE INSERT só dessa categoria (mesma versão, revisão e retrato, as duas assinaturas do mesmo documento e os bytes do original preservados); nenhuma linha muda; ACCESS EXCLUSIVE em contrato_documentos até o COMMIT; o código confere o catálogo a cada uso e funciona sem ela; exige a 013 e, no registro, a 162; aplicar só por ${REGISTRO} --ambiente production --aplicar-164-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('165', `ordem fixa das junções na formalização do contrato: ALTER FUNCTION SET join_collapse_limit = 1 em kidmais019_formalizacao(uuid,uuid), kidmais061_conferencia_historica(uuid,uuid) e kidmais124_papel_cliente(uuid,uuid), para o PostgreSQL não gastar a primeira consulta de cada conexão procurando a ordem das junções; nenhum corpo muda (o módulo Festa confere o prosrc: sem portão de deploy), mesmo resultado, dono e privilégios; nenhuma linha muda e nenhuma tabela é travada; exige as definições vigentes da 061 e da 124 e, no registro, a 163 (independente da 161, da 162 e da 164); aplicar só por ${REGISTRO} --ambiente production --aplicar-165-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('167', `equipe da festa (M02-F1): CREATE TABLE prestadores, festa_vagas, festa_designacoes e festa_equipe_eventos (profissionais da empresa, vagas, titulares com histórico e eventos com chave de idempotência por empresa); só cria tabelas novas, com dois gatilhos de conferência só nelas (cadeia festa → contrato → fechamento → empresa), sem mudar tabela existente; nenhuma linha muda; o código roda com e sem a 167 (catálogo) e a tela fica atrás de EQUIPE_ENABLED; exige a 009, a 013, a 016 e a 043 e, no registro, a 165 (independente da 166, de outra frente); aplicar só por ${REGISTRO} --ambiente production --aplicar-167-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('168', `reservas e convites da equipe (M02-F2): CREATE TABLE festa_vaga_reservas, festa_vaga_ofertas, festa_vaga_aceites e festa_equipe_convite_eventos (reservas em ordem por vaga com aprovação pelos termos, oferta com prazo e só o hash do link, aceite imutável e eventos com chave de idempotência por empresa); nas tabelas existentes, quatro gatilhos (AFTER UPDATE em contrato_fluxos e em fechamentos encerram as ofertas abertas quando a festa é remarcada ou muda de unidade ou salão; AFTER UPDATE em festa_vagas desfaz as aprovações quando os termos da vaga mudam; BEFORE UPDATE em festa_designacoes impede trocar empresa, vaga ou profissional da escala citada por um aceite) e a chave única kidmais168_designacoes_aceite_uk (empresa_id, vaga_id, prestador_id, id) em festa_designacoes, com o índice criado na aplicação; nenhuma coluna existente muda; travas até o COMMIT: ACCESS EXCLUSIVE em festa_designacoes (ADD CONSTRAINT UNIQUE: leitura e escrita da escala esperam) e SHARE ROW EXCLUSIVE em contrato_fluxos, fechamentos e festa_vagas (CREATE TRIGGER) e nas referenciadas pelas FKs novas (festa_vagas, festa_designacoes, prestadores, usuarios_administrativos), com lock_timeout de 5 s; sem CONCURRENTLY: o registro aplica o corpo numa transação só (CREATE INDEX CONCURRENTLY não roda em transação) e festa_designacoes é da 167, pequena; aplicar fora do horário de uso; nenhuma linha muda; o código roda com e sem a 168 (catálogo) e a tela fica atrás de EQUIPE_ENABLED; exige a 167 e, no registro, a 167; aplicar só por ${REGISTRO} --ambiente production --aplicar-168-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('169', `regra de equipe por pacote (M02-F1c.1): CREATE TABLE equipe_regras, equipe_regra_faixas, equipe_regra_funcoes e equipe_regra_faixa_funcoes (uma regra por empresa e revisão concreta do pacote, faixas de convidados inclusivas sem sobreposição garantidas pelo banco com EXCLUDE int4range, funções com folga e valor padrão e quantidades por faixa); CREATE EXTENSION IF NOT EXISTS btree_gist (o precheck confere que está disponível e, se ainda não instalada, que quem aplica tem CREATE no banco; o rollback não a remove); na tabela existente, só a chave única de apoio kidmais169_pacotes_empresa_id_uk (empresa_id, id) em pacotes, alvo da FK composta da regra, com o índice criado na aplicação (o id já é a chave primária: nenhuma linha é recusada); nenhuma coluna existente muda; sem funções e sem gatilhos; travas até o COMMIT: ACCESS EXCLUSIVE em pacotes (ADD CONSTRAINT UNIQUE: leitura e escrita dos pacotes esperam) e as das FKs novas nas referenciadas (empresas, usuarios_administrativos, pacotes), com lock_timeout de 5 s; sem CONCURRENTLY: o registro aplica o corpo numa transação só e pacotes é pequena; aplicar fora do horário de uso; nenhuma linha muda; o código roda com e sem a 169 (catálogo) e a tela fica atrás de EQUIPE_ENABLED; exige a 167 e, no registro, a 168; aplicar só por ${REGISTRO} --ambiente production --aplicar-169-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('166', `Pix das parcelas pela conta Asaas do buffet, confirmado com um clique (C1): tabelas novas empresa_pix_provedor, pix_provedor_rotas, parcela_cobrancas_pix, pix_provedor_eventos, pix_a_conferir, pix_cobranca_vistos e pix_conciliacao_rodadas (vazias, RLS forçada nas cinco de empresa), onze funções kidmais166_*, gatilhos de integridade nas tabelas novas e de invalidação AFTER nas tabelas financeiras (parcelas, planos, cronogramas, recebimentos, alocações, estornos, devoluções, ajustes, pagamentos e contratos); pagamento_eventos não muda (sem ator SISTEMA); nenhuma linha muda; travas fortes nas tabelas financeiras até o COMMIT; sem a 166 o código segue como hoje (só o QR estático); chegou depois da 169 (ordem de chegada, não a do nome) e é independente da 167, da 168 e da 169; exige a 013 e a 015 e, no registro, a 169; aplicar só por ${REGISTRO} --ambiente production --aplicar-166-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('170', `recibo da equipe sugerida (M02-F1c.2): troca, com o MESMO nome, o CHECK kidmais167_eventos_tipo_check de festa_equipe_eventos pela lista da 167 mais SUGESTAO_APLICADA (mais largo: toda linha existente continua válida); trava festa_equipe_eventos em ACCESS EXCLUSIVE só durante o ALTER, até o COMMIT; nenhuma coluna, tabela, índice, função ou gatilho muda e nenhuma linha muda; o código roda com e sem a 170 (catálogo; sem ela o botão de criar as vagas sugeridas fica indisponível) e a tela fica atrás de EQUIPE_ENABLED; chegou depois da 166 (ordem de chegada) e é independente dela; exige a 167 e a 169 e, no registro, a 166; aplicar só por ${REGISTRO} --ambiente production --aplicar-170-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('172', `fornecedores da festa (M02-F6): CREATE TABLE fornecedores, festa_fornecimentos e fornecedor_eventos (cadastro de fornecedores por empresa, o que cada um fornece para a festa com valor combinado opcional e situação, e o histórico), com duas funções kidmais172_* e dois gatilhos de conferência só nas tabelas novas (festa pela cadeia festa → contrato → fechamento → empresa); nenhuma tabela, coluna, restrição ou gatilho existente muda; sem conta a pagar; travas até o COMMIT só as das FKs novas nas referenciadas (empresas, festas, usuarios_administrativos), com lock_timeout de 5 s; nenhuma linha muda; o código roda com e sem a 172 (catálogo) e a tela fica atrás de EQUIPE_ENABLED; exige a 009, a 013, a 016 e a 043 e, no registro, a 170; aplicar só por ${REGISTRO} --ambiente production --aplicar-172-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('171', `aplicativo do freelancer (M02-F5a): CREATE TABLE equipe_pessoas (conta única por CPF, sem empresa; menor de 16 recusado e 16 ou 17 só com o responsável), equipe_app_links (link pessoal de 72 h com até 2 ativações, só o hash), equipe_pessoa_vinculos (pessoa ligada ao cadastro do profissional da 167), equipe_app_sessoes (sessão do aparelho de até 30 dias, só o hash) e equipe_app_eventos (histórico); nenhuma função, nenhum gatilho, nenhuma tabela existente alterada e nenhuma linha existente muda; as FKs pedem SHARE ROW EXCLUSIVE em prestadores e usuarios_administrativos durante a criação, até o COMMIT; o código roda com e sem a 171 (catálogo) e as rotas ficam atrás de uma chave desligada por padrão; chegou depois da 172 (ordem de chegada) e é independente dela; exige a 167 e, no registro, a 172; aplicar só por ${REGISTRO} --ambiente production --aplicar-171-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
  pelRegistro('173', `revisões de nome do WhatsApp, tabela whatsapp_revisoes_nome sem mudar tabelas existentes. Exige a 171 no registro. Aplicar só por ${REGISTRO} --ambiente production --aplicar-173-autorizado --backup "<registro-do-backup>" (o genérico recusa)`),
].map(congelar));

/** Só os passos que rodam (sem a 098 excluída nem a 099/105 já aplicadas). */
const passosDe = ordem => ordem.filter(p => p.situacao === 'APLICAR');
const PASSOS = Object.freeze(passosDe(ORDEM));
/** Migrations do inventário sem aplicador de production: a cadeia termina PARADA enquanto houver alguma. */
const idsSemAplicador = ordem => ordem.filter(p => p.situacao === 'SEM_APLICADOR').map(p => p.id);
const PENDENTES_SEM_APLICADOR = Object.freeze(idsSemAplicador(ORDEM));
/** As que vão pelo registro no banco (129 bootstrap e as 130+ marcadas PELO_REGISTRO); uma SEM_APLICADOR nunca está aqui. */
const idsPeloRegistro = ordem => ordem.filter(p => p.situacao === 'PELO_REGISTRO').map(p => p.id);
const IDS_PELO_REGISTRO = Object.freeze(idsPeloRegistro(ORDEM));
const arquivoDe = p => (p.aplicador === 'generico' ? p.arquivo : p.aplicador);
/** Linha de comando de um passo numa fase (o registro do backup entra só no APLICAR). */
function comando(p, fase) {
  assert.ok(FASES.includes(fase), 'FASE_DESCONHECIDA');
  return `node ${arquivoDe(p)} ${fase === 'APLICAR' ? `${p.aplicar} --backup "<registro-do-backup>"${p.aposBackup ? ' ' + p.aposBackup : ''}` : p.conferir}`;
}
/** Regra de volta do passo: 'DEPLOY_ANTERIOR' antes da 094; a partir dela, 'RESTAURAR_BACKUP_OU_CORRIGIR_PARA_A_FRENTE'. */
function volta(id, passos = PASSOS) {
  const i = passos.findIndex(p => p.id === id), corte = passos.findIndex(p => p.id === PONTO_SEM_VOLTA_POR_DEPLOY);
  assert.ok(i >= 0, 'PASSO_DESCONHECIDO');
  return i < corte ? 'DEPLOY_ANTERIOR' : 'RESTAURAR_BACKUP_OU_CORRIGIR_PARA_A_FRENTE';
}
const SIGNIFICADO = Object.freeze({1: 'recusa do aplicador antes de conectar', 2: 'FALHA registrada no marcador (ver a situação do COMMIT)', 3: 'conferência RECUSARIA', 4: 'recusa do bloco de Shell'});
const parar = (motivo, extra = {}) => ({acao: 'PARAR', motivo, ...extra});

/**
 * Função pura: recebe os resultados JÁ obtidos, na ordem em que foram executados — lista de {id, fase, codigo} — e devolve
 * {acao: 'EXECUTAR', id, fase, comando, …} com o próximo, {acao: 'CONCLUIDA'} no fim ou {acao: 'PARAR', motivo, …}.
 * Para em qualquer código diferente do inteiro 0, em resultado fora da sequência (passo ou fase pulados, repetidos ou
 * desconhecidos) e em entrada ilegível. Nunca "pula" um passo: quem decide retomar é Felipe, fora daqui.
 */
function proximoPasso(resultados = [], ordem = ORDEM) {
  if (!Array.isArray(resultados)) return parar('RESULTADOS_ILEGIVEIS');
  const passos = passosDe(ordem), pendentes = idsSemAplicador(ordem);
  const sequencia = passos.flatMap(p => FASES.map(fase => ({p, fase})));
  if (resultados.length > sequencia.length) return parar('RESULTADO_ALEM_DA_CADEIA');
  for (let i = 0; i < resultados.length; i++) {
    const r = resultados[i], {p, fase} = sequencia[i];
    if (r === null || typeof r !== 'object') return parar('RESULTADOS_ILEGIVEIS', {posicao: i});
    if (r.id !== p.id || r.fase !== fase) return parar('FORA_DA_ORDEM', {posicao: i, esperado: {id: p.id, fase}, recebido: {id: r.id, fase: r.fase}});
    if (r.codigo !== 0) return parar('CODIGO_DIFERENTE_DE_ZERO', {id: p.id, fase, codigo: r.codigo, significado: SIGNIFICADO[r.codigo] ?? 'código desconhecido ou ausente: parar e ler a saída',
      volta: volta(p.id, passos), reconciliar: fase === 'CONFERIR' ? null : comando(p, 'CONFERIR')});
  }
  if (resultados.length === sequencia.length) return pendentes.length
    ? parar('MIGRATION_SEM_APLICADOR', {passos: passos.length, pendentes,
      significado: `migration(s) ${pendentes.join(', ')} sem aplicador de production: a promoção NÃO está completa`})
    : {acao: 'CONCLUIDA', passos: passos.length};
  const {p, fase} = sequencia[resultados.length];
  return {acao: 'EXECUTAR', id: p.id, fase, comando: comando(p, fase), aplicador: p.aplicador, escopo: p.escopo, volta: volta(p.id, passos),
    ...(pendentes.length ? {pendentesSemAplicador: pendentes} : {}),
    ...(p.exigeAntes && fase === 'CONFERIR' ? {exigeAntes: p.exigeAntes} : {}), ...(fase === 'APLICAR' ? {exige: 'autorização de Felipe para este passo e backup restaurável registrado'} : {})};
}

/** Texto de docs/PROMOCAO_UNICA_PRODUCTION_20261112.md, gerado só destes dados (o teste confere o arquivo contra isto). */
function roteiro(ordem = ORDEM) {
  const passos = passosDe(ordem);
  const L = ['# Promoção única staging → production (roteiro de 12/11/2026)', '',
    '> Gerado por `node scripts/promocao-production-ordem.cjs --roteiro`. Não editar à mão: mudar os dados em `scripts/promocao-production-ordem.cjs` e gerar de novo (o teste confere).', '',
    '**Isto é um roteiro, não uma autorização.** Nada aqui foi executado em production nem em staging. Cada passo continua exigindo, na hora: a autorização específica de Felipe, o backup restaurável registrado (dump conferido + PITR; export funcional não substitui) e os pré-requisitos do plano do próprio aplicador (`node <aplicador>`, sem argumentos, imprime o plano sem conectar).', '',
    '## Regras da cadeia', '',
    '- Onde: Web Shell do web de production (`srv-dak77m2d0e5s73b8rkkg`), com a árvore implantada trazendo os aplicadores, os núcleos e os SQL. Os blocos de Shell conferem o sha256 de cada arquivo implantado antes de rodar.',
    '- Cada passo tem três fases, nesta ordem: **CONFERIR** (só leitura) → **APLICAR** (uma vez; marcador exclusivo no disco persistente) → **CONFERIR** de novo.',
    '- **Qualquer código de saída diferente de 0 para a cadeia.** Não repetir o passo, não seguir para o próximo: copiar a saída e o marcador e decidir com Felipe. `proximoPasso()` deste script devolve PARAR nesses casos.',
    '- A 098 é histórica e **nunca** entra (a 102 e a 108 recusam se ela existir). A 099 e a 105 já estão em production.',
    `- As PELO_REGISTRO (${idsPeloRegistro(ordem).join(', ')}) ficam **fora desta cadeia**: bootstrap da 129 e cada uma das outras só por \`${REGISTRO}\`, com o registro de tentativas no banco no lugar do marcador em disco; o genérico recusa aplicá-las (ID_PELO_REGISTRO).`,
    `- **SEM_APLICADOR** (${idsSemAplicador(ordem).join(', ') || 'nenhuma'}): enquanto houver migration sem aplicador de production, a cadeia **não termina CONCLUIDA**. Depois do último passo, \`proximoPasso()\` devolve PARAR MIGRATION_SEM_APLICADOR com a lista, e a promoção fica incompleta até Felipe decidir.`,
    '- O aplicador da 092–094 de production tem dois escopos: 092-093 e 094. O 094 exige antes o deploy do código novo.',
    `- Os adaptadores de ${PENDENTES_DO_OUTRO_LOTE.map(a => '`' + a + '`').join(', ')} são do outro lote desta promoção: os comandos deles abaixo usam as flags do núcleo e precisam ser conferidos contra o adaptador entregue.`, '',
    '## Colagem interrompida de um bloco de Shell', '',
    'Os blocos de Shell de production desligam a colagem com colchetes (bracketed paste) do readline na primeira linha, guardam o valor anterior na variável `__kmbp` e o restauram na última. Se o bloco for colado pela metade (prompt `>`) e cancelado com Ctrl-C, essa última linha não roda: a colagem com colchetes fica desligada e `__kmbp` fica na sessão. O aplicador não rodou. Antes de colar de novo o MESMO bloco, inteiro, restaurar e limpar com:', '',
    '```bash', '[ -z "$__kmbp" ] || bind "set enable-bracketed-paste $__kmbp" 2>/dev/null; unset __kmbp', '```', '',
    'É o mesmo comando do fim dos blocos. Com `__kmbp` vazia (cancelado antes da primeira linha, ou bloco que não guarda o valor) ele não muda nada; para religar à mão: `bind \'set enable-bracketed-paste on\'`. Na dúvida, fechar o Shell e abrir outro tem o mesmo efeito. Se a colagem chegou a imprimir alguma saída do aplicador, tratar como passo executado: ler a saída e rodar o CONFERIR do passo antes de qualquer decisão.', '',
    '## O que cada resultado significa', '',
    '| Código | Significado | O que fazer |', '|---|---|---|',
    '| 0 | PLANO, PRONTA_PARA_APLICAR, APLICADA_POSTCHECK_PASS ou JA_APLICADA (conferência PASS) | seguir para a próxima fase |',
    '| 1 | recusa do aplicador ANTES de conectar (alvo, disco, backup, argumentos, marcador de tentativa anterior, chave ligada na 117) | parar; nada foi enviado ao banco |',
    '| 2 | FALHA registrada no marcador | parar; ler `commit`/`commits` na saída e rodar o CONFERIR do passo antes de qualquer decisão |',
    '| 3 | conferência RECUSARIA | parar; ler o motivo; nada foi escrito |',
    '| 4 | recusa do bloco de Shell (arquivo divergente, backup não informado, destino) | parar; o aplicador não rodou |',
    '| outro ou sem a linha `CODIGO_SAIDA_BLOCO` | linha perdida, sinal ou colagem incompleta | parar e ler |', '',
    'Situação do COMMIT numa FALHA: `NAO_COMMITADA` (o COMMIT nunca foi enviado: nada aplicado), `CONFIRMADO` (aplicado; a falha veio depois), `DESFEITA_PELO_SERVIDOR` (o servidor recusou o COMMIT: nada aplicado) e `INDETERMINADO` (sem resposta do COMMIT: só o CONFERIR diz se aplicou). Em todos os casos o marcador impede a repetição; retomar exige decisão de Felipe e o marcador anterior renomeado, nunca apagado.', '',
    '## Regra de volta', '',
    `- **Antes da ${PONTO_SEM_VOLTA_POR_DEPLOY}** (passos ${passos.filter(p => volta(p.id, passos) === 'DEPLOY_ANTERIOR').map(p => p.id).join(', ')}): voltar ao deploy anterior basta.`,
    `- **Da ${PONTO_SEM_VOLTA_POR_DEPLOY} em diante**: restaurar o backup registrado ou corrigir para a frente. O down de cada migration (\`database/rollback/\`) nunca é executado pelos aplicadores e só vale com autorização própria e nas condições do próprio arquivo.`, '',
    '## Fora da cadeia', '', '| Migration | Situação | Motivo |', '|---|---|---|',
    ...ordem.filter(p => p.situacao !== 'APLICAR').map(p => `| ${p.id} | ${p.situacao} | ${p.escopo} |`), '',
    '## Ordem e comandos', ''];
  passos.forEach((p, i) => {
    L.push(`### ${i + 1}. ${p.id} — ${p.escopo}`, '');
    if (p.exigeAntes) L.push(`**Antes deste passo:** ${p.exigeAntes}.`, '');
    L.push(`- Aplicador: \`${arquivoDe(p)}\`${p.aplicador === 'generico' ? ' (genérico, lista fechada)' : ''}${p.outroLote ? ' — **do outro lote; conferir as flags contra o adaptador entregue**' : ''}`,
      `- CONFERIR: \`${comando(p, 'CONFERIR')}\``, `- APLICAR: \`${comando(p, 'APLICAR')}\``, `- CONFERIR de novo: \`${comando(p, 'CONFERIR_DEPOIS')}\``,
      `- Bloco de Shell: ${p.bloco ? '`' + p.bloco + '`' : 'gerador de production a cargo do outro lote'}`,
      `- Volta: ${volta(p.id, passos) === 'DEPLOY_ANTERIOR' ? 'deploy anterior basta' : 'restaurar o backup ou corrigir para a frente'}`, '');
  });
  L.push('## Pendências conhecidas deste roteiro', '',
    '- Nenhum passo foi ensaiado em PostgreSQL real por este lote: os adaptadores novos e o genérico têm só testes com cliente simulado.',
    '- Regra vigente de deploy: sistema em manutenção, código novo implantado primeiro e depois a cadeia inteira de migrations na ordem deste roteiro; a 092–093 vêm antes da 094 e a 094 exige o código novo já no ar (o que vale nesta ordem). Como e quando a árvore com os aplicadores chega ao web de production é decisão do plano de promoção, não deste roteiro.', '');
  return L.join('\n');
}

if (require.main === module) {
  if (process.argv[2] === '--roteiro') process.stdout.write(roteiro());
  else console.log(JSON.stringify({ordem: ORDEM, pontoSemVoltaPorDeploy: PONTO_SEM_VOLTA_POR_DEPLOY, pendentesDoOutroLote: PENDENTES_DO_OUTRO_LOTE}, null, 2));
}
module.exports = {IDS_PELO_REGISTRO, ORDEM, PASSOS, PENDENTES_SEM_APLICADOR, FASES, GENERICO, REGISTRO, PENDENTES_DO_OUTRO_LOTE, PONTO_SEM_VOLTA_POR_DEPLOY, SIGNIFICADO, comando, volta, proximoPasso, roteiro, semAplicador};
