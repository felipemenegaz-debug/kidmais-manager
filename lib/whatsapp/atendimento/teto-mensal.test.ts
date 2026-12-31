import assert from 'node:assert/strict';
import test from 'node:test';
import { FRANQUIA_META, TETO_MENSAL_PADRAO, contaNoTeto, reservarConsumo, situacaoTeto, tetoMensal } from './teto-mensal.ts';

test('teto mensal (3b, Termos 2026-11-25): padrão e máximo 1.000; ambiente só aceita inteiro de 1 a 1.000 e nunca desliga o teto', () => {
  assert.equal(TETO_MENSAL_PADRAO, 1000);
  assert.equal(tetoMensal({}), 1000);
  assert.equal(tetoMensal({ WHATSAPP_TETO_MENSAL_RESPOSTAS: '999' }), 999);
  assert.equal(tetoMensal({ WHATSAPP_TETO_MENSAL_RESPOSTAS: '1000' }), 1000);
  assert.equal(tetoMensal({ WHATSAPP_TETO_MENSAL_RESPOSTAS: ' 1 ' }), 1);
  for (const invalido of ['', '0', '-5', '1.5', '1e3', 'abc', '1001', '2500', '100000', 'Infinity']) {
    assert.equal(tetoMensal({ WHATSAPP_TETO_MENSAL_RESPOSTAS: invalido }), 1000, `inválido: ${JSON.stringify(invalido)}`);
  }
});

test('teto mensal (3b r2): aviso em 80% com ceil, franquia da Meta fixa e separada do limite do Wall-e', () => {
  assert.deepEqual(situacaoTeto(0, 1000, '2026-11'), { mes: '2026-11', usadas: 0, franquiaMeta: 1000, limite: 1000, aviso: 800, estado: 'NORMAL', acimaDaFranquia: false });
  assert.equal(situacaoTeto(799, 1000, '2026-11').estado, 'NORMAL');
  assert.equal(situacaoTeto(800, 1000, '2026-11').estado, 'AVISO');
  assert.equal(situacaoTeto(999, 1000, '2026-11').estado, 'AVISO');
  assert.equal(situacaoTeto(1000, 1000, '2026-11').estado, 'ATINGIDO');
  assert.equal(situacaoTeto(1500, 1000, '2026-11').estado, 'ATINGIDO');
  // ceil (Astra r1, P3): 7 ⇒ 6 (floor daria 5); 1 ⇒ 1.
  assert.deepEqual([situacaoTeto(0, 7, 'x').aviso, situacaoTeto(0, 1, 'x').aviso, situacaoTeto(1, 1, 'x').estado], [6, 1, 'ATINGIDO']);
  assert.equal(FRANQUIA_META, 1000);
  assert.equal(situacaoTeto(1000, 5000, 'x').acimaDaFranquia, false);
  assert.equal(situacaoTeto(1001, 5000, 'x').acimaDaFranquia, true);
  assert.equal(situacaoTeto(10, 300, 'x').franquiaMeta, 1000, 'limite do Wall-e não muda a franquia');
});

test('teto mensal (3b r3): a piloto fica fora em qualquer canal; as outras empresas contam', () => {
  assert.equal(contaNoTeto('A', 'a'), false, 'piloto (sem diferenciar maiúsculas) fora');
  assert.equal(contaNoTeto('a', 'a'), false, 'piloto fora, qualquer que seja o canal (não é parâmetro)');
  assert.equal(contaNoTeto('b', 'a'), true, 'outra empresa conta');
  assert.equal(contaNoTeto('b', null), true, 'sem piloto: conta');
});

test('teto mensal (3b r2, Termos 2026-11-25): reserva sem a 135 não grava nada e recusa o Wall-e; a equipe passa; k=0 não consulta', async () => {
  const sqls: string[] = [];
  const tx = { query: async (sql: string) => { sqls.push(sql); return { rows: sql.includes('to_regclass') ? [{ e: false }] : [] }; } };
  assert.equal(await reservarConsumo(tx as never, 'e', 'staging', 2, 10), false, 'Wall-e (com limite): consumo não apurável ⇒ não reserva');
  assert.equal(await reservarConsumo(tx as never, 'e', 'staging', 2, null), true, 'equipe (sem limite): envia sem registro');
  assert.equal(sqls.some(s => s.includes('INSERT')), false);
  sqls.length = 0;
  assert.equal(await reservarConsumo(tx as never, 'e', 'staging', 0, 10), true);
  assert.equal(sqls.length, 0);
});

test('teto mensal (F2, Astra r2): a recusa informa o mês e o total da própria tentativa, mesmo com a virada no meio', async () => {
  const lidos: unknown[][] = [];
  const tx = { query: async (sql: string, p: unknown[] = []) => sql.includes('to_regclass') ? { rows: [{ e: true }] } : /INSERT/.test(sql) ? { rows: [{ mes: '2027-03', usadas: null }] } : (lidos.push(p), { rows: [{ usadas: 999 }] }) };
  let recusa: unknown;
  assert.equal(await reservarConsumo(tx as never, 'e', 'staging', 2, 1000, () => assert.fail('não somou'), (c) => { recusa = c; }), false);
  assert.deepEqual([recusa, lidos], [{ mes: '2027-03', usadas: 999 }, [['e', 'staging', '2027-03']]]);
});

test('teto mensal (29/11/2026): vale igual para Profissional e Premium; nada no teto lê o plano', async () => {
  const { readFileSync } = await import('node:fs');
  const { RECURSOS_POR_PLANO } = await import('../../assinatura/recursos-plano.ts');
  // O Wall-e passou a valer no Profissional; o teto não tem caminho por plano, então o mesmo limite e o mesmo aviso valem.
  assert.deepEqual([...RECURSOS_POR_PLANO.ATENDIMENTO_WHATSAPP].sort(), ['premium', 'profissional']);
  const fonte = readFileSync(new URL('./teto-mensal.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(fonte, /plano|recursos-plano|planoConfirmado|premium|profissional/i, 'teto-mensal.ts não conhece plano');
  const worker = readFileSync(new URL('./worker.ts', import.meta.url), 'utf8');
  // Quem conta é toda empresa que não é a piloto (contaNoTeto); a reserva usa tetoMensal(), sem argumento de plano.
  assert.match(worker, /const pelaMeta = contaNoTeto\(empresa, piloto\);/);
  assert.match(worker, /reservarConsumo\(tx, mensagem\.empresa_id, mensagem\.ambiente, gravadas, limite, /);
  assert.match(worker, /tetoDoMes\(db\(\), empresa, ambiente\)\);\s*if \(!situacaoTeto \|\| situacaoTeto\.estado === 'ATINGIDO'\)/);
  // Mesmo limite e aviso para qualquer empresa que conta: 800 avisa, 1.000 para o Wall-e.
  const limite = tetoMensal({});
  assert.deepEqual([situacaoTeto(799, limite, 'm').estado, situacaoTeto(800, limite, 'm').estado, situacaoTeto(1000, limite, 'm').estado], ['NORMAL', 'AVISO', 'ATINGIDO']);
});

test('teto mensal (29/11/2026, Astra r1 P3): reserva exercitada para uma empresa Profissional e uma Premium com 999 usadas', async () => {
  // Banco falso da 135: aplica a mesma condição da reserva (soma só se usadas + k <= limite; sem limite, soma sempre).
  const consumo = new Map<string, number>();
  const tx = { query: async (sql: string, p: unknown[] = []) => {
    if (sql.includes('to_regclass')) return { rows: [{ e: true }] };
    if (!/^WITH m AS[\s\S]*INSERT INTO whatsapp_atendimento_consumo_mensal/.test(sql)) throw new Error('consulta inesperada: ' + sql);
    const [empresa, , k, limite] = p as [string, string, number, number | null];
    const atual = consumo.get(empresa) ?? 0;
    if (limite !== null && atual + k > limite) return { rows: [{ mes: 'm', usadas: null }] };
    consumo.set(empresa, atual + k);
    return { rows: [{ mes: 'm', usadas: atual + k }] };
  } };
  const limite = tetoMensal({});
  // O plano não é entrada da reserva: o portão (multiempresa.test.ts, caso 8) concede aos dois e daqui em diante o caminho é o mesmo.
  for (const empresa of ['empresa-profissional', 'empresa-premium']) {
    consumo.set(empresa, 999);
    assert.equal(situacaoTeto(consumo.get(empresa)!, limite, 'm').estado, 'AVISO', `${empresa}: aviso desde 800`);
    assert.equal(await reservarConsumo(tx as never, empresa, 'staging', 2, limite), false, `${empresa}: texto + PDF não cabem (grupo inteiro ou nada)`);
    assert.equal(await reservarConsumo(tx as never, empresa, 'staging', 1, limite), true, `${empresa}: a 1.000ª cabe`);
    assert.equal(situacaoTeto(consumo.get(empresa)!, limite, 'm').estado, 'ATINGIDO');
    assert.equal(await reservarConsumo(tx as never, empresa, 'staging', 1, limite), false, `${empresa}: a seguinte vai para a equipe`);
    assert.equal(await reservarConsumo(tx as never, empresa, 'staging', 1, null), true, `${empresa}: a equipe continua enviando e contando`);
    assert.equal(consumo.get(empresa), 1001);
  }
});
