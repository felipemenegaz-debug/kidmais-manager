import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { APARAR_MOTIVO, BORDA_MOTIVO, MOTIVO_MAX, MOTIVO_MAX_UTF16, MOTIVO_MIN, motivoValido, normalizarMotivo } from './unidades-motivo.ts';
import { sanitizarAuditoria } from '../desenvolvedor/auditoria.ts';

/**
 * U1 (138), invariantes estáticas: a tabela empresa_unidades_liberacao só é citada pelo resolvedor (leitura) e pelo painel
 * do desenvolvedor (única escrita), em lib/ e app/ (fora dos testes). Pagamento, ofertas, webhook, reconciliação, login,
 * site e WhatsApp nunca importam o módulo de unidades.
 */
function listar(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
        const p = path.join(dir, n);
        return statSync(p).isDirectory() ? listar(p) : /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p.replace(/\\/g, '/')] : [];
    });
}
const fontes = [...listar('lib'), ...listar('app')];

test('a tabela da 138 só aparece em limites-unidades.ts e empresas.ts (e na classificação da exportação e do mapa de dados)', () => {
    const citam = fontes.filter((f) => readFileSync(f, 'utf8').includes('empresa_unidades_liberacao')).sort();
    assert.deepEqual(citam, ['lib/assinatura/limites-unidades.ts', 'lib/desenvolvedor/empresas.ts', 'lib/exportacao/entidades.ts', 'lib/guarda/mapa-dados.ts']);
    // A exportação só a classifica como FORA_DO_ESCOPO: nenhuma consulta à tabela sai de lá.
    const exportacao = readFileSync('lib/exportacao/entidades.ts', 'utf8');
    assert.match(exportacao, /^\s+empresa_unidades_liberacao: '[^']+',$/m);
    assert.equal(exportacao.split('empresa_unidades_liberacao').length, 2);
    // 01/12/2026: o mapa dos dados pessoais (guarda) só classifica a coluna motivo; também não consulta a tabela.
    const mapa = readFileSync('lib/guarda/mapa-dados.ts', 'utf8');
    assert.match(mapa, /^\s+empresa_unidades_liberacao: \{ EMPRESA: "motivo" \},$/m);
    assert.equal(mapa.split('empresa_unidades_liberacao').length, 2);
});

test('só a ficha (empresas.ts) e Meu plano (consulta.ts) importam o módulo de unidades', () => {
    const importam = fontes.filter((f) => /from '[^']*limites-unidades(\.ts)?'/.test(readFileSync(f, 'utf8'))).sort();
    assert.deepEqual(importam, ['lib/assinatura/consulta.ts', 'lib/desenvolvedor/empresas.ts']);
});

test('motivo: a classe de bordas é exatamente o que o trim() do JavaScript remove (todo o plano básico)', () => {
    const borda = new RegExp(`^${BORDA_MOTIVO}$`);
    const diferentes: number[] = [];
    for (let cp = 0; cp <= 0xffff; cp++) {
        const ch = String.fromCharCode(cp);
        if (borda.test(ch) !== (ch.length === 1 && ch.trim() === '')) diferentes.push(cp);
    }
    assert.deepEqual(diferentes, []);
    // Fora do plano básico o trim() não remove nada, e a classe também não.
    for (const cp of [0x1f389, 0xe0020, 0x10ffff]) assert.equal(normalizarMotivo(String.fromCodePoint(cp)), String.fromCodePoint(cp).trim());
});

test('motivo: o CHECK da migration, o postcheck e o down usam o MESMO padrão do TypeScript', () => {
    const mig = readFileSync('database/migrations/20261130_138_unidades_liberacao.sql', 'utf8');
    assert.ok(mig.includes(`CHECK (char_length(regexp_replace(motivo, '${APARAR_MOTIVO}', '', 'g')) BETWEEN ${MOTIVO_MIN} AND ${MOTIVO_MAX})`));
    assert.doesNotMatch(mig, /btrim\s*\(/);
    const renderizado = `(char_length(regexp_replace(motivo, ''${APARAR_MOTIVO}''::text, ''''::text, ''g''::text))`;
    const def = `kidmais_138_motivo_ck:CHECK ((${renderizado} >= ${MOTIVO_MIN}) AND ${renderizado} <= ${MOTIVO_MAX}))),`;
    for (const f of ['database/checks/20261130_138_postcheck.sql', 'database/rollback/20261130_138_unidades_liberacao_down.sql']) {
        const sql = readFileSync(f, 'utf8');
        assert.ok(sql.includes(def), f);
        const linha = sql.split('\n').find((l) => l.includes('kidmais_138_motivo_ck:'))!;
        assert.ok(/^[\x20-\x7e]*$/.test(linha), `${f}: literal só ASCII (as bordas vão como \\uXXXX)`);
    }
});

test('down: depois do LOCK, a MESMA forma e o MESMO literal do postcheck (sem a parte de dono/privilégios)', () => {
    const pos = readFileSync('database/checks/20261130_138_postcheck.sql', 'utf8');
    const down = readFileSync('database/rollback/20261130_138_unidades_liberacao_down.sql', 'utf8');
    const literal = (sql: string) => /IS DISTINCT FROM '(r:p\|empresa_id[^\n]*)' THEN/.exec(sql)![1];
    assert.equal(literal(pos), `${literal(down)}|dono:true:true:true`);
    assert.ok(literal(down).endsWith('|false:false:0|0d7e806ade8b77caebd121f3d9ec9fbc'), 'RLS desligada, não forçada, sem política');
    // relpersistence na assinatura: tabela UNLOGGED ("r:u") diverge no postcheck e no down.
    assert.ok(literal(down).startsWith('r:p|empresa_id:uuid'), 'tabela comum e permanente');
    for (const sql of [pos, down]) assert.ok(sql.includes("SELECT (SELECT c.relkind::text || ':' || c.relpersistence::text FROM pg_class c"));
    const expressao = (sql: string, fim: string) => {
        const i = sql.indexOf('SELECT (SELECT c.relkind');
        return sql.slice(i, sql.indexOf(fim, i)).split('\n').map((l) => l.replace(/--.*$/, '').trim()).filter(Boolean).join(' ');
    };
    const daPos = expressao(pos, "|| '|dono:'")
        .split("'public.empresa_unidades_liberacao'::regclass").join('tabela')
        .split("'public.kidmais_138_guarda()'::regprocedure").join('funcao');
    assert.equal(`${expressao(down, 'INTO forma')} `.replace(/\s+$/, ''), daPos.replace(/\s+$/, ''));
    // Ordem: row_security = off (antes de QUALQUER leitura, inclusive do registro; uma vez só, fora do DO) → travas →
    // registro → LOCK → identidade (OID) → forma → contagem → DROP.
    assert.equal(down.split('SET LOCAL row_security').length, 2);
    const pos_ = (s: string) => { const i = down.indexOf(s); assert.ok(i > 0, s); return i; };
    const ordem = ['BEGIN;', 'SET LOCAL row_security = off;', 'DO $$', 'pg_try_advisory_xact_lock',
        'FROM public.operacao_migration_tentativas', 'LOCK TABLE public.empresa_unidades_liberacao IN ACCESS EXCLUSIVE MODE',
        "IS DISTINCT FROM tabela", 'SELECT (SELECT c.relkind', 'INTO forma',
        'IF EXISTS (SELECT 1 FROM public.empresa_unidades_liberacao)', 'DROP TABLE public.empresa_unidades_liberacao'].map(pos_);
    assert.deepEqual(ordem, [...ordem].sort((a, b) => a - b));
});

test('somente empresas.ts escreve na 138 (INSERT/UPDATE/DELETE)', () => {
    const escrevem = fontes.filter((f) => /(INSERT INTO|UPDATE|DELETE FROM)\s+empresa_unidades_liberacao/.test(readFileSync(f, 'utf8')));
    assert.deepEqual(escrevem, ['lib/desenvolvedor/empresas.ts']);
    assert.doesNotMatch(readFileSync('lib/desenvolvedor/empresas.ts', 'utf8'), /DELETE FROM\s+empresa_unidades_liberacao/);
});

test('motivo: 5 a 250 pontos de código; o pior caso (250 fora do plano básico = 500 unidades UTF-16) chega inteiro à auditoria', () => {
    assert.equal(MOTIVO_MAX, 250);
    assert.equal(MOTIVO_MAX_UTF16, 2 * MOTIVO_MAX, 'cada ponto de código ocupa no máximo 2 unidades UTF-16');
    const pior = String.fromCodePoint(0x1f389).repeat(MOTIVO_MAX);
    assert.equal(pior.length, MOTIVO_MAX_UTF16);
    assert.equal(motivoValido(pior), true);
    assert.equal(motivoValido(`${pior}x`), false, '251 pontos');
    assert.equal(motivoValido('x'.repeat(MOTIVO_MIN - 1)), false);
    assert.equal(motivoValido('x'.repeat(MOTIVO_MIN)), true);
    assert.equal(sanitizarAuditoria(pior), pior, 'a sanitização da auditoria não corta o motivo máximo');
    assert.notEqual(sanitizarAuditoria(`${pior}x`), `${pior}x`, 'acima de 500 unidades ela cortaria (por isso o teto é 250)');
});

test('[r3 P3] motivo com U+0000 é inválido na regra compartilhada (o PostgreSQL recusaria o caractere numa coluna text)', () => {
    for (const m of ['abcd\u0000', '\u0000abcde', 'Motivo\u0000ok', '\u0000'.repeat(10)]) assert.equal(motivoValido(m), false, JSON.stringify(m));
    assert.equal(motivoValido('abcde'), true);
    assert.equal(motivoValido('abcd\u0001'), true, 'só o U+0000 é recusado; outros controles seguem a regra de tamanho');
});

test('[r3 P2] postcheck e down conferem os gatilhos INTERNOS das duas FKs (origem e alvo, ligados), com o mesmo literal', () => {
    const pos = readFileSync('database/checks/20261130_138_postcheck.sql', 'utf8');
    const down = readFileSync('database/rollback/20261130_138_unidades_liberacao_down.sql', 'utf8');
    const esperado = ['kidmais_138_ator_fk', 'kidmais_138_empresa_fk'].flatMap((fk) => [
        `${fk}:alvo:RI_FKey_restrict_del:9:O:false:false`, `${fk}:alvo:RI_FKey_restrict_upd:17:O:false:false`,
        `${fk}:origem:RI_FKey_check_ins:5:O:false:false`, `${fk}:origem:RI_FKey_check_upd:17:O:false:false`]).join(',');
    for (const [nome, sql] of [['postcheck', pos], ['down', down]] as const) {
        assert.ok(sql.includes(`|${esperado}|`), `${nome}: segmento das FKs no literal`);
        assert.match(sql, /JOIN pg_trigger t ON t\.tgconstraint = k\.oid AND t\.tgisinternal/, `${nome}: gatilhos internos por tgconstraint`);
        assert.match(sql, /t\.tgenabled::text \|\| ':' \|\| t\.tgdeferrable/, `${nome}: estado de habilitação`);
    }
    // No down, a conferência é a da forma DEPOIS do LOCK.
    assert.ok(down.indexOf('LOCK TABLE public.empresa_unidades_liberacao') < down.indexOf('t.tgconstraint = k.oid'));
});

test('nome físico da PK: os três pontos conferem só public (to_regclass), não conname em todo o banco', () => {
    const arquivos = ['database/checks/20261130_138_precheck.sql', 'database/migrations/20261130_138_unidades_liberacao.sql',
        'scripts/migration-generico-production.cjs'];
    for (const f of arquivos) {
        // No aplicador (que serve a várias migrations), só as linhas da sentinela da 138.
        const linhas = readFileSync(f, 'utf8').split('\n').filter((l) => !f.endsWith('.cjs') || l.includes("'kidmais_138_pk'"));
        assert.ok(linhas.length > 0, f);
        assert.ok(!linhas.some((l) => /pg_constraint WHERE conname/.test(l)), f);
        assert.ok(linhas.some((l) => l.includes("to_regclass('public.kidmais_138_pk')")), f);
    }
});
