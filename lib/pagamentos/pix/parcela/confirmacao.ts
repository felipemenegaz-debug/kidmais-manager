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
 * linhasAbertasPix (r23): leitura paginada das linhas abertas da empresa, com o que a equipe precisa para as duas
 * resoluções acima. Só leitura.
 *
 * Quem pode: quem já registra recebimento manual (a mesma prova de tenant da rota de contas a receber, sem papel extra).
 * r25 (autorizacao.ts): as três exigem a sessão administrativa identificada (id + empresa ativa lidos do banco; revogada
 * ou vencida recusa já na primeira transação, antes até do retorno idempotente) e passam pela MESMA guarda comercial da
 * baixa manual: confirmar e "Já conferi" são escrita (POST: só COMPLETO; SOMENTE_LEITURA e BLOQUEADO recusam com
 * ASSINATURA_NECESSARIA, nada gravado e nenhuma chamada ao provedor), conferida no início da primeira transação e de novo
 * no início da transação que grava; a lista é leitura do financeiro (GET: SOMENTE_LEITURA lê, BLOQUEADO recusa).
 * r27: na transação que grava, a última checagem (sessão vigente + comercial, quemAgeAindaPode) vem DEPOIS das travas.
 */
import type { DbExecutor } from '../../../db/contracts';
import { auditarRecebimento } from '../../../financeiro/servico.ts';
import type { TenantComprovado } from '../../../saas/provar-tenant.ts';
import { acessoComercialPermite, exigirSessaoIdentificada, noTenantComSessaoVigente, quemAgeAindaPode, type SessaoPix } from './autorizacao.ts';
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
  | 'COBRANCA_MUDOU' | 'AVISO_NOVO' | 'AVISO_PENDENTE' | 'OUTRA_LINHA_ABERTA' | 'PARCELA_MUDOU' | 'SALDO_MUDOU' | 'CREDITO_JA_REGISTRADO'
  /** r25 G1: a situação da assinatura não permite a ação (o detalhe fica na tela de Assinatura, não aqui). */
  | 'ASSINATURA_NECESSARIA';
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

/**
 * Toda transação das três: sessão identificada (antes de abrir), a prova de tenant e, antes de qualquer leitura (inclusive
 * do retorno idempotente), a sessão vigente pelo mesmo predicado de consultarSessao (r26 P1).
 */
const naTransacao = <T>(deps: DepsPix, sessao: SessaoPix, trabalho: (tx: DbExecutor, tenant: TenantComprovado) => Promise<T>) => {
  exigirSessaoIdentificada(sessao);
  return deps.transacao((tx) => noTenantComSessaoVigente(tx, sessao, null, trabalho));
};
const SEM_ASSINATURA = { ok: false, motivo: 'ASSINATURA_NECESSARIA' } as const;

/** O registro devolveu um recebimento que já existia (G2): a transação inteira é desfeita. */
class RecebimentoJaExistia extends Error {}

/** Clique "Confirmar recebimento" numa linha PRONTO. */
export async function confirmarRecebimentoPix(deps: DepsPix, sessao: SessaoPix, pedido: PedidoLinha, ctx: ContextoClique): Promise<ResultadoResolucao> {
  exigirSessaoIdentificada(sessao);
  if (!pedidoValido(pedido)) return { ok: false, motivo: 'NAO_ENCONTRADA' };
  // 1. Leitura (sem trava): a linha, a cobrança, os ids conhecidos e a credencial da conta.
  const lido = await naTransacao(deps, sessao, async (tx, tenant) => {
    // r25 G1: escrita, antes de qualquer leitura (inclusive do retorno idempotente) e da consulta ao provedor.
    if (!await acessoComercialPermite(tx, tenant, 'POST')) return { fim: SEM_ASSINATURA as ResultadoResolucao };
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
      // r25 G1: de novo, primeiro na transação que grava: a situação pode ter mudado durante a consulta ao provedor.
      if (!await acessoComercialPermite(tx, tenant, 'POST')) return SEM_ASSINATURA;
      const travado = await travarLinha(tx, tenant, l.id, true);
      // r27 P1 (G1): a ÚLTIMA checagem de quem age vem DEPOIS de todas as travas (pagamento → conta → cobrança → linha) e
      // antes de qualquer gravação ou retorno: o teste comercial ou a inatividade podem vencer durante a espera. Depois
      // daqui nenhuma trava nova espera (registrarRecebimentoPagamento retoma a do pagamento, já nossa).
      if (!await quemAgeAindaPode(tx, sessao, tenant, 'POST')) return SEM_ASSINATURA;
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

/** Tamanho padrão e teto fixo da página da lista aberta (r23). */
export const LINHAS_PIX_PADRAO = 50;
export const LINHAS_PIX_MAX = 100;
/** contratoId: só as linhas desse contrato (o aviso no contrato e na festa). */
export type PedidoLinhasAbertas = { limite?: number; depois?: string | null; contratoId?: string | null };
export type LinhaAbertaPix = {
  /** linhaId + revisao = o PedidoLinha que confirmarRecebimentoPix e jaConferi recebem. */
  linhaId: string; revisao: number; tipo: 'PRONTO' | 'CONFERIR'; abertaEm: string;
  /** A parcela e o contrato a que a linha se refere (como na tela do contrato). */
  parcelaId: string; numeroParcela: number; parcelaVencimento: string; pagamentoId: string; contratoId: string | null;
  /** C2: só os nomes que a equipe precisa para reconhecer a linha (sem documento nem contato). */
  cliente: string; festa: string; dataEvento: string | null; totalParcelas: number;
  /** A cobrança Pix nossa da linha: valor e vencimento enviados ao provedor. */
  /** cobrancaEstado: situação da cobrança aqui (encerrada ou já paga tem frase própria na tela). */
  cobrancaId: string; cobrancaEstado: string; valorCentavos: number; vencimento: string;
  /** Resumo já gravado na linha (só identificadores do provedor, situação e valores; sem documento, credencial nem token). */
  evidencias: string[]; evidenciasTotal: number;
  /** O crédito sugerido (só em PRONTO): id do pagamento no provedor, valor, tarifa e data. */
  sugestao: { pagamentoProvedorId: string; valorCentavos: number; taxaCentavos: number; pagoEm: string } | null;
};
export type ResultadoLinhasAbertas =
  | { ok: true; linhas: LinhaAbertaPix[]; proximo: string | null }
  | { ok: false; motivo: 'INDISPONIVEL' | 'PEDIDO_INVALIDO' | 'ASSINATURA_NECESSARIA' };

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const cursorDe = (criado: string, id: string) => Buffer.from(`${criado}|${id}`, 'utf8').toString('base64url');
function lerCursor(cursor: string): { criado: string; id: string } | null {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(cursor)) return null;
  const m = CURSOR.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  return m && instanteReal(m[1]) ? { criado: m[1], id: m[2] } : null;
}
/** r23 P2: o instante do cursor existe no calendário (ano ≥ 1, mês 1–12, dia real do mês com bissexto, 00:00:00–23:59:59). */
function instanteReal(iso: string): boolean {
  const [ano, mes, dia, hora, minuto, segundo] = [iso.slice(0, 4), iso.slice(5, 7), iso.slice(8, 10), iso.slice(11, 13), iso.slice(14, 16), iso.slice(17, 19)].map(Number);
  if (ano < 1 || mes < 1 || mes > 12 || dia < 1 || hora > 23 || minuto > 59 || segundo > 59) return false;
  const bissexto = ano % 4 === 0 && (ano % 100 !== 0 || ano % 400 === 0);
  const dias = [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];
  return dia <= dias;
}

/**
 * r22 P2 (r23): leitura das linhas ABERTAS da lista pix_a_conferir da empresa, para a equipe agir (a tela fica na C2).
 * Só leitura: não cria, não confirma, não muda estado (G1 intacta); desenho reduzido D-RD-1: PRONTO tem "Confirmar
 * recebimento", CONFERIR só "Já conferi" (registrar dinheiro de caso fora do normal segue no financeiro).
 * Quem pode: a mesma prova de tenant do clique e do "Já conferi" (executarNoTenant pela sessão; empresa nunca vem do
 * pedido). Escopo da 166 (escopoPix) e filtro explícito por empresa. Ordem estável (abertura, id); a página tem no máximo
 * LINHAS_PIX_MAX; o cursor `depois` é opaco (a última linha da página anterior) e validado; inválido = PEDIDO_INVALIDO.
 * Linha que muda de tipo ou revisão não troca de lugar (a abertura não muda); linha resolvida sai da lista.
 */
export async function linhasAbertasPix(deps: DepsPix, sessao: SessaoPix, pedido: PedidoLinhasAbertas = {}): Promise<ResultadoLinhasAbertas> {
  exigirSessaoIdentificada(sessao);
  const limite = pedido.limite ?? LINHAS_PIX_PADRAO;
  if (!Number.isSafeInteger(limite) || limite < 1 || limite > LINHAS_PIX_MAX) return { ok: false, motivo: 'PEDIDO_INVALIDO' };
  const depois = pedido.depois == null ? null : lerCursor(pedido.depois);
  if (pedido.depois != null && !depois) return { ok: false, motivo: 'PEDIDO_INVALIDO' };
  const contratoId = pedido.contratoId ?? null;
  if (contratoId !== null && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(contratoId)) return { ok: false, motivo: 'PEDIDO_INVALIDO' };
  return naTransacao(deps, sessao, async (tx, tenant): Promise<ResultadoLinhasAbertas> => {
    // r25 G1: leitura do financeiro (como o GET das contas a receber): SOMENTE_LEITURA lê; BLOQUEADO recusa.
    if (!await acessoComercialPermite(tx, tenant, 'GET')) return SEM_ASSINATURA;
    if (!await pixProvedorInstalado(tx)) return { ok: false, motivo: 'INDISPONIVEL' };
    const empresa = tenant.empresaComprovada;
    await escopoPix(tx, empresa);
    const linhas = (await tx.query<{
      id: string; revisao: number; tipo: 'PRONTO' | 'CONFERIR'; criado: string; parcela_id: string; numero_parcela: number; parcela_vencimento: string;
      pagamento_id: string; contrato_id: string | null; cobranca_id: string; valor_centavos: string; vencimento: string; evidencias: string[];
      evidencias_total: number; sugestao_pagamento_id: string | null; sugestao_valor_centavos: string | null; sugestao_taxa_centavos: string | null;
      sugestao_pago_em: string | null; cobranca_estado: string; cliente: string; festa: string; data_evento: string | null; total_parcelas: number;
    }>(
      `SELECT l.id::text, l.revisao, l.tipo, to_char(l.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS criado,
              l.parcela_id::text, c.numero_parcela, c.parcela_vencimento::text, c.pagamento_id::text, v.contrato_id::text,
              c.id::text AS cobranca_id, c.estado AS cobranca_estado, c.valor_centavos::text, c.vencimento::text, l.evidencias, l.evidencias_total,
              l.sugestao_pagamento_id, l.sugestao_valor_centavos::text, l.sugestao_taxa_centavos::text, l.sugestao_pago_em::text,
              COALESCE(cli.nome_completo, 'Cliente') AS cliente,
              COALESCE(NULLIF(v.snapshot #>> '{evento,pacote,nome}', ''), pac.nome, 'Festa') AS festa,
              f.data_evento::text AS data_evento,
              (SELECT count(*)::int FROM pagamento_parcelas pp WHERE pp.plano_id = c.plano_id) AS total_parcelas
         FROM pix_a_conferir l
         JOIN parcela_cobrancas_pix c ON c.id = l.cobranca_id AND c.empresa_id = l.empresa_id
         LEFT JOIN pagamentos p ON p.id = c.pagamento_id
         LEFT JOIN contrato_versoes v ON v.id = p.contrato_versao_id
         -- C2: nomes pelo mesmo caminho das contas a receber (lib/financeiro/servico.ts), com o filtro da empresa.
         LEFT JOIN contratos ct ON ct.id = v.contrato_id
         LEFT JOIN fechamentos f ON f.id = ct.fechamento_id
         LEFT JOIN pacotes pac ON pac.id = f.pacote_id AND pac.empresa_id = l.empresa_id
         LEFT JOIN clientes cli ON cli.id = f.cliente_id AND cli.empresa_id = l.empresa_id
        WHERE l.empresa_id = $1::uuid AND l.estado = 'ABERTO'
          AND ($2::timestamptz IS NULL OR (l.criado_em, l.id) > ($2::timestamptz, $3::uuid))
          AND ($5::uuid IS NULL OR v.contrato_id = $5::uuid)
        ORDER BY l.criado_em, l.id
        LIMIT $4`,
      [empresa, depois?.criado ?? null, depois?.id ?? null, limite + 1, contratoId])).rows;
    const pagina = linhas.slice(0, limite);
    const ultima = pagina[pagina.length - 1];
    return {
      ok: true,
      linhas: pagina.map((l) => ({
        linhaId: l.id, revisao: l.revisao, tipo: l.tipo, abertaEm: l.criado,
        parcelaId: l.parcela_id, numeroParcela: Number(l.numero_parcela), parcelaVencimento: l.parcela_vencimento, pagamentoId: l.pagamento_id,
        contratoId: l.contrato_id, cliente: l.cliente, festa: l.festa, dataEvento: l.data_evento, totalParcelas: Number(l.total_parcelas),
        cobrancaId: l.cobranca_id, cobrancaEstado: l.cobranca_estado, valorCentavos: Number(l.valor_centavos), vencimento: l.vencimento,
        evidencias: [...l.evidencias], evidenciasTotal: l.evidencias_total,
        // r23 P2: a sugestão só vale na linha PRONTO de agora e completa. Linha que desceu para CONFERIR guarda os campos
        // da sugestão antiga (registrarLinha não os apaga, de propósito); a lista nunca os devolve.
        sugestao: l.tipo !== 'PRONTO' || l.sugestao_pagamento_id === null || l.sugestao_valor_centavos === null
          || l.sugestao_taxa_centavos === null || l.sugestao_pago_em === null ? null : {
          pagamentoProvedorId: l.sugestao_pagamento_id, valorCentavos: Number(l.sugestao_valor_centavos),
          taxaCentavos: Number(l.sugestao_taxa_centavos), pagoEm: l.sugestao_pago_em!,
        },
      })),
      proximo: linhas.length > limite && ultima ? cursorDe(ultima.criado, ultima.id) : null,
    };
  });
}

/**
 * "Já conferi" numa linha CONFERIR aberta, na revisão enviada: resolve como VISTO (pessoa e data) e aposenta do nosso lado
 * a cobrança DESSA linha se ainda está em leitura, no mesmo commit. Funciona com a conta desconectada. Nunca grava dinheiro.
 */
export async function jaConferi(deps: DepsPix, sessao: SessaoPix, pedido: PedidoLinha): Promise<ResultadoResolucao> {
  exigirSessaoIdentificada(sessao);
  if (!pedidoValido(pedido)) return { ok: false, motivo: 'NAO_ENCONTRADA' };
  return naTransacao(deps, sessao, async (tx, tenant): Promise<ResultadoResolucao> => {
    // r25 G1: escrita (resolve a linha e aposenta a cobrança): só COMPLETO, antes do retorno idempotente.
    if (!await acessoComercialPermite(tx, tenant, 'POST')) return SEM_ASSINATURA;
    if (!await pixProvedorInstalado(tx)) return { ok: false, motivo: 'INDISPONIVEL' };
    const travado = await travarLinha(tx, tenant, pedido.linhaId, false);
    // r27: a última checagem de quem age, depois das travas e antes do retorno idempotente ou da gravação.
    if (!await quemAgeAindaPode(tx, sessao, tenant, 'POST')) return SEM_ASSINATURA;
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
