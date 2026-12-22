import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import type { SessaoAdmin } from '../autenticacao/service';
import { revalidarTenant, type TenantComprovado } from '../saas/provar-tenant';
import { exigir, FestaError } from '../festas/domain';
import { contrato as contratoDaFesta } from '../festas/repository';
import { veValores } from '../equipe/domain';
import { abrir as abrirEquipe, autorizar, capacidades, festaNoTenant, hash, MSG_SO_GESTAO_VALOR, type Contexto } from '../equipe/service';
import { comandoFornecedorSchema, comandoFornecimentoSchema, termoDeBusca, type Situacao } from './schema';

/**
 * Fornecedores da festa (M02-F6). Mesma ordem da equipe: sessão (travada quando escreve) → tenant comprovado (a empresa vem
 * sempre do vínculo autenticado) → 172 instalada (catálogo, antes de qualquer SQL nas tabelas novas) → capacidade → posse da
 * festa → trava do contrato → repetição → tela antiga → ação + evento no mesmo tx → revalidarTenant.
 *
 * - Identificador de outra empresa responde igual a inexistente (404 com a mesma mensagem).
 * - Valor combinado só para a Gestão: quem só opera não recebe, não grava e não sobrescreve.
 * - Só informativo: nada aqui cria ou altera conta a pagar, saída, margem ou título (financeiro é a F4).
 */

export const MSG_NAO_DISPONIVEL = 'Os fornecedores ainda não estão disponíveis.';
export const MSG_TELA_ANTIGA_FORNECEDOR = 'Este fornecedor foi alterado por outra operação. Atualize a tela.';
export const MSG_TELA_ANTIGA_FORNECIMENTO = 'Este item foi alterado por outra operação. Atualize a tela.';
export const MSG_FORNECEDOR_NAO_ENCONTRADO = 'Fornecedor não encontrado.';
export const MSG_ITEM_NAO_ENCONTRADO = 'Item não encontrado.';
export const MSG_FORNECEDOR_INATIVO = 'Este fornecedor está inativo. Reative o cadastro antes de vincular.';

export async function fornecedoresInstalados(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>(`SELECT to_regclass('public.fornecedores') IS NOT NULL AND to_regclass('public.festa_fornecimentos') IS NOT NULL
    AND to_regclass('public.fornecedor_eventos') IS NOT NULL AS ok`)).rows[0]?.ok === true;
}

/** Sessão e tenant pela abertura da equipe (sem exigir as tabelas da equipe), depois a 172 no catálogo. */
async function abrir(tx: DbExecutor, ctx: Contexto, lock: boolean) {
  const r = await abrirEquipe(tx, ctx, lock, false);
  exigir(await fornecedoresInstalados(tx), MSG_NAO_DISPONIVEL, 503);
  return r;
}

async function evento(tx: DbExecutor, e: { empresaId: string; festaId: string | null; fornecimentoId: string | null; fornecedorId: string; tipo: string;
  usuarioId: string; chave: string; payloadHash: string; dados: Record<string, unknown>; valores?: Record<string, unknown> | null }) {
  await tx.query(`INSERT INTO fornecedor_eventos(empresa_id,festa_id,fornecimento_id,fornecedor_id,tipo,usuario_id,chave_idempotencia,payload_hash,dados,valores)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb)`,
  [e.empresaId, e.festaId, e.fornecimentoId, e.fornecedorId, e.tipo, e.usuarioId, e.chave, e.payloadHash, JSON.stringify(e.dados),
    e.valores ? JSON.stringify(e.valores) : null]);
}

/** Repetição: mesma chave na mesma empresa, mesmo comando e mesmo usuário devolve o resultado gravado; senão recusa. */
async function repeticao(tx: DbExecutor, empresaId: string, chave: string, payloadHash: string, s: SessaoAdmin, festaId: string | null) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('kidmais:fornecedores:' || $1::text || ':' || $2::text, 0))", [empresaId, chave]);
  const e = (await tx.query<{ payload_hash: string; usuario_id: string; festa_id: string | null; dados: { resultado?: unknown } }>(
    'SELECT payload_hash,usuario_id,festa_id,dados FROM fornecedor_eventos WHERE empresa_id=$1::uuid AND chave_idempotencia=$2::uuid', [empresaId, chave])).rows[0];
  if (!e) return null;
  exigir(e.payload_hash === payloadHash && e.usuario_id === s.usuario_id && e.festa_id === festaId, 'Chave já utilizada com outro comando.');
  return (e.dados.resultado ?? {}) as Record<string, unknown>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Cadastro de fornecedores (por empresa)
// ---------------------------------------------------------------------------------------------------------------------

type FornecedorLinha = { id: string; nome: string; servicos: string[]; telefone: string; email: string | null; observacoes: string | null; ativo: boolean; revisao: number };
const COLUNAS_FORNECEDOR = 'fo.id,fo.nome,fo.servicos,fo.telefone,fo.email,fo.observacoes,fo.ativo,fo.revisao';
const fornecedorSaida = (f: FornecedorLinha) => ({ id: f.id, nome: f.nome, servicos: f.servicos, telefone: f.telefone, email: f.email,
  observacoes: f.observacoes ?? '', ativo: f.ativo, revisao: f.revisao });

export const LIMITE_LISTA = 200;
export const LIMITE_DISPONIVEIS = 500;

async function listarFornecedores(tx: DbExecutor, empresaId: string, filtro: { busca?: string | null; incluirInativos?: boolean }, limite = LIMITE_LISTA) {
  const { padrao: busca, digitos } = termoDeBusca(filtro.busca);
  return (await tx.query<FornecedorLinha>(`SELECT ${COLUNAS_FORNECEDOR} FROM fornecedores fo
    WHERE fo.empresa_id=$1::uuid AND ($2::boolean OR fo.ativo)
      AND ($3::text='' OR fo.nome ILIKE '%'||$3||'%' OR EXISTS(SELECT 1 FROM unnest(fo.servicos) s WHERE s ILIKE '%'||$3||'%')
        OR ($4::text<>'' AND fo.telefone LIKE '%'||$4||'%'))
    ORDER BY fo.ativo DESC,fo.nome,fo.id LIMIT $5`, [empresaId, !!filtro.incluirInativos, busca, digitos, limite])).rows;
}

export async function consultarFornecedores(ctx: Contexto, filtro: { busca?: string | null; incluirInativos?: boolean } = {}) {
  return withTransaction(async tx => {
    const { tenant } = await abrir(tx, ctx, false);
    const caps = await capacidades(tx, tenant);
    exigir(caps.includes('FESTA_CONSULTAR'), 'Capacidade necessária: FESTA_CONSULTAR.', 403);
    const linhas = await listarFornecedores(tx, tenant.empresaComprovada, filtro, LIMITE_LISTA + 1);
    await revalidarTenant(tx, tenant);
    return { total: Math.min(linhas.length, LIMITE_LISTA), mais: linhas.length > LIMITE_LISTA, podeOperar: caps.includes('FESTA_OPERAR'),
      fornecedores: linhas.slice(0, LIMITE_LISTA).map(fornecedorSaida) };
  });
}

export async function comandarFornecedor(raw: unknown, ctx: Contexto) {
  const i = comandoFornecedorSchema.parse(raw);
  return withTransaction(async tx => {
    const { s, tenant } = await abrir(tx, ctx, true);
    await autorizar(tx, tenant, 'FESTA_OPERAR');
    const empresaId = tenant.empresaComprovada;
    const payloadHash = hash({ alvo: 'fornecedor', ...i });
    const replay = await repeticao(tx, empresaId, i.chave, payloadHash, s, null);
    if (replay) { await revalidarTenant(tx, tenant); return replay; }
    const base = { empresaId, festaId: null, fornecimentoId: null, usuarioId: s.usuario_id, chave: i.chave, payloadHash };
    const cadastro = { nome: i.nome, servicos: i.servicos, telefone: i.telefone, email: i.email, observacoes: i.observacoes, ativo: i.ativo };
    if (i.acao === 'criar') {
      const f = (await tx.query<{ id: string; revisao: number }>(`INSERT INTO fornecedores(empresa_id,nome,servicos,telefone,email,observacoes,ativo,criado_por)
        VALUES($1,$2,$3::text[],$4,$5,$6,$7,$8) RETURNING id,revisao`, [empresaId, i.nome, i.servicos, i.telefone, i.email, i.observacoes, i.ativo, s.usuario_id])).rows[0];
      const resultado = { fornecedorId: f.id, revisao: f.revisao };
      await evento(tx, { ...base, fornecedorId: f.id, tipo: 'FORNECEDOR_CRIADO', dados: { depois: cadastro, resultado } });
      await revalidarTenant(tx, tenant);
      return resultado;
    }
    const antes = (await tx.query<FornecedorLinha>(`SELECT ${COLUNAS_FORNECEDOR} FROM fornecedores fo WHERE fo.id=$1::uuid AND fo.empresa_id=$2::uuid FOR UPDATE`,
      [i.id, empresaId])).rows[0];
    exigir(antes, MSG_FORNECEDOR_NAO_ENCONTRADO, 404);
    exigir(antes.revisao === i.revisao, MSG_TELA_ANTIGA_FORNECEDOR);
    // Só o cadastro muda: os itens já vinculados às festas guardam o próprio texto e valor e nunca são tocados aqui.
    const f = (await tx.query<{ revisao: number }>(`UPDATE fornecedores SET nome=$3,servicos=$4::text[],telefone=$5,email=$6,observacoes=$7,ativo=$8,
      revisao=revisao+1,atualizado_em=clock_timestamp() WHERE id=$1 AND empresa_id=$2 RETURNING revisao`,
    [antes.id, empresaId, i.nome, i.servicos, i.telefone, i.email, i.observacoes, i.ativo])).rows[0];
    const resultado = { fornecedorId: antes.id, revisao: f.revisao };
    const { id: _id, revisao: _r, ...antesCadastro } = antes; void _id; void _r;
    await evento(tx, { ...base, fornecedorId: antes.id, tipo: 'FORNECEDOR_ATUALIZADO', dados: { antes: antesCadastro, depois: cadastro, resultado } });
    await revalidarTenant(tx, tenant);
    return resultado;
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Fornecedores da festa
// ---------------------------------------------------------------------------------------------------------------------

type FornecimentoLinha = { id: string; fornecedor_id: string; nome: string; telefone: string; email: string | null; fornecedor_ativo: boolean;
  item: string; valor_centavos: number | null; situacao: Situacao; observacao: string | null; revisao: number };
const COLUNAS_FORNECIMENTO = `x.id,x.fornecedor_id,fo.nome,fo.telefone,fo.email,fo.ativo AS fornecedor_ativo,x.item,x.valor_centavos::int AS valor_centavos,
  x.situacao,x.observacao,x.revisao`;

/** Soma do que não foi cancelado e tem valor; quantos itens vigentes ainda estão sem valor. Só para a Gestão. */
export function combinado(itens: { situacao: Situacao; valorCentavos: number | null }[]) {
  const vigentes = itens.filter(i => i.situacao !== 'CANCELADO');
  return { totalCentavos: vigentes.reduce((t, i) => t + (i.valorCentavos ?? 0), 0), semValor: vigentes.filter(i => i.valorCentavos === null).length };
}

export async function consultarFornecedoresDaFesta(festaId: string, ctx: Contexto) {
  return withTransaction(async tx => {
    const { tenant } = await abrir(tx, ctx, false);
    const caps = await capacidades(tx, tenant);
    exigir(caps.includes('FESTA_CONSULTAR'), 'Capacidade necessária: FESTA_CONSULTAR.', 403);
    const empresaId = tenant.empresaComprovada, gestao = veValores(tenant.papelAtual);
    const f = await festaNoTenant(tx, empresaId, festaId);
    exigir(f, 'Festa não encontrada.', 404);
    const c = await contratoDaFesta(tx, f.contrato_id);
    const cancelada = c.status === 'CANCELADO', removida = !!f.invalidada_em;
    const podeOperar = caps.includes('FESTA_OPERAR') && !cancelada && !removida;
    const linhas = (await tx.query<FornecimentoLinha>(`SELECT ${COLUNAS_FORNECIMENTO} FROM festa_fornecimentos x
      JOIN fornecedores fo ON fo.empresa_id=x.empresa_id AND fo.id=x.fornecedor_id
      WHERE x.empresa_id=$1::uuid AND x.festa_id=$2::uuid ORDER BY x.criado_em,x.id`, [empresaId, festaId])).rows;
    const itens = linhas.map(l => ({
      id: l.id, revisao: l.revisao, item: l.item, situacao: l.situacao, observacao: l.observacao ?? '',
      fornecedor: { id: l.fornecedor_id, nome: l.nome, telefone: l.telefone, email: l.email, ativo: l.fornecedor_ativo },
      ...(gestao ? { valorCentavos: l.valor_centavos } : {}),
    }));
    // "em" em ISO UTC (mesma razão da equipe: o texto do Postgres não é lido igual por todo navegador).
    const eventos = (await tx.query<{ tipo: string; criado_em: string; usuario: string | null; fornecimento_id: string | null; dados: Record<string, unknown>; valores: Record<string, unknown> | null }>(
      `SELECT e.tipo,to_char(e.criado_em AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS criado_em,u.nome AS usuario,e.fornecimento_id,e.dados,e.valores
        FROM fornecedor_eventos e LEFT JOIN usuarios_administrativos u ON u.id=e.usuario_id
        WHERE e.empresa_id=$1::uuid AND e.festa_id=$2::uuid ORDER BY e.criado_em,e.id`, [empresaId, festaId])).rows
      .map(e => { const { resultado: _r, ...dados } = e.dados; void _r; return { tipo: e.tipo, em: e.criado_em, usuario: e.usuario, itemId: e.fornecimento_id, dados, ...(gestao ? { valores: e.valores } : {}) }; });
    // Quem pode operar escolhe entre os fornecedores ativos da empresa (vínculo novo nunca aponta para inativo). Passando do
    // limite, `disponiveisMais` avisa a tela, que então procura pelo cadastro (busca por nome, serviço ou telefone).
    const ativos = podeOperar ? await listarFornecedores(tx, empresaId, {}, LIMITE_DISPONIVEIS + 1) : [];
    const disponiveis = ativos.slice(0, LIMITE_DISPONIVEIS).map(fornecedorSaida), disponiveisMais = ativos.length > LIMITE_DISPONIVEIS;
    await revalidarTenant(tx, tenant);
    return {
      festaId, cancelada, removida, podeOperar, veValores: gestao, itens, disponiveis, disponiveisMais, eventos,
      ...(gestao ? { combinado: combinado(linhas.map(l => ({ situacao: l.situacao, valorCentavos: l.valor_centavos }))) } : {}),
    };
  });
}

type Ambito = { tx: DbExecutor; s: SessaoAdmin; tenant: TenantComprovado; gestao: boolean; festaId: string; chave: string; payloadHash: string };

export async function comandarFornecimentoDaFesta(festaId: string, raw: unknown, ctx: Contexto) {
  const i = comandoFornecimentoSchema.parse(raw);
  return withTransaction(async tx => {
    const { s, tenant } = await abrir(tx, ctx, true);
    await autorizar(tx, tenant, 'FESTA_OPERAR');
    const empresaId = tenant.empresaComprovada, gestao = veValores(tenant.papelAtual);
    const pre = await festaNoTenant(tx, empresaId, festaId);
    exigir(pre, 'Festa não encontrada.', 404);
    // Mesma ordem de travas do cancelamento e das Festas: fechamento → contrato (o cancelamento não corre junto).
    const c = await contratoDaFesta(tx, pre.contrato_id, true);
    const f = await festaNoTenant(tx, empresaId, festaId);
    exigir(f, 'Festa não encontrada.', 404);
    const payloadHash = hash({ alvo: 'fornecimento', festaId, ...i });
    const replay = await repeticao(tx, empresaId, i.chave, payloadHash, s, festaId);
    if (replay) { await revalidarTenant(tx, tenant); return replay; }
    exigir(!f.invalidada_em, 'Esta Festa foi removida e permanece somente para consulta.');
    exigir(c.status !== 'CANCELADO', 'Contratação cancelada: Festa disponível somente para consulta.');
    if (!gestao && i.valorCentavos !== undefined) throw new FestaError(MSG_SO_GESTAO_VALOR, 403);
    const resultado = await executar({ tx, s, tenant, gestao, festaId, chave: i.chave, payloadHash }, i);
    await revalidarTenant(tx, tenant);
    return resultado;
  });
}

async function executar(a: Ambito, i: ReturnType<typeof comandoFornecimentoSchema.parse>) {
  const { tx, s, tenant, gestao, festaId } = a;
  const empresaId = tenant.empresaComprovada;
  const base = { empresaId, festaId, usuarioId: s.usuario_id, chave: a.chave, payloadHash: a.payloadHash };
  if (i.acao === 'vincular') {
    const fo = (await tx.query<{ id: string; nome: string; ativo: boolean }>('SELECT id,nome,ativo FROM fornecedores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR SHARE',
      [i.fornecedorId, empresaId])).rows[0];
    exigir(fo, MSG_FORNECEDOR_NAO_ENCONTRADO, 404);
    exigir(fo.ativo, MSG_FORNECEDOR_INATIVO);
    const valor = gestao ? (i.valorCentavos ?? null) : null;
    const x = (await tx.query<{ id: string; revisao: number }>(`INSERT INTO festa_fornecimentos(empresa_id,festa_id,fornecedor_id,item,valor_centavos,situacao,observacao,criado_por)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,revisao`, [empresaId, festaId, fo.id, i.item, valor, i.situacao, i.observacao, s.usuario_id])).rows[0];
    const resultado = { itemId: x.id, revisao: x.revisao };
    await evento(tx, { ...base, fornecimentoId: x.id, fornecedorId: fo.id, tipo: 'FORNECIMENTO_CRIADO',
      dados: { fornecedor: fo.nome, depois: { item: i.item, situacao: i.situacao, observacao: i.observacao }, resultado },
      valores: valor !== null ? { depois: valor } : null });
    return resultado;
  }
  const antes = (await tx.query<FornecimentoLinha>(`SELECT ${COLUNAS_FORNECIMENTO} FROM festa_fornecimentos x
    JOIN fornecedores fo ON fo.empresa_id=x.empresa_id AND fo.id=x.fornecedor_id
    WHERE x.id=$1::uuid AND x.empresa_id=$2::uuid AND x.festa_id=$3::uuid FOR UPDATE OF x`, [i.id, empresaId, festaId])).rows[0];
  exigir(antes, MSG_ITEM_NAO_ENCONTRADO, 404);
  exigir(antes.revisao === i.revisao, MSG_TELA_ANTIGA_FORNECIMENTO);
  const mudaValor = gestao && i.valorCentavos !== undefined && i.valorCentavos !== antes.valor_centavos;
  const x = (await tx.query<{ revisao: number }>(`UPDATE festa_fornecimentos SET item=$3,situacao=$4,observacao=$5,
    valor_centavos=CASE WHEN $6 THEN $7::bigint ELSE valor_centavos END,revisao=revisao+1,atualizado_em=clock_timestamp()
    WHERE id=$1 AND empresa_id=$2 RETURNING revisao`, [antes.id, empresaId, i.item, i.situacao, i.observacao, mudaValor, mudaValor ? i.valorCentavos : null])).rows[0];
  const resultado = { itemId: antes.id, revisao: x.revisao };
  await evento(tx, { ...base, fornecimentoId: antes.id, fornecedorId: antes.fornecedor_id, tipo: 'FORNECIMENTO_ATUALIZADO', dados: {
    fornecedor: antes.nome,
    antes: { item: antes.item, situacao: antes.situacao, observacao: antes.observacao }, depois: { item: i.item, situacao: i.situacao, observacao: i.observacao }, resultado,
  }, valores: mudaValor ? { antes: antes.valor_centavos, depois: i.valorCentavos ?? null } : null });
  return resultado;
}

export { FestaError };
