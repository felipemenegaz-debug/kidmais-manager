import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { authError, loginAdmin, logoutAdmin, reautenticarAdmin } from '@/lib/autenticacao/service';
import { hashToken } from '@/lib/autenticacao/senha';
import { exigirApiAdminCrmDisponivel, politicaAdmin, tokenAdmin, verificarOrigem } from '@/lib/http/admin-crm-api';
import { csrfParaSessaoInvalida } from '@/lib/http/csrf-sem-sessao';
import { isClienteServiceError } from '@/lib/clientes/services/errors';
import { db } from '@/lib/db/postgres';
import { ipDaRequisicao } from '@/lib/acessos/http';
import { causaDoErro, registrarFormatoDaOrigem } from '@/lib/http/origem-cliente';
import { contextoDaSessao } from '@/lib/autenticacao/contexto';
import { selecionarEmpresaAtiva } from '@/lib/autenticacao/empresa-ativa';
import { resumoComercialDaEmpresa } from '@/lib/assinatura/paywall';
import { recursoIncluido } from '@/lib/assinatura/recursos-plano';
import { menuMarketingVisivel } from '@/lib/marketing/capacidades';
import { menuSatisfacao } from '@/lib/satisfacao/escopo';
import { situacaoCadastro } from '@/lib/cadastro/publico';
import { seloAguardandoEquipe, PAPEIS_AVISO } from '@/lib/whatsapp/atendimento/aviso-equipe';
import { ambienteAtendimento } from '@/lib/whatsapp/atendimento/configuracao';
import { PacoteAdminError } from '@/lib/comercial/pacotes-admin';
import { fechamentoNegociadoLigado } from '@/lib/fechamentos/propostas/http';
import { flagLigada } from '@/lib/config/ler';
import { visitasLigadas } from '@/lib/visitas/ligada';
import { precisamNoMenu } from '@/lib/visitas/painel';
import { registrarFalhaDeServico } from '@/lib/http/erros-do-servidor';
import { rota } from "@/lib/log/rota";
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const schema = z.discriminatedUnion('acao', [
    z.object({ acao: z.literal('login'), email: z.string().trim().email().max(254), senha: z.string().max(512) }).strict(),
    z.object({ acao: z.literal('logout') }).strict(),
    z.object({ acao: z.literal('reautenticar'), senha: z.string().max(512) }).strict(),
    z.object({ acao: z.literal('selecionar-empresa'), empresaId: z.string().uuid() }).strict(),
]);
function response(data: unknown, status = 200) { return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } }); }
function fail(error: unknown) {
    if (error instanceof SyntaxError)
        return response({ ok: false, erro: 'Dados inválidos.' }, 400);
    if (!(isClienteServiceError(error) || error instanceof PacoteAdminError)) {
        // Antes, este 500 não deixava rastro (X-3 da revisão de 22/10/2026): a causa vai ao log, nunca à resposta.
        console.error('[autenticacao] falha não tratada', JSON.stringify(causaDoErro(error)));
        return response({ ok: false, erro: 'Falha na autenticação.' }, 500);
    }
    registrarFalhaDeServico('[autenticacao]', error, error.httpStatus);
    const res = response({ ok: false, erro: error.message, codigo: error.code }, error.httpStatus);
    // Limite de tentativas com prazo calculável (janela do banco): Retry-After em segundos; sem prazo, nenhum cabeçalho.
    const detalhes = error.details as { retryAfterSegundos?: unknown } | null | undefined;
    const segundos = detalhes && typeof detalhes === 'object' ? detalhes.retryAfterSegundos : undefined;
    if (error.httpStatus === 429 && typeof segundos === 'number' && Number.isFinite(segundos) && segundos > 0)
        res.headers.set('Retry-After', String(Math.max(1, Math.ceil(segundos))));
    return res;
}
export const GET = rota("/api/admin/autenticacao", async function GET(request: NextRequest) {
    try {
        const policy = politicaAdmin(request);
        try {
            const session = await exigirApiAdminCrmDisponivel(request);
            const csrf = request.cookies.get(policy.csrfCookie)?.value ?? '';
            if (hashToken(csrf) !== session.csrf_hash)
                throw authError();
            // D7: o menu segue o papel NA EMPRESA selecionada (mesma regra de provarTenant), não o papel global.
            const contexto = await contextoDaSessao(db(), session);
            // E4: situação comercial da empresa selecionada, só para a tela (a barreira está na guarda das APIs).
            const comercial = contexto.empresaAtual ? await resumoComercialDaEmpresa(db(), contexto.empresaAtual.id) : null;
            // Recursos do plano, só para o menu (a barreira está nas APIs). Falha de leitura esconde o item, não derruba a sessão.
            const marketingVisivel = contexto.empresaAtual ? await menuMarketingVisivel(db(),contexto.empresaAtual.id,session.usuario_id,contexto.gestaoNaEmpresa,recursoIncluido) : false;
            const pedidosNovos = marketingVisivel && contexto.empresaAtual ? await db().query<{n:number}>("SELECT count(*)::int AS n FROM marketing_contatos WHERE empresa_id=$1::uuid AND status='NOVO'",[contexto.empresaAtual.id]).then(r=>r.rows[0]?.n??0).catch(()=>0) : 0;
            // Fatia 8: selo "aguardando" do Atendimento, só para quem tem acesso a ele (mesmos papéis de acessoAtendimento).
            const atendimentoAguardando = contexto.empresaAtual && (PAPEIS_AVISO as readonly string[]).includes(contexto.empresaAtual.papel)
                ? await seloAguardandoEquipe(db(), contexto.empresaAtual.id, ambienteAtendimento) : 0;
            const recursos = contexto.empresaAtual
                ? {
                    financeiroCompleto: await recursoIncluido(db(), contexto.empresaAtual.id, 'FINANCEIRO_COMPLETO').catch(() => false),
                    marketing: marketingVisivel, pedidosNovos, atendimentoAguardando,
                    // PS-4: menu Satisfação relido numa instrução (membership, vigência, papel e concessões); erro → null (oculto).
                    satisfacao: await menuSatisfacao(db(), contexto.empresaAtual.id, session.usuario_id),
                    // Fechamento negociado (etapa 3): só o booleano da chave; nada do ambiente vai ao navegador.
                    fechamentoNegociado: fechamentoNegociadoLigado(),
                    // Menu Equipes (M02-F1b): só o estado da chave; a página e a API conferem de novo.
                    equipe: flagLigada('EQUIPE_ENABLED'),
                    // Menu Lembretes (fatia 1a): idem.
                    lembretes: flagLigada('LEMBRETES_ENABLED'),
                    // Menu Visitas ao buffet (189): o número de visitas para responder; chave desligada, sem acesso ou sem a 189 → null (oculto).
                    visitas: marketingVisivel && visitasLigadas() ? await precisamNoMenu(db(), contexto.empresaAtual.id) : null,
                }
                : null;
            return response({ ok: true, data: { sessaoId: session.id, usuarioId: session.usuario_id, nome: session.nome, papel: session.papel, csrf, contexto, comercial, recursos, cadastroAberto: situacaoCadastro().ativo } });
        }
        catch (error) {
            if (!isClienteServiceError(error) || error.httpStatus !== 401)
                throw error;
        }
        // Sessão inválida: não substitui um CSRF existente (resposta atrasada de uma sessão anterior não derruba a nova).
        const { csrf, gravar } = csrfParaSessaoInvalida(request.cookies.get(policy.csrfCookie)?.value);
        const res = response({ ok: true, data: { usuarioId: null, csrf } });
        if (gravar)
            res.cookies.set(policy.csrfCookie, csrf, { httpOnly: true, secure: policy.secure, sameSite: 'lax', path: '/', maxAge: 600 });
        return res;
    }
    catch (error) {
        return fail(error);
    }
});
export const POST = rota("/api/admin/autenticacao", async function POST(request: NextRequest) {
    try {
        const policy = verificarOrigem(request), body = schema.safeParse(await request.json());
        if (!body.success)
            return response({ ok: false, erro: 'Dados inválidos.' }, 400);
        const csrf = request.cookies.get(policy.csrfCookie)?.value ?? '';
        if (!/^[A-Za-z0-9_-]{43}$/.test(csrf) || hashToken(csrf) !== hashToken(request.headers.get('x-csrf-token') ?? ''))
            throw authError('Verificação CSRF recusada.', 403);
        if (body.data.acao !== 'login')
            await exigirApiAdminCrmDisponivel(request);
        if (body.data.acao === 'logout') {
            await logoutAdmin(tokenAdmin(request));
            const res = response({ ok: true });
            for (const name of [policy.cookie, policy.csrfCookie])
                res.cookies.set(name, '', { httpOnly: true, secure: policy.secure, sameSite: 'lax', path: '/', maxAge: 0 });
            return res;
        }
        // IP confiável do proxy do Render (lib/http/origem-cliente.ts); sem ele, o login segue só com o limite por conta.
        const ip = ipDaRequisicao(request), userAgent = request.headers.get('user-agent')?.slice(0, 1000) ?? null;
        if (body.data.acao !== 'selecionar-empresa')
            registrarFormatoDaOrigem(request, ip);
        const result = body.data.acao === 'login'
            ? await loginAdmin(body.data.email, body.data.senha, randomUUID(), ip, userAgent)
            : body.data.acao === 'selecionar-empresa'
                ? await selecionarEmpresaAtiva(tokenAdmin(request), body.data.empresaId)
            : await reautenticarAdmin(tokenAdmin(request), body.data.senha, ip, userAgent);
        // Só a reautenticação devolve a renovação (sessão anterior → nova); login e seleção de empresa não.
        const renovacao = body.data.acao === 'reautenticar' && 'renovacao' in result ? result.renovacao : null;
        const res = response({ ok: true, data: { csrf: result.csrf, renovacao } });
        for (const [name, value] of [[policy.cookie, result.token], [policy.csrfCookie, result.csrf]])
            res.cookies.set(name, value, { httpOnly: true, secure: policy.secure, sameSite: 'lax', path: '/', expires: result.expires });
        return res;
    }
    catch (error) {
        return fail(error);
    }
});
