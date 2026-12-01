/*
 * Aplicação CONTROLADA das migrations 053 e 054 SOMENTE no banco de STAGING auditado.
 * Tooling local de operação: não versionar, não reutilizar em outro ambiente.
 *
 * Sequência (para na primeira falha; nunca executa rollback sozinho):
 *   pré-voo (READ ONLY): identidade, dono das tabelas, 053/054 ausentes, fotografia de hashes
 *   053 precheck -> 053 up -> 053 postcheck -> 054 precheck -> 054 up -> 054 backfill imediato -> 054 postcheck
 *   provas finais (READ ONLY)
 *
 * - Credencial só de KIDMAIS_STAGING_DATABASE_URL; nunca impressa nem gravada.
 * - Guarda de alvo antes de conectar e identidade do servidor antes de qualquer escrita.
 * - Checks rodam dentro de BEGIN READ ONLY ... ROLLBACK. Migrations rodam como estão (BEGIN/COMMIT próprios).
 * - Sem o argumento --aplicar, só faz o pré-voo e os prechecks (nada é escrito).
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const REPO = 'D:/glass/KidMais Manager/kidmais-manager-ai-demo';
const { Client } = createRequire(path.join(REPO, 'package.json'))('pg');
const APLICAR = process.argv.includes('--aplicar');
const SAIDA = path.join(__dirname, APLICAR ? 'aplicacao-staging-053-054-resultado.json' : 'aplicacao-staging-053-054-simulacao.json');

const ALVO = {
  banco: 'kidmais_staging_1z91',
  hosts: ['dpg-daidko3m8hqs73ce4jt0-a.virginia-postgres.render.com'],
  porta: 5432,
  versaoMaior: 18,
};
const ESPERADO = { fechamentosComEmpresa: 2, clientesComEmpresa: 2, clientesSemEmpresa: 1 };
const ARQ = {
  pre053: 'database/checks/20260928_053_precheck.sql',
  up053: 'database/migrations/20260928_053_integridade_tenant_fechamento.sql',
  pos053: 'database/checks/20260928_053_postcheck.sql',
  pre054: 'database/checks/20260928_054_precheck.sql',
  up054: 'database/migrations/20260928_054_empresa_id_clientes_fechamentos.sql',
  backfill054: 'database/checks/20260928_054_backfill_imediato.sql',
  pos054: 'database/checks/20260928_054_postcheck.sql',
};
const TABELAS_DONO = ['clientes', 'fechamentos', 'fechamento_revisoes', 'fechamento_adicionais', 'fechamento_revisao_adicionais',
  'fechamento_pacote_snapshots', 'fechamento_pacote_composicao', 'pacotes', 'precos_pacote', 'precos_adicional',
  'regras_desconto_pacote', 'tabelas_preco', 'adicionais', 'pacote_adicionais', 'empresas'];
/** Tabelas cujo conteúdo não pode mudar (a 053 e a 054 só criam objetos ou gravam empresa_id em clientes/fechamentos). */
const TABELAS_INTOCADAS = ['fechamento_revisoes', 'fechamento_adicionais', 'fechamento_revisao_adicionais', 'fechamento_pacote_snapshots',
  'fechamento_pacote_composicao', 'pacotes', 'precos_pacote', 'precos_adicional', 'regras_desconto_pacote', 'tabelas_preco',
  'adicionais', 'pacote_adicionais', 'empresas', 'contratos', 'contrato_fluxos', 'festas'];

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
if (!ALVO.hosts.includes(url.hostname)) falhar('host diferente do staging autorizado: ' + url.hostname);
if (banco !== ALVO.banco) falhar('banco diferente do staging autorizado: ' + banco);
if (url.port && Number(url.port) !== ALVO.porta) falhar('porta diferente de 5432.');
if (/production|kidmais_manager$/i.test(banco + url.hostname)) falhar('alvo parece production/local protegido.');
if (url.search && url.search !== '?sslmode=require') falhar('parâmetros extras na URL não são aceitos.');

const rel = { geradoEm: new Date().toISOString(), modo: APLICAR ? 'APLICACAO' : 'SIMULACAO_SEM_ESCRITA', alvo: { host: url.hostname, porta: ALVO.porta, banco }, passos: [], parouEm: null, decisao: 'B_PARAR_INVESTIGAR' };
const ler = (arq) => fs.readFileSync(path.join(REPO, arq), 'utf8');

async function main() {
  const client = new Client({
    host: url.hostname, port: ALVO.porta, database: banco,
    user: decodeURIComponent(url.username), password: segredo,
    ssl: { rejectUnauthorized: true, servername: url.hostname },
    application_name: 'aplicacao-053-054-staging',
    options: '-c statement_timeout=300000 -c lock_timeout=5000 -c idle_in_transaction_session_timeout=300000',
    connectionTimeoutMillis: 15000,
  });
  await client.connect();

  const linhas = async (sql, params) => (await client.query(sql, params)).rows;
  const umaLinha = async (sql, params) => (await linhas(sql, params))[0];
  async function leitura(fn) {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED READ ONLY');
    try { return await fn(); } finally { await client.query('ROLLBACK'); }
  }
  /** Executa um passo; em falha registra, garante ROLLBACK de transação aberta e interrompe. */
  async function passo(nome, fn) {
    const inicio = Date.now();
    try {
      const dados = await fn();
      rel.passos.push({ passo: nome, ok: true, ms: Date.now() - inicio, dados });
      return dados;
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch { /* sem transação aberta */ }
      rel.passos.push({ passo: nome, ok: false, ms: Date.now() - inicio, codigo: e.code || null, mensagem: limpar(e.message) });
      rel.parouEm = nome;
      throw new Parada();
    }
  }
  class Parada extends Error {}
  const ultimoSelect = (r) => { const u = Array.isArray(r) ? r[r.length - 1] : r; return u?.rows?.[0] ?? null; };
  const check = (arq) => leitura(async () => ultimoSelect(await client.query(ler(arq))));
  const hashTabelas = () => leitura(async () => {
    const out = {};
    for (const t of TABELAS_INTOCADAS) {
      const existe = (await umaLinha('SELECT to_regclass($1) IS NOT NULL AS e', ['public.' + t])).e;
      out[t] = existe ? (await umaLinha(`SELECT count(*)::int AS n, md5(coalesce(string_agg(to_jsonb(x)::text, ',' ORDER BY to_jsonb(x)::text), '')) AS h FROM public.${t} x`)) : null;
    }
    return out;
  });

  try {
    // PRÉ-VOO — identidade antes de qualquer escrita.
    const ident = await passo('0_identidade', () => leitura(() => umaLinha(`SELECT current_database() AS banco, current_user AS usuario,
        inet_server_port() AS porta, current_setting('server_version') AS versao, current_setting('server_version_num')::int AS versao_num,
        current_setting('transaction_isolation') AS isolamento, (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS tls,
        (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superusuario`)));
    if (ident.banco !== ALVO.banco || Number(ident.porta) !== ALVO.porta || Math.floor(ident.versao_num / 10000) !== ALVO.versaoMaior
        || ident.isolamento !== 'read committed' || ident.tls !== true) {
      rel.parouEm = '0_identidade'; rel.motivo = 'Identidade do servidor diverge do staging autorizado.'; return;
    }

    const pre = await passo('0_estado_e_dono', () => leitura(() => umaLinha(`SELECT
        EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.fechamento_pacote_snapshots') AND conname = 'fechamento_pacote_snapshots_id_fechamento_uk') AS uk_pre_053,
        (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'kidmais\\_053\\_%') AS funcoes_053,
        (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'kidmais\\_054\\_%') AS funcoes_054,
        (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('clientes','fechamentos') AND column_name = 'empresa_id') AS colunas_054,
        (SELECT array_agg(c.relname::text ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relname = ANY($1) AND c.relowner <> (SELECT oid FROM pg_roles WHERE rolname = current_user)) AS tabelas_de_outro_dono,
        (SELECT json_agg(x) FROM (SELECT usename, state, count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() GROUP BY 1, 2) x) AS outras_conexoes`, [TABELAS_DONO])));
    if (!pre.uk_pre_053 || pre.funcoes_053 !== 0 || pre.funcoes_054 !== 0 || pre.colunas_054 !== 0) {
      rel.parouEm = '0_estado_e_dono'; rel.motivo = 'Estado do schema diferente do auditado (053/054 não estão ambas ausentes).'; return;
    }
    if (pre.tabelas_de_outro_dono) {
      rel.parouEm = '0_estado_e_dono'; rel.motivo = 'current_user não é dono de todas as tabelas afetadas.'; return;
    }

    const hashesAntes = await passo('0_hash_tabelas_intocadas_antes', hashTabelas);
    const inicioRelogio = await passo('0_relogio_servidor', () => leitura(() => umaLinha('SELECT clock_timestamp() AS agora')));

    // 053
    const p053 = await passo('1_precheck_053', () => check(ARQ.pre053));
    if (!APLICAR) { rel.parouEm = 'SIMULACAO'; rel.motivo = 'Sem --aplicar: nada foi escrito.'; return; }
    await passo('2_up_053', async () => { await client.query(ler(ARQ.up053)); return { aplicada: true }; });
    await passo('3_postcheck_053', () => check(ARQ.pos053));

    // 054
    const p054 = await passo('4_precheck_054', () => check(ARQ.pre054));
    await passo('5_up_054', async () => { await client.query(ler(ARQ.up054)); return { aplicada: true }; });
    const bf = await passo('6_backfill_imediato_054', () => check(ARQ.backfill054));
    const pos = await passo('7_postcheck_054', () => check(ARQ.pos054));

    // PROVAS FINAIS (somente leitura)
    const hashesDepois = await passo('8_hash_tabelas_intocadas_depois', hashTabelas);
    const provas = await passo('8_provas_finais', () => leitura(async () => ({
      colunas: await linhas(`SELECT table_name AS tabela, data_type AS tipo, is_nullable AS nula, column_default AS padrao
        FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('clientes','fechamentos') AND column_name = 'empresa_id' ORDER BY 1`),
      gatilhos: await linhas(`SELECT c.relname AS tabela, t.tgname AS gatilho, t.tgenabled AS habilitado FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE NOT t.tgisinternal AND n.nspname = 'public' AND (t.tgname LIKE '%053%' OR t.tgname LIKE '%054%' OR c.relname IN ('clientes','fechamentos','fechamento_revisoes')) ORDER BY 1, 2`),
      contagens: await umaLinha(`WITH grupo AS (SELECT c.id AS cliente_id, CASE WHEN c.status = 'MESCLADO' THEN c.cliente_principal_id ELSE c.id END AS canonico_id FROM public.clientes c),
          derivada AS (SELECT g.canonico_id, count(DISTINCT f.empresa_id) AS empresas FROM grupo g JOIN public.fechamentos f ON f.cliente_id = g.cliente_id WHERE f.empresa_id IS NOT NULL GROUP BY 1)
        SELECT (SELECT count(*)::int FROM public.fechamentos WHERE empresa_id IS NOT NULL) AS fechamentos_com_empresa,
          (SELECT count(*)::int FROM public.fechamentos WHERE empresa_id IS NULL) AS fechamentos_sem_empresa,
          (SELECT count(*)::int FROM public.clientes WHERE empresa_id IS NOT NULL) AS clientes_com_empresa,
          (SELECT count(*)::int FROM public.clientes WHERE empresa_id IS NULL) AS clientes_sem_empresa,
          (SELECT count(*)::int FROM derivada WHERE empresas > 1) AS grupos_ambiguos,
          (SELECT count(*)::int FROM public.fechamentos f JOIN public.pacotes p ON p.id = f.pacote_id WHERE f.empresa_id IS DISTINCT FROM p.empresa_id) AS fechamentos_empresa_diferente_do_pacote`),
      atualizadoDepoisDoInicio: await umaLinha(`SELECT (SELECT count(*)::int FROM public.clientes WHERE atualizado_em >= $1) AS clientes,
          (SELECT count(*)::int FROM public.fechamentos WHERE atualizado_em >= $1) AS fechamentos`, [inicioRelogio.agora]),
    })));

    // Veredito.
    const iguais = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const c = provas.contagens;
    rel.verificacoes = {
      colunasEmpresaIdExistem: provas.colunas.length === 2 && provas.colunas.every((x) => x.tipo === 'uuid' && x.nula === 'YES' && x.padrao === null),
      todosGatilhosHabilitados: provas.gatilhos.every((g) => g.habilitado === 'O'),
      gatilhosNaoHabilitados: provas.gatilhos.filter((g) => g.habilitado !== 'O'),
      gruposAmbiguosZero: c.grupos_ambiguos === 0,
      fechamentosComEmpresaEsperado: c.fechamentos_com_empresa === ESPERADO.fechamentosComEmpresa,
      clientesComEmpresaEsperado: c.clientes_com_empresa === ESPERADO.clientesComEmpresa,
      clientesSemEmpresaEsperado: c.clientes_sem_empresa === ESPERADO.clientesSemEmpresa,
      fechamentoCoerenteComPacote: c.fechamentos_empresa_diferente_do_pacote === 0,
      atualizadoEmPreservado: provas.atualizadoDepoisDoInicio.clientes === 0 && provas.atualizadoDepoisDoInicio.fechamentos === 0,
      clientesInalteradosForaEmpresaId: p054?.clientes_hash != null && p054.clientes_hash === pos?.clientes_hash,
      fechamentosInalteradosForaEmpresaId: p054?.fechamentos_hash != null && p054.fechamentos_hash === pos?.fechamentos_hash,
      demaisTabelasInalteradas: iguais(hashesAntes, hashesDepois),
      tabelasAlteradas: Object.keys(hashesAntes).filter((t) => !iguais(hashesAntes[t], hashesDepois[t])),
      backfillImediato: bf,
      precheck053: p053,
    };
    const v = rel.verificacoes;
    rel.decisao = ['colunasEmpresaIdExistem', 'todosGatilhosHabilitados', 'gruposAmbiguosZero', 'fechamentosComEmpresaEsperado',
      'clientesComEmpresaEsperado', 'clientesSemEmpresaEsperado', 'fechamentoCoerenteComPacote', 'atualizadoEmPreservado',
      'clientesInalteradosForaEmpresaId', 'fechamentosInalteradosForaEmpresaId', 'demaisTabelasInalteradas'].every((k) => v[k] === true)
      ? 'A_SCHEMA_STAGING_PRONTO_PARA_PR12' : 'B_PARAR_INVESTIGAR';
  } catch (e) {
    if (!(e instanceof Parada)) throw e;
    rel.decisao = 'B_PARAR_INVESTIGAR';
  } finally {
    await client.end();
  }
}

main()
  .catch((e) => { rel.erroFatal = { codigo: e.code || null, mensagem: limpar(e.message) }; rel.decisao = 'B_PARAR_INVESTIGAR'; })
  .finally(() => {
    const texto = limpar(JSON.stringify(rel, null, 2));
    fs.writeFileSync(SAIDA, texto);
    console.log(texto);
    console.log('\nResultado salvo em: ' + SAIDA);
  });
