/* eslint-disable @typescript-eslint/no-require-imports */
// Aplicador GENÉRICO de PRODUÇÃO para as migrations da promoção de 12/11/2026 que não têm aplicador próprio: 120, 121, 110,
// 111, 115, 123, 124, 125, 126, 127, 128, 130 e 131 (nessa ordem, a do inventário; scripts/promocao-production-ordem.cjs). SOMENTE no PostgreSQL do web de produção,
// no Web Shell do srv-dak77m2d0e5s73b8rkkg, DEPOIS do deploy de uma árvore que traga este arquivo e os SQL.
//   - LISTA FECHADA neste arquivo: para cada id, o sha256 (LF) fixado do precheck, da migration e do postcheck, e as
//     SENTINELAS do estado — os mesmos objetos que o precheck da própria migration usa para dizer "já presente" (o teste
//     confere cada nome contra o texto do precheck). Fora da lista = recusa antes de qualquer conexão;
//   - estado só pelo catálogo: nenhuma sentinela = ausente; todas (e as removidas ausentes) = presente; outro = PARCIAL
//     (recusa). A 115 é idempotente por desenho (CREATE INDEX IF NOT EXISTS + DROP INDEX IF EXISTS, e o precheck aceita os
//     dois estados): nela o estado intermediário (índice novo criado e o antigo ainda presente) é aplicável;
//   - alvo, identidade (TLS e rede privada provados no servidor) e disco de scripts/conexao-production.cjs, com a rigidez dos
//     adaptadores recentes (PG* herdadas, `?`/`#`, caracteres de controle, configuração explícita);
//   - CONFERIR: tudo em BEGIN TRANSACTION READ ONLY; ausente → precheck; presente → postcheck. Não grava no banco nem no disco;
//   - APLICAR: exige o registro de backup; marcador exclusivo no disco persistente (migration-<id>.json); UMA transação:
//     precheck → corpo da migration (sem o BEGIN e sem o COMMIT do arquivo) → postcheck → COMMIT só com tudo PASS → estado
//     relido (presente) → postcheck de novo em READ ONLY;
//   - falha de check = erro do servidor (todo precheck/postcheck destas migrations sinaliza por RAISE EXCEPTION; 120, 121, 123, 124 e 125
//     terminam com uma linha `aprovado`: se vier diferente de true, também é falha), como no precedente por manifesto
//     (scripts/migrations-lancamento-production.cjs), que roda os checks e deixa a exceção abortar a transação;
//   - situação do COMMIT como nos aplicadores recentes (regra da 109–118, a função é a do núcleo da 118): falha antes do
//     COMMIT = NAO_COMMITADA; falha NO COMMIT = DESFEITA_PELO_SERVIDOR (SQLSTATE de resposta fora de 08/57/58/XX e ≠ 40003)
//     ou INDETERMINADO; COMMIT respondido como ROLLBACK = DESFEITA_PELO_SERVIDOR;
//   - códigos: 0 PLANO/CONFERIDO/PASS; 1 recusa antes de conectar; 2 FALHA registrada; 3 conferência RECUSARIA.
// Privilégios: lista declarada por id neste arquivo (privilegios: CREATE no schema public, posse das tabelas e funções existentes que
// a migration altera ou em que cria índice/gatilho/FK, REFERENCES nas tabelas referenciadas), lida do SQL de cada migration e
// conferida pelo teste contra o texto do SQL. Consulta só de leitura no catálogo (has_schema_privilege, has_table_privilege,
// pg_has_role sobre relowner/proowner): CONFERIR devolve RECUSARIA (3) com o nome do que falta; APLICAR recusa ANTES do marcador
// (conexão própria só de leitura) e de novo antes da transação. A proteção transacional continua: o que escapar da guarda falha
// DENTRO da transação = NAO_COMMITADA, nada fica aplicado. Nunca executa o down de nenhuma delas.
//   node scripts/migration-generico-production.cjs                                                     → plano, sem conexão
//   node scripts/migration-generico-production.cjs --conferir <id>                                     → somente leitura
//   node scripts/migration-generico-production.cjs --aplicar-autorizado <id> --backup "<registro>"     → uma vez por id
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {lerRevisado} = require('./migration-092-094-comum.cjs');
const {commitNaFalha} = require('./migration-118-comum.cjs');
const prd = require('./conexao-production.cjs');

const FLAG_CONFERIR = '--conferir';
const FLAG_APLICAR = '--aplicar-autorizado';
const FLAG_BACKUP = '--backup';
const ALVO = prd.ALVO;
const DIR = prd.pastaRegistro('promocao-generico-producao');
const SQL_IDENTIDADE = prd.SQL_IDENTIDADE;
const PG_HERDADAS_RECUSADAS = prd.PG_HERDADAS_RECUSADAS;

const tabela = t => [t, `to_regclass('public.${t}') IS NOT NULL`];
const funcao = f => [f, `to_regprocedure('public.${f}') IS NOT NULL`];
/** Sentinela de corpo (150, Astra r2 C1): EXISTS sobre pg_proc pelo OID da assinatura e pelo sha256 do pg_get_functiondef sem CR;
 * assinatura ausente dá falso (to_regprocedure nulo não casa com nenhum OID), nunca NULL. */
const corpo = (rotulo, f, hash) => [rotulo, `EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.${f}') AND encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex') = '${hash}')`];
const restricao = c => [c, `EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${c}')`];
const restricaoNaTabela = (t, c) => [c, `EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.${t}') AND conname = '${c}')`];
/** Sentinela da 126: o par (tabela, restrição) com a definição EXATA da 126, CHECK e validada (não basta conter clientes:read). */
const DEF_ESCOPOS_126 = "CHECK ((((cardinality(escopos) >= 1) AND (cardinality(escopos) <= 4)) AND (escopos <@ ARRAY[''agenda:read''::text, ''financeiro:read''::text, ''conhecimento:read''::text, ''clientes:read''::text])))";
const escopoComClientes = c => [c, `EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.${c.replace(/_escopos_check$/, '')}') AND conname = '${c}' AND contype = 'c' AND convalidated AND pg_get_constraintdef(oid) = '${DEF_ESCOPOS_126}')`];
/** Sentinela da 149: o CHECK de origem de aceites_documentos_legais com a definição EXATA da 149, validado (o nome existe desde a 069). */
const DEF_ORIGEM_149 = "CHECK ((origem = ANY (ARRAY[''CADASTRO''::text, ''NOVA_EMPRESA''::text, ''CONVITE_GESTAO''::text])))";
const origemComConvite = c => [c, `EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.aceites_documentos_legais') AND conname = '${c}' AND contype = 'c' AND convalidated AND pg_get_constraintdef(oid) = '${DEF_ORIGEM_149}')`];
/**
 * Sentinela da 148: os CHECKs dela entram NOT VALID por desenho (sem varredura sob a trava da migration), e validar é passo posterior
 * opcional, fora do aplicador. Por isso NÃO pede convalidated nem compara pg_get_constraintdef (que ganha " NOT VALID" no fim): confere
 * nome, tabela, tipo, a expressão exata (pg_get_expr, a mesma do postcheck da 148) e que o CHECK está em vigor; validado ou não, conta.
 */
const DEF_ESCOPOS_148 = "(((cardinality(escopos) >= 1) AND (cardinality(escopos) <= 6)) AND (escopos <@ ARRAY[''agenda:read''::text, ''financeiro:read''::text, ''conhecimento:read''::text, ''clientes:read''::text, ''oportunidades:read''::text, ''oportunidades:write''::text]))";
const DEF_RASCUNHO_148 = '(length(rascunho_followup) <= 1000)';
const checkEmVigor = (t, c, expr) => [c, `EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = to_regclass('public.${t}') AND c.conname = '${c}' AND c.contype = 'c' ` +
  `AND coalesce((to_jsonb(c) ->> 'conenforced')::boolean, true) AND pg_get_expr(c.conbin, c.conrelid) = '${expr}')`];
const escopoComOportunidades = t => checkEmVigor(t, `${t}_escopos_check`, DEF_ESCOPOS_148);
const coluna = (t, c) => [`${t}.${c}`, `EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${t}' AND column_name = '${c}')`];
const congelar = o => Object.freeze({...o, arquivos: Object.freeze(o.arquivos.map(a => Object.freeze(a))), criados: Object.freeze(o.criados), removidos: Object.freeze(o.removidos ?? []),
  proibidos: Object.freeze(o.proibidos ?? []), origem: Object.freeze(o.origem ?? []),
  privilegios: Object.freeze({criaNoSchema: o.privilegios.criaNoSchema, alteradas: Object.freeze(o.privilegios.alteradas), funcoes: Object.freeze(o.privilegios.funcoes),
    referenciadas: Object.freeze(o.privilegios.referenciadas), executadas: Object.freeze(o.privilegios.executadas ?? []),
    bloqueadas: Object.freeze(o.privilegios.bloqueadas ?? []), lidas: Object.freeze(o.privilegios.lidas ?? [])})});
/** LISTA FECHADA: [etapa, arquivo, sha256 do conteúdo com CRLF normalizado para LF]. */
const MIGRATIONS = Object.freeze({
  '120': congelar({escopo: 'financeiro P2: liquidações de entradas e reversões de saídas (aditiva; exige a 052)',
    arquivos: [['precheck', 'database/checks/20261109_120_precheck.sql', '9dfc0577c0861e303a0b9b254eb63accb621de238c5493bdd45e9e7632c8f0ad'],
      ['migration', 'database/migrations/20261109_120_financeiro_movimentos.sql', '6d2a4e54581f41bf65723ddca2bfd7f41c92cf475438c8cdb3d2ee5baf6f084c'],
      ['postcheck', 'database/checks/20261109_120_postcheck.sql', '5b5376fa562d4249d4c237d11c029dfb193c05b40f0b67726af3b4405c26a7e9']],
    criados: [tabela('financeiro_entradas_liquidacoes'), tabela('financeiro_saidas_reversoes'),
      restricao('financeiro_entradas_manuais_empresa_uk'), restricao('financeiro_saidas_empresa_uk')],
    privilegios: {criaNoSchema: true, alteradas: ['financeiro_entradas_manuais', 'financeiro_saidas'], funcoes: [],
      referenciadas: ['empresas', 'financeiro_entradas_manuais', 'financeiro_saidas']}}),
  '121': congelar({escopo: 'financeiro P2: abertura do financeiro e conferências, só de acréscimo (aditiva; exige empresas e a 052)',
    arquivos: [['precheck', 'database/checks/20261109_121_precheck.sql', '24e786410f669905260fa9d641c14b6bc01a4440a9b2ce6bffd713c52e1e1860'],
      ['migration', 'database/migrations/20261109_121_financeiro_abertura.sql', 'f9fd4c5e717e2c02440cc3d23e5a9298100fa8baf6d804cc6d9cf2f3c0900479'],
      ['postcheck', 'database/checks/20261109_121_postcheck.sql', '7bbd85fd52841b1bbdc2157155a8368d349de1ec7ba1d28e2f35bb35789b7423']],
    criados: [tabela('financeiro_aberturas'), tabela('financeiro_abertura_conferencias'), funcao('kidmais_121_somente_acrescimo()')],
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas']}}),
  '110': congelar({escopo: 'pesquisa de satisfação pós-festa (PS-1; exige 043, 054 e 086)',
    arquivos: [['precheck', 'database/checks/20261030_110_precheck.sql', 'd6bee1250665f9d0b3ae0c607ba26e275c307b74927b5507a0a929d377fcd1c5'],
      ['migration', 'database/migrations/20261030_110_satisfacao_pesquisa.sql', '8e9a9a714f6ccf1139042fd8cf8b3029ea18abc3fd8ff569e85d0e9fe69c2439'],
      ['postcheck', 'database/checks/20261030_110_postcheck.sql', 'b04dccb7cd8aafd8973a06ebb1a84717fbbe1a9f16e68c51b621e8a91f063744']],
    criados: [tabela('satisfacao_envios'), tabela('satisfacao_respostas'), tabela('satisfacao_entregas'), funcao('kidmais110_envio_guarda()'),
      coluna('marketing_automacao_regras', 'canais')],
    privilegios: {criaNoSchema: true, alteradas: ['marketing_automacao_regras', 'marketing_automacao_execucoes'], funcoes: ['kidmais086_execucao_tenant()'],
      referenciadas: ['clientes', 'empresas', 'estabelecimentos', 'fechamentos', 'marketing_automacao_execucoes', 'membership_estabelecimentos', 'memberships', 'usuarios_administrativos']}}),
  '111': congelar({escopo: 'pesquisa de satisfação: links de avaliação e auditoria só de acréscimo (PS-3; exige a 110 e PostgreSQL 15+)',
    arquivos: [['precheck', 'database/checks/20261031_111_precheck.sql', '483640b99a5a09729240dd19476b217e19ca26ce4abcc15b5b4d401bec7bb4a1'],
      ['migration', 'database/migrations/20261031_111_satisfacao_links_auditoria.sql', '030d564ff067b45fc789ca4a57f5fa99b52be234546f92494eba63b2c2e57c60'],
      ['postcheck', 'database/checks/20261031_111_postcheck.sql', 'c97fbc56872a880b705645ea3b8f83a778f5e07e90c05b2b7e895a146daf60f1']],
    criados: [tabela('satisfacao_links_avaliacao'), tabela('satisfacao_auditoria'), funcao('kidmais111_link_guarda()'),
      funcao('kidmais111_auditoria_somente_insercao()'), funcao('kidmais111_auditoria_coerencia()')],
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas', 'estabelecimentos', 'satisfacao_tarefas', 'usuarios_administrativos']}}),
  '115': congelar({escopo: 'índice (empresa_id, data_evento) em fechamentos no lugar do índice da 054 (PS-4; a criação bloqueia escritas em fechamentos enquanto dura)',
    idempotente: true,
    arquivos: [['precheck', 'database/checks/20261103_115_precheck.sql', '61d6f61e69b993e68ee2564ef9a8c6618afe2b64b742a522ef792b224b485f23'],
      ['migration', 'database/migrations/20261103_115_fechamentos_empresa_data.sql', '35e971aaa4b089331324eb198309bbd7055cf4ec265263b803b6aaa3b39dc79e'],
      ['postcheck', 'database/checks/20261103_115_postcheck.sql', '112a2e3995ba02896ca071316dc8e9aa44d0eac6f5fc2e94a3d8e695a5eec201']],
    criados: [tabela('fechamentos_115_empresa_data_idx')], removidos: [tabela('fechamentos_054_empresa_idx')],
    // CREATE INDEX e DROP INDEX exigem ser dono da tabela; o índice nasce no schema da tabela (sem CREATE no schema public).
    privilegios: {criaNoSchema: false, alteradas: ['fechamentos'], funcoes: [], referenciadas: []}}),
  '123': congelar({escopo: 'área da família F1: pessoas, links e sessões da área "Minha festa" e finalidade AREA_FAMILIA nas validações de identidade (aditiva; exige 010, 016 e 112)',
    arquivos: [['precheck', 'database/checks/20261114_123_precheck.sql', '564f948d671f3d9e07b1b3e79e9ed07fc3b6a08bdc7a52a47f0ed36e6c671436'],
      ['migration', 'database/migrations/20261114_123_area_familia.sql', '17c4b92f088bd4032dfa1debc6b5ec7e71d4ea8176ac4ba784f4b598ee5ea752'],
      ['postcheck', 'database/checks/20261114_123_postcheck.sql', '8a28fc4f99c1c795ce116ba7d349b44aca7d790e951e5d7bcca0461e709502d8']],
    criados: [tabela('festa_pessoas'), tabela('festa_links_area'), tabela('area_familia_sessoes'), tabela('limites_contadores'), tabela('area_familia_eventos'),
      coluna('validacoes_identidade_cliente', 'festa_pessoa_id'), coluna('validacoes_identidade_cliente', 'consumido_por_area_sessao_id')],
    // Gatilhos em clientes e contratos e ALTER/índices/gatilho em validacoes_identidade_cliente exigem a posse dessas tabelas.
    // CREATE TRIGGER … EXECUTE FUNCTION kidmais_set_atualizado_em() (função que já existe) exige EXECUTE nela.
    privilegios: {criaNoSchema: true, alteradas: ['clientes', 'contratos', 'validacoes_identidade_cliente'], funcoes: [], executadas: ['kidmais_set_atualizado_em()'],
      referenciadas: ['clientes', 'empresas', 'festas', 'usuarios_administrativos', 'validacoes_identidade_cliente']}}),
  '124': congelar({escopo: 'assinatura do cliente em papel: contrato_assinaturas_papel, método PAPEL_CLIENTE e formalização/validação da 061 ampliadas (aditiva; exige 061, 122 e 123)',
    arquivos: [['precheck', 'database/checks/20261115_124_precheck.sql', '43cb4b3cc846b9e58dace6ca9da281a7437359adaba847a9b2cf32a4bc1cd237'],
      ['migration', 'database/migrations/20261115_124_assinatura_papel_cliente.sql', 'a54c30c1f18200c8f1724334a961a8444f1cbe6f1d1f0ffd0fb53cefcadff8d9'],
      ['postcheck', 'database/checks/20261115_124_postcheck.sql', 'e6d9cf8f3be17db9252451266bb8dcd0bcf2a119de5ad55a825ecfb37fa9e684']],
    criados: [tabela('contrato_assinaturas_papel'), funcao('kidmais124_papel_cliente(uuid,uuid)'), funcao('kidmais124_validar_registro_papel()')],
    // Troca do CHECK de método em contrato_versoes exige a posse dela; CREATE OR REPLACE das duas funções da 061 exige a posse delas.
    privilegios: {criaNoSchema: true, alteradas: ['contrato_versoes'], funcoes: ['kidmais019_formalizacao(uuid,uuid)', 'kidmais_validar_fluxo_contrato()'],
      referenciadas: ['contrato_versoes', 'contratos', 'empresas', 'memberships', 'usuarios_administrativos']}}),
  '125': congelar({escopo: 'área da família F3: avisos de pagamento, pendências da família, aviso fixo do buffet, tipos novos de evento e autoria pela família (aditiva; exige 123)',
    arquivos: [['precheck', 'database/checks/20261115_125_precheck.sql', '270c66124d01eed656ede7f9249b97d419b3bc0dc514cff306a51dae595a5c65'],
      ['migration', 'database/migrations/20261115_125_area_familia_acoes.sql', 'dff9af31c012f73074f8294eb830a1009ce9e1fc7a19b5cacb4daa93cf015e37'],
      ['postcheck', 'database/checks/20261115_125_postcheck.sql', 'f0f6ab83c0e9b71c851b35257803c627f0e4fee82cc39fb10ec461af5ec4431c']],
    criados: [tabela('area_familia_avisos_pagamento'), tabela('festa_pendencias_familia'), tabela('area_familia_aviso_empresa')],
    // CHECK de tipo e gatilho em area_familia_eventos e gatilhos de autoria em festa_pessoas e festa_links_area exigem a posse dessas tabelas.
    // Gatilhos de atualizado_em em kidmais_set_atualizado_em() (função que já existe) exigem EXECUTE nela (achado P3 do Astra em c71bae8a).
    privilegios: {criaNoSchema: true, alteradas: ['area_familia_eventos', 'festa_links_area', 'festa_pessoas'], funcoes: [], executadas: ['kidmais_set_atualizado_em()'],
      referenciadas: ['empresas', 'festa_pendencias', 'festa_pessoas', 'pagamento_parcelas', 'usuarios_administrativos']}}),
  '126': congelar({escopo: 'escopo MCP clientes:read: troca o CHECK de escopos das 3 tabelas OAuth da 105 (1 a 4 escopos; exige 105; não cria objeto)',
    arquivos: [['precheck', 'database/checks/20261118_126_precheck.sql', '815b2b00ddfc725295729c72e60f1e72e33aec1aa1b5b342062a7884ebc1d1a3'],
      ['migration', 'database/migrations/20261118_126_mcp_escopo_clientes.sql', '4319b2ca2382bc863b6d143ed851b804d3ff6416dabbca3c6df17f19357e5f30'],
      ['postcheck', 'database/checks/20261118_126_postcheck.sql', 'f1d2ca3f5dc4b1b936b66739ac66ecfe4fc52017d252caf1a5c44fae135a114f']],
    // A 126 não cria objeto: as sentinelas são os 3 CHECKs pela DEFINIÇÃO (com clientes:read = presente; o nome existe desde a 105).
    criados: ['mcp_oauth_pedidos_escopos_check', 'mcp_oauth_concessoes_escopos_check', 'mcp_oauth_tokens_escopos_check'].map(escopoComClientes),
    // DROP/ADD CONSTRAINT nas 3 tabelas da 105 exige a posse delas; nada novo no schema.
    privilegios: {criaNoSchema: false, alteradas: ['mcp_oauth_concessoes', 'mcp_oauth_pedidos', 'mcp_oauth_tokens'], funcoes: [], referenciadas: []}}),
  '127': congelar({escopo: 'guarda dos clientes, fase 1a: marca de saída das campanhas por telefone/e-mail (marketing_saidas_contato), gatilhos e carga inicial (aditiva; exige 086 e 060)',
    arquivos: [['precheck', 'database/checks/20261119_127_precheck.sql', '98e697308dc222a369763827b845118dc9bce6faf9fe9b196c20899c441402d6'],
      ['migration', 'database/migrations/20261119_127_marketing_saidas_contato.sql', 'edefb4d1c57e47ca261a41c66d07d5d0e87fc574ea6edd57b794416179a84e12'],
      ['postcheck', 'database/checks/20261119_127_postcheck.sql', 'fa15543275354145876e952620036ef3eed048d33784f0bccb696b259c83446c']],
    // Sentinelas = o que o precheck da 127 usa para dizer "já presente": a tabela e a função do e-mail canônico.
    criados: [tabela('marketing_saidas_contato'), funcao('kidmais127_email(text)')],
    // Gatilhos novos em clientes, marketing_contato_preferencias e whatsapp_atendimento_conversas exigem a posse delas; todas as funções dos gatilhos são criadas pela 127.
    privilegios: {criaNoSchema: true, alteradas: ['clientes', 'marketing_contato_preferencias', 'whatsapp_atendimento_conversas'], funcoes: [],
      referenciadas: ['clientes', 'empresas', 'usuarios_administrativos']}}),
  '128': congelar({escopo: 'dados fora do disco: regras legadas da agenda (disponibilidade_config_legada) e bytes do PDF público (documentos_publicos.conteudo) no banco (aditiva; exige a 021)',
    arquivos: [['precheck', 'database/checks/20261120_128_precheck.sql', 'c93295f01730b883b62ce39d7affcedd39b878887b80ea6999dd81e2fe10cf44'],
      ['migration', 'database/migrations/20261120_128_dados_fora_do_disco.sql', '3c9b2825d063d67afce998baf5200ac19085000c27bc82156d39abb9007f0a5e'],
      ['postcheck', 'database/checks/20261120_128_postcheck.sql', 'ca96b35c5c2b22c14d36952b303080b19c8ce2ce0959df6fd792324b78e79c42']],
    // Sentinelas = o que o precheck da 128 usa para dizer "já presente": a tabela e a coluna conteudo.
    criados: [tabela('disponibilidade_config_legada'), coluna('documentos_publicos', 'conteudo')],
    // ADD COLUMN e ADD CONSTRAINT em documentos_publicos exigem a posse dela; a tabela nova não referencia ninguém.
    privilegios: {criaNoSchema: true, alteradas: ['documentos_publicos'], funcoes: [], referenciadas: []}}),
  '130': congelar({escopo: 'pré-reserva manual: configuração, aceites e recebimentos; os índices únicos bloqueiam escritas em fechamentos e contratos durante a instalação',
    arquivos: [['precheck', 'database/checks/20261120_130_precheck.sql', '53f95ec68a5ce4aeaebda793dc5de0400851c578191541da7a8b8a39b9356c4b'],
      ['migration', 'database/migrations/20261120_130_pre_reserva_manual.sql', 'f1333015ac9ac692f24e04d6a6fd381fba0c0b8432674863e56a97c918141411'],
      ['postcheck', 'database/checks/20261120_130_postcheck.sql', '0379143e198e88b9e599bdf5ce0908b6670063d17f17a668a67c666fefb1e250']],
    criados: ['pre_reserva_configuracoes','pre_reserva_aceites','pre_reserva_recebimentos','pre_reserva_situacoes','pre_reserva_fechamento_titular','pre_reserva_contrato_pedido','pre_reserva_um_sinal_por_pedido','pre_reserva_pendencias_por_empresa'].map(tabela),
    // Runtime do gatilho: fechamentos e contratos (SELECT/FOR UPDATE), pre_reserva_aceites,
    // contrato_fluxos, contrato_versoes, pagamentos e pagamento_recebimentos (SELECT).
    privilegios: {criaNoSchema: true, alteradas: ['fechamentos','contratos'], funcoes: [], referenciadas: ['empresas','memberships','fechamentos','estabelecimentos','agenda_saloes','contratos']}}),
  '131': congelar({escopo: 'agenda da pré-reserva: ocupação temporária e proteção do destino pago; exige a 130',
    arquivos: [['precheck', 'database/checks/20261120_131_precheck.sql', '127326b37ee9cac39ccb9cc856f707fc51079d90bbf6cdce47ccfa3138d37e38'],
      ['migration', 'database/migrations/20261120_131_pre_reserva_agenda.sql', '3b67b7867477858cea290de95b951686eea030e515c275899d81cef696d7c27e'],
      ['postcheck', 'database/checks/20261120_131_postcheck.sql', '41122734e0cc753fc56568c515f62d354ab599332a807e58dbe14409dce78e9d']],
    criados: [funcao('pre_reserva_exigir_configuracao()'), funcao('pre_reserva_preservar_destino()')],
    privilegios: {criaNoSchema: true, alteradas: ['fechamentos','pre_reserva_recebimentos','pre_reserva_aceites'], funcoes: ['kidmais094_ocupacoes(date,date)','kidmais062_ocupacoes_escopo(date,date)'], referenciadas: []}}),
  '132': congelar({escopo: 'Wall-e fatia 1a: vínculo do contato do funil com a conversa (whatsapp_atendimento_oportunidades) e pendência da captura na conversa; exige 082 e 085',
    arquivos: [['precheck', 'database/checks/20261123_132_precheck.sql', '46e0ac2b6e92c9594290a3050b9faf6b32f0a1bdbf67a61830a2f315c30bdcce'],
      ['migration', 'database/migrations/20261123_132_walle_oportunidades.sql', '20f351aa99c1829d35afedcdb49e6819a4570ef1a5e155c0ddd940c588b5f30f'],
      ['postcheck', 'database/checks/20261123_132_postcheck.sql', '592182a0f8ef0174acecfcb87220932e2eab293c9fd7939cc7d47b89c8acf30d']],
    // Sentinelas = o que o precheck da 132 usa para dizer "já presente": a tabela nova e a coluna da pendência.
    criados: [tabela('whatsapp_atendimento_oportunidades'), coluna('whatsapp_atendimento_conversas', 'oportunidade_pendente_em')],
    // ADD COLUMN e índice em whatsapp_atendimento_conversas exigem a posse dela; a função do gatilho é criada pela 132 e lê
    // marketing_contatos e whatsapp_atendimento_conversas; as chaves estrangeiras referenciam contatos, empresas e conversas.
    privilegios: {criaNoSchema: true, alteradas: ['whatsapp_atendimento_conversas'], funcoes: [],
      referenciadas: ['empresas', 'marketing_contatos', 'whatsapp_atendimento_conversas']}}),
  '133': congelar({escopo: 'ocupações da agenda recortadas por empresa antes das funções por linha (função nova; a 094 não muda); exige a 131',
    arquivos: [['precheck', 'database/checks/20261123_133_precheck.sql', '37aeb74714185551299e5642a0a74197b90ba5e699e629c413c19045cf6cfe8a'],
      ['migration', 'database/migrations/20261123_133_ocupacoes_por_empresa.sql', '6630c89ba1e4afe5167cb1744a559ad0c790d20eeb18110201b89eb2042c7eac'],
      ['postcheck', 'database/checks/20261123_133_postcheck.sql', '9dac4af97e1b3bf1df4f2a30ce02dd84bf68980f63998bf2d55f8dde3f9d44ae']],
    criados: [funcao('kidmais133_ocupacoes_escopo(date,date,uuid,uuid)')],
    // Só CREATE FUNCTION: não altera tabela nem substitui função existente.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: []}}),
  '134': congelar({escopo: 'marca Cliente/Interna da contratante (tabela nova; ausente = Cliente; o código funciona sem ela); exige a 133 no registro',
    arquivos: [['precheck', 'database/checks/20261123_134_precheck.sql', '9e85205d602d84f310d5a73130e68bea60e230107129df7c66b88d09795fc963'],
      ['migration', 'database/migrations/20261123_134_empresas_uso.sql', 'e3cfc224228ce09a13bdf8b0014b6414f5428f05509df12cd07f8f5322208c57'],
      ['postcheck', 'database/checks/20261123_134_postcheck.sql', 'be6af36afdb576f90abc52d5827a257be19a62012dbd2eecf2f0fe3946f4fba4']],
    criados: [tabela('plataforma_empresas_uso')],
    // Só CREATE TABLE (chaves para empresas e usuarios_administrativos): não altera tabela existente.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas', 'usuarios_administrativos']}}),
  '135': congelar({escopo: 'Wall-e 3b: consumo mensal de mensagens pela Cloud API (tabela nova + carga do mês sob LOCK SHARE); exige a 060; PORTÃO de deploy (SET kidmais.portao_135) que só o registro declara',
    arquivos: [['precheck', 'database/checks/20261123_135_precheck.sql', 'ab2ef02de2770a72f122f1ca436baef888f5bdd8339696cb393f454ed3af36be'],
      ['migration', 'database/migrations/20261123_135_whatsapp_consumo_mensal.sql', '7e8da1a20311af18bfef95b21e5cc88005490b5035f803ae9f658a9740995554'],
      ['postcheck', 'database/checks/20261123_135_postcheck.sql', '4ae12152920b21cb888ba4c6d806491003489f5f5ce88668633339e5dc426e47']],
    criados: [tabela('whatsapp_atendimento_consumo_mensal')],
    // CREATE TABLE (chave para empresas) e carga a partir de whatsapp_atendimento_mensagens (Astra r1 P2 do registro 135): o LOCK ... IN
    // SHARE MODE pede UPDATE, DELETE ou TRUNCATE nela (bloqueadas) e a carga lê cinco colunas dela (lidas, SELECT por coluna). Conferidos
    // antes da reserva; o que escapar falha DENTRO da transação do corpo (NAO_COMMITADA).
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas'], bloqueadas: ['whatsapp_atendimento_mensagens'],
      lidas: ['whatsapp_atendimento_mensagens.ambiente', 'whatsapp_atendimento_mensagens.criada_em', 'whatsapp_atendimento_mensagens.direcao',
        'whatsapp_atendimento_mensagens.empresa_id', 'whatsapp_atendimento_mensagens.estado']}}),
  '136': congelar({escopo: 'campanha com destino no site externo (coluna nova com padrão falso; o código funciona sem ela); exige a 085 e, no registro, a 134',
    arquivos: [['precheck', 'database/checks/20261124_136_precheck.sql', 'aeb6540a6f578fb7e00778bc01ed9e96488f0daef7285236659ec6a61e8529bc'],
      ['migration', 'database/migrations/20261124_136_campanha_destino_externo.sql', '904e146be8da5c45d77457bd8b1d5c2b04a5d4a1c7f3982021545258ee615b5f'],
      ['postcheck', 'database/checks/20261124_136_postcheck.sql', 'a414955277b98f03dbc83412ee53d51590bc76866c6ebc6e22514283dc7c9df7']],
    criados: [coluna('marketing_campanhas', 'destino_externo')],
    // ALTER TABLE ADD COLUMN + ADD CONSTRAINT em marketing_campanhas (dono da tabela); sem função nem chave estrangeira nova.
    privilegios: {criaNoSchema: true, alteradas: ['marketing_campanhas'], funcoes: [], referenciadas: []}}),
  '138': congelar({escopo: 'liberação de unidades por empresa pelo painel (tabela nova com gatilho de guarda; o código funciona sem ela); exige, no registro, a 136',
    arquivos: [['precheck', 'database/checks/20261130_138_precheck.sql', 'ee91a187fcc6ec7f79291af95a9df2853e456bbe1bebeb9ec92a0de5bf5f00cc'],
      ['migration', 'database/migrations/20261130_138_unidades_liberacao.sql', '0a0448430a2e47f0eaaf0821becc9dde96690e40255d5c4d78b5cfc2f01aef36'],
      ['postcheck', 'database/checks/20261130_138_postcheck.sql', '2badffc7915d7d2baf3e0ea37000cb7ab72b2cbf38882721bbd08c672963ea2e']],
    // Plano U1 §10.4: o nome físico da PK (restrição e índice kidmais_138_pk) é sentinela, para que uma colisão apareça como estado
    // parcial ANTES da reserva (e não só no precheck, dentro do corpo). Um objeto sem os outros = ESTADO_PARCIAL. A colisão é física e só
    // em public (to_regclass: índice ou relação homônima); uma PK com o mesmo nome em outro schema não bloqueia.
    criados: [tabela('empresa_unidades_liberacao'), funcao('kidmais_138_guarda()'),
      ['kidmais_138_pk', "to_regclass('public.kidmais_138_pk') IS NOT NULL"]],
    // Só CREATE TABLE (chaves para empresas e usuarios_administrativos), CREATE FUNCTION e CREATE TRIGGER na tabela nova: não altera
    // tabela nem função existente; sem GRANT (quem aplica é o dono e o papel do app, como na 134 e na 135).
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas', 'usuarios_administrativos']}}),
  '139': congelar({escopo: 'regime de várias unidades por empresa, ATIVAÇÃO FECHADA (tabela vazia com guarda por instrução; os predicados da agenda passam a ler o regime e, vazio, devolvem o mesmo); exige, no registro, a 138',
    arquivos: [['precheck', 'database/checks/20261130_139_precheck.sql', '7c484b9fb43f597827d28c9d1c1d7d26fd0f447902bee819540ee44a80566288'],
      ['migration', 'database/migrations/20261130_139_unidades_regime.sql', '2a61801ea9e037fce74f7c451a390b0b2d2ca6580d6d0ee64bc015785b5a8539'],
      ['postcheck', 'database/checks/20261130_139_postcheck.sql', '3a2bb4e6a33e6d30ccd3548f7f3ec73aa7503126f11658ffdbf651aac574205d']],
    // Como na 138, o nome físico da PK é sentinela (colisão = estado parcial antes da reserva). Os quatro corpos substituídos
    // (062 x3 e 133) não são sentinela: CREATE OR REPLACE não cria nome novo; o postcheck da 139 fixa os quatro pelo hash.
    criados: [tabela('empresa_unidades_regime'), funcao('kidmais139_regime_guarda()'), funcao('kidmais139_em_regime(uuid)'),
      ['kidmais_139_pk', "to_regclass('public.kidmais_139_pk') IS NOT NULL"]],
    // CREATE TABLE (chaves para empresas, estabelecimentos e usuarios_administrativos), duas funções novas, gatilho na tabela nova
    // e CREATE OR REPLACE de quatro funções existentes (exige ser dono delas). Sem GRANT, como na 134, 135 e 138.
    privilegios: {criaNoSchema: true, alteradas: [],
      funcoes: ['kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)', 'kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', 'kidmais062_unidade_fechamento()',
        'kidmais133_ocupacoes_escopo(date,date,uuid,uuid)'],
      referenciadas: ['empresas', 'estabelecimentos', 'usuarios_administrativos']}}),
  '140': congelar({escopo: 'composição das unidades no regime (U2b para N unidades): C2′, empresa no regime habilita qualquer estabelecimento próprio menos a principal (unidade nula); uma função, um gatilho BEFORE INSERT na habilitação; regime vazio = nada muda; o número de unidades fica com o serviço; exige, no registro, a 139',
    arquivos: [['precheck', 'database/checks/20261130_140_precheck.sql', 'e0c030fba1a7101824350a682e8340c9c22780ae334948c509acd3b7103603cb'],
      ['migration', 'database/migrations/20261130_140_unidades_composicao.sql', 'c8256b29ed8fa88390584d25a90162edc1b0bffc0d352bd08c7bce401ad8df55'],
      ['postcheck', 'database/checks/20261130_140_postcheck.sql', '9e08bbb9be3e7298e87690805a707f4265039ec0b8db2cf3a7e6a8b1eab71a3f']],
    // Plano U2b-N §4: três sentinelas — a função, o NOME do gatilho C2 ocupado (pg_trigger por tabela e nome) e o VÍNCULO correto
    // (o mesmo gatilho chamando a função da 140). Uma colisão de nome sozinha dá 1/3 e a função com o nome ligado a outra função dá
    // 2/3: as duas são ESTADO_PARCIAL antes da reserva. to_regclass/to_regprocedure nulos dão falso, nunca erro.
    criados: [funcao('kidmais140_composicao_guarda()'),
      ['nome kidmais_140_habilitacao_regime_trg', "EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.agenda_062_unidades_habilitacao') AND t.tgname = 'kidmais_140_habilitacao_regime_trg')"],
      ['vínculo kidmais_140_habilitacao_regime_trg', "EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.agenda_062_unidades_habilitacao') AND t.tgname = 'kidmais_140_habilitacao_regime_trg' AND t.tgfoid = to_regprocedure('public.kidmais140_composicao_guarda()'))"]],
    // CREATE TRIGGER na habilitação e LOCK ... SHARE no regime (posse das duas); a função nova chama o helper da 139. Sem trava nem
    // gatilho em estabelecimentos. Sem GRANT, como na 138 e na 139.
    privilegios: {criaNoSchema: true, alteradas: ['agenda_062_unidades_habilitacao', 'empresa_unidades_regime'], funcoes: [],
      executadas: ['kidmais139_em_regime(uuid)'], referenciadas: []}}),
  '143': congelar({escopo: 'agenda H-2: minutos "depois" do ajuste do início (coluna nova nula, sem padrão, e dois CHECKs); só com a H-2a no ar em todas as réplicas e, depois dela, nunca a H-1 de volta; exige a 005 e, no registro, a 136',
    arquivos: [['precheck', 'database/checks/20261130_143_precheck.sql', '190c2ea41a43e6678404db048a062ba145ef5fa52df5ed81a910466307f655c4'],
      ['migration', 'database/migrations/20261130_143_ajuste_inicio_depois.sql', 'a604669fac9fe2acca7fad6fcc0fdb692ef46d795f179f1c1ea3e06cd7b65c92'],
      ['postcheck', 'database/checks/20261130_143_postcheck.sql', '6d659f9b28a883582131b851a857496025b37a21e99100798fc945c3fa274c0d']],
    criados: [coluna('configuracao_agenda', 'tolerancia_inicio_depois_minutos')],
    // ALTER TABLE ADD COLUMN + dois ADD CONSTRAINT em configuracao_agenda (dono da tabela); nada criado no schema (sem tabela, função ou
    // índice), sem chave estrangeira.
    privilegios: {criaNoSchema: false, alteradas: ['configuracao_agenda'], funcoes: [], referenciadas: []}}),
  '144': congelar({escopo: 'áudio do cliente no WhatsApp vira texto (três colunas novas nulas e um gatilho em whatsapp_atendimento_mensagens; o código funciona sem elas); exige a 060 e, no registro, a 143',
    arquivos: [['precheck', 'database/checks/20261129_144_precheck.sql', 'a23a3f778552c59133172d6e24385c0345273d13d4d28676e79c3c44a719eb3c'],
      ['migration', 'database/migrations/20261129_144_whatsapp_audio_transcrito.sql', 'e175212c4c0ff44deb3f1402d9db2f78ce38fd9acb149f67d1081fff4ffb00d7'],
      ['postcheck', 'database/checks/20261129_144_postcheck.sql', '0edfcd5018e5da8568f59f8eed695d51ef97f1d957f99547e161704e57f8386c']],
    criados: [coluna('whatsapp_atendimento_mensagens', 'entrada_midia_tipo'), coluna('whatsapp_atendimento_mensagens', 'entrada_midia_id'),
      coluna('whatsapp_atendimento_mensagens', 'texto_origem'), funcao('kidmais_144_midia_so_pendente()')],
    // ALTER TABLE ADD COLUMN + ADD CONSTRAINT + CREATE TRIGGER em whatsapp_atendimento_mensagens (dono da tabela) e a função
    // do gatilho (SECURITY INVOKER, search_path fixo); sem chave estrangeira nova.
    privilegios: {criaNoSchema: true, alteradas: ['whatsapp_atendimento_mensagens'], funcoes: [], referenciadas: []}}),
  '145': congelar({escopo: 'comprovante do sinal enviado pela família (duas tabelas novas com gatilhos de guarda; o código funciona sem elas e a função fica desligada sem PRE_RESERVA_COMPROVANTE=on); exige a 130 e a 131 e, no registro, a 136',
    arquivos: [['precheck', 'database/checks/20261201_145_precheck.sql', '0f1f911b321ae828436859f5a1f6563227b7117c1465b3f4e6d007e600dd92e6'],
      ['migration', 'database/migrations/20261201_145_pre_reserva_comprovantes.sql', '1ec4f16b6e5efd6f5a4a474eb88010aff129a9ec8dca48b9c6389eaa8ce1bc1d'],
      ['postcheck', 'database/checks/20261201_145_postcheck.sql', 'f857625581237ceb0d2fd7e454ba0154e77362dec6ce911ff6dad4f1cd120e69']],
    criados: [tabela('pre_reserva_comprovantes'), tabela('pre_reserva_comprovante_avisos'), funcao('kidmais145_comprovante_guardar()'),
      funcao('kidmais145_aviso_guardar()'), funcao('kidmais145_recusar_truncate()')],
    // Só CREATE TABLE (chaves para fechamentos, pre_reserva_aceites e memberships), CREATE FUNCTION e CREATE TRIGGER nas tabelas
    // novas: não altera tabela nem função existente; sem GRANT (quem aplica é o dono e o papel do app, como na 134, 135 e 138).
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['fechamentos', 'pre_reserva_aceites', 'memberships']}}),
  '147': congelar({escopo: 'Conversions API da Meta por empresa (três tabelas novas: configurações, cursores e eventos; altera fechamentos com UNIQUE (empresa_id, id) e cria índices em pre_reserva_recebimentos, contratos e contrato_versoes; o código funciona sem elas e a função fica desligada sem META_CAPI_EMBUTIDO=on); exige, no registro, a 145',
    arquivos: [['precheck', 'database/checks/20261202_147_precheck.sql', '9e72662cc7a87e6133f0819c97a187624b20d3c5b9f4a678c90d5c75e52a646a'],
      ['migration', 'database/migrations/20261202_147_meta_capi.sql', '22a705f19fa12749e9b977762826dc5a42e00aeaa695177e6913e766fb458992'],
      ['postcheck', 'database/checks/20261202_147_postcheck.sql', '720eaf8700c33d987f992ce638abf43d4c1734d42d42f7d2cd58b099011ac097']],
    // O rollback remove os índices externos pelo nome. O pré protege o prefixo e o pós confere tabelas, chaves e predicados.
    criados: [tabela('meta_capi_configuracoes'), tabela('meta_capi_cursores'), tabela('meta_capi_eventos'), funcao('kidmais147_alcance(uuid)'),
      tabela('kidmais147_sinais_varredura'), tabela('kidmais147_sinais_anteriores'), tabela('kidmais147_contratos_fechamento_assinado'),
      tabela('kidmais147_versoes_assinadas'), ['kidmais147_fechamentos_empresa_id_uk', "EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais147_fechamentos_empresa_id_uk' AND conrelid = to_regclass('public.fechamentos') AND contype = 'u')"]],
    privilegios: {criaNoSchema: true, alteradas: ['fechamentos', 'pre_reserva_recebimentos', 'contratos', 'contrato_versoes'], funcoes: [],
      referenciadas: ['empresas', 'fechamentos', 'contratos']}}),
  '149': congelar({escopo: 'origem CONVITE_GESTAO no aceite dos textos legais: troca o CHECK aceites_origem_check da 069 (lista mais larga; não cria objeto; o código funciona sem ela); exige a 069 e, no registro, a 145',
    arquivos: [['precheck', 'database/checks/20261203_149_precheck.sql', '104e13a3d530ea320f870d9df49660f5e06139958f545b058ab329045c36a1a1'],
      ['migration', 'database/migrations/20261203_149_aceite_convite_gestao.sql', '2eb5dc63039d480bd04926b8818d62af5739f124a6f48bd15df0f2b5c93d8071'],
      ['postcheck', 'database/checks/20261203_149_postcheck.sql', '38444b9d67cd3b6bedfa7b5bf92fdb2683ef1bddbd936b5bd5a69a1dc2d741c3']],
    // Como a 126, não cria objeto: a sentinela é o CHECK pela DEFINIÇÃO (com CONVITE_GESTAO = presente).
    criados: [origemComConvite('aceites_origem_check')],
    // DROP/ADD CONSTRAINT em aceites_documentos_legais exige a posse dela; nada novo no schema.
    privilegios: {criaNoSchema: false, alteradas: ['aceites_documentos_legais'], funcoes: [], referenciadas: []}}),
  '150': congelar({escopo: 'bloqueio só da unidade principal no regime (D1): cria um helper, kidmais150_principal_ou_fora (um NOT EXISTS no regime), e troca dois corpos, o predicado kidmais062_bloqueio_aplica (chama o helper; fora do regime, o mesmo da 139) e kidmais062_unidade_ativa() (aceita o id da principal só em bloqueios_agenda e só no regime); regime vazio = nada muda; exige, no registro, a 140',
    arquivos: [['precheck', 'database/checks/20261203_150_precheck.sql', 'dbe82321b0514be2e9c7bb00c25bb6d55cf9673d54c3f4939142f3c7cf44ecc7'],
      ['migration', 'database/migrations/20261203_150_bloqueio_so_principal.sql', '5d3f6d5cf56f9dbe186bc0342e5d2283d474bf3cf5e28bcb1512cc5497938225'],
      ['postcheck', 'database/checks/20261203_150_postcheck.sql', 'dce4eb3ea807bc23c604900ee8abc313a2ab197ce22187771237a60d1c06e2ac']],
    // Plano D1 §7.3 + Astra r2 C1 + Astra r1 do código (P2 da expansão): a 150 cria UM nome, o helper, e troca dois corpos. Criados =
    // o helper (pelo nome, como kidmais139_em_regime na 139) e os dois corpos da 150; removidos = os dois de origem (139 e 062). Os três
    // novos = presente (só pós); nenhum novo = ausente (o pré confere a origem e o nome livre: deriva, função ausente ou helper já
    // existente recusa ali); mistura = parcial (recusa antes da reserva). Cada sentinela é booleana mesmo sem a função.
    criados: [funcao('kidmais150_principal_ou_fora(uuid,uuid)'), corpo('corpo 150 de kidmais062_bloqueio_aplica', 'kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', '353ac410ccb37c12895a48fc0c6661c8b00382dfc22cbfcd49c0d1d965f5153b'),
      corpo('corpo 150 de kidmais062_unidade_ativa', 'kidmais062_unidade_ativa()', 'af17958e0f925f49ee6d1e63836dfab168da2560a20f591027d2bc4b22261937')],
    removidos: [corpo('corpo 139 de kidmais062_bloqueio_aplica', 'kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', '496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a'),
      corpo('corpo 062 de kidmais062_unidade_ativa', 'kidmais062_unidade_ativa()', 'b054a56b0425215d63b8acdb1789410b135ed90b9eae0a3822fe0a957dd43901')],
    // CREATE FUNCTION do helper e CREATE OR REPLACE de duas funções existentes (posse delas E CREATE no schema: o PostgreSQL exige
    // CREATE também para substituir, Astra r2 C2); LOCK ... IN SHARE MODE no regime e IN SHARE UPDATE EXCLUSIVE MODE nas duas tabelas
    // dos gatilhos da 062 (os dois modos pedem UPDATE, DELETE ou TRUNCATE). Nada referenciado (sem chave nova), sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: ['kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)', 'kidmais062_unidade_ativa()'],
      referenciadas: [], bloqueadas: ['bloqueios_agenda', 'configuracao_agenda', 'empresa_unidades_regime']}}),
  '148': congelar({escopo: 'follow-up comercial pelo MCP: troca o CHECK de escopos das 3 tabelas OAuth da 126 (1 a 6 escopos, com oportunidades:read e oportunidades:write; mesmo nome) e cria a coluna oportunidades_acoes.rascunho_followup (até 1000 caracteres); os dois CHECKs entram NOT VALID (sem varredura) e o VALIDATE é passo posterior opcional, fora do aplicador; exige a 122 e a 126 e, no registro, a 150',
    arquivos: [['precheck', 'database/checks/20261202_148_precheck.sql', 'bae7d15a19868b51549906dda0fe6c0bf551da55c46942a03e57cb58a54fa4c6'],
      ['migration', 'database/migrations/20261202_148_mcp_followup.sql', '20c593c7a11fa17de18a3ef45fb60d54c83d695e185de16161d8c575be95cf08'],
      ['postcheck', 'database/checks/20261202_148_postcheck.sql', '2aba0380b8aaedaa996c639e7b1baadc6e741e67bc69eea37ae6137691e72dc9']],
    // A coluna nova e os 4 CHECKs pela expressão, validados ou não (ver checkEmVigor). Sem a 148 a coluna falta e os CHECKs de escopos
    // têm a expressão da 126 = ausente. A fase 3 do rollback (database/rollback/20261202_148_*) tira a coluna e devolve a expressão da
    // 126 (ausente).
    criados: [coluna('oportunidades_acoes', 'rascunho_followup'), checkEmVigor('oportunidades_acoes', 'oportunidades_acoes_rascunho_followup_check', DEF_RASCUNHO_148),
      ...['mcp_oauth_pedidos', 'mcp_oauth_concessoes', 'mcp_oauth_tokens'].map(escopoComOportunidades)],
    // Os 4 CHECKs auxiliares que a fase 1 do rollback cria (e a fase 3 consome ou o _down_desistir tira): enquanto qualquer um existir,
    // a 148 já não grava rascunho nem concede os escopos de oportunidades, então o estado é parcial, nunca presente.
    proibidos: [...['mcp_oauth_pedidos', 'mcp_oauth_concessoes', 'mcp_oauth_tokens'].map(t => restricaoNaTabela(t, `${t}_escopos_126_check`)),
      restricaoNaTabela('oportunidades_acoes', 'oportunidades_acoes_rascunho_vazio_check')],
    // Antes da primeira aplicação: os 3 CHECKs de escopos com a definição exata da 126, validados (o mesmo que o precheck exige).
    // Sem a coluna e com um deles ausente ou alterado, o estado é parcial (não PRONTA_PARA_APLICAR).
    origem: ['mcp_oauth_pedidos_escopos_check', 'mcp_oauth_concessoes_escopos_check', 'mcp_oauth_tokens_escopos_check'].map(escopoComClientes),
    // DROP/ADD CONSTRAINT, ADD COLUMN e LOCK ... ACCESS EXCLUSIVE nas 3 tabelas OAuth e em oportunidades_acoes exigem a posse delas;
    // nada novo no schema (coluna e CHECK não são objetos do schema), sem chave estrangeira, sem GRANT.
    privilegios: {criaNoSchema: false, alteradas: ['mcp_oauth_concessoes', 'mcp_oauth_pedidos', 'mcp_oauth_tokens', 'oportunidades_acoes'], funcoes: [], referenciadas: []}}),
  '151': congelar({escopo: 'fechamento negociado por link (dados): quatro tabelas novas (proposta, versões, adicionais e opções de buffet da versão) com gatilhos de guarda, versão publicada imutável e unidade oferecida congelada na versão; em fechamentos, base_preco (padrão TABELA), proposta_id e proposta_versao_id com CHECK, FK composta para a versão e índice único parcial em proposta_id, origem PROPOSTA_NEGOCIADA coerente com a base e gatilho do vínculo (só a versão vigente publicada; base e proposta imutáveis; a revisão não troca a unidade); estado final adiado (proposta CONCLUIDA ⇔ um fechamento negociado na vigente); FK do trio preço/pacote/tabela da versão (índice único novo em precos_pacote); base_preco também na fotografia, conferida contra a do fechamento; o código funciona sem ela; exige a 043, a 053, a 061, a 078 e a 147 e, no registro, a 148',
    arquivos: [['precheck', 'database/checks/20261205_151_precheck.sql', '0914df4460001e275c06879cff4ca3f86cb926fab8af4423f6a5412a6ddcc7de'],
      ['migration', 'database/migrations/20261205_151_fechamento_negociado.sql', '8d842a2ecb34007e1799c8f362f6ba436dbae56de0b1a722b2c53e19afa53b69'],
      ['postcheck', 'database/checks/20261205_151_postcheck.sql', 'a516713e3873d38bcfdcbfffb2f42f8544a1d595672a80e246c5eebc489f3be6']],
    // Tudo numa transação: as quatro tabelas, as sete funções, os índices únicos novos em precos_adicional e precos_pacote, as três colunas de fechamentos e a da fotografia nascem juntas.
    // O pré protege o prefixo kidmais151_ e as colunas; o pós confere colunas (com padrão), restrições, gatilhos (definição inteira), índices e corpos.
    criados: [tabela('propostas_fechamento'), tabela('proposta_fechamento_versoes'), tabela('proposta_fechamento_versao_adicionais'),
      tabela('proposta_fechamento_versao_buffet'), funcao('kidmais151_proposta_guardar()'), funcao('kidmais151_versao_guardar()'),
      funcao('kidmais151_filho_versao_guardar()'), funcao('kidmais151_recusar_truncate()'),
      funcao('kidmais151_fechamento_vinculo_guardar()'), funcao('kidmais151_vinculo_final_conferir()'), funcao('kidmais151_fotografia_base_guardar()'),
      tabela('kidmais151_precos_adicional_par_uk') /* índice: to_regclass também o acha */, tabela('kidmais151_precos_pacote_trio_uk'), coluna('fechamentos', 'base_preco'),
      coluna('fechamentos', 'proposta_id'), coluna('fechamentos', 'proposta_versao_id'), coluna('fechamento_pacote_snapshots', 'base_preco'),
      restricao('kidmais151_fechamento_versao_fk'), restricao('kidmais151_fechamento_origem_base'), restricao('kidmais151_fotografia_base_preco')],
    // ALTER TABLE em fechamentos (colunas, CHECKs, FK e troca do fechamentos_origem_check; ACCESS EXCLUSIVE até o commit, com varredura
    // de validação; gatilhos de vínculo e de estado final), em fechamento_pacote_snapshots (coluna com padrão, CHECK e gatilho de base), em
    // precos_adicional (CREATE UNIQUE INDEX do trio id/adicional/tabela) e em precos_pacote (CREATE UNIQUE INDEX do trio id/pacote/tabela)
    // exige a posse delas; os dois índices tomam SHARE e seguram escritas nessas tabelas de preço até o COMMIT. As tabelas novas têm chaves para
    // empresas, estabelecimentos, memberships, pacotes, tabelas_preco, precos_pacote, adicionais, precos_adicional, buffet_categorias e
    // buffet_itens (REFERENCES). Os gatilhos chamam as funções da 053 só em gravação futura (nenhuma linha nas tabelas novas aqui). Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['fechamentos', 'fechamento_pacote_snapshots', 'precos_adicional', 'precos_pacote'], funcoes: [],
      referenciadas: ['empresas', 'estabelecimentos', 'memberships', 'pacotes', 'tabelas_preco', 'precos_pacote', 'adicionais', 'precos_adicional',
        'buffet_categorias', 'buffet_itens']}}),
  '152': congelar({escopo: 'fbc da Meta CAPI: coluna opcional com CHECK somente para Lead; exige a 147 e, no registro, a 151',
    arquivos: [['precheck', 'database/checks/20261206_152_precheck.sql', '5970f72878402111dffeab316fd4c3f7b70fc117f2edaa282c9b6c64a28c1203'],
      ['migration', 'database/migrations/20261206_152_meta_capi_fbc.sql', '727c1813b0f80c20fcbce146b48907853cd4efced261443e5bcab3f76f4139b2'],
      ['postcheck', 'database/checks/20261206_152_postcheck.sql', '84f86b3e69812878dbef31503ecacac8f02e96835f861c2afd7e3426c42c5355']],
    criados: [coluna('meta_capi_eventos', 'fbc'), restricaoNaTabela('meta_capi_eventos', 'kidmais152_fbc_lead')],
    privilegios: {criaNoSchema: false, alteradas: ['meta_capi_eventos'], funcoes: [], referenciadas: []}}),
  '153': congelar({escopo: 'promoções de pagamento por empresa: tabela nova com gatilho sem sobreposição; exige a 031 e, no registro, a 152',
    arquivos: [['precheck', 'database/checks/20261207_153_precheck.sql', 'f1ef3d39e9aaab7dfb4be6801f85d45b7b4fa768835270bdfb5c9e601b37af21'],
      ['migration', 'database/migrations/20261207_153_promocoes_pagamento.sql', 'bba63eac11c05defd560cd50bda152acbf5524f53e0c54c7e9e2da63d6be152d'],
      ['postcheck', 'database/checks/20261207_153_postcheck.sql', 'a6736731ed7732f4c2199dacf7e108770e4f186b984474e34bbf6562614db9e0']],
    // Como os corpos substituídos na 139, a função do gatilho NÃO é sentinela: a 154 a remove (e o gatilho dela). Com ela como
    // sentinela, a 153 ficaria parcial depois da 154 e a evidência vigente nunca seria lida. A função continua conferida pelo postcheck
    // (o da 153 ou, com a 154 presente, o da 154, que exige a ausência dela); o precheck da 153 continua recusando-a já presente.
    criados: [tabela('empresa_promocoes_pagamento'), tabela('kidmais153_ativas_idx')],
    // Só cria: tabela nova com FK para empresas (REFERENCES), índice e gatilho nela; nenhuma tabela existente é alterada. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas']}}),
  '154': congelar({escopo: 'promoção como desconto no pacote por data (fase 2): três colunas novas com padrão em empresa_promocoes_pagamento (pacote_percentual, dias_semana, base), troca o CHECK de percentuais da 153, dois CHECKs novos e troca o gatilho/função sem sobreposição da 153 pelos da 154 e uma coluna nova nula em fechamento_revisoes (desconto_titulo); nenhuma linha muda de valor; exige, no registro, a 153',
    arquivos: [['precheck', 'database/checks/20261208_154_precheck.sql', 'a6414789e82fd7a6609a7f38d3fafa1f784a8d00de4de0674dfe235159aa3822'],
      ['migration', 'database/migrations/20261208_154_promocoes_pacote.sql', 'a9370055b0345596a3347fb565457c458634ef8e5990f53df3730b7fc9b75f97'],
      ['postcheck', 'database/checks/20261208_154_postcheck.sql', 'e937f3529654b9853e3213dc7fd96e949c18b0b5b80f144fe49fafd2ec7a23e4']],
    // Como a 150: criados = as três colunas, a função nova e os três CHECKs novos (pelo nome, na tabela); removidos = a função da 153 e
    // o CHECK de percentuais dela (o gatilho da 153 cai junto com a função; o postcheck da 154 confere a ausência dos dois). Todos
    // presentes e nenhum removido = presente; nenhum criado = ausente (o pré confere a 153 íntegra); mistura = parcial.
    criados: [coluna('empresa_promocoes_pagamento', 'pacote_percentual'), coluna('empresa_promocoes_pagamento', 'dias_semana'),
      coluna('empresa_promocoes_pagamento', 'base'), funcao('kidmais154_promocao_sem_sobreposicao()'),
      restricaoNaTabela('empresa_promocoes_pagamento', 'kidmais154_percentuais'), restricaoNaTabela('empresa_promocoes_pagamento', 'kidmais154_dias'),
      restricaoNaTabela('empresa_promocoes_pagamento', 'kidmais154_base'), coluna('fechamento_revisoes', 'desconto_titulo')],
    removidos: [funcao('kidmais153_promocao_sem_sobreposicao()'), restricaoNaTabela('empresa_promocoes_pagamento', 'kidmais153_percentuais')],
    // ALTER TABLE (colunas e CHECKs) e DROP/CREATE TRIGGER em empresa_promocoes_pagamento (posse da tabela), CREATE FUNCTION da nova
    // (CREATE no schema). O DROP FUNCTION da 153 exige a posse dela (Astra r1 P2): declarada em `funcoes`, para a falta de posse
    // recusar antes da reserva, não no meio da transação. ALTER TABLE ADD COLUMN em fechamento_revisoes (Astra r4 P2): posse dela.
    // Sem chave nova, sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['empresa_promocoes_pagamento', 'fechamento_revisoes'], funcoes: ['kidmais153_promocao_sem_sobreposicao()'], referenciadas: []}}),
});
/**
 * Evidência vigente (U2a, Astra r2 critério 1): a 139 substitui o corpo da 133 (pós-filtro). Com a 139 PRESENTE, o postcheck da
 * 133 (que fixa o corpo antigo) falharia; a conferência da 133 passa a usar os arquivos da 139, cujo postcheck fixa o corpo novo
 * da 133 e a 094. A 139 parcial recusa (nada a conferir com segurança). A INSTALAÇÃO da 133 continua com os arquivos dela.
 * D1 (150, plano §7.2): a 150 troca o predicado que a 139 deixou; a cadeia passa a ser 133 → 139 → 150. O resolvedor segue a cadeia:
 * enquanto houver sucessora PRESENTE continua dela; parcial = falha; ausente = para no último presente.
 * Promoções (154, 08/12/2026): a 154 troca o gatilho, a função e o CHECK de percentuais que a 153 deixou; com a 154 PRESENTE, o
 * postcheck da 153 falharia e a evidência vigente da 153 é o postcheck da 154 (cadeia 153 → 154). Por isso a função da 153 não é
 * sentinela dela (ver MIGRATIONS['153']).
 */
const SUCESSORA_DE_CORPO = Object.freeze({'133': '139', '139': '150', '153': '154'});
async function corposVigentes(lerLinha, raiz, id) {
  let atual = id;
  for (let suc = SUCESSORA_DE_CORPO[atual]; suc; suc = SUCESSORA_DE_CORPO[atual]) {
    const e = lerEstado(suc, await lerLinha(sqlEstado(suc)));
    if (e.situacao === 'parcial') return {falha: `SUCESSORA_PARCIAL ${suc} (${(e.divergencias ?? []).join('; ')}): o corpo vigente da ${id} não pode ser conferido`};
    if (e.situacao !== 'presente') break;
    atual = suc;
  }
  return atual === id ? {corpos: carregar(raiz, id)} : {corpos: carregar(raiz, atual), via: atual};
}
/** Ordem do inventário (scripts/production/check-migrations.mjs, approvedFiles): 120, 121, 110, 111, 115, 123, 124, 125, 126, 127, 128.
 * A 130, a 131, a 132, a 133, a 134, a 135, a 136, a 138, a 139, a 140, a 143, a 144, a 145, a 147, a 149, a 150, a 148, a 151, a 152, a 153 e a 154 continuam em MIGRATIONS (SQL revisados e sentinelas que o registro no banco carrega e o --conferir lê), mas não
 * são aplicadas por aqui: ver SO_PELO_REGISTRO. */
const IDS = Object.freeze(['120', '121', '110', '111', '115', '123', '124', '125', '126', '127', '128']);
const definicao = id => { assert.ok(typeof id === 'string' && Object.hasOwn(MIGRATIONS, id), 'MIGRATION_FORA_DA_LISTA'); return MIGRATIONS[id]; };
const marcadorDe = id => `migration-${id}.json`;
const curta = e => String(e?.message ?? e).replace(/postgres(?:ql)?:\/\/\S+/gi, '<url>').slice(0, 300);

/** Estado (só catálogo): uma coluna booleana por sentinela, c<i> das criadas e r<i> das removidas. */
function sqlEstado(id) {
  const d = definicao(id);
  return `/* estado-${id} */ SELECT ${[...d.criados.map(([, e], i) => `(${e}) AS c${i}`), ...d.removidos.map(([, e], i) => `(${e}) AS r${i}`),
    ...d.proibidos.map(([, e], i) => `(${e}) AS p${i}`), ...d.origem.map(([, e], i) => `(${e}) AS o${i}`)].join(',\n  ')}`;
}
/**
 * Além de criados/removidos, uma definição pode ter `proibidos` (objetos que não podem existir em estado nenhum: qualquer um presente
 * = parcial) e `origem` (o que precisa estar como a antecessora deixou enquanto nada da migration existe: sem isso, ausente vira parcial).
 */
function lerEstado(id, linha) {
  const d = definicao(id);
  const criados = d.criados.map((_, i) => linha?.['c' + i]), removidos = d.removidos.map((_, i) => linha?.['r' + i]);
  const proibidos = d.proibidos.map((_, i) => linha?.['p' + i]), origem = d.origem.map((_, i) => linha?.['o' + i]);
  for (const v of [...criados, ...removidos, ...proibidos, ...origem]) assert.equal(typeof v, 'boolean', 'ESTADO_ILEGIVEL ' + id);
  const n = criados.filter(Boolean).length, sobras = removidos.filter(Boolean).length;
  const proibidosPresentes = d.proibidos.filter((_, i) => proibidos[i]).map(([nome]) => 'sobra ' + nome);
  const origemFora = n === 0 ? d.origem.filter((_, i) => !origem[i]).map(([nome]) => 'origem fora do formato ' + nome) : [];
  let situacao = n === 0 ? 'ausente' : n === criados.length && sobras === 0 ? 'presente' : 'parcial';
  if (proibidosPresentes.length || origemFora.length) situacao = 'parcial';
  const s = {situacao, criados: `${n}/${criados.length}`, ...(removidos.length ? {removidosAindaPresentes: `${sobras}/${removidos.length}`} : {})};
  if (situacao === 'parcial') s.divergencias = [...d.criados.filter((_, i) => n > 0 && !criados[i]).map(([nome]) => 'falta ' + nome),
    ...d.removidos.filter((_, i) => n > 0 && removidos[i]).map(([nome]) => 'sobra ' + nome), ...proibidosPresentes, ...origemFora];
  return s;
}
/** Plano a partir do estado; parcial recusa, salvo na migration idempotente (115), em que o precheck decide. */
function planoEtapas(id, s) {
  const d = definicao(id);
  if (s.situacao === 'presente') return ['postcheck'];
  assert.ok(s.situacao === 'ausente' || d.idempotente === true, `APLICACAO_PARCIAL_${id} ${(s.divergencias ?? []).join(', ')}`);
  return ['precheck', 'migration', 'postcheck'];
}

/**
 * Privilégios (só catálogo, READ ONLY): schema_create; sem_posse = tabelas alteradas ausentes ou de que o papel não é dono (nem membro do
 * dono); sem_references = tabelas referenciadas que existem e em que o papel não tem REFERENCES (ausentes ficam para o precheck da
 * migration, que confere as dependências); sem_posse_funcoes = funções substituídas ausentes ou de outro dono; sem_execute = funções que
 * já existem e que gatilhos novos chamam (CREATE TRIGGER exige EXECUTE nelas), ausentes ou sem EXECUTE para o papel; sem_lock = tabelas
 * que a migration trava com LOCK ... IN SHARE MODE (pede UPDATE, DELETE ou TRUNCATE), ausentes ou sem nenhum dos três; sem_select =
 * colunas 'tabela.coluna' que a migration lê, ausentes ou sem SELECT (CASE antes de has_column_privilege: coluna ausente não dá erro).
 */
const listaSql = l => (l.length ? `ARRAY[${l.map(x => `'${x}'`).join(', ')}]::text[]` : 'ARRAY[]::text[]');
function sqlPrivilegios(id) {
  const p = definicao(id).privilegios;
  return `/* privilegios-${id} */ SELECT ${p.criaNoSchema ? "has_schema_privilege(current_user, 'public', 'CREATE')" : 'true'} AS schema_create,
  coalesce((SELECT array_agg(t ORDER BY t) FROM unnest(${listaSql(p.alteradas)}) t WHERE to_regclass('public.' || t) IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = to_regclass('public.' || t) AND pg_has_role(current_user, c.relowner, 'USAGE'))), ARRAY[]::text[]) AS sem_posse,
  coalesce((SELECT array_agg(t ORDER BY t) FROM unnest(${listaSql(p.referenciadas)}) t WHERE to_regclass('public.' || t) IS NOT NULL
    AND NOT has_table_privilege(current_user, to_regclass('public.' || t), 'REFERENCES')), ARRAY[]::text[]) AS sem_references,
  coalesce((SELECT array_agg(f ORDER BY f) FROM unnest(${listaSql(p.funcoes)}) f WHERE to_regprocedure('public.' || f) IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_proc q WHERE q.oid = to_regprocedure('public.' || f) AND pg_has_role(current_user, q.proowner, 'USAGE'))), ARRAY[]::text[]) AS sem_posse_funcoes,
  coalesce((SELECT array_agg(f ORDER BY f) FROM unnest(${listaSql(p.executadas)}) f WHERE to_regprocedure('public.' || f) IS NULL
    OR NOT has_function_privilege(current_user, to_regprocedure('public.' || f), 'EXECUTE')), ARRAY[]::text[]) AS sem_execute,
  coalesce((SELECT array_agg(t ORDER BY t) FROM unnest(${listaSql(p.bloqueadas)}) t WHERE CASE WHEN to_regclass('public.' || t) IS NULL THEN true
    ELSE NOT (has_table_privilege(current_user, to_regclass('public.' || t), 'UPDATE') OR has_table_privilege(current_user, to_regclass('public.' || t), 'DELETE')
      OR has_table_privilege(current_user, to_regclass('public.' || t), 'TRUNCATE')) END), ARRAY[]::text[]) AS sem_lock,
  coalesce((SELECT array_agg(tc ORDER BY tc) FROM unnest(${listaSql(p.lidas)}) tc WHERE CASE WHEN NOT EXISTS (SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = to_regclass('public.' || split_part(tc, '.', 1)) AND a.attname = split_part(tc, '.', 2) AND a.attnum > 0 AND NOT a.attisdropped) THEN true
    ELSE NOT has_column_privilege(current_user, to_regclass('public.' || split_part(tc, '.', 1)), split_part(tc, '.', 2), 'SELECT') END), ARRAY[]::text[]) AS sem_select`;
}
/** Linha da consulta → {ok, faltas}; formato inesperado = ILEGIVEL (nunca "tudo certo"). */
function lerPrivilegios(id, linha) {
  assert.equal(typeof linha?.schema_create, 'boolean', 'PRIVILEGIOS_ILEGIVEL ' + id);
  for (const c of ['sem_posse', 'sem_references', 'sem_posse_funcoes', 'sem_execute', 'sem_lock', 'sem_select']) assert.ok(Array.isArray(linha[c]) && linha[c].every(x => typeof x === 'string'), `PRIVILEGIOS_ILEGIVEL ${id} ${c}`);
  const faltas = [...(linha.schema_create ? [] : ['CREATE no schema public']), ...linha.sem_posse.map(t => 'posse da tabela ' + t),
    ...linha.sem_references.map(t => 'REFERENCES em ' + t), ...linha.sem_posse_funcoes.map(f => 'posse da função ' + f),
    ...linha.sem_execute.map(f => 'EXECUTE na função ' + f), ...linha.sem_lock.map(t => 'LOCK SHARE em ' + t + ' (UPDATE, DELETE ou TRUNCATE)'),
    ...linha.sem_select.map(c => 'SELECT na coluna ' + c)];
  return {ok: faltas.length === 0, faltas};
}
const privilegiosAtuais = async (db, id) => lerPrivilegios(id, (await somenteLeitura(db, sqlPrivilegios(id))).rows[0]);
const exigirPrivilegios = p => assert.ok(p.ok, 'PRIVILEGIO_INSUFICIENTE ' + p.faltas.join('; '));

/** O arquivo da migration sem a moldura: só comentários antes do único BEGIN; e o único COMMIT; é a última linha. */
function corpoMigration(sql, nome) {
  assert.equal((sql.match(/^BEGIN;$/gm) ?? []).length, 1, 'TRANSACAO_INESPERADA ' + nome);
  assert.equal((sql.match(/^COMMIT;$/gm) ?? []).length, 1, 'TRANSACAO_INESPERADA ' + nome);
  assert.equal((sql.match(/^(?:ROLLBACK;|START TRANSACTION|SET TRANSACTION|SAVEPOINT|RELEASE|BEGIN TRANSACTION)/gm) ?? []).length, 0, 'TRANSACAO_INESPERADA ' + nome);
  assert.ok(sql.endsWith('\nCOMMIT;\n'), 'TRANSACAO_INESPERADA ' + nome);
  const i = sql.indexOf('BEGIN;\n');
  assert.ok(sql.slice(0, i).split('\n').every(l => l === '' || l.startsWith('--')), 'TRANSACAO_INESPERADA ' + nome);
  return sql.slice(i + 'BEGIN;\n'.length, -'COMMIT;\n'.length);
}
/**
 * Precheck e postcheck: ou trazem a própria moldura (BEGIN TRANSACTION READ ONLY … ROLLBACK no fim) ou nenhuma (postchecks
 * da 110, 111 e 115); o aplicador envia só o CORPO, dentro da transação dele.
 */
function corpoCheck(sql, nome) {
  const inicio = (sql.match(/^BEGIN TRANSACTION READ ONLY;$/gm) ?? []).length, fim = (sql.match(/^ROLLBACK;$/gm) ?? []).length;
  assert.equal((sql.match(/^(?:BEGIN;|COMMIT;|START TRANSACTION|SET TRANSACTION|SAVEPOINT|RELEASE)/gm) ?? []).length, 0, 'MOLDURA_INESPERADA ' + nome);
  if (inicio === 0 && fim === 0) return sql;
  assert.ok(inicio === 1 && fim === 1 && sql.endsWith('\nROLLBACK;\n'), 'MOLDURA_INESPERADA ' + nome);
  const i = sql.indexOf('BEGIN TRANSACTION READ ONLY;\n');
  assert.ok(sql.slice(0, i).split('\n').every(l => l === '' || l.startsWith('--')), 'MOLDURA_INESPERADA ' + nome);
  return sql.slice(i + 'BEGIN TRANSACTION READ ONLY;\n'.length, -'ROLLBACK;\n'.length);
}
/** Lê os 3 arquivos revisados do id (hash conferido) e devolve os corpos prontos para enviar. */
function carregar(raiz, id) {
  const corpos = {};
  for (const [etapa, arquivo, hash] of definicao(id).arquivos) {
    const sql = lerRevisado(raiz, arquivo, hash);
    corpos[etapa] = etapa === 'migration' ? corpoMigration(sql, `migration ${id}`) : corpoCheck(sql, `${etapa} ${id}`);
  }
  return corpos;
}
/** A 147 devolve uma linha com uma coluna booleana por condição. */
function avaliarCheck147(resultado) {
  const linhas = resultado?.rows;
  const campos = Object.entries(linhas?.[0] ?? {});
  if (linhas?.length !== 1 || campos.length === 0) return {aprovado: false, motivo: 'resultado da 147 inválido'};
  const divergencias = campos.filter(([, valor]) => valor !== true).map(([nome]) => nome);
  return {aprovado: divergencias.length === 0, motivo: divergencias.join(', ') || null};
}

/** Check que devolve linha com `aprovado` (120 e 121): só `true` passa. Sem a coluna, vale a ausência de exceção, salvo na 147. */
function exigirAprovado(resultado, nome, id) {
  if (id === '147') {
    const av = avaliarCheck147(resultado);
    assert.ok(av.aprovado, 'CHECK_REPROVADO ' + nome + ': ' + av.motivo);
    return;
  }
  for (const r of [].concat(resultado ?? [])) for (const linha of r?.rows ?? [])
    if (linha && Object.hasOwn(linha, 'aprovado')) assert.ok(linha.aprovado === true, 'CHECK_REPROVADO ' + nome);
}

async function somenteLeitura(db, sql) {
  await db.query('BEGIN TRANSACTION READ ONLY');
  try {
    await db.query("SET LOCAL lock_timeout = '5s'");
    await db.query("SET LOCAL statement_timeout = '60s'");
    await db.query('SET LOCAL search_path = public, pg_catalog');
    // 150: sentinelas e checks hasheiam pg_get_functiondef, que depende de quote_all_identifiers (padrão do Postgres: off).
    await db.query('SET LOCAL quote_all_identifiers = off');
    const r = await db.query(sql);
    await db.query('ROLLBACK');
    return r;
  } catch (e) { await db.query('ROLLBACK').catch(() => {}); throw e; }
}
const estadoAtual = async (db, id) => lerEstado(id, (await somenteLeitura(db, sqlEstado(id))).rows[0]);
const checkSomenteLeitura = async (db, corpos, etapa, id) => exigirAprovado(await somenteLeitura(db, corpos[etapa]), `${etapa} ${id}`, id);

/** Conferência (nenhuma escrita no banco nem no disco): identidade, estado, plano e, em READ ONLY, precheck ou postcheck. */
async function conferirNoCliente(db, {id, raiz, sqlIdentidade = SQL_IDENTIDADE, identidade = prd.identidade}) {
  const corpos = carregar(raiz, id);
  const r = {modo: 'conferencia', id};
  r.conexao = identidade((await somenteLeitura(db, sqlIdentidade)).rows[0]);
  r.estado = await estadoAtual(db, id);
  try { r.plano = planoEtapas(id, r.estado); } catch (e) { r.resultado = 'RECUSARIA'; r.motivo = curta(e); return r; }
  if (r.plano.includes('migration')) {
    r.privilegios = await privilegiosAtuais(db, id);
    if (!r.privilegios.ok) { r.resultado = 'RECUSARIA'; r.motivo = curta('PRIVILEGIO_INSUFICIENTE ' + r.privilegios.faltas.join('; ')); return r; }
  }
  const etapa = r.estado.situacao === 'presente' ? 'postcheck' : 'precheck';
  r.checks = {};
  let usar = corpos;
  if (etapa === 'postcheck') {
    const v = await corposVigentes(async sql => (await somenteLeitura(db, sql)).rows[0], raiz, id);
    if (v.falha) { r.checks[etapa] = 'FALHOU'; r.resultado = 'RECUSARIA'; r.motivo = curta(v.falha); return r; }
    usar = v.corpos;
    if (v.via) r.checks.vigente = v.via;
  }
  try { await checkSomenteLeitura(db, usar, etapa, id); r.checks[etapa] = 'PASS'; }
  catch (e) { r.checks[etapa] = 'FALHOU'; r.resultado = 'RECUSARIA'; r.motivo = curta(e); return r; }
  r.resultado = r.estado.situacao === 'presente' ? 'JA_APLICADA_POSTCHECK_PASS' : 'PRONTA_PARA_APLICAR';
  return r;
}

/** UMA transação: precheck → corpo da migration → postcheck → COMMIT. Registra a situação do COMMIT antes de qualquer outra leitura. */
async function migrarNaTransacao(db, corpos, id, passo, registrar) {
  let fase = 'inicio';
  try {
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout = '5s'");
    await db.query("SET LOCAL statement_timeout = '60s'");
    await db.query('SET LOCAL search_path = public, pg_catalog');
    await db.query('SET LOCAL quote_all_identifiers = off');
    passo.antesDoCommit = {};
    fase = 'precheck';
    exigirAprovado(await db.query(corpos.precheck), `precheck ${id}`);
    passo.antesDoCommit.precheck = 'PASS';
    fase = 'migration';
    await db.query(corpos.migration);
    passo.antesDoCommit.migration = 'ENVIADA';
    fase = 'postcheck';
    exigirAprovado(await db.query(corpos.postcheck), `postcheck ${id}`);
    passo.antesDoCommit.postcheck = 'PASS';
    registrar();
    fase = 'commit';
    const c = await db.query('COMMIT');
    // COMMIT numa transação abortada volta como ROLLBACK sem erro: nada confirmado.
    if (c?.command === 'ROLLBACK') { passo.commit = 'DESFEITA_PELO_SERVIDOR'; registrar(); assert.fail(`COMMIT_RESPONDIDO_COMO_ROLLBACK_${id}`); }
  } catch (e) {
    passo.faseDaFalha = fase;
    if (!passo.commit) passo.commit = fase === 'commit' ? commitNaFalha(e) : 'NAO_COMMITADA';
    registrar();
    await db.query('ROLLBACK').catch(() => {}); throw e;
  }
  passo.commit = 'CONFIRMADO'; registrar();
}

/** Antes do marcador (APLICAR): identidade, estado e privilégios em READ ONLY; recusa lança e nada é gravado no disco. */
async function preflightNoCliente(db, {id, sqlIdentidade = SQL_IDENTIDADE, identidade = prd.identidade}) {
  identidade((await somenteLeitura(db, sqlIdentidade)).rows[0]);
  const estado = await estadoAtual(db, id);
  if (planoEtapas(id, estado).includes('migration')) exigirPrivilegios(await privilegiosAtuais(db, id));
}

/** Aplicação: o estado é relido aqui, imediatamente antes; presente = só o postcheck (READ ONLY), nada é reaplicado. */
async function aplicarNoCliente(db, {id, raiz, sqlIdentidade = SQL_IDENTIDADE, identidade = prd.identidade, registrar = () => {}}) {
  exigirForaDoRegistro(id);
  const corpos = carregar(raiz, id);
  const r = {id, etapas: []};
  r.conexao = identidade((await somenteLeitura(db, sqlIdentidade)).rows[0]); registrar(r);
  r.estadoAntes = await estadoAtual(db, id);
  r.plano = planoEtapas(id, r.estadoAntes); registrar(r);
  if (r.plano.includes('migration')) {
    r.privilegios = await privilegiosAtuais(db, id); registrar(r);
    exigirPrivilegios(r.privilegios);
    const passo = {nome: `transacao ${id}`, inicio: new Date().toISOString()};
    r.etapas.push(passo); registrar(r);
    await migrarNaTransacao(db, corpos, id, passo, () => registrar(r));
    assert.equal((await estadoAtual(db, id)).situacao, 'presente', `ESTADO_DEPOIS_${id}`);
    Object.assign(passo, {ok: true, fim: new Date().toISOString()}); registrar(r);
  }
  const final = {nome: `postcheck ${id}`, inicio: new Date().toISOString()};
  r.etapas.push(final); registrar(r);
  await checkSomenteLeitura(db, corpos, 'postcheck', id);
  Object.assign(final, {ok: true, fim: new Date().toISOString()});
  r.estadoDepois = await estadoAtual(db, id);
  assert.equal(r.estadoDepois.situacao, 'presente', `ESTADO_FINAL_${id}`);
  r.resultado = r.plano.includes('migration') ? 'APLICADA_POSTCHECK_PASS' : 'JA_APLICADA_POSTCHECK_PASS';
  registrar(r);
  return r;
}
const situacoes = r => Object.fromEntries((r.etapas ?? []).filter(x => x.commit).map(x => [r.id, x.commit]));
const commitadas = r => Object.entries(situacoes(r)).filter(([, c]) => c === 'CONFIRMADO').map(([id]) => id);

const BACKUP = /^[A-Za-z0-9:._/ -]{6,120}$/;
/** 130+ só pelo registro no banco (scripts/registro-migrations-banco.cjs): aqui a definição só serve para carregar os SQL revisados. */
const SO_PELO_REGISTRO = Object.freeze(['130', '131', '132', '133', '134', '135', '136', '138', '139', '140', '143', '144', '145', '147', '149', '150', '148', '151', '152', '153', '154']);
const exigirForaDoRegistro = id => { if (SO_PELO_REGISTRO.includes(id)) assert.fail(`ID_PELO_REGISTRO ${id}: aplicar só por scripts/registro-migrations-banco.cjs`); };
function modo(argv) {
  if (argv.length === 0) return {modo: 'plano'};
  if (argv.length === 2 && argv[0] === FLAG_CONFERIR) { definicao(argv[1]); return {modo: 'conferir', id: argv[1]}; }
  if (argv.length === 4 && argv[0] === FLAG_APLICAR && argv[2] === FLAG_BACKUP) {
    definicao(argv[1]); exigirForaDoRegistro(argv[1]);
    assert.match(argv[3], BACKUP, 'BACKUP_INVALIDO');
    return {modo: 'aplicar', id: argv[1], backup: argv[3]};
  }
  assert.fail(argv.includes(FLAG_APLICAR) ? 'BACKUP_OBRIGATORIO' : 'ARGUMENTOS_RECUSADOS');
}

const raizPadrao = path.resolve(__dirname, '..');
function alvo(env, id) { definicao(id); return prd.alvoRigido(env, `kidmais-migration-${id}-production`); }
const identidade = id => prd.identidade(id);
const exigirDisco = (...a) => prd.exigirDisco(...a);

function plano({raiz = raizPadrao} = {}) {
  return {resultado: 'PLANO', conecta: false, ambiente: 'production', alvo: ALVO, registro: DIR,
    migrations: IDS.map(id => ({id, escopo: MIGRATIONS[id].escopo, idempotente: MIGRATIONS[id].idempotente === true, marcador: marcadorDe(id),
      arquivos: MIGRATIONS[id].arquivos.map(([etapa, arquivo, hash]) => { lerRevisado(raiz, arquivo, hash); return {etapa, arquivo, sha256: hash}; }),
      sentinelas: {criados: MIGRATIONS[id].criados.map(([n]) => n), removidos: MIGRATIONS[id].removidos.map(([n]) => n),
        ...(MIGRATIONS[id].proibidos.length ? {proibidos: MIGRATIONS[id].proibidos.map(([n]) => n)} : {}),
        ...(MIGRATIONS[id].origem.length ? {origem: MIGRATIONS[id].origem.map(([n]) => n)} : {})}})),
    modos: {conferir: `${FLAG_CONFERIR} <id>`, aplicar: `${FLAG_APLICAR} <id> ${FLAG_BACKUP} <registro-do-backup>`},
    provaNoAlvo: 'precheck, corpo da migration e postcheck na MESMA transação; COMMIT só com tudo PASS; depois, estado pelo catálogo e o postcheck em READ ONLY',
    prazos: 'lock_timeout 5 s e statement_timeout 60 s (SET LOCAL do aplicador e do próprio SQL); estouro antes do COMMIT = NAO_COMMITADA; no COMMIT = INDETERMINADO',
    ordem: ['árvore implantada no web de produção com este aplicador e os SQL; conferir commit e sha256 implantados (o bloco CONFERIR confere)',
      'uma migration por vez, na ordem 120, 121, 110, 111, 115 (a 111 exige a 110; o precheck de cada uma confere as dependências)',
      `${FLAG_CONFERIR} <id>: PRONTA_PARA_APLICAR (JA_APLICADA_POSTCHECK_PASS = não aplicar)`,
      'backup restaurável de production registrado (dump conferido + PITR; export funcional não substitui)',
      'autorização de Felipe para a migration em produção',
      'janela curta, sem DDL concorrente (a 115 bloqueia escritas em fechamentos enquanto cria o índice)',
      `${FLAG_CONFERIR} <id> de novo, imediatamente antes`, `${FLAG_APLICAR} <id>`, `${FLAG_CONFERIR} <id>: JA_APLICADA_POSTCHECK_PASS`],
    paradas: ['qualquer código ≠ 0: parar, copiar a saída e o marcador; não repetir nem seguir para a próxima migration',
      'FALHA: commit = NAO_COMMITADA | CONFIRMADO | DESFEITA_PELO_SERVIDOR | INDETERMINADO; INDETERMINADO = reconciliar com a conferência antes de decidir',
      'retomada só com decisão de Felipe: renomear o marcador anterior (nunca apagar) para migration-<id>.<horario>.json'],
    recuperacao: ['down de cada migration (database/rollback/) só com autorização própria e conforme as condições do próprio arquivo',
      'em último caso, restauração do backup registrado'],
    nuncaExecuta: ['down de qualquer migration', 'migration fora da lista fechada', 'alteração de env', 'deploy', 'restart']};
}
async function conferir({env, id, raiz = raizPadrao, Client = require('pg').Client}) {
  const opts = alvo(env, id);
  const db = new Client(opts); db.on?.('error', () => undefined);
  try { await db.connect(); return await conferirNoCliente(db, {id, raiz}); }
  catch (e) { await db.query('ROLLBACK').catch(() => {}); return {modo: 'conferencia', id, resultado: 'FALHA', mensagem: curta(e)}; }
  finally { await db.end().catch(() => {}); }
}
async function executar({env, id, backup, dir = DIR, raiz = raizPadrao, Client = require('pg').Client, disco = () => exigirDisco()}) {
  exigirForaDoRegistro(id);
  const opts = alvo(env, id); disco();
  assert.match(String(backup ?? ''), BACKUP, 'BACKUP_OBRIGATORIO');
  carregar(raiz, id);
  fs.mkdirSync(dir, {recursive: true, mode: 0o700});
  const marcador = path.join(dir, marcadorDe(id));
  if (fs.existsSync(marcador)) assert.fail('TENTATIVA_ANTERIOR_REVISAR ' + marcador);
  {
    const pre = new Client(opts); pre.on?.('error', () => undefined);
    try { await pre.connect(); await preflightNoCliente(pre, {id}); }
    catch (e) { await pre.query('ROLLBACK').catch(() => {}); throw e; }
    finally { await pre.end().catch(() => {}); }
  }
  const anteriores = fs.readdirSync(dir).filter(n => n.startsWith(`migration-${id}.`) && n.endsWith('.json') && n !== marcadorDe(id)).sort();
  const registro = {inicio: new Date().toISOString(), ambiente: 'production', id, backup, situacao: 'INICIADA', tentativasAnteriores: anteriores};
  try { fs.writeFileSync(marcador, JSON.stringify(registro, null, 2), {flag: 'wx', mode: 0o600}); }
  catch (e) { if (e?.code === 'EEXIST') assert.fail('TENTATIVA_ANTERIOR_REVISAR ' + marcador); throw e; }
  const salvar = r => fs.writeFileSync(marcador, JSON.stringify({...registro, ...r}, null, 2), {mode: 0o600});
  let ultimo = {id};
  const db = new Client(opts); db.on?.('error', () => undefined);
  try {
    await db.connect();
    const r = await aplicarNoCliente(db, {id, raiz, registrar: x => { ultimo = JSON.parse(JSON.stringify(x)); salvar({...ultimo, situacao: 'EM_ANDAMENTO'}); }});
    ultimo = JSON.parse(JSON.stringify(r));
    salvar({...r, situacao: 'CONCLUIDA', commits: situacoes(r), commitadas: commitadas(r)});
    return {resultado: r.resultado, id, marcador, conexao: r.conexao, estadoAntes: r.estadoAntes, estadoDepois: r.estadoDepois,
      etapas: r.etapas.map(e => e.nome), commits: situacoes(r), commitadas: commitadas(r)};
  } catch (e) {
    // Já conectou: sempre FALHA (código 2) com a situação do COMMIT guardada em memória, mesmo que o marcador não possa
    // mais ser gravado (disco cheio): a falha de gravação nunca esconde um COMMIT confirmado nem vira recusa (código 1).
    const falha = {etapa: ultimo.etapas?.at(-1)?.nome ?? 'CONEXAO', mensagem: curta(e)};
    const situacao = {commits: situacoes(ultimo), commitadas: commitadas(ultimo), reconciliar: `${FLAG_CONFERIR} ${id} antes de qualquer decisão; não repetir`};
    let marcadorAtualizado = true, erroMarcador;
    try { salvar({...ultimo, situacao: 'FALHA', falha, ...situacao}); } catch (e2) { marcadorAtualizado = false; erroMarcador = curta(e2); }
    return {resultado: 'FALHA', id, marcador, falha, ...situacao, marcadorAtualizado,
      ...(marcadorAtualizado ? {} : {erroMarcador, aviso: 'MARCADOR_DESATUALIZADO: copiar esta saída (é o único registro do COMMIT); não repetir'})};
  } finally { await db.end().catch(() => {}); }
}
/** Códigos: 0 PLANO/CONFERIDO/PASS; 1 recusa antes de conectar (lançada); 2 FALHA registrada; 3 conferência RECUSARIA. */
const CODIGO = Object.freeze({PLANO: 0, PRONTA_PARA_APLICAR: 0, JA_APLICADA_POSTCHECK_PASS: 0, APLICADA_POSTCHECK_PASS: 0, FALHA: 2, RECUSARIA: 3});
async function principal(argv, env, deps = {}) {
  const m = modo(argv);
  if (m.modo === 'plano') return {codigo: 0, saida: plano(deps)};
  const s = m.modo === 'conferir' ? await conferir({env, id: m.id, ...deps}) : await executar({env, id: m.id, backup: m.backup, ...deps});
  return {codigo: CODIGO[s.resultado] ?? 2, saida: s};
}
function cli() {
  principal(process.argv.slice(2), process.env).then(({codigo, saida}) => {
    (codigo === 0 ? console.log : console.error)(JSON.stringify(saida)); process.exitCode = codigo;
  }).catch(e => { console.error('RECUSADO ' + curta(e)); process.exitCode = 1; });
}
if (require.main === module) cli();
module.exports = {SO_PELO_REGISTRO, SUCESSORA_DE_CORPO, corposVigentes, ALVO, DIR, SQL_IDENTIDADE, PG_HERDADAS_RECUSADAS, MIGRATIONS, IDS, sqlPrivilegios, lerPrivilegios, FLAG_CONFERIR, FLAG_APLICAR, FLAG_BACKUP, CODIGO, marcadorDe, sqlEstado, lerEstado,
  planoEtapas, corpoMigration, corpoCheck, carregar, avaliarCheck147, exigirAprovado, conferirNoCliente, aplicarNoCliente, modo, alvo, identidade, exigirDisco, plano, conferir, executar,
  principal, cli};
