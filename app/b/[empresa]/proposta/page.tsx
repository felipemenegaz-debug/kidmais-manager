import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PaginaDaProposta from "@/components/proposta/PaginaDaProposta";
import PropostaCliente from "@/components/proposta/PropostaCliente";
import { fechamentoNegociadoLigado } from "@/lib/fechamentos/propostas/http";
import { marcaDoTopo } from "@/lib/convites/marca-do-topo";

export const dynamic = "force-dynamic";

/** Fora dos buscadores e sem Referer: o token fica só no fragmento `#`, que o navegador não envia ao servidor. */
export const metadata: Metadata = {
  title: "Proposta da festa",
  description: "Confira a proposta da sua festa e conclua o pedido.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  icons: { icon: [{ url: "/icone-orcamento.svg", type: "image/svg+xml" }] },
};

/** Mesmo formato de empresas.codigo (lib/fechamentos/rota-publica.ts); fora dele, 404 sem ler o banco. */
const CODIGO_EMPRESA = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;

/**
 * Página da proposta negociada (151, Etapa 4). A empresa é lida aqui só para a marca do topo: quem decide se a proposta
 * abre é a rota `/api/propostas/abrir` (código obrigatório, empresa e token juntos), com a mesma recusa para tudo o que
 * não abre. Chave desligada = 404.
 */
export default async function PropostaPage({ params }: { params: Promise<{ empresa: string }> }) {
  if (!fechamentoNegociadoLigado()) notFound();
  const { empresa } = await params;
  if (!CODIGO_EMPRESA.test(empresa)) notFound();
  return <PaginaDaProposta marca={await marcaDoTopo(empresa)}><PropostaCliente empresa={empresa} /></PaginaDaProposta>;
}
