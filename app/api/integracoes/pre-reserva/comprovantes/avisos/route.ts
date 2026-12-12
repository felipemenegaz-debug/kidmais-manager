import { NextResponse, type NextRequest } from 'next/server';
import { withTransaction } from '@/lib/db/postgres';
import { criarEnviarEmail, origemPublica } from '@/lib/acessos/email';
import { secretMatches } from '@/lib/integracoes/gupshup/webhook';
import { processarAvisosComprovantes } from '@/lib/pre-reserva/comprovante-avisos';
import { registrarFalhaDeServico } from '@/lib/http/erros-do-servidor';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Ciclo dos avisos do comprovante do sinal (plano r3.1, S2), chamado pelo worker a cada 5 minutos.
// Só lê comprovantes e grava em pre_reserva_comprovante_avisos; e-mail com o link da revisão, sem anexo.
export const POST = rota("/api/integracoes/pre-reserva/comprovantes/avisos", async function POST(request: NextRequest) {
  const responder = (corpo: unknown, status = 200) => NextResponse.json(corpo, { status, headers: { 'Cache-Control': 'no-store' } });
  const segredo = process.env.PRE_RESERVA_COMPROVANTE_AVISOS_SECRET;
  if (!segredo || segredo.length < 32 || !secretMatches(request.headers.get('x-kidmais-worker-secret') ?? '', segredo)) {
    return responder({ ok: false, codigo: 'NAO_AUTORIZADO' }, 401);
  }
  try {
    const data = await processarAvisosComprovantes({ transacao: withTransaction, enviar: criarEnviarEmail(), env: process.env, origem: origemPublica() });
    return responder({ ok: true, data });
  } catch (error) {
    registrarFalhaDeServico('[Kidmais Avisos do comprovante]', error, 500);
    return responder({ ok: false, codigo: 'AVISOS_FALHARAM' }, 500);
  }
});
