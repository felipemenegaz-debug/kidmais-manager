import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { rotaDesenvolvedor } from '@/lib/desenvolvedor/http';
import { lerJson } from '@/lib/acessos/http';
import { alterarImplantacao, alterarSituacaoEmpresa, alterarUnidadesEmpresa, alterarUsoEmpresa, atualizarCadastroEmpresa, obterEmpresa } from '@/lib/desenvolvedor/empresas';
import { operarComercial } from '@/lib/desenvolvedor/comercial';
import { decidirRepresentacaoOuPedido } from '@/lib/desenvolvedor/representacao';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export const GET = rota("/api/desenvolvedor/empresas/[id]", async function GET(request: NextRequest, context: RouteContext) {
    const { id } = await context.params;
    return rotaDesenvolvedor(request, (sessao) => obterEmpresa(sessao, id));
});

export const PATCH = rota("/api/desenvolvedor/empresas/[id]", async function PATCH(request: NextRequest, context: RouteContext) {
    const { id } = await context.params;
    return rotaDesenvolvedor(request, async (sessao, ctx) => atualizarCadastroEmpresa(sessao, id, await lerJson(request), ctx));
});

const corpoSchema = z.object({ acao: z.enum(['implantacao', 'suspender', 'reativar', 'comercial', 'representacao', 'uso', 'unidades']), dados: z.unknown() }).strict();

export const POST = rota("/api/desenvolvedor/empresas/[id]", async function POST(request: NextRequest, context: RouteContext) {
    const { id } = await context.params;
    return rotaDesenvolvedor(request, async (sessao, ctx) => {
        const corpo = corpoSchema.parse(await lerJson(request));
        if (corpo.acao === 'implantacao')
            return alterarImplantacao(sessao, id, corpo.dados, ctx);
        if (corpo.acao === 'uso')
            return alterarUsoEmpresa(sessao, id, corpo.dados, ctx);
        if (corpo.acao === 'unidades')
            return alterarUnidadesEmpresa(sessao, id, corpo.dados, ctx);
        if (corpo.acao === 'comercial')
            return operarComercial(sessao, id, corpo.dados, ctx);
        if (corpo.acao === 'representacao')
            return decidirRepresentacaoOuPedido(sessao, id, corpo.dados, ctx);
        return alterarSituacaoEmpresa(sessao, id, corpo.acao, corpo.dados, ctx);
    });
});
