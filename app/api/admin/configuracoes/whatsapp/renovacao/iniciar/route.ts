import { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel, tokenAdmin } from '@/lib/http/admin-crm-api.ts';
import { contextoWhatsapp, iniciarRenovacaoWhatsapp } from '@/lib/whatsapp/onboarding.service.ts';
import { erroWhatsapp, respostaWhatsapp } from '@/lib/whatsapp/http.ts';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = rota("/api/admin/configuracoes/whatsapp/renovacao/iniciar", async function POST(request: NextRequest) {
  try {
    await exigirApiAdminCrmDisponivel(request);
    const body = await request.json().catch(() => null);
    const data = await iniciarRenovacaoWhatsapp(body, tokenAdmin(request), contextoWhatsapp(request.headers.get('user-agent')));
    return respostaWhatsapp({ ok: true, data });
  } catch (error) {
    return erroWhatsapp(error, 'Não foi possível iniciar a renovação com a Meta.');
  }
});
