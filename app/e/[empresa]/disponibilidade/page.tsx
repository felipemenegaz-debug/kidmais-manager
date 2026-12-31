import DisponibilidadePublica from "@/components/disponibilidade/DisponibilidadePublica";
import { MarcaPublicaProvider } from "@/components/fechamento/MarcaPublica";
import CapturarCliqueMeta from "@/components/marketing/meta/CapturarCliqueMeta";
import { idDaEmpresaPublicaLegada } from "@/lib/comercial/empresa-publica-legada";
import { linkParaVisitar } from "@/lib/visitas/pagina-publica";
import { exigirPaginaEmbutidaOuLegada } from "../pagina-embutida";

export const dynamic = "force-dynamic";
export { metadata } from "../pagina-embutida";

/** Datas livres do buffet, embutidas no site dele (/e/<código>/disponibilidade). Mesma tela de /b/<código>. */
export default async function DisponibilidadeEmbutidaPage({ params }: { params: Promise<{ empresa: string }> }) {
  const pagina = await exigirPaginaEmbutidaOuLegada(params);
  if (pagina.tipo === "legada") {
    const empresaIdMeta = idDaEmpresaPublicaLegada();
    return <>
      {empresaIdMeta && <CapturarCliqueMeta empresaId={empresaIdMeta} />}
      <DisponibilidadePublica base={pagina.codigo} visita={await linkParaVisitar(pagina.codigo)} />
    </>;
  }
  const { empresa } = pagina;
  return (
    <MarcaPublicaProvider nome={empresa.nome} pagamento={empresa.pagamento} contato={empresa.contato}>
      <CapturarCliqueMeta empresaId={empresa.id} />
      <DisponibilidadePublica empresa={empresa.codigo} visita={await linkParaVisitar(empresa.codigo)} />
    </MarcaPublicaProvider>
  );
}
