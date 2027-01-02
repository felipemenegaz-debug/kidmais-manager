import test from 'node:test';
import assert from 'node:assert/strict';
import { achar, carregarComponente, cssFalso, elementos, talvez, texto, tique, type Elemento } from '../admin/teste-componente.ts';
import * as textos from '../../lib/porta/textos.ts';
import * as calculos from '../../lib/financeiro/calculos.ts';
import { centavosDigitados } from '../../lib/comercial/precos-faixa-tela.ts';
import { REGRA_SUGERIDA, detalhar, podeConferirDesde, janelaDaPorta } from '../../lib/porta/domain.ts';
import { comandoConferenciaSchema } from '../../lib/porta/schema.ts';
import { valorPorPessoaDoContrato } from '../../lib/contratos/documento/oficial/configuracao.ts';
import type { Conferencia } from './ConferirFesta.tsx';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const chave = `f:${uuid(10)}`;
type Decisao = NonNullable<Conferencia['conferencia']>;

function dados(parte: Partial<Conferencia> = {}, pagantes = 33, contratados: number | null = 30): Conferencia {
  const contagem = detalhar([{ tipo: 'SEM_CONVITE', adultos: pagantes, criancas: 0, criancasGratis: 0, babas: 0, aniversariantes: 0 }], REGRA_SUGERIDA, contratados);
  return { festaId: uuid(1), instalada: true, cancelada: false, festa: { nome: 'Lia', data: '2027-01-16', inicio: '15:00', fim: '19:00' }, podeConferir: true, desde: '2027-01-16T22:00:00Z', aberta: true,
    regra: { situacao: 'CONFIRMADA', regra: REGRA_SUGERIDA, revisao: 1 }, hoje: '2027-01-16', contagem, chegadas: 1, marcacoes: 1, assinatura: 'a'.repeat(64), repetidas: [], valorContratoCentavos: 13000, vencimentoSugerido: '2027-01-24', conferencia: null, anteriores: [], ...parte } as Conferencia;
}
const decisao = (parte: Partial<Decisao> = {}): Decisao => ({ id: uuid(5), decisao: 'COBRAR', contagem: { ...dados().contagem, regra: REGRA_SUGERIDA }, pagantes: 33, contratados: 30, quantidade: 3, valorCentavos: 13000, vencimento: '2027-01-24', motivo: null, por: 'Ana', em: '2027-01-16T22:30:00Z',
  cancelada: null, recebidoCentavos: 0, mudou: false, ...parte }) as Decisao;

async function abrir(primeiro: Conferencia, respostas: Array<{ status?: number; corpo: unknown } | 'cai'> = []) {
  const pedidos: Array<{ url: string; corpo: Record<string, unknown> }> = []; let atual = primeiro;
  const Link = function Link() { return null; };
  const c = carregarComponente('components/porta/ConferirFesta.tsx', { './porta.module.css': cssFalso, 'next/link': { default: Link }, '@/lib/porta/textos': textos, '@/lib/financeiro/calculos': calculos, '@/lib/comercial/precos-faixa-tela': { centavosDigitados },
    '@/lib/http/admin-fetch': { adminFetch: async (url: string, init: { method?: string; body?: string }) => {
      if (init.method !== 'POST') return Response.json({ ok: true, data: atual });
      pedidos.push({ url, corpo: JSON.parse(init.body!) }); const r = respostas.shift();
      if (r === 'cai') throw new TypeError('rede');
      return Response.json(r?.corpo ?? { ok: true, data: { id: uuid(5), repetida: false } }, { status: r?.status ?? 200 });
    } } });
  const Contagem = (c.modulo as { Contagem: (p: object) => unknown }).Contagem;
  const ver = () => c.render('default', { festaId: uuid(1) });
  const tudo = () => texto(ver()) + elementos(ver()).filter(e => e.type === Contagem).map(e => texto(Contagem(e.props))).join('');
  ver(); c.efeitos(); await tique(); await tique();
  const clicar = async (rotulo: string | RegExp) => { (achar(ver(), 'button', rotulo).props.onClick as () => void)(); for (let n = 0; n < 6; n++) await tique(); };
  const campo = (rotulo: RegExp) => elementos(achar(ver(), 'label', rotulo)).find(e => e.type === 'input')!;
  const escrever = (rotulo: RegExp, value: string) => (campo(rotulo).props.onChange as (e: object) => void)({ target: { value } });
  const enviar = async () => { (achar(ver(), 'form').props.onSubmit as (e: object) => void)({ preventDefault() {} }); for (let n = 0; n < 6; n++) await tique(); };
  return { ver, tudo, clicar, campo, escrever, enviar, pedidos, Link, c, depois: (x: Conferencia) => { atual = x; } };
}
const botao = (t: { ver(): unknown }, rotulo: string) => talvez(t.ver(), 'button', rotulo) as Elemento | undefined;

test('cobrar: mostra a conta, sugere a cláusula 3 e manda exatamente o que estava na tela', async () => {
  const t = await abrir(dados());
  assert.match(t.tudo(), /Convidados a mais/); assert.match(t.tudo(), /Pagantes33Contratados30A mais3/); assert.match(t.tudo(), /Cláusula 3 do contrato: R\$ 130,00/);
  t.depois(dados({ conferencia: decisao() })); await t.clicar('Criar cobrança de R$ 390,00');
  const { corpo, url } = t.pedidos[0]; assert.equal(url, `/api/admin/festas/${uuid(1)}/porta/conferencia`);
  assert.ok(comandoConferenciaSchema.safeParse(corpo).success);
  assert.deepEqual({ ...corpo, id: null }, { acao: 'cobrar', id: null, visto: { pagantes: 33, contratados: 30, marcacoes: 1, assinatura: 'a'.repeat(64) }, repetidasCertas: [], quantidade: 3, valorCentavos: 13000, vencimento: '2027-01-24', motivo: null });
  assert.match(t.tudo(), /Contagem fechada/); assert.match(t.tudo(), /Nada foi enviado para a família/); assert.match(t.tudo(), /3 pessoas x R\$ 130,00.*R\$ 390,00A receber/);
});

test('menos gente ou outro valor pede motivo; sem valor no contrato, a pessoa digita e não precisa explicar', async () => {
  const t = await abrir(dados()); await t.clicar('Diminuir'); assert.equal(botao(t, 'Criar cobrança de R$ 260,00')?.props.disabled, true); assert.match(t.tudo(), /Escreva o motivo da diferença/);
  t.escrever(/Motivo da diferença/, 'combinado com a família'); await t.clicar('Criar cobrança de R$ 260,00'); assert.deepEqual([t.pedidos[0].corpo.quantidade, t.pedidos[0].corpo.motivo], [2, 'combinado com a família']);
  const v = await abrir(dados()); v.escrever(/Vencimento/, '2027-01-15'); assert.equal(botao(v, 'Criar cobrança de R$ 390,00')?.props.disabled, true); assert.match(v.tudo(), /não pode ser no passado/);
  const s = await abrir(dados({ valorContratoCentavos: null })); assert.match(s.tudo(), /O contrato não traz esse valor/); assert.match(s.tudo(), /Informe o valor por pessoa/);
  s.escrever(/Valor por pessoa/, '95,5'); await s.clicar('Criar cobrança de R$ 286,50'); assert.deepEqual([s.pedidos[0].corpo.valorCentavos, s.pedidos[0].corpo.motivo], [9550, null]);
});

test('resposta perdida: tentar de novo repete o mesmo pedido; mudar o pedido troca o id', async () => {
  const t = await abrir(dados(), ['cai', 'cai', 'cai']); await t.clicar('Criar cobrança de R$ 390,00'); await t.clicar('Criar cobrança de R$ 390,00');
  assert.equal(t.pedidos[0].corpo.id, t.pedidos[1].corpo.id); assert.match(t.tudo(), /Não foi possível|conexão|rede/i);
  await t.clicar('Diminuir'); t.escrever(/Motivo da diferença/, 'cortesia de um'); await t.clicar('Criar cobrança de R$ 260,00'); assert.notEqual(t.pedidos[2].corpo.id, t.pedidos[0].corpo.id);
});

test('contagem que mudou: mostra o aviso do servidor e carrega os números novos sem perder a tela', async () => {
  const t = await abrir(dados(), [{ status: 409, corpo: { ok: false, erro: 'A contagem mudou enquanto você conferia. Veja os números de novo.', codigo: 'CONTAGEM_MUDOU' } }]);
  await t.clicar('Criar cobrança de R$ 390,00'); assert.match(t.tudo(), /A contagem mudou enquanto você conferia/);
  t.depois(dados({}, 34)); await t.clicar('Ver a contagem atual'); assert.ok(botao(t, 'Criar cobrança de R$ 520,00')); assert.doesNotMatch(t.tudo(), /enquanto você conferia/);
});

test('família em dois aparelhos trava o fechamento até a Gestão tirar uma marcação ou confirmar', async () => {
  const repetidas = [{ chave, nome: 'Família Souza', confirmados: 3, marcacoes: [{ id: uuid(20), adultos: 2, criancas: 1, marcadoEm: '2027-01-16T18:10:00Z' }, { id: uuid(21), adultos: 2, criancas: 1, marcadoEm: '2027-01-16T18:12:00Z' }] }];
  const t = await abrir(dados({ repetidas })); assert.match(t.tudo(), /Família Souza: 6 chegaram e 3 tinham confirmado/); assert.equal(botao(t, 'Criar cobrança de R$ 390,00')?.props.disabled, true); assert.equal(botao(t, 'Não cobrar')?.props.disabled, true);
  await t.clicar('Está certo, veio mais gente'); await t.clicar('Criar cobrança de R$ 390,00'); assert.deepEqual(t.pedidos[0].corpo.repetidasCertas, [chave]);
  const s = await abrir(dados({ repetidas })); await s.clicar('Foi repetida, tirar esta');
  assert.equal(s.pedidos[0].url, `/api/admin/festas/${uuid(1)}/porta`); assert.deepEqual([s.pedidos[0].corpo.acao, s.pedidos[0].corpo.chegadaId, s.pedidos[0].corpo.motivo], ['desfazer', uuid(20), 'MARCACAO_REPETIDA']);
});

test('não cobrar pede motivo; ninguém a mais fecha com um toque; contrato sem número não oferece cobrança', async () => {
  const t = await abrir(dados()); await t.clicar('Não cobrar'); assert.equal(botao(t, 'Fechar sem cobrar')?.props.disabled, true); t.escrever(/Por que não cobrar/, 'Cortesia'); await t.enviar();
  assert.deepEqual([t.pedidos[0].corpo.acao, t.pedidos[0].corpo.motivo], ['fechar_sem_cobrar', 'Cortesia']); assert.ok(comandoConferenciaSchema.safeParse(t.pedidos[0].corpo).success);
  const s = await abrir(dados({}, 28)); assert.match(s.tudo(), /Ninguém a mais/); assert.doesNotMatch(s.tudo(), /Criar cobrança/); await s.clicar('Fechar a contagem'); assert.equal(s.pedidos[0].corpo.motivo, null);
  const u = await abrir(dados({}, 28, null)); assert.match(u.tudo(), /O contrato não informa quantos convidados/); assert.doesNotMatch(u.tudo(), /Criar cobrança/);
});

test('antes do fim, sem a 190, cancelada ou sem chegada: a conta aparece e nada pode ser fechado', async () => {
  for (const [parte, re] of [[{ aberta: false }, /ainda não acabou/], [{ instalada: false, podeConferir: false }, /ainda não está disponível/], [{ cancelada: true }, /contrato desta festa foi cancelado/], [{ chegadas: 0, marcacoes: 2 }, /Nenhuma chegada foi marcada/], [{ podeConferir: false }, /não está disponível com o acesso atual/]] as const) {
    const t = await abrir(dados(parte)); assert.match(t.tudo(), re); assert.doesNotMatch(t.tudo(), /Criar cobrança|Não cobrar|Fechar a contagem/);
  }
});

test('depois de fechada: avisa se a contagem mudou, cancela com motivo e some o cancelar quando já há recebimento', async () => {
  const t = await abrir(dados({ conferencia: decisao({ mudou: true, pagantes: 32 }) })); assert.match(t.tudo(), /A contagem mudou depois da conferência.*Agora são 33 pagantes; na conferência eram 32/);
  await t.clicar('Cancelar cobrança'); t.escrever(/Por que cancelar/, 'Combinado'); await t.enviar(); assert.deepEqual(t.pedidos[0].corpo, { acao: 'cancelar', conferenciaId: uuid(5), motivo: 'Combinado' });
  const s = await abrir(dados({ conferencia: decisao({ recebidoCentavos: 10000 }) })); assert.match(s.tudo(), /Recebido R\$ 100,00/); assert.equal(botao(s, 'Cancelar cobrança'), undefined);
  const u = await abrir(dados({ anteriores: [decisao({ cancelada: { em: '2027-01-17T12:00:00Z', motivo: 'Engano' } })] })); assert.match(u.tudo(), /Conferências canceladas \(1\).*Cobrança de R\$ 390,00.*Engano/);
});

test('resumo para a família: só números, sem o motivo nem quem conferiu', async () => {
  const { c } = await abrir(dados()); const resumo = (c.modulo as { resumoParaFamilia(d: Conferencia, x: Decisao): string }).resumoParaFamilia(dados(), decisao({ motivo: 'segredo', por: 'Ana' }));
  assert.equal(resumo, 'Festa de Lia, 16/01/2027\nConvidados contratados: 30\nConvidados na conta: 33\nConvidados a mais cobrados: 3 x R$ 130,00\nTotal: R$ 390,00\nVencimento: 24/01/2027');
});

test('conta por grupo: babá, casa e crianças que passaram do limite batem com o total de pagantes', () => {
  const m = (parte: object) => ({ tipo: 'FAMILIA' as const, adultos: 0, criancas: 0, criancasGratis: 0, babas: 0, aniversariantes: 0, ...parte });
  const regra = { ...REGRA_SUGERIDA, babaPaga: false, limiteTipo: 'FIXO' as const, limiteFixo: 1 };
  const d = detalhar([m({ adultos: 3, criancas: 4, criancasGratis: 2, babas: 1 }), m({ tipo: 'SEM_CONVITE', adultos: 1 }), m({ tipo: 'CASA', adultos: 2, criancas: 1, aniversariantes: 1 })], regra, 5);
  assert.deepEqual([d.adultos, d.babas, d.criancas, d.criancasGratis, d.casa, d.aniversariantes, d.semConvite], [4, 1, 4, 1, 3, 1, 1]);
  assert.equal(d.pagantes, d.adultos - d.babas + d.criancas - d.criancasGratis); assert.equal(d.acima, 1);
});

test('confere só depois do fim da festa, também na que passa da meia-noite', () => {
  const desde = (evento: object) => podeConferirDesde(janelaDaPorta({ evento }))?.toISOString();
  assert.equal(desde({ data: '2027-01-16', horarioInicio: '15:00', horarioFim: '19:00' }), '2027-01-16T22:00:00.000Z');
  assert.equal(desde({ data: '2027-01-16', horarioInicio: '21:00', horarioFim: '01:00' }), '2027-01-17T04:00:00.000Z');
  assert.equal(podeConferirDesde(null), null);
});

test('valor por pessoa do contrato: só o modelo que traz a cláusula', () => {
  assert.deepEqual(['FESTA_COMPLETA_V2', 'FESTA_COMPLETA_V7', 'KIDMAIS_POCKET_V6', 'FESTA_COMPACTA_V7', 'FESTA_COMPLETA_V1', 'FESTA_COMPLETA', 'EMPRESA_ABC_V3', ''].map(valorPorPessoaDoContrato), [13000, 13000, 19000, null, 12000, null, null, null]);
});

test('pedido: motivo contado como o banco conta, e até 2.500 famílias conferidas', () => {
  const base = { id: uuid(1), visto: { pagantes: 1, contratados: null, marcacoes: 1, assinatura: 'a'.repeat(64) } }, ok = (x: object) => comandoConferenciaSchema.safeParse({ acao: 'fechar_sem_cobrar', ...base, repetidasCertas: [], ...x }).success;
  assert.deepEqual([ok({ motivo: '👍a' }), ok({ motivo: '👍ab' }), ok({ motivo: '👍'.repeat(200) }), ok({ motivo: 'a'.repeat(201) })], [false, true, true, false]);
  assert.ok(ok({ motivo: null, repetidasCertas: Array.from({ length: 501 }, (_, n) => `f:${uuid(n)}`) }));
});

test('página da festa: a porta vale quando há chegada; sem chegada valendo volta o informado, e o aviso da conferência fica', async () => {
  const ver = async (data: unknown, informado: number | null) => {
    const c = carregarComponente('components/porta/ResumoDaPorta.tsx', { 'next/link': { default: 'a' }, '@/lib/http/admin-fetch': { adminFetch: async () => Response.json(data === 'falha' ? { ok: false } : { ok: true, data }, { status: data === 'falha' ? 503 : 200 }) } });
    const tela = () => c.render('default', { festaId: uuid(1), informado }); tela(); c.efeitos(); await tique(); await tique(); return texto(tela());
  };
  const contagem = { pagantes: 17, contratados: 12, acima: 5 };
  assert.match(await ver({ contagem, podeConferir: true, conferencia: null }, 2), /^Pagantes na porta: 17Acima do contratado: 5Conferir a contagem$/);
  assert.doesNotMatch(await ver({ contagem, podeConferir: false, conferencia: { decisao: 'COBRAR', mudou: false } }, 2), /onfer/);
  assert.match(await ver({ contagem: null, podeConferir: true, conferencia: { decisao: 'SEM_EXCEDENTE', mudou: true } }, 2), /^Acima do contratado: 2A contagem mudou depois da conferência\.Ver a conferência$/);
  assert.equal(await ver(null, 2), 'Acima do contratado: 2'); assert.equal(await ver(null, null), '');
  assert.equal(await ver('falha', 2), 'Acima do contratado: 2Não foi possível ler a contagem da porta agora.');
});
