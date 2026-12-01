/*
 * Auditoria SOMENTE LEITURA do banco de STAGING para as migrations 053/054.
 *
 * - Credencial: lida só de KIDMAIS_STAGING_DATABASE_URL (injetada por Felipe); nunca impressa.
 * - Guarda de alvo ANTES de conectar: host, banco e porta exatos de staging; recusa production e kidmais_manager.
 * - Conexão com default_transaction_read_only=on; cada etapa em BEGIN READ ONLY ... ROLLBACK.
 * - lock_timeout curto: nunca espera lock da aplicação. Nenhuma função de lock é chamada.
 * - Não aplica migration, não altera schema, não altera dados.
 * - Saída: só contagens, estados, nomes de objetos e UUIDs — sem nomes, CPF, contatos ou valores.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const REPO = 'D:/glass/KidMais Manager/kidmais-manager-ai-demo';
const { Client } = createRequire(path.join(REPO, 'package.json'))('pg');
const SAIDA = path.join(__dirname, 'auditoria-staging-resultado.json');

const ALVO = {
  banco: 'kidmais_staging_1z91',
  hosts: ['dpg-daidko3m8hqs73ce4jt0-a.virginia-postgres.render.com', 'dpg-daidko3m8hqs73ce4jt0-a'],
  porta: 5432,
  versaoMaior: 18,
  papelApp: 'kidmais_staging_app_v2',
};

function falhar(msg) { console.error('RECUSADO: ' + msg); process.exit(2); }

const bruto = process.env.KIDMAIS_STAGING_DATABASE_URL;
delete process.env.KIDMAIS_STAGING_DATABASE_URL;
if (!bruto) falhar('KIDMAIS_STAGING_DATABASE_URL ausente.');
let url;
try { url = new URL(bruto); } catch { falhar('URL inválida (valor não exibido).'); }
const segredo = decodeURIComponent(url.password || '');
const limpar = (t) => (segredo ? String(t).split(segredo).join('***') : String(t));
const banco = decodeURIComponent(url.pathname.replace(/^\//, ''));
if (!/^postgres(ql)?:$/.test(url.protocol)) falhar('protocolo inesperado.');
if (!ALVO.hosts.includes(url.hostname)) falhar('host diferente do staging esperado: ' + url.hostname);
if (banco !== ALVO.banco) falhar('banco diferente do staging esperado: ' + banco);
if (url.port && Number(url.port) !== ALVO.porta) falhar('porta diferente de 5432.');
if (/production|kidmais_manager$/i.test(banco + url.hostname)) falhar('alvo parece production/local protegido.');
if (url.search && url.search !== '?sslmode=require') falhar('parâmetros extras na URL não são aceitos.');

const resultado = { geradoEm: new Date().toISOString(), modo: 'SOMENTE_LEITURA', alvoDeclarado: { host: url.hostname, porta: ALVO.porta, banco }, etapas: {} };

async function main() {
  const client = new Client({
    host: url.hostname, port: ALVO.porta, database: banco,
    user: decodeURIComponent(url.username), password: segredo,
    ssl: { rejectUnauthorized: true, servername: url.hostname },
    application_name: 'auditoria-readonly-053-054',
    options: '-c default_transaction_read_only=on -c statement_timeout=90000 -c lock_timeout=2000 -c idle_in_transaction_session_timeout=120000',
    connectionTimeoutMillis: 15000,
  });
  await client.connect();

  async function etapa(nome, fn) {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED READ ONLY');
    try {
      resultado.etapas[nome] = { ok: true, dados: await fn() };
    } catch (e) {
      resultado.etapas[nome] = { ok: false, codigo: e.code || null, mensagem: limpar(e.message) };
    } finally {
      await client.query('ROLLBACK');
    }
  }
  const linhas = async (sql, params) => (await client.query(sql, params)).rows;
  const umaLinha = async (sql, params) => (await linhas(sql, params))[0];

  // 0. Identidade — aborta tudo se não for exatamente o staging esperado.
  await etapa('0_identidade', async () => {
    const r = await umaLinha(`SELECT current_database() AS banco, current_user AS usuario, inet_server_port() AS porta,
      current_setting('server_version') AS versao, current_setting('server_version_num')::int AS versao_num,
      current_setting('transaction_read_only') AS transacao_somente_leitura,
      current_setting('default_transaction_read_only') AS sessao_somente_leitura,
      (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS tls,
      (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superusuario`);
    return r;
  });
  const id = resultado.etapas['0_identidade'];
  const ident = id.ok ? id.dados : null;
  if (!ident || ident.banco !== ALVO.banco || Number(ident.porta) !== ALVO.porta
      || Math.floor(ident.versao_num / 10000) !== ALVO.versaoMaior || ident.transacao_somente_leitura !== 'on') {
    resultado.abortado = 'Identidade não confere com o staging esperado; nenhuma outra consulta foi feita.';
    await client.end();
    return;
  }

  // 1. Estado 053.
  await etapa('1_estado_053', () => umaLinha(`SELECT
    EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.fechamento_pacote_snapshots') AND conname = 'fechamento_pacote_snapshots_id_fechamento_uk' AND contype = 'u') AS uk_pre_053_presente,
    EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fechamento_pacote_snapshots_anterior_mesmo_fechamento_fk') AS fk_053_presente,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'kidmais\\_053\\_%') AS funcoes_053,
    (SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname LIKE '%\\_053\\_%') AS gatilhos_053`));

  // 2. Estado 054.
  await etapa('2_estado_054', () => umaLinha(`SELECT
    (SELECT array_agg(table_name::text ORDER BY table_name) FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('clientes','fechamentos') AND column_name = 'empresa_id') AS colunas_empresa_id,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'kidmais\\_054\\_%') AS funcoes_054,
    (SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname LIKE '%054%') AS gatilhos_054,
    to_regclass('public.pacotes') IS NOT NULL AS tabela_pacotes,
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='pacotes' AND column_name='empresa_id') AS pacotes_empresa_id`));

  // 3. Dependências: mesmos critérios (VALUES e predicado) dos prechecks do repositório, avaliados linha a linha.
  for (const [nome, arquivo] of [['3a_dependencias_053', '20260928_053_precheck.sql'], ['3b_dependencias_054', '20260928_054_precheck.sql']]) {
    await etapa(nome, async () => linhas(consultaDependencias(fs.readFileSync(path.join(REPO, 'database/checks', arquivo), 'utf8'))));
  }
  await etapa('3c_funcoes_base', () => umaLinha(`SELECT
    to_regprocedure('public.kidmais_034_recusar_empresa_distinta(uuid,uuid,text)') IS NOT NULL AS f034,
    to_regprocedure('public.kidmais_030_preco_utilizado()') IS NOT NULL AS f030,
    to_regprocedure('public.kidmais_036_empresa_pai_imutavel()') IS NOT NULL AS f036,
    to_regprocedure('public.kidmais_proteger_fechamento_em_revisao()') IS NOT NULL AS f014_016_proteger,
    to_regprocedure('public.kidmais_validar_agenda_revisao()') IS NOT NULL AS f019_agenda,
    to_regprocedure('public.kidmais019_validar_contrato()') IS NOT NULL AS f019_contrato,
    to_regprocedure('public.kidmais019_lock_ocupacao()') IS NOT NULL AS f019_lock,
    to_regprocedure('public.kidmais_set_atualizado_em()') IS NOT NULL AS f_atualizado_em`));
  await etapa('3d_gatilhos_tabelas_afetadas', () => linhas(`SELECT c.relname AS tabela, t.tgname AS gatilho, p.proname AS funcao, t.tgenabled AS habilitado,
      t.tgtype AS tipo, t.tgdeferrable AS diferivel, t.tginitdeferred AS inicialmente_diferido, (t.tgconstraint <> 0) AS de_restricao,
      ARRAY(SELECT a.attname::text FROM unnest(t.tgattr::int2[]) k(num) JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attnum = k.num ORDER BY 1) AS colunas
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE NOT t.tgisinternal AND n.nspname = 'public' AND c.relname IN ('clientes','fechamentos','fechamento_revisoes')
    ORDER BY 1, 2`));

  // 4/5. Prechecks oficiais do repositório, executados como estão (só leitura), em transação READ ONLY.
  for (const [nome, arquivo] of [['4_precheck_053_oficial', '20260928_053_precheck.sql'], ['5_precheck_054_oficial', '20260928_054_precheck.sql']]) {
    await etapa(nome, async () => {
      const r = await client.query(fs.readFileSync(path.join(REPO, 'database/checks', arquivo), 'utf8'));
      const ultimo = Array.isArray(r) ? r[r.length - 1] : r;
      const linha = ultimo.rows?.[0] ?? null;
      if (linha) for (const k of Object.keys(linha)) if (/hash/.test(k)) linha[k] = String(linha[k]).slice(0, 12) + '…';
      return { passou: true, marco: linha };
    });
  }

  // 6. Ambiguidade (critério da 054, avaliado de forma independente da 053).
  await etapa('6_ambiguidade_054', () => umaLinha(`WITH grupo AS (
      SELECT c.id AS cliente_id, CASE WHEN c.status = 'MESCLADO' THEN c.cliente_principal_id ELSE c.id END AS canonico_id FROM public.clientes c
    ), derivada AS (
      SELECT g.canonico_id, count(DISTINCT p.empresa_id) AS empresas FROM grupo g
        JOIN public.fechamentos f ON f.cliente_id = g.cliente_id JOIN public.pacotes p ON p.id = f.pacote_id
       WHERE p.empresa_id IS NOT NULL GROUP BY g.canonico_id
    )
    SELECT (SELECT count(*) FROM public.clientes) AS clientes_total,
      (SELECT count(*) FROM public.clientes WHERE status = 'MESCLADO') AS clientes_mesclados,
      (SELECT count(*) FROM public.clientes WHERE status = 'MESCLADO' AND cliente_principal_id IS NULL) AS mesclados_sem_principal,
      (SELECT count(*) FROM public.fechamentos) AS fechamentos_total,
      (SELECT count(*) FROM derivada WHERE empresas > 1) AS grupos_ambiguos,
      (SELECT array_agg(canonico_id ORDER BY canonico_id) FROM (SELECT canonico_id FROM derivada WHERE empresas > 1 LIMIT 20) x) AS grupos_ambiguos_ids,
      (SELECT count(*) FROM grupo g JOIN derivada d ON d.canonico_id = g.canonico_id WHERE d.empresas = 1) AS clientes_receberao_empresa,
      (SELECT count(*) FROM grupo g LEFT JOIN derivada d ON d.canonico_id = g.canonico_id WHERE d.canonico_id IS NULL) AS clientes_ficarao_sem_empresa,
      (SELECT count(*) FROM public.fechamentos f JOIN public.pacotes p ON p.id = f.pacote_id WHERE p.empresa_id IS NOT NULL) AS fechamentos_receberao_empresa,
      (SELECT count(*) FROM public.fechamentos f JOIN public.pacotes p ON p.id = f.pacote_id WHERE p.empresa_id IS NULL) AS fechamentos_pacote_legado,
      (SELECT count(DISTINCT empresa_id) FROM public.pacotes WHERE empresa_id IS NOT NULL) AS empresas_com_pacote`));

  // 7. Guardas re-executadas pelo backfill da 054 (UPDATE fechamentos + SET CONSTRAINTS ALL IMMEDIATE), simuladas em leitura.
  await etapa('7a_guarda_014_016_hash_preparacao', async () => {
    const def = await umaLinha(`SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.kidmais_proteger_fechamento_em_revisao()')`);
    if (!def) return { pulado: 'função ausente' };
    const m = def.prosrc.match(/SELECT\s+(encode\(sha256\([\s\S]*?\),'hex'\))\s+INTO\s+h\s*;/i);
    if (!m) return { pulado: 'expressão de hash não reconhecida na definição viva' };
    return umaLinha(`SELECT count(*) AS fechamentos_com_preparacao_aberta,
        count(*) FILTER (WHERE (${m[1]}) IS DISTINCT FROM r.fonte_base_hash) AS hash_divergente,
        (SELECT array_agg(fid) FROM (SELECT r2.fechamento_id AS fid FROM public.fechamento_revisoes r2 WHERE r2.estado IN ('EM_ELABORACAO','CONGELADA') GROUP BY 1 HAVING count(*) > 1 LIMIT 20) z) AS fechamentos_com_mais_de_uma_aberta,
        array_agg(f.id) FILTER (WHERE (${m[1]}) IS DISTINCT FROM r.fonte_base_hash) AS ids_divergentes
      FROM public.fechamento_revisoes r JOIN public.fechamentos f ON f.id = r.fechamento_id JOIN public.pacotes p ON p.id = f.pacote_id
      WHERE r.estado IN ('EM_ELABORACAO','CONGELADA') AND p.empresa_id IS NOT NULL`);
  });
  await etapa('7b_guarda_019_contrato', () => umaLinha(`WITH alvo AS (
      SELECT f.id AS fid, c.id AS cid, c.status, cf.versao_vigente_id AS vid FROM public.fechamentos f
        JOIN public.pacotes p ON p.id = f.pacote_id AND p.empresa_id IS NOT NULL
        JOIN public.contratos c ON c.fechamento_id = f.id LEFT JOIN public.contrato_fluxos cf ON cf.contrato_id = c.id)
    SELECT count(*) AS contratos_tocados,
      count(*) FILTER (WHERE status = 'CANCELADO' AND EXISTS (SELECT 1 FROM public.fechamento_revisoes r WHERE r.contrato_id = cid AND r.estado IN ('EM_ELABORACAO','CONGELADA'))) AS cancelado_com_preparacao_aberta,
      count(*) FILTER (WHERE status = 'ASSINADO' AND NOT public.kidmais019_formalizacao(cid, vid)) AS assinado_sem_formalizacao,
      count(*) FILTER (WHERE status = 'ASSINADO' AND NOT EXISTS (SELECT 1 FROM public.festas fe WHERE fe.contrato_id = cid AND fe.invalidada_em IS NULL)) AS assinado_sem_festa_ativa,
      array_agg(cid) FILTER (WHERE status = 'ASSINADO' AND (NOT public.kidmais019_formalizacao(cid, vid) OR NOT EXISTS (SELECT 1 FROM public.festas fe WHERE fe.contrato_id = cid AND fe.invalidada_em IS NULL))) AS ids_assinado_problema
    FROM alvo`));
  await etapa('7c_guarda_019_agenda_conflitos', () => umaLinha(`WITH ocup AS (SELECT * FROM public.kidmais_ocupacoes_operacionais('-infinity'::date, 'infinity'::date)),
    alvo AS (SELECT f.id, f.data_evento, f.horario_inicio, f.horario_fim FROM public.fechamentos f
      JOIN public.pacotes p ON p.id = f.pacote_id AND p.empresa_id IS NOT NULL WHERE public.kidmais019_ocupa(f.id))
    SELECT (SELECT count(*) FROM alvo) AS fechamentos_ocupando_agenda,
      (SELECT count(*) FROM alvo a WHERE EXISTS (SELECT 1 FROM ocup o WHERE o.fechamento_id <> a.id AND o.data = a.data_evento AND o.horario_inicio < a.horario_fim AND o.horario_fim > a.horario_inicio)) AS conflito_agenda_confirmada,
      (SELECT count(*) FROM alvo a WHERE EXISTS (SELECT 1 FROM ocup o1 JOIN ocup o2 ON o2.data = o1.data AND o2.fechamento_id <> o1.fechamento_id AND o2.horario_inicio < o1.horario_fim AND o2.horario_fim > o1.horario_inicio WHERE o1.fechamento_id = a.id)) AS conflito_entre_contratacoes,
      (SELECT count(*) FROM alvo a WHERE EXISTS (SELECT 1 FROM public.bloqueios_agenda b WHERE b.ativo AND b.data = a.data_evento AND (b.dia_inteiro OR b.horario_inicio IS NULL OR b.horario_fim IS NULL OR (b.horario_inicio < a.horario_fim AND b.horario_fim > a.horario_inicio)))) AS conflito_com_bloqueio`));

  // 8. Donos e privilégios.
  const tabelas = ['clientes','fechamentos','fechamento_revisoes','fechamento_adicionais','fechamento_revisao_adicionais','fechamento_pacote_snapshots','fechamento_pacote_composicao','pacotes','precos_pacote','precos_adicional','regras_desconto_pacote','tabelas_preco','adicionais','pacote_adicionais','empresas','contratos'];
  await etapa('8a_donos_e_privilegios_app', () => linhas(`SELECT c.relname AS tabela, pg_get_userbyid(c.relowner) AS dono, c.relrowsecurity AS rls,
      has_table_privilege($1, c.oid, 'SELECT') AS app_select, has_table_privilege($1, c.oid, 'INSERT') AS app_insert,
      has_table_privilege($1, c.oid, 'UPDATE') AS app_update, has_table_privilege($1, c.oid, 'DELETE') AS app_delete,
      has_table_privilege($1, c.oid, 'TRIGGER') AS app_trigger, has_table_privilege($1, c.oid, 'REFERENCES') AS app_references
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = ANY($2) ORDER BY 1`, [ALVO.papelApp, tabelas]));
  await etapa('8b_papeis', () => linhas(`WITH donos AS (SELECT DISTINCT c.relowner FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = ANY($2))
    SELECT r.rolname AS papel, r.rolsuper, r.rolcreaterole, r.rolcreatedb, r.rolbypassrls, r.rolcanlogin,
      (r.oid IN (SELECT relowner FROM donos)) AS dono_de_tabela_afetada,
      pg_has_role($1, r.oid, 'MEMBER') AS app_e_membro,
      has_schema_privilege(r.oid, 'public', 'CREATE') AS create_no_schema_public,
      has_database_privilege(r.oid, current_database(), 'TEMP') AS temp_no_banco
    FROM pg_roles r WHERE r.rolname = $1 OR r.rolname = current_user OR r.oid IN (SELECT relowner FROM donos) ORDER BY 1`, [ALVO.papelApp, tabelas]));
  await etapa('8c_donos_funcoes_guarda', () => linhas(`SELECT p.proname AS funcao, pg_get_userbyid(p.proowner) AS dono, p.prosecdef AS security_definer
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
      AND p.proname IN ('kidmais_proteger_fechamento_em_revisao','kidmais_validar_agenda_revisao','kidmais019_validar_contrato','kidmais019_lock_ocupacao','kidmais_036_empresa_pai_imutavel','kidmais_set_atualizado_em','kidmais_034_recusar_empresa_distinta','kidmais_030_preco_utilizado') ORDER BY 1`));

  // 9. Volume e atividade (dimensiona a trava da 054).
  await etapa('9_volume_e_atividade', () => umaLinha(`SELECT
      (SELECT count(*) FROM public.contratos) AS contratos, (SELECT count(*) FROM public.fechamento_revisoes) AS revisoes,
      pg_size_pretty(pg_total_relation_size('public.fechamentos')) AS tamanho_fechamentos,
      pg_size_pretty(pg_total_relation_size('public.clientes')) AS tamanho_clientes,
      (SELECT json_agg(x) FROM (SELECT usename, coalesce(nullif(application_name,''),'(sem nome)') AS app, state, count(*) AS n FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid() GROUP BY 1,2,3 ORDER BY 1,2,3) x) AS conexoes`));

  await client.end();
}

/** Monta, a partir do precheck do repositório, um SELECT com o estado de cada dependência (sem alterar o critério). */
function consultaDependencias(sql) {
  const inicioValues = sql.indexOf('FROM (VALUES');
  const fimAlias = sql.indexOf(') AS e(', inicioValues);
  const fimAliasLinha = sql.indexOf(')', fimAlias + 7) + 1;
  const values = sql.slice(inicioValues + 5, fimAliasLinha);
  const alias = values.slice(values.lastIndexOf('AS e(') + 5, values.length - 1).split(',').map((s) => s.trim());
  const where = sql.indexOf('WHERE NOT EXISTS (', fimAliasLinha);
  let i = where + 'WHERE NOT EXISTS ('.length, prof = 1;
  const inicioSub = i;
  while (prof > 0 && i < sql.length) { if (sql[i] === '(') prof++; else if (sql[i] === ')') prof--; i++; }
  const sub = sql.slice(inicioSub, i - 1);
  if (inicioValues < 0 || fimAlias < 0 || where < 0 || !alias.includes('gatilho')) throw new Error('precheck com formato inesperado');
  return `SELECT e.gatilho, e.tabela, e.funcao,
      to_regprocedure(e.funcao) IS NOT NULL AS funcao_existe,
      EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND t.tgname = e.gatilho AND c.relname = e.tabela) AS gatilho_existe,
      EXISTS (${sub}) AS conforme
    FROM ${values} ORDER BY e.gatilho`;
}

main()
  .catch((e) => { resultado.erroFatal = { codigo: e.code || null, mensagem: limpar(e.message) }; })
  .finally(() => {
    const texto = limpar(JSON.stringify(resultado, null, 2));
    fs.writeFileSync(SAIDA, texto);
    console.log(texto);
    console.log('\nResultado salvo em: ' + SAIDA);
  });
