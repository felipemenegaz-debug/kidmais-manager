import { localSaoPaulo } from './domain.ts';

/** Convites da equipe (M02-F2): mensagem pronta e links. Sem dependência de servidor (a tela usa direto). */

export type DadosMensagem = { nome: string; buffet: string; funcao: string; inicio: Date | string; fim: Date | string; prazo: Date | string; link: string };

/** Texto local sem fuso ("2027-06-04T15:00", como vem a vaga da tela) já está no horário de São Paulo: lido pelos próprios caracteres. */
const LOCAL_SEM_FUSO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/** Texto do Postgres (timestamptz::text, "2026-12-18 22:08:01.123456+00"): espaço no lugar do T e fuso sem minutos (r4, P2 da Fable). */
const TEXTO_DO_BANCO = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)([+-]\d{2})(?::?(\d{2}))?$/;

/** Instante de um texto com fuso (ISO ou texto do banco); null quando não é uma data válida. */
function instante(d: Date | string): Date | null {
  let x: Date | string = d;
  if (typeof d === 'string') {
    const m = TEXTO_DO_BANCO.exec(d.trim());
    if (m) x = m[1] + 'T' + m[2] + m[3] + ':' + (m[4] ?? '00');
  }
  const t = x instanceof Date ? x : new Date(x);
  return Number.isNaN(t.getTime()) ? null : t;
}

function dataHora(d: Date | string): { data: string; hora: string } | null {
  // Sem isto, new Date("…T15:00") seria lido no fuso do navegador e o convite sairia com a hora errada fora de Brasília (r2, P2).
  const l = typeof d === 'string' && LOCAL_SEM_FUSO.test(d) ? d : (() => { const t = instante(d); return t ? localSaoPaulo(t) : null; })();
  return l ? { data: `${l.slice(8, 10)}/${l.slice(5, 7)}`, hora: l.slice(11, 16) } : null;
}
/** Data inválida não derruba a tela: aparece o texto como veio (r4). */
const dataHoraOuTexto = (d: Date | string) => dataHora(d) ?? { data: String(d), hora: '' };

/**
 * Mensagem pronta para copiar ou abrir no WhatsApp (wa.me). Sem valor: o valor aparece só depois que a pessoa abre o
 * convite. O sistema NÃO envia nada; repetir a mensagem não cria oferta nem muda o prazo.
 */
export function mensagemPronta(m: DadosMensagem) {
  const ini = dataHoraOuTexto(m.inicio), fim = dataHoraOuTexto(m.fim), prazo = dataHoraOuTexto(m.prazo);
  return `Olá, ${m.nome}! ${m.buffet} convida você para trabalhar como ${m.funcao} no dia ${ini.data}, das ${ini.hora} às ${fim.hora}. `
    + `Veja os detalhes e responda até ${prazo.data} às ${prazo.hora}: ${m.link}`;
}

/**
 * Aviso para quem foi escalado direto (tela A, 21/12/2026): texto simples, SEM link e sem aceite. A pessoa do buffet copia
 * ou abre no WhatsApp dela; o sistema não envia nem registra nada.
 */
export function mensagemDeAviso(m: { nome: string; buffet: string; funcao: string; inicio: Date | string; fim: Date | string }) {
  const ini = dataHoraOuTexto(m.inicio), fim = dataHoraOuTexto(m.fim);
  // Rodada 2 (P3-7 da Fable): o buffet é o sujeito da frase, sem artigo ("do Buffet X" errava o gênero em "da Casa Y").
  const quem = m.buffet.trim() ? `${m.buffet.trim()} confirma` : 'Confirmamos';
  return `Olá, ${m.nome}! ${quem} você como ${m.funcao} no dia ${ini.data}, das ${ini.hora} às ${fim.hora}.`;
}

/**
 * Nome na saudação ("Olá, X!"): o primeiro nome de uma pessoa; o nome inteiro de um cadastro que não é pessoa (fornecedor,
 * empresa), para não sair "Olá, Buffet!" ou "Olá, Som!". Sem saber o tipo, vale o primeiro nome, como antes.
 */
export function nomeNaSaudacao(nome: string, tipo?: string | null) {
  const inteiro = nome.trim().replace(/\s+/g, ' ');
  return tipo && tipo !== 'PESSOA' ? inteiro : inteiro.split(' ')[0] || nome;
}

/** Número para o wa.me (com 55 quando falta); vazio quando o telefone não serve. */
export function numeroWhatsApp(telefone: string | null | undefined) {
  const d = (telefone ?? '').replace(/\D+/g, '');
  return d.length === 10 || d.length === 11 ? '55' + d : d.length >= 12 && d.length <= 13 ? d : '';
}

/** Link do WhatsApp com a mensagem; sem telefone válido, só o texto (a pessoa escolhe o contato). */
export function linkWhatsApp(telefone: string | null, texto: string) {
  return `https://wa.me/${numeroWhatsApp(telefone)}?text=${encodeURIComponent(texto)}`;
}

/** Link do convite: o segredo vai no fragmento. */
export function linkDoConvite(origem: string, segredo: string) { return `${origem.replace(/\/+$/, '')}/acesso/equipe#t=${segredo}`; }

/** Data e hora no horário de São Paulo para a tela: "04/06 às 15:00" (P3 da r2: prazo e histórico do painel). */
export function diaEHora(d: Date | string) { const x = dataHora(d); return x ? x.data + ' às ' + x.hora : String(d); }

/** Valor em reais sempre com centavos ("R$ 180,00"): é o valor do convite, sem arredondar na leitura (P3 da r2). */
export function reaisComCentavos(centavos: number) {
  const inteiro = Math.trunc(centavos / 100), resto = Math.abs(centavos % 100);
  return 'R$ ' + inteiro.toLocaleString('pt-BR') + ',' + String(resto).padStart(2, '0');
}

export function textoValor(centavos: number | null) { return centavos === null ? 'a combinar com o buffet' : reaisComCentavos(centavos); }

/** Compensação por dispensa: vazio ou zero = "sem compensação" (decisão 5 do maestro), nunca "R$ 0,00". */
export function textoCompensacao(centavos: number | null | undefined) { return !centavos ? 'sem compensação' : reaisComCentavos(centavos); }
