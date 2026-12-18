/**
 * As três resoluções da lista pix_a_conferir (166, desenho "confirmar com um clique"). É o ÚNICO lugar que grava dinheiro
 * a partir do Pix do provedor, e só pelo clique de uma pessoa da empresa (tenant comprovado; o ator é ela).
 *
 * confirmarRecebimentoPix (linha PRONTO): relê a linha, refaz a observação INTEIRA fora da transação e exige o MESMO
 * crédito da sugestão (id, valor, tarifa e data). Na transação de gravação trava na ordem única (pagamento → conta do
 * provedor, exclusiva → cobrança → linha) e confere de novo: linha aberta, PRONTO, na mesma revisão; cobrança ATIVA, sem
 * recebimento, sem aviso novo desde a leitura e sem aviso PENDENTE da conta; nenhuma outra linha aberta na parcela; a
 * parcela no mesmo pagamento, em aberto, com o vencimento e o saldo exatos. Passou: grava o recebimento pelo caminho da
 * baixa manual (com a pessoa como ator), a cobrança vira PAGA e a linha RESOLVIDO/CONFIRMADO, tudo na mesma transação.
 * Qualquer diferença: nada é gravado e a linha desce a CONFERIR. Repetido: devolve o mesmo recebimento.
 *
 * registrarRecebimentoPix: liga a linha a um recebimento já registrado à mão (confirmado, do pagamento, na parcela) ou faz
 * a baixa manual e resolve a linha na mesma transação (r10 nº 5).
 * naoEraPagamento: exige a conferência no provedor; aposenta do nosso lado a cobrança aberta (segue lida) e libera a parcela.
 *
 * Quem pode: quem já registra recebimento manual (a mesma prova de tenant da rota de contas a receber, sem papel extra).
 */
import type { DbExecutor } from '../../../db/contracts';
import { auditarRecebimento } from '../../../financeiro/servico.ts';
import { baixarRecebimentoNoTenant, type PedidoBaixa } from '../../../financeiro/baixa.ts';
import { chaveNoTenant } from '../../../financeiro/idempotencia.ts';
import { executarNoTenant, type SessaoParaTenant, type TenantComprovado } from '../../../saas/provar-tenant.ts';
import { registrarRecebimentoPagamento, travarPagamentoParaPix } from '../../services/pagamento.service';
import { centavosParaDinheiro } from '../../services/financeiro-core';
import type { ProvedorPix } from '../provedor/contrato.ts';
import { conexaoPorId, credencialDaConta, provedorDaConexao, type LinhaConexao } from './conexao.ts';
import { avisoPendente, descerSeContradiz, guardarIds, idsConhecidos, lerCobranca, observada, observar, referenciaProvedor, registrarLinha,
  type LinhaCobrancaPix } from './conciliacao.ts';
import { decidir, evidenciasDe, idsDaCobranca, STATUS_CREDITO, type Observacao } from './decisao.ts';
import { cadeiaDaParcela, tituloElegivel } from './elegibilidade.ts';
import { escopoPix, hojeBrasilia, pixProvedorInstalado, travarContaPix, type ContaPix, type DepsPix } from './banco.ts';

export type PedidoLinha = { linhaId: string; revisao: number };
export type ContextoClique = { token: string; requestId?: string | null; ip?: string | null; userAgent?: string | null };

/** Recusas sem gravação de dinheiro. As de "diferença" também descem a linha a CONFERIR. */
export type MotivoRecusa =
  | 'INDISPONIVEL' | 'NAO_ENCONTRADA' | 'JA_RESOLVIDA' | 'REVISAO_MUDOU' | 'NAO_PRONTO' | 'CONFERENCIA_OBRIGATORIA' | 'RECEBIMENTO_INVALIDO'
  | 'OBSERVACAO_DIFERENTE' | 'COBRANCA_MUDOU' | 'AVISO_PENDENTE' | 'OUTRA_LINHA_ABERTA' | 'PARCELA_MUDOU' | 'SALDO_MUDOU' | 'CREDITO_INVALIDO';
export type ResultadoResolucao = { ok: true; recebimentoId: string | null; reutilizado: boolean } | { ok: false; motivo: MotivoRecusa };

type Linha = {
  id: string; cobranca_id: string; parcela_id: string; tipo: string; estado: string; resolucao: string | null; recebimento_id: string | null;
  revisao: number; sugestao_pagamento_id: string | null; sugestao_valor_centavos: string | null; sugestao_taxa_centavos: string | null;
  sugestao_pago_em: string | null; credito_registrado: string | null;
};

async function lerLinha(tx: DbExecutor, empresaId: string, linhaId: string, travar = false) {
  await escopoPix(tx, empresaId);
  return (await tx.query<Linha>(
    `SELECT id::text, cobranca_id::text, parcela_id::text, tipo, estado, resolucao, recebimento_id::text, revisao, sugestao_pagamento_id,
            sugestao_valor_centavos::text, sugestao_taxa_centavos::text, sugestao_pago_em::text, credito_registrado
       FROM pix_a_conferir WHERE id = $1::uuid AND empresa_id = $2::uuid${travar ? ' FOR UPDATE' : ''}`, [linhaId, empresaId])).rows[0] ?? null;
}

const ID_PROVEDOR = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * Créditos vistos na cobrança ainda SEM destino explícito (r11 nº 2): ids de FATO '<id>:<status de crédito>:<valor>...'
 * que nenhuma linha resolvida cobre. Destino = sugestão de uma linha CONFIRMADO, crédito escolhido numa REGISTRADO_MANUAL
 * (identidade qualificada pela conta) ou "não era pagamento" resolvido depois de todo fato de crédito daquele id.
 */
export async function creditosSemDestino(tx: DbExecutor, c: Pick<LinhaCobrancaPix, 'id' | 'empresa_id'>, conexao: Pick<LinhaConexao, 'ambiente' | 'conta_id' | 'empresa_id'>) {
  await escopoPix(tx, c.empresa_id);
  const fatos = (await tx.query<{ valor: string; antes_de_nao_era: boolean }>(
    `SELECT v.valor, EXISTS (SELECT 1 FROM pix_a_conferir l WHERE l.cobranca_id = v.cobranca_id AND l.resolucao = 'NAO_ERA_PAGAMENTO'
                               AND l.resolvido_em >= v.visto_em) AS antes_de_nao_era
       FROM pix_cobranca_vistos v WHERE v.cobranca_id = $1::uuid AND v.tipo = 'FATO' ORDER BY v.visto_em, v.valor`, [c.id])).rows;
  const resolvidas = (await tx.query<{ resolucao: string; sugestao_pagamento_id: string | null; credito_registrado: string | null }>(
    `SELECT resolucao, sugestao_pagamento_id, credito_registrado FROM pix_a_conferir WHERE cobranca_id = $1::uuid AND estado = 'RESOLVIDO'`, [c.id])).rows;
  const cobertoPorNaoEra = new Map<string, boolean>();
  for (const f of fatos) {
    const partes = f.valor.split(':');
    if (partes.length < 3 || !ID_PROVEDOR.test(partes[0]) || !STATUS_CREDITO.has(partes[1])) continue;
    cobertoPorNaoEra.set(partes[0], (cobertoPorNaoEra.get(partes[0]) ?? true) && f.antes_de_nao_era);
  }
  return [...cobertoPorNaoEra].filter(([id, naoEra]) => !naoEra && !resolvidas.some((l) =>
    (l.resolucao === 'CONFIRMADO' && l.sugestao_pagamento_id === id)
    || (l.resolucao === 'REGISTRADO_MANUAL' && l.credito_registrado === referenciaProvedor(conexao, id)))).map(([id]) => id);
}

/**
 * Depois do "registrei à mão": todo crédito visto sem destino volta para a equipe numa linha nova (mesma transação). O clique
 * "Confirmar" não precisa: crédito sem destino sempre tem linha aberta, e com ela a cobrança nunca tem PRONTO (registrarLinha
 * desce o fato novo a CONFERIR); "não era pagamento" dá destino a todo crédito visto até ali.
 */
async function reabrirSemDestino(tx: DbExecutor, c: Pick<LinhaCobrancaPix, 'id' | 'empresa_id' | 'parcela_id'>, conexao: Pick<LinhaConexao, 'ambiente' | 'conta_id' | 'empresa_id'>,
  linhaResolvida: string, log?: DepsPix['log']) {
  const ids = await creditosSemDestino(tx, c, conexao);
  if (ids.length) await registrarLinha(tx, c, { tipo: 'CONFERIR', evidencias: ids.map((id) => `CREDITO_SEM_DESTINO:${id}:${linhaResolvida}`) }, log);
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pedidoValido = (p: PedidoLinha) => uuid.test(p.linhaId) && Number.isSafeInteger(p.revisao) && p.revisao >= 1;

/** Linha já resolvida: repetição da MESMA resolução devolve o mesmo recebimento; outra resolução, recusa. */
function jaResolvida(l: Linha, resolucao: string, recebimentoId?: string): ResultadoResolucao {
  if (l.resolucao === resolucao && (recebimentoId === undefined || l.recebimento_id === recebimentoId))
    return { ok: true, recebimentoId: l.recebimento_id, reutilizado: true };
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
  const mesmoCredito = d?.acao === 'PRONTO'
    && d.pagamento.id === l.sugestao_pagamento_id
    && d.pagamento.valorCentavos === Number(l.sugestao_valor_centavos)
    && d.dados.taxaCentavos === Number(l.sugestao_taxa_centavos)
    && d.pagamento.pagoEm === l.sugestao_pago_em;

  // 3. Gravação sob as travas, com todas as conferências de novo.
  const r = await naTransacao(deps, sessao, async (tx, tenant): Promise<ResultadoResolucao> => {
    const empresa = tenant.empresaComprovada;
    const travado = await travarLinha(tx, tenant, l.id, true);
    if (!travado) return { ok: false, motivo: 'NAO_ENCONTRADA' };
    const { c: atual, l: linha } = travado;
    // Os ids que o clique viu (só os da referência da cobrança) ficam ligados em QUALQUER desfecho (r9 nº 5 e vizinhos:
    // linha já resolvida por outro clique ou revisão nova): o id novo descoberto aqui não se perde.
    if (o) await guardarIds(tx, atual, idsDaCobranca(c.id, o));
    if (linha.estado === 'RESOLVIDO' || linha.revisao !== pedido.revisao || linha.tipo !== 'PRONTO') {
      // r11 nº 4: o retorno segue idempotente, mas o fato anormal que ESTA observação viu não se perde. Sob a mesma trava:
      // CONFERIR registra (linha nova se a anterior está resolvida; a aberta ganha o fato e a revisão sobe); as outras
      // decisões descem a PRONTO aberta que contradizem, como a leitura periódica.
      if (o && d) {
        if (d.acao === 'CONFERIR') await registrarLinha(tx, atual, { tipo: 'CONFERIR', evidencias: d.evidencias }, deps.log);
        else await descerSeContradiz(tx, atual, c, { o, d }, deps.log);
      }
      return linha.estado === 'RESOLVIDO' ? jaResolvida(linha, 'CONFIRMADO') : { ok: false, motivo: 'REVISAO_MUDOU' };
    }
    const recusar = async (motivo: MotivoRecusa): Promise<ResultadoResolucao> => {
      // A recusa leva a evidência concreta que o clique viu (r9 nº 5).
      await descer(tx, atual, motivo, deps.log, o ? evidenciasDe(observada(c), o) : []);
      return { ok: false, motivo };
    };
    if (!mesmoCredito || d?.acao !== 'PRONTO') return recusar('OBSERVACAO_DIFERENTE');
    if (atual.estado !== 'ATIVA' || atual.recebimento_id !== null || atual.id_externo !== c.id_externo || atual.acordada_em !== c.acordada_em
        || atual.avisos_ligados !== c.avisos_ligados)
      return recusar('COBRANCA_MUDOU');
    if (await avisoPendente(tx, atual)) return recusar('AVISO_PENDENTE');
    if ((await tx.query(`SELECT 1 FROM pix_a_conferir WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid AND estado = 'ABERTO' AND id <> $3::uuid LIMIT 1`,
      [empresa, atual.parcela_id, linha.id])).rows.length) return recusar('OUTRA_LINHA_ABERTA');
    const cadeia = await cadeiaDaParcela(tx, empresa, atual.parcela_id);
    if (!cadeia || cadeia.pagamento_id !== atual.pagamento_id) return recusar('PARCELA_MUDOU');
    const titulo = await tituloElegivel(tx, empresa, cadeia, hojeBrasilia(agora));
    if (!titulo || titulo.vencimento !== atual.parcela_vencimento) return recusar('PARCELA_MUDOU');
    const valor = d.pagamento.valorCentavos;
    if (titulo.saldoCentavos !== valor || Number(atual.valor_centavos) !== valor) return recusar('SALDO_MUDOU');

    const resultado = await registrarRecebimentoPagamento({
      pagamentoId: atual.pagamento_id,
      meioPagamento: 'PIX',
      valorBruto: centavosParaDinheiro(valor),
      recebidoEm: d.dados.recebidoEm,
      provedorCodigo: 'ASAAS_PIX',
      referenciaExterna: referenciaProvedor(conexao, d.pagamento.id),
      chaveIdempotencia: `PIX_PARCELA:${atual.id}`,
      metadataProvedor: { forma: 'PIX', taxaCentavos: d.dados.taxaCentavos, cobrancaPixId: atual.id },
      confirmarAgora: true,
      alocacoes: [{ parcelaId: atual.parcela_id, valor: centavosParaDinheiro(valor) }],
    }, {
      token: ctx.token, usuarioId: tenant.usuarioId, origem: 'PIX_CONFIRMADO_PELA_EQUIPE', requestId: ctx.requestId ?? null,
      ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null, executor: tx,
      aoConfirmar: (txc) => auditarRecebimento(txc, empresa, tenant.usuarioId, atual.parcela_id, valor / 100),
    });
    const recebimentoId = resultado.recebimento.id;
    await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'PAGA', recebimento_id = $2::uuid, pago_em = $3::timestamptz, taxa_centavos = $4
                     WHERE id = $1::uuid`, [atual.id, recebimentoId, d.dados.recebidoEm, d.dados.taxaCentavos]);
    await tx.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolucao = 'CONFIRMADO', recebimento_id = $2::uuid, resolvido_por = $3::uuid,
                           resolvido_em = clock_timestamp(), revisao = revisao + 1 WHERE id = $1::uuid`, [linha.id, recebimentoId, tenant.usuarioId]);
    deps.log?.('pix_parcela_confirmada', {});
    return { ok: true, recebimentoId, reutilizado: false };
  });
  return r;
}

/** Baixa manual feita pela própria resolução (r10 nº 5): os dados da baixa de contas a receber, na parcela da linha. */
export type BaixaDaLinha = Omit<PedidoBaixa, 'parcelaId'>;
export type PedidoRegistro = PedidoLinha & { creditoId?: string } & ({ recebimentoId: string; baixa?: undefined } | { baixa: BaixaDaLinha; recebimentoId?: undefined });

/**
 * "Registrei o recebimento à mão". Duas formas, sempre numa transação só com as travas da linha:
 *  - recebimentoId: liga a linha a um recebimento confirmado deste pagamento, alocado nesta parcela;
 *  - baixa (r10 nº 5): cria (ou reutiliza, pela chave) a baixa manual na parcela da linha pelo caminho de contas a receber,
 *    com a pessoa como autora, e resolve a linha no MESMO executor. Falha em qualquer das duas escritas desfaz as duas;
 *    repetido com a mesma chave devolve o mesmo recebimento.
 * creditoId (r11 nº 2): o crédito do provedor que este recebimento registra, um dos vistos sem destino nesta cobrança; fica
 * na linha qualificado pela conta. Os demais créditos sem destino voltam numa linha nova na mesma transação.
 */
export async function registrarRecebimentoPix(deps: DepsPix, sessao: SessaoParaTenant, pedido: PedidoRegistro, ctx?: ContextoClique): Promise<ResultadoResolucao> {
  if (!pedidoValido(pedido)) return { ok: false, motivo: 'NAO_ENCONTRADA' };
  const baixa = pedido.baixa;
  if (baixa ? !ctx || typeof baixa.chave !== 'string' || !baixa.chave.trim() : typeof pedido.recebimentoId !== 'string' || !uuid.test(pedido.recebimentoId))
    return { ok: false, motivo: baixa ? 'RECEBIMENTO_INVALIDO' : 'NAO_ENCONTRADA' };
  const creditoId = pedido.creditoId ?? null;
  if (creditoId !== null && (typeof creditoId !== 'string' || !ID_PROVEDOR.test(creditoId))) return { ok: false, motivo: 'CREDITO_INVALIDO' };
  return naTransacao(deps, sessao, async (tx, tenant) => {
    if (!await pixProvedorInstalado(tx)) return { ok: false, motivo: 'INDISPONIVEL' };
    const travado = await travarLinha(tx, tenant, pedido.linhaId, false);
    if (!travado) return { ok: false, motivo: 'NAO_ENCONTRADA' };
    const { c, l } = travado;
    const conexao = await conexaoPorId(tx, tenant.empresaComprovada, c.conexao_id);
    if (!conexao) return { ok: false, motivo: 'NAO_ENCONTRADA' };
    const credito = creditoId === null ? null : referenciaProvedor(conexao, creditoId);
    const daChave = async () => baixa ? (await tx.query<{ id: string }>(
      `SELECT id::text FROM pagamento_recebimentos WHERE chave_idempotencia = $1`,
      [chaveNoTenant(tenant.empresaComprovada, 'recebimento', baixa.chave)])).rows[0]?.id ?? null : null;
    if (l.estado === 'RESOLVIDO') {
      const alvo = baixa ? await daChave() : pedido.recebimentoId!.toLowerCase();
      return alvo && l.credito_registrado === credito ? jaResolvida(l, 'REGISTRADO_MANUAL', alvo) : { ok: false, motivo: 'JA_RESOLVIDA' };
    }
    if (l.revisao !== pedido.revisao) return { ok: false, motivo: 'REVISAO_MUDOU' };
    if (creditoId !== null && !(await creditosSemDestino(tx, c, conexao)).includes(creditoId)) return { ok: false, motivo: 'CREDITO_INVALIDO' };
    let recebimentoId: string;
    if (baixa) {
      // Mesma transação e mesmas travas: a baixa manual (que aposenta a cobrança aberta pelos gatilhos da 166) e a resolução.
      const feita = await baixarRecebimentoNoTenant(tx, tenant, hojeBrasilia(deps.agora()), { ...baixa, parcelaId: c.parcela_id }, {
        token: ctx!.token, usuarioId: tenant.usuarioId, origem: 'PIX_REGISTRADO_PELA_EQUIPE', requestId: ctx!.requestId ?? null,
        ip: ctx!.ip ?? null, userAgent: ctx!.userAgent ?? null,
      });
      const id = await daChave();
      if (!feita || !id) return { ok: false, motivo: 'RECEBIMENTO_INVALIDO' };
      recebimentoId = id;
    } else {
      recebimentoId = pedido.recebimentoId!.toLowerCase();
    }
    const valido = (await tx.query(
      `SELECT 1 FROM pagamento_recebimentos r JOIN pagamento_recebimento_alocacoes a ON a.recebimento_id = r.id AND a.parcela_id = $3::uuid
        WHERE r.id = $1::uuid AND r.pagamento_id = $2::uuid AND r.status = 'CONFIRMADO' LIMIT 1`, [recebimentoId, c.pagamento_id, c.parcela_id])).rows.length > 0;
    if (!valido) return { ok: false, motivo: 'RECEBIMENTO_INVALIDO' };
    await tx.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolucao = 'REGISTRADO_MANUAL', recebimento_id = $2::uuid, resolvido_por = $3::uuid,
                           resolvido_em = clock_timestamp(), revisao = revisao + 1, credito_registrado = $4 WHERE id = $1::uuid`,
      [l.id, recebimentoId, tenant.usuarioId, credito]);
    await reabrirSemDestino(tx, c, conexao, l.id, deps.log);
    return { ok: true, recebimentoId, reutilizado: false };
  });
}

/**
 * "Não era pagamento": só com a conferência no provedor marcada. Resolve a linha e aposenta do nosso lado a cobrança
 * ainda aberta desta linha (segue lida: crédito novo abre outra linha); a parcela volta a poder ter Pix. Funciona com a
 * conta desconectada.
 */
export async function naoEraPagamento(deps: DepsPix, sessao: SessaoParaTenant, pedido: PedidoLinha & { conferidoNoProvedor: boolean }): Promise<ResultadoResolucao> {
  if (!pedidoValido(pedido)) return { ok: false, motivo: 'NAO_ENCONTRADA' };
  if (pedido.conferidoNoProvedor !== true) return { ok: false, motivo: 'CONFERENCIA_OBRIGATORIA' };
  return naTransacao(deps, sessao, async (tx, tenant) => {
    if (!await pixProvedorInstalado(tx)) return { ok: false, motivo: 'INDISPONIVEL' };
    const travado = await travarLinha(tx, tenant, pedido.linhaId, false);
    if (!travado) return { ok: false, motivo: 'NAO_ENCONTRADA' };
    const { c, l } = travado;
    if (l.estado === 'RESOLVIDO') return jaResolvida(l, 'NAO_ERA_PAGAMENTO');
    if (l.revisao !== pedido.revisao) return { ok: false, motivo: 'REVISAO_MUDOU' };
    await tx.query(`UPDATE pix_a_conferir SET estado = 'RESOLVIDO', resolucao = 'NAO_ERA_PAGAMENTO', conferido_no_provedor = true, resolvido_por = $2::uuid,
                           resolvido_em = clock_timestamp(), revisao = revisao + 1 WHERE id = $1::uuid`, [l.id, tenant.usuarioId]);
    await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'CANCELADA', motivo_cancelamento = coalesce(motivo_cancelamento, 'NAO_ERA_PAGAMENTO')
                     WHERE id = $1::uuid AND estado IN ('CRIANDO', 'INCERTA', 'ATIVA')`, [c.id]);
    return { ok: true, recebimentoId: null, reutilizado: false };
  });
}
