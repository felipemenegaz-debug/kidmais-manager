// Livro único de uso de IA (livro-uso-ia.mjs): teto do dia somado entre processos, chamadas no ar e rodadas
// interrompidas contadas, cota de demonstração, saldo semeado uma vez. Arquivo temporário próprio; sem rede, sem banco.
//   node --test scripts/walle-avaliacao/livro-uso-ia.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const pasta = mkdtempSync(path.join(tmpdir(), 'walle-livro-'));
process.env.KIDMAIS_WALLE_LIVRO_USO = path.join(pasta, 'livro.jsonl');
const livro = await import('./livro-uso-ia.mjs');
const linhas = () => readFileSync(process.env.KIDMAIS_WALLE_LIVRO_USO, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
test.after(() => rmSync(pasta, { recursive: true, force: true }));

test('reserva fecha pelo real; recusa o que passaria do teto; chamada no ar conta pelo máximo; saldo semeado uma vez', () => {
  const dia = '2030-01-02';
  assert.equal(livro.semear({ dia, origem: 'antes-do-livro', tokens: 1000, usd: 0.001 }), true);
  assert.equal(livro.semear({ dia, origem: 'antes-do-livro', tokens: 1000, usd: 0.001 }), false, 'repetir não soma');
  const teto = { tokens: 5000, usd: 1 };
  const a = livro.reservar({ consumidor: 'teste', tokens: 1500, usd: 0.0003, teto, dia });
  assert.equal(a.ok, true);
  assert.equal(livro.consumoDoDia(dia).tokens, 2500, 'no ar: pelo máximo');
  livro.fechar(a.id, { tokens: 900, usd: 0.0001 });
  assert.equal(livro.consumoDoDia(dia).tokens, 1900, 'fechada: pelo real');
  const b = livro.reservar({ consumidor: 'teste', tokens: 1500, usd: 0.0003, teto, dia });
  assert.equal(b.ok, true, 'interrompida: fica aberta');
  assert.equal(livro.reservar({ consumidor: 'teste', tokens: 1700, usd: 0.0003, teto, dia }).ok, false, '1900 + 1500 (no ar) + 1700 > 5000');
  assert.equal(livro.consumoDoDia(dia).emAberto.length, 1);
  // O teto pedido nunca passa do autorizado.
  assert.equal(livro.reservar({ consumidor: 'teste', tokens: 400000, usd: 0.0003, teto: { tokens: 10_000_000, usd: 10 }, dia }).ok, false);
});

test('cota de demonstração conta inteira enquanto aberta e fica pelo real ao fechar', () => {
  const dia = livro.diaOperacao();
  const antes = livro.consumoDoDia(dia).tokens;
  const c = livro.abrirCota({ consumidor: 'demo-teste', tokens: 40000, usd: 0.03, dia });
  assert.equal(c.ok, true);
  assert.equal(livro.consumoDoDia(dia).tokens, antes + 40000);
  livro.fecharCota(c.id, { tokens: 1234, usd: 0.0002, nota: 'lido do banco da demonstração' });
  assert.equal(livro.consumoDoDia(dia).tokens, antes + 1234);
  assert.throws(() => livro.fecharCota(c.id, { tokens: 1, usd: 0 }), /COTA_JA_FECHADA/);
});

test('vários processos reservando ao mesmo tempo nunca passam do teto (trava entre processos)', async () => {
  const dia = '2030-01-03';
  const filho = (n) => new Promise((resolve, reject) => {
    const codigo = `const l = await import(${JSON.stringify(pathToFileURL(path.join(aqui, 'livro-uso-ia.mjs')).href)});
      let ok = 0; for (let i = 0; i < 12; i++) if (l.reservar({ consumidor: 'proc-${n}', tokens: 1000, usd: 0.0001, teto: { tokens: 10000, usd: 1 }, dia: '${dia}' }).ok) ok++;
      console.log(ok);`;
    const p = spawn(process.execPath, ['--input-type=module', '-e', codigo], { env: { ...process.env }, stdio: ['ignore', 'pipe', 'inherit'] });
    let saida = '';
    p.stdout.on('data', (d) => { saida += d; });
    p.on('exit', (cod) => (cod === 0 ? resolve(Number(saida.trim())) : reject(new Error(`filho ${n} saiu com ${cod}`))));
  });
  const aceitas = (await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(filho))).reduce((s, x) => s + x, 0);
  assert.equal(aceitas, 10, '10 × 1000 = teto; o resto recusado');
  assert.equal(livro.consumoDoDia(dia).tokens, 10000);
  assert.equal(linhas().filter((l) => l.evento === 'reserva' && l.dia === dia).length, 10);
});

test('registro do avaliador com o livro: cada chamada reservada e fechada; recusa do livro vira recusa de orçamento', async () => {
  const usos = [];
  const interno = { usos, reservas: new Map(), async reservar() { return { ok: true }; }, async reconciliar(_id, uso) { usos.push(uso); }, async liberar(_id, uso) { usos.push(uso); }, async registrar(uso) { usos.push(uso); }, async recuperarOrfas() { return 0; } };
  const dia = livro.diaOperacao();
  const base = livro.consumoDoDia(dia).tokens;
  const r = livro.registroComLivro(interno, { consumidor: 'avaliador-teste', execucao: 'x', teto: { tokens: base + 3000, usd: 1 } });
  const pedido = (id) => ({ id, empresaId: 'e', capacidade: 'whatsapp_atendimento', correlationId: id, em: new Date().toISOString(), periodos: { dia, mes: dia.slice(0, 7) }, tokens: 1500, custoMicros: 300, moeda: 'USD', limites: [] });
  assert.deepEqual(await r.reservar(pedido('c1')), { ok: true });
  await r.reconciliar('c1', { tokensEntrada: 800, tokensSaida: 100, custoEstimadoMicros: 120 });
  assert.equal(livro.consumoDoDia(dia).tokens, base + 900);
  assert.deepEqual(await r.reservar(pedido('c2')), { ok: true });
  await r.reconciliar('c2', { tokensEntrada: null, tokensSaida: null, custoEstimadoMicros: null });
  assert.equal(livro.consumoDoDia(dia).tokens, base + 900 + 1500, 'uso desconhecido fica pelo máximo');
  const recusa = await livro.registroComLivro(interno, { consumidor: 'avaliador-teste', execucao: 'x', teto: { tokens: base + 2500, usd: 1 } }).reservar(pedido('c3'));
  assert.equal(recusa.ok, false);
  assert.equal(recusa.motivo, 'ORCAMENTO');
  assert.equal(r.usos, usos);
});
