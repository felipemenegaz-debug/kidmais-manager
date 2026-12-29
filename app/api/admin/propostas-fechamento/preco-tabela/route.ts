import type { NextRequest } from "next/server";
import { exigirOpcoes } from "@/lib/fechamentos/propostas/conjunto";
import { filtrosDaConsulta, rotaNoTenant } from "@/lib/fechamentos/propostas/http";
import { precoDaTabelaNoTenant } from "@/lib/fechamentos/propostas/preco-tabela";
import { exigirPropostasInstaladas } from "@/lib/fechamentos/propostas/servico-admin";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Preço da tabela para o editor do fechamento negociado: o valor que já vem preenchido (e pode ser mudado). Só existe com as duas
 * chaves ligadas; empresa sempre a comprovada pela sessão.
 * GET ?pacote=&data=&configuracaoId=&convidados= → { ok: true, data: { preco: { modo, centavos } | null } }.
 */
export const GET = rota("/api/admin/propostas-fechamento/preco-tabela", async function GET(request: NextRequest) {
  return rotaNoTenant(request, async (tx, tenant) => {
    await exigirPropostasInstaladas(tx);
    await exigirOpcoes(tx);
    return { preco: await precoDaTabelaNoTenant(tx, tenant, filtrosDaConsulta(request, ["pacote", "data", "configuracaoId", "convidados"] as const)) };
  });
});
