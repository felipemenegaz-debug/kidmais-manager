import { dialogo } from '../JanelaConfirmacao.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import * as modeloOportunidades from '../../lib/oportunidades/modelo.ts';
import * as condicaoPagamento from '../../lib/comercial/condicao-pagamento.ts';
import * as ajusteInicio from '../../lib/agenda/ajuste-inicio.ts';
import * as sondagemVisitas from './sondagem-visitas.ts';
// Observabilidade 6b-1: todo route.ts importa o invólucro rota(); os testes carregam o módulo real (transparente).
import * as rotaObservada from '../../lib/log/rota.ts';
// Observabilidade 6b-2d: worker, Wall-e e modelo.ts do atendimento registram pelo logger; os testes carregam o módulo real.
import * as registroDeLog from '../../lib/log/registro.ts';
// F2 do Wall-e no Essencial: medidor, motivo do silêncio e e-mail do limite, sempre pelos módulos reais.
import * as usoMes from '../../lib/whatsapp/atendimento/uso-mes.ts';
import * as silencio from '../../lib/whatsapp/atendimento/silencio.ts';
import * as silencioCelular from '../../lib/whatsapp/atendimento/silencio-celular.ts';
import * as avisoLimite from '../../lib/whatsapp/atendimento/aviso-limite.ts';
import * as tiposWallE from '../../lib/whatsapp/atendimento/walle/tipos.ts';

/**
 * Renderiza um componente TSX real com hooks isolados, sem DOM (mesma técnica de criacao-financeira.test.ts).
 * Componentes filhos não são expandidos: aparecem como elementos com `type` igual à função injetada.
 */
export type Elemento = { type: unknown; props: Record<string, unknown> & { children?: unknown } };

export function texto(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (Array.isArray(node)) return node.map(texto).join('');
  return typeof node === 'object' ? texto((node as Elemento).props?.children) : String(node);
}

export function elementos(node: unknown): Elemento[] {
  if (Array.isArray(node)) return node.flatMap(elementos);
  if (!node || typeof node !== 'object') return [];
  const e = node as Elemento;
  return [e, ...elementos(e.props?.children)];
}

/** CSS Modules viram o próprio nome da classe. */
export const cssFalso = { default: new Proxy({}, { get: (_alvo, chave) => String(chave) }) };

type Efeito = { indice: number; fn: () => void | (() => void); deps?: readonly unknown[] };

const MODULO_REAL = Symbol('moduloReal');
type ModuloReal = { [MODULO_REAL]: true; arquivo: string; deps: Record<string, unknown> };

/**
 * Dependência carregada do arquivo real (TSX), com os mesmos hooks isolados do componente: os hooks dela usam o mesmo
 * cursor do render do pai. O require fica restrito a react, react/jsx-runtime e às dependências informadas.
 */
export function moduloReal(arquivo: string, deps: Record<string, unknown> = {}): ModuloReal {
  return { [MODULO_REAL]: true, arquivo, deps };
}

const ehModuloReal = (v: unknown): v is ModuloReal => typeof v === 'object' && v !== null && MODULO_REAL in v;

export function carregarComponente(arquivo: string, deps: Record<string, unknown>) {
  const slots: unknown[] = [];
  const depsAnteriores = new Map<number, readonly unknown[] | undefined>();
  const limpezas = new Map<number, () => void>();
  let pendentes: Efeito[] = [];
  let cursor = 0;
  const hooks = {
    useState: (inicial: unknown) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof inicial === 'function' ? (inicial as () => unknown)() : inicial;
      return [slots[i], (v: unknown) => { slots[i] = typeof v === 'function' ? (v as (a: unknown) => unknown)(slots[i]) : v; }];
    },
    useReducer: (redutor: (s: unknown, a: unknown) => unknown, inicial: unknown) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = inicial;
      return [slots[i], (acao: unknown) => { slots[i] = redutor(slots[i], acao); }];
    },
    useRef: (inicial: unknown) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: inicial };
      return slots[i];
    },
    useEffect: (fn: () => void | (() => void), dependencias?: readonly unknown[]) => { pendentes.push({ indice: cursor++, fn, deps: dependencias }); },
    useLayoutEffect: (fn: () => void | (() => void), dependencias?: readonly unknown[]) => { pendentes.push({ indice: cursor++, fn, deps: dependencias }); },
    // Como no React: a mesma função enquanto as dependências não mudam (efeitos que dependem dela não rodam de novo).
    useCallback: (fn: unknown, dependencias?: readonly unknown[]) => {
      const i = cursor++; const antes = slots[i] as { fn: unknown; deps?: readonly unknown[] } | undefined;
      if (antes && dependencias && antes.deps && antes.deps.length === dependencias.length && dependencias.every((d, k) => Object.is(d, antes.deps![k]))) return antes.fn;
      slots[i] = { fn, deps: dependencias }; return fn;
    },
    useId: () => { const i = cursor++; if (!(i in slots)) slots[i] = `:r${i}:`; return slots[i]; },
    useMemo: (fn: () => unknown) => { cursor++; return fn(); },
    createContext: (padrao: unknown) => ({ padrao, Provider: function Provider(props: { children?: unknown }) { return props.children; } }),
    useContext: (ctx: { padrao: unknown }) => ctx.padrao,
    // Armazém externo: lê o valor atual a cada render (a assinatura fica a cargo do teste, que chama render de novo).
    useSyncExternalStore: (_assinar: unknown, ler: () => unknown) => { cursor++; return ler(); },
  };
  const modulo: Record<string, unknown> = {};
  const js = ts.transpileModule(readFileSync(arquivo, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  // Aba fora da troca de host e sem busca guardada na aba, salvo se o teste disser outra coisa.
  // Reserva por e-mail do código (12/11/2026): módulo real, com os mesmos hooks isolados do componente.
  const reservaEmail: Record<string, unknown> = {};
  new Function('require', 'exports', ts.transpileModule(readFileSync('components/identidade/reserva-email.ts', 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText)((id: string) => { assert(id === 'react', `dependência não prevista: ${id}`); return hooks; }, reservaEmail);
  for (const [id, dep] of Object.entries(deps)) {
    if (!ehModuloReal(dep)) continue;
    const exportado: Record<string, unknown> = {};
    const permitidos: Record<string, unknown> = { react: hooks, 'react/jsx-runtime': jsx, ...dep.deps };
    new Function('require', 'exports', ts.transpileModule(readFileSync(dep.arquivo, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText)((pedido: string) => {
      assert(pedido in permitidos, `dependência não prevista em ${dep.arquivo}: ${pedido}`);
      return permitidos[pedido];
    }, exportado);
    deps = { ...deps, [id]: exportado };
  }
  const todos: Record<string, unknown> = { '@/components/JanelaConfirmacao': { dialogo }, react: hooks, 'react/jsx-runtime': jsx, '@/lib/enderecos/cliente': { enderecoFinal: () => false }, '@/lib/http/busca-na-aba': { lerBuscaDaAba: () => '', guardarBuscaNaAba: () => undefined }, '@/components/identidade/reserva-email': reservaEmail, './sondagem-visitas': sondagemVisitas, ...deps };
  todos['@/lib/oportunidades/modelo'] ??= modeloOportunidades;
  // 177 (22/12/2026): o texto do desconto da forma de pagamento sai do módulo real.
  todos['@/lib/comercial/condicao-pagamento'] ??= condicaoPagamento;
  todos['@/lib/agenda/ajuste-inicio'] ??= ajusteInicio;
  todos['@/lib/log/rota'] ??= rotaObservada;
  todos['@/lib/whatsapp/atendimento/uso-mes'] ??= usoMes; todos['./uso-mes.ts'] ??= usoMes;
  todos['@/lib/whatsapp/atendimento/silencio'] ??= silencio; todos['./silencio.ts'] ??= silencio; todos['./silencio-celular.ts'] ??= silencioCelular;
  // Filhos não são expandidos: a tela mostra só o elemento com as props (o medidor tem teste próprio).
  todos['./MedidorUso'] ??= { mostraVolta: () => false, MedidorUso: function MedidorUso() { return null; }, UsoDoMesDetalhe: function UsoDoMesDetalhe() { return null; } };
  // Visitas ao buffet (189): desligada nos testes das outras telas (nenhuma visita, nenhum pedido); as telas dela têm teste próprio.
  for (const p of ['../visitas', '../../visitas']) {
    todos[`${p}/usar-visitas`] ??= { useVisitasDoPainel: () => [] };
    todos[`${p}/VisitaNoPainel`] ??= { blocoVisitasDoDia: () => null, linhaDaVisita: () => null, passoNoFunil: () => null, visitaDoCartao: () => null };
  }
  todos['./aviso-limite.ts'] ??= avisoLimite; todos['./walle/tipos.ts'] ??= tiposWallE;
  for (const id of ['@/lib/log/registro', '../../log/registro.ts', '../../../log/registro.ts']) todos[id] ??= registroDeLog;
  new Function('require', 'exports', js)((id: string) => { assert(id in todos, `dependência não prevista: ${id}`); return todos[id]; }, modulo);

  return {
    modulo,
    render(componente = 'default', props: object = {}) {
      cursor = 0;
      pendentes = [];
      return (modulo[componente] as (p: object) => unknown)(props);
    },
    /** Valores guardados nos hooks (estado e refs), para conferir o que a tela ainda retém. */
    estado: () => [...slots],
    /** Executa os efeitos do último render cujas dependências mudaram. */
    efeitos() {
      for (const efeito of pendentes) {
        const antes = depsAnteriores.get(efeito.indice);
        const mudou = !depsAnteriores.has(efeito.indice) || !efeito.deps || !antes
          || efeito.deps.length !== antes.length || efeito.deps.some((d, i) => !Object.is(d, antes[i]));
        if (!mudou) continue;
        limpezas.get(efeito.indice)?.();
        const limpeza = efeito.fn();
        if (typeof limpeza === 'function') limpezas.set(efeito.indice, limpeza); else limpezas.delete(efeito.indice);
        depsAnteriores.set(efeito.indice, efeito.deps);
      }
    },
    /** Desmonta: roda a limpeza de todos os efeitos ativos, como o React ao tirar o componente da tela. */
    desmontar() {
      for (const limpeza of limpezas.values()) limpeza();
      limpezas.clear();
    },
  };
}

export function achar(arvore: unknown, tipo: unknown, rotulo?: string | RegExp) {
  const encontrado = elementos(arvore).find((e) => e.type === tipo && (rotulo === undefined
    || (typeof rotulo === 'string' ? texto(e) === rotulo || e.props['aria-label'] === rotulo : rotulo.test(texto(e)))));
  assert(encontrado, `elemento não encontrado: ${String(tipo)} ${String(rotulo ?? '')}`);
  return encontrado;
}

export function talvez(arvore: unknown, tipo: unknown, rotulo: string) {
  return elementos(arvore).find((e) => e.type === tipo && (texto(e) === rotulo || e.props['aria-label'] === rotulo));
}

export const tique = () => new Promise((resolve) => setImmediate(resolve));
