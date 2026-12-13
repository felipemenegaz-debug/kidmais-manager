import { secretMatches } from '@/lib/integracoes/gupshup/webhook';
import { processarFilaAtendimento } from '@/app/api/admin/inteligencia/whatsapp/modelo';
import { criarEnviarEmail, origemPublica, situacaoEmail } from '@/lib/acessos/email';
import { registrar } from "@/lib/log/registro";
import { rota } from "@/lib/log/rota";
export const runtime = 'nodejs';
export const POST = rota("/api/integracoes/gupshup/atendimento/processar", async function POST(request: Request) {
  const segredo = process.env.WHATSAPP_ATENDIMENTO_WORKER_SECRET;
  if (!segredo || !/^[\x21-\x7e]{32,256}$/.test(segredo) || !secretMatches(request.headers.get('x-kidmais-worker-secret'), segredo)) return new Response(null, { status: 401 });
  const https = process.env.RENDER === 'true' ? request.headers.get('x-forwarded-proto') === 'https' : new URL(request.url).protocol === 'https:';
  if (!https) return new Response(null, { status: 403 });
  // Fatia 8: aviso por e-mail à equipe na passagem, pelo mesmo provedor dos convites e do resumo de oportunidades.
  // Provedor não configurado (desativado) = sem aviso; nada é tentado.
  try {
    const avisoEquipe = situacaoEmail().configurado ? { enviar: criarEnviarEmail(), origem: () => origemPublica() } : undefined;
    return Response.json(await processarFilaAtendimento(avisoEquipe), { headers: { 'Cache-Control': 'no-store' } }); }
  catch (erro) {
    // Só um código fixo vai ao log (nunca a mensagem do erro, que pode trazer dados): ATENDIMENTO_*, SQLSTATE ou o nome.
    // O nome (ex.: TypeError) não cabe no formato de `codigo` e sai como [omitido]; ele segue em `erro` (erroParaLog).
    const e = erro as { message?: unknown; code?: unknown; name?: unknown } | null;
    const codigo = typeof e?.message === 'string' && /^ATENDIMENTO_[A-Z_]+$/.test(e.message) ? e.message : typeof e?.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code) ? `SQLSTATE_${e.code}` : typeof e?.name === 'string' && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'DESCONHECIDO';
    registrar("[Atendimento WhatsApp]", "processador falhou", { codigo, erro }, "erro");
    return new Response(null, { status: 503 });
  }
});
