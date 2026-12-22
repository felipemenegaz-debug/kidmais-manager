import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { ambienteFesta } from '@/lib/festas/service';
import { contexto, desligada, json, respostaDeErro } from '@/lib/equipe/http';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { comandarCadastros, consultarCadastros } from '@/lib/equipe-app/pedidos';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Código de cadastro do buffet e pedidos pendentes (M02-F5b). Só a Gestão recebe os dados. */
export const GET = rota("/api/admin/equipe/cadastros", async function GET(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await consultarCadastros(contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});

/** Abre ou pausa o código, aprova (cria o cadastro e gera o link pessoal) ou recusa um pedido. O sistema não envia nada. */
export const POST = rota("/api/admin/equipe/cadastros", async function POST(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    await ambienteFesta();
    await exigirApiAdminCrmDisponivel(request);
    return json({ ok: true, data: await comandarCadastros(await request.json(), contexto(request)) });
  } catch (error) { return respostaDeErro(error); }
});
