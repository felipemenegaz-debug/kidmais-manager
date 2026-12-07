import { normalizarParaPrivacidade, ocultarDadosPessoais } from '../../whatsapp/atendimento/core.ts';

/**
 * Texto livre que sai para o assistente pelo MCP (follow-up e conversão por campanha).
 *
 * LIMITE (decisão de Felipe em 07/12/2026): é proteção de MELHOR ESFORÇO sobre texto livre digitado pela própria
 * equipe, não garantia de anonimização. Ocultar a mais é custo aceito.
 * O que ele garante, com teste (ocultar-texto-livre-bateria.test.ts):
 * - e-mail: o token inteiro em volta do "@" (tudo que não é espaço em branco dos dois lados, apóstrofo e parte local
 *   entre aspas inclusive, aparada só a pontuação de borda e cortado nos separadores de lista , ; : / < > ( ) [ ])
 *   vira um só marcador; nenhum "@" sai;
 * - CPF e CNPJ (marcador de documento) e RG com rótulo;
 * - toda sequência de 8 ou mais dígitos decimais Unicode (\p{Nd}, qualquer sistema de algarismos, misto inclusive)
 *   cujos grupos se unem por até JUNCAO_MAX (4) caracteres de junção: hífens e traços (\p{Pd}), espaços horizontais
 *   de qualquer tipo e repetidos (\p{Zs}, tab, NBSP), ponto, barra, parênteses e "+" (ponto colado seguido de espaço
 *   é fim de frase e separa);
 * - ficam à vista só as exceções fechadas: data, hora, valor em reais e números curtos (menos de 8 dígitos).
 * Limitações conhecidas e ACEITAS (não são defeito): número por extenso ou com letras no meio ("nove nove um dois"),
 * dígitos separados por palavras, vírgula, dois-pontos, quebra de linha, fim de frase (". ") ou por mais de JUNCAO_MAX
 * caracteres, parte local de e-mail com separador de lista antes do "@" (só o trecho depois dele sai), dados em
 * imagem ou áudio, ofuscação deliberada, e-mail sem "@" fora da grafia "arroba ... ponto com" e nomes próprios (não
 * são ocultados aqui; a descrição de oportunidades:read já diz isso).
 *
 * Em ordem:
 * 1. E-mail (token com "@" e a grafia "arroba ... ponto com").
 * 2. RG identificado por rótulo e CEP com rótulo.
 * 3. Exceções guardadas. Exceção logo depois de dígito (colada, por dois-pontos ou por junção) ou colada a dígito
 *    depois por traço, ponto, barra ou dois-pontos não vale: entra na sequência ("3456-7890/04/12" sai inteiro).
 * 4. Sequências: "[documento omitido]" na forma de CPF ou CNPJ, "[CEP omitido]" na forma 00000-000 e
 *    "[telefone omitido]" no resto (número de pedido inclusive). Fronteira: o último grupo de 1 a 3 dígitos seguido de
 *    espaço e de uma palavra de quantidade ("2 adultos") fica, se o que sobra antes ainda soma 8 dígitos.
 * 5. O ocultador do Wall-e (nomes, endereço, nascimento). O Wall-e segue com o ocultador dele: estas regras valem só
 *    para o canal do assistente.
 */
const TELEFONE = '[telefone omitido]';
const DOCUMENTO = '[documento omitido]';
const EMAIL = '[e-mail omitido]';
const CEP = '[CEP omitido]';
const digitos = (t: string) => t.replace(/\P{Nd}/gu, '').length;

// Indicador de número ("nº", "n°", "número") antes ou depois dos dois-pontos. O número termina no fim do RG: em grupos
// de três (ponto ou espaço) ou corrido, com o dígito verificador opcional; o que vem depois ("2 adultos") fica.
const N_RG = '(?:n[º°o.]\\s*|n[úu]mero\\s*)?';
const RG = new RegExp(
  '(?<![\\p{L}\\p{N}])((?:RG|R\\.G\\.|registro geral|(?:carteira|c[ée]dula|documento|n[úu]mero) de identidade|identidade)' +
    `\\s*${N_RG}[:\\-–]?\\s*${N_RG})` +
    '((?:[A-Za-z]{2}[\\s-]?)?(?:\\p{Nd}{1,3}(?:[.\\s]\\p{Nd}{3}){1,3}|\\p{Nd}{5,13})(?:-?[\\p{Nd}Xx](?![\\p{N}]))?)(?![\\p{L}\\p{N}])',
  'giu',
);
// E-mail: o token inteiro em volta do "@" (sem espaço em branco); a pontuação de borda fica fora do marcador.
const EMAIL_TOKEN = /\S*@\S*/gu;
// Borda: parênteses e afins na frente; depois do domínio (onde aspas não valem), aspas e pontuação de fim. Aspa na
// frente só sai do marcador quando é externa (há aspa também no fim); "ana.silva"@x.com é endereço inteiro.
const BORDA_ANTES = /^[([{<«]+/u;
const BORDA_DEPOIS = /[)\]}>»"'”’.,;:!?]+$/u;
const ASPA = /^["'“‘]/u;
const EMAIL_POR_EXTENSO = /[\p{L}\p{N}._-]+\s*[([]?\s*arroba\s*[)\]]?\s*[\p{L}\p{N}-]+\s*(?:ponto|\.)\s*(?:com|net|org|br)(?:\s*(?:ponto|\.)\s*br)?(?![\p{L}])/giu;
const CEP_ROTULO = /(?<![\p{L}])CEP:?\s*\d{5}-?\d{3}(?!\d)/giu;

// Separadores de lista que não fazem parte de um endereço sem aspas: "fone/e-mail", "a@x.com,b@y.com", "Contato:a@x".
// O que vem antes do último deles (antes do "@") e depois do primeiro (depois do "@") segue pelas outras regras.
const SEPARADOR_LISTA = /[,;:/<>()[\]]/u;

function ocultarEmail(token: string) {
  const arroba = token.indexOf('@');
  let inicio = 0;
  for (let i = arroba - 1; i >= 0; i--) if (SEPARADOR_LISTA.test(token[i])) { inicio = i + 1; break; }
  let fim = token.length;
  for (let i = arroba + 1; i < token.length; i++) if (SEPARADOR_LISTA.test(token[i])) { fim = i; break; }
  const prefixo = token.slice(0, inicio), sufixo = token.slice(fim), endereco = token.slice(inicio, fim);
  let antes = BORDA_ANTES.exec(endereco)?.[0] ?? '';
  const depois = BORDA_DEPOIS.exec(endereco.slice(antes.length))?.[0] ?? '';
  if (ASPA.test(endereco.slice(antes.length)) && /["'”’]/u.test(depois)) antes += endereco[antes.length];
  const meio = endereco.slice(antes.length);
  // Se a borda levou o próprio "@" (token só de pontuação), o endereço inteiro sai.
  const marcado = meio.slice(0, meio.length - depois.length).includes('@') ? `${antes}${EMAIL}${depois}` : EMAIL;
  return `${prefixo}${marcado}${sufixo}`;
}

// Cada passada oculta ao menos um "@" por token; repete até não sobrar nenhum (o marcador não tem "@").
function ocultarEmails(texto: string) {
  let t = texto;
  for (let i = 0; i < 64 && t.includes('@'); i++) t = t.replace(EMAIL_TOKEN, ocultarEmail);
  return t.replace(EMAIL_TOKEN, EMAIL);
}

// Junção entre grupos de dígitos: de 1 a JUNCAO_MAX caracteres que não são letra nem dígito, do conjunto fechado
// (traços Unicode, espaços horizontais de qualquer tipo, ponto, barra, parênteses e "+"). Única exceção: ponto colado
// ao dígito e seguido de espaço é fim de frase e separa ("às 10h30. 04/12" e "3456. 7890").
export const JUNCAO_MAX = 4;
export const CARACTERE_JUNCAO = String.raw`[\p{Pd}\p{Zs}\t./+()]`;
export const FIM_DE_FRASE = String.raw`\.[\p{Zs}\t]`;
const JUNCAO = `(?!${FIM_DE_FRASE})${CARACTERE_JUNCAO}{1,${JUNCAO_MAX}}`;

// Exceções. Nenhuma começa logo depois de um dígito (colada, por dois-pontos ou por uma junção: o número antes leva a
// exceção junto para a sequência) nem termina colada a outro dígito por traço, ponto, barra ou dois-pontos.
const ANTES_LIVRE = String.raw`(?<!\p{N}(?:${JUNCAO}|:)?)`;
const DEPOIS_LIVRE = String.raw`(?!\p{N}|[\p{Pd}./:]\p{N})`;
const DIA = String.raw`(?:0?[1-9]|[12]\d|3[01])`;
const MES = String.raw`(?:0?[1-9]|1[0-2])`;
const DATA = String.raw`${DIA}\/${MES}(?:\/(?:\d{4}|\d{2}))?|${DIA}-${MES}-\d{4}|${DIA}\.${MES}\.\d{4}|(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])`;
const HORA = String.raw`(?:[01]?\d|2[0-3])(?::[0-5]\d(?::[0-5]\d)?|h(?:[0-5]\d)?)`;
const VALOR = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+,\d{1,2}`;
// "R$ 34567890" é valor; "R$ 3456 7890" não (o número inteiro sem casas não pode continuar em outro grupo).
const REAIS = String.raw`R\$[ \t]?(?:(?:${VALOR})(?!\p{N}|[.,]\p{N})|\d+(?!\p{N}|[.,]\p{N}|${JUNCAO}\p{N}))`;
// Antes de "reais", o número não pode continuar outro grupo de dígitos (por junção ou vírgula colada).
const VALOR_REAIS = String.raw`(?<!\p{N}(?:${JUNCAO}|,)?)(?:${VALOR}|\d+)(?=[ \t]?reais(?!\p{L}))`;
export const EXCECOES_VISIVEIS = new RegExp(
  String.raw`${REAIS}|${VALOR_REAIS}|${ANTES_LIVRE}(?:${DATA}|${HORA})${DEPOIS_LIVRE}`,
  'giu',
);

// Sequência numérica: grupos de dígitos unidos pela JUNCAO. "+" e "(" logo antes e ")" logo depois entram junto.
const SEQUENCIA = new RegExp(String.raw`(?:\+[\p{Zs}\t]?)?(?:\([\p{Zs}\t]?)?\p{Nd}+(?:${JUNCAO}\p{Nd}+)*\)?`, 'gu');
const QUANTIDADE_DEPOIS = /^[\p{Zs}\t]+(?:adult[oa]s?|crian[çc]as?|convidad[oa]s?|pessoas?|anos?|m[eê]s|meses|dias?|horas?|minutos?|semanas?|mesas?|lugar(?:es)?|kits?|unidades?|vagas?|pacotes?|parcelas?|vez(?:es)?|itens|item)(?![\p{L}\p{N}])/iu;
const ULTIMO_GRUPO_CURTO = new RegExp(String.raw`^([\s\S]*\p{Nd})(${JUNCAO})(\p{Nd}{1,3})$`, 'u');
const MIN_DIGITOS = 8;

function marcadorDa(sequencia: string) {
  const nucleo = sequencia.replace(/^\+?[\p{Zs}\t]*\(?[\p{Zs}\t]*/u, '').replace(/[\p{Zs}\t]*\)$/u, '')
    .replace(/\p{Pd}/gu, '-').replace(/[\p{Zs}\t]/gu, ' ');
  if (/^\p{Nd}{3}[. ]?\p{Nd}{3}[. ]?\p{Nd}{3}[-. ]?\p{Nd}{2}$/u.test(nucleo)
    || /^\p{Nd}{2}[. ]?\p{Nd}{3}[. ]?\p{Nd}{3}[/ ]?\p{Nd}{4}[-. ]?\p{Nd}{2}$/u.test(nucleo)) return DOCUMENTO;
  if (/^\p{Nd}{5}-\p{Nd}{3}$/u.test(nucleo)) return CEP;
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
  const t = ocultarEmails(normalizarParaPrivacidade(texto).replaceAll(GUARDA, '').replace(EMAIL_POR_EXTENSO, EMAIL))
    .replace(RG, (todo: string, rotulo: string, numero: string) => (digitos(numero) >= 5 ? `${rotulo}${DOCUMENTO}` : todo))
    .replace(CEP_ROTULO, CEP)
    .replace(EXCECOES_VISIVEIS, (excecao: string) => { guardadas.push(excecao); return GUARDA; });
  const semNumeros = ocultarSequencias(t).replace(new RegExp(GUARDA, 'g'), () => guardadas.shift() ?? '');
  return ocultarDadosPessoais(semNumeros);
}
