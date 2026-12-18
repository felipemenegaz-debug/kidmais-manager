import { flagLigada, type Ambiente } from '../config/ler.ts';

/**
 * Chave EQUIPE_ENABLED desligada (C9): as rotas da equipe respondem como uma rota que não existe. O proxy.ts reescreve
 * os caminhos abaixo para um caminho privado do App Router (pasta com "_" nunca vira rota), e o próprio Next monta a
 * mesma 404 de qualquer endereço inexistente: mesmo status, mesmo tipo e mesma página, sem código que revele a função.
 * Os handlers continuam conferindo a chave antes de tudo (defesa para chamada direta e variação de caminho).
 */

const CAMINHOS = [/^\/api\/admin\/equipe(?:\/|$)/, /^\/api\/admin\/festas\/[^/]+\/equipe(?:\/|$)/];

/** Caminho privado (pasta "_kidmais" fora do roteamento): a reescrita cai sempre na 404 global. */
export const DESTINO_INEXISTENTE = '/_kidmais/rota-inexistente';

export function equipeDesligadaNoCaminho(pathname: string, env: Ambiente = process.env) {
  return CAMINHOS.some(r => r.test(pathname)) && !flagLigada('EQUIPE_ENABLED', env);
}
