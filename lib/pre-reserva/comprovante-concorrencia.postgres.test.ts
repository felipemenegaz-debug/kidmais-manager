// Roteiro concorrente do comprovante do sinal (plano r3.1, §7), no modelo descartável 145. Duas sessões disputam o
// mesmo pedido e uma terceira observa pg_blocking_pids e registra quem bloqueou quem. O cenário 4 (dois workers no
// e-mail de chegada) está em comprovante-avisos.postgres.test.ts.
import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as aguardar } from 'node:timers/promises';
import type { Client } from 'pg';
import { ambienteAssinatura, cenario, completarCliente, dia, representante } from '../../scripts/integracao-importados-test-support.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import { conectarDescartavel, encerrarDescartavel } from '../comercial/postgres-descartavel.ts';
import { carregarComBanco, cliente, comercial, executor, fechamento, porTransacao } from '../marketing/harness-postgres.ts';

const PEPPER = 'pepper-sintetico-concorrencia';
const pdf = () => Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n%%EOF\n`);
const referencia = () => 'E' + Array.from({ length: 20 }, () => randomInt(10)).join('') + randomUUID().replaceAll('-', '').slice(0, 11);
const pidDe = async (c: Client) => (await c.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;

/** A terceira sessão espera B aparecer bloqueada por A e devolve a lista de bloqueadores, para o registro. */
async function bloqueadaPor(observador: Client, pidB: number, pidA: number, cenarioNome: string) {
  const ate = Date.now() + 10_000;
  for (;;) {
    const { rows: [r] } = await observador.query<{ pids: number[] }>('SELECT pg_blocking_pids($1) AS pids', [pidB]);
    if (r.pids.includes(pidA)) {
      console.log(`[concorrência] ${cenarioNome}: sessão ${pidB} bloqueada por ${r.pids.join(',')} (A=${pidA}).`);
      return r.pids;
    }
    assert.ok(Date.now() < ate, `${cenarioNome}: B deveria esperar A.`);
    await aguardar(10);
  }
}

/** Abre a transação de A, roda o passo e deixa a transação aberta até `soltar`. */
async function segurar(a: Client, passo: (db: ReturnType<typeof executor>) => Promise<unknown>) {
  await a.query('BEGIN');
  try { return await passo(executor(a)); } catch (erro) { await a.query('ROLLBACK'); throw erro; }
}

test('comprovante: envio × aceite novo, envio × confirmação do sinal e disputa do 5º envio', async t => {
  const a = await conectarDescartavel();
  const b = await conectarDescartavel({ travar: false });
  const o = await conectarDescartavel({ travar: false });
  const restaurarAmbiente = ambienteAssinatura();
  try {
    const servico = carregarComBanco('lib/pre-reserva/meu-pedido.ts', a, () => null) as typeof import('./meu-pedido.ts');
    const gestao = carregarComBanco('lib/pre-reserva/confirmacao.ts', a, () => null) as typeof import('./confirmacao.ts');
    const comp = carregarComBanco('lib/pre-reserva/comprovante.ts', a, () => null) as typeof import('./comprovante.ts');
    let codigo = '';
    const entrada = carregarComBanco('lib/pre-reserva/acesso-pedido.ts', a, () => null, {
      'identidade/delivery/index': { enviarOtpComAmbiente: async (e: { codigo: string }) => { codigo = e.codigo; } },
    }) as typeof import('./acesso-pedido.ts');

    const { empresa, gestor, pedido, sessao } = await porTransacao(a)(async db => {
      const c = await cenario(a, 1);
      const gestor = await representante(a, c);
      await a.query(`INSERT INTO pre_reserva_configuracoes(empresa_id,habilitada,sinal_centavos,atualizado_por) VALUES($1,true,10000,$2)`,
        [c.empresa, gestor.usuarioId]);
      await a.query(`INSERT INTO empresa_pix_recebimento(empresa_id,tipo_chave,chave,nome_recebedor,cidade_recebedor,atualizado_por)
        VALUES($1,'EMAIL','sinal@example.test','Buffet Teste','Sao Paulo',$2)`, [c.empresa, gestor.usuarioId]);
      const titular = await cliente(a, c.empresa, 'Titular da concorrência', null);
      const cpf = await completarCliente(a, titular);
      await travarConfiguracaoAgenda(db, c.empresa, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
      const pedido = await fechamento(a, c.empresa, await comercial(a, c.empresa), titular, { data: dia(90), status: 'AGUARDANDO_CONTRATO' });
      const { desafio } = await entrada.iniciarEntradaMeuPedido(db, c.empresa, cpf, 'WHATSAPP', PEPPER);
      const token = await entrada.confirmarEntradaMeuPedido(db, c.empresa, desafio, codigo, PEPPER);
      const sessao = token ? await entrada.lerSessaoMeuPedido(db, c.empresa, token, PEPPER) : null;
      assert.ok(sessao);
      return { empresa: c.empresa, gestor, pedido, sessao };
    });

    const aceitar = async (conexao: Client) => porTransacao(conexao)(async db => {
      const [lido] = await servico.listarMeuPedido(db, empresa, sessao, PEPPER);
      const oferta = lido.oferta;
      if (!oferta.disponivel) throw new Error('oferta indisponível: ' + oferta.motivo);
      return servico.aceitarOfertaMeuPedido(db, empresa, sessao, pedido,
        { termosVersao: oferta.termos.versao, versaoOferta: oferta.versaoOferta }, PEPPER);
    });
    const envio = (sequencia: number, chave = randomUUID(), arquivo = pdf()) =>
      ({ arquivo, tipo: 'application/pdf' as const, aceiteSequencia: sequencia, chave });
    const enviarCom = (db: Parameters<typeof comp.enviarComprovante>[0], e: ReturnType<typeof envio>) =>
      comp.enviarComprovante(db, empresa, sessao, pedido, e, PEPPER);
    const enviar = (e: ReturnType<typeof envio>, conexao: Client = o) => porTransacao(conexao)(db => enviarCom(db, e));
    const contar = async (sequencia: number) => Number((await o.query<{ n: string }>(
      'SELECT count(*) AS n FROM pre_reserva_comprovantes WHERE fechamento_id=$1 AND aceite_sequencia=$2', [pedido, sequencia])).rows[0].n);
    const novaOferta = (centavos: number) => o.query('UPDATE pre_reserva_configuracoes SET sinal_centavos=$2 WHERE empresa_id=$1', [empresa, centavos]);
    const pidA = await pidDe(a), pidB = await pidDe(b);

    await t.test('1. envio × aceite novo: o aceite espera o envio; depois, sequência antiga recusa envio novo e aceita a repetição', async () => {
      assert.equal((await aceitar(o)).sequencia, 1);
      await novaOferta(12000);
      const primeiro = envio(1);
      await segurar(a, db => enviarCom(db, primeiro));
      const aceite = aceitar(b);
      void aceite.catch(() => {});
      await bloqueadaPor(o, pidB, pidA, 'envio × aceite novo');
      await a.query('COMMIT');
      assert.equal((await aceite).sequencia, 2);
      assert.equal(await contar(1), 1);
      await assert.rejects(enviar(envio(1)), { code: 'ACEITE_DESATUALIZADO' });
      assert.equal((await enviar(primeiro)).recebido, true, 'repetição da chave antiga: mesmo recibo');
      assert.equal(await contar(1), 1);
    });

    await t.test('3. dois envios disputam o 5º lugar: um grava, o outro é recusado depois da espera', async () => {
      for (let i = 0; i < 4; i++) await enviar(envio(2));
      assert.equal(await contar(2), 4);
      await segurar(a, db => enviarCom(db, envio(2)));
      const segundo = enviar(envio(2), b);
      void segundo.catch(() => {});
      await bloqueadaPor(o, pidB, pidA, '5º envio');
      await a.query('COMMIT');
      await assert.rejects(segundo, { code: 'LIMITE_DE_ENVIOS' });
      assert.equal(await contar(2), 5);
    });

    await t.test('2. envio × confirmação do sinal: a confirmação espera o envio, sem deadlock; os dois ficam gravados', async () => {
      await novaOferta(14000);
      assert.equal((await aceitar(o)).sequencia, 3);
      await segurar(a, db => enviarCom(db, envio(3)));
      const confirmacao = porTransacao(b)(async db => {
        await db.query('SELECT 1 FROM empresas WHERE id=$1 FOR UPDATE', [empresa]);
        return gestao.confirmarSinal(db, gestor, pedido, { referencia: referencia(), valorCentavos: 14000, aceiteSequencia: 3 });
      });
      void confirmacao.catch(() => {});
      await bloqueadaPor(o, pidB, pidA, 'envio × confirmarSinal');
      await a.query('COMMIT');
      await confirmacao;
      assert.equal(await contar(3), 1);
      const { rows: [r] } = await o.query<{ n: string }>(
        'SELECT count(*) AS n FROM pre_reserva_recebimentos WHERE fechamento_id=$1 AND aceite_sequencia=3', [pedido]);
      assert.equal(Number(r.n), 1);
      await assert.rejects(enviar(envio(3)), { code: 'SINAL_JA_CONFERIDO' });
    });
  } finally {
    restaurarAmbiente();
    await a.query('ROLLBACK').catch(() => {});
    await encerrarDescartavel(o, false);
    await encerrarDescartavel(b, false);
    await encerrarDescartavel(a);
  }
});
