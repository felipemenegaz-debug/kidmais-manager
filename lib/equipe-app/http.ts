import type { NextRequest } from 'next/server';
import { desligada, json, respostaDeErro } from '../equipe/http';
import { verificarOrigem } from '../http/admin-crm-api';
import { limitarPublico, limitarRespostaDeConvite } from '../http/limite-publico';
import { lerCorpo } from './corpo';
import { COOKIE_APP, FORMATO_SEGREDO_APP, hashSegredoApp } from './segredo';

/** Borda HTTP do aplicativo: no-store (json), origem conferida nas mutações, limite por origem e erro sem detalhe interno. */
export { desligada, json, lerCorpo, limitarPublico, respostaDeErro, verificarOrigem };
export function tokenDoApp(request: NextRequest) { return request.cookies.get(COOKIE_APP)?.value ?? null; }
/** Limite das respostas a convite (aceitar, recusar, sair): conta pela sessão do aparelho (hash do cookie, nunca o cookie) e pela origem. */
export function limitarRespostaDoApp(request: NextRequest) {
  const token = tokenDoApp(request);
  return limitarRespostaDeConvite(request, token && FORMATO_SEGREDO_APP.test(token) ? hashSegredoApp(token) : null);
}
