import { registrarFalhaDeServico } from "@/lib/http/erros-do-servidor";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { camposDocumentoPublico, documentoInformado, MENSAGEM_SEM_DOCUMENTO, temDocumento } from "@/lib/identidade/documento-rota";
import {
  consultarCpfPublico,
  isIdentityServiceError,
} from "@/lib/identidade/services";

import { db } from "@/lib/db/postgres";
import { escopoIdentidadePublica } from "@/lib/comercial/cotacao-publica";
import { limitarPublico, respostaRecusaPublica } from "@/lib/http/limite-publico";
import { registrar } from "@/lib/log/registro";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const consultarCpfSchema = z
  .object(camposDocumentoPublico)
  .strict()
  .refine(temDocumento, MENSAGEM_SEM_DOCUMENTO);

function noStore(response: NextResponse) {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const POST = rota("/api/identidade/consultar-cpf", async function POST(request: NextRequest) {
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

  const dados = consultarCpfSchema.safeParse(body);

  if (!dados.success) {
    return noStore(
      NextResponse.json(
        {
          ok: false,
          erro: "Informe um CPF válido.",
          codigo: "DADOS_INVALIDOS",
          detalhes: dados.error.flatten(),
        },
        { status: 400 },
      ),
    );
  }

  try {
    const resultado = await consultarCpfPublico(documentoInformado(dados.data), escopo);

    return noStore(
      NextResponse.json(
        {
          ok: true,
          situacao: resultado.situacao,
          canais: resultado.canais,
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
            detalhes: error.details ?? null,
          },
          { status: error.httpStatus },
        ),
      );
    }

    registrar("[Kidmais Identidade API]", "erro não tratado", { erro: error }, "erro");

    return noStore(
      NextResponse.json(
        {
          ok: false,
          erro: "Não foi possível consultar a identidade agora.",
          codigo: "ERRO_CONSULTA_IDENTIDADE",
        },
        { status: 500 },
      ),
    );
  }
});
