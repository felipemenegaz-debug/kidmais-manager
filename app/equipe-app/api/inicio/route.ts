import type { NextRequest } from 'next/server';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { desligada, json, limitarPublico, respostaDeErro, tokenDoApp } from '@/lib/equipe-app/http';
import { consultarApp } from '@/lib/equipe-app/leitura';
import { cookieDaSessaoApp } from '@/lib/equipe-app/segredo';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Convites, agenda e dados da pessoa da sessão. O uso renova a sessão por 30 dias (e o cookie junto). Sem sessão: 401. */
export const GET = rota("/equipe-app/api/inicio", async function GET(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    const limite = await limitarPublico(request, 'LEITURA');
    if (limite) return limite;
    const token = tokenDoApp(request);
    const { dados, renovadaAte } = await consultarApp(token);
    const res = json({ ok: true, data: dados });
    if (renovadaAte && token) res.cookies.set(cookieDaSessaoApp(token, renovadaAte));
    return res;
  } catch (error) { return respostaDeErro(error); }
});
