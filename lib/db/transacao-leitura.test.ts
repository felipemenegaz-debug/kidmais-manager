import assert from 'node:assert/strict';
import test from 'node:test';
import { INICIO_TRANSACAO_LEITURA, withTransacaoLeitura, withTransaction } from './postgres.ts';

/**
 * Revisão F2 r2 (P1): a irmã de leitura de withTransaction abre REPEATABLE READ READ ONLY e fecha como a original;
 * withTransaction continua com BEGIN puro. Sem banco: o pool global é um dublê que registra os comandos.
 */
type Global = typeof globalThis & { __kidmaisPgPool?: unknown };

function poolFalso(falhar = false, rollbackFalha = false) {
    const enviados: string[] = [];
    const estado = { liberadas: 0, argumentosDoRelease: [] as unknown[][] };
    const pool = { connect: async () => ({
        query: async (sql: string) => {
            enviados.push(sql);
            // Mesmo erro que o PostgreSQL devolve numa escrita dentro de READ ONLY.
            if (falhar && sql.startsWith('UPDATE')) throw Object.assign(new Error('cannot execute UPDATE in a read-only transaction'), { code: '25006' });
            if (rollbackFalha && sql === 'ROLLBACK') throw new Error('Connection terminated unexpectedly');
            return { rows: [{ ok: true }], rowCount: 1 };
        },
        release: (...args: unknown[]) => { estado.liberadas += 1; estado.argumentosDoRelease.push(args); },
    }) };
    return { pool, enviados, estado };
}
async function comPool<T>(pool: unknown, corpo: () => Promise<T>) {
    const g = globalThis as Global; const anterior = g.__kidmaisPgPool;
    g.__kidmaisPgPool = pool;
    try { return await corpo(); } finally { g.__kidmaisPgPool = anterior; }
}

test('withTransacaoLeitura: REPEATABLE READ READ ONLY antes da primeira consulta; COMMIT; conexão devolvida', async () => {
    assert.equal(INICIO_TRANSACAO_LEITURA, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { pool, enviados, estado } = poolFalso();
    const r = await comPool(pool, () => withTransacaoLeitura(async (tx) => (await tx.query<{ ok: boolean }>('SELECT 1 AS ok')).rows[0].ok));
    assert.equal(r, true);
    assert.deepEqual(enviados, [INICIO_TRANSACAO_LEITURA, 'SELECT 1 AS ok', 'COMMIT']); assert.equal(estado.liberadas, 1);
});

test('withTransacaoLeitura: escrita recusada pelo banco (25006) desfaz com ROLLBACK e propaga o erro', async () => {
    const { pool, enviados, estado } = poolFalso(true);
    await assert.rejects(comPool(pool, () => withTransacaoLeitura((tx) => tx.query('UPDATE empresas SET nome = nome'))), (e: { code?: string }) => e.code === '25006');
    assert.deepEqual(enviados, [INICIO_TRANSACAO_LEITURA, 'UPDATE empresas SET nome = nome', 'ROLLBACK']); assert.equal(estado.liberadas, 1);
    assert.deepEqual(estado.argumentosDoRelease, [[]], 'ROLLBACK bem-sucedido: a conexão volta ao pool');
});

test('withTransacaoLeitura: ROLLBACK que falha não encobre o erro original e a conexão vai para release(erro) (descarte)', async () => {
    const { pool, enviados, estado } = poolFalso(true, true);
    await assert.rejects(comPool(pool, () => withTransacaoLeitura((tx) => tx.query('UPDATE empresas SET nome = nome'))), (e: { code?: string }) => e.code === '25006');
    assert.deepEqual(enviados, [INICIO_TRANSACAO_LEITURA, 'UPDATE empresas SET nome = nome', 'ROLLBACK']);
    assert.equal(estado.liberadas, 1);
    const [args] = estado.argumentosDoRelease;
    assert.equal(args.length, 1); assert.ok(args[0] instanceof Error); assert.match((args[0] as Error).message, /Connection terminated/);
});

test('withTransaction não muda: BEGIN puro (leitura e escrita), COMMIT', async () => {
    const { pool, enviados } = poolFalso();
    await comPool(pool, () => withTransaction((tx) => tx.query('SELECT 1')));
    assert.deepEqual(enviados, ['BEGIN', 'SELECT 1', 'COMMIT']);
});
