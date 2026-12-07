import { normalizarParaPrivacidade, ocultarDadosPessoais } from '../../whatsapp/atendimento/core.ts';

/**
 * Texto livre que sai para o assistente pelo MCP (follow-up e conversão por campanha): o ocultador do Wall-e mais os
 * formatos que ele deixa passar em texto digitado pela equipe.
 * - RG identificado por rótulo ("RG: 12.345.678-9", "RG 123456789", "identidade 12.345.678-X"): o número sai, o rótulo fica.
 * - Telefone pelos agrupamentos válidos, com ou sem rótulo, DDI, DDD e o 9 do celular ("Telefone fixo: 34567890",
 *   "8765-4321", "061 3456-7890", "55 61 99876 5432"); o número termina no último grupo de 4 dígitos ("34567890 2
 *   adultos" mantém a quantidade) e dois telefones separados por barra, vírgula ou ponto e vírgula saem os dois.
 * - CEP sem rótulo também junto de barra ("3456-7890/70000-000").
 * Ficam como estão: valores em reais ("R$ 34567890"), datas (AAAAMMDD, "2026-12-04", "04/12/2026"), pares de anos
 * ("2026 2027"), também depois de rótulo de contato, quantidades, números que começam com 0 ou 1, números colados a
 * letras ("34567890ABC") e referências depois de rótulo ("pedido 34567890", "protocolo", "código", "ref").
 * Rótulo sem número não muda nada.
 * O Wall-e segue com o ocultador dele: estas regras valem só para o canal do assistente.
 */
const TELEFONE = '[telefone omitido]';
const DOCUMENTO = '[documento omitido]';
const digitos = (t: string) => t.replace(/\D/g, '').length;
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
// Telefone pelos agrupamentos válidos (Astra r5: o fim do número é o fim do último grupo de 4 dígitos, então "34567890 2
// adultos" mantém a quantidade): DDI 55 opcional, DDD opcional (com parênteses e o 0 de longa distância), o 9 do celular
// (seguido de 6 a 9) e 4 + 4 dígitos, com no máximo um espaço, ponto ou hífen entre os grupos. Sem DDD, o número começa
// de 2 a 9. Letra, dígito ou "@" colados nas pontas seguram (código, e-mail); a barra NÃO segura: é separador entre dois
// dados (datas não casam a gramática: "04/12/2026" não tem grupo de 4 + 4 dígitos). Quebra de linha não une grupos (separa dados); número que continua outro por hífen ou
// ponto ("0001-95 3456-7890", o fim de um CNPJ) não vira DDD.
const DDI = String.raw`(?:\+[ \t]?55[ \t.-]?|55[ \t.-])`;
const DDD = String.raw`(?:\([ \t]?0?[1-9]\d[ \t]?\)|0?[1-9]\d)`;
const LOCAL = String.raw`(?:9[ \t.-]?[6-9]\d{3}|[2-9]\d{3})([ \t.-]?)\d{4}`;
const TELEFONE_LIVRE = new RegExp(
  String.raw`(?<![\p{L}\p{N}@+])(?<!\p{N}[.-])(${DDI}?(?:${DDD}[ \t.-]?)?)(${LOCAL})(?![\p{L}\p{N}@]|-\d)`,
  'gu',
);
// CEP sem rótulo também depois ou antes de barra (o do Wall-e para na barra): "3456-7890/70000-000".
const CEP_LIVRE = /(?<![\p{L}\p{N}])\d{5}-\d{3}(?![\p{L}\p{N}]|[-.,]\d)/gu;
// DDD que ficou sozinho entre um marcador e o telefone ("[documento omitido]/61 [telefone omitido]"): era parte do
// segundo dado.
const DDD_SOLTO = /(\[(?:telefone|documento|e-mail|CEP) omitido\][/,;][ \t]?)(?:\([ \t]?0?\d{2}[ \t]?\)|0?\d{2})[ \t.-]?\[telefone omitido\]/gu;
// Antes do número, dígito seguido de ":", ",", "." ou "/" é hora, valor ou data ("10:30 3456-7890", "R$ 250,50 3456-7890",
// "04/12 3456-7890"): os 2 dígitos ali são dessa coisa, não DDD, e ficam. Exceção: o que vem logo depois de outro telefone
// ("3456-7890/3456-7891", "3456-7890,61 3456-7891") é o segundo telefone inteiro.
const ANTES_NUMERICO = /\p{N}[:,./;]$/u;
// Número depois de rótulo de referência comercial é identificador, não telefone ("pedido 34567890", "nº do pedido:
// 3456-7890", "protocolo 34567890", "código 34567890", "ref. 34567890").
const REFERENCIA_ANTES = /(?<![\p{L}\p{N}])(?:pedido|ref(?:er[êe]ncia)?\.?|protocolo|c[óo]d(?:igo|\.)?)\s*(?:n[º°o.]\s*|n[úu]mero\s*)?[:#\-–]?\s*$/iu;
const anosEmPar = (t: string) => {
  const m = t.trim().match(/^(\d{4})[\s.]+(\d{4})$/);
  return !!m && ano.test(m[1]) && ano.test(m[2]);
};

function ocultarTelefones(texto: string) {
  let fimAnterior = -1;
  return texto.replace(TELEFONE_LIVRE, (todo, prefixo: string, local: string, _sep: string, pos: number, origem: string) => {
    const antes = origem.slice(0, pos);
    const vizinhoDeTelefone = fimAnterior >= 0 && pos - fimAnterior <= 2 && /^[/,;]\s?$/.test(origem.slice(fimAnterior, pos));
    const posLocal = pos + prefixo.length;
    const soLocal = !prefixo;
    // 11 dígitos corridos podem ser CPF: ficam para o Wall-e, que os oculta como documento.
    if (/^\d{11}$/.test(todo)) return todo;
    if (soLocal) {
      if (MOEDA_ANTES.test(origem.slice(Math.max(0, pos - 5), pos))) return todo;
      if (REFERENCIA_ANTES.test(origem.slice(Math.max(0, pos - 40), pos))) return todo;
      if (/^\d{8}$/.test(local) && dataCompacta.test(local)) return todo;
      if (anosEmPar(local)) return todo;
      // Valor com casas decimais colado ("34567890,12"): só o número corrido; com hífen ou espaço é telefone. Se depois
      // dos 2 dígitos vem outro número ("34567890,61 3456-7890"), é lista de telefones (na dúvida, oculta).
      if (/^\d{8}$/.test(local) && /^[.,]\d{1,2}(?!\d)(?![ \t.-]?[(\d])/.test(origem.slice(pos + todo.length))) return todo;
    }
    fimAnterior = pos + todo.length;
    // DDD logo depois de hora, valor ou data é dessa coisa: fica, e só o número sai.
    if (!soLocal && !vizinhoDeTelefone && ANTES_NUMERICO.test(antes) && /^\(?\d/.test(prefixo) && !/^\+|^55[\s.-]/.test(prefixo)) {
      return `${origem.slice(pos, posLocal)}${TELEFONE}`;
    }
    return TELEFONE;
  });
}

export function ocultarTextoLivreParaAssistente(texto: string) {
  // O RG primeiro (o ocultador do Wall-e não o reconhece); depois os telefones pelos agrupamentos (antes do Wall-e, cujas
  // regras de documento e telefone, mais largas, poderiam levar junto a quantidade escrita em seguida); por fim o
  // ocultador do Wall-e (documentos, e-mail, CEP, endereço, nomes). Uma 2ª volta pega o telefone que só aparece como
  // tal depois que o vizinho virou marcador.
  const comRg = normalizarParaPrivacidade(texto)
    .replace(RG, (todo, rotulo: string, numero: string) => (digitos(numero) >= 5 ? `${rotulo}${DOCUMENTO}` : todo));
  return ocultarTelefones(ocultarDadosPessoais(ocultarTelefones(comRg)).replace(CEP_LIVRE, '[CEP omitido]'))
    .replace(DDD_SOLTO, (_todo, antes: string) => `${antes}${TELEFONE}`);
}
