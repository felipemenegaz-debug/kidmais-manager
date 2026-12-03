import FechamentoWizard from "@/components/fechamento/FechamentoWizard";
import { MarcaPublicaProvider } from "@/components/fechamento/MarcaPublica";
import { codigoDaEmpresaLegada, exigirEmpresaPublica, logoDoAssistente, redirecionarAtalhoDoPainel, type BuscaFechamento } from "../empresa-publica";
import PixelMeta from "@/components/marketing/meta/PixelMeta";
import { empresaDaPaginaLegada, pixelPublicoDaEmpresa } from "@/lib/marketing/meta/pixel-publico";

export const dynamic = "force-dynamic";
export { gerarMetadataEmpresaPublica as generateMetadata } from "../empresa-publica";

export default async function FechamentoDaEmpresaPage({ params, searchParams }: {
  params: Promise<{ empresa: string }>;
  searchParams: BuscaFechamento;
}) {
  const codigo = await codigoDaEmpresaLegada(params);
  if (codigo) {
    await redirecionarAtalhoDoPainel(searchParams);
    return <PixelMeta key={codigo} pixelId={await pixelPublicoDaEmpresa(empresaDaPaginaLegada())}>
      <FechamentoWizard base={codigo} />
    </PixelMeta>;
  }

  const empresa = await exigirEmpresaPublica(params);
  const logo = await logoDoAssistente(empresa.id);
  return <MarcaPublicaProvider nome={empresa.nome} pagamento={empresa.pagamento} contato={empresa.contato}>
    <PixelMeta key={empresa.id} pixelId={await pixelPublicoDaEmpresa(empresa.id)}>
      <FechamentoWizard empresa={empresa.codigo} logo={logo} />
    </PixelMeta>
  </MarcaPublicaProvider>;
}
