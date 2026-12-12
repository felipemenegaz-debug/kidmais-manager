import type { NextRequest } from 'next/server';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { rotaMarketingDepois } from '@/lib/marketing/http';
import { hojeSaoPaulo } from '@/lib/marketing/utm';
import { configuracaoFunilPublico, janelaDoSite, montarFunilPublico, resolverPeriodoFunil, valoresDaEmpresa } from '@/lib/marketing/funil-publico';
import { contagensBanco, empresaDoFunil } from '@/lib/marketing/funil-publico-banco';
import { leitorUmamiDoProcesso } from '@/lib/marketing/funil-publico-umami';
import { rota } from "@/lib/log/rota";
export const runtime='nodejs';
export const dynamic='force-dynamic';

/**
 * Funil das páginas públicas. Empresa SEMPRE da sessão (tenant.empresaComprovada); nenhum parâmetro escolhe empresa.
 * Fase 1 (transação): guardas, período, código da empresa e contagens do banco. Fase 2 (sem conexão): Umami.
 * Desligado (sem configuração válida): guardas normais e { ligado: false }, sem SQL de métricas nem rede.
 */
export const GET = rota("/api/admin/marketing/funil-publico", async function GET(request:NextRequest){
 const q=request.nextUrl.searchParams;
 return rotaMarketingDepois(request,exigirApiAdminCrmDisponivel,{capacidade:'MARKETING_VISUALIZAR'},async({tx,tenant})=>{
  if(!configuracaoFunilPublico(process.env))return null;
  const periodo=resolverPeriodoFunil(q.get('de'),q.get('ate'),hojeSaoPaulo());
  const empresa=await empresaDoFunil(tx,tenant.empresaComprovada);
  const banco=await contagensBanco(tx,tenant.empresaComprovada,periodo);
  return {empresaId:tenant.empresaComprovada,valores:valoresDaEmpresa(empresa,process.env),periodo,banco};
 },async(fase1)=>{
  const cfg=configuracaoFunilPublico(process.env);
  if(!fase1||!cfg)return {ligado:false} as const;
  const janela=janelaDoSite(fase1.periodo,cfg.medicaoDesde);
  if(janela.situacao==='SEM_COBERTURA'||fase1.valores.length===0)return montarFunilPublico(fase1.periodo,janela,null,[],fase1.banco);
  const {site,falhas}=await leitorUmamiDoProcesso().lerFunil(cfg,fase1.empresaId,fase1.valores,janela.inicioMs,janela.fimMs);
  return montarFunilPublico(fase1.periodo,janela,site,falhas,fase1.banco);
 });
});
