import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CABECALHO_MOLDURA, MOLDURA_CONFERIDA } from "@/lib/pagina-embutida/moldura";
import { codigoDaEmpresaLegada, exigirEmpresaPublica } from "../../b/[empresa]/empresa-publica";

export { metadataEmpresaPublica as metadata } from "../../b/[empresa]/empresa-publica";

/**
 * Página embutida (E1): as telas de /b/<código>/{disponibilidade,saloes,orcamento} para o buffet mostrar no site dele.
 *
 * Só abre se o proxy já pôs a CSP frame-ancestors na resposta (o aviso do cliente é sempre descartado no proxy): sem
 * ele, 404, para a página nunca sair sem a política que diz onde pode aparecer.
 * A empresa do endereço antigo (modo legado) fica fora nesta etapa: 404. As demais seguem a mesma guarda de /b/.
 */
export async function exigirPaginaEmbutida(params: Promise<{ empresa: string }>) {
  if ((await headers()).get(CABECALHO_MOLDURA) !== MOLDURA_CONFERIDA) notFound();
  if (await codigoDaEmpresaLegada(params)) notFound();
  return exigirEmpresaPublica(params);
}
