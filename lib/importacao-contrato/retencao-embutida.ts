// Retenção de 30 dias da importação por IA (A2 do plano A) rodando dentro do próprio servidor web, como a fila da Meta
// (lib/marketing/meta/ciclo-embutido.ts). Só começa com IMPORTACAO_RETENCAO_EMBUTIDA=on. Sem sobreposição no processo:
// o próximo ciclo só é agendado quando o anterior termina; o timer não segura o processo no desligamento (unref).
// Dois processos ao mesmo tempo (troca de deploy) não se atrapalham: a função da 157 trava o documento (FOR UPDATE) e a
// segunda chamada não acha nada a eliminar. Sem a 157 no banco, o ciclo não escreve nada.

import { flagLigada } from "../config/ler.ts";
import type { PosicaoRetencao, ResumoRetencao } from "./eliminacao.ts";

export const PRIMEIRA_ESPERA_MS = 10 * 60_000;
export const ESPERA_MS = 24 * 60 * 60_000;
/** Continuação quando o ciclo para no teto com lote cheio (r2 P2 do recorte A4): retoma da posição onde parou. */
export const ESPERA_CONTINUACAO_MS = 15 * 60_000;

type Temporizador = { unref?: () => unknown };

export type DependenciasRetencao = {
  processar: (inicio: PosicaoRetencao | null) => Promise<ResumoRetencao | null>;
  agendar: (fn: () => void, ms: number) => Temporizador;
  log: (mensagem: string) => void;
};

export function retencaoLigada(env: Record<string, string | undefined>) {
  return flagLigada("IMPORTACAO_RETENCAO_EMBUTIDA", env);
}

/** Um ciclo a partir de `inicio` (null = do começo). Devolve se rodou e de onde continuar (null = chegou ao fim). */
export async function cicloRetencao(deps: Pick<DependenciasRetencao, "processar" | "log">, inicio: PosicaoRetencao | null = null): Promise<{ ok: boolean; continuar: PosicaoRetencao | null }> {
  try {
    const r = await deps.processar(inicio);
    if (!r) {
      deps.log("[importação] Retenção sem a 157 no banco; nada eliminado.");
      return { ok: true, continuar: null };
    }
    if (r.candidatos) {
      deps.log(`[importação] Retenção: ${r.eliminados} eliminado(s), ${r.semMudanca} sem mudança, ${r.pulados} pulado(s), ${r.falhas} falha(s)${r.falhas && r.codigosFalha?.length ? ` (SQLSTATE ${r.codigosFalha.join(", ")})` : ""}.`);
    }
    if (r.continuar) deps.log("[importação] Retenção chegou ao teto do ciclo; continua em 15 minutos de onde parou.");
    return { ok: true, continuar: r.continuar ?? null };
  } catch {
    // Sem detalhe do erro: pode carregar dados do banco. O próximo ciclo tenta de novo.
    deps.log("[importação] Ciclo da retenção falhou.");
    return { ok: false, continuar: null };
  }
}

export function iniciarRetencao(env: Record<string, string | undefined>, deps: DependenciasRetencao) {
  if (!retencaoLigada(env)) return false;
  // A posição fica só na memória do processo: um reinício recomeça do início, o que só repete trabalho, nunca o pula.
  // Chegou ao fim (ou falhou) ⇒ a próxima varredura é a diária, do começo, e retenta o que falhou.
  const proximo = (ms: number, inicio: PosicaoRetencao | null) => {
    const t = deps.agendar(() => {
      void cicloRetencao(deps, inicio).then(
        r => proximo(r.continuar ? ESPERA_CONTINUACAO_MS : ESPERA_MS, r.continuar),
        () => proximo(ESPERA_MS, null),
      );
    }, ms);
    t.unref?.();
  };
  proximo(PRIMEIRA_ESPERA_MS, null);
  deps.log("[importação] Retenção de 30 dias ligada no web (uma vez por dia).");
  return true;
}
