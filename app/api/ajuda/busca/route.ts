import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authError, consultarSessao } from '@/lib/autenticacao/service';
import { hashToken } from '@/lib/autenticacao/senha';
import { carregarCorpusAprovado } from '@/lib/conhecimento/carregar';
import { hojeBrasilia } from '@/lib/financeiro/calculos';
import { tokenAdmin, verificarOrigem } from '@/lib/http/admin-crm-api';
import { apiErrorResponse, jsonNoStore } from '@/lib/http/api-response';
import { comTermo, lerConsulta } from '@/lib/http/consulta';
import { buscarNaCentral } from '@/lib/suporte/central';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const consulta = z.object({ q: z.string() }).strict();

/**
 * Busca da central de ajuda. Fora de /api/admin de propósito: a página abre com o acesso comercial bloqueado e sem empresa
 * ativa, e uma guarda com cobrança daria 402 a quem precisa de ajuda. Exige sessão, origem e CSRF. Não grava
 * ultima_atividade_em: consultaAdmin confirma a sessão antes e depois por /api/admin/autenticacao, que atualiza a atividade.
 */
export async function POST(request: NextRequest) {
  try {
    const sessao = await consultarSessao(tokenAdmin(request));
    const contextoDaPagina = request.headers.get('x-kidmais-sessao');
    if (contextoDaPagina && contextoDaPagina !== sessao.id) throw authError('A empresa ou a sessão mudou. Atualize a página.', 409);
    verificarOrigem(request);
    if (hashToken(request.headers.get('x-csrf-token') ?? '') !== sessao.csrf_hash) throw authError('Verificação CSRF recusada.', 403);
    const { q } = await lerConsulta(request, consulta);
    const resultados = await comTermo('ajuda', async () => buscarNaCentral(carregarCorpusAprovado(), hojeBrasilia(), q));
    return jsonNoStore({ ok: true, data: resultados });
  } catch (e) {
    return apiErrorResponse(e);
  }
}
