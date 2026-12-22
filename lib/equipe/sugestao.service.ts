import type { DbExecutor } from '../db/contracts';
import { catalogoCompleto, catalogoRegra } from '../db/catalogo-regra-equipe';
import type { Regra } from './regra-calculo';
import { donosDaRegra } from '../db/regra-do-pacote';
import { UUID_CANONICO } from './sugestao';

/**
 * Equipe sugerida (M02-F1c.2): leitura das regras para a sugestão, sem valores (a vaga nasce sem valor para todos) e
 * sempre presa à empresa comprovada. Não importa service.ts nem regra.service.ts (os dois dependem daqui ou do que
 * depende daqui), para não fechar ciclo.
 *
 * - sugestaoInstalada (r2, P2-3 do Astra): UMA conferência por operação, antes de qualquer SQL nas tabelas da regra, da 169 (o
 *   MESMO catálogo da regra, lib/db/catalogo-regra-equipe.ts) E da 170 (o CHECK de tipos de festa_equipe_eventos com
 *   SUGESTAO_APLICADA, o recibo do lote). Sem as duas: detalhe sem sugestão, lista como na F1b e confirmação 503.
 * - aplicacaoInstalada (r2, P3-3 do Astra): a 170 pela definição EXATA do CHECK e validado, como no postcheck da 170 (uma
 *   restrição divergente que só mencione SUGESTAO_APLICADA não conta).
 */
export async function regraInstaladaParaSugestao(tx: DbExecutor) {
  return catalogoCompleto(await catalogoRegra(tx));
}

/** Tipos do histórico da equipe com a 170, na ordem da migration (a mesma lista do postcheck e do aplicador). */
export const TIPOS_EVENTOS_170 = ['PRESTADOR_CRIADO', 'PRESTADOR_ATUALIZADO', 'VAGA_CRIADA', 'VAGA_ATUALIZADA', 'VAGA_ENCERRADA', 'TITULAR_DESIGNADO',
  'TITULAR_TROCADO', 'TITULAR_REMOVIDO', 'VALOR_CONFIRMADO', 'TURNO_REVISADO', 'EQUIPE_ENCERRADA_CANCELAMENTO', 'EQUIPE_ENCERRADA_FESTA_REMOVIDA',
  'SUGESTAO_APLICADA'] as const;
export const DEFINICAO_CHECK_170 = `CHECK ((tipo = ANY (ARRAY[${TIPOS_EVENTOS_170.map((t) => `'${t}'::text`).join(', ')}])))`;

export async function aplicacaoInstalada(tx: DbExecutor) {
  const r = await tx.query<{ ok: boolean }>(`SELECT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = to_regclass('public.festa_equipe_eventos')
      AND c.conname = 'kidmais167_eventos_tipo_check' AND c.contype = 'c' AND c.convalidated AND pg_get_constraintdef(c.oid) = $1) AS ok`, [DEFINICAO_CHECK_170]);
  return r.rows[0]?.ok === true;
}

/** 169 e 170 juntas: a sugestão só existe com as duas (r2, P2-3 do Astra). A 170 só é consultada com a 169 presente. */
export async function sugestaoInstalada(tx: DbExecutor) {
  return await regraInstaladaParaSugestao(tx) && await aplicacaoInstalada(tx);
}

export type RegraDaSugestao = Regra & { id: string; revisao: number };

/**
 * Regras dos pacotes pedidos, da empresa comprovada, em cinco consultas (sem multiplicar linhas). Id fora do formato
 * canônico é ignorado antes do ::uuid. M02-F1c.4: a regra vale para todas as revisões do pacote (lib/db/regra-do-pacote.ts); o mapa sai
 * pelo id pedido (a revisão que a festa contratou), mesmo que a regra esteja gravada noutra. `travar`: a regra é lida com
 * FOR SHARE (a confirmação; a gravação da regra trava a mesma linha FOR UPDATE, então a regra não muda entre a leitura e o
 * COMMIT da confirmação).
 */
export async function regrasDosPacotes(tx: DbExecutor, empresaId: string, pacoteIds: string[], travar = false): Promise<Map<string, RegraDaSugestao>> {
  const ids = [...new Set(pacoteIds.filter((p) => UUID_CANONICO.test(p)).map((p) => p.toLowerCase()))];
  const saida = new Map<string, RegraDaSugestao>();
  if (!ids.length) return saida;
  const donos = await donosDaRegra(tx, empresaId, ids);
  if (!donos.size) return saida;
  const regras = (await tx.query<{ id: string; pacote_id: string; revisao: number }>(
    `SELECT id::text AS id, pacote_id::text AS pacote_id, revisao FROM equipe_regras WHERE empresa_id = $1::uuid AND pacote_id = ANY($2::uuid[])
      ORDER BY pacote_id${travar ? ' FOR SHARE' : ''}`, [empresaId, [...new Set(donos.values())]])).rows;
  if (!regras.length) return saida;
  const regraIds = regras.map((r) => r.id);
  const funcoes = (await tx.query<{ id: string; regra_id: string; chave: string; rotulo: string; ordem: number; minutos_antes: number; minutos_depois: number }>(
    `SELECT id::text AS id, regra_id::text AS regra_id, chave, rotulo, ordem, minutos_antes, minutos_depois FROM equipe_regra_funcoes
      WHERE empresa_id = $1::uuid AND regra_id = ANY($2::uuid[]) ORDER BY regra_id, ordem, chave`, [empresaId, regraIds])).rows;
  const faixas = (await tx.query<{ id: string; regra_id: string; de: number; ate: number }>(
    'SELECT id::text AS id, regra_id::text AS regra_id, de, ate FROM equipe_regra_faixas WHERE empresa_id = $1::uuid AND regra_id = ANY($2::uuid[]) ORDER BY regra_id, de',
    [empresaId, regraIds])).rows;
  const qtd = (await tx.query<{ faixa_id: string; funcao_id: string; quantidade: number }>(
    'SELECT faixa_id::text AS faixa_id, funcao_id::text AS funcao_id, quantidade FROM equipe_regra_faixa_funcoes WHERE empresa_id = $1::uuid AND regra_id = ANY($2::uuid[])',
    [empresaId, regraIds])).rows;
  const chavePorFuncao = new Map(funcoes.map((f) => [f.id, f.chave]));
  const ordemPorFuncao = new Map(funcoes.map((f) => [f.id, f.ordem]));
  // r2 (P3-1 do Astra): agrupa UMA vez funções e faixas por regra e quantidades por faixa (antes, cada faixa varria todas as
  // quantidades do lote).
  const funcoesPorRegra = agrupar(funcoes, (f) => f.regra_id);
  const faixasPorRegra = agrupar(faixas, (fx) => fx.regra_id);
  const qtdPorFaixa = agrupar(qtd, (q) => q.faixa_id);
  // M02-F1c.4 r2 (P3-1 do Astra): o corpo é montado uma vez por regra e reaproveitado por todas as revisões pedidas.
  const corpoPorDono = new Map(regras.map((r) => [r.pacote_id, {
    id: r.id, revisao: r.revisao,
    funcoes: (funcoesPorRegra.get(r.id) ?? []).map((f) => ({ chave: f.chave, rotulo: f.rotulo, minutosAntes: f.minutos_antes, minutosDepois: f.minutos_depois, valorCentavos: null })),
    faixas: (faixasPorRegra.get(r.id) ?? []).map((fx) => ({
      de: fx.de, ate: fx.ate,
      quantidades: [...(qtdPorFaixa.get(fx.id) ?? [])].sort((a, b) => (ordemPorFuncao.get(a.funcao_id) ?? 0) - (ordemPorFuncao.get(b.funcao_id) ?? 0))
        .map((q) => ({ chave: chavePorFuncao.get(q.funcao_id)!, quantidade: q.quantidade })),
    })),
  }]));
  for (const [pedido, dono] of donos) {
    const corpo = corpoPorDono.get(dono);
    if (corpo) saida.set(pedido, { pacoteId: pedido, ...corpo });
  }
  return saida;
}

/** Agrupa mantendo a ordem de chegada (a ordem do ORDER BY de cada consulta). */
function agrupar<T>(itens: T[], chave: (x: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of itens) { const k = chave(x); const l = m.get(k); if (l) l.push(x); else m.set(k, [x]); }
  return m;
}
