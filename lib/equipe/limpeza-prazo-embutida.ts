import { modoDaFlag, type Ambiente } from '../config/ler.ts';
import { registrar } from '../log/registro.ts';
import type { ModoLimpeza, ResumoLimpeza } from './limpeza-prazo.ts';

// Limpeza por prazo dos profissionais (lib/equipe/limpeza-prazo.ts) no próprio web, uma vez por dia, como a retenção da importação.
// Só com EQUIPE_LIMPEZA_PRAZO: "contar" não apaga nada; "apagar" remove. O próximo ciclo só é agendado quando o anterior termina, e o
// timer não segura o desligamento (unref). Dois processos juntos (troca de deploy) não se atrapalham: cada pessoa é decidida travada.

export const PRIMEIRA_ESPERA_MS = 20 * 60_000;
export const ESPERA_MS = 24 * 60 * 60_000;
export const ESPERA_CONTINUACAO_MS = 15 * 60_000;

export type DependenciasLimpeza = {
  processar: (modo: ModoLimpeza, inicio: string | null) => Promise<ResumoLimpeza | null>;
  agendar: (fn: () => void, ms: number) => { unref?: () => unknown };
  /** Só os testes passam: por padrão a linha vai para o log do servidor. */
  saida?: (linha: string) => void;
};

export const SITUACAO_MUDOU = 'SITUACAO_MUDOU';
export const MIGRATION_AUSENTE = 'MIGRATION_AUSENTE';
/** Só o SQLSTATE ou um dos dois códigos fixos da própria rotina, sem dado de ninguém (SQLSTATE sempre tem algarismo; `EPIPE` não é um): a mensagem, a tabela e a rotina do erro não vão para o log. */
export function codigoDaFalha(erro: unknown) {
  const c = (erro as { code?: unknown } | null)?.code;
  return c === SITUACAO_MUDOU || c === MIGRATION_AUSENTE || (typeof c === 'string' && /^(?=.*\d)[0-9A-Z]{5}$/.test(c)) ? c as string : 'SEM_CODIGO';
}

/** null = desligada. Valor desconhecido também desliga. */
export function modoDaLimpeza(env: Ambiente): ModoLimpeza | null {
  const m = modoDaFlag('EQUIPE_LIMPEZA_PRAZO', env);
  return m === 'contar' || m === 'apagar' ? m : null;
}

/** Uma linha por resultado, só com a contagem: nunca nome, id de pessoa ou de empresa. Resultado zerado não sai, menos o total. */
export function registrarResumo(r: ResumoLimpeza, saida?: (linha: string) => void) {
  const linhas = Object.entries({ ANALISADOS: r.analisados, EMPRESAS: r.empresas, FALHAS: r.falhas, ...r.decisoes });
  for (const [motivo, quantidade] of linhas) {
    if (!quantidade && motivo !== 'ANALISADOS') continue;
    if (r.modo === 'contar') registrar('[Kidmais equipe]', 'limpeza por prazo contada', { motivo, quantidade }, 'info', saida);
    else registrar('[Kidmais equipe]', 'limpeza por prazo feita', { motivo, quantidade }, 'info', saida);
  }
  for (const falha of r.codigosFalha) registrar('[Kidmais equipe]', 'falha na limpeza por prazo', { falha }, 'aviso', saida);
}

/** Um ciclo a partir de `inicio`. Devolve de onde continuar, ou null quando chegou ao fim ou falhou. */
export async function cicloLimpeza(deps: Pick<DependenciasLimpeza, 'processar' | 'saida'>, modo: ModoLimpeza, inicio: string | null = null) {
  try {
    const r = await deps.processar(modo, inicio);
    if (r) registrarResumo(r, deps.saida);
    else registrar('[Kidmais equipe]', 'limpeza por prazo sem a migration no banco', { motivo: modo }, 'aviso', deps.saida);
    return r?.continuar ?? null;
  } catch (erro) {
    // O próximo ciclo tenta de novo.
    registrar('[Kidmais equipe]', 'ciclo da limpeza por prazo falhou', { falha: codigoDaFalha(erro) }, 'erro', deps.saida);
    return null;
  }
}

export function iniciarLimpeza(env: Ambiente, deps: DependenciasLimpeza) {
  const modo = modoDaLimpeza(env);
  if (!modo) return false;
  const proximo = (ms: number, inicio: string | null) => {
    const t = deps.agendar(() => { void cicloLimpeza(deps, modo, inicio).then(c => proximo(c ? ESPERA_CONTINUACAO_MS : ESPERA_MS, c)); }, ms);
    t.unref?.();
  };
  proximo(PRIMEIRA_ESPERA_MS, null);
  registrar('[Kidmais equipe]', 'limpeza por prazo ligada', { motivo: modo }, 'info', deps.saida);
  return true;
}
