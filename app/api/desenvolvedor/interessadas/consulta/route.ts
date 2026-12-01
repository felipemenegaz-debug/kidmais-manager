import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { comTermo, lerConsulta } from '@/lib/http/consulta';
import { rotaDesenvolvedor } from '@/lib/desenvolvedor/http';
import { listarInteressadas } from '@/lib/desenvolvedor/interessadas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Sem termo, a tela usa o GET: aqui o termo é obrigatório. Limites de busca e página ficam no serviço.
const consulta = z.object({
    busca: z.string().refine((v) => v.trim().length > 0),
    status: z.string().optional(),
    pagina: z.number().optional(),
}).strict();

/** Busca de interessadas. POST só de leitura: o termo vai no corpo, fora da URL. Dentro do trabalho, porque `falhar` converte antes de um catch externo. */
export async function POST(request: NextRequest) {
    return rotaDesenvolvedor(request, async (sessao) => {
        const pedido = await lerConsulta(request, consulta);
        return comTermo('interessadas', () => listarInteressadas(sessao, pedido));
    });
}
