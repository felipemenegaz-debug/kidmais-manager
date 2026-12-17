/**
 * Ciclo embutido da conciliação Pix das parcelas (166): no web, como os avisos do comprovante. Só liga com a chave de
 * cifra configurada; sem a 166 instalada, cada rodada não faz nada. 60 s até a 1ª rodada, depois a cada 2 min.
 */
import { registrarEventoPixParcela } from './log.ts';
import { registrar } from '../../../log/registro';
import { chaveDeCifraConfigurada } from '../provedor/credencial.ts';
import { depsPadrao } from './banco.ts';
import { cicloPixParcelas } from './conciliacao.ts';

const PRIMEIRA_MS = 60_000;
const INTERVALO_MS = 120_000;
let ligado = false;

export function ligarCicloPixParcelas(env: Record<string, string | undefined> = process.env) {
  if (ligado || !chaveDeCifraConfigurada(env)) return false;
  ligado = true;
  let rodando = false;
  const rodar = async () => {
    if (rodando) return;
    rodando = true;
    try {
      await cicloPixParcelas(depsPadrao({ env, log: registrarEventoPixParcela }));
    } catch (e) {
      registrarEventoPixParcela('pix_parcela_ciclo_erro', { codigo: String((e as { code?: unknown })?.code ?? 'ERRO') });
    } finally {
      rodando = false;
    }
  };
  registrar('[Pix parcelas]', 'conciliação embutida ligada', {}, 'info');
  setTimeout(() => { void rodar(); setInterval(() => { void rodar(); }, INTERVALO_MS).unref(); }, PRIMEIRA_MS).unref();
  return true;
}
