import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { equipeLigada } from '@/lib/equipe/service';
import { comandarFornecedor, consultarFornecedores } from '@/lib/fornecedores/service';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Fornecedores da empresa (M02-F6, cadastro local). Busca por nome, o que fornece ou telefone. Mesma chave da equipe. */
export const GET = rota("/api/admin/equipe/fornecedores", async function GET(request: NextRequest) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    const q = request.nextUrl.searchParams;
    return json({ ok: true, data: await consultarFornecedores(contexto(request), { busca: q.get('busca'), incluirInativos: q.get('inativos') === '1' }) });
  } catch (error) { return respostaDeErro(error); }
});

/** Cria ou edita fornecedor. Mudar o cadastro nunca altera item já vinculado a uma festa. */
export const POST = rota("/api/admin/equipe/fornecedores", async function POST(request: NextRequest) {
  if (!equipeLigada()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await comandarFornecedor(await request.json(), contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});
