import type { NextRequest } from 'next/server';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { entrarNoApp } from '@/lib/equipe-app/conta';
import { desligada, json, lerCorpo, limitarPublico, respostaDeErro, tokenDoApp, verificarOrigem } from '@/lib/equipe-app/http';
import { cookieDaSessaoApp } from '@/lib/equipe-app/segredo';
import { rota } from '@/lib/log/rota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Entrada no aplicativo do freelancer pelo link pessoal (M02-F5a). Só POST: o segredo vem no corpo, nunca na URL nem em log.
 * "ver" não grava nada; "entrar" e "cadastrar" gastam uma ativação e contam no limite estrito (contra enumeração de CPF).
 */
export const POST = rota("/equipe-app/api/entrada", async function POST(request: NextRequest) {
  if (!appLigado()) return desligada();
  try {
    verificarOrigem(request);
    // Toda chamada conta antes de o corpo ser lido; a que não é "ver" conta de novo no limite estrito.
    const admissao = await limitarPublico(request, 'LEITURA');
    if (admissao) return admissao;
    const corpo = await lerCorpo(request);
    const limite = (corpo as { acao?: unknown } | null)?.acao === 'ver' ? null : await limitarPublico(request, 'IDENTIDADE');
    if (limite) return limite;
    const { resposta, sessao } = await entrarNoApp(corpo, tokenDoApp(request));
    const res = json({ ok: true, data: resposta });
    if (sessao) res.cookies.set(cookieDaSessaoApp(sessao.token, sessao.expiraEm));
    return res;
  } catch (error) { return respostaDeErro(error); }
});
