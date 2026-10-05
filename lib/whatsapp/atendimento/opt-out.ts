/**
 * Pedido de parar (opt-out). Bloquear é definitivo (nem a equipe envia depois), então há dois níveis e uma regra de
 * mistura:
 *  - ESTRITO (regras; recepção e worker): recusa + objeto de contato na mesma oração ("não autorizo o envio de
 *    mensagens", "me tira da lista", "não entrem mais em contato"), também no pedido FORMAL por substantivo ("solicito a
 *    exclusão do meu número", "peço a remoção do meu contato da lista", "quero ser descadastrada"), sem material ("esse
 *    PDF", "a tabela") nem outro objeto ("a festa", "o carro") logo depois.
 *  - AMPLO (só para VALIDAR o trecho que o modelo apontou como pedido de parar): pistas de recusa e de contato mais largas
 *    ("me deixem em paz", "esqueçam este número"), com as mesmas exclusões. O modelo nunca bloqueia sem esse trecho.
 *  - Com outra pergunta ou pedido na mesma mensagem ("…mas quanto custa?", "…me passa pra uma pessoa") o pedido é
 *    AMBÍGUO: nada é enviado e a conversa vai para a equipe, sem o bloqueio definitivo.
 * "Cancelar a festa", "parar o carro", "não mande esse PDF" e "que horas temos que sair?" não são pedido de parar.
 */
export type PedidoParar = { tipo: 'INEQUIVOCO' | 'AMBIGUO'; trecho: string };

const normal = (t: string) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const limpo = (t: string) => normal(t).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

const EXATO = /^(?:parar|pare|para|sair|stop|chega|basta|descadastrar|descadastre|descadastro|descadastramento|pode parar|podem parar|para com isso|nao me envie mensagens|exclusao|excluir|me exclua|me exclui|me remova|me remove|me retire|me tire|me tira|solicito (?:a )?exclusao|solicito (?:o )?descadastramento|quero sair|quero sair da lista)$/;
const RECUSA = String.raw`(?:pare|para|parem|parar|pode parar|podem parar|chega|basta|nao (?:quero|desejo|autorizo|aceito|permito|gostaria de)(?: mais)?(?: que)?|nao (?:me )?(?:mande|mandem|manda|envie|enviem|envia|mandar|enviar)(?: mais)?|(?:me )?(?:tira|tire|tirem|tirar|remove|remova|removam|remover|exclui|exclua|excluam|excluir|apaga|apague|apaguem|apagar|bloqueia|bloqueie|bloqueiem|bloquear))`;
const CONTATO = String.raw`(?:mensage\w*|msg\w*|contato|contatos|numero|telefone|celular|lista|whats\w*|zap|propaganda\w*|promoc\w*|publicidade|envio\w*|disparo\w*|notificac\w*|spam|receber|me (?:mandar|mandando|enviar|enviando|ligar|ligando|chamar|chamando|procurar|procurando|incomodar|incomodando|escrever|escrevendo|perturbar|perturbando))`;
/** Recusas que já dizem "contato" sozinhas. */
const AUTOSSUFICIENTE = String.raw`(?:(?:nao|nunca mais) (?:me )?(?:procure|procurem|contate|contatem|ligue|liguem|chame|chamem|escreva|escrevam|incomode|incomodem|perturbe|perturbem|mande|mandem|envie|enviem)(?: mais)?(?! (?:a|o|esse|essa|este|esta|isso) )|nao (?:entrem|entre|entrar)(?: mais)? em contato|(?:pare|para|parem|parar|pode parar|podem parar) de (?:me )?(?:mandar|enviar|escrever|ligar|chamar|incomodar|perturbar|encher)|sair da lista|descadastr\w*|cancel\w* (?:o |a |meu |minha )?(?:cadastro|inscricao|assinatura|recebimento|envio))`;
/**
 * Pedido FORMAL por substantivo: exclusão/remoção/retirada/descadastramento/cancelamento/bloqueio + objeto de contato,
 * ligados só por artigo, preposição ou possessivo ("a exclusão do meu número", "remoção do meu contato da lista",
 * "cancelamento do meu cadastro", "exclusão da lista"). "Cancelamento da festa" e "bloqueio da data" não passam.
 */
const NOMINAL = String.raw`(?:exclusao|remocao|retirada|descadastramento|descadastro|cancelamento|bloqueio|desinscricao)(?:\s+(?:d[oae]s?|meus?|minhas?|est[ea]s?|ess[ea]s?|o|a|os|as|nossos?|nossas?|seus?|suas?|vossos?|vossas?|dest[ea]s?|dess[ea]s?))*\s+(?:numero|numeros|contato|contatos|cadastro|telefone|celular|whats\w*|zap|lista|listas|dados|inscricao|e ?mail)`;
/** "Quero ser excluída", "gostaria de ser removido da lista". */
const PASSIVO = String.raw`(?:quero|queria|gostaria de|desejo|peco (?:para|pra)|solicito|preciso|favor)\s+(?:ser\s+)?(?:excluid[oa]s?|removid[oa]s?|retirad[oa]s?|descadastrad[oa]s?)`;
const RECUSA_AMPLA = String.raw`(?:${RECUSA}|esquec\w*|deix\w* (?:eu |me )?em paz|some|sumam|nunca mais (?:me )?\w+|nao (?:quero|desejo)(?: mais)? (?:saber|ouvir falar|falar))`;
const CONTATO_AMPLO = String.raw`(?:${CONTATO}|em paz|de (?:voces|vcs)|com (?:voces|vcs)|comigo|(?:este|esse|meu) numero)`;
/** Objeto que tira o sentido de opt-out: material da conversa ou outro assunto. */
const OBJETO = /^(?:\s*(?:a|o|as|os|esse|essa|esses|essas|este|esta|isso|isto|aquele|aquela|de novo|mais|me|pra mim)\b)*\s*(?:tabela|cardapio|foto|fotos|pdf|video|videos|material|materiais|endereco|link|orcamento|arquivo|documento|festa|festas|carro|reserva|pacote|data|contrato|evento|pagamento|parcela|boleto|bolo|docinhos|salgados|decoracao)\b/;

function casa(texto: string, padrao: RegExp) {
  for (const m of texto.matchAll(padrao)) {
    if (!OBJETO.test(texto.slice((m.index ?? 0) + m[0].length))) return m[0];
  }
  return null;
}
const ESTRITO = [new RegExp(String.raw`\b${AUTOSSUFICIENTE}\b`, 'g'), new RegExp(String.raw`\b${NOMINAL}\b`, 'g'), new RegExp(String.raw`\b${PASSIVO}\b`, 'g'), new RegExp(String.raw`\b${RECUSA}\b(?:\s+\S+){0,6}?\s+${CONTATO}\b`, 'g')];
const AMPLO = [...ESTRITO, new RegExp(String.raw`\b${RECUSA_AMPLA}\b(?:\s+\S+){0,6}?\s+${CONTATO_AMPLO}\b`, 'g'), new RegExp(String.raw`\b${CONTATO_AMPLO}\b(?:\s+\S+){0,4}?\s+${RECUSA_AMPLA}\b`, 'g')];

/** O trecho é, por si só, um pedido para não receber mais mensagens/contato (nível estrito)? */
export function trechoDeOptOut(trecho: string) {
  const t = limpo(trecho);
  return EXATO.test(t.replace(/\b(?:por favor|porfavor|pfv|pf|obrigad[oa]|ok)\b/g, ' ').replace(/\s+/g, ' ').trim()) || ESTRITO.some((re) => !!casa(t, re));
}
/** Validação do trecho apontado pelo MODELO (nível amplo, mesmas exclusões). */
export function trechoDeOptOutAmplo(trecho: string) {
  return trechoDeOptOut(trecho) || AMPLO.some((re) => !!casa(limpo(trecho), re));
}
/** O trecho fala de contato/mensagens (mesmo sem recusa clara)? */
export function trechoFalaDeContato(trecho: string) {
  return new RegExp(String.raw`\b${CONTATO_AMPLO}\b`).test(limpo(trecho));
}

/** Outra coisa a responder na mesma mensagem (pergunta, pedido de pessoa, assunto comercial). */
const ACIONAVEL = /\b(?:quanto|qto|valor|preco|tabela|endereco|onde|vaga|livre|disponivel|pacote|buffet|cardapio|decoracao|cancel\w*|contrato|reserv\w*|fechar|pagar|pago|pix|boleto|parcela|comprovante|atendente|pessoa|alguem|responsavel|falar com|me liga|ligar pra|me (?:manda|passa|envia)|quero saber|gostaria de saber|duvida)\b/;
const SOCIAL = /\b(?:ja fechei|fechei em outro|outro lugar|desisti|nao tenho (?:mais )?interesse|obrigad\w*|valeu|bom dia|boa tarde|boa noite|oi|ola|absurdo|chato|irritante|toda hora|todo dia|spam|que saco|vou pensar|nao vamos fazer|ja fez a festa|nao quero festa)\b/;
export function temOutroPedido(resto: string) {
  const r = limpo(resto).replace(/\b(?:por favor|porfavor|pfv|pf|ok|ta|mas|e|entao|ai|aí|na verdade|nao)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!r) return false;
  if (ACIONAVEL.test(r)) return true;
  if (SOCIAL.test(r)) return false;
  return /\?/.test(resto) && r.split(' ').length >= 3;
}

/**
 * Pedido de parar na mensagem (regras, nível estrito): INEQUIVOCO bloqueia; AMBIGUO (com outro pedido) vai para a
 * equipe em silêncio; null se não houver pedido.
 */
export function pedidoDeParar(texto: string): PedidoParar | null {
  const bruto = String(texto ?? '');
  const t = limpo(bruto);
  if (EXATO.test(t.replace(/\b(?:por favor|porfavor|pfv|pf|obrigad[oa]|ok)\b/g, ' ').replace(/\s+/g, ' ').trim())) return { tipo: 'INEQUIVOCO', trecho: bruto.trim().slice(0, 120) };
  const oracoes = bruto.split(/(?<=[.!?;\n])|\bmas\b/i).map((o) => o.trim()).filter(Boolean);
  let trecho: string | null = null;
  const resto: string[] = [];
  for (const o of oracoes) {
    const c = limpo(o);
    const achado = ESTRITO.map((re) => casa(c, re)).find(Boolean);
    if (achado) { trecho ??= o.slice(0, 120); resto.push(c.replace(achado, ' ')); } else resto.push(o);
  }
  if (!trecho) return null;
  return { tipo: temOutroPedido(resto.join(' ')) ? 'AMBIGUO' : 'INEQUIVOCO', trecho };
}
