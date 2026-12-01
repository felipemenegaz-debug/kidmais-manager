import assert from 'node:assert/strict';
import test from 'node:test';
import { LINHA_FUNDADOR_CONTINUIDADE, linhasComprovante, type Comprovante } from './comprovante-texto.ts';

// Decisão de Felipe (01/12/2026): o comprovante cita os 20% do 13º mês em diante só para quem aceitou os Termos 2026-12-01.
const base = (termos: string, desconto = 40): Comprovante => ({
    contratacaoId: 'c1', registradoEm: '2026-12-02T12:00:00.000Z',
    contratante: { tipo: 'PJ', nome: 'Buffet Teste', nomeComercial: null, documento: '**.***.***/0001-**' },
    condicoes: { ofertaId: 'o1', plano: 'ESSENCIAL', ciclo: 'MENSAL', catalogoVersao: '2026-10-20', valorRegularCentavos: 19700,
        descontoPercentual: desconto, valorFinalCentavos: desconto ? 11820 : 19700, fundador: desconto ? { reservada: true, pagueAte: '2026-12-09' } : null },
    documentos: [{ documento: 'TERMOS_USO', versao: termos, hash: 'a'.repeat(64) }, { documento: 'DPA', versao: '2026-11-17-dpa', hash: 'b'.repeat(64) }],
    fornecedora: 'Demerzel Labs', emailEnviadoEm: null, emailFalhouEm: null,
});

test('Termos 2026-12-01 com Fundador: comprovante cita os 20% sem interrupção e a recontratação', () => {
    const linhas = linhasComprovante(base('2026-12-01-termos'));
    assert.ok(linhas.includes(LINHA_FUNDADOR_CONTINUIDADE));
    assert.match(LINHA_FUNDADOR_CONTINUIDADE, /20% de desconto sobre o preço vigente do plano enquanto a assinatura continuar ativa, sem interrupção/);
    assert.ok(linhas.indexOf(LINHA_FUNDADOR_CONTINUIDADE) < linhas.findIndex(l => l.startsWith('A condição Fundador está reservada')));
});

test('aceite de Termos anteriores fica como foi: sem a linha nova; sem Fundador também não', () => {
    for (const versao of ['2026-11-25-termos', '2026-11-17-termos', '2026-10-20-minuta'])
        assert.ok(!linhasComprovante(base(versao)).includes(LINHA_FUNDADOR_CONTINUIDADE), versao);
    assert.ok(!linhasComprovante(base('2026-12-01-termos', 0)).includes(LINHA_FUNDADOR_CONTINUIDADE));
    const semTermos = base('2026-12-01-termos'); semTermos.documentos = [];
    assert.ok(!linhasComprovante(semTermos).includes(LINHA_FUNDADOR_CONTINUIDADE));
});
