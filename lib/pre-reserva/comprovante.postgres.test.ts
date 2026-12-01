// Comprovante do sinal (plano r3.1, migration 145), no modelo descartável 145: envio da família, repetição, limite,
// corrida da mesma chave, regra do sinal conferido igual à de meu-pedido.ts, conferência pela Gestão e os gatilhos da 145.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as aguardar } from 'node:timers/promises';
import type { Client } from 'pg';
import { ambienteAssinatura, cenario, completarCliente, dia, representante } from '../../scripts/integracao-importados-test-support.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import { conectarDescartavel, encerrarDescartavel } from '../comercial/postgres-descartavel.ts';
import { carregarComBanco, cliente, comercial, executor, fechamento, porTransacao } from '../marketing/harness-postgres.ts';
import type { SessaoMeuPedido } from './acesso-pedido.ts';
import type { EnvioComprovante, TipoComprovante } from './comprovante.ts';

const PEPPER = 'pepper-sintetico-comprovante';

async function ligarPiloto(a: Client, empresa: string, gestor: string) {
  await a.query(`INSERT INTO pre_reserva_configuracoes(empresa_id,habilitada,sinal_centavos,atualizado_por)
    VALUES($1,true,10000,$2)`, [empresa, gestor]);
  await a.query(`INSERT INTO empresa_pix_recebimento(empresa_id,tipo_chave,chave,nome_recebedor,cidade_recebedor,atualizado_por)
    VALUES($1,'EMAIL','sinal@example.test','Buffet Teste','Sao Paulo',$2)`, [empresa, gestor]);
}

async function esperarBloqueio(a: Client, pid: number) {
  const ate = Date.now() + 10_000;
  while (!(await a.query<{ bloqueada: boolean }>('SELECT pg_backend_pid()=ANY(pg_blocking_pids($1)) AS bloqueada', [pid])).rows[0].bloqueada) {
    assert.ok(Date.now() < ate, 'A segunda conexão deve esperar a primeira.');
    await aguardar(10);
  }
}

/** A primeira transação segura a trava do pedido; a segunda precisa esperar e só então decidir. */
async function corrida<T, U>(a: Client, b: Client, primeiro: () => Promise<T>, segundo: () => Promise<U>) {
  const pid = (await b.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await a.query('BEGIN');
  let espera: Promise<U> | undefined;
  try {
    const inicial = await primeiro();
    espera = porTransacao(b)(segundo);
    void espera.catch(() => {});
    await esperarBloqueio(a, pid);
    await a.query('COMMIT');
    return [inicial, await espera] as const;
  } finally {
    await a.query('ROLLBACK');
    await espera?.catch(() => {});
  }
}

const pdf = (marca: string = randomUUID()) => Buffer.from(`%PDF-1.4\n% ${marca}\n%%EOF\n`);
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]);
const envio = (arquivo: Buffer, aceiteSequencia: number, chave = randomUUID(), tipo: TipoComprovante = 'application/pdf'): EnvioComprovante =>
  ({ arquivo, tipo, aceiteSequencia, chave });

test('comprovante do sinal: envio, repetição, limite, corrida, sinal conferido, Gestão e gatilhos da 145', async t => {
  const a = await conectarDescartavel();
  const b = await conectarDescartavel({ travar: false });
  const restaurarAmbiente = ambienteAssinatura();
  try {
    const tx = executor(a);
    const servico = carregarComBanco('lib/pre-reserva/meu-pedido.ts', a, () => null) as typeof import('./meu-pedido.ts');
    const gestao = carregarComBanco('lib/pre-reserva/confirmacao.ts', a, () => null) as typeof import('./confirmacao.ts');
    const comp = carregarComBanco('lib/pre-reserva/comprovante.ts', a, () => null) as typeof import('./comprovante.ts');
    let codigo = '';
    const entrada = carregarComBanco('lib/pre-reserva/acesso-pedido.ts', a, () => null, {
      'identidade/delivery/index': { enviarOtpComAmbiente: async (e: { codigo: string }) => { codigo = e.codigo; } },
    }) as typeof import('./acesso-pedido.ts');

    const fx = await porTransacao(a)(async db => {
      const c = await cenario(a, 1);
      const e = await cenario(a, 0);
      const gestor = await representante(a, c);
      const gestorExterno = await representante(a, e);
      await ligarPiloto(a, c.empresa, gestor.usuarioId);
      const titular = await cliente(a, c.empresa, 'Titular', null);
      const outro = await cliente(a, c.empresa, 'Outro titular', null);
      const cpf = await completarCliente(a, titular);
      await completarCliente(a, outro);
      await travarConfiguracaoAgenda(db, c.empresa, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
      const base = await comercial(a, c.empresa);
      const pedido = await fechamento(a, c.empresa, base, titular, { data: dia(90), status: 'AGUARDANDO_CONTRATO' });
      const pedidoOutro = await fechamento(a, c.empresa, base, outro, { data: dia(91), status: 'AGUARDANDO_CONTRATO' });
      const { desafio } = await entrada.iniciarEntradaMeuPedido(db, c.empresa, cpf, 'WHATSAPP', PEPPER);
      const token = await entrada.confirmarEntradaMeuPedido(db, c.empresa, desafio, codigo, PEPPER);
      assert.ok(token);
      const sessao = await entrada.lerSessaoMeuPedido(db, c.empresa, token, PEPPER);
      assert.ok(sessao);
      return { empresa: c.empresa, gestor, gestorExterno, titular, outro, pedido, pedidoOutro, sessao, base };
    });
    const { empresa, gestor, gestorExterno, pedido, pedidoOutro, sessao } = fx;

    const enviar = (dados: EnvioComprovante, acesso: SessaoMeuPedido = sessao, p = pedido) =>
      porTransacao(a)(db => comp.enviarComprovante(db, empresa, acesso, p, dados, PEPPER));
    const linhas = async (sequencia?: number) => Number((await a.query<{ n: string }>(
      `SELECT count(*) AS n FROM pre_reserva_comprovantes WHERE fechamento_id=$1 AND ($2::int IS NULL OR aceite_sequencia=$2)`,
      [pedido, sequencia ?? null])).rows[0].n);
    const aceitar = async () => {
      const [lido] = await porTransacao(a)(db => servico.listarMeuPedido(db, empresa, sessao, PEPPER));
      const oferta = lido.oferta;
      if (!oferta.disponivel) throw new Error('oferta indisponível: ' + oferta.motivo);
      return porTransacao(a)(db => servico.aceitarOfertaMeuPedido(db, empresa, sessao, pedido,
        { termosVersao: oferta.termos.versao, versaoOferta: oferta.versaoOferta }, PEPPER));
    };
    const confirmar = (sequencia: number, valorCentavos: number, referencia: string, acao?: 'REGISTRAR_DIVERGENTE_A_DEVOLVER') =>
      porTransacao(a)(async db => {
        await db.query('SELECT 1 FROM empresas WHERE id=$1 FOR UPDATE', [empresa]);
        return gestao.confirmarSinal(db, gestor, pedido, { referencia, valorCentavos, aceiteSequencia: sequencia, ...(acao ? { acao } : {}) });
      });
    const naGestao = (tenant = gestor) => porTransacao(a)(db => comp.listarComprovantesNaGestao(db, tenant, pedido));
    const inserirDireto = (db: { query: Client['query'] }, sequencia: number, extra = '') => db.query(
      `INSERT INTO pre_reserva_comprovantes (empresa_id, fechamento_id, cliente_id, aceite_sequencia, chave_idempotencia, enviado_em,
         arquivo, arquivo_tipo, arquivo_tamanho, arquivo_sha256${extra ? ', conferido_em, conferido_por' : ''})
       VALUES ($1,$2,$3,$4,$5,'2000-01-01',$6,'application/pdf',1,$7${extra})`,
      [empresa, pedido, fx.titular, sequencia, 'f'.repeat(64), pdf(), '0'.repeat(64)]);

    await t.test('sem aceite, com outro titular e em pedido alheio o envio é recusado', async () => {
      await assert.rejects(enviar(envio(pdf(), 1)), { code: 'ACEITE_DESATUALIZADO' });
      await assert.rejects(enviar(envio(pdf(), 1), { ...sessao, clienteId: fx.outro }), { code: 'SESSAO_ENCERRADA' });
      await assert.rejects(enviar(envio(pdf(), 1), { ...sessao, empresaId: gestorExterno.empresaComprovada }), { code: 'SESSAO_ENCERRADA' });
      await assert.rejects(enviar(envio(pdf(), 1), sessao, pedidoOutro), { code: 'PEDIDO_INDISPONIVEL' });
      await assert.rejects(enviar(envio(pdf(), 1), sessao, randomUUID()), { code: 'PEDIDO_INDISPONIVEL' });
      assert.equal(await linhas(), 0);
    });

    const primeiro = pdf('primeiro');
    const chavePrimeiro = randomUUID();
    await t.test('envio, repetição da mesma chave, chave reutilizada e aceite desatualizado', async () => {
      assert.equal((await aceitar()).sequencia, 1);
      const recibo = await enviar(envio(primeiro, 1, chavePrimeiro));
      assert.deepEqual(recibo, { recebido: true, mensagem: comp.FRASE_RECEBIDO });
      assert.deepEqual(await enviar(envio(primeiro, 1, chavePrimeiro)), recibo);
      assert.equal(await linhas(), 1);
      await assert.rejects(enviar(envio(pdf(), 1, chavePrimeiro)), { code: 'CHAVE_REUTILIZADA' });
      await assert.rejects(enviar(envio(primeiro, 2, chavePrimeiro)), { code: 'CHAVE_REUTILIZADA' });
      await assert.rejects(enviar(envio(pdf(), 2)), { code: 'ACEITE_DESATUALIZADO' });
      const { rows: [linha] } = await a.query(`SELECT chave_idempotencia, arquivo_tamanho, arquivo_sha256, conferido_em
        FROM pre_reserva_comprovantes WHERE fechamento_id=$1`, [pedido]);
      assert.notEqual(linha.chave_idempotencia, chavePrimeiro, 'a chave em claro não é guardada');
      assert.equal(linha.arquivo_tamanho, primeiro.byteLength);
      assert.equal(linha.conferido_em, null);
      const familia = await porTransacao(a)(db => comp.listarComprovantesDaFamilia(db, empresa, sessao, pedido, PEPPER));
      assert.deepEqual(familia.envios.map(e => Object.keys(e).sort()), [['aceiteSequencia', 'enviadoEm']]);
    });

    await t.test('corrida da mesma chave grava uma linha e as duas respostas são iguais', async () => {
      const dados = envio(png(), 1, randomUUID(), 'image/png');
      const [um, dois] = await corrida(a, b, () => comp.enviarComprovante(tx, empresa, sessao, pedido, dados, PEPPER),
        () => comp.enviarComprovante(executor(b), empresa, sessao, pedido, dados, PEPPER));
      assert.deepEqual(um, dois);
      assert.equal(await linhas(), 2);
    });

    await t.test('valor divergente não encerra o envio; limite de 5 por aceite no serviço e no gatilho', async () => {
      assert.deepEqual(await confirmar(1, 11000, 'E1234567820261201123400011223341', 'REGISTRAR_DIVERGENTE_A_DEVOLVER'),
        { garantiaAte: null, motivo: 'VALOR_DIVERGENTE' });
      await enviar(envio(primeiro, 1));
      await enviar(envio(pdf(), 1));
      await enviar(envio(pdf(), 1));
      assert.equal(await linhas(1), 5);
      await assert.rejects(enviar(envio(pdf(), 1)), { code: 'LIMITE_DE_ENVIOS' });
      await assert.rejects(porTransacao(a)(db => inserirDireto(db as never, 1)), /limite de 5 comprovantes/);
      assert.equal(await linhas(1), 5);
    });

    let idRepetido = '';
    await t.test('Gestão: lista com alertas, papel, isolamento entre empresas, download e marcação de conferido', async () => {
      const lista = await naGestao();
      assert.ok(lista.disponivel);
      assert.equal(lista.aceiteAtual, 1);
      assert.equal(lista.frase, comp.FRASE_ALERTA);
      assert.equal(lista.comprovantes.length, 5);
      const repetidos = lista.comprovantes.filter(c => c.alertas.includes('ARQUIVO_REPETIDO'));
      assert.equal(repetidos.length, 2);
      assert.ok(lista.comprovantes.every(c => !c.alertas.includes('OFERTA_ANTERIOR')));
      idRepetido = repetidos[0].id;
      await assert.rejects(naGestao({ ...gestor, papelAtual: 'ADMINISTRATIVO' }), { httpStatus: 403 });
      await assert.rejects(naGestao(gestorExterno), { code: 'PEDIDO_INDISPONIVEL' });
      await assert.rejects(porTransacao(a)(db => comp.baixarComprovante(db, gestorExterno, pedido, idRepetido)),
        { code: 'COMPROVANTE_INDISPONIVEL' });
      await assert.rejects(porTransacao(a)(db => comp.baixarComprovante(db, gestor, pedidoOutro, idRepetido)),
        { code: 'COMPROVANTE_INDISPONIVEL' });
      const baixado = await porTransacao(a)(db => comp.baixarComprovante(db, gestor, pedido, idRepetido));
      assert.ok(Buffer.from(baixado.arquivo).equals(primeiro));
      assert.match(baixado.nome, /^comprovante-\d{4}-\d{2}-\d{2}\.pdf$/);

      await assert.rejects(porTransacao(a)(db => comp.marcarComprovanteConferido(db, gestorExterno, pedido, idRepetido)),
        { code: 'COMPROVANTE_INDISPONIVEL' });
      // Gestão certa, pedido trocado dentro da mesma empresa: 404 e nada marcado.
      await assert.rejects(porTransacao(a)(db => comp.marcarComprovanteConferido(db, gestor, pedidoOutro, idRepetido)),
        { code: 'COMPROVANTE_INDISPONIVEL', httpStatus: 404 });
      assert.equal((await a.query(`SELECT conferido_em FROM pre_reserva_comprovantes WHERE id=$1`, [idRepetido])).rows[0].conferido_em, null);
      const marcado = await porTransacao(a)(db => comp.marcarComprovanteConferido(db, gestor, pedido, idRepetido));
      assert.equal(marcado.conferido, true);
      await assert.rejects(porTransacao(a)(db => comp.marcarComprovanteConferido(db, gestor, pedido, idRepetido)), { code: 'JA_CONFERIDO' });
      const depois = (await naGestao());
      assert.ok(depois.disponivel);
      const linha = depois.comprovantes.find(c => c.id === idRepetido);
      assert.equal(linha?.conferidoPor, 'Representante 062');
      assert.equal((await a.query(`SELECT count(*)::int AS n FROM pre_reserva_recebimentos WHERE fechamento_id=$1`, [pedido])).rows[0].n, 1,
        'marcar como conferido não registra recebimento');
    });

    await t.test('gatilhos: sem DELETE, só C1 muda, só Gestão ativa marca, READ COMMITTED e estado inicial forçado', async () => {
      const dentro = async (fn: () => Promise<unknown>, esperado: RegExp) => {
        await a.query('BEGIN');
        try { await assert.rejects(fn(), esperado); } finally { await a.query('ROLLBACK'); }
      };
      await dentro(() => a.query('DELETE FROM pre_reserva_comprovantes WHERE id=$1', [idRepetido]), /não pode ser apagado/);
      await dentro(() => a.query('TRUNCATE pre_reserva_comprovantes CASCADE'), /não aceita TRUNCATE/);
      await dentro(() => a.query(`UPDATE pre_reserva_comprovantes SET arquivo='\\x00' WHERE id=$1`, [idRepetido]), /só a marcação/);
      await dentro(() => a.query(`UPDATE pre_reserva_comprovantes SET conferido_em=NULL, conferido_por=NULL WHERE id=$1`, [idRepetido]),
        /já marcado/);
      const { rows: [livre] } = await a.query<{ id: string }>(
        `SELECT id FROM pre_reserva_comprovantes WHERE fechamento_id=$1 AND conferido_em IS NULL LIMIT 1`, [pedido]);
      await dentro(() => a.query(`UPDATE pre_reserva_comprovantes SET conferido_em=now(), conferido_por=$2 WHERE id=$1`,
        [livre.id, gestorExterno.usuarioId]), /violates foreign key|viola a restrição de chave estrangeira|membership/);
      await a.query('BEGIN');
      try {
        const operador = (await a.query<{ usuario_id: string }>(`SELECT usuario_id FROM memberships WHERE empresa_id=$1
          AND papel='ADMINISTRATIVO' AND status='ATIVA' LIMIT 1`, [empresa])).rows[0].usuario_id;
        await assert.rejects(a.query(`UPDATE pre_reserva_comprovantes SET conferido_em=now(), conferido_por=$2 WHERE id=$1`,
          [livre.id, operador]), /membership ativa da Gestão/);
      } finally { await a.query('ROLLBACK'); }
      await a.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      try { await assert.rejects(inserirDireto(a, 1), /READ COMMITTED/); } finally { await a.query('ROLLBACK'); }
    });

    await t.test('novo aceite: anteriores ganham alerta de oferta anterior; estado inicial forçado; 10 MiB exatos', async () => {
      // Sinal novo: a oferta muda e o próximo aceite é o nº 2.
      await a.query('UPDATE pre_reserva_configuracoes SET sinal_centavos=12000 WHERE empresa_id=$1', [empresa]);
      assert.equal((await aceitar()).sequencia, 2);
      await assert.rejects(enviar(envio(pdf(), 1)), { code: 'ACEITE_DESATUALIZADO' });
      // O gatilho recusa sozinho, sem o serviço na frente: o comprovante precisa ser do último aceite.
      await assert.rejects(porTransacao(a)(db => inserirDireto(db as never, 1)), /último aceite/);
      const lista = await naGestao();
      assert.ok(lista.disponivel);
      assert.ok(lista.comprovantes.every(c => c.alertas.includes('OFERTA_ANTERIOR')));
      await a.query('BEGIN');
      try {
        await inserirDireto(a, 2, `, now() - interval '1 day', '${gestor.usuarioId}'`);
        const { rows: [r] } = await a.query(`SELECT enviado_em > now() - interval '1 minute' AS recente, conferido_em, conferido_por,
          arquivo_tamanho = octet_length(arquivo) AS tamanho, arquivo_sha256 = encode(sha256(arquivo),'hex') AS sha
          FROM pre_reserva_comprovantes WHERE fechamento_id=$1 AND aceite_sequencia=2`, [pedido]);
        assert.deepEqual(r, { recente: true, conferido_em: null, conferido_por: null, tamanho: true, sha: true });
      } finally { await a.query('ROLLBACK'); }
      const grande = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(comp.TETO_ARQUIVO - 9, 0x20)]);
      assert.equal(grande.byteLength, comp.TETO_ARQUIVO);
      await enviar(envio(grande, 2));
      assert.equal(await linhas(2), 1);
    });

    await t.test('recebimento conferido sem garantia (motivo NULL e MENOS_DE_24_HORAS) encerra o aceite no serviço e no gatilho', async () => {
      for (const [motivo, e2e] of [[null, 'E12345678202612011234Nulo0000001'], ['MENOS_DE_24_HORAS', 'E12345678202612011234Menos000001']] as const) {
        await a.query('BEGIN');
        try {
          await travarConfiguracaoAgenda(tx, empresa, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
          await a.query(`INSERT INTO pre_reserva_recebimentos (empresa_id, fechamento_id, end_to_end_id, valor_centavos, confirmado_por,
              aceite_sequencia, motivo_sem_garantia) VALUES ($1,$2,$3,12000,$4,2,$5)`, [empresa, pedido, e2e, gestor.usuarioId, motivo]);
          await assert.rejects(comp.enviarComprovante(tx, empresa, sessao, pedido, envio(pdf(), 2), PEPPER),
            { code: 'SINAL_JA_CONFERIDO', httpStatus: 409 }, String(motivo));
          await assert.rejects(inserirDireto(a, 2), /o aceite já tem recebimento conferido/, String(motivo));
        } finally { await a.query('ROLLBACK'); }
      }
      assert.equal(await linhas(2), 1);
    });

    await t.test('sinal com garantia encerra os envios no serviço e no gatilho', async () => {
      const garantia = await confirmar(2, 12000, 'E1234567820261201123400011223342');
      assert.ok(garantia.garantiaAte);
      await assert.rejects(enviar(envio(pdf(), 2)), { code: 'SINAL_JA_CONFERIDO', message: comp.FRASE_SINAL_JA_CONFERIDO });
      await assert.rejects(porTransacao(a)(db => inserirDireto(db as never, 2)), /garantia/);
      assert.equal(await linhas(2), 1);
    });

    await t.test('pedido fora de AGUARDANDO_CONTRATO e tabela ausente', async () => {
      await a.query('BEGIN');
      try {
        await a.query('ALTER TABLE pre_reserva_comprovantes RENAME TO pre_reserva_comprovantes_fora');
        await assert.rejects(comp.enviarComprovante(tx, empresa, sessao, pedido, envio(pdf(), 2), PEPPER), { code: 'PRE_RESERVA_INDISPONIVEL' });
        assert.deepEqual(await comp.listarComprovantesNaGestao(tx, gestor, pedido), { disponivel: false });
        await assert.rejects(comp.listarComprovantesDaFamilia(tx, empresa, sessao, pedido, PEPPER), { code: 'PRE_RESERVA_INDISPONIVEL', httpStatus: 503 });
        await assert.rejects(comp.baixarComprovante(tx, gestor, pedido, idRepetido), { code: 'COMPROVANTE_INDISPONIVEL' });
      } finally { await a.query('ROLLBACK'); }
      const fechado = await porTransacao(a)(async db => {
        await travarConfiguracaoAgenda(db, empresa, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
        return fechamento(a, empresa, fx.base, fx.titular, { data: dia(95), status: 'CANCELADO' });
      });
      await assert.rejects(enviar(envio(pdf(), 1), sessao, fechado), { code: 'PEDIDO_FECHADO' });
    });
  } finally {
    restaurarAmbiente();
    await encerrarDescartavel(b, false);
    await encerrarDescartavel(a);
  }
});
