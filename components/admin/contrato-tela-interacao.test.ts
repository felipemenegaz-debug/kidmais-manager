import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from './teste-componente.ts';
import * as contratoUrl from './contrato-url.ts';
import * as situacaoContrato from '../../lib/contratos/situacao-contrato.ts';
import * as contratoTela from './contrato-tela.ts';
import * as versaoReferencia from '../../lib/contratos/versao-referencia.ts';
import * as assinaturaRepeticao from '../../lib/contratos/assinatura-repeticao.ts';
import * as fonteDocumento from '../../lib/contratos/documento/fonte.ts';
import * as prazoQuitacao from '../../lib/pagamentos/services/prazo-quitacao.ts';
import * as futuroOrdem from '../../lib/pagamentos/futuro-ordem.ts';
import * as revisarProposta from '../../lib/fechamentos/propostas/revisar-proposta.ts';

/** Regressões da revisão do código da fase 1 (C-1 a C-4): navegação por versão, confirmação de agenda e recusa financeira. */
const ID = '00000000-0000-4000-8000-000000000001', OUTRO = '00000000-0000-4000-8000-000000000002';
const V2 = '00000000-0000-4000-8000-0000000000a2';
const snapshot = (pacote: string, convidados: number) => ({ contratante: { nomeCompleto: 'Cliente de teste' }, aniversariante: { nome: 'Helena', idadeNoEvento: 6, temaFesta: 'Frozen' }, evento: { data: '2027-04-20', horarioInicio: '10:00:00', horarioFim: '14:00:00', pacote: { nome: pacote, codigo: 'X' }, convidados }, comercial: { valorFinalContrato: 6000 } });
const dados = () => ({
  festaId: null, contrato: { id: ID, status: 'ASSINADO' }, origemHistorica: null, tela: { salao: null, salaoAlteracao: null, estadoFesta: null },
  fluxo: { versao_vigente_id: '00000000-0000-4000-8000-0000000000a1', versao_em_preparacao_id: '00000000-0000-4000-8000-0000000000a3' }, documentos: [], assinaturas: [], financeiro: [], pendencias: [],
  revisoesOperacionais: [{ id: 'r3', contrato_versao_id: '00000000-0000-4000-8000-0000000000a3', estado: 'EM_ELABORACAO', hold_destino_adquirido_em: null, status_fechamento: 'X', ocupa_vigente: true, data_evento: '2027-04-20', data_vigente: '2027-04-20', horario_inicio: '10:00:00', horario_fim: '14:00:00', slot_alterado: false }],
  versoes: [
    { id: '00000000-0000-4000-8000-0000000000a3', numero_versao: 3, estado_edicao: 'EM_ELABORACAO', status: 'ATIVA', revisao: 1, origem_versao_id: '00000000-0000-4000-8000-0000000000a1', documento_revisado_id: null, criado_em: '2026-10-20T10:00:00Z', snapshot: snapshot('Festa Completa', 100) },
    { id: '00000000-0000-4000-8000-0000000000a2', numero_versao: 2, estado_edicao: 'CANCELADA', status: 'CANCELADA', revisao: 1, origem_versao_id: '00000000-0000-4000-8000-0000000000a1', documento_revisado_id: null, criado_em: '2026-10-10T10:00:00Z', snapshot: snapshot('Premium', 80), motivo_nova_versao: 'Teste descartado' },
    { id: '00000000-0000-4000-8000-0000000000a1', numero_versao: 1, estado_edicao: 'CONCLUIDA', status: 'ASSINADA', revisao: 1, origem_versao_id: null, documento_revisado_id: null, criado_em: '2026-10-04T10:00:00Z', snapshot: snapshot('Standard', 50) },
  ],
});
function Filho() { return null; }
function Lista() { return null; }
/** F1b: "hoje" de São Paulo controlado pelo teste (a data das festas de teste é 20/04/2027). */
const hojeFalso = { valor: '2026-12-03' };

function montar(url: { q: string }, fetchFalso: (u: string, init?: RequestInit) => Promise<Response>, navegacoes: string[] = [], extra: Record<string, unknown> = {}) {
  const tela = carregarComponente('components/admin/ContratoAdmin.tsx', {
    'next/navigation': { useSearchParams: () => new URLSearchParams(url.q), usePathname: () => '/admin/contratos', useRouter: () => ({ push(u: string) { navegacoes.push(`push ${u}`); }, replace(u: string) { navegacoes.push(`replace ${u}`); } }) },
    'next/link': { default: Filho }, './contratos-ux.module.css': cssFalso,
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch: fetchFalso, reautenticarSessao: async () => ({ ok: true }) },
    '@/lib/contratos/services/alteracoes': { analisarRevisao: (a: { evento: { pacote: { nome: string } } }, b: { evento: { pacote: { nome: string } } }) => ({ natureza: 'MATERIAL', campos: [{ campo: 'evento.pacote.nome', antes: a.evento.pacote.nome, depois: b.evento.pacote.nome }] }) },
    '@/lib/contratos/assinatura-papel': { versaoConferenciaImportada: () => false, TEXTO_ASSINADO_EM_PAPEL: '' },
    // Aviso da fonte do PDF (plano UX achados Frente C): função real; o botão principal recebe a classe visual.
    '../../lib/contratos/documento/fonte': fonteDocumento, './AdminPrimaryButton': { classePrimaria: 'primario' },
    '@/lib/contratos/documento/formatters': { formatarMoeda: String, formatarFormaPagamento: () => 'A definir', formatarCondicaoPix: String },
    '@/lib/festas/apresentacao': { retornoFestaSeguro: () => null },
    // 124: registro da assinatura do cliente em papel (componente filho, não expandido).
    './RegistrarPapelCliente': { default: Filho, LinhaPapelCliente: Filho },
    './EdicaoFesta': { default: Filho }, './CancelarContratoFesta': { default: Filho },
    './inteligencia/PerguntarKidmais': { ContextoKidmais: Filho }, './PagamentosResumo': { default: Filho }, './AvisoPixContrato': { default: Filho },
    './CriarPlanoFinanceiro': { default: Filho }, './criacao-financeira': { contextoCriacao: () => null },
    './ListaContratos': { default: Lista },
    './contrato-url': { ...contratoUrl, opcaoForaDaLista: () => null }, '@/lib/contratos/situacao-contrato': situacaoContrato,
    './contrato-tela': contratoTela, '@/lib/contratos/versao-referencia': versaoReferencia, '@/lib/contratos/assinatura-repeticao': assinaturaRepeticao,
    './ContratoImportado': { default: Filho }, './OrigemHistoricaContrato': { default: Filho }, './HorarioDoContrato': { HorarioDoContrato: Filho }, './importacao/IntegracaoContrato': { default: Filho },
    '@/lib/marketing/utm': { hojeSaoPaulo: () => hojeFalso.valor },
    ...extra,
  });
  const ciclo = async () => { tela.render(); tela.efeitos(); for (let i = 0; i < 6; i++) await tique(); tela.render(); tela.efeitos(); return tela.render(); };
  return { tela, ciclo, render: () => tela.render() };
}
async function comJanela(trabalho: () => Promise<void>) {
  const anterior = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '', search: '?contratoId=' + ID, pathname: '/admin/contratos' }, history: { state: null, replaceState() {} }, addEventListener() {}, removeEventListener() {} } });
  try { await trabalho(); } finally { if (anterior) Object.defineProperty(globalThis, 'window', anterior); else Reflect.deleteProperty(globalThis, 'window'); }
}
const clicar = (arvore: unknown, rotulo: string) => (achar(arvore, 'button', rotulo).props.onClick as () => void)();

test('C-1: mudar só o versaoId (ver versão, fechar consulta, voltar/avançar) mantém o detalhe, sem nova leitura nem "Carregando"', () => comJanela(async () => {
  const url = { q: `contratoId=${ID}` }; let detalhes = 0;
  const m = montar(url, async (u: string) => { if (u.includes('contratoId=')) detalhes++; return Response.json({ ok: true, data: u.includes('contratoId=') ? dados() : [] }); });
  await m.ciclo(); assert.equal(detalhes, 1);
  for (const passo of [`contratoId=${ID}&versaoId=00000000-0000-4000-8000-0000000000a2`, `contratoId=${ID}`, `contratoId=${ID}&versaoId=00000000-0000-4000-8000-0000000000a2`]) {
    url.q = passo; const r = await m.ciclo();
    assert.equal(elementos(r).some(e => e.type === 'p' && texto(e) === 'Carregando contrato…'), false, 'sem aviso de carregamento');
    assert.match(texto(r), /Aniversário de Helena/);
    assert.equal(/Consultando V2/.test(texto(r)), passo.includes('versaoId'), passo);
  }
  assert.equal(detalhes, 1, 'nenhuma nova leitura do detalhe');
  // C-4: a consulta mostra as diferenças em relação à própria origem (V1), sem controles além de "Fechar consulta".
  const consulta = achar(m.render(), 'section', 'Consulta da versão V2');
  const dif = elementos(consulta).find(e => typeof e.type === 'function' && (e.type as { name: string }).name === 'DiferencasDaVersao')!;
  assert.equal((dif.props.origem as { numero_versao: number }).numero_versao, 1);
  const arvoreDif = (dif.type as (p: unknown) => unknown)(dif.props);
  assert.match(texto(arvoreDif), /Diferenças em relação à V1/); assert.match(texto(arvoreDif), /Standard.*Premium/);
  assert.equal(elementos(arvoreDif).some(e => e.type === 'button'), false, 'diferenças só leitura');
  assert.deepEqual(elementos(consulta).filter(e => e.type === 'button').map(texto), ['Fechar consulta']);
  // Trocar de contrato continua limpando o detalhe e lendo de novo.
  url.q = `contratoId=${OUTRO}`; await m.ciclo(); assert.equal(detalhes, 2);
}));

test('C-2: "Destino conferido" some ao editar observações, não vale com o editor aberto e resposta atrasada é descartada', () => comJanela(async () => {
  const url = { q: `contratoId=${ID}` }; let liberar: (() => void) | null = null; let segurar = false;
  const m = montar(url, async (u: string, init?: RequestInit) => {
    if (init?.method === 'POST') { if (segurar) await new Promise<void>(r => { liberar = r; }); return Response.json({ ok: true, data: { revalidado: true } }); }
    return Response.json({ ok: true, data: u.includes('contratoId=') ? dados() : [] });
  });
  await m.ciclo();
  const conferido = () => /Destino conferido às/.test(texto(m.render()));
  clicar(m.render(), 'Revalidar destino'); await m.ciclo(); assert.equal(conferido(), true);
  // Editar observações invalida.
  (elementos(m.render()).find(e => e.type === 'textarea')!.props.onChange as (e: unknown) => void)({ target: { value: 'nova observação' } });
  await m.ciclo(); assert.equal(conferido(), false);
  // Editor aberto: revalidar não mostra confirmação; fechar o editor também não traz de volta.
  clicar(m.render(), 'Editar dados desta revisão'); await m.ciclo();
  clicar(m.render(), 'Revalidar destino'); await m.ciclo(); assert.equal(conferido(), false);
  clicar(m.render(), 'Fechar edição'); await m.ciclo(); assert.equal(conferido(), false);
  // Resposta atrasada: uma edição acontece antes de a revalidação responder.
  segurar = true; clicar(m.render(), 'Revalidar destino'); await m.ciclo();
  (elementos(m.render()).find(e => e.type === 'textarea')!.props.onChange as (e: unknown) => void)({ target: { value: 'outra' } });
  await m.ciclo(); liberar!(); await m.ciclo(); await m.ciclo(); assert.equal(conferido(), false);
  // Sair e voltar ao mesmo contrato com a resposta pendente: descartada.
  clicar(m.render(), 'Revalidar destino'); await m.ciclo();
  url.q = `contratoId=${OUTRO}`; await m.ciclo(); url.q = `contratoId=${ID}`; await m.ciclo();
  liberar!(); await m.ciclo(); await m.ciclo(); assert.equal(conferido(), false);
  // Navegar entre versões (consultar e voltar, sem recarregar o detalhe) também invalida.
  segurar = false; clicar(m.render(), 'Revalidar destino'); await m.ciclo(); assert.equal(conferido(), true);
  url.q = `contratoId=${ID}&versaoId=${V2}`; await m.ciclo(); assert.equal(conferido(), false, 'durante a consulta');
  url.q = `contratoId=${ID}`; await m.ciclo(); assert.equal(conferido(), false, 'depois de voltar');
  // Resposta pendente e navegação por versão antes de ela chegar: descartada.
  segurar = true; clicar(m.render(), 'Revalidar destino'); await m.ciclo();
  url.q = `contratoId=${ID}&versaoId=${V2}`; await m.ciclo(); url.q = `contratoId=${ID}`; await m.ciclo();
  liberar!(); await m.ciclo(); await m.ciclo(); assert.equal(conferido(), false);
}));

test('C-3: recusa numa leitura posterior do painel financeiro tira os números dos cartões', async () => {
  const props: Record<string, unknown>[] = [];
  function Fin(p: Record<string, unknown>) { props.push(p); return null; }
  const painel = { valorVigente: '600000', posicao: { obrigacao: '600000', liquido: '200000', saldo: '400000', credito: '0', reservado: '0' }, cobranca: { encerrada: false, saldoACobrar: '400000', acertoAdministrativoPendente: false }, futuro: [] };
  const tela = carregarComponente('components/admin/PagamentosResumo.tsx', {
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch: async () => Response.json({ ok: true, data: { painel } }) },
    './FinanceiroContrato': { default: Fin }, './contrato-tela': contratoTela, './contratos-ux.module.css': cssFalso, '@/lib/pagamentos/futuro-ordem': futuroOrdem,
  });
  const render = () => tela.render('default', { contratoId: ID, temVigente: true });
  render(); tela.efeitos(); await tique(); await tique();
  assert.match(texto(render()), /A cobrar/);
  const fin = elementos(render()).find(e => e.type === Fin)!;
  (fin.props.onFalha as (s: number, c: string) => void)(409, 'POSICAO_INCONSISTENTE');
  const depois = texto(render());
  assert.match(depois, /precisam de conferência \(POSICAO_INCONSISTENTE\)/); assert.doesNotMatch(depois, /A cobrar|Recebido/);
  assert.equal(elementos(render()).some(e => e.type === Fin), false);
});

test('C-3: o painel financeiro existente comunica a recusa 409 da primeira leitura', async () => {
  const falhas: Array<[number, string]> = [];
  const tela = carregarComponente('components/admin/FinanceiroContrato.tsx', {
    '@/lib/pagamentos/services/prazo-quitacao': prazoQuitacao,
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch: async () => Response.json({ ok: false, erro: 'Posição financeira inconsistente.', codigo: 'POSICAO_INCONSISTENTE' }, { status: 409 }) },
    './financeiro.module.css': cssFalso,
    './financeiro-apresentacao': { propostaDeParcelas: () => [], origemApresentacao: String, dataApresentacao: String, textoHistorico: String },
    '@/lib/pagamentos/services/projecao-tratamento': { projetarTratamento: () => null, serializarEscolhaCredito: String },
  });
  tela.render('default', { contratoId: ID, onFalha: (s: number, c: string) => falhas.push([s, c]) }); tela.efeitos(); await tique(); await tique();
  assert.deepEqual(falhas, [[409, 'POSICAO_INCONSISTENTE']]);
});

test('C-3: falha de rede, resposta não-JSON (502 HTML) e falha em "Atualizar posição" também avisam onFalha', async () => {
  const base = { numero: 1, id: 'v1', snapshot: { evento: { data: '2027-04-20' }, comercial: { valorFinalContrato: 6000 } } };
  const painel = { valorVigente: '600000', motivos: [], posicao: { obrigacao: '600000', recebido: '200000', estornado: '0', devolvido: '0', liquido: '200000', saldo: '400000', credito: '0', reservado: '0', disponivel: '0' },
    cobranca: { encerrada: false, saldoACobrar: '400000', acertoAdministrativoPendente: false }, futuro: [], pagamento: { id: 'p', status: 'PARCIAL', valor_total_contratado: '6000.00' }, contrato: { id: ID, status: 'ASSINADO' },
    original: base, vigente: base, reconhecida: base, posicaoHash: 'a'.repeat(64), parcelas: [], planos: [], recebimentos: [], estornos: [], devolucoes: [], reservas: [], ajustes: [], versoes: [], tratamentos: [], pendencias: [], origens: [], provas: [], timeline: [], excecoesHistoricas: [], itens: [], cronograma: null, forma: 'PIX_PARCELADO' };
  const montarFin = (respostas: Array<'ok' | 'rede' | 'html'>) => {
    const falhas: Array<[number, string | undefined]> = [];
    const tela = carregarComponente('components/admin/FinanceiroContrato.tsx', {
    '@/lib/pagamentos/services/prazo-quitacao': prazoQuitacao,
      '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch: async () => {
        const r = respostas.shift() ?? 'ok';
        if (r === 'rede') throw new TypeError('Failed to fetch');
        if (r === 'html') return new Response('<html>Bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } });
        return Response.json({ ok: true, data: { painel, papel: 'REPRESENTANTE_AUTORIZADO' } });
      } },
      './financeiro.module.css': cssFalso,
      './financeiro-apresentacao': { propostaDeParcelas: () => [], origemApresentacao: String, dataApresentacao: String, textoHistorico: String },
      '@/lib/pagamentos/services/projecao-tratamento': { projetarTratamento: () => ({ delta: '0', saldo: '0', credito: '0' }), serializarEscolhaCredito: String },
    });
    const render = () => tela.render('default', { contratoId: ID, onFalha: (s: number, c?: string) => falhas.push([s, c]) });
    return { falhas, render, efeitos: () => tela.efeitos() };
  };
  const esperar = async () => { for (let i = 0; i < 6; i++) await tique(); };
  // Primeira leitura com a rede caída.
  let f = montarFin(['rede']); f.render(); f.efeitos(); await esperar(); assert.deepEqual(f.falhas, [[0, undefined]]);
  // Primeira leitura 502 com HTML.
  f = montarFin(['html']); f.render(); f.efeitos(); await esperar(); assert.deepEqual(f.falhas, [[502, undefined]]);
  // Painel carregado; "Atualizar posição" com a rede caída e, depois, com 502 HTML.
  f = montarFin(['ok', 'rede', 'html']); f.render(); f.efeitos(); await esperar(); assert.deepEqual(f.falhas, []);
  clicar(f.render(), 'Atualizar posição'); await esperar(); assert.deepEqual(f.falhas, [[0, undefined]]);
  clicar(f.render(), 'Atualizar posição'); await esperar(); assert.deepEqual(f.falhas, [[0, undefined], [502, undefined]]);
});

test('fase 2: sem contrato na URL a tela mostra a lista; com contrato, o caminho de volta; a lista antiga do seletor não é mais lida', () => comJanela(async () => {
  const url = { q: '' }; const lidas: string[] = [];
  const m = montar(url, async (u: string) => { lidas.push(u); return Response.json({ ok: true, data: u.includes('contratoId=') ? dados() : [] }); });
  let r = await m.ciclo();
  const lista = elementos(r).find(e => e.type === Lista);
  assert.ok(lista, 'lista na tela inicial'); assert.equal(elementos(r).some(e => e.type === 'select'), false, 'sem seletor antigo');
  assert.deepEqual(lidas, [], 'a tela não lê a lista antiga do painel');
  url.q = `contratoId=${ID}`; r = await m.ciclo();
  assert.equal(elementos(r).some(e => e.type === Lista), false);
  assert.ok(achar(r, 'button', '← Contratos')); assert.match(texto(r), /Aniversário de Helena/);
  // Link inválido: mensagem e a lista para escolher.
  url.q = 'contratoId=nao-e-uuid'; r = await m.ciclo();
  assert.match(texto(r), /O link do contrato é inválido/); assert.ok(elementos(r).find(e => e.type === Lista));
}));

test('O-1 e O-3: só o filtro vai à URL; a busca volta com "← Contratos" relida da aba (vencida, a lista volta limpa); outro contrato abre no Resumo; voltar/avançar segue o hash', async () => {
  const anterior = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const ouvintes: Record<string, Array<() => void>> = {};
  const navegacoes: string[] = [];
  const janela = { location: { hash: '#historico', search: '', pathname: '/admin/contratos' }, history: { state: null, replaceState(_d: unknown, _t: string, u: string) { navegacoes.push(`historico ${u}`); } },
    addEventListener(t: string, f: () => void) { (ouvintes[t] ??= []).push(f); }, removeEventListener() {} };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: janela });
  try {
    const url = { q: 'filtro=todas' };
    // Aba em memória: o que a tela grava é o que ela relê; `guardada = ''` simula o prazo vencido ou a trava da saída.
    const abaFalsa = { guardada: '', leituras: 0, lerBuscaDaAba() { abaFalsa.leituras++; return abaFalsa.guardada; }, guardarBuscaNaAba(_t: string, termo: string) { abaFalsa.guardada = termo; } };
    const m = montar(url, async () => Response.json({ ok: true, data: dados() }), navegacoes, { '@/lib/http/busca-na-aba': abaFalsa });
    let r = await m.ciclo();
    const lista = () => elementos(m.render()).find(e => e.type === Lista)!;
    assert.equal(lista().props.filtroInicial, 'todas'); assert.equal(lista().props.buscaInicial, '');
    // Trocar filtro ou busca grava só o filtro na URL (API nativa, sem pedido ao servidor nem nova entrada); voltar ao padrão limpa o parâmetro.
    (lista().props.onFiltro as (a: string, b: string) => void)('canceladas', 'lucas');
    (lista().props.onFiltro as (a: string, b: string) => void)('proximas', '');
    (lista().props.onFiltro as (a: string, b: string) => void)('proximas', 'lucas');
    assert.deepEqual(navegacoes.splice(0), ['historico /admin/contratos?filtro=canceladas', 'historico /admin/contratos', 'historico /admin/contratos?filtro=proximas']);
    assert.equal(lista().props.buscaInicial, 'lucas', 'a busca em uso volta da memória');
    // Abrir um contrato preserva o filtro na URL, sem o termo, e descarta a aba anterior (#historico ainda na janela).
    (lista().props.onAbrir as (s: string) => void)(ID);
    assert.deepEqual(navegacoes.splice(0), [`push /admin/contratos?filtro=todas&contratoId=${ID}`]);
    url.q = `filtro=todas&contratoId=${ID}`; r = await m.ciclo();
    const abaAtiva = () => elementos(m.render()).find(e => e.props?.role === 'tab' && e.props['aria-selected'] === true)?.props.id;
    assert.equal(abaAtiva(), 'aba-geral', 'outro contrato abre no Resumo');
    // Voltar/avançar do navegador: popstate com outro hash troca a aba visível.
    janela.location.hash = '#financeiro'; for (const f of ouvintes.popstate ?? []) f();
    assert.equal(abaAtiva(), 'aba-financeiro', 'popstate sincroniza a aba com o hash');
    // "← Contratos" volta à lista com o mesmo filtro e, da memória, a mesma busca.
    clicar(m.render(), '← Contratos');
    assert.deepEqual(navegacoes.splice(0), ['push /admin/contratos?filtro=todas']);
    assert.equal(abaAtiva(), 'aba-geral', 'a aba volta ao Resumo ao sair do contrato');
    const leiturasAntes = abaFalsa.leituras;
    url.q = 'filtro=todas'; await m.ciclo();
    assert.equal(lista().props.buscaInicial, 'lucas', 'a lista reabre com a busca');
    assert.equal(abaFalsa.leituras, leiturasAntes + 1, 'relida da aba no retorno, não só da memória');
    // Prazo vencido (ou saída iniciada) com a mesma instância: o retorno à lista não reaplica o termo da memória.
    (lista().props.onAbrir as (s: string) => void)(ID); navegacoes.length = 0;
    url.q = `filtro=todas&contratoId=${ID}`; await m.ciclo();
    abaFalsa.guardada = '';
    clicar(m.render(), '← Contratos'); navegacoes.length = 0;
    url.q = 'filtro=todas'; await m.ciclo();
    assert.equal(lista().props.buscaInicial, '', 'vencida na aba, a lista volta limpa');
    (lista().props.onFiltro as (a: string, b: string) => void)('todas', 'lucas'); navegacoes.length = 0;
    // Item "Contratos" do menu: URL sem filtro abre a lista limpa, mesmo com um termo na memória.
    url.q = ''; await m.ciclo();
    assert.equal(lista().props.filtroInicial, 'proximas'); assert.equal(lista().props.buscaInicial, '');
    assert.deepEqual(navegacoes.splice(0), [], 'sem termo não há o que corrigir na URL');
    // Link antigo com o termo: não vira busca, e o termo sai da barra de endereço.
    url.q = 'filtro=todas&busca=theo'; await m.ciclo();
    assert.deepEqual([...new Set(navegacoes.splice(0))], ['historico /admin/contratos?filtro=todas', 'replace /admin/contratos?filtro=todas']);
    assert.notEqual(lista().props.buscaInicial, 'theo', 'o termo do link antigo não é aplicado');
  } finally { if (anterior) Object.defineProperty(globalThis, 'window', anterior); else Reflect.deleteProperty(globalThis, 'window'); }
});

test('F5 (decisão de 08/11): a busca guardada na aba volta ao montar e a cada retorno à lista; cada busca e o "Limpar" regravam; o menu não apaga', () => comJanela(async () => {
  const leituras: string[] = [], gravacoes: Array<[string, string]> = [], navegacoes: string[] = [];
  let naAba = 'Helena';
  const aba = { lerBuscaDaAba: (tela: string) => { leituras.push(tela); return naAba; }, guardarBuscaNaAba: (tela: string, termo: string) => { gravacoes.push([tela, termo]); } };
  const url = { q: 'filtro=todas' };
  const m = montar(url, async () => Response.json({ ok: true, data: [] }), navegacoes, { '@/lib/http/busca-na-aba': aba });
  await m.ciclo();
  const lista = () => elementos(m.render()).find(e => e.type === Lista)!;
  assert.equal(lista().props.buscaInicial, 'Helena', 'depois do F5 a lista abre com a busca da aba');
  assert.deepEqual([...new Set(leituras)], ['contratos']);
  const lidas = leituras.length; await m.ciclo();
  assert.equal(leituras.length, lidas, 'lida ao montar e nos retornos, não a cada render');
  (lista().props.onFiltro as (a: string, b: string) => void)('todas', 'Theo');
  (lista().props.onFiltro as (a: string, b: string) => void)('todas', '');
  assert.deepEqual(gravacoes.splice(0), [['contratos', 'Theo'], ['contratos', '']]);
  assert.ok(navegacoes.every(n => !/Theo|Helena/.test(n)), 'nada do termo vai à URL');
  // Menu "Contratos": lista limpa na tela, sem apagar nem regravar a aba (menu→Voltar segue como antes).
  (lista().props.onFiltro as (a: string, b: string) => void)('todas', 'Theo'); gravacoes.splice(0);
  url.q = ''; await m.ciclo();
  assert.equal(lista().props.buscaInicial, '');
  assert.deepEqual(gravacoes, []);
  // Menu → Voltar: a lista em uso volta relendo a aba (prazo e trava conferidos lá), nunca da memória.
  const antes = leituras.length;
  url.q = 'filtro=todas'; await m.ciclo();
  assert.equal(leituras.length, antes + 1); assert.equal(lista().props.buscaInicial, 'Helena');
  url.q = ''; await m.ciclo(); naAba = '';
  url.q = 'filtro=todas'; await m.ciclo();
  assert.equal(lista().props.buscaInicial, '', 'vencida (31 min) ou bloqueada: menu → Voltar abre a lista limpa');
  // Primeira busca a partir da lista limpa: `filtro` entra na URL pela própria busca, que não relê a aba (sem armazenamento,
  // o termo digitado segue valendo enquanto a lista está aberta).
  url.q = ''; await m.ciclo();
  const semReler = leituras.length;
  (lista().props.onFiltro as (a: string, b: string) => void)('proximas', 'Theo');
  url.q = 'filtro=proximas'; await m.ciclo();
  assert.equal(leituras.length, semReler); assert.equal(lista().props.buscaInicial, 'Theo');
}));

test('O-1: com a limpeza do link antigo ainda pendente, "Fechar consulta" não repropaga o termo', () => comJanela(async () => {
  const url = { q: `contratoId=${ID}&versaoId=${V2}&busca=theo` }, navegacoes: string[] = [];
  const m = montar(url, async (u: string) => Response.json({ ok: true, data: u.includes('contratoId=') ? dados() : [] }), navegacoes);
  const r = await m.ciclo();
  assert.equal(url.q.includes('busca=theo'), true, 'o roteador ainda não aplicou a limpeza');
  navegacoes.length = 0;
  clicar(r, 'Fechar consulta');
  assert.deepEqual(navegacoes.splice(0), [`push /admin/contratos?contratoId=${ID}`]);
}));


// ── Plano UX achados Frente C (rev. 3): aviso da fonte do PDF pelo ALVO de ação e botões principais ──────────────────
const V3 = '00000000-0000-4000-8000-0000000000a3', V1 = '00000000-0000-4000-8000-0000000000a1';
type Base = { migration072: boolean; modeloEmpresaAtivo: boolean; empresaKidmais: boolean };
/** Painel com a preparação V3 (alvo) e a vigente V1 (referência), cada uma com o seu código de pacote. */
function dadosFonte(codigoAlvo: string, codigoReferencia: string, base: Base | undefined, semAlvo = false) {
  const d = dados() as ReturnType<typeof dados> & { tela: Record<string, unknown> };
  for (const v of d.versoes as Array<{ id: string; status: string; estado_edicao: string; snapshot: { evento: { pacote: { codigo: string } } } }>) {
    if (v.id === V3) v.snapshot.evento.pacote.codigo = codigoAlvo;
    if (v.id === V1) v.snapshot.evento.pacote.codigo = codigoReferencia;
    if (semAlvo) { v.status = 'CANCELADA'; v.estado_edicao = 'CANCELADA'; }
  }
  if (semAlvo) { d.fluxo = { versao_vigente_id: null, versao_em_preparacao_id: null } as unknown as typeof d.fluxo; d.contrato = { ...d.contrato, status: 'CANCELADO' }; }
  if (base) d.tela = { ...d.tela, baseDocumento: base };
  return d;
}
async function avisos(painel: unknown) {
  const url = { q: `contratoId=${ID}` };
  const m = montar(url, async (u: string) => Response.json({ ok: true, data: u.includes('contratoId=') ? painel : [] }));
  const r = await m.ciclo();
  return { r, avisos: elementos(r).filter(e => e.type === 'p' && e.props['data-fonte-documento'] !== undefined) };
}
const KIDMAIS_SEM_MODELO: Base = { migration072: true, modeloEmpresaAtivo: false, empresaKidmais: true };

test('Frente C UX: o aviso usa o pacote do ALVO (preparação), não o da referência', () => comJanela(async () => {
  // Kidmais sem modelo próprio: preparação com pacote P_ (sem template) e vigente com pacote fixo → avisa (o gerar_pdf recusaria).
  const a = await avisos(dadosFonte('P_76722EEA1485416F8F96F57BBD4C707E', 'COMPLETA', KIDMAIS_SEM_MODELO));
  assert.ok(a.avisos.length >= 1, 'mostra o aviso');
  assert.ok(a.avisos.every(e => e.props['data-fonte-documento'] === 'SEM_TEMPLATE_OFICIAL'));
  assert.match(texto(a.avisos[0]), /ainda não possui modelo oficial de contrato cadastrado/);
  // O inverso: preparação com pacote fixo e vigente P_ → nada a avisar.
  const b = await avisos(dadosFonte('COMPLETA', 'P_76722EEA1485416F8F96F57BBD4C707E', KIDMAIS_SEM_MODELO));
  assert.equal(b.avisos.length, 0);
}));

test('Frente C UX: modelo da empresa sem aviso; empresa nova sem modelo com o texto e o link; sem base ou sem alvo, nada', () => comJanela(async () => {
  const comModelo = await avisos(dadosFonte('P_76722EEA1485416F8F96F57BBD4C707E', 'P_76722EEA1485416F8F96F57BBD4C707E', { migration072: true, modeloEmpresaAtivo: true, empresaKidmais: false }));
  assert.equal(comModelo.avisos.length, 0, 'aviso falso da TESTE S3 corrigido');
  const nova = await avisos(dadosFonte('COMPLETA', 'COMPLETA', { migration072: true, modeloEmpresaAtivo: false, empresaKidmais: false }));
  assert.ok(nova.avisos.length >= 1, 'empresa nova sem modelo e pacote fixo: avisa (antes não avisava)');
  for (const e of nova.avisos) {
    assert.equal(e.props['data-fonte-documento'], 'SEM_MODELO_EMPRESA');
    assert.ok(texto(e).startsWith(fonteDocumento.MENSAGEM_SEM_MODELO_EMPRESA), 'mesmo texto da recusa do servidor');
    assert.ok(elementos(e).some(x => x.type === Filho && x.props.href === '/admin/configuracoes/documentos'), 'link para o contrato do buffet');
  }
  assert.equal((await avisos(dadosFonte('P_X', 'P_X', undefined))).avisos.length, 0, 'resposta sem baseDocumento: não afirma nada');
  const semTela = dadosFonte('P_X', 'P_X', undefined) as Record<string, unknown>; delete semTela.tela;
  assert.equal((await avisos(semTela)).avisos.length, 0, 'resposta sem tela: não afirma nada');
  assert.equal((await avisos(dadosFonte('P_X', 'P_X', KIDMAIS_SEM_MODELO, true))).avisos.length, 0, 'sem alvo: não afirma nada');
}));

test('Frente C UX: botões principais da tela de contratos com a classe visual de botão principal', () => comJanela(async () => {
  const { r } = await avisos(dadosFonte('COMPLETA', 'COMPLETA', KIDMAIS_SEM_MODELO));
  const principais = elementos(r).filter(e => e.type === 'button' && e.props['data-km-primario'] !== undefined);
  assert.ok(principais.some(e => texto(e) === 'Gerar PDF'), 'preparação mostra "Gerar PDF"');
  for (const b of principais) assert.equal(b.props.className, 'primario', texto(b));
}));

/** Achado P1 de 23/11/2026 (F5 Theo): Pix 2.315 + 2×2.000; entrada paga e R$ 800 da parcela de 23/12. */
const THEO = { entrada: { parcelaId: 'p-entrada', numero: 1, itemId: null, vencimento: '2026-11-23', valorCentavos: '0' },
  dez: { parcelaId: 'p-dez', numero: 2, itemId: null, vencimento: '2026-12-23', valorCentavos: '120000' }, jan: { parcelaId: 'p-jan', numero: 3, itemId: null, vencimento: '2027-01-23', valorCentavos: '200000' } };

test('Próxima parcela (Theo): mesmo com o futuro fora de ordem, o topo mostra 23/12/2026 com o saldo de R$ 1.200,00', async () => {
  function Fin() { return null; }
  const painel = { valorVigente: '631500', posicao: { obrigacao: '631500', liquido: '311500', saldo: '320000', credito: '0', reservado: '0' }, cobranca: { encerrada: false, saldoACobrar: '320000', acertoAdministrativoPendente: false },
    futuro: [THEO.entrada, THEO.jan, THEO.dez] };
  const tela = carregarComponente('components/admin/PagamentosResumo.tsx', {
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch: async () => Response.json({ ok: true, data: { painel } }) },
    './FinanceiroContrato': { default: Fin }, './contrato-tela': contratoTela, './contratos-ux.module.css': cssFalso, '@/lib/pagamentos/futuro-ordem': futuroOrdem,
  });
  tela.render('default', { contratoId: ID, temVigente: true }); tela.efeitos(); await tique(); await tique();
  const t = texto(tela.render('default', { contratoId: ID, temVigente: true }));
  assert.match(t, /Próxima parcela: R\$\s1\.200,00 em 23\/12\/2026\./);
  assert.doesNotMatch(t, /2\.000,00 em 23\/01\/2027/);
});

// P2 do Astra (24/11): o número exibido é o gravado na parcela. No cronograma consolidado a entrada fica fora do futuro,
// e dezembro/janeiro continuam sendo as parcelas 2 e 3 (a posição na lista daria 1 e 2).
for (const consolidado of [false, true]) test(`Numeração (Theo, consolidado=${consolidado}): programação e "Registrar recebimento" mostram o número gravado da parcela, em ordem de vencimento`, async () => {
  const base = { numero: 1, id: 'v1', snapshot: { evento: { data: '2027-02-20' }, comercial: { valorFinalContrato: 6315 } } };
  const painel = { valorVigente: '631500', motivos: [], posicao: { obrigacao: '631500', recebido: '311500', estornado: '0', devolvido: '0', liquido: '311500', saldo: '320000', credito: '0', reservado: '0', disponivel: '0' },
    cobranca: { encerrada: false, saldoACobrar: '320000', acertoAdministrativoPendente: false }, futuro: consolidado ? [THEO.dez, THEO.jan] : [THEO.entrada, THEO.dez, THEO.jan], pagamento: { id: 'p', status: 'PARCIAL', valor_total_contratado: '6315.00' }, contrato: { id: ID, status: 'ASSINADO' },
    original: base, vigente: base, reconhecida: base, posicaoHash: 'a'.repeat(64), parcelas: [], planos: [], recebimentos: [], estornos: [], devolucoes: [], reservas: [], ajustes: [], versoes: [], tratamentos: [], pendencias: [], origens: [], provas: [], timeline: [], excecoesHistoricas: [], itens: [], cronograma: consolidado ? { id: 'cr', estado: 'ATIVO' } : null, forma: 'PIX_PARCELADO' };
  const tela = carregarComponente('components/admin/FinanceiroContrato.tsx', {
    '@/lib/pagamentos/services/prazo-quitacao': prazoQuitacao,
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch: async () => Response.json({ ok: true, data: { painel, papel: 'REPRESENTANTE_AUTORIZADO' } }) },
    './financeiro.module.css': cssFalso,
    './financeiro-apresentacao': { propostaDeParcelas: () => [], origemApresentacao: String, dataApresentacao: String, textoHistorico: String },
    '@/lib/pagamentos/services/projecao-tratamento': { projetarTratamento: () => ({ delta: '0', saldo: '0', credito: '0' }), serializarEscolhaCredito: String },
  });
  const render = () => tela.render('default', { contratoId: ID });
  render(); tela.efeitos(); for (let i = 0; i < 6; i++) await tique();
  const linhas = elementos(render()).filter(e => e.type === 'tr').map(e => texto(e)).filter(l => /\d{2}\/\d{2}\/\d{4}/.test(l));
  assert.deepEqual(linhas.map(l => l.slice(0, 11)), consolidado ? ['223/12/2026', '323/01/2027'] : ['123/11/2026', '223/12/2026', '323/01/2027']);
  clicar(render(), 'Registrar recebimento');
  const opcoes = elementos(render()).filter(e => e.type === 'option').map(e => texto(e)).filter(o => o.startsWith('Parcela '));
  assert.equal(opcoes.length, 2, 'só as parcelas em aberto');
  assert.match(opcoes[0], /^Parcela 2 ·\s*2026-12-23 · R\$\s1\.200,00$/);
  assert.match(opcoes[1], /^Parcela 3 ·\s*2027-01-23 · R\$\s2\.000,00$/);
});

const regra = (dias: number | null, assinatura = '2026-12-01') => { const r = dias === null ? null : { dias, assinatura }; return { reconhecida: r, vigente: r }; };
// D-BX-5: festa em 20/02/2027, última parcela em 23/01. Com 30 dias o prazo é 21/01 e a tela avisa; com 7 (13/02), não.
for (const [caso, extra, avisa] of [
  ['30 dias', { prazoQuitacao: regra(30) }, true], ['7 dias', { prazoQuitacao: regra(7) }, false],
  ['prazo já passado na assinatura', { prazoQuitacao: regra(30, '2027-01-22') }, 'INFORMA'],
  ['festa antecipada numa versão sem impacto financeiro', { prazoQuitacao: regra(7), vigente: { numero: 2, id: 'v2', snapshot: { evento: { data: '2027-01-25' }, comercial: { valorFinalContrato: 6315 } } } }, 'ANTECIPADA'],
  ['festa adiada numa versão sem impacto financeiro', { prazoQuitacao: regra(30), vigente: { numero: 2, id: 'v2', snapshot: { evento: { data: '2027-03-20' }, comercial: { valorFinalContrato: 6315 } } } }, false],
  ['contrato antigo', { prazoQuitacao: regra(null) }, false], ['Pix à vista', { forma: 'PIX_AVISTA', prazoQuitacao: regra(null) }, false],
  ['cobrança encerrada', { prazoQuitacao: regra(30), cobranca: { encerrada: true, saldoACobrar: '0', acertoAdministrativoPendente: false } }, false],
] as const) test(`D-BX-5: aviso de parcela depois do prazo no Financeiro do contrato: ${caso}`, async () => {
  const base = { numero: 1, id: 'v1', snapshot: { evento: { data: '2027-02-20' }, comercial: { valorFinalContrato: 6315 } } };
  const painel = { valorVigente: '631500', motivos: [], posicao: { obrigacao: '631500', recebido: '311500', estornado: '0', devolvido: '0', liquido: '311500', saldo: '320000', credito: '0', reservado: '0', disponivel: '0' },
    cobranca: { encerrada: false, saldoACobrar: '320000', acertoAdministrativoPendente: false }, futuro: [THEO.entrada, THEO.dez, THEO.jan], pagamento: { id: 'p', status: 'PARCIAL', valor_total_contratado: '6315.00' }, contrato: { id: ID, status: 'ASSINADO' },
    original: base, vigente: base, reconhecida: base, posicaoHash: 'a'.repeat(64), parcelas: [], planos: [], recebimentos: [], estornos: [], devolucoes: [], reservas: [], ajustes: [], versoes: [], tratamentos: [], pendencias: [], origens: [], provas: [], timeline: [], excecoesHistoricas: [], itens: [], cronograma: null, forma: 'PIX_PARCELADO' };
  const tela = carregarComponente('components/admin/FinanceiroContrato.tsx', {
    '@/lib/pagamentos/services/prazo-quitacao': prazoQuitacao,
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch: async () => Response.json({ ok: true, data: { painel: { ...painel, ...extra }, papel: 'REPRESENTANTE_AUTORIZADO' } }) },
    './financeiro.module.css': cssFalso,
    './financeiro-apresentacao': { propostaDeParcelas: () => [], origemApresentacao: String, dataApresentacao: String, textoHistorico: String },
    '@/lib/pagamentos/services/projecao-tratamento': { projetarTratamento: () => ({ delta: '0', saldo: '0', credito: '0' }), serializarEscolhaCredito: String },
  });
  const render = () => tela.render('default', { contratoId: ID });
  render(); tela.efeitos(); for (let i = 0; i < 6; i++) await tique();
  const avisos = elementos(render()).filter(e => e.props?.['data-aviso-prazo'] !== undefined).map(e => texto(e));
  assert.equal(avisos.length, avisa ? 1 : 0);
  if (avisa === 'INFORMA') { assert.match(avisos[0], /já tinha passado na assinatura/); assert.doesNotMatch(avisos[0], /confira/); }
  else if (avisa === 'ANTECIPADA') assert.match(avisos[0], /prazo de quitação deste contrato \(18\/01\/2027\)/);
  else if (avisa) assert.match(avisos[0], /^Uma parcela vence depois do prazo de quitação deste contrato \(21\/01\/2027\)/);
});

test('D-BX-5: na reprogramação, a parcela proposta nasce no prazo de quitação; sem a regra ou com o prazo passado, no dia da festa', async t => {
  // A última linha é o intervalo entre a assinatura de uma versão nova (cartão) e o reconhecimento: vale a regra da reconhecida (Pix).
  for (const [hoje, dias, esperado, forma = 'PIX_PARCELADO'] of [['2026-12-03', 30, '2027-01-21'], ['2027-01-21', 30, '2027-01-21'], ['2027-01-22', 30, '2027-02-20'], ['2026-12-03', null, '2027-02-20'], ['2026-12-03', 30, '2027-01-21', 'CARTAO_CIELO']] as [string, number | null, string, string?][]) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${hoje}T15:00:00Z`) });
  const extra = { forma, prazoQuitacao: { ...regra(dias), ...(forma === 'CARTAO_CIELO' ? { vigente: null } : {}) } }, propostos: string[] = [];
  const base = { numero: 1, id: 'v1', snapshot: { evento: { data: '2027-02-20' }, comercial: { valorFinalContrato: 6315 } } };
  const painel = { valorVigente: '631500', motivos: [], posicao: { obrigacao: '631500', recebido: '311500', estornado: '0', devolvido: '0', liquido: '311500', saldo: '320000', credito: '0', reservado: '0', disponivel: '0' },
    cobranca: { encerrada: false, saldoACobrar: '320000', acertoAdministrativoPendente: false }, futuro: [THEO.entrada, THEO.dez, THEO.jan], pagamento: { id: 'p', status: 'PARCIAL', valor_total_contratado: '6315.00' }, contrato: { id: ID, status: 'ASSINADO' },
    original: base, vigente: base, reconhecida: base, posicaoHash: 'a'.repeat(64), parcelas: [], planos: [], recebimentos: [], estornos: [], devolucoes: [], reservas: [], ajustes: [], versoes: [], tratamentos: [], pendencias: [], origens: [], provas: [], timeline: [], excecoesHistoricas: [], itens: [], cronograma: { id: 'cr', estado: 'ATIVO' }, forma: 'PIX_PARCELADO' };
  const tela = carregarComponente('components/admin/FinanceiroContrato.tsx', {
    '@/lib/pagamentos/services/prazo-quitacao': prazoQuitacao,
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch: async () => Response.json({ ok: true, data: { painel: { ...painel, ...extra }, papel: 'REPRESENTANTE_AUTORIZADO' } }) },
    './financeiro.module.css': cssFalso,
    './financeiro-apresentacao': { propostaDeParcelas: (_s: string, _f: unknown, vencimento: string) => { propostos.push(vencimento); return { modo: 'REPROGRAMAR', parcelas: [] }; }, origemApresentacao: String, dataApresentacao: String, textoHistorico: String },
    '@/lib/pagamentos/services/projecao-tratamento': { projetarTratamento: () => ({ delta: '0', saldo: '320000', credito: '0', opcoes: ['NAO_SE_APLICA'] }), serializarEscolhaCredito: String },
  });
  const render = () => tela.render('default', { contratoId: ID });
  render(); tela.efeitos(); for (let i = 0; i < 6; i++) await tique();
  clicar(render(), 'Reprogramar cronograma');
  assert.deepEqual(propostos, [esperado], `${hoje}, ${dias}`);
  clicar(render(), 'Estornar recebimento');
  const reprogramar = elementos(render()).find(e => e.props?.type === 'checkbox' && !e.props.checked);
  (reprogramar!.props.onChange as (e: object) => void)({ target: { checked: true } });
  assert.equal(elementos(render()).find(e => e.type === 'input' && e.props.type === 'date')?.props.value, esperado, `estorno: ${hoje}, ${dias}`);
  if (dias === 30 && hoje === '2026-12-03') {
    const campo = elementos(render()).find(e => e.type === 'input' && e.props.type === 'date')!;
    const antes = elementos(render()).filter(e => e.props?.['data-aviso-prazo'] !== undefined).length;
    (campo.props.onChange as (e: object) => void)({ target: { value: '2027-02-20' } });
    assert.equal(elementos(render()).filter(e => e.props?.['data-aviso-prazo'] !== undefined).length, antes + 1, `estorno depois do prazo avisa: ${forma}`);
  }
  t.mock.timers.reset();
  }
});

test('assinatura: nova tentativa no mesmo documento repete a chave; outra versão, sem remontar a tela, envia chave nova', () => comJanela(async () => {
  const A3 = '00000000-0000-4000-8000-0000000000a3', A4 = '00000000-0000-4000-8000-0000000000a4';
  const DOC3 = '00000000-0000-4000-8000-0000000000d3', DOC4 = '00000000-0000-4000-8000-0000000000d4';
  const atual = dados(); atual.versoes[0].documento_revisado_id = DOC3 as never;
  const enviados: { acao: string; documentoId: string; chaveIdempotencia: string }[] = []; let falhar = true;
  const dialogoFalso = { confirmar: async (_t: string, _m: string, acao?: () => Promise<void>) => { await acao?.(); return true; }, perguntar: async () => '', avisar: async () => undefined };
  const m = montar({ q: `contratoId=${ID}` }, async (_u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ ok: true, data: atual });
    const corpo = JSON.parse(String(init.body)); if (corpo.acao !== 'assinar') return Response.json({ ok: true, data: {} });
    enviados.push(corpo);
    if (falhar) { falhar = false; return Response.json({ ok: false, erro: 'Falha simulada.' }, { status: 500 }); }
    // Assinada: a tela relê o painel em seguida, sem ser remontada, e passa a ver a V4 em preparação com outro documento.
    if (corpo.documentoId === DOC3) {
      Object.assign(atual.versoes[0], { estado_edicao: 'ASSINADA_KIDMAIS' });
      atual.versoes.unshift({ ...atual.versoes[0], id: A4, numero_versao: 4, estado_edicao: 'EM_ELABORACAO', status: 'ATIVA', origem_versao_id: A3, documento_revisado_id: DOC4 as never });
      atual.fluxo.versao_em_preparacao_id = A4; atual.revisoesOperacionais[0].contrato_versao_id = A4;
    }
    return Response.json({ ok: true, data: { assinaturaId: 'x' } });
  }, [], { '@/components/JanelaConfirmacao': { dialogo: dialogoFalso } });
  const assinar = async () => { const r = await m.ciclo(); await (achar(r, 'button', 'Só assinar').props.onClick as (e: unknown) => Promise<void>)({ currentTarget: null }); };
  await assinar(); await assinar();
  assert.equal(enviados.length, 2);
  assert.equal(enviados[0].documentoId, DOC3);
  assert.equal(enviados[1].chaveIdempotencia, enviados[0].chaveIdempotencia, 'nova tentativa repete a chave');
  await assinar();
  assert.equal(enviados.length, 3);
  assert.equal(enviados[2].documentoId, DOC4);
  assert.notEqual(enviados[2].chaveIdempotencia, enviados[0].chaveIdempotencia, 'outra versão recebe chave nova');
}));

// F1a: contratação sem versão para assinar (V1 substituída e V2 descartada antes da primeira formalização).
const B1 = '00000000-0000-4000-8000-0000000000b1', B2 = '00000000-0000-4000-8000-0000000000b2';
const semVersao = () => ({
  ...dados(), contrato: { id: ID, status: 'AGUARDANDO_ASSINATURA' }, fluxo: { versao_vigente_id: null, versao_em_preparacao_id: null }, revisoesOperacionais: [],
  versoes: [
    { id: B2, numero_versao: 2, estado_edicao: 'CANCELADA', status: 'CANCELADA', revisao: 1, origem_versao_id: B1, documento_revisado_id: null, criado_em: '2026-11-10T10:00:00Z', snapshot: snapshot('Premium', 80), motivo_nova_versao: 'Ajuste' },
    { id: B1, numero_versao: 1, estado_edicao: 'CONCLUIDA', status: 'SUBSTITUIDA', revisao: 1, origem_versao_id: null, documento_revisado_id: null, criado_em: '2026-11-04T10:00:00Z', snapshot: snapshot('Standard', 50) },
  ],
});
function dialogoGravado(respostas: string[]) {
  const visto = { confirmacoes: [] as string[], avisos: [] as string[], perguntas: [] as string[], titulos: [] as string[] };
  return { visto, dialogo: {
    confirmar: async (t: string, m: string, acao?: () => Promise<void>) => { visto.titulos.push(t); visto.confirmacoes.push(m); await acao?.(); return true; },
    perguntar: async (_t: string, m: string) => { visto.perguntas.push(m); return respostas.shift() ?? null; },
    avisar: async (m: string) => { visto.avisos.push(m); },
  } };
}
const clicarAsync = async (arvore: unknown, rotulo: string) => (achar(arvore, 'button', rotulo).props.onClick as (e: unknown) => Promise<void>)({ currentTarget: null });

test('F1a: sem versão para assinar — selo, data proposta e "Criar nova versão" pelo contrato com motivo, estado visto e a mesma chave na nova tentativa', () => comJanela(async () => {
  const pedidos: { url: string; corpo: Record<string, unknown> }[] = []; let falhar = true;
  const d = dialogoGravado(['Cliente voltou', 'Cliente voltou']);
  const m = montar({ q: `contratoId=${ID}` }, async (u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ ok: true, data: semVersao() });
    pedidos.push({ url: u, corpo: JSON.parse(String(init.body)) });
    if (falhar) { falhar = false; return Response.json({ ok: false, erro: 'Falha simulada.' }, { status: 500 }); }
    return Response.json({ ok: true, data: { versaoId: 'nova', destinoDisponivel: false } });
  }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
  const r = await m.ciclo();
  assert.ok(elementos(r).some(e => e.type === 'span' && texto(e) === 'Sem versão para assinar'), 'selo no topo');
  const faixa = achar(r, 'section', 'Sem versão para assinar');
  assert.match(texto(faixa), /Data proposta — a festa só entra na agenda depois das duas assinaturas./); assert.match(texto(faixa), /Próximo passo: Criar nova versão com estes dados/);
  assert.doesNotMatch(texto(r), /Conferir|sem versão ativa ou assinada/);
  assert.equal(achar(faixa, 'button', 'Criar nova versão com estes dados').props.className, 'primario');
  await clicarAsync(await m.ciclo(), 'Criar nova versão com estes dados');
  await clicarAsync(await m.ciclo(), 'Criar nova versão com estes dados');
  assert.equal(pedidos.length, 2);
  for (const p of pedidos) {
    assert.equal(p.url, `/api/admin/contratos/${ID}/acoes`);
    assert.deepEqual({ ...p.corpo, chaveCriacao: typeof p.corpo.chaveCriacao }, { acao: 'retomar_contratacao', motivo: 'Cliente voltou', chaveCriacao: 'string', esperado: { ultimaVersaoId: B2, semVersaoUtilizavel: true } });
  }
  assert.equal(pedidos[1].corpo.chaveCriacao, pedidos[0].corpo.chaveCriacao, 'nova tentativa repete a chave');
  assert.deepEqual(d.visto.confirmacoes, [contratoTela.CONFIRMAR_RETOMADA, contratoTela.CONFIRMAR_RETOMADA]);
  assert.deepEqual(d.visto.avisos, [contratoTela.AVISO_DESTINO_INDISPONIVEL], 'aviso só quando o destino não está disponível');
}));

test('F1a: destino disponível não mostra aviso; "Cancelar contratação" sem versão alvo vai pelo contrato com o estado visto', () => comJanela(async () => {
  const pedidos: { url: string; corpo: Record<string, unknown> }[] = [], navegacoes: string[] = [];
  const d = dialogoGravado(['Cliente voltou', '1', 'Desistiu da data']);
  const m = montar({ q: `contratoId=${ID}` }, async (u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ ok: true, data: semVersao() });
    pedidos.push({ url: u, corpo: JSON.parse(String(init.body)) });
    return Response.json({ ok: true, data: { versaoId: 'nova', destinoDisponivel: true } });
  }, navegacoes, { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
  await clicarAsync(await m.ciclo(), 'Criar nova versão com estes dados');
  assert.deepEqual(d.visto.avisos, []);
  clicar(await m.ciclo(), 'Mais');
  await clicarAsync(await m.ciclo(), 'Cancelar contratação');
  assert.equal(pedidos.length, 2);
  assert.equal(pedidos[1].url, `/api/admin/contratos/${ID}/acoes`);
  assert.equal(pedidos[1].corpo.acao, 'cancelar_contratacao');
  assert.deepEqual(pedidos[1].corpo.esperado, { ultimaVersaoId: B2, semVersaoUtilizavel: true });
  assert.equal((pedidos[1].corpo.perda as { observacao: string }).observacao, 'Desistiu da data');
  assert.match(d.visto.confirmacoes.at(-1)!, /Cancelar a contratação de Cliente de teste\?/);
  assert.equal(navegacoes.length, 1, 'volta à lista depois de cancelar');
}));

test('F1a: descartar a V2+ envia a edição e o ponteiro vistos; a V1 nativa não oferece descarte', (t) => comJanela(async () => {
  ligarRelogios(t);
  const A3 = '00000000-0000-4000-8000-0000000000a3';
  const pedidos: { url: string; corpo: Record<string, unknown> }[] = [];
  const d = dialogoGravado(['Mudou de ideia']);
  const m = montar({ q: `contratoId=${ID}` }, async (u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ ok: true, data: dados() });
    pedidos.push({ url: u, corpo: JSON.parse(String(init.body)) }); return Response.json({ ok: true, data: {} });
  }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
  await clicarAsync(await m.ciclo(), 'Descartar alteração'); await m.ciclo();
  // F1b: o pedido só sai no fim da espera de 10 s.
  assert.equal(pedidos.length, 0);
  t.mock.timers.tick(contratoTela.ESPERA_DESCARTE_MS); await m.ciclo();
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0].url, `/api/admin/contratos/versoes/${A3}`);
  assert.deepEqual(pedidos[0].corpo, { acao: 'cancelar_revisao', revisao: 1, motivo: 'Mudou de ideia', esperadoEdicao: { versaoId: A3, revisao: 1, estado: 'EM_ELABORACAO', versaoEmPreparacaoId: A3 } });
  // V1 nativa em preparação (sem origem, sem revisão operacional): só editar ou cancelar a contratação.
  const nativa = { ...dados(), contrato: { id: ID, status: 'AGUARDANDO_ASSINATURA' }, fluxo: { versao_vigente_id: null, versao_em_preparacao_id: B1 }, revisoesOperacionais: [],
    versoes: [{ id: B1, numero_versao: 1, estado_edicao: 'EM_ELABORACAO', status: 'ATIVA', revisao: 1, origem_versao_id: null, documento_revisado_id: null, criado_em: '2026-11-04T10:00:00Z', snapshot: snapshot('Standard', 50) }] };
  const r = await montar({ q: `contratoId=${ID}` }, async () => Response.json({ ok: true, data: nativa })).ciclo();
  assert.equal(elementos(r).some(e => e.type === 'button' && /Cancelar revisão|Descartar alteração|Descartar versão/.test(texto(e))), false);
  assert.ok(elementos(r).some(e => e.type === 'button' && texto(e) === 'Editar dados desta revisão'));
}));

test('P2-b: contrato antigo sem fluxo no mesmo estado — sem "Criar nova versão" nem "Cancelar contratação"; orientação própria de conferir', () => comJanela(async () => {
  const legado = { ...semVersao(), fluxo: null };
  const m = montar({ q: `contratoId=${ID}` }, async () => Response.json({ ok: true, data: legado }));
  const r = await m.ciclo();
  assert.equal(elementos(r).some(e => e.type === 'button' && /Criar nova versão com estes dados/.test(texto(e))), false);
  assert.ok(texto(r).includes(versaoReferencia.ORIENTACAO_SEM_FLUXO));
  assert.equal(elementos(r).some(e => e.type === 'span' && texto(e) === 'Sem versão para assinar'), false);
  if (elementos(r).some(e => e.type === 'button' && texto(e) === 'Mais')) clicar(r, 'Mais');
  assert.equal(elementos(await m.ciclo()).some(e => e.type === 'button' && texto(e) === 'Cancelar contratação'), false, 'sem alvo nem fluxo: nada a cancelar por aqui');
}));

test('P3: recusa com código de estado mudado recarrega a tela; outro erro não recarrega', () => comJanela(async () => {
  for (const [codigo, recarrega] of [['CONTRATACAO_MUDOU', true], ['MUDOU_DESDE_A_TELA', true], ['BASE_DO_FECHAMENTO_MUDOU', true], ['CONTRATACAO_SEM_FLUXO', true], ['DADOS_CONTRATUAIS_INCONSISTENTES', false]] as const) {
    let leituras = 0;
    const d = dialogoGravado(['Cliente voltou']);
    const m = montar({ q: `contratoId=${ID}` }, async (_u: string, init?: RequestInit) => {
      if (init?.method !== 'POST') { leituras++; return Response.json({ ok: true, data: semVersao() }); }
      return Response.json({ ok: false, erro: 'Recusa simulada.', codigo }, { status: 409 });
    }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
    await clicarAsync(await m.ciclo(), 'Criar nova versão com estes dados');
    const antes = leituras; await m.ciclo();
    assert.equal(leituras > 1, recarrega, `${codigo}: ${antes} leituras`);
  }
}));

// Rodada r4 (Astra r3): sem conferência da base; o servidor recusa a retomada com a base mudada.
const botoes = (r: unknown) => elementos(r).filter(e => e.type === 'button').map(texto);
const alerta = (r: unknown) => elementos(r).filter(e => e.type === 'p' && (e.props as Record<string, unknown>).role === 'alert').map(texto).join(' ');
const MSG_BASE = 'O fechamento mudou depois que a versão foi descartada. Não dá para retomar com os dados antigos. Cancele esta contratação e faça um novo fechamento para este cliente.';
const doOutro = () => ({ ...dados(), contrato: { id: OUTRO, status: 'ASSINADO' } });
const esperarTiques = async (n = 8) => { for (let i = 0; i < n; i++) await tique(); };

test('r4: retomar com a base mudada (409 BASE_DO_FECHAMENTO_MUDOU) recarrega a tela, mostra a orientação e o cancelamento continua no Mais', () => comJanela(async () => {
  let leituras = 0;
  const d = dialogoGravado(['Cliente voltou']);
  const m = montar({ q: `contratoId=${ID}` }, async (_u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') { leituras++; return Response.json({ ok: true, data: semVersao() }); }
    return Response.json({ ok: false, erro: MSG_BASE, codigo: 'BASE_DO_FECHAMENTO_MUDOU' }, { status: 409 });
  }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
  await clicarAsync(await m.ciclo(), versaoReferencia.PASSO_RETOMAR);
  const r = await m.ciclo();
  assert.equal(leituras, 2, 'relida depois da recusa');
  assert.equal(alerta(r), MSG_BASE, 'a recarga não apaga a orientação');
  assert.deepEqual(d.visto.avisos, []);
  clicar(r, 'Mais');
  assert.ok(botoes(await m.ciclo()).includes('Cancelar contratação'));
}));

test('P3-D r3: o título diz o estado real da última versão e, com retomada, de qual versão a nova é copiada', () => comJanela(async () => {
  const titulo = async (painel: unknown) => {
    const r = await montar({ q: `contratoId=${ID}` }, async () => Response.json({ ok: true, data: painel })).ciclo();
    return texto(elementos(achar(r, 'section', 'Sem versão para assinar')).find(e => e.type === 'h2')!);
  };
  assert.equal(await titulo(semVersao()), 'Sem versão para assinar · V2 descartada · a nova versão copia a V2');
  const substituidas = { ...semVersao(), versoes: semVersao().versoes.map(v => ({ ...v, status: 'SUBSTITUIDA', estado_edicao: 'CONCLUIDA' })) };
  assert.equal(await titulo(substituidas), 'Sem versão para assinar · V2 substituída');
  // V2 substituída por cima de uma V1 descartada: o estado é o da V2 e a origem é a V1.
  const mista = { ...semVersao(), versoes: [{ ...semVersao().versoes[0], status: 'SUBSTITUIDA', estado_edicao: 'CONCLUIDA' }, { ...semVersao().versoes[1], status: 'CANCELADA', estado_edicao: 'CANCELADA' }] };
  assert.equal(await titulo(mista), 'Sem versão para assinar · V2 substituída · a nova versão copia a V1');
}));

/** Painel com recarga de A presa depois do POST; B responde na hora. */
function comRecargaPresa(inicial: string, painelA: () => unknown, respostaPost: unknown) {
  const url = { q: inicial }, navegacoes: string[] = [], posts: Record<string, unknown>[] = [];
  let soltar!: () => void; const presa = new Promise<void>(r => { soltar = r; });
  const fetchFalso = async (u: string, init?: RequestInit) => {
    if (init?.method === 'POST') { posts.push(JSON.parse(String(init.body))); return Response.json(respostaPost); }
    if (u.includes(OUTRO)) return Response.json({ ok: true, data: doOutro() });
    if (posts.length) await presa;
    return Response.json({ ok: true, data: painelA() });
  };
  return { url, navegacoes, posts, soltar: () => soltar(), fetchFalso };
}

test('P2-B r3: troca de contrato durante a recarga depois da retomada — sem tirar o versaoId da URL e sem aviso na tela do outro', () => comJanela(async () => {
  const c = comRecargaPresa(`contratoId=${ID}&versaoId=${B2}`, semVersao, { ok: true, data: { versaoId: 'nova', destinoDisponivel: false } });
  const d = dialogoGravado(['Cliente voltou']);
  const m = montar(c.url, c.fetchFalso, c.navegacoes, { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
  const operacao = clicarAsync(await m.ciclo(), versaoReferencia.PASSO_RETOMAR);
  await esperarTiques();
  assert.equal(c.posts.length, 1);
  c.url.q = `contratoId=${OUTRO}`; await m.ciclo();
  c.soltar(); await operacao; const r = await m.ciclo();
  assert.deepEqual(c.navegacoes.filter(n => n.startsWith('replace')), [], 'nenhuma navegação a partir da resposta de A');
  assert.deepEqual(d.visto.avisos, [], 'nenhum aviso de A na tela de B');
  assert.match(texto(r), /Aniversário de Helena/); assert.equal(alerta(r), '');
}));

test('P2-B r3: troca de contrato durante a recarga depois de cancelar a contratação — B continua na tela, sem voltar à lista', () => comJanela(async () => {
  const c = comRecargaPresa(`contratoId=${ID}`, semVersao, { ok: true, data: {} });
  const d = dialogoGravado(['1', 'Desistiu da data']);
  const m = montar(c.url, c.fetchFalso, c.navegacoes, { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
  clicar(await m.ciclo(), 'Mais');
  const operacao = clicarAsync(await m.ciclo(), 'Cancelar contratação');
  await esperarTiques();
  assert.equal(c.posts.length, 1); assert.equal(c.posts[0].acao, 'cancelar_contratacao');
  c.url.q = `contratoId=${OUTRO}`; await m.ciclo();
  c.soltar(); await operacao; const r = await m.ciclo();
  assert.deepEqual(c.navegacoes.filter(n => n.startsWith('replace')), [], 'não volta à lista');
  assert.match(texto(r), /Aniversário de Helena/, 'o detalhe de B não é apagado');
  assert.ok(achar(r, 'button', '← Contratos'));
}));

test('P2-B r3: plano financeiro criado — troca de contrato durante a recarga não leva B para Pagamentos', () => comJanela(async () => {
  function PlanoFalso() { return null; }
  const c = comRecargaPresa(`contratoId=${ID}`, dados, { ok: true, data: {} });
  const m = montar(c.url, c.fetchFalso, c.navegacoes, { './CriarPlanoFinanceiro': { default: PlanoFalso } });
  const r = await m.ciclo();
  const onCreated = elementos(r).find(e => e.type === PlanoFalso)!.props.onCreated as () => Promise<void>;
  c.posts.push({ acao: 'plano' }); // a próxima leitura de A fica presa (o plano foi criado pelo filho)
  const pendente = onCreated();
  await esperarTiques();
  c.url.q = `contratoId=${OUTRO}`; await m.ciclo();
  c.soltar(); await pendente; await m.ciclo();
  const janela = (globalThis as unknown as { window: { location: { hash: string } } }).window;
  assert.equal(janela.location.hash, '', 'B não muda de aba');
  // Controle: sem troca, a mesma chamada abre Pagamentos.
  const c2 = comRecargaPresa(`contratoId=${ID}`, dados, { ok: true, data: {} });
  const m2 = montar(c2.url, c2.fetchFalso, c2.navegacoes, { './CriarPlanoFinanceiro': { default: PlanoFalso } });
  const r2 = await m2.ciclo();
  await (elementos(r2).find(e => e.type === PlanoFalso)!.props.onCreated as () => Promise<void>)();
  assert.equal(janela.location.hash, 'financeiro');
}));

test('P2-C r3: troca de contrato durante a reautenticação — sem POST da assinatura de A, a senha digitada em B fica, e B não fica ocupado', () => comJanela(async () => {
  const DOC3 = '00000000-0000-4000-8000-0000000000d3';
  const comDoc = (id: string) => { const p = { ...dados(), contrato: { id, status: 'ASSINADO' } }; p.versoes[0] = { ...p.versoes[0], documento_revisado_id: DOC3 as never }; return p; };
  const url = { q: `contratoId=${ID}` }, posts: Record<string, unknown>[] = [];
  let soltar!: () => void; const presa = new Promise<void>(r => { soltar = r; });
  const senhas: string[] = [];
  const dialogoFalso = { confirmar: async (_t: string, _m: string, acao?: () => Promise<void>) => { await acao?.(); return true; }, perguntar: async () => '', avisar: async () => undefined };
  const m = montar(url, async (u: string, init?: RequestInit) => {
    if (init?.method === 'POST') { posts.push(JSON.parse(String(init.body))); return Response.json({ ok: true, data: {} }); }
    return Response.json({ ok: true, data: comDoc(u.includes(OUTRO) ? OUTRO : ID) });
  }, [], {
    '@/components/JanelaConfirmacao': { dialogo: dialogoFalso },
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch: async (u: string, init?: RequestInit) => { if (init?.method === 'POST') { posts.push(JSON.parse(String(init.body))); return Response.json({ ok: true, data: {} }); } return Response.json({ ok: true, data: comDoc(u.includes(OUTRO) ? OUTRO : ID) }); },
      reautenticarSessao: async (s: string) => { senhas.push(s); await presa; return { ok: true }; } },
  });
  const digitar = (r: unknown, valor: string) => (elementos(r).find(e => e.type === 'input' && e.props.type === 'password')!.props.onChange as (e: unknown) => void)({ target: { value: valor } });
  digitar(await m.ciclo(), 'senha-de-A');
  const operacao = clicarAsync(await m.ciclo(), 'Só assinar');
  await esperarTiques();
  assert.deepEqual(senhas, ['senha-de-A']);
  url.q = `contratoId=${OUTRO}`; let r = await m.ciclo();
  assert.equal(elementos(r).find(e => e.type === 'input' && e.props.type === 'password')!.props.value, '', 'a senha de A não segue para B');
  digitar(r, 'senha-de-B'); r = await m.ciclo();
  assert.equal(achar(r, 'button', 'Só assinar').props.disabled, false, 'a reautenticação de A não ocupa B');
  soltar(); await operacao; r = await m.ciclo();
  assert.deepEqual(posts, [], 'a assinatura de A não é enviada');
  assert.equal(elementos(r).find(e => e.type === 'input' && e.props.type === 'password')!.props.value, 'senha-de-B', 'a senha de B não é apagada');
  assert.equal(alerta(r), '');
}));

/** Assinatura de A com a reautenticação presa; GET responde na hora para A e para o OUTRO. */
function comReautenticacaoPresa() {
  const DOC3 = '00000000-0000-4000-8000-0000000000d3';
  const comDoc = (id: string) => { const p = { ...dados(), contrato: { id, status: 'ASSINADO' } }; p.versoes[0] = { ...p.versoes[0], documento_revisado_id: DOC3 as never }; return p; };
  const url = { q: `contratoId=${ID}` }, posts: Record<string, unknown>[] = [], senhas: string[] = [];
  let soltar!: () => void; const presa = new Promise<void>(r => { soltar = r; });
  const dialogoFalso = { confirmar: async (_t: string, _m: string, acao?: () => Promise<void>) => { await acao?.(); return true; }, perguntar: async () => '', avisar: async () => undefined };
  const adminFetch = async (u: string, init?: RequestInit) => {
    if (init?.method === 'POST') { posts.push(JSON.parse(String(init.body))); return Response.json({ ok: true, data: {} }); }
    return Response.json({ ok: true, data: comDoc(u.includes(OUTRO) ? OUTRO : ID) });
  };
  const m = montar(url, adminFetch, [], {
    '@/components/JanelaConfirmacao': { dialogo: dialogoFalso },
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch, reautenticarSessao: async (s: string) => { senhas.push(s); await presa; return { ok: true }; } },
  });
  const senha = (r: unknown) => elementos(r).find(e => e.type === 'input' && e.props.type === 'password')!.props;
  const digitar = (r: unknown, valor: string) => (senha(r).onChange as (e: unknown) => void)({ target: { value: valor } });
  return { m, url, posts, senhas, soltar: () => soltar(), senha, digitar };
}

test('P2 r4: A → B → A durante a reautenticação — zero POSTs de assinatura, a senha da volta fica e A só é liberado pela operação pendente', () => comJanela(async () => {
  const c = comReautenticacaoPresa();
  c.digitar(await c.m.ciclo(), 'senha-de-A');
  const operacao = clicarAsync(await c.m.ciclo(), 'Só assinar');
  await esperarTiques();
  assert.deepEqual(c.senhas, ['senha-de-A']);
  c.url.q = `contratoId=${OUTRO}`; await c.m.ciclo();
  c.url.q = `contratoId=${ID}`; let r = await c.m.ciclo();
  assert.equal(c.senha(r).value, '', 'a volta a A começa sem senha');
  c.digitar(r, 'senha-da-volta'); r = await c.m.ciclo();
  // Escolha documentada: a ocupação é do contrato. A operação da primeira visita ainda segura A até terminar.
  assert.equal(achar(r, 'button', 'Só assinar').props.disabled, true, 'A segue ocupado enquanto a operação anterior não termina');
  c.soltar(); await operacao; r = await c.m.ciclo();
  assert.deepEqual(c.posts, [], 'a assinatura da primeira visita não é enviada');
  assert.equal(c.senha(r).value, 'senha-da-volta', 'a senha da visita atual não é apagada');
  assert.equal(alerta(r), '');
  assert.equal(achar(r, 'button', 'Só assinar').props.disabled, false, 'terminada a operação anterior, A fica livre');
}));

test('P2 r4: sair da tela durante a reautenticação — zero POSTs de assinatura', () => comJanela(async () => {
  const c = comReautenticacaoPresa();
  c.digitar(await c.m.ciclo(), 'senha-de-A');
  const operacao = clicarAsync(await c.m.ciclo(), 'Só assinar');
  await esperarTiques();
  assert.deepEqual(c.senhas, ['senha-de-A']);
  c.m.tela.desmontar();
  c.soltar(); await operacao; await esperarTiques();
  assert.deepEqual(c.posts, [], 'a tela desmontada não envia a assinatura');
}));

test('P3 r4: depois do 409 da base, a faixa indica "Mais → Cancelar contratação" sem o botão que falhou; outra visita volta a oferecer', () => comJanela(async () => {
  const url = { q: `contratoId=${ID}` }, posts: unknown[] = [];
  const d = dialogoGravado(['Cliente voltou']);
  const m = montar(url, async (u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ ok: true, data: u.includes(OUTRO) ? doOutro() : semVersao() });
    posts.push(init.body);
    return Response.json({ ok: false, erro: MSG_BASE, codigo: 'BASE_DO_FECHAMENTO_MUDOU' }, { status: 409 });
  }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
  const antes = achar(await m.ciclo(), 'section', 'Sem versão para assinar');
  assert.match(texto(antes), new RegExp(`Próximo passo: ${versaoReferencia.PASSO_RETOMAR}`));
  await clicarAsync(await m.ciclo(), versaoReferencia.PASSO_RETOMAR);
  let r = await m.ciclo();
  const faixa = achar(r, 'section', 'Sem versão para assinar');
  assert.ok(texto(faixa).includes(`Próximo passo: ${contratoTela.PASSO_BASE_MUDOU}`));
  assert.doesNotMatch(texto(faixa), new RegExp(`Próximo passo: ${versaoReferencia.PASSO_RETOMAR}`));
  assert.equal(botoes(r).includes(versaoReferencia.PASSO_RETOMAR), false, 'o botão que falhou sai');
  assert.equal(texto(achar(faixa, 'p', contratoTela.ORIENTACAO_BASE_MUDOU)), contratoTela.ORIENTACAO_BASE_MUDOU);
  assert.match(contratoTela.ORIENTACAO_BASE_MUDOU, /Mais → Cancelar contratação.*novo fechamento/);
  assert.equal(alerta(r), MSG_BASE);
  clicar(r, 'Mais');
  assert.ok(botoes(await m.ciclo()).includes('Cancelar contratação'));
  // Troca de contrato zera o resultado da visita (a próxima visita só descobre a mudança no clique, como antes).
  url.q = `contratoId=${OUTRO}`; await m.ciclo();
  url.q = `contratoId=${ID}`; r = await m.ciclo();
  assert.ok(botoes(r).includes(versaoReferencia.PASSO_RETOMAR), 'nova visita volta a oferecer a retomada');
  assert.equal(posts.length, 1);
}));

test('P3 r4: 409 com recarga falhando mantém a mensagem e o código do servidor e avisa a falha da atualização à parte', () => comJanela(async () => {
  for (const codigo of contratoTela.CODIGOS_ATUALIZAR_TELA as readonly string[]) {
    let postou = false;
    const d = dialogoGravado(['Cliente voltou']);
    const m = montar({ q: `contratoId=${ID}` }, async (_u: string, init?: RequestInit) => {
      if (init?.method !== 'POST') {
        if (postou) return Response.json({ ok: false, erro: 'Falha simulada da leitura.' }, { status: 500 });
        return Response.json({ ok: true, data: semVersao() });
      }
      postou = true;
      return Response.json({ ok: false, erro: 'Mensagem do servidor.', codigo }, { status: 409 });
    }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
    await clicarAsync(await m.ciclo(), versaoReferencia.PASSO_RETOMAR);
    const r = await m.ciclo();
    assert.equal(alerta(r), `Mensagem do servidor. ${contratoTela.FALHA_ATUALIZAR_TELA}`, codigo);
    // O código chega ao handler: com a base mudada, a faixa passa a indicar o cancelamento mesmo sem a recarga.
    assert.equal(texto(r).includes(`Próximo passo: ${contratoTela.PASSO_BASE_MUDOU}`), codigo === 'BASE_DO_FECHAMENTO_MUDOU', codigo);
  }
}));

test('P2 r2: resposta atrasada depois de trocar de contrato não recarrega nem mostra erro na tela do outro', (t) => comJanela(async () => {
  // F1b: o descarte só é enviado no fim da espera; a troca acontece com o POST já no servidor.
  ligarRelogios(t);
  for (const falha of ['recusa', 'rede'] as const) {
    const url = { q: `contratoId=${ID}` }; const leituras = { [ID]: 0, [OUTRO]: 0 } as Record<string, number>;
    let soltar!: () => void; const pendente = new Promise<void>(r => { soltar = r; });
    const d = dialogoGravado(['Mudou de ideia']); let posts = 0;
    const m = montar(url, async (u: string, init?: RequestInit) => {
      if (init?.method !== 'POST') {
        const id = u.includes(OUTRO) ? OUTRO : ID; leituras[id]++;
        return Response.json({ ok: true, data: { ...dados(), contrato: { id, status: 'ASSINADO' } } });
      }
      posts++; await pendente;
      if (falha === 'rede') throw new Error('Falha de rede atrasada.');
      return Response.json({ ok: false, erro: 'Recusa atrasada.', codigo: 'MUDOU_DESDE_A_TELA' }, { status: 409 });
    }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
    await clicarAsync(await m.ciclo(), 'Descartar alteração'); await m.ciclo();
    t.mock.timers.tick(contratoTela.ESPERA_DESCARTE_MS); await esperarTiques();
    assert.equal(posts, 1, `${falha}: o POST saiu e está preso`);
    url.q = `contratoId=${OUTRO}`; await m.ciclo();
    assert.equal(leituras[OUTRO], 1);
    const antes = leituras[ID];
    soltar(); await esperarTiques(); const r = await m.ciclo();
    assert.equal(leituras[ID], antes, `${falha}: sem recarga do contrato anterior`);
    assert.doesNotMatch(alerta(r), /atrasada/, `${falha}: sem mensagem na tela do outro contrato`);
  }
}));

test('P2 r2: sem versão descartada para copiar — sem "Criar nova versão", orientação própria e cancelar pelo Mais', () => comJanela(async () => {
  const semOrigem = { ...semVersao(), versoes: semVersao().versoes.map(v => ({ ...v, status: 'SUBSTITUIDA', estado_edicao: 'CONCLUIDA' })) };
  assert.equal(versaoReferencia.origemDaRetomada(semOrigem.versoes), null);
  const m = montar({ q: `contratoId=${ID}` }, async () => Response.json({ ok: true, data: semOrigem }));
  const r = await m.ciclo();
  assert.equal(botoes(r).includes(versaoReferencia.PASSO_RETOMAR), false);
  assert.equal(texto(achar(r, 'p', versaoReferencia.ORIENTACAO_SEM_ORIGEM)), versaoReferencia.ORIENTACAO_SEM_ORIGEM);
  assert.ok(texto(r).includes(`Próximo passo: ${contratoTela.PASSO_SEM_ORIGEM}`));
  clicar(r, 'Mais');
  assert.ok(botoes(await m.ciclo()).includes('Cancelar contratação'));
}));

test('P3 r2: cancelada em outra aba — 409 CONTRATACAO_MUDOU com mensagem própria, a tela recarrega e fica sem ações', () => comJanela(async () => {
  let cancelado = false;
  const d = dialogoGravado(['Cliente voltou']);
  const m = montar({ q: `contratoId=${ID}` }, async (_u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ ok: true, data: cancelado ? { ...semVersao(), contrato: { id: ID, status: 'CANCELADO' } } : semVersao() });
    cancelado = true;
    return Response.json({ ok: false, erro: 'Esta contratação foi cancelada em outra tela.', codigo: 'CONTRATACAO_MUDOU' }, { status: 409 });
  }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
  await clicarAsync(await m.ciclo(), versaoReferencia.PASSO_RETOMAR);
  const r = await m.ciclo();
  assert.match(alerta(r), /cancelada em outra tela/);
  assert.equal(botoes(r).includes(versaoReferencia.PASSO_RETOMAR), false);
  clicar(r, 'Mais');
  const menu = await m.ciclo();
  assert.equal(botoes(menu).includes('Cancelar contratação'), false);
  assert.match(texto(menu), /Contratação cancelada\./);
}));

test('P3 r2: retomar pelo link da fila (?versaoId= da descartada) tira o versaoId da URL', () => comJanela(async () => {
  const navegacoes: string[] = [];
  const d = dialogoGravado(['Cliente voltou']);
  const m = montar({ q: `contratoId=${ID}&versaoId=${B2}` }, async (_u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ ok: true, data: semVersao() });
    return Response.json({ ok: true, data: { versaoId: 'nova', destinoDisponivel: true } });
  }, navegacoes, { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
  await clicarAsync(await m.ciclo(), versaoReferencia.PASSO_RETOMAR);
  assert.deepEqual(navegacoes.filter(n => n.startsWith('replace')), [`replace /admin/contratos?contratoId=${ID}`]);
}));

// F1b (seção 16 do plano): "Desfazer" de 10 s no descarte, diálogo novo por caso e data passada na faixa sem versão.
const A3 = '00000000-0000-4000-8000-0000000000a3';
/** V2 em preparação antes da primeira assinatura da cliente (sem vigente), no estado de edição pedido. */
const versaoEmPreparacao = (estado = 'EM_ELABORACAO') => ({
  ...dados(), contrato: { id: ID, status: 'AGUARDANDO_ASSINATURA' }, fluxo: { versao_vigente_id: null, versao_em_preparacao_id: B2 }, revisoesOperacionais: [],
  versoes: [
    { id: B2, numero_versao: 2, estado_edicao: estado, status: 'ATIVA', revisao: 2, origem_versao_id: B1, documento_revisado_id: null, criado_em: '2026-11-10T10:00:00Z', snapshot: snapshot('Premium', 80) },
    { id: B1, numero_versao: 1, estado_edicao: 'CONCLUIDA', status: 'SUBSTITUIDA', revisao: 1, origem_versao_id: null, documento_revisado_id: null, criado_em: '2026-11-04T10:00:00Z', snapshot: snapshot('Standard', 50) },
  ],
});
/** Tela com o contrato A (painel dado), o OUTRO para trocas, POSTs gravados e resposta/leitura trocáveis pelo teste. */
function cenarioDescarte(painel: () => unknown, respostas = ['Mudou de ideia']) {
  const url = { q: `contratoId=${ID}` }, posts: { url: string; corpo: Record<string, unknown> }[] = [];
  const c = {
    url, posts, leituras: 0,
    resposta: async (): Promise<Response> => Response.json({ ok: true, data: {} }),
    leitura: async (): Promise<Response> => Response.json({ ok: true, data: painel() }),
    d: dialogoGravado(respostas),
    m: null as unknown as ReturnType<typeof montar>,
  };
  c.m = montar(url, async (u: string, init?: RequestInit) => {
    if (init?.method === 'POST') { posts.push({ url: u, corpo: JSON.parse(String(init.body)) }); return c.resposta(); }
    if (u.includes(OUTRO)) return Response.json({ ok: true, data: doOutro() });
    c.leituras++; return c.leitura();
  }, [], { '@/components/JanelaConfirmacao': { dialogo: c.d.dialogo } });
  return c;
}
/** Relógios falsos: intervalo e Date pelo mock; o relógio monotônico da espera (performance.now) acompanha o Date falso. */
function ligarRelogios(t: TestContext) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  t.mock.method(performance, 'now', () => Date.now());
}
/** Janela que guarda os ouvintes, para disparar `pagehide` e `visibilitychange`. */
async function comJanelaOuvida(trabalho: (disparar: (tipo: string) => void) => Promise<void>) {
  const anterior = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const ouvintes: Record<string, Set<() => void>> = {};
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '', search: '?contratoId=' + ID, pathname: '/admin/contratos' }, history: { state: null, replaceState() {} },
    addEventListener(t: string, f: () => void) { (ouvintes[t] ??= new Set()).add(f); }, removeEventListener(t: string, f: () => void) { ouvintes[t]?.delete(f); } } });
  try { await trabalho(tipo => { for (const f of [...(ouvintes[tipo] ?? [])]) f(); }); }
  finally { if (anterior) Object.defineProperty(globalThis, 'window', anterior); else Reflect.deleteProperty(globalThis, 'window'); }
}
const pendente = (r: unknown) => elementos(r).some(e => e.type === 'p' && texto(e) === contratoTela.AVISO_DESCARTE_PENDENTE);
const temBotao = (r: unknown, rotulo: string) => elementos(r).some(e => e.type === 'button' && texto(e) === rotulo);

test('F1b: confirmar não envia nada por 10 s — aviso, contagem e Desfazer na faixa, demais ações desabilitadas; no fim, um único POST com o que a tela viu no clique', (t) => comJanela(async () => {
  ligarRelogios(t);
  const c = cenarioDescarte(dados);
  let soltar!: () => void; const presa = new Promise<void>(r => { soltar = r; });
  c.resposta = async () => { await presa; return Response.json({ ok: true, data: {} }); };
  await clicarAsync(await c.m.ciclo(), 'Descartar alteração');
  let r = await c.m.ciclo();
  assert.equal(c.posts.length, 0, 'nada enviado ao confirmar');
  const faixa = achar(r, 'section', 'Alteração em andamento');
  assert.equal(achar(faixa, 'p', contratoTela.AVISO_DESCARTE_PENDENTE).props.role, 'status');
  const contagem = achar(faixa, 'p', /^Falta/);
  assert.equal(texto(contagem), 'Faltam 10 segundos'); assert.equal(contagem.props.role, undefined, 'contagem fora da região anunciada');
  assert.equal(achar(faixa, 'button', 'Desfazer').props.disabled, undefined, 'Desfazer não depende da ocupação');
  for (const rotulo of ['Gerar PDF', 'Editar dados desta revisão', 'Revalidar destino', 'Recusar condição comercial', 'Descartar alteração']) assert.equal(achar(r, 'button', rotulo).props.disabled, true, rotulo);
  t.mock.timers.tick(9_000); r = await c.m.ciclo();
  assert.equal(c.posts.length, 0, 'nada antes dos 10 s');
  assert.equal(texto(achar(r, 'p', /^Falta/)), 'Falta 1 segundo');
  t.mock.timers.tick(1_000); r = await c.m.ciclo();
  assert.equal(c.posts.length, 1);
  assert.deepEqual(c.posts[0], { url: `/api/admin/contratos/versoes/${A3}`, corpo: { acao: 'cancelar_revisao', revisao: 1, motivo: 'Mudou de ideia', esperadoEdicao: { versaoId: A3, revisao: 1, estado: 'EM_ELABORACAO', versaoEmPreparacaoId: A3 } } });
  assert.equal(achar(r, 'p', contratoTela.AVISO_CONFIRMANDO_DESCARTE).props.role, 'status');
  assert.equal(temBotao(r, 'Desfazer'), false, 'sem Desfazer depois do envio'); assert.equal(pendente(r), false);
  assert.equal(achar(r, 'button', 'Gerar PDF').props.disabled, true, 'contrato ocupado até a resposta');
  t.mock.timers.tick(60_000); soltar(); await c.m.ciclo(); r = await c.m.ciclo();
  assert.equal(c.posts.length, 1, 'um único pedido');
  assert.equal(c.leituras, 2, 'a tela relê o contrato depois do 200');
  assert.equal(elementos(r).some(e => texto(e) === contratoTela.AVISO_CONFIRMANDO_DESCARTE), false);
  assert.equal(achar(r, 'button', 'Gerar PDF').props.disabled, false, 'livre depois da resposta');
  assert.equal(alerta(r), '');
}));

test('F1b: Desfazer — zero pedidos, aviso "Descarte desfeito" e os botões voltam', (t) => comJanela(async () => {
  ligarRelogios(t);
  const c = cenarioDescarte(dados);
  await clicarAsync(await c.m.ciclo(), 'Descartar alteração');
  let r = await c.m.ciclo();
  t.mock.timers.tick(4_000); r = await c.m.ciclo();
  assert.equal(texto(achar(r, 'p', /^Falta/)), 'Faltam 6 segundos');
  clicar(r, 'Desfazer'); r = await c.m.ciclo();
  t.mock.timers.tick(60_000); r = await c.m.ciclo();
  assert.equal(c.posts.length, 0);
  assert.equal(pendente(r), false); assert.equal(temBotao(r, 'Desfazer'), false);
  assert.equal(achar(r, 'p', contratoTela.AVISO_DESCARTE_DESFEITO).props.role, 'status');
  for (const rotulo of ['Gerar PDF', 'Editar dados desta revisão', 'Descartar alteração']) assert.equal(achar(r, 'button', rotulo).props.disabled, false, rotulo);
  assert.equal(c.leituras, 1, 'nada relido');
}));

test('F1b: sair durante a espera cancela sem pedido — troca de contrato, A → B → A, lista, desmontagem e pagehide; trocar de aba do navegador não cancela', (t) => comJanelaOuvida(async (disparar) => {
  ligarRelogios(t);
  // P3 do Astra r3: o visibilitychange real tem o document como alvo; documento falso com visibilityState 'hidden'.
  const anterior = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const noDocumento: Record<string, Set<() => void>> = {};
  const documento = { visibilityState: 'visible', addEventListener(tipo: string, f: () => void) { (noDocumento[tipo] ??= new Set()).add(f); }, removeEventListener(tipo: string, f: () => void) { noDocumento[tipo]?.delete(f); } };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: documento });
  try {
  for (const saida of ['troca', 'ida e volta', 'lista', 'desmontagem', 'pagehide', 'aba do navegador'] as const) {
    const c = cenarioDescarte(dados);
    await clicarAsync(await c.m.ciclo(), 'Descartar alteração');
    assert.ok(pendente(await c.m.ciclo()), saida);
    if (saida === 'troca' || saida === 'ida e volta') { c.url.q = `contratoId=${OUTRO}`; await c.m.ciclo(); }
    if (saida === 'ida e volta') { c.url.q = `contratoId=${ID}`; await c.m.ciclo(); }
    if (saida === 'lista') { c.url.q = ''; await c.m.ciclo(); }
    if (saida === 'desmontagem') c.m.tela.desmontar();
    if (saida === 'pagehide') disparar('pagehide');
    if (saida === 'aba do navegador') { documento.visibilityState = 'hidden'; for (const f of [...(noDocumento.visibilitychange ?? [])]) f(); disparar('visibilitychange'); }
    // Na hora, antes de o relógio andar: A volta livre e sem aviso (o cancelamento não espera o fim dos 10 s).
    if (saida === 'ida e volta' || saida === 'pagehide') {
      const agora = await c.m.ciclo();
      assert.equal(pendente(agora), false, `${saida}: sem aviso na hora`);
      assert.equal(achar(agora, 'button', 'Descartar alteração').props.disabled, false, `${saida}: A livre na hora`);
    }
    t.mock.timers.tick(60_000);
    if (saida === 'desmontagem') { await esperarTiques(); assert.equal(c.posts.length, 0, saida); continue; }
    const r = await c.m.ciclo();
    if (saida === 'aba do navegador') { assert.equal(c.posts.length, 1, 'trocar de aba não cancela: a contagem segue e sai um único POST'); continue; }
    assert.equal(c.posts.length, 0, saida);
    assert.equal(pendente(r), false, saida); assert.equal(temBotao(r, 'Desfazer'), false, saida);
    if (saida === 'ida e volta' || saida === 'pagehide') assert.equal(achar(r, 'button', 'Descartar alteração').props.disabled, false, `${saida}: A volta livre`);
    if (saida === 'troca') assert.equal(achar(r, 'button', 'Descartar alteração').props.disabled, false, 'B livre');
  }
  } finally { if (anterior) Object.defineProperty(globalThis, 'document', anterior); else Reflect.deleteProperty(globalThis, 'document'); }
}));

test('F1b (P1 do Astra r1): sair aos 9 s com a navegação ainda pendente — "← Contratos", clique simples em link da página (captura) e Voltar/Avançar cancelam sem POST; nova aba, download, Ctrl+clique, atalho #, /api/ e clique fora de link não cancelam', (t) => comJanelaOuvida(async (disparar) => {
  ligarRelogios(t);
  // Documento falso: guarda os ouvintes de clique em captura (o menu do painel fica fora do componente).
  const anterior = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const cliques = new Set<(e: unknown) => void>();
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    addEventListener(tipo: string, f: (e: unknown) => void, captura?: boolean) { if (tipo === 'click' && captura === true) cliques.add(f); },
    removeEventListener(tipo: string, f: (e: unknown) => void, captura?: boolean) { if (tipo === 'click' && captura === true) cliques.delete(f); },
  } });
  const alvo = (atributos: Record<string, string> | null, tecla: Record<string, boolean> = {}) => ({ button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...tecla,
    target: { closest: (s: string) => s === 'a[href]' && atributos ? { getAttribute: (n: string) => atributos[n] ?? null, hasAttribute: (n: string) => n in atributos } : null } });
  const clicarNaPagina = (evento: unknown) => { for (const f of [...cliques]) f(evento); };
  try {
    const saidas: [string, (r: unknown) => void, boolean][] = [
      ['← Contratos', r => clicar(r, '← Contratos'), true],
      ['link comum (menu do painel)', () => clicarNaPagina(alvo({ href: '/admin/festas' })), true],
      ['Voltar/Avançar', () => disparar('popstate'), true],
      ['link em nova aba', () => clicarNaPagina(alvo({ href: '/contrato/x', target: '_blank' })), false],
      ['download', () => clicarNaPagina(alvo({ href: '/api/x?baixar=1', download: '' })), false],
      ['clique fora de link', () => clicarNaPagina(alvo(null)), false],
      ['Ctrl+clique em "Importar contrato antigo"', () => clicarNaPagina(alvo({ href: '/admin/contratos/importar' }, { ctrlKey: true })), false],
      ['atalho "Assinado em papel" (#historico)', () => clicarNaPagina(alvo({ href: '#historico' })), false],
      ['Baixar PDF (/api/...)', () => clicarNaPagina(alvo({ href: '/api/admin/contratos/versoes/x/pdf' })), false],
    ];
    for (const [nome, sair, cancela] of saidas) {
      const url = { q: `contratoId=${ID}` }, posts: unknown[] = [], d = dialogoGravado(['Mudou de ideia']);
      const m = montar(url, async (_u: string, init?: RequestInit) => { if (init?.method === 'POST') posts.push(init.body); return Response.json({ ok: true, data: dados() }); }, [],
        { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
      await clicarAsync(await m.ciclo(), 'Descartar alteração'); await m.ciclo();
      t.mock.timers.tick(9_000);
      // Só o gesto: a URL não muda e nenhum efeito da troca roda (a navegação segue pendente).
      sair(m.render());
      t.mock.timers.tick(60_000); await esperarTiques();
      assert.equal(posts.length, cancela ? 0 : 1, `${nome}: ${cancela ? 'nenhum POST com a navegação pendente' : 'continua na tela, o descarte sai'}`);
      if (cancela) assert.equal(pendente(m.render()), false, nome);
      m.tela.desmontar();
    }
    assert.equal(cliques.size, 0, 'o ouvinte de clique sai na desmontagem');
  } finally { if (anterior) Object.defineProperty(globalThis, 'document', anterior); else Reflect.deleteProperty(globalThis, 'document'); }
}));

test('F1b (P2 do Astra r1): com festa vinculada, o cancelamento pelo "Mais" fica bloqueado durante a espera e volta depois de Desfazer', (t) => comJanela(async () => {
  ligarRelogios(t);
  const c = cenarioDescarte(() => ({ ...dados(), festaId: 'festa' }));
  const cancelarFesta = (r: unknown) => elementos(r).find(e => e.props?.festaId === 'festa')!;
  let r = await c.m.ciclo();
  clicar(r, 'Mais'); r = await c.m.ciclo();
  assert.equal(cancelarFesta(r).props.bloqueado, false, 'livre antes');
  await clicarAsync(r, 'Descartar alteração'); r = await c.m.ciclo();
  assert.equal(cancelarFesta(r).props.bloqueado, true, 'bloqueado durante a espera');
  clicar(r, 'Desfazer'); r = await c.m.ciclo();
  assert.equal(cancelarFesta(r).props.bloqueado, false, 'livre depois de Desfazer');
  assert.equal(c.posts.length, 0);
}));

test('F1b (P2 do Astra r1): A → B → A com o POST em trânsito — a volta leu A antes da gravação; ao chegar o 200, a tela relê e só então libera', (t) => comJanela(async () => {
  ligarRelogios(t);
  const c = cenarioDescarte(dados);
  let soltarPost!: () => void; const post = new Promise<void>(r => { soltarPost = r; });
  c.resposta = async () => { await post; return Response.json({ ok: true, data: {} }); };
  await clicarAsync(await c.m.ciclo(), 'Descartar alteração'); await c.m.ciclo();
  t.mock.timers.tick(contratoTela.ESPERA_DESCARTE_MS); await c.m.ciclo();
  assert.equal(c.posts.length, 1);
  c.url.q = `contratoId=${OUTRO}`; await c.m.ciclo();
  c.url.q = `contratoId=${ID}`; let r = await c.m.ciclo();
  assert.equal(c.leituras, 2, 'a volta leu A (ainda com a V3)');
  assert.equal(achar(r, 'button', 'Descartar alteração').props.disabled, true, 'A ocupado na volta');
  // Depois da gravação, o servidor devolve A sem a V3; a releitura fica presa até o teste soltar.
  let soltarLeitura!: () => void; const leitura = new Promise<void>(res => { soltarLeitura = res; });
  const semV3 = () => ({ ...dados(), fluxo: { versao_vigente_id: '00000000-0000-4000-8000-0000000000a1', versao_em_preparacao_id: null }, revisoesOperacionais: [],
    versoes: dados().versoes.map(x => x.id === A3 ? { ...x, status: 'CANCELADA', estado_edicao: 'CANCELADA' } : x) });
  c.leitura = async () => { await leitura; return Response.json({ ok: true, data: semV3() }); };
  soltarPost(); r = await c.m.ciclo();
  assert.equal(c.leituras, 3, 'o 200 dispara a releitura de A');
  assert.equal(achar(r, 'button', 'Descartar alteração').props.disabled, true, 'segue ocupado até a releitura');
  soltarLeitura(); r = await c.m.ciclo();
  assert.equal(temBotao(r, 'Descartar alteração'), false, 'a versão descartada sai da tela');
  assert.equal(alerta(r), '');
  assert.equal(c.posts.length, 1);
}));

test('F1b (P2 do Astra r4): em A, o POST do descarte dá 200 e a releitura falha (500) — a tela fica sem dados, com o aviso de recarregar e sem ações da versão', (t) => comJanela(async () => {
  ligarRelogios(t);
  const c = cenarioDescarte(dados);
  c.resposta = async () => { c.leitura = async () => Response.json({ ok: false, erro: 'Falha temporária.' }, { status: 500 }); return Response.json({ ok: true, data: {} }); };
  await clicarAsync(await c.m.ciclo(), 'Descartar alteração'); await c.m.ciclo();
  t.mock.timers.tick(contratoTela.ESPERA_DESCARTE_MS); await c.m.ciclo(); const r = await c.m.ciclo();
  assert.equal(c.leituras, 2, 'o 200 disparou a releitura de A');
  assert.equal(alerta(r), contratoTela.DESCARTE_SEM_ATUALIZAR);
  for (const rotulo of ['Descartar alteração', 'Desfazer', 'Gerar PDF', 'Editar dados desta revisão']) assert.equal(temBotao(r, rotulo), false, rotulo);
  assert.equal(c.posts.length, 1, 'um único POST');
}));

test('F1b (P2 do Astra r3): A → B → A, o POST dá 200 e a releitura da volta falha — a tela fica sem dados, com o aviso de recarregar e sem ações da versão', (t) => comJanela(async () => {
  ligarRelogios(t);
  const c = cenarioDescarte(dados);
  let soltarPost!: () => void; const post = new Promise<void>(r => { soltarPost = r; });
  c.resposta = async () => { await post; return Response.json({ ok: true, data: {} }); };
  await clicarAsync(await c.m.ciclo(), 'Descartar alteração'); await c.m.ciclo();
  t.mock.timers.tick(contratoTela.ESPERA_DESCARTE_MS); await c.m.ciclo();
  assert.equal(c.posts.length, 1);
  c.url.q = `contratoId=${OUTRO}`; await c.m.ciclo();
  c.url.q = `contratoId=${ID}`; let r = await c.m.ciclo();
  assert.equal(temBotao(r, 'Descartar alteração'), true, 'a volta leu A (ainda com a V3)');
  c.leitura = async () => Response.json({ ok: false, erro: 'Falha temporária.' }, { status: 500 });
  soltarPost(); await c.m.ciclo(); r = await c.m.ciclo();
  assert.equal(c.leituras, 3, 'o 200 disparou a releitura de A');
  assert.equal(alerta(r), contratoTela.DESCARTE_SEM_ATUALIZAR);
  for (const rotulo of ['Descartar alteração', 'Desfazer', 'Gerar PDF', 'Editar dados desta revisão', 'Recusar condição comercial']) assert.equal(temBotao(r, rotulo), false, rotulo);
  assert.equal(c.posts.length, 1);
}));

test('F1b (P2 do Astra r1 e r3): a espera segue o relógio monotônico — o relógio do sistema adiantado não encurta os 10 s; com a aba suspensa, o primeiro callback depois de 10 s envia uma única vez', (t) => comJanela(async () => {
  t.mock.timers.enable({ apis: ['Date'] });
  const mono = { agora: 0 }; t.mock.method(performance, 'now', () => mono.agora);
  const original = globalThis.setInterval, relogio: { chamar?: () => void } = {};
  const chamar = () => relogio.chamar!();
  globalThis.setInterval = ((f: () => void) => { relogio.chamar = f; return 0 as unknown as ReturnType<typeof setInterval>; }) as unknown as typeof setInterval;
  try {
    const c = cenarioDescarte(dados);
    await clicarAsync(await c.m.ciclo(), 'Descartar alteração'); await c.m.ciclo();
    assert.ok(relogio.chamar, 'relógio armado');
    // Relógio do sistema adiantado um minuto, 1 s depois da confirmação: nada sai.
    t.mock.timers.setTime(Date.now() + 60_000); mono.agora += 1_000; chamar(); let r = await c.m.ciclo();
    assert.equal(c.posts.length, 0, 'relógio civil +1 min não envia antes dos 10 s');
    assert.equal(texto(achar(r, 'p', /^Falta/)), 'Faltam 9 segundos');
    mono.agora += 8_000; chamar(); r = await c.m.ciclo();
    assert.equal(c.posts.length, 0, 'aos 9 s não envia');
    assert.equal(texto(achar(r, 'p', /^Falta/)), 'Falta 1 segundo');
    // Aba suspensa: o próximo callback só chega 16 s depois.
    mono.agora += 16_000; chamar(); r = await c.m.ciclo();
    assert.equal(c.posts.length, 1, 'um callback depois do prazo envia');
    assert.equal(temBotao(r, 'Desfazer'), false);
    chamar(); await c.m.ciclo();
    assert.equal(c.posts.length, 1, 'uma única vez');
  } finally { globalThis.setInterval = original; }
}));

test('F1b: 409 relê e mostra a mensagem do servidor; falha de rede ou corpo não-JSON mostra a mensagem própria e relê, sem reenvio', (t) => comJanela(async () => {
  ligarRelogios(t);
  const casos = [
    ['409', async () => Response.json({ ok: false, erro: 'A versão mudou em outra tela.', codigo: 'MUDOU_DESDE_A_TELA' }, { status: 409 }), 'A versão mudou em outra tela.', true],
    ['rede', async () => { throw new TypeError('Failed to fetch'); }, contratoTela.FALHA_CONFIRMAR_DESCARTE, true],
    ['não-JSON', async () => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }), contratoTela.FALHA_CONFIRMAR_DESCARTE, true],
    ['rede com releitura falhando', async () => { throw new TypeError('Failed to fetch'); }, `${contratoTela.FALHA_CONFIRMAR_DESCARTE} ${contratoTela.FALHA_ATUALIZAR_TELA}`, false],
  ] as const;
  for (const [nome, resposta, mensagem, releituraOk] of casos) {
    const c = cenarioDescarte(dados);
    c.resposta = resposta;
    await clicarAsync(await c.m.ciclo(), 'Descartar alteração'); await c.m.ciclo();
    if (!releituraOk) c.leitura = async () => Response.json({ ok: false, erro: 'Falha simulada da leitura.' }, { status: 500 });
    t.mock.timers.tick(contratoTela.ESPERA_DESCARTE_MS); await c.m.ciclo();
    t.mock.timers.tick(60_000); const r = await c.m.ciclo();
    assert.equal(c.posts.length, 1, `${nome}: sem reenvio`);
    assert.equal(c.leituras, 2, `${nome}: a tela relê o contrato`);
    assert.equal(alerta(r), mensagem, nome);
    assert.equal(achar(r, 'button', 'Descartar alteração').props.disabled, false, `${nome}: contrato liberado`);
    assert.equal(elementos(r).some(e => texto(e) === contratoTela.AVISO_CONFIRMANDO_DESCARTE), false, nome);
  }
}));

test('F1b: diálogo por caso — alteração e versão (em preparação, assinada pelo buffet, liberada), botão "Descartar versão" e limite do motivo', (t) => comJanela(async () => {
  ligarRelogios(t);
  const alt = cenarioDescarte(dados);
  await clicarAsync(await alt.m.ciclo(), 'Descartar alteração'); await alt.m.ciclo();
  assert.deepEqual(alt.d.visto.perguntas, ['Por que esta alteração será descartada?']);
  assert.deepEqual(alt.d.visto.titulos, ['Descartar alteração']);
  assert.deepEqual(alt.d.visto.confirmacoes, ['Descartar a alteração (V3)? As mudanças preparadas nela se perdem. O contrato assinado (V1) continua valendo. Histórico e documentos ficam guardados.']);
  const base = 'Descartar a V2? O contrato fica sem versão para assinar. Depois, você pode criar nova versão com os mesmos dados ou cancelar a contratação. Histórico e documentos ficam guardados.';
  for (const [estado, extras] of [['EM_ELABORACAO', ''], ['ASSINADA_KIDMAIS', ' A assinatura do buffet nesta versão deixa de valer.'], ['AGUARDANDO_CLIENTE', ' A assinatura do buffet nesta versão deixa de valer. O link enviado à cliente deixa de funcionar.']] as const) {
    const c = cenarioDescarte(() => versaoEmPreparacao(estado));
    const r = await c.m.ciclo();
    assert.equal(temBotao(r, 'Cancelar revisão'), false, estado); assert.equal(temBotao(r, 'Descartar alteração'), false, estado);
    await clicarAsync(r, 'Descartar versão');
    let depois = await c.m.ciclo();
    assert.deepEqual(c.d.visto.perguntas, ['Por que esta versão será descartada?'], estado);
    assert.deepEqual(c.d.visto.titulos, ['Descartar versão'], estado);
    assert.deepEqual(c.d.visto.confirmacoes, [base + extras], estado);
    assert.ok(pendente(depois), estado);
    clicar(depois, 'Mais'); depois = await c.m.ciclo();
    assert.equal(achar(depois, 'button', 'Cancelar contratação').props.disabled, true, `${estado}: cancelar a contratação espera o descarte`);
    t.mock.timers.tick(contratoTela.ESPERA_DESCARTE_MS); await c.m.ciclo();
    assert.deepEqual(c.posts.map(p => [p.url, p.corpo.acao, p.corpo.revisao, (p.corpo.esperadoEdicao as { estado: string }).estado]), [[`/api/admin/contratos/versoes/${B2}`, 'cancelar_revisao', 2, estado]], estado);
  }
  // Motivo: menos de 3 caracteres não segue; mais de 500 avisa; nos dois casos nada fica pendente.
  for (const [motivo, avisos] of [['ab', []], ['x'.repeat(501), ['Use até 500 caracteres no motivo.']]] as const) {
    const c = cenarioDescarte(dados, [motivo]);
    await clicarAsync(await c.m.ciclo(), 'Descartar alteração');
    const r = await c.m.ciclo();
    assert.deepEqual(c.d.visto.avisos, avisos); assert.deepEqual(c.d.visto.confirmacoes, []);
    assert.equal(pendente(r), false); assert.equal(achar(r, 'button', 'Descartar alteração').props.disabled, false);
    t.mock.timers.tick(60_000); await c.m.ciclo(); assert.equal(c.posts.length, 0);
  }
}));

test('F1b: data da festa já passou — passo "Mais → Cancelar contratação", aviso e "Criar nova versão" secundário; hoje e futuro sem mudança; base recusada e "sem origem" vêm antes', () => comJanela(async () => {
  const antes = hojeFalso.valor;
  try {
    const faixa = async (painel: unknown) => achar(await montar({ q: `contratoId=${ID}` }, async () => Response.json({ ok: true, data: painel })).ciclo(), 'section', 'Sem versão para assinar');
    hojeFalso.valor = '2027-04-21';
    let f = await faixa(semVersao());
    assert.ok(texto(f).includes(`Próximo passo: ${contratoTela.PASSO_BASE_MUDOU}`));
    assert.equal(contratoTela.PASSO_BASE_MUDOU, 'Mais → Cancelar contratação');
    const aviso = achar(f, 'p', 'A data desta festa já passou (ter, 20 abr 2027). O mais comum é cancelar a contratação.');
    assert.equal(aviso.props.role, 'status');
    const botao = achar(f, 'button', versaoReferencia.PASSO_RETOMAR);
    assert.equal(botao.props['data-km-primario'], undefined); assert.equal(botao.props.className, undefined, 'secundário: sem a classe principal');
    for (const hoje of ['2027-04-20', '2027-01-01']) {
      hojeFalso.valor = hoje; f = await faixa(semVersao());
      assert.ok(texto(f).includes(`Próximo passo: ${versaoReferencia.PASSO_RETOMAR}`), hoje);
      assert.doesNotMatch(texto(f), /já passou/, hoje);
      const principal = achar(f, 'button', versaoReferencia.PASSO_RETOMAR);
      assert.equal(principal.props.className, 'primario', hoje); assert.notEqual(principal.props['data-km-primario'], undefined, hoje);
    }
    // "Sem origem" vem antes da data passada.
    hojeFalso.valor = '2027-04-21';
    const semOrigem = { ...semVersao(), versoes: semVersao().versoes.map(v => ({ ...v, status: 'SUBSTITUIDA', estado_edicao: 'CONCLUIDA' })) };
    f = await faixa(semOrigem);
    assert.ok(texto(f).includes(`Próximo passo: ${contratoTela.PASSO_SEM_ORIGEM}`));
    assert.equal(texto(achar(f, 'p', versaoReferencia.ORIENTACAO_SEM_ORIGEM)), versaoReferencia.ORIENTACAO_SEM_ORIGEM);
    assert.doesNotMatch(texto(f), /já passou/);
    // Base recusada vem antes da data passada.
    const d = dialogoGravado(['Cliente voltou']);
    const m = montar({ q: `contratoId=${ID}` }, async (_u: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return Response.json({ ok: true, data: semVersao() });
      return Response.json({ ok: false, erro: MSG_BASE, codigo: 'BASE_DO_FECHAMENTO_MUDOU' }, { status: 409 });
    }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
    await clicarAsync(await m.ciclo(), versaoReferencia.PASSO_RETOMAR);
    f = achar(await m.ciclo(), 'section', 'Sem versão para assinar');
    assert.ok(texto(f).includes(`Próximo passo: ${contratoTela.PASSO_BASE_MUDOU}`));
    assert.equal(texto(achar(f, 'p', contratoTela.ORIENTACAO_BASE_MUDOU)), contratoTela.ORIENTACAO_BASE_MUDOU);
    assert.doesNotMatch(texto(f), /já passou/);
    assert.equal(temBotao(f, versaoReferencia.PASSO_RETOMAR), false);
  } finally { hojeFalso.valor = antes; }
}));

// F3a-2: PDF automático depois de gerar o contrato (`pdf=auto`) e depois de salvar; "Gerar PDF de novo" no Mais.
const A3_PDF = '00000000-0000-4000-8000-0000000000a3';
function cenarioPdf(opcoes: { q: string; comPdf?: boolean; conferido?: boolean; falharLeituraDepoisDe?: string | ((corpo: Record<string, unknown>) => boolean); respostas?: Record<string, (corpo: Record<string, unknown>, u: string) => Response> }) {
  const posts: Array<Record<string, unknown>> = [], urls: string[] = [], navegacoes: string[] = [], url = { q: opcoes.q };
  let leituras = 0, falharProxima = false, proxima: { espera?: Promise<void>; falhar?: boolean } | null = null;
  const extras: Array<Record<string, unknown>> = [];
  let ajusteVersao: Record<string, unknown> | null = null;
  const painel = () => {
    const d = dados();
    if (ajusteVersao) { const a = ajusteVersao; d.versoes = d.versoes.map(v => v.id === A3_PDF ? { ...v, ...a } : v) as typeof d.versoes; }
    if (opcoes.conferido) d.versoes = d.versoes.map(v => v.id === A3_PDF ? { ...v, documento_revisado_id: 'doc-r1' } : v) as typeof d.versoes;
    return { ...d, documentos: [...extras, ...(opcoes.comPdf ? [{ id: 'doc-r1', contrato_versao_id: A3_PDF, categoria: 'CONTRATO', revisao: 1, criado_em: '2026-12-04T07:00:00Z' }] : [])] };
  };
  const m = montar(url, async (u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') {
      if (u.includes(OUTRO)) return Response.json({ ok: true, data: painelOutroPdf() });
      leituras++;
      if (proxima) { const p = proxima; proxima = null; if (p.espera) await p.espera; if (p.falhar) return Response.json({ ok: false, erro: 'Leitura indisponível.' }, { status: 503 }); }
      if (falharProxima) { falharProxima = false; return Response.json({ ok: false, erro: 'Leitura indisponível.' }, { status: 503 }); }
      return Response.json({ ok: true, data: painel() });
    }
    const corpo = JSON.parse(String(init.body)) as Record<string, unknown>;
    posts.push(corpo); urls.push(u);
    const falhar = opcoes.falharLeituraDepoisDe;
    if (typeof falhar === 'function' ? falhar(corpo) : falhar === corpo.acao) falharProxima = true;
    const resposta = opcoes.respostas?.[String(corpo.acao)];
    return resposta ? resposta(corpo, u) : Response.json({ ok: true, data: corpo.acao === 'gerar_pdf' ? { documentoId: 'doc-novo' } : {} });
  }, navegacoes, { '@/components/JanelaConfirmacao': { dialogo: { confirmar: async (_t: string, _m: string, acao?: () => Promise<void>) => { await acao?.(); return true; }, perguntar: async () => '', avisar: async () => undefined } } });
  return { m, url, posts, urls, navegacoes, leituras: () => leituras,
    // Próxima leitura de A: segurada até `espera` e/ou com falha.
    proximaLeitura: (p: { espera?: Promise<void>; falhar?: boolean }) => { proxima = p; },
    // PDF mais novo da revisão 1 (o painel lista do mais novo para o mais antigo).
    novoPdf: (id: string) => { extras.unshift({ id, contrato_versao_id: A3_PDF, categoria: 'CONTRATO', revisao: 1, criado_em: '2026-12-04T08:00:00Z' }); },
    // Próximas leituras de A trazem a versão em preparação com estes campos (ex.: revisão salva por outra pessoa).
    mudarVersao: (a: Record<string, unknown>) => { ajusteVersao = a; } };
}
// Contrato B da troca A → B: mesma forma, versão em preparação com outro id (o pedido do PDF diz de quem é).
const B3_PDF = '00000000-0000-4000-8000-0000000000b3';
function painelOutroPdf() {
  const d = doOutro();
  return { ...d, documentos: [], fluxo: { ...d.fluxo, versao_em_preparacao_id: B3_PDF },
    versoes: d.versoes.map(v => v.id === A3_PDF ? { ...v, id: B3_PDF } : v),
    revisoesOperacionais: d.revisoesOperacionais.map(r => r.contrato_versao_id === A3_PDF ? { ...r, contrato_versao_id: B3_PDF } : r) };
}
function adiado() { let soltar: () => void = () => {}; const promessa = new Promise<void>(ok => { soltar = ok; }); return { promessa, soltar: () => soltar() }; }
const pedidosPdf = (posts: Array<Record<string, unknown>>) => posts.filter(p => p.acao === 'gerar_pdf');

test('F3a-2: contrato recém-gerado (pdf=auto) sem PDF — um gerar_pdf da revisão, o marcador sai do endereço e novas leituras não repetem', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}&pdf=auto` });
  await c.m.ciclo(); await c.m.ciclo(); await c.m.ciclo();
  assert.deepEqual(pedidosPdf(c.posts), [{ acao: 'gerar_pdf', revisao: 1 }]);
  assert.ok(c.navegacoes.includes(`replace /admin/contratos?contratoId=${ID}`), c.navegacoes.join(' | '));
  assert.ok(c.leituras() >= 2, 'a tela relê depois do PDF');
}));

test('F3a-2: pdf=auto com PDF da revisão já gerado não chama de novo; sem o marcador, abrir não gera', () => comJanela(async () => {
  const comPdf = cenarioPdf({ q: `contratoId=${ID}&pdf=auto`, comPdf: true });
  await comPdf.m.ciclo(); await comPdf.m.ciclo();
  assert.deepEqual(comPdf.posts, []);
  assert.ok(comPdf.navegacoes.includes(`replace /admin/contratos?contratoId=${ID}`), 'o marcador sai mesmo sem gerar');
  const semMarcador = cenarioPdf({ q: `contratoId=${ID}` });
  await semMarcador.m.ciclo(); await semMarcador.m.ciclo();
  assert.deepEqual(semMarcador.posts, []);
  assert.deepEqual(semMarcador.navegacoes, []);
}));

test('F3a-2: "Salvar revisão" com revisão nova gera o PDF dessa revisão; sem mudança (reutilizado) não gera', () => comJanela(async () => {
  const nova = cenarioPdf({ q: `contratoId=${ID}`, respostas: { salvar: () => Response.json({ ok: true, data: { revisao: 2 } }) } });
  await clicarAsync(await nova.m.ciclo(), 'Salvar revisão'); await nova.m.ciclo();
  assert.deepEqual(nova.posts.map(p => p.acao), ['salvar', 'gerar_pdf']);
  assert.deepEqual(pedidosPdf(nova.posts), [{ acao: 'gerar_pdf', revisao: 2 }]);
  const igual = cenarioPdf({ q: `contratoId=${ID}`, respostas: { salvar: () => Response.json({ ok: true, data: { revisao: 1, reutilizado: true } }) } });
  await clicarAsync(await igual.m.ciclo(), 'Salvar revisão'); await igual.m.ciclo();
  assert.deepEqual(igual.posts.map(p => p.acao), ['salvar']);
}));

test('F3a-2: PDF falhou depois de salvar — o salvo fica, a mensagem traz o motivo do servidor e "Gerar PDF" continua', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}`, respostas: {
    salvar: () => Response.json({ ok: true, data: { revisao: 2 } }),
    gerar_pdf: () => Response.json({ ok: false, erro: 'Cadastro mudou. Salve a revisão e revise o novo documento.', codigo: 'CONFLITO' }, { status: 409 }),
  } });
  await clicarAsync(await c.m.ciclo(), 'Salvar revisão'); const r = await c.m.ciclo();
  assert.equal(alerta(r), contratoTela.mensagemPdfFalhou('Cadastro mudou. Salve a revisão e revise o novo documento.'));
  assert.equal(achar(r, 'button', 'Gerar PDF').props.disabled, false);
  assert.equal(c.posts.filter(p => p.acao !== 'salvar' && p.acao !== 'gerar_pdf').length, 0, 'nada é desfeito');
}));

test('F3a-2: "Gerar PDF de novo" só no Mais e só com PDF da revisão; pede documento novo; sai o "Gerar PDF da revisão" duplicado', () => comJanela(async () => {
  const sem = cenarioPdf({ q: `contratoId=${ID}` });
  let r = await sem.m.ciclo(); clicar(r, 'Mais'); r = await sem.m.ciclo();
  assert.equal(temBotao(r, 'Gerar PDF de novo'), false);
  assert.equal(temBotao(r, 'Gerar PDF da revisão'), false);
  const com = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true });
  r = await com.m.ciclo();
  assert.equal(temBotao(r, 'Gerar PDF'), false, 'com PDF, a faixa não oferece gerar');
  clicar(r, 'Mais'); r = await com.m.ciclo();
  await clicarAsync(r, 'Gerar PDF de novo'); await com.m.ciclo();
  assert.deepEqual(pedidosPdf(com.posts), [{ acao: 'gerar_pdf', revisao: 1, novo: true }]);
}));

test('F3a-2 (Astra r1): salvar confirmado e só a releitura falhou — o PDF da revisão confirmada é pedido mesmo assim', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}`, falharLeituraDepoisDe: 'salvar', respostas: { salvar: () => Response.json({ ok: true, data: { revisao: 2 } }) } });
  await clicarAsync(await c.m.ciclo(), 'Salvar revisão'); await c.m.ciclo(); await c.m.ciclo();
  assert.deepEqual(c.posts.map(p => p.acao), ['salvar', 'gerar_pdf']);
  assert.deepEqual(pedidosPdf(c.posts), [{ acao: 'gerar_pdf', revisao: 2 }]);
}));

test('F3a-2 (Astra r1): revisão do PDF já confirmada — o Mais não oferece "Gerar PDF de novo"', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, conferido: true });
  let r = await c.m.ciclo(); clicar(r, 'Mais'); r = await c.m.ciclo();
  assert.equal(temBotao(r, 'Gerar PDF de novo'), false);
  assert.deepEqual(c.posts, []);
}));

const urlVersao = (id: string) => `/api/admin/contratos/versoes/${id}`;
const temLinkVerPdf = (r: unknown) => elementos(r).some(e => e.type === 'a' && texto(e) === 'Ver PDF');

test('F3a-2 (Astra r2/r3): salvo sem releitura e o PDF também falhou — a tela fica, sem o PDF antigo, com o motivo e "Gerar PDF" para a revisão salva', () => comJanela(async () => {
  let tentativas = 0, pdfs = 0;
  // A releitura falha depois do salvamento e depois do 1º pedido do PDF (o 2º relê normalmente).
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, falharLeituraDepoisDe: corpo => corpo.acao === 'salvar' || (corpo.acao === 'gerar_pdf' && ++pdfs === 1), respostas: {
    salvar: () => Response.json({ ok: true, data: { revisao: 2 } }),
    gerar_pdf: () => ++tentativas === 1 ? Response.json({ ok: false, erro: 'Fora do ar.' }, { status: 503 }) : Response.json({ ok: true, data: { documentoId: 'doc-novo' } }),
  } });
  await clicarAsync(await c.m.ciclo(), 'Salvar revisão'); await c.m.ciclo(); let r = await c.m.ciclo();
  assert.deepEqual(pedidosPdf(c.posts), [{ acao: 'gerar_pdf', revisao: 2 }]);
  assert.equal(alerta(r), contratoTela.salvoSemPdfNemTela('Fora do ar.'));
  assert.equal(temLinkVerPdf(r), false, 'sem o PDF da revisão anterior');
  assert.equal(temBotao(r, 'Confirmar revisão do PDF'), false);
  assert.match(texto(r), /Aniversário de Helena/, 'a tela não é apagada');
  const botao = achar(r, 'button', 'Gerar PDF');
  assert.equal(botao.props.disabled, false);
  await clicarAsync(r, 'Gerar PDF'); r = await c.m.ciclo();
  assert.deepEqual(pedidosPdf(c.posts), [{ acao: 'gerar_pdf', revisao: 2 }, { acao: 'gerar_pdf', revisao: 2 }]);
  assert.deepEqual(c.urls.slice(-1), [urlVersao(A3_PDF)], 'o novo pedido vai à versão do salvamento');
  assert.equal(elementos(r).some(e => (e.props as Record<string, unknown>)?.['data-testid'] === 'tela-desatualizada'), false, 'tela atualizada');
  assert.equal(alerta(r), '');
}));

test('F3a-2 (Astra r3): "Gerar PDF de novo" confirmado e só a releitura falhou — Ver PDF e Confirmar revisão do PDF antigo saem até atualizar a tela', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, falharLeituraDepoisDe: 'gerar_pdf' });
  let r = await c.m.ciclo(); clicar(r, 'Mais'); r = await c.m.ciclo();
  await clicarAsync(r, 'Gerar PDF de novo'); r = await c.m.ciclo();
  assert.deepEqual(pedidosPdf(c.posts), [{ acao: 'gerar_pdf', revisao: 1, novo: true }]);
  assert.equal(alerta(r), contratoTela.TELA_DESATUALIZADA);
  assert.equal(temLinkVerPdf(r), false);
  assert.equal(temBotao(r, 'Confirmar revisão do PDF'), false);
  assert.equal(temBotao(r, 'Gerar PDF de novo'), false);
  await clicarAsync(r, contratoTela.ATUALIZAR_TELA); r = await c.m.ciclo();
  assert.equal(pedidosPdf(c.posts).length, 1, 'atualizar só relê: nenhum documento a mais');
  assert.equal(temLinkVerPdf(r), true); assert.equal(temBotao(r, 'Confirmar revisão do PDF'), true);
  assert.equal(temBotao(r, contratoTela.ATUALIZAR_TELA), false);
}));

test('F3a-2 (Astra r3): salvar sem mudança (reutilizado) e só a releitura falhou — nenhum PDF pedido, a tela pede só para atualizar', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, falharLeituraDepoisDe: 'salvar', respostas: { salvar: () => Response.json({ ok: true, data: { revisao: 1, reutilizado: true } }) } });
  await clicarAsync(await c.m.ciclo(), 'Salvar revisão'); let r = await c.m.ciclo();
  assert.deepEqual(c.posts.map(p => p.acao), ['salvar']);
  assert.equal(alerta(r), contratoTela.TELA_DESATUALIZADA);
  assert.doesNotMatch(alerta(r), /não foi gerado/);
  assert.equal(temLinkVerPdf(r), false);
  await clicarAsync(r, contratoTela.ATUALIZAR_TELA); r = await c.m.ciclo();
  assert.deepEqual(c.posts.map(p => p.acao), ['salvar']);
  assert.equal(temLinkVerPdf(r), true);
}));

test('F3a-2 (Astra r3): trocar para B antes da resposta do salvamento — um único PDF para a revisão salva de A, sem efeito em B', () => comJanela(async () => {
  const salvar = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, respostas: { salvar: () => salvar.promessa.then(() => Response.json({ ok: true, data: { revisao: 2 } })) as unknown as Response } });
  const operacao = clicarAsync(await c.m.ciclo(), 'Salvar revisão');
  await esperarTiques();
  c.url.q = `contratoId=${OUTRO}`; await c.m.ciclo();
  salvar.soltar(); await operacao; await esperarTiques(); const r = await c.m.ciclo();
  assert.deepEqual(pedidosPdf(c.posts), [{ acao: 'gerar_pdf', revisao: 2 }]);
  assert.deepEqual(c.urls, [urlVersao(A3_PDF), urlVersao(A3_PDF)], 'salvar e PDF vão à versão de A');
  assert.equal(alerta(r), ''); assert.match(texto(r), /Aniversário de Helena/);
  assert.equal(elementos(r).some(e => (e.props as Record<string, unknown>)?.['data-testid'] === 'preparando-pdf'), false, 'B não mostra o preparo de A');
}));

test('F3a-2 (Astra r3): "Editar festa" de A responde depois da troca para B — o editor aberto de B continua aberto', () => comJanela(async () => {
  const editar = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, respostas: { editar_festa: () => editar.promessa.then(() => Response.json({ ok: true, data: { revisao: 2 } })) as unknown as Response } });
  let r = await c.m.ciclo(); clicar(r, 'Editar dados desta revisão'); r = await c.m.ciclo();
  const editorA = elementos(r).find(e => typeof (e.props as Record<string, unknown>)?.onSave === 'function')!;
  const salvoA = (editorA.props as { onSave: (b: Record<string, unknown>) => Promise<boolean> }).onSave({ acao: 'editar_festa', revisao: 1 });
  await esperarTiques();
  c.url.q = `contratoId=${OUTRO}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  clicar(r, 'Editar dados desta revisão'); r = await c.m.ciclo();
  assert.equal(temBotao(r, 'Fechar edição'), true, 'editor de B aberto');
  editar.soltar(); assert.equal(await salvoA, false, 'o retorno de A não fecha o editor da tela atual');
  await esperarTiques(); r = await c.m.ciclo();
  assert.equal(temBotao(r, 'Fechar edição'), true, 'editor de B continua aberto');
  assert.deepEqual(c.urls, [urlVersao(A3_PDF), urlVersao(A3_PDF)], 'o PDF da revisão salva é de A');
}));

test('F3a-2 (Astra r3): PDFs de A e de B pendentes, volta para A — o indicador de A fica até o pedido de A terminar', () => comJanela(async () => {
  const pdfA = adiado(), pdfB = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, respostas: { gerar_pdf: (_corpo, u) => (u.includes(B3_PDF) ? pdfB : pdfA).promessa.then(() => Response.json({ ok: true, data: { documentoId: 'doc-novo' } })) as unknown as Response } });
  const indicador = (r: unknown) => elementos(r).some(e => (e.props as Record<string, unknown>)?.['data-testid'] === 'preparando-pdf');
  void clicarAsync(await c.m.ciclo(), 'Gerar PDF'); await esperarTiques();
  c.url.q = `contratoId=${OUTRO}`; let r = await c.m.ciclo(); r = await c.m.ciclo();
  assert.equal(indicador(r), false, 'B não mostra o preparo de A');
  void clicarAsync(r, 'Gerar PDF'); await esperarTiques();
  c.url.q = `contratoId=${ID}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  assert.deepEqual(c.urls, [urlVersao(A3_PDF), urlVersao(B3_PDF)]);
  assert.equal(indicador(r), true, 'de volta em A, o preparo de A aparece');
  pdfB.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal(indicador(r), true, 'o fim do pedido de B não apaga o indicador de A');
  pdfA.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal(indicador(r), false, 'o fim do pedido de A apaga o indicador');
}));

test('F3a-2 (Astra r2): observações ficam só leitura enquanto o PDF é preparado; liberam ao terminar', () => comJanela(async () => {
  let soltar: () => void = () => {};
  const pendente = new Promise<void>(ok => { soltar = ok; });
  const c = cenarioPdf({ q: `contratoId=${ID}`, respostas: {
    salvar: () => Response.json({ ok: true, data: { revisao: 2 } }),
    gerar_pdf: () => pendente.then(() => Response.json({ ok: true, data: { documentoId: 'doc-novo' } })) as unknown as Response,
  } });
  const campo = (r: unknown) => elementos(r).find(e => e.type === 'textarea')!;
  void clicarAsync(await c.m.ciclo(), 'Salvar revisão');
  let r = await c.m.ciclo(); r = await c.m.ciclo();
  assert.equal(pedidosPdf(c.posts).length, 1, 'o PDF está pendente');
  assert.equal((campo(r).props as Record<string, unknown>).readOnly, true);
  soltar(); await c.m.ciclo(); r = await c.m.ciclo();
  assert.equal((campo(r).props as Record<string, unknown>).readOnly, false);
}));

test('F3a-2 (Astra r5): "Gerar PDF de novo" sem resposta e a tela relida — avisa que não houve resposta e mostra o estado relido', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, respostas: { gerar_pdf: () => { throw new TypeError('Failed to fetch'); } } });
  const antes = c.leituras();
  let r = await c.m.ciclo(); clicar(r, 'Mais'); r = await c.m.ciclo();
  await clicarAsync(r, 'Gerar PDF de novo'); r = await c.m.ciclo();
  assert.equal(alerta(r), contratoTela.PDF_SEM_RESPOSTA);
  assert.ok(c.leituras() > antes + 1, 'a tela foi relida depois do pedido');
  assert.equal(elementos(r).some(e => (e.props as Record<string, unknown>)?.['data-testid'] === 'tela-desatualizada'), false);
  assert.equal(temBotao(r, 'Confirmar revisão do PDF'), true);
}));

test('F3a-2 (Astra r4/r5): "Gerar PDF de novo" sem resposta e a releitura falha — a tela fica desatualizada, sem conferir nem repetir antes de reler', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, falharLeituraDepoisDe: 'gerar_pdf', respostas: { gerar_pdf: () => { throw new TypeError('Failed to fetch'); } } });
  let r = await c.m.ciclo(); clicar(r, 'Mais'); r = await c.m.ciclo();
  await clicarAsync(r, 'Gerar PDF de novo'); r = await c.m.ciclo();
  assert.deepEqual(pedidosPdf(c.posts), [{ acao: 'gerar_pdf', revisao: 1, novo: true }]);
  assert.equal(alerta(r), contratoTela.PDF_SEM_RESPOSTA_TELA, 'sem dizer que a operação foi registrada');
  assert.equal(temLinkVerPdf(r), false);
  assert.equal(temBotao(r, 'Confirmar revisão do PDF'), false);
  clicar(r, 'Mais'); r = await c.m.ciclo();
  assert.equal(temBotao(r, 'Gerar PDF de novo'), false, 'sem repetir antes de reler');
  await clicarAsync(r, contratoTela.ATUALIZAR_TELA); r = await c.m.ciclo();
  assert.equal(pedidosPdf(c.posts).length, 1, 'atualizar só relê');
  assert.equal(temBotao(r, 'Confirmar revisão do PDF'), true);
}));

test('F3a-2 (Astra r4): salvo, troca para B e volta para A antes do PDF responder 503 — A mostra o motivo e "Gerar PDF"', () => comJanela(async () => {
  const salvar = adiado(), pdf = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, respostas: {
    salvar: () => salvar.promessa.then(() => Response.json({ ok: true, data: { revisao: 2 } })) as unknown as Response,
    gerar_pdf: () => pdf.promessa.then(() => Response.json({ ok: false, erro: 'Fora do ar.' }, { status: 503 })) as unknown as Response,
  } });
  const operacao = clicarAsync(await c.m.ciclo(), 'Salvar revisão');
  await esperarTiques();
  c.url.q = `contratoId=${OUTRO}`; await c.m.ciclo(); await c.m.ciclo();
  salvar.soltar(); await operacao; await esperarTiques();
  assert.deepEqual(pedidosPdf(c.posts), [{ acao: 'gerar_pdf', revisao: 2 }]);
  c.url.q = `contratoId=${ID}`; let r = await c.m.ciclo(); r = await c.m.ciclo();
  pdf.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal(alerta(r), contratoTela.mensagemPdfFalhou('Fora do ar.'));
  assert.equal(achar(r, 'button', 'Gerar PDF').props.disabled, false, 'Gerar PDF disponível');
  assert.equal(pedidosPdf(c.posts).length, 1, 'nenhum pedido repetido sozinho');
}));

test('F3a-2 (Astra r4): "Editar festa" de A confirmado, PDF de A pendente e editor de B aberto — o fim do PDF de A não fecha o editor de B', () => comJanela(async () => {
  const pdf = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, respostas: {
    editar_festa: () => Response.json({ ok: true, data: { revisao: 2 } }),
    gerar_pdf: () => pdf.promessa.then(() => Response.json({ ok: true, data: { documentoId: 'doc-novo' } })) as unknown as Response,
  } });
  let r = await c.m.ciclo(); clicar(r, 'Editar dados desta revisão'); r = await c.m.ciclo();
  const editorA = elementos(r).find(e => typeof (e.props as Record<string, unknown>)?.onSave === 'function')!;
  const salvoA = (editorA.props as { onSave: (b: Record<string, unknown>) => Promise<boolean> }).onSave({ acao: 'editar_festa', revisao: 1 });
  await esperarTiques();
  assert.deepEqual(pedidosPdf(c.posts), [{ acao: 'gerar_pdf', revisao: 2 }], 'editar_festa confirmado e o PDF de A pedido');
  c.url.q = `contratoId=${OUTRO}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  clicar(r, 'Editar dados desta revisão'); r = await c.m.ciclo();
  assert.equal(temBotao(r, 'Fechar edição'), true, 'editor de B aberto');
  pdf.soltar(); assert.equal(await salvoA, false, 'o salvamento de A não volta como sucesso na tela de B');
  await esperarTiques(); r = await c.m.ciclo();
  assert.equal(temBotao(r, 'Fechar edição'), true, 'editor de B continua aberto');
}));

test('F3a-2 (Astra r4): A → B → A com "Gerar PDF de novo" pendente — quando o PDF novo sai, a tela de A é relida', () => comJanela(async () => {
  const pdf = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, respostas: { gerar_pdf: () => pdf.promessa.then(() => Response.json({ ok: true, data: { documentoId: 'doc-novo' } })) as unknown as Response } });
  let r = await c.m.ciclo(); clicar(r, 'Mais'); r = await c.m.ciclo();
  void clicarAsync(r, 'Gerar PDF de novo'); await esperarTiques();
  c.url.q = `contratoId=${OUTRO}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  c.url.q = `contratoId=${ID}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  const antes = c.leituras();
  pdf.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal(c.leituras(), antes + 1, 'a volta leu antes do PDF novo; a tela é relida depois dele');
  assert.equal(alerta(r), '');
}));

const linkVerPdf = (r: unknown) => elementos(r).find(e => e.type === 'a' && texto(e) === 'Ver PDF');
const temDesatualizada = (r: unknown) => elementos(r).some(e => (e.props as Record<string, unknown>)?.['data-testid'] === 'tela-desatualizada');

test('F3a-2 (Astra r5): A → B → A com "Gerar PDF de novo" pendente — sem ações do PDF antigo até a releitura posterior; depois, Ver PDF é o mais novo', () => comJanela(async () => {
  const pdf = adiado(), leitura = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, respostas: { gerar_pdf: () => pdf.promessa.then(() => Response.json({ ok: true, data: { documentoId: 'doc-r1b' } })) as unknown as Response } });
  let r = await c.m.ciclo(); clicar(r, 'Mais'); r = await c.m.ciclo();
  void clicarAsync(r, 'Gerar PDF de novo'); await esperarTiques();
  c.url.q = `contratoId=${OUTRO}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  c.url.q = `contratoId=${ID}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  assert.equal(temLinkVerPdf(r), false, 'na volta, o PDF antigo não é oferecido enquanto o novo está pendente');
  assert.equal(temBotao(r, 'Confirmar revisão do PDF'), false);
  c.proximaLeitura({ espera: leitura.promessa }); c.novoPdf('doc-r1b');
  pdf.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal(temLinkVerPdf(r), false, 'durante a releitura posterior, ainda sem ações do documento');
  assert.equal(temBotao(r, 'Confirmar revisão do PDF'), false);
  leitura.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal((linkVerPdf(r)!.props as { href: string }).href, '/api/admin/contratos/documentos/doc-r1b', 'Ver PDF usa o PDF mais novo');
  await (achar(r, 'button', 'Confirmar revisão do PDF').props.onClick as (e: unknown) => Promise<void>)({ currentTarget: null }); await esperarTiques();
  assert.deepEqual(c.posts.filter(p => p.acao === 'revisar'), [{ acao: 'revisar', revisao: 1, documentoId: 'doc-r1b' }], 'Confirmar envia o PDF mais novo');
}));

test('F3a-2 (Astra r5): A → B → A e o "Gerar PDF de novo" fica sem resposta, com a releitura falhando — A fica desatualizada, sem repetir', () => comJanela(async () => {
  const pdf = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, respostas: { gerar_pdf: () => pdf.promessa.then(() => { throw new TypeError('Failed to fetch'); }) as unknown as Response } });
  let r = await c.m.ciclo(); clicar(r, 'Mais'); r = await c.m.ciclo();
  void clicarAsync(r, 'Gerar PDF de novo'); await esperarTiques();
  c.url.q = `contratoId=${OUTRO}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  c.url.q = `contratoId=${ID}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  c.proximaLeitura({ falhar: true });
  pdf.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal(alerta(r), contratoTela.PDF_SEM_RESPOSTA_TELA);
  assert.equal(temDesatualizada(r), true);
  assert.equal(temLinkVerPdf(r), false); assert.equal(temBotao(r, 'Confirmar revisão do PDF'), false);
  clicar(r, 'Mais'); r = await c.m.ciclo();
  assert.equal(temBotao(r, 'Gerar PDF de novo'), false, 'sem um terceiro PDF antes de reler');
  assert.equal(pedidosPdf(c.posts).length, 1);
}));

test('F3a-2 (Astra r5): PDF automático já pedido, troca para B e volta para A antes do 503 — A mostra o motivo e "Gerar PDF"', () => comJanela(async () => {
  const pdf = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, respostas: {
    salvar: () => Response.json({ ok: true, data: { revisao: 2 } }),
    gerar_pdf: () => pdf.promessa.then(() => Response.json({ ok: false, erro: 'Fora do ar.' }, { status: 503 })) as unknown as Response,
  } });
  void clicarAsync(await c.m.ciclo(), 'Salvar revisão'); await esperarTiques();
  assert.deepEqual(pedidosPdf(c.posts), [{ acao: 'gerar_pdf', revisao: 2 }], 'o PDF já foi pedido antes da troca');
  c.url.q = `contratoId=${OUTRO}`; let r = await c.m.ciclo(); r = await c.m.ciclo();
  c.url.q = `contratoId=${ID}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  pdf.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal(alerta(r), contratoTela.mensagemPdfFalhou('Fora do ar.'));
  assert.equal(achar(r, 'button', 'Gerar PDF').props.disabled, false);
}));

test('F3a-2 (Astra r5): salvamento em segundo plano, volta para A, PDF 503 e releitura falha — A fica ocupada até o fim e oferece "Gerar PDF" da revisão salva', () => comJanela(async () => {
  const salvar = adiado(), pdf = adiado(), leitura = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, respostas: {
    salvar: () => salvar.promessa.then(() => Response.json({ ok: true, data: { revisao: 2 } })) as unknown as Response,
    gerar_pdf: () => pdf.promessa.then(() => Response.json({ ok: false, erro: 'Fora do ar.' }, { status: 503 })) as unknown as Response,
  } });
  void clicarAsync(await c.m.ciclo(), 'Salvar revisão'); await esperarTiques();
  c.url.q = `contratoId=${OUTRO}`; let r = await c.m.ciclo(); r = await c.m.ciclo();
  c.url.q = `contratoId=${ID}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  assert.equal(temLinkVerPdf(r), false, 'com o salvamento pendente, o PDF da revisão anterior não é oferecido');
  salvar.soltar(); await esperarTiques();
  c.proximaLeitura({ espera: leitura.promessa, falhar: true });
  pdf.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal(achar(r, 'button', 'Salvar revisão').props.disabled, true, 'A continua ocupada durante a releitura');
  leitura.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal(alerta(r), contratoTela.salvoSemPdfNemTela('Fora do ar.'));
  assert.equal(temLinkVerPdf(r), false);
  assert.equal(achar(r, 'button', 'Salvar revisão').props.disabled, false, 'liberada depois da reconciliação');
  await clicarAsync(r, 'Gerar PDF'); r = await c.m.ciclo();
  assert.deepEqual(pedidosPdf(c.posts).at(-1), { acao: 'gerar_pdf', revisao: 2 });
  assert.equal(c.urls.at(-1), urlVersao(A3_PDF));
}));

test('F3a-2 (Astra r5): PDF de A responde 503 enquanto o operador está em B — ao voltar, A mostra o motivo', () => comJanela(async () => {
  const pdf = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, respostas: {
    salvar: () => Response.json({ ok: true, data: { revisao: 2 } }),
    gerar_pdf: () => pdf.promessa.then(() => Response.json({ ok: false, erro: 'Fora do ar.' }, { status: 503 })) as unknown as Response,
  } });
  void clicarAsync(await c.m.ciclo(), 'Salvar revisão'); await esperarTiques();
  c.url.q = `contratoId=${OUTRO}`; let r = await c.m.ciclo(); r = await c.m.ciclo();
  pdf.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal(alerta(r), '', 'a falha de A não aparece em B');
  c.url.q = `contratoId=${ID}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  assert.equal(alerta(r), contratoTela.mensagemPdfFalhou('Fora do ar.'));
  assert.equal(achar(r, 'button', 'Gerar PDF').props.disabled, false);
}));

const digitarObservacao = (r: unknown, valor: string) => (elementos(r).find(e => e.type === 'textarea')!.props.onChange as (e: unknown) => void)({ target: { value: valor } });
const valorObservacao = (r: unknown) => (elementos(r).find(e => e.type === 'textarea')!.props as { value: string }).value;

test('F3a-2 (Astra r6): "Gerar PDF de novo" recusado e releitura falha — a tela só relê, e depois "Gerar PDF de novo" continua com novo:true', () => comJanela(async () => {
  let n = 0;
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, falharLeituraDepoisDe: 'gerar_pdf', respostas: {
    gerar_pdf: () => ++n === 1 ? Response.json({ ok: false, erro: 'Fora do ar.' }, { status: 503 }) : Response.json({ ok: true, data: { documentoId: 'doc-r1b' } }),
  } });
  let r = await c.m.ciclo(); clicar(r, 'Mais'); r = await c.m.ciclo();
  await clicarAsync(r, 'Gerar PDF de novo'); r = await c.m.ciclo();
  assert.equal(alerta(r), `Fora do ar. ${contratoTela.TELA_NAO_ATUALIZADA}`);
  assert.equal(temBotao(r, contratoTela.ATUALIZAR_TELA), true, 'a recuperação relê, sem um Gerar PDF que perderia o novo');
  await clicarAsync(r, contratoTela.ATUALIZAR_TELA); r = await c.m.ciclo();
  assert.equal(pedidosPdf(c.posts).length, 1, 'atualizar não pede PDF');
  clicar(r, 'Mais'); r = await c.m.ciclo();
  await clicarAsync(r, 'Gerar PDF de novo'); r = await c.m.ciclo();
  assert.deepEqual(pedidosPdf(c.posts).at(-1), { acao: 'gerar_pdf', revisao: 1, novo: true });
}));

test('F3a-2 (Astra r6): observações digitadas e "Gerar PDF de novo" recusado — a releitura não apaga o texto', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, respostas: { gerar_pdf: () => Response.json({ ok: false, erro: 'Fora do ar.' }, { status: 503 }) } });
  let r = await c.m.ciclo(); digitarObservacao(r, 'texto ainda não salvo'); r = await c.m.ciclo();
  clicar(r, 'Mais'); r = await c.m.ciclo();
  const antes = c.leituras();
  await clicarAsync(r, 'Gerar PDF de novo'); r = await c.m.ciclo();
  assert.ok(c.leituras() > antes, 'a tela foi relida');
  assert.equal(alerta(r), 'Fora do ar.');
  assert.equal(valorObservacao(r), 'texto ainda não salvo');
}));

test('F3a-2 (Astra r6): PDF de A sem resposta enquanto o operador está em B — ao voltar, A avisa que não houve resposta', () => comJanela(async () => {
  const pdf = adiado();
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, respostas: { gerar_pdf: () => pdf.promessa.then(() => { throw new TypeError('Failed to fetch'); }) as unknown as Response } });
  let r = await c.m.ciclo(); clicar(r, 'Mais'); r = await c.m.ciclo();
  void clicarAsync(r, 'Gerar PDF de novo'); await esperarTiques();
  c.url.q = `contratoId=${OUTRO}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  pdf.soltar(); await esperarTiques(); r = await c.m.ciclo();
  assert.equal(alerta(r), '');
  c.url.q = `contratoId=${ID}`; r = await c.m.ciclo(); r = await c.m.ciclo();
  assert.equal(alerta(r), contratoTela.PDF_SEM_RESPOSTA);
}));

test('F3a-2 (Astra r6): sem resposta, releitura falha e "Atualizar a tela" também falha — nenhuma mensagem diz que a operação foi registrada', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, falharLeituraDepoisDe: 'gerar_pdf', respostas: { gerar_pdf: () => { throw new TypeError('Failed to fetch'); } } });
  let r = await c.m.ciclo(); clicar(r, 'Mais'); r = await c.m.ciclo();
  await clicarAsync(r, 'Gerar PDF de novo'); r = await c.m.ciclo();
  assert.equal(alerta(r), contratoTela.PDF_SEM_RESPOSTA_TELA);
  c.proximaLeitura({ falhar: true });
  await clicarAsync(r, contratoTela.ATUALIZAR_TELA); r = await c.m.ciclo();
  assert.doesNotMatch(alerta(r), /registrada/);
  assert.match(alerta(r), new RegExp(contratoTela.TELA_NAO_ATUALIZADA.replace(/[.]/g, '\.')));
  assert.equal(temBotao(r, contratoTela.ATUALIZAR_TELA), true);
}));

test('F3a-2 (Astra r7): rascunho das observações e PDF recusado porque outra pessoa salvou a revisão 2 — a tela mostra as observações da revisão 2', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}`, respostas: { gerar_pdf: () => Response.json({ ok: false, erro: 'A revisão mudou.' }, { status: 409 }) } });
  let r = await c.m.ciclo(); digitarObservacao(r, 'rascunho da revisão 1'); r = await c.m.ciclo();
  c.mudarVersao({ revisao: 2, dados_fonte: { observacoesDocumentais: 'salvo por outra pessoa' } });
  await clicarAsync(r, 'Gerar PDF'); r = await c.m.ciclo();
  assert.equal(alerta(r), 'A revisão mudou.');
  assert.equal(valorObservacao(r), 'salvo por outra pessoa', 'o rascunho da revisão 1 não fica sobre a revisão 2');
}));

test('F3a-2 (Astra r7): rascunho das observações, PDF sem resposta e releitura falha — "Atualizar a tela" mantém o texto da mesma revisão', () => comJanela(async () => {
  const c = cenarioPdf({ q: `contratoId=${ID}`, comPdf: true, falharLeituraDepoisDe: 'gerar_pdf', respostas: { gerar_pdf: () => { throw new TypeError('Failed to fetch'); } } });
  let r = await c.m.ciclo(); digitarObservacao(r, 'texto ainda não salvo'); r = await c.m.ciclo();
  clicar(r, 'Mais'); r = await c.m.ciclo();
  await clicarAsync(r, 'Gerar PDF de novo'); r = await c.m.ciclo();
  assert.equal(alerta(r), contratoTela.PDF_SEM_RESPOSTA_TELA);
  const antes = c.leituras();
  await clicarAsync(r, contratoTela.ATUALIZAR_TELA); r = await c.m.ciclo();
  assert.ok(c.leituras() > antes, 'a tela foi relida');
  assert.equal(valorObservacao(r), 'texto ainda não salvo');
}));

test('F3b: "Assinar e liberar" envia UM pedido assinar_e_liberar; o diálogo cita o contratante; liberada, a faixa diz que falta a assinatura e que o envio não foi confirmado', () => comJanela(async () => {
  const DOC3 = '00000000-0000-4000-8000-0000000000d3';
  const atual = dados(); atual.versoes[0].documento_revisado_id = DOC3 as never;
  const posts: { url: string; corpo: Record<string, unknown> }[] = [], senhas: string[] = []; let falhar = true;
  // P3 do Astra r1: o 1º POST fica pendente para provar que os dois botões ficam desabilitados durante a operação.
  let soltar!: () => void; const pendente = new Promise<void>(ok => { soltar = ok; });
  const d = dialogoGravado([]);
  const adminFetch = async (u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ ok: true, data: atual });
    posts.push({ url: u, corpo: JSON.parse(String(init.body)) });
    if (falhar) { falhar = false; await pendente; return Response.json({ ok: false, erro: 'Falha simulada.' }, { status: 500 }); }
    Object.assign(atual.versoes[0], { estado_edicao: 'AGUARDANDO_CLIENTE' });
    return Response.json({ ok: true, data: { assinaturaId: 'x', liberado: true } });
  };
  const m = montar({ q: `contratoId=${ID}` }, adminFetch, [], {
    '@/components/JanelaConfirmacao': { dialogo: d.dialogo },
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch, reautenticarSessao: async (senha: string) => { senhas.push(senha); return { ok: true }; } },
  });
  const campoSenha = (r: unknown) => elementos(r).find(e => e.type === 'input' && e.props.type === 'password')!.props;
  const digitar = (r: unknown, valor: string) => (campoSenha(r).onChange as (e: unknown) => void)({ target: { value: valor } });
  const desabilitado = (r: unknown, rotulo: string) => achar(r, 'button', rotulo).props.disabled === true;
  let r = await m.ciclo();
  assert.ok(achar(r, 'button', 'Assinar e liberar'), 'ação principal');
  assert.ok(achar(r, 'button', 'Só assinar'), 'ação secundária');
  assert.equal(achar(r, 'button', 'Assinar e liberar').props['data-km-primario'], true);
  assert.equal(achar(r, 'button', 'Só assinar').props['data-km-primario'], undefined);
  assert.deepEqual([desabilitado(r, 'Assinar e liberar'), desabilitado(r, 'Só assinar')], [true, true], 'sem senha, os dois ficam desabilitados');
  digitar(r, 'senha-1'); r = await m.ciclo();
  assert.deepEqual([desabilitado(r, 'Assinar e liberar'), desabilitado(r, 'Só assinar')], [false, false], 'com a senha, os dois habilitam');
  const primeira = clicarAsync(r, 'Assinar e liberar');
  for (let i = 0; i < 20 && posts.length === 0; i++) await new Promise(ok => setTimeout(ok, 0));
  assert.equal(posts.length, 1, 'o pedido está pendente');
  r = await m.ciclo();
  // P3 do Astra r2: com a senha preenchida de novo, o que desabilita é a operação em curso, não o campo vazio.
  digitar(r, 'senha-durante'); r = await m.ciclo();
  assert.equal(campoSenha(r).value, 'senha-durante');
  assert.deepEqual([desabilitado(r, 'Assinar e liberar'), desabilitado(r, 'Só assinar')], [true, true], 'durante a operação, os dois ficam desabilitados');
  soltar(); await primeira; r = await m.ciclo();
  assert.equal(posts.length, 1, 'a falha não dispara outro pedido');
  digitar(r, 'senha-2'); r = await m.ciclo();
  assert.equal(desabilitado(r, 'Assinar e liberar'), false, 'nova tentativa habilitada depois de digitar a senha');
  await clicarAsync(r, 'Assinar e liberar');
  assert.deepEqual(senhas, ['senha-1', 'senha-2']);
  assert.deepEqual(d.visto.titulos, ['Assinar e liberar', 'Assinar e liberar']);
  assert.ok(d.visto.confirmacoes[0].includes('O conteúdo será congelado e o contrato fica disponível para Cliente de teste.'));
  assert.equal(posts.length, 2, 'um pedido por clique, sem um segundo pedido de liberação');
  assert.ok(posts.every(p => p.corpo.acao === 'assinar_e_liberar' && p.corpo.documentoId === DOC3 && p.url.endsWith(`/versoes/${atual.versoes[0].id}`)));
  assert.match(String(posts[0].corpo.chaveIdempotencia), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'o pedido leva uma chave UUID');
  assert.equal(posts[1].corpo.chaveIdempotencia, posts[0].corpo.chaveIdempotencia, 'nova tentativa repete a chave');
  r = await m.ciclo();
  assert.equal(elementos(r).some(e => e.type === 'button' && ['Assinar e liberar', 'Só assinar', 'Liberar para o cliente'].includes(texto(e))), false);
  assert.equal(texto(elementos(r).find(e => (e.props as Record<string, unknown>)['data-testid'] === 'situacao-cliente')!), 'Falta a assinatura de Cliente de teste. Envio não confirmado.');
}));

test('F3b: "Só assinar" mantém a liberação como passo separado; assinada pelo buffet, só "Liberar para o cliente"', () => comJanela(async () => {
  const DOC3 = '00000000-0000-4000-8000-0000000000d3';
  const atual = dados(); atual.versoes[0].documento_revisado_id = DOC3 as never;
  const posts: Record<string, unknown>[] = [], senhas: string[] = [];
  const d = dialogoGravado([]);
  const adminFetch = async (_u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ ok: true, data: atual });
    const corpo = JSON.parse(String(init.body)); posts.push(corpo);
    Object.assign(atual.versoes[0], { estado_edicao: corpo.acao === 'liberar' ? 'AGUARDANDO_CLIENTE' : 'ASSINADA_KIDMAIS' });
    return Response.json({ ok: true, data: {} });
  };
  // P3 do Astra r3: a reautenticação recebe a senha digitada (vazia seria recusada) e o botão habilita antes do clique.
  const m = montar({ q: `contratoId=${ID}` }, adminFetch, [], {
    '@/components/JanelaConfirmacao': { dialogo: d.dialogo },
    '@/lib/fechamentos/propostas/revisar-proposta': revisarProposta, '@/lib/http/admin-fetch': { adminFetch, reautenticarSessao: async (senha: string) => { senhas.push(senha); return senha ? { ok: true } : { ok: false, erro: 'Senha vazia.' }; } },
  });
  let r0 = await m.ciclo();
  assert.equal(achar(r0, 'button', 'Só assinar').props.disabled, true, 'sem senha, desabilitado');
  (elementos(r0).find(e => e.type === 'input' && e.props.type === 'password')!.props.onChange as (e: unknown) => void)({ target: { value: 'senha-so' } });
  r0 = await m.ciclo();
  assert.equal(achar(r0, 'button', 'Só assinar').props.disabled, false, 'com a senha, habilitado');
  await clicarAsync(r0, 'Só assinar');
  assert.deepEqual(senhas, ['senha-so']);
  assert.equal(d.visto.titulos[0], 'Só assinar');
  assert.ok(d.visto.confirmacoes[0].includes('A liberação para o cliente fica para depois.'));
  assert.deepEqual(posts.map(p => p.acao), ['assinar']);
  let r = await m.ciclo();
  assert.equal(elementos(r).some(e => e.type === 'button' && ['Assinar e liberar', 'Só assinar'].includes(texto(e))), false);
  assert.equal(elementos(r).some(e => (e.props as Record<string, unknown>)['data-testid'] === 'situacao-cliente'), false, 'sem o texto antes da liberação');
  await clicarAsync(r, 'Liberar para o cliente');
  assert.deepEqual(posts.map(p => p.acao), ['assinar', 'liberar']);
  r = await m.ciclo();
  assert.ok(elementos(r).some(e => (e.props as Record<string, unknown>)['data-testid'] === 'situacao-cliente'));
}));

test('Etapa 5: recusa FECHAMENTO_NEGOCIADO mostra "Revisar proposta" junto do erro; o erro seguinte, sem o link', () => comJanela(async () => {
  const href = '/admin/fechamentos/negociados/aaaaaaaa-0000-4000-8000-0000000000aa';
  let negociado = true;
  const d = dialogoGravado(['Cliente voltou', 'Cliente voltou']);
  const m = montar({ q: `contratoId=${ID}` }, async (_u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ ok: true, data: semVersao() });
    return negociado
      ? Response.json({ ok: false, erro: 'Este pedido foi negociado por proposta.', codigo: 'FECHAMENTO_NEGOCIADO', detalhes: { propostaId: 'aaaaaaaa-0000-4000-8000-0000000000aa', revisarPropostaHref: href } }, { status: 409 })
      : Response.json({ ok: false, erro: 'Recusa simulada.', codigo: 'DADOS_CONTRATUAIS_INCONSISTENTES' }, { status: 409 });
  }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
  await clicarAsync(await m.ciclo(), 'Criar nova versão com estes dados');
  let r = await m.ciclo();
  const link = elementos(r).find(e => e.type === 'a' && 'data-revisar-proposta' in e.props);
  assert.equal(link?.props.href, href);
  assert.match(alerta(r), /Este pedido foi negociado por proposta\. Revisar proposta/);
  negociado = false;
  await clicarAsync(r, 'Criar nova versão com estes dados');
  r = await m.ciclo();
  assert.match(alerta(r), /Recusa simulada\./);
  assert.equal(elementos(r).some(e => e.type === 'a' && 'data-revisar-proposta' in e.props), false, 'outro erro: sem o link');
}));

// ── F5 r1 (Astra): selo no topo também sem versões, sem "Conferir" duplicado no cancelado, tom aplicado; "Ver todos" limpa a busca ──
const spans = (r: unknown) => elementos(r).filter(e => e.type === 'span');
test('F5: contrato sem nenhuma versão mostra o selo "Conferir" no topo, com o tom de alerta', () => comJanela(async () => {
  const painel = { ...dados(), versoes: [], fluxo: { versao_vigente_id: null, versao_em_preparacao_id: null } };
  const { r } = await avisos(painel);
  const caixa = elementos(r).find(e => e.props['data-testid'] === 'selo-contrato');
  assert.ok(caixa, 'selo aparece mesmo sem cabeçalho');
  const s = spans(caixa).find(e => e.props['data-tom'] !== undefined)!;
  assert.equal(texto(s), 'Conferir'); assert.equal(s.props['data-tom'], 'alerta'); assert.equal(s.props.className, 'chipAlerta');
}));

test('F5: cancelado com referência a conferir mostra só "Cancelado" (sem o chip "Conferir"), no tom neutro', () => comJanela(async () => {
  const { r } = await avisos(dadosFonte('COMPLETA', 'COMPLETA', undefined, true));
  const selos = spans(r).filter(e => e.props['data-tom'] !== undefined);
  assert.equal(selos.length, 1); assert.equal(texto(selos[0]), 'Cancelado'); assert.equal(selos[0].props.className, 'badge');
  assert.ok(!spans(r).some(e => texto(e) === 'Conferir'), 'sem o chip duplicado');
}));

test('F5: selo de alerta no cabeçalho usa a classe de alerta; os demais, a neutra', () => comJanela(async () => {
  const { r } = await avisos(dados());
  const s = spans(r).find(e => e.props['data-tom'] !== undefined)!;
  assert.equal(s.props.className, s.props['data-tom'] === 'alerta' ? 'chipAlerta' : 'badge');
}));

test('F5: "Ver todos os contratos" grava a busca atual na aba e na tela, sem reaparecer a busca antiga', () => comJanela(async () => {
  const gravacoes: Array<[string, string]> = [], navegacoes: string[] = [];
  let naAba = 'Helena';
  const aba = { lerBuscaDaAba: () => naAba, guardarBuscaNaAba: (tela: string, termo: string) => { gravacoes.push([tela, termo]); naAba = termo; } };
  const url = { q: 'clienteId=00000000-0000-4000-8000-0000000000c1' };
  const m = montar(url, async () => Response.json({ ok: true, data: [] }), navegacoes, { '@/lib/http/busca-na-aba': aba });
  await m.ciclo();
  const lista = () => elementos(m.render()).find(e => e.type === Lista)!;
  assert.equal(lista().props.clienteId, '00000000-0000-4000-8000-0000000000c1');
  assert.equal(lista().props.buscaInicial, '', 'o link da ficha não traz a busca guardada');
  (lista().props.onLimparCliente as (a: string, b: string) => void)('todas', '');
  assert.deepEqual(gravacoes.splice(0), [['contratos', '']]);
  url.q = 'filtro=todas'; await m.ciclo();
  assert.equal(lista().props.clienteId, null);
  assert.equal(lista().props.buscaInicial, '', 'a busca antiga (Helena) não volta');
  (lista().props.onLimparCliente as (a: string, b: string) => void)('todas', 'Theo');
  assert.deepEqual(gravacoes.splice(0), [['contratos', 'Theo']]);
  assert.ok(navegacoes.every(n => !/Theo|Helena/.test(n)), 'nada do termo vai à URL');
}));
