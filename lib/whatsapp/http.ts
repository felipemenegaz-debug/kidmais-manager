import { NextResponse } from 'next/server';
import { PacoteAdminError } from '../comercial/pacotes-admin.ts';
import { isClienteServiceError } from '../clientes/services/errors.ts';
import { apiErrorResponse } from '../http/api-response.ts';
import { registrarFalhaDeServico } from '../http/erros-do-servidor.ts';
import { isWhatsappOnboardingError } from './errors.ts';

export function respostaWhatsapp(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Erro das rotas de WhatsApp com o status real: regra do WhatsApp (WhatsappOnboardingError), sessão/contexto da
 * página (ClienteServiceError, ex.: 409 que o adminFetch trata) e empresa não comprovada (PacoteAdminError do
 * provarTenant). Qualquer outro erro vira 500 com a mensagem genérica da rota, sem detalhes internos.
 */
export function erroWhatsapp(error: unknown, mensagemPadrao: string) {
  if (isWhatsappOnboardingError(error)) {
    registrarFalhaDeServico('[Kidmais WhatsApp API]', error, error.httpStatus);
    return respostaWhatsapp({ ok: false, erro: error.message, codigo: error.code }, error.httpStatus);
  }
  if (isClienteServiceError(error) || error instanceof PacoteAdminError) return apiErrorResponse(error);
  // Erro inesperado: a resposta continua genérica, e a falha vai ao log sanitizada.
  registrarFalhaDeServico('[Kidmais WhatsApp API]', error, 500);
  return respostaWhatsapp({ ok: false, erro: mensagemPadrao }, 500);
}
