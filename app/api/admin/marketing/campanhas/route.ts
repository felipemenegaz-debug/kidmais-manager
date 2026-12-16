import { painelMarketing } from '@/lib/marketing/metricas';
import { hojeSaoPaulo } from '@/lib/marketing/utm';
import type { NextRequest } from "next/server";
import { exigirApiAdminCrmDisponivel } from "@/lib/http/admin-crm-api";
import { lerCorpo, rotaMarketing } from "@/lib/marketing/http";
import { esquemaAcaoCampanha, executarAcaoCampanha, listarCampanhas, PADRAO_POR_CANAL, temDestinoExterno } from "@/lib/marketing/campanhas";
import { exigirOrigemValida, lerOrigens } from "@/lib/marketing/origens";
import { sitePublicoPorSlug } from "@/lib/marketing/site/publico";
import { listarSites } from "@/lib/marketing/site/servico";
import { empresaDoSiteKidmais, SITE_KIDMAIS } from '@/lib/marketing/site-kidmais';
import { origemPlataforma } from "@/lib/marketing/site/seo";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = rota("/api/admin/marketing/campanhas", async function GET(request: NextRequest) {
  return rotaMarketing(request, exigirApiAdminCrmDisponivel, { capacidade: "MARKETING_VISUALIZAR" }, async ({ tx, tenant, capacidades }) => {
    const empresaId = tenant.empresaComprovada;
    const incluirArquivadas = request.nextUrl.searchParams.get("arquivadas") === "1";
    // A publicação gravada pode estar indisponível pelo plano ou pela configuração do ambiente.
    const sites = [];
    for (const site of await listarSites(tx, empresaId)) {
      const publico = site.estado === "PUBLICADO" ? await sitePublicoPorSlug(tx, site.slug) : null;
      sites.push({ ...site, noAr: publico?.siteId === site.id && publico.empresaId === empresaId });
    }
    return {
      resultados: (await painelMarketing(tx,empresaId,{de:"1900-01-01",ate:hojeSaoPaulo(),unidadeId:null})).linhas,
      campanhas: await listarCampanhas(tx, empresaId, { incluirArquivadas }),
      origens: await lerOrigens(tx, empresaId),
      sites,
      unidades: (await tx.query<{ id: string; nome: string }>(
        "SELECT id::text, nome FROM estabelecimentos WHERE empresa_id = $1::uuid AND status <> 'DESATIVADO' ORDER BY nome", [empresaId])).rows,
      padraoPorCanal: PADRAO_POR_CANAL,
      origemPlataforma: origemPlataforma(),
      // 136: o painel só oferece o destino externo com a coluna aplicada (sem ela nada gravaria).
      siteKidmais: empresaId === empresaDoSiteKidmais() && await temDestinoExterno(tx) ? SITE_KIDMAIS : null,
      capacidades,
    };
  });
});

export const POST = rota("/api/admin/marketing/campanhas", async function POST(request: NextRequest) {
  return rotaMarketing(request, exigirApiAdminCrmDisponivel, { capacidade: "MARKETING_CAMPANHAS_EDITAR" }, async ({ tx, tenant }) => {
    const acao = esquemaAcaoCampanha.parse(await lerCorpo(request));
    if (acao.acao === "criar" || acao.acao === "editar") await exigirOrigemValida(tx, tenant.empresaComprovada, acao.origemCodigo, { permitirInativa: acao.acao === "editar" });
    return { campanha: await executarAcaoCampanha(tx, tenant.empresaComprovada, tenant.usuarioId, acao) };
  });
});
