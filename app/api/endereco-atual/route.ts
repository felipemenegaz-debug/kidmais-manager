import { NextResponse, type NextRequest } from 'next/server';
import { diagnosticarEndereco } from '@/lib/enderecos/diagnostico';
import { rota } from "@/lib/log/rota";

export const dynamic = 'force-dynamic';

/** Diagnóstico da troca de host (plano D4): sem banco, sem cookies e sem o valor de nenhuma variável. */
export const GET = rota("/api/endereco-atual", function GET(request: NextRequest) {
  return NextResponse.json(diagnosticarEndereco(request.headers.get('host'), process.env), {
    headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
  });
});
