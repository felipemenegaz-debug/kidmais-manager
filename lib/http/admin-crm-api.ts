import type { NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';
import { authError, consultarSessao, type SessaoAdmin } from '../autenticacao/service';
import { hashToken } from '../autenticacao/senha';
import { db } from '../db/postgres';
import type { ClienteServiceContext } from '../clientes/services/context';
import { exigirAcessoComercial } from '../assinatura/paywall.ts';
import { ambientePoliticaAdminAtual, diagnosticarOrigemRequest, linhaDiagnosticoRecusaOrigemAdmin, origemMutacaoValida, type AmbientePoliticaAdmin } from './admin-origin.ts';
import { ehConsultaPost } from './consultas-post.ts';
const sessions = new WeakMap<NextRequest, SessaoAdmin>();
export function politicaAdmin(request: NextRequest, env: AmbientePoliticaAdmin = ambientePoliticaAdminAtual()) {
    const configured = env.ADMIN_AUTH_ORIGIN || (env.NODE_ENV !== 'production' ? 'http://localhost:3000' : '');
    if (!configured)
        throw authError('Configure a origem HTTPS administrativa.', 503);
    const origin = new URL(configured);
    const local = env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) && origin.protocol === 'http:';
    const diagnosticoOrigem = diagnosticarOrigemRequest(request, origin, env);
    if ((!local && origin.protocol !== 'https:') || !diagnosticoOrigem.valido) {
        const linhaDiagnostico = linhaDiagnosticoRecusaOrigemAdmin(diagnosticoOrigem);
        if (linhaDiagnostico)
            console.warn(linhaDiagnostico);
        throw authError('Use a origem administrativa segura configurada.', 403);
    }
    return { origin: origin.origin, secure: !local, cookie: local ? 'kidmais_admin_dev' : '__Host-kidmais_admin', csrfCookie: local ? 'kidmais_admin_csrf_dev' : '__Host-kidmais_admin_csrf' };
}
export function verificarOrigem(request: NextRequest, env?: AmbientePoliticaAdmin) {
    const policy = politicaAdmin(request, env);
    if (!origemMutacaoValida(request, policy.origin))
        throw authError('Origem da requisição recusada.', 403);
    return policy;
}
export function tokenAdmin(request: NextRequest) { return request.cookies.get(politicaAdmin(request).cookie)?.value ?? ''; }
export async function exigirApiAdminCrmDisponivel(request: NextRequest) {
    if (sessions.has(request))
        return sessions.get(request)!;
    const session = await consultarSessao(tokenAdmin(request));
    const contextoDaPagina = request.headers.get('x-kidmais-sessao');
    if (contextoDaPagina && contextoDaPagina !== session.id)
        throw authError('A empresa ou a sessão mudou. Atualize a página.', 409);
    if (!['GET', 'HEAD'].includes(request.method)) {
        verificarOrigem(request);
        if (hashToken(request.headers.get('x-csrf-token') ?? '') !== session.csrf_hash)
            throw authError('Verificação CSRF recusada.', 403);
    }
    await db().query('UPDATE sessoes_administrativas SET ultima_atividade_em=clock_timestamp() WHERE id=$1 AND revogado_em IS NULL', [session.id]);
    // E4: situação comercial da empresa (402 ASSINATURA_NECESSARIA); nunca derruba a sessão.
    // Consulta com termo no corpo (lib/http/consultas-post.ts): leitura para a cobrança; origem e CSRF seguem o método real.
    const caminho = request.nextUrl?.pathname ?? new URL(request.url).pathname;
    if (ehConsultaPost(request.method, caminho)) await exigirAcessoComercial(db(), session, 'GET', caminho);
    else await exigirAcessoComercial(db(), session, request.method, caminho);
    sessions.set(request, session);
    return session;
}
export function contextoCrmDaRequest(request: NextRequest): ClienteServiceContext {
    const session = sessions.get(request);
    if (!session)
        throw authError();
    return { usuarioId: session.usuario_id, origem: 'CRM_INTERNO', requestId: randomUUID(), ip: null, userAgent: request.headers.get('user-agent')?.slice(0, 1000) ?? null };
}
