import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

/**
 * Aviso antecipado para o B-14 (01/12/2026): os módulos dos textos legais entram na árvore mínima da recuperação de
 * pagamentos, entregue em blocos de Shell de no máximo 32 KB, e `partes` (scripts/bloco-shell-recuperacao-b14.cjs) nunca
 * divide UM arquivo entre partes. Um texto que cresça demais derruba o CI só no passo do B-14; este teste avisa aqui, pela
 * mesma conta de `partes` (gzip nível 9 + base64 em linhas de 76 + 200 por arquivo), com margem sob a carga por parte do
 * script (27 KiB). Se falhar, divida o módulo (movendo literais sem mudar o texto), como os -dpa/-termos/-privacidade.
 */
const exigir = createRequire(import.meta.url);
const { partes, LIMITE } = exigir('../../scripts/bloco-shell-recuperacao-b14.cjs') as {
    partes: (a: { arquivos: Array<{ arquivo: string; conteudo: Buffer }> }) => Array<Array<{ arquivo: string; b64: string[] }>>;
    LIMITE: number;
};
const { arvore } = exigir('../../scripts/arvore-recuperacao-b14.cjs') as { arvore: () => { arquivos: Array<{ arquivo: string }> } };

/** Carga útil da parte no script (CARGA_POR_PARTE, não exportada) e o teto daqui, com folga para o texto crescer. */
const CARGA_POR_PARTE = 27 * 1024;
const TETO = 24 * 1024;

const modulos = readdirSync('lib/cadastro').filter((n) => /^documentos-legais(?:-[a-z-]+)?\.ts$/.test(n) && !n.includes('.test.'))
    .map((n) => `lib/cadastro/${n}`);

test('B-14: cada módulo dos textos legais cabe sozinho numa parte da entrega, com margem', () => {
    assert.equal(LIMITE, 32 * 1024, 'limite do bloco do B-14');
    assert.ok(modulos.length >= 5, modulos.join(' '));
    for (const arquivo of modulos) {
        const conteudo = Buffer.from(readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
        const ps = partes({ arquivos: [{ arquivo, conteudo }] });
        assert.equal(ps.length, 1);
        const carga = ps[0][0].b64.reduce((t, l) => t + l.length + 1, 0) + 200;
        assert.ok(carga <= TETO, `${arquivo}: ${carga} > ${TETO} (carga por parte do B-14: ${CARGA_POR_PARTE}); divida o módulo`);
    }
});

test('B-14: os módulos dos textos vigentes estão na árvore mínima (o teste acima mede o que de fato é entregue)', () => {
    const nomes = new Set(arvore().arquivos.map((x) => x.arquivo));
    for (const f of ['documentos-legais', 'documentos-legais-comum', 'documentos-legais-dpa', 'documentos-legais-termos', 'documentos-legais-privacidade'])
        assert.ok(nomes.has(`lib/cadastro/${f}.ts`), f);
});
