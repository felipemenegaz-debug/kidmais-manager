import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { comandarPrestador, consultarPrestadores, equipeLigada } from '@/lib/equipe/service';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Profissionais da empresa (cadastro local, id próprio). Busca por nome, função ou telefone; valores só para a Gestão. */
export const GET = rota("/api/admin/equipe/prestadores", async function GET(request: NextRequest) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    const q = request.nextUrl.searchParams;
    return json({ ok: true, data: await consultarPrestadores(contexto(request), { busca: q.get('busca'), incluirInativos: q.get('inativos') === '1' }) });
  } catch (error) { return respostaDeErro(error); }
});

/** Cria ou edita profissional. Mudar o valor padrão nunca altera designação já feita. */
export const POST = rota("/api/admin/equipe/prestadores", async function POST(request: NextRequest) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await comandarPrestador(await request.json(), contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});
