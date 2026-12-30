import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { consultarRegraDaEmpresa, portaLigada, salvarRegraDaEmpresa } from '@/lib/porta/service';
import { contexto, desligada, json } from '@/lib/equipe/http';
import { respostaDaPorta } from '@/lib/porta/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** "Quem não paga" (187): a regra do buffet para as próximas festas. Desligada = 404. */
export const GET = rota("/api/admin/configuracoes/porta", async function GET(request: NextRequest) {
  if (!portaLigada()) return desligada();
  try {
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await consultarRegraDaEmpresa(contexto(request)) });
  } catch (error) { return respostaDaPorta(error); }
});

export const POST = rota("/api/admin/configuracoes/porta", async function POST(request: NextRequest) {
  if (!portaLigada()) return desligada();
  try {
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await salvarRegraDaEmpresa(await request.json(), contexto(request)) });
  } catch (error) { return respostaDaPorta(error); }
});
