import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao';
import type { DbExecutor } from '../db/contracts';
import { aceitesInstalados, revogarOfertasDoPrestador } from './aceite-vigencia';
import { FUSO } from './domain';
import { evento, schemaInstalado } from './service';
import { SQL_DADOS_REMOVIDOS } from './remocao-marcador';
import { agoraDoBanco, existe, limparPessoa, situacao, travarVagasDaPessoa, vagasDaPessoa } from './remocao-dados';
import { escalaNaoTerminou, MESES_SEM_TRABALHO, NOME_REMOVIDO } from './remocao-dados-regra';
import { codigoDaFalha, MIGRATION_AUSENTE, SITUACAO_MUDOU } from './limpeza-prazo-embutida';

/**
 * Limpeza por prazo dos dados dos profissionais (D-EF-8). A regra é a do aviso de privacidade publicado:
 * - quem trabalhou, ou tem compensação combinada: 5 anos depois da última dessas festas. Vale também para o nome que ficou guardado de
 *   quem já teve os dados removidos a pedido;
 * - quem nunca trabalhou: 12 meses depois do último convite (oferta, escala direta ou link do aplicativo) ou, sem convite, do cadastro.
 *
 * Não tem volta, então, na dúvida, o cadastro fica: não sai quem está escalado, reservado ou convidado para festa que não terminou, nem
 * quem usa o aplicativo. Nesses casos a rotina tenta de novo no dia seguinte.
 *
 * Cada pessoa sai numa transação própria, sempre pelo par empresa e cadastro. Ordem das travas, a mesma dos comandos da equipe: empresa e
 * configuração da agenda (o protocolo de quem trava contrato) → fluxo do contrato das festas dela (SHARE: toda publicação de versão, como
 * a da remarcação, o trava FOR UPDATE, então ou já aparece aqui, ou espera) → vagas por id → cadastro. A decisão é tomada de novo com tudo
 * preso. Vaga ou contrato que apareceu enquanto a rotina esperava pelo cadastro não é travado fora de ordem: a transação é desfeita e
 * recomeça.
 * A limpeza é a mesma da remoção a pedido (limparPessoa). O evento fica sem autor, com origem PRAZO, o que exige a 185. A reserva antiga
 * em festa terminada continua na lista, já sem o nome.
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
const TENTATIVAS = 3;
/** SHA-256 da definição do CHECK da 185, o mesmo do rollback dela. */
const CHECK_185 = 'd647087e471dd0f3cdfb95a50477b1b07a16681dac7a8f9871f5788faba30c1c';

/** A 185 está no banco, com a definição exata: o evento da limpeza pode ficar sem autor, e só ele. */
export async function limpezaInstalada(tx: DbExecutor) {
  // Como no postcheck: com a opção ligada, a definição sai com aspas e o hash muda.
  await tx.query('SET LOCAL quote_all_identifiers = off');
  return (await tx.query<{ ok: boolean }>(`SELECT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('public.festa_equipe_eventos') AND conname='kidmais185_eventos_autor_check'
      AND contype='c' AND convalidated AND encode(sha256(convert_to(pg_get_constraintdef(oid),'UTF8')),'hex')=$1)
    AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.festa_equipe_eventos') AND attname='usuario_id' AND NOT attnotnull) AS ok`, [CHECK_185])).rows[0]?.ok === true;
}

/** O que ainda não terminou: a remoção a pedido de quem trabalhou deixa o nome guardado, e ele também tem prazo. */
const SQL_PENDENTE = `NOT (NOT p.ativo AND p.nome=$3 AND ${SQL_DADOS_REMOVIDOS})`;

/** Cadastros que ainda têm o que limpar, de todas as empresas, por id. O prazo é da decisão: trabalho antigo pode estar em cadastro novo. */
async function candidatos(tx: DbExecutor, depois: string | null, limite: number) {
  return (await tx.query<Alvo>(`SELECT p.empresa_id,p.id FROM prestadores p WHERE ($1::uuid IS NULL OR p.id>$1::uuid) AND ${SQL_PENDENTE}
    ORDER BY p.id LIMIT $2::int`, [depois, limite, NOME_REMOVIDO])).rows;
}

/** 12 meses completos do último convite ou, sem convite, do cadastro, no calendário de São Paulo. Escala direta e link do aplicativo também são convites. */
async function semConviteRecente(tx: DbExecutor, a: Alvo, agora: Date) {
  const datas = ['(SELECT max(d.inicio_vigencia) FROM festa_designacoes d WHERE d.empresa_id=p.empresa_id AND d.prestador_id=p.id)'];
  if (await aceitesInstalados(tx)) datas.push('(SELECT max(GREATEST(o.criado_em,o.link_emitido_em)) FROM festa_vaga_ofertas o WHERE o.empresa_id=p.empresa_id AND o.prestador_id=p.id)');
  if (await existe(tx, 'equipe_app_links')) datas.push('(SELECT max(l.emitido_em) FROM equipe_app_links l WHERE l.empresa_id=p.empresa_id AND l.prestador_id=p.id)');
  return (await tx.query<{ ok: boolean }>(`SELECT COALESCE(GREATEST(${datas.join(',')}),p.criado_em) AT TIME ZONE '${FUSO}' + make_interval(months => $3::int) <= $4::timestamptz AT TIME ZONE '${FUSO}' AS ok
    FROM prestadores p WHERE p.empresa_id=$1::uuid AND p.id=$2::uuid`, [a.empresa_id, a.id, MESES_SEM_TRABALHO, agora])).rows[0]?.ok === true;
}

/** Reserva na fila, convite que ainda pode ser respondido ou lista de espera no prazo, em festa que não terminou. */
async function conviteAberto(tx: DbExecutor, a: Alvo, agora: Date) {
  if (!await aceitesInstalados(tx)) return false;
  const linhas = (await tx.query<{ fim: Date; evento: { data?: string } | null }>(`SELECT v.fim,cv.snapshot->'evento' AS evento FROM (
        SELECT vaga_id FROM festa_vaga_reservas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND removida_em IS NULL
        UNION SELECT vaga_id FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND estado IN ('ABERTA','ESPERA') AND prazo>$3::timestamptz) x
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

/** Os contratos das festas em que a pessoa está escalada, reservada ou convidada: é a versão vigente deles que diz se a festa terminou. */
async function contratosDaPessoa(tx: DbExecutor, a: Alvo, comConvites: boolean) {
  return (await tx.query<{ id: string }>(`SELECT DISTINCT f.contrato_id AS id FROM festa_vagas v JOIN festas f ON f.id=v.festa_id WHERE v.empresa_id=$1::uuid AND v.id IN (
      SELECT vaga_id FROM festa_designacoes WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND fim_vigencia IS NULL
      ${comConvites ? `UNION SELECT vaga_id FROM festa_vaga_reservas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND removida_em IS NULL
      UNION SELECT vaga_id FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND estado IN ('ABERTA','ESPERA')` : ''}) ORDER BY 1`, [a.empresa_id, a.id])).rows.map(r => r.id);
}

/** A mesma pergunta para contar e para apagar. Outro processo pode ter terminado esta pessoa depois da leitura do lote. */
async function decidir(tx: DbExecutor, a: Alvo): Promise<Decisao> {
  if (!(await tx.query(`SELECT 1 FROM prestadores p WHERE p.empresa_id=$1::uuid AND p.id=$2::uuid AND ${SQL_PENDENTE}`, [a.empresa_id, a.id, NOME_REMOVIDO])).rowCount) return 'NO_PRAZO';
  const st = await situacao(tx, a.empresa_id, a.id), agora = await agoraDoBanco(tx), trabalhou = st.ultimoTrabalho !== null;
  if (trabalhou ? st.nomeFicaAte !== null : !await semConviteRecente(tx, a, agora)) return 'NO_PRAZO';
  if (st.escalado) return 'ESCALADO';
  if (st.noAplicativo || await linkDoAppValido(tx, a, agora)) return 'NO_APLICATIVO';
  if (await conviteAberto(tx, a, agora)) return 'CONVITE_ABERTO';
  return trabalhou ? 'TRABALHOU' : 'NUNCA_TRABALHOU';
}

class SituacaoMudou extends Error { code = SITUACAO_MUDOU; }
class MigrationAusente extends Error { code = MIGRATION_AUSENTE; }

async function apagar(tx: DbExecutor, a: Alvo): Promise<Decisao> {
  // Primeiro sem travar: quase todo mundo está no prazo, e a rotina não deve segurar as vagas de ninguém à toa.
  const antes = await decidir(tx, a);
  if (!VENCIDO.has(antes)) return antes;
  await tx.query("SET LOCAL lock_timeout = '5s'");
  // A 185 é conferida de novo nesta transação, com a tabela presa no modo de quem grava: ninguém troca a regra dela até o fim.
  await tx.query('LOCK TABLE festa_equipe_eventos IN ROW EXCLUSIVE MODE');
  if (!await limpezaInstalada(tx)) throw new MigrationAusente();
  const e = { empresaId: a.empresa_id, prestadorId: a.id, usuarioId: null }, comConvites = await aceitesInstalados(tx);
  await travarConfiguracaoAgenda(tx, a.empresa_id, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
  const contratos = await contratosDaPessoa(tx, a, comConvites);
  await tx.query('SELECT 1 FROM contrato_fluxos WHERE contrato_id=ANY($1::uuid[]) ORDER BY contrato_id FOR SHARE', [contratos]);
  const vagas = await travarVagasDaPessoa(tx, a.empresa_id, a.id, comConvites);
  await tx.query('SELECT 1 FROM prestadores WHERE empresa_id=$1::uuid AND id=$2::uuid FOR UPDATE', [a.empresa_id, a.id]);
  // Com o cadastro preso ninguém mais a escala, reserva ou convida. O que entrou durante a espera precisa ser travado na ordem certa.
  const dentro = (presos: string[], atuais: string[]) => atuais.every(x => presos.includes(x));
  if (!dentro(vagas, await vagasDaPessoa(tx, a.empresa_id, a.id, comConvites)) || !dentro(contratos, await contratosDaPessoa(tx, a, comConvites))) throw new SituacaoMudou();
  const agora = await decidir(tx, a);
  if (!VENCIDO.has(agora)) return agora;
  const convitesRevogados = await revogarOfertasDoPrestador(tx, { ...e, motivo: MOTIVO_CONVITE, sistema: true });
  const revisao = await limparPessoa(tx, { ...e, comConvites, nomeFica: false });
  await evento(tx, { ...e, festaId: null, tipo: 'PRESTADOR_ATUALIZADO',
    dados: { remocao: { nomeFicaAte: null, origem: 'PRAZO', regra: agora }, convitesRevogados, resultado: { prestadorId: a.id, revisao } } });
  return agora;
}

/** Recomeça do zero quando a situação mudou durante a espera; se não parar de mudar, conta como falha e fica para o dia seguinte. */
async function apagarNaOrdem(transacao: Transacao, a: Alvo) {
  for (let n = 1; ; n++) {
    try { return await transacao(tx => apagar(tx, a)); } catch (erro) { if (!(erro instanceof SituacaoMudou) || n === TENTATIVAS) throw erro; }
  }
}

/** `continuar`: parou no teto do ciclo com lote cheio; é o último cadastro lido. */
export type ResumoLimpeza = { modo: ModoLimpeza; analisados: number; decisoes: Record<Decisao, number>; empresas: number; falhas: number; codigosFalha: string[]; continuar: string | null };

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
        const d = modo === 'apagar' ? await apagarNaOrdem(deps.transacao, a) : await leitura(tx => decidir(tx, a));
        r.decisoes[d]++;
        if (VENCIDO.has(d)) empresas.add(a.empresa_id);
      } catch (erro) {
        // Uma pessoa que falha não impede as outras; volta no ciclo seguinte.
        const c = codigoDaFalha(erro);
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
