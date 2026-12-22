import type { NextRequest } from 'next/server';
import { lerJson } from '../acessos/http';
import { desligada, json, respostaDeErro } from '../equipe/http';
import { verificarOrigem } from '../http/admin-crm-api';
import { limitarPublico } from '../http/limite-publico';
import { COOKIE_APP } from './segredo';

/** Borda HTTP do aplicativo: no-store (json), origem conferida nas mutações, limite por origem e erro sem detalhe interno. */
export { desligada, json, lerJson, limitarPublico, respostaDeErro, verificarOrigem };
export function tokenDoApp(request: NextRequest) { return request.cookies.get(COOKIE_APP)?.value ?? null; }
