import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarComponente, cssFalso, elementos, moduloReal, texto, tique } from '../admin/teste-componente.ts';
import * as cep from '../../lib/equipe-app/cep.ts';
import * as data from '../../lib/equipe-app/data-digitada.ts';
import * as endereco from '../../lib/equipe-app/endereco-texto.ts';

// Teste de Felipe no iPhone (27/12/2026): o CEP não puxava o endereço e o nascimento só entrava pelo calendário.
type Endereco = endereco.Endereco;
const HOJE = '2026-12-27';
const pecas = () => moduloReal('components/equipe-app/pecas.tsx', { './AppEquipe.module.css': cssFalso });

function montarEndereco(inicial: Partial<Endereco> = {}) {
  let valor: Endereco = { ...endereco.ENDERECO_VAZIO, ...inicial };
  const pedidos: { url: string; metodo: string; corpo: unknown; responder: (status: number, json: object) => void; cair: () => void }[] = [];
  const antes = globalThis.fetch;
  globalThis.fetch = ((url: string, o: { method: string; body: string }) => new Promise((ok, falha) => pedidos.push({ url, metodo: o.method, corpo: JSON.parse(o.body),
    responder: (status, json) => ok({ ok: status < 400, status, json: async () => json }), cair: () => falha(new Error('rede')) }))) as never;
  const c = carregarComponente('components/equipe-app/CamposEndereco.tsx', { '@/lib/equipe-app/cep': cep, '@/lib/equipe-app/endereco-texto': endereco, './AppEquipe.module.css': cssFalso, './pecas': pecas() });
  const tela = () => c.render('CamposEndereco', { valor, mudar: (v: Endereco | ((a: Endereco) => Endereco)) => { valor = typeof v === 'function' ? v(valor) : v; } });
  const campo = (id: string) => elementos(tela()).find(e => e.props.id === id)!;
  const digitar = (id: string, value: string) => {
    const c = campo(id); assert.ok(!c.props.disabled && !c.props.readOnly, `${id} aceita digitação`);
    (c.props.onChange as (x: object) => void)({ target: { value } });
  };
  const esperar = async () => { for (let k = 0; k < 8; k += 1) await tique(); };
  return { pedidos, digitar, campo, esperar, valor: () => valor, aviso: () => elementos(tela()).filter(e => e.props.role === 'status').map(texto).join(), fim: () => { globalThis.fetch = antes; } };
}
const SBN = { ok: true, cep: '70040010', logradouro: 'SBN Quadra 1', bairro: 'Asa Norte', cidade: 'Brasília', uf: 'DF' };

test('CEP completo busca uma vez, só com o CEP, e preenche rua, bairro, cidade e estado', async () => {
  const m = montarEndereco({ numero: '12' });
  try {
    m.digitar('end-cep', '7004001'); assert.equal(m.pedidos.length, 0);
    m.digitar('end-cep', '70040010'); m.digitar('end-cep', '70040-010');
    assert.equal(m.pedidos.length, 1); assert.equal(m.pedidos[0].url, '/api/endereco/consultar-cep'); assert.equal(m.pedidos[0].metodo, 'POST'); assert.deepEqual(m.pedidos[0].corpo, { cep: '70040010' });
    assert.match(m.aviso(), /Buscando/);
    m.pedidos[0].responder(200, SBN); await m.esperar();
    assert.deepEqual(m.valor(), { cep: '70040-010', logradouro: 'SBN Quadra 1', numero: '12', complemento: '', bairro: 'Asa Norte', cidade: 'Brasília', uf: 'DF' });
    assert.match(m.aviso(), /Confira e coloque o número/);
  } finally { m.fim(); }
});

test('resposta atrasada de um CEP trocado não entra', async () => {
  const m = montarEndereco();
  try {
    m.digitar('end-cep', '70040010'); m.digitar('end-cep', '01001000');
    m.pedidos[1].responder(200, { ...SBN, cep: '01001000', logradouro: 'Praça da Sé', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP' }); await m.esperar();
    m.pedidos[0].responder(200, SBN); await m.esperar();
    assert.equal(m.valor().logradouro, 'Praça da Sé'); assert.equal(m.valor().uf, 'SP');
  } finally { m.fim(); }
});

test('o que a pessoa escreve durante a busca fica; cidade de CEP único tira a rua do CEP anterior', async () => {
  const m = montarEndereco();
  try {
    m.digitar('end-cep', '70040010'); m.digitar('end-bairro', 'Meu bairro'); m.pedidos[0].responder(200, SBN); await m.esperar();
    assert.equal(m.valor().bairro, 'Meu bairro'); assert.equal(m.valor().logradouro, 'SBN Quadra 1');
    m.digitar('end-cep', '73750000'); m.pedidos[1].responder(200, { ok: true, cep: '73750000', logradouro: '', bairro: '', cidade: 'Planaltina', uf: 'GO' }); await m.esperar();
    assert.equal(m.valor().logradouro, ''); assert.equal(m.valor().bairro, 'Meu bairro'); assert.equal(m.valor().cidade, 'Planaltina');
    assert.match(m.aviso(), /Complete a rua/);
  } finally { m.fim(); }
});

test('apagar e escrever de novo o mesmo bairro durante a busca também vale como escolha da pessoa', async () => {
  const m = montarEndereco({ bairro: 'Centro' });
  try {
    m.digitar('end-cep', '70040010'); m.digitar('end-bairro', ''); m.digitar('end-bairro', 'Centro'); m.pedidos[0].responder(200, SBN); await m.esperar();
    assert.equal(m.valor().bairro, 'Centro'); assert.equal(m.valor().cidade, 'Brasília');
  } finally { m.fim(); }
});

test('o que a pessoa escreveu fica quando ela corrige o CEP antes da resposta; o mesmo CEP não busca de novo nem desfaz o ajuste', async () => {
  const m = montarEndereco();
  try {
    m.digitar('end-cep', '70040010'); m.digitar('end-logradouro', 'Minha rua'); m.digitar('end-cep', '7004001'); m.digitar('end-cep', '70040011');
    m.pedidos[1].responder(200, { ...SBN, cep: '70040011' }); await m.esperar();
    assert.equal(m.valor().logradouro, 'Minha rua'); assert.equal(m.valor().bairro, 'Asa Norte');
    m.digitar('end-cep', '7004001'); m.digitar('end-cep', '70040011'); await m.esperar();
    assert.equal(m.pedidos.length, 2); assert.equal(m.valor().logradouro, 'Minha rua');
    m.digitar('end-cep', '01001000'); m.pedidos[2].responder(200, { ...SBN, cep: '01001000', logradouro: 'Praça da Sé' }); await m.esperar();
    assert.equal(m.valor().logradouro, 'Praça da Sé', 'endereço novo troca a rua do anterior');
  } finally { m.fim(); }
});

test('depois de uma busca que falhou, o CEP de outra cidade troca a cidade escrita à mão', async () => {
  const m = montarEndereco();
  try {
    m.digitar('end-cep', '01001000'); m.pedidos[0].cair(); await m.esperar();
    m.digitar('end-cidade', 'São Paulo'); m.digitar('end-uf', 'SP');
    m.digitar('end-cep', '70040010'); m.pedidos[1].responder(200, SBN); await m.esperar();
    assert.equal(m.valor().cidade, 'Brasília'); assert.equal(m.valor().uf, 'DF');
  } finally { m.fim(); }
});

test('o mesmo CEP buscado de novo depois da falha não troca o que a pessoa preencheu', async () => {
  const m = montarEndereco();
  try {
    m.digitar('end-cep', '70040010'); m.pedidos[0].cair(); await m.esperar(); m.digitar('end-logradouro', 'Minha rua');
    m.digitar('end-cep', '7004001'); m.digitar('end-cep', '70040010'); m.pedidos[1].responder(200, SBN); await m.esperar();
    assert.equal(m.valor().logradouro, 'Minha rua'); assert.equal(m.valor().bairro, 'Asa Norte');
  } finally { m.fim(); }
});

test('voltar ao primeiro CEP depois de outro que falhou traz o endereço do primeiro', async () => {
  const m = montarEndereco();
  try {
    m.digitar('end-cep', '70040010'); m.pedidos[0].responder(200, SBN); await m.esperar();
    m.digitar('end-cep', '01001000'); m.pedidos[1].cair(); await m.esperar();
    m.digitar('end-logradouro', 'Praça da Sé'); m.digitar('end-cidade', 'São Paulo'); m.digitar('end-uf', 'SP');
    m.digitar('end-cep', '70040010'); assert.equal(m.pedidos.length, 3); m.pedidos[2].responder(200, SBN); await m.esperar();
    assert.equal(m.valor().logradouro, 'SBN Quadra 1'); assert.equal(m.valor().cidade, 'Brasília'); assert.equal(m.valor().uf, 'DF');
  } finally { m.fim(); }
});

test('no Perfil: redigitar o CEP salvo repõe só o vazio; CEP de cidade sem rua tira a rua e o bairro salvos', async () => {
  const m = montarEndereco({ cep: '70040010', logradouro: 'SBN Quadra 1', numero: '1', bairro: 'Meu bairro', cidade: 'Brasília', uf: 'DF' });
  try {
    m.digitar('end-logradouro', ''); m.digitar('end-cep', '70040-01'); m.digitar('end-cep', '70040-010');
    assert.equal(m.pedidos.length, 0); assert.equal(m.valor().logradouro, 'SBN Quadra 1'); assert.equal(m.valor().bairro, 'Meu bairro');
    m.digitar('end-cep', '73750000'); m.pedidos[0].responder(200, { ok: true, cep: '73750000', logradouro: '', bairro: '', cidade: 'Planaltina', uf: 'GO' }); await m.esperar();
    assert.equal(m.valor().logradouro, ''); assert.equal(m.valor().bairro, ''); assert.equal(m.valor().cidade, 'Planaltina');
  } finally { m.fim(); }
});

test('corrigir um número no meio do CEP não muda o resto do texto, e o hífen volta ao sair', () => {
  const m = montarEndereco({ cep: '70040010' });
  try {
    assert.equal(m.campo('end-cep').props.value, '70040-010');
    m.digitar('end-cep', '7040-010'); assert.equal(m.campo('end-cep').props.value, '7040-010');
    (m.campo('end-cep').props.onBlur as () => void)(); assert.equal(m.valor().cep, '70400-10');
    m.digitar('end-cep', '7040-10'); m.digitar('end-cep', ''); for (const n of '70040010') m.digitar('end-cep', m.valor().cep + n);
    assert.equal(m.valor().cep, '70040-010');
  } finally { m.fim(); }
});

test('CEP inexistente, serviço fora e sem internet: avisa e deixa preencher à mão', async () => {
  const m = montarEndereco({ logradouro: 'Rua A' });
  try {
    m.digitar('end-cep', '99999999'); m.pedidos[0].responder(404, { ok: false }); await m.esperar(); assert.match(m.aviso(), /CEP não encontrado/);
    m.digitar('end-cep', '99999998'); m.pedidos[1].responder(503, { ok: false }); await m.esperar(); assert.match(m.aviso(), /Não deu para buscar/);
    m.digitar('end-cep', '99999997'); m.pedidos[2].cair(); await m.esperar(); assert.match(m.aviso(), /Não deu para buscar/);
    m.digitar('end-logradouro', 'Rua B'); assert.equal(m.valor().logradouro, 'Rua B');
  } finally { m.fim(); }
});

test('as barras entram sozinhas, e a data só vale completa, real e até hoje', () => {
  for (const [digitado, tela] of [['0', '0'], ['05', '05'], ['050', '05/0'], ['05091998', '05/09/1998'], ['5/9/1998', '05/09/1998'], ['05/9/1998', '05/09/1998'], ['05/09/', '05/09'], ['1998-09-05', '05/09/1998'], ['050919987', '05/09/1998']])
    assert.equal(data.comBarras(digitado), tela, digitado);
  for (const torta of ['011/2/2000', '011-2-2000', '5/012/1998', '105/09/1998', '05/09/19987', '1/2/3/1998']) assert.equal(data.dataDigitada(data.comBarras(torta), HOJE), '', torta);
  assert.equal(data.comBarras('5-9-1998'), '05/09/1998'); assert.equal(data.comBarras('abc'), '');
  assert.equal(data.dataDigitada('05/09/1998', HOJE), '1998-09-05'); assert.equal(data.dataDigitada('29/02/2000', HOJE), '2000-02-29');
  for (const ruim of ['05/09', '31/02/1998', '29/02/1999', '05/13/1998', '31/12/1899', '28/12/2026', '']) assert.equal(data.dataDigitada(ruim, HOJE), '', ruim);
});

test('corrigir um número no meio não troca a data nem trava o campo', () => {
  for (const [antes, semUm, certo] of [['15/09/1998', '1/09/1998', '16/09/1998'], ['05/09/1998', '05/0/1998', '05/08/1998'], ['05/09/1998', '05/09/198', '05/09/1988']]) {
    const meio = data.aoDigitar(semUm, antes); assert.equal(meio, semUm); assert.equal(data.dataDigitada(meio, HOJE), '');
    assert.equal(data.aoDigitar(certo, meio), certo); assert.notEqual(data.dataDigitada(certo, HOJE), '');
  }
  let t = ''; for (const n of '05091998') t = data.aoDigitar(t + n, t); assert.equal(t, '05/09/1998');
  while (t) { const menor = data.aoDigitar(t.slice(0, -1), t); assert.ok(menor.length < t.length, t); t = menor; }
  assert.equal(data.aoDigitar('10051990', '05/09/1998'), '10/05/1990'); assert.equal(data.dataDigitada(data.comBarras('105/09/1998'), HOJE), '');
});

test('o nascimento entra digitando ou pelo calendário', () => {
  let valor = '';
  const c = carregarComponente('components/equipe-app/CampoData.tsx', { '@/lib/equipe-app/data-digitada': data, './AppEquipe.module.css': cssFalso, './pecas': pecas() });
  const tela = () => c.render('CampoData', { nome: 'Data de nascimento', id: 'nascimento', hoje: HOJE, valor, aoMudar: (v: string) => { valor = v; } });
  const campo = (tipo: string) => elementos(tela()).find(e => e.type === 'input' && e.props.type === tipo)!;
  const mudar = (tipo: string, value: string) => (campo(tipo).props.onChange as (x: object) => void)({ target: { value } });
  assert.equal(campo('text').props.inputMode, 'numeric');
  mudar('text', '05091998'); assert.equal(valor, '1998-09-05'); assert.equal(campo('text').props.value, '05/09/1998'); assert.equal(campo('date').props.value, '1998-09-05');
  mudar('text', '05/09/199'); assert.equal(valor, ''); assert.ok(!elementos(tela()).some(e => e.props.role === 'alert'));
  mudar('text', '31/02/1998'); assert.equal(valor, ''); assert.match(texto(elementos(tela()).find(e => e.props.role === 'alert')), /Confira a data/);
  mudar('text', '05/09/1998'); mudar('text', '5/09/1998'); assert.equal(valor, ''); (campo('text').props.onBlur as () => void)(); assert.equal(valor, ''); assert.equal(campo('text').props.value, '5/09/1998');
  assert.match(texto(elementos(tela()).find(e => e.props.role === 'alert')), /Confira a data/);
  mudar('text', ''); mudar('text', '5/9/1998'); (campo('text').props.onBlur as () => void)(); assert.equal(valor, '1998-09-05');
  mudar('date', '2027-01-01'); assert.equal(valor, ''); assert.match(texto(elementos(tela()).find(e => e.props.role === 'alert')), /Confira a data/);
  mudar('date', '1990-05-10'); assert.equal(valor, '1990-05-10'); assert.equal(campo('text').props.value, '10/05/1990'); assert.ok(!elementos(tela()).some(e => e.props.role === 'alert'));
});
