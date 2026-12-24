import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { NextResponse, type NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { tokenAdmin } from '../http/admin-crm-api';
import { registrarFalhaDeServico } from '../http/erros-do-servidor';
import { registrar } from '../log/registro';
import { EquipeAvisos, FestaError, type Contexto } from './service';

/** Respostas das rotas da equipe: no-store; erro conhecido com mensagem humana; nunca erro genérico para regra de negócio. */
export function json(data: unknown, status = 200) { return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } }); }

/**
 * Chave desligada (C9): como rota inexistente. O proxy.ts já reescreve os caminhos da equipe para a 404 global
 * (lib/equipe/caminho-desligado.ts); aqui fica a defesa para chamada direta: notFound() do Next, 404 sem corpo e sem
 * código que revele a função.
 */
export function desligada(): never { notFound(); }

/** `?empresaId=` só escolhe entre memberships ATIVA do próprio usuário (provarTenant no serviço). */
export function contexto(request: NextRequest): Contexto {
  return { token: tokenAdmin(request), requestId: randomUUID(), userAgent: request.headers.get('user-agent')?.slice(0, 1000) ?? null,
    empresaSolicitada: request.nextUrl.searchParams.get('empresaId') };
}

export function respostaDeErro(error: unknown) {
  if (error instanceof ZodError || error instanceof SyntaxError) return json({ ok: false, erro: 'Dados inválidos. Confira os campos.' }, 400);
  if (error instanceof EquipeAvisos) return json({ ok: false, erro: error.message, codigo: 'AVISOS', avisos: error.avisos }, 409);
  if (error instanceof FestaError) { registrarFalhaDeServico('[Kidmais Equipe API]', error, error.status); return json({ ok: false, erro: error.message }, error.status); }
  const e = error as { httpStatus?: number; message?: string; code?: string };
  if (e.httpStatus) { registrarFalhaDeServico('[Kidmais Equipe API]', error, e.httpStatus); return json({ ok: false, erro: e.message, ...(e.code ? { codigo: e.code } : {}) }, e.httpStatus); }
  if (['23505', '40001', '40P01'].includes(e.code ?? '')) return json({ ok: false, erro: 'Outra operação alterou este registro. Atualize e tente novamente.' }, 409);
  if (['23514', '23503', '23P01'].includes(e.code ?? '')) return json({ ok: false, erro: 'Operação recusada pelas proteções de integridade.' }, 409);
  registrar("[Festa]", "erro não tratado", { erro: error }, "erro");
  return json({ ok: false, erro: 'Não foi possível concluir a operação.' }, 500);
}
