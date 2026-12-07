import { normalizarParaPrivacidade, ocultarDadosPessoais } from '../../whatsapp/atendimento/core.ts';

/**
 * Texto livre que sai para o assistente pelo MCP (follow-up e conversão por campanha).
 *
 * LIMITE (decisão de Felipe em 07/12/2026, simplificada após o Astra r8): é proteção de MELHOR ESFORÇO sobre texto livre
 * digitado pela própria equipe, não garantia de anonimização. Ocultar a mais é custo aceito. Depois de normalizar o
 * texto (NFKC e remoção de caracteres invisíveis), valem só duas regras e uma exceção, nesta ordem:
 * 1. E-mail: o token inteiro em volta de cada "@" (tudo o que não é espaço em branco, dos dois lados) vira um só
 *    "[e-mail omitido]". Nenhum "@" sai.
 * 2. Números: toda sequência de grupos de dígitos (\p{Nd}, qualquer sistema de algarismos, misto inclusive) que some
 *    8 dígitos ou mais vira um só "[número omitido]". Dois grupos se unem quando entre eles há de 1 a 4 caracteres que
 *    não são letra (\p{L}) nem dígito (\p{Nd}): qualquer outro caractere conta (espaço de qualquer tipo, quebra de
 *    linha, traço, pontuação, símbolo, "_", "#").
 * 3. Única exceção: uma data civil completa e válida dd/mm/aaaa (ou com "-" ou "." no lugar das duas barras), que fica
 *    à vista só quando está isolada, ou seja, quando a sequência da regra 2 é exatamente a data. Data inexistente
 *    (31/11, 29/02 fora de ano bissexto) ou unida a outro grupo de dígitos é ocultada com a sequência inteira.
 * Camada adicional: o ocultador do Wall-e (nomes, endereço, nascimento) roda por último, como melhor esforço e sem
 * garantia própria; o que ele deixar passar é limitação aceita. Ele só oculta a mais: troca trechos por marcadores com
 * letras, sem dígito nem "@", então não une grupos de dígitos nem devolve o que as regras acima ocultaram. A camada
 * adicional é repetida até estabilizar (no máximo MAX_PASSADAS_CAMADA vezes; atingido o teto, vale a última passada).
 * Custos aceitos: valores a partir de R$ 100.000,00 são ocultados; número curto vizinho de um número longo (até 4
 * caracteres entre eles) sai junto ("34567890 2 adultos"); o marcador não diz o tipo do dado; data inválida, unida a
 * outro número ou em outro formato com 8 dígitos (aaaa-mm-dd) é ocultada.
 * Limitações aceitas (não são defeito): número por extenso ou com letras no meio, dígitos separados por mais de 4
 * caracteres, ofuscação deliberada, e-mail sem "@", dados em imagem ou áudio e nomes próprios que a camada adicional
 * não reconhecer.
 * Hora, dd/mm, quantidades e valores pequenos ficam à vista só porque têm menos de 8 dígitos.
 */
export const MARCADOR_EMAIL = '[e-mail omitido]';
export const MARCADOR_NUMERO = '[número omitido]';
export const MIN_DIGITOS = 8;
export const JUNCAO_MAX = 4;
/** Teto de passadas da camada do Wall-e, só como proteção: cada passada só oculta a mais. */
export const MAX_PASSADAS_CAMADA = 5;

const EMAIL = /\S*@\S*/gu;
const SEQUENCIA = new RegExp(String.raw`\p{Nd}+(?:[^\p{L}\p{Nd}]{1,${JUNCAO_MAX}}\p{Nd}+)*`, 'gu');
const DATA = /^(\p{Nd}{1,2})([/.-])(\p{Nd}{1,2})\2(\p{Nd}{4})$/u;

const ehDigito = (p: number) => p > 0 && /^\p{Nd}$/u.test(String.fromCodePoint(p));
/**
 * Valor de um grupo em qualquer sistema de algarismos. No Unicode, os dez dígitos de cada sistema são consecutivos e
 * cada bloco contínuo de \p{Nd} começa num zero; o valor é a distância até o início do bloco, módulo 10.
 */
function valor(grupo: string) {
  let n = 0;
  for (const c of grupo) {
    const p = c.codePointAt(0)!;
    let inicio = p;
    while (ehDigito(inicio - 1)) inicio--;
    n = n * 10 + ((p - inicio) % 10);
  }
  return n;
}

/** Data civil válida no calendário gregoriano. */
export function dataCivilValida(dia: number, mes: number, ano: number) {
  // Calendário civil do projeto: anos 0001–9999; o ano 0000 não existe (Astra r9: "29/02/0000" é número, não data).
  if (ano < 1 || ano > 9999 || mes < 1 || mes > 12 || dia < 1) return false;
  const bissexto = (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
  return dia <= [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];
}

function dataIsolada(sequencia: string) {
  const d = DATA.exec(sequencia);
  return d !== null && dataCivilValida(valor(d[1]), valor(d[3]), valor(d[4]));
}

/** O texto ocultado e quantas passadas da camada do Wall-e foram feitas (a última sem mudança conta). */
export function ocultarComPassadas(texto: string) {
  const regras = normalizarParaPrivacidade(texto)
    .replace(EMAIL, MARCADOR_EMAIL)
    .replace(SEQUENCIA, (seq: string) => {
      const digitos = seq.replace(/\P{Nd}/gu, '').length;
      return digitos < MIN_DIGITOS || dataIsolada(seq) ? seq : MARCADOR_NUMERO;
    });
  let t = regras, passadas = 0;
  while (passadas < MAX_PASSADAS_CAMADA) {
    const anterior = t;
    t = ocultarDadosPessoais(t);
    passadas++;
    if (t === anterior) break;
  }
  return { texto: t, passadas };
}

export function ocultarTextoLivreParaAssistente(texto: string) {
  return ocultarComPassadas(texto).texto;
}
