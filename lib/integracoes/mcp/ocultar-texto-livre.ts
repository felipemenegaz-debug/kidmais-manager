import { normalizarParaPrivacidade, ocultarDadosPessoais } from '../../whatsapp/atendimento/core.ts';

/**
 * Texto livre que sai para o assistente pelo MCP (follow-up e conversão por campanha). Regra (Astra r6): ocultar por
 * padrão, liberar por exceção. Em ordem:
 * 1. E-mail inteiro: qualquer trecho com "@" (com dígitos antes ou depois) e a grafia "arroba ... ponto com" viram um só
 *    marcador. Nenhum "@" sai.
 * 2. RG identificado por rótulo e CEP com rótulo, como antes.
 * 3. Toda sequência numérica que some 8 dígitos ou mais sai. Os grupos de dígitos de uma sequência se unem por hífen,
 *    barra, parênteses ou "+" (no máximo um espaço de cada lado do sinal), por ponto colado ("3456.7890") ou com espaço
 *    antes ("3456 . 7890") ou por um espaço; vírgula, ponto colado seguido de espaço (fim de frase), ponto e vírgula, dois-pontos, quebra de linha, letra e qualquer outro
 *    sinal separam. O marcador é "[documento omitido]" na forma de CPF ou CNPJ, "[CEP omitido]" na forma 00000-000 e
 *    "[telefone omitido]" no resto (número de pedido inclusive).
 * Exceções fechadas, que ficam à vista e não entram em sequência nenhuma: data (dd/mm, dd/mm/aa, dd/mm/aaaa, dd-mm-aaaa,
 * dd.mm.aaaa e aaaa-mm-dd), hora (10:30, 10:30:00, 14h, 14h30) e valor em reais ("R$" na frente ou "reais" depois, com
 * milhar e centavos). Exceção logo depois de dígito (colada ou por junção, espaço inclusive) ou colada a dígito depois
 * por hífen, ponto ou barra não vale: entra na sequência ("3456-7890/04/12" e "789 09/9 9876" saem inteiros).
 * Fronteira: o último grupo de 1 a 3 dígitos seguido de espaço e de uma palavra de quantidade ("2 adultos", "5 anos",
 * "15 convidados") é a quantidade e fica, desde que o que sobra antes ainda some 8 dígitos (e saia); senão sai tudo.
 * Números curtos (menos de 8 dígitos somados) ficam. Depois, o ocultador do Wall-e (nomes, endereço, nascimento).
 * O Wall-e segue com o ocultador dele: estas regras valem só para o canal do assistente.
 */
const TELEFONE = '[telefone omitido]';
const DOCUMENTO = '[documento omitido]';
const EMAIL = '[e-mail omitido]';
const CEP = '[CEP omitido]';
const digitos = (t: string) => t.replace(/\D/g, '').length;

// Indicador de número ("nº", "n°", "número") antes ou depois dos dois-pontos. O número termina no fim do RG: em grupos
// de três (ponto ou espaço) ou corrido, com o dígito verificador opcional; o que vem depois ("2 adultos") fica.
const N_RG = '(?:n[º°o.]\\s*|n[úu]mero\\s*)?';
const RG = new RegExp(
  '(?<![\\p{L}\\p{N}])((?:RG|R\\.G\\.|registro geral|(?:carteira|c[ée]dula|documento|n[úu]mero) de identidade|identidade)' +
    `\\s*${N_RG}[:\\-–]?\\s*${N_RG})` +
    '((?:[A-Za-z]{2}[\\s-]?)?(?:\\d{1,3}(?:[.\\s]\\d{3}){1,3}|\\d{5,13})(?:-?[\\dXx](?![\\p{N}]))?)(?![\\p{L}\\p{N}])',
  'giu',
);
// E-mail: o trecho inteiro em volta do "@", com letras, dígitos e . _ % + -; "@" sozinho também sai.
const EMAIL_ARROBA = /[\p{L}\p{N}._%+-]*@(?:[\p{L}\p{N}._%+-]*[\p{L}\p{N}_%+-])?/gu;
const EMAIL_POR_EXTENSO = /[\p{L}\p{N}._-]+\s*[([]?\s*arroba\s*[)\]]?\s*[\p{L}\p{N}-]+\s*(?:ponto|\.)\s*(?:com|net|org|br)(?:\s*(?:ponto|\.)\s*br)?(?![\p{L}])/giu;
const CEP_ROTULO = /(?<![\p{L}])CEP:?\s*\d{5}-?\d{3}(?!\d)/giu;

// Junção de uma sequência numérica: hífen, barra, parênteses ou "+" (até dois sinais, com no máximo um espaço de cada
// lado), ponto colado ("3456.7890") ou com espaço antes ("3456 . 7890"), ou um espaço só. Ponto colado ao número e
// seguido de espaço (". ") é fim de frase e separa.
const JUNCAO = String.raw`(?:[ \t]?[-/+()]{1,2}[ \t]?|[-./+()]{1,2}|[ \t](?:\.[ \t]?)?)`;

// Exceções. Nenhuma começa logo depois de um dígito (colada, por dois-pontos ou por uma junção, espaço inclusive: o
// número antes leva a exceção junto para a sequência) nem termina colada a outro dígito por hífen, ponto, barra ou
// dois-pontos. Depois de uma exceção, um espaço e um número, o número é avaliado sozinho.
const ANTES_LIVRE = String.raw`(?<!\p{N}(?:${JUNCAO}|:)?)`;
const DEPOIS_LIVRE = String.raw`(?!\p{N}|[-./:]\p{N})`;
const DIA = String.raw`(?:0?[1-9]|[12]\d|3[01])`;
const MES = String.raw`(?:0?[1-9]|1[0-2])`;
const DATA = String.raw`${DIA}\/${MES}(?:\/(?:\d{4}|\d{2}))?|${DIA}-${MES}-\d{4}|${DIA}\.${MES}\.\d{4}|(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])`;
const HORA = String.raw`(?:[01]?\d|2[0-3])(?::[0-5]\d(?::[0-5]\d)?|h(?:[0-5]\d)?)`;
const VALOR = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+,\d{1,2}`;
// "R$ 34567890" é valor; "R$ 3456 7890" não (o número inteiro sem casas não pode continuar em outro grupo).
const REAIS = String.raw`R\$[ \t]?(?:(?:${VALOR})(?!\p{N}|[.,]\p{N})|\d+(?!\p{N}|[.,]\p{N}|${JUNCAO}\p{N}))`;
// Antes de "reais", o número não pode continuar outro grupo de dígitos (por junção, espaço ou vírgula colada):
// "3456 7890 reais" sai.
const VALOR_REAIS = String.raw`(?<!\p{N}(?:${JUNCAO}|,)?)(?:${VALOR}|\d+)(?=[ \t]?reais(?!\p{L}))`;
export const EXCECOES_VISIVEIS = new RegExp(
  String.raw`${REAIS}|${VALOR_REAIS}|${ANTES_LIVRE}(?:${DATA}|${HORA})${DEPOIS_LIVRE}`,
  'giu',
);

// Sequência numérica: grupos de dígitos unidos pela JUNCAO. "+" e "(" logo antes e ")" logo depois entram junto.
const SEQUENCIA = new RegExp(String.raw`(?:\+[ \t]?)?(?:\([ \t]?)?\d+(?:${JUNCAO}\d+)*\)?`, 'gu');
const QUANTIDADE_DEPOIS = /^[ \t]+(?:adult[oa]s?|crian[çc]as?|convidad[oa]s?|pessoas?|anos?|m[eê]s|meses|dias?|horas?|minutos?|semanas?|mesas?|lugar(?:es)?|kits?|unidades?|vagas?|pacotes?|parcelas?|vez(?:es)?|itens|item)(?![\p{L}\p{N}])/iu;
const ULTIMO_GRUPO_CURTO = new RegExp(String.raw`^([\s\S]*\d)(${JUNCAO})(\d{1,3})$`, 'u');
const MIN_DIGITOS = 8;

function marcadorDa(sequencia: string) {
  const nucleo = sequencia.replace(/^\+?[ \t]*\(?[ \t]*/, '').replace(/[ \t]*\)$/, '');
  if (/^\d{3}[. ]?\d{3}[. ]?\d{3}[-. ]?\d{2}$/.test(nucleo) || /^\d{2}[. ]?\d{3}[. ]?\d{3}[/ ]?\d{4}[-. ]?\d{2}$/.test(nucleo)) return DOCUMENTO;
  if (/^\d{5}-\d{3}$/.test(nucleo)) return CEP;
  return TELEFONE;
}

function ocultarSequencias(texto: string) {
  return texto.replace(SEQUENCIA, (todo: string, pos: number, origem: string) => {
    let seq = todo, resto = '';
    // ")" final sem "(" correspondente na sequência não é dela.
    if (seq.endsWith(')') && (seq.match(/\(/g)?.length ?? 0) < (seq.match(/\)/g)?.length ?? 0)) { seq = seq.slice(0, -1); resto = ')'; }
    if (digitos(seq) < MIN_DIGITOS) return todo;
    const curto = ULTIMO_GRUPO_CURTO.exec(seq);
    if (curto && !resto && QUANTIDADE_DEPOIS.test(origem.slice(pos + todo.length)) && digitos(curto[1]) >= MIN_DIGITOS) {
      return `${marcadorDa(curto[1])}${curto[2]}${curto[3]}`;
    }
    return `${marcadorDa(seq)}${resto}`;
  });
}

// Marca das exceções enquanto as sequências são procuradas: um caractere de uso privado (não é dígito nem junção).
const GUARDA = '';

export function ocultarTextoLivreParaAssistente(texto: string) {
  const guardadas: string[] = [];
  const t = normalizarParaPrivacidade(texto).replaceAll(GUARDA, '')
    .replace(EMAIL_POR_EXTENSO, EMAIL)
    .replace(EMAIL_ARROBA, EMAIL)
    .replace(RG, (todo: string, rotulo: string, numero: string) => (digitos(numero) >= 5 ? `${rotulo}${DOCUMENTO}` : todo))
    .replace(CEP_ROTULO, CEP)
    .replace(EXCECOES_VISIVEIS, (excecao: string) => { guardadas.push(excecao); return GUARDA; });
  const semNumeros = ocultarSequencias(t).replace(new RegExp(GUARDA, 'g'), () => guardadas.shift() ?? '');
  return ocultarDadosPessoais(semNumeros);
}
