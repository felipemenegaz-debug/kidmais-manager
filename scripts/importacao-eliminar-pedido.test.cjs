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

function bancoFalso({ instalada = true, tem158 = false, concluidas = 0, estado = {}, eliminar = 'elim-1', documentoDaImportacao = D, commit = null, falhaEm = null } = {}) {
  const sqls = [];
  class Client {
    constructor() { this.ouvintes = {}; }
    on(evento, fn) { this.ouvintes[evento] = fn; sqls.push('ON ' + evento); }
    async connect() {}
    async end() { sqls.push('END'); }
    async query(sql, params = []) {
      sqls.push(sql.split(/\s+/).slice(0, 3).join(' '));
      if (falhaEm && sql.startsWith(falhaEm)) throw Object.assign(new Error('falha em ' + falhaEm), { code: '42501', severity: 'ERROR' });
      if (sql === 'IDENTIDADE') return { rows: [{ ok: true }] };
      if (sql.includes('to_regprocedure')) return { rows: [{ ok: instalada, tem158 }] };
      // Como o pg na queda: emite 'error' no cliente (sem ouvinte, derrubaria o processo) e rejeita a consulta.
      if (sql === 'COMMIT' && commit) { if (!commit.code || !commit.severity) { assert.ok(this.ouvintes.error, 'ouvinte de error registrado'); this.ouvintes.error(commit); } throw commit; }
      if (sql.includes('kidmais_158_importacao_concluida')) { assert.ok(tem158, 'sem a 158 a função dela não existe'); sqls.push('ESTADO_158'); }
      if (sql.includes('FROM ia_importacoes WHERE id')) return { rows: documentoDaImportacao ? [{ documento_id: documentoDaImportacao }] : [] };
      if (sql.includes('kidmais_157_concluida')) return { rows: estado === null ? [] : [{ id: params[0], status: 'LIDO', eliminado_em: null, concluida: false,
        originais_vivos: 1, originais_eliminados: 0, extracoes_vivas: 1, evidencias: 4, importacoes_abertas: 1, eliminacoes_anteriores: 0,
        concluidas_com_leitura: sql.includes('kidmais_158_importacao_concluida') ? concluidas : 0, ...estado }] };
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
  assert.deepEqual(b.sqls, ['ON error', 'IDENTIDADE', 'END']);
});

test('P2 do recorte A4: com a 158, a prévia conta a concluída que ainda guarda a leitura revisada; sem a 158, nem consulta', async () => {
  // Documento concluído: nada aberto, só a leitura revisada guardada na importação concluída.
  const concluido = { status: 'IMPORTADO', concluida: true, originais_vivos: 1, extracoes_vivas: 0, evidencias: 0, importacoes_abertas: 0 };
  let b = bancoFalso({ tem158: true, concluidas: 1, estado: concluido });
  let logs = [];
  await executar([...base, '--documento', D], {}, { ...b, log: t => logs.push(t) });
  assert.ok(logs[0].includes('importacoes_concluidas_com_leitura=1') && logs[0].endsWith('migration_158=SIM'));
  assert.ok(logs.includes('PREVISAO LEITURA: extracoes=0 evidencias=0 importacoes_abertas=0 importacoes_concluidas_com_leitura=1; original fica'),
    'a prévia não mostra zero quando aplicar apagaria a leitura revisada');
  assert.ok(logs.some(l => l.startsWith('PREVISAO TUDO:') && l.endsWith('importacoes_concluidas_com_leitura=1')));

  // Transição 157 → 158: o mesmo documento, antes da 158, não tem o que a eliminação apagaria nas importações.
  b = bancoFalso({ tem158: false, estado: concluido }); logs = [];
  await executar([...base, '--documento', D], {}, { ...b, log: t => logs.push(t) });
  assert.ok(logs[0].includes('importacoes_concluidas_com_leitura=0') && logs[0].endsWith('migration_158=NAO'));
  assert.ok(!b.sqls.includes('ESTADO_158'), 'sem a 158 a função dela não é citada');
  b = bancoFalso({ tem158: true, concluidas: 1, estado: concluido });
  await executar([...base, '--documento', D], {}, { ...b, log: () => {} });
  assert.equal(b.sqls.filter(q => q.startsWith('SELECT d.id::text,')).length, 1, 'r1 P2: abertas e concluídas na mesma leitura');
  assert.ok(b.sqls.includes('ESTADO_158'));
});

test('P2 do recorte A4: conexão perdida no COMMIT sai INDETERMINADO com o id; recusa do servidor no COMMIT continua RECUSADO', async () => {
  const aplicar = [...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'PED-7'];
  let b = bancoFalso({ commit: Object.assign(new Error('Connection terminated unexpectedly'), {}) });
  await assert.rejects(executar(aplicar, {}, { ...b, log: () => {} }),
    e => e instanceof Parada && e.codigo === 1 && /^INDETERMINADO eliminacao=elim-1: .*ia_eliminacoes/.test(e.saida));
  assert.ok(!b.sqls.includes('ROLLBACK'), 'sem conexão não há rollback a fazer');
  assert.equal(b.sqls[0], 'ON error', 'r1 P2: ouvinte antes de conectar');
  assert.equal(b.sqls.at(-1), 'END');

  b = bancoFalso({ eliminar: null, commit: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
  await assert.rejects(executar(aplicar, {}, { ...b, log: () => {} }), e => e instanceof Parada && /^INDETERMINADO sem eliminação/.test(e.saida));
  b = bancoFalso({ commit: Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }) });
  await assert.rejects(executar(aplicar, {}, { ...b, log: () => {} }), e => e instanceof Parada && /^INDETERMINADO eliminacao=elim-1/.test(e.saida), 'EPIPE tem 5 letras, mas não é SQLSTATE');

  b = bancoFalso({ commit: Object.assign(new Error('could not serialize'), { code: '40001', severity: 'ERROR' }) });
  await assert.rejects(executar(aplicar, {}, { ...b, log: () => {} }), e => e instanceof Parada && e.saida === 'RECUSADO ERRO_BANCO 40001');
  assert.ok(b.sqls.includes('ROLLBACK'));
});

test('r2 P2 do recorte A4: argumento solto recusa antes de conectar (LEITURA sem --escopo não vira TUDO)', async () => {
  const aplicar = [...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'PED-7'];
  parada([...aplicar, 'LEITURA'], /^ARGUMENTO_SOLTO na posição 10/);
  parada(['LEITURA', ...aplicar], /^ARGUMENTO_SOLTO na posição 1/);
  parada([...base, '--documento', D, 'extra'], /^ARGUMENTO_SOLTO/);
  parada([...aplicar, '--escopo', 'LEITURA', 'TUDO'], /^ARGUMENTO_SOLTO/);
  assert.equal(lerArgumentos([...aplicar, '--escopo', 'LEITURA']).escopo, 'LEITURA');
  assert.equal(lerArgumentos(['--aplicar-autorizado', ...base, '--pedido', 'PED-7', '--documento', D]).escopo, 'TUDO', 'a flag sem valor em qualquer posição');
  const b = bancoFalso();
  await assert.rejects(executar([...aplicar, 'LEITURA'], {}, { ...b, log: () => {} }), e => e instanceof Parada && e.codigo === 2 && /^ARGUMENTO_SOLTO/.test(e.saida));
  assert.deepEqual(b.sqls, [], 'nenhuma conexão aberta');
});

test('r2 P2 do recorte A4: COMMIT com SQLSTATE de desfecho desconhecido sai INDETERMINADO com o id, sem ROLLBACK', async () => {
  const aplicar = [...base, '--documento', D, '--aplicar-autorizado', '--pedido', 'PED-7'];
  for (const [code, severity] of [['08007', 'FATAL'], ['40003', 'ERROR'], ['08006', 'ERROR'], ['57P01', 'FATAL'], ['XX000', 'PANIC'], ['XX000', 'FATAL'], ['XX000', 'PÂNICO'], ['40001', 'ERRO'], ['40001', undefined]]) {
    const b = bancoFalso({ commit: Object.assign(new Error('desfecho desconhecido'), { code, severity }) });
    await assert.rejects(executar(aplicar, {}, { ...b, log: () => {} }),
      e => e instanceof Parada && /^INDETERMINADO eliminacao=elim-1: desfecho do COMMIT desconhecido; .*ia_eliminacoes/.test(e.saida), code + '/' + severity);
    assert.ok(!b.sqls.includes('ROLLBACK'), code + ': desfecho desconhecido não faz rollback');
  }
  for (const code of ['40001', '40P01', '23505', 'XX000']) {
    const b = bancoFalso({ commit: Object.assign(new Error('abortada'), { code, severity: 'ERROR' }) });
    await assert.rejects(executar(aplicar, {}, { ...b, log: () => {} }), e => e instanceof Parada && e.saida === 'RECUSADO ERRO_BANCO ' + code, code);
  }
});

test('r2 P3 do recorte A4: documento RECEBIDO há menos de 1 dia, a prévia anuncia a recusa da 157 nos dois escopos', async () => {
  const linhas = [];
  const b = bancoFalso({ estado: { status: 'RECEBIDO', leitura_em_andamento: true } });
  await executar([...base, '--documento', D], {}, { ...b, log: t => linhas.push(t) });
  assert.deepEqual(linhas.filter(l => l.startsWith('PREVISAO')), [
    'PREVISAO TUDO: RECUSARIA LEITURA_EM_ANDAMENTO (documento RECEBIDO há menos de 1 dia); nada seria eliminado',
    'PREVISAO LEITURA: RECUSARIA LEITURA_EM_ANDAMENTO (documento RECEBIDO há menos de 1 dia); nada seria eliminado',
  ]);
  const ok = bancoFalso({ estado: { leitura_em_andamento: false } });
  const l2 = [];
  await executar([...base, '--documento', D], {}, { ...ok, log: t => l2.push(t) });
  assert.match(l2.find(l => l.startsWith('PREVISAO TUDO')), /^PREVISAO TUDO: originais=1 /);
});

test('r3 P3 do recorte A4: falha na identidade ou nos SETs fecha a conexão antes de propagar', async () => {
  for (const falhaEm of ['IDENTIDADE', 'SET lock_timeout', 'SET statement_timeout']) {
    const b = bancoFalso({ falhaEm });
    await assert.rejects(executar([...base, '--documento', D], {}, { ...b, log: () => {} }), /falha em/, falhaEm);
    assert.equal(b.sqls.at(-1), 'END', falhaEm);
    assert.equal(b.sqls.filter(x => x === 'END').length, 1, falhaEm);
  }
  const b = bancoFalso();
  b.ambiente.identidade = () => { throw new Error('outro banco'); };
  await assert.rejects(executar([...base, '--documento', D], {}, { ...b, log: () => {} }), e => e instanceof Parada && /^IDENTIDADE_RECUSADA/.test(e.saida));
  assert.equal(b.sqls.filter(x => x === 'END').length, 1);
});
