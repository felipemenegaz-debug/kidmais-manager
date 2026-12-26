import type { DbExecutor } from '../db/contracts';
import { aceitesInstalados, revogarOfertasDoPrestador } from './aceite-vigencia';
import { FUSO } from './domain';
import { evento, schemaInstalado } from './service';
import { SQL_DADOS_REMOVIDOS } from './remocao-marcador';
import { agoraDoBanco, existe, limparPessoa, situacao, travarVagasDaPessoa } from './remocao-dados';
import { escalaNaoTerminou, MESES_SEM_TRABALHO, NOME_REMOVIDO } from './remocao-dados-regra';

/**
 * Limpeza por prazo dos dados dos profissionais (D-EF-8). A regra é a do aviso de privacidade publicado:
 * - quem trabalhou, ou tem compensação combinada: 5 anos depois da última dessas festas. Vale também para o nome que ficou guardado de
 *   quem já teve os dados removidos a pedido;
 * - quem nunca trabalhou: 12 meses depois do último convite (oferta, escala direta ou link do aplicativo) ou, sem convite, do cadastro.
 *
 * Não tem volta, então, na dúvida, o cadastro fica: ninguém sai com menos de 12 meses de cadastro, nem quem está escalado, reservado ou
 * convidado para festa que não terminou, nem quem usa o aplicativo. Nesses casos a rotina tenta de novo no dia seguinte.
 *
 * Cada pessoa sai numa transação própria, sempre pelo par empresa e cadastro. As travas são as da remoção a pedido (vagas por id →
 * cadastro), e a decisão é tomada de novo com tudo preso. A limpeza é a mesma (limparPessoa). O evento fica sem autor, com origem PRAZO,
 * o que exige a 185. A reserva antiga em festa terminada continua na lista, já sem o nome.
 * No modo "contar" a leitura é numa transação somente leitura: o banco recusa qualquer escrita.
 */
export type ModoLimpeza = 'contar' | 'apagar';
export type Decisao = 'NO_PRAZO' | 'ESCALADO' | 'CONVITE_ABERTO' | 'NO_APLICATIVO' | 'NUNCA_TRABALHOU' | 'TRABALHOU';
const VENCIDO: ReadonlySet<Decisao> = new Set(['NUNCA_TRABALHOU', 'TRABALHOU']);
type Alvo = { empresa_id: string; id: string };
type Transacao = <T>(fn: (tx: DbExecutor) => Promise<T>) => Promise<T>;

export const LOTE = 200;
export const MAX_LOTES = 25;
const MOTIVO_CONVITE = 'O cadastro do profissional foi removido.';

/** A 185 está no banco: o evento da limpeza pode ficar sem autor. */
export async function limpezaInstalada(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>(`SELECT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('public.festa_equipe_eventos') AND conname='kidmais185_eventos_autor_check' AND convalidated)
    AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.festa_equipe_eventos') AND attname='usuario_id' AND NOT attnotnull) AS ok`)).rows[0]?.ok === true;
}

/** Cadastros com pelo menos 12 meses que ainda têm o que limpar, de todas as empresas, por id. */
async function candidatos(tx: DbExecutor, depois: string | null, limite: number) {
  return (await tx.query<Alvo>(`SELECT p.empresa_id,p.id FROM prestadores p WHERE ($1::uuid IS NULL OR p.id>$1::uuid)
      AND p.criado_em AT TIME ZONE '${FUSO}' + make_interval(months => $2::int) <= clock_timestamp() AT TIME ZONE '${FUSO}'
      AND NOT (NOT p.ativo AND p.nome=$3 AND ${SQL_DADOS_REMOVIDOS})
    ORDER BY p.id LIMIT $4::int`, [depois, MESES_SEM_TRABALHO, NOME_REMOVIDO, limite])).rows;
}

/** 12 meses completos do último convite, no calendário de São Paulo. Escala direta e link do aplicativo também são convites. */
async function semConviteRecente(tx: DbExecutor, a: Alvo, agora: Date) {
  const datas = ['p.criado_em', '(SELECT max(d.inicio_vigencia) FROM festa_designacoes d WHERE d.empresa_id=p.empresa_id AND d.prestador_id=p.id)'];
  if (await aceitesInstalados(tx)) datas.push('(SELECT max(GREATEST(o.criado_em,o.link_emitido_em)) FROM festa_vaga_ofertas o WHERE o.empresa_id=p.empresa_id AND o.prestador_id=p.id)');
  if (await existe(tx, 'equipe_app_links')) datas.push('(SELECT max(l.emitido_em) FROM equipe_app_links l WHERE l.empresa_id=p.empresa_id AND l.prestador_id=p.id)');
  return (await tx.query<{ ok: boolean }>(`SELECT GREATEST(${datas.join(',')}) AT TIME ZONE '${FUSO}' + make_interval(months => $3::int) <= $4::timestamptz AT TIME ZONE '${FUSO}' AS ok
    FROM prestadores p WHERE p.empresa_id=$1::uuid AND p.id=$2::uuid`, [a.empresa_id, a.id, MESES_SEM_TRABALHO, agora])).rows[0]?.ok === true;
}

/** Reserva na fila, convite que ainda pode ser respondido ou lista de espera, em festa que não terminou. */
async function conviteAberto(tx: DbExecutor, a: Alvo, agora: Date) {
  if (!await aceitesInstalados(tx)) return false;
  const linhas = (await tx.query<{ fim: Date; evento: { data?: string } | null }>(`SELECT v.fim,cv.snapshot->'evento' AS evento FROM (
        SELECT vaga_id FROM festa_vaga_reservas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND removida_em IS NULL
        UNION SELECT vaga_id FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND (estado='ESPERA' OR (estado='ABERTA' AND prazo>$3::timestamptz))) x
      JOIN festa_vagas v ON v.empresa_id=$1::uuid AND v.id=x.vaga_id AND v.encerrada_em IS NULL
      JOIN festas f ON f.id=v.festa_id AND f.invalidada_em IS NULL
      JOIN contratos co ON co.id=f.contrato_id AND co.status<>'CANCELADO'
      LEFT JOIN contrato_fluxos cf ON cf.contrato_id=co.id LEFT JOIN contrato_versoes cv ON cv.id=cf.versao_vigente_id`, [a.empresa_id, a.id, agora])).rows;
  return linhas.some(l => escalaNaoTerminou(new Date(l.fim), l.evento, agora));
}

async function linkDoAppValido(tx: DbExecutor, a: Alvo, agora: Date) {
  return await existe(tx, 'equipe_app_links') && (await tx.query<{ ok: boolean }>(`SELECT EXISTS(SELECT 1 FROM equipe_app_links WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid
    AND encerrado_em IS NULL AND expira_em>$3::timestamptz) AS ok`, [a.empresa_id, a.id, agora])).rows[0].ok;
}

/** A mesma pergunta para contar e para apagar. */
async function decidir(tx: DbExecutor, a: Alvo): Promise<Decisao> {
  const st = await situacao(tx, a.empresa_id, a.id), agora = await agoraDoBanco(tx), trabalhou = st.ultimoTrabalho !== null;
  if (trabalhou ? st.nomeFicaAte !== null : !await semConviteRecente(tx, a, agora)) return 'NO_PRAZO';
  if (st.escalado) return 'ESCALADO';
  if (st.noAplicativo || await linkDoAppValido(tx, a, agora)) return 'NO_APLICATIVO';
  if (await conviteAberto(tx, a, agora)) return 'CONVITE_ABERTO';
  return trabalhou ? 'TRABALHOU' : 'NUNCA_TRABALHOU';
}

async function apagar(tx: DbExecutor, a: Alvo): Promise<Decisao> {
  // Primeiro sem travar: quase todo mundo está no prazo, e a rotina não deve segurar as vagas de ninguém à toa.
  const antes = await decidir(tx, a);
  if (!VENCIDO.has(antes)) return antes;
  await tx.query("SET LOCAL lock_timeout = '5s'");
  const e = { empresaId: a.empresa_id, prestadorId: a.id, usuarioId: null }, comConvites = await aceitesInstalados(tx);
  await travarVagasDaPessoa(tx, a.empresa_id, a.id, comConvites);
  await tx.query('SELECT 1 FROM prestadores WHERE empresa_id=$1::uuid AND id=$2::uuid FOR UPDATE', [a.empresa_id, a.id]);
  // Outro processo pode ter terminado esta pessoa durante a espera; escala, convite ou acesso novo também aparece aqui.
  const pendente = (await tx.query(`SELECT 1 FROM prestadores p WHERE p.empresa_id=$1::uuid AND p.id=$2::uuid AND NOT (NOT p.ativo AND p.nome=$3 AND ${SQL_DADOS_REMOVIDOS})`, [a.empresa_id, a.id, NOME_REMOVIDO])).rowCount;
  const agora = pendente ? await decidir(tx, a) : 'NO_PRAZO';
  if (!VENCIDO.has(agora)) return agora;
  const convitesRevogados = await revogarOfertasDoPrestador(tx, { ...e, motivo: MOTIVO_CONVITE, sistema: true });
  const revisao = await limparPessoa(tx, { ...e, comConvites, nomeFica: false });
  await evento(tx, { ...e, festaId: null, tipo: 'PRESTADOR_ATUALIZADO',
    dados: { remocao: { nomeFicaAte: null, origem: 'PRAZO', regra: agora }, convitesRevogados, resultado: { prestadorId: a.id, revisao } } });
  return agora;
}

/** `continuar`: parou no teto do ciclo com lote cheio; é o último cadastro lido. */
export type ResumoLimpeza = { modo: ModoLimpeza; analisados: number; decisoes: Record<Decisao, number>; empresas: number; falhas: number; codigosFalha: string[]; continuar: string | null };

/** Só o SQLSTATE: a mensagem do erro pode carregar dados do banco. */
function sqlstate(erro: unknown) {
  const c = (erro as { code?: unknown } | null)?.code;
  return typeof c === 'string' && /^[0-9A-Z]{5}$/.test(c) ? c : 'SEM_CODIGO';
}

/** Um ciclo. Devolve null quando falta o que a rotina precisa no banco: a 167 para contar, também a 185 para apagar. */
export async function processarLimpeza(deps: { modo: ModoLimpeza; transacao: Transacao; leitura: Transacao; inicio?: string | null; lote?: number; maxLotes?: number }): Promise<ResumoLimpeza | null> {
  const { modo, leitura } = deps, lote = deps.lote ?? LOTE, empresas = new Set<string>();
  const r: ResumoLimpeza = { modo, analisados: 0, decisoes: { NO_PRAZO: 0, ESCALADO: 0, CONVITE_ABERTO: 0, NO_APLICATIVO: 0, NUNCA_TRABALHOU: 0, TRABALHOU: 0 }, empresas: 0, falhas: 0, codigosFalha: [], continuar: null };
  if (!await leitura(async tx => await schemaInstalado(tx) && (modo === 'contar' || await limpezaInstalada(tx)))) return null;
  let depois = deps.inicio ?? null;
  for (let n = 0; n < (deps.maxLotes ?? MAX_LOTES); n++) {
    const posicao: string | null = depois, lidos: Alvo[] = await leitura(tx => candidatos(tx, posicao, lote));
    for (const a of lidos) {
      r.analisados++;
      try {
        const d = modo === 'apagar' ? await deps.transacao(tx => apagar(tx, a)) : await leitura(tx => decidir(tx, a));
        r.decisoes[d]++;
        if (VENCIDO.has(d)) empresas.add(a.empresa_id);
      } catch (erro) {
        // Uma pessoa que falha não impede as outras; volta no ciclo seguinte.
        const c = sqlstate(erro);
        r.falhas++;
        if (!r.codigosFalha.includes(c) && r.codigosFalha.length < 5) r.codigosFalha.push(c);
      }
    }
    r.empresas = empresas.size;
    if (lidos.length < lote) return r;
    depois = lidos[lidos.length - 1].id;
  }
  r.continuar = depois;
  return r;
}
