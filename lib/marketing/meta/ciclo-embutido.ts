import { flagLigada } from '../../config/ler.ts';
// Fila da Conversions API rodando dentro do próprio servidor web, como os avisos do comprovante
// (lib/pre-reserva/comprovante-avisos-embutido.ts). Só começa com META_CAPI_EMBUTIDO=on. Sem sobreposição: o próximo
// ciclo só é agendado quando o anterior termina; o timer não segura o processo no desligamento (unref). O envio real à
// Meta depende ainda de META_CAPI_ENVIO=real (lib/marketing/meta/graph.ts); sem ela, tudo é simulado.

export const PRIMEIRA_ESPERA_MS = 90_000;
export const ESPERA_MS = 60_000;

type Resumo = { varridos: number; enviados: number; simulados: number; falhas: number; descartados: number };
type Temporizador = { unref?: () => unknown };

export type DependenciasCicloMeta = {
  processar: () => Promise<Resumo>;
  agendar: (fn: () => void, ms: number) => Temporizador;
  log: (mensagem: string) => void;
};

export function cicloMetaLigado(env: Record<string, string | undefined>) {
  return flagLigada('META_CAPI_EMBUTIDO', env);
}

export async function cicloMeta(deps: Pick<DependenciasCicloMeta, 'processar' | 'log'>) {
  try {
    const r = await deps.processar();
    if (r.enviados || r.simulados || r.falhas || r.descartados) {
      deps.log(`[meta] ${r.enviados} enviado(s), ${r.simulados} simulado(s), ${r.falhas} falha(s), ${r.descartados} descartado(s).`);
    }
    return true;
  } catch {
    // Sem detalhe do erro: pode carregar dados do banco. 147 ausente cai aqui também; o próximo ciclo tenta de novo.
    deps.log('[meta] Ciclo da fila falhou.');
    return false;
  }
}

export function iniciarCicloMeta(env: Record<string, string | undefined>, deps: DependenciasCicloMeta) {
  if (!cicloMetaLigado(env)) return false;
  const proximo = (ms: number) => {
    const t = deps.agendar(() => { void cicloMeta(deps).finally(() => proximo(ESPERA_MS)); }, ms);
    t.unref?.();
  };
  proximo(PRIMEIRA_ESPERA_MS);
  deps.log('[meta] Fila da Conversions API ligada no web (a cada minuto).');
  return true;
}
