import type { BloqueioAgendaRecord, ConfiguracaoAgendaRecord, OcupacaoConfirmadaRecord } from "../repositories";

const DATA_ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function dataIsoValida(data: string) {
  if (!DATA_ISO_RE.test(data)) return false;
  const [ano, mes, dia] = data.split("-").map(Number);
  const parsed = new Date(Date.UTC(ano, mes - 1, dia));
  return (
    parsed.getUTCFullYear() === ano &&
    parsed.getUTCMonth() === mes - 1 &&
    parsed.getUTCDate() === dia
  );
}

export function adicionarDiasIso(data: string, dias: number) {
  const [ano, mes, dia] = data.split("-").map(Number);
  const value = new Date(Date.UTC(ano, mes - 1, dia + dias));
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}-${String(value.getUTCDate()).padStart(2, "0")}`;
}

export function diferencaDiasIso(inicio: string, fim: string) {
  const [ai, mi, di] = inicio.split("-").map(Number);
  const [af, mf, df] = fim.split("-").map(Number);
  const a = Date.UTC(ai, mi - 1, di);
  const b = Date.UTC(af, mf - 1, df);
  return Math.floor((b - a) / 86_400_000);
}

export function horaParaMinutos(hora: string) {
  const [h, m] = hora.split(":").map(Number);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    throw new Error(`Horário inválido: ${hora}`);
  }
  return h * 60 + m;
}

const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/**
 * Duração (minutos) de um intervalo HH:MM[:SS] no mesmo dia; null quando algum horário é inválido ou o fim não é
 * posterior ao início (parecer do Astra, P3: nunca lança). Sem dependência de servidor: a tela de edição também usa.
 */
export function duracaoDoIntervalo(inicio: string, fim: string): number | null {
  if (!HORA_RE.test(inicio) || !HORA_RE.test(fim)) return null;
  const minutos = horaParaMinutos(fim.slice(0, 5)) - horaParaMinutos(inicio.slice(0, 5));
  return minutos > 0 ? minutos : null;
}

/** Limite único de duração (minutos) aceito pelas rotas e pelo pacote: cabe no mesmo dia. */
export const DURACAO_MINIMA_MINUTOS = 5;
export const DURACAO_MAXIMA_MINUTOS = 24 * 60 - 1;

/** A duração informada quando é um inteiro dentro do limite único; null caso contrário (inclusive texto, NaN, vazio). */
export function duracaoAceita(minutos: unknown): number | null {
  const n = typeof minutos === "string" && minutos.trim() !== "" ? Number(minutos) : minutos;
  return typeof n === "number" && Number.isInteger(n) && n >= DURACAO_MINIMA_MINUTOS && n <= DURACAO_MAXIMA_MINUTOS ? n : null;
}

export function minutosParaHora(total: number) {
  if (!Number.isInteger(total) || total < 0 || total >= 24 * 60) {
    throw new Error(`Minutos fora do mesmo dia: ${total}`);
  }
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function intervalosSobrepoem(
  inicioA: number,
  fimA: number,
  inicioB: number,
  fimB: number,
) {
  return inicioA < fimB && fimA > inicioB;
}

export type HorarioCandidatoCalculado = {
  inicio: string;
  fim: string;
  inicioMinutos: number;
  fimMinutos: number;
  ajusteMinutos: number;
};

export function gerarHorariosCandidatos(
  config: ConfiguracaoAgendaRecord,
): HorarioCandidatoCalculado[] {
  const inicioBase = horaParaMinutos(config.horarioInicioPadrao);
  const fimBase = horaParaMinutos(config.horarioFimPadrao);
  const duracao = fimBase - inicioBase;
  // H-2: "antes" e "depois" separados (o depois já vem resolvido como coalesce(depois, antes) pelo repositório).
  // Os CHECKs (005 e 143) garantem os dois lados múltiplos do passo, então o ajuste 0 (original) sempre aparece.
  const antes = config.toleranciaInicioMinutos;
  const depois = config.toleranciaInicioDepoisMinutos ?? antes;
  const passo = config.passoInicioMinutos;
  const candidatos: HorarioCandidatoCalculado[] = [];

  for (let ajuste = 0 - antes; ajuste <= depois; ajuste += passo) { // 0 - antes: nunca -0 com antes = 0
    const inicio = inicioBase + ajuste;
    const fim = inicio + duracao;

    if (inicio < 0 || fim >= 24 * 60) continue;

    candidatos.push({
      inicio: minutosParaHora(inicio),
      fim: minutosParaHora(fim),
      inicioMinutos: inicio,
      fimMinutos: fim,
      ajusteMinutos: ajuste,
    });
  }

  return candidatos;
}

export function bloqueioConflitaComCandidato(
  bloqueio: BloqueioAgendaRecord,
  candidato: Pick<HorarioCandidatoCalculado, "inicioMinutos" | "fimMinutos">,
) {
  if (bloqueio.diaInteiro) return true;
  if (!bloqueio.horarioInicio || !bloqueio.horarioFim) return true;

  return intervalosSobrepoem(
    candidato.inicioMinutos,
    candidato.fimMinutos,
    horaParaMinutos(bloqueio.horarioInicio),
    horaParaMinutos(bloqueio.horarioFim),
  );
}


export function ocupacaoConflitaComCandidato(
  ocupacao: OcupacaoConfirmadaRecord,
  candidato: Pick<HorarioCandidatoCalculado, "inicioMinutos" | "fimMinutos">,
) {
  return intervalosSobrepoem(
    candidato.inicioMinutos,
    candidato.fimMinutos,
    horaParaMinutos(ocupacao.horarioInicio),
    horaParaMinutos(ocupacao.horarioFim),
  );
}
