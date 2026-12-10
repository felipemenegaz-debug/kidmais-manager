import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CABECALHO_MOLDURA, MOLDURA_CONFERIDA } from "@/lib/pagina-embutida/moldura";
import { codigoDaEmpresaLegada, exigirEmpresaPublica } from "../../b/[empresa]/empresa-publica";

export { metadataEmpresaPublica as metadata } from "../../b/[empresa]/empresa-publica";

/**
 * Página embutida: as telas de /b/<código>/{disponibilidade,saloes,orcamento} para o buffet mostrar no site dele.
 *
 * Só abre se o proxy já pôs a CSP frame-ancestors na resposta (o aviso do cliente é sempre descartado no proxy): sem
 * ele, 404, para a página nunca sair sem a política que diz onde pode aparecer.
 * A empresa do endereço antigo (modo legado, a Kidmais) abre desde 10/12/2026 em Datas livres e no pedido, com a mesma
 * tela de /b/<código>; os Salões seguem fora para ela, como em /b/. As demais seguem a mesma guarda de /b/.
 */
async function exigirMoldura() {
  if ((await headers()).get(CABECALHO_MOLDURA) !== MOLDURA_CONFERIDA) notFound();
}

/** Datas livres e pedido: o código da empresa do endereço antigo, ou a empresa pública com código próprio. */
export async function exigirPaginaEmbutidaOuLegada(params: Promise<{ empresa: string }>) {
  await exigirMoldura();
  const legada = await codigoDaEmpresaLegada(params);
  if (legada) return { tipo: "legada", codigo: legada } as const;
  return { tipo: "empresa", empresa: await exigirEmpresaPublica(params) } as const;
}

/** Salões: só a empresa com código próprio (a do endereço antigo não tem a etapa, 404 como em /b/). */
export async function exigirPaginaEmbutida(params: Promise<{ empresa: string }>) {
  await exigirMoldura();
  if (await codigoDaEmpresaLegada(params)) notFound();
  return exigirEmpresaPublica(params);
}
