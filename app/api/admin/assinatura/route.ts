import type { NextRequest } from "next/server";
import { consultarFinanceiro } from "@/lib/financeiro/http";
import { consultarAssinatura } from "@/lib/assinatura/consulta";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Situação comercial da empresa comprovada. Sempre permitida pelo paywall (conta e cobrança), inclusive bloqueada. */
export const GET = rota("/api/admin/assinatura", async function GET(request: NextRequest) {
  return consultarFinanceiro(request, (tx, tenant) => consultarAssinatura(tx, tenant));
});
