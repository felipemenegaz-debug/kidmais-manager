// Retenção de 30 dias da importação por IA (A2 do plano A) rodando dentro do próprio servidor web, como a fila da Meta
// (lib/marketing/meta/ciclo-embutido.ts). Só começa com IMPORTACAO_RETENCAO_EMBUTIDA=on. Sem sobreposição no processo:
// o próximo ciclo só é agendado quando o anterior termina; o timer não segura o processo no desligamento (unref).
// Dois processos ao mesmo tempo (troca de deploy) não se atrapalham: a função da 157 trava o documento (FOR UPDATE) e a
// segunda chamada não acha nada a eliminar. Sem a 157 no banco, o ciclo não escreve nada.

import { flagLigada } from "../config/ler.ts";
import type { ResumoRetencao } from "./eliminacao.ts";

export const PRIMEIRA_ESPERA_MS = 10 * 60_000;
export const ESPERA_MS = 24 * 60 * 60_000;

type Temporizador = { unref?: () => unknown };

export type DependenciasRetencao = {
  processar: () => Promise<ResumoRetencao | null>;
  agendar: (fn: () => void, ms: number) => Temporizador;
  log: (mensagem: string) => void;
};

export function retencaoLigada(env: Record<string, string | undefined>) {
  return flagLigada("IMPORTACAO_RETENCAO_EMBUTIDA", env);
}

export async function cicloRetencao(deps: Pick<DependenciasRetencao, "processar" | "log">) {
  try {
    const r = await deps.processar();
    if (!r) {
      deps.log("[importação] Retenção sem a 157 no banco; nada eliminado.");
      return true;
    }
    if (r.candidatos) {
      deps.log(`[importação] Retenção: ${r.eliminados} eliminado(s), ${r.semMudanca} sem mudança, ${r.pulados} pulado(s), ${r.falhas} falha(s)${r.falhas && r.codigosFalha?.length ? ` (SQLSTATE ${r.codigosFalha.join(", ")})` : ""}.`);
    }
    return true;
  } catch {
    // Sem detalhe do erro: pode carregar dados do banco. O próximo ciclo tenta de novo.
    deps.log("[importação] Ciclo da retenção falhou.");
    return false;
  }
}

export function iniciarRetencao(env: Record<string, string | undefined>, deps: DependenciasRetencao) {
  if (!retencaoLigada(env)) return false;
  const proximo = (ms: number) => {
    const t = deps.agendar(() => { void cicloRetencao(deps).finally(() => proximo(ESPERA_MS)); }, ms);
    t.unref?.();
  };
  proximo(PRIMEIRA_ESPERA_MS);
  deps.log("[importação] Retenção de 30 dias ligada no web (uma vez por dia).");
  return true;
}
