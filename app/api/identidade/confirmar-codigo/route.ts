import { registrarFalhaDeServico } from "@/lib/http/erros-do-servidor";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { enviarOtpComAmbiente } from "@/lib/identidade/delivery";
import { LIMITES } from "@/lib/area-familia/limites";
import { limitarRotaPublicaNoBanco } from "@/lib/area-familia/http";
import {
  criarIdentityServiceComAmbiente,
  isIdentityServiceError,
} from "@/lib/identidade/services";
import { registrar } from "@/lib/log/registro";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const confirmarCodigoSchema = z
  .object({
    validacaoId: z.string().uuid(),
    codigo: z.string().trim().regex(/^\d{6}$/),
  })
  .strict();

function noStore(response: NextResponse) {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const POST = rota("/api/identidade/confirmar-codigo", async function POST(request: NextRequest) {
  // Limite por origem entre réplicas (123): antes não havia nenhum nesta rota.
  const limite = await limitarRotaPublicaNoBanco(request, LIMITES.IDENTIDADE_CONFIRMAR_ORIGEM, "identidade:confirmar");
  if (limite) return noStore(limite);

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return noStore(
      NextResponse.json(
        {
          ok: false,
          erro: "Corpo JSON inválido.",
          codigo: "JSON_INVALIDO",
        },
        { status: 400 },
      ),
    );
  }

  const dados = confirmarCodigoSchema.safeParse(body);

  if (!dados.success) {
    return noStore(
      NextResponse.json(
        {
          ok: false,
          erro: "Dados inválidos para confirmar a validação.",
          codigo: "DADOS_INVALIDOS",
          detalhes: dados.error.flatten(),
        },
        { status: 400 },
      ),
    );
  }

  try {
    const service = criarIdentityServiceComAmbiente(enviarOtpComAmbiente);

    const prova = await service.confirmarCodigo({
      validacaoId: dados.data.validacaoId,
      codigo: dados.data.codigo,
    });

    return noStore(
      NextResponse.json(
        {
          ok: true,
          provaToken: prova.provaToken,
          expiraEm: prova.expiraEm,
        },
        { status: 200 },
      ),
    );
  } catch (error) {
    if (isIdentityServiceError(error)) {
      registrarFalhaDeServico("[Kidmais Identidade API]", error, error.httpStatus);
      return noStore(
        NextResponse.json(
          {
            ok: false,
            erro: error.message,
            codigo: error.code,
            detalhes:
              error.httpStatus < 500 ? (error.details ?? null) : undefined,
          },
          { status: error.httpStatus },
        ),
      );
    }

    registrar("[Kidmais Identidade API]", "erro não tratado ao confirmar código", { erro: error }, "erro");

    return noStore(
      NextResponse.json(
        {
          ok: false,
          erro: "Não foi possível confirmar a validação agora.",
          codigo: "ERRO_CONFIRMAR_VALIDACAO",
        },
        { status: 500 },
      ),
    );
  }
});
