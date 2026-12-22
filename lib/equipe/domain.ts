/**
 * Equipe da festa (M02-F1) — regras puras, sem banco.
 *
 * Turnos são intervalos semiabertos [início, fim): turnos encostados (um termina quando o outro começa) não conflitam.
 * Horários de entrada são de America/Sao_Paulo; fim menor que o início é no dia seguinte (22h–02h). Fim igual ao início é
 * recusado (C10): não existe turno de duração zero nem de 24 h por engano.
 * O previsto nunca transforma desconhecido em zero: zero informado, valor desconhecido e vaga descoberta são contados
 * em separado.
 */

export const FUSO = 'America/Sao_Paulo';

export type Intervalo = { inicio: Date; fim: Date };

/** Sobreposição de intervalos semiabertos. Encostados não conflitam. */
export function conflita(a: Intervalo, b: Intervalo) {
  return a.inicio.getTime() < b.fim.getTime() && b.inicio.getTime() < a.fim.getTime();
}

const HORA = /^([01][0-9]|2[0-3]):([0-5][0-9])(?::[0-5][0-9])?$/;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

export function horaValida(h: string) { return HORA.test(h); }
export function dataValida(d: string) {
  if (!DATA.test(d)) return false;
  const t = new Date(d + 'T12:00:00Z');
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

function hhmm(h: string) { return h.slice(0, 5); }

function diaSeguinte(data: string) {
  const d = new Date(data + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export const MSG_TURNO_VAZIO = 'O fim do turno precisa ser diferente do início.';

/** Fim igual ao início (15:00–15:00): recusado no schema, no serviço e na tela (C10). */
export function turnoVazio(horaInicio: string, horaFim: string) { return hhmm(horaInicio) === hhmm(horaFim); }

/** Turno local (sem fuso) a partir de data e horas; fim < início vai para o dia seguinte; fim = início é erro. */
export function turnoLocal(data: string, horaInicio: string, horaFim: string) {
  const ini = hhmm(horaInicio), fim = hhmm(horaFim);
  if (ini === fim) throw new RangeError(MSG_TURNO_VAZIO);
  const dataFim = fim < ini ? diaSeguinte(data) : data;
  return { inicio: `${data}T${ini}:00`, fim: `${dataFim}T${fim}:00` };
}

/** Desvio (minutos) de America/Sao_Paulo em relação ao UTC no instante dado. */
function desvioMinutos(instante: Date) {
  const p = new Intl.DateTimeFormat('sv-SE', {
    timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(instante);
  const g = (n: string) => Number(p.find(x => x.type === n)!.value);
  const local = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return Math.round((local - instante.getTime()) / 60000);
}

/**
 * Instante real de um horário local de São Paulo ("YYYY-MM-DDTHH:MM:SS"), com a MESMA convenção do
 * `timestamp AT TIME ZONE 'America/Sao_Paulo'` do PostgreSQL (DetermineTimeZoneOffsetInternal), que o comando de vaga da
 * F1 usa (service.ts, turnoReal). M02-F1c.1 r3 (P2 do Astra):
 * - horário comum: o único instante que existe;
 * - horário repetido (fim do horário de verão, ex.: 16/02/2019 23:30): a ocorrência POSTERIOR, com o desvio de depois
 *   da mudança (23:30 -03 = 02:30Z);
 * - horário inexistente (início do horário de verão, ex.: 04/11/2018 00:30): o desvio de ANTES da mudança
 *   (00:30 -03 = 03:30Z, que no relógio é 01:30 -02).
 * Nos dois casos especiais o PostgreSQL fica com o maior dos dois candidatos (local menos o desvio de antes, local menos
 * o desvio de depois). Como ele, supõe desvio menor que 24 h e mudanças a mais de 48 h uma da outra.
 */
export function instanteSaoPaulo(local: string) {
  const comoUtc = new Date(local + 'Z').getTime();
  const DIA = 24 * 60 * 60000;
  const antes = desvioMinutos(new Date(comoUtc - DIA)), depois = desvioMinutos(new Date(comoUtc + DIA));
  const tAntes = comoUtc - antes * 60000;
  if (antes === depois) return new Date(tAntes);
  const tDepois = comoUtc - depois * 60000;
  const valeAntes = desvioMinutos(new Date(tAntes)) === antes, valeDepois = desvioMinutos(new Date(tDepois)) === depois;
  if (valeAntes && !valeDepois) return new Date(tAntes);
  if (valeDepois && !valeAntes) return new Date(tDepois);
  return new Date(Math.max(tAntes, tDepois));
}

/** Horário local de São Paulo de um instante, "YYYY-MM-DDTHH:MM". */
export function localSaoPaulo(instante: Date) {
  return new Date(instante.getTime() + desvioMinutos(instante) * 60000).toISOString().slice(0, 16);
}

export function intervaloLocal(data: string, horaInicio: string, horaFim: string): Intervalo {
  const t = turnoLocal(data, horaInicio, horaFim);
  return { inicio: instanteSaoPaulo(t.inicio), fim: instanteSaoPaulo(t.fim) };
}

/** Duração máxima de uma vaga, a mesma do CHECK kidmais167_vagas_turno_check da 167 (fim - inicio <= interval '24 hours'). */
export const TURNO_MAX_MINUTOS = 24 * 60;

export type EntradaTurno = { data: string; horaInicio: string; horaFim: string };

/**
 * Turno real → a entrada que o comando de vaga da F1 recebe (data local do início e as duas horas), ou null quando o comando
 * não consegue representá-lo: duração fora de (0, 24 h] do CHECK da 167, horas iguais (turno vazio, C10: exatamente 24 h
 * cai aqui) ou instantes que a reconstrução por intervaloLocal (o mesmo turnoLocal do comando) não devolve exatamente
 * (mais de 24 h, mudança de fuso). M02-F1c.1 r2 (P2-1 do Astra): a sugestão só oferece turnos que a F1 grava.
 */
export function entradaDoTurno(t: Intervalo): EntradaTurno | null {
  const duracao = t.fim.getTime() - t.inicio.getTime();
  if (!(duracao > 0) || duracao > TURNO_MAX_MINUTOS * 60000) return null;
  const ini = localSaoPaulo(t.inicio), fim = localSaoPaulo(t.fim);
  const e = { data: ini.slice(0, 10), horaInicio: ini.slice(11, 16), horaFim: fim.slice(11, 16) };
  if (turnoVazio(e.horaInicio, e.horaFim)) return null;
  const r = intervaloLocal(e.data, e.horaInicio, e.horaFim);
  return r.inicio.getTime() === t.inicio.getTime() && r.fim.getTime() === t.fim.getTime() ? e : null;
}

/**
 * Horário da festa no snapshot da versão vigente: data obrigatória; horários opcionais ("HH:MM" ou "HH:MM:SS").
 * Unidade (C7): estabelecimento e salão do fechamento da festa, lidos pelo serviço; ausentes = não informados.
 */
export type RefFesta = { data: string | null; inicio: string | null; fim: string | null; estabelecimentoId?: string | null; salaoId?: string | null };

export function refDoSnapshot(snapshot: unknown): RefFesta {
  const e = (snapshot as { evento?: { data?: unknown; horarioInicio?: unknown; horarioFim?: unknown } } | null)?.evento;
  const data = typeof e?.data === 'string' && dataValida(e.data.slice(0, 10)) ? e.data.slice(0, 10) : null;
  const h = (v: unknown) => (typeof v === 'string' && horaValida(v) ? hhmm(v) : null);
  return { data, inicio: h(e?.horarioInicio), fim: h(e?.horarioFim) };
}

/** Janela da festa como intervalo real, ou null quando o snapshot não tem data e os dois horários. */
export function janelaDaFesta(ref: RefFesta): Intervalo | null {
  if (!ref.data || !ref.inicio || !ref.fim || turnoVazio(ref.inicio, ref.fim)) return null;
  return intervaloLocal(ref.data, ref.inicio, ref.fim);
}

export type SituacaoHorario = 'DENTRO' | 'FORA' | 'SEM_HORARIO';

/**
 * Turno contra o horário da festa (C8): qualquer extremidade fora da janela avisa (15h–19h com turno 18h55–23h avisa;
 * montagem antes ou desmontagem depois também avisam, e quem opera confirma). Sem data e os dois horários no contrato
 * não há comparação: a situação é SEM_HORARIO ("horário da festa não informado"), que só informa e não pede confirmação.
 */
export function situacaoHorario(turno: Intervalo, janela: Intervalo | null): SituacaoHorario {
  if (!janela) return 'SEM_HORARIO';
  const dentro = turno.inicio.getTime() >= janela.inicio.getTime() && turno.fim.getTime() <= janela.fim.getTime();
  return dentro ? 'DENTRO' : 'FORA';
}
export function foraDoHorario(turno: Intervalo, janela: Intervalo | null) { return situacaoHorario(turno, janela) === 'FORA'; }
export const MSG_HORARIO_NAO_INFORMADO = 'Horário da festa não informado: o turno não foi comparado.';
export function mensagemForaDoHorario(ref: RefFesta) {
  return `O turno passa do horário da festa (${ref.inicio ?? '?'}–${ref.fim ?? '?'}). Confirme se é montagem, desmontagem ou hora extra.`;
}

/** Referência gravada na vaga (horário e unidade da festa quando o turno foi definido ou revisado). */
export type RefVaga = { data: string; inicio: string | null; fim: string | null; estabelecimentoId?: string | null; salaoId?: string | null };

export type CampoRevisao = 'data' | 'inicio' | 'fim' | 'estabelecimento' | 'salao';

/**
 * Remarcação ou transferência: o que a festa vigente tem de diferente do que a vaga conheceu (data, início, fim,
 * estabelecimento, salão). Ajuste manual do turno não importa. Troca de estabelecimento e troca de salão aparecem
 * separadas (C7): a mesma unidade com outro salão é só "salao".
 */
export function mudancas(vaga: RefVaga, atual: RefFesta): CampoRevisao[] {
  const n = (v: string | null | undefined) => (v ? hhmm(v) : null);
  const u = (v: string | null | undefined) => v ?? null;
  const r: CampoRevisao[] = [];
  if (vaga.data !== atual.data) r.push('data');
  if (n(vaga.inicio) !== n(atual.inicio)) r.push('inicio');
  if (n(vaga.fim) !== n(atual.fim)) r.push('fim');
  if (u(vaga.estabelecimentoId) !== u(atual.estabelecimentoId)) r.push('estabelecimento');
  if (u(vaga.salaoId) !== u(atual.salaoId)) r.push('salao');
  return r;
}
export function precisaRevisar(vaga: RefVaga, atual: RefFesta) { return mudancas(vaga, atual).length > 0; }

/**
 * Turno sugerido depois da remarcação: o turno atual deslocado pela mesma diferença entre o início antigo e o novo da
 * festa (sem horário, pela diferença de datas). Só sugestão: quem opera decide.
 */
export function turnoSugerido(turno: Intervalo, antes: RefVaga, depois: RefFesta): Intervalo | null {
  if (!depois.data) return null;
  const base = (data: string, h: string | null) => instanteSaoPaulo(`${data}T${h ? hhmm(h) : '00:00'}:00`).getTime();
  const usarHora = !!(antes.inicio && depois.inicio);
  const delta = base(depois.data, usarHora ? depois.inicio : null) - base(antes.data, usarHora ? antes.inicio : null);
  return { inicio: new Date(turno.inicio.getTime() + delta), fim: new Date(turno.fim.getTime() + delta) };
}

/** Vaga para o previsto: só vagas abertas contam. `titular` ausente = vaga descoberta. */
export type VagaPrevisto = {
  encerrada: boolean;
  titular: null | { valorCentavos: number | null };
};

export type Previsto = {
  conhecidoCentavos: number;
  vagasComValor: number;
  vagasZero: number;
  vagasSemValor: number;
  vagasDescobertas: number;
};

/** Previsto pela designação vigente. Desconhecido nunca vira zero; zero informado é contado em separado. */
export function previsto(vagas: VagaPrevisto[]): Previsto {
  const r: Previsto = { conhecidoCentavos: 0, vagasComValor: 0, vagasZero: 0, vagasSemValor: 0, vagasDescobertas: 0 };
  for (const v of vagas) {
    if (v.encerrada) continue;
    if (!v.titular) { r.vagasDescobertas++; continue; }
    const valor = v.titular.valorCentavos;
    if (valor === null || valor === undefined) { r.vagasSemValor++; continue; }
    if (valor === 0) r.vagasZero++; else r.vagasComValor++;
    r.conhecidoCentavos += valor;
  }
  return r;
}

export function reais(centavos: number) {
  const inteiro = Math.trunc(centavos / 100), resto = Math.abs(centavos % 100);
  const milhar = inteiro.toLocaleString('pt-BR');
  return resto ? `R$ ${milhar},${String(resto).padStart(2, '0')}` : `R$ ${milhar}`;
}

function plural(n: number, um: string, varios: string) { return `${n} ${n === 1 ? um : varios}`; }

/** "R$ 400 conhecidos · 1 vaga sem valor · 1 vaga descoberta" (e "1 vaga a R$ 0" quando houver zero informado). */
export function textoPrevisto(p: Previsto) {
  const partes = [`${reais(p.conhecidoCentavos)} conhecidos`];
  if (p.vagasZero) partes.push(`${plural(p.vagasZero, 'vaga', 'vagas')} a R$ 0`);
  if (p.vagasSemValor) partes.push(plural(p.vagasSemValor, 'vaga sem valor', 'vagas sem valor'));
  if (p.vagasDescobertas) partes.push(plural(p.vagasDescobertas, 'vaga descoberta', 'vagas descobertas'));
  return partes.join(' · ');
}

/** Só a Gestão (papel persistido nesta empresa) vê e informa valores. */
export const PAPEL_GESTAO = 'REPRESENTANTE_AUTORIZADO';
export function veValores(papel: string) { return papel === PAPEL_GESTAO; }
/** Quem altera a regra de equipe por pacote (M02-F1c.3): decisão própria, separada de ver valores, mesmo sendo hoje o mesmo papel. */
export function podeEditarRegra(papel: string) { return papel === PAPEL_GESTAO; }

export function somenteDigitos(telefone: string) { return telefone.replace(/\D+/g, ''); }
