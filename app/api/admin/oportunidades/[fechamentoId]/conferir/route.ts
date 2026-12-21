import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { contextoCrmDaRequest, exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { exigirLeituraFinanceira } from '@/lib/financeiro/leitura';
import { exigirGestaoNoTenant } from '@/lib/saas/provar-tenant';
import { lerCorpo, rotaMarketing, rotaMarketingDepois } from '@/lib/marketing/http';
import { conflito, MarketingError } from '@/lib/marketing/erros';
import { conferirVendaDaOportunidade, consultarVendaDaOportunidade } from '@/lib/oportunidades/conferencia-venda';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const idSchema=z.string().uuid().toLowerCase();
const corpoSchema=z.object({confirmarDataPassada:z.literal(true).optional()}).strict();
const mensagensDeConflito={
  CONFLITO_AGENDA:'Há um conflito de agenda. Abra a revisão da negociação.',
  REVISAO_HUMANA:'A confirmação de uma festa com data passada exige quitação integral. Confira o saldo no Financeiro e atualize o cartão.',
  AGUARDANDO_ASSINATURAS:'O contrato ainda não tem as duas assinaturas válidas.',
  SEM_PLANO_ATIVO:'A negociação está sem plano financeiro ativo. Confira no Financeiro.',
  AGUARDANDO_SINAL:'O Financeiro ainda não reconhece o sinal exigido para confirmar a reserva.',
  A_CONFERIR:'A reserva ainda não foi confirmada. Atualize o cartão e tente novamente.',
  NAO_ELEGIVEL:'O fechamento já não está apto para confirmação. Atualize o cartão e confira as assinaturas, a reserva e o Financeiro.',
};

export const GET = rota("/api/admin/oportunidades/[fechamentoId]/conferir", async function GET(
  request: NextRequest,
  context: { params: Promise<{ fechamentoId: string }> },
) {
  return rotaMarketing(request,exigirApiAdminCrmDisponivel,{capacidade:'MARKETING_VISUALIZAR'},
    async ({tx,tenant,capacidades})=>{
      const fechamentoId=idSchema.parse((await context.params).fechamentoId);
      const venda=await consultarVendaDaOportunidade(tx,tenant,fechamentoId);
      if(venda.acao?.tipo==='CONFERIR_VENDA'&&!capacidades.includes('MARKETING_CAMPANHAS_EDITAR')) {
        return {...venda,acao:null};
      }
      return venda;
    });
});

export const POST = rota("/api/admin/oportunidades/[fechamentoId]/conferir", async function POST(
  request: NextRequest,
  context: { params: Promise<{ fechamentoId: string }> },
) {
  return rotaMarketingDepois(request,exigirApiAdminCrmDisponivel,{capacidade:'MARKETING_CAMPANHAS_EDITAR'},
    async ({tx,tenant})=>{
      exigirGestaoNoTenant(tenant,'Somente a Gestão pode conferir e concluir uma venda.');
      exigirLeituraFinanceira(tenant);
      const fechamentoId=idSchema.parse((await context.params).fechamentoId);
      const corpo=corpoSchema.parse(await lerCorpo(request));
      const {requestId,ip,userAgent}=contextoCrmDaRequest(request);
      const auditoria={origem:'CONFERENCIA_VENDA',usuarioId:tenant.usuarioId,requestId,ip,userAgent};
      const input={fechamentoId,...corpo,auditoria};
      try {
        return await conferirVendaDaOportunidade(tx,tenant,input);
      } catch (erro) {
        if(erro&&typeof erro==='object'&&'code' in erro&&erro.code==='40P01') {
          conflito('Outra operação está atualizando esta negociação. Atualize o cartão e tente novamente.');
        }
        throw erro;
      }
    },
    async resultado=>{
      if(resultado.estado==='CONFIRMADA') return {estado:resultado.estado};
      throw new MarketingError('MARKETING_CONFLITO',mensagensDeConflito[resultado.estado],409,{estado:resultado.estado});
    });
});
