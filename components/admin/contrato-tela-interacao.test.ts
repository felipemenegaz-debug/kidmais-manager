import test from 'node:test';
import assert from 'node:assert/strict';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from './teste-componente.ts';
import * as contratoUrl from './contrato-url.ts';
import * as contratoTela from './contrato-tela.ts';
import * as versaoReferencia from '../../lib/contratos/versao-referencia.ts';
import * as assinaturaRepeticao from '../../lib/contratos/assinatura-repeticao.ts';
import * as fonteDocumento from '../../lib/contratos/documento/fonte.ts';
import * as futuroOrdem from '../../lib/pagamentos/futuro-ordem.ts';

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

function montar(url: { q: string }, fetchFalso: (u: string, init?: RequestInit) => Promise<Response>, navegacoes: string[] = [], extra: Record<string, unknown> = {}) {
  const tela = carregarComponente('components/admin/ContratoAdmin.tsx', {
    'next/navigation': { useSearchParams: () => new URLSearchParams(url.q), usePathname: () => '/admin/contratos', useRouter: () => ({ push(u: string) { navegacoes.push(`push ${u}`); }, replace(u: string) { navegacoes.push(`replace ${u}`); } }) },
    'next/link': { default: Filho }, './contratos-ux.module.css': cssFalso,
    '@/lib/http/admin-fetch': { adminFetch: fetchFalso, reautenticarSessao: async () => ({ ok: true }) },
    '@/lib/contratos/services/alteracoes': { analisarRevisao: (a: { evento: { pacote: { nome: string } } }, b: { evento: { pacote: { nome: string } } }) => ({ natureza: 'MATERIAL', campos: [{ campo: 'evento.pacote.nome', antes: a.evento.pacote.nome, depois: b.evento.pacote.nome }] }) },
    '@/lib/contratos/assinatura-papel': { versaoConferenciaImportada: () => false, TEXTO_ASSINADO_EM_PAPEL: '' },
    // Aviso da fonte do PDF (plano UX achados Frente C): função real; o botão principal recebe a classe visual.
    '../../lib/contratos/documento/fonte': fonteDocumento, './AdminPrimaryButton': { classePrimaria: 'primario' },
    '@/lib/contratos/documento/formatters': { formatarMoeda: String, formatarFormaPagamento: () => 'A definir', formatarCondicaoPix: String },
    '@/lib/festas/apresentacao': { retornoFestaSeguro: () => null },
    // 124: registro da assinatura do cliente em papel (componente filho, não expandido).
    './RegistrarPapelCliente': { default: Filho, LinhaPapelCliente: Filho },
    './EdicaoFesta': { default: Filho }, './CancelarContratoFesta': { default: Filho },
    './inteligencia/PerguntarKidmais': { ContextoKidmais: Filho }, './PagamentosResumo': { default: Filho },
    './CriarPlanoFinanceiro': { default: Filho }, './criacao-financeira': { contextoCriacao: () => null },
    './ListaContratos': { default: Lista },
    './contrato-url': { ...contratoUrl, opcaoForaDaLista: () => null },
    './contrato-tela': contratoTela, '@/lib/contratos/versao-referencia': versaoReferencia, '@/lib/contratos/assinatura-repeticao': assinaturaRepeticao,
    './ContratoImportado': { default: Filho }, './OrigemHistoricaContrato': { default: Filho }, './importacao/IntegracaoContrato': { default: Filho },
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
    '@/lib/http/admin-fetch': { adminFetch: async () => Response.json({ ok: true, data: { painel } }) },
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
    '@/lib/http/admin-fetch': { adminFetch: async () => Response.json({ ok: false, erro: 'Posição financeira inconsistente.', codigo: 'POSICAO_INCONSISTENTE' }, { status: 409 }) },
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
      '@/lib/http/admin-fetch': { adminFetch: async () => {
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
    assert.ok(elementos(e).some(x => x.type === Filho && x.props.href === '/admin/configuracoes/importar-documentos?documento=contrato'), 'link para o modelo');
  }
  assert.equal((await avisos(dadosFonte('P_X', 'P_X', undefined))).avisos.length, 0, 'resposta sem baseDocumento: não afirma nada');
  const semTela = dadosFonte('P_X', 'P_X', undefined) as Record<string, unknown>; delete semTela.tela;
  assert.equal((await avisos(semTela)).avisos.length, 0, 'resposta sem tela: não afirma nada');
  assert.equal((await avisos(dadosFonte('P_X', 'P_X', KIDMAIS_SEM_MODELO, true))).avisos.length, 0, 'sem alvo: não afirma nada');
}));

test('Frente C UX: botões principais da tela de contratos com a classe visual de botão principal', () => comJanela(async () => {
  const { r } = await avisos(dadosFonte('COMPLETA', 'COMPLETA', KIDMAIS_SEM_MODELO));
  const principais = elementos(r).filter(e => e.type === 'button' && e.props['data-km-primario'] !== undefined);
  assert.ok(principais.some(e => texto(e) === 'Preparar documento'), 'preparação mostra "Preparar documento"');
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
    '@/lib/http/admin-fetch': { adminFetch: async () => Response.json({ ok: true, data: { painel } }) },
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
    '@/lib/http/admin-fetch': { adminFetch: async () => Response.json({ ok: true, data: { painel, papel: 'REPRESENTANTE_AUTORIZADO' } }) },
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
  const assinar = async () => { const r = await m.ciclo(); await (achar(r, 'button', 'Aprovar e assinar pelo buffet').props.onClick as (e: unknown) => Promise<void>)({ currentTarget: null }); };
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
  const visto = { confirmacoes: [] as string[], avisos: [] as string[] };
  return { visto, dialogo: {
    confirmar: async (_t: string, m: string, acao?: () => Promise<void>) => { visto.confirmacoes.push(m); await acao?.(); return true; },
    perguntar: async () => respostas.shift() ?? null,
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

test('F1a: descartar a V2+ envia a edição e o ponteiro vistos; a V1 nativa não oferece descarte', () => comJanela(async () => {
  const A3 = '00000000-0000-4000-8000-0000000000a3';
  const pedidos: { url: string; corpo: Record<string, unknown> }[] = [];
  const d = dialogoGravado(['Mudou de ideia']);
  const m = montar({ q: `contratoId=${ID}` }, async (u: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ ok: true, data: dados() });
    pedidos.push({ url: u, corpo: JSON.parse(String(init.body)) }); return Response.json({ ok: true, data: {} });
  }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
  await clicarAsync(await m.ciclo(), 'Descartar alteração'); await m.ciclo();
  assert.equal(pedidos[0].url, `/api/admin/contratos/versoes/${A3}`);
  assert.deepEqual(pedidos[0].corpo, { acao: 'cancelar_revisao', revisao: 1, motivo: 'Mudou de ideia', esperadoEdicao: { versaoId: A3, revisao: 1, estado: 'EM_ELABORACAO', versaoEmPreparacaoId: A3 } });
  // V1 nativa em preparação (sem origem, sem revisão operacional): só editar ou cancelar a contratação.
  const nativa = { ...dados(), contrato: { id: ID, status: 'AGUARDANDO_ASSINATURA' }, fluxo: { versao_vigente_id: null, versao_em_preparacao_id: B1 }, revisoesOperacionais: [],
    versoes: [{ id: B1, numero_versao: 1, estado_edicao: 'EM_ELABORACAO', status: 'ATIVA', revisao: 1, origem_versao_id: null, documento_revisado_id: null, criado_em: '2026-11-04T10:00:00Z', snapshot: snapshot('Standard', 50) }] };
  const r = await montar({ q: `contratoId=${ID}` }, async () => Response.json({ ok: true, data: nativa })).ciclo();
  assert.equal(elementos(r).some(e => e.type === 'button' && /Cancelar revisão|Descartar alteração/.test(texto(e))), false);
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
    '@/lib/http/admin-fetch': { adminFetch: async (u: string, init?: RequestInit) => { if (init?.method === 'POST') { posts.push(JSON.parse(String(init.body))); return Response.json({ ok: true, data: {} }); } return Response.json({ ok: true, data: comDoc(u.includes(OUTRO) ? OUTRO : ID) }); },
      reautenticarSessao: async (s: string) => { senhas.push(s); await presa; return { ok: true }; } },
  });
  const digitar = (r: unknown, valor: string) => (elementos(r).find(e => e.type === 'input' && e.props.type === 'password')!.props.onChange as (e: unknown) => void)({ target: { value: valor } });
  digitar(await m.ciclo(), 'senha-de-A');
  const operacao = clicarAsync(await m.ciclo(), 'Aprovar e assinar pelo buffet');
  await esperarTiques();
  assert.deepEqual(senhas, ['senha-de-A']);
  url.q = `contratoId=${OUTRO}`; let r = await m.ciclo();
  assert.equal(elementos(r).find(e => e.type === 'input' && e.props.type === 'password')!.props.value, '', 'a senha de A não segue para B');
  digitar(r, 'senha-de-B'); r = await m.ciclo();
  assert.equal(achar(r, 'button', 'Aprovar e assinar pelo buffet').props.disabled, false, 'a reautenticação de A não ocupa B');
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
    '@/lib/http/admin-fetch': { adminFetch, reautenticarSessao: async (s: string) => { senhas.push(s); await presa; return { ok: true }; } },
  });
  const senha = (r: unknown) => elementos(r).find(e => e.type === 'input' && e.props.type === 'password')!.props;
  const digitar = (r: unknown, valor: string) => (senha(r).onChange as (e: unknown) => void)({ target: { value: valor } });
  return { m, url, posts, senhas, soltar: () => soltar(), senha, digitar };
}

test('P2 r4: A → B → A durante a reautenticação — zero POSTs de assinatura, a senha da volta fica e A só é liberado pela operação pendente', () => comJanela(async () => {
  const c = comReautenticacaoPresa();
  c.digitar(await c.m.ciclo(), 'senha-de-A');
  const operacao = clicarAsync(await c.m.ciclo(), 'Aprovar e assinar pelo buffet');
  await esperarTiques();
  assert.deepEqual(c.senhas, ['senha-de-A']);
  c.url.q = `contratoId=${OUTRO}`; await c.m.ciclo();
  c.url.q = `contratoId=${ID}`; let r = await c.m.ciclo();
  assert.equal(c.senha(r).value, '', 'a volta a A começa sem senha');
  c.digitar(r, 'senha-da-volta'); r = await c.m.ciclo();
  // Escolha documentada: a ocupação é do contrato. A operação da primeira visita ainda segura A até terminar.
  assert.equal(achar(r, 'button', 'Aprovar e assinar pelo buffet').props.disabled, true, 'A segue ocupado enquanto a operação anterior não termina');
  c.soltar(); await operacao; r = await c.m.ciclo();
  assert.deepEqual(c.posts, [], 'a assinatura da primeira visita não é enviada');
  assert.equal(c.senha(r).value, 'senha-da-volta', 'a senha da visita atual não é apagada');
  assert.equal(alerta(r), '');
  assert.equal(achar(r, 'button', 'Aprovar e assinar pelo buffet').props.disabled, false, 'terminada a operação anterior, A fica livre');
}));

test('P2 r4: sair da tela durante a reautenticação — zero POSTs de assinatura', () => comJanela(async () => {
  const c = comReautenticacaoPresa();
  c.digitar(await c.m.ciclo(), 'senha-de-A');
  const operacao = clicarAsync(await c.m.ciclo(), 'Aprovar e assinar pelo buffet');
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

test('P2 r2: resposta atrasada depois de trocar de contrato não recarrega nem mostra erro na tela do outro', () => comJanela(async () => {
  for (const falha of ['recusa', 'rede'] as const) {
    const url = { q: `contratoId=${ID}` }; const leituras = { [ID]: 0, [OUTRO]: 0 } as Record<string, number>;
    let soltar!: () => void; const pendente = new Promise<void>(r => { soltar = r; });
    const d = dialogoGravado(['Mudou de ideia']);
    const m = montar(url, async (u: string, init?: RequestInit) => {
      if (init?.method !== 'POST') {
        const id = u.includes(OUTRO) ? OUTRO : ID; leituras[id]++;
        return Response.json({ ok: true, data: { ...dados(), contrato: { id, status: 'ASSINADO' } } });
      }
      await pendente;
      if (falha === 'rede') throw new Error('Falha de rede atrasada.');
      return Response.json({ ok: false, erro: 'Recusa atrasada.', codigo: 'MUDOU_DESDE_A_TELA' }, { status: 409 });
    }, [], { '@/components/JanelaConfirmacao': { dialogo: d.dialogo } });
    const operacao = clicarAsync(await m.ciclo(), 'Descartar alteração');
    await tique();
    url.q = `contratoId=${OUTRO}`; await m.ciclo();
    assert.equal(leituras[OUTRO], 1);
    const antes = leituras[ID];
    soltar(); await operacao; const r = await m.ciclo();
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
