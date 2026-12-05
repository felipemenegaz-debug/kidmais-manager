import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { lerCorpo, rotaMarketing } from '@/lib/marketing/http';
import { atualizarFollowup, lerFila } from '@/lib/oportunidades/gestao-followup';
import { responsaveis } from '@/lib/oportunidades/consultas';

export function GET(req: NextRequest) {
  return rotaMarketing(req, exigirApiAdminCrmDisponivel, {capacidade:'MARKETING_VISUALIZAR'}, async ({tx,tenant,capacidades}) => {
    const fila = await lerFila(tx,tenant);
    if (req.nextUrl.searchParams.has('resumo')) return {
      mensagens:fila.itens.filter(i=>i.motivo==='Mensagem aguardando resposta').length,
      vencidos:fila.itens.filter(i=>i.fila==='Follow-up' && i.motivo==='Retorno vencido').length,
      paraHoje:fila.itens.filter(i=>i.fila==='Follow-up' && i.motivo==='Retorno para hoje').length, contagens: {
      'Follow-up':fila.itens.filter(i=>i.fila==='Follow-up').length,
      'Propostas a retomar':fila.itens.filter(i=>i.fila==='Propostas a retomar').length } };
    return { ...fila, usuarioId:tenant.usuarioId, responsaveis:await responsaveis(tx,tenant.empresaComprovada),
      editar:capacidades.includes('MARKETING_CAMPANHAS_EDITAR') };
  });
}
export function POST(req: NextRequest) {
  return rotaMarketing(req, exigirApiAdminCrmDisponivel, {capacidade:'MARKETING_CAMPANHAS_EDITAR'},
    async ({tx,tenant}) => atualizarFollowup(tx,tenant,await lerCorpo(req)));
}
