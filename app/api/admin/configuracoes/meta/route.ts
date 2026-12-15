import type { NextRequest } from 'next/server';
import { apiErrorResponse, jsonNoStore } from '@/lib/http/api-response';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { withTenantTransaction } from '@/lib/saas/provar-tenant';
import { PacoteAdminError } from '@/lib/comercial/pacotes-admin';
import { lerConfiguracaoMeta, prepararConfiguracaoMeta, salvarConfiguracaoMeta } from '@/lib/marketing/meta/configuracao';
import { painelMeta } from '@/lib/marketing/meta/fila';
import { conferirConjuntoDeDados, dependenciasGraph } from '@/lib/marketing/meta/graph';
import { rota } from "@/lib/log/rota";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Configurações → Meta: leitura (sem o token) com o painel de status; gravação com senha e versão. Só a Gestão. */
export const GET = rota("/api/admin/configuracoes/meta", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const data = await withTenantTransaction(sessao, null, async (tx, tenant) => {
      const config = await lerConfiguracaoMeta(tx, tenant);
      const painel = config.instalada ? await painelMeta(tx, tenant.empresaComprovada) : null;
      return { ...config, empresaId: tenant.empresaComprovada, painel };
    });
    return jsonNoStore({ ok: true, data });
  } catch (erro) { return apiErrorResponse(erro); }
});

export const POST = rota("/api/admin/configuracoes/meta", async function POST(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const entrada: unknown = await request.json();
    const { gravacao, conferencia } = await withTenantTransaction(sessao, null, (tx, tenant) =>
      prepararConfiguracaoMeta(tx, tenant, sessao, entrada));
    const resultado = conferencia && await conferirConjuntoDeDados(dependenciasGraph(), conferencia.pixelId, conferencia.token);
    let recusa: PacoteAdminError | undefined;
    if (resultado?.ok === false && resultado.definitivo) {
      recusa = /^PIXEL_|:META_(?:100|803)$/.test(resultado.erro)
        ? new PacoteAdminError('META_PIXEL_INVALIDO', 'Esse ID não é de um conjunto de dados que este token consiga acessar. Confira o ID em Gerenciador de Eventos → Conjuntos de dados (não use o ID do portfólio).', 422)
        : new PacoteAdminError('META_TOKEN_RECUSADO', 'A Meta recusou o token. Gere outro no Gerenciador de Eventos.', 422);
    }
    const data = await withTenantTransaction(sessao, null, async (tx, tenant) => {
      const config = await salvarConfiguracaoMeta(tx, tenant, gravacao, process.env, recusa);
      return { ...config, empresaId: tenant.empresaComprovada, painel: await painelMeta(tx, tenant.empresaComprovada) };
    });
    const retorno = resultado === null ? {} : resultado.ok
      ? { conjuntoDeDados: { nome: resultado.nome } }
      : { aviso: 'Não foi possível conferir com a Meta agora; a configuração foi salva.' };
    return jsonNoStore({ ok: true, data: { ...data, ...retorno } });
  } catch (erro) { return apiErrorResponse(erro); }
});
