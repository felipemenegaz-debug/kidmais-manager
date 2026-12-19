import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { lerCorpo, rotaMarketing, rotaMarketingLeitura } from '@/lib/marketing/http';
import { atualizarFollowup, lerFila, resumoFila } from '@/lib/oportunidades/gestao-followup';
import { responsaveis } from '@/lib/oportunidades/consultas';
import { rota } from "@/lib/log/rota";

export const GET = rota("/api/admin/marketing/followup", function GET(req: NextRequest) {
  return rotaMarketingLeitura(req, exigirApiAdminCrmDisponivel, {capacidade:'MARKETING_VISUALIZAR'}, async ({tx,tenant,capacidades}) => {
    // O Dashboard só quer os contadores: contados no banco, sem carregar os cartões.
    if (req.nextUrl.searchParams.has('resumo')) return resumoFila(tx,tenant);
    const fila = await lerFila(tx,tenant);
    return { ...fila, usuarioId:tenant.usuarioId, responsaveis:await responsaveis(tx,tenant.empresaComprovada),
      editar:capacidades.includes('MARKETING_CAMPANHAS_EDITAR') };
  });
});
export const POST = rota("/api/admin/marketing/followup", function POST(req: NextRequest) {
  return rotaMarketing(req, exigirApiAdminCrmDisponivel, {capacidade:'MARKETING_CAMPANHAS_EDITAR'},
    async ({tx,tenant}) => atualizarFollowup(tx,tenant,await lerCorpo(req)));
});
