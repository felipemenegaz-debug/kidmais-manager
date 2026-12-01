import { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { comTermo, lerConsulta } from '@/lib/http/consulta';
import { situacaoPrivacidade } from '@/lib/whatsapp/atendimento/privacidade';
import { erroPrivacidade, respostaPrivacidade } from '@/lib/whatsapp/atendimento/privacidade-http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const consulta = z.object({ contato: z.string() }).strict();

/**
 * M4: busca exata da conversa do titular, além das 200 mais recentes. POST só de leitura: o número vai no corpo
 * (lib/http/consultas-post.ts). Vazio não vira "recentes": isso continua só no GET sem a chave. Sem senha recente.
 */
export async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const { contato } = await lerConsulta(request, consulta);
    return respostaPrivacidade({ ok: true, data: await comTermo('privacidade', () => situacaoPrivacidade(sessao, { contato })) });
  } catch (e) { return erroPrivacidade(e); }
}
