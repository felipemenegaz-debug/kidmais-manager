import { registrarFalhaDeServico } from "@/lib/http/erros-do-servidor";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { camposDocumentoPublico, documentoInformado, MENSAGEM_SEM_DOCUMENTO, temDocumento } from "@/lib/identidade/documento-rota";
import { enviarOtpComAmbiente } from "@/lib/identidade/delivery";
import {
  criarIdentityServiceComAmbiente,
  isIdentityServiceError,
} from "@/lib/identidade/services";

import { db } from "@/lib/db/postgres";
import { escopoIdentidadePublica } from "@/lib/comercial/cotacao-publica";
import { limitarPublico, respostaRecusaPublica } from "@/lib/http/limite-publico";
import { registrar } from "@/lib/log/registro";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const iniciarDesafioSchema = z
  .object({
    ...camposDocumentoPublico,
    // EMAIL só é aceito pelo serviço quando a reserva está ligada e o cliente não tem WhatsApp.
    canal: z.enum(["WHATSAPP", "EMAIL"]),
  })
  .strict()
  .refine(temDocumento, MENSAGEM_SEM_DOCUMENTO);

function noStore(response: NextResponse) {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const POST = rota("/api/identidade/iniciar-desafio", async function POST(request: NextRequest) {
  const limite = await limitarPublico(request, "IDENTIDADE");
  if (limite) return limite;
  // Empresa pelo endereço (servidor): CPF só é procurado nela; nunca em cadastro de outra empresa.
  let escopo: Awaited<ReturnType<typeof escopoIdentidadePublica>>;
  try {
    escopo = await escopoIdentidadePublica(db, request.nextUrl, request.headers);
  } catch (error) {
    return respostaRecusaPublica(error);
  }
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

  const dados = iniciarDesafioSchema.safeParse(body);

  if (!dados.success) {
    return noStore(
      NextResponse.json(
        {
          ok: false,
          erro: "Dados inválidos para iniciar a validação.",
          codigo: "DADOS_INVALIDOS",
          detalhes: dados.error.flatten(),
        },
        { status: 400 },
      ),
    );
  }

  try {
    const service = criarIdentityServiceComAmbiente(enviarOtpComAmbiente);
    const desafio = await service.iniciarDesafio({
      cpf: documentoInformado(dados.data),
      canal: dados.data.canal,
      escopo,
    });

    return noStore(
      NextResponse.json(
        {
          ok: true,
          validacaoId: desafio.validacaoId,
          canal: desafio.canal,
          destinoMascarado: desafio.destinoMascarado,
          expiraEm: desafio.expiraEm,
          ...(desafio.reserva ? { reserva: desafio.reserva } : {}),
          ...(desafio.reservaEmail ? { reservaEmail: desafio.reservaEmail } : {}),
        },
        { status: 201 },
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

    registrar("[Kidmais Identidade API]", "erro não tratado ao iniciar desafio", { erro: error }, "erro");

    return noStore(
      NextResponse.json(
        {
          ok: false,
          erro: "Não foi possível iniciar a validação agora.",
          codigo: "ERRO_INICIAR_VALIDACAO",
        },
        { status: 500 },
      ),
    );
  }
});
