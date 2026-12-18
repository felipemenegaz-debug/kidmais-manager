import test from 'node:test';
import assert from 'node:assert/strict';
import { decidir, desfecho, formularioLiberado, LIVRE, MSG_AGUARDE, MSG_RESOLVA_AVISOS, MSG_RESOLVA_INCERTO, type EnvioEfetivo, type EnvioTela, type EstadoEnvio, type Pedido } from './comando-pendente.ts';

const URL = '/api/admin/festas/f1/equipe';
const ids = () => { let c = 0, s = 0; return { chave: () => `chave-${++c}`, seq: () => ++s }; };
const criar = (horaFim = '20:00'): EnvioTela => ({ url: URL, corpo: { acao: 'criar_vaga', versaoId: 'v1', funcao: 'Monitor', data: '2029-01-02', horaInicio: '15:00', horaFim }, sucesso: 'Vaga criada.' });

/** Servidor sintético idempotente: chave já vista devolve o resultado gravado; avisos sem confirmarAvisos não gravam. */
function servidor() {
  const porChave = new Map<string, { ok: boolean; vagaId?: string; codigo?: string; avisos?: { tipo: string; mensagem: string }[] }>();
  const vagas: string[] = [], eventos: string[] = [];
  return {
    vagas, eventos,
    post(e: EnvioEfetivo): { ok: boolean; vagaId?: string; codigo?: string; avisos?: { tipo: string; mensagem: string }[] } {
      const gravado = porChave.get(e.chave);
      if (gravado) return gravado;
      if (e.corpo.horaFim === '20:00' && e.corpo.confirmarAvisos !== true) return { ok: false, codigo: 'AVISOS', avisos: [{ tipo: 'FORA_DO_HORARIO', mensagem: 'O turno passa do horário da festa.' }] };
      const vagaId = `vaga-${vagas.length + 1}`;
      vagas.push(vagaId); eventos.push(`VAGA_CRIADA:${vagaId}`);
      const r = { ok: true, vagaId };
      porChave.set(e.chave, r);
      return r;
    },
  };
}

/** Roda pedidos; `perder` = a resposta desse envio se perde DEPOIS do commit no servidor. */
function roteiro(pedidos: Array<Pedido | { tipo: 'PERDER_PROXIMA' }>) {
  const g = ids(), srv = servidor();
  let estado: EstadoEnvio = LIVRE, perder = false;
  const efeitos: string[] = [];
  for (const p of pedidos) {
    if (p.tipo === 'PERDER_PROXIMA') { perder = true; continue; }
    const r = decidir(estado, p, g);
    estado = r.estado; efeitos.push(r.efeito.tipo);
    if (r.efeito.tipo === 'ENVIAR') {
      const resp = srv.post(r.efeito.efetivo);
      const volta = perder ? decidir(estado, { tipo: 'RESPOSTA', seq: r.efeito.seq, desfecho: 'INCERTO', resposta: null }, g)
        : decidir(estado, { tipo: 'RESPOSTA', seq: r.efeito.seq, desfecho: 'DEFINITIVO', resposta: resp }, g);
      perder = false;
      estado = volta.estado; efeitos.push(volta.efeito.tipo);
    }
  }
  return { estado, efeitos, srv };
}

test('D1: aviso → Salvar mesmo assim → resposta da confirmação perdida depois do commit → Tentar de novo: uma vaga, um evento', () => {
  const { srv, estado } = roteiro([{ tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar() }, { tipo: 'PERDER_PROXIMA' }, { tipo: 'CONFIRMAR_AVISOS' }, { tipo: 'TENTAR_DE_NOVO' }]);
  assert.deepEqual([srv.vagas.length, srv.eventos.length], [1, 1]);
  assert.equal(estado.fase, 'LIVRE');
});

test('D1: o mesmo cenário repetindo por Salvar (botão ou Enter, mesmo corpo da tela, sem confirmarAvisos): uma vaga, um evento', () => {
  const { srv, efeitos } = roteiro([{ tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar() }, { tipo: 'PERDER_PROXIMA' }, { tipo: 'CONFIRMAR_AVISOS' },
    { tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar() }, { tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar() }]);
  assert.deepEqual([srv.vagas.length, srv.eventos.length], [1, 1], JSON.stringify(efeitos));
});

test('D1: com resultado incerto, Salvar repete o envio EFETIVO guardado (corpo com confirmarAvisos e a mesma chave), mesmo que o pedido traga outro corpo', () => {
  const g = ids();
  let e = decidir(LIVRE, { tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar() }, g).estado;
  e = decidir(e, { tipo: 'RESPOSTA', seq: 1, desfecho: 'DEFINITIVO', resposta: { ok: false, codigo: 'AVISOS', avisos: [] } }, g).estado;
  const conf = decidir(e, { tipo: 'CONFIRMAR_AVISOS' }, g);
  assert.equal(conf.efeito.tipo, 'ENVIAR');
  const efetivo = (conf.efeito as { efetivo: EnvioEfetivo }).efetivo;
  assert.equal(efetivo.corpo.confirmarAvisos, true);
  e = decidir(conf.estado, { tipo: 'RESPOSTA', seq: 2, desfecho: 'INCERTO', resposta: null }, g).estado;
  assert.equal(e.fase, 'INCERTO');
  for (const p of [{ tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar('21:00') }, { tipo: 'TENTAR_DE_NOVO' }] as Pedido[]) {
    const r = decidir(e, p, g);
    assert.equal(r.efeito.tipo, 'ENVIAR', p.tipo);
    assert.deepEqual((r.efeito as { efetivo: EnvioEfetivo }).efetivo, efetivo, `${p.tipo}: mesmo corpo e mesma chave`);
  }
});

test('D1/D3: com resultado incerto nenhum outro caminho envia nem troca a chave; só a recarga conferida libera', () => {
  const g = ids();
  const incerto: EstadoEnvio = { fase: 'INCERTO', alvo: 'vaga:nova', efetivo: { ...criar(), chave: 'k-incerta' } };
  for (const p of [{ tipo: 'TROCAR_ALVO', alvo: 'vaga:outra' }, { tipo: 'TROCAR_ALVO', alvo: '' }, { tipo: 'EDITAR' }, { tipo: 'CONFIRMAR_AVISOS' }, { tipo: 'VOLTAR_E_AJUSTAR' }] as Pedido[]) {
    const r = decidir(incerto, p, g);
    assert.deepEqual(r.efeito, { tipo: 'RECUSAR', mensagem: MSG_RESOLVA_INCERTO }, p.tipo);
    assert.equal(r.estado, incerto, `${p.tipo}: estado não muda`);
  }
  assert.equal(formularioLiberado(incerto), false, 'formulário travado');
  assert.equal(decidir(incerto, { tipo: 'CONFERIDO' }, g).estado.fase, 'LIVRE');
  // 404 em HTML (chave desligada com a tela aberta) é incerta e cai no mesmo estado.
  assert.equal(desfecho({ status: 404, corpo: null }), 'INCERTO');
});

test('D1: enquanto envia, duplo clique, Enter, Salvar mesmo assim, Tentar de novo e troca de alvo são recusados (um POST só)', () => {
  const g = ids();
  const r = decidir(LIVRE, { tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar('19:00') }, g);
  assert.equal(r.efeito.tipo, 'ENVIAR');
  for (const p of [{ tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar('19:00') }, { tipo: 'CONFIRMAR_AVISOS' }, { tipo: 'TENTAR_DE_NOVO' }, { tipo: 'TROCAR_ALVO', alvo: 'vaga:x' }, { tipo: 'EDITAR' }, { tipo: 'CONFERIDO' }] as Pedido[]) {
    assert.deepEqual(decidir(r.estado, p, g).efeito, { tipo: 'RECUSAR', mensagem: MSG_AGUARDE }, p.tipo);
  }
});

test('D2: aviso aberto trava o formulário; Salvar é recusado; editar, voltar ou trocar de alvo descarta o aviso e o próximo Salvar leva o corpo novo', () => {
  const g = ids();
  let e = decidir(LIVRE, { tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar() }, g).estado;
  e = decidir(e, { tipo: 'RESPOSTA', seq: 1, desfecho: 'DEFINITIVO', resposta: { ok: false, codigo: 'AVISOS', avisos: [{ tipo: 'X', mensagem: 'm' }] } }, g).estado;
  assert.equal(e.fase, 'AVISOS');
  assert.equal(formularioLiberado(e), false);
  assert.deepEqual(decidir(e, { tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar('19:00') }, g).efeito, { tipo: 'RECUSAR', mensagem: MSG_RESOLVA_AVISOS });
  for (const p of [{ tipo: 'EDITAR' }, { tipo: 'VOLTAR_E_AJUSTAR' }, { tipo: 'TROCAR_ALVO', alvo: 'vaga:b' }] as Pedido[]) {
    const r = decidir(e, p, g);
    assert.equal(r.estado.fase, 'LIVRE', p.tipo);
    assert.equal(decidir(r.estado, { tipo: 'CONFIRMAR_AVISOS' }, g).efeito.tipo, 'NENHUM', `${p.tipo}: o aviso descartado não confirma mais nada`);
    const novo = decidir(r.estado, { tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar('19:00') }, g).efeito as { efetivo: EnvioEfetivo };
    assert.equal(novo.efetivo.corpo.horaFim, '19:00', `${p.tipo}: grava o que está na tela`);
    assert.equal(novo.efetivo.corpo.confirmarAvisos, undefined);
  }
});

test('D2: "Salvar mesmo assim" envia o corpo que originou o aviso, com chave nova', () => {
  const g = ids();
  let e = decidir(LIVRE, { tipo: 'SALVAR', alvo: 'vaga:nova', envio: criar() }, g).estado;
  e = decidir(e, { tipo: 'RESPOSTA', seq: 1, desfecho: 'DEFINITIVO', resposta: { ok: false, codigo: 'AVISOS', avisos: [] } }, g).estado;
  const r = decidir(e, { tipo: 'CONFIRMAR_AVISOS' }, g).efeito as { efetivo: EnvioEfetivo };
  assert.deepEqual(r.efetivo.corpo, { ...criar().corpo, confirmarAvisos: true });
  assert.equal(r.efetivo.chave, 'chave-2');
});

test('D2: resposta tardia de um envio antigo (outro seq) é descartada e não recoloca aviso nem muda o estado', () => {
  const g = ids();
  const a = decidir(LIVRE, { tipo: 'SALVAR', alvo: 'vaga:A', envio: criar() }, g);
  const e = decidir(a.estado, { tipo: 'RESPOSTA', seq: 1, desfecho: 'DEFINITIVO', resposta: { ok: false, erro: 'Recusado' } }, g).estado;
  const b = decidir(e, { tipo: 'SALVAR', alvo: 'vaga:B', envio: criar('19:00') }, g);
  const tardia = decidir(b.estado, { tipo: 'RESPOSTA', seq: 1, desfecho: 'DEFINITIVO', resposta: { ok: false, codigo: 'AVISOS', avisos: [{ tipo: 'X', mensagem: 'de A' }] } }, g);
  assert.equal(tardia.efeito.tipo, 'DESCARTAR');
  assert.equal(tardia.estado, b.estado);
  assert.equal(decidir(LIVRE, { tipo: 'RESPOSTA', seq: 9, desfecho: 'DEFINITIVO', resposta: { ok: true } }, g).efeito.tipo, 'DESCARTAR', 'resposta sem envio em andamento');
});

test('desfecho: timeout, rede, 5xx e corpo que não é a resposta da API são incertos; JSON com ok booleano abaixo de 500 é definitivo', () => {
  for (const r of [{ falhou: true } as const, { status: 500, corpo: null }, { status: 503, corpo: { ok: false } }, { status: 200, corpo: '<html>' }, { status: 502, corpo: null }, { status: 404, corpo: null }]) assert.equal(desfecho(r), 'INCERTO', JSON.stringify(r));
  for (const r of [{ status: 200, corpo: { ok: true } }, { status: 409, corpo: { ok: false } }, { status: 400, corpo: { ok: false } }]) assert.equal(desfecho(r), 'DEFINITIVO', JSON.stringify(r));
});

test('controle: sem a regra (Salvar com o corpo da tela e chave nova depois do incerto), o mesmo cenário duplica', () => {
  const srv = servidor();
  srv.post({ ...criar(), corpo: { ...criar().corpo, confirmarAvisos: true }, chave: 'k1' }); // confirmação gravada, resposta perdida
  const segundo = srv.post({ ...criar(), chave: 'k2' }); // Salvar antigo: corpo sem confirmarAvisos, chave nova → aviso
  assert.equal(segundo.codigo, 'AVISOS');
  srv.post({ ...criar(), corpo: { ...criar().corpo, confirmarAvisos: true }, chave: 'k3' });
  assert.equal(srv.vagas.length, 2, 'é o defeito D1 que a regra impede');
});
