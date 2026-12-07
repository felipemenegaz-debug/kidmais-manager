import type { Sinal } from './fila-comercial.ts';

/**
 * Tabela de sequências da fila comercial (Astra r5): promessa, saída da equipe e entrada do cliente em ordens e datas
 * diferentes, antes e depois da data prometida, com e sem ação agendada e proposta, nos limites de 1 h e 48 h. Cada linha
 * traz o motivo e a fila esperados. Usada pelo teste da referência em TypeScript (fila-comercial.test.ts) e pelo de
 * paridade com o SQL e os contadores do ?resumo (fila-comercial.postgres.test.ts).
 * Relógio: agora = 02/12/2026 12:00 em Brasília (15:00Z); "ontem" é 01/12.
 */
export const AGORA_SEQUENCIAS = Date.parse('2026-12-02T15:00:00Z');
export const HOJE_SEQUENCIAS = '2026-12-02';

type Motivo = 'Retorno vencido' | 'Retorno para hoje' | 'Mensagem aguardando resposta' | 'Proposta aguardando cliente' | null;
type Fila = 'Follow-up' | 'Propostas a retomar' | null;
const ONTEM = '2026-12-01', HOJE = HOJE_SEQUENCIAS;
const z = (iso: string) => `${iso}Z`;
// Promessa ontem 10:00 e saída ontem 15:00 (Brasília); a entrada típica é hoje 10:00, 2 h antes de agora.
const PROMESSA_ONTEM = z('2026-12-01T13:00:00'), SAIDA_ONTEM = z('2026-12-01T18:00:00'), ENTRADA_2H = z('2026-12-02T13:00:00');
const base = { prometidaEm: PROMESSA_ONTEM, saida: SAIDA_ONTEM };

export const SEQUENCIAS: [string, Sinal, Motivo, Fila][] = ([
  // Promessa de ontem para ontem, cumprida ontem: a entrada de hoje é mensagem nova, não reabre o retorno.
  ['Astra r5: promessa de ontem cumprida ontem, cliente escreve hoje há 2 h', { data: ONTEM, ...base, entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['cumprida, entrada há 30 min (janela de 1 h)', { data: ONTEM, ...base, entrada: z('2026-12-02T14:30:00') }, null, null],
  ['cumprida, entrada há exatamente 1 h', { data: ONTEM, ...base, entrada: z('2026-12-02T14:00:00') }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['cumprida, entrada há 59 min', { data: ONTEM, ...base, entrada: z('2026-12-02T14:01:00') }, null, null],
  ['cumprida, envio sem comprovação há 30 min', { data: ONTEM, ...base, entrada: ENTRADA_2H, envio: z('2026-12-02T14:30:00') }, null, null],
  ['cumprida, sem entrada nova', { data: ONTEM, ...base }, null, null],
  ['cumprida, entrada antes da saída', { data: ONTEM, ...base, entrada: z('2026-12-01T16:00:00') }, null, null],
  ['cumprida, entrada no mesmo instante da saída', { data: ONTEM, ...base, entrada: SAIDA_ONTEM }, null, null],
  ['cumprida, ação concluída depois da entrada', { data: ONTEM, ...base, entrada: ENTRADA_2H, feita: z('2026-12-02T13:30:00') }, null, null],
  // Data prometida para hoje: a saída de ontem é anterior à data e não cumpre.
  ['promessa de ontem para hoje, saída ontem, entrada hoje', { data: HOJE, ...base, entrada: ENTRADA_2H }, 'Retorno para hoje', 'Follow-up'],
  ['promessa de ontem para hoje, saída ontem, sem entrada', { data: HOJE, ...base }, 'Retorno para hoje', 'Follow-up'],
  ['promessa de ontem para hoje, saída hoje cedo, sem entrada', { data: HOJE, prometidaEm: PROMESSA_ONTEM, saida: z('2026-12-02T11:00:00') }, null, null],
  ['promessa de ontem para hoje, saída hoje cedo, entrada depois', { data: HOJE, prometidaEm: PROMESSA_ONTEM, saida: z('2026-12-02T11:00:00'), entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['promessa de hoje para hoje, saída depois, entrada depois', { data: HOJE, prometidaEm: z('2026-12-02T10:00:00'), saida: z('2026-12-02T11:00:00'), entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['promessa de hoje para hoje, saída antes da promessa, entrada', { data: HOJE, prometidaEm: z('2026-12-02T10:00:00'), saida: z('2026-12-02T09:00:00'), entrada: ENTRADA_2H }, 'Retorno para hoje', 'Follow-up'],
  // Saída anterior à promessa ou à ação não cumpre.
  ['saída anterior à promessa, entrada hoje', { data: ONTEM, prometidaEm: PROMESSA_ONTEM, saida: z('2026-12-01T12:00:00'), entrada: ENTRADA_2H }, 'Retorno vencido', 'Follow-up'],
  ['sem saída, entrada hoje', { data: ONTEM, prometidaEm: PROMESSA_ONTEM, entrada: ENTRADA_2H }, 'Retorno vencido', 'Follow-up'],
  ['ação criada depois da saída, entrada hoje', { data: ONTEM, ...base, acaoCriadaEm: z('2026-12-01T20:00:00'), entrada: ENTRADA_2H }, 'Retorno vencido', 'Follow-up'],
  ['ação criada antes da saída, sem promessa, entrada hoje', { data: ONTEM, saida: SAIDA_ONTEM, acaoCriadaEm: z('2026-12-01T12:00:00'), entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['ação para amanhã, entrada hoje', { data: '2026-12-03', acaoCriadaEm: z('2026-12-01T12:00:00'), entrada: ENTRADA_2H }, null, null],
  // Com proposta.
  ['cumprida com proposta anterior, entrada hoje', { data: ONTEM, ...base, proposta: z('2026-12-01T12:00:00'), entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['cumprida com proposta de 72 h, sem entrada', { data: ONTEM, ...base, proposta: z('2026-11-29T15:00:00') }, null, null],
  ['não cumprida com proposta, sem entrada', { data: ONTEM, proposta: z('2026-11-29T15:00:00') }, 'Retorno vencido', 'Propostas a retomar'],
  ['não cumprida com proposta, entrada depois da proposta', { data: ONTEM, proposta: z('2026-11-29T15:00:00'), entrada: ENTRADA_2H }, 'Retorno vencido', 'Follow-up'],
  ['proposta há exatamente 48 h', { proposta: z('2026-11-30T15:00:00') }, 'Proposta aguardando cliente', 'Propostas a retomar'],
  ['proposta há 47 h 59 min', { proposta: z('2026-11-30T15:01:00') }, null, null],
  ['proposta antiga e saída há 47 h', { proposta: z('2026-11-29T15:00:00'), saida: z('2026-11-30T16:00:00') }, null, null],
  ['proposta antiga e saída há 48 h', { proposta: z('2026-11-29T15:00:00'), saida: z('2026-11-30T15:00:00') }, 'Proposta aguardando cliente', 'Propostas a retomar'],
  ['proposta seguida de entrada do cliente', { proposta: z('2026-11-29T15:00:00'), entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  // Sem promessa nem ação.
  ['entrada sem resposta', { entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['entrada respondida', { entrada: z('2026-12-02T10:00:00'), saida: ENTRADA_2H }, null, null],
] as [string, Partial<Sinal>, Motivo, Fila][]).map(([nome, s, motivo, fila]) => [nome,
  { data: null, entrada: null, saida: null, envio: null, proposta: null, feita: null, prometidaEm: null, acaoCriadaEm: null, ...s }, motivo, fila]);

/** Contadores do ?resumo esperados para um conjunto de linhas classificadas. */
export function contadoresEsperados(linhas: { motivo: string | null; fila: string | null }[]) {
  const n = (f: (l: { motivo: string | null; fila: string | null }) => boolean) => linhas.filter((l) => l.motivo !== null && f(l)).length;
  return {
    mensagens: n((l) => l.motivo === 'Mensagem aguardando resposta'),
    vencidos: n((l) => l.fila === 'Follow-up' && l.motivo === 'Retorno vencido'),
    paraHoje: n((l) => l.fila === 'Follow-up' && l.motivo === 'Retorno para hoje'),
    followup: n((l) => l.fila === 'Follow-up'),
    propostas: n((l) => l.fila === 'Propostas a retomar'),
  };
}
