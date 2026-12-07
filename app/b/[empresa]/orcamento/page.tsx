import { withTransaction } from "@/lib/db/postgres";
import { ativacaoMetaPublica } from "@/lib/marketing/meta/lead-publico";
import FechamentoWizard from "@/components/fechamento/FechamentoWizard";
import { MarcaPublicaProvider } from "@/components/fechamento/MarcaPublica";
import { codigoDaEmpresaLegada, exigirEmpresaPublica, logoDoAssistente, redirecionarAtalhoDoPainel, type BuscaFechamento } from "../empresa-publica";

export const dynamic = "force-dynamic";
export { gerarMetadataEmpresaPublica as generateMetadata } from "../empresa-publica";

/**
 * Pedido de orçamento do buffet: /b/<código>/orcamento. Mesma tela e mesmas regras de /b/<código>/fechamento, que
 * continua respondendo para os links já enviados.
 */
export default async function OrcamentoDaEmpresaPage({ params, searchParams }: {
  params: Promise<{ empresa: string }>;
  searchParams: BuscaFechamento;
}) {
  const codigo = await codigoDaEmpresaLegada(params);
  if (codigo) {
    await redirecionarAtalhoDoPainel(searchParams);
    const empresaIdMeta = process.env.AGENDA_PUBLICA_EMPRESA_ID?.trim().toLowerCase();
    const ativacaoMeta = await ativacaoMetaPublica(withTransaction, empresaIdMeta);
    return <FechamentoWizard base={codigo} {...(empresaIdMeta ? { empresaIdMeta } : {})} {...(ativacaoMeta === undefined ? {} : { ativacaoMeta })} />;
  }

  const empresa = await exigirEmpresaPublica(params);
  const logo = await logoDoAssistente(empresa.id);
  const ativacaoMeta = await ativacaoMetaPublica(withTransaction, empresa.id);
  return <MarcaPublicaProvider nome={empresa.nome} pagamento={empresa.pagamento} contato={empresa.contato}><FechamentoWizard empresa={empresa.codigo} logo={logo} empresaIdMeta={empresa.id} {...(ativacaoMeta === undefined ? {} : { ativacaoMeta })} /></MarcaPublicaProvider>;
}
