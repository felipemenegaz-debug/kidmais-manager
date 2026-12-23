import { flagLigada, type Ambiente } from '../config/ler.ts';

/**
 * Chave EQUIPE_ENABLED desligada (C9): as rotas da equipe respondem como uma rota que não existe. O proxy.ts reescreve
 * os caminhos abaixo para um caminho privado do App Router (pasta com "_" nunca vira rota), e o próprio Next monta a
 * mesma 404 de qualquer endereço inexistente: mesmo status, mesmo tipo e mesma página, sem código que revele a função.
 * Os handlers continuam conferindo a chave antes de tudo (defesa para chamada direta e variação de caminho).
 *
 * Limite conhecido (N3 do QA r3, registrado em 18/12/2026): a resposta da rota desligada leva o cabeçalho
 * x-middleware-rewrite com DESTINO_INEXISTENTE, que uma rota realmente inexistente não leva. O roteador do Next 16.3
 * (node_modules/next/dist/server/lib/router-utils/resolve-routes.js) copia esse cabeçalho de toda reescrita do proxy
 * para a resposta, e a documentação (proxy.md, next-response.md) não oferece opção para omiti-lo. Não improvisamos: o
 * valor é genérico (não cita a equipe), status, corpo e demais cabeçalhos são iguais aos da inexistente, e os handlers
 * recusam a chamada de qualquer jeito.
 */

// M02-F2: a resposta pública do convite (/api/acesso/equipe) também some com a chave desligada; a página
// /acesso/equipe continua existindo e mostra só a entrada genérica.
const CAMINHOS = [/^\/api\/admin\/equipe(?:\/|$)/, /^\/api\/admin\/festas\/[^/]+\/equipe(?:\/|$)/, /^\/api\/acesso\/equipe(?:\/|$)/];

// M02-F5a: o aplicativo do freelancer (páginas, rotas, manifesto e ícones) e o acesso a ele pela ficha têm chave própria.
const CAMINHOS_DO_APP = [/^\/equipe-app(?:\/|$)/, /^\/api\/admin\/equipe\/prestadores\/[^/]+\/aplicativo(?:\/|$)/, /^\/api\/admin\/equipe\/cadastros(?:\/|$)/];

/** Chave do aplicativo do freelancer: desligada por padrão e só vale com a equipe ligada, porque ele lê escalas e convites dela. */
export function appLigado(env: Ambiente = process.env) { return flagLigada('EQUIPE_ENABLED', env) && flagLigada('EQUIPE_APP_ENABLED', env); }

/** Caminho privado (pasta "_kidmais" fora do roteamento): a reescrita cai sempre na 404 global. */
export const DESTINO_INEXISTENTE = '/_kidmais/rota-inexistente';

export function equipeDesligadaNoCaminho(pathname: string, env: Ambiente = process.env) {
  return (CAMINHOS.some(r => r.test(pathname)) && !flagLigada('EQUIPE_ENABLED', env))
    || (CAMINHOS_DO_APP.some(r => r.test(pathname)) && !appLigado(env));
}
