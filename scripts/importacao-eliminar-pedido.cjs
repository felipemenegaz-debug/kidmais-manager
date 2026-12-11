/* eslint-disable @typescript-eslint/no-require-imports */
// Eliminação a pedido de um documento da importação por IA (A2 do plano A; banco com a migration 157).
//
// Uso (Shell do web do Render; aplicar só com o pedido registrado e o sim de Felipe):
//   node scripts/importacao-eliminar-pedido.cjs --ambiente <staging|production> --empresa <uuid> (--documento <uuid> | --importacao <uuid>)
//       só lê: estado do documento (concluída, original vivo ou eliminado, contagens) e o que seria eliminado.
//   ... --aplicar-autorizado --pedido "<protocolo>" [--escopo TUDO|LEITURA] [--solicitado-por <uuid>]
//       chama kidmais_157_eliminar_documento com motivo PEDIDO, numa transação. Escopo padrão: TUDO.
//
// O protocolo é só um identificador (letras, números, ponto, barra, hífen, sublinhado; 3 a 120; sem espaço; ao menos um dígito): nunca o
// nome de quem pediu. Conexão e identidade do banco: as do registro de migrations (conexao-staging/conexao-production).
// Com a 158 no banco, a leitura e a prévia contam também a importação concluída que ainda guarda a leitura revisada
// (a eliminação a esvazia, fora o registro da substituição da 064).
// Saída: 0 = feito ou nada a fazer; 1 = recusa do banco, erro operacional ou resultado INDETERMINADO (conexão perdida no
// COMMIT: conferir em ia_eliminacoes pelo id impresso); 2 = argumentos.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROTOCOLO = /^(?=[^0-9]*[0-9])[A-Za-z0-9][A-Za-z0-9._/-]{2,119}$/;

const SQL = Object.freeze({
  instalada: "SELECT to_regprocedure('public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)') IS NOT NULL AND to_regclass('public.ia_eliminacoes') IS NOT NULL AS ok, " +
    "to_regprocedure('public.kidmais_158_importacao_concluida(text,uuid)') IS NOT NULL AS tem158",
  documentoDaImportacao: 'SELECT documento_id::text FROM ia_importacoes WHERE id = $1::uuid AND empresa_id = $2::uuid',
  estado: estadoSql('0'),
  // Só com a 158 (a função dela não existe antes). As duas contagens no MESMO SELECT (r1 P2): uma importação concluída
  // entre duas leituras não aparece como aberta e como concluída ao mesmo tempo.
  estado158: estadoSql(`(SELECT count(*)::int FROM ia_importacoes i WHERE i.documento_id = d.id AND i.empresa_id = d.empresa_id AND i.eliminado_em IS NULL
                     AND public.kidmais_158_importacao_concluida(i.status, i.id) AND (i.dados - 'substituicao') <> '{}'::jsonb)`),
  eliminar: "SELECT public.kidmais_157_eliminar_documento($1::uuid, $2::uuid, 'PEDIDO', $3, $4, $5::uuid)::text AS id",
  registro: 'SELECT originais, extracoes, evidencias, importacoes FROM ia_eliminacoes WHERE id = $1::uuid',
});

/** Estado do documento numa leitura só; `concluidas` é a expressão de importacoes concluídas com leitura revisada. */
function estadoSql(concluidas) {
  return `SELECT d.id::text, d.status, d.eliminado_em::text, public.kidmais_157_concluida(d.empresa_id, d.id) AS concluida,
                  (d.status = 'RECEBIDO' AND d.enviado_em > clock_timestamp() - interval '1 day') AS leitura_em_andamento,
                  (SELECT count(*)::int FROM ia_documento_originais o WHERE o.documento_id = d.id AND o.empresa_id = d.empresa_id AND o.eliminado_em IS NULL) AS originais_vivos,
                  (SELECT count(*)::int FROM ia_documento_originais o WHERE o.documento_id = d.id AND o.empresa_id = d.empresa_id AND o.eliminado_em IS NOT NULL) AS originais_eliminados,
                  (SELECT count(*)::int FROM ia_extracoes x WHERE x.documento_id = d.id AND x.empresa_id = d.empresa_id AND x.eliminado_em IS NULL) AS extracoes_vivas,
                  (SELECT count(*)::int FROM ia_evidencias e JOIN ia_extracoes x ON x.id = e.extracao_id AND x.empresa_id = e.empresa_id WHERE x.documento_id = d.id AND x.empresa_id = d.empresa_id) AS evidencias,
                  (SELECT count(*)::int FROM ia_importacoes i WHERE i.documento_id = d.id AND i.empresa_id = d.empresa_id AND i.eliminado_em IS NULL AND i.status <> 'IMPORTADA'
                     AND NOT EXISTS (SELECT 1 FROM contrato_importacoes ci WHERE ci.importacao_id = i.id)) AS importacoes_abertas,
                  ${concluidas} AS concluidas_com_leitura,
                  (SELECT count(*)::int FROM ia_eliminacoes r WHERE r.documento_id = d.id AND r.empresa_id = d.empresa_id) AS eliminacoes_anteriores
             FROM ia_documentos d WHERE d.id = $1::uuid AND d.empresa_id = $2::uuid`;
}

/** Recusas conhecidas da 157 (lista fechada); o resto sai só com o SQLSTATE, nunca com o texto cru. */
const RECUSAS = Object.freeze([
  [/^Documento não encontrado nesta empresa/, 'DOCUMENTO_NAO_ENCONTRADO'],
  [/^Leitura em andamento/, 'LEITURA_EM_ANDAMENTO'],
  [/^Eliminação divergente|somente inserção/, 'CORRIDA_REPETIR'],
  [/^Importação em revisão/, 'REVISAO_EM_USO'],
  [/^Importação concluída/, 'IMPORTACAO_CONCLUIDA'],
  [/^Retenção da leitura/, 'LEITURA_SO_CONCLUIDA'],
  [/^Pedido exige referência/, 'PROTOCOLO_RECUSADO'],
  [/^Motivo e escopo inválidos/, 'COMBINACAO_RECUSADA'],
]);

class Parada extends Error {
  constructor(saida, codigo = 1) { super(saida); this.saida = saida; this.codigo = codigo; }
}

function lerArgumentos(argv) {
  const conhecidos = new Set(['--ambiente', '--empresa', '--documento', '--importacao', '--pedido', '--escopo', '--solicitado-por', '--aplicar-autorizado']);
  for (const a of argv) if (a.startsWith('--') && !conhecidos.has(a)) throw new Parada('ARGUMENTO_DESCONHECIDO ' + a.split('=')[0].slice(0, 30), 2);
  // r2 P2 do recorte: todo argumento tem de ser uma opção conhecida ou o valor dela. Uma palavra solta (ex.: LEITURA sem
  // --escopo) recusa antes de conectar, em vez de cair no escopo padrão TUDO e eliminar também o original.
  const consumidos = new Set();
  const valor = nome => {
    const i = argv.indexOf(nome);
    if (i < 0) return undefined;
    if (argv.indexOf(nome, i + 1) >= 0) throw new Parada('ARGUMENTO_REPETIDO ' + nome, 2);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Parada('VALOR_AUSENTE ' + nome, 2);
    consumidos.add(i).add(i + 1);
    return v;
  };
  const sobra = () => {
    const i = argv.findIndex((a, j) => !consumidos.has(j) && a !== '--aplicar-autorizado');
    if (i >= 0) throw new Parada('ARGUMENTO_SOLTO na posição ' + (i + 1) + ': use --opcao valor (ex.: --escopo LEITURA)', 2);
  };
  const ambiente = valor('--ambiente');
  if (!['staging', 'production'].includes(ambiente)) throw new Parada('AMBIENTE_INVALIDO: informe --ambiente staging ou production', 2);
  const empresa = valor('--empresa');
  if (!UUID.test(empresa ?? '')) throw new Parada('EMPRESA_INVALIDA: --empresa <uuid>', 2);
  const documento = valor('--documento');
  const importacao = valor('--importacao');
  if ((documento === undefined) === (importacao === undefined)) throw new Parada('ALVO_INVALIDO: informe --documento ou --importacao (um dos dois)', 2);
  if (!UUID.test(documento ?? importacao)) throw new Parada('ALVO_INVALIDO: uuid esperado', 2);
  const aplicar = argv.includes('--aplicar-autorizado');
  const pedido = valor('--pedido');
  const escopo = valor('--escopo');
  const solicitadoPor = valor('--solicitado-por');
  sobra();
  if (!aplicar && (pedido !== undefined || escopo !== undefined || solicitadoPor !== undefined))
    throw new Parada('MODO_AMBIGUO: --pedido, --escopo e --solicitado-por só valem com --aplicar-autorizado', 2);
  if (aplicar && !PROTOCOLO.test(pedido ?? '')) throw new Parada('PROTOCOLO_INVALIDO: --pedido "<protocolo>" (3 a 120; letras, números, . _ / -; sem espaço)', 2);
  if (escopo !== undefined && !['TUDO', 'LEITURA'].includes(escopo)) throw new Parada('ESCOPO_INVALIDO: TUDO ou LEITURA', 2);
  if (solicitadoPor !== undefined && !UUID.test(solicitadoPor)) throw new Parada('SOLICITANTE_INVALIDO: --solicitado-por <uuid>', 2);
  return {
    ambiente, empresa: empresa.toLowerCase(), documento: documento?.toLowerCase() ?? null, importacao: importacao?.toLowerCase() ?? null,
    aplicar, pedido: aplicar ? pedido : null, escopo: aplicar ? escopo ?? 'TUDO' : null, solicitadoPor: solicitadoPor?.toLowerCase() ?? null,
  };
}

/** Código da recusa do banco, da lista fechada. */
function recusa(e) {
  const msg = String(e?.message ?? '');
  if (['P0001', 'P0002', '22023'].includes(e?.code)) for (const [re, codigo] of RECUSAS) if (re.test(msg)) return codigo;
  return 'ERRO_BANCO' + (typeof e?.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code) ? ' ' + e.code : '');
}

/** O que a eliminação apagaria, a partir do estado (texto para a leitura). */
function previsao(est, escopo) {
  // r2 P3 do recorte: o mesmo predicado da 157 (RECEBIDO enviado há menos de 1 dia) recusa os dois escopos.
  if (est.leitura_em_andamento) return `${escopo}: RECUSARIA LEITURA_EM_ANDAMENTO (documento RECEBIDO há menos de 1 dia); nada seria eliminado`;
  const concluidas = `importacoes_concluidas_com_leitura=${est.concluidas_com_leitura ?? 0}`;
  if (escopo === 'LEITURA') return `LEITURA: extracoes=${est.extracoes_vivas} evidencias=${est.evidencias} importacoes_abertas=${est.importacoes_abertas} ${concluidas}; original fica`;
  return `TUDO: originais=${est.originais_vivos} extracoes=${est.extracoes_vivas} evidencias=${est.evidencias} importacoes_abertas=${est.importacoes_abertas} ${concluidas}`;
}

/** SQLSTATEs em que o servidor responde, mas o desfecho do COMMIT fica desconhecido (r2 P2 do recorte): 40003
 * (statement_completion_unknown), a classe 08 (conexão; 08007 = transaction_resolution_unknown) e o servidor
 * encerrando a sessão (57P01..57P03). */
const SQLSTATE_INDETERMINADO = /^(08[0-9A-Z]{3}|40003|57P0[123])$/;

/** O COMMIT pode ter chegado ao banco, salvo prova do contrário. RECUSADO só com severidade exatamente ERROR (a sessão
 * segue viva e a transação abortou) e um SQLSTATE que não seja de desfecho desconhecido. Todo o resto é INDETERMINADO:
 * sem resposta do servidor (EPIPE, ECONNRESET...), FATAL/PANIC (o servidor pode cair depois de gravar o commit) e
 * severidade traduzida ou desconhecida (r2 P2 da correção: lc_messages em português manda S=PÂNICO; na dúvida, conferir
 * pelo id custa pouco, e dizer RECUSADO de uma eliminação gravada é o erro caro). */
function semRespostaDoBanco(e) {
  const recusaConfirmada = e?.severity === 'ERROR' && typeof e?.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code) && !SQLSTATE_INDETERMINADO.test(e.code);
  return !recusaConfirmada;
}

async function conectar(ctx, app) {
  const db = new ctx.Client(ctx.ambiente.alvo(app));
  // r1 P2: o pg emite 'error' no cliente quando a conexão cai (além de rejeitar a consulta em andamento). Sem ouvinte, o
  // evento derruba o processo antes de o COMMIT perdido imprimir INDETERMINADO com o id. A consulta rejeitada já leva a falha.
  db.on('error', () => {});
  await db.connect();
  // r3 P3 do recorte A4: qualquer falha antes de entregar o cliente (identidade, SETs) fecha a conexão; senão o CLI fica
  // preso no socket aberto depois de imprimir o erro.
  try {
    const id = (await db.query(ctx.ambiente.sqlIdentidade)).rows?.[0];
    try { ctx.ambiente.identidade(id); } catch (e) { throw new Parada('IDENTIDADE_RECUSADA ' + String(e?.message ?? e).slice(0, 60)); }
    // Prazos: com uma transação do web presa no documento, recusa em vez de travar o Shell sem fim.
    await db.query("SET lock_timeout = '10s'");
    await db.query("SET statement_timeout = '60s'");
    return db;
  } catch (e) {
    await db.end().catch(() => {});
    throw e;
  }
}

async function rollbackQuieto(db) { try { await db.query('ROLLBACK'); } catch { /* conexão perdida */ } }

/** `deps` (testes): ambiente {nome, alvo, sqlIdentidade, identidade}, Client, log. */
async function executar(argv, env = process.env, deps = {}) {
  const args = lerArgumentos(argv);
  const ambiente = deps.ambiente ?? require('./registro-migrations-banco.cjs').ambienteDe(args.ambiente, env);
  const ctx = { ambiente, Client: deps.Client ?? require('pg').Client, log: deps.log ?? (t => console.log(t)) };
  const db = await conectar(ctx, `kidmais-importacao-eliminar-${ambiente.nome}`);
  try {
    const inst = (await db.query(SQL.instalada)).rows[0];
    if (!inst?.ok) throw new Parada('MIGRATION_157_AUSENTE: nada eliminado', 1);
    const tem158 = inst.tem158 === true;
    let documento = args.documento;
    if (!documento) {
      documento = (await db.query(SQL.documentoDaImportacao, [args.importacao, args.empresa])).rows[0]?.documento_id;
      if (!documento) throw new Parada('IMPORTACAO_NAO_ENCONTRADA nesta empresa', 1);
    }
    const est = (await db.query(tem158 ? SQL.estado158 : SQL.estado, [documento, args.empresa])).rows[0];
    if (!est) throw new Parada('DOCUMENTO_NAO_ENCONTRADO nesta empresa', 1);
    ctx.log(`DOCUMENTO ${est.id} status=${est.status} concluida=${est.concluida ? 'SIM' : 'NAO'} eliminado_em=${est.eliminado_em ?? '-'} ` +
      `originais_vivos=${est.originais_vivos} originais_eliminados=${est.originais_eliminados} extracoes_vivas=${est.extracoes_vivas} ` +
      `evidencias=${est.evidencias} importacoes_abertas=${est.importacoes_abertas} importacoes_concluidas_com_leitura=${est.concluidas_com_leitura} ` +
      `eliminacoes_anteriores=${est.eliminacoes_anteriores} migration_158=${tem158 ? 'SIM' : 'NAO'}`);
    if (!args.aplicar) {
      ctx.log('PREVISAO ' + previsao(est, 'TUDO'));
      ctx.log('PREVISAO ' + previsao(est, 'LEITURA'));
      ctx.log('SO_LEITURA nada foi gravado');
      return { modo: 'LER', documento };
    }
    await db.query('BEGIN');
    let id;
    let registro = null;
    try {
      id = (await db.query(SQL.eliminar, [args.empresa, documento, args.escopo, args.pedido, args.solicitadoPor])).rows[0]?.id ?? null;
      // As contagens são lidas antes do COMMIT: depois dele, uma falha de leitura perderia o id da eliminação feita.
      registro = id ? (await db.query(SQL.registro, [id])).rows[0] ?? {} : null;
    } catch (e) {
      await rollbackQuieto(db);
      throw new Parada('RECUSADO ' + recusa(e), 1);
    }
    try {
      await db.query('COMMIT');
    } catch (e) {
      // P2 do recorte A4: desfecho do COMMIT desconhecido ⇒ a eliminação pode ter sido gravada. Nunca dizer RECUSADO aqui.
      if (semRespostaDoBanco(e)) {
        throw new Parada(id
          ? `INDETERMINADO eliminacao=${id}: desfecho do COMMIT desconhecido; conferir em ia_eliminacoes por esse id antes de repetir`
          : 'INDETERMINADO sem eliminação a gravar: desfecho do COMMIT desconhecido; rodar a leitura de novo', 1);
      }
      await rollbackQuieto(db);
      throw new Parada('RECUSADO ' + recusa(e), 1);
    }
    if (!id) { ctx.log(`SEM_MUDANCA escopo=${args.escopo}: nada a eliminar`); return { modo: 'APLICAR', eliminacao: null }; }
    const r = registro ?? {};
    ctx.log(`ELIMINACAO ${id} escopo=${args.escopo} originais=${r.originais} extracoes=${r.extracoes} evidencias=${r.evidencias} importacoes=${r.importacoes}`);
    return { modo: 'APLICAR', eliminacao: id };
  } finally {
    await db.end().catch(() => {});
  }
}

async function cli() {
  try {
    await executar(process.argv.slice(2));
    process.exitCode = 0;
  } catch (e) {
    if (e instanceof Parada) { console.error(e.saida); process.exitCode = e.codigo; }
    else { console.error('ERRO ' + recusa(e)); process.exitCode = 1; }
  }
}

if (require.main === module) cli();
module.exports = { SQL, PROTOCOLO, RECUSAS, Parada, lerArgumentos, recusa, previsao, semRespostaDoBanco, executar };
