import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Rotina do legado (scripts/plano-financeiro-legado.cjs): argumentos, listagem e aplicação sem banco.
const require = createRequire(import.meta.url);
const legado = require('../../../scripts/plano-financeiro-legado.cjs');

const EMPRESA = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

test('argumentos: empresa canônica em minúsculas', () => {
  assert.equal(legado.argumentos(['--empresa', EMPRESA.toUpperCase()]).empresa, EMPRESA);
  assert.equal(legado.argumentos(['--empresa', ` ${EMPRESA} `]).empresa, EMPRESA);
  assert.throws(() => legado.argumentos(['--empresa', 'nao-e-uuid']), /--empresa/);
  assert.throws(() => legado.argumentos([]), /--empresa/);
});

test('argumentos: autorização aparada, com conteúdo alfanumérico, e o valor validado é o devolvido', () => {
  const r = legado.argumentos(['--empresa', EMPRESA, '--aplicar', '--autorizacao', '  Felipe 07/12 item-4  ']);
  assert.equal(r.autorizacao, 'Felipe 07/12 item-4');
  for (const ruim of ['      ', '------', '. . . .', '  ab  ', '', 'x'.repeat(121), 'aut;orizado']) {
    assert.throws(() => legado.argumentos(['--empresa', EMPRESA, '--aplicar', '--autorizacao', ruim]), /--autorizacao/, ruim);
  }
  assert.throws(() => legado.argumentos(['--empresa', EMPRESA, '--aplicar']), /--autorizacao/);
  assert.throws(() => legado.argumentos(['--empresa', EMPRESA, '--autorizacao', 'registro-1']), /só vale com --aplicar/);
  assert.equal(legado.argumentos(['--empresa', EMPRESA]).autorizacao, null);
});

const candidato = { fechamento_id: 'f1', contrato_id: 'c1' };
const elegivel = (derivacao: unknown) => ({ elegivel: true, forma: 'PIX_PARCELADO', totalCentavos: 100000, dataFesta: '2027-03-10', derivacao });

test('listagem: recusa de derivação é RECUSA; festa passada e fora do escopo são FORA', () => {
  assert.equal(legado.linhaDaAvaliacao(candidato, elegivel({ ok: false, motivo: 'PARCELAS_INSUFICIENTES', mensagem: 'm' })).situacao, 'RECUSA');
  const passada = legado.linhaDaAvaliacao(candidato, elegivel({ ok: false, motivo: 'FESTA_ANTES_DA_REFERENCIA', mensagem: 'm' }));
  assert.deepEqual([passada.situacao, passada.motivo], ['FORA', 'FESTA_PASSADA']);
  assert.equal(legado.linhaDaAvaliacao(candidato, { elegivel: false, motivo: 'CONTRATO_IMPORTADO' }).situacao, 'FORA');
  const proposto = legado.linhaDaAvaliacao(candidato, elegivel({
    ok: true, regra: 'R', plano: { meioPagamento: 'PIX', modalidade: 'PARCELADO', parcelas: [{ vencimento: '2027-01-10', valor: 1000, confirmaReserva: true }] },
  }));
  assert.equal(proposto.situacao, 'PROPOSTO');
  assert.deepEqual(proposto.parcelas, [{ vencimento: '2027-01-10', valorCentavos: 100000, confirmaReserva: true }]);
});

type Resultado = { criado: true; pagamentoId: string; regra: string } | { criado: false; motivo: string; mensagem: string; auditada: boolean };
function fakes(resultados: Record<string, Resultado>, opcoes: { empresa?: string; versaoId?: string | null } = {}) {
  const passos: string[] = [];
  const pedidos: Record<string, unknown>[] = [];
  const client = { async query(sql: string) { passos.push(sql); return { rows: [] }; } };
  const servicos = {
    trava: {
      async travarConfiguracaoAgenda(_c: unknown, empresa: string, modo: { linha: string }) { passos.push(`trava-config ${empresa} ${modo.linha}`); },
      async empresaDoFechamento(_c: unknown, id: string) { passos.push(`empresa ${id}`); return opcoes.empresa ?? EMPRESA; },
    },
    plano: {
      async travarFechamentoContratoVersao(_c: unknown, id: string) { passos.push(`trava-fcv ${id}`); return { versaoId: opcoes.versaoId === undefined ? 'v-' + id : opcoes.versaoId }; },
      async criarPlanoFinanceiroAutomatico(_c: unknown, pedido: { fechamentoId: string }) { passos.push(`criar ${pedido.fechamentoId}`); pedidos.push(pedido); return resultados[pedido.fechamentoId]; },
    },
  };
  return { client, servicos, passos, pedidos };
}
const args = { empresa: EMPRESA, aplicar: true, autorizacao: 'registro-123' };
const listagem = [
  { fechamentoId: 'p1', contratoId: 'c1', situacao: 'PROPOSTO' },
  { fechamentoId: 'r1', contratoId: 'c2', situacao: 'RECUSA' },
  { fechamentoId: 'r2', contratoId: 'c3', situacao: 'RECUSA' },
  { fechamentoId: 'x1', contratoId: 'c4', situacao: 'FORA' },
];

test('aplicação: trava empresa/configuração → fechamento/contrato/versão antes de reavaliar; mesma versão até gravar', async () => {
  const f = fakes({
    p1: { criado: true, pagamentoId: 'pg1', regra: 'R' },
    r1: { criado: false, motivo: 'PARCELAS_INSUFICIENTES', mensagem: 'm', auditada: true },
    r2: { criado: false, motivo: 'PARCELAS_INSUFICIENTES', mensagem: 'm', auditada: false },
  });
  const resultados = await legado.aplicar(f.client, f.servicos, args, '2026-12-07', listagem, 'req-1');
  assert.deepEqual(f.passos.slice(0, 6), ['BEGIN', `trava-config ${EMPRESA} KEY_SHARE`, 'empresa p1', 'trava-fcv p1', 'criar p1', 'COMMIT']);
  // Recusa nova registrada → COMMIT (só a auditoria); recusa já registrada → ROLLBACK; FORA nunca é tocado.
  assert.deepEqual(f.passos.filter((p) => /^(COMMIT|ROLLBACK)$/.test(p)), ['COMMIT', 'COMMIT', 'ROLLBACK']);
  assert.equal(f.passos.some((p) => p.includes('x1')), false);
  assert.deepEqual(f.pedidos.map((p) => p.versaoId), ['v-p1', 'v-r1', 'v-r2']);
  assert.ok(f.pedidos.every((p) => p.gatilho === 'ROTINA_LEGADO' && p.autorizacao === 'registro-123'));
  assert.equal(resultados[1].recusaRegistrada, true);
  assert.equal(legado.codigoDeSaida(resultados), 0);
});

test('aplicação: empresa divergente ou versão ausente → ROLLBACK sem criar; PROPOSTO não criado → saída 3', async () => {
  const outra = fakes({}, { empresa: '99999999-9999-4999-8999-999999999999' });
  const r1 = await legado.aplicar(outra.client, outra.servicos, args, '2026-12-07', listagem.slice(0, 1), 'req');
  assert.deepEqual(r1[0], { fechamentoId: 'p1', contratoId: 'c1', situacaoListada: 'PROPOSTO', criado: false, motivo: 'EMPRESA_DIVERGENTE', erro: true });
  assert.equal(outra.passos.some((p) => p.startsWith('criar') || p.startsWith('trava-fcv')), false);

  const semVersao = fakes({}, { versaoId: null });
  const r2 = await legado.aplicar(semVersao.client, semVersao.servicos, args, '2026-12-07', listagem.slice(0, 1), 'req');
  assert.equal(r2[0].motivo, 'VERSAO_AUSENTE');
  assert.equal(semVersao.passos.at(-1), 'ROLLBACK');
  assert.equal(legado.codigoDeSaida(r2), 3);

  const naoCriado = fakes({ p1: { criado: false, motivo: 'XX000', mensagem: 'm', auditada: true } });
  assert.equal(legado.codigoDeSaida(await legado.aplicar(naoCriado.client, naoCriado.servicos, args, '2026-12-07', listagem.slice(0, 1), 'req')), 3);
});

test('relatório da aplicação não traz o texto livre da autorização; correlação pelo requestId', () => {
  const rel = legado.relatorioAplicado({ ...args, autorizacao: 'texto livre sensivel' }, '2026-12-07', 'req-9', [], []);
  assert.equal(JSON.stringify(rel).includes('texto livre sensivel'), false);
  assert.equal(rel.requestId, 'req-9');
  assert.equal('autorizacao' in rel, false);
});
