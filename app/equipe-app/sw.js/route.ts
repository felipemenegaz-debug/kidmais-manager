import { desligada } from '@/lib/equipe-app/http';
import { SERVICE_WORKER } from '@/lib/equipe-app/sem-internet';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Service worker do aplicativo do freelancer: só a tela "Sem conexão". O alcance sem a barra final precisa do Service-Worker-Allowed. */
export const GET = rota("/equipe-app/sw.js", async function GET() {
  if (!appLigado()) return desligada();
  return new Response(SERVICE_WORKER, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'Service-Worker-Allowed': '/equipe-app' } });
});
