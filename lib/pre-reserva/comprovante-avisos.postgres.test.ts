// Avisos do comprovante do sinal (plano r3.1, S2), no modelo descartável 145: regra de comprovante pendente (selo, e-mail
// e 12 h), e-mail de chegada um por pedido por hora com trava entre workers, aviso de 12 h uma vez por comprovante.
import assert from 'node:assert/strict';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as aguardar } from 'node:timers/promises';
import type { Client } from 'pg';
import { ambienteAssinatura, cenario, completarCliente, dia, representante } from '../../scripts/integracao-importados-test-support.ts';
import type { MensagemEmail } from '../acessos/email.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import { conectarDescartavel, encerrarDescartavel } from '../comercial/postgres-descartavel.ts';
import { carregarComBanco, cliente, comercial, executor, fechamento, porTransacao } from '../marketing/harness-postgres.ts';

const PEPPER = 'pepper-sintetico-avisos';
const ORIGEM = 'https://painel.example.test';
const LIGADO = { PRE_RESERVA_COMPROVANTE: 'on' };

const pdf = () => Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n%%EOF\n`);
const referencia = () => 'E' + Array.from({ length: 20 }, () => randomInt(10)).join('') + randomUUID().replaceAll('-', '').slice(0, 11);

async function esperarBloqueio(a: Client, pid: number) {
  const ate = Date.now() + 10_000;
  while (!(await a.query<{ bloqueada: boolean }>('SELECT pg_backend_pid()=ANY(pg_blocking_pids($1)) AS bloqueada', [pid])).rows[0].bloqueada) {
    assert.ok(Date.now() < ate, 'O segundo worker deve esperar a trava do primeiro.');
    await aguardar(10);
  }
}

/** Mexe no relógio de uma linha histórica sem os gatilhos (só no banco descartável, para simular a passagem do tempo). */
async function semGatilhos(a: Client, sql: string, valores: unknown[]) {
  await a.query('BEGIN');
  try {
    await a.query('SET LOCAL session_replication_role = replica');
    await a.query(sql, valores);
    await a.query('COMMIT');
  } catch (erro) { await a.query('ROLLBACK'); throw erro; }
}

test('avisos do comprovante: regra de pendente, chegada por hora com trava, 12 horas uma vez, chave desligada', async t => {
  const a = await conectarDescartavel();
  const b = await conectarDescartavel({ travar: false });
  const restaurarAmbiente = ambienteAssinatura();
  try {
    const servico = carregarComBanco('lib/pre-reserva/meu-pedido.ts', a, () => null) as typeof import('./meu-pedido.ts');
    const gestao = carregarComBanco('lib/pre-reserva/confirmacao.ts', a, () => null) as typeof import('./confirmacao.ts');
    const comp = carregarComBanco('lib/pre-reserva/comprovante.ts', a, () => null) as typeof import('./comprovante.ts');
    const avisos = carregarComBanco('lib/pre-reserva/comprovante-avisos.ts', a, () => null) as typeof import('./comprovante-avisos.ts');
    let codigo = '';
    const entrada = carregarComBanco('lib/pre-reserva/acesso-pedido.ts', a, () => null, {
      'identidade/delivery/index': { enviarOtpComAmbiente: async (e: { codigo: string }) => { codigo = e.codigo; } },
    }) as typeof import('./acesso-pedido.ts');

    const fx = await porTransacao(a)(async db => {
      const c = await cenario(a, 1);
      const e = await cenario(a, 0);
      const gestor = await representante(a, c);
      const gestorExterno = await representante(a, e);
      await a.query(`INSERT INTO pre_reserva_configuracoes(empresa_id,habilitada,sinal_centavos,atualizado_por) VALUES($1,true,10000,$2)`,
        [c.empresa, gestor.usuarioId]);
      await a.query(`INSERT INTO empresa_pix_recebimento(empresa_id,tipo_chave,chave,nome_recebedor,cidade_recebedor,atualizado_por)
        VALUES($1,'EMAIL','sinal@example.test','Buffet Teste','Sao Paulo',$2)`, [c.empresa, gestor.usuarioId]);
      const titular = await cliente(a, c.empresa, 'Titular dos avisos', null);
      const cpf = await completarCliente(a, titular);
      await travarConfiguracaoAgenda(db, c.empresa, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
      const pedido = await fechamento(a, c.empresa, await comercial(a, c.empresa), titular, { data: dia(90), status: 'AGUARDANDO_CONTRATO' });
      const { desafio } = await entrada.iniciarEntradaMeuPedido(db, c.empresa, cpf, 'WHATSAPP', PEPPER);
      const token = await entrada.confirmarEntradaMeuPedido(db, c.empresa, desafio, codigo, PEPPER);
      const sessao = token ? await entrada.lerSessaoMeuPedido(db, c.empresa, token, PEPPER) : null;
      assert.ok(sessao);
      return { empresa: c.empresa, gestor, gestorExterno, pedido, sessao };
    });
    const { empresa, gestor, gestorExterno, pedido, sessao } = fx;
    const emailGestor = (await a.query<{ email: string }>('SELECT email FROM usuarios_administrativos WHERE id=$1', [gestor.usuarioId])).rows[0].email;

    const aceitar = async () => {
      const [lido] = await porTransacao(a)(db => servico.listarMeuPedido(db, empresa, sessao, PEPPER));
      const oferta = lido.oferta;
      if (!oferta.disponivel) throw new Error('oferta indisponível: ' + oferta.motivo);
      return porTransacao(a)(db => servico.aceitarOfertaMeuPedido(db, empresa, sessao, pedido,
        { termosVersao: oferta.termos.versao, versaoOferta: oferta.versaoOferta }, PEPPER));
    };
    const enviar = async (sequencia: number) => {
      const chave = randomUUID();
      await porTransacao(a)(db => comp.enviarComprovante(db, empresa, sessao, pedido,
        { arquivo: pdf(), tipo: 'application/pdf', aceiteSequencia: sequencia, chave }, PEPPER));
      return (await a.query<{ id: string }>('SELECT id FROM pre_reserva_comprovantes WHERE chave_idempotencia=$1', [createHash('sha256').update(chave).digest('hex')])).rows[0].id;
    };
    const confirmar = (sequencia: number, valorCentavos: number, acao?: 'REGISTRAR_DIVERGENTE_A_DEVOLVER') =>
      porTransacao(a)(async db => {
        await db.query('SELECT 1 FROM empresas WHERE id=$1 FOR UPDATE', [empresa]);
        return gestao.confirmarSinal(db, gestor, pedido, { referencia: referencia(), valorCentavos, aceiteSequencia: sequencia, ...(acao ? { acao } : {}) });
      });
    const aguardando = (e = empresa) => porTransacao(a)(db => avisos.listarSinaisAguardando(db, e));
    const contarAvisos = async (tipo: string) => Number((await a.query<{ n: string }>(
      'SELECT count(*) AS n FROM pre_reserva_comprovante_avisos WHERE fechamento_id=$1 AND tipo=$2', [pedido, tipo])).rows[0].n);
    const caixa: MensagemEmail[] = [];
    const processar = (env: Record<string, string | undefined> = LIGADO) => avisos.processarAvisosComprovantes({
      transacao: porTransacao(a), env, origem: ORIGEM,
      enviar: async m => { caixa.push(m); return { provedor: 'arquivo', idExterno: null }; },
    });

    let c1 = '', c2 = '';
    await t.test('sem comprovante não há selo; com envio o pedido aparece só na própria empresa', async () => {
      assert.deepEqual(await aguardando(), []);
      assert.equal((await aceitar()).sequencia, 1);
      c1 = await enviar(1);
      const lista = await aguardando();
      assert.equal(lista.length, 1);
      assert.equal(lista[0].fechamentoId, pedido);
      assert.equal(lista[0].cliente, 'Titular dos avisos');
      assert.equal(lista[0].comprovantes, 1);
      assert.deepEqual(await aguardando(gestorExterno.empresaComprovada), []);
    });

    await t.test('chave desligada não lê nem envia; ligada avisa a Gestão uma vez e não repete na mesma hora', async () => {
      assert.deepEqual(await processar({}), { desligado: true, enviados: 0, falhas: 0 });
      assert.equal(await contarAvisos('CHEGADA'), 0);
      assert.deepEqual(await processar(), { desligado: false, instalada: true, enviados: 1, falhas: 0 });
      assert.equal(caixa.length, 1);
      assert.equal(caixa[0].para, emailGestor);
      assert.match(caixa[0].assunto, /comprovante do sinal recebido/);
      assert.ok(caixa[0].texto.includes(`${ORIGEM}/admin/fechamentos/${pedido}/revisao`));
      assert.doesNotMatch(caixa[0].texto, /Titular|sinal@example/);
      assert.equal(await contarAvisos('CHEGADA'), 1);
      assert.deepEqual(await processar(), { desligado: false, instalada: true, enviados: 0, falhas: 0 });
      c2 = await enviar(1);
      assert.equal(await porTransacao(a)(db => avisos.autorizarAvisoChegada(db, empresa, pedido)), false, 'menos de 60 minutos');
      assert.equal(await contarAvisos('CHEGADA'), 1);
    });

    await t.test('dois workers no mesmo pedido: um autoriza, o outro espera a trava, relê e não autoriza', async () => {
      await semGatilhos(a, `UPDATE pre_reserva_comprovante_avisos SET autorizado_em = autorizado_em - interval '61 minutes'
        WHERE fechamento_id=$1 AND tipo='CHEGADA'`, [pedido]);
      const pid = (await b.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      await a.query('BEGIN');
      let segundo: Promise<boolean> | undefined;
      try {
        const primeiro = await avisos.autorizarAvisoChegada(executor(a), empresa, pedido);
        segundo = porTransacao(b)(db => avisos.autorizarAvisoChegada(db, empresa, pedido));
        void segundo.catch(() => {});
        await esperarBloqueio(a, pid);
        await a.query('COMMIT');
        assert.equal(primeiro, true);
        assert.equal(await segundo, false);
      } finally {
        await a.query('ROLLBACK');
        await segundo?.catch(() => {});
      }
      assert.equal(await contarAvisos('CHEGADA'), 2);
    });

    await t.test('Pix divergente não encerra o pendente; aviso de 12 h uma vez por comprovante', async () => {
      await confirmar(1, 5000, 'REGISTRAR_DIVERGENTE_A_DEVOLVER');
      assert.equal((await aguardando())[0]?.comprovantes, 2);
      assert.equal(await porTransacao(a)(db => avisos.autorizarAvisoDozeHoras(db, empresa, c1)), false, 'ainda não fez 12 horas');
      await semGatilhos(a, `UPDATE pre_reserva_comprovantes SET enviado_em = enviado_em - interval '13 hours' WHERE id=$1`, [c1]);
      caixa.length = 0;
      assert.deepEqual(await processar(), { desligado: false, instalada: true, enviados: 1, falhas: 0 });
      assert.match(caixa[0].assunto, /aguardando há 12 horas/);
      assert.equal(await contarAvisos('DOZE_HORAS'), 1);
      assert.equal(await porTransacao(a)(db => avisos.autorizarAvisoDozeHoras(db, empresa, c1)), false, 'uma vez por comprovante');
      assert.deepEqual(await processar(), { desligado: false, instalada: true, enviados: 0, falhas: 0 });
    });

    await t.test('marcação da Gestão encerra o pendente e o aviso de 12 h de comprovante conferido', async () => {
      await porTransacao(a)(db => comp.marcarComprovanteConferido(db, gestor, pedido, c2));
      await semGatilhos(a, `UPDATE pre_reserva_comprovantes SET enviado_em = enviado_em - interval '13 hours' WHERE id=$1`, [c2]);
      assert.equal(await porTransacao(a)(db => avisos.autorizarAvisoDozeHoras(db, empresa, c2)), false);
      await porTransacao(a)(db => comp.marcarComprovanteConferido(db, gestor, pedido, c1));
      assert.deepEqual(await aguardando(), []);
    });

    await t.test('pedido recusado, cancelado ou expirado: sem selo, sem aviso de 12 h e o worker não envia', async () => {
      const c = await enviar(1);
      assert.deepEqual((await aguardando()).map(p => p.comprovantes), [1]);
      await semGatilhos(a, `UPDATE pre_reserva_comprovantes SET enviado_em = enviado_em - interval '13 hours' WHERE id=$1`, [c]);
      const statusAntes = (await a.query<{ status: string }>('SELECT status FROM fechamentos WHERE id=$1', [pedido])).rows[0].status;
      caixa.length = 0;
      for (const status of ['CANCELADO', 'RECUSADO', 'EXPIRADO']) {
        await semGatilhos(a, 'UPDATE fechamentos SET status=$2 WHERE id=$1', [pedido, status]);
        assert.deepEqual(await aguardando(), [], `${status}: fora do selo`);
        assert.equal(await porTransacao(a)(db => avisos.autorizarAvisoDozeHoras(db, empresa, c)), false, `${status}: sem aviso de 12 h`);
        assert.deepEqual(await processar(), { desligado: false, instalada: true, enviados: 0, falhas: 0 });
      }
      assert.equal(caixa.length, 0);
      assert.equal(await contarAvisos('DOZE_HORAS'), 1, 'só o aviso de 12 h do c1, de antes');
      // Pedido de volta ao estado anterior: o mesmo comprovante volta a ser pendente (a regra olha o estado atual).
      await semGatilhos(a, 'UPDATE fechamentos SET status=$2 WHERE id=$1', [pedido, statusAntes]);
      assert.deepEqual((await aguardando()).map(p => p.comprovantes), [1]);
      await porTransacao(a)(db => comp.marcarComprovanteConferido(db, gestor, pedido, c));
      assert.deepEqual(await aguardando(), []);
    });

    await t.test('aceite novo: recebimento do aceite anterior não encerra; recebimento conferido do mesmo aceite encerra', async () => {
      // Comprovante do aceite nº 1 sem marcação: pendente até chegar o aceite novo; depois dele, não conta mais.
      await enviar(1);
      assert.deepEqual((await aguardando()).map(p => p.comprovantes), [1]);
      await a.query('UPDATE pre_reserva_configuracoes SET sinal_centavos=12000 WHERE empresa_id=$1', [empresa]);
      assert.equal((await aceitar()).sequencia, 2);
      assert.deepEqual(await aguardando(), [], 'comprovante de aceite anterior não deixa o pedido pendente');
      const c3 = await enviar(2);
      // Recebimento sem motivo (conferido) do aceite nº 1: não é do aceite atual e não encerra o comprovante do nº 2.
      await semGatilhos(a, `INSERT INTO pre_reserva_recebimentos (empresa_id, fechamento_id, end_to_end_id, valor_centavos, confirmado_por, aceite_sequencia)
        VALUES ($1,$2,$3,10000,$4,1)`, [empresa, pedido, referencia(), gestor.usuarioId]);
      assert.deepEqual((await aguardando()).map(p => p.comprovantes), [1]);
      await confirmar(2, 12000);
      assert.deepEqual(await aguardando(), []);
      assert.equal(await porTransacao(a)(db => avisos.autorizarAvisoChegada(db, empresa, pedido)), false);
      await semGatilhos(a, `UPDATE pre_reserva_comprovantes SET enviado_em = enviado_em - interval '13 hours' WHERE id=$1`, [c3]);
      assert.equal(await porTransacao(a)(db => avisos.autorizarAvisoDozeHoras(db, empresa, c3)), false);
    });

    await t.test('aviso só por INSERT: UPDATE, DELETE e pedido de outra empresa recusados', async () => {
      await assert.rejects(a.query('UPDATE pre_reserva_comprovante_avisos SET tipo=tipo WHERE fechamento_id=$1', [pedido]), /histórico/);
      await assert.rejects(a.query('DELETE FROM pre_reserva_comprovante_avisos WHERE fechamento_id=$1', [pedido]), /histórico/);
      await assert.rejects(a.query(`INSERT INTO pre_reserva_comprovante_avisos (empresa_id, fechamento_id, tipo) VALUES ($1,$2,'CHEGADA')`,
        [gestorExterno.empresaComprovada, pedido]), /outra empresa/);
    });
  } finally {
    restaurarAmbiente();
    await encerrarDescartavel(b, false);
    await encerrarDescartavel(a);
  }
});
