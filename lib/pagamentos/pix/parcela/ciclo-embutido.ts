/**
 * Ciclo embutido da conciliação Pix das parcelas (166): no web, como os avisos do comprovante. Liga sempre: sem a 166
 * instalada, cada rodada não faz nada; sem a chave de cifra (credencial ilegível), a conciliação segue o caminho "sem
 * provedor" e a Gestão recebe SEM_CONCLUSAO em 24 h. 60 s até a 1ª rodada, depois a cada 2 min.
 * Uma rodada por vez, com teto: rodada presa além de TETO_RODADA_MS não segura as seguintes (rodada.ts).
 */
import { registrarEventoPixParcela } from './log.ts';
import { registrar } from '../../../log/registro';
import { depsPadrao } from './banco.ts';
import { cicloPixParcelas } from './conciliacao.ts';
import { criarRodadaUnica } from './rodada.ts';

const PRIMEIRA_MS = 60_000;
const INTERVALO_MS = 120_000;
/** Teto de uma rodada: bem acima do orçamento por empresa × empresas; passou disso, a trava venceu. */
const TETO_RODADA_MS = 15 * 60_000;
let ligado = false;

export function ligarCicloPixParcelas(env: Record<string, string | undefined> = process.env) {
  if (ligado) return false;
  ligado = true;
  const rodar = criarRodadaUnica(async () => {
    try {
      await cicloPixParcelas(depsPadrao({ env, log: registrarEventoPixParcela }));
    } catch (e) {
      registrarEventoPixParcela('pix_parcela_ciclo_erro', { codigo: String((e as { code?: unknown })?.code ?? 'ERRO') });
    }
  }, { tetoMs: TETO_RODADA_MS, aoVencer: () => registrarEventoPixParcela('pix_parcela_rodada_vencida', {}) });
  registrar('[Pix parcelas]', 'conciliação embutida ligada', {}, 'info');
  setTimeout(() => { void rodar(); setInterval(() => { void rodar(); }, INTERVALO_MS).unref(); }, PRIMEIRA_MS).unref();
  return true;
}
