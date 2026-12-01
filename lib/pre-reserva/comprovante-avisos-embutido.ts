// Avisos do comprovante do sinal rodando dentro do próprio servidor web (decisão de Felipe em 01/12/2026: "Junto do web").
// O worker separado (scripts/pre-reserva-comprovantes-worker.mjs) só alcança localhost, e no Render nenhum serviço roda ao
// lado do web; por isso o instrumentation.ts liga este ciclo no processo do web. Mesma função da rota de avisos
// (processarAvisosComprovantes), com a mesma trava consultiva por pedido: dois processos não mandam o mesmo aviso.
//
// Só começa com PRE_RESERVA_COMPROVANTE=on e PRE_RESERVA_COMPROVANTE_AVISOS_EMBUTIDO=on. Sem sobreposição: o próximo ciclo
// só é agendado quando o anterior termina. Os timers não seguram o processo no desligamento (unref).

export const PRIMEIRA_ESPERA_MS = 60_000;
export const ESPERA_MS = 5 * 60_000;

type Resultado = { desligado: boolean; instalada?: boolean; enviados: number; falhas: number };
type Temporizador = { unref?: () => unknown };

export type DependenciasAvisosEmbutidos = {
  processar: () => Promise<Resultado>;
  agendar: (fn: () => void, ms: number) => Temporizador;
  log: (mensagem: string) => void;
};

export function avisosEmbutidosLigados(env: Record<string, string | undefined>) {
  return env.PRE_RESERVA_COMPROVANTE === 'on' && env.PRE_RESERVA_COMPROVANTE_AVISOS_EMBUTIDO === 'on';
}

export async function cicloEmbutido(deps: Pick<DependenciasAvisosEmbutidos, 'processar' | 'log'>) {
  try {
    const d = await deps.processar();
    if (d.desligado) deps.log('[comprovantes] Avisos: chave desligada.');
    else if (d.instalada === false) deps.log('[comprovantes] Avisos: migration 145 ausente.');
    else if (d.enviados || d.falhas) deps.log(`[comprovantes] Avisos: ${d.enviados} enviado(s), ${d.falhas} falha(s).`);
    return true;
  } catch {
    // Sem detalhe do erro: pode carregar dados do banco. O próximo ciclo tenta de novo.
    deps.log('[comprovantes] Avisos: ciclo falhou.');
    return false;
  }
}

/** Liga o ciclo quando as duas chaves estão ligadas. Devolve se ligou. */
export function iniciarAvisosEmbutidos(env: Record<string, string | undefined>, deps: DependenciasAvisosEmbutidos) {
  if (!avisosEmbutidosLigados(env)) return false;
  const proximo = (ms: number) => {
    const t = deps.agendar(() => { void cicloEmbutido(deps).finally(() => proximo(ESPERA_MS)); }, ms);
    t.unref?.();
  };
  proximo(PRIMEIRA_ESPERA_MS);
  deps.log('[comprovantes] Avisos à Gestão ligados no web (a cada 5 minutos).');
  return true;
}
