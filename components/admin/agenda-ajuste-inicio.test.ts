import test from 'node:test';
import assert from 'node:assert/strict';
import * as liberacao from '../../lib/agenda/saloes-liberacao.ts';
import { achar, carregarComponente, cssFalso, elementos, texto, tique, type Elemento } from './teste-componente.ts';

/**
 * H-1 (29/11/2026): em Configurações › Agenda, cada horário tem "Permitir ajuste do início" e os minutos (0 = desligado).
 * A tela lê ajusteInicioMinutos do GET, envia no salvar e explica para o buffet o que as famílias poderão escolher.
 */
const HORARIO = '00000000-0000-4000-8000-000000000071';
const V1 = `va1:${'1'.repeat(64)}`;
const agendaCom = (ajuste: number) => ({
  escopo: { estabelecimentoId: null, nome: 'Buffet', configurado: true },
  config: { modo: 'FIXO', capacidadeTipo: 'POR_HORARIO', limiteFestasDia: null, intervaloMinimoMinutos: 60, configuradoPor: 'Ana', configuradoEm: '2026-10-22T15:00:00Z' },
  saloes: [], combinados: [], combinadosDisponiveis: true,
  horarios: [{ id: HORARIO, codigo: 'TURNO_1', nome: 'Tarde', inicio: '15:00', fim: '19:00', dias: [6, 7], capacidade: 1,
    desativadoAPartirDe: null, saloes: [], ajusteInicioMinutos: ajuste, herdado: false, festasFuturas: { quantidade: 0, proxima: null, ultima: null } }],
  versaoAgenda: V1,
});

function Botao(props: { children?: unknown }) { return props.children; }

function telas(gets: unknown[]) {
  const pedidos: Array<Record<string, unknown>> = [];
  let n = 0;
  const adminFetch = async (_url: string, init?: RequestInit) => {
    if (!init?.method || init.method === 'GET') return Response.json({ ok: true, data: gets[Math.min(n++, gets.length - 1)] });
    pedidos.push(JSON.parse(String(init.body)));
    return Response.json({ ok: true, data: {} }, { status: 201 });
  };
  const base = { 'next/link': { default: (p: { children?: unknown }) => p.children }, '@/lib/http/admin-fetch': { adminFetch }, './AdminPrimaryButton': { AdminPrimaryButton: Botao }, '@/lib/agenda/saloes-liberacao': liberacao,
    './agenda-configuracao.module.css': cssFalso, './workspace.module.css': cssFalso };
  const assistente = carregarComponente('components/admin/AssistenteAgenda.tsx', base);
  const combinados = carregarComponente('components/admin/SaloesCombinados.tsx', base);
  const tela = carregarComponente('components/admin/AgendaConfiguracao.tsx', { ...base, './AssistenteAgenda': assistente.modulo, './SaloesCombinados': combinados.modulo, './PreReservaConfiguracao': { PreReservaConfiguracao: () => null } });
  return { tela, assistente, pedidos };
}
const dados = (agenda: ReturnType<typeof agendaCom>) => ({ instalada: true, gestao: true, escopos: [agenda.escopo], agenda });

async function carregada(t: ReturnType<typeof telas>) {
  t.tela.render();
  t.tela.efeitos();
  await tique();
  await tique();
  return () => { const arvore = t.tela.render(); t.tela.efeitos(); return arvore; };
}
// AjusteInicio é um componente da própria tela (não exportado): acha o elemento pelo horário recebido e o desenha.
const blocoAjuste = (arvore: unknown) => {
  const el = elementos(arvore).find((e) => typeof e.type === 'function' && (e.type as { name?: string }).name === 'AjusteInicio') as Elemento;
  return (el.type as (p: unknown) => Elemento)(el.props);
};
const chave = (arvore: unknown) => elementos(blocoAjuste(arvore)).find((e) => e.type === 'input' && e.props.type === 'checkbox') as Elemento;
const minutos = (arvore: unknown) => elementos(blocoAjuste(arvore)).find((e) => e.type === 'select') as Elemento | undefined;
const salvar = async (arvore: unknown) => {
  (achar(arvore, Botao, 'Salvar configurações').props.onClick as () => void)();
  await tique(); await tique(); await tique();
};
const horariosEnviados = (pedidos: Array<Record<string, unknown>>) =>
  (pedidos.filter((p) => p.acao === 'salvar').at(-1)!.horarios as Array<Record<string, unknown>>);

type Modulo = {
  formDaAgenda: (a: unknown) => { horarios: Array<{ ajuste: number }> };
  corpoSalvar: (f: unknown, e: null, o: string) => { horarios: Array<{ ajusteInicioMinutos: number }> };
  horarioNovo: (f: unknown) => { ajuste: number };
  formAlterado: (f: unknown, a: unknown) => boolean;
};

test('H-1: formDaAgenda lê o ajuste, corpoSalvar envia, horário novo nasce desligado, mudar o ajuste conta como alteração', () => {
  const m = telas([dados(agendaCom(60))]).assistente.modulo as Modulo;
  const agenda = agendaCom(60);
  const form = m.formDaAgenda(agenda);
  assert.equal(form.horarios[0]!.ajuste, 60);
  assert.equal(m.corpoSalvar(form, null, 'CONFIGURACOES').horarios[0]!.ajusteInicioMinutos, 60);
  assert.equal(m.horarioNovo(form).ajuste, 0);
  assert.equal(m.formAlterado(form, agenda), false);
  assert.equal(m.formAlterado({ ...form, horarios: [{ ...form.horarios[0]!, ajuste: 90 }] }, agenda), true);
  // Agenda lida sem o campo (resposta antiga): desligado.
  const semCampo = { ...agenda, horarios: agenda.horarios.map((h) => { const copia: Partial<typeof h> = { ...h }; delete copia.ajusteInicioMinutos; return copia; }) };
  assert.equal(m.formDaAgenda(semCampo).horarios[0]!.ajuste, 0);
});

test('H-1: ligado mostra os minutos e o texto; trocar para 90 envia 90', async () => {
  const t = telas([dados(agendaCom(60))]);
  const render = await carregada(t);
  let arvore = render();
  assert.equal(chave(arvore).props.checked, true);
  assert.equal(String(minutos(arvore)!.props.value), '60');
  assert.match(texto(blocoAjuste(arvore)), /Permitir ajuste do início/);
  assert.match(texto(blocoAjuste(arvore)), /poderão escolher começar até 60 minutos antes ou depois/);
  (minutos(arvore)!.props.onChange as (e: unknown) => void)({ target: { value: '90' } });
  arvore = render();
  assert.match(texto(blocoAjuste(arvore)), /até 90 minutos antes ou depois/);
  await salvar(arvore);
  assert.equal(horariosEnviados(t.pedidos)[0]!.ajusteInicioMinutos, 90);
});

test('H-1: desligar envia 0 e esconde os minutos; ligar de novo começa em 30', async () => {
  const t = telas([dados(agendaCom(30))]);
  const render = await carregada(t);
  (chave(render()).props.onChange as (e: unknown) => void)({ target: { checked: false } });
  let arvore = render();
  assert.equal(chave(arvore).props.checked, false);
  assert.equal(minutos(arvore), undefined, 'sem minutos quando desligado');
  assert.match(texto(blocoAjuste(arvore)), /só podem escolher o horário de início original/);
  await salvar(arvore);
  assert.equal(horariosEnviados(t.pedidos)[0]!.ajusteInicioMinutos, 0);
  (chave(render()).props.onChange as (e: unknown) => void)({ target: { checked: true } });
  arvore = render();
  assert.equal(String(minutos(arvore)!.props.value), '30');
});

test('H-1: valor antigo fora da lista (45) aparece como opção e é reenviado sem mudança', async () => {
  const t = telas([dados(agendaCom(45))]);
  const render = await carregada(t);
  const arvore = render();
  const opcoes = elementos(minutos(arvore)).filter((e) => e.type === 'option').map((e) => Number(e.props.value));
  assert.deepEqual(opcoes, [30, 45, 60, 90, 120, 150, 180]);
  assert.equal(String(minutos(arvore)!.props.value), '45');
  // Outra mudança (intervalo) com o ajuste intacto: o 45 vai como estava (o serviço mantém tolerância e passo legados).
  const intervalo = elementos(arvore).find((e) => e.type === 'select' && String(e.props.value) === '60' && e !== minutos(arvore)) as Elemento;
  (intervalo.props.onChange as (e: unknown) => void)({ target: { value: '90' } });
  await salvar(render());
  assert.equal(horariosEnviados(t.pedidos)[0]!.ajusteInicioMinutos, 45);
});

/**
 * H-2b (30/11/2026): com a 143 no banco (ajusteDepoisDisponivel), a tela mostra "antes" e "depois" e envia o par; sem
 * ela (testes acima, GET sem o campo), continua a tela da H-1 com o campo único.
 */
const agendaPar = (antes: number, depois: number) => {
  const base = agendaCom(antes);
  return { ...base, ajusteDepoisDisponivel: true,
    horarios: base.horarios.map((h) => ({ ...h, ajusteInicioAntesMinutos: antes, ajusteInicioDepoisMinutos: depois })) };
};
const lados = (arvore: unknown) => elementos(blocoAjuste(arvore)).filter((e) => e.type === 'select') as Elemento[];
const escolher = (select: Elemento, valor: number) => (select.props.onChange as (e: unknown) => void)({ target: { value: String(valor) } });

test('H-2b: formDaAgenda lê os dois lados; corpoSalvar manda o par com a 143 e o campo único sem ela', () => {
  const m = telas([dados(agendaPar(0, 60))]).assistente.modulo as unknown as {
    formDaAgenda: (a: unknown) => { depoisDisponivel?: boolean; horarios: Array<{ ajuste: number; depois: number }> };
    corpoSalvar: (f: unknown, e: null, o: string) => { horarios: Array<Record<string, unknown>> };
    formAlterado: (f: unknown, a: unknown) => boolean;
    horarioNovo: (f: unknown) => { ajuste: number; depois: number };
  };
  const agenda = agendaPar(0, 60);
  const form = m.formDaAgenda(agenda);
  assert.equal(form.depoisDisponivel, true);
  assert.deepEqual([form.horarios[0]!.ajuste, form.horarios[0]!.depois], [0, 60]);
  assert.deepEqual(m.corpoSalvar(form, null, 'CONFIGURACOES').horarios[0], { ...m.corpoSalvar(form, null, 'CONFIGURACOES').horarios[0], ajusteInicioAntesMinutos: 0, ajusteInicioDepoisMinutos: 60 });
  assert.equal('ajusteInicioMinutos' in m.corpoSalvar(form, null, 'CONFIGURACOES').horarios[0]!, false);
  assert.equal(m.formAlterado(form, agenda), false);
  assert.equal(m.formAlterado({ ...form, horarios: [{ ...form.horarios[0]!, depois: 30 }] }, agenda), true, 'mudar só o depois conta');
  const novo = m.horarioNovo(form);
  assert.deepEqual([novo.ajuste, novo.depois], [0, 0]);
  // Sem a 143: o campo único, nunca o par.
  const semColuna = m.formDaAgenda({ ...agendaCom(60), ajusteDepoisDisponivel: false });
  const enviado = m.corpoSalvar(semColuna, null, 'CONFIGURACOES').horarios[0]!;
  assert.equal(enviado.ajusteInicioMinutos, 60);
  assert.equal('ajusteInicioAntesMinutos' in enviado || 'ajusteInicioDepoisMinutos' in enviado, false);
});

test('H-2b: dois seletores com o texto do caso; 0 antes e 60 depois é enviado como par', async () => {
  const t = telas([dados(agendaPar(30, 30))]);
  const render = await carregada(t);
  let arvore = render();
  assert.equal(chave(arvore).props.checked, true);
  assert.deepEqual(lados(arvore).map((s) => String(s.props.value)), ['30', '30']);
  assert.deepEqual(elementos(lados(arvore)[1]).filter((e) => e.type === 'option').map((e) => Number(e.props.value)), [0, 30, 60, 90, 120, 150, 180]);
  assert.match(texto(blocoAjuste(arvore)), /até 30 minutos antes ou depois/);
  escolher(lados(arvore)[0]!, 0);
  escolher(lados(render())[1]!, 60);
  arvore = render();
  assert.equal(chave(arvore).props.checked, true);
  assert.match(texto(blocoAjuste(arvore)), /começar até 60 minutos depois do horário original/);
  await salvar(arvore);
  const enviado = horariosEnviados(t.pedidos)[0]!;
  assert.deepEqual([enviado.ajusteInicioAntesMinutos, enviado.ajusteInicioDepoisMinutos, 'ajusteInicioMinutos' in enviado], [0, 60, false]);
});

test('H-2b: desligar manda 0 e 0; ligar começa em 30 e 30; os dois em 0 desligam a chave', async () => {
  const t = telas([dados(agendaPar(60, 0))]);
  const render = await carregada(t);
  assert.match(texto(blocoAjuste(render())), /até 60 minutos antes do horário original/);
  (chave(render()).props.onChange as (e: unknown) => void)({ target: { checked: false } });
  let arvore = render();
  assert.equal(chave(arvore).props.checked, false);
  assert.equal(lados(arvore).length, 0, 'sem seletores quando desligado');
  assert.match(texto(blocoAjuste(arvore)), /só podem escolher o horário de início original/);
  await salvar(arvore);
  assert.deepEqual([horariosEnviados(t.pedidos)[0]!.ajusteInicioAntesMinutos, horariosEnviados(t.pedidos)[0]!.ajusteInicioDepoisMinutos], [0, 0]);
  (chave(render()).props.onChange as (e: unknown) => void)({ target: { checked: true } });
  arvore = render();
  assert.deepEqual(lados(arvore).map((s) => String(s.props.value)), ['30', '30']);
  escolher(lados(arvore)[0]!, 0);
  escolher(lados(render())[1]!, 0);
  assert.equal(chave(render()).props.checked, false);
});

test('H-2b: valor antigo (45) aparece como opção extra e vai de volta igual quando só outra coisa muda', async () => {
  const t = telas([dados(agendaPar(45, 45))]);
  const render = await carregada(t);
  const arvore = render();
  assert.deepEqual(elementos(lados(arvore)[0]).filter((e) => e.type === 'option').map((e) => Number(e.props.value)), [0, 30, 45, 60, 90, 120, 150, 180]);
  const intervalo = elementos(arvore).find((e) => e.type === 'select' && String(e.props.value) === '60' && !lados(arvore).includes(e as Elemento)) as Elemento;
  (intervalo.props.onChange as (e: unknown) => void)({ target: { value: '90' } });
  await salvar(render());
  const enviado = horariosEnviados(t.pedidos)[0]!;
  assert.deepEqual([enviado.ajusteInicioAntesMinutos, enviado.ajusteInicioDepoisMinutos], [45, 45]);
});
