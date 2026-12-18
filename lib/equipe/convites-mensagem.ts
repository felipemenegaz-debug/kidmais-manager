import { localSaoPaulo, reais } from './domain.ts';

/** Convites da equipe (M02-F2): mensagem pronta e links. Sem dependência de servidor (a tela usa direto). */

export type DadosMensagem = { nome: string; buffet: string; funcao: string; inicio: Date | string; fim: Date | string; prazo: Date | string; link: string };

function dataHora(d: Date | string) {
  const l = localSaoPaulo(new Date(d));
  return { data: `${l.slice(8, 10)}/${l.slice(5, 7)}`, hora: l.slice(11, 16) };
}

/**
 * Mensagem pronta para copiar ou abrir no WhatsApp (wa.me). Sem valor: o valor aparece só depois que a pessoa abre o
 * convite. O sistema NÃO envia nada; repetir a mensagem não cria oferta nem muda o prazo.
 */
export function mensagemPronta(m: DadosMensagem) {
  const ini = dataHora(m.inicio), fim = dataHora(m.fim), prazo = dataHora(m.prazo);
  return `Olá, ${m.nome}! ${m.buffet} convida você para trabalhar como ${m.funcao} no dia ${ini.data}, das ${ini.hora} às ${fim.hora}. `
    + `Veja os detalhes e responda até ${prazo.data} às ${prazo.hora}: ${m.link}`;
}

/** Link do WhatsApp com a mensagem; sem telefone válido, só o texto (a pessoa escolhe o contato). */
export function linkWhatsApp(telefone: string | null, texto: string) {
  const d = (telefone ?? '').replace(/\D+/g, '');
  const numero = d.length === 10 || d.length === 11 ? '55' + d : d.length >= 12 && d.length <= 13 ? d : '';
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

/** Link do convite: o segredo vai no fragmento. */
export function linkDoConvite(origem: string, segredo: string) { return `${origem.replace(/\/+$/, '')}/acesso/equipe#t=${segredo}`; }

export function textoValor(centavos: number | null) { return centavos === null ? 'a combinar com o buffet' : reais(centavos); }
