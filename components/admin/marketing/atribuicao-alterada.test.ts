import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { carregarModulo } from '../../../lib/acessos/teste-carregador.ts';
import { carregarComponente, cssFalso, elementos } from '../teste-componente.ts';
import * as evento from './atribuicao-alterada.ts';
import * as origemAnuncio from '../../../lib/marketing/origem-anuncio.ts';

// Origem e campanha salvas na fila ("Origem e campanha") ou na conversão ("Para completar os números"): todos os
// painéis da página de Marketing que leem a atribuição recarregam juntos.

/** React mínimo: estado inicial, efeitos guardados para o teste rodar depois de "montar". */
function reactFalso() {
  const efeitos: Array<() => void | (() => void)> = [];
  const react = {
    useState: (v: unknown) => [typeof v === 'function' ? (v as () => unknown)() : v, () => undefined],
    useRef: (v: unknown) => ({ current: v }), useCallback: (f: unknown) => f, useMemo: (f: () => unknown) => f(), useId: () => 'id',
    useEffect: (fn: () => void | (() => void)) => { efeitos.push(fn); }, useLayoutEffect: (fn: () => void | (() => void)) => { efeitos.push(fn); },
  };
  return { react, montar: () => { const limpezas = efeitos.splice(0).map((fn) => fn()); return () => limpezas.forEach((l) => typeof l === 'function' && l()); } };
}

/** Monta os painéis da página de Marketing que leem a atribuição; cada recarga fica registrada pelo nome. */
function paginaDeMarketing() {
  const recargas: string[] = [];
  const { react, montar } = reactFalso();
  const useMarketing = (url: string | null) => ({ dados: null, dadosDe: null, falha: null, carregando: false, setDados: () => undefined,
    recarregar: () => recargas.push(String(url).replace(/\?.*$/, '') + (String(url).includes('?resumo') ? '?resumo' : '')) });
  const comum = { useMarketing, EstadoCarga: () => null, CabecalhoMarketing: () => null, enviarMarketing: async () => ({}) };
  const dubles = { react, comum, 'marketing.module.css': {}, 'oportunidades.module.css': {}, 'next/link': 'a', OrigemPainel: () => null };
  const fila = carregarModulo('components/admin/marketing/FilaComercial.tsx', { ...dubles, PropostaPedido: () => null });
  const conversao = carregarModulo('components/admin/marketing/ConversaoCampanha.tsx', dubles);
  const visao = carregarModulo('components/admin/marketing/MarketingVisao.tsx', { ...dubles, FilaComercial: () => null, ConversaoCampanha: () => null,
    RelatorioFunil: () => null, AtribuicaoExplicada: { AtribuicaoExplicada: () => null } });
  const funil = carregarModulo('components/admin/oportunidades/RelatorioFunil.tsx', { ...dubles, '../marketing/comum': comum });
  (fila.default as () => unknown)();
  (fila.ResumoComercial as () => unknown)();
  (conversao.default as (p: unknown) => unknown)({ consulta: '', origens: [] });
  (visao.default as () => unknown)();
  (funil.default as (p: unknown) => unknown)({ consulta: '', origens: [] });
  const desmontar = montar();
  return { recargas, desmontar };
}

const TODOS = ['/api/admin/marketing/followup', '/api/admin/marketing/followup?resumo', '/api/admin/marketing/conversao',
  '/api/admin/marketing/resumo', '/api/admin/marketing/funil'];

/** OrigemPainel real, salvando como nos dois pontos de edição. */
async function salvarOrigem(alvoTipo: string, alvoId: string, enviados: unknown[]) {
  const dados = { vigente: null, historico: [], campanhas: [{ id: 'c1', nome: 'Dezembro' }],
    origens: [{ codigo: 'INSTAGRAM', rotulo: 'Instagram', ativa: true, ordem: 1, personalizada: false }] };
  const h = carregarComponente('components/admin/marketing/OrigemPainel.tsx', {
    '@/lib/marketing/apresentacao': { dataHoraBr: (v: string) => v }, '@/lib/marketing/origem-anuncio': origemAnuncio, './marketing.module.css': cssFalso, './atribuicao-alterada': evento,
    './comum': { useMarketing: () => ({ dados, falha: null, carregando: false, recarregar: () => undefined }),
      enviarMarketing: async (_u: string, corpo: unknown) => { enviados.push(corpo); return {}; } },
  });
  const render = () => h.render('default', { alvoTipo, alvoId });
  (elementos(render()).find((e) => e.type === 'button')!.props.onClick as () => void)();
  (elementos(render()).find((e) => e.type === 'select' && e.props.required)!.props.onChange as (e: unknown) => void)({ target: { value: 'INSTAGRAM' } });
  await (elementos(render()).find((e) => e.type === 'form')!.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
}

test('origem salva na fila e em "Para completar os números": fila, resumos, conversão e funil recarregam juntos', async () => {
  const anterior = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = new EventTarget();
  try {
    const { recargas, desmontar } = paginaDeMarketing();
    assert.deepEqual(recargas, [], 'montar não recarrega nada');
    const enviados: unknown[] = [];
    // 1) Cartão da fila: "Origem e campanha" de uma negociação.
    await salvarOrigem('FECHAMENTO', 'f1', enviados);
    assert.equal(enviados.length, 1);
    assert.deepEqual([...recargas].sort(), [...TODOS].sort());
    // 2) Conversão: "Informar origem e campanha" de um contato sem origem.
    recargas.length = 0;
    await salvarOrigem('CONTATO', 'k5', enviados);
    assert.equal(enviados.length, 2);
    assert.deepEqual([...recargas].sort(), [...TODOS].sort());
    // Desmontada a página, o aviso não chama mais ninguém.
    desmontar();
    recargas.length = 0;
    evento.avisarAtribuicaoAlterada();
    assert.deepEqual(recargas, []);
  } finally {
    (globalThis as { window?: unknown }).window = anterior;
  }
});

test('os dois pontos de edição usam o painel de origem sem recarga própria: o aviso da página faz a recarga', () => {
  const fila = readFileSync('components/admin/marketing/FilaComercial.tsx', 'utf8');
  const conversao = readFileSync('components/admin/marketing/ConversaoCampanha.tsx', 'utf8');
  // Pendências leves (08/12/2026): a fila também passa só o anúncio "Origem salva" e a volta do foco.
  assert.match(fila, /<OrigemPainel alvoTipo=\{item\.tipo\} alvoId=\{item\.id\} aoSalvar=\{aoSalvarOrigem\} aoConflito=\{aoConflitoOrigem\}\/>/);
  const aoSalvarNaFila = fila.match(/const aoSalvarOrigem = \(id:string\) => \{([^}]*)\};/);
  assert(aoSalvarNaFila, 'aoSalvarOrigem da fila definido em uma linha');
  assert.doesNotMatch(aoSalvarNaFila[1], /recarregar/);
  // Fable r9: a conversão passa só o anúncio "Origem salva" e a volta do foco; a recarga continua sendo a do aviso.
  assert.match(conversao, /<OrigemPainel alvoTipo=\{i\.alvoTipo\} alvoId=\{i\.id\} aoSalvar=\{aoSalvarOrigem\} aoConflito=\{aoConflitoOrigem\} \/>/);
  const aoSalvar = conversao.match(/const aoSalvarOrigem = \(\) => \{([^}]*)\};/);
  assert(aoSalvar, 'aoSalvarOrigem definido em uma linha');
  assert.doesNotMatch(aoSalvar[1], /recarregar/);
});

test('sem janela (servidor), avisar e ouvir não fazem nada', () => {
  assert.doesNotThrow(() => evento.avisarAtribuicaoAlterada(null));
  const alvo = new EventTarget();
  let n = 0;
  alvo.addEventListener(evento.EVENTO_ATRIBUICAO_ALTERADA, () => { n++; });
  evento.avisarAtribuicaoAlterada(alvo);
  assert.equal(n, 1);
});

test('"Perdas por motivo e origem" mostra o nome do anúncio da Meta, nunca META_ANUNCIO', () => {
  const dados = { perdas: [{ motivo: 'PRECO', origem: 'META_ANUNCIO', quantidade: 1 }, { motivo: 'PRECO', origem: 'INSTAGRAM', quantidade: 2 }], conversoes: [] };
  const { react } = reactFalso();
  const comum = { useMarketing: () => ({ dados, falha: null, carregando: false, recarregar: () => undefined }), EstadoCarga: () => null };
  const funil = carregarModulo('components/admin/oportunidades/RelatorioFunil.tsx', { react, comum, 'oportunidades.module.css': {} });
  const tela = JSON.stringify((funil.default as (p: unknown) => unknown)({ consulta: '', origens: [{ codigo: 'INSTAGRAM', rotulo: 'Instagram' }] }));
  assert.match(tela, /Anúncio da Meta \(Facebook ou Instagram\)/);
  assert.match(tela, /"Instagram"/);
  assert.doesNotMatch(tela, /"children":"META_ANUNCIO"/);
});
