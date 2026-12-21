import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { empresaDoFunil } from '@/lib/marketing/funil-publico-banco';
import { leitorUmamiDoProcesso } from '@/lib/marketing/funil-publico-umami';
import { valoresDaEmpresa } from '@/lib/marketing/funil-publico';
import { rotaMarketingLeitura } from '@/lib/marketing/http';
import { configuracaoPainelVisitas, montarPainelVisitas, resolverPeriodoVisitas } from '@/lib/marketing/visitas-publico';
import { hojeSaoPaulo } from '@/lib/marketing/utm';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = rota("/api/admin/marketing/visitas", async function GET(request: NextRequest) {
  return rotaMarketingLeitura(request, exigirApiAdminCrmDisponivel, { capacidade: 'MARKETING_VISUALIZAR' }, async ({ tx, tenant }) => {
    const cfg = configuracaoPainelVisitas(process.env);
    if (!cfg) return null;
    const periodo = resolverPeriodoVisitas(request.nextUrl.searchParams, hojeSaoPaulo());
    const empresaId = tenant.empresaComprovada;
    const empresa = await empresaDoFunil(tx, empresaId);
    return { cfg, empresaId, periodo, valores: valoresDaEmpresa(empresa, process.env) };
  }, async (fase1) => {
    if (!fase1) return { ligado: false } as const;
    const { cfg, empresaId, valores, periodo } = fase1;
    return montarPainelVisitas(cfg, empresaId, valores, periodo, leitorUmamiDoProcesso());
  });
});

// A navegação confirma a mesma permissão sem consultar métricas nem iniciar leituras do Umami.
export const HEAD = rota("/api/admin/marketing/visitas", async function HEAD(request: NextRequest) {
  const resposta = await rotaMarketingLeitura(request, exigirApiAdminCrmDisponivel, { capacidade: 'MARKETING_VISUALIZAR' },
    async () => Boolean(configuracaoPainelVisitas(process.env)), async (ligado) => ligado);
  const { data } = resposta.ok ? await resposta.json() : {};
  const status = resposta.ok ? (data === true ? 204 : 404) : resposta.status;
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
});
