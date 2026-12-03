import DisponibilidadePublica from "@/components/disponibilidade/DisponibilidadePublica";
import { MarcaPublicaProvider } from "@/components/fechamento/MarcaPublica";
import { codigoDaEmpresaLegada, exigirEmpresaPublica } from "../empresa-publica";
import PixelMeta from "@/components/marketing/meta/PixelMeta";
import { empresaDaPaginaLegada, pixelPublicoDaEmpresa } from "@/lib/marketing/meta/pixel-publico";

export const dynamic = "force-dynamic";
export { gerarMetadataEmpresaPublica as generateMetadata } from "../empresa-publica";

export default async function DisponibilidadeDaEmpresaPage({ params }: { params: Promise<{ empresa: string }> }) {
  const codigo = await codigoDaEmpresaLegada(params);
  if (codigo) return <PixelMeta key={codigo} pixelId={await pixelPublicoDaEmpresa(empresaDaPaginaLegada())}>
    <DisponibilidadePublica base={codigo} />
  </PixelMeta>;

  const empresa = await exigirEmpresaPublica(params);
  return <MarcaPublicaProvider nome={empresa.nome} pagamento={empresa.pagamento} contato={empresa.contato}>
    <PixelMeta key={empresa.id} pixelId={await pixelPublicoDaEmpresa(empresa.id)}>
      <DisponibilidadePublica empresa={empresa.codigo} />
    </PixelMeta>
  </MarcaPublicaProvider>;
}
