import { NextRequest } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { comTermo, lerConsulta } from '@/lib/http/consulta';
import { ambienteFesta } from '@/lib/festas/service';
import { listarFestasParaConvite } from '@/lib/convites/biblioteca';
import { habilitado } from '@/lib/convites/service';
import { responder } from '@/lib/convites/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const consulta = z.object({ busca: z.string().optional() }).strict();

/** Festas para vincular ao convite. POST só de leitura: o nome da criança vai no corpo (lib/http/consultas-post.ts). */
export function POST(r: NextRequest) { return responder(async () => {
  habilitado(); await ambienteFesta();
  const sessao = await exigirApiAdminCrmDisponivel(r);
  const { busca } = await lerConsulta(r, consulta);
  return comTermo('festas', () => listarFestasParaConvite(sessao, busca ?? ''));
}); }
