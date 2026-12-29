import { connection } from "next/server";
import { notFound } from "next/navigation";
import EditorNegociado from "@/components/admin/fechamentos-negociados/EditorNegociado";
import { orcamentoOpcoesLigado } from "@/lib/fechamentos/propostas/conjunto";
import { fechamentoNegociadoLigado } from "@/lib/fechamentos/propostas/http";

type Busca = Promise<Record<string, string | string[] | undefined>>;
const um = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/** Editor de proposta nova; a Agenda manda unidade, data, pacote e horário em foco pelo endereço. */
export default async function Page({ searchParams }: { searchParams: Busca }) {
  await connection();
  if (!fechamentoNegociadoLigado()) notFound();
  const q = await searchParams;
  return <EditorNegociado propostaId={null} inicial={{ unidadeId: um(q.unidade), data: um(q.data), pacote: um(q.pacote), configuracaoId: um(q.horario) }} opcoesLigadas={orcamentoOpcoesLigado()} />;
}
