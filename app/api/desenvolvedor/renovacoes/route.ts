import type { NextRequest } from 'next/server';
import { rotaDesenvolvedor } from '@/lib/desenvolvedor/http';
import { renovacoesEmRevisaoPainel } from '@/lib/desenvolvedor/cobranca';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Desenvolvedor: renovações Fundador em REVISAO ou paradas (somente leitura, sem dado pessoal). */
export const GET = rota("/api/desenvolvedor/renovacoes", async function GET(request: NextRequest) {
    return rotaDesenvolvedor(request, (sessao) => renovacoesEmRevisaoPainel(sessao));
});
