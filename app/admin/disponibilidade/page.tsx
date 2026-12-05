import { connection } from "next/server";
import AdminDisponibilidade from "@/components/admin/AdminDisponibilidade";
import { fechamentoNegociadoLigado } from "@/lib/fechamentos/propostas/http";

/** A chave do fechamento negociado é lida no servidor, na requisição; à tela vai só o booleano. */
export default async function AdminDisponibilidadePage() {
  await connection();
  return <AdminDisponibilidade fechamentoNegociado={fechamentoNegociadoLigado()} />;
}
