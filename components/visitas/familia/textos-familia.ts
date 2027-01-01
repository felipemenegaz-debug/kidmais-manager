import type { consultarPedido } from '@/lib/visitas/service';
import type { TipoVisita } from '@/lib/visitas/regras';
import { quando } from '../textos';

/** O que a página do pedido mostra (189, fatia 3). A situação e o que a família pode fazer vêm do servidor. */
export type Pedido = Awaited<ReturnType<typeof consultarPedido>>;
export const NOME: Record<TipoVisita, string> = { VISITA: 'visita', DEGUSTACAO: 'degustação' };
export type Tom = 'bom' | 'neutro' | 'ruim';

export function situacaoDoPedido(p: Pedido): { selo: string; tom: Tom; titulo: string; texto: string } {
  const nome = NOME[p.tipo];
  switch (p.situacao) {
    case 'AGUARDANDO': return { selo: 'Aguardando o buffet', tom: 'neutro', titulo: 'Recebemos o seu pedido.', texto: `A ${nome} ainda não está confirmada. O buffet vai responder pelo WhatsApp, e a resposta também aparece aqui.` };
    case 'CONFIRMADA': return { selo: 'Confirmada', tom: 'bom', titulo: `Sua ${nome} está confirmada.`, texto: p.jaPassou ? 'O horário marcado já passou.' : 'Esperamos vocês.' };
    case 'TROCA_PEDIDA': return { selo: 'Confirmada', tom: 'bom', titulo: `Sua ${nome} está confirmada.`, texto: `Você pediu para mudar para ${quando(p.novoHorario!)}. Este horário continua valendo até o buffet responder.` };
    case 'OUTRO_HORARIO': return { selo: 'Buffet sugeriu outro horário', tom: 'neutro', titulo: 'O buffet pode receber vocês em outro horário.', texto: `Confirme se este horário serve.${p.valeOAtual ? ` Até você responder, continua valendo ${quando(p)}.` : ''}` };
    case 'RECUSADA': return { selo: 'Não confirmada', tom: 'ruim', titulo: 'O buffet não consegue receber neste horário.', texto: 'Escolha outro horário ou fale com o buffet.' };
    case 'NAO_MARCADA': return p.semResposta
      ? { selo: 'Sem resposta a tempo', tom: 'ruim', titulo: 'O buffet não respondeu a tempo.', texto: 'Este horário não está marcado. Escolha outro ou fale direto com o buffet.' }
      : { selo: 'Não marcada', tom: 'ruim', titulo: `Esta ${nome} não ficou marcada.`, texto: 'Escolha outro horário ou fale com o buffet.' };
    case 'CANCELADA': return { selo: 'Cancelada', tom: 'ruim', titulo: `Esta ${nome} foi cancelada.`, texto: 'Você pode pedir outro horário quando quiser.' };
    case 'REALIZADA': return { selo: p.tipo === 'VISITA' ? 'Visita feita' : 'Degustação feita', tom: 'bom', titulo: `Obrigado pela ${nome}.`, texto: 'Quer ver as datas livres para a festa?' };
    case 'FALTOU': return { selo: 'Não aconteceu', tom: 'ruim', titulo: 'Sentimos sua falta.', texto: 'Você pode pedir outro horário.' };
  }
}

const doIcs = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Horário de Brasília (sem horário de verão) em UTC: 2027-01-13 14:00 → 20270113T170000Z. */
const utc = (data: string, hora: string) => new Date(`${data}T${hora}:00-03:00`).toISOString().replace(/[-:]|\.\d{3}/g, '');
/** Arquivo de calendário da visita confirmada. O link do pedido não vai junto: calendário costuma ser compartilhado. */
export function calendario(p: Pedido, agora = new Date()): string {
  const titulo = `${p.tipo === 'VISITA' ? 'Visita' : 'Degustação'}: ${p.buffet || 'buffet'}`, onde = [p.unidade, p.endereco].filter(Boolean).join(', ');
  // O mesmo identificador para a mesma visita: salvar de novo atualiza o evento em vez de repetir.
  const uid = [p.tipo, p.data, p.inicio, p.buffet, p.unidade].filter(Boolean).join('-').normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const linhas = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//iA.Fest//Visita//PT', 'BEGIN:VEVENT', `UID:${uid}@iafest`,
    `DTSTAMP:${agora.toISOString().replace(/[-:]|\.\d{3}/g, '')}`, `DTSTART:${utc(p.data, p.inicio)}`, `DTEND:${utc(p.data, p.fim)}`, `SUMMARY:${doIcs(titulo)}`,
    ...(onde ? [`LOCATION:${doIcs(onde)}`] : []), ...(p.recadoDosHorarios ? [`DESCRIPTION:${doIcs(p.recadoDosHorarios)}`] : []), 'END:VEVENT', 'END:VCALENDAR'];
  // O formato pede linhas de até 75 bytes; a continuação começa com espaço. 37 letras cabem mesmo se todas tiverem acento.
  return linhas.flatMap(l => Array.from(l).reduce<string[]>((partes, c) => { const i = partes.length - 1; if (Array.from(partes[i]).length < 37) partes[i] += c; else partes.push(` ${c}`); return partes; }, [''])).join('\r\n') + '\r\n';
}

/** Dias do mês com a semana começando no domingo: null = espaço antes do dia 1. */
export function diasDoMes(mes: string): Array<string | null> {
  const [ano, m] = mes.split('-').map(Number), vazios = new Date(Date.UTC(ano, m - 1, 1)).getUTCDay(), total = new Date(Date.UTC(ano, m, 0)).getUTCDate();
  return [...Array<null>(vazios).fill(null), ...Array.from({ length: total }, (_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`)];
}
export const outroMes = (mes: string, n: number) => { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7); };
export const nomeDoMes = (mes: string) => new Date(`${mes}-01T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
