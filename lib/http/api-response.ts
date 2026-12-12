import { contextoParaLog, erroParaLog, registrarFalhaDeServico } from "./erros-do-servidor.ts";
import { NextResponse } from "next/server";
import { isClienteServiceError } from "../clientes/services";
import { isContratoServiceError } from "../contratos/services/errors";
import { ZodError } from "zod";
import { FechamentoServiceError } from '../fechamentos/services/errors';
import { PricingServiceError } from '../comercial/services/errors';
import { AvailabilityServiceError } from '../disponibilidade/services/errors';
import { CondicaoPagamentoError } from '../comercial/condicao-pagamento';
import { PacoteAdminError } from '../comercial/pacotes-admin';
import { isPagamentoServiceError } from '../pagamentos/services/errors';
import { ResumoTenantError } from '../contratos/services/resumo-tenant';
import { MarketingError, schemaAusente } from '../marketing/erros';

export function jsonNoStore(data: unknown, init?: ResponseInit) {
  const response = NextResponse.json(data, init);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export function apiErrorResponse(error: unknown) {
  // Posse fora do tenant comprovado, legado ou inexistente: 404 igual, sem distinguir.
  if (error instanceof ResumoTenantError) return jsonNoStore({ ok: false, erro: error.message, codigo: error.code }, { status: 404 });
  if(error instanceof CondicaoPagamentoError) return jsonNoStore({ok:false,erro:error.message,codigo:'DADOS_INVALIDOS'},{status:400});
  if (error instanceof SyntaxError || error instanceof ZodError) {
    return NextResponse.json({ok:false,erro:'Dados inválidos.',codigo:'DADOS_INVALIDOS'}, {status:400,headers:{'Cache-Control':'no-store'}});
  }
  const marketingSemSchema = schemaAusente(error);
  if (marketingSemSchema) error = marketingSemSchema;
  if (isClienteServiceError(error) || isContratoServiceError(error) || error instanceof FechamentoServiceError || error instanceof PricingServiceError || error instanceof AvailabilityServiceError || error instanceof PacoteAdminError || isPagamentoServiceError(error) || error instanceof MarketingError) {
    registrarFalhaDeServico("[Kidmais CRM API]", error, error.httpStatus);
    return NextResponse.json(
      {
        ok: false,
        erro: error.message,
        codigo: error.code,
        detalhes: error.details ?? null,
      },
      { status: error.httpStatus, headers: { "Cache-Control": "no-store" } },
    );
  }

  // Código curto no log e na resposta: a pessoa informa ao suporte e a equipe acha a linha do erro.
  const referencia = referenciaErroInterno();
  // 6b-1: havendo contexto da requisição, um terceiro argumento com req, rota e empresa; sem contexto, a linha da 6a.
  const contexto = contextoParaLog();
  if (contexto === undefined) console.error(`[Kidmais CRM API] erro não tratado (ref ${referencia})`, erroParaLog(error));
  else console.error(`[Kidmais CRM API] erro não tratado (ref ${referencia})`, erroParaLog(error), contexto);
  return NextResponse.json(
    {
      ok: false,
      erro: `Erro interno ao processar a solicitação. Código de referência: ${referencia}.`,
      codigo: "ERRO_INTERNO",
      referencia,
    },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}

/** 8 caracteres hexadecimais maiúsculos, sem relação com dados da requisição. */
export function referenciaErroInterno(): string {
  return globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
}
