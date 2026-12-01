import assert from 'node:assert/strict';
import test from 'node:test';
import { consultarBeneficioFundador, consultarBeneficioFundadorDesenvolvedor } from './beneficio-fundador.ts';
import { dataHoraBrasilia, NOTA_COMPROVANTE_BENEFICIO, textoBeneficioFundador } from './textos-fundador.ts';
import { sqlRecontratada } from './recontratacao-fundador.ts';

/** Executor falso: responde às guardas de schema e à consulta da concessão, registrando o SQL (nenhum banco). */
function executor(opcoes: { planos: boolean; campanha: boolean; linha?: Record<string, unknown> }) {
    const sql: string[] = [];
    const tx = {
        async query(texto: string, params?: unknown[]) {
            sql.push(texto);
            if (texto.includes('AS instalado074')) return { rows: [{ instalado074: opcoes.planos }] };
            if (texto.includes('AS instalado090')) return { rows: [{ instalado090: opcoes.campanha }] };
            assert.deepEqual(params, ['e1'], 'só a empresa informada pelo chamador');
            return { rows: opcoes.linha ? [opcoes.linha] : [] };
        },
    };
    return { tx: tx as never, sql };
}
const LINHA = { situacao: 'CONFIRMADA_VIGENTE', reservadaEm: '2026-10-25T10:02:00.638Z', confirmadaEm: '2026-10-25T10:22:16.000Z', beneficioFim: '2027-10-25T10:22:16.000Z',
    contratacaoId: 'o1', contratacaoEstado: 'CONFIRMADA', vaga: 13, origem: 'LEGADO' };

test('sem a 074a: null e nenhuma consulta à concessão (comportamento anterior)', async () => {
    const { tx, sql } = executor({ planos: false, campanha: false, linha: LINHA });
    assert.equal(await consultarBeneficioFundador(tx, 'e1'), null);
    assert.equal(await consultarBeneficioFundadorDesenvolvedor(tx, 'e1'), null);
    assert.ok(sql.every((s) => !s.includes('FROM assinatura_fundadores')));
});

test('consulta filtrada pela empresa, sem liberada, sem documento nem id do provedor; sem escrita', async () => {
    const { tx, sql } = executor({ planos: true, campanha: true, linha: LINHA });
    await consultarBeneficioFundadorDesenvolvedor(tx, 'e1');
    const consulta = sql.find((s) => s.includes('FROM assinatura_fundadores'))!;
    assert.match(consulta, /WHERE f\.empresa_id = \$1::uuid AND f\.estado <> 'LIBERADA'/);
    assert.match(consulta, /o\.empresa_id = f\.empresa_id AND o\.fundador_id = f\.id/);
    assert.match(consulta, /beneficio_fim > clock_timestamp\(\)/);
    assert.doesNotMatch(consulta, /documento_beneficiario/);
    // O id do pagamento só entra na comparação da recontratação (Astra r1); nunca é devolvido.
    assert.doesNotMatch(consulta.replace(/EXISTS \(SELECT 1 FROM assinatura_fundadores concessao[\s\S]*?\) AS recontratada/, '')
        .replace(/\(f\.estado = 'CONFIRMADA' AND \([\s\S]*?\)\)\) AS interrompida/, ''), /pagamento_confirmacao_id/);
    assert.doesNotMatch(consulta, /interval|\+ ?'?12/i, 'não recalcula o fim: usa o persistido');
    for (const s of sql) assert.doesNotMatch(s, /\b(INSERT|UPDATE|DELETE)\b/);
});

test('sem a 090: fase nula; com a 090: fase da concessão', async () => {
    const sem = executor({ planos: true, campanha: false, linha: { ...LINHA, origem: null } });
    await consultarBeneficioFundadorDesenvolvedor(sem.tx, 'e1');
    assert.match(sem.sql.at(-1)!, /NULL::text AS origem/);
    const com = executor({ planos: true, campanha: true, linha: LINHA });
    assert.equal((await consultarBeneficioFundadorDesenvolvedor(com.tx, 'e1'))?.origem, 'LEGADO');
    assert.match(com.sql.at(-1)!, /f\.origem AS origem/);
});

test('Gestão recebe só estado, datas e oferta; vaga e fase ficam para o desenvolvedor', async () => {
    const { tx } = executor({ planos: true, campanha: true, linha: LINHA });
    assert.deepEqual(await consultarBeneficioFundador(tx, 'e1'), { situacao: 'CONFIRMADA_VIGENTE', reservadaEm: LINHA.reservadaEm, confirmadaEm: LINHA.confirmadaEm,
        beneficioFim: LINHA.beneficioFim, contratacaoId: 'o1', contratacaoEstado: 'CONFIRMADA', recontratada: false, interrompida: false });
    assert.equal(await consultarBeneficioFundador(executor({ planos: true, campanha: true }).tx, 'e1'), null, 'sem concessão');
});

test('horário de Brasília só na apresentação: UTC persistido convertido, inclusive na virada do dia', () => {
    assert.equal(dataHoraBrasilia('2026-10-25T10:22:16.000Z'), '25/10/2026 às 07:22');
    assert.equal(dataHoraBrasilia('2027-10-25T02:30:00.000Z'), '24/10/2027 às 23:30', 'fim perto da meia-noite UTC cai no dia anterior em Brasília');
    assert.equal(dataHoraBrasilia('2027-10-25T03:00:00.000Z'), '25/10/2027 às 00:00');
    assert.equal(dataHoraBrasilia('invalida'), null);
});

test('reservada nunca é apresentada como confirmada; vigente e encerrada com as datas; sem datas não apresenta', () => {
    const reservada = textoBeneficioFundador({ situacao: 'RESERVADA', confirmadaEm: null, beneficioFim: null })!;
    assert.match(reservada, /reservada, ainda não confirmada/);
    assert.doesNotMatch(reservada, /confirmada em|vigente|até \d/);
    const vigente = textoBeneficioFundador({ situacao: 'CONFIRMADA_VIGENTE', confirmadaEm: LINHA.confirmadaEm, beneficioFim: LINHA.beneficioFim })!;
    assert.equal(vigente, 'Condição Fundador confirmada em 25/10/2026 às 07:22. 40% de desconto vigente até 25/10/2027 às 07:22 (horário de Brasília); '
        + 'depois, 20% de desconto enquanto a assinatura continuar ativa, sem interrupção.');
    const encerrada = textoBeneficioFundador({ situacao: 'ENCERRADA', confirmadaEm: LINHA.confirmadaEm, beneficioFim: LINHA.beneficioFim })!;
    assert.equal(encerrada, 'Condição Fundador confirmada em 25/10/2026 às 07:22: os 12 meses com 40% de desconto terminaram em 25/10/2027 às 07:22 (horário de Brasília). '
        + 'Daí em diante, vale 20% de desconto enquanto a assinatura continuar ativa, sem interrupção.');
    assert.match(reservada, /do 13º mês em diante, 20% de desconto/);
    assert.doesNotMatch(encerrada, /vigente/);
    assert.equal(textoBeneficioFundador({ situacao: 'CONFIRMADA_VIGENTE', confirmadaEm: null, beneficioFim: LINHA.beneficioFim }), null);
    assert.equal(textoBeneficioFundador({ situacao: 'ENCERRADA', confirmadaEm: LINHA.confirmadaEm, beneficioFim: null }), null);
    assert.match(NOTA_COMPROVANTE_BENEFICIO, /comprovante registra as condições aceitas.*situação atual/);
});

test('recontratação depois de interrupção (01/12/2026): texto não promete os 20% depois dos 12 meses', async () => {
    const vigente = textoBeneficioFundador({ situacao: 'CONFIRMADA_VIGENTE', confirmadaEm: LINHA.confirmadaEm, beneficioFim: LINHA.beneficioFim, recontratada: true })!;
    assert.match(vigente, /40% de desconto vigente até .*; depois, o preço do plano/);
    assert.match(vigente, /valem só para a assinatura mantida sem interrupção/);
    assert.doesNotMatch(vigente, /depois, 20%/);
    const encerrada = textoBeneficioFundador({ situacao: 'ENCERRADA', confirmadaEm: LINHA.confirmadaEm, beneficioFim: LINHA.beneficioFim, recontratada: true })!;
    assert.match(encerrada, /Daí em diante, vale o preço do plano/);
    const { tx, sql } = executor({ planos: true, campanha: true, linha: { ...LINHA, recontratada: true } });
    assert.equal((await consultarBeneficioFundador(tx, 'e1'))?.recontratada, true);
    // Astra r1: sinal persistido, sem relógio; a original compartilha com a concessão o pagamento que a confirmou.
    assert.match(sql.at(-1)!, /concessao\.id = o\.fundador_id AND concessao\.estado = 'CONFIRMADA'\s+AND concessao\.pagamento_confirmacao_id IS DISTINCT FROM o\.pagamento_confirmacao_id/);
    assert.doesNotMatch(sql.at(-1)!.match(/EXISTS \(SELECT 1 FROM assinatura_fundadores concessao[\s\S]*?\) AS recontratada/)![0], /clock_timestamp|now\(\)|beneficio_fim/);
});

test('Astra r2: concessão de assinatura encerrada é apresentada como histórica, sem prometer os 20%', async () => {
    const vigente = textoBeneficioFundador({ situacao: 'CONFIRMADA_VIGENTE', confirmadaEm: LINHA.confirmadaEm, beneficioFim: LINHA.beneficioFim, interrompida: true })!;
    assert.match(vigente, /na assinatura anterior, que foi encerrada/);
    assert.match(vigente, /no anual, a contratação sai pelo preço do plano, sem o desconto Fundador/);
    assert.doesNotMatch(vigente, /depois, 20%|enquanto a assinatura continuar ativa/);
    const encerrada = textoBeneficioFundador({ situacao: 'ENCERRADA', confirmadaEm: LINHA.confirmadaEm, beneficioFim: LINHA.beneficioFim, interrompida: true })!;
    assert.match(encerrada, /Vale o preço do plano\.$/);
    assert.doesNotMatch(encerrada, /vale 20%/);
    const retomada = textoBeneficioFundador({ situacao: 'CONFIRMADA_VIGENTE', confirmadaEm: LINHA.confirmadaEm, beneficioFim: LINHA.beneficioFim, recontratada: true, interrompida: true })!;
    assert.match(retomada, /depois, o preço do plano/, 'recontratação Fundador confirmada mantém o texto próprio');
    const { tx, sql } = executor({ planos: true, campanha: true, linha: { ...LINHA, interrompida: true } });
    assert.equal((await consultarBeneficioFundador(tx, 'e1'))?.interrompida, true);
    // Qualquer contratação posterior à confirmação que não seja a original, inclusive sem Fundador (anual da recontratação).
    assert.match(sql.at(-1)!, /nova\.empresa_id = f\.empresa_id AND nova\.estado <> 'CANCELADA' AND nova\.criada_em > f\.confirmada_em\s+AND nova\.pagamento_confirmacao_id IS DISTINCT FROM f\.pagamento_confirmacao_id/);
    assert.doesNotMatch(sql.at(-1)!, /nova\.fundador_id/);
    // Astra r3: assinatura encerrada depois da confirmação, sem recontratação, também é histórico (teste encerrado antes não).
    assert.match(sql.at(-1)!, /encerrada\.situacao = 'ENCERRADA' AND encerrada\.encerrada_em > f\.confirmada_em/);
    assert.doesNotMatch(sql.at(-1)!, /CANCELADA_FIM_PERIODO/);
});

test('sinal da recontratação (Astra r1): a primeira contratação nunca é marcada; a nova, mesmo em aberto, é', () => {
    // Avalia a expressão sobre linhas em memória, com a mesma semântica do SQL (IS DISTINCT FROM trata nulo como valor).
    const recontratada = (concessao: { estado: string; pagamento: string | null }, contratacao: { pagamento: string | null }) =>
        concessao.estado === 'CONFIRMADA' && concessao.pagamento !== contratacao.pagamento;
    assert.equal(recontratada({ estado: 'RESERVADA', pagamento: null }, { pagamento: null }), false, 'primeira em aberto');
    assert.equal(recontratada({ estado: 'CONFIRMADA', pagamento: 'pay_1' }, { pagamento: 'pay_1' }), false, 'primeira confirmada');
    assert.equal(recontratada({ estado: 'CONFIRMADA', pagamento: 'pay_1' }, { pagamento: null }), true, 'nova em aberto');
    assert.equal(recontratada({ estado: 'CONFIRMADA', pagamento: 'pay_1' }, { pagamento: 'pay_9' }), true, 'nova confirmada');
    assert.match(sqlRecontratada('x'), /x\.fundador_id/);
});
