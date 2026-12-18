/**
 * As duas resoluções da lista pix_a_conferir (166, desenho reduzido). confirmarRecebimentoPix é o ÚNICO lugar que grava
 * dinheiro a partir do Pix do provedor, e só pelo clique de uma pessoa da empresa (tenant comprovado; o ator é ela) — G1.
 *
 * confirmarRecebimentoPix (linha PRONTO → CONFIRMADO): relê a linha, refaz a observação INTEIRA fora da transação e exige o
 * MESMO crédito da sugestão (id, valor, tarifa e data). Na transação de gravação trava na ordem única (pagamento → conta do
 * provedor, exclusiva → cobrança → linha) e confere de novo (G3): linha aberta, PRONTO, na mesma revisão; contador de
 * avisos da sugestão igual ao da cobrança; cobrança ATIVA, sem recebimento, sem aviso novo desde a leitura e sem aviso
 * PENDENTE da conta; nenhuma outra linha aberta na parcela; a parcela no mesmo pagamento, em aberto, com o vencimento e o
 * saldo exatos; nenhum recebimento com a mesma referência do provedor (G2). Passou: grava o recebimento pelo caminho da
 * baixa manual (com a pessoa como ator, provedor e referência sempre preenchidos), a cobrança vira PAGA e a linha
 * RESOLVIDO/CONFIRMADO, tudo na mesma transação. Qualquer diferença: nada é gravado e a linha desce a CONFERIR. Repetido
 * na mesma linha: devolve o mesmo recebimento.
 *
 * jaConferi (linha CONFERIR → VISTO): a equipe conferiu no provedor. Resolve a linha e aposenta do nosso lado a cobrança
 * DESSA linha se ainda estava em leitura (CRIANDO, INCERTA, ATIVA), no mesmo commit. Nunca grava dinheiro.
 *
 * Quem pode: quem já registra recebimento manual (a mesma prova de tenant da rota de contas a receber, sem papel extra).
 */
import type { DbExecutor } from '../../../db/contracts';
import { auditarRecebimento } from '../../../financeiro/servico.ts';
import { executarNoTenant, type SessaoParaTenant, type TenantComprovado } from '../../../saas/provar-tenant.ts';
import { registrarRecebimentoPagamento, travarPagamentoParaPix } from '../../services/pagamento.service';
import { centavosParaDinheiro } from '../../services/financeiro-core';
import type { ProvedorPix } from '../provedor/contrato.ts';
import { conexaoPorId, credencialDaConta, provedorDaConexao } from './conexao.ts';
import { avisoPendente, descerSeContradiz, guardarIds, idsConhecidos, lerCobranca, observada, observar, referenciaProvedor, registrarLinha,
  type LinhaCobrancaPix } from './conciliacao.ts';
import { decidir, evidenciasDe, idsDaCobranca, type Observacao } from './decisao.ts';
import { cadeiaDaParcela, tituloElegivel } from './elegibilidade.ts';
import { escopoPix, hojeBrasilia, pixProvedorInstalado, travarContaPix, type ContaPix, type DepsPix } from './banco.ts';

export type PedidoLinha = { linhaId: string; revisao: number };
export type ContextoClique = { token: string; requestId?: string | null; ip?: string | null; userAgent?: string | null };

/** Recusas sem gravação de dinheiro. As de "diferença" também descem a linha a CONFERIR. */
export type MotivoRecusa =
  | 'INDISPONIVEL' | 'NAO_ENCONTRADA' | 'JA_RESOLVIDA' | 'REVISAO_MUDOU' | 'NAO_PRONTO' | 'NAO_CONFERIR' | 'OBSERVACAO_DIFERENTE'
  | 'COBRANCA_MUDOU' | 'AVISO_NOVO' | 'AVISO_PENDENTE' | 'OUTRA_LINHA_ABERTA' | 'PARCELA_MUDOU' | 'SALDO_MUDOU' | 'CREDITO_JA_REGISTRADO';
export type ResultadoResolucao = { ok: true; recebimentoId: string | null; reutilizado: boolean } | { ok: false; motivo: MotivoRecusa };

type Linha = {
  id: string; cobranca_id: string; parcela_id: string; tipo: string; estado: string; resolucao: string | null; recebimento_id: string | null;
  revisao: number; sugestao_pagamento_id: string | null; sugestao_valor_centavos: string | null; sugestao_taxa_centavos: string | null;
  sugestao_pago_em: string | null; sugestao_avisos: string | null;
};

async function lerLinha(tx: DbExecutor, empresaId: string, linhaId: string, travar = false) {
  await escopoPix(tx, empresaId);
  return (await tx.query<Linha>(
    `SELECT id::text, cobranca_id::text, parcela_id::text, tipo, estado, resolucao, recebimento_id::text, revisao, sugestao_pagamento_id,
            sugestao_valor_centavos::text, sugestao_taxa_centavos::text, sugestao_pago_em::text, sugestao_avisos::text
       FROM pix_a_conferir WHERE id = $1::uuid AND empresa_id = $2::uuid${travar ? ' FOR UPDATE' : ''}`, [linhaId, empresaId])).rows[0] ?? null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pedidoValido = (p: PedidoLinha) => uuid.test(p.linhaId) && Number.isSafeInteger(p.revisao) && p.revisao >= 1;

/** Linha já resolvida: repetição da MESMA resolução devolve o mesmo recebimento; outra resolução, recusa. */
function jaResolvida(l: Linha, resolucao: 'CONFIRMADO' | 'VISTO'): ResultadoResolucao {
  if (l.resolucao === resolucao) return { ok: true, recebimentoId: l.recebimento_id, reutilizado: true };
  return { ok: false, motivo: 'JA_RESOLVIDA' };
}

/**
 * Trava na ordem única e relê: pagamento → (conta do provedor, exclusiva, só no clique) → cobrança → linha. A cobrança é
 * achada pela linha lida sem trava; a releitura travada confere que a linha segue na mesma cobrança.
 */
async function travarLinha(tx: DbExecutor, tenant: TenantComprovado, linhaId: string, conta: boolean) {
  const empresa = tenant.empresaComprovada;
  const solta = await lerLinha(tx, empresa, linhaId);
  if (!solta) return null;
  const c0 = await lerCobranca(tx, empresa, solta.cobranca_id);
  if (!c0) return null;
  await travarPagamentoParaPix(tx, empresa, c0.pagamento_id);
  if (conta) {
    const dona = (await tx.query<ContaPix>(
      `SELECT empresa_id::text, provedor, ambiente, conta_id FROM empresa_pix_provedor WHERE id = $1::uuid AND empresa_id = $2::uuid`,
      [c0.conexao_id, empresa])).rows[0];
    if (!dona) return null;
    await travarContaPix(tx, dona, true);
  }
  const c = await lerCobranca(tx, empresa, solta.cobranca_id, true);
  const l = await lerLinha(tx, empresa, linhaId, true);
  return c && l ? { c, l } : null;
}

/**
 * Desce a linha aberta a CONFERIR com o motivo e a evidência concreta da observação do clique (cobrança já travada).
 * Resolvida não é tocada.
 */
async function descer(tx: DbExecutor, c: LinhaCobrancaPix, motivo: MotivoRecusa, log?: DepsPix['log'], vistas: readonly string[] = []) {
  const l = (await tx.query<{ estado: string }>(`SELECT estado FROM pix_a_conferir WHERE cobranca_id = $1::uuid AND estado = 'ABERTO' FOR UPDATE`, [c.id])).rows[0];
  if (!l) return;
  await registrarLinha(tx, c, { tipo: 'CONFERIR', evidencias: [`CONFIRMACAO_RECUSADA:${motivo}`, ...vistas] }, log);
  log?.('pix_parcela_confirmacao_recusada', { motivo });
}

const naTransacao = <T>(deps: DepsPix, sessao: SessaoParaTenant, trabalho: (tx: DbExecutor, tenant: TenantComprovado) => Promise<T>) =>
  deps.transacao((tx) => executarNoTenant(tx, sessao, null, trabalho));

/** O registro devolveu um recebimento que já existia (G2): a transação inteira é desfeita. */
class RecebimentoJaExistia extends Error {}

/** Clique "Confirmar recebimento" numa linha PRONTO. */
export async function confirmarRecebimentoPix(deps: DepsPix, sessao: SessaoParaTenant, pedido: PedidoLinha, ctx: ContextoClique): Promise<ResultadoResolucao> {
  if (!pedidoValido(pedido)) return { ok: false, motivo: 'NAO_ENCONTRADA' };
  // 1. Leitura (sem trava): a linha, a cobrança, os ids conhecidos e a credencial da conta.
  const lido = await naTransacao(deps, sessao, async (tx, tenant) => {
    if (!await pixProvedorInstalado(tx)) return { fim: { ok: false, motivo: 'INDISPONIVEL' } as ResultadoResolucao };
    const l = await lerLinha(tx, tenant.empresaComprovada, pedido.linhaId);
    if (!l) return { fim: { ok: false, motivo: 'NAO_ENCONTRADA' } as ResultadoResolucao };
    if (l.estado === 'RESOLVIDO') return { fim: jaResolvida(l, 'CONFIRMADO') };
    if (l.revisao !== pedido.revisao) return { fim: { ok: false, motivo: 'REVISAO_MUDOU' } as ResultadoResolucao };
    if (l.tipo !== 'PRONTO') return { fim: { ok: false, motivo: 'NAO_PRONTO' } as ResultadoResolucao };
    const c = await lerCobranca(tx, tenant.empresaComprovada, l.cobranca_id);
    const conexao = c ? await conexaoPorId(tx, tenant.empresaComprovada, c.conexao_id) : null;
    if (!c || !conexao) return { fim: { ok: false, motivo: 'NAO_ENCONTRADA' } as ResultadoResolucao };
    return { fim: null, l, c, conexao, conhecidos: await idsConhecidos(tx, c), fonte: await credencialDaConta(tx, conexao) };
  });
  if (lido.fim) return lido.fim;
  const { l, c, conexao } = lido;

  // 2. Observação inteira, fora da transação, e a mesma decisão da leitura: tem de dar PRONTO com o MESMO crédito.
  let provedor: ProvedorPix | null = null;
  try { provedor = lido.fonte ? provedorDaConexao(lido.fonte, deps) : null; } catch { provedor = null; }
  const agora = deps.agora();
  const o: Observacao | null = provedor ? await observar(provedor, c, lido.conhecidos) : null;
  const d = o ? decidir(observada(c), o, agora) : null;
  // PRONTO já exige as duas fontes iguais em tudo, inclusive nos dois campos crus de data (decisao.ts, assinatura); aqui o pagoEm
  // derivado ainda tem de ser o da sugestão guardada.
  const mesmoCredito = d?.acao === 'PRONTO'
    && d.pagamento.id === l.sugestao_pagamento_id
    && d.pagamento.valorCentavos === Number(l.sugestao_valor_centavos)
    && d.dados.taxaCentavos === Number(l.sugestao_taxa_centavos)
    && d.pagamento.pagoEm === l.sugestao_pago_em;

  // 3. Gravação sob as travas, com todas as conferências de novo.
  try {
    return await naTransacao(deps, sessao, async (tx, tenant): Promise<ResultadoResolucao> => {
      const empresa = tenant.empresaComprovada;
      const travado = await travarLinha(tx, tenant, l.id, true);
      if (!travado) return { ok: false, motivo: 'NAO_ENCONTRADA' };
      const { c: atual, l: linha } = travado;
      // Os ids que o clique viu (só os da referência da cobrança) ficam ligados em QUALQUER desfecho.
      if (o) await guardarIds(tx, atual, idsDaCobranca(c.id, o));
      if (linha.estado === 'RESOLVIDO' || linha.revisao !== pedido.revisao || linha.tipo !== 'PRONTO') {
        // O retorno segue idempotente, mas o fato anormal que ESTA observação viu não se perde.
        if (o && d) {
          if (d.acao === 'CONFERIR') await registrarLinha(tx, atual, { tipo: 'CONFERIR', evidencias: d.evidencias }, deps.log);
          else await descerSeContradiz(tx, atual, c, { o, d }, deps.log);
        }
        return linha.estado === 'RESOLVIDO' ? jaResolvida(linha, 'CONFIRMADO') : { ok: false, motivo: 'REVISAO_MUDOU' };
      }
      const recusar = async (motivo: MotivoRecusa): Promise<ResultadoResolucao> => {
        await descer(tx, atual, motivo, deps.log, o ? evidenciasDe(observada(c), o) : []);
        return { ok: false, motivo };
      };
      if (!mesmoCredito || d?.acao !== 'PRONTO') return recusar('OBSERVACAO_DIFERENTE');
      if (atual.estado !== 'ATIVA' || atual.recebimento_id !== null || atual.id_externo !== c.id_externo || atual.acordada_em !== c.acordada_em
          || atual.avisos_ligados !== c.avisos_ligados)
        return recusar('COBRANCA_MUDOU');
      // G3: a sugestão foi publicada com o contador de avisos de então; aviso que chegou depois invalida o clique.
      if (linha.sugestao_avisos !== atual.avisos_ligados) return recusar('AVISO_NOVO');
      if (await avisoPendente(tx, atual)) return recusar('AVISO_PENDENTE');
      if ((await tx.query(`SELECT 1 FROM pix_a_conferir WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid AND estado = 'ABERTO' AND id <> $3::uuid LIMIT 1`,
        [empresa, atual.parcela_id, linha.id])).rows.length) return recusar('OUTRA_LINHA_ABERTA');
      const cadeia = await cadeiaDaParcela(tx, empresa, atual.parcela_id);
      if (!cadeia || cadeia.pagamento_id !== atual.pagamento_id) return recusar('PARCELA_MUDOU');
      const titulo = await tituloElegivel(tx, empresa, cadeia, hojeBrasilia(agora));
      if (!titulo || titulo.vencimento !== atual.parcela_vencimento) return recusar('PARCELA_MUDOU');
      const valor = d.pagamento.valorCentavos;
      if (titulo.saldoCentavos !== valor || Number(atual.valor_centavos) !== valor) return recusar('SALDO_MUDOU');

      // G2: a referência é qualificada pela conta (empresa, ambiente, conta) e igual entre reconexões; o índice único
      // pagamento_recebimentos_referencia_provedor_uk (011) a garante no histórico inteiro. Já registrada (por outra
      // cobrança local com o mesmo id externo): recusa sem gravar. A trava exclusiva da conta serializa os cliques dela.
      const referencia = referenciaProvedor(conexao, d.pagamento.id);
      if ((await tx.query(`SELECT 1 FROM pagamento_recebimentos WHERE provedor_codigo = 'ASAAS_PIX' AND referencia_externa = $1 LIMIT 1`,
        [referencia])).rows.length) return recusar('CREDITO_JA_REGISTRADO');

      const resultado = await registrarRecebimentoPagamento({
        pagamentoId: atual.pagamento_id,
        meioPagamento: 'PIX',
        valorBruto: centavosParaDinheiro(valor),
        recebidoEm: d.dados.recebidoEm,
        provedorCodigo: 'ASAAS_PIX',
        referenciaExterna: referencia,
        chaveIdempotencia: `PIX_PARCELA:${atual.id}`,
        metadataProvedor: { forma: 'PIX', taxaCentavos: d.dados.taxaCentavos, cobrancaPixId: atual.id },
        confirmarAgora: true,
        alocacoes: [{ parcelaId: atual.parcela_id, valor: centavosParaDinheiro(valor) }],
      }, {
        token: ctx.token, usuarioId: tenant.usuarioId, origem: 'PIX_CONFIRMADO_PELA_EQUIPE', requestId: ctx.requestId ?? null,
        ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null, executor: tx,
        aoConfirmar: (txc) => auditarRecebimento(txc, empresa, tenant.usuarioId, atual.parcela_id, valor / 100),
      });
      // Só um recebimento NOVO resolve a linha: o que já existia (chave repetida) desfaz tudo.
      if (resultado.reutilizado) throw new RecebimentoJaExistia();
      const recebimentoId = resultado.recebimento.id;
      await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'PAGA', recebimento_id = $2::uuid, pago_em = $3::timestamptz, taxa_centavos = $4
                       WHERE id = $1::uuid`, [atual.id, recebimentoId, d.dados.recebidoEm, d.dados.taxaCentavos]);
      await tx.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolucao = 'CONFIRMADO', recebimento_id = $2::uuid, resolvido_por = $3::uuid,
                             resolvido_em = clock_timestamp(), revisao = revisao + 1 WHERE id = $1::uuid`, [linha.id, recebimentoId, tenant.usuarioId]);
      deps.log?.('pix_parcela_confirmada', {});
      return { ok: true, recebimentoId, reutilizado: false };
    });
  } catch (erro) {
    // Colisão do índice único da referência (G2) ou recebimento reaproveitado: nada foi gravado.
    const e = erro as { code?: string; constraint?: string } | null;
    if (erro instanceof RecebimentoJaExistia || (e?.code === '23505' && e.constraint === 'pagamento_recebimentos_referencia_provedor_uk')) {
      deps.log?.('pix_parcela_confirmacao_recusada', { motivo: 'CREDITO_JA_REGISTRADO' });
      return { ok: false, motivo: 'CREDITO_JA_REGISTRADO' };
    }
    throw erro;
  }
}

/**
 * "Já conferi" numa linha CONFERIR aberta, na revisão enviada: resolve como VISTO (pessoa e data) e aposenta do nosso lado
 * a cobrança DESSA linha se ainda está em leitura, no mesmo commit. Funciona com a conta desconectada. Nunca grava dinheiro.
 */
export async function jaConferi(deps: DepsPix, sessao: SessaoParaTenant, pedido: PedidoLinha): Promise<ResultadoResolucao> {
  if (!pedidoValido(pedido)) return { ok: false, motivo: 'NAO_ENCONTRADA' };
  return naTransacao(deps, sessao, async (tx, tenant) => {
    if (!await pixProvedorInstalado(tx)) return { ok: false, motivo: 'INDISPONIVEL' };
    const travado = await travarLinha(tx, tenant, pedido.linhaId, false);
    if (!travado) return { ok: false, motivo: 'NAO_ENCONTRADA' };
    const { c, l } = travado;
    if (l.estado === 'RESOLVIDO') return jaResolvida(l, 'VISTO');
    if (l.revisao !== pedido.revisao) return { ok: false, motivo: 'REVISAO_MUDOU' };
    if (l.tipo !== 'CONFERIR') return { ok: false, motivo: 'NAO_CONFERIR' };
    await tx.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolucao = 'VISTO', resolvido_por = $2::uuid,
                           resolvido_em = clock_timestamp(), revisao = revisao + 1 WHERE id = $1::uuid`, [l.id, tenant.usuarioId]);
    await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'CANCELADA', motivo_cancelamento = coalesce(motivo_cancelamento, 'VISTO')
                     WHERE id = $1::uuid AND estado IN ('CRIANDO', 'INCERTA', 'ATIVA')`, [c.id]);
    deps.log?.('pix_parcela_conferida', {});
    return { ok: true, recebimentoId: null, reutilizado: false };
  });
}
