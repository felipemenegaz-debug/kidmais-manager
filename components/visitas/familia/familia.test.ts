import test from 'node:test';
import assert from 'node:assert/strict';
import { achar, carregarComponente, cssFalso, elementos, talvez, texto, tique } from '../../admin/teste-componente.ts';
import * as textos from '../textos.ts';
import * as rotas from '../../../lib/fechamentos/rota-publica.ts';
import type { Pedido } from './textos-familia.ts';

const familia = carregarComponente('components/visitas/familia/textos-familia.ts', { '../textos': textos }).modulo as unknown as typeof import('./textos-familia.ts');
class ErroDaVisita extends Error { codigo: string | null; constructor(m: string, c: string | null) { super(m); this.codigo = c; } }
const H = { data: '2027-01-14', inicio: '14:00', fim: '14:45' }, NOVO = { data: '2027-01-15', inicio: '10:00', fim: '10:45' };
const pedido = (m: Partial<Pedido> = {}): Pedido => ({ evento: 'visita-a1', buffet: 'Buffet Exemplo', unidade: '', endereco: 'Rua de Exemplo, 100', recadoDosHorarios: null, tipo: 'VISITA', situacao: 'AGUARDANDO', ...H, pessoas: 3, novoHorario: null, valeOAtual: false, recado: null, revisao: 2,
  semResposta: false, jaPassou: false, pode: { aceitar: false, trocar: true, cancelar: true }, ...m });

test('situação: só diz "confirmada" quando o buffet confirmou', () => {
  const s = (m: Partial<Pedido>) => familia.situacaoDoPedido(pedido(m));
  for (const m of [{}, { situacao: 'OUTRO_HORARIO', novoHorario: NOVO }, { situacao: 'NAO_MARCADA', semResposta: true }, { situacao: 'NAO_MARCADA' }, { situacao: 'CANCELADA' }, { situacao: 'FALTOU' }] as Array<Partial<Pedido>>) { const t = s(m); assert.ok(!/está confirmada\./.test(t.titulo + t.texto.replace('não está confirmada.', '')) && t.tom !== 'bom', JSON.stringify(t)); }
  assert.match(s({}).texto, /ainda não está confirmada/); assert.equal(s({ situacao: 'CONFIRMADA' }).titulo, 'Sua visita está confirmada.');
  assert.match(s({ situacao: 'TROCA_PEDIDA', novoHorario: NOVO, valeOAtual: true }).texto, /mudar para sexta, 15\/01, às 10h\. Este horário continua valendo/);
  assert.match(s({ situacao: 'OUTRO_HORARIO', novoHorario: NOVO, valeOAtual: true }).texto, /continua valendo quinta, 14\/01, às 14h/);
  assert.equal(s({ situacao: 'CONFIRMADA', tipo: 'DEGUSTACAO' }).titulo, 'Sua degustação está confirmada.');
});

test('calendário: horário de Brasília em UTC, texto escapado, linhas curtas e sem o link', () => {
  const ics = familia.calendario(pedido({ situacao: 'CONFIRMADA', recadoDosHorarios: 'Vaga na rua; toque a campainha,\npor favor. ' + 'ã'.repeat(80) }), new Date('2027-01-11T12:00:00Z'));
  assert.match(ics, /DTSTART:20270114T170000Z\r\nDTEND:20270114T174500Z/); assert.match(ics.replace(/\r\n /g, ''), /LOCATION:Rua de Exemplo\\, 100\r\nDESCRIPTION:Vaga na rua\\; toque a campainha\\,\\npor favor\./);
  const uid = (quando: string, m = {}) => /UID:([^\r]+)/.exec(familia.calendario(pedido({ situacao: 'CONFIRMADA', ...m }), new Date(quando)).replace(/\r\n /g, ''))![1];
  assert.equal(uid('2027-01-11T12:00:00Z'), uid('2027-01-12T12:00:00Z'), 'salvar duas vezes não repete o evento'); assert.equal(uid('2027-01-11T12:00:00Z', { ...NOVO, revisao: 4 }), 'visita-a1@iafest', 'nem depois de mudar o horário'); assert.match(ics, /\r\nSEQUENCE:2\r\n/);
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)); assert.ok(!/http|#/.test(ics));
  assert.deepEqual([familia.outroMes('2026-12', 1), familia.outroMes('2027-01', -1), familia.nomeDoMes('2027-01')], ['2027-01', '2026-12', 'janeiro de 2027']);
  const dias = familia.diasDoMes('2027-01'); assert.deepEqual([dias.indexOf('2027-01-01'), dias.length], [5, 36]);
});

function tela(arquivo: string, fragmento: string, responder: (rota: string, corpo: Record<string, unknown>) => unknown) {
  const idas: Array<[string, Record<string, unknown>]> = [], Escolha = () => null, atual = { fragmento, voltou: () => {} };
  const c = carregarComponente(`components/visitas/familia/${arquivo}.tsx`, { '@/lib/fechamentos/rota-publica': rotas, '../textos': textos, './textos-familia': familia, './familia.module.css': cssFalso, './EscolhaDeHorario': { EscolhaDeHorario: Escolha },
    './api': { ErroDaVisita, useFragmento: () => atual.fragmento, useVoltouPeloNavegador: (f: () => void) => { atual.voltou = f; }, textoDoErro: (e: unknown, sem: string) => (e instanceof ErroDaVisita ? e.message : sem),
      chamar: async (rota: string, _e: string, corpo: Record<string, unknown>) => { idas.push([rota, JSON.parse(JSON.stringify(corpo))]); const r = responder(rota, corpo); if (r instanceof Error) throw r; return r; } } });
  const p = { empresa: 'buffet-x', whatsapp: 'https://wa.me/5500000000000' }, desenhar = () => (arquivo === 'PedirVisita' ? c.render('PedirPeloEndereco', { ...p, fragmento: atual.fragmento }) : c.render('PedidoPeloLink', { ...p, token: atual.fragmento }));
  return { idas, Escolha, atual, desenhar, sair: () => c.desmontar(), pagina: () => c.render('default', p) as unknown as { key: string | null; type: unknown; props: Record<string, unknown> }, efeitos: () => c.efeitos(), abrir: async () => { desenhar(); c.efeitos(); await tique(); await tique(); return desenhar(); } };
}
const clicar = async (arvore: unknown, rotulo: string) => { (achar(arvore, 'button', rotulo).props.onClick as () => void)(); await tique(); await tique(); };

test('pedido: abrir só lê; cancelar pergunta antes; o comando leva a revisão que a tela mostrou', async () => {
  globalThis.requestAnimationFrame ??= ((f: () => void) => { f(); return 0; }) as never;
  const j = tela('PedidoDaVisita', 'TOKEN', (rota) => ({ pedido: pedido(rota === 'responder' ? { situacao: 'CANCELADA', pode: { aceitar: false, trocar: false, cancelar: false }, revisao: 3 } : {}) })), a = await j.abrir();
  assert.deepEqual(j.idas, [['pedido', { token: 'TOKEN' }]]); assert.match(texto(a), /Aguardando o buffet[\s\S]*Rua de Exemplo, 100/); assert.ok(!talvez(a, 'button', 'Salvar no calendário'));
  const janela = achar(a, 'dialog'); assert.match(texto(janela), /Cancelar mesmo\?/); await clicar(janela, 'Cancelar pedido');
  assert.deepEqual(j.idas[1], ['responder', { token: 'TOKEN', revisao: 2, acao: 'cancelar' }]); const b = j.desenhar(); assert.match(texto(b), /Esta visita foi cancelada/); assert.equal(achar(b, 'a', 'Escolher outro horário').props.href, '/b/buffet-x/visita');
});

test('pedido: horário sugerido é o que aparece; link inválido não mostra pedido nenhum; falha de rede oferece tentar de novo', async () => {
  const s = await tela('PedidoDaVisita', 'T', () => ({ pedido: pedido({ situacao: 'OUTRO_HORARIO', novoHorario: NOVO, pode: { aceitar: true, trocar: true, cancelar: true }, recadoDosHorarios: 'Entrada lateral.' }) })).abrir();
  assert.match(texto(achar(s, 'dl')), /sexta, 15\/01\/2027[\s\S]*10h/); assert.ok(achar(s, 'button', 'Confirmar este horário')); assert.match(texto(s), /Entrada lateral\./);
  const ruim = await tela('PedidoDaVisita', '', () => new ErroDaVisita('x', 'VISITA_LINK_INVALIDO')).abrir(); assert.match(texto(ruim), /Este link não está mais disponível/); assert.ok(!elementos(ruim).some((e) => e.type === 'dl'));
  const fora = await tela('PedidoDaVisita', 'T', () => new TypeError('rede')).abrir(); assert.ok(achar(fora, 'button', 'Tentar de novo')); assert.ok(!/não está mais disponível/.test(texto(fora)));
});

test('escolher: dados que faltam não saem; repetir usa a mesma chave; convite só no corpo', async () => {
  const destinos: string[] = []; (globalThis as Record<string, unknown>).window = { location: { assign: (u: string) => destinos.push(u) } };
  let cair = true;
  const convite = 'x'.repeat(22), livres = { unidades: [{ id: null, nome: '' }], unidadeId: null, hoje: '2027-01-11', duracaoMin: 45, horarios: [H] };
  const j = tela('PedirVisita', `convite=${convite}`, (rota) => (rota === 'horarios' ? livres : cair ? new TypeError('rede') : { token: 'NOVO' })); await j.abrir();
  assert.deepEqual(j.idas[0], ['horarios', { tipo: 'DEGUSTACAO', codigo: convite }]);
  const escolha = () => elementos(j.desenhar()).find((e) => e.type === j.Escolha)!.props; (escolha().aoEscolher as (h: unknown) => void)(H);
  const form = () => achar(escolha().children, 'form'), enviar = async () => { (form().props.onSubmit as (e: unknown) => void)({ preventDefault() {} }); await tique(); await tique(); };
  await enviar(); assert.equal(j.idas.length, 1); assert.match(texto(form()), /Informe o seu nome\./);
  const campo = (nome: string, m: object) => (elementos(form()).find((e) => e.props.name === nome)!.props.onChange as (e: unknown) => void)({ target: m });
  campo('nome', { value: ' Família Exemplo ' }); campo('tel', { value: '(00) 90000-0000' }); await enviar(); assert.match(texto(form()), /ele não vai se repetir/);
  cair = false; await enviar(); const [x, y] = [j.idas[1][1], j.idas[2][1]]; assert.equal(x.chave, y.chave); assert.equal(y.nome, 'Família Exemplo'); assert.ok(!('autorizaWhatsapp' in y), 'caixa desmarcada não vai'); assert.equal(y.codigo, convite);
  assert.deepEqual(destinos, ['/b/buffet-x/visita/pedido#NOVO']); delete (globalThis as Record<string, unknown>).window;
});

test('escolher: trocar de unidade tira os horários da outra da tela até os novos chegarem', async () => {
  const unidades = [{ id: 'a', nome: 'Unidade A' }, { id: 'b', nome: 'Unidade B' }], de = (unidadeId: string) => ({ unidades, unidadeId, hoje: '2027-01-11', duracaoMin: 45, horarios: [H] });
  let chegar = () => {}; const atrasada = new Promise((r) => { chegar = () => r(de('b')); });
  const j = tela('PedirVisita', '', (rota, corpo) => (rota === 'horarios' ? corpo.unidadeId === 'b' ? atrasada : de('a') : { token: 'NOVO' })); await j.abrir();
  const escolha = () => elementos(j.desenhar()).find((e) => e.type === j.Escolha); const antiga = escolha()!; (antiga.props.aoEscolher as (h: unknown) => void)(H);
  (achar(j.desenhar(), 'button', 'Unidade B').props.onClick as () => void)();
  assert.equal(escolha(), undefined); assert.match(texto(j.desenhar()), /Buscando os horários/); j.efeitos(); await tique();
  assert.deepEqual(['Unidade A', 'Unidade B'].map((nome) => achar(j.desenhar(), 'button', nome).props['aria-pressed']), [false, true], 'a unidade tocada já aparece marcada');
  (antiga.props.aoEscolher as (h: unknown) => void)(H); assert.equal(escolha(), undefined);
  chegar(); await tique(); await tique(); assert.ok(escolha(), 'os da unidade B chegaram'); assert.equal(escolha()!.props.escolhido, null); assert.ok(!j.idas.some(([rota]) => rota === 'pedir'));
});

test('escolher: cada endereço é uma página nova, então a escolha não passa de um para outro nem volta pelo histórico', () => {
  const j = tela('PedirVisita', '', () => ({})), a = j.pagina(); j.atual.fragmento = `convite=${'y'.repeat(22)}`; const b = j.pagina();
  assert.deepEqual([a.key, b.key], ['', j.atual.fragmento]); assert.equal(a.type, b.type); assert.equal(b.props.fragmento, j.atual.fragmento);
});

test('pedido: cada link é uma página nova; voltar pelo navegador fecha a troca e relê a situação', async () => {
  const j = tela('PedidoDaVisita', 'T1', (_r, corpo) => (corpo.horarios ? { horarios: { horarios: [NOVO], duracaoMin: 45 } } : { pedido: pedido() })), a = j.pagina(); j.atual.fragmento = 'T2'; assert.deepEqual([a.key, j.pagina().key], ['T1', 'T2']); j.atual.fragmento = 'T1';
  const t = tela('PedidoDaVisita', 'T1', (_r, corpo) => (corpo.horarios ? { horarios: { horarios: [NOVO], duracaoMin: 45 } } : { pedido: pedido() })); await t.abrir(); await clicar(t.desenhar(), 'Pedir outro horário');
  const escolha = () => elementos(t.desenhar()).find((e) => e.type === t.Escolha); assert.ok(escolha()); (escolha()!.props.aoEscolher as (h: unknown) => void)(NOVO); t.atual.voltou();
  assert.equal(escolha(), undefined); t.efeitos(); await tique(); await tique(); assert.deepEqual(t.idas.at(-1), ['pedido', { token: 'T1' }]);
});

const UNIDADES = [{ id: 'a', nome: 'Unidade A' }, { id: 'b', nome: 'Unidade B' }];
/** Tela de pedir em que cada lista de horários chega quando o teste manda. */
function comEspera(pedir: () => unknown = () => ({ token: 'NOVO' })) {
  const fila: Array<{ unidade: unknown; chegar: (horarios: unknown[]) => Promise<void> }> = [];
  const j = tela('PedirVisita', '', (rota, corpo) => (rota === 'pedir' ? pedir() : new Promise((r) => { const unidadeId = corpo.unidadeId ?? 'b'; fila.push({ unidade: unidadeId, chegar: async (horarios) => { r({ unidades: UNIDADES, unidadeId, hoje: '2027-01-11', duracaoMin: 45, horarios }); await tique(); await tique(); } }); })));
  const escolha = () => elementos(j.desenhar()).find((e) => e.type === j.Escolha), ler = async () => { j.desenhar(); j.efeitos(); await tique(); }, marcar = (h: unknown) => (escolha()!.props.aoEscolher as (x: unknown) => void)(h);
  const tocar = async (nome: string) => { (achar(j.desenhar(), 'button', nome).props.onClick as () => void)(); await ler(); };
  const enviar = () => { const form = () => achar(escolha()!.props.children, 'form'), campo = (nome: string, value: string) => (elementos(form()).find((e) => e.props.name === nome)!.props.onChange as (e: unknown) => void)({ target: { value } }); campo('nome', 'Família Exemplo'); campo('tel', '(00) 90000-0000'); (form().props.onSubmit as (e: unknown) => void)({ preventDefault() {} }); };
  return { j, fila, escolha, ler, marcar, tocar, enviar };
}

test('escolher: B → A → B com a resposta atrasada espera a lista nova, e o horário retirado não pode ser enviado', async () => {
  const { j, fila, escolha, ler, marcar, tocar } = comEspera(); await ler(); await fila[0].chegar([H, NOVO]); marcar(H); assert.deepEqual(escolha()!.props.escolhido, H);
  await tocar('Unidade A'); assert.equal(escolha(), undefined); await tocar('Unidade B'); assert.deepEqual(fila.map((x) => x.unidade), ['b', 'a', 'b']);
  assert.equal(escolha()!.props.relendo, true); assert.equal(escolha()!.props.escolhido, null); marcar(H); assert.equal(escolha()!.props.escolhido, null);
  await fila[1].chegar([H]); assert.equal(escolha()!.props.relendo, true, 'a resposta de A não vale'); await fila[2].chegar([NOVO]);
  assert.deepEqual([escolha()!.props.relendo, escolha()!.props.escolhido, escolha()!.props.horarios], [false, null, [NOVO]]); assert.ok(!j.idas.some(([rota]) => rota === 'pedir'));
});

test('escolher: voltar pelo navegador desfaz a escolha, libera o envio e relê os horários', async () => {
  const { j, fila, escolha, ler, marcar, enviar } = comEspera(() => new Promise(() => {})); await ler(); await fila[0].chegar([H]); marcar(H); enviar(); await tique(); assert.equal(achar(j.desenhar(), 'button', 'Unidade A').props.disabled, true);
  j.atual.voltou(); await ler(); assert.equal(escolha()!.props.escolhido, null); assert.equal(escolha()!.props.relendo, true); assert.equal(fila.length, 2); assert.equal(achar(j.desenhar(), 'button', 'Unidade A').props.disabled, false);
  await fila[1].chegar([H]); assert.equal(escolha()!.props.escolhido, null);
});

test('escolher: o envio que termina depois de abrir outro convite não tira a família da página nova', async () => {
  const destinos: string[] = []; (globalThis as Record<string, unknown>).window = { location: { assign: (u: string) => destinos.push(u) } };
  for (const sair of [true, false]) {
    let gravou = () => {}; const { j, fila, ler, marcar, enviar } = comEspera(() => new Promise((r) => { gravou = () => r({ token: 'NOVO' }); })); await ler(); await fila[0].chegar([H]); marcar(H); enviar(); await tique();
    if (sair) j.sair(); gravou(); await tique(); await tique(); assert.equal(destinos.length, sair ? 0 : 1);
  }
  delete (globalThis as Record<string, unknown>).window;
});

test('escolher: o aviso de horário ocupado atravessa a troca de unidade e sai na nova escolha', async () => {
  const { j, fila, ler, marcar, tocar, enviar } = comEspera(() => new ErroDaVisita('Este horário não está mais livre. Escolha outro.', 'HORARIO_OCUPADO')), aviso = () => /não está mais livre/.test(texto(j.desenhar()));
  await ler(); await fila[0].chegar([H]); marcar(H); enviar(); await tique(); await tique(); assert.ok(aviso()); await ler(); await tocar('Unidade A'); assert.ok(aviso());
  await fila.at(-1)!.chegar([NOVO]); assert.ok(aviso()); marcar(NOVO); assert.ok(!aviso());
});

test('escolher: horário ocupado desfaz a escolha; o calendário relido fica na tela e espera a lista nova', async () => {
  const livres = { unidades: [{ id: null, nome: '' }], unidadeId: null, hoje: '2027-01-11', duracaoMin: 45, horarios: [H, NOVO] };
  const j = tela('PedirVisita', '', (rota) => (rota === 'horarios' ? livres : new ErroDaVisita('Este horário não está mais livre. Escolha outro.', 'HORARIO_OCUPADO'))); await j.abrir();
  const escolha = () => elementos(j.desenhar()).find((e) => e.type === j.Escolha), marcar = (h: unknown) => (escolha()!.props.aoEscolher as (x: unknown) => void)(h), reler = async () => { j.efeitos(); await tique(); await tique(); };
  marcar(H); assert.deepEqual(escolha()!.props.escolhido, H);
  const form = () => achar(escolha()!.props.children, 'form'), campo = (nome: string, value: string) => (elementos(form()).find((e) => e.props.name === nome)!.props.onChange as (e: unknown) => void)({ target: { value } });
  campo('nome', 'Família Exemplo'); campo('tel', '(00) 90000-0000'); (form().props.onSubmit as (e: unknown) => void)({ preventDefault() {} }); await tique(); await tique();
  assert.ok(escolha(), 'só releu: o calendário não sai da tela'); assert.equal(escolha()!.props.escolhido, null); assert.match(texto(j.desenhar()), /não está mais livre/);
  assert.equal(escolha()!.props.relendo, true); assert.match(texto(j.desenhar()), /Atualizando os horários/); marcar(NOVO); assert.equal(escolha()!.props.escolhido, null); assert.match(texto(j.desenhar()), /não está mais livre/, 'tocar antes da lista nova não apaga o aviso');
  await reler(); assert.equal(escolha()!.props.relendo, false); assert.equal(escolha()!.props.escolhido, null); marcar(null); assert.match(texto(j.desenhar()), /não está mais livre/); marcar(NOVO); assert.ok(!/não está mais livre/.test(texto(j.desenhar())));
  assert.deepEqual(j.idas.map(([rota]) => rota), ['horarios', 'pedir', 'horarios']);
});

test('escolher: sem horário aberto, a família fala com o buffet', async () => {
  const vazio = { unidades: [], unidadeId: null, hoje: null, duracaoMin: 0, horarios: [] }, t = await tela('PedirVisita', '', () => vazio).abrir();
  assert.match(texto(t), /Nenhum horário aberto agora/); assert.equal(achar(t, 'a', 'Falar com o buffet no WhatsApp').props.href, 'https://wa.me/5500000000000');
});
