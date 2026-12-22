import { lerValorEmReais } from './dinheiro.ts';
import { CONVIDADOS_MAX, faixaAberta, textoFaixa, textoFaixaConvidados } from './faixa-texto.ts';
import { normalizarChave } from './regra-calculo.ts';
import { conferirFaixas, erroDaFuncao, LIMITES_REGRA, RegraInvalida, salvarRegraSchema, validarRegra, type RegraValidada } from './regra-schema.ts';

/**
 * Formulário da regra de equipe (M02-F1c.3) — regras PURAS da tela, sem React: o que está nos campos vira o envio (com o Até
 * vazio da última faixa gravado como o teto do banco), os erros saem presos ao campo e à faixa a que pertencem, e a prévia
 * recebe só as faixas sem erro. As conferências entre faixas e das funções são as MESMAS do servidor (regra-schema.ts).
 */
export type FuncaoForm = { id: string; rotulo: string; antes: string; depois: string; valor: string };
export type FaixaForm = { id: string; de: string; ate: string; qtd: Record<string, string> };
/** regraId e revisao: a regra que a tela leu (null e 0 = pacote ainda sem regra). */
export type FormRegra = { regraId: string | null; revisao: number; funcoes: FuncaoForm[]; faixas: FaixaForm[] };

/** Só dígitos (r2, P3-3 do QA): "1e1", "0x10", "+5", "1.5" e vazio não são número de campo. */
export const numero = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t.trim()) : NaN);
const cabe = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;

/** O Até lido do banco volta vazio quando a faixa não tem teto. */
export const ateParaCampo = (gravado: number) => (faixaAberta({ ate: gravado }) ? '' : String(gravado));

/** A faixa de maior início (entre as que têm início válido): a única que pode ficar com o Até vazio. */
export function ehUltima(fx: Pick<FaixaForm, 'de'>, faixas: ReadonlyArray<Pick<FaixaForm, 'de'>>) {
  const de = numero(fx.de);
  return cabe(de, CONVIDADOS_MAX) && faixas.every((o) => !cabe(numero(o.de), CONVIDADOS_MAX) || numero(o.de) <= de);
}
const limites = (fx: FaixaForm, faixas: FaixaForm[]) => ({ de: fx.de, ate: fx.ate.trim() === '' && ehUltima(fx, faixas) ? null : fx.ate });
/** "Faixa de 1 a 50 convidados", "Faixa de 51 em diante", "Faixa de 51 a ? convidados". */
export const nomeDaFaixa = (fx: FaixaForm, faixas: FaixaForm[]) => `Faixa ${textoFaixaConvidados(limites(fx, faixas))}`;

/** Início sugerido ao adicionar uma faixa: depois da última; vazio quando a última não tem teto (não há "depois"). */
export function inicioDaProxima(faixas: FaixaForm[]) {
  if (faixas.some((fx) => ehUltima(fx, faixas) && (fx.ate.trim() === '' || numero(fx.ate) >= CONVIDADOS_MAX))) return '';
  return String(faixas.reduce((m, fx) => Math.max(m, numero(fx.ate) || 0), 0) + 1);
}

/** Erro preso a um campo: alvo = id da função ou da faixa; campo = o nome do campo ou "qtd-<id da função>". */
export type ErroDeCampo = { alvo: string; campo: string; texto: string };
type Envio = { pacoteId: string; regraId: string | null; revisao: number; funcoes: Array<{ rotulo: string; minutosAntes: number; minutosDepois: number; valorCentavos: number | null }>;
  faixas: Array<{ de: number; ate: number; quantidades: Array<{ funcao: number; quantidade: number }> }> };
export type Conferencia = {
  /** Na ordem dos campos na tela (o primeiro recebe o foco ao salvar). No máximo um por campo. */
  erros: ErroDeCampo[];
  /** O que vai ao servidor; null enquanto houver erro. */
  envio: Envio | null;
  /** Regra só com as faixas sem erro, para a prévia; null com erro em alguma função (as faixas dependem delas). */
  previa: RegraValidada | null;
};

export function conferirFormulario(pacoteId: string, f: FormRegra, veValores: boolean): Conferencia {
  const erros: ErroDeCampo[] = [];
  const vistas = new Set<string>();
  const funcoes: Envio['funcoes'] = f.funcoes.map((fn) => {
    const erro = (campo: string, texto: string) => erros.push({ alvo: fn.id, campo, texto });
    const nome = fn.rotulo.trim() || 'Função sem nome', chave = normalizarChave(fn.rotulo);
    const antes = numero(fn.antes), depois = numero(fn.depois);
    const folga = LIMITES_REGRA.folgaMinutos, antesOk = cabe(antes, folga), depoisOk = cabe(depois, folga);
    // A conferência compartilhada só recebe folgas legíveis; com uma folga ilegível ela ainda confere o nome.
    const comum = erroDaFuncao({ chave, rotulo: fn.rotulo.trim().replace(/\s+/g, ' '), minutosAntes: antesOk && depoisOk ? antes : 0, minutosDepois: antesOk && depoisOk ? depois : 0 }, vistas);
    if (!chave) erro('rotulo', 'Dê um nome a cada função (ex.: Monitor, Garçom).');
    else if (comum?.campo === 'rotulo') erro('rotulo', comum.texto);
    if (!antesOk) erro('antes', `${nome}: a folga antes vai de 0 a ${folga} minutos.`);
    if (!depoisOk) erro('depois', `${nome}: a folga depois vai de 0 a ${folga} minutos.`);
    else if (comum?.campo === 'depois') erro('depois', comum.texto);
    if (chave) vistas.add(chave);
    let valorCentavos: number | null = null;
    if (veValores) {
      const v = lerValorEmReais(fn.valor);
      if (v.ok) valorCentavos = v.centavos; else erro('valor', `${nome}: ${v.erro}`);
    }
    return { rotulo: fn.rotulo, minutosAntes: antes, minutosDepois: depois, valorCentavos };
  });
  const funcoesOk = erros.length === 0;

  // Limites entre as faixas: a tela só passa as que têm início; Até ilegível vai como null (o erro dele sai abaixo).
  const comInicio = f.faixas.filter((fx) => cabe(numero(fx.de), CONVIDADOS_MAX));
  const lerAte = (fx: FaixaForm) => (fx.ate.trim() === '' ? CONVIDADOS_MAX : cabe(numero(fx.ate), CONVIDADOS_MAX) ? numero(fx.ate) : null);
  const entreFaixas = new Map(conferirFaixas(comInicio.map((fx) => ({ de: numero(fx.de), ate: lerAte(fx) }))).map((e) => [comInicio[e.indice].id, e]));
  const validas: Envio['faixas'] = [];
  for (const fx of f.faixas) {
    const antes = erros.length;
    const erro = (campo: string, texto: string) => erros.push({ alvo: fx.id, campo, texto });
    const nome = `Faixa ${textoFaixa(limites(fx, f.faixas))}`;
    const de = numero(fx.de), fim = lerAte(fx), entre = entreFaixas.get(fx.id);
    if (fx.de.trim() === '') erro('de', `${nome}: preencha o De.`);
    else if (!cabe(de, CONVIDADOS_MAX)) erro('de', `${nome}: o De é um número inteiro de convidados, até ${CONVIDADOS_MAX}.`);
    else if (entre?.campo === 'de') erro('de', entre.texto);
    if (fim === null) erro('ate', `${nome}: o Até é um número inteiro de convidados, até ${CONVIDADOS_MAX}.`);
    else if (entre?.campo === 'ate') erro('ate', entre.texto);
    const quantidades: Envio['faixas'][number]['quantidades'] = [];
    let total = 0;
    for (const [i, fn] of f.funcoes.entries()) {
      const t = fx.qtd[fn.id] ?? '';
      if (t.trim() === '') continue;
      const q = numero(t), max = LIMITES_REGRA.quantidadePorFuncao, teto = LIMITES_REGRA.vagasPorFaixa;
      if (!cabe(q, max)) { erro(`qtd-${fn.id}`, `${nome}: a quantidade de ${fn.rotulo.trim() || 'cada função'} vai de 0 a ${max}.`); continue; }
      if (total <= teto && total + q > teto) erro(`qtd-${fn.id}`, `${nome}: no máximo ${teto} vagas por festa, somando todas as funções.`);
      total += q;
      quantidades.push({ funcao: i, quantidade: q });
    }
    if (erros.length === antes && fim !== null) validas.push({ de, ate: fim, quantidades });
  }

  const conferir = (faixas: Envio['faixas']) => {
    const envio: Envio = { pacoteId, regraId: f.regraId, revisao: f.revisao, funcoes, faixas };
    const lido = salvarRegraSchema.safeParse(envio);
    if (!lido.success) throw new RegraInvalida('Confira os campos: há algum número fora do limite.');
    return { envio, regra: validarRegra(lido.data) };
  };
  if (!funcoesOk) return { erros, envio: null, previa: null };
  try {
    const { envio, regra } = conferir(validas);
    return { erros, envio: erros.length ? null : envio, previa: regra };
  } catch (e) {
    // Rede de segurança: o que só a conferência inteira pega aparece como erro do formulário, sem campo.
    if (!(e instanceof RegraInvalida)) throw e;
    return { erros: [...erros, { alvo: '', campo: '', texto: e.message }], envio: null, previa: null };
  }
}

/** Erro da faixa em que estes convidados cairiam, para a prévia explicar por que não calcula (null = nenhuma faixa com erro os inclui). */
export function erroDaFaixaCom(convidados: number, faixas: FaixaForm[], erros: ErroDeCampo[]) {
  for (const fx of faixas) {
    const erro = erros.find((e) => e.alvo === fx.id);
    if (!erro) continue;
    // Até em branco ou ilegível: a faixa iria, no máximo, até a véspera do início da seguinte.
    const a = numero(fx.de) || 0;
    const b = Number.isNaN(numero(fx.ate)) ? Math.min(...faixas.map((o) => numero(o.de)).filter((n) => n > a).map((n) => n - 1), Infinity) : numero(fx.ate);
    if (Math.min(a, b) <= convidados && convidados <= Math.max(a, b)) return erro.texto;
  }
  return null;
}
