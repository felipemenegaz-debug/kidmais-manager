/* eslint-disable @typescript-eslint/no-require-imports */
// B-16 (plano rev. 4.1 aprovado, §4–§5 e §8 item 2): verificador da barreira de escritores. É um DETECTOR COMPLEMENTAR:
// a garantia é a barreira operacional (manutenção, crons suspensos, chamadores bloqueados, término dos processos antigos).
// Autossuficiente (só `pg` e módulos do Node), para rodar no código antigo pelo transporte do B-4.
//
// Modos (todos só leem o banco; a cadeia de leituras fica em --dir):
//   plano                         descreve o que faz, sem conectar
//   processos                     só a conferência de processos da instância (§3): escritor conhecido ou desconhecido = FALHA
//   filas                         itens "em processamento" (§4.1, coluna 2); tabela ausente = zero com "ausente"
//   natural                       drenagem natural (§4.2 passo 2): até --teto-s (≤ 120), nenhuma sessão estranha ativa ou
//                                 em transação numa amostra válida E filas zeradas, dentro do prazo; senão INCONCLUSIVO
//   drenagem                      abre a cadeia (pasta sem cadeia.json): Sa, a janela de DRENAGEM (§7: 120 s, sempre,
//                                 com ou sem sessões), Sb com fechamento, julga [Sa,Sb]; só PASS deixa a cadeia ABERTA
//   rechecar                      base = última leitura da cadeia; nova leitura com fechamento; julga; filas zeradas
//   aplicador-pre --k N           = rechecar; a leitura é o S_pré(N) e o próximo intervalo passa a ser do aplicador N
//   aplicador-pos --k N           S_pós(N) com a regra (a) limitada ao DML (§5.5): --conjunto <json> publicado pelo
//                                 aplicador antes do COMMIT, ou --sem-conjunto (regra (c): DML do intervalo é resíduo)
//   fechar                        = rechecar e encerra a cadeia (FECHAR depois da última migration de cada cadeia)
// Cadeia (rodada 2, P2-01): estados ABRINDO → ABERTA → FECHADA, ou BLOQUEADA. Qualquer resultado ≠ PASS, recusa ou erro
// depois de ler a cadeia a BLOQUEIA (cadeia.json + bloqueio.json); a cadeia bloqueada, ainda abrindo (drenagem
// interrompida) ou fechada não aceita nenhum modo. As leituras ficam para auditoria e toda leitura julgada precisa ser PASS.
// Protocolo de amostra (§5.2): conexão própria, READ ONLY, stats_fetch_consistency = none, search_path = pg_catalog,
// autocommit (cada comando é uma transação nova, conferido em cada leitura); ordem A1 → contadores e catálogo (um
// comando) → A2; amostra válida sem sessão estranha ativa/em transação e com as mesmas estranhas (pid, backend_start,
// state_change) em A1 e A2. Contadores lidos como texto e comparados em BigInt.
// Fechamento (§5.4): a leitura só fecha com toda estranha ociosa há ≥ L (--l-ms, HEURÍSTICA medida no ensaio); até 2
// renovações; publicação tardia além de L é resíduo declarado e aparece num intervalo posterior da cadeia.
// Tempos (§7): o teto de cada modo é o máximo da etapa (--teto-s só reduz) e o prazo é conferido depois de cada coleta e
// antes de qualquer PASS, contando o tempo das consultas. Rodada 3 (P2-R2-02): também em processos e filas, e uma guarda
// geral no fim de todo modo (PASS depois do teto vira INCONCLUSIVO TETO_EXCEDIDO e bloqueia a cadeia, se houver).
// Códigos: 0 PASS; 1 FALHA ou recusa; 3 INCONCLUSIVO (parar).
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const VERSAO = 'b16-barreira-drenagem/3';
const APLICACAO = 'kidmais-barreira-b16';
const CODIGO = Object.freeze({ PASS: 0, FALHA: 1, RECUSADO: 1, INCONCLUSIVO: 3 });
const ALVOS = Object.freeze({
  production: { servico: 'srv-dak77m2d0e5s73b8rkkg', host: 'dpg-dak750gae00c73fudmg0-a', database: 'kidmais_production', port: 5432, ambiente: 'production' },
  staging: { servico: 'srv-daif418ae00c73e8k2gg', host: 'dpg-daidko3m8hqs73ce4jt0-a', database: 'kidmais_staging_1z91', port: 5432, ambiente: 'staging' },
});
/** §4.1, coluna 2: estados não finais "em processamento", sempre no esquema `public` (nunca pelo search_path).
 *  `ia_credito_notificacoes` não tem esse estado (só a barreira). */
const FILAS = Object.freeze([
  { esquema: 'public', tabela: 'whatsapp_atendimento_mensagens', estados: ['PROCESSANDO', 'ENVIANDO'] },
  { esquema: 'public', tabela: 'marketing_automacao_execucoes', estados: ['PROCESSANDO', 'ENVIANDO'] },
  { esquema: 'public', tabela: 'whatsapp_atendimento_retencao_execucoes', estados: ['EM_ANDAMENTO'] },
  { esquema: 'public', tabela: 'convite_geracoes', estados: ['RESERVADA'] },
]);
const SEM_ESTADO_DE_PROCESSAMENTO = Object.freeze(['ia_credito_notificacoes']);
/** §5.3: catálogos da impressão, com a chave de cada linha. */
const CATALOGOS = Object.freeze(['pg_namespace', 'pg_class', 'pg_attribute', 'pg_index', 'pg_constraint', 'pg_trigger', 'pg_proc', 'pg_type', 'pg_default_acl', 'pg_policy']);
const TENTATIVAS_AMOSTRA = 3;
const RENOVACOES = 2;
/** §7: janela de DRENAGEM (sempre esperada entre Sa e Sb) e tetos máximos por modo; --teto-s só reduz. */
const JANELA_DRENAGEM_S = 120;
const TETO_MAXIMO_S = Object.freeze({ processos: 60, filas: 60, natural: 120, rechecar: 180, 'aplicador-pre': 180, 'aplicador-pos': 180, fechar: 180 });
/** Drenagem: janela + espera L com até 2 renovações (10 + 3·L da §7 restrito ao bloco `DRENAGEM`) + 30 s de coletas. */
const tetoMaximoDrenagemS = (janelaS, lMs) => janelaS + Math.ceil((3 * lMs) / 1000) + 30;
const ESCRITORES_CONHECIDOS = Object.freeze([/marketing-automacoes-worker/, /whatsapp-atendimento-worker/, /assinatura-(cron|renovacao-cron|reconciliar)/]);

class Parada extends Error {
  constructor(resultado, motivo, detalhe) { super(motivo); this.resultado = resultado; this.motivo = motivo; this.detalhe = detalhe; }
}
const recusar = (motivo, detalhe) => { throw new Parada('RECUSADO', motivo, detalhe); };
const inconclusivo = (motivo, detalhe) => { throw new Parada('INCONCLUSIVO', motivo, detalhe); };
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const esperar = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
/** Espera até o relógio de parede (o mesmo das leituras) alcançar `fim`: o timer usa outro relógio e pode disparar antes. */
async function esperarAte(fim) {
  while (Date.now() < fim) await esperar(fim - Date.now());
}

// ---------------------------------------------------------------- alvo e conexão

/** Trava de alvo. staging/production: só o web do Render, banco interno exato e TLS como o serviço. descartavel: só
 *  127.0.0.1, porta ≥ 55500 e autorização literal; nunca DATABASE_URL nem PG*. */
function alvo(env, nome) {
  if (nome === 'descartavel') {
    const m = /^127\.0\.0\.1:(\d{5})\/([a-z0-9_]{1,63})$/.exec(env.KIDMAIS_BARREIRA_DESCARTAVEL ?? '');
    if (!m || Number(m[1]) < 55500) recusar('DESCARTAVEL_SEM_AUTORIZACAO');
    return { host: '127.0.0.1', port: Number(m[1]), database: m[2], user: env.KIDMAIS_BARREIRA_PAPEL || 'kidmais_descartavel', password: env.KIDMAIS_BARREIRA_SENHA || undefined };
  }
  const a = ALVOS[nome];
  if (!a) recusar('ALVO_RECUSADO');
  if (env.RENDER !== 'true') recusar('FORA_DO_RENDER');
  if (env.RENDER_SERVICE_ID !== a.servico) recusar('SERVICO_RECUSADO');
  if (env.DATABASE_SSL !== 'true') recusar('TLS_OBRIGATORIO');
  let u;
  try { u = new URL(env.DATABASE_URL); } catch { recusar('URL_RECUSADA'); }
  if (u.hostname !== a.host || u.hostname.includes('.')) recusar('HOST_RECUSADO');
  if (decodeURIComponent(u.pathname.slice(1)) !== a.database) recusar('BANCO_RECUSADO');
  if (u.port && Number(u.port) !== a.port) recusar('PORTA_RECUSADA');
  if (u.search !== '') recusar('CONNECTION_QUERY_REJECTED');
  return { connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false', minVersion: 'TLSv1.2' } };
}

async function conectar(opcoes, Client = require('pg').Client) {
  const db = new Client({ ...opcoes, application_name: APLICACAO, connectionTimeoutMillis: 10000 });
  db.on?.('error', () => undefined);
  await db.connect();
  // search_path fixo: catálogos resolvem em pg_catalog e as filas são sempre qualificadas (P2-04).
  for (const s of ["SET search_path = pg_catalog", "SET default_transaction_read_only = on", "SET stats_fetch_consistency = 'none'", "SET statement_timeout = '30s'", "SET lock_timeout = '2s'", "SET idle_in_transaction_session_timeout = '10s'"]) await db.query(s);
  return db;
}

const SQL_PRECONDICOES = `SELECT current_setting('server_version_num')::int AS versao, current_setting('track_counts') AS track_counts,
  current_setting('track_activities') AS track_activities, current_setting('stats_fetch_consistency') AS consistencia,
  current_setting('default_transaction_read_only') AS somente_leitura, current_setting('search_path') AS caminho, current_database() AS banco,
  pg_postmaster_start_time() AS servidor_desde, pg_backend_pid() AS eu`;

function exigirPrecondicoes(p) {
  if (!(p.versao >= 150000)) inconclusivo('VERSAO_SEM_ESTATISTICAS_EM_MEMORIA', { versao: p.versao });
  if (p.track_counts !== 'on' || p.track_activities !== 'on') inconclusivo('VISIBILIDADE_INSUFICIENTE', { track_counts: p.track_counts, track_activities: p.track_activities });
  if (p.consistencia !== 'none' || p.somente_leitura !== 'on' || p.caminho !== 'pg_catalog') recusar('SESSAO_DO_VERIFICADOR_INVALIDA');
  return { versao: p.versao, banco: p.banco, servidorDesde: new Date(p.servidor_desde).toISOString() };
}

// ---------------------------------------------------------------- amostra (§5.2)

const SQL_ATIVIDADE = `SELECT clock_timestamp() AS t, now() = statement_timestamp() AS autocommit, txid_current_if_assigned() IS NULL AS sem_xid,
  (SELECT coalesce(json_agg(json_build_object('pid', pid, 'inicio', backend_start, 'estado', state, 'mudanca', state_change,
     'xact', xact_start, 'app', application_name, 'usuario', usename) ORDER BY pid), '[]'::json)
   FROM pg_stat_activity
   WHERE datid = (SELECT oid FROM pg_database WHERE datname = current_database())
     -- Sem privilégio de estatísticas, a linha de outro papel vem com backend_type (e state) nulos: ela CONTA e acusa
     -- falta de visibilidade, em vez de sumir do filtro.
     AND (backend_type = 'client backend' OR backend_type IS NULL) AND pid <> pg_backend_pid()) AS sessoes`;

const NS = `SELECT oid FROM pg_namespace WHERE nspname NOT IN ('pg_catalog', 'information_schema')
  AND nspname NOT LIKE 'pg\\_toast%' AND nspname NOT LIKE 'pg\\_temp%'`;
const REL = `SELECT oid FROM pg_class WHERE relnamespace IN (${NS})`;
const agg = (sel, from) => `(SELECT coalesce(json_agg(json_build_array(${sel})), '[]'::json) FROM ${from})`;
/** Um comando: contadores, reescrita, banco, preparadas, sequências e as linhas de cada catálogo (chave + xmin).
 *  Contadores bigint saem como TEXTO (P3-01): no JSON como número perderiam precisão acima de 2^53. */
const SQL_CONTADORES = `SELECT clock_timestamp() AS t, now() = statement_timestamp() AS autocommit,
  ${agg("relid::bigint, schemaname || '.' || relname, n_tup_ins::text, n_tup_upd::text, n_tup_del::text", 'pg_stat_user_tables')} AS dml,
  ${agg('oid::bigint, relfilenode::text', `pg_class WHERE relnamespace IN (${NS})`)} AS reescrita,
  (SELECT json_build_object('stats_reset', stats_reset, 'abandonadas', sessions_abandoned::text, 'fatais', sessions_fatal::text, 'mortas', sessions_killed::text)
     FROM pg_stat_database WHERE datname = current_database()) AS banco,
  (SELECT coalesce(json_agg(gid ORDER BY gid), '[]'::json) FROM pg_prepared_xacts WHERE database = current_database()) AS preparadas,
  ${agg("schemaname || '.' || sequencename, last_value::text", 'pg_sequences')} AS sequencias,
  ${agg('oid::bigint, xmin::text', `pg_namespace WHERE oid IN (${NS})`)} AS pg_namespace,
  ${agg('oid::bigint, xmin::text', `pg_class WHERE relnamespace IN (${NS})`)} AS pg_class,
  ${agg('attrelid::bigint, attnum, xmin::text', `pg_attribute WHERE attnum > 0 AND attrelid IN (${REL})`)} AS pg_attribute,
  ${agg('indexrelid::bigint, xmin::text', `pg_index WHERE indrelid IN (${REL})`)} AS pg_index,
  ${agg('oid::bigint, xmin::text', `pg_constraint WHERE connamespace IN (${NS})`)} AS pg_constraint,
  ${agg('oid::bigint, xmin::text', `pg_trigger WHERE tgrelid IN (${REL})`)} AS pg_trigger,
  ${agg('oid::bigint, xmin::text', `pg_proc WHERE pronamespace IN (${NS})`)} AS pg_proc,
  ${agg('oid::bigint, xmin::text', `pg_type WHERE typnamespace IN (${NS})`)} AS pg_type,
  ${agg('oid::bigint, xmin::text', 'pg_default_acl')} AS pg_default_acl,
  ${agg('oid::bigint, xmin::text', `pg_policy WHERE polrelid IN (${REL})`)} AS pg_policy`;

/** Serialização canônica (§5.3): linhas `catalogo|chave|xmin` ordenadas pela chave numérica, unidas por \n. */
function impressao(catalogo, linhas) {
  const ordenadas = linhas.map((l) => ({ chave: l.slice(0, -1).map(Number), xmin: String(l[l.length - 1]) }))
    .sort((a, b) => { for (let i = 0; i < a.chave.length; i++) if (a.chave[i] !== b.chave[i]) return a.chave[i] - b.chave[i]; return 0; });
  const texto = ordenadas.map((l) => `${catalogo}|${l.chave.join(',')}|${l.xmin}`).join('\n');
  return { sha256: sha256(texto), linhas: ordenadas.map((l) => [l.chave.join(','), l.xmin]) };
}

/** Contador como texto decimal exato. Número fora da faixa segura (já sem precisão) é recusado como ilegível. */
function contador(x) {
  if (typeof x === 'number' && !Number.isSafeInteger(x)) inconclusivo('CONTADOR_SEM_PRECISAO', { valor: String(x) });
  const s = String(x);
  if (!/^\d+$/.test(s)) inconclusivo('CONTADOR_ILEGIVEL', { valor: s });
  return s;
}
const big = (x) => BigInt(String(x));

function lerContadores(r) {
  const catalogo = {};
  for (const c of CATALOGOS) {
    if (!Array.isArray(r[c])) inconclusivo('CATALOGO_ILEGIVEL', { catalogo: c });
    catalogo[c] = impressao(c, r[c]);
  }
  if (!r.banco) inconclusivo('PG_STAT_DATABASE_ILEGIVEL');
  return {
    t: new Date(r.t).toISOString(),
    dml: Object.fromEntries(r.dml.map(([relid, nome, i, u, d]) => [String(relid), { nome, ins: contador(i), upd: contador(u), del: contador(d) }])),
    reescrita: Object.fromEntries(r.reescrita.map(([oid, rf]) => [String(oid), String(rf)])),
    banco: { stats_reset: r.banco.stats_reset, abandonadas: contador(r.banco.abandonadas), fatais: contador(r.banco.fatais), mortas: contador(r.banco.mortas) },
    preparadas: r.preparadas,
    sequencias: Object.fromEntries(r.sequencias.map(([n, v]) => [n, v === null ? null : String(v)])),
    catalogo,
  };
}

const ESTADOS_OCIOSOS = new Set(['idle']);
const idSessao = (s) => `${s.pid}|${s.inicio}|${s.mudanca}`;

/** Validade da amostra a partir de A1 e A2 (sem banco: testada à parte). */
function validarAmostra(a1, a2) {
  const todas = [...a1.sessoes, ...a2.sessoes];
  const invisiveis = todas.filter((s) => s.estado === null || s.estado === 'disabled');
  if (invisiveis.length) return { valida: false, visibilidade: false, motivo: 'VISIBILIDADE_INSUFICIENTE', sessoes: invisiveis.map((s) => s.pid) };
  const ativas = todas.filter((s) => !ESTADOS_OCIOSOS.has(s.estado));
  if (ativas.length) return { valida: false, visibilidade: true, motivo: 'SESSAO_ESTRANHA_ATIVA', sessoes: [...new Set(ativas.map((s) => `${s.pid}:${s.estado}:${s.app}`))] };
  const x = a1.sessoes.map(idSessao).sort().join(';'), y = a2.sessoes.map(idSessao).sort().join(';');
  if (x !== y) return { valida: false, visibilidade: true, motivo: 'SESSOES_MUDARAM_DURANTE_A_AMOSTRA' };
  return { valida: true, visibilidade: true };
}

async function atividade(db) {
  const r = (await db.query(SQL_ATIVIDADE)).rows[0];
  if (r.autocommit !== true || r.sem_xid !== true) recusar('AMOSTRA_EM_TRANSACAO');
  return { t: new Date(r.t).toISOString(), sessoes: r.sessoes.map((s) => ({ ...s, inicio: s.inicio && new Date(s.inicio).toISOString(), mudanca: s.mudanca && new Date(s.mudanca).toISOString() })) };
}

async function contadores(db) {
  let r;
  try { r = (await db.query(SQL_CONTADORES)).rows[0]; } catch (e) { inconclusivo('CATALOGO_ILEGIVEL', { erro: String(e.code ?? e.message) }); }
  if (r.autocommit !== true) recusar('AMOSTRA_EM_TRANSACAO');
  return lerContadores(r);
}

/** Uma amostra válida (até 3 tentativas). `ganchos.aposContadores` existe só para o teste coordenado N-14. */
async function amostra(db, { ganchos = {}, pausaMs = 1000, aceitarAtivas = false } = {}) {
  let ultima;
  for (let tentativa = 1; tentativa <= TENTATIVAS_AMOSTRA; tentativa++) {
    const a1 = await atividade(db);
    const c = await contadores(db);
    if (ganchos.aposContadores) await ganchos.aposContadores();
    const a2 = await atividade(db);
    const v = validarAmostra(a1, a2);
    if (!v.visibilidade) inconclusivo('VISIBILIDADE_INSUFICIENTE', { sessoes: v.sessoes });
    if (v.valida || aceitarAtivas) return { ...c, a1, a2, validade: v, tentativas: tentativa };
    ultima = v;
    if (tentativa < TENTATIVAS_AMOSTRA) await esperar(pausaMs);
  }
  inconclusivo(ultima.motivo, ultima);
}

/** §5.4: a leitura fecha quando toda sessão estranha está ociosa há ≥ L (no tempo da própria leitura de contadores). */
function fechamento(s, lMs) {
  const limite = Date.parse(s.t) - lMs;
  const recentes = s.a2.sessoes.filter((x) => !(Date.parse(x.mudanca) <= limite));
  return { fecha: recentes.length === 0, esperarMs: recentes.length ? Math.max(...recentes.map((x) => Date.parse(x.mudanca))) + lMs - Date.parse(s.t) + 50 : 0, recentes: recentes.map((x) => x.pid) };
}

/** Prazo da etapa conferido DEPOIS de cada coleta (o tempo das consultas conta): amostra fora do prazo não vale. */
function exigirPrazo(prazo, etapa) {
  if (Date.now() > prazo) inconclusivo('TETO_EXCEDIDO', { etapa });
}

async function leituraComFechamento(db, { lMs, prazo, ganchos }) {
  let s = await amostra(db, { ganchos });
  for (let renovacao = 0; ; renovacao++) {
    exigirPrazo(prazo, 'leitura');
    const f = fechamento(s, lMs);
    if (f.fecha) return { ...s, renovacoes: renovacao };
    if (renovacao >= RENOVACOES) inconclusivo('FECHAMENTO_NAO_ALCANCADO', { renovacoes: renovacao, sessoes: f.recentes });
    if (Date.now() + f.esperarMs > prazo) inconclusivo('TETO_EXCEDIDO', { etapa: 'fechamento' });
    await esperar(f.esperarMs);
    s = await amostra(db, { ganchos });
  }
}

// ---------------------------------------------------------------- julgamento do intervalo (§5.3, §5.5)

/** Diferença por chave. Toda mudança de xmin conta (P3-02): desde o PG 9.4 o congelamento preserva o xmin. */
function diferencaCatalogo(antes, depois) {
  const a = new Map(antes.linhas), d = new Map(depois.linhas);
  const mudou = [];
  for (const [k, x] of a) {
    if (!d.has(k)) mudou.push({ chave: k, antes: x, depois: null });
    else if (d.get(k) !== x) mudou.push({ chave: k, antes: x, depois: d.get(k) });
  }
  for (const [k, x] of d) if (!a.has(k)) mudou.push({ chave: k, antes: null, depois: x });
  return { mudou };
}

/**
 * Julga o intervalo [base, novo] (as leituras de contadores). `aplicador`: { conjunto: [nomes] | null } aplica a regra
 * (a) limitada ao DML (conjunto) ou (c) (conjunto null). Função pura: os testes sem banco a exercitam diretamente.
 */
function julgar(base, novo, { aplicador } = {}) {
  const falhas = [], inconclusivos = [], informacao = [], residuo = [];
  // Julgados em todo intervalo, inclusive no do aplicador.
  if (base.banco.stats_reset !== novo.banco.stats_reset) inconclusivos.push({ motivo: 'STATS_RESET', antes: base.banco.stats_reset, depois: novo.banco.stats_reset });
  for (const k of ['abandonadas', 'fatais', 'mortas']) if (big(novo.banco[k]) !== big(base.banco[k])) inconclusivos.push({ motivo: 'SESSOES_ENCERRADAS_ANORMALMENTE', tipo: k, delta: String(big(novo.banco[k]) - big(base.banco[k])) });
  if (novo.preparadas.length) falhas.push({ motivo: 'TRANSACAO_PREPARADA', quantidade: novo.preparadas.length });
  const conjunto = aplicador?.conjunto ? new Set(aplicador.conjunto) : null;
  for (const [relid, d] of Object.entries(novo.dml)) {
    const b = base.dml[relid];
    if (!b) {
      if (!aplicador) falhas.push({ motivo: 'RELACAO_NOVA', relacao: d.nome });
      else if (conjunto?.has(d.nome)) residuo.push({ motivo: 'DML_NO_CONJUNTO', relacao: d.nome });
      else informacao.push({ motivo: 'RELACAO_NOVA_FORA_DO_CONJUNTO_LACUNA', relacao: d.nome });
      continue;
    }
    const dif = { ins: big(d.ins) - big(b.ins), upd: big(d.upd) - big(b.upd), del: big(d.del) - big(b.del) };
    const delta = { ins: String(dif.ins), upd: String(dif.upd), del: String(dif.del) };
    if (dif.ins < 0n || dif.upd < 0n || dif.del < 0n) { inconclusivos.push({ motivo: 'QUEDA_DE_CONTADOR', relacao: d.nome, delta }); continue; }
    if (dif.ins === 0n && dif.upd === 0n && dif.del === 0n) continue;
    if (!aplicador) falhas.push({ motivo: 'DML_NO_INTERVALO', relacao: d.nome, delta });
    else if (!conjunto) residuo.push({ motivo: 'DML_SEM_CONJUNTO_REGRA_C', relacao: d.nome, delta });
    else if (conjunto.has(d.nome) || conjunto.has(b.nome)) residuo.push({ motivo: 'DML_NO_CONJUNTO', relacao: d.nome, delta });
    else falhas.push({ motivo: 'DML_FORA_DO_CONJUNTO', relacao: d.nome, delta });
  }
  for (const [relid, b] of Object.entries(base.dml)) if (!novo.dml[relid]) (aplicador ? informacao : falhas).push({ motivo: aplicador ? 'RELACAO_REMOVIDA_LACUNA' : 'RELACAO_REMOVIDA', relacao: b.nome });
  const reescritas = [...new Set([...Object.keys(base.reescrita), ...Object.keys(novo.reescrita)])].filter((k) => base.reescrita[k] !== novo.reescrita[k]);
  if (reescritas.length) (aplicador ? informacao : falhas).push({ motivo: aplicador ? 'REESCRITA_NO_APLICADOR_LACUNA' : 'REESCRITA', oids: reescritas });
  for (const c of CATALOGOS) {
    if (base.catalogo[c].sha256 === novo.catalogo[c].sha256) continue;
    const dif = diferencaCatalogo(base.catalogo[c], novo.catalogo[c]);
    (aplicador ? informacao : falhas).push({ motivo: aplicador ? 'CATALOGO_NO_APLICADOR_LACUNA' : 'CATALOGO', catalogo: c, diferencas: dif.mudou });
  }
  const seqs = Object.keys({ ...base.sequencias, ...novo.sequencias }).filter((k) => base.sequencias[k] !== novo.sequencias[k]);
  if (seqs.length) (aplicador ? informacao : falhas).push({ motivo: aplicador ? 'SEQUENCIA_NO_APLICADOR' : 'SEQUENCIA_AVANCOU', sequencias: seqs });
  const resultado = falhas.length ? 'FALHA' : inconclusivos.length ? 'INCONCLUSIVO' : 'PASS';
  return { resultado, falhas, inconclusivos, residuo, informacao };
}

// ---------------------------------------------------------------- filas e processos

async function filas(db) {
  const r = {};
  for (const f of FILAS) {
    // Sempre qualificada: "ausente" significa objeto inexistente em public, não fora do caminho de busca (P2-04).
    const nome = `${f.esquema}.${f.tabela}`;
    const existe = (await db.query('SELECT to_regclass($1) IS NOT NULL AS existe', [nome])).rows[0].existe;
    if (!existe) { r[f.tabela] = { esquema: f.esquema, ausente: true, emProcessamento: 0 }; continue; }
    const n = (await db.query(`SELECT count(*)::int AS n FROM ${f.esquema}.${f.tabela} WHERE estado = ANY($1::text[])`, [f.estados])).rows[0].n;
    r[f.tabela] = { esquema: f.esquema, estados: f.estados, emProcessamento: n };
  }
  for (const t of SEM_ESTADO_DE_PROCESSAMENTO) r[t] = { semEstadoDeProcessamento: true };
  return r;
}
const totalEmProcessamento = (r) => Object.values(r).reduce((s, x) => s + (x.emProcessamento ?? 0), 0);

/** §3: processos da instância. Escritor conhecido ou processo fora da lista permitida (do E1) = FALHA. */
function conferirProcessos({ raiz = '/proc', permitidos, eu = process.pid, fsx = fs }) {
  const ler = (p) => fsx.readFileSync(path.join(raiz, p), 'utf8');
  const pais = new Set();
  for (let p = eu; p > 1 && !pais.has(p);) {
    pais.add(p);
    try { p = Number(ler(`${p}/stat`).replace(/^.*\)\s+\S+\s+/, '').split(' ')[0]); } catch { break; }
  }
  const achados = [];
  for (const pid of fsx.readdirSync(raiz).filter((x) => /^\d+$/.test(x)).map(Number)) {
    if (pais.has(pid)) continue;
    let cmd;
    try { cmd = ler(`${pid}/cmdline`).split('\0').filter(Boolean).join(' '); } catch (e) { if (e.code === 'ENOENT') continue; achados.push({ pid, motivo: 'PROCESSO_ILEGIVEL' }); continue; }
    if (!cmd) continue;
    if (ESCRITORES_CONHECIDOS.some((re) => re.test(cmd))) achados.push({ pid, motivo: 'PROCESSO_ESCRITOR', cmd });
    else if (!permitidos.some((re) => re.test(cmd))) achados.push({ pid, motivo: 'PROCESSO_DESCONHECIDO', cmd });
  }
  const resultado = achados.some((a) => a.motivo !== 'PROCESSO_ILEGIVEL') ? 'FALHA' : achados.length ? 'INCONCLUSIVO' : 'PASS';
  return { resultado, achados };
}

function lerPermitidos(arquivo) {
  const lista = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  if (!Array.isArray(lista) || !lista.every((x) => typeof x === 'string' && x.length)) recusar('PROCESSOS_PERMITIDOS_INVALIDOS');
  return { regex: lista.map((x) => new RegExp(x)), sha256: sha256(fs.readFileSync(arquivo)) };
}

// ---------------------------------------------------------------- cadeia (§5.1)

const ARQ_CADEIA = 'cadeia.json';
const ARQ_BLOQUEIO = 'bloqueio.json';
const ESTADOS_CADEIA = Object.freeze({ ABRINDO: 'ABRINDO', ABERTA: 'ABERTA', BLOQUEADA: 'BLOQUEADA', FECHADA: 'FECHADA' });
function escreverAtomico(arquivo, texto) { fs.writeFileSync(`${arquivo}.tmp`, texto); fs.renameSync(`${arquivo}.tmp`, arquivo); }
/**
 * Lê a cadeia para um novo gate (P2-01). Só a cadeia ABERTA serve: a drenagem inicial concluiu com PASS, nenhuma
 * leitura julgada deixou de passar, nenhum bloqueio foi registrado. Toda leitura é conferida pelo sha (não só a base).
 */
function lerCadeia(dir) {
  const f = path.join(dir, ARQ_CADEIA);
  if (!fs.existsSync(f)) recusar('CADEIA_AUSENTE');
  const c = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (c.versao !== VERSAO || !Array.isArray(c.leituras) || !c.leituras.length) recusar('CADEIA_INVALIDA');
  if (fs.existsSync(path.join(dir, ARQ_BLOQUEIO)) || c.estado === ESTADOS_CADEIA.BLOQUEADA) recusar('CADEIA_BLOQUEADA', c.bloqueio ?? undefined);
  if (c.estado === ESTADOS_CADEIA.FECHADA) recusar('CADEIA_FECHADA');
  if (c.estado === ESTADOS_CADEIA.ABRINDO) recusar('CADEIA_NAO_CONCLUIDA');
  if (c.estado !== ESTADOS_CADEIA.ABERTA) recusar('CADEIA_INVALIDA');
  const leituras = c.leituras.map((l) => {
    const texto = fs.readFileSync(path.join(dir, l.arquivo), 'utf8');
    if (sha256(texto) !== l.sha256) recusar('BASE_ALTERADA', { arquivo: l.arquivo });
    return JSON.parse(texto);
  });
  const [sa, sb] = leituras;
  if (sa?.modo !== 'drenagem' || sa.papel !== 'base' || sb?.modo !== 'drenagem' || sb.papel !== 'fim') recusar('CADEIA_SEM_DRENAGEM_CONCLUIDA');
  const naoPass = leituras.filter((x) => x.julgamento && x.julgamento.resultado !== 'PASS');
  if (naoPass.length || leituras.slice(1).some((x) => !x.julgamento)) recusar('CADEIA_COM_LEITURA_SEM_PASS', { leituras: naoPass.map((x) => x.n) });
  return { cadeia: c, base: leituras.at(-1).leitura };
}
/** Bloqueia a cadeia (resultado ≠ PASS, recusa ou erro depois de lida): nenhum gate posterior é aceito nela. */
function bloquearCadeia(dir, cadeia, bloqueio) {
  cadeia.estado = ESTADOS_CADEIA.BLOQUEADA;
  cadeia.bloqueio = { ...bloqueio, t: new Date().toISOString() };
  try { fs.writeFileSync(path.join(dir, ARQ_BLOQUEIO), JSON.stringify(cadeia.bloqueio, null, 1), { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  escreverAtomico(path.join(dir, ARQ_CADEIA), JSON.stringify(cadeia, null, 1));
}
function gravarLeitura(dir, cadeia, { modo, papel, leitura, julgamento, extra }) {
  const n = cadeia.leituras.length + 1;
  const arquivo = `${String(n).padStart(3, '0')}-${modo}-${papel}.json`;
  const texto = JSON.stringify({ versao: VERSAO, n, modo, papel, leitura, julgamento, ...extra }, null, 1);
  fs.writeFileSync(path.join(dir, arquivo), texto, { flag: 'wx' });
  cadeia.leituras.push({ n, arquivo, sha256: sha256(texto), modo, papel, t: leitura.t, resultado: julgamento?.resultado ?? null });
  escreverAtomico(path.join(dir, ARQ_CADEIA), JSON.stringify(cadeia, null, 1));
  return arquivo;
}

// ---------------------------------------------------------------- modos

const MODOS = Object.freeze(['plano', 'processos', 'filas', 'natural', 'drenagem', 'rechecar', 'aplicador-pre', 'aplicador-pos', 'fechar']);

function argumentos(argv) {
  const [modo, ...resto] = argv;
  if (!MODOS.includes(modo)) recusar('MODO_RECUSADO');
  const o = { modo };
  for (let i = 0; i < resto.length; i++) {
    const k = resto[i];
    const v = () => { if (i + 1 >= resto.length) recusar('ARGUMENTO_SEM_VALOR', { k }); return resto[++i]; };
    if (k === '--alvo') o.alvo = v();
    else if (k === '--dir') o.dir = v();
    else if (k === '--l-ms') o.lMs = Number(v());
    else if (k === '--teto-s') o.tetoS = Number(v());
    else if (k === '--janela-s') o.janelaS = Number(v());
    else if (k === '--k') o.k = Number(v());
    else if (k === '--conjunto') o.conjunto = v();
    else if (k === '--sem-conjunto') o.semConjunto = true;
    else if (k === '--instancia-desde') o.instanciaDesde = v();
    else if (k === '--processos-permitidos') o.permitidos = v();
    else if (k === '--proc-raiz') o.procRaiz = v();
    else recusar('ARGUMENTO_RECUSADO', { k });
  }
  if (modo === 'plano') return o;
  if (modo !== 'processos' && !['production', 'staging', 'descartavel'].includes(o.alvo)) recusar('ALVO_RECUSADO');
  const encadeado = ['drenagem', 'rechecar', 'aplicador-pre', 'aplicador-pos', 'fechar'].includes(modo);
  if (encadeado && !o.dir) recusar('DIR_OBRIGATORIO');
  if (encadeado && !(Number.isInteger(o.lMs) && o.lMs >= 0 && o.lMs <= 120000)) recusar('L_MS_OBRIGATORIO');
  if (modo.startsWith('aplicador-') && !(Number.isInteger(o.k) && o.k > 0)) recusar('K_OBRIGATORIO');
  if (modo === 'aplicador-pos' && !!o.conjunto === !!o.semConjunto) recusar('CONJUNTO_OU_SEM_CONJUNTO');
  if (o.instanciaDesde && (modo !== 'drenagem' || Number.isNaN(Date.parse(o.instanciaDesde)))) recusar('INSTANCIA_DESDE_RECUSADA');
  if (o.procRaiz && o.alvo !== 'descartavel' && modo !== 'processos') recusar('PROC_RAIZ_SO_NO_DESCARTAVEL');
  // Janela de DRENAGEM (§7): fixa em 120 s em staging/production; só o descartável a encurta (testes).
  if (o.janelaS !== undefined && (modo !== 'drenagem' || o.alvo !== 'descartavel' || !(Number.isInteger(o.janelaS) && o.janelaS >= 0 && o.janelaS <= JANELA_DRENAGEM_S))) recusar('JANELA_RECUSADA');
  if (modo === 'drenagem') o.janelaS = o.janelaS ?? JANELA_DRENAGEM_S;
  // Teto: o máximo da etapa; --teto-s só reduz (P2-03).
  const maximo = modo === 'drenagem' ? tetoMaximoDrenagemS(o.janelaS, o.lMs) : TETO_MAXIMO_S[modo];
  o.tetoS = o.tetoS ?? maximo;
  if (!(o.tetoS > 0 && o.tetoS <= maximo)) recusar('TETO_RECUSADO', { maximo });
  return o;
}

function plano() {
  return { resultado: 'PLANO', conecta: false, versao: VERSAO, modos: MODOS, filas: FILAS, semEstadoDeProcessamento: SEM_ESTADO_DE_PROCESSAMENTO, catalogos: CATALOGOS,
    garantia: 'barreira operacional validada (manutenção, crons suspensos, chamadores bloqueados, término dos processos antigos); este verificador é detector complementar',
    afirma: 'nada publicado nas estatísticas e no catálogo entre as leituras de contadores encadeadas (não "nada escrito")',
    cadeia: 'ABRINDO → ABERTA (drenagem PASS) → FECHADA (fechar PASS); qualquer outro resultado, recusa ou erro a BLOQUEIA',
    lacunas: ['catálogo e relfilenode no intervalo do aplicador', 'sequências no intervalo do aplicador (INSERT legítimo avança serial)',
      'entre o FECHAR de uma cadeia e a drenagem da cadeia seguinte (deploy do E5)', 'objetos criados e removidos entre amostras', 'DDL em catálogos não listados', 'sequências (cache, setval, NULL)', 'reset por relação que restaure o valor', 'publicação tardia além de L (heurística)', 'efeitos fora do banco', 'envio de notificações de créditos em curso sem estado'],
    codigos: { 0: 'PASS', 1: 'FALHA ou recusa', 3: 'INCONCLUSIVO (parar)' }, nuncaExecuta: ['escrita no banco', 'DDL', 'SQL fora das leituras declaradas'] };
}

async function precisaProcessos(o, deps = {}) {
  if (!o.permitidos) {
    if (o.alvo === 'descartavel') return { resultado: 'NAO_CONFERIDO_DESCARTAVEL' };
    recusar('PROCESSOS_PERMITIDOS_OBRIGATORIO');
  }
  const p = lerPermitidos(o.permitidos);
  if (!o.procRaiz && process.platform !== 'linux') inconclusivo('PROCESSOS_SEM_PROC');
  return { ...conferirProcessos({ raiz: o.procRaiz ?? '/proc', permitidos: p.regex, eu: deps.pid ?? process.pid }), permitidosSha256: p.sha256 };
}

const resultadoDe = (j) => (j.falhas.length ? 'FALHA' : j.inconclusivos.length ? 'INCONCLUSIVO' : 'PASS');

/** Executa o modo e, para os modos encadeados, bloqueia a cadeia em qualquer saída ≠ PASS ou erro depois de lida. */
async function executar(o, env, deps = {}) {
  const viva = { cadeia: null };
  const prazo = Date.now() + o.tetoS * 1000;
  try {
    let saida = await executarModo(o, env, deps, viva);
    // Rodada 3 (P2-R2-02 do Astra): nenhum modo sai com PASS depois do teto, mesmo que a conferência própria do modo falte.
    if (saida.resultado === 'PASS' && o.modo !== 'plano' && Date.now() > prazo) saida = { ...saida, resultado: 'INCONCLUSIVO', motivo: 'TETO_EXCEDIDO', etapa: 'fim' };
    if (viva.cadeia && saida.resultado !== 'PASS' && viva.cadeia.estado !== ESTADOS_CADEIA.BLOQUEADA)
      bloquearCadeia(o.dir, viva.cadeia, { modo: o.modo, resultado: saida.resultado, motivo: saida.motivo ?? saida.julgamento?.resultado ?? null, arquivo: saida.arquivo ?? null });
    return saida;
  } catch (e) {
    if (viva.cadeia && viva.cadeia.estado !== ESTADOS_CADEIA.BLOQUEADA) {
      try { bloquearCadeia(o.dir, viva.cadeia, { modo: o.modo, resultado: e instanceof Parada ? e.resultado : 'FALHA', motivo: e instanceof Parada ? e.motivo : 'ERRO' }); } catch { /* o erro original prevalece */ }
    }
    throw e;
  }
}

async function executarModo(o, env, deps, viva) {
  const inicio = Date.now();
  const prazo = inicio + o.tetoS * 1000;
  if (o.modo === 'plano') return plano();
  if (o.modo === 'processos') {
    const p = await precisaProcessos({ ...o, alvo: o.alvo ?? 'descartavel' }, deps);
    if (p.resultado === 'PASS' && Date.now() > prazo) return { modo: o.modo, ...p, resultado: 'INCONCLUSIVO', motivo: 'TETO_EXCEDIDO', etapa: 'processos' };
    return { modo: o.modo, ...p };
  }
  const opcoes = alvo(env, o.alvo);
  let cadeiaAtual;
  if (['rechecar', 'aplicador-pre', 'aplicador-pos', 'fechar'].includes(o.modo)) {
    cadeiaAtual = lerCadeia(o.dir);
    viva.cadeia = cadeiaAtual.cadeia;
    const aberto = cadeiaAtual.cadeia.aplicadorAberto ?? null;
    if (o.modo === 'aplicador-pos' && aberto !== o.k) recusar('APLICADOR_NAO_ABERTO', { aberto });
    if (o.modo !== 'aplicador-pos' && aberto !== null) recusar('APLICADOR_EM_ABERTO', { aberto });
    if (cadeiaAtual.cadeia.alvo !== o.alvo) recusar('ALVO_DIFERENTE_DA_CADEIA');
  }
  if (o.modo === 'drenagem') {
    if (fs.existsSync(path.join(o.dir, ARQ_CADEIA))) recusar('CADEIA_JA_EXISTE');
    fs.mkdirSync(o.dir, { recursive: true });
  }
  let conjunto = null;
  if (o.conjunto) {
    const texto = fs.readFileSync(o.conjunto, 'utf8');
    const c = JSON.parse(texto);
    if (!Array.isArray(c.tabelas) || !c.tabelas.every((x) => typeof x === 'string')) recusar('CONJUNTO_INVALIDO');
    conjunto = { tabelas: c.tabelas, sha256: sha256(texto) };
  }
  const processos = ['natural', 'drenagem', 'rechecar', 'aplicador-pre', 'fechar'].includes(o.modo) ? await precisaProcessos(o, deps) : null;
  const db = await conectar(opcoes, deps.Client);
  try {
    const pre = exigirPrecondicoes((await db.query(SQL_PRECONDICOES)).rows[0]);
    if (cadeiaAtual && cadeiaAtual.cadeia.identidade.servidorDesde !== pre.servidorDesde) inconclusivo('SERVIDOR_REINICIOU_DURANTE_A_CADEIA');
    if (cadeiaAtual && cadeiaAtual.cadeia.identidade.banco !== pre.banco) recusar('BANCO_DIFERENTE_DA_CADEIA');
    const base = { modo: o.modo, alvo: o.alvo, identidade: pre, processos };
    if (processos && processos.resultado !== 'PASS' && processos.resultado !== 'NAO_CONFERIDO_DESCARTAVEL') return { ...base, resultado: processos.resultado, motivo: 'PROCESSOS' };

    if (o.modo === 'filas') {
      const f = await filas(db);
      if (Date.now() > prazo) return { ...base, filas: f, resultado: 'INCONCLUSIVO', motivo: 'TETO_EXCEDIDO', etapa: 'filas' };
      return { ...base, filas: f, resultado: totalEmProcessamento(f) ? 'INCONCLUSIVO' : 'PASS', motivo: totalEmProcessamento(f) ? 'ITENS_EM_PROCESSAMENTO' : undefined };
    }
    if (o.modo === 'natural') {
      for (;;) {
        const s = await amostra(db, { aceitarAtivas: true, pausaMs: 500 });
        const f = await filas(db);
        // O prazo vale depois das coletas: amostra obtida fora dele não dá PASS.
        if (Date.now() > prazo) return { ...base, resultado: 'INCONCLUSIVO', motivo: 'NAO_DRENOU_NO_PRAZO', validade: s.validade, filas: f };
        if (s.validade.valida && !totalEmProcessamento(f)) return { ...base, resultado: 'PASS', t: s.t, filas: f, segundos: Math.round((Date.now() - inicio) / 1000) };
        if (Date.now() + 2000 > prazo) return { ...base, resultado: 'INCONCLUSIVO', motivo: 'NAO_DRENOU_NO_PRAZO', validade: s.validade, filas: f };
        await esperar(2000);
      }
    }
    const ganchos = deps.ganchos ?? {};
    if (o.modo === 'drenagem') {
      const cadeia = { versao: VERSAO, alvo: o.alvo, identidade: pre, iniciada: new Date().toISOString(), lMs: o.lMs, janelaS: o.janelaS, leituras: [], aplicadorAberto: null, estado: ESTADOS_CADEIA.ABRINDO, bloqueio: null };
      const sa = await amostra(db, { ganchos: ganchos.sa ?? {} });
      const fimDaJanela = Date.now() + o.janelaS * 1000;
      exigirPrazo(prazo, 'Sa');
      gravarLeitura(o.dir, cadeia, { modo: o.modo, papel: 'base', leitura: sa, julgamento: null });
      viva.cadeia = cadeia;
      if (deps.entreLeituras) await deps.entreLeituras();
      // Janela de DRENAGEM (§7): sempre esperada, com ou sem sessões estranhas (P2-03).
      await esperarAte(fimDaJanela);
      const sb = await leituraComFechamento(db, { lMs: o.lMs, prazo, ganchos: ganchos.sb ?? {} });
      const j = julgar(sa, sb);
      const f = await filas(db);
      if (totalEmProcessamento(f)) j.inconclusivos.push({ motivo: 'ITENS_EM_PROCESSAMENTO', filas: f });
      if (o.instanciaDesde) {
        const antigas = sb.a2.sessoes.filter((s) => Date.parse(s.inicio) < Date.parse(o.instanciaDesde));
        if (antigas.length) j.falhas.push({ motivo: 'SESSAO_ANTERIOR_A_INSTANCIA', pids: antigas.map((s) => s.pid) });
      }
      if (Date.now() > prazo) j.inconclusivos.push({ motivo: 'TETO_EXCEDIDO', etapa: 'fim' });
      j.resultado = resultadoDe(j);
      if (j.resultado === 'PASS') cadeia.estado = ESTADOS_CADEIA.ABERTA;
      const arquivo = gravarLeitura(o.dir, cadeia, { modo: o.modo, papel: 'fim', leitura: sb, julgamento: j, extra: { filas: f } });
      return { ...base, resultado: j.resultado, julgamento: j, arquivo, renovacoes: sb.renovacoes, segundos: Math.round((Date.now() - inicio) / 1000) };
    }
    // rechecar, aplicador-pre, aplicador-pos, fechar: base = última leitura da cadeia.
    const { cadeia, base: lb } = cadeiaAtual;
    if (deps.entreLeituras) await deps.entreLeituras();
    const s = await leituraComFechamento(db, { lMs: o.lMs, prazo, ganchos });
    const aplicador = o.modo === 'aplicador-pos' ? { conjunto: conjunto ? conjunto.tabelas : null } : undefined;
    const j = julgar(lb, s, { aplicador });
    let f = null;
    if (o.modo !== 'aplicador-pos') {
      f = await filas(db);
      if (totalEmProcessamento(f)) j.inconclusivos.push({ motivo: 'ITENS_EM_PROCESSAMENTO', filas: f });
    }
    if (Date.now() > prazo) j.inconclusivos.push({ motivo: 'TETO_EXCEDIDO', etapa: 'fim' });
    j.resultado = resultadoDe(j);
    // Só PASS muda o estado; o resto bloqueia a cadeia (em executar), com o aplicador aberto registrado.
    if (j.resultado === 'PASS') {
      if (o.modo === 'aplicador-pre') cadeia.aplicadorAberto = o.k;
      if (o.modo === 'aplicador-pos') cadeia.aplicadorAberto = null;
      if (o.modo === 'fechar') cadeia.estado = ESTADOS_CADEIA.FECHADA;
    }
    const papel = o.modo === 'aplicador-pre' ? `pre-${o.k}` : o.modo === 'aplicador-pos' ? `pos-${o.k}` : 'fim';
    const arquivo = gravarLeitura(o.dir, cadeia, { modo: o.modo, papel, leitura: s, julgamento: j, extra: { filas: f, conjunto: conjunto ? { sha256: conjunto.sha256, tabelas: conjunto.tabelas } : o.semConjunto ? 'REGRA_C' : undefined } });
    return { ...base, resultado: j.resultado, julgamento: j, arquivo, renovacoes: s.renovacoes, segundos: Math.round((Date.now() - inicio) / 1000) };
  } finally {
    await db.end().catch(() => undefined);
  }
}

async function principal(argv, env = process.env, deps = {}) {
  try {
    const o = argumentos(argv);
    const saida = await executar(o, env, deps);
    return { codigo: CODIGO[saida.resultado] ?? (saida.resultado === 'PLANO' ? 0 : 1), saida };
  } catch (e) {
    if (e instanceof Parada) return { codigo: CODIGO[e.resultado], saida: { resultado: e.resultado, motivo: e.motivo, detalhe: e.detalhe } };
    return { codigo: 1, saida: { resultado: 'FALHA', motivo: 'ERRO', mensagem: String(e.code ?? e.message).slice(0, 200) } };
  }
}

/** Para os aplicadores (D-B16-5 (a)): tabelas com DML na transação corrente, lidas ANTES do COMMIT. */
async function conjuntoDaTransacao(db) {
  const r = await db.query(`SELECT schemaname || '.' || relname AS nome FROM pg_stat_xact_user_tables
    WHERE n_tup_ins + n_tup_upd + n_tup_del > 0 ORDER BY 1`);
  return { tabelas: r.rows.map((x) => x.nome) };
}

if (require.main === module) {
  principal(process.argv.slice(2)).then(({ codigo, saida }) => {
    (codigo === 0 ? console.log : console.error)(JSON.stringify(saida, null, 1));
    process.exitCode = codigo;
  });
}

module.exports = { VERSAO, CODIGO, ALVOS, FILAS, SEM_ESTADO_DE_PROCESSAMENTO, CATALOGOS, RENOVACOES, TENTATIVAS_AMOSTRA, ESCRITORES_CONHECIDOS, SQL_ATIVIDADE, SQL_CONTADORES,
  SQL_PRECONDICOES, JANELA_DRENAGEM_S, TETO_MAXIMO_S, ESTADOS_CADEIA, tetoMaximoDrenagemS,
  Parada, alvo, conectar, exigirPrecondicoes, impressao, lerContadores, validarAmostra, amostra, fechamento, leituraComFechamento, diferencaCatalogo, julgar, filas,
  conferirProcessos, argumentos, plano, executar, principal, conjuntoDaTransacao, lerCadeia, gravarLeitura, bloquearCadeia };
