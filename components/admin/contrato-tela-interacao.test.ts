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
