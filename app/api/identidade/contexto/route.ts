import { registrarFalhaDeServico } from "@/lib/http/erros-do-servidor";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { obterClienteBasePorIdentidade } from "@/lib/clientes/services";
import { enviarOtpComAmbiente } from "@/lib/identidade/delivery";
import {
  criarIdentityServiceComAmbiente,
  isIdentityServiceError,
} from "@/lib/identidade/services";
import { registrar } from "@/lib/log/registro";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z
  .object({
    provaToken: z.string().trim().min(32).max(512),
  })
  .strict();

function noStore(response: NextResponse) {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const POST = rota("/api/identidade/contexto", async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return noStore(
      NextResponse.json(
        { ok: false, erro: "Corpo JSON inválido.", codigo: "JSON_INVALIDO" },
        { status: 400 },
      ),
    );
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return noStore(
      NextResponse.json(
        { ok: false, erro: "Prova de identidade inválida.", codigo: "DADOS_INVALIDOS" },
        { status: 400 },
      ),
    );
  }

  try {
    const service = criarIdentityServiceComAmbiente(enviarOtpComAmbiente);
    // A prova (token válido, não expirado, não consumido, finalidade conferida) dá acesso só ao
    // cliente canônico comprovado. Não é Tenant Context e o corpo não carrega clienteId.
    const resolvida = await service.resolverClientePorProva(parsed.data.provaToken);
    const base = await obterClienteBasePorIdentidade(resolvida);

    return noStore(
      NextResponse.json(
        {
          ok: true,
          cliente: {
            nomeCompleto: base.cliente.nomeCompleto,
            cpf: base.cliente.cpf,
            // Entrega B: só a PJ ganha as chaves novas; a resposta da PF continua a mesma.
            ...(base.cliente.tipoPessoa === "PJ" ? { tipoPessoa: "PJ" as const, cnpj: base.cliente.cnpj } : {}),
            rg: base.cliente.rg,
            telefone: base.cliente.telefone,
            whatsapp: base.cliente.whatsapp,
            email: base.cliente.email,
            cep: base.cliente.cep,
            logradouro: base.cliente.logradouro,
            numero: base.cliente.numero,
            complemento: base.cliente.complemento,
            bairro: base.cliente.bairro,
            cidade: base.cliente.cidade,
            uf: base.cliente.uf,
          },
          aniversariantes: base.aniversariantes.map((item) => ({
            id: item.id,
            nome: item.nome,
            dataNascimento: item.dataNascimento,
            temaPadrao: item.temaPadrao,
          })),
          cadastro: base.cadastro,
          provaExpiraEm: resolvida.expiraEm,
        },
        { status: 200 },
      ),
    );
  } catch (error) {
    if (isIdentityServiceError(error)) {
      registrarFalhaDeServico("[Kidmais Identidade API]", error, error.httpStatus);
      return noStore(
        NextResponse.json(
          { ok: false, erro: error.message, codigo: error.code },
          { status: error.httpStatus },
        ),
      );
    }

    registrar("[Kidmais Identidade API]", "erro ao carregar contexto validado", { erro: error }, "erro");
    return noStore(
      NextResponse.json(
        {
          ok: false,
          erro: "Não foi possível carregar o cadastro validado.",
          codigo: "ERRO_CONTEXTO_IDENTIDADE",
        },
        { status: 500 },
      ),
    );
  }
});
