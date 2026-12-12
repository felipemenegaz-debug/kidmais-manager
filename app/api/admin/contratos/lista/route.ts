import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { exigirApiAdminCrmDisponivel } from '@/lib/http/admin-crm-api';
import { FILTROS, decodificarCursor, interpretarBusca, listarContratosPaginados, type Filtro } from '@/lib/contratos/services/lista-contratos';
import { semAcento } from '@/lib/contratos/situacao-contrato';
import { listarContratosImportados } from '@/lib/contratos/importados';
import { listarContratacoesParaGerar } from '@/lib/fechamentos/contratacoes';
import { podeCancelarFechamentoNaEmpresa } from '@/lib/oportunidades/cancelar-fechamento';
import { hojeBrasilia } from '@/lib/financeiro/calculos';
import { apiErrorResponse } from '@/lib/http/api-response';
import { withTenantTransaction } from '@/lib/saas/provar-tenant';
import { reservasDaLista } from '@/lib/contratos/reservas/leitura-tela';
import { rota } from "@/lib/log/rota";

const semCache = { 'Cache-Control': 'no-store' } as const;

/**
 * Lista de contratos da tela: página do Core por cursor e contagens dos filtros, com projeções de importados em
 * conferência e fechamentos para gerar contrato na primeira página. Tudo na transação da empresa comprovada; a busca e o
 * cursor são validados antes. A lista antiga do painel (`/api/admin/contratos/painel` sem contratoId) não muda.
 *
 * F5: a busca ignora acento nas três fontes (D-F5-3) e `clienteId` (D-F5-2, link da ficha da cliente) prende a página, as
 * contagens e "Para gerar" à cliente, presa à empresa; importados não têm cliente vinculado e ficam fora desse filtro.
 */
export const GET = rota("/api/admin/contratos/lista", async function GET(request: NextRequest) {
  try {
    const sessao = await exigirApiAdminCrmDisponivel(request);
    const q = request.nextUrl.searchParams;
    const filtro = z.enum(FILTROS).catch('proximas').parse(q.get('filtro') ?? 'proximas') as Filtro;
    let busca, cursor, clienteId: string | null;
    try {
      busca = interpretarBusca(q.get('busca')); cursor = decodificarCursor(q.get('cursor'), filtro);
      const bruto = q.get('clienteId');
      clienteId = bruto === null ? null : z.string().uuid().parse(bruto).toLowerCase();
    }
    catch { return NextResponse.json({ ok: false, erro: 'Busca ou página inválida.', codigo: 'DADOS_INVALIDOS' }, { status: 400, headers: semCache }); }
    const hoje = hojeBrasilia();
    const data = await withTenantTransaction(sessao, q.get('empresaId'), async (tx, tenant) => {
      // Nome da cliente do filtro, só da empresa comprovada: cliente de outra empresa vem nula e a lista sai vazia.
      const cliente = clienteId ? (await tx.query<{ nome: string | null }>(
        'SELECT nome_completo AS nome FROM clientes WHERE id = $1::uuid AND empresa_id = $2::uuid', [clienteId, tenant.empresaComprovada])).rows[0] ?? null : null;
      const pagina = await listarContratosPaginados(tx, tenant.empresaComprovada, { filtro, busca, cursor, hoje, clienteId });
      // `busca.texto` já vem sem acento; tira só o escape dos curingas do LIKE.
      const textoBusca = busca.texto?.replace(/\\(.)/g, '$1');
      const importados = cursor || clienteId ? [] : (await listarContratosImportados(tx, tenant.empresaComprovada, hoje))
        .filter((i) => !textoBusca || semAcento(i.nome ?? '').includes(textoBusca))
        .filter((i) => !busca.data || i.data_evento === busca.data);
      const paraGerar = cursor ? [] : (await listarContratacoesParaGerar(tx, tenant.empresaComprovada, clienteId ?? undefined))
        .filter((i) => !textoBusca || semAcento(i.cliente).includes(textoBusca))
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
      // F4b (21.5): prazo da reserva aberta de cada contrato da página (só leitura; ausente quando não há reserva).
      const reservas = await reservasDaLista(tx, tenant.empresaComprovada, pagina.itens.map((i) => i.id));
      const itens = pagina.itens.map((i) => { const r = reservas.get(i.id); return r ? { ...i, reserva: r } : i; });
      return { ...pagina, itens, importados, paraGerar, podeCancelarFechamento, ...(clienteId ? { cliente: { id: clienteId, nome: cliente?.nome ?? null } } : {}) };
    });
    return NextResponse.json({ ok: true, data }, { headers: semCache });
  } catch (e) {
    return apiErrorResponse(e);
  }
});
