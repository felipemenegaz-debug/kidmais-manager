import { connection } from "next/server";
import { notFound } from "next/navigation";
import ListaNegociados from "@/components/admin/fechamentos-negociados/ListaNegociados";
import { fechamentoNegociadoLigado } from "@/lib/fechamentos/propostas/http";

/** Fechamentos negociados (etapa 3). Chave desligada: "não encontrado", como as rotas da API. */
export default async function Page() {
  await connection();
  if (!fechamentoNegociadoLigado()) notFound();
  return <ListaNegociados />;
}
