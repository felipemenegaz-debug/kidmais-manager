import DisponibilidadePublica from "@/components/disponibilidade/DisponibilidadePublica";
import { MarcaPublicaProvider } from "@/components/fechamento/MarcaPublica";
import CapturarCliqueMeta from "@/components/marketing/meta/CapturarCliqueMeta";
import { exigirPaginaEmbutida } from "../pagina-embutida";

export const dynamic = "force-dynamic";
export { metadata } from "../pagina-embutida";

/** Datas livres do buffet, embutidas no site dele (/e/<código>/disponibilidade). Mesma tela de /b/<código>. */
export default async function DisponibilidadeEmbutidaPage({ params }: { params: Promise<{ empresa: string }> }) {
  const empresa = await exigirPaginaEmbutida(params);
  return (
    <MarcaPublicaProvider nome={empresa.nome} pagamento={empresa.pagamento} contato={empresa.contato}>
      <CapturarCliqueMeta empresaId={empresa.id} />
      <DisponibilidadePublica empresa={empresa.codigo} />
    </MarcaPublicaProvider>
  );
}
