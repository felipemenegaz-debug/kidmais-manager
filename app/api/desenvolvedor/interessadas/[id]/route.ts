import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { rotaDesenvolvedor } from '@/lib/desenvolvedor/http';
import { lerJson } from '@/lib/acessos/http';
import { alterarStatusInteressada, atualizarInteressada, obterInteressada } from '@/lib/desenvolvedor/interessadas';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export const GET = rota("/api/desenvolvedor/interessadas/[id]", async function GET(request: NextRequest, context: RouteContext) {
    const { id } = await context.params;
    return rotaDesenvolvedor(request, (sessao) => obterInteressada(sessao, id));
});

export const PATCH = rota("/api/desenvolvedor/interessadas/[id]", async function PATCH(request: NextRequest, context: RouteContext) {
    const { id } = await context.params;
    return rotaDesenvolvedor(request, async (sessao, ctx) => atualizarInteressada(sessao, id, await lerJson(request), ctx));
});

const corpoSchema = z.object({ acao: z.literal('status'), dados: z.unknown() }).strict();

export const POST = rota("/api/desenvolvedor/interessadas/[id]", async function POST(request: NextRequest, context: RouteContext) {
    const { id } = await context.params;
    return rotaDesenvolvedor(request, async (sessao, ctx) => {
        const corpo = corpoSchema.parse(await lerJson(request));
        return alterarStatusInteressada(sessao, id, corpo.dados, ctx);
    });
});
