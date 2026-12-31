import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { lerCorpo, parametroUuid, rotaMarketing } from '@/lib/marketing/http';
import { desligada } from '@/lib/equipe/http';
import { responsaveis } from '@/lib/oportunidades/consultas';
import { visitasLigadas } from '@/lib/visitas/ligada';
import { comandarVisita, conferirTelefone, detalharVisita, listarVisitas } from '@/lib/visitas/service';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Visitas ao buffet (189): pedidos, próximas e histórico; com `?id=`, a próxima ação que a aprovação vai trocar. Desligada = 404. */
export const GET = rota("/api/admin/visitas", async function GET(request: NextRequest) {
  if (!visitasLigadas()) return desligada();
  return rotaMarketing(request, exigirApiAdminCrmDisponivel, { capacidade: 'MARKETING_VISUALIZAR' }, async ({ tx, tenant, capacidades }) => {
    const empresaId = tenant.empresaComprovada, id = parametroUuid(request.nextUrl.searchParams.get('id')), podeEditar = capacidades.includes('MARKETING_CAMPANHAS_EDITAR'), gestao = tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO';
    if (id) return detalharVisita(tx, empresaId, id);
    return { podeEditar, gestao, usuarioId: tenant.usuarioId, responsaveis: await responsaveis(tx, empresaId), ...await listarVisitas(tx, empresaId, podeEditar, gestao) };
  });
});

/** Quem edita o funil responde à visita. */
export const POST = rota("/api/admin/visitas", async function POST(request: NextRequest) {
  if (!visitasLigadas()) return desligada();
  return rotaMarketing(request, exigirApiAdminCrmDisponivel, { capacidade: 'MARKETING_CAMPANHAS_EDITAR' }, async ({ tx, tenant }) => {
    const corpo = await lerCorpo(request);
    if ((corpo as { acao?: unknown } | null)?.acao === 'conferir-telefone') return conferirTelefone(tx, tenant.empresaComprovada, corpo);
    return comandarVisita(tx, { empresaId: tenant.empresaComprovada, usuarioId: tenant.usuarioId, membershipId: tenant.membershipId, gestao: tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO' }, corpo);
  });
});
