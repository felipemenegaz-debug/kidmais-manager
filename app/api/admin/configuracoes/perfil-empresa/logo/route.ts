import { NextRequest, NextResponse } from 'next/server';
import { withTenantLeitura } from '@/lib/autenticacao/leitura-do-tenant';
import { exigirApiAdminCrmDisponivel, tokenAdmin } from '@/lib/http/admin-crm-api';
import { registrarFalhaDeServico } from '@/lib/http/erros-do-servidor';
import { withTenantTransaction } from '@/lib/saas/provar-tenant';
import { perfilDoTenant } from '@/lib/perfil/tenant';
import { PacoteAdminError } from '@/lib/comercial/pacotes-admin';
import { ClienteServiceError, isClienteServiceError } from '@/lib/clientes/services/errors';
import { consultarLogoPerfil } from '@/lib/perfil/cadastro-service';
import { prepararLogo } from '@/lib/perfil/logo';
import { LOGO_MAX_UPLOAD, LOGO_MAX_UPLOAD_MB, LOGO_TIPOS } from '@/lib/perfil/logo-limites';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
function fail(error: unknown) {
    if (isClienteServiceError(error) || error instanceof PacoteAdminError) {
        registrarFalhaDeServico('[Kidmais Perfil API]', error, error.httpStatus);
        return json({ ok:false, erro:error.message, codigo:error.code },error.httpStatus);
    }
    registrarFalhaDeServico('[Kidmais Perfil API]', error, 500);
    return json({ ok:false, erro:'Não foi possível preparar a logo.' },500);
}

export const GET = rota("/api/admin/configuracoes/perfil-empresa/logo", async function GET(request: NextRequest) {
    try {
        const sessao = await exigirApiAdminCrmDisponivel(request);
        const logoDataUrl = await withTenantLeitura(sessao, tokenAdmin(request), null, async (tx, tenant) => consultarLogoPerfil(tx, sessao.usuario_id, false, await perfilDoTenant(tx, tenant.empresaComprovada)));
        return json({ ok:true, data:{logoDataUrl} });
    } catch(error) { return fail(error); }
});

export const POST = rota("/api/admin/configuracoes/perfil-empresa/logo", async function POST(request: NextRequest) {
    try {
        const sessao = await exigirApiAdminCrmDisponivel(request);
        await withTenantTransaction(sessao, null, async (tx, tenant) => consultarLogoPerfil(tx, sessao.usuario_id, true, await perfilDoTenant(tx, tenant.empresaComprovada)));
        // Limite inclusive para envio sem Content-Length, antes de analisar multipart.
        const reader = request.body?.getReader();
        if (!reader) throw new ClienteServiceError('PERFIL_LOGO_INVALIDA','Selecione uma imagem.',400);
        const partes: Uint8Array[] = []; let tamanho = 0;
        try {
            while(true) {
                const parte = await reader.read(); if(parte.done) break;
                tamanho += parte.value.length;
                if(tamanho > LOGO_MAX_UPLOAD + 65536) throw new ClienteServiceError('PERFIL_LOGO_INVALIDA',`A logo deve ter até ${LOGO_MAX_UPLOAD_MB} MB.`,413);
                partes.push(parte.value);
            }
        } finally { await reader.cancel(); }
        let form: FormData;
        try { form = await new Request(request.url,{method:'POST',headers:request.headers,body:new Uint8Array(Buffer.concat(partes))}).formData(); }
        catch { throw new ClienteServiceError('PERFIL_LOGO_INVALIDA','Envie uma imagem PNG, JPEG ou WebP.',400); }
        const arquivo = form.get('arquivo');
        if (!(arquivo instanceof File) || form.getAll('arquivo').length !== 1 || !LOGO_TIPOS.includes(arquivo.type))
            throw new ClienteServiceError('PERFIL_LOGO_INVALIDA','Envie uma imagem PNG, JPEG ou WebP.',400);
        const logoDataUrl = await prepararLogo(Buffer.from(await arquivo.arrayBuffer()));
        // Apenas prepara os pixels. Persistência ocorre em Salvar rascunho / Revisar e aplicar.
        return json({ok:true,data:{logoDataUrl}});
    } catch(error) { return fail(error); }
});
