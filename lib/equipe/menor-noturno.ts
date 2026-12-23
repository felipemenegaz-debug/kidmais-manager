import type { DbExecutor } from '../db/contracts.ts';
import { faixaDeIdadeDoProfissional } from '../equipe-app/idade.ts';
import { localSaoPaulo } from './domain.ts';

/**
 * Trava de 16 e 17 anos no turno da noite (regra aprovada por Felipe em 22/12/2026, fatia B1b da tela B).
 *
 * - Turno noturno: passa das 22h ou começa antes das 5h, no horário de São Paulo. Terminar às 22h em ponto ou começar às 5h em
 *   ponto não é noturno.
 * - Quem tem 16 ou 17 anos na data em que o turno começa não recebe convite, não aceita e não é escalado direto nesse turno.
 * - Idade desconhecida (sem a 171, sem vínculo com a conta do app ou sem data de nascimento) não trava: o buffet decide.
 * - A idade é lida do vínculo da conta do app (lib/equipe-app/idade.ts) com o cadastro do profissional já travado pelo chamador.
 * - Quem decide se o turno é da noite é o PostgreSQL, com a precisão do timestamptz (r2 do Astra, P2): um Date do JavaScript só
 *   guarda milissegundos, e 22:00:00.000001 viraria 22h em ponto. turnoNoturno abaixo é a mesma regra para quem só tem a hora.
 * - Recusa nunca grava nada: o chamador responde antes de qualquer escrita.
 */

const MIN = 60_000;
const NOITE_COMECA = 22 * 60 * MIN;
const NOITE_TERMINA = 5 * 60 * MIN;
const DIA = 24 * 60 * MIN;

/** Minutos desde a meia-noite local (São Paulo) de um instante, e a data local "YYYY-MM-DD". */
function localDe(instante: Date) {
  const texto = localSaoPaulo(instante);
  return { data: texto.slice(0, 10), minutos: Number(texto.slice(11, 13)) * 60 + Number(texto.slice(14, 16)) };
}

/** true quando o turno [inicio, fim) tem algum instante entre 22h e 5h no horário de São Paulo (sem arredondar: 22:00:10 já é noite). */
export function turnoNoturno(inicio: Date, fim: Date): boolean {
  const duracao = fim.getTime() - inicio.getTime();
  if (!Number.isFinite(duracao) || duracao <= 0) return false;
  // Fuso em minutos inteiros: os segundos e milissegundos do instante são os mesmos na hora local.
  const s = localDe(inicio).minutos * MIN + (((inicio.getTime() % MIN) + MIN) % MIN);
  const e = s + duracao;
  // Janelas da noite contadas a partir da meia-noite do dia em que o turno começa: madrugada do dia, noite do dia e madrugada
  // seguinte, e assim por diante (um turno tem no máximo 24h, mas a conta vale para qualquer duração).
  for (let base = 0; base - DIA < e; base += DIA) {
    if (s < base + NOITE_TERMINA && base < e) return true;
    if (s < base + DIA + NOITE_TERMINA && base + NOITE_COMECA < e) return true;
  }
  return false;
}

/** Data local (São Paulo) em que o turno começa: é nela que a idade é medida. */
export function dataDoTurno(inicio: Date): string {
  return localDe(inicio).data;
}

/** Mensagem para quem monta a equipe (painel): diz quem, por que e o que fazer. */
export function mensagemMenorNoturnoPainel(nome: string): string {
  return `${nome.trim()} tem 16 ou 17 anos, e este turno passa das 22h ou começa antes das 5h. Menores de 18 anos não podem trabalhar à noite: escolha outra pessoa ou mude o horário da vaga.`;
}

/** Mensagem para a própria pessoa (link ou app): sem jargão, com o próximo passo. */
export const MSG_MENOR_NOTURNO_PESSOA = 'Este turno passa das 22h ou começa antes das 5h, e quem tem menos de 18 anos não pode trabalhar nesse horário. Por isso não dá para aceitar este convite. Se quiser, fale com o buffet sobre outro turno.';

/** A vaga gravada (vagaId: lida no banco, com microssegundos) ou um turno novo vindo de data e hora (inicio e fim). */
export type EntradaMenorNoturno = { empresaId: string; prestadorId: string } & ({ vagaId: string } | { inicio: Date; fim: Date });

/** Regra da noite em SQL sobre s e e locais (timestamp de São Paulo): alguma janela [dia 22h, dia+1 5h) cruza [s, e). */
const NOITE_SQL = `t.e>t.s AND EXISTS (SELECT 1 FROM generate_series(t.s::date::timestamp - interval '1 day', t.e::date::timestamp, interval '1 day') d(dia)
  WHERE t.s < d.dia + interval '29 hours' AND d.dia + interval '22 hours' < t.e)`;
const LOCAL_SQL = (col: string) => '(' + col + " AT TIME ZONE 'America/Sao_Paulo')";

type TurnoNoBanco = { noturno: boolean; data: string };

async function turnoNoBanco(tx: DbExecutor, i: EntradaMenorNoturno): Promise<TurnoNoBanco | null> {
  if ('vagaId' in i) {
    return (await tx.query<TurnoNoBanco>(`SELECT (${NOITE_SQL}) AS noturno,t.s::date::text AS data
      FROM (SELECT ${LOCAL_SQL('v.inicio')} AS s,${LOCAL_SQL('v.fim')} AS e FROM festa_vagas v WHERE v.id=$1::uuid AND v.empresa_id=$2::uuid) t`,
    [i.vagaId, i.empresaId])).rows[0] ?? null;
  }
  return (await tx.query<TurnoNoBanco>(`SELECT (${NOITE_SQL}) AS noturno,t.s::date::text AS data
    FROM (SELECT ${LOCAL_SQL('$1::timestamptz')} AS s,${LOCAL_SQL('$2::timestamptz')} AS e) t`, [i.inicio.toISOString(), i.fim.toISOString()])).rows[0] ?? null;
}

/** Vagas (das dadas, desta empresa) cujo turno gravado é da noite, decidido no banco. */
export async function vagasNoturnas(tx: DbExecutor, empresaId: string, vagaIds: string[]) {
  if (!vagaIds.length) return new Set<string>();
  return new Set((await tx.query<{ id: string }>(`SELECT t.id FROM (SELECT v.id,${LOCAL_SQL('v.inicio')} AS s,${LOCAL_SQL('v.fim')} AS e FROM festa_vagas v
    WHERE v.empresa_id=$1::uuid AND v.id=ANY($2::uuid[])) t WHERE ${NOITE_SQL}`, [empresaId, vagaIds])).rows.map(r => r.id));
}

/**
 * true quando o profissional tem 16 ou 17 anos na data do turno e o turno é noturno. Só lê. O chamador já travou o cadastro do
 * profissional (prestadores FOR UPDATE), então a leitura do vínculo segue a ordem de travas do painel (prestador → pessoa).
 */
export async function menorNoTurnoNoturno(tx: DbExecutor, i: EntradaMenorNoturno): Promise<boolean> {
  const t = await turnoNoBanco(tx, i);
  if (!t?.noturno) return false;
  return (await faixaDeIdadeDoProfissional(tx, { empresaId: i.empresaId, prestadorId: i.prestadorId, naData: t.data })) === 'MENOR_16_17';
}
