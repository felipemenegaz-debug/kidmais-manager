/* eslint-disable @typescript-eslint/no-require-imports */
// Script de eliminação a pedido (A2, 157): argumentos, protocolo, lista fechada de recusas e os dois modos com banco falso.
const assert = require('node:assert/strict');
const test = require('node:test');
const { Parada, lerArgumentos, recusa, executar } = require('./importacao-eliminar-pedido.cjs');

const E = '11111111-1111-4111-8111-111111111111';
const D = '22222222-2222-4222-8222-222222222222';
const I = '33333333-3333-4333-8333-333333333333';
const U = '44444444-4444-4444-8444-444444444444';
const base = ['--ambiente', 'staging', '--empresa', E];
const parada = (argv, padrao) => assert.throws(() => lerArgumentos(argv), e => e instanceof Parada && e.codigo === 2 && padrao.test(e.saida));

test('argumentos: só leitura por padrão; aplicar exige protocolo sem espaço', () => {
  assert.deepEqual(lerArgumentos([...base, '--documento', D]),
    { ambiente: 'staging', empresa: E, documento: D, importacao: null, aplicar: false, pedido: null, escopo: null, solicitadoPor: null });
  const a = lerArgumentos([...base, '--importacao', I, '--aplicar-autorizado', '--pedido', 'SUP-2026/0042', '--escopo', 'LEITURA', '--solicitado-por', U]);
  assert.equal(a.aplicar, true); assert.equal(a.pedido, 'SUP-2026/0042'); assert.equal(a.escopo, 'LEITURA'); assert.equal(a.importacao, I);
  assert.equal(lerArgumentos([...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'PED-1']).escopo, 'TUDO');
  parada(['--ambiente', 'local', '--empresa', E, '--documento', D], /^AMBIENTE_INVALIDO/);
  parada(['--ambiente', 'staging', '--empresa', 'x', '--documento', D], /^EMPRESA_INVALIDA/);
  parada([...base], /^ALVO_INVALIDO/);
  parada([...base, '--documento', D, '--importacao', I], /^ALVO_INVALIDO/);
  parada([...base, '--documento', 'abc'], /^ALVO_INVALIDO/);
  parada([...base, '--documento', D, '--aplicar-autorizado'], /^PROTOCOLO_INVALIDO/);
  parada([...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'Maria da Silva'], /^PROTOCOLO_INVALIDO/);
  parada([...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'ab'], /^PROTOCOLO_INVALIDO/);
  parada([...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'Maria.Silva'], /^PROTOCOLO_INVALIDO/);
  parada([...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'P'.repeat(121)], /^PROTOCOLO_INVALIDO/);
  parada([...base, '--documento', D, '--pedido', 'PED-1'], /^MODO_AMBIGUO/);
  parada([...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'PED-1', '--escopo', 'PARCIAL'], /^ESCOPO_INVALIDO/);
  parada([...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'PED-1', '--solicitado-por', 'eu'], /^SOLICITANTE_INVALIDO/);
  parada([...base, '--documento', D, '--forcar'], /^ARGUMENTO_DESCONHECIDO/);
  parada([...base, '--documento', D, '--nome=Maria-Silva'], /^ARGUMENTO_DESCONHECIDO --nome$/);
  parada([...base, '--documento', D, '--documento', D], /^ARGUMENTO_REPETIDO/);
  parada([...base, '--documento'], /^VALOR_AUSENTE/);
});

test('recusa: lista fechada; o texto cru do banco nunca sai', () => {
  const e = (message, code) => Object.assign(new Error(message), { code });
  assert.equal(recusa(e('Leitura em andamento: documento ainda não pode ser eliminado (157).', 'P0001')), 'LEITURA_EM_ANDAMENTO');
  assert.equal(recusa(e('Documento não encontrado nesta empresa (157).', 'P0002')), 'DOCUMENTO_NAO_ENCONTRADO');
  assert.equal(recusa(e('Eliminação divergente em ia_extracoes (157).', 'P0001')), 'CORRIDA_REPETIR');
  assert.equal(recusa(e('Pedido exige referência (3 a 120 caracteres), e só o pedido a tem (157).', '22023')), 'PROTOCOLO_RECUSADO');
  assert.equal(recusa(e('Motivo e escopo inválidos (157): PEDIDO / X.', '22023')), 'COMBINACAO_RECUSADA');
  assert.equal(recusa(e('detalhe com dado do cliente', 'XX000')), 'ERRO_BANCO XX000');
  assert.equal(recusa(e('connect ECONNREFUSED', 'ECONNREFUSED')), 'ERRO_BANCO');
});

function bancoFalso({ instalada = true, estado = {}, eliminar = 'elim-1', documentoDaImportacao = D } = {}) {
  const sqls = [];
  class Client {
    async connect() {}
    async end() { sqls.push('END'); }
    async query(sql, params = []) {
      sqls.push(sql.split(/\s+/).slice(0, 3).join(' '));
      if (sql === 'IDENTIDADE') return { rows: [{ ok: true }] };
      if (sql.includes('to_regprocedure')) return { rows: [{ ok: instalada }] };
      if (sql.includes('FROM ia_importacoes WHERE id')) return { rows: documentoDaImportacao ? [{ documento_id: documentoDaImportacao }] : [] };
      if (sql.includes('kidmais_157_concluida')) return { rows: estado === null ? [] : [{ id: params[0], status: 'LIDO', eliminado_em: null, concluida: false,
        originais_vivos: 1, originais_eliminados: 0, extracoes_vivas: 1, evidencias: 4, importacoes_abertas: 1, eliminacoes_anteriores: 0, ...estado }] };
      if (sql.includes('kidmais_157_eliminar_documento')) { if (eliminar instanceof Error) throw eliminar; sqls.push(JSON.stringify(params)); return { rows: [{ id: eliminar }] }; }
      if (sql.includes('FROM ia_eliminacoes WHERE id')) return { rows: [{ originais: 1, extracoes: 1, evidencias: 4, importacoes: 1 }] };
      return { rows: [] };
    }
  }
  const ambiente = { nome: 'staging', alvo: app => ({ application_name: app }), sqlIdentidade: 'IDENTIDADE', identidade: l => assert.ok(l.ok) };
  return { Client, ambiente, sqls };
}

test('executar: leitura não grava; aplicar chama a 157 com PEDIDO numa transação', async () => {
  let b = bancoFalso();
  let logs = [];
  assert.deepEqual(await executar([...base, '--importacao', I], {}, { ...b, log: t => logs.push(t) }), { modo: 'LER', documento: D });
  assert.ok(!b.sqls.some(s => s === 'BEGIN' || s.startsWith('[')), 'só leitura');
  assert.ok(logs.at(-1).startsWith('SO_LEITURA'));
  assert.ok(logs.some(l => l.startsWith('PREVISAO TUDO: originais=1 extracoes=1 evidencias=4')));

  b = bancoFalso(); logs = [];
  const r = await executar([...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'PED-7', '--escopo', 'LEITURA'], {}, { ...b, log: t => logs.push(t) });
  assert.deepEqual(r, { modo: 'APLICAR', eliminacao: 'elim-1' });
  assert.ok(b.sqls.includes(JSON.stringify([E, D, 'LEITURA', 'PED-7', null])));
  assert.ok(b.sqls.includes('BEGIN') && b.sqls.includes('COMMIT'));
  assert.equal(logs.at(-1), 'ELIMINACAO elim-1 escopo=LEITURA originais=1 extracoes=1 evidencias=4 importacoes=1');
  assert.equal(b.sqls.at(-1), 'END');

  b = bancoFalso({ eliminar: null }); logs = [];
  assert.deepEqual(await executar([...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'PED-7'], {}, { ...b, log: t => logs.push(t) }), { modo: 'APLICAR', eliminacao: null });
  assert.ok(logs.at(-1).startsWith('SEM_MUDANCA'));
});

test('executar: sem 157, alvo de outra empresa e recusa do banco param com código 1 e fecham a conexão', async () => {
  const falha = async (opcoes, argv, padrao) => {
    const b = bancoFalso(opcoes);
    await assert.rejects(executar(argv, {}, { ...b, log: () => {} }), e => e instanceof Parada && e.codigo === 1 && padrao.test(e.saida));
    assert.equal(b.sqls.at(-1), 'END');
    return b;
  };
  await falha({ instalada: false }, [...base, '--documento', D], /^MIGRATION_157_AUSENTE/);
  await falha({ documentoDaImportacao: null }, [...base, '--importacao', I], /^IMPORTACAO_NAO_ENCONTRADA/);
  await falha({ estado: null }, [...base, '--documento', D], /^DOCUMENTO_NAO_ENCONTRADO/);
  const b = await falha({ eliminar: Object.assign(new Error('Leitura em andamento: x'), { code: 'P0001' }) },
    [...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'PED-7'], /^RECUSADO LEITURA_EM_ANDAMENTO$/);
  assert.ok(b.sqls.includes('ROLLBACK'));
});

test('executar: identidade recusada para antes de qualquer leitura', async () => {
  const b = bancoFalso();
  b.ambiente.identidade = () => { throw new Error('BANCO'); };
  await assert.rejects(executar([...base, '--documento', D], {}, { ...b, log: () => {} }), e => e instanceof Parada && /^IDENTIDADE_RECUSADA BANCO/.test(e.saida));
  assert.deepEqual(b.sqls, ['IDENTIDADE', 'END']);
});
