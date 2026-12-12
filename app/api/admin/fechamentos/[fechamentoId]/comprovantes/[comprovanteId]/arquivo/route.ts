import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { apiErrorResponse } from '@/lib/http/api-response';
import { withTenantTransaction } from '@/lib/saas/provar-tenant';
import { baixarComprovante, cabecalhosDoArquivo } from '@/lib/pre-reserva/comprovante';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Rota = { params: Promise<{ fechamentoId: string; comprovanteId: string }> };

// Só como anexo: o arquivo enviado pela família nunca é exibido nem interpretado.
export const GET = rota("/api/admin/fechamentos/[fechamentoId]/comprovantes/[comprovanteId]/arquivo", async function GET(request: NextRequest, context: Rota) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const params = await context.params;
    const fechamentoId = z.string().uuid().parse(params.fechamentoId);
    const comprovanteId = z.string().uuid().parse(params.comprovanteId);
    const { arquivo, nome } = await withTenantTransaction(sessao, null, (tx, tenant) =>
      baixarComprovante(tx, tenant, fechamentoId, comprovanteId));
    return new Response(new Uint8Array(arquivo), { status: 200, headers: cabecalhosDoArquivo(nome, arquivo.byteLength) });
  } catch (erro) { return apiErrorResponse(erro); }
});
