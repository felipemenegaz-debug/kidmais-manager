import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { exigirApiAdminCrmDisponivel, tokenAdmin } from '@/lib/http/admin-crm-api';
import { apiErrorResponse } from '@/lib/http/api-response';
import { enviadorConfigurado, enviarLinkContrato } from '@/lib/contratos/acesso-publico/envio.service';
import { origemPublica } from '@/lib/acessos/email';

/**
 * Envio manual do link de assinatura ao cliente (fase 3, 101). Tenant Context pela sessão; a chave do clique torna o
 * retry idempotente. Suspender o link é a ação `revogar_acesso` da rota da versão (operarContrato).
 */
const schema = z.object({ acao: z.literal('enviar'), chaveCliente: z.string().uuid() }).strict();

export async function POST(request: NextRequest, context: { params: Promise<{ versaoId: string }> }) {
  try {
    await exigirApiAdminCrmDisponivel(request);
    const versaoId = z.string().uuid().parse((await context.params).versaoId);
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ ok: false, erro: 'Dados inválidos.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    const data = await enviarLinkContrato(versaoId, { chaveCliente: parsed.data.chaveCliente }, tokenAdmin(request),
      { origemPublica: origemPublica(), requestId: randomUUID() }, request.nextUrl.searchParams.get('empresaId'), enviadorConfigurado());
    return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return apiErrorResponse(e);
  }
}
