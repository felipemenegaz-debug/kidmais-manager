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
/** Sentinela só da 165 (Astra r1): como a de corpo, mas no hash só o CRLF vale LF (CR isolado dentro de literal muda a resposta) e o
 * proconfig é comparado com o array exato (o pg_get_functiondef reformata o search_path e esconde grafia diferente). */
const CONFIG_ANTES_165 = "ARRAY['search_path=public, pg_catalog']", CONFIG_165 = "ARRAY['search_path=public, pg_catalog', 'join_collapse_limit=1']";
const corpoEConfig165 = (rotulo, f, hash, config) => [rotulo, `EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.${f}') AND p.prokind = 'f' AND p.proconfig = ${config} AND encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13) || chr(10), chr(10)), 'UTF8')), 'hex') = '${hash}')`];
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
/**
 * Sentinela da 170: o CHECK kidmais167_eventos_tipo_check com a definição EXATA (CHECK e validado). O nome existe desde a 167; a 170 o
 * troca com o mesmo nome acrescentando SUGESTAO_APLICADA. criados = a lista da 170; origem = a lista exata da 167 (sem nada criado, a
 * origem fora do formato vira parcial). r2 (P1 do QA): banco sem a 167 (sem festa_equipe_eventos, como production hoje) = origem
 * conferida e a 170 AUSENTE, como a 168 e a 169 sem a 167 (antecessora pendente no registro); a 167 presente com outra lista = parcial.
 */
const TIPOS_EVENTOS_167 = ['PRESTADOR_CRIADO', 'PRESTADOR_ATUALIZADO', 'VAGA_CRIADA', 'VAGA_ATUALIZADA', 'VAGA_ENCERRADA', 'TITULAR_DESIGNADO', 'TITULAR_TROCADO',
  'TITULAR_REMOVIDO', 'VALOR_CONFIRMADO', 'TURNO_REVISADO', 'EQUIPE_ENCERRADA_CANCELAMENTO', 'EQUIPE_ENCERRADA_FESTA_REMOVIDA'];
const defTiposEventos = tipos => `CHECK ((tipo = ANY (ARRAY[${tipos.map(t => `''${t}''::text`).join(', ')}])))`;
const tiposEventosEquipe = (rotulo, tipos, semTabelaConfere = false) => [rotulo, `${semTabelaConfere ? "to_regclass('public.festa_equipe_eventos') IS NULL OR " : ''}EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.festa_equipe_eventos') AND conname = 'kidmais167_eventos_tipo_check' AND contype = 'c' AND convalidated AND pg_get_constraintdef(oid) = '${defTiposEventos(tipos)}')`];
/** Definição exata do CHECK da 182 como o banco devolve (a mesma do postcheck da 182). */
const DEF_MINUTO_182 = 'CHECK (((mod(((EXTRACT(epoch FROM inicio) * (1000000)::numeric))::bigint, (60000000)::bigint) = 0) AND (mod(((EXTRACT(epoch FROM fim) * (1000000)::numeric))::bigint, (60000000)::bigint) = 0)))';
/** Restrição pelo nome E pela definição exata validada (sha256 do que pg_get_constraintdef devolve). */
const restricaoExata = (t, c, hash) => [`${c} (definição exata, validada)`, `EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.${t}') AND conname = '${c}' AND contype = 'c' AND convalidated AND encode(sha256(convert_to(pg_get_constraintdef(oid), 'UTF8')), 'hex') = '${hash}')`];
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
  '146': congelar({escopo: 'reserva do horário ao liberar o contrato (F4a): duas tabelas novas, contrato_reservas_horario (linha imutável que só recebe o encerramento, uma vez; sucessora por anterior_id; uma reserva aberta por contrato; vence por leitura em valida_ate) e contrato_reservas_controle (uma linha; criacao_suspensa_em = nenhuma reserva nova), quatro funções kidmais146_ (gatilho de gravação, conferência adiada da sucessão, suceder e destino reservável) e troca dois corpos de ocupação, kidmais094_ocupacoes (da 131) e kidmais133_ocupacoes_escopo (da 139), com o ramo RESERVA_CONTRATO; tabela vazia = nada muda na agenda; exige, no registro, a 150; com a chave CONTRATO_RESERVA_AO_LIBERAR desligada o código não grava reserva',
    arquivos: [['precheck', 'database/checks/20261207_146_precheck.sql', '44dd03c50c12e501485c0c245fac77b59365c2fd79ce6dd7acc76dafbdd72d61'],
      ['migration', 'database/migrations/20261207_146_reserva_ao_liberar.sql', 'aac4f4bb89dfd533131d4c8315490c329dc63083690cf902d4e9efc47a95bd42'],
      ['postcheck', 'database/checks/20261207_146_postcheck.sql', '11ad883c82162b86defb18ea16681e463d302cdaefbe27e5a3ae28d7419de57e']],
    // Como a 150: criados = as duas tabelas, as quatro funções (pelo nome) e os dois corpos novos de ocupação; removidos = os dois corpos
    // de origem (094 da 131 e 133 da 139, os mesmos da CADEIA_DE_CORPO). Tudo novo = presente; nada novo e as origens = ausente; mistura
    // = parcial. O postcheck confere a forma das tabelas, os índices únicos obrigatórios (P3-13) e a linha de controle (suspensa não é falha).
    criados: [tabela('contrato_reservas_horario'), tabela('contrato_reservas_controle'), funcao('kidmais146_reserva_gravar()'),
      funcao('kidmais146_conferir_sucessao()'),
      funcao('kidmais146_suceder(uuid,text,timestamp with time zone,uuid,uuid,date,time without time zone,time without time zone,uuid,uuid,uuid,timestamp with time zone)'),
      funcao('kidmais146_destino_reservavel(uuid,date,time without time zone,time without time zone,uuid,uuid,uuid,uuid)'),
      corpo('corpo 146 de kidmais094_ocupacoes', 'kidmais094_ocupacoes(date,date)', '42163a904d0684ed1b2981516a43720a5870fea0ae63dded499120458e8dee66'),
      corpo('corpo 146 de kidmais133_ocupacoes_escopo', 'kidmais133_ocupacoes_escopo(date,date,uuid,uuid)', '5b93ea75690302e4b28a8be60a2ccbcdd7c8573f80358e3943bf060520d5af01')],
    removidos: [corpo('corpo 131 de kidmais094_ocupacoes', 'kidmais094_ocupacoes(date,date)', '2fd9540c61c1d30bd64e53e912b90799e3cd6ab48d38f04ea82efe3f21385646'),
      corpo('corpo 139 de kidmais133_ocupacoes_escopo', 'kidmais133_ocupacoes_escopo(date,date,uuid,uuid)', 'd164f7447f337558a3e4b8974fc5fbb65ad4c438c9d86cb317f09d75828c51d5')],
    // CREATE TABLE/FUNCTION no schema e CREATE OR REPLACE das duas funções de ocupação (posse delas e CREATE no schema); LOCK ... IN
    // SHARE UPDATE EXCLUSIVE MODE em pre_reserva_recebimentos, fechamentos e configuracao_agenda; chaves das tabelas novas para
    // configuracao_agenda, fechamentos, contratos, contrato_versoes, estabelecimentos, agenda_saloes e memberships (REFERENCES).
    // Nenhuma tabela existente alterada, sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: ['kidmais094_ocupacoes(date,date)', 'kidmais133_ocupacoes_escopo(date,date,uuid,uuid)'],
      referenciadas: ['configuracao_agenda', 'fechamentos', 'contratos', 'contrato_versoes', 'estabelecimentos', 'agenda_saloes', 'memberships'],
      bloqueadas: ['pre_reserva_recebimentos', 'fechamentos', 'configuracao_agenda']}}),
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
  '155': congelar({escopo: 'sites onde o buffet embute a página pública (iframe): tabela nova pagina_embutida_origens, até 3 origens por empresa; exige a 031 e, no registro, a 146',
    arquivos: [['precheck', 'database/checks/20261208_155_precheck.sql', '2f777e29be3797c951e44a09bc43f266d9db53307e5c65cfd6b1d8131a293a88'],
      ['migration', 'database/migrations/20261208_155_pagina_embutida_origens.sql', '8eb3de0da561fd2c75f5dd31b4091c38006bdde0a804378ce254768173650214'],
      ['postcheck', 'database/checks/20261208_155_postcheck.sql', 'cabc4c512cd17d7491de754f26ff5b140277f202a64716c6a0cad88bf6921760']],
    criados: [tabela('pagina_embutida_origens'), tabela('kidmais155_empresa_posicao'), tabela('kidmais155_empresa_origem')],
    // Só cria: tabela nova com FK para empresas (REFERENCES) e dois índices únicos nela; nenhuma tabela existente é alterada. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas']}}),
  '156': congelar({escopo: 'área da família, várias festas do mesmo contratante (subfatia 1): em area_familia_sessoes, coluna nova nula origem_sessao_id (FK para a própria tabela), validacao_id passa a nulo só com origem (CHECK de uma das duas provas), motivos de revogação ORIGEM_ENCERRADA e TROCA_DE_FESTA, índice das filhas ativas, a prova da 123 passa a valer só para a raiz, dois gatilhos/funções novos (filha válida e cascata) e troca o corpo de kidmais_123_festa_pessoas_validar(); nenhuma linha muda; exige, no registro, a 154 (e a 123 e a 125 pelo precheck)',
    arquivos: [['precheck', 'database/checks/20261208_156_precheck.sql', 'f607c354f399c61573eb73837f3454185be3aae2d7e39b6d239559df664ae03a'],
      ['migration', 'database/migrations/20261208_156_area_familia_varias_festas.sql', 'ebd3af88ddbf999a54c9bec75d6f5e24bf7295152ff379dfc752b65072082748'],
      ['postcheck', 'database/checks/20261208_156_postcheck.sql', '45d02506110ad4ec0a38fde61c3d4a5bdf1dc9d0eb16cea54fb8ea72dc1909c7']],
    // criados = a coluna, as duas funções e as duas restrições novas (pelo nome, na tabela). Nada é removido por nome: o CHECK de
    // motivos e o gatilho de prova da 123 voltam com o MESMO nome, e o corpo novo de kidmais_123_festa_pessoas_validar() fica para o
    // postcheck (nenhum postcheck anterior fixa esse corpo, então não há cadeia de evidência). Todos presentes = presente; nenhum = ausente
    // (o pré confere a 123 íntegra nos pontos que a 156 muda); mistura = parcial.
    criados: [coluna('area_familia_sessoes', 'origem_sessao_id'), funcao('kidmais156_sessao_filha_valida()'), funcao('kidmais156_sessao_cascata()'),
      restricaoNaTabela('area_familia_sessoes', 'kidmais156_sessoes_origem_fk'), restricaoNaTabela('area_familia_sessoes', 'kidmais156_sessoes_prova_check')],
    // ALTER TABLE (coluna, NOT NULL, CHECKs, FK para ela mesma), CREATE INDEX, DROP/CREATE TRIGGER e COMMENT em area_familia_sessoes
    // (posse dela; a FK referencia a própria tabela); CREATE FUNCTION das duas novas (CREATE no schema); CREATE OR REPLACE de
    // kidmais_123_festa_pessoas_validar() (posse dela); o gatilho de prova recriado chama kidmais_123_sessao_exige_prova() (EXECUTE).
    // Sem GRANT, sem tabela nova.
    privilegios: {criaNoSchema: true, alteradas: ['area_familia_sessoes'], funcoes: ['kidmais_123_festa_pessoas_validar()'],
      executadas: ['kidmais_123_sessao_exige_prova()'], referenciadas: ['area_familia_sessoes']}}),
  '157': congelar({escopo: 'eliminação controlada da importação por IA: tabela nova ia_eliminacoes (imutável), colunas eliminado_em/eliminacao_id em ia_documentos, ia_documento_originais, ia_extracoes e ia_importacoes, conteudo do original aceita nulo, UNIQUE do hash vira índice só dos vivos, guardas da 055c/064 trocadas pelas da 157 e a função kidmais_157_eliminar_documento; nenhuma linha muda; exige a 055c, a 055d, a 061 e a 064 e, no registro, a 155',
    arquivos: [['precheck', 'database/checks/20261210_157_precheck.sql', 'd4903e5ebc9df0aec0114ed73f4f08c109e974e14d240248f265a334c740982d'],
      ['migration', 'database/migrations/20261210_157_importacao_eliminacao.sql', 'ba6459b9294350750063cb3584e1596ae6496f4ea31e8e575b35ff183e4096ce'],
      ['postcheck', 'database/checks/20261210_157_postcheck.sql', '5da596f1ba656efdaa1e892e14b02d8ed7d766f4873d7e30f976eb7c22dd01a2']],
    // Todos presentes e o UNIQUE antigo do hash ausente = presente; nenhum criado (e o UNIQUE antigo de pé) = ausente; mistura = parcial.
    criados: [tabela('ia_eliminacoes'), funcao('kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)'),
      coluna('ia_documentos', 'eliminado_em'), coluna('ia_documento_originais', 'eliminado_em'), coluna('ia_extracoes', 'eliminado_em'),
      coluna('ia_importacoes', 'eliminado_em'), tabela('ia_documento_originais_hash_vivo_uk')],
    removidos: [restricaoNaTabela('ia_documento_originais', 'ia_documento_originais_hash_uk')],
    // ALTER TABLE (colunas, CHECKs, NOT NULL, troca do UNIQUE) em ia_documentos, ia_documento_originais, ia_extracoes e ia_importacoes e
    // CREATE OR REPLACE TRIGGER nessas e em ia_evidencias (posse das cinco); CREATE TABLE/FUNCTION no schema; chaves da tabela nova para
    // ia_documentos e usuarios_administrativos (REFERENCES). As funções da 055c/064 ficam (só os gatilhos mudam de função). Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['ia_documentos', 'ia_documento_originais', 'ia_extracoes', 'ia_evidencias', 'ia_importacoes'], funcoes: [],
      referenciadas: ['ia_documentos', 'usuarios_administrativos']}}),
  '158': congelar({escopo: 'eliminação da leitura revisada da importação concluída: duas funções novas (kidmais_158_importacao_concluida e kidmais_158_dados_eliminados), troca dos corpos de kidmais_157_e_eliminacao e kidmais_157_eliminar_documento e do CHECK ia_importacoes_eliminacao_check (marca aceita IMPORTADA sem leitura); nenhuma linha muda; exige a 157 e, no registro, a 157',
    arquivos: [['precheck', 'database/checks/20261210_158_precheck.sql', 'c2b229373be7bcae9556f9b6d7eac4d36a5f3d879728b66c3739dbb8a18d9a6a'],
      ['migration', 'database/migrations/20261210_158_importacao_concluida_eliminacao.sql', '029a8cc0ab39bb7d56342b8c2971223e83fe7f7f611c1e870a9f60c96ad12d9f'],
      ['postcheck', 'database/checks/20261210_158_postcheck.sql', 'fdd361d27277e6f2b1ebfb711b761bbc8dd3d032a977bce27d83db14578cac56']],
    // criados = as duas funções novas. O CHECK volta com o MESMO nome e os corpos trocados ficam para o postcheck (o postcheck da 157
    // não fixa esses corpos nem a definição do CHECK, então não há cadeia de evidência). Ambas = presente; nenhuma = ausente.
    criados: [funcao('kidmais_158_importacao_concluida(text,uuid)'), funcao('kidmais_158_dados_eliminados(jsonb)')],
    // ALTER TABLE (troca do CHECK) em ia_importacoes (posse dela); CREATE FUNCTION das duas novas (CREATE no schema); CREATE OR REPLACE
    // e REVOKE das duas funções da 157 (posse delas). Sem GRANT, sem tabela nova.
    privilegios: {criaNoSchema: true, alteradas: ['ia_importacoes'],
      funcoes: ['kidmais_157_e_eliminacao(text,jsonb,jsonb)', 'kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)'], referenciadas: []}}),
  '159': congelar({escopo: 'triagem de oportunidades. Troca o CHECK de status de marketing_contatos sem atualizar linhas. Exige a 085, a 122 e, no registro, a 158',
    arquivos: [['precheck', 'database/checks/20261212_159_precheck.sql', '274ca66ca1367e611d12229b4d22760da54917c9bdc8da6ad62cff817bdfac37'],
      ['migration', 'database/migrations/20261212_159_triagem_oportunidades.sql', 'a6b80628240a599b600b9e62307c82a93425c0a129bac42219a1b0997865afbd'],
      ['postcheck', 'database/checks/20261212_159_postcheck.sql', '08cc9cee3d06c92577dcd28b7f1b6b46f4e055dcbebb91b9f0c75aae66ed8479']],
    criados: [restricaoNaTabela('marketing_contatos', 'marketing_contatos_triagem_ck')],
    removidos: [restricaoNaTabela('marketing_contatos', 'marketing_contatos_status')],
    origem: [restricaoNaTabela('marketing_contatos', 'marketing_contatos_status')],
    privilegios: {criaNoSchema: false, alteradas: ['marketing_contatos'], funcoes: [], referenciadas: []}}),
  '160': congelar({escopo: 'lembrete de aniversário (fidelidade 3b): tabela nova aniversario_lembrete_autorizacoes (FKs RESTRICT, índice único da aberta por criança), oito funções kidmais160_*, gatilhos BEFORE INSERT/UPDATE na tabela nova e AFTER de encerramento técnico em fechamentos, contratos, festas, aniversariantes, contrato_fluxos e clientes, e o CHECK de area_familia_eventos.tipo com LEMBRETE_AUTORIZADO e LEMBRETE_DESLIGADO; nenhuma linha muda; ACCESS EXCLUSIVE em area_familia_eventos e SHARE ROW EXCLUSIVE nas seis tabelas dos gatilhos até o COMMIT. Exige a 123 e a 125 e, no registro, a 159',
    arquivos: [['precheck', 'database/checks/20261213_160_precheck.sql', 'd2ddbb1913eb9ef808cb51ff68ca187ccaf338dd9f0513bb03dab425ee0db82a'],
      ['migration', 'database/migrations/20261213_160_lembrete_aniversario.sql', 'b56f93e8f24735ed7208ea2d57f884aa824c5bd1f9627ad72d2031dfc8b6aa7d'],
      ['postcheck', 'database/checks/20261213_160_postcheck.sql', 'b7def1135479852c4ca71f5c7c9dbb8f0b159f7d316f8e97f2bd2fbe8e60eb11']],
    // Todos presentes = presente; nenhum = ausente (o pré confere o CHECK de tipos exato da 125); mistura = parcial. O CHECK de
    // area_familia_eventos.tipo volta com o MESMO nome: o postcheck confere a definição nova.
    criados: [tabela('aniversario_lembrete_autorizacoes'), funcao('kidmais160_area_aberta(date,timestamp with time zone)'),
      funcao('kidmais160_principal_final(uuid,uuid)'), funcao('kidmais160_crianca_exibida(uuid)'),
      funcao('kidmais160_vinculo_falha(uuid,uuid,uuid,uuid,uuid,uuid)'), funcao('kidmais160_autorizacao_inserir()'),
      funcao('kidmais160_autorizacao_encerrar()'), funcao('kidmais160_revalidar(uuid[])'), funcao('kidmais160_encerramento_tecnico()')],
    // CREATE TABLE/FUNCTION no schema; CREATE TRIGGER nas seis tabelas e ALTER TABLE (troca do CHECK) em area_familia_eventos (posse);
    // chaves da tabela nova para empresas, clientes, aniversariantes, festas, contratos, festa_pessoas e usuarios_administrativos
    // (REFERENCES). Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['area_familia_eventos', 'fechamentos', 'contratos', 'festas', 'aniversariantes', 'contrato_fluxos', 'clientes'],
      funcoes: [], referenciadas: ['empresas', 'clientes', 'aniversariantes', 'festas', 'contratos', 'festa_pessoas', 'usuarios_administrativos']}}),
  '161': congelar({escopo: 'link do cliente na área da família: tabelas novas cliente_links_area (um link ativo por cliente e empresa, só o SHA-256 do token, sem data) e area_familia_link_eventos (trilha só de acréscimo), seis funções kidmais161_*, gatilhos nas duas tabelas novas e AFTER UPDATE OF status em clientes (cadastro mesclado perde o link); nenhuma linha muda; SHARE ROW EXCLUSIVE em clientes e nas tabelas referenciadas até o COMMIT. Exige a 123, a 125 e a 156 e, no registro, a 160',
    arquivos: [['precheck', 'database/checks/20261214_161_precheck.sql', 'fe42d17a48cb87cdb75350b85863b620dd9375f557f62f06f30d99083271827e'],
      ['migration', 'database/migrations/20261214_161_area_familia_link_cliente.sql', 'dcca6ac21880dab25062dff14bdbb37ee2e8d706350a16a78234caceb0321261'],
      ['postcheck', 'database/checks/20261214_161_postcheck.sql', 'bc893343ac606eee1d3fdda12717718c76cbfd6d29294567442a0eb85bf7edc9']],
    // Todos presentes = presente; nenhum = ausente; mistura = parcial. Não troca objeto de migration anterior (sem sucessora).
    criados: [tabela('cliente_links_area'), tabela('area_familia_link_eventos'), funcao('kidmais161_link_cliente_inserir()'),
      funcao('kidmais161_link_cliente_imutavel()'), funcao('kidmais161_evento_link_coerente()'),
      funcao('kidmais161_eventos_somente_acrescimo()'), funcao('kidmais161_revogar_link_cliente(uuid,uuid,text)'),
      funcao('kidmais161_cliente_mesclado()')],
    // CREATE TABLE/FUNCTION no schema; CREATE TRIGGER em clientes (posse); chaves das tabelas novas (REFERENCES). Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['clientes'], funcoes: [], referenciadas: ['empresas', 'clientes', 'festa_links_area', 'usuarios_administrativos']}}),
  '162': congelar({escopo: 'atribuição de anúncios no WhatsApp: duas tabelas novas vazias (marketing_whatsapp_protocolos, o protocolo opaco de 24 h do clique no site, e whatsapp_atendimento_origens, a origem comprovada da mensagem recebida, que some com ela) e o CHECK marketing_atrib_capturada_tem_campanha, que passa a aceitar CAPTURADO sem campanha só para META_ANUNCIO e GOOGLE no canal WHATSAPP; nenhuma linha muda; ACCESS EXCLUSIVE em marketing_atribuicoes e SHARE ROW EXCLUSIVE nas tabelas referenciadas até o COMMIT; o código confere o catálogo a cada uso e funciona sem ela',
    arquivos: [['precheck', 'database/checks/20261215_162_precheck.sql', '175b410b220b84947f2e390c9468df78a73c8ea7cf7261db120fb3ae07b91804'],
      ['migration', 'database/migrations/20261215_162_atribuicao_anuncios.sql', 'c0206ae4fbc474d69b1d7d5d74574a5eaa4c5e054d1c7ab94ff0375d1184f98b'],
      ['postcheck', 'database/checks/20261215_162_postcheck.sql', '14b32709827a01fda146d8c6a8ff6b953642557c5bc795429ac5db7213fae6e9']],
    // O CHECK de marketing_atribuicoes volta com o MESMO nome: o precheck confere a definição da 085 e o postcheck, a nova.
    criados: [tabela('marketing_whatsapp_protocolos'), tabela('whatsapp_atendimento_origens')],
    // CREATE TABLE no schema; ALTER TABLE (troca do CHECK) em marketing_atribuicoes (posse); REFERENCES nas outras. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['marketing_atribuicoes'], funcoes: [], referenciadas: ['empresas', 'estabelecimentos',
      'marketing_sites', 'marketing_campanhas', 'marketing_contatos', 'whatsapp_atendimento_conversas', 'whatsapp_atendimento_mensagens']}}),
  '163': congelar({escopo: 'a ocupação da festa avalia a formalização só do contrato dela: troca o corpo de kidmais019_ocupa(uuid), que para festa não confirmada avaliava kidmais019_formalizacao em todos os contratos do sistema a cada chamada; mesmo resultado, assinatura, volatilidade e privilégios; nenhuma linha muda e nenhuma tabela é travada; exige o conjunto 124 do módulo Festa e o código que aceita o conjunto 163 LIVE em tudo (portão de deploy)',
    arquivos: [['precheck', 'database/checks/20261216_163_precheck.sql', 'f276f4e833abafe89246afbda618f8779031a10657559eaec7b00d509add9c18'],
      ['migration', 'database/migrations/20261216_163_ocupa_por_festa.sql', 'd0e413f91bfcc80e77dfde6c11b790876cf3ab24dc3e009245928961ab06cc5b'],
      ['postcheck', 'database/checks/20261216_163_postcheck.sql', '076bbf9e27fda47b93934f220670cbd4a8bdcb59fd990a24eb1870ce6c6c3736']],
    // Troca pura de um corpo: criados = corpo da 163, origem = corpo da 019. Nenhum dos dois (deriva ou função ausente) = parcial, sem
    // reserva no registro. Sem `removidos`: os dois hashes são da mesma função e nunca valem juntos. Qualquer outra assinatura de
    // kidmais019_ocupa no schema public = parcial, antes ou depois da 163: o postcheck a recusa.
    criados: [corpo('corpo 163 de kidmais019_ocupa', 'kidmais019_ocupa(uuid)', 'a1c9649f72ec05c50a8788b427bdb13a895fbd821ed20d36255f8329b2e638e4')],
    proibidos: [['sobrecarga de kidmais019_ocupa', `EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'kidmais019_ocupa' AND p.oid IS DISTINCT FROM to_regprocedure('public.kidmais019_ocupa(uuid)'))`]],
    origem: [corpo('corpo 019 de kidmais019_ocupa', 'kidmais019_ocupa(uuid)', '5ab176bb20ce2a4d9f407f71edd3a8996696bf7fb1eb7e0183312b42de03f67f')],
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: ['kidmais019_ocupa(uuid)'], referenciadas: []}}),
  '164': congelar({escopo: 'contrato com a página das assinaturas num arquivo só: contrato_documentos.categoria passa a aceitar CONTRATO_ASSINADO, coluna nova documento_origem_id (FK composta para o contrato da mesma versão, obrigatória só nessa categoria), índice único de um por versão, função kidmais164_contrato_assinado_coerente e gatilho BEFORE INSERT só dessa categoria (mesma versão, revisão e retrato, as duas assinaturas do mesmo documento e os bytes do original preservados); nenhuma linha muda; ACCESS EXCLUSIVE em contrato_documentos até o COMMIT; o código confere o catálogo a cada uso e funciona sem ela',
    arquivos: [['precheck', 'database/checks/20261216_164_precheck.sql', 'b995e8927d59290faef567a432358e937e54f08308e3720077d5126433cb6591'],
      ['migration', 'database/migrations/20261216_164_contrato_com_assinaturas.sql', 'f6bf8f54bfe4c378c31cc51592e90c38ec8652528e9c32d0a369604e6e26df5c'],
      ['postcheck', 'database/checks/20261216_164_postcheck.sql', '0800ebe15ed1a14ce980c88bde0f8d67b6942033701035f6e299b75f71247280']],
    // O CHECK de categoria volta com o MESMO nome: o precheck confere a definição da 013 e o postcheck, a nova.
    criados: [coluna('contrato_documentos', 'documento_origem_id'), funcao('kidmais164_contrato_assinado_coerente()')],
    // CREATE FUNCTION (CREATE no schema); ALTER TABLE, índice e gatilho em contrato_documentos (posse dela), que também é a referenciada.
    privilegios: {criaNoSchema: true, alteradas: ['contrato_documentos'], funcoes: [], referenciadas: ['contrato_documentos']}}),
  '165': congelar({escopo: 'ordem fixa das junções na formalização do contrato: ALTER FUNCTION SET join_collapse_limit = 1 em kidmais019_formalizacao(uuid,uuid), kidmais061_conferencia_historica(uuid,uuid) e kidmais124_papel_cliente(uuid,uuid), para o PostgreSQL não gastar a primeira consulta de cada conexão procurando a ordem das junções; nenhum corpo muda (o módulo Festa confere o prosrc: sem portão de deploy), mesmo resultado, dono e privilégios; nenhuma linha muda e nenhuma tabela é travada; exige as definições vigentes da 061 e da 124 e, no registro, a 163 (independente da 161, da 162 e da 164)',
    arquivos: [['precheck', 'database/checks/20261216_165_precheck.sql', 'e9ff6be8b1fe5f1de57b25f9c95fb95d46f81ef565e9a920ae2c82797f5ec294'],
      ['migration', 'database/migrations/20261216_165_ordem_juncoes_formalizacao.sql', '8869b2b36420aad0e7ad199124c80a8550d3175420fc14dde74935b6a8e730e8'],
      ['postcheck', 'database/checks/20261216_165_postcheck.sql', '991693dd8a540bc2e2b90787f8ac9d32863f5de5508e2b6c94583296c756ec2e']],
    // Só a configuração muda, mas o pg_get_functiondef a inclui: criados = as três definições da 165, origem = as três de antes (124 e
    // 061), cada uma com o proconfig exato. Uma ou duas trocadas, qualquer deriva (corpo ou configuração) ou sobrecarga = parcial, sem reserva.
    criados: [corpoEConfig165('ordem fixa (165) em kidmais019_formalizacao', 'kidmais019_formalizacao(uuid,uuid)', 'd4f40c449603ce1ba1139be9122095023c673b743daf58216f7d9a05d693a684', CONFIG_165),
      corpoEConfig165('ordem fixa (165) em kidmais061_conferencia_historica', 'kidmais061_conferencia_historica(uuid,uuid)', 'ab609b8fb0e3a21e60c98aff9363008aee1237750b3e322efc4286e400c66a77', CONFIG_165),
      corpoEConfig165('ordem fixa (165) em kidmais124_papel_cliente', 'kidmais124_papel_cliente(uuid,uuid)', '33a0200c111b933e056dd38f01b142118dfb4ec99df9a48fac3ff3d399f12f29', CONFIG_165)],
    proibidos: ['kidmais019_formalizacao', 'kidmais061_conferencia_historica', 'kidmais124_papel_cliente'].map(f => [`sobrecarga de ${f}`, `EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = '${f}' AND p.oid IS DISTINCT FROM to_regprocedure('public.${f}(uuid,uuid)'))`]),
    origem: [corpoEConfig165('definição 124 de kidmais019_formalizacao', 'kidmais019_formalizacao(uuid,uuid)', '3f1ba7f1c6351c3a752aab55e375bc5e816a5ffe0323b2fad01c8a77504f3ed0', CONFIG_ANTES_165),
      corpoEConfig165('definição 061 de kidmais061_conferencia_historica', 'kidmais061_conferencia_historica(uuid,uuid)', '244fdd9df9d39edf6dc0b1eb1fd6b37576901fe393f5d3656f9f4ef481ef1b7b', CONFIG_ANTES_165),
      corpoEConfig165('definição 124 de kidmais124_papel_cliente', 'kidmais124_papel_cliente(uuid,uuid)', '9e53cb1e82ac01a646a5b54ae35ffcbebab76555ba557b605ebcd74d0aeec0b3', CONFIG_ANTES_165)],
    // ALTER FUNCTION ... SET pede só a posse das três; nada é criado no schema.
    privilegios: {criaNoSchema: false, alteradas: [], funcoes: ['kidmais019_formalizacao(uuid,uuid)', 'kidmais061_conferencia_historica(uuid,uuid)', 'kidmais124_papel_cliente(uuid,uuid)'], referenciadas: []}}),
  '166': congelar({escopo: 'Pix das parcelas pela conta Asaas do buffet, confirmado com um clique (C1): tabelas novas empresa_pix_provedor, pix_provedor_rotas, parcela_cobrancas_pix, pix_provedor_eventos, pix_a_conferir, pix_cobranca_vistos e pix_conciliacao_rodadas (vazias, RLS forçada nas cinco de empresa), onze funções kidmais166_*, gatilhos de integridade nas tabelas novas e de invalidação AFTER nas tabelas financeiras (parcelas, planos, cronogramas, recebimentos, alocações, estornos, devoluções, ajustes, pagamentos e contratos); pagamento_eventos não muda (sem ator SISTEMA); nenhuma linha muda; travas fortes nas tabelas financeiras até o COMMIT; sem a 166 o código segue como hoje (só o QR estático)',
    arquivos: [['precheck', 'database/checks/20261216_166_precheck.sql', 'bfe727e738d7212f91cfeb9962abcc1d4e219b6b1b0793ffd9829c13c211906e'],
      ['migration', 'database/migrations/20261216_166_pix_parcela_provedor.sql', '5e49df6c0fe54b750c0b3ddc858d70a9b299704a8880e729dfde1d972027de19'],
      ['postcheck', 'database/checks/20261216_166_postcheck.sql', '3f0dd07baf8d94694bfad8b871cf52b8dfd0e554354dcfd7a8e2822375635434']],
    // Todos presentes = presente; nenhum = ausente; mistura = parcial.
    criados: [tabela('empresa_pix_provedor'), tabela('pix_provedor_rotas'), tabela('parcela_cobrancas_pix'), tabela('pix_provedor_eventos'),
      tabela('pix_a_conferir'), tabela('pix_conciliacao_rodadas'), tabela('pix_cobranca_vistos'),
      funcao('kidmais166_alcance(uuid)'), funcao('kidmais166_empresa_da_cadeia(uuid,uuid,uuid)'), funcao('kidmais166_empresa_do_pagamento(uuid)'), funcao('kidmais166_conexao_imutavel()'), funcao('kidmais166_conexao_rota()'), funcao('kidmais166_cobranca_integra()'), funcao('kidmais166_conferir_integro()'), funcao('kidmais166_invalidar(uuid,uuid,text,text)'), funcao('kidmais166_gatilho_invalidar()'), funcao('kidmais166_vistos_imutaveis()'), funcao('kidmais166_rota_webhook(text)')],
    // CREATE TABLE/FUNCTION no schema; gatilhos nas tabelas financeiras (posse); chaves para empresas,
    // usuarios_administrativos, pagamentos, pagamento_planos, pagamento_parcelas e pagamento_recebimentos (REFERENCES). Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['pagamento_recebimento_alocacoes', 'pagamento_recebimentos', 'pagamento_estornos',
      'pagamento_parcelas', 'pagamento_planos', 'pagamento_cronogramas', 'pagamento_ajustes_contratuais', 'pagamento_devolucoes', 'pagamentos', 'contratos'],
      funcoes: [], referenciadas: ['empresas', 'usuarios_administrativos', 'pagamentos', 'pagamento_planos', 'pagamento_parcelas', 'pagamento_recebimentos']}}),
  '167': congelar({escopo: 'equipe da festa (M02-F1): quatro tabelas novas vazias (prestadores, festa_vagas, festa_designacoes e festa_equipe_eventos), com dois gatilhos de conferência só nas tabelas novas (festa e versão pela cadeia festa → contrato → fechamento → empresa) e sem mudar tabela existente; nenhuma linha muda; o código roda com e sem a 167 e a tela fica atrás de EQUIPE_ENABLED',
    arquivos: [['precheck', 'database/checks/20261217_167_precheck.sql', '25668c5ef7c9d4f5f369b04facfe4e176ba7b18d7ee60db5804f823f52702310'],
      ['migration', 'database/migrations/20261217_167_equipe_festa.sql', '1fca6c6d89861e607fd85c06b6410a242174aa956f95b2467edce29cada08362'],
      ['postcheck', 'database/checks/20261217_167_postcheck.sql', '611b3d98c9a3fe0604537c87bf500d3a8cfbe7e6b87ec2372cc0e60d0e85b1ed']],
    criados: [tabela('prestadores'), tabela('festa_vagas'), tabela('festa_designacoes'), tabela('festa_equipe_eventos'),
      funcao('kidmais167_vaga_conferir()'), funcao('kidmais167_evento_conferir()')],
    // CREATE TABLE e CREATE FUNCTION no schema; REFERENCES só nos alvos reais das FKs que já existem (as demais FKs apontam
    // para tabelas criadas pela própria 167). Os gatilhos (SECURITY INVOKER) leem festas, contratos, fechamentos e
    // contrato_versoes com o papel de QUEM ESCREVE nas tabelas novas, em tempo de execução: é o SELECT que o papel da
    // aplicação já tem e não um privilégio da aplicação da 167 (as tabelas nascem vazias e nenhum gatilho dispara aqui).
    // Nenhuma tabela existente é alterada. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas', 'festas', 'contrato_versoes', 'usuarios_administrativos']}}),
  '168': congelar({escopo: 'convites da equipe (M02-F2): quatro tabelas novas vazias (festa_vaga_reservas, festa_vaga_ofertas, festa_vaga_aceites e festa_equipe_convite_eventos), gatilhos que impedem alterar ou apagar aceite e conferem a designação dele (tabelas novas), dois gatilhos AFTER UPDATE em contrato_fluxos e fechamentos que encerram as ofertas abertas quando a festa é remarcada ou muda de unidade ou salão, um gatilho AFTER UPDATE em festa_vagas que desfaz a aprovação das reservas quando os termos da vaga mudam e um BEFORE UPDATE em festa_designacoes que impede trocar empresa, vaga ou profissional da designação citada por um aceite, e uma chave única (empresa_id, vaga_id, prestador_id, id) em festa_designacoes, alvo da FK composta do aceite (r4; o id já é único, nenhuma linha é recusada); nenhuma coluna de tabela existente muda; trava festa_designacoes em ACCESS EXCLUSIVE (ADD CONSTRAINT UNIQUE com o índice criado na hora, sem CONCURRENTLY: o registro aplica o corpo numa transação só e festa_designacoes é da 167, pequena) e contrato_fluxos, fechamentos e festa_vagas em SHARE ROW EXCLUSIVE (CREATE TRIGGER) até o COMMIT; exige a 167; nenhuma linha muda; o código roda com e sem a 168 e tudo fica atrás de EQUIPE_ENABLED',
    arquivos: [['precheck', 'database/checks/20261218_168_precheck.sql', '92975d159ef5f08e8a0d027f3b91fc179b32930bcfb98584eefdfc1aa4f706d6'],
      ['migration', 'database/migrations/20261218_168_equipe_convites.sql', 'cc25c339b5f85a1e9a2e4530df2eee80cfad753f80fbcaf28f4dbc2255f39437'],
      ['postcheck', 'database/checks/20261218_168_postcheck.sql', '00c764b2f6978e21da7cfb707c5d5fde199ea7ff988929c49b274bf32c9aab17']],
    criados: [tabela('festa_vaga_reservas'), tabela('festa_vaga_ofertas'), tabela('festa_vaga_aceites'), tabela('festa_equipe_convite_eventos'),
      funcao('kidmais168_aceite_imutavel()'), funcao('kidmais168_aceite_conferir()'), funcao('kidmais168_remarcacao_encerra_ofertas()'),
      funcao('kidmais168_vaga_invalida_aprovacoes()'), funcao('kidmais168_designacao_do_aceite()'),
      restricaoNaTabela('festa_designacoes', 'kidmais168_designacoes_aceite_uk')],
    // CREATE TABLE e CREATE FUNCTION no schema; REFERENCES só nos alvos que já existem (167 e usuários); as demais FKs
    // apontam para tabelas criadas pela própria 168. CREATE TRIGGER em contrato_fluxos, fechamentos, festa_vagas e festa_designacoes e o ADD CONSTRAINT UNIQUE em festa_designacoes (r4) exigem a posse delas
    // (alteradas); os gatilhos (SECURITY INVOKER) leem contrato_versoes, festas e contratos com o papel de quem remarca, em
    // tempo de execução. Nenhuma linha muda na aplicação. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['contrato_fluxos', 'fechamentos', 'festa_vagas', 'festa_designacoes'], funcoes: [], referenciadas: ['usuarios_administrativos', 'prestadores', 'festa_vagas', 'festa_designacoes']}}),
  '169': congelar({escopo: 'regra de equipe por pacote (M02-F1c.1): quatro tabelas novas vazias (equipe_regras, equipe_regra_faixas, equipe_regra_funcoes e equipe_regra_faixa_funcoes), com faixas de convidados sem sobreposição garantidas por EXCLUDE (int4range inclusivo) e por isso a extensão btree_gist (CREATE EXTENSION IF NOT EXISTS; o precheck confere que está disponível e, se ainda não instalada, que quem aplica tem CREATE no banco; o rollback não a remove), e a chave única de apoio (empresa_id, id) em pacotes, alvo da FK composta da regra (o id já é a chave primária, nenhuma linha é recusada); nenhuma coluna de tabela existente muda; trava pacotes em ACCESS EXCLUSIVE (ADD CONSTRAINT UNIQUE com o índice criado na hora, sem CONCURRENTLY: o registro aplica o corpo numa transação só e pacotes é pequena) até o COMMIT; sem funções e sem gatilhos; exige a 167; nenhuma linha muda; o código roda com e sem a 169 e tudo fica atrás de EQUIPE_ENABLED',
    arquivos: [['precheck', 'database/checks/20261219_169_precheck.sql', '06cec4ff771aec1560115fc4282d696d4567be4569615ae1b5ad53195296de5a'],
      ['migration', 'database/migrations/20261219_169_equipe_regras.sql', '62624b9b89fa656cee210e18fd088099ad2fdfc7538e589765d5694efe553dcd'],
      ['postcheck', 'database/checks/20261219_169_postcheck.sql', 'd6330788fb3462fedede35e153a1f45bac4861b100e1a5188720463ab890041d']],
    criados: [tabela('equipe_regras'), tabela('equipe_regra_faixas'), tabela('equipe_regra_funcoes'), tabela('equipe_regra_faixa_funcoes'),
      restricaoNaTabela('pacotes', 'kidmais169_pacotes_empresa_id_uk')],
    // CREATE TABLE no schema; REFERENCES nos alvos que já existem (empresas, usuários e pacotes, este pela FK composta); as
    // demais FKs apontam para tabelas criadas pela própria 169. O ADD CONSTRAINT UNIQUE em pacotes exige a posse dela
    // (alteradas). CREATE EXTENSION btree_gist (confiável) pede CREATE no banco só se ainda não instalada: conferido no precheck.
    // Nenhuma linha muda na aplicação. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['pacotes'], funcoes: [], referenciadas: ['empresas', 'usuarios_administrativos', 'pacotes']}}),
  '170': congelar({escopo: 'recibo da equipe sugerida (M02-F1c.2): troca, com o MESMO nome, o CHECK kidmais167_eventos_tipo_check de festa_equipe_eventos pela lista da 167 mais SUGESTAO_APLICADA (mais largo: toda linha existente continua válida; a validação percorre a tabela, pequena, sob ACCESS EXCLUSIVE até o COMMIT); nenhuma coluna, tabela, índice, função ou gatilho muda; nenhuma linha muda; exige a 167 e a 169; o código roda com e sem a 170 (sem ela o botão de criar as vagas sugeridas fica indisponível) e tudo fica atrás de EQUIPE_ENABLED',
    arquivos: [['precheck', 'database/checks/20261221_170_precheck.sql', '75d48feebed887f8d0b5b713e2da99273c0e8bd2ba25c3cb2401babdc10d576e'],
      ['migration', 'database/migrations/20261221_170_equipe_sugestao_aplicada.sql', 'b934456327d93b8fd9764f5c573380006e60b785edff9d4a920e5e2de685a834'],
      ['postcheck', 'database/checks/20261221_170_postcheck.sql', '3d4e28a060faf16ccdb723af677865d291ed8a0a89e3667a99a86e7e845fa7d7']],
    criados: [tiposEventosEquipe('kidmais167_eventos_tipo_check (lista da 170)', [...TIPOS_EVENTOS_167, 'SUGESTAO_APLICADA'])],
    origem: [tiposEventosEquipe('kidmais167_eventos_tipo_check (lista da 167)', TIPOS_EVENTOS_167, true)],
    // ALTER TABLE (troca do CHECK) em festa_equipe_eventos pede a posse dela; nada é criado no schema. Sem GRANT.
    privilegios: {criaNoSchema: false, alteradas: ['festa_equipe_eventos'], funcoes: [], referenciadas: []}}),
  '172': congelar({escopo: 'fornecedores da festa (M02-F6): três tabelas novas vazias (fornecedores, festa_fornecimentos e fornecedor_eventos), com dois gatilhos de conferência só nas tabelas novas (festa pela cadeia festa → contrato → fechamento → empresa) e sem mudar tabela existente; sem conta a pagar; nenhuma linha muda; o código roda com e sem a 172 e a tela fica atrás de EQUIPE_ENABLED',
    arquivos: [['precheck', 'database/checks/20261221_172_precheck.sql', '8b539e9f78103b0f38d175789bf26389ab178e9bc4323b427a338c318b693e33'],
      ['migration', 'database/migrations/20261221_172_fornecedores_festa.sql', 'eecd5b0ded49acc83badf8f5bc64fd516d735bb86db66bfe56cb0a6a15c1017f'],
      ['postcheck', 'database/checks/20261221_172_postcheck.sql', '94b312a2483faba8bae7df9721bce872ec0d2dff17de50cabff0c1dde1fd1f18']],
    criados: [tabela('fornecedores'), tabela('festa_fornecimentos'), tabela('fornecedor_eventos'),
      funcao('kidmais172_fornecimento_conferir()'), funcao('kidmais172_evento_conferir()')],
    // CREATE TABLE e CREATE FUNCTION no schema; REFERENCES só nos alvos reais das FKs que já existem (as demais apontam para tabelas
    // criadas pela própria 172). Os gatilhos (SECURITY INVOKER) leem festas, contratos e fechamentos com o papel de QUEM ESCREVE nas
    // tabelas novas, em tempo de execução (as tabelas nascem vazias e nenhum gatilho dispara aqui). Nenhuma tabela existente é
    // alterada. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas', 'festas', 'usuarios_administrativos']}}),
  '171': congelar({escopo: 'aplicativo do freelancer (M02-F5a): cinco tabelas novas vazias (equipe_pessoas, equipe_app_links, equipe_pessoa_vinculos, equipe_app_sessoes e equipe_app_eventos); nenhuma função, nenhum gatilho, nenhuma tabela existente alterada e nenhuma linha existente muda; as FKs pedem SHARE ROW EXCLUSIVE em prestadores e usuarios_administrativos durante a criação, até o COMMIT. Exige a 167; só pelo registro.',
    arquivos: [['precheck', 'database/checks/20261222_171_precheck.sql', '2775ac53cc18d4b2bb53d6273c4368c0f29810276afb09c8b37991328d1ea987'],
      ['migration', 'database/migrations/20261222_171_equipe_app_freelancer.sql', '2bd13b3b8eb1ea1706980f570c4d8e5247dac7793dcc14eacc0dc11dcea5ef60'],
      ['postcheck', 'database/checks/20261222_171_postcheck.sql', '9e30e0783cce33d7c26d8b2799f5b0c736ab6e31233f210f91fa0300e810e870']],
    criados: [tabela('equipe_pessoas'), tabela('equipe_app_links'), tabela('equipe_pessoa_vinculos'), tabela('equipe_app_sessoes'), tabela('equipe_app_eventos')],
    // CREATE TABLE no schema; REFERENCES só nos alvos que já existem (prestadores da 167 e usuários); as demais FKs apontam para
    // tabelas criadas pela própria 171. Nenhuma tabela existente é alterada e nenhuma linha muda na aplicação. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['usuarios_administrativos', 'prestadores']}}),
  '173': congelar({escopo: 'Última revisão do nome do WhatsApp por linha. Uma tabela nova sem alterar dados existentes.',
    arquivos: [['precheck', 'database/checks/20261222_173_precheck.sql', '71c906226a9465d7f87440ad4e8025a751408840c5bd94818a56dc0de03fe53c'],
      ['migration', 'database/migrations/20261222_173_whatsapp_nome.sql', '650b9926e13f1e89be7a64cc2f05897ed65248ade699da6bbd3a339fbfb26fd8'],
      ['postcheck', 'database/checks/20261222_173_postcheck.sql', '533078eccdd74b0f41487f3c6a5cb04c2c2574ac8c7cc6ed53383f6ed91abdfb']],
    criados: [tabela('whatsapp_revisoes_nome')],
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: []}}),
  '177': congelar({escopo: 'opção do buffet de somar o Pix à vista ao desconto do dia (coluna nova com padrão falso em empresa_regras_pagamento; nenhum buffet é ligado, nenhuma linha muda e nenhum fechamento ou contrato muda; o código roda com e sem a 177); exige a 077',
    arquivos: [['precheck', 'database/checks/20261222_177_precheck.sql', '16b7aef34bc3d390c0c0db0200cfdeffe6a3607eb7e303520ae7298a85677414'],
      ['migration', 'database/migrations/20261222_177_pix_soma_dia.sql', 'c104de2ace949d52057b2ad70dda4a0764fe4483493e9aa271513f1d0dd950e4'],
      ['postcheck', 'database/checks/20261222_177_postcheck.sql', '33c7a44031db87af7ca17d87edf7f51701962a9ae35ad3b5a1609afa17d8067a']],
    criados: [coluna('empresa_regras_pagamento', 'pix_avista_soma_dia')],
    // ALTER TABLE ADD COLUMN em empresa_regras_pagamento pede a posse dela; nada é criado no schema. Sem GRANT.
    privilegios: {criaNoSchema: false, alteradas: ['empresa_regras_pagamento'], funcoes: [], referenciadas: []}}),
  '176': congelar({escopo: 'prazo de quitação do Pix parcelado (D-BX-5): tabela nova empresa_pix_prazo_quitacao (dias antes da festa por empresa, 0 a 30, sem linha = 7) e coluna nova anulável contrato_versoes.prazo_quitacao_pix_dias com CHECK (copiada só quando o contrato nasce; nula = limite no dia da festa); nenhuma linha muda; ACCESS EXCLUSIVE em contrato_versoes até o COMMIT; nenhum gatilho, função ou restrição existente muda; o código confere o catálogo a cada uso e funciona sem ela',
    arquivos: [['precheck', 'database/checks/20261222_176_precheck.sql', 'f3b407883109e6426f53375cfa1f6f676c62000759b68c08c86f0da8e4d5c94c'],
      ['migration', 'database/migrations/20261222_176_prazo_quitacao_pix.sql', '0ab69366501556209d78a981528a20f2ae8a941ebdef176d050e5d52ee36d66e'],
      ['postcheck', 'database/checks/20261222_176_postcheck.sql', '8ebaa5638344cc2a781332fb0ca07033442af649b842a24cd4e603fa2e51088d']],
    criados: [tabela('empresa_pix_prazo_quitacao'), coluna('contrato_versoes', 'prazo_quitacao_pix_dias')],
    // CREATE TABLE no schema; ALTER TABLE em contrato_versoes (posse dela); REFERENCES nos alvos das duas FKs da tabela nova. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['contrato_versoes'], funcoes: [], referenciadas: ['empresas', 'usuarios_administrativos']}}),
  '178': congelar({escopo: 'cadastro do freelancer pelo aplicativo (M02-F5b): três tabelas novas vazias (equipe_cadastro_codigos, equipe_cadastro_pedidos e equipe_pessoa_enderecos); nenhuma função, nenhum gatilho, nenhuma tabela existente alterada e nenhuma linha existente muda; as FKs pedem SHARE ROW EXCLUSIVE em empresas, prestadores, usuarios_administrativos e equipe_pessoas durante a criação, até o COMMIT. Exige a 167 e a 171, e não a 176; só pelo registro.',
    arquivos: [['precheck', 'database/checks/20261222_178_precheck.sql', '9dcfdc2543e77ce773819cb5943814eda9f76f913b04f670fcd6be4c71cc890c'],
      ['migration', 'database/migrations/20261222_178_equipe_cadastro_app.sql', '92f42cfc07ff5c3c6dfb1a56adba1a94968c7e16ca10f583a5aa10cb979d3258'],
      ['postcheck', 'database/checks/20261222_178_postcheck.sql', '0938834666baeeb28a809297f58efe43b61e8c205a8e04298908cbe70b8e4257']],
    criados: [tabela('equipe_cadastro_codigos'), tabela('equipe_cadastro_pedidos'), tabela('equipe_pessoa_enderecos')],
    // CREATE TABLE no schema; REFERENCES só em tabelas que já existem. Nenhuma tabela existente é alterada. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas', 'usuarios_administrativos', 'prestadores', 'equipe_pessoas']}}),
  '180': congelar({escopo: 'histórico de festas do freelancer e base da nota (M02-F5b): CREATE TABLE equipe_historico_inicio (uma linha, a hora em que o registro começou), equipe_escala_fatos (o que aconteceu em cada escala, com contestação) e equipe_escala_fato_eventos (histórico do registro); nenhuma função, nenhum gatilho, nenhuma tabela existente alterada e nenhuma linha existente muda; exige a 168 e a 171; as FKs pedem SHARE ROW EXCLUSIVE em festa_designacoes, usuarios_administrativos e equipe_pessoas durante a criação, até o COMMIT. Só acrescenta.',
    arquivos: [['precheck', 'database/checks/20261222_180_precheck.sql', 'beb7f6569d25e697b8a803ebf19faf042bf4ef8d68ea5c7a3d6f0d8bc75436ee'],
      ['migration', 'database/migrations/20261222_180_equipe_historico_nota.sql', 'b3e2923d14c85dadabd444d7fa40f42f942dfeb3d08bb53305945dbd1c0087e3'],
      ['postcheck', 'database/checks/20261222_180_postcheck.sql', '41b4549994cce64ab25ed4328953f6bdff18417dfd09894d18e68d22a7a7f04a']],
    criados: [tabela('equipe_historico_inicio'), tabela('equipe_escala_fatos'), tabela('equipe_escala_fato_eventos')],
    // CREATE TABLE no schema; REFERENCES só em tabelas que já existem. Nenhuma tabela existente é alterada. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['festa_designacoes', 'usuarios_administrativos', 'equipe_pessoas']}}),
  '175': congelar({escopo: 'chamada em lote da equipe (M02 tela B, B1a): coluna nova chamada_id (nula) em festa_vaga_ofertas, estado ESPERA (troca, com nomes novos kidmais175_*, os CHECKs de estado e de fim da 168 por versões mais largas; toda linha existente continua válida), CHECK de que ESPERA só existe em chamada, chave única (empresa_id, id, festa_id, prestador_id) em festa_vaga_ofertas, alvo da FK do aceite que deixa de exigir a mesma vaga da oferta (a troca da FK revalida festa_vaga_aceites, pequena), gatilho BEFORE INSERT kidmais175_aceites_da_chamada que só aceita vaga diferente quando a oferta é de chamada, índice único da oferta aberta ou em espera por vaga e profissional (troca o da 168) e dois índices parciais novos, e o CHECK de tipos de festa_equipe_convite_eventos com CHAMADA_CRIADA, APROVACAO_PELO_PADRAO, OFERTA_EM_ESPERA e ESPERA_REABERTA, e o corpo da função de gatilho kidmais168_remarcacao_encerra_ofertas() trocado (CREATE OR REPLACE, mesmo gatilho, mesma assinatura) para encerrar também a ESPERA na remarcação; trava festa_vaga_ofertas, festa_vaga_aceites e festa_equipe_convite_eventos em ACCESS EXCLUSIVE até o COMMIT; exige a 168; nenhuma linha muda; o código roda com e sem a 175 (sem ela chamar pessoas, reabrir a espera e mais vagas iguais respondem 503) e tudo fica atrás de EQUIPE_ENABLED',
    arquivos: [['precheck', 'database/checks/20261222_175_precheck.sql', '817ad99f3d912fa4b8df45bfe64a1b39f8000b7772608f1ebc044641d674d19b'],
      ['migration', 'database/migrations/20261222_175_equipe_chamada.sql', 'f3a41784123d49e2eabfeaddb59b215dbc7935d0422215d95c0240bb8ea3b224'],
      ['postcheck', 'database/checks/20261222_175_postcheck.sql', '8ab6f33dc175e62046409cf207d9460b4ab6b84eecea69125a0169259770940c']],
    criados: [coluna('festa_vaga_ofertas', 'chamada_id'),
      ...['kidmais175_ofertas_estado_check', 'kidmais175_ofertas_fim_check', 'kidmais175_ofertas_espera_check', 'kidmais175_ofertas_festa_uk']
        .map(c => restricaoNaTabela('festa_vaga_ofertas', c)),
      restricaoNaTabela('festa_vaga_aceites', 'kidmais175_aceites_oferta_fk'),
      restricaoNaTabela('festa_equipe_convite_eventos', 'kidmais175_eventos_tipo_check'),
      tabela('kidmais175_ofertas_aberta_uk'), tabela('kidmais175_ofertas_chamada_idx'), tabela('kidmais175_ofertas_espera_idx'),
      funcao('kidmais175_aceite_da_chamada()')],
    removidos: [...['kidmais168_ofertas_estado_check', 'kidmais168_ofertas_fim_check'].map(c => restricaoNaTabela('festa_vaga_ofertas', c)),
      restricaoNaTabela('festa_vaga_aceites', 'kidmais168_aceites_oferta_fk'),
      restricaoNaTabela('festa_equipe_convite_eventos', 'kidmais168_eventos_tipo_check'), tabela('kidmais168_ofertas_aberta_uk')],
    origem: [...['kidmais168_ofertas_estado_check', 'kidmais168_ofertas_fim_check'].map(c => restricaoNaTabela('festa_vaga_ofertas', c)),
      restricaoNaTabela('festa_vaga_aceites', 'kidmais168_aceites_oferta_fk'),
      restricaoNaTabela('festa_equipe_convite_eventos', 'kidmais168_eventos_tipo_check'), tabela('kidmais168_ofertas_aberta_uk')],
    // ALTER TABLE nas três tabelas da 168 pede a posse delas; CREATE FUNCTION no schema; o CREATE OR REPLACE da função de
    // remarcação da 168 pede a posse dela. A FK nova do aceite referencia festa_vaga_ofertas, já entre as alteradas. Nenhuma linha
    // muda. Sem GRANT. O postcheck da 168 acusa divergência depois da 175 (gatilho novo e corpo trocado), como o da 167 depois da 168:
    // a 175 é conferida só pelo registro.
    privilegios: {criaNoSchema: true, alteradas: ['festa_vaga_ofertas', 'festa_vaga_aceites', 'festa_equipe_convite_eventos'],
      funcoes: ['kidmais168_remarcacao_encerra_ofertas()'], referenciadas: []}}),
  '181': congelar({escopo: 'origem SESSAO_APP no convite da equipe (M02 tela B, B1b): troca, com nomes novos kidmais181_*, os dois CHECKs de origem da 168 (festa_vaga_aceites aceita POSSE_DO_LINK ou SESSAO_APP; festa_equipe_convite_eventos ganha SESSAO_APP sem usuario_id) por versões mais largas (toda linha existente continua válida); nenhuma coluna, índice, função, gatilho ou linha muda; trava festa_vaga_aceites e festa_equipe_convite_eventos em ACCESS EXCLUSIVE (leituras também esperam) até o COMMIT; a operação é curta, sem reescrever linhas além da validação dos dois CHECKs; o código roda com e sem a 181 (sem ela, responder pelo aplicativo dá 503 e o link segue igual) e a rota fica atrás da chave do aplicativo; exige a 168 e a 171 e, no registro, segue a 175',
    arquivos: [['precheck', 'database/checks/20261223_181_precheck.sql', '913fe0a39d4c59a4e759f35dd004453103e7f86cb0d346c586171463fa5b511b'],
      ['migration', 'database/migrations/20261223_181_equipe_convite_pela_conta.sql', 'd32445ef13595ce02fd5d4e8b7f818d1f5fb78ae197ebd190056818c9508d7aa'],
      ['postcheck', 'database/checks/20261223_181_postcheck.sql', '9ac826877a587549f4c0cf5e14f2beb4f1b091be564912b0306cd74f62fd9260']],
    criados: [restricaoNaTabela('festa_vaga_aceites', 'kidmais181_aceites_origem_check'),
      restricaoNaTabela('festa_equipe_convite_eventos', 'kidmais181_eventos_origem_check')],
    removidos: [restricaoNaTabela('festa_vaga_aceites', 'kidmais168_aceites_origem_check'),
      restricaoNaTabela('festa_equipe_convite_eventos', 'kidmais168_eventos_origem_check')],
    origem: [restricaoNaTabela('festa_vaga_aceites', 'kidmais168_aceites_origem_check'),
      restricaoNaTabela('festa_equipe_convite_eventos', 'kidmais168_eventos_origem_check')],
    // ALTER TABLE nas duas tabelas da 168 pede a posse delas; nada é criado no schema. Nenhuma linha muda. Sem GRANT. Os postchecks
    // da 168 e da 175 acusam divergência nas restrições dessas tabelas depois da 181: a 181 é conferida só pelo registro.
    privilegios: {criaNoSchema: false, alteradas: ['festa_vaga_aceites', 'festa_equipe_convite_eventos'], funcoes: [], referenciadas: []}}),
  '182': congelar({escopo: 'horário da vaga da equipe em minuto cheio (M02 tela B, B1b-2): acrescenta só o CHECK validado kidmais182_vagas_minuto_check em festa_vagas (inicio e fim com segundos e microssegundos zerados); recusa, sem corrigir nada, se houver vaga fora do minuto cheio (corrigir é decisão de Felipe); nenhuma coluna, índice, função, gatilho ou linha muda; trava festa_vagas em ACCESS EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 182 (sem ela, duas vagas só formam o mesmo turno com início e fim iguais até o microssegundo; horários que diferem só em segundos ou microssegundos ficam em grupos separados); exige a 167 e, no registro, segue a 181',
    arquivos: [['precheck', 'database/checks/20261224_182_precheck.sql', '837c8d0bf06e6f6dca9e06a810f3ac8844739e1578855d0cb54916d185803cf7'],
      ['migration', 'database/migrations/20261224_182_equipe_vaga_minuto_exato.sql', 'd5e8318c4da6b2d2ab6b5e8823263c02538c990199ecf038cf6e7d75bb8bd8ff'],
      ['postcheck', 'database/checks/20261224_182_postcheck.sql', '6e135b21af131a02ba9a05b9e96aa31dad57b1ea2451ed36a3949f0906bfa9c9']],
    // Dois sentinelas: o nome e a definição exata validada (a do postcheck). Com um só, a 182 nunca leria parcial; assim um CHECK
    // com o nome certo e outra definição (ou NOT VALID) é parcial e a sucessora de trecho da 167 recusa (SUCESSORA_PARCIAL 182).
    criados: [restricaoNaTabela('festa_vagas', 'kidmais182_vagas_minuto_check'),
      ['kidmais182_vagas_minuto_check (definição exata, validada)', `EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.festa_vagas') AND conname = 'kidmais182_vagas_minuto_check' AND contype = 'c' AND convalidated AND pg_get_constraintdef(oid) = '${DEF_MINUTO_182}')`]],
    // ALTER TABLE em festa_vagas (da 167) pede a posse dela; nada é criado no schema. Nenhuma linha muda. Sem GRANT. O postcheck da
    // 167 confere o sha256 do conjunto de restrições de festa_vagas: com a 182 presente vale o hash do postcheck da 182
    // (SUCESSORA_DE_TRECHO '167', trecho da 182).
    privilegios: {criaNoSchema: false, alteradas: ['festa_vagas'], funcoes: [], referenciadas: []}}),
  '183': congelar({escopo: 'excluir a própria conta no aplicativo do freelancer (M02-F5b, melhoria 4): em equipe_pessoas, cpf, nome, email, telefone e nascimento passam a aceitar nulo (só na conta excluída, pelo CHECK kidmais183_pessoas_exclusao_check) e entram as colunas excluida_em e menor_na_exclusao, nulas; os CHECKs de motivo de equipe_app_links e de tipo de equipe_app_eventos da 171 são trocados, com nomes novos kidmais183_*, por versões mais largas (toda linha existente continua válida); nenhuma linha, índice, função ou gatilho muda; trava as três tabelas em ACCESS EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 183 (sem ela, o Perfil mantém o pedido por e-mail e excluir responde 503); exige a 171 e a 181 e, no registro, segue a 182',
    arquivos: [['precheck', 'database/checks/20261224_183_precheck.sql', '7ac42d769cb695ab0cd75ac5ef29fc49112348e05a31599c59d247fd451a6f5d'],
      ['migration', 'database/migrations/20261224_183_equipe_app_excluir_conta.sql', '686fbe42e05d4dedb60eb63453a9590b164df93fa6e3eedf4c4f5259d0d72b9a'],
      ['postcheck', 'database/checks/20261224_183_postcheck.sql', 'd4b40a2ac965333b828acae461449f7b27a858962cf71391cfac29a6f64d5436']],
    // Cada CHECK pelo nome e pela definição exata validada: nome certo com outra definição (ou NOT VALID) é parcial, e a sucessora de
    // trecho da 171 recusa (SUCESSORA_PARCIAL 183).
    criados: [coluna('equipe_pessoas', 'excluida_em'), coluna('equipe_pessoas', 'menor_na_exclusao'),
      restricaoExata('equipe_pessoas', 'kidmais183_pessoas_exclusao_check', '7d21acb02418e61967b3d06b83922f4a16349cd560528cbc51a2e34fe36f211e'),
      restricaoExata('equipe_app_links', 'kidmais183_links_motivo_check', 'd494c40794234fc2fd574f60ea56a5cef96210588909734c612a88c1d7b2f990'),
      restricaoExata('equipe_app_eventos', 'kidmais183_eventos_tipo_check', '2a9e955e1c6114c015d0783e26c0ec502b8ca5a1f17d5e198754c5139d1c2787')],
    removidos: [restricaoNaTabela('equipe_app_links', 'kidmais171_links_motivo_check'),
      restricaoNaTabela('equipe_app_eventos', 'kidmais171_eventos_tipo_check')],
    origem: [restricaoNaTabela('equipe_app_links', 'kidmais171_links_motivo_check'),
      restricaoNaTabela('equipe_app_eventos', 'kidmais171_eventos_tipo_check')],
    // ALTER TABLE nas três tabelas da 171 pede a posse delas; nada é criado no schema. Nenhuma linha muda. Sem GRANT. Com a 183
    // presente, a 171 é conferida com os quatro hashes do postcheck da 183 (SUCESSORA_DE_TRECHO '171').
    privilegios: {criaNoSchema: false, alteradas: ['equipe_app_links', 'equipe_pessoas', 'equipe_app_eventos'], funcoes: [], referenciadas: []}}),
  '185': congelar({escopo: 'evento da limpeza por prazo dos profissionais sem autor (D-EF-8): em festa_equipe_eventos, usuario_id passa a aceitar nulo, só no evento em que a rotina removeu os dados pelo fim do prazo (CHECK validado kidmais185_eventos_autor_check: PRESTADOR_ATUALIZADO com dados.remocao.origem = PRAZO); todo outro evento continua exigindo autor; nenhuma linha, índice, função ou gatilho muda; trava festa_equipe_eventos em ACCESS EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 185 (sem ela a limpeza só conta, não apaga) e a rotina fica atrás de EQUIPE_LIMPEZA_PRAZO, desligada por padrão; exige a 167 e a 170; segue a 170 no registro',
    arquivos: [['precheck', 'database/checks/20261225_185_precheck.sql', 'b726cb35351c3429609d7dfe9ead8c073e5a64bbd9a13286f2e0359b856a3a54'],
      ['migration', 'database/migrations/20261225_185_equipe_limpeza_sem_autor.sql', '179605b354233ca6ecd578badc9d27bdf3b71e03efb2ffcfacb1c5b89c35a09e'],
      ['postcheck', 'database/checks/20261225_185_postcheck.sql', '3f532b12f92bc64e707d47f764d5503d147c678c92221fc2e030967a5791a737']],
    // O CHECK pelo nome e pela definição exata validada: nome certo com outra definição (ou NOT VALID) é parcial, e as sucessoras de trecho
    // da 167 e da 170 recusam (SUCESSORA_PARCIAL 185).
    criados: [restricaoNaTabela('festa_equipe_eventos', 'kidmais185_eventos_autor_check'),
      restricaoExata('festa_equipe_eventos', 'kidmais185_eventos_autor_check', 'd647087e471dd0f3cdfb95a50477b1b07a16681dac7a8f9871f5788faba30c1c')],
    // ALTER TABLE em festa_equipe_eventos pede a posse dela; nada é criado no schema. Nenhuma linha muda. Sem GRANT.
    privilegios: {criaNoSchema: false, alteradas: ['festa_equipe_eventos'], funcoes: [], referenciadas: []}}),
  '186': congelar({escopo: 'orçamento com 2 ou 3 opções no mesmo link: tabela nova vazia proposta_fechamento_opcoes (quais versões da proposta negociada formam o conjunto, a ordem, o nome que a família vê e a recomendada), com três funções e três gatilhos só nela (imutável com a versão publicada; conjunto de 2 ou 3, com uma recomendada e publicado por inteiro, conferido no COMMIT; sem TRUNCATE); proposta_fechamento_versoes ganha só um índice único, alvo da ligação, e nenhuma coluna, função, gatilho ou linha existente muda; o índice e a FK travam proposta_fechamento_versoes para escrita (até SHARE ROW EXCLUSIVE) até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 186 (sem ela, a proposta de um pacote segue igual e a de opções responde NAO_INSTALADO) e montar opções fica atrás de ORCAMENTO_OPCOES_ENABLED, desligada por padrão; exige a 151; aplicação só pelo registro',
    arquivos: [['precheck', 'database/checks/20261229_186_precheck.sql', 'a5e17166c54f1d9cb9980e46062dc8d2cf636aace978c04694481efdcb35fcdf'],
      ['migration', 'database/migrations/20261229_186_proposta_opcoes.sql', '0b8faded995985eed44779c967aa8b4edf31c52f1ac99c8b89849b56ad740875'],
      ['postcheck', 'database/checks/20261229_186_postcheck.sql', '7ca628075f5559f55e03abaa57728d3225dcda395c81d0fd5f6cdc2ad3a91d45']],
    criados: [tabela('proposta_fechamento_opcoes'), tabela('kidmais186_versao_publicada_uk'), funcao('kidmais186_opcao_guardar()'), funcao('kidmais186_conjunto_conferir()'), funcao('kidmais186_recusar_truncate()')],
    // CREATE TABLE e CREATE FUNCTION no schema; REFERENCES só em proposta_fechamento_versoes (151), que ganha o índice único da ligação e por isso
    // pede a posse dela; nenhuma coluna, linha ou gatilho dela muda. Os gatilhos (SECURITY INVOKER) leem e
    // travam proposta_fechamento_versoes com o papel de quem escreve na tabela nova, em execução. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['proposta_fechamento_versoes'], funcoes: [], referenciadas: ['proposta_fechamento_versoes']}}),
  '187': congelar({escopo: 'porta da festa (chegada dos convidados): três tabelas novas vazias, porta_regras_empresa (regra do buffet sobre quem não paga, uma linha por versão), festa_porta_regras (a regra que vale na festa) e festa_chegadas (cada chegada marcada, só quantidades e só acréscimo; desfazer é outra linha), com três funções e cinco gatilhos só nelas; nenhuma tabela, coluna, função, gatilho ou linha existente muda; as FKs travam empresas, usuarios_administrativos, festas, convites e convite_familias em SHARE ROW EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 187 e fica atrás de PORTA_FESTA_ENABLED, desligada por padrão; exige a 016, a 056, a 073 e a 074; aplicação só pelo registro',
    arquivos: [['precheck', 'database/checks/20261229_187_precheck.sql', 'afe1992af9e37e7e6e92609edb9c0c8cb71ccfd6732a6fc23fbddd12f0623158'],
      ['migration', 'database/migrations/20261229_187_porta_festa.sql', 'f0c4ae659401e2db777d53a9c43a725dffe67e9145d95482667a258ed85d3b8b'],
      ['postcheck', 'database/checks/20261229_187_postcheck.sql', '092c1d8b50a130a1089543391b84a9f0ec4d90cbee933581355df3298d7261ca']],
    criados: [tabela('porta_regras_empresa'), tabela('festa_porta_regras'), tabela('festa_chegadas'), funcao('kidmais187_festa_da_empresa()'), funcao('kidmais187_chegada_guardar()'), funcao('kidmais187_so_acrescimo()')],
    // CREATE TABLE e CREATE FUNCTION no schema; REFERENCES nas cinco tabelas citadas. Os gatilhos (SECURITY INVOKER) só leem festas, contratos,
    // fechamentos e convites com o papel de quem escreve nas tabelas novas, em execução. Nenhuma tabela existente é alterada. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas', 'usuarios_administrativos', 'festas', 'convites', 'convite_familias']}}),
  '188': congelar({escopo: 'pausas e liberações dos lembretes: duas tabelas novas vazias, lembrete_pausas (mensagem ou família que a equipe pediu para não enviar; voltar só preenche desfeita_em) e lembrete_liberacoes (Pix que a equipe conferiu e não foi pago, um fato por linha, só acréscimo; nunca é recebimento), com três funções e quatro gatilhos só nelas; nenhuma tabela, coluna, função, gatilho ou linha existente muda; as FKs travam empresas, usuarios_administrativos, clientes, pagamento_parcelas, festas, pix_a_conferir e parcela_cobrancas_pix em SHARE ROW EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 188 e fica atrás de LEMBRETES_ENABLED, desligada por padrão; nada é enviado; exige a 016, as parcelas e a 166; aplicação só pelo registro',
    arquivos: [['precheck', 'database/checks/20261230_188_precheck.sql', '1ef37bc5aafa6777391f6ad5872493b658ca7e6b5005587ba2d905cbd41e8c03'],
      ['migration', 'database/migrations/20261230_188_lembretes_pausas.sql', 'b01bbc802af016b1fbd625d904499791593b18dc092f62ad5af72c71d22f9862'],
      ['postcheck', 'database/checks/20261230_188_postcheck.sql', '18fa144c3ac1f33781646c11f5cd158d10bcd3e9dfe5a72912494740d5260dd4']],
    criados: [tabela('lembrete_pausas'), tabela('lembrete_liberacoes'), funcao('kidmais188_pausa_guardar()'), funcao('kidmais188_liberacao_guardar()'), funcao('kidmais188_sem_truncate()')],
    // CREATE TABLE e CREATE FUNCTION no schema; REFERENCES nas sete tabelas citadas. Os gatilhos (SECURITY INVOKER) só leem com o papel de quem
    // escreve nas tabelas novas, em execução. Nenhuma tabela existente é alterada. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas', 'usuarios_administrativos', 'clientes', 'pagamento_parcelas', 'festas', 'pix_a_conferir', 'parcela_cobrancas_pix']}}),
  '189': congelar({escopo: 'visita e degustação marcadas pelo cliente: cinco tabelas novas vazias, visita_configuracoes (horários por unidade, um para visita e outro para degustação), visita_periodos, visita_dias_fechados, visitas (o pedido, a resposta e o resultado, sem nome nem telefone) e visita_links (só o hash de cada link), sem função nem gatilho; oportunidades_acoes ganha só a UNIQUE (empresa_id, id), que a trava em ACCESS EXCLUSIVE até o COMMIT; nenhuma coluna, função, gatilho ou linha existente muda; as FKs travam empresas, estabelecimentos, usuarios_administrativos, marketing_contatos e fechamentos em SHARE ROW EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 189 e fica atrás de VISITAS_ENABLED, desligada por padrão; exige a 043, a 085, a 122 e a 147; aplicação só pelo registro',
    arquivos: [['precheck', 'database/checks/20261230_189_precheck.sql', '71c563cf290a6becb421ffe69217771c1340dc49a15de3e15cbccbedb9c76828'],
      ['migration', 'database/migrations/20261230_189_visitas.sql', '01d3be24d0130f0f4526683e99085fb9e99fcd5e24968740fd2776b8cdaab224'],
      ['postcheck', 'database/checks/20261230_189_postcheck.sql', 'a0febb637be3349b63de3759bd56dc2910b0575d819cbf65f6baed9b776a226e']],
    criados: [tabela('visita_configuracoes'), tabela('visita_periodos'), tabela('visita_dias_fechados'), tabela('visitas'), tabela('visita_links'),
      restricaoNaTabela('oportunidades_acoes', 'kidmais189_acoes_empresa_id_uk')],
    // CREATE TABLE no schema e REFERENCES nas seis tabelas citadas; oportunidades_acoes ganha a UNIQUE por empresa. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: ['oportunidades_acoes'], funcoes: [], referenciadas: ['empresas', 'estabelecimentos', 'usuarios_administrativos', 'marketing_contatos', 'fechamentos', 'oportunidades_acoes']}}),
  '190': congelar({escopo: 'conferência da contagem da festa e cobrança separada: uma tabela nova vazia, festa_conferencias (a contagem que a Gestão viu, a decisão sobre os convidados a mais e, quando cobra, a entrada avulsa de Contas a receber; só números e só aceita ser cancelada, uma vez, sem recebimento), com duas funções e dois gatilhos só nela; nenhuma tabela, coluna, função, gatilho ou linha existente muda; as FKs travam empresas, usuarios_administrativos, festas e financeiro_entradas_manuais em SHARE ROW EXCLUSIVE até o COMMIT, com lock_timeout de 5 s; o código roda com e sem a 190 e fica atrás de PORTA_FESTA_ENABLED, desligada por padrão; exige a 120 e a 187',
    arquivos: [['precheck', 'database/checks/20261231_190_precheck.sql', '16d1c0c76225d9a1acd5c8b4a3315d66b66c21d49e6970d2dd873b0ca18de1b3'],
      ['migration', 'database/migrations/20261231_190_festa_conferencias.sql', 'f2e0ffedbb37dff74f791dfc49b1202ae56a3029f82540db1d221673e1656bf2'],
      ['postcheck', 'database/checks/20261231_190_postcheck.sql', '7cd7f58babddda40ce53f577751f3a2701d3ee45bda3955479fc8b751be9474c']],
    criados: [tabela('festa_conferencias'), funcao('kidmais190_conferencia_guardar()'), funcao('kidmais190_sem_truncate()')],
    // CREATE TABLE e CREATE FUNCTION no schema; REFERENCES nas quatro tabelas citadas. Os gatilhos (SECURITY INVOKER) só leem com o papel de quem
    // escreve na tabela nova, em execução. Nenhuma tabela existente é alterada. Sem GRANT.
    privilegios: {criaNoSchema: true, alteradas: [], funcoes: [], referenciadas: ['empresas', 'usuarios_administrativos', 'festas', 'financeiro_entradas_manuais']}}),
});
/**
 * Evidência vigente POR OBJETO (F4a, plano 21.10.7 e 21.12.8; substitui SUCESSORA_DE_CORPO). Algumas migrations trocam o corpo de
 * uma função que outra criou ou trocou antes; o postcheck histórico de quem veio antes fixa o hash antigo e daria falso FAIL. Os
 * postchecks históricos NÃO mudam. Para cada função encadeada, CADEIA_DE_CORPO diz quem a trocou e com que hash, na ordem.
 * EVIDENCIA_POR_OBJETO[id] diz, para o id, o arquivo de evidência (database/checks/objetos/<id>_objetos.sql: o "resto" = o postcheck
 * histórico menos as linhas das funções encadeadas, e um bloco por função encadeada de que o id é membro) e quais funções encadeadas
 * o postcheck histórico do id fixa, cada uma com a migration de ORIGEM (a dona do hash fixado).
 * Resolvedor: para cada função, varre a cadeia da origem em diante, de trás para frente; a primeira migration PRESENTE é a dona do
 * corpo vigente; PARCIAL antes dela = SUCESSORA_PARCIAL (nada a conferir com segurança); nenhuma presente = SEM_DONA. Donas iguais às
 * origens = o postcheck histórico (nada mudou). Senão o postcheck vigente = resto(id) + o bloco da função no arquivo da dona, e `via`
 * = as donas diferentes da origem, em ordem, unidas por vírgula. A INSTALAÇÃO continua com o postcheck histórico da própria migration.
 * Histórico: U2a (133 → 139) e D1 (139 → 150) trocavam o postcheck inteiro pelo da sucessora; agora só a função muda de evidência.
 */
const OBJ_094 = 'kidmais094_ocupacoes(date,date)';
const OBJ_133 = 'kidmais133_ocupacoes_escopo(date,date,uuid,uuid)';
const OBJ_BLOQUEIO = 'kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)';
const CADEIA_DE_CORPO = Object.freeze({
  [OBJ_094]: Object.freeze([Object.freeze(['131', '2fd9540c61c1d30bd64e53e912b90799e3cd6ab48d38f04ea82efe3f21385646']),
    Object.freeze(['146', '42163a904d0684ed1b2981516a43720a5870fea0ae63dded499120458e8dee66'])]),
  [OBJ_133]: Object.freeze([Object.freeze(['133', '69e124cd3e763990eb8e5ca54e688c3944158e15543583276db61c4c285f3baa']),
    Object.freeze(['139', 'd164f7447f337558a3e4b8974fc5fbb65ad4c438c9d86cb317f09d75828c51d5']),
    Object.freeze(['146', '5b93ea75690302e4b28a8be60a2ccbcdd7c8573f80358e3943bf060520d5af01'])]),
  [OBJ_BLOQUEIO]: Object.freeze([Object.freeze(['139', '496f858dcebdf35f5e91cbaa1dfcb42b885839ad4d5b4eff7471f7cc9af6940a']),
    Object.freeze(['150', '353ac410ccb37c12895a48fc0c6661c8b00382dfc22cbfcd49c0d1d965f5153b'])]),
});
const evidencia = (arquivo, hash, objetos) => Object.freeze({arquivo, hash, objetos: Object.freeze(objetos.map(o => Object.freeze(o)))});
const EVIDENCIA_POR_OBJETO = Object.freeze({
  '131': evidencia('database/checks/objetos/20261120_131_objetos.sql', '4f10e7e7ca771b2516e91234b393e44a78aebc743a79be7b8adc148092a73544', [[OBJ_094, '131']]),
  '133': evidencia('database/checks/objetos/20261123_133_objetos.sql', 'ba1d96f6f5fa5bd1118d613cde23a83e625c12f60bb8a77e367da0c6588a495c', [[OBJ_133, '133'], [OBJ_094, '131']]),
  '139': evidencia('database/checks/objetos/20261130_139_objetos.sql', '8be27a5088cae6bf3edd097a5251763ac76e404dd3121ccd94e8bb1e20aba54c', [[OBJ_BLOQUEIO, '139'], [OBJ_133, '139'], [OBJ_094, '131']]),
  '150': evidencia('database/checks/objetos/20261203_150_objetos.sql', '38e861b09bf24025a05dce4843439f2821218cd0cbbc8955e8da885ee3a184aa', [[OBJ_BLOQUEIO, '150'], [OBJ_133, '139'], [OBJ_094, '131']]),
  '146': evidencia('database/checks/objetos/20261207_146_objetos.sql', '53901cd15e624fce5e43951bb89e443a9cc0ab914edf76b649ba01183dbe076d', [[OBJ_094, '146'], [OBJ_133, '146']]),
});
const MARCA_SECAO = /^-- \[(resto|objeto ([^\]]+))\]$/;
/** Seções de um arquivo de evidência: {resto, objetos: {assinatura: bloco}}; o que vem antes da primeira marca é cabeçalho. */
function secoesEvidencia(sql, nome) {
  const s = {resto: null, objetos: {}};
  let atual = null;
  for (const linha of sql.split('\n')) {
    const m = linha.match(MARCA_SECAO);
    if (m) {
      atual = m[2] ?? 'resto';
      assert.ok(atual === 'resto' ? s.resto === null : !Object.hasOwn(s.objetos, atual), 'EVIDENCIA_DUPLICADA ' + nome + ' ' + atual);
      if (atual === 'resto') s.resto = []; else s.objetos[atual] = [];
      continue;
    }
    if (atual !== null) (atual === 'resto' ? s.resto : s.objetos[atual]).push(linha);
  }
  assert.ok(s.resto !== null, 'EVIDENCIA_SEM_RESTO ' + nome);
  const juntar = l => l.join('\n').replace(/\n+$/, '') + '\n';
  return {resto: juntar(s.resto), objetos: Object.fromEntries(Object.entries(s.objetos).map(([k, v]) => [k, juntar(v)]))};
}
function carregarEvidencia(raiz, id) {
  const e = EVIDENCIA_POR_OBJETO[id];
  return secoesEvidencia(lerRevisado(raiz, e.arquivo, e.hash), e.arquivo);
}
/** Bloco de evidência de uma função: um DO que confere o hash do corpo (pg_get_functiondef sem CR) e recusa com o id do arquivo. */
function blocoObjeto(id, assinatura, hash) {
  return ['DO $$', 'BEGIN', '  SET LOCAL search_path = public, pg_catalog;', '  SET LOCAL quote_all_identifiers = off;',
    "  IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')",
    `      FROM pg_proc p WHERE p.oid = to_regprocedure('public.${assinatura}')) IS DISTINCT FROM '${hash}' THEN`,
    `    RAISE EXCEPTION '${id}: definição divergente da função ${assinatura}';`, '  END IF;', 'END $$;', ''].join('\n');
}
/**
 * Resto de um postcheck histórico: tira as linhas ('<assinatura>', '<hash>') das funções dadas do VALUES; acerta a vírgula do último
 * item; remove o FOR cujo VALUES ficou vazio e o DO que sobrou só com SET LOCAL. Devolve {resto, tirados: {assinatura: hash}}.
 */
function derivarResto(sql, assinaturas) {
  const tirados = {};
  let linhas = sql.split('\n').filter(l => {
    const m = l.match(/^\s*\('([^']+)', '([0-9a-f]{64})'\),?$/);
    if (!m || !assinaturas.includes(m[1])) return true;
    assert.ok(!Object.hasOwn(tirados, m[1]), 'LINHA_DUPLICADA ' + m[1]);
    tirados[m[1]] = m[2];
    return false;
  });
  for (let i = 1; i < linhas.length; i++)
    if (/^\s*\) AS esperado\(/.test(linhas[i]) && /^\s*\(.*\),$/.test(linhas[i - 1])) linhas[i - 1] = linhas[i - 1].slice(0, -1);
  for (let i = 0; i < linhas.length; i++) {
    if (!/^\s*FOR item IN SELECT \* FROM \(VALUES$/.test(linhas[i]) || !/^\s*\) AS esperado\(/.test(linhas[i + 1] ?? '')) continue;
    const fim = linhas.findIndex((l, j) => j > i && /^\s*END LOOP;$/.test(l));
    assert.ok(fim > i, 'FOR_SEM_FIM');
    linhas.splice(i, fim - i + 1);
    i--;
  }
  for (let i = 0; i < linhas.length; i++) {
    if (linhas[i] !== 'DO $$') continue;
    const fim = linhas.findIndex((l, j) => j > i && l === 'END $$;');
    assert.ok(fim > i, 'DO_SEM_FIM');
    const corpo = linhas.slice(i + 1, fim).filter(l => l.trim() !== '' && !/^DECLARE /.test(l) && l !== 'BEGIN' && !/^\s*SET LOCAL /.test(l));
    if (corpo.length === 0) { linhas.splice(i, fim - i + 1); i--; }
  }
  return {resto: linhas.join('\n').replace(/\n+$/, '') + '\n', tirados};
}
/**
 * Sucessora de POSTCHECK (154, fase 2 das promoções; antes era o '153' de SUCESSORA_DE_CORPO): a 154 remove a função, o gatilho e o
 * CHECK de percentuais da 153 e cria os dela com OUTRO nome; não é troca de corpo da mesma assinatura, então não cabe na CADEIA_DE_CORPO.
 * Com a 154 PRESENTE, o postcheck histórico da 153 falharia; a evidência vigente da 153 é o postcheck INTEIRO da 154 (via 154).
 * 154 parcial = SUCESSORA_PARCIAL; ausente = o postcheck da própria 153. O estado da 153 não muda (a função dela não é sentinela).
 */
const SUCESSORA_DE_POSTCHECK = Object.freeze({'153': '154'});
/**
 * Sucessora de TRECHO (Astra r1 da fidelidade 3b, 13/12/2026): a 160 troca, com o MESMO nome, o CHECK de area_familia_eventos.tipo da
 * 125 (mais largo: os 16 tipos e LEMBRETE_AUTORIZADO/LEMBRETE_DESLIGADO). Com a 160 PRESENTE, o postcheck da 125 é o histórico com
 * só esse literal trocado pelo da 160 (o resto das provas da 125 continua); 160 parcial = SUCESSORA_PARCIAL; ausente = o histórico.
 * O trecho tem de aparecer UMA vez no postcheck da 125 e o substituto, uma vez no postcheck da 160 (o teste confere as duas pontas).
 */
const TIPOS_125 = ['LINK_GERADO', 'LINK_REVOGADO', 'ENTRADA', 'SAIR', 'SAIR_DE_TODOS', 'BUFFET_DESCONECTOU', 'PESSOA_CADASTRADA', 'PESSOA_REMOVIDA',
  'CONTATO_ALTERADO', 'SESSOES_DERRUBADAS', 'AVISO_PAGAMENTO', 'AVISO_PAGAMENTO_TRATADO', 'PENDENCIA_FEITA', 'PENDENCIA_DEVOLVIDA', 'PENDENCIA_VISIBILIDADE', 'AVISO_FIXO'];
const checkTipos = tipos => `'CHECK ((tipo = ANY (ARRAY[${tipos.map(t => `''${t}''::text`).join(', ')}])))'`;
// M02-F1c.2 r2 (P2-5 do Astra): a 170 troca, com o MESMO nome, o CHECK de tipos de festa_equipe_eventos da 167; com a 170 PRESENTE
// o sha256 do conjunto de restrições dessa tabela no postcheck da 167 vira o do postcheck da 170 (as demais provas da 167, inclusive
// as outras tabelas e restrições, continuam as históricas e seguem detectando alteração indevida).
// B1b-2 (24/12/2026): a 182 acrescenta o CHECK kidmais182_vagas_minuto_check em festa_vagas; com a 182 PRESENTE o sha256 do conjunto
// de restrições de festa_vagas no postcheck da 167 vira o do postcheck da 182. A 167 tem então DUAS sucessoras de trecho, cada uma com
// o próprio trecho e a própria via (uma lista): cada trecho só entra com a SUA via presente; qualquer via parcial = SUCESSORA_PARCIAL.
const SUCESSORA_DE_TRECHO = Object.freeze({'125': Object.freeze({via: '160', de: checkTipos(TIPOS_125),
  para: checkTipos([...TIPOS_125, 'LEMBRETE_AUTORIZADO', 'LEMBRETE_DESLIGADO'])}),
'167': Object.freeze([Object.freeze({via: '170', de: "'7f712b1e47c1c36777f9c0f21faf0f3ec5b7d2a34de4a41d8215a1d4e449e25a'",
  para: "'03e70e858d2d2e5565d3f2479490f7ef3fe5003bb46e4d2898fa2eb2095f128f'"}),
  Object.freeze({via: '182', de: "'271912e014b74f6b9cb494b3b9d75a194af6a372c31c22f246b21291adf3d52d'",
    para: "'23186474f3bae36d4f8b40204a0a150bf3643227cc46543ec485ee504a1ebabf'"}),
  // A 185 (limpeza por prazo) muda as colunas e as restrições de festa_equipe_eventos. Exige a 170, então o trecho das restrições parte do
  // hash que a 170 deixou: a 170 vem antes nesta lista.
  Object.freeze({via: '185', trechos: Object.freeze([
    Object.freeze({de: "'b20921d0ad79648aa0af304d17dca5456280c4f93c04c9eb45d2dbdf218ff950'", para: "'937fbe0fe6c26c800079c73b5f4789a007b1515c0b7f3ec4f631892dce339496'"}),
    Object.freeze({de: "'03e70e858d2d2e5565d3f2479490f7ef3fe5003bb46e4d2898fa2eb2095f128f'", para: "'16962c01df9b616cd3f15faa4bf7f848f4719faa771943aa4fda4393f1ccd397'"})])})]),
'170': Object.freeze({via: '185', de: "'03e70e858d2d2e5565d3f2479490f7ef3fe5003bb46e4d2898fa2eb2095f128f'", para: "'16962c01df9b616cd3f15faa4bf7f848f4719faa771943aa4fda4393f1ccd397'"}),
// B1b r1 (P2 do Astra): a 181 troca os CHECKs de origem de festa_vaga_aceites e festa_equipe_convite_eventos; com a 181 PRESENTE os
// dois sha256 de conjunto de restrições dessas tabelas no postcheck da 175 viram os do postcheck da 181 (dois trechos; as demais
// provas da 175 continuam as históricas). Sem isso, --conferir-175 e a antecessora da 181 dariam DIVERGENCIA num banco íntegro.
'175': Object.freeze({via: '181', trechos: Object.freeze([
  Object.freeze({de: "'ce0a9b6b7799aa41250f11228f7942372a28e133e59ac3336c78a606f25cad10'", para: "'29375c09a62767e092ce7ed5414387a9632b75899b3800712af6dab2392d24ce'"}),
  Object.freeze({de: "'5d000204354bbc24d62de92c2ae71ae73bfeee08c84e1468283027b871ba35f6'", para: "'174d900c2bc4828d24521e72cf86763c25dd3b73e9d86db3ec6816d7206d1459'"})])}),
// Excluir a conta (24/12/2026): a 183 muda as colunas e as restrições de equipe_pessoas e troca um CHECK de equipe_app_links e um de
// equipe_app_eventos; com a 183 PRESENTE os quatro sha256 dessas provas no postcheck da 171 viram os do postcheck da 183.
'171': Object.freeze({via: '183', trechos: Object.freeze([
  Object.freeze({de: "'25c38106477651b86d9bf3e60923fea5865f6f9e2aceee987f98e7bd02be2716'", para: "'0154ffe69ccebe0d24c9bceb5929f810b52ab86b098c930017b620e255a19274'"}),
  Object.freeze({de: "'44ba3455ef758db9b55a253d8d2607bf2dce44092b6d634049261041cc4f1eaf'", para: "'11848d8d045c3d0d995f73c36113b317fe269fdc95590f4de1557ce9a7e1c902'"}),
  Object.freeze({de: "'d319a7b06b68724ecfeac16daa788321b793460487831906a9404786506b5d4a'", para: "'203523971a4741a8527b70894e179394703d8b89b8209b24e969f9d46c9580a0'"}),
  Object.freeze({de: "'d6dcfbe4019ff45f90f4f0a5337d7ffe52406b8b530da15bd1bc072c6608ba0f'", para: "'f5fe99bf4fd4036b92b4c9d2225da6c2ac7a7e68236fb0e95c4e43cdb8629a3f'"})])})});
/** Sucessoras de trecho de um id: uma entrada {via, ...} (125, 170, 175) ou a lista delas, cada uma com a própria via (167: 170, 182 e 185). */
const sucessorasDeTrecho = tr => (Array.isArray(tr) ? tr : [tr]);
/** Trechos de uma sucessora de trecho: um par {de, para} (125, 170 e as duas primeiras da 167) ou a lista trechos (175, 171 e a 185 da 167); de uma lista, os de todas. */
const trechosDe = tr => (Array.isArray(tr) ? tr.flatMap(trechosDe) : tr.trechos ?? [{de: tr.de, para: tr.para}]);
/** Postcheck histórico do id com cada trecho trocado pelo da sucessora (ou das sucessoras, numa lista); cada trecho aparece uma única vez. */
function aplicarTrechos(postcheck, tr, id) {
  let pc = postcheck;
  for (const {de, para} of trechosDe(tr)) {
    const partes = pc.split(de);
    assert.ok(partes.length === 2, 'TRECHO_DA_SUCESSORA_AUSENTE ' + id);
    pc = partes.join(para);
  }
  return pc;
}
/**
 * Corpos vigentes do id: {corpos} (histórico) | {corpos, via} (resto + blocos das donas) | {falha}. `lerLinha(sql)` lê UMA linha de
 * sentinelas (só catálogo). O próprio id é PRESENTE (só se resolve com o id presente), sem leitura; cada outro membro é lido uma vez.
 */
async function corposVigentes(lerLinha, raiz, id) {
  const tr = SUCESSORA_DE_TRECHO[id];
  if (tr) {
    // Cada via é lida uma vez, todas antes de decidir: qualquer uma parcial recusa; só os trechos das vias PRESENTES entram.
    const sucs = sucessorasDeTrecho(tr), presentes = [];
    assert.ok(new Set(sucs.map(s => s.via)).size === sucs.length, 'VIA_REPETIDA ' + id);
    for (const s of sucs) {
      const e = lerEstado(s.via, await lerLinha(sqlEstado(s.via)));
      if (e.situacao === 'parcial') return {falha: `SUCESSORA_PARCIAL ${s.via} (${(e.divergencias ?? []).join('; ')}): o postcheck vigente da ${id} não pode ser conferido`};
      if (e.situacao === 'presente') presentes.push(s);
    }
    const corpos = carregar(raiz, id);
    if (presentes.length === 0) return {corpos};
    return {corpos: {...corpos, postcheck: aplicarTrechos(corpos.postcheck, presentes, id)}, via: presentes.map(s => s.via).join(',')};
  }
  const suc = SUCESSORA_DE_POSTCHECK[id];
  if (suc) {
    assert.ok(!EVIDENCIA_POR_OBJETO[id], 'SUCESSORA_E_OBJETO ' + id);
    const e = lerEstado(suc, await lerLinha(sqlEstado(suc)));
    if (e.situacao === 'parcial') return {falha: `SUCESSORA_PARCIAL ${suc} (${(e.divergencias ?? []).join('; ')}): o postcheck vigente da ${id} não pode ser conferido`};
    return e.situacao === 'presente' ? {corpos: carregar(raiz, suc), via: suc} : {corpos: carregar(raiz, id)};
  }
  const ev = EVIDENCIA_POR_OBJETO[id];
  if (!ev) return {corpos: carregar(raiz, id)};
  const estados = {[id]: {situacao: 'presente'}};
  const estado = async m => (estados[m] ??= lerEstado(m, await lerLinha(sqlEstado(m))));
  const donas = [];
  for (const [assinatura, origem] of ev.objetos) {
    const cadeia = CADEIA_DE_CORPO[assinatura].map(([m]) => m);
    const membros = cadeia.slice(cadeia.indexOf(origem));
    assert.ok(membros[0] === origem, 'ORIGEM_FORA_DA_CADEIA ' + id + ' ' + assinatura);
    let dona = null;
    for (const m of [...membros].reverse()) {
      const e = await estado(m);
      if (e.situacao === 'parcial') return {falha: `SUCESSORA_PARCIAL ${m} (${(e.divergencias ?? []).join('; ')}): o corpo vigente de ${assinatura} (postcheck da ${id}) não pode ser conferido`};
      if (e.situacao === 'presente') { dona = m; break; }
    }
    if (!dona) return {falha: `SEM_DONA ${assinatura}: nenhuma de ${membros.join(', ')} presente (postcheck da ${id})`};
    donas.push([assinatura, origem, dona]);
  }
  const corpos = carregar(raiz, id);
  const via = [...new Set(donas.filter(([, o, d]) => d !== o).map(([, , d]) => d))].sort();
  if (via.length === 0) return {corpos};
  const partes = [carregarEvidencia(raiz, id).resto];
  for (const [assinatura, , dona] of donas) {
    const bloco = carregarEvidencia(raiz, dona).objetos[assinatura];
    assert.ok(bloco, `EVIDENCIA_SEM_BLOCO ${dona} ${assinatura}`);
    partes.push(bloco);
  }
  return {corpos: {...corpos, postcheck: partes.join('')}, via: via.join(',')};
}
/**
 * Sucessora de ESTADO (P2-2 do Astra r1 do recorte de production, 05/12/2026): a 148 troca, com o MESMO nome, os 3 CHECKs de escopos
 * que são as sentinelas da 126. Com a 148 presente, a 126 leria ausente e o precheck dela (que exige os CHECKs da 105) recusaria.
 * Como em SUCESSORA_DE_CORPO, com a sucessora PRESENTE a antecessora conta como presente e a evidência vigente é o postcheck da
 * sucessora (validada ou não, a 148 está presente). Sucessora TOCADA e não presente (algum criado ou proibido: deriva, fases 1 e 2 do
 * rollback da 148) = recusa SUCESSORA_PARCIAL. Sucessora intocada (nenhum criado nem proibido; a origem fora do formato, como antes
 * da 126, não conta) = a antecessora decide sozinha, como antes.
 */
const SUCESSORA_DE_ESTADO = Object.freeze({'126': '148'});
async function estadoVigente(lerLinha, id) {
  const estado = lerEstado(id, await lerLinha(sqlEstado(id)));
  const suc = SUCESSORA_DE_ESTADO[id];
  if (!suc) return {estado};
  const linha = await lerLinha(sqlEstado(suc)), e = lerEstado(suc, linha), d = definicao(suc);
  if (e.situacao === 'presente') return {estado: {...estado, situacao: 'presente', propria: estado.situacao, vigente: suc}, via: suc};
  const tocada = [...d.criados.map((_, i) => linha['c' + i]), ...d.proibidos.map((_, i) => linha['p' + i])].some(Boolean);
  if (tocada) return {estado, falha: `SUCESSORA_PARCIAL ${suc} (${(e.divergencias ?? []).join('; ')}): o estado vigente da ${id} não pode ser conferido`};
  return {estado};
}
/** Ordem do inventário (scripts/production/check-migrations.mjs, approvedFiles): 120, 121, 110, 111, 115, 123, 124, 125, 126, 127, 128.
 * A 130, a 131, a 132, a 133, a 134, a 135, a 136, a 138, a 139, a 140, a 143, a 144, a 145, a 147, a 149, a 150, a 148, a 151, a 152, a 153, a 146, a 154, a 155, a 156, a 157, a 158, a 159, a 160, a 161, a 162, a 163, a 164, a 165, a 167, a 168, a 169, a 166, a 170, a 171 e a 175 continuam em MIGRATIONS (SQL revisados e sentinelas que o registro no banco carrega e o --conferir lê), mas não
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
const lerLinhaDe = db => async sql => (await somenteLeitura(db, sql)).rows[0];
/** Estado vigente (com a sucessora de estado); sucessora parcial lança, para os caminhos que já recusam lançando. */
async function estadoVigenteOuFalha(db, id) {
  const v = await estadoVigente(lerLinhaDe(db), id);
  if (v.falha) assert.fail(v.falha);
  return v;
}
const checkSomenteLeitura = async (db, corpos, etapa, id) => exigirAprovado(await somenteLeitura(db, corpos[etapa]), `${etapa} ${id}`, id);

/** Conferência (nenhuma escrita no banco nem no disco): identidade, estado, plano e, em READ ONLY, precheck ou postcheck. */
async function conferirNoCliente(db, {id, raiz, sqlIdentidade = SQL_IDENTIDADE, identidade = prd.identidade}) {
  const corpos = carregar(raiz, id);
  const r = {modo: 'conferencia', id};
  r.conexao = identidade((await somenteLeitura(db, sqlIdentidade)).rows[0]);
  const vigente = await estadoVigente(lerLinhaDe(db), id);
  r.estado = vigente.estado;
  if (vigente.falha) { r.resultado = 'RECUSARIA'; r.motivo = curta(vigente.falha); return r; }
  try { r.plano = planoEtapas(id, r.estado); } catch (e) { r.resultado = 'RECUSARIA'; r.motivo = curta(e); return r; }
  if (r.plano.includes('migration')) {
    r.privilegios = await privilegiosAtuais(db, id);
    if (!r.privilegios.ok) { r.resultado = 'RECUSARIA'; r.motivo = curta('PRIVILEGIO_INSUFICIENTE ' + r.privilegios.faltas.join('; ')); return r; }
  }
  const etapa = r.estado.situacao === 'presente' ? 'postcheck' : 'precheck';
  r.checks = {};
  let usar = corpos;
  if (etapa === 'postcheck' && vigente.via) { usar = carregar(raiz, vigente.via); r.checks.vigente = vigente.via; }
  else if (etapa === 'postcheck') {
    const v = await corposVigentes(lerLinhaDe(db), raiz, id);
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
  const {estado} = await estadoVigenteOuFalha(db, id);
  if (planoEtapas(id, estado).includes('migration')) exigirPrivilegios(await privilegiosAtuais(db, id));
}

/** Aplicação: o estado é relido aqui, imediatamente antes; presente = só o postcheck (READ ONLY), nada é reaplicado. */
async function aplicarNoCliente(db, {id, raiz, sqlIdentidade = SQL_IDENTIDADE, identidade = prd.identidade, registrar = () => {}}) {
  exigirForaDoRegistro(id);
  const corpos = carregar(raiz, id);
  const r = {id, etapas: []};
  r.conexao = identidade((await somenteLeitura(db, sqlIdentidade)).rows[0]); registrar(r);
  const vigente = await estadoVigenteOuFalha(db, id);
  r.estadoAntes = vigente.estado;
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
  // Presente pela sucessora de estado (126 depois da 148): nada a aplicar; a evidência é o postcheck da sucessora.
  // Já presente antes (Astra r3 da fidelidade 3b): o postcheck é o VIGENTE, como na conferência (125 com a 160 = CHECK ampliado).
  let usar = corpos;
  if (vigente.via) usar = carregar(raiz, vigente.via);
  else if (!r.plano.includes('migration')) {
    const v = await corposVigentes(lerLinhaDe(db), raiz, id);
    if (v.falha) assert.fail(v.falha);
    usar = v.corpos;
  }
  await checkSomenteLeitura(db, usar, 'postcheck', id);
  Object.assign(final, {ok: true, fim: new Date().toISOString()});
  r.estadoDepois = (await estadoVigenteOuFalha(db, id)).estado;
  assert.equal(r.estadoDepois.situacao, 'presente', `ESTADO_FINAL_${id}`);
  r.resultado = r.plano.includes('migration') ? 'APLICADA_POSTCHECK_PASS' : 'JA_APLICADA_POSTCHECK_PASS';
  registrar(r);
  return r;
}
const situacoes = r => Object.fromEntries((r.etapas ?? []).filter(x => x.commit).map(x => [r.id, x.commit]));
const commitadas = r => Object.entries(situacoes(r)).filter(([, c]) => c === 'CONFIRMADO').map(([id]) => id);

const BACKUP = /^[A-Za-z0-9:._/ -]{6,120}$/;
/** 130+ só pelo registro no banco (scripts/registro-migrations-banco.cjs): aqui a definição só serve para carregar os SQL revisados. */
const SO_PELO_REGISTRO = Object.freeze(['130', '131', '132', '133', '134', '135', '136', '138', '139', '140', '143', '144', '145', '147', '149', '150', '148', '151', '152', '153', '146', '154', '155', '156', '157', '158', '159', '160', '161', '162', '163', '164', '165', '167', '168', '169', '166', '170', '172', '171', '173', '177', '176', '178', '180', '175', '181', '182', '183', '185', '186', '187', '188', '189', '190']);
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
module.exports = {SO_PELO_REGISTRO, CADEIA_DE_CORPO, EVIDENCIA_POR_OBJETO, SUCESSORA_DE_POSTCHECK, SUCESSORA_DE_TRECHO, sucessorasDeTrecho, trechosDe, aplicarTrechos, secoesEvidencia, carregarEvidencia, blocoObjeto, derivarResto, corposVigentes, SUCESSORA_DE_ESTADO, estadoVigente, ALVO, DIR, SQL_IDENTIDADE, PG_HERDADAS_RECUSADAS, MIGRATIONS, IDS, sqlPrivilegios, lerPrivilegios, FLAG_CONFERIR, FLAG_APLICAR, FLAG_BACKUP, CODIGO, marcadorDe, sqlEstado, lerEstado,
  planoEtapas, corpoMigration, corpoCheck, carregar, avaliarCheck147, exigirAprovado, conferirNoCliente, aplicarNoCliente, modo, alvo, identidade, exigirDisco, plano, conferir, executar,
  principal, cli};
