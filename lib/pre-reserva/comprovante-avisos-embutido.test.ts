// Avisos do comprovante do sinal no próprio web (decisão "Junto do web", 01/12/2026): chaves, agenda sem sobreposição,
// falha sem detalhe e o gancho no instrumentation.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ESPERA_MS, PRIMEIRA_ESPERA_MS, avisosEmbutidosLigados, cicloEmbutido, iniciarAvisosEmbutidos,
} from './comprovante-avisos-embutido.ts';

const LIGADO = { PRE_RESERVA_COMPROVANTE: 'on', PRE_RESERVA_COMPROVANTE_AVISOS_EMBUTIDO: 'on' };

function relogio() {
  const fila: { fn: () => void; ms: number; unref: number }[] = [];
  return {
    fila,
    agendar(fn: () => void, ms: number) {
      const item = { fn, ms, unref: 0 };
      fila.push(item);
      return { unref() { item.unref++; } };
    },
  };
}

test('só liga com as duas chaves em "on"', () => {
  assert.equal(avisosEmbutidosLigados(LIGADO), true);
  for (const env of [{}, { PRE_RESERVA_COMPROVANTE: 'on' }, { PRE_RESERVA_COMPROVANTE_AVISOS_EMBUTIDO: 'on' },
    { ...LIGADO, PRE_RESERVA_COMPROVANTE: 'ON' }, { ...LIGADO, PRE_RESERVA_COMPROVANTE_AVISOS_EMBUTIDO: '1' }]) {
    const r = relogio();
    let chamadas = 0;
    assert.equal(iniciarAvisosEmbutidos(env, { processar: async () => { chamadas++; return { desligado: false, enviados: 0, falhas: 0 }; }, agendar: r.agendar, log: () => {} }), false, JSON.stringify(env));
    assert.equal(r.fila.length, 0);
    assert.equal(chamadas, 0);
  }
});

test('primeiro ciclo depois de 1 minuto, próximo só quando o anterior termina, a cada 5 minutos, timers com unref', async () => {
  const r = relogio();
  let soltar!: () => void;
  let chamadas = 0;
  const processar = () => { chamadas++; return new Promise<{ desligado: boolean; enviados: number; falhas: number }>((ok) => { soltar = () => ok({ desligado: false, enviados: 1, falhas: 0 }); }); };
  const logs: string[] = [];
  assert.equal(iniciarAvisosEmbutidos(LIGADO, { processar, agendar: r.agendar, log: (m) => logs.push(m) }), true);
  assert.deepEqual(r.fila.map((x) => [x.ms, x.unref]), [[PRIMEIRA_ESPERA_MS, 1]]);
  r.fila[0].fn();
  assert.equal(chamadas, 1);
  await new Promise((ok) => setImmediate(ok));
  assert.equal(r.fila.length, 1, 'não agenda outro enquanto o ciclo roda');
  soltar();
  await new Promise((ok) => setImmediate(ok));
  assert.deepEqual(r.fila.map((x) => [x.ms, x.unref]), [[PRIMEIRA_ESPERA_MS, 1], [ESPERA_MS, 1]]);
  assert.ok(logs.some((m) => m.includes('1 enviado(s), 0 falha(s)')));
});

test('ciclo que falha não derruba a agenda nem expõe o erro', async () => {
  const r = relogio();
  const logs: string[] = [];
  iniciarAvisosEmbutidos(LIGADO, { processar: async () => { throw new Error('dado sensível 123'); }, agendar: r.agendar, log: (m) => logs.push(m) });
  r.fila[0].fn();
  await new Promise((ok) => setImmediate(ok));
  await new Promise((ok) => setImmediate(ok));
  assert.equal(r.fila.length, 2, 'agenda o próximo mesmo depois da falha');
  assert.ok(logs.includes('[comprovantes] Avisos: ciclo falhou.'));
  assert.ok(!logs.some((m) => m.includes('sensível')));
});

test('ciclo: mensagens de chave desligada, 145 ausente e silêncio quando não há aviso', async () => {
  const casos: [{ desligado: boolean; instalada?: boolean; enviados: number; falhas: number }, string | null][] = [
    [{ desligado: true, enviados: 0, falhas: 0 }, '[comprovantes] Avisos: chave desligada.'],
    [{ desligado: false, instalada: false, enviados: 0, falhas: 0 }, '[comprovantes] Avisos: migration 145 ausente.'],
    [{ desligado: false, instalada: true, enviados: 0, falhas: 0 }, null],
    [{ desligado: false, instalada: true, enviados: 0, falhas: 2 }, '[comprovantes] Avisos: 0 enviado(s), 2 falha(s).'],
  ];
  for (const [d, esperado] of casos) {
    const logs: string[] = [];
    assert.equal(await cicloEmbutido({ processar: async () => d, log: (m) => logs.push(m) }), true);
    assert.deepEqual(logs, esperado ? [esperado] : []);
  }
});

test('instrumentation.ts liga os avisos só com as duas chaves e usa a mesma função da rota', () => {
  const src = readFileSync(new URL('../../instrumentation.ts', import.meta.url), 'utf8');
  assert.match(src, /if \(avisosEmbutidosLigados\(process\.env\)\)/);
  assert.match(src, /processarAvisosComprovantes\(\{ transacao: withTransaction, enviar: criarEnviarEmail\(\), env: process\.env, origem: origemPublica\(\) \}\)/);
  const rota = readFileSync(new URL('../../app/api/integracoes/pre-reserva/comprovantes/avisos/route.ts', import.meta.url), 'utf8');
  assert.match(rota, /processarAvisosComprovantes\(\{ transacao: withTransaction, enviar: criarEnviarEmail\(\), env: process\.env, origem: origemPublica\(\) \}\)/);
});
