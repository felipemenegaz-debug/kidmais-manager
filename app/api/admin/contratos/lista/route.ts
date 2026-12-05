import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { FILTROS, decodificarCursor, interpretarBusca, listarContratosPaginados, type Filtro } from '@/lib/contratos/services/lista-contratos';
import { listarContratosImportados } from '@/lib/contratos/importados';
import { listarContratacoesParaGerar } from '@/lib/fechamentos/contratacoes';
import { podeCancelarFechamentoNaEmpresa } from '@/lib/oportunidades/cancelar-fechamento';
import { hojeBrasilia } from '@/lib/financeiro/calculos';
import { apiErrorResponse } from '@/lib/http/api-response';
import { withTenantTransaction } from '@/lib/saas/provar-tenant';

const semCache = { 'Cache-Control': 'no-store' } as const;

/**
 * Lista de contratos da tela: página do Core por cursor e contagens dos filtros, com projeções de importados em
 * conferência e fechamentos para gerar contrato na primeira página. Tudo na transação da empresa comprovada; a busca e o
 * cursor são validados antes. A lista antiga do painel (`/api/admin/contratos/painel` sem contratoId) não muda.
 */
export async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const q = request.nextUrl.searchParams;
    const filtro = z.enum(FILTROS).catch('proximas').parse(q.get('filtro') ?? 'proximas') as Filtro;
    let busca, cursor;
    try { busca = interpretarBusca(q.get('busca')); cursor = decodificarCursor(q.get('cursor'), filtro); }
    catch { return NextResponse.json({ ok: false, erro: 'Busca ou página inválida.', codigo: 'DADOS_INVALIDOS' }, { status: 400, headers: semCache }); }
    const hoje = hojeBrasilia();
    const data = await withTenantTransaction(sessao, q.get('empresaId'), async (tx, tenant) => {
      const pagina = await listarContratosPaginados(tx, tenant.empresaComprovada, { filtro, busca, cursor, hoje });
      const textoBusca = busca.texto?.replace(/\\(.)/g, '$1');
      const importados = cursor ? [] : (await listarContratosImportados(tx, tenant.empresaComprovada, hoje))
        .filter((i) => !textoBusca || (i.nome ?? '').toLowerCase().includes(textoBusca))
        .filter((i) => !busca.data || i.data_evento === busca.data);
      const paraGerar = cursor ? [] : (await listarContratacoesParaGerar(tx, tenant.empresaComprovada))
        .filter((i) => !textoBusca || i.cliente.toLowerCase().includes(textoBusca))
        .filter((i) => !busca.data || i.data === busca.data)
        // clienteId, status e contratoId: a tela mostra "Cancelar fechamento" só no item AGUARDANDO_CONTRATO, com cliente e
        // sem contrato, e só com podeCancelarFechamento (condição por empresa da revisão, uma leitura por resposta).
        .map(({ id, clienteId, cliente, data, inicio, fim, pacote, convidados, situacao, status, contratoId, acao, revisarProposta }) => ({
          id, clienteId, cliente, data, inicio, fim, pacote, convidados, situacao, status, contratoId, acao: { href: acao.href },
          // Etapa 5: pedido negociado sem contrato também oferece "Revisar proposta"; r2: a chave só existe com o link (TABELA
          // e a chave desligada mantêm o formato anterior).
          ...(revisarProposta ? { revisarProposta } : {}),
        }));
      const candidato = paraGerar.some((i) => i.status === 'AGUARDANDO_CONTRATO' && i.contratoId === null && i.clienteId);
      const podeCancelarFechamento = candidato && await podeCancelarFechamentoNaEmpresa(tx, tenant);
      return { ...pagina, importados, paraGerar, podeCancelarFechamento };
    });
    return NextResponse.json({ ok: true, data }, { headers: semCache });
  } catch (e) {
    return apiErrorResponse(e);
  }
}
