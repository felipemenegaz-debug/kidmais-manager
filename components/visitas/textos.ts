import type { listarVisitas } from '@/lib/visitas/painel';
import type { Horario, TipoVisita } from '@/lib/visitas/regras';

/** Textos e ordem das telas de visita (189, fatia 2). Sem regra de negócio: situação, prazo e o que pode ser feito vêm do servidor. */
type Lista = Awaited<ReturnType<typeof listarVisitas>>;
/** O que chega pelo JSON: datas em texto; telefone e `pode` só para quem edita o funil. */
export type Visita = Omit<Lista['itens'][number], 'responderAte' | 'criadaEm'> & { responderAte: string | null; criadaEm: string };
export type DadosVisitas = Omit<Lista, 'itens'> & { itens: Visita[]; podeEditar: boolean; gestao: boolean; usuarioId: string; responsaveis: Array<{ id: string; nome: string }> };

export const NOMES: Record<TipoVisita, string> = { VISITA: 'Visita', DEGUSTACAO: 'Degustação' };
const ORIGENS: Record<string, string> = { SITE: 'página do buffet', CONVITE: 'convite', WALLE: 'Wall-e', EQUIPE: 'equipe' };
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

export const diaBr = (d: string) => d.split('-').reverse().join('/');
export const diaCurto = (d: string) => diaBr(d).slice(0, 5);
export const semana = (d: string) => DIAS[new Date(`${d}T12:00:00Z`).getUTCDay()];
/** 14:00 → 14h; 09:30 → 9h30. */
export const horaCurta = (h: string) => `${Number(h.slice(0, 2))}h${h.slice(3, 5) === '00' ? '' : h.slice(3, 5)}`;
export const quando = (h: Pick<Horario, 'data' | 'inicio'>) => `${semana(h.data)}, ${diaCurto(h.data)}, às ${horaCurta(h.inicio)}`;
export const maisDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Prazo para responder, no horário de Brasília. */
export const prazo = (instante: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(instante)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month} às ${horaCurta(`${p.hour}:${p.minute}`)}`;
};
export const nomeDe = (v: Pick<Visita, 'nome'>) => v.nome?.trim() || 'Família sem nome';

export type Selo = { texto: string; tom: 'bom' | 'atencao' | 'neutro' };
export function selo(v: Visita): Selo {
  if (v.situacao === 'TROCA_PEDIDA') return { texto: 'Quer mudar de horário', tom: 'atencao' };
  if (v.comoFoi) return { texto: 'Como foi?', tom: 'atencao' };
  switch (v.situacao) {
    case 'AGUARDANDO': return { texto: 'Esperando você', tom: 'atencao' };
    case 'OUTRO_HORARIO': return { texto: 'Esperando a família', tom: 'neutro' };
    case 'CONFIRMADA': return { texto: 'Confirmada', tom: 'bom' };
    case 'NAO_MARCADA': return v.semResposta ? { texto: 'Venceu sem resposta', tom: 'atencao' } : { texto: 'Não marcada', tom: 'neutro' };
    case 'RECUSADA': return { texto: 'Recusada', tom: 'neutro' };
    case 'CANCELADA': return { texto: v.encerradaPor === 'FAMILIA' ? 'Cancelada pela família' : 'Cancelada', tom: 'neutro' };
    case 'REALIZADA': return { texto: 'Compareceu', tom: 'bom' };
    case 'FALTOU': return { texto: 'Faltou', tom: 'atencao' };
  }
}
const RESULTADOS: Record<string, string> = {
  FECHOU: 'Quer fechar. A venda só conta com contrato e sinal.', PENSANDO: 'Ainda está pensando.', NAO_FECHOU: 'Não fechou.',
  OUTRO_HORARIO: 'Ficou de receber outro horário.', ENCERRADA: 'Oportunidade encerrada.',
};
export const resultado = (v: Visita) => (v.resultado ? RESULTADOS[v.resultado] ?? null : null);

export function detalhe(v: Visita, unidades: DadosVisitas['unidades']) {
  const unidade = unidades.length > 1 ? unidades.find((u) => u.id === v.unidadeId)?.nome : null;
  const festa = `${v.festaData ? `festa em ${diaBr(v.festaData)}` : 'festa sem data'}${v.festaConvidados ? `, ${v.festaConvidados} convidados` : ''}`;
  return [unidade, `${v.pessoas} ${v.pessoas > 1 ? 'pessoas' : 'pessoa'}`, festa, `veio por: ${ORIGENS[v.origem] ?? v.origem}`].filter(Boolean).join(' · ');
}

/** O próximo passo da visita no cartão do funil; null = segue a próxima ação do cartão. */
export function passoNoFunil(v: Visita): string | null {
  if (!v.precisa) return null;
  if (v.situacao === 'AGUARDANDO') return 'Responder ao pedido de visita';
  if (v.situacao === 'TROCA_PEDIDA') return 'Responder à mudança de horário';
  if (v.conflitoComFesta) return 'Oferecer outro horário de visita';
  if (v.comoFoi) return 'Dizer como foi a visita';
  if (v.situacao === 'REALIZADA' && !v.resultado) return 'Responder “Fechou?”';
  if (v.semResposta) return 'Pedido de visita venceu';
  return v.funilPendente ? 'Rever a próxima ação' : 'Avisar a família';
}

export type Aba = 'voce' | 'proximas' | 'historico';
const PELA_FRENTE = ['CONFIRMADA', 'OUTRO_HORARIO', 'TROCA_PEDIDA'];
/** "Precisam de você" (número do menu), próximas e histórico. Uma visita marcada que pede algo aparece nas duas primeiras. */
export function separar(itens: Visita[]): Record<Aba, Visita[]> {
  const ordem = (v: Visita) => (v.situacao === 'AGUARDANDO' || v.situacao === 'TROCA_PEDIDA' ? 0 : v.conflitoComFesta ? 1 : 2);
  const naFrente = (v: Visita) => PELA_FRENTE.includes(v.situacao) && !v.comoFoi;
  return {
    voce: itens.filter((v) => v.precisa).sort((a, b) => ordem(a) - ordem(b)),
    proximas: itens.filter(naFrente),
    historico: itens.filter((v) => !v.precisa && !naFrente(v)).reverse(),
  };
}

/** A visita que o cartão do funil mostra: a que pede algo, depois a que vem, depois a última que aconteceu. */
export function visitaDoCartao(itens: Visita[], alvo: Visita['alvo']): Visita | null {
  const doCartao = itens.filter((v) => v.alvo.tipo === alvo.tipo && v.alvo.id === alvo.id);
  return doCartao.find((v) => v.precisa) ?? doCartao.find((v) => PELA_FRENTE.includes(v.situacao))
    ?? doCartao.filter((v) => v.situacao === 'REALIZADA' || v.situacao === 'FALTOU').at(-1) ?? null;
}

/** As visitas que seguram um horário no dia, para a Agenda. `todas`: a Agenda está mostrando a empresa inteira. */
export function visitasDoDia(itens: Visita[], data: string, unidadeId: string | null, todas: boolean) {
  return itens.filter((v) => todas || v.unidadeId === unidadeId).flatMap((v) => [
    ...(v.seguraOAtual && v.data === data ? [{ visita: v, inicio: v.inicio, fim: v.fim, novo: false }] : []),
    ...(v.novoHorario?.data === data ? [{ visita: v, inicio: v.novoHorario.inicio, fim: v.novoHorario.fim, novo: true }] : []),
  ]).sort((a, b) => a.inicio.localeCompare(b.inicio));
}

/** Recusada ou cancelada, a degustação não pode ser pedida de novo pela página: a mensagem segue sem link. */
export const levaLink = (v: Pick<Visita, 'tipo' | 'situacao'>) => v.tipo === 'VISITA' || !['RECUSADA', 'CANCELADA'].includes(v.situacao);

/** Mensagem pronta para o WhatsApp do buffet. O sistema não envia. `link`: página do pedido; sem ele, a família responde na conversa. `manteve`: a equipe acabou de recusar só a mudança. */
export function mensagem(v: Visita, buffet: string, manteve = false, link: string | null = null, onde = '') {
  const oi = v.nome?.trim() ? `Olá, ${v.nome.trim().split(/\s+/)[0]}!` : 'Olá!';
  const tipo = v.tipo === 'VISITA' ? 'visita' : 'degustação', quem = buffet.trim() || 'Nossa equipe';
  const pelo = (se: string) => (link ? `\n${se}, use este link: ${link}` : ` ${se}, responda por aqui.`);
  const corpo = v.situacao === 'OUTRO_HORARIO' && v.novoHorario
    ? `${quem} sugere outro horário para a sua ${tipo}: ${quando(v.novoHorario)}. Pode ser?${v.seguraOAtual ? ` Até você responder, continua valendo ${quando(v)}.` : ''}${link ? `\nConfirme por aqui: ${link}` : ''}`
    : v.situacao === 'CONFIRMADA' && manteve ? `Não conseguimos mudar o horário. A sua ${tipo} continua marcada: ${quando(v)}.${onde && `\nEndereço: ${onde}.`}${pelo('Se não puder')}`
    : v.situacao === 'CONFIRMADA' ? `${quem} confirma a sua ${tipo}: ${quando(v)}.${onde && `\nEndereço: ${onde}.`}${pelo('Se precisar mudar')}`
      : v.situacao === 'RECUSADA' ? `Não conseguimos receber vocês em ${quando(v)}.${pelo('Se quiser outro horário')}`
        : v.situacao === 'CANCELADA' ? `Precisamos cancelar a sua ${tipo} de ${quando(v)}.${pelo('Se quiser outro horário')}`
          : `A sua ${tipo} não ficou marcada.${pelo('Se quiser um horário')}`;
  return `${oi} ${corpo}${v.recado ? `\n${v.recado}` : ''}`;
}

/** Horários livres agrupados por dia, na ordem em que chegaram. */
export function porDia(livres: Horario[]) {
  const dias = new Map<string, Horario[]>();
  for (const h of livres) dias.set(h.data, [...(dias.get(h.data) ?? []), h]);
  return [...dias];
}
