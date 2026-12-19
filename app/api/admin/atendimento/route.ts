import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantLeitura } from '@/lib/autenticacao/leitura-do-tenant';
import { exigirApiAdminCrmDisponivel, tokenAdmin } from '@/lib/http/admin-crm-api';
import { isClienteServiceError } from '@/lib/clientes/services/errors';
import { PacoteAdminError } from '@/lib/comercial/pacotes-admin';
import { acessoAtendimentoLeitura, type AcessoAtendimento, listarAtendimento, controlarAtendimento, salvarConfiguracao } from '@/lib/whatsapp/atendimento/service';
import { registrarFalhaDeServico } from '@/lib/http/erros-do-servidor';
import { respostaDeErroAtendimento } from '@/lib/whatsapp/atendimento/erros';
import { estadoIaAtendimento, portaTesteWallE } from '@/app/api/admin/inteligencia/whatsapp/modelo';
import { estadoWallE } from '@/lib/whatsapp/atendimento/walle/resumo';
import { sugerirResposta } from '@/lib/whatsapp/atendimento/walle/sugestao';
import { LIMITE_TEXTO_TESTE, testarWallE } from '@/lib/whatsapp/atendimento/walle/teste';
import { rota } from "@/lib/log/rota";
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// prontaMidiaId + prontaVersao: foto/vídeo de uma mensagem pronta na versão vista na prévia (só "enviar"; os dois
// juntos). Não há campo de URL: a mídia vem do banco, e o envio é recusado se a pronta mudou depois da prévia.
const controle = z.object({ acao: z.enum(['assumir','retomar','encerrar','enviar']), conversaId: z.uuid(), versao: z.number().int().nonnegative(), texto: z.string().trim().min(1).max(4000).optional(), prontaMidiaId: z.uuid().optional(), prontaVersao: z.number().int().nonnegative().optional() }).strict()
  .refine(p => !p.prontaMidiaId || p.acao === 'enviar', 'Mídia só no envio.')
  .refine(p => (p.prontaMidiaId === undefined) === (p.prontaVersao === undefined), 'A mídia vai com a versão revisada na prévia.');
const resposta = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
function erro(error: unknown) {
  if (isClienteServiceError(error) || error instanceof PacoteAdminError) {
    registrarFalhaDeServico('[Kidmais Atendimento API]', error, error.httpStatus);
    return resposta({ok:false,erro:error.message,codigo:error.code},error.httpStatus);
  }
  const r = respostaDeErroAtendimento(error);
  return resposta(r.corpo, r.status);
}
export const GET = rota("/api/admin/atendimento", async function GET(request: NextRequest) {
  try { const sessao = await exigirApiAdminCrmDisponivel(request); const id = request.nextUrl.searchParams.get('conversaId'); if (id && !z.uuid().safeParse(id).success) return resposta({ ok: false, erro: 'Conversa inválida.' }, 400);
    // Só leitura, sem travar a empresa: UMA transação relê a sessão com este token, prova a empresa e lê a lista e o Wall-e.
    const abrir = acessoAtendimentoLeitura((s, empresa, work, recusar) => withTenantLeitura(s, tokenAdmin(request), empresa, work, recusar));
    const tela = await abrir(sessao, async (tx, empresa, papel) => {
      const aqui: AcessoAtendimento = (_sessao, work) => work(tx, empresa, papel);
      return { ...await listarAtendimento(sessao, id ?? undefined, aqui), wallE: await estadoWallE(sessao, id, aqui) };
    });
    return resposta({ ok: true, data: { ...tela, ia: estadoIaAtendimento() } }); } catch (e) { return erro(e); }
});
export const POST = rota("/api/admin/atendimento", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request); const json: unknown = await request.json();
    const config = z.object({ acao: z.literal('configurar'), configuracao: z.unknown() }).strict().safeParse(json);
    if (config.success) { await salvarConfiguracao(sessao, config.data.configuracao); return resposta({ ok: true }); }
    // Sugestão do Wall-e para o atendente: só leitura, nada é gravado nem enviado.
    const sugerir = z.object({ acao: z.literal('sugerir'), conversaId: z.uuid() }).strict().safeParse(json);
    if (sugerir.success) return resposta({ ok: true, data: await sugerirResposta(sessao, sugerir.data.conversaId) });
    // Fatia 10a: o dono testa o Wall-e como se fosse o cliente. Mesma porta da fila em modo sem efeito: nada é enviado
    // nem gravado (só o registro contábil do modelo, quando usado).
    const testar = z.object({ acao: z.literal('testar'), texto: z.string().trim().min(1).max(LIMITE_TEXTO_TESTE) }).strict().safeParse(json);
    if (testar.success) return resposta({ ok: true, data: await testarWallE(sessao, testar.data.texto, portaTesteWallE()) });
    const pedido = controle.safeParse(json); if (!pedido.success) return resposta({ ok: false, erro: 'Confira os campos.' }, 400);
    if ((pedido.data.acao === 'enviar' || pedido.data.acao === 'retomar') && !estadoIaAtendimento().ia) throw new Error('ATENDIMENTO_IA_DESLIGADA');
    // Encerrar devolve quantas respostas pendentes foram canceladas na mesma transação (a tela informa).
    return resposta({ ok: true, data: await controlarAtendimento(sessao, pedido.data) });
  } catch (e) { return erro(e); }
});
