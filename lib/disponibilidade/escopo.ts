import type { DbExecutor } from "../db/contracts.ts";
import { SONDAGEM_AGENDA_UNIDADES } from "../db/sondagens-catalogo.ts";
import { AvailabilityServiceError } from "./services/errors.ts";

/**
 * Recurso de agenda (062, D1): cada unidade é um recurso exclusivo. `null` mantém o alcance anterior à 062:
 * sem empresa = toda a agenda (global); com empresa e sem unidade = todas as unidades da empresa. Escopo ausente é
 * sempre CONSERVADOR (enxerga mais ocupações, nunca menos); a palavra final é dos gatilhos do banco.
 */
export type EscopoAgenda = { empresaId: string | null; estabelecimentoId: string | null };

export const ESCOPO_GLOBAL: EscopoAgenda = Object.freeze({ empresaId: null, estabelecimentoId: null });

export type UnidadeAgenda = { id: string; codigo: string; nome: string };

/**
 * D1 P2 (03/12/2026): o que se lê do regime de unidades junto das unidades elegíveis, na mesma ida. `principalId` e
 * `principalNome` são da linha do regime (nulos fora dele): o id é o que a rota grava num bloqueio "só esta" visto da
 * principal (150) e o nome é o do seletor da tela (D-c).
 */
export type RegimeEUnidades = { emRegime: boolean; unidades: UnidadeAgenda[]; principalId: string | null; principalNome: string | null };

const FORA_DO_REGIME = { emRegime: false, principalId: null, principalNome: null } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A 062 está instalada? Lido do catálogo a cada consulta (sem cache): o mesmo código roda antes e depois da
 * migration, e nada muda de alcance enquanto ela não estiver aplicada.
 */
export async function agendaPorEscopoInstalada(db: DbExecutor): Promise<boolean> {
  return (await capacidadesDaAgenda(db)).porEscopo;
}

/**
 * U2r passo 1: a mesma ida ao banco de `agendaPorEscopoInstalada` também diz se a 139 (regime de unidades) existe.
 * Mesmo texto SQL para as duas perguntas: o executor da Agenda reaproveita a resposta e o número de idas não muda.
 */
export async function capacidadesDaAgenda(db: DbExecutor): Promise<{ porEscopo: boolean; regime: boolean }> {
  const r = await db.query<{ regime: boolean; instalada: boolean }>(SONDAGEM_AGENDA_UNIDADES);
  return { porEscopo: r.rows[0]?.instalada === true, regime: r.rows[0]?.regime === true };
}

/**
 * U2r passo 4 (I4): a empresa está no regime de várias unidades? A sondagem de sempre e, só com a 139 instalada, a função
 * do banco. Sem cache: quem chama lê no máximo uma vez por requisição, e só quando algum pedido em jogo tem unidade.
 */
export async function empresaEmRegime(db: DbExecutor, empresaId: string): Promise<boolean> {
  if (!(await capacidadesDaAgenda(db)).regime) return false;
  const r = await db.query<{ em_regime: boolean }>("SELECT public.kidmais139_em_regime($1::uuid) AS em_regime", [empresaId]);
  return r.rows[0]?.em_regime === true;
}

/**
 * Unidades ELEGÍVEIS para agenda (D6): regra única no banco, kidmais062_unidade_agendavel. Hoje só ATIVO, que a 043
 * ainda não permite (toda unidade nasce e fica SUSPENSO, sem distinguir suspensão administrativa): lista vazia e
 * agenda separada por empresa. Só chamada com a 062 instalada.
 */
export async function unidadesDaEmpresa(db: DbExecutor, empresaId: string): Promise<UnidadeAgenda[]> {
  const r = await db.query<UnidadeAgenda>(
    `SELECT id::text AS id, codigo, nome FROM public.estabelecimentos
      WHERE empresa_id = $1::uuid AND public.kidmais062_unidade_agendavel(empresa_id, id) ORDER BY nome, id`,
    [empresaId],
  );
  return r.rows;
}

/**
 * Com a 139 instalada: numa ida só, se a empresa está no regime de unidades e as unidades elegíveis SEM a principal
 * (excluída pela identidade gravada no regime, não pelo status: uma habilitação anterior ao regime continua valendo
 * para kidmais062_unidade_agendavel). Fora do regime a lista é a mesma de `unidadesDaEmpresa`, na mesma ordem.
 */
async function regimeEUnidades(db: DbExecutor, empresaId: string): Promise<RegimeEUnidades> {
  const r = await db.query<{
    em_regime: boolean; principal_id: string | null; principal_nome: string | null; id: string | null; codigo: string | null; nome: string | null;
  }>(
    `SELECT r.empresa_id IS NOT NULL AS em_regime, r.principal_id::text AS principal_id, p.nome AS principal_nome,
            u.id::text AS id, u.codigo, u.nome
       FROM (SELECT $1::uuid AS empresa_id) emp
       LEFT JOIN public.empresa_unidades_regime r ON r.empresa_id = emp.empresa_id
       LEFT JOIN public.estabelecimentos p ON p.empresa_id = r.empresa_id AND p.id = r.principal_id
       LEFT JOIN LATERAL (
         SELECT e.id, e.codigo, e.nome FROM public.estabelecimentos e
          WHERE e.empresa_id = emp.empresa_id AND public.kidmais062_unidade_agendavel(e.empresa_id, e.id)
            AND e.id IS DISTINCT FROM r.principal_id
       ) u ON true
      ORDER BY u.nome, u.id::text`,
    [empresaId],
  );
  const unidades = r.rows.filter((l) => l.id !== null).map((l) => ({ id: l.id as string, codigo: l.codigo as string, nome: l.nome as string }));
  const emRegime = r.rows[0]?.em_regime === true;
  return emRegime
    ? { emRegime, unidades, principalId: r.rows[0]?.principal_id ?? null, principalNome: r.rows[0]?.principal_nome ?? null }
    : { ...FORA_DO_REGIME, unidades };
}

/**
 * U2r passo 2: unidades elegíveis e regime com as capacidades já sondadas por quem chama (sem outra ida ao catálogo).
 * Sem a 139, a consulta de antes; com ela, uma consulta que também lê o regime (o mesmo número de idas). Só chamar com
 * a 062 instalada (cap.porEscopo).
 */
export async function unidadesComRegime(
  db: DbExecutor,
  empresaId: string,
  cap: { regime: boolean },
): Promise<RegimeEUnidades> {
  return cap.regime ? regimeEUnidades(db, empresaId) : { ...FORA_DO_REGIME, unidades: await unidadesDaEmpresa(db, empresaId) };
}

/**
 * Decisão da unidade, sem banco. Unidade pedida: precisa estar na lista. Sem unidade: no regime (139) fica nula, que no
 * banco é a principal (sem preenchimento automático da única); fora dele, a única, se houver só uma; senão a empresa
 * inteira (consulta) ou recusa (gravação com `exigirUnidade`).
 */
export function decidirUnidade(e: {
  unidades: readonly UnidadeAgenda[];
  emRegime: boolean;
  pedida?: string | null;
  exigirUnidade?: boolean;
}): string | null {
  if (e.pedida) {
    if (!e.unidades.some((u) => u.id === e.pedida)) {
      throw new AvailabilityServiceError("UNIDADE_INVALIDA", "Escolha uma unidade ativa desta empresa.", 409);
    }
    return e.pedida;
  }
  if (e.emRegime) return null;
  if (e.unidades.length === 1) return e.unidades[0].id;
  if (e.unidades.length > 1 && e.exigirUnidade) {
    throw new AvailabilityServiceError("UNIDADE_OBRIGATORIA", "Escolha a unidade da festa.", 409);
  }
  return null;
}

/**
 * Escopo da empresa COMPROVADA (Tenant Context). Unidade pedida precisa ser dela e não desativada; sem unidade:
 * a única, se houver só uma; senão a empresa inteira (consulta) ou recusa (gravação com `exigirUnidade`). Empresa no
 * regime da 139 (U2r): a principal não é pedível pelo id e, sem unidade, o escopo fica nulo (a principal), sem recusa.
 * Sem a 062 a unidade é ignorada: não há onde gravá-la e a agenda continua global.
 */
export async function escopoDaEmpresa(
  db: DbExecutor,
  empresaId: string,
  estabelecimentoId?: string | null,
  opcoes: { exigirUnidade?: boolean } = {},
): Promise<EscopoAgenda> {
  return (await escopoEUnidadesDaEmpresa(db, empresaId, estabelecimentoId, opcoes)).escopo;
}

/**
 * O mesmo escopo de `escopoDaEmpresa`, junto do que foi lido para decidi-lo (062 instalada e unidades elegíveis), para
 * a Agenda do painel não ler tudo de novo (Agenda lenta F2, 23/11/2026). Sem a 062: porEscopo false e nenhuma unidade.
 */
export async function escopoEUnidadesDaEmpresa(
  db: DbExecutor,
  empresaId: string,
  estabelecimentoId?: string | null,
  opcoes: { exigirUnidade?: boolean } = {},
): Promise<{ escopo: EscopoAgenda; porEscopo: boolean } & RegimeEUnidades> {
  const cap = await capacidadesDaAgenda(db);
  if (!cap.porEscopo) return { escopo: { empresaId, estabelecimentoId: null }, porEscopo: false, unidades: [], ...FORA_DO_REGIME };
  const lido = await unidadesComRegime(db, empresaId, cap);
  const unidade = decidirUnidade({ unidades: lido.unidades, emRegime: lido.emRegime, pedida: estabelecimentoId, exigirUnidade: opcoes.exigirUnidade });
  return { escopo: { empresaId, estabelecimentoId: unidade }, porEscopo: true, ...lido };
}

/** Escopo gravado na contratação (a remarcação herda a unidade). Sem a 062: global, como antes. */
export async function escopoDoFechamento(db: DbExecutor, fechamentoId: string): Promise<EscopoAgenda> {
  if (!(await agendaPorEscopoInstalada(db))) return ESCOPO_GLOBAL;
  const r = await db.query<{ empresa_id: string | null; estabelecimento_id: string | null }>(
    "SELECT empresa_id::text, estabelecimento_id::text FROM public.fechamentos WHERE id = $1::uuid",
    [fechamentoId],
  );
  const f = r.rows[0];
  return f ? { empresaId: f.empresa_id, estabelecimentoId: f.estabelecimento_id } : ESCOPO_GLOBAL;
}

export type AmbienteAgendaPublica = { AGENDA_PUBLICA_EMPRESA_ID?: string; AGENDA_PUBLICA_UNIDADE_ID?: string };

/**
 * Contexto da agenda pública (D4): SOMENTE configuração do servidor; nenhum identificador vindo do navegador é lido
 * aqui. Com a 062 instalada, a consulta pública exige empresa ATIVA configurada (e, se configurada, unidade elegível):
 * sem contexto ou com contexto inválido ela fica INDISPONÍVEL (503) — nunca cai na agenda de todas as empresas.
 * Sem a 062 a agenda inteira ainda é global e nada muda em relação ao comportamento anterior.
 */
export async function escopoPublico(
  conexao: () => DbExecutor,
  env: AmbienteAgendaPublica = process.env as AmbienteAgendaPublica,
): Promise<EscopoAgenda> {
  const empresaId = env.AGENDA_PUBLICA_EMPRESA_ID?.trim() || null;
  const unidadeId = env.AGENDA_PUBLICA_UNIDADE_ID?.trim() || null;
  const malConfigurada = () =>
    new AvailabilityServiceError("AGENDA_PUBLICA_INDISPONIVEL", "A agenda pública está indisponível no momento.", 503);
  if ((!empresaId && unidadeId) || (empresaId && !UUID.test(empresaId)) || (unidadeId && !UUID.test(unidadeId))) throw malConfigurada();
  const db = conexao();
  if (!(await agendaPorEscopoInstalada(db))) return ESCOPO_GLOBAL;
  if (!empresaId) {
    throw new AvailabilityServiceError(
      "AGENDA_PUBLICA_NAO_CONFIGURADA",
      "A consulta pública de datas está indisponível. Fale com a equipe para verificar a disponibilidade.",
      503,
    );
  }
  const ativa = await db.query<{ ok: boolean }>(
    "SELECT EXISTS(SELECT 1 FROM public.empresas WHERE id = $1::uuid AND status = 'ATIVA') AS ok",
    [empresaId],
  );
  if (ativa.rows[0]?.ok !== true) throw malConfigurada();
  try {
    return await escopoDaEmpresa(db, empresaId, unidadeId);
  } catch {
    throw malConfigurada();
  }
}

/**
 * Mesmo recurso: espelho de kidmais062_mesmo_recurso como a 139 a deixou, ramo a ramo e na mesma ordem. Só para testes e
 * montagem de tela. `emRegime` (obrigatório) diz se a empresa comum aos dois lados está no regime de várias unidades; só
 * é consultado no ramo em que o SQL chama kidmais139_em_regime (mesma empresa não nula nos dois lados, uma unidade nula e
 * a outra não). Quem chamar com empresa que possa estar no regime tem de ler o regime no banco (`empresaEmRegime` ou
 * `unidadesComRegime`). Com `emRegime=false`, o mesmo resultado da 062.
 */
export function mesmoRecurso(a: EscopoAgenda, b: EscopoAgenda, emRegime: boolean): boolean {
  if (a.empresaId !== null && b.empresaId !== null && a.empresaId !== b.empresaId) return false;
  if (a.estabelecimentoId !== null && b.estabelecimentoId !== null) return a.estabelecimentoId === b.estabelecimentoId;
  if (a.estabelecimentoId === null && b.estabelecimentoId === null) return true;
  if (a.empresaId !== null && a.empresaId === b.empresaId) return !emRegime;
  return true;
}

/**
 * Bloqueio alcança o escopo? Espelho de kidmais062_bloqueio_aplica como a 150 a deixou (D1). Só para testes e montagem de
 * tela. `principalDoRegime` (obrigatório) é o principal_id do regime da empresa do alvo, igual à do bloqueio, ou nulo fora
 * do regime; só é consultado quando o alvo não tem unidade e o bloqueio tem, como kidmais150_principal_ou_fora: fora do
 * regime o bloqueio de unidade alcança a consulta da empresa; no regime (o alvo nulo é a principal) só o bloqueio gravado
 * com o id da principal ("só esta" visto da principal) a alcança, nunca o de B. Quem chamar com empresa que possa estar no
 * regime tem de ler o regime no banco (`unidadesComRegime` devolve `principalId`).
 */
export function bloqueioAplica(bloqueio: EscopoAgenda, alvo: EscopoAgenda, principalDoRegime: string | null): boolean {
  return bloqueio.empresaId === null || alvo.empresaId === null
    || (bloqueio.empresaId === alvo.empresaId
      && (bloqueio.estabelecimentoId === null
        || (alvo.estabelecimentoId !== null && bloqueio.estabelecimentoId === alvo.estabelecimentoId)
        || (alvo.estabelecimentoId === null && (principalDoRegime === null || principalDoRegime === bloqueio.estabelecimentoId))));
}
