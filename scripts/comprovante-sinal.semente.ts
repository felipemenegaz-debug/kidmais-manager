// Semente do roteiro com banco real (comprovante-sinal.navegador-real.cjs, Astra r1 P2-5). Só no banco de trabalho do
// cluster descartável já restaurado do modelo 145: empresa com o piloto da pré-reserva, Gestão com senha sintética, pedido
// com aceite, sessão da família e um comprovante enviado pelo mesmo serviço da rota. Tudo é gravado (COMMIT).
import assert from 'node:assert/strict';
import { completarCliente, cenario, dia, representante } from './integracao-importados-test-support.ts';
import { travarConfiguracaoAgenda } from '../lib/agenda/trava-configuracao.ts';
import { conectarDescartavel } from '../lib/comercial/postgres-descartavel.ts';
import { carregarComBanco, cliente, comercial, fechamento, porTransacao } from '../lib/marketing/harness-postgres.ts';

export async function semear(senhaHash: string, pepper: string) {
  const a = await conectarDescartavel({ travar: false });
  const antes = { FESTA_ENABLED: process.env.FESTA_ENABLED, CONTRATO_ACEITE_DEV_ENABLED: process.env.CONTRATO_ACEITE_DEV_ENABLED,
    IDENTIDADE_OTP_PEPPER: process.env.IDENTIDADE_OTP_PEPPER, IDENTIDADE_OTP_PROVIDER: process.env.IDENTIDADE_OTP_PROVIDER };
  process.env.FESTA_ENABLED = 'true';
  process.env.CONTRATO_ACEITE_DEV_ENABLED = 'true';
  process.env.IDENTIDADE_OTP_PEPPER = pepper;
  delete process.env.IDENTIDADE_OTP_PROVIDER;
  try {
    const servico = carregarComBanco('lib/pre-reserva/meu-pedido.ts', a, () => null) as typeof import('../lib/pre-reserva/meu-pedido.ts');
    const comp = carregarComBanco('lib/pre-reserva/comprovante.ts', a, () => null) as typeof import('../lib/pre-reserva/comprovante.ts');
    let codigo = '';
    const entrada = carregarComBanco('lib/pre-reserva/acesso-pedido.ts', a, () => null, {
      'identidade/delivery/index': { enviarOtpComAmbiente: async (e: { codigo: string }) => { codigo = e.codigo; } },
    }) as typeof import('../lib/pre-reserva/acesso-pedido.ts');

    const fx = await porTransacao(a)(async db => {
      const c = await cenario(a, 1);
      const gestor = await representante(a, c);
      await a.query(`UPDATE usuarios_administrativos SET senha_hash=$2, nome='Gestão Real', senha_alterada_em=clock_timestamp() - interval '1 hour'
        WHERE id=$1`, [gestor.usuarioId, senhaHash]);
      const email = (await a.query<{ email: string }>('SELECT email FROM usuarios_administrativos WHERE id=$1', [gestor.usuarioId])).rows[0].email;
      await a.query(`INSERT INTO pre_reserva_configuracoes(empresa_id,habilitada,sinal_centavos,atualizado_por) VALUES($1,true,10000,$2)`,
        [c.empresa, gestor.usuarioId]);
      await a.query(`INSERT INTO empresa_pix_recebimento(empresa_id,tipo_chave,chave,nome_recebedor,cidade_recebedor,atualizado_por)
        VALUES($1,'EMAIL','sinal@example.test','Buffet Teste','Sao Paulo',$2)`, [c.empresa, gestor.usuarioId]);
      const titular = await cliente(a, c.empresa, 'Titular Real', null);
      const cpf = await completarCliente(a, titular);
      await travarConfiguracaoAgenda(db, c.empresa, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
      const base = await comercial(a, c.empresa);
      const pedido = await fechamento(a, c.empresa, base, titular, { data: dia(90), status: 'AGUARDANDO_CONTRATO' });
      const { desafio } = await entrada.iniciarEntradaMeuPedido(db, c.empresa, cpf, 'WHATSAPP', pepper);
      const token = await entrada.confirmarEntradaMeuPedido(db, c.empresa, desafio, codigo, pepper);
      assert.ok(token);
      const sessao = await entrada.lerSessaoMeuPedido(db, c.empresa, token, pepper);
      assert.ok(sessao);
      return { empresa: c.empresa, email, pedido, token, sessao };
    });

    const [lido] = await porTransacao(a)(db => servico.listarMeuPedido(db, fx.empresa, fx.sessao, pepper));
    if (!lido.oferta.disponivel) throw new Error('oferta indisponível: ' + lido.oferta.motivo);
    const oferta = lido.oferta;
    await porTransacao(a)(db => servico.aceitarOfertaMeuPedido(db, fx.empresa, fx.sessao, fx.pedido,
      { termosVersao: oferta.termos.versao, versaoOferta: oferta.versaoOferta }, pepper));
    const arquivo = Buffer.from('%PDF-1.4\n% comprovante real sintético\n%%EOF\n');
    await porTransacao(a)(db => comp.enviarComprovante(db, fx.empresa, fx.sessao, fx.pedido,
      { arquivo, tipo: 'application/pdf', aceiteSequencia: 1, chave: crypto.randomUUID() }, pepper));
    const comprovante = (await a.query<{ id: string }>('SELECT id::text AS id FROM pre_reserva_comprovantes WHERE fechamento_id=$1', [fx.pedido])).rows;
    assert.equal(comprovante.length, 1);
    return { empresa: fx.empresa, email: fx.email, pedido: fx.pedido, token: fx.token, comprovante: comprovante[0].id };
  } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await a.end();
  }
}

/** Para o oráculo: a marcação gravou quem e quando. */
export async function lerConferencia(comprovante: string) {
  const a = await conectarDescartavel({ travar: false });
  try {
    return (await a.query<{ conferido_em: Date | null; conferido_por: string | null }>(
      'SELECT conferido_em, conferido_por::text FROM pre_reserva_comprovantes WHERE id=$1', [comprovante])).rows[0];
  } finally { await a.end(); }
}

export async function contarComprovantes(pedido: string) {
  const a = await conectarDescartavel({ travar: false });
  try {
    return Number((await a.query<{ n: string }>('SELECT count(*) AS n FROM pre_reserva_comprovantes WHERE fechamento_id=$1', [pedido])).rows[0].n);
  } finally { await a.end(); }
}
