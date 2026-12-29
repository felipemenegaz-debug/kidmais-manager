import { connection } from "next/server";
import { notFound } from "next/navigation";
import EditorNegociado from "@/components/admin/fechamentos-negociados/EditorNegociado";
import { orcamentoOpcoesLigado } from "@/lib/fechamentos/propostas/conjunto";
import { fechamentoNegociadoLigado } from "@/lib/fechamentos/propostas/http";

/** "Revisar proposta": o editor decide pela situação (editar, nova validade, resumo da concluída ou só leitura). */
export default async function Page({ params }: { params: Promise<{ propostaId: string }> }) {
  await connection();
  if (!fechamentoNegociadoLigado()) notFound();
  const { propostaId } = await params;
  return <EditorNegociado key={propostaId} propostaId={propostaId} inicial={null} opcoesLigadas={orcamentoOpcoesLigado()} />;
}
