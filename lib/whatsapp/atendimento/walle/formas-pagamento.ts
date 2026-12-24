import type { RegrasPagamento } from '../../../comercial/regras-pagamento.ts';

/**
 * Formas de pagamento ditas pelo Wall-e (07/12/2026, decisão de Felipe): a resposta sai das regras da empresa, as mesmas
 * da tela Descontos e formas de pagamento, da página pública e do fechamento — nunca de texto livre. As três formas são
 * as que o fechamento oferece (Pix à vista, Pix parcelado, cartão). Quantidade de parcelas e outras formas (boleto,
 * dinheiro) não estão nas regras: ficam para a contratação ou para uma resposta aprovada da empresa.
 */
const desconto = (percentual: number) => (percentual > 0 ? ` (${percentual}% de desconto)` : '');

/** Rótulo genérico ("Cartão de crédito", da empresa sem marca) não se repete entre parênteses. */
function cartao(rotulo: string) {
  const r = rotulo.trim();
  return !r || /^cart[aã]o(?: de cr[eé]dito)?$/i.test(r) ? 'cartão de crédito' : `cartão de crédito (${r})`;
}

export function textoFormasPagamento(regras: RegrasPagamento): string {
  return `As formas de pagamento são: Pix à vista${desconto(regras.pixAvistaPercentual)}, Pix parcelado${desconto(regras.pixParceladoPercentual)} e ${cartao(regras.cartaoRotulo)}. `
    + 'O número de parcelas e as demais condições ficam definidos na contratação.';
}

// ---- Reconhecimento da pergunta de pagamento (Astra r3, 07/12/2026): uma regra só, usada pelo entendimento e pelo resolvedor.
const semAcento = (t: string) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Rodada 34: pedido ou aviso sobre o PRÓPRIO pagamento (vai à equipe). */
export const PAGAMENTO_PESSOAL = /\b(?:me (?:manda|mande|envia|envie|passa|passe|gera|gere)|segunda via|boleto novo|outro boleto|novo boleto|(?:ja )?paguei|pagamos|pix|chave|comprovante|como (?:eu )?(?:pago|faco pra pagar)|onde (?:eu )?pago|(?:meu|minha|o meu|a minha) (?:boleto|parcela|pagamento|mensalidade)\b[^.?!]{0,25}\b(?:venceu|vencid\w*|atrasad\w*|vence (?:hoje|amanha))|(?:venceu|vencid\w*) (?:ontem|hoje|semana passada|mes passado|faz)|nao consegui pagar|nao paguei|vou atrasar|ja atrasei|(?:estou|to|tou) atrasad\w*|atrasei)\b/;
/** 07/12/2026 (Astra r1, P1): ocorrência com um pagamento já feito ou em curso; nunca recebe as formas de pagamento. */
export const OCORRENCIA_DE_PAGAMENTO = /\b(?:debitar\w*|debitad\w*|debitou|cobr(?:ad\w*|aram|ou) (?:duas vezes|em dobro|a mais|errad\w*)|cobranca (?:indevida|duplicada|em dobro)|duas vezes no cartao|recusad\w*|negad\w*|nao (?:passou|aprovou|foi aprovad\w*)|estorn\w*|reembols\w*|chargeback|quit\w*|(?:antecipar|adiantar) (?:as |a )?parcelas?)\b/;
/**
 * 07/12/2026 (Astra r2, lista positiva decidida por Felipe): só uma PERGUNTA de pré-venda sobre meios aceitos ou
 * condições recebe as regras da empresa. Lida depois de MEIO_COMO_FORMA ("aceitam cartão?" → "forma de pagamento").
 * Qualquer outra menção a pagamento ("caiu a primeira parcela?", "lançaram duas parcelas") segue com a equipe.
 */
export const CONSULTA_DE_FORMAS = /\b(?:formas? de pagamento|forma pagamento|(?:meios?|condic\w*|opcoes|opcao) de pagamento|(?:voces|vcs|vc|voce) parcel\w*|parcelam|(?:da|daria) (?:pra|para) parcelar|(?:e possivel|posso|podemos|pode|consigo) parcelar|(?:tem|fazem|faz|existe) parcelamento|(?:em )?quantas parcelas\b(?! (?:falta|faltam|resta|restam|ja|eu tenho|tenho|pagas|paguei|vencid\w*|atrasad\w*|em aberto|abert\w*))|quantas vezes (?:(?:eu |a gente )?(?:posso|podemos|consigo|pode|da pra|daria pra|e possivel) )?(?:pagar|dividir|parcelar)|(?:pag\w*|divid\w*|parcel\w*) em quantas vezes|como (?:funciona|funcionam|e|sao|fica|ficam) (?:o |a |os |as )?(?:pagamentos?|formas? de pagamento|condic\w* de pagamento))\b/;
/**
 * Astra r3 (filtro estreito decidido por Felipe): sinal de algo que já aconteceu — verbo no passado, tempo passado,
 * erro, lançamento, saldo que falta. Com ele, a mensagem nunca é pergunta de pré-venda e vai à equipe ("Vocês
 * parcelaram errado no cartão", "Quantas parcelas ainda faltam?", "Recebem o Pix que enviei ontem?"). Lido no texto
 * original, antes de o meio virar "forma de pagamento".
 */
export const FATO_DE_PAGAMENTO = /\b(?:ontem|anteontem|semana passada|mes passado|hoje cedo|enviei|enviamos|mandei|mandamos|fiz|fizemos|transferi|transferimos|depositei|depositamos|paguei|pagou|pagaram|parcelaram|parcelou|parcelei|parcelamos|dividiram|dividiu|lancad\w*|lancaram|lancou|cobrad\w*|cobraram|cobrou|caiu|cairam|entrou|entraram|compensou|errad\w*|indevid\w*|duplicad\w*|falta|faltam|resta|restam|faltando|restando|vencid\w*|venceu|atrasad\w*)\b/;
/** Texto sem acento com os meios aceitos já como "forma de pagamento" (MEIO_COMO_FORMA); com fato passado, sem troca. */
export const textoDePagamento = (texto: string) => {
  const t = semAcento(texto);
  return FATO_DE_PAGAMENTO.test(t) ? t : t.replace(MEIO_COMO_FORMA, 'forma de pagamento');
};
/**
 * Astra r4 (modelo fechado decidido por Felipe): a resposta pelas regras só sai quando a MENSAGEM INTEIRA, sem saudação
 * e cortesia, é uma das perguntas de pré-venda conhecidas. Qualquer outra palavra (pendentes, que acabei de fazer, de
 * convite, conversei ontem) mantém o comportamento de antes: a equipe. Algumas perguntas válidas ficam sem resposta
 * automática; nenhum relato de pagamento feito recebe resposta de venda.
 */
const CORTESIA = /\b(?:oi+e?|ola|opa|bom dia|boa tarde|boa noite|(?:tudo (?:bem|bom|certo|tranquilo|joia)|como (?:vai|vao|estao|esta))(?: (?:com )?(?:voces|voce|vcs|vc|o senhor|a senhora))?|como (?:voces|voce|vcs|vc|o senhor|a senhora) (?:estao|esta|vao|vai)|(?:muito )?obrigad[oa]s?(?: (?:pela|pelo) (?:atencao|ajuda|retorno|informacao))?|(?:desde ja )?agradec\w*(?: (?:a|pela|pelo) (?:atencao|ajuda|retorno))?|desde ja|grat[oa]|por favor|pfv?|por gentileza|gostaria de saber|queria saber|quero saber|preciso saber|poderia(?: me)? (?:dizer|informar)|pode(?: me)? (?:dizer|informar)|me (?:diz|diga|informa|informe|fala|fale)|(?:so )?uma duvida|(?:so )?uma pergunta|pessoal|(?<!a )gente|moca|moco|amigo|amiga)\b/g;
/** A mensagem sem acento, pontuação, saudação e cortesia. Astra r7: espaços juntados antes da cortesia ("boa  tarde") e de novo depois. */
const semCortesia = (texto: string) => semAcento(texto).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').replace(CORTESIA, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^(?:e ai |e |ai |entao |se )+/, '');
const MEIO = '(?:pix|cartao(?: de (?:credito|debito))?|cartoes(?: de (?:credito|debito))?|credito|debito|boletos?|cheques?|transferencias?(?: bancarias?)?|depositos?|dinheiro|especie)';
// Astra r10: artigo no plural também ("aceitam os cartões de crédito?").
const ART = '(?:(?:no|na|nos|nas|com|em|via|pelo|pela|pelos|pelas|por) )?(?:o |a |os |as |um |uma )?';
// Astra r9: sem "ou"/"e", o meio seguinte vem sem preposição ("pix cartao", da vírgula tirada); "boleto com pix" não é lista.
const MEIOS = ART + MEIO + '(?:(?: ou | e )' + ART + MEIO + '| (?:o |a |os |as |um |uma )?' + MEIO + ')*';
// Astra r6: depois de parcelar, dividir ou parcelamento, o meio só com preposição ("no cartão"); "o boleto" seria o objeto.
const PREP = '(?:no|na|com|em|via|pelo|pela|por) (?:o |a |um |uma )?';
const MEIOS_COM_PREPOSICAO = PREP + MEIO + '(?:(?: ou | e )' + ART + MEIO + ')*';
const NO_MEIO = '(?: ' + MEIOS_COM_PREPOSICAO + ')?';
// Astra r7: depois de pagar ou ser, o meio vem com preposição ("pagar com Pix ou cartão") ou sozinho, sem artigo ("pagar pix");
// "pagar o boleto com Pix" tem o boleto como a cobrança a pagar e vai à equipe.
const MEIO_DE_PAGAR = '(?:' + MEIOS_COM_PREPOSICAO + '|' + MEIO + '(?:(?: ou | e )(?:' + PREP + ')?' + MEIO + ')*)';
const VOCES = '(?:voces |vcs |vc |voce )?';
const PERGUNTA_FECHADA = new RegExp('^(?:' + [
  '(?:quais|qual) (?:sao |seriam |e |seria )?(?:as |a |os |o )?(?:formas?|opcoes|opcao|meios?|condicoes|condicao) de pagamento',
  '(?:as |a )?(?:formas?|opcoes|meios?|condicoes) de pagamento',
  'como (?:funciona|funcionam|e|sao|fica|ficam) (?:o |a |os |as )?(?:pagamento|pagamentos|formas? de pagamento|condicoes de pagamento)',
  VOCES + '(?:aceitam|aceita|recebem|recebe|trabalham com|trabalha com) (?:pagamento )?' + MEIOS,
  // Astra r9: "aceita pagar" segue a regra de pagar (MEIO_DE_PAGAR): "aceita pagar boleto com Pix" vai à equipe.
  VOCES + '(?:aceitam|aceita) pagar ' + MEIO_DE_PAGAR,
  // Astra r6: com parcelar ou dividir, o meio só entra com preposição ("parcelar no cartão"); "parcelar o boleto" é pedido sobre
  // a cobrança e vai à equipe. Pagar ou ser: ver MEIO_DE_PAGAR.
  '(?:eu )?(?:posso|podemos|consigo|da pra|daria pra|da para|e possivel|pode) (?:pagar|ser)(?: o pagamento)? ' + MEIO_DE_PAGAR,
  '(?:eu )?(?:posso|podemos|consigo|da pra|daria pra|da para|e possivel|pode) (?:parcelar|dividir)(?: o pagamento)? ' + MEIOS_COM_PREPOSICAO,
  VOCES + 'parcelam' + NO_MEIO,
  '(?:da pra|da para|daria pra|e possivel|posso|podemos|pode|consigo) parcelar' + NO_MEIO,
  VOCES + '(?:tem|fazem|faz) parcelamento' + NO_MEIO,
  // Astra r5: "quantas vezes" só ligado a pagar, parcelar ou dividir; "quantas parcelas" pode vir só.
  '(?:em )?quantas parcelas(?: (?:eu |a gente )?(?:posso|podemos|da pra|e possivel|consigo|pode) (?:pagar|parcelar|dividir))?' + NO_MEIO,
  '(?:em )?quantas vezes (?:(?:eu |a gente )?(?:posso|podemos|da pra|e possivel|consigo|pode) )?(?:pagar|parcelar|dividir)' + NO_MEIO,
  '(?:eu )?(?:posso |podemos |da pra |consigo )?(?:pagar|parcelar|dividir) em quantas (?:vezes|parcelas)' + NO_MEIO,
].join('|') + ')(?: (?:ai|ai voces|voces|com voces|de voces))?$');
/**
 * Astra r8 (regra única, depois de parcelar na r6, pagar na r7 e aceitar pagar na r8): depois de pagar, parcelar ou dividir,
 * um meio ou uma cobrança com artigo ou possessivo e sem preposição ("o boleto", "a parcela", "minha fatura") é a cobrança
 * que o cliente quer pagar, nunca a forma de pagamento. Vale para todos os caminhos da pergunta fechada: a mensagem vai à
 * equipe. "Pagar com boleto", "dividir o pagamento no cartão" e "aceitam Pix ou cartão?" não são afetados.
 */
const COBRANCA_COMO_OBJETO = new RegExp('\\b(?:pagar|parcelar|dividir|pago|parcelo|divido|pagamos|parcelamos|dividimos) '
  + '(?:o|a|os|as|um|uma|esse|essa|esses|essas|este|esta|meu|minha|meus|minhas|nosso|nossa|seu|sua) '
  + '(?:' + MEIO + '|parcelas?|cobrancas?|faturas?|contas?|mensalidades?|sinal|saldo|restante|boletos)\\b'
  // Astra r10: boleto, parcela ou cobrança logo depois do verbo, mesmo sem artigo ("pode pagar boletos"), é a cobrança.
  // "Pagar pix" e "pagar com boleto" continuam consulta; "aceitam boletos?" não tem o verbo.
  // Astra r11: em qualquer posição de uma lista sem preposição ("pagar cheques e boletos" como "pagar boletos e cheques").
  + '|\\b(?:pagar|parcelar|dividir|pago|parcelo|divido|pagamos|parcelamos|dividimos) '
  + '(?:(?:o |a |os |as |um |uma )?' + MEIO + ' (?:e|ou) )*(?:o |a |os |as |um |uma )?'
  + '(?:boletos?|parcelas?|cobrancas?|faturas?|contas?|mensalidades?)\\b');
/**
 * Pergunta de pré-venda conhecida sobre formas de pagamento: a MENSAGEM INTEIRA, sem saudação nem cortesia, é uma das
 * perguntas fechadas. Astra r5 (decisão de Felipe): mensagem mista ("Aceitam Pix? Me manda os dados bancários.",
 * "Aceitam cartão? Vocês têm estacionamento?") mantém o comportamento de antes, com a equipe; nenhuma frase é ignorada.
 * Pergunta indireta ("gostaria de saber se aceitam pix?") perde o "se" de introdução depois da cortesia.
 */
export const consultaDeFormas = (texto: string) => {
  const t = semCortesia(texto);
  return !COBRANCA_COMO_OBJETO.test(t) && PERGUNTA_FECHADA.test(t);
};

// ---- Desconto por forma de pagamento (23/12/2026, produção: "Gostaria de saber se há descontos a depender da forma de
// pagamento" ia à equipe como negociação). Mesmo modelo fechado: a MENSAGEM INTEIRA, sem saudação e cortesia, pergunta se
// há ou qual é o desconto do Pix, do cartão, à vista, parcelado ou por forma de pagamento. Pedido de desconto (maior, com
// valor, sem a forma), mensagem mista e meio que as regras não guardam (boleto, dinheiro, débito) seguem com a equipe.
const DESCONTO = '(?:descontos?|descontinhos?)';
const NA_FORMA = '(?:(?:no|na|em|com|via|por|pelo|para|pra|pro) )?(?:o |a )?';
const FORMA_COM_REGRA = NA_FORMA + '(?:pagamentos? ' + NA_FORMA + ')?(?:(?:pix|cartao(?: de credito)?|cartoes(?: de credito)?|credito)(?: a vista| parcelado)?|a vista(?: (?:no|com|via|em) (?:pix|cartao(?: de credito)?))?|parcelado)';
const FORMAS_COM_REGRA = FORMA_COM_REGRA + '(?: (?:ou|e) ' + FORMA_COM_REGRA + ')*';
// O "se" do começo da mensagem já saiu na cortesia ("se eu pagar no pix…").
const PAGANDO = '(?:(?:pagando|pagar|para pagar|pra pagar|(?:para |pra )?quem paga|(?:(?:se|quando) )?(?:eu |a gente )?(?:pagar|for)) )?';
const POR_FORMA = '(?:(?:a depender|dependendo|depende|conforme|segundo|de acordo com|por|pela|pelas|para|pra|em|de|na|nas) )?(?:(?:da|das|de|do|a|as|com|cada|qualquer) ){0,2}(?:formas?|meios?|modos?|condicao|condicoes) de (?:pagamento|pagar)';
const ALVO = '(?:' + PAGANDO + FORMAS_COM_REGRA + '|' + POR_FORMA + ')';
// "Faz/dá UM desconto no Pix?" é pedido, não pergunta sobre a regra: fazer e dar só sem o artigo.
const HA_DESCONTO = '(?:' + VOCES + '(?:(?:tem|ha|existem?|teria|oferecem?|possuem?) (?:algum |alguns |um |o )?|(?:dao|da|fazem|faz) (?:algum )?)|algum )?' + DESCONTO;
const QUAL_DESCONTO = '(?:tem )?(?:qual|quais|quanto|de quanto|quantos por cento)(?: (?:e|sao|seria|seriam|fica))?(?: (?:tem|ha|' + VOCES + '(?:dao|da|oferecem?|tem)))?(?: (?:o|os|a|de))?(?: (?:valor|percentual|porcentagem) d[oe])? '
  + DESCONTO + '(?: (?:' + VOCES + '(?:dao|da|oferecem?|tem)))?';
const MAIS_BARATO_NA_FORMA = '(?:fica|sai|e) mais (?:barato|em conta)';
const DESCONTO_POR_FORMA = new RegExp('^(?:' + [
  '(?:' + HA_DESCONTO + '|' + QUAL_DESCONTO + '|' + MAIS_BARATO_NA_FORMA + ') ' + ALVO,
  '(?:o |os )?' + DESCONTO + ' (?:mudam?|variam?|dependem?|e diferente) ' + POR_FORMA,
  ALVO + ' (?:' + HA_DESCONTO + '|' + QUAL_DESCONTO + '|' + MAIS_BARATO_NA_FORMA + ')',
].join('|') + ')(?: (?:ai|voces|com voces|de voces))?$');
// Astra r1: "se eu pagar O cartão tem desconto?" fala da fatura a quitar; "pagar NO cartão" e "pagar a
// crédito" são a forma (ver COBRANCA_COMO_OBJETO).
const PAGAR_O_MEIO = new RegExp('\\bpag(?:ar|ando|a) (?:o|a(?! (?:credito|debito)\\b)|os|as|um|uma) ' + MEIO + '\\b');
/** Pergunta fechada sobre o desconto de cada forma de pagamento (ver acima). */
export const consultaDeDescontoPorForma = (texto: string) => {
  // Astra r1: "tem + desconto no pix?" pede mais desconto; o sinal (também o emoji ➕, Astra r2) não pode sumir com a pontuação.
  const t = semCortesia(texto.replace(/[+\u2795\uFF0B\uFE62\u207A]/g, ' mais '));
  return !PAGAR_O_MEIO.test(t) && DESCONTO_POR_FORMA.test(t);
};

/**
 * Resposta pelas regras da empresa; null quando nenhuma forma tem desconto configurado (0% também é o valor de quem ainda
 * não preencheu a tela: nada é negado ao cliente, a equipe responde).
 */
export function textoDescontoPorForma(regras: RegrasPagamento): string | null {
  const formas = [
    { nome: 'no Pix à vista', percentual: regras.pixAvistaPercentual },
    { nome: 'no Pix parcelado', percentual: regras.pixParceladoPercentual },
    { nome: `no ${cartao(regras.cartaoRotulo)}`, percentual: regras.cartaoPercentual ?? 0 },
  ];
  const lista = (itens: string[]) => (itens.length > 1 ? `${itens.slice(0, -1).join(', ')} e ${itens.at(-1)}` : itens[0]);
  const com = formas.filter((f) => f.percentual > 0).map((f) => `${f.percentual}% ${f.nome}`);
  const sem = formas.filter((f) => !(f.percentual > 0)).map((f) => f.nome);
  if (!com.length) return null;
  const semDesconto = sem.length ? ` ${lista(sem).replace(/^n/, 'N')} não há desconto.` : '';
  return `O desconto depende da forma de pagamento: ${lista(com)}.${semDesconto} As demais condições ficam definidas na contratação.`;
}
/**
 * 07/12/2026: meio como FORMA aceita ("aceitam pix?", "aceitam depósito?", "posso pagar com cartão?", "dá pra pagar no
 * pix?") é dúvida de pré-venda, não pedido de pagamento: a frase vira "forma de pagamento" antes das conferências de
 * pedido e de pagamento próprio. Passado ("receberam o pix?", "fiz o depósito") e chave, comprovante, conta, dados ou
 * "me manda" continuam pedido ("qual a conta para depósito?" vai à equipe).
 */
export const MEIO_COMO_FORMA = /\b(?:aceit(?:a|am|ariam?)(?: (?:pagamento|pagar))?(?: (?:no|na|com|via|por|em|pelo|pela))?|receb(?:e|em)|trabalh(?:a|am) com|(?:da|daria) (?:pra|para) (?:pagar|parcelar|dividir|fazer)(?: (?:no|na|com|via|por|em|pelo|pela))?|pode (?:ser|pagar|parcelar) (?:no|na|com|via|por|em|pelo|pela)|(?:posso|podemos|consigo|conseguimos|e possivel) (?:pagar|parcelar|dividir) (?:no|na|com|via|por|em|pelo|pela))\s+(?:o |a |um |uma )?(?:pix|cartao(?! de (?:convite|visita|aniversario|natal|agradecimento|lembranca))|cartoes|credito|debito|boleto|cheque|transferencia|deposito|dinheiro|especie)\b(?![^.?!]{0,30}\b(?:chave|comprovante|qr ?code|codigo|conta|agencia|dados|me (?:manda|passa|envia)|que|acab\w* de))/g;
