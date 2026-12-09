import test from 'node:test';
import assert from 'node:assert/strict';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from './teste-componente.ts';
import type { SituacaoHorario } from '../../lib/contratos/reservas/situacao.ts';

/**
 * F4b r1 (Fable P3): a linha do horário no topo do contrato e o aviso "Reservas que vencem em 24 h" do início.
 * Botões só pelo que o servidor devolve em `acoes`; Renovar e Soltar pedem confirmação; Reservar horário leva um UUID novo
 * por clique (a chave de idempotência do núcleo).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function montar(horario: SituacaoHorario, confirmar: boolean) {
  const pedidos: Array<{ titulo: string; texto: string }> = [];
  const enviados: Array<{ body: Record<string, unknown>; url: string }> = [];
  const dialogo = { confirmar: async (titulo: string, t: string) => { pedidos.push({ titulo, texto: t }); return confirmar; } };
  const tela = carregarComponente('components/admin/HorarioDoContrato.tsx', {
    '@/components/JanelaConfirmacao': { dialogo }, './contratos-ux.module.css': cssFalso,
  });
  const enviar = async (body: Record<string, unknown>, url: string) => { enviados.push({ body, url }); return { ok: true }; };
  const render = () => tela.render('HorarioDoContrato', { horario, busy: false, enviar });
  return { pedidos, enviados, render };
}
const base: SituacaoHorario = { tipo: 'RESERVADO', frase: 'Horário reservado para Ana até 11/12 12:00', detalhe: null, alerta: false,
  selo: 'Vence amanhã', prazo: '2026-12-11T15:00:00.000Z', acoes: {} };
const clicar = async (r: unknown, rotulo: string) => {
  (achar(r, 'button', rotulo).props.onClick as (e: unknown) => void)({ currentTarget: {} });
  for (let i = 0; i < 3; i++) await tique();
};
const botoes = (r: unknown) => elementos(r).filter((e) => e.type === 'button').map((e) => texto(e).trim());

test('sem ações do servidor: frase e selo, nenhum botão', () => {
  const r = montar(base, true).render();
  assert.match(texto(r), /Horário reservado para Ana até 11\/12 12:00/);
  assert.match(texto(r), /Vence amanhã/);
  assert.deepEqual(botoes(r), []);
});

test('Renovar e Soltar: cancelar a confirmação não envia; confirmar envia a ação para a versão da reserva', async () => {
  const horario = { ...base, acoes: { renovar: { reservaId: 'r1', versaoId: 'v1' }, soltar: { reservaId: 'r1', versaoId: 'v1', aviso: 'Aviso do servidor' } } };
  const nao = montar(horario, false);
  await clicar(nao.render(), 'Renovar a reserva');
  await clicar(nao.render(), 'Soltar o horário');
  assert.deepEqual(nao.pedidos.map((p) => p.titulo), ['Renovar a reserva', 'Soltar o horário']);
  assert.equal(nao.pedidos[1].texto, 'Aviso do servidor', 'a confirmação de Soltar usa o aviso do servidor');
  assert.deepEqual(nao.enviados, []);

  const sim = montar(horario, true);
  assert.deepEqual(botoes(sim.render()), ['Renovar a reserva', 'Soltar o horário']);
  await clicar(sim.render(), 'Renovar a reserva');
  await clicar(sim.render(), 'Soltar o horário');
  assert.deepEqual(sim.enviados, [
    { body: { acao: 'renovar_reserva', reservaId: 'r1', versaoId: 'v1' }, url: '/api/admin/contratos/versoes/v1' },
    { body: { acao: 'soltar_reserva', reservaId: 'r1', versaoId: 'v1' }, url: '/api/admin/contratos/versoes/v1' },
  ]);
});

test('Reservar horário: sem confirmação, com a última reserva vista e um UUID novo a cada clique', async () => {
  const m = montar({ ...base, tipo: 'LEGADO', acoes: { reservar: { ultimaReservaId: null, versaoId: 'v2' } } }, true);
  assert.deepEqual(botoes(m.render()), ['Reservar horário']);
  await clicar(m.render(), 'Reservar horário');
  await clicar(m.render(), 'Reservar horário');
  assert.deepEqual(m.pedidos, []);
  assert.equal(m.enviados.length, 2);
  for (const e of m.enviados) {
    assert.equal(e.url, '/api/admin/contratos/versoes/v2');
    assert.equal(e.body.acao, 'reservar_horario');
    assert.equal(e.body.ultimaReservaId, null);
    assert.match(String(e.body.chaveIdempotencia), UUID);
  }
  assert.notEqual(m.enviados[0].body.chaveIdempotencia, m.enviados[1].body.chaveIdempotencia);
});

test('aviso do início: quantidade da rota; zero com 0, falha ou resposta inválida', async () => {
  const ler = async (responder: () => Promise<Response>) => {
    const tela = carregarComponente('components/admin/ReservasVencendo.ts', { '@/lib/http/admin-fetch': { adminFetch: responder } });
    tela.render('useReservasVencendo');
    tela.efeitos();
    for (let i = 0; i < 4; i++) await tique();
    return tela.render('useReservasVencendo') as number;
  };
  const com = (data: unknown, ok = true) => async () => Response.json({ ok, data }, { status: ok ? 200 : 500 });
  assert.equal(await ler(com({ quantidade: 3 })), 3);
  assert.equal(await ler(com({ quantidade: 1 })), 1);
  assert.equal(await ler(com({ quantidade: 0 })), 0);
  assert.equal(await ler(com({ quantidade: 'x' })), 0);
  assert.equal(await ler(com(null, false)), 0);
  assert.equal(await ler(async () => { throw new Error('rede'); }), 0);
  const { detalheReservasVencendo } = carregarComponente('components/admin/ReservasVencendo.ts', { '@/lib/http/admin-fetch': { adminFetch: async () => new Response() } })
    .modulo as { detalheReservasVencendo: (n: number) => string };
  assert.equal(detalheReservasVencendo(1), '1 contrato aguardando assinatura');
  assert.equal(detalheReservasVencendo(4), '4 contratos aguardando assinatura');
});

test('r11 (Fable P3): um parágrafo por motivo no detalhe; sem detalhes, o detalhe único', () => {
  const paragrafos = (r: unknown) => elementos(r).filter((e) => e.type === 'p').map((e) => texto(e).trim());
  const varios = montar({ ...base, detalhe: 'Motivo um. Motivo dois.', detalhes: ['Motivo um.', 'Motivo dois.'] }, true).render();
  assert.deepEqual(paragrafos(varios).slice(1), ['Motivo um.', 'Motivo dois.']);
  const unico = montar({ ...base, detalhe: 'Só um motivo.' }, true).render();
  assert.deepEqual(paragrafos(unico).slice(1), ['Só um motivo.']);
  assert.deepEqual(paragrafos(montar(base, true).render()).slice(1), []);
});
