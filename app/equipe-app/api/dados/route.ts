import type { NextRequest } from 'next/server';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { atualizarDadosDoApp } from '@/lib/equipe-app/conta';
import { desligada, json, lerCorpo, limitarPublico, respostaDeErro, tokenDoApp, verificarOrigem } from '@/lib/equipe-app/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A pessoa corrige o próprio nome, e-mail e telefone. CPF e nascimento não mudam por aqui. */
export const POST = rota("/equipe-app/api/dados", async function POST(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    verificarOrigem(request);
    const limite = await limitarPublico(request, 'LEITURA');
    if (limite) return limite;
    return json({ ok: true, data: await atualizarDadosDoApp(await lerCorpo(request), tokenDoApp(request)) });
  } catch (error) { return respostaDeErro(error); }
});
