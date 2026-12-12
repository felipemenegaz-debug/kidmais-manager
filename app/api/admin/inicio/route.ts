import type { NextRequest } from "next/server";
import { consultarFinanceiro } from "@/lib/financeiro/http";
import { primeirosPassos } from "@/lib/cadastro/inicio";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Início guiado da empresa comprovada (só contagens e marcadores). */
export const GET = rota("/api/admin/inicio", async function GET(request: NextRequest) {
  return consultarFinanceiro(request, (tx, tenant) => primeirosPassos(tx, tenant));
});
