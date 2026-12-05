import { normalizarParaPrivacidade, ocultarDadosPessoais } from '../../whatsapp/atendimento/core.ts';

/**
 * Texto livre que sai para o assistente pelo MCP (follow-up e conversão por campanha): o ocultador do Wall-e mais os
 * formatos que ele deixa passar em texto digitado pela equipe.
 * - RG identificado por rótulo ("RG: 12.345.678-9", "RG 123456789", "identidade 12.345.678-X"): o número sai, o rótulo fica.
 * - Telefone depois de rótulo ("Telefone fixo: 34567890", "cel 8765 4321").
 * - Telefone de 8 dígitos sem DDD, junto ou separado por espaço, ponto ou hífen ("34567890", "8765-4321").
 * Ficam como estão: valores em reais ("R$ 34567890"), datas (AAAAMMDD, "2026-12-04", "04/12/2026"), pares de anos
 * ("2026 2027"), também depois de rótulo de contato, quantidades, números que começam com 0 ou 1, números colados a
 * letras ("34567890ABC") e referências depois de rótulo ("pedido 34567890", "protocolo", "código", "ref").
 * Rótulo sem número não muda nada.
 * O Wall-e segue com o ocultador dele: estas regras valem só para o canal do assistente.
 */
const TELEFONE = '[telefone omitido]';
const DOCUMENTO = '[documento omitido]';
const digitos = (t: string) => t.replace(/\D/g, '').length;
const pareceData = (t: string) => /^(?:\d{4}[-./]\d{2}[-./]\d{2}|\d{2}[-./]\d{2}[-./]\d{4})$/.test(t.trim());
const dataCompacta = /^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
const ano = /^(?:19|20)\d{2}$/;
const MOEDA_ANTES = /(?:R|US|U)?\$\s*$/i;

// Indicador de número ("nº", "n°", "número") antes ou depois dos dois-pontos. O número termina no fim do RG: em grupos
// de três (ponto ou espaço) ou corrido, com o dígito verificador opcional; o que vem depois ("2 adultos") fica.
const N_RG = '(?:n[º°o.]\\s*|n[úu]mero\\s*)?';
const RG = new RegExp(
  '(?<![\\p{L}\\p{N}])((?:RG|R\\.G\\.|registro geral|(?:carteira|c[ée]dula|documento|n[úu]mero) de identidade|identidade)' +
    `\\s*${N_RG}[:\\-–]?\\s*${N_RG})` +
    '((?:[A-Za-z]{2}[\\s-]?)?(?:\\d{1,3}(?:[.\\s]\\d{3}){1,3}|\\d{5,13})(?:-?[\\dXx](?![\\p{N}]))?)(?![\\p{L}\\p{N}])',
  'giu',
);
const ROTULO_TELEFONE = /(?<![\p{L}\p{N}])((?:tel(?:efone)?|fone|fixo|celular|cel|whats(?:app)?|zap|contato|ligar|ligue|liga)\.?(?:\s+(?:fixo|celular|residencial|comercial|para|pra|no|do|da|de))*\s*[:\-–]?\s*)(\+?[\d(][\d()\s.-]{6,22}\d)(?![\d/])/giu;
// A vírgula só segura o número quando é decimal (seguida de dígito); vírgula de pontuação não. Letra colada à direita
// ("34567890ABC") também segura: é código, não telefone.
const OITO_DIGITOS = /(?<![\p{L}\p{N}.,/$-])([2-9]\d{3})([\s.-]?)(\d{4})(?![\p{L}\p{N}/]|[.,-]\d)/gu;
// Número depois de rótulo de referência comercial é identificador, não telefone ("pedido 34567890", "nº do pedido:
// 3456-7890", "protocolo 34567890", "código 34567890", "ref. 34567890").
const REFERENCIA_ANTES = /(?<![\p{L}\p{N}])(?:pedido|ref(?:er[êe]ncia)?\.?|protocolo|c[óo]d(?:igo|\.)?)\s*(?:n[º°o.]\s*|n[úu]mero\s*)?[:#\-–]?\s*$/iu;
const anosEmPar = (t: string) => {
  const m = t.trim().match(/^(\d{4})[\s.]+(\d{4})$/);
  return !!m && ano.test(m[1]) && ano.test(m[2]);
};

export function ocultarTextoLivreParaAssistente(texto: string) {
  // O RG antes do ocultador do Wall-e (que não o reconhece); os telefones depois, para que os formatos com DDD saiam
  // inteiros pelas regras dele e só o que sobrou seja olhado aqui.
  const comRg = normalizarParaPrivacidade(texto)
    .replace(RG, (todo, rotulo: string, numero: string) => (digitos(numero) >= 5 ? `${rotulo}${DOCUMENTO}` : todo));
  return ocultarDadosPessoais(comRg)
    .replace(ROTULO_TELEFONE, (todo, rotulo: string, numero: string) => {
      const n = digitos(numero);
      if (n < 8 || n > 13 || pareceData(numero)) return todo;
      if (/^\d+$/.test(numero) && dataCompacta.test(numero)) return todo;
      if (anosEmPar(numero)) return todo;
      return `${rotulo}${TELEFONE}`;
    })
    .replace(OITO_DIGITOS, (todo, a: string, sep: string, b: string, pos: number, origem: string) => {
      if (MOEDA_ANTES.test(origem.slice(Math.max(0, pos - 5), pos))) return todo;
      if (REFERENCIA_ANTES.test(origem.slice(Math.max(0, pos - 40), pos))) return todo;
      if (!sep && dataCompacta.test(a + b)) return todo;
      if (sep !== '-' && ano.test(a) && ano.test(b)) return todo;
      return TELEFONE;
    });
}
