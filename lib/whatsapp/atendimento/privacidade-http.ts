import { NextResponse } from 'next/server';
import { isClienteServiceError } from '../../clientes/services/errors.ts';
import { respostaDeErroAtendimento } from './erros.ts';

export const respostaPrivacidade = (corpo: unknown, status = 200) => NextResponse.json(corpo, { status, headers: { 'Cache-Control': 'no-store' } });

export function erroPrivacidade(e: unknown) {
  if (isClienteServiceError(e)) return respostaPrivacidade({ ok: false, erro: e.message, codigo: e.code }, e.httpStatus);
  // Sem vínculo comprovado com a empresa ativa: acesso negado (nunca 503).
  if ((e as { code?: unknown })?.code === 'TENANT_NAO_COMPROVADO') return respostaPrivacidade({ ok: false, erro: 'Seu acesso não inclui esta empresa.', codigo: 'ATENDIMENTO_SEM_ACESSO' }, 403);
  const r = respostaDeErroAtendimento(e);
  return respostaPrivacidade(r.corpo, r.status);
}
