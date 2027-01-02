import DisponibilidadePublica from "@/components/disponibilidade/DisponibilidadePublica";
import { MarcaPublicaProvider } from "@/components/fechamento/MarcaPublica";
import CapturarCliqueMeta from "@/components/marketing/meta/CapturarCliqueMeta";
import { linkParaVisitar } from "@/lib/visitas/pagina-publica";
import { codigoDaEmpresaLegada, exigirEmpresaPublica } from "../empresa-publica";

export const dynamic = "force-dynamic";
export { gerarMetadataEmpresaPublica as generateMetadata } from "../empresa-publica";

export default async function DisponibilidadeDaEmpresaPage({ params }: { params: Promise<{ empresa: string }> }) {
  const codigo = await codigoDaEmpresaLegada(params);
  if (codigo) {
    const empresaIdMeta = process.env.AGENDA_PUBLICA_EMPRESA_ID?.trim().toLowerCase();
    return <>
      {empresaIdMeta && <CapturarCliqueMeta empresaId={empresaIdMeta} />}
      <DisponibilidadePublica base={codigo} visita={await linkParaVisitar(codigo)} />
    </>;
  }

  const empresa = await exigirEmpresaPublica(params);
  return (
    <MarcaPublicaProvider nome={empresa.nome} pagamento={empresa.pagamento} contato={empresa.contato}>
      <CapturarCliqueMeta empresaId={empresa.id} />
      <DisponibilidadePublica empresa={empresa.codigo} visita={await linkParaVisitar(empresa.codigo)} />
    </MarcaPublicaProvider>
  );
}
