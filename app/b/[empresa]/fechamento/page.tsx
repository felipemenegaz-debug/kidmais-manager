import { withTransaction } from "@/lib/db/postgres";
import { ativacaoMetaPublica } from "@/lib/marketing/meta/lead-publico";
import FechamentoWizard from "@/components/fechamento/FechamentoWizard";
import { MarcaPublicaProvider } from "@/components/fechamento/MarcaPublica";
import { codigoDaEmpresaLegada, exigirEmpresaPublica, logoDoAssistente, redirecionarAtalhoDoPainel, type BuscaFechamento } from "../empresa-publica";

export const dynamic = "force-dynamic";
export { gerarMetadataEmpresaPublica as generateMetadata } from "../empresa-publica";

export default async function FechamentoDaEmpresaPage({ params, searchParams }: {
  params: Promise<{ empresa: string }>;
  searchParams: BuscaFechamento;
}) {
  const codigo = await codigoDaEmpresaLegada(params);
  if (codigo) {
    await redirecionarAtalhoDoPainel(searchParams);
    const empresaIdMeta = process.env.AGENDA_PUBLICA_EMPRESA_ID?.trim().toLowerCase();
    const ativacaoMeta = await ativacaoMetaPublica(withTransaction, empresaIdMeta);
    return <FechamentoWizard key={codigo} base={codigo} {...(empresaIdMeta ? { empresaIdMeta } : {})} {...(ativacaoMeta === undefined ? {} : { ativacaoMeta })} />;
  }

  const empresa = await exigirEmpresaPublica(params);
  const logo = await logoDoAssistente(empresa.id);
  const ativacaoMeta = await ativacaoMetaPublica(withTransaction, empresa.id);
  return <MarcaPublicaProvider nome={empresa.nome} pagamento={empresa.pagamento} contato={empresa.contato}><FechamentoWizard key={empresa.id} empresa={empresa.codigo} logo={logo} empresaIdMeta={empresa.id} {...(ativacaoMeta === undefined ? {} : { ativacaoMeta })} /></MarcaPublicaProvider>;
}
