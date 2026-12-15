import type { NextRequest } from 'next/server';
import { rotaDesenvolvedor } from '@/lib/desenvolvedor/http';
import { resumoPainel } from '@/lib/desenvolvedor/resumo';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = rota("/api/desenvolvedor/resumo", async function GET(request: NextRequest) {
    return rotaDesenvolvedor(request, (sessao) => resumoPainel(sessao));
});
