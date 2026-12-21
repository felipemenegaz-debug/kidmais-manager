import { z } from 'zod';
import { TURNO_MAX_MINUTOS } from './domain.ts';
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
  convidados: 32767,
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

/** Conferências do envio, com mensagem para o buffet. Faixas devolvidas em ordem; quantidade zero é omitida. */
export function validarRegra(i: SalvarRegra): RegraValidada {
  const funcoes = i.funcoes.map((f, ordem) => ({
    chave: normalizarChave(f.rotulo), rotulo: f.rotulo.trim().replace(/\s+/g, ' '), ordem,
    minutosAntes: f.minutosAntes, minutosDepois: f.minutosDepois, valorCentavos: f.valorCentavos ?? null,
  }));
  const vistas = new Set<string>();
  for (const f of funcoes) {
    // r2 (P3-4 do Astra): o banco recusaria com 500/409 (texto com caractere nulo; char_length da chave > 60 depois de
    // virar minúscula, ex.: "İ" vira dois caracteres). Aqui sai antes, como erro do campo.
    if (f.rotulo.includes('\u0000')) throw new RegraInvalida(`O nome de uma função tem um caractere inválido. Digite o nome de novo.`);
    if ([...f.chave].length > LIMITE_NOME_FUNCAO) {
      throw new RegraInvalida(`O nome da função "${f.rotulo}" fica longo demais: use até ${LIMITE_NOME_FUNCAO} letras.`);
    }
    if (f.minutosAntes + f.minutosDepois > FOLGA_MAX_SOMADA) {
      throw new RegraInvalida(`A função "${f.rotulo}" tem ${f.minutosAntes} min antes e ${f.minutosDepois} min depois: somadas, as folgas passam de ${FOLGA_MAX_SOMADA} min e nenhuma festa caberia em um turno de menos de 24 horas. Diminua a folga.`);
    }
    if (vistas.has(f.chave)) throw new RegraInvalida(`A função "${f.rotulo}" aparece duas vezes. Use um nome para cada função.`);
    vistas.add(f.chave);
  }
  const faixas = [...i.faixas].sort((a, b) => a.de - b.de || a.ate - b.ate).map((fx) => {
    if (fx.ate < fx.de) throw new RegraInvalida(`Faixa ${fx.de} a ${fx.ate}: o fim precisa ser maior ou igual ao início.`);
    const usadas = new Set<number>();
    const quantidades: Array<{ chave: string; quantidade: number }> = [];
    let total = 0;
    for (const q of fx.quantidades) {
      if (q.funcao >= funcoes.length) throw new RegraInvalida(`Faixa ${fx.de} a ${fx.ate}: há quantidade para uma função que não existe.`);
      if (usadas.has(q.funcao)) throw new RegraInvalida(`Faixa ${fx.de} a ${fx.ate}: a função "${funcoes[q.funcao].rotulo}" aparece duas vezes.`);
      usadas.add(q.funcao);
      if (q.quantidade === 0) continue;
      total += q.quantidade;
      quantidades.push({ chave: funcoes[q.funcao].chave, quantidade: q.quantidade });
    }
    if (total > LIMITES_REGRA.vagasPorFaixa) {
      throw new RegraInvalida(`Faixa ${fx.de} a ${fx.ate}: no máximo ${LIMITES_REGRA.vagasPorFaixa} vagas por festa (a faixa soma ${total}).`);
    }
    return { de: fx.de, ate: fx.ate, quantidades };
  });
  for (let k = 1; k < faixas.length; k++) {
    const a = faixas[k - 1], b = faixas[k];
    if (b.de <= a.ate) throw new RegraInvalida(`As faixas ${a.de} a ${a.ate} e ${b.de} a ${b.ate} se sobrepõem. Cada número de convidados cabe em uma faixa só.`);
  }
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
