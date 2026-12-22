import { z } from 'zod';
import { TURNO_MAX_MINUTOS } from './domain.ts';
import { CONVIDADOS_MAX, textoFaixa } from './faixa-texto.ts';
import { normalizarChave, type Regra } from './regra-calculo.ts';

/**
 * Regra de equipe por pacote (M02-F1c.1): o que a tela envia ao salvar e as conferências que o banco não expressa sozinho
 * (nomes repetidos, quantidade de uma função que não existe, teto de vagas). As faixas sem sobreposição também ficam no
 * banco (EXCLUDE da 169); aqui a mensagem sai antes, em linguagem do buffet.
 */

export const LIMITES_REGRA = {
  funcoes: 20,
  faixas: 20,
  /** Teto de vagas que uma faixa cria de uma vez ao aplicar a sugestão (soma das quantidades). */
  vagasPorFaixa: 60,
  quantidadePorFuncao: 99,
  folgaMinutos: 720,
  /** Também é o teto gravado na faixa sem teto ("51 em diante", lib/equipe/faixa-texto.ts). */
  convidados: CONVIDADOS_MAX,
  valorCentavos: 99999999,
} as const;

const uuid = z.string().uuid().transform((v) => v.toLowerCase());
const inteiro = (min: number, max: number) => z.number().int().min(min).max(max);

const funcaoSchema = z.object({
  rotulo: z.string().trim().min(1).max(60),
  minutosAntes: inteiro(0, LIMITES_REGRA.folgaMinutos).default(60),
  minutosDepois: inteiro(0, LIMITES_REGRA.folgaMinutos).default(60),
  /** Só a Gestão envia valor. undefined = não mexe (não chega aqui de quem não é Gestão: o serviço recusa antes). */
  valorCentavos: z.union([inteiro(0, LIMITES_REGRA.valorCentavos), z.null()]).optional(),
}).strict();

const faixaSchema = z.object({
  de: inteiro(0, LIMITES_REGRA.convidados),
  ate: inteiro(0, LIMITES_REGRA.convidados),
  /** Quantidade por função, pela posição da função na lista (rótulo é editável; a posição é estável dentro do envio). */
  quantidades: z.array(z.object({ funcao: inteiro(0, LIMITES_REGRA.funcoes - 1), quantidade: inteiro(0, LIMITES_REGRA.quantidadePorFuncao) }).strict())
    .max(LIMITES_REGRA.funcoes),
}).strict();

export const salvarRegraSchema = z.object({
  pacoteId: uuid,
  /**
   * Regra que a tela viu (id do cabeçalho); null ou ausente quando o pacote ainda não tinha regra. M02-F1c.4 r2 (P2-2 do Astra):
   * a revisão sozinha não identifica a regra, porque duas revisões do pacote podem ter regras diferentes com o mesmo número.
   */
  regraId: uuid.nullable().optional(),
  /** Revisão que a tela viu: 0 quando o pacote ainda não tinha regra. */
  revisao: inteiro(0, 2147483647),
  funcoes: z.array(funcaoSchema).max(LIMITES_REGRA.funcoes),
  faixas: z.array(faixaSchema).max(LIMITES_REGRA.faixas),
}).strict();

export type SalvarRegra = z.infer<typeof salvarRegraSchema>;

export type RegraValidada = {
  funcoes: Array<{ chave: string; rotulo: string; ordem: number; minutosAntes: number; minutosDepois: number; valorCentavos: number | null }>;
  faixas: Array<{ de: number; ate: number; quantidades: Array<{ chave: string; quantidade: number }> }>;
};

export class RegraInvalida extends Error {}

/** CHECK kidmais169_funcoes_textos_check: char_length(chave) BETWEEN 1 AND 60 (em caracteres, não em unidades UTF-16). */
export const LIMITE_NOME_FUNCAO = 60;
/**
 * r2 (P2-1 do Astra): folga somada que NUNCA cabe numa vaga. A vaga precisa durar menos de 24 h para o comando da F1
 * (24 h exatas viram horas iguais, turno vazio; mais que isso o CHECK da 167 recusa) e a festa dura ao menos 1 min, então
 * antes + depois + 1 < 24 h. Folga que só estoura com festa longa é aviso da prévia, não recusa.
 */
export const FOLGA_MAX_SOMADA = TURNO_MAX_MINUTOS - 2;

/** Conferência de uma função (com a chave já normalizada), dizendo o campo. A mesma na tela (junto do campo) e no servidor. */
export function erroDaFuncao(f: { chave: string; rotulo: string; minutosAntes: number; minutosDepois: number }, vistas: ReadonlySet<string>): { campo: 'rotulo' | 'depois'; texto: string } | null {
  // r2 (P3-4 do Astra): o banco recusaria com 500/409 (texto com caractere nulo; char_length da chave > 60 depois de
  // virar minúscula, ex.: "İ" vira dois caracteres). Aqui sai antes, como erro do campo.
  if (f.rotulo.includes('\u0000')) return { campo: 'rotulo', texto: 'O nome de uma função tem um caractere inválido. Digite o nome de novo.' };
  if ([...f.chave].length > LIMITE_NOME_FUNCAO) {
    return { campo: 'rotulo', texto: `O nome da função "${f.rotulo}" fica longo demais: use até ${LIMITE_NOME_FUNCAO} letras.` };
  }
  if (f.minutosAntes + f.minutosDepois > FOLGA_MAX_SOMADA) {
    return { campo: 'depois', texto: `A função "${f.rotulo}" tem ${f.minutosAntes} min antes e ${f.minutosDepois} min depois: somadas, as folgas passam de ${FOLGA_MAX_SOMADA} min e nenhuma festa caberia em um turno de menos de 24 horas. Diminua a folga.` };
  }
  if (vistas.has(f.chave)) return { campo: 'rotulo', texto: `A função "${f.rotulo}" aparece duas vezes. Use um nome para cada função.` };
  return null;
}

export type ErroDeFaixa = { indice: number; campo: 'de' | 'ate'; texto: string };
/**
 * Conferência dos limites das faixas entre si (M02-F1c.3), a mesma na tela e no servidor: só a faixa de maior início pode ficar
 * sem teto, o fim não vem antes do início e nenhuma começa dentro de outra. No máximo um erro por faixa, do menor início para
 * o maior. ate null = o Até não é um número (a tela já avisou): conta para saber qual é a última, e nada mais.
 */
export function conferirFaixas(faixas: Array<{ de: number; ate: number | null }>): ErroDeFaixa[] {
  const ordem = faixas.map((f, indice) => ({ ...f, indice })).sort((a, b) => a.de - b.de || (a.ate ?? CONVIDADOS_MAX) - (b.ate ?? CONVIDADOS_MAX));
  const erros: ErroDeFaixa[] = [];
  let anterior: { de: number; ate: number } | null = null;
  for (const [k, { de, ate, indice }] of ordem.entries()) {
    if (ate === null) continue;
    if (ate === CONVIDADOS_MAX && k < ordem.length - 1) {
      erros.push({ indice, campo: 'ate', texto: `Faixa ${textoFaixa({ de, ate: '' })}: preencha o Até. Só a última faixa pode ficar sem ele.` });
    } else if (ate < de) {
      erros.push({ indice, campo: 'ate', texto: `Faixa ${textoFaixa({ de, ate })}: o fim precisa ser maior ou igual ao início.` });
    } else if (anterior && de <= anterior.ate) {
      erros.push({ indice, campo: 'de', texto: `As faixas ${textoFaixa(anterior)} e ${textoFaixa({ de, ate })} se sobrepõem. Cada número de convidados cabe em uma faixa só.` });
    } else anterior = { de, ate };
  }
  return erros;
}

/** Conferências do envio, com mensagem para o buffet. Faixas devolvidas em ordem; quantidade zero é omitida. */
export function validarRegra(i: SalvarRegra): RegraValidada {
  const funcoes = i.funcoes.map((f, ordem) => ({
    chave: normalizarChave(f.rotulo), rotulo: f.rotulo.trim().replace(/\s+/g, ' '), ordem,
    minutosAntes: f.minutosAntes, minutosDepois: f.minutosDepois, valorCentavos: f.valorCentavos ?? null,
  }));
  const vistas = new Set<string>();
  for (const f of funcoes) {
    const erro = erroDaFuncao(f, vistas);
    if (erro) throw new RegraInvalida(erro.texto);
    vistas.add(f.chave);
  }
  const [erroFaixa] = conferirFaixas(i.faixas);
  if (erroFaixa) throw new RegraInvalida(erroFaixa.texto);
  const faixas = [...i.faixas].sort((a, b) => a.de - b.de || a.ate - b.ate).map((fx) => {
    const nome = `Faixa ${textoFaixa(fx)}`;
    const usadas = new Set<number>();
    const quantidades: Array<{ chave: string; quantidade: number }> = [];
    let total = 0;
    for (const q of fx.quantidades) {
      if (q.funcao >= funcoes.length) throw new RegraInvalida(`${nome}: há quantidade para uma função que não existe.`);
      if (usadas.has(q.funcao)) throw new RegraInvalida(`${nome}: a função "${funcoes[q.funcao].rotulo}" aparece duas vezes.`);
      usadas.add(q.funcao);
      if (q.quantidade === 0) continue;
      total += q.quantidade;
      quantidades.push({ chave: funcoes[q.funcao].chave, quantidade: q.quantidade });
    }
    if (total > LIMITES_REGRA.vagasPorFaixa) {
      throw new RegraInvalida(`${nome}: no máximo ${LIMITES_REGRA.vagasPorFaixa} vagas por festa (a faixa soma ${total}).`);
    }
    return { de: fx.de, ate: fx.ate, quantidades };
  });
  return { funcoes, faixas };
}

/** Regra gravada → entrada do cálculo puro. */
export function regraParaCalculo(pacoteId: string, r: RegraValidada): Regra {
  return {
    pacoteId,
    funcoes: r.funcoes.map((f) => ({ chave: f.chave, rotulo: f.rotulo, minutosAntes: f.minutosAntes, minutosDepois: f.minutosDepois, valorCentavos: f.valorCentavos })),
    faixas: r.faixas,
  };
}
