import { withTransacaoLeitura, withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { consultarSessao } from '../autenticacao/service';
import { provarTenantParaLeitura, revalidarTenant } from '../saas/provar-tenant';
import { validarAmbienteFesta } from '../festas/ambiente';
import { exigir, FestaError } from '../festas/domain';
import { podeEditarRegra, veValores } from './domain';
import { MSG_EQUIPE_INDISPONIVEL } from './lista-festas.service';
import { abrir, capacidades, schemaInstalado, type Contexto } from './service';
import { RegraInvalida, salvarRegraSchema, validarRegra, type RegraValidada } from './regra-schema';
import { catalogoCompleto, catalogoRegra } from '../db/catalogo-regra-equipe';
import { donosDaRegra } from '../db/regra-do-pacote';
import { sqlPacoteExcluido } from '../db/pacote-excluido';

/**
 * Regra de equipe por pacote (M02-F1c.1). Mesma ordem da equipe da festa: sessão (travada quando grava) → tenant comprovado
 * → 503 sem a 167 (preservado) → capacidade → catálogo da 169 conferido UMA vez, antes de qualquer SQL nas tabelas novas.
 * Sem a 169 a leitura responde "indisponível" (a F1 e a F2 seguem como hoje) e a gravação recusa com 503.
 *
 * - Empresa sempre a do vínculo autenticado; pacote de outra empresa responde igual a inexistente (404).
 * - Leitura com FESTA_CONSULTAR; valores só para a Gestão (papel REPRESENTANTE_AUTORIZADO nesta empresa).
 * - Gravação só pela Gestão: a regra inteira numa transação, exigindo a regra e a revisão que a tela viu (sem id e
 *   revisão 0 = criar) e somando 1.
 * - A regra é do pacote e vale para todas as revisões dele (M02-F1c.4, lib/db/regra-do-pacote.ts): a tela lista um item por pacote (a
 *   revisão vigente) com a regra em vigor, e gravar altera essa mesma regra, mesmo que ela tenha nascido noutra revisão.
 * - Nada aqui cria vaga, designação, convite, conta a pagar ou título. A sugestão na festa é da F1c.2.
 */

export const MSG_REGRA_INDISPONIVEL = 'A regra de equipe ainda não está disponível.';
export const MSG_REGRA_ALTERADA = 'A regra deste pacote foi alterada por outra operação. Atualize a tela.';
export const MSG_SO_GESTAO_REGRA = 'Somente a Gestão altera a regra de equipe.';
export const MSG_PACOTE_NAO_ENCONTRADO = 'Pacote não encontrado.';
export const MSG_FAIXAS_SOBREPOSTAS = 'As faixas de convidados se sobrepõem. Cada número de convidados cabe em uma faixa só.';

/**
 * Catálogo da 169: as quatro tabelas e a proteção contra faixas sobrepostas. Uma consulta, antes de tocar as tabelas.
 * r3 (P3 do Astra): a mesma verificação da exclusão de pacote (lib/db/catalogo-regra-equipe.ts).
 */
export async function regraInstalada(tx: DbExecutor) {
  return catalogoCompleto(await catalogoRegra(tx));
}

export type PacoteDaRegra = { id: string; nome: string; codigo: string | null; ativo: boolean; temRegra: boolean; revisao: number; faixas: number };

async function pacotesDaEmpresa(tx: DbExecutor, empresaId: string) {
  const pacotes = (await tx.query<Pick<PacoteDaRegra, 'id' | 'nome' | 'codigo' | 'ativo'>>(`SELECT p.id::text AS id, p.nome, p.codigo, p.ativo
    FROM pacotes p
    WHERE p.empresa_id = $1::uuid AND p.vigente AND p.arquivado_em IS NULL
    ORDER BY p.ativo DESC, p.ordem_exibicao, p.nome, p.id`, [empresaId])).rows;
  // r2 (P2-2 do Astra): sem teto. Todo pacote vigente da empresa precisa aparecer para ganhar regra; o volume é o do
  // catálogo de um buffet (dezenas), e a ordem termina no id para ser estável.
  const donos = await donosDaRegra(tx, empresaId, pacotes.map((p) => p.id));
  const regras = new Map((await tx.query<{ pacote_id: string; revisao: number; faixas: number }>(`SELECT r.pacote_id::text AS pacote_id, r.revisao,
      (SELECT count(*)::int FROM equipe_regra_faixas f WHERE f.empresa_id = r.empresa_id AND f.regra_id = r.id) AS faixas
    FROM equipe_regras r WHERE r.empresa_id = $1::uuid AND r.pacote_id = ANY($2::uuid[])`, [empresaId, [...donos.values()]])).rows.map((r) => [r.pacote_id, r]));
  return pacotes.map((p): PacoteDaRegra => {
    const r = regras.get(donos.get(p.id) ?? '');
    return { ...p, temRegra: !!r, revisao: r?.revisao ?? 0, faixas: r?.faixas ?? 0 };
  });
}

/** UUID canônico (8-4-4-4-12). Outro texto responde como pacote inexistente, sem chegar ao ::uuid (r2, P3-3 do Astra). */
const UUID_CANONICO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Pacote excluído (D-EX-1) responde como inexistente: uma aba antiga não muda a regra das festas das revisões anteriores. */
async function pacoteNoTenant(tx: DbExecutor, empresaId: string, pacoteId: string) {
  if (!UUID_CANONICO.test(pacoteId)) return undefined;
  return (await tx.query<{ id: string; nome: string; ativo: boolean }>(
    `SELECT id::text AS id, nome, ativo FROM pacotes WHERE id = $1::uuid AND empresa_id = $2::uuid AND NOT ${sqlPacoteExcluido('pacotes')}`, [pacoteId, empresaId])).rows[0];
}

type RegraLida = RegraValidada & { regraId: string; revisao: number; atualizadoEm: string | null };

async function lerRegra(tx: DbExecutor, empresaId: string, pacoteId: string, gestao: boolean): Promise<RegraLida | null> {
  const dono = (await donosDaRegra(tx, empresaId, [pacoteId])).get(pacoteId);
  if (!dono) return null;
  const r = (await tx.query<{ id: string; revisao: number; atualizado_em: string }>(
    'SELECT id, revisao, atualizado_em::text FROM equipe_regras WHERE empresa_id = $1::uuid AND pacote_id = $2::uuid', [empresaId, dono])).rows[0];
  if (!r) return null;
  const funcoes = (await tx.query<{ id: string; chave: string; rotulo: string; ordem: number; minutos_antes: number; minutos_depois: number; valor_centavos: string | null }>(
    `SELECT id, chave, rotulo, ordem, minutos_antes, minutos_depois, valor_centavos FROM equipe_regra_funcoes
      WHERE empresa_id = $1::uuid AND regra_id = $2::uuid ORDER BY ordem, chave`, [empresaId, r.id])).rows;
  const faixas = (await tx.query<{ id: string; de: number; ate: number }>(
    'SELECT id, de, ate FROM equipe_regra_faixas WHERE empresa_id = $1::uuid AND regra_id = $2::uuid ORDER BY de', [empresaId, r.id])).rows;
  const qtd = (await tx.query<{ faixa_id: string; funcao_id: string; quantidade: number }>(
    'SELECT faixa_id, funcao_id, quantidade FROM equipe_regra_faixa_funcoes WHERE empresa_id = $1::uuid AND regra_id = $2::uuid', [empresaId, r.id])).rows;
  const chavePorId = new Map(funcoes.map((f) => [f.id, f.chave]));
  const ordemPorChave = new Map(funcoes.map((f) => [f.chave, f.ordem]));
  return {
    regraId: r.id, revisao: r.revisao, atualizadoEm: r.atualizado_em,
    funcoes: funcoes.map((f) => ({
      chave: f.chave, rotulo: f.rotulo, ordem: f.ordem, minutosAntes: f.minutos_antes, minutosDepois: f.minutos_depois,
      // Valores só para a Gestão: para os demais o campo nem sai do servidor com número.
      valorCentavos: gestao && f.valor_centavos !== null ? Number(f.valor_centavos) : null,
    })),
    faixas: faixas.map((fx) => ({
      de: fx.de, ate: fx.ate,
      quantidades: qtd.filter((q) => q.faixa_id === fx.id).map((q) => ({ chave: chavePorId.get(q.funcao_id)!, quantidade: q.quantidade }))
        .sort((a, b) => (ordemPorChave.get(a.chave) ?? 0) - (ordemPorChave.get(b.chave) ?? 0)),
    })),
  };
}

/**
 * Abertura das LEITURAS (r2, P3-7 do Astra): mesma ordem da página Equipes da F1b (lista-festas.service.ts) — ambiente →
 * sessão sem trava → prova de tenant sem trava → 503 sem a 167 → FESTA_CONSULTAR —, tudo dentro de withTransacaoLeitura
 * (REPEATABLE READ READ ONLY). Abrir a regra não serializa com outra tela da mesma empresa nem espera trava de empresa.
 */
async function abrirLeitura(tx: DbExecutor, ctx: Contexto) {
  await validarAmbienteFesta(tx);
  const s = await consultarSessao(ctx.token, tx, false);
  const tenant = await provarTenantParaLeitura(tx, s, ctx.empresaSolicitada);
  exigir(await schemaInstalado(tx), MSG_EQUIPE_INDISPONIVEL, 503);
  const caps = (await tx.query<{ capacidade: string }>('SELECT capacidade FROM festa_membership_capacidades WHERE membership_id=$1 AND empresa_id=$2 AND revogado_em IS NULL',
    [tenant.membershipId, tenant.empresaComprovada])).rows.map((r) => r.capacidade);
  exigir(caps.includes('FESTA_CONSULTAR'), 'Capacidade necessária: FESTA_CONSULTAR.', 403);
  return { tenant, gestao: veValores(tenant.papelAtual), podeEditar: podeEditarRegra(tenant.papelAtual) };
}

/** Lista dos pacotes vigentes da empresa com a situação da regra. Sem a 169: { disponivel: false } e nada mais. */
export async function consultarRegras(ctx: Contexto) {
  return withTransacaoLeitura(async (tx) => {
    const { tenant, gestao, podeEditar } = await abrirLeitura(tx, ctx);
    if (!(await regraInstalada(tx))) return { disponivel: false as const, podeEditar: false, veValores: gestao, pacotes: [] };
    const pacotes = await pacotesDaEmpresa(tx, tenant.empresaComprovada);
    return { disponivel: true as const, podeEditar, veValores: gestao, pacotes };
  });
}

/** Regra de um pacote da empresa (null quando o pacote ainda não tem regra). */
export async function consultarRegra(pacoteId: string, ctx: Contexto) {
  return withTransacaoLeitura(async (tx) => {
    const { tenant, gestao, podeEditar } = await abrirLeitura(tx, ctx);
    if (!(await regraInstalada(tx))) return { disponivel: false as const, podeEditar: false, veValores: gestao, pacote: null, regra: null };
    const pacote = await pacoteNoTenant(tx, tenant.empresaComprovada, pacoteId);
    exigir(pacote, MSG_PACOTE_NAO_ENCONTRADO, 404);
    const regra = await lerRegra(tx, tenant.empresaComprovada, pacote.id, gestao);
    return { disponivel: true as const, podeEditar, veValores: gestao, pacote, regra };
  });
}

/** Grava a regra inteira do pacote. Regra ou revisão diferente da vista (ou regra criada por outra tela) → 409. */
export async function salvarRegra(raw: unknown, ctx: Contexto) {
  const i = salvarRegraSchema.parse(raw);
  let regra: RegraValidada;
  try { regra = validarRegra(i); } catch (e) { if (e instanceof RegraInvalida) throw new FestaError(e.message, 400); throw e; }
  return withTransaction(async (tx) => {
    const { s, tenant } = await abrir(tx, ctx, true);
    const caps = await capacidades(tx, tenant);
    exigir(caps.includes('FESTA_CONSULTAR'), 'Capacidade necessária: FESTA_CONSULTAR.', 403);
    exigir(podeEditarRegra(tenant.papelAtual), MSG_SO_GESTAO_REGRA, 403);
    exigir(await regraInstalada(tx), MSG_REGRA_INDISPONIVEL, 503);
    const empresaId = tenant.empresaComprovada;
    const pacote = await pacoteNoTenant(tx, empresaId, i.pacoteId);
    exigir(pacote, MSG_PACOTE_NAO_ENCONTRADO, 404);
    // A regra em vigor do pacote pode estar noutra revisão: altera essa, nunca cria uma segunda. A trava da empresa (abrir) já
    // serializa as gravações da mesma empresa, então a resposta não muda até a linha ser travada.
    const dono = (await donosDaRegra(tx, empresaId, [pacote.id])).get(pacote.id) ?? pacote.id;
    const atual = (await tx.query<{ id: string; revisao: number }>(
      'SELECT id, revisao FROM equipe_regras WHERE empresa_id = $1::uuid AND pacote_id = $2::uuid FOR UPDATE', [empresaId, dono])).rows[0];
    let regraId: string, revisao: number;
    if (!atual) {
      exigir(!i.regraId && i.revisao === 0, MSG_REGRA_ALTERADA, 409);
      const criada = (await tx.query<{ id: string; revisao: number }>(`INSERT INTO equipe_regras (empresa_id, pacote_id, criado_por, atualizado_por)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid) ON CONFLICT (empresa_id, pacote_id) DO NOTHING RETURNING id, revisao`, [empresaId, pacote.id, s.usuario_id])).rows[0];
      exigir(criada, MSG_REGRA_ALTERADA, 409);
      regraId = criada.id; revisao = criada.revisao;
    } else {
      // r2 (P2-2 do Astra): a regra em vigor pode ter passado a ser outra, com o mesmo número de revisão.
      exigir(atual.id === i.regraId && atual.revisao === i.revisao, MSG_REGRA_ALTERADA, 409);
      await tx.query('DELETE FROM equipe_regra_faixa_funcoes WHERE empresa_id = $1::uuid AND regra_id = $2::uuid', [empresaId, atual.id]);
      await tx.query('DELETE FROM equipe_regra_faixas WHERE empresa_id = $1::uuid AND regra_id = $2::uuid', [empresaId, atual.id]);
      await tx.query('DELETE FROM equipe_regra_funcoes WHERE empresa_id = $1::uuid AND regra_id = $2::uuid', [empresaId, atual.id]);
      revisao = (await tx.query<{ revisao: number }>(`UPDATE equipe_regras SET revisao = revisao + 1, atualizado_por = $3::uuid, atualizado_em = clock_timestamp()
        WHERE id = $1::uuid AND empresa_id = $2::uuid RETURNING revisao`, [atual.id, empresaId, s.usuario_id])).rows[0].revisao;
      regraId = atual.id;
    }
    const idPorChave = new Map<string, string>();
    for (const f of regra.funcoes) {
      const id = (await tx.query<{ id: string }>(`INSERT INTO equipe_regra_funcoes (empresa_id, regra_id, chave, rotulo, ordem, minutos_antes, minutos_depois, valor_centavos)
        VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8) RETURNING id`, [empresaId, regraId, f.chave, f.rotulo, f.ordem, f.minutosAntes, f.minutosDepois, f.valorCentavos])).rows[0].id;
      idPorChave.set(f.chave, id);
    }
    for (const fx of regra.faixas) {
      let faixaId: string;
      try {
        faixaId = (await tx.query<{ id: string }>('INSERT INTO equipe_regra_faixas (empresa_id, regra_id, de, ate) VALUES ($1::uuid, $2::uuid, $3, $4) RETURNING id',
          [empresaId, regraId, fx.de, fx.ate])).rows[0].id;
      } catch (e) {
        if ((e as { code?: string }).code === '23P01') throw new FestaError(MSG_FAIXAS_SOBREPOSTAS, 409);
        throw e;
      }
      for (const q of fx.quantidades) {
        await tx.query(`INSERT INTO equipe_regra_faixa_funcoes (empresa_id, regra_id, faixa_id, funcao_id, quantidade)
          VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5)`, [empresaId, regraId, faixaId, idPorChave.get(q.chave), q.quantidade]);
      }
    }
    await revalidarTenant(tx, tenant);
    return { pacoteId: pacote.id, revisao };
  });
}
