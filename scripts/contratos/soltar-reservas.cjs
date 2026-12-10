/* eslint-disable @typescript-eslint/no-require-imports */
// F4a, procedimento de volta da reserva do horário (especificação F4a seção 8; plano 21.12.3, 21.14.7, 21.28.5, 21.30.8, 21.32.8).
//
// Uso (Shell do Render, só com o sim de Felipe, DEPOIS de desligar CONTRATO_RESERVA_AO_LIBERAR em todas as instâncias):
//   node scripts/contratos/soltar-reservas.cjs --ambiente <production|staging> --listar
//       só lê: lista contrato e destino de cada reserva aberta e o estado do controle; não grava nada.
//   node scripts/contratos/soltar-reservas.cjs --ambiente <production|staging> --autorizado "<registro do sim de Felipe>"
//       passos 1 a 5 abaixo; retomável (rodar de novo continua de onde parou).
//
// Passos:
//   1. Suspende a criação: UPDATE contrato_reservas_controle ... RETURNING id; exatamente uma linha ou ROLLBACK e para.
//      `coalesce` mantém o instante da primeira suspensão quando o script roda de novo.
//   2. Na mesma conexão dos passos 4 e 5: lock_timeout 30 s e pg_advisory_lock('kidmais:f4:criacao') exclusiva, em fila.
//      Uma conexão observadora coleta pg_blocking_pids a cada 5 s enquanto espera. Estouro = erro explícito, suspensão fica.
//   3. Solta a exclusiva logo depois de obtê-la.
//   4. Um contrato por transação: empresa FOR KEY SHARE, configuração da agenda compartilhada, contrato FOR UPDATE, relê a aberta, encerra por id como SOLTA_DESLIGAMENTO e audita só o que
//      voltou. Todas as abertas, vencidas ou não. Sem trava de data.
//   5. Confere zero abertas depois dos COMMITs; senão lista e para.
// Religar exige limpar criacao_suspensa_em, também com o sim de Felipe (fora deste script).
// Nunca usa o banco kidmais_manager local; a conexão e a identidade do banco são as do registro de migrations.
const { randomUUID } = require('node:crypto');

const CHAVE_CRIACAO = "hashtextextended('kidmais:f4:criacao', 0)";
const ERRO_DRENAGEM = 'Criação suspensa; drenagem pendente: criador antigo ainda ativo';
const ACAO = 'CONTRATO_RESERVA_SOLTA_DESLIGAMENTO';

const SQL = Object.freeze({
    instalada: "SELECT to_regclass('public.contrato_reservas_horario') IS NOT NULL AS reservas, to_regclass('public.contrato_reservas_controle') IS NOT NULL AS controle",
    controle: 'SELECT count(*)::int AS linhas, max(criacao_suspensa_em)::text AS suspensa_em FROM contrato_reservas_controle',
    abertas: `SELECT r.id::text, r.empresa_id::text, r.contrato_id::text, r.contrato_versao_id::text, to_char(r.data_evento, 'YYYY-MM-DD') AS data_evento,
                     to_char(r.horario_inicio, 'HH24:MI') AS inicio, to_char(r.horario_fim, 'HH24:MI') AS fim, r.salao_id::text, r.valida_ate::text
                FROM contrato_reservas_horario r WHERE r.encerramento IS NULL ORDER BY r.contrato_id, r.id`,
    suspender: 'UPDATE contrato_reservas_controle SET criacao_suspensa_em = coalesce(criacao_suspensa_em, now()) WHERE id RETURNING id, criacao_suspensa_em::text AS desde',
    contratosAbertos: 'SELECT DISTINCT contrato_id::text AS contrato_id, empresa_id::text AS empresa_id FROM contrato_reservas_horario WHERE encerramento IS NULL ORDER BY 1',
    // Protocolo de entrada do sistema (lib/agenda/trava-configuracao.ts): linha da empresa em FOR KEY SHARE, configuração da agenda
    // compartilhada (advisory de transação), e só então a linha do contrato. Sem isso o FOR UPDATE do contrato fura a ordem.
    travarEmpresa: 'SELECT 1 FROM empresas WHERE id = $1::uuid FOR KEY SHARE',
    travarConfiguracao: "SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:' || $1::text, 0))",
    marcarConfiguracao: "SELECT set_config('kidmais.agenda_config_empresa', $1::text, true)",
    travarContrato: 'SELECT id FROM contratos WHERE id = $1::uuid FOR UPDATE',
    abertaDoContrato: 'SELECT id::text FROM contrato_reservas_horario WHERE contrato_id = $1::uuid AND encerramento IS NULL',
    encerrar: `UPDATE contrato_reservas_horario SET encerramento = 'SOLTA_DESLIGAMENTO', encerrada_em = clock_timestamp(), encerrada_por = NULL
                WHERE id = $1::uuid AND encerramento IS NULL
            RETURNING id::text, empresa_id::text, fechamento_id::text, contrato_id::text, contrato_versao_id::text,
                      to_char(data_evento, 'YYYY-MM-DD') AS data_evento, to_char(horario_inicio, 'HH24:MI') AS inicio,
                      to_char(horario_fim, 'HH24:MI') AS fim, salao_id::text, valida_ate::text`,
    auditar: `INSERT INTO auditoria (ator_tipo, acao, entidade_tipo, entidade_id, dados_depois, justificativa, origem, request_id)
              VALUES ('SISTEMA', '${ACAO}', 'CONTRATO_RESERVA_HORARIO', $1::uuid, $2::jsonb, $3, 'CLI_SOLTAR_RESERVAS', $4::uuid)`,
    contarAbertas: 'SELECT count(*)::int AS n FROM contrato_reservas_horario WHERE encerramento IS NULL',
    bloqueadores: 'SELECT pg_blocking_pids($1::int) AS pids',
});

class Parada extends Error {
    constructor(saida, codigo = 1) { super(saida); this.saida = saida; this.codigo = codigo; }
}

function lerArgumentos(argv) {
    const valor = nome => { const i = argv.indexOf(nome); return i >= 0 ? argv[i + 1] : undefined; };
    const ambiente = valor('--ambiente');
    const autorizado = valor('--autorizado');
    const listar = argv.includes('--listar');
    if (!['production', 'staging'].includes(ambiente)) throw new Parada('AMBIENTE_INVALIDO: informe --ambiente production ou staging', 2);
    if (!listar && (typeof autorizado !== 'string' || autorizado.trim().length < 8))
        throw new Parada('AUTORIZACAO_AUSENTE: informe --autorizado "<registro do sim de Felipe>" (ou --listar para só ler)', 2);
    if (listar && autorizado !== undefined) throw new Parada('MODO_AMBIGUO: --listar não grava; não junte com --autorizado', 2);
    return { ambiente, autorizado: listar ? null : autorizado.trim(), listar };
}

const linhaDaReserva = r => `RESERVA_ABERTA contrato=${r.contrato_id} reserva=${r.id} versao=${r.contrato_versao_id} data=${r.data_evento} ` +
    `${r.inicio}-${r.fim} salao=${r.salao_id ?? '-'} valida_ate=${r.valida_ate}`;

async function conectar(ctx, app) {
    const db = new ctx.Client(ctx.ambiente.alvo(app));
    await db.connect();
    const id = (await db.query(ctx.ambiente.sqlIdentidade)).rows?.[0];
    try { ctx.ambiente.identidade(id); } catch (e) { await db.end().catch(() => {}); throw new Parada('IDENTIDADE_RECUSADA ' + String(e?.message ?? e).slice(0, 60)); }
    return db;
}

async function rollbackQuieto(db) { try { await db.query('ROLLBACK'); } catch { /* conexão já perdida */ } }

/** Lista o que está aberto e o controle (só leitura). */
async function listar(ctx, db) {
    const inst = (await db.query(SQL.instalada)).rows[0];
    if (!inst.reservas && !inst.controle) throw new Parada('TABELA_146_AUSENTE: nada a soltar (a 146 não está aplicada)', 0);
    // Só uma das duas tabelas (f4a-r1 P2-7): instalação parcial é erro operacional nos dois modos; nunca "nada a soltar".
    if (!inst.reservas || !inst.controle)
        throw new Parada(`INSTALACAO_146_PARCIAL reservas=${inst.reservas ? 'SIM' : 'NAO'} controle=${inst.controle ? 'SIM' : 'NAO'}: não mexer no web`, 1);
    const c = (await db.query(SQL.controle)).rows[0];
    ctx.log(`CONTROLE_146 linhas=${c.linhas} criacao=${c.linhas !== 1 ? 'SEM_LINHA_UNICA' : c.suspensa_em ? 'SUSPENSA desde ' + c.suspensa_em : 'LIGADA'}`);
    const abertas = (await db.query(SQL.abertas)).rows;
    for (const r of abertas) ctx.log(linhaDaReserva(r));
    ctx.log(`ABERTAS=${abertas.length}`);
    return { controle: c, abertas };
}

/** Passo 1: suspensão em transação própria; exatamente uma linha ou para antes de qualquer outro passo. */
async function suspender(ctx, db) {
    await db.query('BEGIN');
    let r;
    try { r = await db.query(SQL.suspender); } catch (e) { await rollbackQuieto(db); throw e; }
    if ((r.rows?.length ?? 0) !== 1) {
        await rollbackQuieto(db);
        throw new Parada(`CONTROLE_SEM_LINHA_UNICA linhas=${r.rows?.length ?? 0}: nada foi feito; não mexer no web`);
    }
    await db.query('COMMIT');
    ctx.log(`PASSO_1 CRIACAO_SUSPENSA desde=${r.rows[0].desde}`);
}

/** Passos 2 e 3: exclusiva em fila com lock_timeout; observadora coleta quem bloqueia durante a espera. */
async function drenar(ctx, db) {
    const pid = (await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    await db.query("SELECT set_config('lock_timeout', $1, false)", [ctx.lockTimeout ?? '30s']);
    const observadora = await conectar(ctx, `kidmais-soltar-reservas-${ctx.ambiente.nome}-observadora`);
    const vistos = new Set();
    let ativa = true;
    let acordar = null;
    const observar = (async () => {
        while (ativa) {
            try { for (const p of (await observadora.query(SQL.bloqueadores, [pid])).rows[0].pids ?? []) vistos.add(Number(p)); } catch { /* segue */ }
            if (!ativa) break;
            await new Promise(res => { acordar = res; const t = setTimeout(res, ctx.intervaloObservadora ?? 5000); t.unref?.(); });
        }
    })();
    // Espera cancelável (f4a-r1 P2-8): acorda o intervalo e fecha a conexão, o que derruba a consulta pendente.
    const encerrarObservadora = async () => { ativa = false; acordar?.(); await observadora.end().catch(() => {}); await observar; };
    try {
        await db.query(`SELECT pg_advisory_lock(${CHAVE_CRIACAO})`);
    } catch (e) {
        await encerrarObservadora();
        if (e?.code === '55P03')
            throw new Parada(`${ERRO_DRENAGEM} (pids=${[...vistos].sort((a, b) => a - b).join(',') || 'nenhum coletado'}); rodar de novo recomeça do passo 2`);
        throw e;
    }
    // C solta logo depois de obtida (passo 3): nenhum criador novo fica em fila esperando a observadora.
    await db.query(`SELECT pg_advisory_unlock(${CHAVE_CRIACAO})`);
    await encerrarObservadora();
    ctx.log(`PASSO_2_3 DRENAGEM_OK pids_vistos=${[...vistos].sort((a, b) => a - b).join(',') || 'nenhum'}`);
}

/** Passo 4: um contrato por transação; encerra por id e audita só o que voltou. */
async function encerrarTodas(ctx, db) {
    const contratos = (await db.query(SQL.contratosAbertos)).rows;
    let encerradas = 0;
    for (const { contrato_id: contratoId, empresa_id: empresaId } of contratos) {
        await db.query('BEGIN');
        try {
            await db.query(SQL.travarEmpresa, [empresaId]);
            await db.query(SQL.travarConfiguracao, [empresaId]);
            await db.query(SQL.marcarConfiguracao, [empresaId]);
            await db.query(SQL.travarContrato, [contratoId]);
            const aberta = (await db.query(SQL.abertaDoContrato, [contratoId])).rows[0];
            if (aberta) {
                const r = (await db.query(SQL.encerrar, [aberta.id])).rows[0];
                if (r) {
                    await db.query(SQL.auditar, [r.id, JSON.stringify({ ...r, encerramento: 'SOLTA_DESLIGAMENTO' }), ctx.autorizado, ctx.execucao]);
                    ctx.log(`SOLTA_DESLIGAMENTO contrato=${r.contrato_id} reserva=${r.id} data=${r.data_evento} ${r.inicio}-${r.fim}`);
                    encerradas++;
                }
            }
            await db.query('COMMIT');
        } catch (e) {
            await rollbackQuieto(db);
            throw e;
        }
    }
    ctx.log(`PASSO_4 ENCERRADAS=${encerradas}`);
    return encerradas;
}

/** Passo 5: zero abertas depois dos COMMITs. */
async function conferirZero(ctx, db) {
    const n = (await db.query(SQL.contarAbertas)).rows[0].n;
    if (n !== 0) {
        for (const r of (await db.query(SQL.abertas)).rows) ctx.log(linhaDaReserva(r));
        throw new Parada(`ABERTAS_RESTANTES=${n}: rodar de novo`);
    }
    ctx.log('PASSO_5 ABERTAS=0');
}

/** Executa um modo. `deps` (testes): ambiente {nome, alvo, sqlIdentidade, identidade}, Client, log, lockTimeout, intervaloObservadora. */
async function executar(argv, env = process.env, deps = {}) {
    const args = lerArgumentos(argv);
    const ambiente = deps.ambiente ?? require('../registro-migrations-banco.cjs').ambienteDe(args.ambiente, env);
    const ctx = { ...args, ambiente, Client: deps.Client ?? require('pg').Client, log: deps.log ?? (t => console.log(t)),
        lockTimeout: deps.lockTimeout, intervaloObservadora: deps.intervaloObservadora, execucao: randomUUID() };
    const db = await conectar(ctx, `kidmais-soltar-reservas-${ambiente.nome}`);
    try {
        const visto = await listar(ctx, db);
        if (args.listar) return { modo: 'LISTAR', abertas: visto.abertas.length };
        if (visto.controle.linhas !== 1) throw new Parada(`CONTROLE_SEM_LINHA_UNICA linhas=${visto.controle.linhas}: nada foi feito; não mexer no web`);
        ctx.log(`EXECUCAO ${ctx.execucao} autorizado=${JSON.stringify(ctx.autorizado)}`);
        await suspender(ctx, db);
        await drenar(ctx, db);
        const encerradas = await encerrarTodas(ctx, db);
        await conferirZero(ctx, db);
        return { modo: 'SOLTAR', encerradas };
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
        else { console.error('ERRO ' + (e?.code ? e.code + ' ' : '') + String(e?.message ?? e)); process.exitCode = 1; }
    }
}

if (require.main === module) cli();
module.exports = { SQL, ERRO_DRENAGEM, ACAO, CHAVE_CRIACAO, Parada, lerArgumentos, executar };
