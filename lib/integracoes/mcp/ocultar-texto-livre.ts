import { normalizarParaPrivacidade, ocultarDadosPessoais } from '../../whatsapp/atendimento/core.ts';

/**
 * Texto livre que sai para o assistente pelo MCP (follow-up e conversão por campanha): o ocultador do Wall-e mais os
 * formatos que ele deixa passar em texto digitado pela equipe.
 * - RG identificado por rótulo ("RG: 12.345.678-9", "RG 123456789", "identidade 12.345.678-X"): o número sai, o rótulo fica.
 * - Telefone depois de rótulo ("Telefone fixo: 34567890", "cel 8765 4321").
 * - Telefone de 8 dígitos sem DDD, junto ou separado por espaço, ponto ou hífen ("34567890", "8765-4321").
 * Ficam como estão: valores em reais ("R$ 34567890"), datas (AAAAMMDD, "2026-12-04", "04/12/2026"), pares de anos
 * ("2026 2027"), quantidades e números que começam com 0 ou 1. Rótulo sem número não muda nada.
 * O Wall-e segue com o ocultador dele: estas regras valem só para o canal do assistente.
 */
const TELEFONE = '[telefone omitido]';
const DOCUMENTO = '[documento omitido]';
const digitos = (t: string) => t.replace(/\D/g, '').length;
const pareceData = (t: string) => /^(?:\d{4}[-./]\d{2}[-./]\d{2}|\d{2}[-./]\d{2}[-./]\d{4})$/.test(t.trim());
const dataCompacta = /^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
const ano = /^(?:19|20)\d{2}$/;
const MOEDA_ANTES = /(?:R|US|U)?\$\s*$/i;

const RG = /(?<![\p{L}\p{N}])((?:RG|R\.G\.|registro geral|(?:carteira|c[ée]dula|documento|n[úu]mero) de identidade|identidade)\s*(?:n[º°o.]\s*|n[úu]mero\s*)?[:\-–]?\s*)((?:[A-Za-z]{2}[\s-]?)?\d[\d.\s-]{3,13}[\dXx])(?![\p{L}\p{N}])/giu;
const ROTULO_TELEFONE = /(?<![\p{L}\p{N}])((?:tel(?:efone)?|fone|fixo|celular|cel|whats(?:app)?|zap|contato|ligar|ligue|liga)\.?(?:\s+(?:fixo|celular|residencial|comercial|para|pra|no|do|da|de))*\s*[:\-–]?\s*)(\+?[\d(][\d()\s.-]{6,22}\d)(?![\d/])/giu;
const OITO_DIGITOS = /(?<![\p{L}\p{N}.,/$-])([2-9]\d{3})([\s.-]?)(\d{4})(?![\p{N},/]|[.-]\d)/gu;

export function ocultarTextoLivreParaAssistente(texto: string) {
  // O RG antes do ocultador do Wall-e (que não o reconhece); os telefones depois, para que os formatos com DDD saiam
  // inteiros pelas regras dele e só o que sobrou seja olhado aqui.
  const comRg = normalizarParaPrivacidade(texto)
    .replace(RG, (todo, rotulo: string, numero: string) => (digitos(numero) >= 5 ? `${rotulo}${DOCUMENTO}` : todo));
  return ocultarDadosPessoais(comRg)
    .replace(ROTULO_TELEFONE, (todo, rotulo: string, numero: string) => {
      const n = digitos(numero);
      return n >= 8 && n <= 13 && !pareceData(numero) ? `${rotulo}${TELEFONE}` : todo;
    })
    .replace(OITO_DIGITOS, (todo, a: string, sep: string, b: string, pos: number, origem: string) => {
      if (MOEDA_ANTES.test(origem.slice(Math.max(0, pos - 5), pos))) return todo;
      if (!sep && dataCompacta.test(a + b)) return todo;
      if (sep !== '-' && ano.test(a) && ano.test(b)) return todo;
      return TELEFONE;
    });
}
