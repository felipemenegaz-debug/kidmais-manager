import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PropostaCliente from "@/components/proposta/PropostaCliente";
import { fechamentoNegociadoLigado } from "@/lib/fechamentos/propostas/http";

export const dynamic = "force-dynamic";

/** Fora dos buscadores e sem Referer: o token fica só no fragmento `#`, que o navegador não envia ao servidor. */
export const metadata: Metadata = {
  title: "Proposta da festa",
  description: "Confira a proposta da sua festa e conclua o pedido.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Mesmo formato de empresas.codigo (lib/fechamentos/rota-publica.ts); fora dele, 404 sem ler o banco. */
const CODIGO_EMPRESA = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;

/**
 * Página da proposta negociada (151, Etapa 4). Não consulta a empresa aqui: quem decide é a rota `/api/propostas/abrir`
 * (código obrigatório, empresa e token juntos), com a mesma recusa para tudo o que não abre. Chave desligada = 404.
 */
export default async function PropostaPage({ params }: { params: Promise<{ empresa: string }> }) {
  if (!fechamentoNegociadoLigado()) notFound();
  const { empresa } = await params;
  if (!CODIGO_EMPRESA.test(empresa)) notFound();
  return <PropostaCliente empresa={empresa} />;
}
