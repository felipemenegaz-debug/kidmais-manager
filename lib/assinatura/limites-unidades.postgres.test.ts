import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { conectarDescartavel, encerrarDescartavel } from '../comercial/postgres-descartavel.ts';
import { carregarModulo } from '../acessos/teste-carregador.ts';
import { cod, empresa, executor, SENHA_FALSA } from '../marketing/harness-postgres.ts';

/**
 * U1 (138) no PostgreSQL DESCARTÁVEL (modelo 131 + a 138 aplicada pela própria suíte). Plano técnico simplificado §6 e §10:
 * pré/migration/pós e reaplicação recusada; postcheck recusa gatilho desligado, WHEN, UPDATE OF, função trocada, corpo
 * alterado e outro dono; down (confirmação, trava ocupada sem esperar, tentativa ativa, forma divergente, só a função com md5
 * igual e diferente, nada presente, ciclo aplicar → down → reaplicar, recusa com linha); gatilhos (revisão +1, nasce em 1,
 * DELETE/TRUNCATE, empresa imutável, CHECKs); painel com banco real (ficha nos três casos, conceder/revogar, revisão,
 * auditoria); concorrência com duas conexões (releitura depois da trava); papel sem SELECT na tabela (Meu plano igual,
 * ficha com aviso e o resto, ação 409) com erro SQL real dentro do savepoint e a transação seguindo utilizável.
 */
const req = createRequire(import.meta.url);
const ler = (f: string) => readFileSync(f, 'utf8');
const PRE = ler('database/checks/20261130_138_precheck.sql');
const MIG = ler('database/migrations/20261130_138_unidades_liberacao.sql');
const POS = ler('database/checks/20261130_138_postcheck.sql');
const DOWN = ler('database/rollback/20261130_138_unidades_liberacao_down.sql');
const LIGADA = { UNIDADES_MULTIPLAS: 'true' };
const PAPEL_SEM_SELECT = 'kidmais_138_sem_select';

type Mod = Record<string, (...a: never[]) => Promise<never>>;
function servicos(c: Client, aoComitar?: () => Promise<void>) {
    const cache = new Map<string, Record<string, unknown>>();
    const withTransaction = async <T>(work: (tx: unknown) => Promise<T>): Promise<T> => {
        await c.query('BEGIN');
        try { const r = await work(executor(c)); if (aoComitar) await aoComitar(); await c.query('COMMIT'); return r; }
        catch (e) { await c.query('ROLLBACK'); throw e; }
    };
    const carregar = (f: string) => carregarModulo(f, { 'db/postgres': { db: () => executor(c), withTransaction } }, cache) as unknown as Mod;
    const registrarAuditoria = (carregar('lib/clientes/repositories/auditoria.repository.ts') as unknown as { registrarAuditoria: unknown }).registrarAuditoria;
    return { withTransaction, deps: { withTransaction, registrarAuditoria }, empresas: carregar('lib/desenvolvedor/empresas.ts'), consulta: carregar('lib/assinatura/consulta.ts'), unidades: carregar('lib/assinatura/limites-unidades.ts') };
}
const sessaoDe = (usuarioId: string) => ({ id: 's', usuario_id: usuarioId, papel: 'ADMINISTRATIVO', autenticado_em: new Date().toISOString(), consultado_em: new Date().toISOString() });
const ctx = { requestId: randomUUID(), ip: null, userAgent: 'teste-138' };
async function codigo(p: Promise<unknown>) {
    try { await p; return 'OK'; }
    catch (e) { return (e as { code?: string }).code ?? (e as Error).message; }
}
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Desliga UM gatilho interno de uma FK da 138 (achado pelo tgconstraint e pela função RI), na origem ou na tabela alvo. */
const desligaInterno = (fk: string, funcao: string) => `DO $x$ DECLARE r record; BEGIN
    SELECT t.tgname, t.tgrelid::regclass AS tab INTO STRICT r FROM pg_trigger t JOIN pg_constraint k ON k.oid = t.tgconstraint JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE t.tgisinternal AND k.conrelid = 'public.empresa_unidades_liberacao'::regclass AND k.conname = '${fk}' AND p.proname = '${funcao}';
    EXECUTE format('ALTER TABLE %s DISABLE TRIGGER %I', r.tab, r.tgname); END $x$`;
const DESLIGA_FK: Array<[string, string]> = [
    ['FK empresa: gatilho interno de INSERT desligado (origem)', desligaInterno('kidmais_138_empresa_fk', 'RI_FKey_check_ins')],
    ['FK autor: gatilho interno de INSERT desligado (origem)', desligaInterno('kidmais_138_ator_fk', 'RI_FKey_check_ins')],
    ['FK empresa: gatilho interno de DELETE desligado (alvo empresas)', desligaInterno('kidmais_138_empresa_fk', 'RI_FKey_restrict_del')],
    ['FK autor: gatilho interno de UPDATE desligado (alvo usuarios_administrativos)', desligaInterno('kidmais_138_ator_fk', 'RI_FKey_restrict_upd')],
];
/** Papéis que esta suíte cria (o PAPEL é do cluster, não do banco): uma execução interrompida não pode derrubar a seguinte. */
const PAPEIS_DA_SUITE = ['kidmais_138_reg', 'kidmais_138_rls', 'kidmais_138_dono', PAPEL_SEM_SELECT];
const limparPapeis = async (c: Client) => {
    for (const papel of PAPEIS_DA_SUITE) {
        if ((await c.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [papel])).rowCount) await c.query(`DROP OWNED BY ${papel}`);
        await c.query(`DROP ROLE IF EXISTS ${papel}`);
    }
};

test('138: aplicar, postcheck, down, gatilhos, painel, concorrência e papel sem SELECT', { timeout: 300_000 }, async (t) => {
    if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== 'kidmais_pacotes_v1_descartavel') { t.skip('opt-in ausente: harness PostgreSQL não executado'); return; }
    const c = await conectarDescartavel();
    const c2 = await conectarDescartavel({ travar: false });
    const falha = async (cl: Client, sql: string, padrao: RegExp, rotulo: string, v: unknown[] = []) => {
        // ROLLBACK mesmo quando a asserção falha: senão o RESET seguinte cai em 25P02 e esconde a mensagem real.
        try { await assert.rejects(cl.query(sql, v), (e: { message?: string }) => padrao.test(String(e.message)), rotulo); }
        finally { await cl.query('ROLLBACK').catch(() => undefined); }
    };
    const existe = async () => (await c.query("SELECT to_regclass('public.empresa_unidades_liberacao') IS NOT NULL AS t, to_regprocedure('public.kidmais_138_guarda()') IS NOT NULL AS f")).rows[0] as { t: boolean; f: boolean };
    const down = async () => { await c.query("SET kidmais.rollback_138 = 'descartar-liberacoes'"); try { await c.query(DOWN); } finally { await c.query('RESET kidmais.rollback_138'); } };
    const downFalha = async (padrao: RegExp, rotulo: string) => {
        await c.query("SET kidmais.rollback_138 = 'descartar-liberacoes'");
        try { await falha(c, DOWN, padrao, rotulo); } finally { await c.query('RESET kidmais.rollback_138'); }
    };
    try {
        await limparPapeis(c);
        // Fixtures sintéticas: desenvolvedor, empresa sem assinatura (2 unidades), isenta, teste vigente e teste vencido.
        const usuario = async (nome: string) => (await c.query(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, $2, $3, 'ADMINISTRATIVO', true) RETURNING id::text`,
            [`${cod(nome)}@example.test`, `Pessoa ${nome}`, SENHA_FALSA])).rows[0].id as string;
        const dev = await usuario('dev138');
        const devEmail = (await c.query('SELECT email FROM usuarios_administrativos WHERE id = $1', [dev])).rows[0].email as string;
        await (req('../../scripts/admin-provision.cjs') as { alterarDesenvolvedor: (c: Client, i: Record<string, string>) => Promise<unknown> })
            .alterarDesenvolvedor(c, { operacao: 'conceder', email: devEmail, operador: 'Teste 138', motivo: 'Desenvolvedor sintético da 138' });
        const SEM = await empresa(c, 'Sintético 138 sem assinatura');
        for (const n of [1, 2]) await c.query(`INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, $3, 'SUSPENSO')`, [SEM, cod(`u${n}-`), `Unidade ${n}`]);
        const ISENTA = await empresa(c, 'Sintético 138 isenta');
        await c.query(`INSERT INTO assinatura_isencoes (empresa_id, documento_verificado, motivo, concedida_por) VALUES ($1, '11222333000181', 'Isenção sintética 138', $2)`, [ISENTA, dev]);
        const TESTE = await empresa(c, 'Sintético 138 teste');
        await c.query(`INSERT INTO empresa_assinaturas (empresa_id, situacao, teste_inicio, teste_fim) VALUES ($1, 'TESTE', clock_timestamp() - interval '2 days', clock_timestamp() + interval '10 days')`, [TESTE]);
        const VENCIDO = await empresa(c, 'Sintético 138 vencido');
        await c.query(`INSERT INTO empresa_assinaturas (empresa_id, situacao, teste_inicio, teste_fim) VALUES ($1, 'TESTE', clock_timestamp() - interval '40 days', clock_timestamp() - interval '10 days')`, [VENCIDO]);

        const s = servicos(c);
        const sessao = sessaoDe(dev);
        const ficha = (id: string, env: Record<string, string> = LIGADA) => s.empresas.obterEmpresa(sessao as never, id as never, s.deps as never, env as never) as Promise<Record<string, unknown>>;
        const alterar = (id: string, dados: unknown, sv = s) => sv.empresas.alterarUnidadesEmpresa(sessao as never, id as never, dados as never, ctx as never, sv.deps as never, LIGADA as never) as Promise<Record<string, unknown>>;
        const meuPlano = (id: string, env: Record<string, string> = LIGADA) => s.withTransaction((tx) => s.consulta.consultarAssinatura(tx as never, { empresaComprovada: id, papelAtual: 'REPRESENTANTE_AUTORIZADO' } as never, env as never)) as Promise<Record<string, unknown>>;

        // Antes da 138: ficha e Meu plano sem a chave; ação 409 sem esperar trava.
        assert.equal(Object.hasOwn(await ficha(SEM), 'unidades'), false, 'sem a 138: campo omitido');
        assert.equal(Object.hasOwn(await meuPlano(SEM), 'unidades'), true);
        assert.equal((await meuPlano(SEM)).unidades, null, 'sem a 138: null (tela igual)');
        assert.equal(await codigo(alterar(ISENTA, { operacao: 'conceder', revisao: 0, unidades: 2, motivo: 'Antes da 138' })), 'UNIDADES_NAO_DISPONIVEIS');

        // Aplicar.
        await c.query(PRE);
        await c.query(MIG);
        await c.query(POS);
        await falha(c, PRE, /138/, 'precheck recusa a reaplicação');
        await falha(c, MIG, /138: já existe/, 'migration recusa a reaplicação');
        await c.query(POS);

        // (e) postcheck recusa cada desvio (em transação desfeita).
        const desvios: Array<[string, string]> = [
            ['gatilho desligado', 'ALTER TABLE empresa_unidades_liberacao DISABLE TRIGGER kidmais_138_guarda_linha'],
            ['gatilho só em réplica', 'ALTER TABLE empresa_unidades_liberacao ENABLE REPLICA TRIGGER kidmais_138_guarda_truncate'],
            ['WHEN', 'DROP TRIGGER kidmais_138_guarda_linha ON empresa_unidades_liberacao; CREATE TRIGGER kidmais_138_guarda_linha BEFORE INSERT OR UPDATE OR DELETE ON empresa_unidades_liberacao FOR EACH ROW WHEN (pg_trigger_depth() < 100) EXECUTE FUNCTION kidmais_138_guarda()'],
            ['UPDATE OF', 'DROP TRIGGER kidmais_138_guarda_linha ON empresa_unidades_liberacao; CREATE TRIGGER kidmais_138_guarda_linha BEFORE INSERT OR UPDATE OF revisao OR DELETE ON empresa_unidades_liberacao FOR EACH ROW EXECUTE FUNCTION kidmais_138_guarda()'],
            ['função trocada', "CREATE FUNCTION kidmais_138_outra() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$; DROP TRIGGER kidmais_138_guarda_linha ON empresa_unidades_liberacao; CREATE TRIGGER kidmais_138_guarda_linha BEFORE INSERT OR UPDATE OR DELETE ON empresa_unidades_liberacao FOR EACH ROW EXECUTE FUNCTION kidmais_138_outra()"],
            ['corpo alterado', "CREATE OR REPLACE FUNCTION kidmais_138_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$ BEGIN RETURN NEW; END $$"],
            ['argumento', 'DROP TRIGGER kidmais_138_guarda_truncate ON empresa_unidades_liberacao; CREATE TRIGGER kidmais_138_guarda_truncate BEFORE TRUNCATE ON empresa_unidades_liberacao FOR EACH STATEMENT EXECUTE FUNCTION kidmais_138_guarda(\'x\')'],
            ['outro dono', `CREATE ROLE kidmais_138_dono NOLOGIN; ALTER TABLE empresa_unidades_liberacao OWNER TO kidmais_138_dono`],
            ['índice extra', 'CREATE INDEX kidmais_138_extra ON empresa_unidades_liberacao (revisao)'],
            ['restrição NOT VALID', "ALTER TABLE empresa_unidades_liberacao ADD CONSTRAINT kidmais_138_x CHECK (revisao < 100) NOT VALID"],
            ['RLS ligada', 'ALTER TABLE empresa_unidades_liberacao ENABLE ROW LEVEL SECURITY'],
            ['RLS forçada', 'ALTER TABLE empresa_unidades_liberacao FORCE ROW LEVEL SECURITY'],
            ['política', 'CREATE POLICY kidmais_138_p ON empresa_unidades_liberacao USING (true)'],
            ['PK em outra coluna', 'ALTER TABLE empresa_unidades_liberacao DROP CONSTRAINT kidmais_138_pk; ALTER TABLE empresa_unidades_liberacao ADD CONSTRAINT kidmais_138_pk PRIMARY KEY (revisao)'],
            ['UNLOGGED', 'ALTER TABLE empresa_unidades_liberacao SET UNLOGGED'],
        ];
        for (const [rotulo, sql] of [...desvios, ...DESLIGA_FK]) {
            await c.query('BEGIN');
            await c.query(sql);
            if (rotulo.startsWith('FK')) {
                // A FK continua declarada e VALIDADA; só o gatilho interno que a aplica está desligado.
                assert.equal((await c.query(`SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid = 'public.empresa_unidades_liberacao'::regclass AND contype = 'f' AND convalidated`)).rows[0].n, 2, `${rotulo}: FKs validadas`);
                assert.equal((await c.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgisinternal AND tgenabled = 'D' AND tgconstraint IN (SELECT oid FROM pg_constraint WHERE conrelid = 'public.empresa_unidades_liberacao'::regclass AND contype = 'f')`)).rows[0].n, 1, `${rotulo}: um gatilho interno desligado`);
            }
            await falha(c, POS, /138: forma divergente/, `postcheck: ${rotulo}`);
        }
        await c.query(POS);

        // (g) down: confirmação, trava ocupada (sem esperar), tentativa ativa, forma divergente.
        await falha(c, DOWN, /confirme com SET kidmais\.rollback_138/, 'down sem confirmação');
        for (const ambiente of ['production', 'staging']) {
            await c2.query('BEGIN');
            await c2.query("SELECT pg_advisory_xact_lock(hashtext('kidmais-migration'), hashtext($1))", [`${ambiente}:138`]);
            const t0 = Date.now();
            await downFalha(/trava do registro da 138 está ocupada/, `down com a trava ${ambiente}:138 ocupada`);
            assert.ok(Date.now() - t0 < 3000, 'recusa sem esperar a trava');
            await c2.query('ROLLBACK');
        }
        await c.query('BEGIN');
        await c.query(`INSERT INTO operacao_migration_tentativas (ambiente, migration, tentativa, backup, situacao) VALUES ('staging', '138', gen_random_uuid(), 'backup-sintetico-138', 'INICIADA')`);
        await downFalha(/tentativa ativa no registro/, 'down com tentativa ativa');
        await c.query('BEGIN');
        await c.query('ALTER TABLE empresa_unidades_liberacao ADD COLUMN extra integer');
        await downFalha(/REVISAR — forma divergente/, 'down com coluna extra');
        await c.query('BEGIN');
        await c.query('ALTER TABLE empresa_unidades_liberacao DISABLE TRIGGER kidmais_138_guarda_linha');
        await c.query('DROP TRIGGER kidmais_138_guarda_linha ON empresa_unidades_liberacao');
        await downFalha(/REVISAR — empresa_unidades_liberacao existe mas não é a tabela da 138/, 'down sem o gatilho da 138');
        // Depois do LOCK, a MESMA forma do postcheck: gatilho só desligado, PK em outra coluna, RLS numa tabela vazia.
        for (const [rotulo, sql] of [
            ['gatilho só desligado', 'ALTER TABLE empresa_unidades_liberacao DISABLE TRIGGER kidmais_138_guarda_linha'],
            ['PK em outra coluna', 'ALTER TABLE empresa_unidades_liberacao DROP CONSTRAINT kidmais_138_pk; ALTER TABLE empresa_unidades_liberacao ADD CONSTRAINT kidmais_138_pk PRIMARY KEY (revisao)'],
            ['RLS ligada com tabela vazia', 'ALTER TABLE empresa_unidades_liberacao ENABLE ROW LEVEL SECURITY'],
            ['RLS só forçada (sem ligar)', 'ALTER TABLE empresa_unidades_liberacao FORCE ROW LEVEL SECURITY'],
            ['política sem RLS', 'CREATE POLICY kidmais_138_p ON empresa_unidades_liberacao USING (true)'],
            ['padrão de coluna trocado', "ALTER TABLE empresa_unidades_liberacao ALTER COLUMN atualizado_em SET DEFAULT now()"],
            ['UNLOGGED com tabela vazia', 'ALTER TABLE empresa_unidades_liberacao SET UNLOGGED'],
            ...DESLIGA_FK,
        ]) {
            await c.query('BEGIN');
            await c.query(sql);
            await downFalha(/REVISAR — forma divergente/, `down: ${rotulo}`);
        }
        // [P1] dono SEM BYPASSRLS, RLS ligada e forçada, sem política, uma linha gravada: para esse papel a tabela "parece"
        // vazia (0 linhas), e mesmo assim o down recusa (forma divergente) e nada some.
        await c.query('BEGIN');
        await c.query('INSERT INTO empresa_unidades_liberacao (empresa_id, pode_criar, unidades_autorizadas, revisao, atualizado_por, motivo) VALUES ($1, true, 2, 1, $2, $3)', [VENCIDO, dev, 'Linha escondida pela RLS']);
        await c.query(`CREATE ROLE kidmais_138_rls NOLOGIN NOSUPERUSER NOBYPASSRLS;
            GRANT USAGE ON SCHEMA public TO kidmais_138_rls; GRANT SELECT ON operacao_migration_tentativas TO kidmais_138_rls;
            ALTER TABLE empresa_unidades_liberacao OWNER TO kidmais_138_rls; ALTER FUNCTION kidmais_138_guarda() OWNER TO kidmais_138_rls;
            ALTER TABLE empresa_unidades_liberacao ENABLE ROW LEVEL SECURITY; ALTER TABLE empresa_unidades_liberacao FORCE ROW LEVEL SECURITY;
            SET LOCAL ROLE kidmais_138_rls`);
        assert.equal((await c.query('SELECT count(*)::int AS n FROM empresa_unidades_liberacao')).rows[0].n, 0, 'a RLS esconde a linha do dono sem BYPASSRLS');
        await downFalha(/REVISAR — forma divergente/, 'down com RLS forçada escondendo uma linha');
        assert.deepEqual(await existe(), { t: true, f: true }, 'recusas não mexem');
        assert.equal((await c.query("SELECT count(*)::int AS n FROM pg_roles WHERE rolname = 'kidmais_138_rls'")).rows[0].n, 0, 'papel desfeito com o ROLLBACK');
        // [r2 P2] executor sujeito a RLS NO REGISTRO: tentativa ativa da 138 escondida dele por uma política, tabela de
        // liberações vazia. Com row_security = off desde o início da transação, a leitura do registro FALHA (em vez de
        // devolver 0 linhas) e o down aborta: tabela e função permanecem.
        await c.query('BEGIN');
        await c.query(`INSERT INTO operacao_migration_tentativas (ambiente, migration, tentativa, backup, situacao) VALUES ('staging', '138', gen_random_uuid(), 'backup-sintetico-138', 'INICIADA')`);
        await c.query(`CREATE ROLE kidmais_138_reg NOLOGIN NOSUPERUSER NOBYPASSRLS;
            GRANT USAGE ON SCHEMA public TO kidmais_138_reg; GRANT SELECT ON operacao_migration_tentativas TO kidmais_138_reg;
            ALTER TABLE operacao_migration_tentativas ENABLE ROW LEVEL SECURITY;
            CREATE POLICY kidmais_138_esconde ON operacao_migration_tentativas TO kidmais_138_reg USING (migration <> '138');
            ALTER TABLE empresa_unidades_liberacao OWNER TO kidmais_138_reg; ALTER FUNCTION kidmais_138_guarda() OWNER TO kidmais_138_reg;
            SET LOCAL ROLE kidmais_138_reg`);
        assert.equal((await c.query("SELECT count(*)::int AS n FROM operacao_migration_tentativas WHERE migration = '138' AND arquivada_em IS NULL")).rows[0].n, 0, 'a política esconde a tentativa ativa do executor');
        assert.equal((await c.query('SELECT count(*)::int AS n FROM empresa_unidades_liberacao')).rows[0].n, 0, 'tabela de liberações vazia');
        await downFalha(/row-level security/, 'down com a tentativa ativa escondida pela RLS do registro');
        assert.deepEqual(await existe(), { t: true, f: true }, 'objetos permanecem');
        assert.equal((await c.query("SELECT count(*)::int AS n FROM pg_roles WHERE rolname = 'kidmais_138_reg'")).rows[0].n, 0, 'papel desfeito com o ROLLBACK');
        assert.equal((await c.query("SELECT relrowsecurity FROM pg_class WHERE oid = 'public.operacao_migration_tentativas'::regclass")).rows[0].relrowsecurity, false);
        // Identidade depois do LOCK: outra sessão segura a tabela, o down espera no LOCK (observado em pg_blocking_pids) e,
        // enquanto espera, a tabela ou a função trocam de OID com o mesmo nome; o down recusa pela identidade.
        const pidC = (await c.query('SELECT pg_backend_pid() AS p')).rows[0].p as number;
        const esperarBloqueio = async (consulta: Client, vitima: number, bloqueador: number, rotulo: string) => {
            const limite = Date.now() + 15_000;
            for (;;) {
                const r = (await consulta.query(`SELECT $2::int = ANY(pg_blocking_pids($1::int)) AS b,
                    (SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1::int) AS w`, [vitima, bloqueador])).rows[0];
                if (r.b === true && r.w === 'Lock') return;
                if (Date.now() > limite) throw new Error(`${rotulo}: a sessão ${vitima} não ficou bloqueada por ${bloqueador} no prazo`);
                await espera(25);
            }
        };
        const pidC2 = (await c2.query('SELECT pg_backend_pid() AS p')).rows[0].p as number;
        for (const [rotulo, troca, desfaz] of [
            ['tabela', 'ALTER TABLE empresa_unidades_liberacao RENAME TO empresa_unidades_liberacao_velha; CREATE TABLE empresa_unidades_liberacao (x integer)',
                'DROP TABLE empresa_unidades_liberacao; ALTER TABLE empresa_unidades_liberacao_velha RENAME TO empresa_unidades_liberacao'],
            ['função', 'ALTER FUNCTION kidmais_138_guarda() RENAME TO kidmais_138_guarda_velha; CREATE FUNCTION kidmais_138_guarda() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$',
                'DROP FUNCTION kidmais_138_guarda(); ALTER FUNCTION kidmais_138_guarda_velha() RENAME TO kidmais_138_guarda'],
        ]) {
            await c2.query('BEGIN');
            await c2.query('LOCK TABLE empresa_unidades_liberacao IN ACCESS EXCLUSIVE MODE');
            const recusa = downFalha(/REVISAR — empresa_unidades_liberacao ou kidmais_138_guarda\(\) mudou de identidade/, `down com ${rotulo} trocada durante a espera`);
            await esperarBloqueio(c2, pidC, pidC2, `down esperando o LOCK (${rotulo})`);
            await c2.query(troca);
            await c2.query('COMMIT');
            await recusa;
            await c.query(desfaz);
            await c.query(POS);
        }

        // Ciclo: down com tabela vazia → só a função (md5 igual: some; md5 diferente: REVISAR) → nada presente → reaplicar.
        await down();
        assert.deepEqual(await existe(), { t: false, f: false }, 'down remove tabela e função');
        await c.query(MIG);
        await c.query('DROP TABLE empresa_unidades_liberacao');
        assert.deepEqual(await existe(), { t: false, f: true });
        await down();
        assert.deepEqual(await existe(), { t: false, f: false }, 'só a função com o corpo revisado: removida');
        await c.query("CREATE FUNCTION kidmais_138_guarda() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$");
        await downFalha(/REVISAR — kidmais_138_guarda\(\) existe sem a tabela e com corpo diferente/, 'só a função com corpo diferente');
        assert.deepEqual(await existe(), { t: false, f: true });
        await c.query('DROP FUNCTION kidmais_138_guarda()');
        await down();
        assert.deepEqual(await existe(), { t: false, f: false }, 'nada presente: nada muda');
        await c.query(PRE);
        await c.query(MIG);
        await c.query(POS);

        // (a) gatilhos e CHECKs.
        const ins = (empresaId: string, revisao: number, motivo = 'Motivo sintético', unidades = 2) =>
            c.query('INSERT INTO empresa_unidades_liberacao (empresa_id, pode_criar, unidades_autorizadas, revisao, atualizado_por, motivo) VALUES ($1, true, $4, $2, $3, $5)', [empresaId, revisao, dev, unidades, motivo]);
        await assert.rejects(ins(VENCIDO, 2), /nasce na revisão 1/);
        await assert.rejects(ins(VENCIDO, 0), /nasce na revisão 1|kidmais_138_revisao_ck/);
        await assert.rejects(ins(VENCIDO, 1, '   abc   '), /kidmais_138_motivo_ck/);
        // As mesmas bordas do trim() do JavaScript (tab, quebra, NBSP, U+3000...), não só o espaço do btrim.
        const TAB = String.fromCharCode(9), NL = String.fromCharCode(10), NBSP = String.fromCharCode(0xa0), IDEO = String.fromCodePoint(0x3000), BOM = String.fromCharCode(0xfeff);
        for (const m of [TAB + TAB + 'a' + TAB + TAB, IDEO + IDEO + 'abc' + NBSP + NL, BOM + 'ab' + String.fromCodePoint(0x2028) + TAB])
            await assert.rejects(ins(VENCIDO, 1, m), /kidmais_138_motivo_ck/, JSON.stringify(m));
        for (const m of [IDEO + 'abcde' + TAB, TAB + 'a' + TAB + TAB + TAB + 'b' + NBSP, String.fromCodePoint(0x200b) + 'abcd']) {
            await c.query('BEGIN');
            await ins(SEM, 1, m);
            await c.query('ROLLBACK');
        }
        await assert.rejects(ins(VENCIDO, 1, TAB + 'x'.repeat(251) + IDEO), /kidmais_138_motivo_ck/);
        await assert.rejects(ins(VENCIDO, 1, 'x'.repeat(251)), /kidmais_138_motivo_ck/);
        await assert.rejects(ins(VENCIDO, 1, '🎉'.repeat(251)), /kidmais_138_motivo_ck/, '251 pontos fora do plano básico');
        await assert.rejects(ins(VENCIDO, 1, 'Motivo ok', 0), /kidmais_138_unidades_ck/);
        await assert.rejects(c.query('INSERT INTO empresa_unidades_liberacao (empresa_id, pode_criar, unidades_autorizadas, revisao, atualizado_por, motivo) VALUES (gen_random_uuid(), true, 2, 1, $1, $2)', [dev, 'Empresa inexistente']), /kidmais_138_empresa_fk/);
        await ins(VENCIDO, 1, '  ' + '🎉'.repeat(250) + '  ');
        for (const [sql, padrao] of [
            ['UPDATE empresa_unidades_liberacao SET revisao = revisao + 2 WHERE empresa_id = $1', /revisão deve avançar 1/],
            ['UPDATE empresa_unidades_liberacao SET pode_criar = false WHERE empresa_id = $1', /revisão deve avançar 1/],
            ['UPDATE empresa_unidades_liberacao SET revisao = revisao - 1 WHERE empresa_id = $1', /revisão deve avançar 1|kidmais_138_revisao_ck/],
            ['UPDATE empresa_unidades_liberacao SET empresa_id = (SELECT id FROM empresas WHERE id <> $1 LIMIT 1), revisao = revisao + 1 WHERE empresa_id = $1', /revisão deve avançar 1/],
            ['DELETE FROM empresa_unidades_liberacao WHERE empresa_id = $1', /liberação não se apaga/],
        ] as Array<[string, RegExp]>)
            await assert.rejects(c.query(sql, [VENCIDO]), padrao, sql);
        await assert.rejects(c.query('TRUNCATE empresa_unidades_liberacao'), /liberação não se apaga/);
        await c.query('UPDATE empresa_unidades_liberacao SET revisao = revisao + 1, pode_criar = false WHERE empresa_id = $1', [VENCIDO]);
        assert.equal((await c.query('SELECT revisao FROM empresa_unidades_liberacao WHERE empresa_id = $1', [VENCIDO])).rows[0].revisao, 2);

        // Ficha nos três casos (§10.1): chave desligada = omitido; sem linha = uso real e sem liberação; com linha.
        assert.equal(Object.hasOwn(await ficha(SEM, {}), 'unidades'), false, 'chave desligada');
        const semLinha = (await ficha(SEM)).unidades as Record<string, unknown>;
        assert.equal(semLinha.estado, 'SEM_ASSINATURA');
        assert.equal(semLinha.uso, 2, 'uso real: duas unidades não desativadas');
        assert.equal(semLinha.liberacao, null);
        assert.equal(semLinha.acimaDoPlano, true, 'sem assinatura com 2 unidades: acima do limite 1');
        assert.equal((await meuPlano(SEM)).unidades, null, 'Meu plano sem linha: null');
        const vencida = (await ficha(VENCIDO)).unidades as Record<string, unknown>;
        assert.equal(vencida.estado, 'TESTE_VENCIDO');
        assert.deepEqual((vencida.liberacao as Record<string, unknown>).podeCriar, false);
        assert.equal((await ficha(TESTE)).unidades && ((await ficha(TESTE)).unidades as Record<string, unknown>).estado, 'TESTE_VIGENTE');
        assert.equal(((await ficha(ISENTA)).unidades as Record<string, unknown>).estado, 'ISENTA');

        // Painel com banco real: conceder (isenta), revisão, revogar, recusa da situação, auditoria.
        assert.equal(await codigo(alterar(SEM, { operacao: 'conceder', revisao: 0, unidades: 2, motivo: 'Sem assinatura' })), 'UNIDADES_SITUACAO_NAO_PERMITE');
        assert.equal(await codigo(alterar(VENCIDO, { operacao: 'conceder', revisao: 2, unidades: 2, motivo: 'Teste vencido' })), 'UNIDADES_SITUACAO_NAO_PERMITE');
        assert.deepEqual(await alterar(ISENTA, { operacao: 'conceder', revisao: 0, unidades: 3, motivo: '  Isenta com três casas  ' }), { podeCriar: true, unidades: 3, revisao: 1 });
        assert.equal(await codigo(alterar(ISENTA, { operacao: 'conceder', revisao: 0, unidades: 3, motivo: 'POST repetido' })), 'UNIDADES_REVISAO_ALTERADA');
        assert.deepEqual(await alterar(ISENTA, { operacao: 'revogar', revisao: 1, motivo: 'Fechou uma casa' }), { podeCriar: false, unidades: 3, revisao: 2 });
        assert.equal(await codigo(alterar(ISENTA, { operacao: 'revogar', revisao: 2, motivo: 'De novo' })), 'UNIDADES_SEM_LIBERACAO');
        assert.deepEqual(await alterar(TESTE, { operacao: 'conceder', revisao: 0, unidades: 2, motivo: 'Teste vigente' }), { podeCriar: true, unidades: 2, revisao: 1 });
        const gravada = (await c.query('SELECT motivo, atualizado_por::text AS por FROM empresa_unidades_liberacao WHERE empresa_id = $1', [ISENTA])).rows[0];
        assert.deepEqual(gravada, { motivo: 'Fechou uma casa', por: dev });
        const aud = (await c.query(`SELECT acao, dados_antes, dados_depois, justificativa FROM auditoria WHERE entidade_id::text = $1 AND acao LIKE 'EMPRESA_UNIDADES_%' ORDER BY criado_em`, [ISENTA])).rows;
        assert.deepEqual(aud.map((a) => a.acao), ['EMPRESA_UNIDADES_LIBERADAS', 'EMPRESA_UNIDADES_REVOGADAS']);
        assert.equal(aud[0].justificativa, 'Isenta com três casas', 'motivo normalizado na auditoria');
        assert.equal(aud[0].dados_antes?.revisao ?? null, null, 'primeira liberação sem estado anterior');
        assert.deepEqual([aud[1].dados_antes.podeCriar, aud[1].dados_antes.unidades, aud[1].dados_antes.revisao], [true, 3, 1]);
        assert.deepEqual([aud[1].dados_depois.podeCriar, aud[1].dados_depois.unidades, aud[1].dados_depois.revisao], [false, 3, 2]);
        assert.deepEqual((await meuPlano(TESTE)).unidades, { uso: 1, autorizadas: 2, podeCriar: true, permiteCriar: true }, 'Meu plano com linha');
        const fichaTeste = (await ficha(TESTE)).unidades as Record<string, unknown>;
        assert.equal(fichaTeste.permiteCriar, true);
        assert.equal(fichaTeste.acimaDoPlano, false);

        // (b) concorrência: a 1ª transação concede e segura o COMMIT; a 2ª (mesma revisão) espera a trava da empresa e,
        // depois dela, relê a revisão nova → 409. A sondagem da 2ª aconteceu antes da trava (viu revisão 0/sem linha).
        let liberar!: () => void;
        const segurar = new Promise<void>((r) => { liberar = r; });
        let travou!: () => void;
        const comTrava = new Promise<void>((r) => { travou = r; });
        const s1 = servicos(c, async () => { travou(); await segurar; });
        const s2 = servicos(c2);
        const EMP = await empresa(c, 'Sintético 138 concorrência');
        await c.query(`INSERT INTO assinatura_isencoes (empresa_id, documento_verificado, motivo, concedida_por) VALUES ($1, '45723174000110', 'Isenção sintética concorrência', $2)`, [EMP, dev]);
        const primeira = alterar(EMP, { operacao: 'conceder', revisao: 0, unidades: 2, motivo: 'Aba um' }, s1);
        await comTrava;
        const segunda = codigo(alterar(EMP, { operacao: 'conceder', revisao: 0, unidades: 5, motivo: 'Aba dois' }, s2));
        // Sincronização observável (sem espera fixa): a 2ª sessão aparece em pg_stat_activity esperando trava (Lock) e com a
        // 1ª em pg_blocking_pids, dentro de um prazo máximo; a consulta vai pela 1ª conexão, parada antes do COMMIT.
        await esperarBloqueio(c, pidC2, pidC, 'a segunda aba esperando a trava da primeira');
        liberar();
        assert.deepEqual(await primeira, { podeCriar: true, unidades: 2, revisao: 1 });
        assert.equal(await segunda, 'UNIDADES_REVISAO_ALTERADA', 'a segunda aba relê a revisão depois da trava');
        assert.equal((await c.query('SELECT unidades_autorizadas FROM empresa_unidades_liberacao WHERE empresa_id = $1', [EMP])).rows[0].unidades_autorizadas, 2);

        // (c)/(d) papel sem SELECT na 138: erro SQL real (42501) dentro do savepoint; a transação segue.
        await c.query(`DROP ROLE IF EXISTS ${PAPEL_SEM_SELECT}`);
        await c.query(`CREATE ROLE ${PAPEL_SEM_SELECT} NOLOGIN NOSUPERUSER`);
        await c.query(`GRANT USAGE ON SCHEMA public TO ${PAPEL_SEM_SELECT}; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${PAPEL_SEM_SELECT};
            GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${PAPEL_SEM_SELECT}; REVOKE ALL ON empresa_unidades_liberacao FROM ${PAPEL_SEM_SELECT}`);
        try {
            const comPapel = async <T>(fn: () => Promise<T>) => { await c.query(`SET ROLE ${PAPEL_SEM_SELECT}`); try { return await fn(); } finally { await c.query('RESET ROLE'); } };
            const planoAntes = await meuPlano(TESTE);
            const planoSem = await comPapel(() => meuPlano(TESTE));
            assert.equal(planoSem.unidades, null, 'Meu plano: null, sem erro');
            assert.deepEqual({ ...planoSem, unidades: undefined, agora: undefined, acesso: undefined }, { ...planoAntes, unidades: undefined, agora: undefined, acesso: undefined }, 'resto de Meu plano igual');
            const fichaAntes = await ficha(TESTE);
            const fichaSem = await comPapel(() => ficha(TESTE));
            assert.deepEqual(fichaSem.unidades, { estado: 'INDISPONIVEL' }, 'ficha: aviso');
            assert.deepEqual(Object.keys(fichaSem).sort(), Object.keys(fichaAntes).sort(), 'ficha mantém o conteúdo');
            assert.deepEqual(fichaSem.empresa, fichaAntes.empresa);
            assert.equal(await comPapel(() => codigo(alterar(TESTE, { operacao: 'revogar', revisao: 1, motivo: 'Sem permissão' }))), 'UNIDADES_NAO_DISPONIVEIS', 'ação: 409');
            // (d) dentro de uma transação aberta: INDISPONIVEL e a transação continua utilizável.
            await c.query('BEGIN');
            await c.query(`SET LOCAL ROLE ${PAPEL_SEM_SELECT}`);
            const r = await s.unidades.resolverUnidades(executor(c) as never, TESTE as never);
            assert.deepEqual(r, { estado: 'INDISPONIVEL' });
            assert.equal((await c.query('SELECT 1 AS ok')).rows[0].ok, 1, 'a transação segue utilizável depois do ROLLBACK TO');
            await c.query('ROLLBACK');
        }
        finally {
            await c.query('RESET ROLE').catch(() => undefined);
            await c.query(`DROP OWNED BY ${PAPEL_SEM_SELECT}`).catch(() => undefined);
            await c.query(`DROP ROLE IF EXISTS ${PAPEL_SEM_SELECT}`).catch(() => undefined);
        }

        // Down com linhas: recusado; nada some.
        await downFalha(/há liberações gravadas/, 'down com linha');
        assert.deepEqual(await existe(), { t: true, f: true });
    }
    finally {
        await encerrarDescartavel(c2, false);
        await c.query('ROLLBACK').catch(() => undefined);
        await c.query('DROP ROLE IF EXISTS kidmais_138_dono').catch(() => undefined);
        await encerrarDescartavel(c);
    }
});
