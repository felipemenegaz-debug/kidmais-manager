import type { NextRequest } from 'next/server';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { responderConvitePeloApp } from '@/lib/equipe-app/convite';
import { desligada, json, lerCorpo, limitarPublico, limitarRespostaDoApp, respostaDeErro, tokenDoApp, verificarOrigem } from '@/lib/equipe-app/http';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * A pessoa logada no app vê, aceita ou recusa um convite feito ao cadastro dela (B1b). Empresa e cadastro vêm da sessão.
 * Limites (teste de staging de 28/12/2026): toda chamada passa pela admissão LEITURA por origem antes de o corpo ser lido, como as
 * outras rotas do app, e o "ver" fica só nela. Aceitar, recusar e sair contam no limite próprio das respostas (por sessão e por
 * origem), fora do IDENTIDADE, que segue só para o que consulta identidade (cadastro, entrada, CPF): a equipe num Wi-Fi só não o esgota.
 */
export const POST = rota("/equipe-app/api/convite", async function POST(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    verificarOrigem(request);
    const admissao = await limitarPublico(request, 'LEITURA');
    if (admissao) return admissao;
    const corpo = await lerCorpo(request);
    const limite = (corpo as { acao?: unknown } | null)?.acao === 'ver' ? null : limitarRespostaDoApp(request);
    if (limite) return limite;
    return json({ ok: true, data: await responderConvitePeloApp(corpo, tokenDoApp(request)) });
  } catch (error) { return respostaDeErro(error); }
});
