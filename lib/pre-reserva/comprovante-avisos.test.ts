// S2 do comprovante do sinal (plano r3.1): prazo informativo (§5.2), regra única de comprovante pendente (§5.1),
// texto dos avisos e o ciclo do worker sem banco quando a chave está desligada.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { carregarComponente } from '../../components/admin/teste-componente.ts';
import { TEXTO_PRAZO_PASSADO, prazoDoSinal, textoDoPrazo } from './prazo-do-sinal.ts';

// comprovante.ts puxa sessão, agenda e identidade; aqui só interessam a chave e a checagem da tabela.
const {
  SQL_COMPROVANTE_PENDENTE, mensagemAviso, processarAvisosComprovantes,
} = carregarComponente('lib/pre-reserva/comprovante-avisos.ts', {
  './comprovante.ts': {
    comprovanteLigado: (env: Record<string, string | undefined>) => env.PRE_RESERVA_COMPROVANTE === 'on',
    tabelaComprovantesInstalada: async () => { throw new Error('não deveria consultar'); },
  },
}).modulo as typeof import('./comprovante-avisos.ts');

const H = 3_600_000;
const t0 = new Date('2026-12-10T15:00:00Z'); // 12:00 em São Paulo

test('prazo = min(aceite + 24 h, início − 24 h) nos dois limites', () => {
  const longe = new Date(t0.getTime() + 30 * 24 * H);
  assert.equal(prazoDoSinal(t0, longe).toISOString(), new Date(t0.getTime() + 24 * H).toISOString());
  const perto = new Date(t0.getTime() + 40 * H);
  assert.equal(prazoDoSinal(t0, perto).toISOString(), new Date(t0.getTime() + 16 * H).toISOString());
  const empate = new Date(t0.getTime() + 48 * H);
  assert.equal(prazoDoSinal(t0, empate).getTime(), t0.getTime() + 24 * H);
});

test('texto do prazo: futuro mostra dia e hora de São Paulo; vencido, nascido vencido e aceite antigo usam o texto passado', () => {
  const prazo = prazoDoSinal(t0, new Date(t0.getTime() + 30 * 24 * H));
  const futuro = textoDoPrazo(prazo, t0);
  assert.equal(futuro.vencido, false);
  assert.match(futuro.texto, /^Pague o sinal até 11\/12 às 12:00 e envie o comprovante aqui\./);
  assert.match(futuro.texto, /pelo menos 24 horas de antecedência da festa\. Se isso não acontecer, o valor é devolvido em até 2 dias úteis\.$/);
  assert.doesNotMatch(futuro.texto, /garant/i, 'não promete garantia por pagar no prazo');
  // No instante exato do prazo, já passou.
  assert.deepEqual(textoDoPrazo(prazo, prazo), { vencido: true, texto: TEXTO_PRAZO_PASSADO });
  // Aceite feito a menos de 24 h da festa: o prazo nasce vencido.
  const nascido = prazoDoSinal(t0, new Date(t0.getTime() + 20 * H));
  assert.equal(textoDoPrazo(nascido, t0).vencido, true);
  // Aceite feito antes de ligar a chave, dias atrás.
  const antigo = prazoDoSinal(new Date(t0.getTime() - 5 * 24 * H), new Date(t0.getTime() + 30 * 24 * H));
  assert.equal(textoDoPrazo(antigo, t0).texto, TEXTO_PRAZO_PASSADO);
  assert.match(TEXTO_PRAZO_PASSADO, /Se você já pagou, envie o comprovante aqui\.$/);
  assert.doesNotMatch(TEXTO_PRAZO_PASSADO, /expir|renov/i);
});

test('regra de comprovante pendente: aceite atual, sem marcação e sem recebimento conferido do mesmo aceite', () => {
  const sql = SQL_COMPROVANTE_PENDENTE.replace(/\s+/g, ' ');
  assert.match(sql, /c\.conferido_em IS NULL/);
  assert.match(sql, /c\.aceite_sequencia = \(SELECT max\(a\.sequencia\) FROM pre_reserva_aceites a WHERE a\.empresa_id = c\.empresa_id AND a\.fechamento_id = c\.fechamento_id\)/);
  assert.match(sql, /r\.aceite_sequencia = c\.aceite_sequencia/);
  assert.match(sql, /r\.motivo_sem_garantia IS DISTINCT FROM 'VALOR_DIVERGENTE'/, 'NULL encerra; só divergente não encerra');
  assert.match(sql, /fp\.empresa_id = c\.empresa_id AND fp\.id = c\.fechamento_id AND fp\.status NOT IN \('CANCELADO', 'RECUSADO', 'EXPIRADO'\)/,
    'pedido recusado (a recusa grava CANCELADO), recusado ou expirado não tem comprovante pendente');
  // A mesma regra serve o selo, o e-mail de chegada e o aviso de 12 h: nenhuma outra cópia da condição no código.
  const fonte = readFileSync(new URL('./comprovante-avisos.ts', import.meta.url), 'utf8');
  assert.equal(fonte.match(/conferido_em IS NULL/g)?.length, 1);
  assert.ok((fonte.match(/\$\{SQL_COMPROVANTE_PENDENTE\}/g)?.length ?? 0) >= 5);
});

test('e-mail do aviso: só o link da revisão, sem anexo nem dado da família, com chave de idempotência por destinatário', () => {
  const m = mensagemAviso('CHEGADA', { email: 'gestao@example.test', usuarioId: 'u1' }, 'Buffet <Teste>', 'https://x.test/admin/fechamentos/p1', 'chegada/p1/1');
  assert.equal(m.para, 'gestao@example.test');
  assert.equal(m.assunto, 'iA.Fest · Buffet <Teste>: comprovante do sinal recebido');
  assert.match(m.texto, /Confira o crédito no extrato do banco antes de confirmar o sinal\./);
  assert.match(m.texto, /https:\/\/x\.test\/admin\/fechamentos\/p1$/);
  assert.equal(m.idempotencia, 'pre-reserva-comprovante/chegada/p1/1/u1');
  assert.doesNotMatch(m.html, /<script|<Teste>/);
  assert.match(mensagemAviso('DOZE_HORAS', { email: 'g@x.test', usuarioId: 'u' }, 'B', 'l', 'k').assunto, /aguardando há 12 horas/);
});

test('worker com a chave desligada não abre transação nem envia', async () => {
  let transacoes = 0, envios = 0;
  const r = await processarAvisosComprovantes({
    transacao: async () => { transacoes++; throw new Error('não deveria abrir'); },
    enviar: async () => { envios++; return { provedor: 'arquivo', idExterno: null }; },
    env: { PRE_RESERVA_COMPROVANTE: 'off' }, origem: 'https://x.test',
  });
  assert.deepEqual(r, { desligado: true, enviados: 0, falhas: 0 });
  assert.equal(transacoes + envios, 0);
});

test('worker: nenhum arquivo de worker ou de aviso escreve em pre_reserva_comprovantes', () => {
  const fonte = readFileSync(new URL('./comprovante-avisos.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(fonte, /(INSERT INTO|UPDATE|DELETE FROM)\s+pre_reserva_comprovantes\b/);
  for (const worker of ['scripts/pre-reserva-comprovantes-worker.mjs', 'app/api/integracoes/pre-reserva/comprovantes/avisos/route.ts']) {
    const texto = readFileSync(new URL(`../../${worker}`, import.meta.url), 'utf8');
    assert.doesNotMatch(texto, /pre_reserva_comprovantes\b/, worker);
  }
});
