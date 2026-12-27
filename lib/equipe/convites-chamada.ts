import { randomUUID } from 'node:crypto';
import type { DbExecutor } from '../db/contracts';
import type { SessaoAdmin } from '../autenticacao/service';
import type { TenantComprovado } from '../saas/provar-tenant';
import { SQL_NOME_NO_HISTORICO } from './remocao-marcador';
import { exigir, FestaError } from '../festas/domain';
import type { Contrato } from '../festas/repository';
import { catalogoCompleto, catalogoRegra } from '../db/catalogo-regra-equipe';
import { dataValida, horaValida, instanteSaoPaulo, localSaoPaulo, mudancas, refDoSnapshot, type RefFesta } from './domain';
import { menorNoTurnoNoturno, mensagemMenorNoturnoPainel, vagasNoturnas } from './menor-noturno';
import { avisosDoTurno, COLUNAS_VAGA, EquipeAvisos, local, MSG_REVISAR, MSG_TELA_ANTIGA_VAGA, refDaVaga, type Aviso, type VagaLinha } from './service';
import { hashTermos, mesmoTurnoExato, novoSegredo, termosDaVaga } from './convites-dominio';
import { eventoConvite, LIMITE_CONFLITOS, MOTIVO_JA_ESCALADA, MSG_CONFLITOS_DEMAIS, vencerSePassou } from './convites-eventos';
import { entradaDoSnapshot } from './sugestao';
import { normalizarChave } from './regra-calculo';

/**
 * Chamada em lote da equipe (tela B, fatia B1a, migration 175). Chamar várias pessoas de uma vez para as vagas iguais de uma
 * função: o primeiro aceite fica com a vaga e quem aceita depois de tudo preenchido entra na lista de espera.
 *
 * - Âncora e grupo: cada convite da chamada fica preso à vaga que a tela mandou (âncora), porque oferta, reserva e eventos têm
 *   FKs compostas com a vaga. O grupo são as vagas abertas da mesma festa com os mesmos termos sem valor (função, tarefas,
 *   turno, unidade e salão) e sem remarcação pendente. O aceite ocupa a âncora se estiver livre; senão, a primeira vaga livre
 *   do grupo (ordem de id). Convite de chamada não usa a revisão da vaga para valer: vale o hash dos termos.
 * - Travas (desenho-b1a.md): painel = … → fechamento → contrato → fluxo → vagas da função na festa por id (FOR UPDATE, âncora
 *   incluída) → ofertas → profissionais por id → eventos. Página pública = criador → empresa → contrato → as mesmas vagas por
 *   id → oferta → profissional → designação → aceite → evento. As duas pegam as vagas no mesmo conjunto e na mesma ordem.
 * - Valor (decisão de Felipe, 22/12): vaga âncora → padrão do profissional → referência da regra do pacote da festa (função
 *   pelo rótulo normalizado) → valor da função mandado pela Gestão. Sem nenhum e sem Gestão: 403 "Peça à Gestão o valor desta
 *   função". A reserva fica aprovada pelo valor padrão (APROVACAO_PELO_PADRAO; aprovada_por = quem chamou); compensação nula.
 *   Quem não é da Gestão nunca vê nem manda valor (a resposta e os eventos não levam valor fora de `valores`).
 * - ESPERA: aceitou quando o grupo estava cheio. encerrada_em = hora do aceite (ordem da fila), motivo nulo. O prazo do convite
 *   vale também na espera (r2, P2 do Astra): passou, vira VENCIDA com evento. A fila é do grupo (todas as chamadas das vagas
 *   iguais), na ordem do aceite; só a primeira elegível (no prazo, termos e reserva valendo, cadastro ativo) pode ser reaberta.
 *   reabrir_espera revoga a ESPERA ("Convite reaberto") e cria uma oferta nova (mesma reserva, âncora e chamada; link e prazo
 *   novos), porque o prazo da 168 conta da criação. Remarcação encerra a ESPERA na mesma transação (gatilho da 168 trocado pela 175).
 * - A revisão da vaga não muda ao chamar nem ao reabrir (r2, P1 do Astra): o convite individual da F2 aberto na âncora continua
 *   valendo (ele confere a revisão).
 * - Nada aqui envia mensagem nem cria conta a pagar: a mensagem do grupo é montada na tela e quem envia é a pessoa.
 */

export { MSG_CHAMADA_INDISPONIVEL } from './convites-eventos';
export const MSG_PECA_GESTAO_VALOR = 'Peça à Gestão o valor desta função.';
export const MSG_INFORME_VALOR = 'Esta função ainda não tem valor: informe o valor para chamar.';
export const MSG_SEM_VAGA_LIVRE = 'Todas as vagas iguais desta função já têm titular.';
export const MSG_FORA_DA_ESPERA = 'Esta pessoa não está mais na lista de espera.';
export const MSG_NAO_E_A_PRIMEIRA = 'Outra pessoa está antes na lista de espera. Atualize a tela.';
export const MSG_REABERTA_AGUARDANDO = 'A vaga que abriu já foi oferecida a quem estava antes na espera. Aguarde a resposta ou o fim do prazo.';
export const MOTIVO_REABERTO = 'Convite reaberto';
export const MOTIVO_SAIU_DA_ESPERA = 'Saiu da lista de espera';
export { MOTIVO_JA_ESCALADA };
export const MOTIVO_TERMOS_DA_CHAMADA = 'Os termos da vaga mudaram depois da chamada.';
export const MOTIVO_REMARCADA_CHAMADA = 'A festa foi remarcada ou mudou de unidade ou salão.';
export const LIMITE_PESSOAS = 20;
export const LIMITE_RESERVAS = 50;

export type OrigemValor = 'VAGA' | 'PROFISSIONAL' | 'REGRA' | 'GESTAO';

/** Ordem do valor (decisão de Felipe): primeiro que existir. Sem nenhum, null (quem chama decide entre 403 e pedir o valor). */
export function valorPadrao(e: { vaga: number | null; profissional: number | null; regra: number | null; gestao: number | null }): { valor: number; origem: OrigemValor } | null {
  if (e.vaga !== null) return { valor: e.vaga, origem: 'VAGA' };
  if (e.profissional !== null) return { valor: e.profissional, origem: 'PROFISSIONAL' };
  if (e.regra !== null) return { valor: e.regra, origem: 'REGRA' };
  if (e.gestao !== null) return { valor: e.gestao, origem: 'GESTAO' };
  return null;
}

export const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] ?? '';

/** Termos sem valor da vaga (o que define o grupo): função, tarefas, turno, unidade e salão. */
const semValor = (v: VagaLinha) => hashTermos(termosDaVaga(v, null, null));

/**
 * Trava as vagas da função na festa, por id (FOR UPDATE), âncora incluída: o mesmo conjunto e a mesma ordem no painel e na
 * página pública. A função vem da âncora lida sem trava (painel) ou dos termos da oferta (página pública); se a âncora mudou de
 * função entre a leitura e a trava, o conjunto não serve e quem chama recebe a âncora com a função nova para decidir.
 */
export async function travarVagasDaFuncao(tx: DbExecutor, empresaId: string, festaId: string, ancoraId: string, funcao: string) {
  const vagas = (await tx.query<VagaLinha>(`SELECT ${COLUNAS_VAGA} FROM festa_vagas v WHERE v.empresa_id=$1::uuid AND v.festa_id=$2::uuid AND (v.funcao=$3 OR v.id=$4::uuid)
    ORDER BY v.id FOR UPDATE`, [empresaId, festaId, funcao, ancoraId])).rows;
  return { vagas, ancora: vagas.find(v => v.id === ancoraId) ?? null };
}

/**
 * Vagas do grupo: abertas, sem remarcação pendente, com o mesmo hash dos termos (com o valor e a compensação da oferta) e no mesmo
 * turno exato da vaga da oferta. Sem a vaga da oferta entre as dadas, não há grupo.
 */
export function grupoDaOferta(vagas: VagaLinha[], ref: RefFesta, o: { vaga_id: string; termos_hash: string; valor_centavos: number | null; compensacao_centavos: number | null }) {
  const daOferta = vagas.find(v => v.id === o.vaga_id);
  if (!daOferta) return [];
  return vagas.filter(v => !v.encerrada_em && !mudancas(refDaVaga(v), ref).length && mesmoTurnoExato(v, daOferta)
    && hashTermos(termosDaVaga(v, o.valor_centavos, o.compensacao_centavos)) === o.termos_hash);
}

/** Vagas do grupo da âncora (antes de existir oferta): abertas, sem remarcação pendente, com os termos sem valor e o turno exato da âncora. */
function grupoDaAncora(vagas: VagaLinha[], ref: RefFesta, ancora: VagaLinha) {
  const alvo = semValor(ancora);
  return vagas.filter(v => !v.encerrada_em && !mudancas(refDaVaga(v), ref).length && mesmoTurnoExato(v, ancora) && semValor(v) === alvo);
}

/** Titulares vigentes (designação aberta) das vagas dadas: vaga → profissional. */
export async function titularesDe(tx: DbExecutor, empresaId: string, vagaIds: string[]) {
  if (!vagaIds.length) return new Map<string, string>();
  return new Map((await tx.query<{ vaga_id: string; prestador_id: string }>(`SELECT vaga_id,prestador_id FROM festa_designacoes
    WHERE empresa_id=$1::uuid AND vaga_id=ANY($2::uuid[]) AND fim_vigencia IS NULL`, [empresaId, vagaIds])).rows.map(r => [r.vaga_id, r.prestador_id] as const));
}

/** Primeira vaga livre: a âncora se estiver no grupo e livre; senão a primeira livre do grupo por id. */
export function vagaLivre(grupo: VagaLinha[], titulares: Map<string, string>, ancoraId: string) {
  const livres = grupo.filter(v => !titulares.has(v.id));
  return livres.find(v => v.id === ancoraId) ?? [...livres].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ?? null;
}

/**
 * Afastada da chamada (r6, P2 do Astra): a pessoa da oferta `o` é titular agora numa das vagas dadas (no parâmetro `p`) ou foi
 * designada numa delas depois do convite (mesmo que a escala já tenha terminado). Desde a r8 a designação com a 175 trava as vagas
 * da função em ordem de id e encerra na hora os convites de chamada da pessoa no grupo (encerrarChamadasDaPessoa); esta leitura
 * fica como rede de segurança para ofertas de antes disso: não segura vaga como reabertura, não é a primeira da espera e o link
 * encerra ao ser aberto.
 */
export const afastadaSql = (p: string) => 'EXISTS (SELECT 1 FROM festa_designacoes d WHERE d.empresa_id=o.empresa_id AND d.vaga_id=ANY(' + p + '::uuid[]) AND d.prestador_id=o.prestador_id'
  + ' AND (d.fim_vigencia IS NULL OR d.inicio_vigencia>=o.criado_em))';

type NaFila = { id: string; vaga_id: string; prestador_id: string; termos_hash: string; valor_centavos: number | null; compensacao_centavos: number | null;
  encerrada_em: Date | string; ordem_us: string; reserva_ok: boolean; ativo: boolean; escalada?: boolean; menorNoturno?: boolean };

/**
 * Marca quem tem 16 ou 17 anos e está na fila de um turno da noite (r1 do Astra, P2): não pode ser chamado, então não é a
 * primeira e não segura a fila de quem pode. Segue na espera (o buffet vê na lista); a regra é a mesma do reabrir_espera.
 * Os cadastros que decidem a prioridade (os da fila em vaga da noite e o alvo do comando, se houver) são travados juntos, em
 * ordem de id, antes da primeira leitura de idade (r2 do Astra, P2): um vínculo de menor em andamento é esperado, não lido velho.
 * O alvo fica FOR UPDATE (o comando vai gravar por ele); os demais, FOR SHARE. Desde a r3 do Astra (P2) todos os cadastros da fila
 * são travados, não só os da noite: quem chama relê prazo e cadastro ativo depois desta espera.
 */
async function marcarMenores<T extends Pick<NaFila, 'vaga_id' | 'prestador_id'>>(tx: DbExecutor, empresaId: string, fila: T[], alvo?: string) {
  const noite = await vagasNoturnas(tx, empresaId, [...new Set(fila.map(o => o.vaga_id))]);
  const daNoite = fila.filter(o => noite.has(o.vaga_id));
  for (const id of [...new Set([...fila.map(o => o.prestador_id), ...(alvo ? [alvo] : [])])].sort()) {
    await tx.query(`SELECT 1 FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR ${id === alvo ? 'UPDATE' : 'SHARE'}`, [id, empresaId]);
  }
  const ids = new Set<string>();
  for (const o of daNoite) {
    if (await menorNoTurnoNoturno(tx, { empresaId, prestadorId: o.prestador_id, vagaId: o.vaga_id })) ids.add(o.vaga_id + '|' + o.prestador_id);
  }
  return (o: Pick<NaFila, 'vaga_id' | 'prestador_id'>) => ids.has(o.vaga_id + '|' + o.prestador_id);
}

/** Termos da oferta ainda valem na vaga dela (aberta, sem remarcação pendente, mesmo hash). */
function termosValem(vagas: VagaLinha[], ref: RefFesta, o: Pick<NaFila, 'vaga_id' | 'termos_hash' | 'valor_centavos' | 'compensacao_centavos'>) {
  const v = vagas.find(x => x.id === o.vaga_id);
  return !!v && !v.encerrada_em && !mudancas(refDaVaga(v), ref).length && hashTermos(termosDaVaga(v, o.valor_centavos, o.compensacao_centavos)) === o.termos_hash;
}

/** Ordem da fila como no PostgreSQL (r3, P2 do Astra): encerrada_em em microssegundos (texto inteiro, sem perder precisão) e id. */
export function ordemDaFila<T extends { id: string; ordem_us: string }>(fila: T[]) {
  return [...fila].sort((a, b) => { const d = BigInt(a.ordem_us) - BigInt(b.ordem_us); return d < BigInt(0) ? -1 : d > BigInt(0) ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
}

/**
 * Primeira elegível da fila do grupo: ESPERA no prazo (pela hora do banco), na ordem do aceite (encerrada_em, id), com a reserva
 * ativa e com os mesmos termos da oferta, cadastro ativo e termos valendo na vaga. A mesma regra no painel e no reabrir.
 */
export function primeiraDaFila<T extends NaFila>(fila: T[], vagas: VagaLinha[], ref: RefFesta) {
  // Quem já foi designado direto numa vaga do grupo não é a primeira (r4, P2 do Astra): continua escalado, não volta pela espera.
  return ordemDaFila(fila).find(o => o.reserva_ok && o.ativo && !o.escalada && !o.menorNoturno && termosValem(vagas, ref, o)) ?? null;
}

/** ESPERA no prazo das vagas dadas, travadas por id (as vencidas já foram encerradas por quem chama). */
async function filaDoGrupo(tx: DbExecutor, empresaId: string, vagaIds: string[], alvo?: string) {
  if (!vagaIds.length) return [];
  const fila = (await tx.query<NaFila>(`SELECT o.id,o.vaga_id,o.prestador_id,o.termos_hash,o.valor_centavos::int AS valor_centavos,o.compensacao_centavos::int AS compensacao_centavos,o.encerrada_em,
      (extract(epoch FROM o.encerrada_em)*1000000)::bigint::text AS ordem_us,(r.id IS NOT NULL AND r.removida_em IS NULL AND r.termos_hash IS NOT DISTINCT FROM o.termos_hash) AS reserva_ok,coalesce(p.ativo,false) AS ativo,
      ${afastadaSql('$2')} AS escalada
    FROM festa_vaga_ofertas o LEFT JOIN festa_vaga_reservas r ON r.empresa_id=o.empresa_id AND r.id=o.reserva_id
      LEFT JOIN prestadores p ON p.empresa_id=o.empresa_id AND p.id=o.prestador_id
    WHERE o.empresa_id=$1::uuid AND o.vaga_id=ANY($2::uuid[]) AND o.estado='ESPERA' AND clock_timestamp()<o.prazo ORDER BY o.id FOR UPDATE OF o`,
  [empresaId, vagaIds])).rows;
  const menor = await marcarMenores(tx, empresaId, fila, alvo);
  // Prazo e cadastro ativo relidos depois da espera pelos cadastros (r3 do Astra, P2), com o relógio do banco de agora: a oferta
  // que venceu durante a espera sai da fila e a prioridade fica com a próxima.
  const agora = new Map((await tx.query<{ id: string; no_prazo: boolean; ativo: boolean }>(`SELECT o.id,clock_timestamp()<o.prazo AS no_prazo,coalesce(p.ativo,false) AS ativo
    FROM festa_vaga_ofertas o LEFT JOIN prestadores p ON p.empresa_id=o.empresa_id AND p.id=o.prestador_id
    WHERE o.empresa_id=$1::uuid AND o.id=ANY($2::uuid[]) AND o.estado='ESPERA'`, [empresaId, fila.map(o => o.id)])).rows.map(r => [r.id, r] as const));
  return fila.filter(o => agora.get(o.id)?.no_prazo).map(o => ({ ...o, ativo: !!agora.get(o.id)?.ativo, menorNoturno: menor(o) }));
}

/** Reaberturas vivas no grupo dado (uma por vez, r6): as do grupo, com o afastamento avaliado no grupo de cada uma. */
async function reabertasVivas(tx: DbExecutor, empresaId: string, vagas: VagaLinha[], ref: RefFesta, grupoIds: string[]) {
  const ids = new Set(grupoIds);
  return (await reabertasNoPrazo(tx, empresaId, vagas, ref)).filter(r => ids.has(r.vaga_id)).length;
}

type ComDesignadas = { id: string; vaga_id: string; termos_hash: string; valor_centavos: number | null; compensacao_centavos: number | null; designadas: string[] };

/** Vagas (das dadas) em que a pessoa da oferta é titular agora ou foi designada depois do convite: a regra de afastadaSql, em texto. */
const DESIGNADAS_SQL = (alias: string, ids = '$2::uuid[]') => 'ARRAY(SELECT d.vaga_id::text FROM festa_designacoes d WHERE d.empresa_id=' + alias + '.empresa_id AND d.prestador_id=' + alias
  + '.prestador_id AND d.vaga_id=ANY(' + ids + ') AND (d.fim_vigencia IS NULL OR d.inicio_vigencia>=' + alias + '.criado_em)) AS designadas';

/** Afastada no próprio grupo (r7, P1 do Astra): designação em outro turno ou com outras tarefas da mesma função não conta. */
const afastadaNoGrupo = (vagas: VagaLinha[], ref: RefFesta, o: ComDesignadas) => {
  const grupo = new Set(grupoDaOferta(vagas, ref, o).map(v => v.id));
  return o.designadas.some(id => grupo.has(id));
};

/**
 * Regra simplificada aprovada por Felipe (22/12, r5): a vaga reaberta fica guardada para a primeira da espera até ela responder
 * ou o prazo acabar. Devolve os convites reabertos ainda abertos e no prazo nas vagas dadas (as da função), com os termos (para
 * saber o grupo). O afastamento por designação direta é avaliado só nas vagas do grupo de cada reabertura (r7, P1 do Astra): com
 * todas as vagas da função, escalar a reaberta à tarde liberava a vaga da manhã para o link antigo de outra pessoa.
 * Sem trava própria: quem chama já segura as vagas da função por id, e toda mudança destes convites (reabrir, aceitar, recusar,
 * revogar) passa pelas mesmas vagas travadas.
 */
export async function reabertasNoPrazo(tx: DbExecutor, empresaId: string, vagas: VagaLinha[], ref: RefFesta, em?: string) {
  if (!vagas.length) return [];
  // Sem em: o relógio do banco de agora (decisões de gravação). Com em (painel, B1b-2 r3): o instante único da leitura, em texto
  // do banco com microssegundos, comparado ao prazo sem truncar (B1b-3, P3 do Astra na r4 da B1b-2).
  const noPrazo = em ? '$4::timestamptz<n.prazo' : 'clock_timestamp()<n.prazo';
  const linhas = (await tx.query<ComDesignadas>(REABERTAS_SQL(noPrazo), [empresaId, vagas.map(v => v.id), MOTIVO_REABERTO, ...(em ? [em] : [])])).rows;
  return linhas.filter(r => !afastadaNoGrupo(vagas, ref, r));
}

/** Convites reabertos ainda abertos no prazo (`noPrazo`) nas vagas $2, com as vagas em que a pessoa foi designada; $3 = MOTIVO_REABERTO. */
const REABERTAS_SQL = (noPrazo: string, ids = '$2::uuid[]') =>
  `SELECT n.id,n.vaga_id,n.termos_hash,n.valor_centavos::int AS valor_centavos,n.compensacao_centavos::int AS compensacao_centavos,${DESIGNADAS_SQL('n', ids)}
    FROM festa_vaga_ofertas n WHERE n.empresa_id=$1::uuid AND n.vaga_id=ANY(${ids}) AND n.estado='ABERTA'
      AND n.chamada_id IS NOT NULL AND ${noPrazo} AND EXISTS (SELECT 1 FROM festa_vaga_ofertas a WHERE a.empresa_id=n.empresa_id
      AND a.reserva_id=n.reserva_id AND a.chamada_id=n.chamada_id AND a.id<>n.id AND a.estado='REVOGADA' AND a.motivo_fim=$3)
    ORDER BY n.id`;

/**
 * Vagas da função na festa, titulares vigentes e reaberturas no prazo (as de reabertasNoPrazo), lidos numa instrução só (B2b-3,
 * r2 e r6 do Astra, P2): um instantâneo para os três, sem trava, e o relógio `agora` da leitura (o mesmo da lista, lido na instrução que fixou o instantâneo; r8 e r9 do Astra, P2). Para a lista do app, que só mostra; quem decide trava as vagas.
 */
export async function grupoNoInstante(tx: DbExecutor, empresaId: string, festaId: string, funcao: string, ref: RefFesta, agora: string) {
  const ids = 'ARRAY(SELECT g.id FROM festa_vagas g WHERE g.empresa_id=$1::uuid AND g.festa_id=$2::uuid AND g.funcao=$4)';
  const [l] = (await tx.query<{ vagas: Array<VagaLinha & { inicio: string; fim: string }>; titulares: Array<{ vaga_id: string; prestador_id: string }>; reabertas: ComDesignadas[] }>(
    `SELECT coalesce((SELECT json_agg(x ORDER BY x.id) FROM (SELECT ${COLUNAS_VAGA} FROM festa_vagas v
        WHERE v.empresa_id=$1::uuid AND v.festa_id=$2::uuid AND v.funcao=$4) x),'[]'::json) AS vagas,
      coalesce((SELECT json_agg(json_build_object('vaga_id',d.vaga_id,'prestador_id',d.prestador_id)) FROM festa_designacoes d
        WHERE d.empresa_id=$1::uuid AND d.vaga_id=ANY(${ids}) AND d.fim_vigencia IS NULL),'[]'::json) AS titulares,
      coalesce((SELECT json_agg(r ORDER BY r.id) FROM (${REABERTAS_SQL('$5::timestamptz<n.prazo', ids)}) r),'[]'::json) AS reabertas`,
    [empresaId, festaId, MOTIVO_REABERTO, funcao, agora])).rows;
  const vagas: VagaLinha[] = l.vagas.map(v => ({ ...v, inicio: new Date(v.inicio), fim: new Date(v.fim) }));
  return {
    vagas,
    titulares: new Map(l.titulares.map(t => [t.vaga_id, t.prestador_id] as const)),
    reabertas: l.reabertas.filter(r => !afastadaNoGrupo(vagas, ref, r)),
  };
}

/**
 * Vagas livres guardadas para reaberturas da espera (r5), calculadas de uma vez para as vagas dadas (r7, P3 do Astra: o painel
 * fazia duas consultas por vaga): num grupo com reabertura, as livres não passam do número de reaberturas vivas nele.
 */
export async function vagasGuardadas(tx: DbExecutor, empresaId: string, vagas: VagaLinha[], ref: RefFesta, em?: string) {
  const guardadas = new Set<string>();
  const reabertas = await reabertasNoPrazo(tx, empresaId, vagas, ref, em);
  if (!reabertas.length) return guardadas;
  const titulares = await titularesDe(tx, empresaId, vagas.map(x => x.id));
  for (const r of reabertas) {
    const grupo = grupoDaOferta(vagas, ref, r);
    const ids = new Set(grupo.map(x => x.id));
    if (grupo.filter(x => !titulares.has(x.id)).length <= reabertas.filter(x => ids.has(x.vaga_id)).length) for (const x of grupo) guardadas.add(x.id);
  }
  return guardadas;
}

/**
 * Convite individual (F2) numa vaga livre que está guardada para uma reabertura da espera (r5). Leitura sem trava extra: a vaga
 * do convite já está travada por quem chama, e reabrir, aceitar ou encerrar uma reabertura trava todas as vagas da função.
 */
export async function vagaGuardadaParaReaberta(tx: DbExecutor, empresaId: string, festaId: string, v: VagaLinha, ref: RefFesta) {
  const vagas = (await tx.query<VagaLinha>(`SELECT ${COLUNAS_VAGA} FROM festa_vagas v WHERE v.empresa_id=$1::uuid AND v.festa_id=$2::uuid AND v.funcao=$3 ORDER BY v.id`,
    [empresaId, festaId, v.funcao])).rows;
  return (await vagasGuardadas(tx, empresaId, vagas, ref)).has(v.id);
}

/**
 * Vagas livres que um aceite pode ocupar (r5): as livres do grupo menos as guardadas para reaberturas de OUTRAS pessoas no mesmo
 * grupo. O próprio convite reaberto consome a vaga guardada para ele.
 */
export async function livresParaAceite(tx: DbExecutor, empresaId: string, vagas: VagaLinha[], grupo: VagaLinha[], titulares: Map<string, string>, propriaId: string | null, ref: RefFesta) {
  const ids = new Set(grupo.map(v => v.id));
  const reabertas = (await reabertasNoPrazo(tx, empresaId, vagas, ref)).filter(r => r.id !== propriaId && ids.has(r.vaga_id));
  const livres = grupo.filter(v => !titulares.has(v.id));
  return Math.max(0, livres.length - reabertas.length);
}

/**
 * Convites de chamada (ABERTA ou ESPERA) de quem foi designado direto numa vaga do grupo depois do convite (r7, P2 do Astra):
 * encerrados com evento, como a varredura dos vencidos, por quem já segura as vagas da função por id (chamar, reabrir). Desde a
 * r8 o designar com a 175 encerra esses convites na própria transação (encerrarChamadasDaPessoa, com as vagas da função travadas
 * em ordem de id); esta limpeza fica como rede de segurança para convites de antes disso.
 */
export async function encerrarAfastadas(tx: DbExecutor, empresaId: string, vagas: VagaLinha[], ref: RefFesta, exceto: string | null = null,
  opc: { pessoas?: string[]; em?: string } = {}) {
  // opc.pessoas: só as ofertas dessas pessoas (chamar_pessoas, r2 da B1b-3: os eventos citam só cadastros já travados). opc.em: só as
  // que seguem no prazo nesse instante; as vencidas já viraram VENCIDA nele, e o vencimento tem precedência sobre a revogação.
  if (!vagas.length) return [];
  const linhas = (await tx.query<ComDesignadas>(`SELECT o.id,o.vaga_id,o.termos_hash,o.valor_centavos::int AS valor_centavos,
      o.compensacao_centavos::int AS compensacao_centavos,${DESIGNADAS_SQL('o')}
    FROM festa_vaga_ofertas o WHERE o.empresa_id=$1::uuid AND o.vaga_id=ANY($2::uuid[]) AND o.chamada_id IS NOT NULL AND o.estado IN ('ABERTA','ESPERA')
      AND ($3::uuid IS NULL OR o.id<>$3::uuid) AND ($4::uuid[] IS NULL OR o.prestador_id=ANY($4::uuid[])) ORDER BY o.id`,
    [empresaId, vagas.map(v => v.id), exceto, opc.pessoas ?? null])).rows;
  const ids = linhas.filter(o => afastadaNoGrupo(vagas, ref, o)).map(o => o.id);
  if (!ids.length) return [];
  const r = (await tx.query<{ id: string; festa_id: string; vaga_id: string; reserva_id: string; prestador_id: string; em: string }>(
    `WITH agora AS (SELECT clock_timestamp() AS t) UPDATE festa_vaga_ofertas x SET estado='REVOGADA',encerrada_em=agora.t,motivo_fim=$3
      FROM agora WHERE x.empresa_id=$1::uuid AND x.id=ANY($2::uuid[]) AND x.estado IN ('ABERTA','ESPERA') AND ($4::timestamptz IS NULL OR $4::timestamptz<x.prazo)
      RETURNING x.id,x.festa_id,x.vaga_id,x.reserva_id,x.prestador_id,x.encerrada_em::text AS em`, [empresaId, ids, MOTIVO_JA_ESCALADA, opc.em ?? null])).rows;
  for (const o of r) await eventoConvite(tx, { empresaId, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id,
    tipo: 'OFERTA_REVOGADA', origem: 'SISTEMA', usuarioId: null, dados: { motivo: MOTIVO_JA_ESCALADA }, criadoEm: o.em });
  return r.map(o => o.id);
}

/**
 * Oferta de chamada cuja pessoa foi designada direto numa vaga do grupo dela depois do convite (para o gerar_link). Leitura sem
 * trava extra: a vaga da oferta e a oferta já estão travadas por quem chama.
 */
export async function ofertaAfastada(tx: DbExecutor, empresaId: string, festaId: string, funcao: string, o: { id: string; vaga_id: string; termos_hash: string;
  valor_centavos: number | null; compensacao_centavos: number | null }, ref: RefFesta) {
  const vagas = (await tx.query<VagaLinha>(`SELECT ${COLUNAS_VAGA} FROM festa_vagas v WHERE v.empresa_id=$1::uuid AND v.festa_id=$2::uuid AND v.funcao=$3 ORDER BY v.id`,
    [empresaId, festaId, funcao])).rows;
  const grupo = grupoDaOferta(vagas, ref, o);
  if (!grupo.length) return false;
  return !!(await tx.query(`SELECT 1 FROM festa_vaga_ofertas o WHERE o.id=$1::uuid AND o.empresa_id=$3::uuid AND ${afastadaSql('$2')}`,
    [o.id, grupo.map(v => v.id), empresaId])).rowCount;
}

/** Referência de valor da regra do pacote da festa para a função (rótulo normalizado). Sem a 169 completa ou sem regra: null. */
async function valorDaRegra(tx: DbExecutor, empresaId: string, c: Contrato, funcao: string) {
  if (!catalogoCompleto(await catalogoRegra(tx))) return null;
  const pacoteId = entradaDoSnapshot(c.snapshot).pacoteId;
  if (!pacoteId) return null;
  const r = (await tx.query<{ valor: number | null }>(`SELECT f.valor_centavos::int AS valor FROM equipe_regras r
      JOIN equipe_regra_funcoes f ON f.empresa_id=r.empresa_id AND f.regra_id=r.id
    WHERE r.empresa_id=$1::uuid AND r.pacote_id=$2::uuid AND f.chave=$3`, [empresaId, pacoteId, normalizarChave(funcao)])).rows[0];
  return r?.valor ?? null;
}

export type AmbitoChamada = { tx: DbExecutor; s: SessaoAdmin; tenant: TenantComprovado; gestao: boolean; festaId: string; c: Contrato; ref: RefFesta; chave: string; payloadHash: string };

type ReservaDaVaga = { id: string; prestador_id: string; ordem: number; termos_hash: string | null; aprovacao_id: string | null };

/** Insere a oferta de chamada com um só relógio para criação, emissão e prazo (a restrição de prazo da 168 compara com criado_em). */
async function inserirOferta(tx: DbExecutor, o: { empresaId: string; festaId: string; vagaId: string; reservaId: string; prestadorId: string; revisao: number;
  termos: unknown; termosHash: string; valor: number | null; compensacao: number | null; prazoMinutos: number; usuarioId: string; conflitos: string[]; chamadaId: string }) {
  const { segredo, hash: tokenHash } = novoSegredo();
  const r = (await tx.query<{ id: string; prazo: Date; em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t)
    INSERT INTO festa_vaga_ofertas(empresa_id,festa_id,vaga_id,reserva_id,prestador_id,vaga_revisao,termos,termos_hash,
      valor_centavos,compensacao_centavos,prazo,token_hash,criado_por,criado_em,link_emitido_em,conflitos_autorizados,chamada_id)
    SELECT $1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,agora.t+make_interval(mins=>$11::int),$12,$13,agora.t,agora.t,$14::text[],$15::uuid FROM agora
    RETURNING id,prazo,criado_em::text AS em`,
  [o.empresaId, o.festaId, o.vagaId, o.reservaId, o.prestadorId, o.revisao, JSON.stringify(o.termos), o.termosHash, o.valor, o.compensacao, o.prazoMinutos,
    tokenHash, o.usuarioId, o.conflitos, o.chamadaId])).rows[0];
  return { ...r, segredo };
}

/** Conflitos de agenda de cada pessoa e o aviso de horário (uma vez para a chamada). Os de conflito levam o nome da pessoa. */
async function avisosDaChamada(tx: DbExecutor, empresaId: string, ancora: VagaLinha, ref: RefFesta, pessoas: Array<{ id: string; nome: string }>) {
  const turno = { inicio: new Date(ancora.inicio), fim: new Date(ancora.fim) };
  const porPessoa = new Map<string, string[]>();
  const avisos: Aviso[] = [];
  for (const p of pessoas) {
    const daPessoa = (await avisosDoTurno(tx, empresaId, turno, ref, p.id, ancora.id, true, true)).filter(a => a.tipo === 'CONFLITO');
    const tokens = daPessoa.flatMap(a => a.conflitoVisto ? [a.conflitoVisto] : []);
    if (tokens.length > LIMITE_CONFLITOS) throw new FestaError(MSG_CONFLITOS_DEMAIS, 409);
    porPessoa.set(p.id, tokens);
    avisos.push(...daPessoa.map(a => ({ ...a, mensagem: `${p.nome}: ${a.mensagem}` })));
  }
  avisos.push(...(await avisosDoTurno(tx, empresaId, turno, ref, null, null)));
  return { avisos, porPessoa };
}

/** Confirmação dos avisos como no criar_oferta (r3/r5): todo conflito atual precisa ter sido visto (designação e intervalo). */
function decidir(avisos: Aviso[], confirmar: boolean, vistos: string[]) {
  const set = new Set(vistos);
  const atuais = avisos.flatMap(a => a.conflitoVisto ? [a.conflitoVisto] : []);
  if (avisos.length && (!confirmar || atuais.some(t => !set.has(t)))) throw new EquipeAvisos(avisos);
}

export type ChamarPessoas = { acao: 'chamar_pessoas'; chave: string; versaoId: string; vagaId: string; revisao: number; pessoas: string[]; prazoMinutos: number;
  valorCentavos?: number; confirmarAvisos: boolean; conflitosVistos: string[] };
export type ReabrirEspera = { acao: 'reabrir_espera'; chave: string; versaoId: string; vagaId: string; ofertaId: string; prazoMinutos: number;
  confirmarAvisos: boolean; conflitosVistos: string[] };

/** Trava as vagas da função da âncora (lida sem trava) e confere que a âncora continua com a mesma função depois da trava. */
async function vagasTravadasDoPainel(tx: DbExecutor, empresaId: string, festaId: string, vagaId: string) {
  const pre = (await tx.query<{ funcao: string }>('SELECT funcao FROM festa_vagas WHERE id=$1::uuid AND empresa_id=$2::uuid AND festa_id=$3::uuid', [vagaId, empresaId, festaId])).rows[0];
  exigir(pre, 'Vaga não encontrada.', 404);
  const { vagas, ancora } = await travarVagasDaFuncao(tx, empresaId, festaId, vagaId, pre.funcao);
  exigir(ancora, 'Vaga não encontrada.', 404);
  exigir(ancora.funcao === pre.funcao, MSG_TELA_ANTIGA_VAGA);
  exigir(!ancora.encerrada_em, 'Esta vaga foi encerrada.');
  return { vagas, ancora };
}

/**
 * chamar_pessoas: cria uma chamada (id novo) com um convite por pessoa, todos presos à âncora. Devolve o segredo de cada link só
 * nesta resposta (nunca gravado, nunca no evento, nunca na repetição); a tela monta a mensagem do grupo com o primeiro nome e o
 * link de cada pessoa.
 */
export async function chamarPessoas(a: AmbitoChamada, i: ChamarPessoas): Promise<{ resultado: Record<string, unknown>; segredos: Record<string, string> }> {
  const { tx, s, tenant, gestao, festaId, c, ref, chave, payloadHash } = a;
  const empresaId = tenant.empresaComprovada;
  const { vagas, ancora } = await vagasTravadasDoPainel(tx, empresaId, festaId, i.vagaId);
  exigir(ancora.revisao === i.revisao, MSG_TELA_ANTIGA_VAGA);
  exigir(!mudancas(refDaVaga(ancora), ref).length, MSG_REVISAR);
  // Nada de terceiros antes da trava dos cadastros (r1 e r2 da B1b-3): nem a varredura de vencimentos da função inteira, nem a
  // limpeza das afastadas, porque os eventos citariam cadastros ainda não travados. Ambas valem só para as pessoas chamadas, abaixo.
  const grupo = grupoDaAncora(vagas, ref, ancora);
  const titulares = await titularesDe(tx, empresaId, vagas.map(v => v.id));
  exigir(grupo.some(v => !titulares.has(v.id)), MSG_SEM_VAGA_LIVRE);
  const ids = [...new Set(i.pessoas)].sort();
  exigir(ids.length === i.pessoas.length, 'A mesma pessoa aparece duas vezes na chamada.', 400);
  // Convites vivos (ABERTA ou ESPERA no prazo) das vagas iguais (r2, P2 do Astra: só o grupo, não a função inteira): a mesma
  // pessoa não é chamada duas vezes para o mesmo grupo.
  // As ofertas são travadas aqui, antes dos cadastros (ordem de travas: vagas → ofertas → profissionais): as vivas do grupo e as das
  // pessoas chamadas nas vagas da função (vencimento e afastadas abaixo), num só comando em ordem de id.
  const vivasDoGrupo = `SELECT prestador_id FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND vaga_id=ANY($2::uuid[]) AND estado IN ('ABERTA','ESPERA') ORDER BY id`;
  await tx.query(`SELECT id FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND estado IN ('ABERTA','ESPERA')
      AND (vaga_id=ANY($2::uuid[]) OR (vaga_id=ANY($3::uuid[]) AND prestador_id=ANY($4::uuid[]))) ORDER BY id FOR UPDATE`,
    [empresaId, grupo.map(v => v.id), vagas.map(v => v.id), ids]);
  const pessoas = (await tx.query<{ id: string; nome: string; ativo: boolean; valor_padrao_centavos: number | null }>(
    `SELECT id,nome,ativo,valor_padrao_centavos::int AS valor_padrao_centavos FROM prestadores WHERE empresa_id=$1::uuid AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
    [empresaId, ids])).rows;
  exigir(pessoas.length === ids.length, 'Profissional não encontrado.', 404);
  // Prazo relido pelo relógio do banco depois da espera pelos cadastros (B1b-3, P2 do Astra na r4 da B1b-2): num só instante e num
  // só comando (r1 da B1b-3), as ofertas das pessoas chamadas nas vagas da função que venceram viram VENCIDA com evento; depois, no
  // mesmo instante, as afastadas dessas pessoas ainda no prazo são revogadas (r2: o vencimento tem precedência), e a duplicidade é
  // decidida pelas que seguem vigentes. Só as das pessoas chamadas: as ofertas de terceiros ficam para quem trava o cadastro deles.
  const agora = (await tx.query<{ t: string }>('SELECT clock_timestamp()::text AS t')).rows[0].t;
  const vencidas = (await tx.query<{ id: string; vaga_id: string; festa_id: string; reserva_id: string; prestador_id: string; em: string }>(
    `UPDATE festa_vaga_ofertas x SET estado='VENCIDA',encerrada_em=$4::timestamptz,motivo_fim='Prazo encerrado'
      WHERE x.empresa_id=$1::uuid AND x.vaga_id=ANY($2::uuid[]) AND x.prestador_id=ANY($3::uuid[]) AND x.estado IN ('ABERTA','ESPERA') AND $4::timestamptz>=x.prazo
      RETURNING x.id,x.vaga_id,x.festa_id,x.reserva_id,x.prestador_id,x.encerrada_em::text AS em`, [empresaId, vagas.map(v => v.id), ids, agora])).rows;
  for (const o of vencidas.sort((x, y) => x.id.localeCompare(y.id))) await eventoConvite(tx, { empresaId, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id,
    ofertaId: o.id, prestadorId: o.prestador_id, tipo: 'OFERTA_VENCIDA', origem: 'SISTEMA', usuarioId: null, dados: { motivo: 'Prazo encerrado' }, criadoEm: o.em });
  // Quem foi designado direto depois de um convite de chamada e depois saiu da escala pode ser chamado de novo (r7, P2 do Astra).
  await encerrarAfastadas(tx, empresaId, vagas, ref, null, { pessoas: ids, em: agora });
  const vivas = new Set((await tx.query<{ prestador_id: string }>(vivasDoGrupo, [empresaId, grupo.map(v => v.id)])).rows.map(r => r.prestador_id));
  const escalados = new Set(grupo.flatMap(v => titulares.get(v.id) ?? []));
  for (const p of pessoas) {
    exigir(p.ativo, `${p.nome} está com o cadastro inativo: reative antes de chamar.`);
    exigir(!vivas.has(p.id), `${p.nome} já foi chamada para esta função.`);
    exigir(!escalados.has(p.id), `${p.nome} já está escalada nesta função.`);
    // Trava de 16 e 17 anos no turno da noite (B1b, regra de Felipe 22/12): lida com o cadastro já travado, antes de gravar.
    exigir(!(await menorNoTurnoNoturno(tx, { empresaId, prestadorId: p.id, vagaId: ancora.id })), mensagemMenorNoturnoPainel(p.nome));
  }
  // Valor de cada pessoa pela ordem decidida. A referência da regra só é lida se a vaga não tem valor.
  const regra = ancora.valor_centavos === null ? await valorDaRegra(tx, empresaId, c, ancora.funcao) : null;
  const valores = new Map(pessoas.map(p => [p.id, valorPadrao({ vaga: ancora.valor_centavos, profissional: p.valor_padrao_centavos, regra, gestao: gestao ? i.valorCentavos ?? null : null })]));
  if ([...valores.values()].some(v => v === null)) throw new FestaError(gestao ? MSG_INFORME_VALOR : MSG_PECA_GESTAO_VALOR, gestao ? 409 : 403);
  const { avisos, porPessoa } = await avisosDaChamada(tx, empresaId, ancora, ref, pessoas);
  decidir(avisos, i.confirmarAvisos, i.conflitosVistos);
  const reservas = (await tx.query<ReservaDaVaga>(`SELECT id,prestador_id,ordem,termos_hash,aprovacao_id::text AS aprovacao_id FROM festa_vaga_reservas
    WHERE empresa_id=$1::uuid AND vaga_id=$2::uuid AND removida_em IS NULL ORDER BY ordem,criado_em,id FOR UPDATE`, [empresaId, ancora.id])).rows;
  const novas = pessoas.filter(p => !reservas.some(r => r.prestador_id === p.id)).length;
  exigir(reservas.length + novas <= LIMITE_RESERVAS, 'A lista de reservas desta vaga está cheia.');
  const revisao = ancora.revisao;
  // Posições compactas (r2, P3 do Astra), como no adicionar_reserva: a lista ativa volta a 1..n antes de entrarem as novas.
  for (const [n, r] of reservas.entries()) if (r.ordem !== n + 1) await tx.query('UPDATE festa_vaga_reservas SET ordem=$3 WHERE id=$1 AND empresa_id=$2', [r.id, empresaId, n + 1]);
  const chamadaId = randomUUID();
  const base = { empresaId, festaId, vagaId: ancora.id, origem: 'PAINEL' as const, usuarioId: s.usuario_id };
  const convites: Array<{ ofertaId: string; prestadorId: string; nome: string }> = [];
  const segredos: Record<string, string> = {};
  let prazo = '';
  let ordem = reservas.length;
  for (const p of pessoas) {
    const { valor, origem } = valores.get(p.id)!;
    const termos = termosDaVaga(ancora, valor, null);
    const termosHash = hashTermos(termos);
    // Reserva da pessoa na âncora: a ativa é reaprovada pelo valor padrão; sem reserva, entra no fim da lista já aprovada.
    const atual = reservas.find(r => r.prestador_id === p.id);
    const reservaId = atual
      ? (await tx.query<{ id: string }>(`UPDATE festa_vaga_reservas SET termos_hash=$3,valor_centavos=$4,compensacao_centavos=NULL,aprovada_em=clock_timestamp(),aprovada_por=$5,
          aprovacao_id=CASE WHEN aprovacao_id IS NOT NULL AND termos_hash=$3 THEN aprovacao_id ELSE gen_random_uuid() END WHERE id=$1 AND empresa_id=$2 RETURNING id`,
        [atual.id, empresaId, termosHash, valor, s.usuario_id])).rows[0].id
      : (await tx.query<{ id: string }>(`INSERT INTO festa_vaga_reservas(empresa_id,festa_id,vaga_id,prestador_id,ordem,criado_por,termos_hash,valor_centavos,compensacao_centavos,
          aprovada_em,aprovada_por,aprovacao_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,NULL,clock_timestamp(),$6,gen_random_uuid()) RETURNING id`,
        [empresaId, festaId, ancora.id, p.id, ++ordem, s.usuario_id, termosHash, valor])).rows[0].id;
    await eventoConvite(tx, { ...base, reservaId, prestadorId: p.id, tipo: origem === 'GESTAO' ? 'RESERVA_APROVADA' : 'APROVACAO_PELO_PADRAO',
      dados: { nome: p.nome, chamadaId, origemValor: origem, termos: { funcao: termos.funcao, tarefas: termos.tarefas, turno: { inicio: local(ancora.inicio), fim: local(ancora.fim) } } },
      valores: { valor, compensacao: null } });
    const o = await inserirOferta(tx, { empresaId, festaId, vagaId: ancora.id, reservaId, prestadorId: p.id, revisao, termos, termosHash, valor, compensacao: null,
      prazoMinutos: i.prazoMinutos, usuarioId: s.usuario_id, conflitos: porPessoa.get(p.id) ?? [], chamadaId });
    // Prazo anunciado = o do primeiro convite, o mais cedo do lote (r6, P3 do Astra): nenhum link vence antes do prazo devolvido.
    if (!prazo) prazo = new Date(o.prazo).toISOString();
    segredos[o.id] = o.segredo;
    convites.push({ ofertaId: o.id, prestadorId: p.id, nome: primeiroNome(p.nome) });
    await eventoConvite(tx, { ...base, reservaId, ofertaId: o.id, prestadorId: p.id, tipo: 'OFERTA_CRIADA', dados: { nome: p.nome, chamadaId,
      prazo: localSaoPaulo(new Date(o.prazo)), avisos: [...new Set(avisos.map(x => x.tipo))] }, valores: { valor, compensacao: null }, criadoEm: o.em });
  }
  const resultado = { vagaId: ancora.id, chamadaId, revisao, prazo, convites };
  // A chave da repetição fica no recibo da chamada (UNIQUE empresa_id+chave): sem valores, sem segredos e sem nomes (r3, P3 do
  // Astra: 20 nomes longos passariam do limite de 8.000 bytes); a repetição busca os primeiros nomes no cadastro.
  const recibo = { ...resultado, convites: convites.map(x => ({ ofertaId: x.ofertaId, prestadorId: x.prestadorId })) };
  await eventoConvite(tx, { ...base, chave, payloadHash, tipo: 'CHAMADA_CRIADA', dados: { funcao: ancora.funcao, pessoas: convites.length,
    vagasIguais: grupo.length, avisos: [...new Set(avisos.map(x => x.tipo))], resultado: recibo } });
  return { resultado, segredos };
}

/**
 * reabrir_espera: a primeira da espera recebe um convite novo (link e prazo novos). Festa remarcada ou termos mudados: a ESPERA é
 * encerrada com o motivo e nada é reaberto (a resposta diz `encerrada`).
 */
export async function reabrirEspera(a: AmbitoChamada, i: ReabrirEspera): Promise<{ resultado: Record<string, unknown>; segredo?: string }> {
  const { tx, s, tenant, festaId, ref, chave, payloadHash } = a;
  const empresaId = tenant.empresaComprovada;
  const { vagas, ancora } = await vagasTravadasDoPainel(tx, empresaId, festaId, i.vagaId);
  // Alvo conferido antes de qualquer vencimento (r4, P2 do Astra): da empresa, da âncora pedida, de chamada e na ESPERA.
  const alvo = (await tx.query<{ estado: string; chamada_id: string | null }>(`SELECT estado,chamada_id::text AS chamada_id FROM festa_vaga_ofertas
    WHERE id=$1::uuid AND empresa_id=$2::uuid AND festa_id=$3::uuid AND vaga_id=$4::uuid FOR UPDATE`, [i.ofertaId, empresaId, festaId, ancora.id])).rows[0];
  exigir(alvo, 'Convite não encontrado.', 404);
  exigir(alvo.estado === 'ESPERA' && alvo.chamada_id, MSG_FORA_DA_ESPERA);
  // Vencimento do alvo pelo relógio do banco, gravado com a chave do comando (r4, P2 do Astra): a repetição devolve a mesma
  // resposta e há um só evento de vencimento. Usado no começo, quando ele não é a primeira da fila e no fim (prazo passou
  // entre as conferências).
  const vencerAlvo = async () => {
    const v = (await tx.query<{ reserva_id: string; prestador_id: string; em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t)
      UPDATE festa_vaga_ofertas x SET estado='VENCIDA',encerrada_em=agora.t,motivo_fim='Prazo encerrado' FROM agora
      WHERE x.id=$1::uuid AND x.empresa_id=$2::uuid AND x.estado='ESPERA' AND agora.t>=x.prazo
      RETURNING x.reserva_id,x.prestador_id,x.encerrada_em::text AS em`, [i.ofertaId, empresaId])).rows[0];
    if (!v) return null;
    const resultado = { vagaId: ancora.id, ofertaId: i.ofertaId, encerrada: true, motivo: 'Prazo encerrado' };
    await eventoConvite(tx, { empresaId, festaId, vagaId: ancora.id, reservaId: v.reserva_id, ofertaId: i.ofertaId, prestadorId: v.prestador_id, chave, payloadHash,
      tipo: 'OFERTA_VENCIDA', origem: 'PAINEL', usuarioId: s.usuario_id, dados: { motivo: 'Prazo encerrado', resultado }, criadoEm: v.em });
    return { resultado };
  };
  const vencidoNoInicio = await vencerAlvo();
  if (vencidoNoInicio) return vencidoNoInicio;
  // As outras esperas vencidas viram VENCIDA antes de decidir a fila (r2, P2 do Astra). O alvo fica fora (r6, P2 do Astra): o
  // vencimento dele é sempre o de vencerAlvo, com a chave do comando, e nunca um 409 com rollback.
  for (const v of vagas) await vencerSePassou(tx, empresaId, v.id, i.ofertaId);
  await encerrarAfastadas(tx, empresaId, vagas, ref, i.ofertaId);
  const o = (await tx.query<{ id: string; reserva_id: string; prestador_id: string; termos: unknown; termos_hash: string; valor_centavos: number | null;
    compensacao_centavos: number | null; estado: string; chamada_id: string | null; nome: string }>(
    `SELECT o.id,o.reserva_id,o.prestador_id,o.termos,o.termos_hash,o.valor_centavos::int AS valor_centavos,o.compensacao_centavos::int AS compensacao_centavos,
      o.estado,o.chamada_id::text AS chamada_id,p.nome FROM festa_vaga_ofertas o JOIN prestadores p ON p.empresa_id=o.empresa_id AND p.id=o.prestador_id
    WHERE o.id=$1::uuid AND o.empresa_id=$2::uuid AND o.vaga_id=$3::uuid FOR UPDATE OF o`, [i.ofertaId, empresaId, ancora.id])).rows[0];
  exigir(o, 'Convite não encontrado.', 404);
  exigir(o.estado === 'ESPERA' && o.chamada_id, MSG_FORA_DA_ESPERA);
  const base = { empresaId, festaId, vagaId: ancora.id, origem: 'PAINEL' as const, usuarioId: s.usuario_id };
  const daOferta = { reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id };
  const encerrar = async (motivo: string, comChave: boolean) => {
    const em = (await tx.query<{ em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t) UPDATE festa_vaga_ofertas x SET estado='REVOGADA',encerrada_em=agora.t,motivo_fim=$3
      FROM agora WHERE x.id=$1 AND x.empresa_id=$2 AND x.estado='ESPERA' RETURNING x.encerrada_em::text AS em`, [o.id, empresaId, motivo])).rows[0].em;
    const resultado = { vagaId: ancora.id, ofertaId: o.id, encerrada: true, motivo };
    await eventoConvite(tx, { ...base, ...daOferta, ...(comChave ? { chave, payloadHash } : {}), tipo: 'OFERTA_REVOGADA',
      dados: { nome: o.nome, motivo, ...(comChave ? { resultado } : {}) }, criadoEm: em });
    return { resultado };
  };
  // Remarcação ou termos mudados depois da chamada: a ESPERA não volta a valer.
  if (mudancas(refDaVaga(ancora), ref).length) return encerrar(MOTIVO_REMARCADA_CHAMADA, true);
  if (hashTermos(termosDaVaga(ancora, o.valor_centavos, o.compensacao_centavos)) !== o.termos_hash) return encerrar(MOTIVO_TERMOS_DA_CHAMADA, true);
  // Grupo pelo turno exato da âncora (B1b-2, P2 do Astra): uma vaga da noite com o mesmo hash não entra, então a idade lida na
  // âncora vale para qualquer vaga livre que o convite reaberto possa ocupar.
  const grupo = grupoDaOferta(vagas, ref, { ...o, vaga_id: ancora.id });
  const titulares = await titularesDe(tx, empresaId, vagas.map(v => v.id));
  const livres = grupo.filter(v => !titulares.has(v.id)).length;
  // Toda recusa confere antes o prazo do alvo pelo relógio do banco (r7, P2 do Astra): se ele passou durante a varredura, a
  // resposta é o vencimento gravado com a chave (repetição igual, um só evento), não um 409 que desfaz tudo e deixa a ESPERA viva.
  const recusar = async (msg: string) => {
    const vencido = await vencerAlvo();
    if (vencido) return vencido;
    throw new FestaError(msg, 409);
  };
  if (!livres) return recusar(MSG_SEM_VAGA_LIVRE);
  // Uma reabertura por vez no grupo (regra aprovada por Felipe, r6, P1 do Astra): com duas vivas, a Gestão encerrar uma vaga
  // deixava cada link descontando o outro e a prioridade se invertia.
  if (await reabertasVivas(tx, empresaId, vagas, ref, grupo.map(v => v.id))) return recusar(MSG_REABERTA_AGUARDANDO);
  // Fila do grupo (ofertas travadas) e, junto, os cadastros que decidem a prioridade com o do alvo, em ordem de id (r2 do Astra,
  // P2): a idade do alvo e a dos que estão na frente são lidas com todos eles já travados.
  const fila = await filaDoGrupo(tx, empresaId, grupo.map(v => v.id), o.prestador_id);
  const p = (await tx.query<{ ativo: boolean }>('SELECT ativo FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR UPDATE', [o.prestador_id, empresaId])).rows[0];
  if (p?.ativo !== true) return recusar(`${o.nome} está com o cadastro inativo: reative antes de chamar.`);
  // Trava de 16 e 17 anos no turno da noite (B1b, regra de Felipe 22/12): lida com o cadastro já travado, antes de gravar.
  if (await menorNoTurnoNoturno(tx, { empresaId, prestadorId: o.prestador_id, vagaId: ancora.id })) return recusar(mensagemMenorNoturnoPainel(o.nome));
  const r = (await tx.query<{ id: string; termos_hash: string | null }>('SELECT id,termos_hash FROM festa_vaga_reservas WHERE id=$1::uuid AND empresa_id=$2::uuid AND removida_em IS NULL FOR UPDATE',
    [o.reserva_id, empresaId])).rows[0];
  if (!r) return recusar('A reserva desta pessoa foi removida.');
  // Aprovação nova com outros termos depois do aceite (r2, P1 do Astra): a espera não volta com os termos antigos.
  if (r.termos_hash !== o.termos_hash) return encerrar(MOTIVO_TERMOS_DA_CHAMADA, true);
  // Só a primeira elegível da fila do grupo (r2, P1 do Astra), decidida com as vagas e as ofertas travadas.
  const primeira = primeiraDaFila(fila, vagas, ref);
  if (primeira?.id !== o.id) {
    // Prazo do alvo pode ter passado depois da varredura (r4, P2 do Astra): vence com a chave em vez de responder prioridade.
    const vencido = await vencerAlvo();
    if (vencido) return vencido;
    throw new FestaError(MSG_NAO_E_A_PRIMEIRA, 409);
  }
  // Avisos que pedem confirmação (ou conflitos demais) também conferem antes o prazo do alvo (r8, P2 do Astra): se ele passou
  // durante os avisos, a resposta é o vencimento gravado com a chave, não os avisos com rollback.
  let avisosDoAlvo: Awaited<ReturnType<typeof avisosDaChamada>>;
  try {
    avisosDoAlvo = await avisosDaChamada(tx, empresaId, ancora, ref, [{ id: o.prestador_id, nome: o.nome }]);
    decidir(avisosDoAlvo.avisos, i.confirmarAvisos, i.conflitosVistos);
  } catch (erro) {
    if (erro instanceof EquipeAvisos || erro instanceof FestaError) {
      const vencido = await vencerAlvo();
      if (vencido) return vencido;
    }
    throw erro;
  }
  const { avisos, porPessoa } = avisosDoAlvo;
  // Prazo e reabertura decididos no mesmo instante do banco (r3, P2 do Astra): passou entre as conferências, vence e não reabre.
  const fim = (await tx.query<{ em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t) UPDATE festa_vaga_ofertas x SET estado='REVOGADA',encerrada_em=agora.t,motivo_fim=$3
    FROM agora WHERE x.id=$1 AND x.empresa_id=$2 AND x.estado='ESPERA' AND agora.t<x.prazo RETURNING x.encerrada_em::text AS em`, [o.id, empresaId, MOTIVO_REABERTO])).rows[0]?.em;
  if (!fim) {
    const vencido = await vencerAlvo();
    exigir(vencido, MSG_FORA_DA_ESPERA);
    return vencido!;
  }
  await eventoConvite(tx, { ...base, ...daOferta, tipo: 'OFERTA_REVOGADA', dados: { nome: o.nome, motivo: MOTIVO_REABERTO }, criadoEm: fim });
  const revisao = ancora.revisao;
  const nova = await inserirOferta(tx, { empresaId, festaId, vagaId: ancora.id, reservaId: o.reserva_id, prestadorId: o.prestador_id, revisao, termos: o.termos,
    termosHash: o.termos_hash, valor: o.valor_centavos, compensacao: o.compensacao_centavos, prazoMinutos: i.prazoMinutos, usuarioId: s.usuario_id,
    conflitos: porPessoa.get(o.prestador_id) ?? [], chamadaId: o.chamada_id! });
  const resultado = { vagaId: ancora.id, ofertaId: nova.id, ofertaAnterior: o.id, chamadaId: o.chamada_id, prestadorId: o.prestador_id, nome: primeiroNome(o.nome),
    prazo: new Date(nova.prazo).toISOString(), revisao };
  await eventoConvite(tx, { ...base, reservaId: o.reserva_id, ofertaId: nova.id, prestadorId: o.prestador_id, chave, payloadHash, tipo: 'ESPERA_REABERTA',
    dados: { nome: o.nome, chamadaId: o.chamada_id, prazo: localSaoPaulo(new Date(nova.prazo)), avisos: [...new Set(avisos.map(x => x.tipo))], resultado },
    valores: { valor: o.valor_centavos, compensacao: o.compensacao_centavos }, criadoEm: nova.em });
  return { resultado, segredo: nova.segredo };
}

// ---------------------------------------------------------------------------------------------------------------- leitura

type OfertaDaChamada = { id: string; vaga_id: string; prestador_id: string; chamada_id: string; estado: string; prazo: Date; encerrada_em: Date | null;
  motivo_fim: string | null; link_aberto_em: string | null; emissoes: number; termos_hash: string; valor_centavos: number | null; compensacao_centavos: number | null;
  nome: string; telefone: string | null; criado_em: Date; ativo: boolean; reserva_ok: boolean; reserva_id: string; ordem_us: string | null };

/**
 * Chamadas da festa para o painel: por chamada, os convites, a lista de espera (ordem do aceite) e o aviso "Fulana desistiu.
 * Primeira da espera: Beltrana" quando há vaga livre no grupo e alguém esperando. Valores só para a Gestão.
 */
export async function chamadasDaFesta(tx: DbExecutor, empresaId: string, festaId: string, vagas: VagaLinha[], ref: RefFesta, relogio: { agora: string }, gestao: boolean) {
  const ofertas = (await tx.query<OfertaDaChamada>(`SELECT o.id,o.vaga_id,o.prestador_id,o.chamada_id::text AS chamada_id,o.estado,o.prazo,o.encerrada_em,o.motivo_fim,
      o.link_aberto_em::text AS link_aberto_em,o.emissoes,o.termos_hash,o.valor_centavos::int AS valor_centavos,o.compensacao_centavos::int AS compensacao_centavos,
      ${SQL_NOME_NO_HISTORICO},p.telefone,o.criado_em,p.ativo,o.reserva_id,(extract(epoch FROM o.encerrada_em)*1000000)::bigint::text AS ordem_us,(r.id IS NOT NULL AND r.removida_em IS NULL AND r.termos_hash IS NOT DISTINCT FROM o.termos_hash) AS reserva_ok
    FROM festa_vaga_ofertas o JOIN prestadores p ON p.empresa_id=o.empresa_id AND p.id=o.prestador_id
      LEFT JOIN festa_vaga_reservas r ON r.empresa_id=o.empresa_id AND r.id=o.reserva_id
    WHERE o.empresa_id=$1::uuid AND o.festa_id=$2::uuid AND o.chamada_id IS NOT NULL ORDER BY o.criado_em,o.id`, [empresaId, festaId])).rows;
  if (!ofertas.length) return [];
  const menor = await marcarMenores(tx, empresaId, ofertas.filter(o => o.estado === 'ESPERA'));
  // Um só instante do banco depois das travas (B1b-2 r3, P2 do Astra): devolvido a quem chama (o painel usa o mesmo nas vagas e
  // nas guardas) e usado aqui na releitura e no estado de cada convite, sem um segundo relógio no meio da resposta.
  // Em texto do banco, com microssegundos (B1b-3, P3 do Astra): o prazo é comparado sem truncar em milissegundos.
  const agora = (await tx.query<{ agora: string }>('SELECT clock_timestamp()::text AS agora')).rows[0].agora;
  relogio.agora = agora;
  // Estado, prazo e cadastro relidos depois das travas de marcarMenores (r4 do Astra, P2), com o instante único acima: a
  // primeira que venceu ou foi inativada durante a espera não aparece como a primeira, igual ao reabrir_espera. Desde a B1b-2
  // (P2 do Astra) as ABERTAS também são relidas: uma reaberta que vence nessa espera não segue contando em aguardandoResposta.
  const venceuNaEspera = new Set<string>();
  const daEspera = ofertas.filter(o => o.estado === 'ESPERA' || o.estado === 'ABERTA');
  if (daEspera.length) {
    const relidas = new Map((await tx.query<{ id: string; estado: string; vencida: boolean; ativo: boolean }>(`SELECT o.id,o.estado,$3::timestamptz>=o.prazo AS vencida,coalesce(p.ativo,false) AS ativo
      FROM festa_vaga_ofertas o LEFT JOIN prestadores p ON p.empresa_id=o.empresa_id AND p.id=o.prestador_id
      WHERE o.empresa_id=$1::uuid AND o.id=ANY($2::uuid[])`, [empresaId, daEspera.map(o => o.id), agora])).rows.map(r => [r.id, r] as const));
    for (const o of daEspera) {
      const r = relidas.get(o.id);
      if (!r) continue;
      o.estado = r.estado; o.ativo = r.ativo;
      if (r.vencida) venceuNaEspera.add(o.id);
    }
  }
  const titulares = await titularesDe(tx, empresaId, vagas.map(v => v.id));
  // Vagas em que a pessoa de cada oferta é titular ou foi designada depois do convite (r6): a mesma regra de afastadaSql.
  const designadasDe = new Map<string, string[]>();
  for (const r of (await tx.query<{ oferta_id: string; vaga_id: string }>(`SELECT o.id AS oferta_id,d.vaga_id FROM festa_vaga_ofertas o
      JOIN festa_designacoes d ON d.empresa_id=o.empresa_id AND d.prestador_id=o.prestador_id AND d.vaga_id=ANY($2::uuid[])
        AND (d.fim_vigencia IS NULL OR d.inicio_vigencia>=o.criado_em)
    WHERE o.empresa_id=$1::uuid AND o.id=ANY($3::uuid[])`, [empresaId, vagas.map(v => v.id), ofertas.map(o => o.id)])).rows)
    designadasDe.set(r.oferta_id, [...(designadasDe.get(r.oferta_id) ?? []), r.vaga_id]);
  // Aceite e a escala que ele criou (r6, P2 do Astra): a vaga só aparece ocupada enquanto a escala vale; a que terminou volta à
  // parte com o motivo do fim, e o aceite histórico continua guardado.
  const aceites = new Map((await tx.query<{ oferta_id: string; vaga_id: string; vale: boolean; motivo_fim: string | null }>(`SELECT a.oferta_id,a.vaga_id,d.fim_vigencia IS NULL AS vale,d.motivo_fim
      FROM festa_vaga_aceites a JOIN festa_designacoes d ON d.empresa_id=a.empresa_id AND d.id=a.designacao_id WHERE a.empresa_id=$1::uuid AND a.oferta_id=ANY($2::uuid[])`,
    [empresaId, ofertas.map(o => o.id)])).rows.map(r => [r.oferta_id, r] as const));
  const porChamada = new Map<string, OfertaDaChamada[]>();
  for (const o of ofertas) porChamada.set(o.chamada_id, [...(porChamada.get(o.chamada_id) ?? []), o]);
  const valoresDe = (o: OfertaDaChamada) => (gestao ? { valorCentavos: o.valor_centavos } : {});
  return [...porChamada.entries()].map(([chamadaId, lista]) => {
    const ancora = vagas.find(v => v.id === lista[0].vaga_id) ?? null;
    // Grupo atual pela última oferta (mesmos termos): vagas abertas, sem remarcação, com o hash dos termos dela.
    const grupo = ancora ? grupoDaOferta(vagas, ref, lista.at(-1)!) : [];
    const livres = grupo.filter(v => !titulares.has(v.id)).length;
    // A espera também vence pelo prazo (r2, P2 do Astra).
    const estado = (o: OfertaDaChamada) => ((o.estado === 'ABERTA' || o.estado === 'ESPERA') && venceuNaEspera.has(o.id) ? 'VENCIDA' : o.estado);
    const naFila = (o: OfertaDaChamada) => ({ ...o, encerrada_em: o.encerrada_em!, ordem_us: o.ordem_us! });
    const espera = ordemDaFila(lista.filter(o => estado(o) === 'ESPERA').map(naFila));
    // A fila é do grupo (todas as chamadas das vagas iguais), com a mesma regra do reabrir_espera (r2, P1 do Astra).
    const idsDoGrupo = new Set(grupo.map(v => v.id));
    const afastada = (o: OfertaDaChamada) => (designadasDe.get(o.id) ?? []).some(id => idsDoGrupo.has(id));
    const primeira = primeiraDaFila(ofertas.filter(o => estado(o) === 'ESPERA' && idsDoGrupo.has(o.vaga_id)).map(o => ({ ...naFila(o), escalada: afastada(o), menorNoturno: menor(o) })), vagas, ref);
    // Reabertura ainda aberta e no prazo segura uma vaga livre (r3, P1 do Astra): o painel desconta, como o reabrir_espera.
    const reaberta = (o: OfertaDaChamada) => estado(o) === 'ABERTA' && ofertas.some(x => x.id !== o.id && x.reserva_id === o.reserva_id && x.chamada_id === o.chamada_id
      && x.estado === 'REVOGADA' && x.motivo_fim === MOTIVO_REABERTO);
    const aguardando = ofertas.filter(o => idsDoGrupo.has(o.vaga_id) && reaberta(o) && !afastada(o)).length;
    // Uma reabertura por vez (r6): enquanto uma aguarda resposta, não há "Abriu uma vaga" nem botão de reabrir.
    const disponiveis = aguardando ? 0 : livres;
    // Sem causa estruturada de desistência, o aviso não atribui a decisão a ninguém (r3, P2 do Astra).
    const aviso = disponiveis && primeira ? `Abriu uma vaga. Primeira da espera: ${primeiroNome(primeira.nome)}` : null;
    return {
      chamadaId, vagaId: lista[0].vaga_id, funcao: ancora?.funcao ?? null, vagas: grupo.map(v => v.id), livres, aguardandoResposta: aguardando,
      ativa: lista.some(o => estado(o) === 'ABERTA' || estado(o) === 'ESPERA'),
      convites: lista.map(o => ({ ofertaId: o.id, prestadorId: o.prestador_id, nome: o.nome, telefone: o.telefone, estado: estado(o), prazo: new Date(o.prazo).toISOString(),
        criadoEm: localSaoPaulo(new Date(o.criado_em)), encerradaEm: o.encerrada_em ? localSaoPaulo(new Date(o.encerrada_em)) : null, motivoFim: o.motivo_fim,
        linkAbertoEm: o.link_aberto_em, emissoes: o.emissoes, escaladaDireto: (estado(o) === 'ABERTA' || estado(o) === 'ESPERA') && afastada(o), vagaOcupada: aceites.get(o.id)?.vale ? aceites.get(o.id)!.vaga_id : null,
        aceiteEncerrado: aceites.get(o.id) && !aceites.get(o.id)!.vale ? { vagaId: aceites.get(o.id)!.vaga_id, motivo: aceites.get(o.id)!.motivo_fim } : null, ...valoresDe(o) })),
      espera: espera.map(o => ({ ofertaId: o.id, prestadorId: o.prestador_id, nome: o.nome, desde: localSaoPaulo(new Date(o.encerrada_em!)), podeReabrir: primeira?.id === o.id && disponiveis > 0 })),
      primeiraDaEspera: primeira ? { ofertaId: primeira.id, nome: primeira.nome } : null,
      aviso,
    };
  });
}

/**
 * Equipe da última festa da empresa: a de início (data e horário do evento no contrato, fuso de São Paulo) mais recente antes do
 * início desta e já começada (r3, P2 do Astra: duas festas no mesmo dia e turno de montagem antecipado não confundem a ordem),
 * não removida nem cancelada. Por função, só nomes e ids das pessoas com escala vigente em vaga aberta e cadastro ativo. Sem
 * valores, telefones nem dados de terceiros. Nenhuma: null.
 */
export async function equipeDaUltimaFesta(tx: DbExecutor, empresaId: string, festaId: string, ref: RefFesta) {
  // Data e hora inicial direto para o instante no fuso da festa (r4, P1 do Astra: início 23:59 não é turno vazio).
  const inicioDe = (r: RefFesta) => (r.data && dataValida(r.data) ? instanteSaoPaulo(`${r.data}T${(r.inicio && horaValida(r.inicio) ? r.inicio : '00:00').slice(0, 5)}:00`) : null);
  const agora = new Date((await tx.query<{ t: string }>('SELECT clock_timestamp()::text AS t')).rows[0].t);
  const desta = inicioDe(ref);
  const limite = desta && desta < agora ? desta : agora;
  // Candidatas pela data do contrato (texto ISO, sem converter no banco o que pode estar malformado), por dia decrescente e em
  // páginas (r4, P2 do Astra): a ordem fina pelo instante é feita aqui, e a busca só para quando um dia inteiro anterior ao da
  // melhor candidata aparece (toda festa de um dia anterior começa antes) ou as candidatas acabam.
  const PAGINA = 60;
  let ultima: { festa_id: string; inicio: Date; dia: string } | undefined;
  for (let pagina = 0; ; pagina++) {
    // A festa anterior é escolhida entre as festas da empresa (r8, P2 do Astra), com ou sem equipe: partir das designações
    // vigentes pulava uma festa sem ninguém escalado e devolvia a equipe de uma festa mais antiga. Sem equipe, a lista sai vazia.
    const candidatas = (await tx.query<{ festa_id: string; snapshot: unknown; dia: string }>(`SELECT f.id AS festa_id,ver.snapshot,left(ver.snapshot->'evento'->>'data',10) AS dia
        FROM festas f
        JOIN contratos co ON co.id=f.contrato_id AND co.status<>'CANCELADO'
        JOIN fechamentos fe ON fe.id=co.fechamento_id AND fe.empresa_id=$1::uuid
        JOIN contrato_fluxos fl ON fl.contrato_id=co.id
        JOIN contrato_versoes ver ON ver.id=fl.versao_vigente_id
      WHERE f.invalidada_em IS NULL AND f.id<>$2::uuid
        AND left(ver.snapshot->'evento'->>'data',10)<=$3 ORDER BY dia DESC,f.id LIMIT $4 OFFSET $5`,
    [empresaId, festaId, localSaoPaulo(limite).slice(0, 10), PAGINA, pagina * PAGINA])).rows;
    for (const c of candidatas) {
      const i = inicioDe(refDoSnapshot(c.snapshot));
      if (i && i < limite && (!ultima || i.getTime() > ultima.inicio.getTime() || (i.getTime() === ultima.inicio.getTime() && c.festa_id < ultima.festa_id))) {
        ultima = { festa_id: c.festa_id, inicio: i, dia: c.dia };
      }
    }
    if (candidatas.length < PAGINA || (ultima && candidatas.at(-1)!.dia < ultima.dia)) break;
  }
  if (!ultima) return null;
  const linhas = (await tx.query<{ funcao: string; prestador_id: string; nome: string }>(`SELECT v.funcao,p.id AS prestador_id,p.nome FROM festa_designacoes d
      JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id AND v.encerrada_em IS NULL
      JOIN prestadores p ON p.empresa_id=d.empresa_id AND p.id=d.prestador_id AND p.ativo
    WHERE d.empresa_id=$1::uuid AND v.festa_id=$2::uuid AND d.fim_vigencia IS NULL ORDER BY v.funcao,p.nome,p.id`, [empresaId, ultima.festa_id])).rows;
  const porFuncao = new Map<string, Array<{ prestadorId: string; nome: string }>>();
  for (const l of linhas) {
    const lista = porFuncao.get(l.funcao) ?? [];
    if (!lista.some(x => x.prestadorId === l.prestador_id)) lista.push({ prestadorId: l.prestador_id, nome: l.nome });
    porFuncao.set(l.funcao, lista);
  }
  return { data: localSaoPaulo(new Date(ultima.inicio)).slice(0, 10), porFuncao: [...porFuncao.entries()].map(([funcao, pessoas]) => ({ funcao, pessoas })) };
}

// ------------------------------------------------------------------------------------------------------- página pública

export type OfertaDaPagina = { id: string; empresa_id: string; festa_id: string; vaga_id: string; prestador_id: string; termos_hash: string;
  valor_centavos: number | null; compensacao_centavos: number | null; termos: Record<string, unknown> };

/**
 * Conferência do convite de chamada na página pública, com as vagas da função travadas por id (a âncora incluída), na ordem do
 * desenho. Devolve a âncora (para mostrar), a vaga livre que o aceite ocuparia (null = grupo cheio: aceite vai para a espera).
 * `ref` e o contrato já foram conferidos por quem chama.
 * Também devolve a vaga candidata (`candidata`: a livre sem descontar a guarda, a única que o aceite pode vir a ocupar) e `relerLivre`, que recalcula a
 * vaga livre pelo relógio do banco de agora (B1b-2, P2 do Astra): uma reabertura que vence enquanto o aceite espera os cadastros
 * deixa de guardar a vaga. Os titulares não mudam nessa espera: designar e tirar titular travam as mesmas vagas da função.
 */
export async function conferirVagasDaChamada(tx: DbExecutor, o: OfertaDaPagina, ref: RefFesta) {
  const funcao = typeof o.termos.funcao === 'string' ? o.termos.funcao : '';
  const { vagas, ancora } = await travarVagasDaFuncao(tx, o.empresa_id, o.festa_id, o.vaga_id, funcao);
  if (!ancora || ancora.encerrada_em) return { ok: false as const, remarcada: false };
  if (mudancas(refDaVaga(ancora), ref).length) return { ok: false as const, remarcada: true };
  if (hashTermos(termosDaVaga(ancora, o.valor_centavos, o.compensacao_centavos)) !== o.termos_hash) return { ok: false as const, remarcada: false };
  const grupo = grupoDaOferta(vagas, ref, o);
  const titulares = await titularesDe(tx, o.empresa_id, vagas.map(v => v.id));
  // Designada direto numa vaga do grupo depois da chamada (r4, P2 do Astra): o link da chamada não vale mais para ela.
  const afastada = grupo.some(v => titulares.get(v.id) === o.prestador_id) || !!(await tx.query(`SELECT 1 FROM festa_vaga_ofertas o WHERE o.id=$1::uuid AND o.empresa_id=$3::uuid
    AND ${afastadaSql('$2')}`, [o.id, grupo.map(v => v.id), o.empresa_id])).rowCount;
  if (afastada) return { ok: false as const, remarcada: false, jaEscalada: true };
  // Vaga guardada para a reabertura de outra pessoa não conta como livre (r5): o aceite vai para a espera, atrás dela.
  const livreAgora = async () => ((await livresParaAceite(tx, o.empresa_id, vagas, grupo, titulares, o.id, ref)) > 0 ? vagaLivre(grupo, titulares, ancora.id) : null);
  return { ok: true as const, ancora, livre: await livreAgora(), candidata: vagaLivre(grupo, titulares, ancora.id), relerLivre: livreAgora };
}
