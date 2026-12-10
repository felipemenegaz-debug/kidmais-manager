import { withTransaction } from "@/lib/db/postgres";
import { idDaEmpresaPublicaLegada } from "@/lib/comercial/empresa-publica-legada";
import { ativacaoMetaPublica } from "@/lib/marketing/meta/lead-publico";
import FechamentoWizard from "@/components/fechamento/FechamentoWizard";
import { MarcaPublicaProvider } from "@/components/fechamento/MarcaPublica";
import { logoDoAssistente } from "../../../b/[empresa]/empresa-publica";
import { exigirPaginaEmbutidaOuLegada } from "../pagina-embutida";

export const dynamic = "force-dynamic";
export { metadata } from "../pagina-embutida";

/** Pedido de orçamento embutido no site do buffet (/e/<código>/orcamento). Mesma tela e regras de /b/<código>/orcamento. */
export default async function OrcamentoEmbutidoPage({ params }: { params: Promise<{ empresa: string }> }) {
  const pagina = await exigirPaginaEmbutidaOuLegada(params);
  if (pagina.tipo === "legada") {
    const empresaIdMeta = idDaEmpresaPublicaLegada();
    const ativacaoMeta = await ativacaoMetaPublica(withTransaction, empresaIdMeta);
    return <FechamentoWizard base={pagina.codigo} {...(empresaIdMeta ? { empresaIdMeta } : {})} {...(ativacaoMeta === undefined ? {} : { ativacaoMeta })} />;
  }
  const { empresa } = pagina;
  const logo = await logoDoAssistente(empresa.id);
  const ativacaoMeta = await ativacaoMetaPublica(withTransaction, empresa.id);
  return <MarcaPublicaProvider nome={empresa.nome} pagamento={empresa.pagamento} contato={empresa.contato}><FechamentoWizard empresa={empresa.codigo} logo={logo} empresaIdMeta={empresa.id} {...(ativacaoMeta === undefined ? {} : { ativacaoMeta })} /></MarcaPublicaProvider>;
}
