import type { NextRequest } from 'next/server';
import { desligada, json, respostaDeErro } from '../equipe/http';
import { verificarOrigem } from '../http/admin-crm-api';
import { limitarPublico } from '../http/limite-publico';
import { lerCorpo } from './corpo';
import { COOKIE_APP } from './segredo';

/** Borda HTTP do aplicativo: no-store (json), origem conferida nas mutações, limite por origem e erro sem detalhe interno. */
export { desligada, json, lerCorpo, limitarPublico, respostaDeErro, verificarOrigem };
export function tokenDoApp(request: NextRequest) { return request.cookies.get(COOKIE_APP)?.value ?? null; }
