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
