import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { lerCorpo, rotaMarketing } from '@/lib/marketing/http';
import { desligada } from '@/lib/equipe/http';
import { visitasLigadas } from '@/lib/visitas/ligada';
import { consultarHorarios, salvarHorarios } from '@/lib/visitas/service';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Horários de visita e de degustação por unidade, com os próximos livres (189). Desligada = 404. */
export const GET = rota("/api/admin/visitas/horarios", async function GET(request: NextRequest) {
  if (!visitasLigadas()) return desligada();
  return rotaMarketing(request, exigirApiAdminCrmDisponivel, { capacidade: 'MARKETING_VISUALIZAR' }, async ({ tx, tenant }) =>
    ({ gestao: tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO', ...await consultarHorarios(tx, tenant.empresaComprovada) }));
});

/** Só a Gestão muda os horários (conferido no serviço). */
export const POST = rota("/api/admin/visitas/horarios", async function POST(request: NextRequest) {
  if (!visitasLigadas()) return desligada();
  return rotaMarketing(request, exigirApiAdminCrmDisponivel, { capacidade: 'MARKETING_CAMPANHAS_EDITAR' }, async ({ tx, tenant }) =>
    salvarHorarios(tx, { empresaId: tenant.empresaComprovada, usuarioId: tenant.usuarioId, membershipId: tenant.membershipId, gestao: tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO' }, await lerCorpo(request)));
});
