import { db, databaseHealthCheck } from "@/lib/db/postgres";
import { validarAmbienteFesta } from "@/lib/festas/ambiente";
import { validarConfiguracaoOtpAmbiente } from "@/lib/identidade/delivery";
import {
  avaliarProntidao,
  linhasDiagnosticoStaging,
  respostaSaudeDisponivel,
} from "@/lib/saude/status";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export const GET = rota("/api/health", async function GET() {
  const resultado = await avaliarProntidao({
    verificarDatabase: databaseHealthCheck,
    validarOtp: validarConfiguracaoOtpAmbiente,
    validarFesta: () => validarAmbienteFesta(db()),
  });

  if (!resultado.disponivel || !resultado.otp) {
    for (const linha of linhasDiagnosticoStaging(resultado)) {
      console.error(linha);
    }
    return Response.json(
      { ok: false, status: "unavailable" },
      { status: 503, headers },
    );
  }

  return Response.json(respostaSaudeDisponivel(resultado.otp), { headers });
});
