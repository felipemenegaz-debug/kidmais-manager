/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';
// Testes sem banco do registro de migrations (vault "Registro de migrations no banco 20261120", §4): ordem de eventos da
// sessão de leitura com cliente falso (pontos 1–7 da r15), argumentos e estáticos. Os casos com PG estão em
// registro-migrations-banco.postgres.test.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {EventEmitter} = require('node:events');
const {createHash} = require('node:crypto');
const r = require('./registro-migrations-banco.cjs');
const gen = require('./migration-generico-production.cjs');

const raiz = path.resolve(__dirname, '..');
const fonte = fs.readFileSync(path.join(__dirname, 'registro-migrations-banco.cjs'), 'utf8');
const erroPg = (code, severity = 'ERROR', message = 'erro ' + code) => Object.assign(new Error(message), {code, severity});

/** Cliente falso: `roteiro(texto, cliente)` devolve o resultado (ou uma promessa); o log guarda tudo o que foi enviado. */
function fabrica(roteiro, opcoes = {}) {
  const clientes = [];
  function Client(cfg) {
    const c = new EventEmitter();
    c.cfg = cfg; c.log = []; c.processID = 1000 + clientes.length; c.destruido = false;
    c.connect = async () => { c.log.push('CONNECT'); if (opcoes.connect) await opcoes.connect(c); };
    c.query = (texto, params) => { c.log.push(texto); return Promise.resolve().then(() => roteiro(texto, c, params)); };
    c.end = () => { c.log.push('END'); return (opcoes.end ? opcoes.end(c) : Promise.resolve()).then(v => { c.emit('end'); return v; }); };
    c.destruir = () => { c.destruido = true; c.log.push('DESTRUIR'); };
    clientes.push(c);
    return c;
  }
  return {Client, clientes};
}
const padrao = texto => {
  if (/^SELECT 'ident'/.test(texto)) return {rows: [{ok: true}]};
  if (texto === 'SHOW transaction_read_only') return {rows: [{transaction_read_only: 'on'}]};
  if (texto === 'SHOW transaction_isolation') return {rows: [{transaction_isolation: 'read committed'}]};
  return {rows: [], rowCount: 0};
};
const ctxDe = (Client, extra = {}) => ({
  raiz, Client, out: () => {}, prazoRollback: 200, prazoDescarte: 200, prazoLiquidacao: 100,
  ambiente: {nome: 'staging', alvo: app => ({application_name: app}), sqlIdentidade: "SELECT 'ident'", identidade: l => assert.ok(l?.ok)},
  ...extra,
});
const enviados = c => c.log.filter(x => typeof x === 'string');
const rollbacks = c => enviados(c).filter(x => x === 'ROLLBACK').length;

test('P0001 só vira FALHOU na instrução marcada; fora dela é erro de verificação', async () => {
  const {Client, clientes} = fabrica(t => { if (t === 'PC' || t === 'AUX') throw erroPg('P0001'); return padrao(t); });
  let v;
  const s1 = await r.abrirSessaoLeitura(ctxDe(Client), 'ESTADO 130', async s => { v = await s.instrucao('POSTCHECK', 'PC', undefined, {ehPostcheck: true}); });
  assert.equal(s1.falha, null); assert.match(v.falhou, /P0001|erro/); assert.equal(rollbacks(clientes[0]), 1);
  const s2 = await r.abrirSessaoLeitura(ctxDe(Client), 'ESTADO 130', async s => { await s.instrucao('AUXILIAR', 'AUX'); });
  assert.deepEqual(s2.falha, {rotulo: 'AUXILIAR', codigo: 'P0001'});
});

test('rejeição 57P01 antes do evento error: PERDIDA na rejeição, zero ROLLBACK, uma falha', async () => {
  const {Client, clientes} = fabrica((t, c) => {
    if (t === 'PC') { setTimeout(() => c.emit('error', erroPg('57P01', 'FATAL')), 5); throw erroPg('57P01', 'FATAL'); }
    return padrao(t);
  });
  const s = await r.abrirSessaoLeitura(ctxDe(Client), 'ESTADO 130', async x => { await x.instrucao('POSTCHECK', 'PC', undefined, {ehPostcheck: true}); });
  assert.deepEqual(s.falha, {rotulo: 'POSTCHECK', codigo: '57P01'});
  assert.equal(rollbacks(clientes[0]), 0);
  assert.equal(r.abrirSessaoLeitura.length >= 3, true);
});

test('evento end antes da rejeição 57P01: rótulo da 1ª observação e código preenchido pela rejeição (ponto 3)', async () => {
  const {Client, clientes} = fabrica((t, c) => {
    if (t === 'PC') return new Promise((_, rej) => { c.emit('end'); setTimeout(() => rej(erroPg('57P01', 'FATAL')), 20); });
    return padrao(t);
  });
  const s = await r.abrirSessaoLeitura(ctxDe(Client), 'ESTADO 130', async x => { await x.instrucao('POSTCHECK', 'PC', undefined, {ehPostcheck: true}); });
  assert.deepEqual(s.falha, {rotulo: 'POSTCHECK', codigo: '57P01'});
  assert.equal(rollbacks(clientes[0]), 0);
});

test('perda sem liquidação da instrução: depois do prazo segue com sqlstate=indisponivel, sem ROLLBACK', async () => {
  const {Client, clientes} = fabrica((t, c) => { if (t === 'PC') { c.emit('end'); return new Promise(() => {}); } return padrao(t); });
  const s = await r.abrirSessaoLeitura(ctxDe(Client), 'ESTADO 130', async x => { await x.instrucao('POSTCHECK', 'PC'); });
  assert.deepEqual(s.falha, {rotulo: 'POSTCHECK', codigo: null});
  assert.match(require('./registro-migrations-banco.cjs').conferirRegistro.toString(), /textoFalha/);
  assert.equal(rollbacks(clientes[0]), 0);
});

test('severidade FATAL com SQLSTATE comum (25P03) marca PERDIDA (ponto 4)', async () => {
  const {Client, clientes} = fabrica(t => { if (t === 'PC') throw erroPg('25P03', 'FATAL'); return padrao(t); });
  const s = await r.abrirSessaoLeitura(ctxDe(Client), 'ESTADO 130', async x => { await x.instrucao('POSTCHECK', 'PC'); });
  assert.deepEqual(s.falha, {rotulo: 'POSTCHECK', codigo: '25P03'});
  assert.equal(rollbacks(clientes[0]), 0);
  assert.equal(r.fatal(erroPg('25P03', 'PANIC')), true);
  assert.equal(r.fatal(Object.assign(new Error('x'), {code: 'EPIPE'})), true, 'erro de socket não é SQLSTATE');
  assert.equal(r.fatal(erroPg('57014')), false);
});

test('ROLLBACK passa do prazo: FIM local=rollback_timeout, socket destruído, nada reenviado (ponto 5)', async () => {
  const {Client, clientes} = fabrica(t => (t === 'ROLLBACK' ? new Promise(() => {}) : padrao(t)));
  const s = await r.abrirSessaoLeitura(ctxDe(Client), 'ESTADO 131', async x => { await x.instrucao('POSTCHECK', 'PC'); });
  assert.deepEqual(s.falha, {rotulo: 'FIM', codigo: 'local=rollback_timeout'});
  assert.equal(clientes[0].destruido, true);
  assert.equal(rollbacks(clientes[0]), 1);
  assert.ok(!clientes[0].log.includes('END'), 'sem end depois de destruir');
});

test('ROLLBACK rejeitado com código comum: FIM <código>, sem segundo ROLLBACK', async () => {
  const {Client, clientes} = fabrica(t => { if (t === 'ROLLBACK') throw erroPg('XX000'); return padrao(t); });
  const s = await r.abrirSessaoLeitura(ctxDe(Client), 'ESTADO 131', async x => { await x.instrucao('POSTCHECK', 'PC'); });
  assert.deepEqual(s.falha, {rotulo: 'FIM', codigo: 'XX000'});
  assert.equal(rollbacks(clientes[0]), 1);
});

test('fechamento normal não é perda; descarte rejeitado ou fora do prazo vira FIM', async () => {
  const ok = fabrica(padrao);
  const s0 = await r.abrirSessaoLeitura(ctxDe(ok.Client), 'ESTADO 131', async x => { await x.instrucao('POSTCHECK', 'PC'); });
  assert.equal(s0.falha, null); assert.equal(s0.conexao, 'ENCERRANDO');
  const rej = fabrica(padrao, {end: () => Promise.reject(new Error('end falhou'))});
  const s1 = await r.abrirSessaoLeitura(ctxDe(rej.Client), 'ESTADO 130', async x => { await x.instrucao('POSTCHECK', 'PC'); });
  assert.deepEqual(s1.falha, {rotulo: 'FIM', codigo: null}); assert.equal(rollbacks(rej.clientes[0]), 1);
  const lento = fabrica(padrao, {end: () => new Promise(() => {})});
  const s2 = await r.abrirSessaoLeitura(ctxDe(lento.Client), 'ESTADO 130', async x => { await x.instrucao('POSTCHECK', 'PC'); });
  assert.deepEqual(s2.falha, {rotulo: 'FIM', codigo: 'local=descarte_timeout'}); assert.equal(lento.clientes[0].destruido, true);
});

test('erro do descarte nunca preenche o código de uma falha anterior (Astra r1 código, P2)', async () => {
  // Perda sem liquidação (código vazio) e depois o end rejeita com 08006: a falha continua POSTCHECK sem código.
  const a = fabrica((t, c) => { if (t === 'PC') { c.emit('end'); return new Promise(() => {}); } return padrao(t); }, {end: () => Promise.reject(erroPg('08006', 'FATAL'))});
  const s1 = await r.abrirSessaoLeitura(ctxDe(a.Client), 'ESTADO 130', async x => { await x.instrucao('POSTCHECK', 'PC'); });
  assert.deepEqual(s1.falha, {rotulo: 'POSTCHECK', codigo: null});
  // Mesmo com o evento error emitido durante o fechamento.
  const b = fabrica((t, c) => { if (t === 'PC') { c.emit('end'); return new Promise(() => {}); } return padrao(t); },
    {end: c => { c.emit('error', erroPg('57P01', 'FATAL')); return Promise.resolve(); }});
  const s2 = await r.abrirSessaoLeitura(ctxDe(b.Client), 'ESTADO 130', async x => { await x.instrucao('POSTCHECK', 'PC'); });
  assert.deepEqual(s2.falha, {rotulo: 'POSTCHECK', codigo: null});
  // ROLLBACK rejeitado depois de uma falha comum também não sobrescreve nem preenche.
  const d = fabrica(t => { if (t === 'AUX') throw erroPg('42P01'); if (t === 'ROLLBACK') throw erroPg('XX000'); return padrao(t); });
  const s3 = await r.abrirSessaoLeitura(ctxDe(d.Client), 'ESTADO 130', async x => { await x.instrucao('AUXILIAR', 'AUX'); });
  assert.deepEqual(s3.falha, {rotulo: 'AUXILIAR', codigo: '42P01'});
});

test('rótulo fixado antes da pausa e FIM depois do último resultado (P2-1 da r14)', async () => {
  const vistos = [];
  const {Client} = fabrica(padrao);
  await r.abrirSessaoLeitura(ctxDe(Client, {ganchos: {antesDe: i => vistos.push(i.rotulo)}}), 'ESTADO 130', async x => {
    await x.instrucao('SENTINELAS', 'S'); await x.instrucao('POSTCHECK', 'PC');
  });
  assert.deepEqual(vistos, ['CONEXAO', 'IDENTIDADE', 'BEGIN', 'SHOW', 'SHOW', 'SET', 'SET', 'SET', 'SET', 'SENTINELAS', 'POSTCHECK', 'FIM']);
});

test('erro no BEGIN: sem ROLLBACK, cliente fechado', async () => {
  const {Client, clientes} = fabrica(t => { if (t.startsWith('BEGIN')) throw erroPg('42601'); return padrao(t); });
  const s = await r.abrirSessaoLeitura(ctxDe(Client), 'ESTADO 130', async () => {});
  assert.deepEqual(s.falha, {rotulo: 'BEGIN', codigo: '42601'});
  assert.equal(rollbacks(clientes[0]), 0); assert.ok(clientes[0].log.includes('END'));
});

test('READ ONLY e isolamento conferidos antes de qualquer leitura', async () => {
  const rw = fabrica(t => (t === 'SHOW transaction_read_only' ? {rows: [{transaction_read_only: 'off'}]} : padrao(t)));
  const s1 = await r.abrirSessaoLeitura(ctxDe(rw.Client), 'REGISTRO', async x => { await x.instrucao('SONDAGEM', 'X'); });
  assert.equal(s1.recusa, 'LEITURA_NAO_READ_ONLY'); assert.ok(!rw.clientes[0].log.includes('X'));
  const rr = fabrica(t => (t === 'SHOW transaction_isolation' ? {rows: [{transaction_isolation: 'repeatable read'}]} : padrao(t)));
  const s2 = await r.abrirSessaoLeitura(ctxDe(rr.Client), 'REGISTRO', async x => { await x.instrucao('SONDAGEM', 'X'); });
  assert.equal(s2.recusa, 'LEITURA_ISOLAMENTO_INVALIDO'); assert.ok(!rr.clientes[0].log.includes('X'));
});

test('diagnóstico publica cada sessão só depois do descarte dela', async () => {
  const eventos = [];
  const {Client} = fabrica((t, c) => {
    if (/pg_try_advisory_xact_lock/.test(t)) return {rows: [{ok: true}]};
    if (/to_regclass\('public.operacao_migration_tentativas'\)::text/.test(t)) return {rows: [{tabela: null}]};
    if (/estado-13[01]/.test(t)) return {rows: [{c0: false, c1: false, c2: false, c3: false, c4: false, c5: false, c6: false, c7: false}]};
    void c; return padrao(t);
  }, {end: async c => { eventos.push('END ' + c.processID); }});
  const res = await r.conferirRegistro(ctxDe(Client, {out: t => eventos.push('OUT ' + t)}), {tentativas: ['00000000-0000-4000-8000-000000000001'], ids: ['130', '131']});
  assert.equal(res.codigo, 3);
  const iEnd0 = eventos.indexOf('END 1000'), iOut0 = eventos.findIndex(e => e.startsWith('OUT REGISTRO_AUSENTE'));
  assert.ok(iEnd0 >= 0 && iEnd0 < iOut0, eventos.join('\n'));
  const iEnd1 = eventos.indexOf('END 1001'), iOut1 = eventos.findIndex(e => e.startsWith('OUT ESTADO 130'));
  assert.ok(iEnd1 < iOut1);
  assert.ok(res.linhas.includes('REGISTRO_AUSENTE tentativa=00000000-0000-4000-8000-000000000001'));
});

test('argumentos: escopo de ids, 129 só nos três modos, --aplicar-129 recusado', () => {
  const u = '00000000-0000-4000-8000-000000000000';
  const recusa = a => { try { r.modo(a); return null; } catch (e) { return e.saida ?? e.message; } };
  assert.equal(recusa(['--ambiente', 'staging', '--aplicar-129']), 'ID_FORA_DO_REGISTRO 129');
  assert.equal(recusa(['--ambiente', 'staging', '--aplicar-129-autorizado', '--backup', 'abcdef']), 'ID_FORA_DO_REGISTRO 129');
  for (const id of ['060', '124', '128', '199']) {
    assert.equal(recusa(['--ambiente', 'staging', `--conferir-${id}`]), 'ID_FORA_DO_REGISTRO ' + id);
    assert.equal(recusa(['--ambiente', 'staging', '--conferir-tentativa', id, '--tentativa', u]), 'ID_FORA_DO_REGISTRO ' + id);
  }
  assert.equal(recusa(['--ambiente', 'staging', '--conferir-129']), 'ID_FORA_DO_REGISTRO 129');
  assert.equal(r.modo(['--ambiente', 'staging', '--conferir-tentativa', '129', '--tentativa', u]).id, '129');
  assert.equal(r.modo(['--ambiente', 'staging', '--concluir-verificacao', '129', '--tentativa', u]).id, '129');
  assert.equal(r.modo(['--ambiente', 'production', '--aplicar-129-bootstrap-autorizado', '--backup', 'snapshot 21/11']).modo, 'bootstrap');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-130-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-130-autorizado', '--backup', 'x']), /BACKUP_INVALIDO/);
  assert.match(recusa(['--conferir-130']), /AMBIENTE_OBRIGATORIO/);
  assert.match(recusa(['--ambiente', 'staging', '--arquivar-tentativa', '130', '--tentativa', u, '--motivo', 'curto']), /MOTIVO_INVALIDO/);
  assert.match(recusa(['--ambiente', 'staging', '--conferir-tentativa', '130', '--tentativa', 'nao-uuid']), /TENTATIVA_INVALIDA/);
});

test('161: portão de deploy obrigatório (Astra r2 do link do cliente: exportação de build sem as tabelas da 161 responde 503)', () => {
  const recusa = args => { try { r.modo(args); } catch (e) { return String(e.message); } return 'ACEITOU'; };
  const B = ['--backup', 'snapshot 15/12 staging'], P = 'web dep-a LIVE + worker dep-b LIVE com o inventário 161; antigos encerrados';
  assert.equal(r.PORTOES['161'].set, "SET LOCAL kidmais.portao_161 = 'codigo-com-inventario-161-live'");
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-161-autorizado', ...B]), /^PORTAO_OBRIGATORIO 161/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-161-autorizado', ...B, '--portao-160', P]), /^PORTAO_OBRIGATORIO 161/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-160-autorizado', ...B, '--portao-161', P]), /^PORTAO_OBRIGATORIO 160/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-161-autorizado', ...B, '--portao-161', P]), {ambiente: 'production', modo: 'aplicar', id: '161', backup: B[1], portao: P});
  const mig = fs.readFileSync(path.resolve(__dirname, '..', 'database/migrations/20261214_161_area_familia_link_cliente.sql'), 'utf8');
  assert.ok(mig.includes("IF current_setting('kidmais.portao_161', true) IS DISTINCT FROM 'codigo-com-inventario-161-live' THEN"));
});

test('163: portão de deploy obrigatório (build sem o conjunto 163 responde 503 no módulo Festa)', () => {
  const recusa = args => { try { r.modo(args); } catch (e) { return String(e.message); } return 'ACEITOU'; };
  const B = ['--backup', 'snapshot 16/12 staging'], P = 'web dep-a LIVE + worker dep-b LIVE com o conjunto 163; antigos encerrados';
  assert.equal(r.PORTOES['163'].set, "SET LOCAL kidmais.portao_163 = 'codigo-com-conjunto-163-live'");
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-163-autorizado', ...B]), /^PORTAO_OBRIGATORIO 163/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-163-autorizado', ...B, '--portao-161', P]), /^PORTAO_OBRIGATORIO 163/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-161-autorizado', ...B, '--portao-163', P]), /^PORTAO_OBRIGATORIO 161/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-163-autorizado', ...B, '--portao-163', P]), {ambiente: 'production', modo: 'aplicar', id: '163', backup: B[1], portao: P});
  // Independente da 161 e da 162 (que não estão em production): a antecessora é a 160.
  assert.equal(r.ANTECESSORA['163'], '160'); assert.ok(r.ORDEM.includes('163'));
  const mig = fs.readFileSync(path.resolve(__dirname, '..', 'database/migrations/20261216_163_ocupa_por_festa.sql'), 'utf8');
  assert.ok(mig.includes("IF current_setting('kidmais.portao_163', true) IS DISTINCT FROM 'codigo-com-conjunto-163-live' THEN"));
});

test('163: corpo divergente da 019 e da 163 = ESTADO_PARCIAL_REVISAR sem reserva (Astra r1); com o da 019, pronta; com o da 163, presente', () => {
  const estado = (novo, origem, sobrecarga = false) => gen.lerEstado('163', {c0: novo, o0: origem, p0: sobrecarga});
  assert.deepEqual(r.classificar('163', estado(false, false), undefined), {texto: 'ESTADO_PARCIAL_REVISAR 163 origem fora do formato corpo 019 de kidmais019_ocupa', codigo: 1});
  assert.deepEqual(r.classificar('163', estado(false, true), undefined), {texto: 'PRONTA_PARA_APLICAR 163', codigo: 0, reserva: true});
  // Sobrecarga ao lado da (uuid) correta (Astra r2), com o corpo da 019 ou o da 163: nem reserva, nem postcheck aprovado.
  for (const novo of [false, true]) assert.deepEqual(r.classificar('163', estado(novo, !novo, true), novo ? {situacao: 'CONCLUIDA'} : undefined, {aprovado: true}),
    {texto: 'ESTADO_PARCIAL_REVISAR 163 sobra sobrecarga de kidmais019_ocupa', codigo: 1});
  assert.deepEqual(r.classificar('163', estado(true, false), {situacao: 'CONCLUIDA'}, {aprovado: true}), {texto: 'JA_APLICADA_POSTCHECK_PASS 163', codigo: 0});
});

test('165: as três definições de antes = pronta; as três da 165 = presente; mistura, deriva ou sobrecarga = ESTADO_PARCIAL_REVISAR sem reserva', () => {
  const estado = (novas, antigas, sobra = false) => gen.lerEstado('165', {c0: novas[0], c1: novas[1], c2: novas[2], o0: antigas[0], o1: antigas[1], o2: antigas[2], p0: sobra, p1: false, p2: false});
  const [S, N] = [[true, true, true], [false, false, false]], uma = [true, false, false], outras = [false, true, true];
  assert.deepEqual(r.classificar('165', estado(N, S), undefined), {texto: 'PRONTA_PARA_APLICAR 165', codigo: 0, reserva: true});
  assert.deepEqual(r.classificar('165', estado(S, N), {situacao: 'CONCLUIDA'}, {aprovado: true}), {texto: 'JA_APLICADA_POSTCHECK_PASS 165', codigo: 0});
  for (const ruim of [estado(uma, outras), estado(outras, uma), estado(N, outras), estado(N, S, true), estado(S, N, true)]) {
    const c = r.classificar('165', ruim, undefined);
    assert.match(c.texto, /^ESTADO_PARCIAL_REVISAR 165 /); assert.equal(c.codigo, 1); assert.ok(!c.reserva);
  }
});

test('160: portão de deploy obrigatório (Astra r1 da fidelidade 3b: build sem a assinatura de Festa da 160 responde 503)', () => {
  const recusa = a => { try { r.modo(a); return null; } catch (e) { return e.saida ?? e.message; } };
  const B = ['--backup', 'snapshot 13/12 staging'], P = 'web dep-a LIVE + worker dep-b LIVE com a assinatura 160; antigos encerrados';
  assert.equal(r.PORTOES['160'].flag, '--portao-160');
  assert.equal(r.PORTOES['160'].set, "SET LOCAL kidmais.portao_160 = 'codigo-com-assinatura-160-live'");
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-160-autorizado', ...B]), /^PORTAO_OBRIGATORIO 160/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-160-autorizado', ...B, '--portao-135', P]), /^PORTAO_OBRIGATORIO 160/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-160-autorizado', ...B, '--portao-160', 'curto']), /PORTAO_INVALIDO/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-159-autorizado', ...B, '--portao-160', P]), /ARGUMENTOS_RECUSADOS/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-160-autorizado', ...B, '--portao-160', P]), {ambiente: 'production', modo: 'aplicar', id: '160', backup: B[1], portao: P});
  // A migration recusa sem a declaração na mesma sessão (o literal do SET é o que ela confere).
  const mig = fs.readFileSync(path.resolve(__dirname, '..', 'database/migrations/20261213_160_lembrete_aniversario.sql'), 'utf8');
  assert.ok(mig.includes("IF current_setting('kidmais.portao_160', true) IS DISTINCT FROM 'codigo-com-assinatura-160-live' THEN"));
});

test('135: portão de deploy obrigatório no argumento (sem ele recusa antes de conectar); outros ids não aceitam portão', async () => {
  const recusa = a => { try { r.modo(a); return null; } catch (e) { return e.saida ?? e.message; } };
  const B = ['--backup', 'snapshot 24/11 staging'], P = 'web dep-a LIVE + worker dep-b LIVE; antigos encerrados 06:10Z';
  assert.deepEqual(Object.keys(r.PORTOES), ['135', '160', '161', '163']);
  assert.equal(r.PORTOES['135'].set, "SET LOCAL kidmais.portao_135 = 'deploy-novo-live-sem-gravador-antigo'");
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-135-autorizado', ...B]), /^PORTAO_OBRIGATORIO 135/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-135-autorizado', ...B, '--portao-134', P]), /^PORTAO_OBRIGATORIO 135/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-135-autorizado', ...B, '--portao-135']), /^PORTAO_OBRIGATORIO 135/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-135-autorizado', ...B, '--portao-135', 'curto']), /PORTAO_INVALIDO/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-135-autorizado', ...B, '--portao-135', P + '\n']), /PORTAO_INVALIDO/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-135-autorizado', '--portao-135', P, ...B]), /BACKUP_OBRIGATORIO/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-134-autorizado', ...B, '--portao-135', P]), /ARGUMENTOS_RECUSADOS/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-135-autorizado', ...B, '--portao-135', P]), {ambiente: 'production', modo: 'aplicar', id: '135', backup: B[1], portao: P});
  assert.equal(r.modo(['--ambiente', 'staging', '--aplicar-134-autorizado', ...B]).portao, undefined);
  assert.equal(r.ANTECESSORA['135'], '134');
  // A 136 também segue a 134 (independente da 135, como 132 e 133 em relação à 131) e não tem portão.
  assert.equal(r.ANTECESSORA['136'], '134'); assert.equal(r.PORTOES['136'], undefined); assert.deepEqual(Object.keys(r.PORTOES), ['135', '160', '161', '163']);
  // A 138 (unidades por empresa) segue a 136 só por ordem e não tem portão.
  assert.equal(r.ANTECESSORA['138'], '136'); assert.equal(r.PORTOES['138'], undefined);
  // A 139 (regime de unidades, ativação fechada) exige a 138 no registro e também não tem portão.
  assert.equal(r.ANTECESSORA['139'], '138'); assert.equal(r.PORTOES['139'], undefined);
  // A 140 (composição das unidades no regime) exige a 139 no registro, sem portão.
  assert.equal(r.ANTECESSORA['140'], '139'); assert.equal(r.PORTOES['140'], undefined);
  // A 143 (agenda H-2) segue a 136, sem portão; vem depois da 138 e da 139 na ORDEM; 137, 141 e 142 não estão no registro.
  assert.equal(r.ANTECESSORA['143'], '136'); assert.equal(r.PORTOES['143'], undefined); assert.deepEqual(r.ORDEM.slice(-48, -44), ['138', '139', '140', '143']);
  for (const id of ['137', '141', '142']) { assert.ok(!r.ORDEM.includes(id), id); assert.equal(r.ANTECESSORA[id], undefined, id); }
  // A 144 (áudio do Wall-e) segue a 143 só por ordem, vem antes da 145 na ORDEM e não tem portão.
  assert.equal(r.ANTECESSORA['144'], '143'); assert.equal(r.PORTOES['144'], undefined); assert.equal(r.ORDEM.at(-44), '144');
  // A 145 (comprovante do sinal) segue a 136, sem portão; a 147 (Meta CAPI) e a 149 (origem CONVITE_GESTAO) seguem a 145, sem portão, e vêm nessa ordem logo antes da 150 na ORDEM.
  assert.equal(r.ANTECESSORA['145'], '136'); assert.equal(r.PORTOES['145'], undefined); assert.equal(r.ORDEM.at(-43), '145');
  assert.equal(r.ANTECESSORA['147'], '145'); assert.equal(r.PORTOES['147'], undefined); assert.equal(r.ORDEM.at(-42), '147');
  assert.equal(r.ANTECESSORA['149'], '145'); assert.equal(r.PORTOES['149'], undefined); assert.equal(r.ORDEM.at(-41), '149');
  assert.match(recusa(['--ambiente', 'production', '--aplicar-147', ...B]), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-147-autorizado', ...B]), {ambiente: 'production', modo: 'aplicar', id: '147', backup: B[1]});
  // A 150 (D1: bloqueio só da principal no regime) exige a 140 no registro, sem portão, e vem logo antes da 148 na ORDEM.
  assert.equal(r.ANTECESSORA['150'], '140'); assert.equal(r.PORTOES['150'], undefined); assert.equal(r.ORDEM.at(-40), '150');
  // A 148 (follow-up comercial pelo MCP) chega depois da 150 (ordem de chegada do inventário, não a do nome), segue a 150 só por
  // ordem, sem portão, e vem logo antes da 151 na ORDEM; o aplicar dela é o mesmo das outras (--aplicar-148-autorizado com backup).
  assert.equal(r.ANTECESSORA['148'], '150'); assert.equal(r.PORTOES['148'], undefined); assert.equal(r.ORDEM.at(-39), '148');
  assert.deepEqual(r.ORDEM.slice(-43, -38), ['145', '147', '149', '150', '148']);
  assert.match(recusa(['--ambiente', 'production', '--aplicar-148', ...B]), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-148-autorizado', ...B]), {ambiente: 'production', modo: 'aplicar', id: '148', backup: B[1]});
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--conferir-148']), {ambiente: 'staging', modo: 'conferir-id', id: '148'});
  // A 151 (fechamento negociado, dados) segue a 148 só por ordem da promoção (a 147 é conferida pelo precheck), sem portão, e vem
  // antes da 152, da 153, da 146, da 154, da 155 e da 156 na ORDEM; o aplicar dela é o mesmo das outras (--aplicar-151-autorizado com backup).
  assert.equal(r.ANTECESSORA['151'], '148'); assert.equal(r.PORTOES['151'], undefined); assert.equal(r.ORDEM.at(-38), '151');
  assert.deepEqual(r.ORDEM.slice(-39), [ '148', '151', '152', '153', '146', '154', '155', '156', '157', '158', '159', '160', '161', '162', '163', '164', '165', '167', '168', '169', '166', '170', '172', '171', '173', '177', '176', '178', '180', '175', '181', '182', '183', '185', '186', '187', '188', '189', '190']);
  assert.match(recusa(['--ambiente', 'production', '--aplicar-151', ...B]), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-151-autorizado', ...B]), {ambiente: 'production', modo: 'aplicar', id: '151', backup: B[1]});
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--conferir-151']), {ambiente: 'staging', modo: 'conferir-id', id: '151'});
  assert.equal(r.ANTECESSORA['152'], '151'); assert.equal(r.PORTOES['152'], undefined); assert.equal(r.ORDEM.at(-37), '152');
  assert.match(recusa(['--ambiente', 'production', '--aplicar-152', ...B]), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-152-autorizado', ...B]), {ambiente: 'production', modo: 'aplicar', id: '152', backup: B[1]});
  // A 153 (promoções de pagamento) segue a 152 só por ordem da promoção, sem portão, e vem logo antes da 146 na ORDEM (antes da 146, da 154, da 155 e da 156).
  assert.equal(r.ANTECESSORA['153'], '152'); assert.equal(r.PORTOES['153'], undefined); assert.equal(r.ORDEM.at(-36), '153');
  assert.match(recusa(['--ambiente', 'production', '--aplicar-153', ...B]), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-153-autorizado', ...B]), {ambiente: 'production', modo: 'aplicar', id: '153', backup: B[1]});
  // A 146 (reserva ao liberar, F4a) chega depois da 153 (ordem de chegada) e tem a 150 como antecessora (troca corpos da 131 e da 139), sem portão;
  // vem logo antes da 154, da 155 e da 156; o aplicar dela é o mesmo das outras (--aplicar-146-autorizado com backup).
  assert.equal(r.ANTECESSORA['146'], '150'); assert.equal(r.PORTOES['146'], undefined); assert.equal(r.ORDEM.at(-35), '146');
  assert.match(recusa(['--ambiente', 'production', '--aplicar-146', ...B]), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-146-autorizado', ...B]), {ambiente: 'production', modo: 'aplicar', id: '146', backup: B[1]});
  // A 155 (sites da página embutida) segue a 146 só por ordem da promoção (usa só empresas, conferida pelo precheck), sem portão, e vem logo antes da 156 na ORDEM.
  assert.equal(r.ANTECESSORA['155'], '146'); assert.equal(r.PORTOES['155'], undefined); assert.equal(r.ORDEM.at(-33), '155');
  assert.match(recusa(['--ambiente', 'production', '--aplicar-155', ...B]), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-155-autorizado', ...B]), {ambiente: 'production', modo: 'aplicar', id: '155', backup: B[1]});
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--conferir-146']), {ambiente: 'staging', modo: 'conferir-id', id: '146'});
  // A 154 (promoção no pacote, fase 2) tem a 153 como antecessora (sucessora de postcheck dela) e chega depois da 146, sem portão.
  assert.equal(r.ANTECESSORA['154'], '153'); assert.equal(r.PORTOES['154'], undefined); assert.equal(r.ORDEM.at(-34), '154');
  assert.match(recusa(['--ambiente', 'production', '--aplicar-154', ...B]), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-154-autorizado', ...B]), {ambiente: 'production', modo: 'aplicar', id: '154', backup: B[1]});
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--conferir-154']), {ambiente: 'staging', modo: 'conferir-id', id: '154'});
  // A 156 (área da família, várias festas) tem a 154 como antecessora, sem portão, e vem depois da 155 (antes da 157).
  assert.equal(r.ANTECESSORA['156'], '154'); assert.equal(r.PORTOES['156'], undefined); assert.equal(r.ORDEM.at(-32), '156');
  assert.match(recusa(['--ambiente', 'production', '--aplicar-156', ...B]), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-156-autorizado', ...B]), {ambiente: 'production', modo: 'aplicar', id: '156', backup: B[1]});
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--conferir-156']), {ambiente: 'staging', modo: 'conferir-id', id: '156'});
  // A 157 (eliminação controlada da importação por IA) segue a 155 só por ordem da promoção, sem portão, e vem depois da 156 (antes da 158).
  assert.equal(r.ANTECESSORA['157'], '155'); assert.equal(r.PORTOES['157'], undefined); assert.equal(r.ORDEM.at(-31), '157');
  assert.match(recusa(['--ambiente', 'production', '--aplicar-157', ...B]), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-157-autorizado', ...B]), {ambiente: 'production', modo: 'aplicar', id: '157', backup: B[1]});
  // A 158 (leitura revisada da importação concluída) tem a 157 como antecessora, sem portão.
  assert.equal(r.ANTECESSORA['158'], '157'); assert.equal(r.PORTOES['158'], undefined); assert.equal(r.ORDEM.at(-30), '158');
  assert.match(recusa(['--ambiente', 'production', '--aplicar-158', ...B]), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'production', '--aplicar-158-autorizado', ...B]), {ambiente: 'production', modo: 'aplicar', id: '158', backup: B[1]});
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--conferir-158']), {ambiente: 'staging', modo: 'conferir-id', id: '158'});
  assert.equal(r.ANTECESSORA['159'], '158'); assert.equal(r.PORTOES['159'], undefined); assert.equal(r.ORDEM.at(-29), '159');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-159-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-159-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '159', backup: B[1]});
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--conferir-159']), {ambiente: 'staging', modo: 'conferir-id', id: '159'});
  // A 160 (lembrete de aniversário) segue a 159 por ordem de aplicação, sem portão.
  assert.equal(r.ANTECESSORA['160'], '159'); assert.equal(r.PORTOES['160'].flag, '--portao-160'); assert.equal(r.ORDEM.at(-28), '160');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-160-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-160-autorizado', ...B, '--portao-160', 'web e worker com a assinatura 160 LIVE']), {ambiente: 'staging', modo: 'aplicar', id: '160', backup: B[1], portao: 'web e worker com a assinatura 160 LIVE'});
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--conferir-160']), {ambiente: 'staging', modo: 'conferir-id', id: '160'});
  // A 161 (link do cliente) segue a 160, com portão.
  assert.equal(r.ANTECESSORA['161'], '160'); assert.equal(r.PORTOES['161'].flag, '--portao-161'); assert.equal(r.ORDEM.at(-27), '161');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-161-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-161-autorizado', ...B, '--portao-161', 'web e worker com o inventário 161 LIVE']), {ambiente: 'staging', modo: 'aplicar', id: '161', backup: B[1], portao: 'web e worker com o inventário 161 LIVE'});
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--conferir-161']), {ambiente: 'staging', modo: 'conferir-id', id: '161'});
  // A 162 (atribuição de anúncios) segue a 160, sem portão, independente da 161.
  assert.equal(r.ANTECESSORA['162'], '160'); assert.equal(r.PORTOES['162'], undefined); assert.equal(r.ORDEM.at(-26), '162');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-162-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-162-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '162', backup: B[1]});
  // A 164 (contrato com assinaturas) segue a 162, sem portão.
  assert.equal(r.ANTECESSORA['164'], '162'); assert.equal(r.PORTOES['164'], undefined); assert.equal(r.ORDEM.at(-24), '164');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-164-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-164-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '164', backup: B[1]});
  // A 165 (ordem fixa das junções) segue a 163, sem depender da 164 e sem portão.
  assert.equal(r.ANTECESSORA['165'], '163'); assert.equal(r.PORTOES['165'], undefined); assert.equal(r.ORDEM.at(-23), '165');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-165-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-165-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '165', backup: B[1]});
  // A 167 (equipe da festa, M02-F1) segue a 165; a 166 (de outra frente) chegou depois da 169.
  assert.equal(r.ANTECESSORA['167'], '165'); assert.equal(r.PORTOES['167'], undefined); assert.equal(r.ORDEM.at(-22), '167');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-167-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-167-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '167', backup: B[1]});
  // A 168 (convites da equipe, M02-F2) segue a 167.
  assert.equal(r.ANTECESSORA['168'], '167'); assert.equal(r.PORTOES['168'], undefined); assert.equal(r.ORDEM.at(-21), '168');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-168-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-168-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '168', backup: B[1]});
  // A 169 (regra de equipe por pacote, M02-F1c.1) segue a 168.
  assert.equal(r.ANTECESSORA['169'], '168'); assert.equal(r.PORTOES['169'], undefined); assert.equal(r.ORDEM.at(-20), '169');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-169-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-169-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '169', backup: B[1]});
  // A 166 (baixa automática do Pix das parcelas) chegou depois da 169 (ordem de chegada, como a 148 depois da 150): segue a 169
  // só por ordem, sem portão; não depende da 167, da 168 nem da 169.
  assert.equal(r.ANTECESSORA['166'], '169'); assert.equal(r.PORTOES['166'], undefined); assert.equal(r.ORDEM.at(-19), '166');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-166-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-166-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '166', backup: B[1]});
  // A 170 (recibo da equipe sugerida, M02-F1c.2) chegou depois da 166: segue a 166 só por ordem de chegada (exige a 167 e a 169).
  assert.equal(r.ANTECESSORA['170'], '166'); assert.equal(r.PORTOES['170'], undefined); assert.equal(r.ORDEM.at(-18), '170');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-170-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-170-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '170', backup: B[1]});
  // A 172 (fornecedores da festa, M02-F6) segue a 170, sem portão.
  assert.equal(r.ANTECESSORA['172'], '170'); assert.equal(r.PORTOES['172'], undefined); assert.equal(r.ORDEM.at(-17), '172');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-172-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-172-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '172', backup: B[1]});
  // A 171 (aplicativo do freelancer, M02-F5a) chegou depois da 172: segue a 172 só por ordem de chegada (exige a 167).
  assert.equal(r.ANTECESSORA['171'], '172'); assert.equal(r.PORTOES['171'], undefined); assert.equal(r.ORDEM.at(-16), '171');
  assert.equal(r.ANTECESSORA['173'], '171'); assert.equal(r.ORDEM.at(-15), '173');
  assert.match(recusa(['--ambiente','staging','--aplicar-173-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-171-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-171-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '171', backup: B[1]});
  // A 177 (somar o Pix à vista ao desconto do dia) segue a 173 por ordem de chegada, sem portão.
  assert.equal(r.ANTECESSORA['177'], '173'); assert.equal(r.PORTOES['177'], undefined); assert.equal(r.ORDEM.at(-14), '177');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-177-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-177-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '177', backup: B[1]});
  // A 176 (prazo de quitação do Pix parcelado) segue a 177, sem portão.
  assert.equal(r.ANTECESSORA['176'], '177'); assert.equal(r.PORTOES['176'], undefined); assert.equal(r.ORDEM.at(-13), '176');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-176-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-176-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '176', backup: B[1]});
  // A 178 (cadastro pelo aplicativo, M02-F5b) tem a 171 como antecessora (não depende da 176), sem portão.
  assert.equal(r.ANTECESSORA['178'], '171'); assert.equal(r.PORTOES['178'], undefined); assert.equal(r.ORDEM.at(-12), '178');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-178-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-178-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '178', backup: B[1]});
  // A 180 (histórico e nota, M02-F5b) exige a 168 e a 171 e segue a 178, sem portão.
  assert.equal(r.ANTECESSORA['180'], '178'); assert.equal(r.PORTOES['180'], undefined); assert.equal(r.ORDEM.at(-11), '180');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-180-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-180-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '180', backup: B[1]});
  // A 175 (chamada em lote da equipe, tela B) segue a 180 só por ordem de chegada (exige a 168), sem portão.
  assert.equal(r.ANTECESSORA['175'], '180'); assert.equal(r.PORTOES['175'], undefined); assert.equal(r.ORDEM.at(-10), '175');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-175-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-175-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '175', backup: B[1]});
  // A 181 (origem SESSAO_APP no convite, tela B B1b) segue a 175 só por ordem de chegada (exige a 168 e a 171), sem portão.
  assert.equal(r.ANTECESSORA['181'], '175'); assert.equal(r.PORTOES['181'], undefined); assert.equal(r.ORDEM.at(-9), '181');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-181-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-181-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '181', backup: B[1]});
  // A 182 (horário da vaga em minuto cheio, tela B B1b-2) segue a 181 só por ordem de chegada (exige a 167), sem portão.
  assert.equal(r.ANTECESSORA['182'], '181'); assert.equal(r.PORTOES['182'], undefined); assert.equal(r.ORDEM.at(-8), '182');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-182-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-182-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '182', backup: B[1]});
  // A 183 (excluir a conta do aplicativo) segue a 182 só por ordem de chegada (exige a 171 e a 181), sem portão.
  assert.equal(r.ANTECESSORA['183'], '182'); assert.equal(r.PORTOES['183'], undefined); assert.equal(r.ORDEM.at(-7), '183');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-183-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-183-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '183', backup: B[1]});
  // A 185 (evento da limpeza por prazo sem autor) tem a 170 como antecessora, sem portão: não depende do aplicativo do freelancer nem do Pix.
  assert.equal(r.ANTECESSORA['185'], '170'); assert.equal(r.PORTOES['185'], undefined); assert.equal(r.ORDEM.at(-6), '185');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-185-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-185-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '185', backup: B[1]});
  // A 186 (orçamento com opções) tem a 151 como antecessora, sem portão: uma tabela nova, sem depender da equipe nem do Pix.
  assert.equal(r.ANTECESSORA['186'], '151'); assert.equal(r.PORTOES['186'], undefined); assert.equal(r.ORDEM.at(-5), '186');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-186-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-186-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '186', backup: B[1]});
  // A 187 (porta da festa) segue a 185 por ordem de chegada, sem portão.
  assert.equal(r.ANTECESSORA['187'], '185'); assert.equal(r.PORTOES['187'], undefined); assert.equal(r.ORDEM.at(-4), '187');
  // A 188 (pausas dos lembretes) segue a 187 por ordem de chegada, sem portão.
  assert.equal(r.ANTECESSORA['188'], '187'); assert.equal(r.PORTOES['188'], undefined); assert.equal(r.ORDEM.at(-3), '188');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-188-autorizado']), /BACKUP_OBRIGATORIO/);
  // A 189 (visita e degustação) tem a 147 como antecessora, sem portão.
  assert.equal(r.ANTECESSORA['189'], '147'); assert.equal(r.PORTOES['189'], undefined); assert.equal(r.ORDEM.at(-2), '189');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-189-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-189-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '189', backup: B[1]});
  // A 190 (conferência da festa) tem a 187 como antecessora, sem portão.
  assert.equal(r.ANTECESSORA['190'], '187'); assert.equal(r.PORTOES['190'], undefined); assert.equal(r.ORDEM.at(-1), '190');
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-190-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-190-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '190', backup: B[1]});
  assert.match(recusa(['--ambiente', 'staging', '--aplicar-187-autorizado']), /BACKUP_OBRIGATORIO/);
  assert.deepEqual(r.modo(['--ambiente', 'staging', '--aplicar-187-autorizado', ...B]), {ambiente: 'staging', modo: 'aplicar', id: '187', backup: B[1]});
  // Astra r1 P1: validador único. Só espaços, só pontuação, controle no meio ou nas pontas e não-string são recusados; espaços das pontas saem.
  for (const ruim of [' '.repeat(20), ' '.repeat(200), '-'.repeat(25), '.;,:() /#+_'.repeat(3), P + '\n', '\t' + P, P.slice(0, 10) + '\n' + P.slice(10), 'x'.repeat(201), '  ' + 'x'.repeat(19) + '  ']) {
    assert.equal(r.validarPortao(ruim), null, JSON.stringify(ruim));
    assert.match(recusa(['--ambiente', 'staging', '--aplicar-135-autorizado', ...B, '--portao-135', ruim]), /PORTAO_INVALIDO/, JSON.stringify(ruim));
  }
  for (const ruim of [undefined, null, 12345678901234567890123, ['x'.repeat(30)], {toString: () => P}, new String(P)]) assert.equal(r.validarPortao(ruim), null, String(ruim));
  assert.equal(r.validarPortao('   ' + P + '  '), P);
  assert.equal(r.validarPortao('ação conferida às 06:10Z ok'), 'ação conferida às 06:10Z ok');
  assert.equal(r.modo(['--ambiente', 'staging', '--aplicar-135-autorizado', ...B, '--portao-135', '  ' + P + ' ']).portao, P, 'modo devolve o texto validado');
  // Pela linha de comando: recusa com código 1 e nenhuma conexão.
  const {Client, clientes} = fabrica(padrao);
  const res = await r.principal(['--ambiente', 'staging', '--aplicar-135-autorizado', ...B], {}, {Client, out: () => {}});
  assert.equal(res.codigo, 1); assert.match(res.linhas[0], /^PORTAO_OBRIGATORIO 135/); assert.equal(clientes.length, 0);
  // Direto no aplicar (defesa além do modo): sem portão, ou portão num id sem portão, também não conecta.
  for (const [m, esperado] of [[{id: '135', backup: B[1]}, /^PORTAO_OBRIGATORIO 135/], [{id: '134', backup: B[1], portao: P}, /^PORTAO_FORA_DO_ID 134/],
    [{id: '135', backup: B[1], portao: ' '.repeat(20)}, /^PORTAO_OBRIGATORIO 135/], [{id: '135', backup: B[1], portao: {toString: () => P}}, /^PORTAO_OBRIGATORIO 135/],
    [{id: '135', backup: B[1], portao: null}, /^PORTAO_OBRIGATORIO 135/], [{id: '135', backup: B[1], portao: P + '\n'}, /^PORTAO_OBRIGATORIO 135/],
    // Astra r2 P3: só pontuação e new String também pela matriz do aplicar (código 1, nenhuma conexão).
    [{id: '135', backup: B[1], portao: '.;,:() /#+_'.repeat(3)}, /^PORTAO_OBRIGATORIO 135/], [{id: '135', backup: B[1], portao: new String(P)}, /^PORTAO_OBRIGATORIO 135/]]) {
    const f = fabrica(padrao);
    const a = await r.aplicar(ctxDe(f.Client), m);
    assert.equal(a.codigo, 1); assert.match(a.linhas[0], esperado); assert.equal(f.clientes.length, 0);
  }
});

test('135: o SET LOCAL do portão vai na transação do corpo, depois da identidade e antes do precheck; nunca na reserva nem em leitura', () => {
  const ap = r.aplicar.toString();
  assert.equal((ap.match(/db\.query\(pt\.set\)/g) ?? []).length, 1, 'um único SET do portão');
  const iSet = ap.indexOf('db.query(pt.set)');
  const iId = ap.indexOf("fase = 'identidade'"), iPre = ap.indexOf("fase = 'precheck'"), iCorpo = ap.indexOf('6. Corpo'), iCommitReserva = ap.indexOf("'commit_reserva_timeout'");
  for (const [n, i] of Object.entries({iSet, iId, iPre, iCorpo, iCommitReserva})) assert.ok(i >= 0, n + ' presente (Astra r1 P3: -1 passaria)');
  assert.ok(iCommitReserva < iCorpo && iCorpo < iId && iId < iSet && iSet < iPre, 'COMMIT da reserva < corpo < identidade < portão < precheck');
  // A ordem real das queries no PG está no teste '135 (Astra r1 P3)' de registro-migrations-banco.postgres.test.cjs.
  assert.ok(!/portao_135/.test(fonte.replace(/const PORTOES = [^\n]*\n/, '')), 'o literal do portão só existe em PORTOES');
  for (const f of [r.abrirSessaoLeitura, r.conferirRegistro, r.conferirTentativa, r.conferirId, r.bootstrap129, r.arquivar, r.concluirVerificacao]) assert.ok(!/pt\.set|PORTOES/.test(f.toString()));
  assert.match(ap, /reserva: \{anterior: anterior\?\.tentativa \?\? null, \.\.\.\(pt \? \{portao: declarado\} : \{\}\)\}/, 'declaração VALIDADA gravada na reserva');
  assert.ok(!/String\(portao\)|\$\{portao\}/.test(ap), 'nunca o texto cru');
});

test('códigos: precedência 1 > 2 > 3 > 0', async () => {
  const out = [];
  const res = await r.principal(['--ambiente', 'staging', '--conferir-129'], {}, {out: t => out.push(t)});
  assert.equal(res.codigo, 1);
});

test('estáticos do módulo (§4 n e estáticos gerais)', () => {
  assert.ok(!/SAVEPOINT/i.test(fonte), 'sem SAVEPOINT');
  assert.ok(!/exigirDisco/.test(fonte), 'sem exigirDisco');
  assert.ok(!/somenteLeitura\(/.test(fonte), 'diagnóstico não usa somenteLeitura');
  assert.equal((fonte.match(/new ctx\.Client\(/g) ?? []).length, 2, 'só abrirSessaoLeitura e a conexão C criam cliente');
  assert.ok(!/pool\.connect|new Pool/.test(fonte));
  const sessao = r.abrirSessaoLeitura.toString();
  assert.equal((sessao.match(/'ROLLBACK'/g) ?? []).length, 1, 'um único ponto que envia ROLLBACK na sessão de leitura');
  assert.ok(sessao.indexOf("s.rotulo = rotulo") < sessao.indexOf('await g.antesDe?.(info(), s);\n    if (s.conexao'), 'rótulo antes da pausa');
  assert.ok(sessao.indexOf("s.rotulo = 'FIM'") < sessao.indexOf('} finally {'), 'FIM antes do finally');
  assert.ok(sessao.indexOf("s.conexao = 'ENCERRANDO'") < sessao.indexOf('db.end()'), 'ENCERRANDO antes do descarte');
  assert.equal((sessao.match(/ehPostcheck && codigo === 'P0001'/g) ?? []).length, 1, 'só a instrução marcada dá FALHOU por P0001');
  assert.equal((sessao.match(/if \(!s\.falha\) s\.falha = /g) ?? []).length, 1, 'registro único de falha');
  for (const f of [r.abrirSessaoLeitura, r.conferirRegistro, r.conferirTentativa, r.conferirId]) assert.ok(!/exigirAprovado/.test(f.toString()), 'leitura sem exigirAprovado');
  for (const [nome, sql] of Object.entries(r.SQL)) {
    if (/^\s*UPDATE/i.test(sql)) for (const col of ['ambiente', 'migration', 'tentativa', 'versao', 'situacao']) assert.match(sql.split(/WHERE/i)[1], new RegExp(`\\b${col} = \\$`), `${nome}: ${col} no WHERE`);
    if (/^\s*INSERT/i.test(sql)) assert.match(sql, /\(ambiente, migration, tentativa,/, nome + ': colunas fixas');
  }
  for (const [, arquivo, hash] of r.ARQUIVOS_129) assert.equal(createHash('sha256').update(fs.readFileSync(path.join(raiz, arquivo), 'utf8').replace(/\r\n/g, '\n')).digest('hex'), hash, arquivo);
  assert.equal(r.SQL.beginLeitura, 'BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY');
  assert.equal(r.SQL.beginCorpo, 'BEGIN ISOLATION LEVEL READ COMMITTED');
  assert.match(fonte, /await db\.query\(SQL\.beginCorpo\);\r?\n      for \(const set of SET_LOCAL\('60s'\)\) await db\.query\(set\);\r?\n      fase = 'identidade';/, 'corpo abre com beginCorpo');
});

test('inventário: 129 aprovada com checks e autorização explícita', async () => {
  const inv = await import(require('node:url').pathToFileURL(path.join(raiz, 'scripts/production/check-migrations.mjs')).href);
  const i = inv.approvedFiles.indexOf('20261121_129_registro_migrations.sql');
  assert.ok(i > inv.approvedFiles.indexOf('20261120_128_dados_fora_do_disco.sql') && i < inv.approvedFiles.indexOf('20261120_130_pre_reserva_manual.sql'));
  assert.deepEqual(inv.requiredChecks('20261121_129_registro_migrations.sql'), ['20261121_129_precheck.sql', '20261121_129_postcheck.sql']);
});

test('lerEmC: postcheck com P0001 e ROLLBACK sem resposta = estouro propagado (C destruída, P0001 como causa), nunca reprovação normal', async () => {
  const enviados = [];
  let destruida = 0;
  const db = {
    prazoRollbackC: 50,
    destruir: () => { destruida++; },
    query: texto => {
      enviados.push(texto);
      if (texto === 'POSTCHECK_FALSO') return Promise.reject(erroPg('P0001', 'ERROR', 'postcheck reprovado'));
      if (texto === 'ROLLBACK') return new Promise(() => {});
      return Promise.resolve({rows: []});
    },
  };
  await assert.rejects(r._teste.postcheckEmC(db, {postcheck: 'POSTCHECK_FALSO'}), e => {
    assert.equal(e.prazo, true);
    assert.equal(e.local, 'rollback_timeout');
    assert.equal(r.sqlstateDe(e), null, 'sem SQLSTATE: o chamador trata como conexão perdida');
    assert.equal(r.sqlstateDe(e.cause), 'P0001', 'a falha da leitura vai como causa');
    return true;
  });
  assert.equal(db.destruido, true);
  assert.equal(destruida, 1);
  assert.equal(enviados.filter(t => t === 'ROLLBACK').length, 1, 'um ROLLBACK só, nada depois do estouro');
  assert.equal(enviados.at(-1), 'ROLLBACK');
});

/**
 * CLI num processo filho (11/12): troca só o módulo pg (cliente simulado sem nenhum recurso do Node) e o alvo/identidade de
 * staging. Antes do conserto, os dois casos saíam com código 0 e sem a linha CODIGO (prazos com unref, laço vazio).
 */
function rodarCliFilho(caso) {
  const {spawnSync} = require('node:child_process');
  const filho = `
    const path = require('node:path');
    const {EventEmitter} = require('node:events');
    const dir = process.argv[1], caso = process.argv[2];
    let n = 0;
    class Client extends EventEmitter {
      constructor() { super(); this.n = n++; }
      async connect() { if (this.n > 0) throw Object.assign(new Error('connect ECONNREFUSED'), {code: 'ECONNREFUSED'}); }
      query() { if (caso === 'perda') setImmediate(() => this.emit('end')); return new Promise(() => {}); }
      async end() {}
    }
    require.cache[require.resolve('pg', {paths: [dir]})] = {exports: {Client}, loaded: true};
    const s116 = require(path.join(dir, 'migration-116-staging.cjs'));
    const stg = require(path.join(dir, 'conexao-staging.cjs'));
    s116.alvo = () => ({host: '127.0.0.1', port: 1});
    stg.conferirIdentidade = () => {};
    const r = require(path.join(dir, 'registro-migrations-banco.cjs'));
    process.argv = [process.argv[0], 'registro-migrations-banco.cjs', '--ambiente', 'staging', '--conferir-registro', '--ids', '130'];
    r.cli();`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PG|DATABASE_|KIDMAIS_)/.test(k)));
  const inicio = Date.now();
  const res = spawnSync(process.execPath, ['-e', filho, __dirname, caso], {encoding: 'utf8', env, timeout: 60000, windowsHide: true});
  return {...res, ms: Date.now() - inicio};
}

test('CLI: conexão cai com a instrução pendente e sem liquidação = espera o prazo, imprime o resultado e sai com código 1 (nunca 0 calado)', () => {
  const res = rodarCliFilho('perda');
  assert.equal(res.signal, null, 'terminou sozinho, sem o limite do teste');
  assert.match(res.stdout, /^ERRO_VERIFICACAO REGISTRO IDENTIDADE sqlstate=indisponivel$/m, res.stdout + res.stderr);
  assert.match(res.stdout, /^CODIGO 1$/m, res.stdout + res.stderr);
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.ok(res.ms >= 9000, 'esperou o prazo de liquidação (10 s), não saiu antes: ' + res.ms + ' ms');
});

test('CLI: operação pendente sem nenhum recurso vivo = rede de segurança RECUSADO SEM_RESULTADO e código 1', () => {
  const res = rodarCliFilho('pendente');
  assert.equal(res.signal, null, 'terminou sozinho, sem o limite do teste');
  assert.match(res.stderr, /^RECUSADO SEM_RESULTADO /m, res.stdout + res.stderr);
  assert.doesNotMatch(res.stdout, /^CODIGO /m, 'sem resultado não há linha CODIGO');
  assert.equal(res.status, 1, res.stdout + res.stderr);
});

test('lerEmC: postcheck com P0001 e ROLLBACK respondido = reprovação normal (aprovado false)', async () => {
  const db = {query: texto => (texto === 'POSTCHECK_FALSO' ? Promise.reject(erroPg('P0001', 'ERROR', 'postcheck reprovado')) : Promise.resolve({rows: []}))};
  const res = await r._teste.postcheckEmC(db, {postcheck: 'POSTCHECK_FALSO'});
  assert.equal(res.aprovado, false);
  assert.match(res.motivo, /postcheck reprovado/);
  assert.notEqual(db.destruido, true);
});
