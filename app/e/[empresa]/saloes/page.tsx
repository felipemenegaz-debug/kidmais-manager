import ConhecaSaloes from "@/components/saloes/ConhecaSaloes";
import { MarcaPublicaProvider } from "@/components/fechamento/MarcaPublica";
import { exigirPaginaEmbutida } from "../pagina-embutida";

export const dynamic = "force-dynamic";
export { metadata } from "../pagina-embutida";

/** Salões do buffet, embutidos no site dele (/e/<código>/saloes). Mesma tela de /b/<código>/saloes. */
export default async function SaloesEmbutidaPage({ params }: { params: Promise<{ empresa: string }> }) {
  const empresa = await exigirPaginaEmbutida(params);
  return <MarcaPublicaProvider nome={empresa.nome} pagamento={empresa.pagamento} contato={empresa.contato}><ConhecaSaloes empresa={empresa.codigo} /></MarcaPublicaProvider>;
}
