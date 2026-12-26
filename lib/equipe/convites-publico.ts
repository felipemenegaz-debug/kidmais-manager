import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { contrato as contratoDaFesta } from '../festas/repository';
import { localSaoPaulo, mudancas } from './domain';
import { COLUNAS_VAGA, conflitos, nomeDe, nomesDasUnidades, refDaFesta, refDaVaga, type VagaLinha } from './service';
import { hashSegredo, hashTermos, termosDaVaga, tokenConflito, tokenLegado } from './convites-dominio';
import { respostaPublicaSchema } from './convites-schema';
import { chamadaInstalada, convitesInstalados, eventoConvite, vencerSePassou } from './convites-eventos';
import { conferirVagasDaChamada, MOTIVO_JA_ESCALADA, MOTIVO_REABERTO, vagaGuardadaParaReaberta } from './convites-chamada';
import { menorNoTurnoNoturno, MSG_MENOR_NOTURNO_PESSOA } from './menor-noturno';

/**
 * Página pública do convite (M02-F2): quem tem o link vê, aceita ou recusa. Sem sessão: a única credencial é a posse do
 * segredo (o banco só tem o hash). Regras:
 * - Nada antes da ação explícita: a página (GET/HEAD) é genérica; os detalhes saem só no POST "ver", que registra
 *   LINK_ABERTO. Leitura automática (pré-visualização de link, robô) não chega aqui, porque o segredo está no fragmento.
 * - Segredo inexistente (errado ou de link reemitido) responde sempre a mesma coisa genérica: INDISPONIVEL.
 * - Segredo válido de convite que já não vale (r2, decisão 3 do maestro): mensagem simples e específica, sem dado de
 *   terceiros: "Esta vaga já foi preenchida." (a vaga tem titular) ou "Este convite não está mais disponível.".
 * - "ver" segue a mesma ordem de travas do aceite (… → vaga → oferta) e só mostra os detalhes se o convite vale com a oferta
 *   travada (r2, P1).
 * - Aceitar e recusar seguem a ordem de travas do painel (fechamento → contrato → fluxo → vaga → oferta → profissional),
 *   reconferem tudo com a vaga travada e mudam a oferta por UPDATE condicional (ABERTA, mesmo segredo, antes do prazo pela
 *   hora do servidor): prazo que vence entre a leitura e a transição não aceita (r2, P1). A designação nasce na mesma
 *   transação, com o aceite imutável (origem POSSE_DO_LINK).
 * - Conflito de agenda: só os confirmados pelo buffet ao convidar (conflitos_autorizados da oferta) deixam aceitar; um
 *   conflito novo não confirma (r2, decisão 2). Dois aceites do mesmo profissional em festas diferentes se enfileiram na
 *   trava do profissional, e o segundo vê a designação do primeiro.
 * - Repetição: recusar de novo devolve RECUSADA; aceitar de novo devolve ACEITA só enquanto a designação daquele aceite
 *   está vigente (r2, decisão 6).
 * - O segredo nunca é gravado, registrado em log nem devolvido; erro nunca leva o segredo.
 * - Conta do app (B1b, 23/12/2026): responderConviteDaConta usa o mesmo caminho, achando a oferta pelo id, empresa e cadastro
 *   do vínculo da sessão (nunca pelo pedido). Não registra LINK_ABERTO (ninguém abriu o link) e grava a origem SESSAO_APP (181).
 *   A sessão é revalidada (pessoa presa) depois de travar o cadastro, antes de qualquer gravação da pessoa.
 * - 16 e 17 anos (B1b, regra de Felipe 22/12): turno que passa das 22h ou começa antes das 5h não é aceito; recusar segue
 *   valendo. O "ver" já avisa. Decidido com o cadastro travado; a recusa do aceite não grava nada.
 * - Plano: responder ao convite já criado não confere plano (decisão 1 do maestro: o link segue valendo no Essencial e para
 *   empresa que deixou de ter o direito comprovado; criar e reemitir é que exigem o direito, em convites.ts).
 * - Empresa (r5, P1 do Astra): ver, aceitar e recusar travam a empresa (FOR SHARE, logo depois do criador da oferta) antes de
 *   qualquer outra trava, com o status lido com a trava e mantida até o COMMIT; a suspensão (UPDATE do status) espera ou já valeu. Empresa não ATIVA: nada sai, nada grava.
 * - Ordem completa (r5, P2 do Astra), a mesma do painel e da suspensão: criador da oferta (FOR KEY SHARE, o modo da FK
 *   criada_por da designação) → empresa (FOR SHARE) → configuração da agenda → fechamento → contrato → fluxo → vaga →
 *   oferta → profissional. O criador vem antes de tudo porque o painel dele trava o usuário (FOR UPDATE) antes da empresa.
 * - Um só relógio por transição (r5, P3): estado, encerramento, motivo e evento com o mesmo instante. Vale também (r6, P2 do
 *   Astra) para o "ver" (o instante que autoriza mostrar os detalhes é o gravado na primeira abertura; o UPDATE confere o prazo
 *   com ele) e para o aceite (aceito_em do aceite imutável, início da escala, revisão da vaga e evento com o instante da transição).
 * - Primeira operação depois da pausa da chave (r6, P2 do Astra): a festa pode ter sido cancelada ou removida com
 *   EQUIPE_ENABLED desligada, e a escala só é encerrada pela retomada da F1 (leitura do painel ou exportação). Aqui nada depende
 *   dela: "aceito" e "vaga preenchida" só saem com escala vigente em vaga aberta de festa válida com contratação não cancelada.
 */

export const INDISPONIVEL = { situacao: 'INDISPONIVEL' as const, mensagem: 'Este convite não está disponível. Se precisar, fale com o buffet que enviou o link.' };
export { MOTIVO_JA_ESCALADA };
export const VAGA_PREENCHIDA = { situacao: 'INDISPONIVEL' as const, mensagem: 'Esta vaga já foi preenchida.' };
export const CONVITE_ENCERRADO = { situacao: 'INDISPONIVEL' as const, mensagem: 'Este convite não está mais disponível.' };
export const NAO_CONFIRMADO = { situacao: 'NAO_CONFIRMADO' as const, mensagem: 'Não foi possível confirmar agora. Fale com o buffet que enviou o link.' };
export const MOTIVO_REMARCADA = 'A festa foi remarcada ou mudou de unidade ou salão.';
export const MSG_ESPERA = 'A vaga já foi preenchida: você ficou na lista de espera. Se abrir uma vaga, o buffet manda um convite novo.';
export const MOTIVO_SAIU_DA_ESPERA = 'Saiu da lista de espera';
export const MOTIVO_VAGA_OCUPADA_PELA_CHAMADA = 'A vaga foi ocupada por quem aceitou a chamada.';
/** Aceite recusado pela trava de 16 e 17 anos no turno da noite: nada gravado, o convite segue aberto para recusar. */
export const MENOR_NOTURNO = { situacao: 'INDISPONIVEL' as const, mensagem: MSG_MENOR_NOTURNO_PESSOA, menorNoturno: true as const };

type OfertaPublica = {
  id: string; empresa_id: string; festa_id: string; vaga_id: string; reserva_id: string; prestador_id: string; vaga_revisao: number; termos_hash: string;
  token_hash: string; valor_centavos: number | null; compensacao_centavos: number | null; prazo: Date; estado: string; criado_por: string;
  link_aberto_em: string | null; link_emitido_em: string; vencida: boolean; termos: Record<string, unknown>; conflitos_autorizados: string[]; criado_em: string;
  /** Chamada em lote (175), lida por to_jsonb: a mesma consulta serve com e sem a migration. */
  chamada_id: string | null;
  motivo_fim: string | null;
};
const COLUNAS = `o.id,o.empresa_id,o.festa_id,o.vaga_id,o.reserva_id,o.prestador_id,o.vaga_revisao,o.termos_hash,o.token_hash,o.valor_centavos::int AS valor_centavos,
  o.compensacao_centavos::int AS compensacao_centavos,o.prazo,o.estado,o.criado_por,o.link_aberto_em::text AS link_aberto_em,o.link_emitido_em::text AS link_emitido_em,
  clock_timestamp()>=o.prazo AS vencida,o.motivo_fim,o.termos,o.conflitos_autorizados::text[] AS conflitos_autorizados,to_jsonb(o)->>'chamada_id' AS chamada_id,o.criado_em::text AS criado_em`;

type Conferida = { ok: true; v: VagaLinha; buffet: string; pessoa: string } | { ok: false; remarcada: boolean; guardada?: boolean };

/**
 * Primeira trava de ver, aceitar e recusar (r5). Devolve o nome do buffet se a empresa está ATIVA com a trava; senão null.
 * 1. O criador da oferta, FOR KEY SHARE: é a trava que a FK criada_por da designação pede no fim do aceite. Pedida só ali,
 *    vinha depois do contrato e da vaga, enquanto o painel do criador trava o usuário antes deles: deadlock (P2 do Astra).
 * 2. A empresa, FOR SHARE (como meu-pedido e o comprovante da pré-reserva): conflita com o UPDATE do status (FOR NO KEY
 *    UPDATE) e com o FOR UPDATE do painel e da suspensão, que travam usuário → empresa, na mesma ordem. O status é o lido
 *    com a trava (READ COMMITTED devolve a versão gravada depois da espera) e vale até o COMMIT (P1 do Astra).
 */
async function travarEmpresaAtiva(tx: DbExecutor, o: OfertaPublica): Promise<string | null> {
  await tx.query('SELECT 1 FROM usuarios_administrativos WHERE id=$1::uuid FOR KEY SHARE', [o.criado_por]);
  const e = (await tx.query<{ status: string; nome: string }>('SELECT status,nome FROM empresas WHERE id=$1::uuid FOR SHARE', [o.empresa_id])).rows[0];
  return e?.status === 'ATIVA' ? e.nome : null;
}

/** Tudo o que precisa valer para a oferta ser mostrada ou respondida (exceto estado e prazo, conferidos por quem chama). */
async function conferir(tx: DbExecutor, o: OfertaPublica, buffet: string): Promise<Conferida> {
  const nao = { ok: false as const, remarcada: false };
  // O status da empresa já foi lido com a trava (travarEmpresaAtiva); aqui só a cadeia festa → contrato → fechamento.
  const f = (await tx.query<{ contrato_id: string; invalidada_em: string | null }>(
    `SELECT f.contrato_id,f.invalidada_em::text FROM festas f JOIN contratos co ON co.id=f.contrato_id
       JOIN fechamentos fe ON fe.id=co.fechamento_id WHERE f.id=$1::uuid AND fe.empresa_id=$2::uuid`,
    [o.festa_id, o.empresa_id])).rows[0];
  if (!f || f.invalidada_em) return nao;
  const c = await contratoDaFesta(tx, f.contrato_id, true);
  if (!c || c.status === 'CANCELADO') return nao;
  const v = (await tx.query<VagaLinha>(`SELECT ${COLUNAS_VAGA} FROM festa_vagas v WHERE v.id=$1::uuid AND v.empresa_id=$2::uuid AND v.festa_id=$3::uuid FOR UPDATE`,
    [o.vaga_id, o.empresa_id, o.festa_id])).rows[0];
  if (!v || v.encerrada_em || v.revisao !== o.vaga_revisao) return nao;
  const ref = await refDaFesta(tx, c);
  if (mudancas(refDaVaga(v), ref).length) return { ok: false, remarcada: true };
  if (hashTermos(termosDaVaga(v, o.valor_centavos, o.compensacao_centavos)) !== o.termos_hash) return nao;
  if (await temTitular(tx, o)) return nao;
  // Vaga guardada para quem foi reaberto da lista de espera (regra de Felipe, 22/12, r5): o convite individual vê vaga preenchida.
  if (await chamadaInstalada(tx) && await vagaGuardadaParaReaberta(tx, o.empresa_id, o.festa_id, v, ref)) return { ...nao, guardada: true };
  // Cadastro ativo decidido por quem chama, com a linha travada (r4 do Astra, P2): aqui só o nome, para a reativação confirmada
  // durante a espera valer na própria resposta.
  const p = (await tx.query<{ nome: string }>('SELECT nome FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid', [o.prestador_id, o.empresa_id])).rows[0];
  if (!p) return nao;
  return { ok: true, v, buffet, pessoa: p.nome };
}

/** Escala que vale de verdade: designação vigente em vaga aberta de festa não removida com contratação não cancelada (r6). */
const ESCALA_VALE = `JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id AND v.encerrada_em IS NULL
    JOIN festas f ON f.id=v.festa_id AND f.invalidada_em IS NULL
    JOIN contratos co ON co.id=f.contrato_id AND co.status<>'CANCELADO'
    JOIN fechamentos fe ON fe.id=co.fechamento_id AND fe.empresa_id=d.empresa_id`;

async function temTitular(tx: DbExecutor, o: OfertaPublica) {
  return !!(await tx.query(`SELECT 1 FROM festa_designacoes d ${ESCALA_VALE}
    WHERE d.empresa_id=$1::uuid AND d.vaga_id=$2::uuid AND d.fim_vigencia IS NULL`, [o.empresa_id, o.vaga_id])).rowCount;
}

async function ofertaDoSegredo(tx: DbExecutor, tokenHash: string, travar: boolean) {
  return (await tx.query<OfertaPublica>(`SELECT ${COLUNAS} FROM festa_vaga_ofertas o WHERE o.token_hash=$1${travar ? ' FOR UPDATE' : ''}`, [tokenHash])).rows[0] ?? null;
}

/**
 * A escala criada por este aceite ainda vale (aceite repetido e "ver" só confirmam enquanto ela vale). Não basta o fim da
 * vigência em branco (r6, P2 do Astra): festa cancelada ou removida com a chave desligada ainda não passou pela retomada.
 */
async function aceiteVigente(tx: DbExecutor, o: OfertaPublica) {
  return !!(await tx.query(`SELECT 1 FROM festa_vaga_aceites a
    JOIN festa_designacoes d ON d.empresa_id=a.empresa_id AND d.id=a.designacao_id AND d.vaga_id=a.vaga_id AND d.fim_vigencia IS NULL ${ESCALA_VALE}
    WHERE a.oferta_id=$1::uuid AND a.empresa_id=$2::uuid`, [o.id, o.empresa_id])).rowCount;
  // Tela B: o aceite de chamada pode estar em outra vaga do grupo (não na âncora da oferta); o da F2 está sempre na vaga da oferta.
}

/** Resposta para o segredo válido de um convite que já não está aberto (ou não vale mais). */
async function fechado(tx: DbExecutor, o: OfertaPublica, acao: 'ver' | 'aceitar' | 'recusar', termos?: string) {
  if (o.estado === 'ACEITA' && acao !== 'recusar' && (acao === 'ver' || o.termos_hash === termos) && await aceiteVigente(tx, o)) return { situacao: 'ACEITA' as const };
  if (o.estado === 'RECUSADA' && acao !== 'aceitar') return { situacao: 'RECUSADA' as const };
  return (await temTitular(tx, o)) ? VAGA_PREENCHIDA : CONVITE_ENCERRADO;
}

/** Encerra a oferta ABERTA (com a vaga e a oferta travadas) e grava o evento: VENCIDA se o prazo passou, senão REVOGADA. Um só relógio (r5). */
async function encerrar(tx: DbExecutor, o: OfertaPublica, motivo: string) {
  const r = (await tx.query<{ estado: string; motivo_fim: string; em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t)
    UPDATE festa_vaga_ofertas x SET estado=CASE WHEN agora.t>=x.prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,
      encerrada_em=agora.t,motivo_fim=CASE WHEN agora.t>=x.prazo THEN 'Prazo encerrado' ELSE $2 END
    FROM agora WHERE x.id=$1 AND x.empresa_id=$3::uuid AND x.estado='ABERTA' RETURNING x.estado,x.motivo_fim,x.encerrada_em::text AS em`, [o.id, motivo, o.empresa_id])).rows[0];
  if (r) await eventoConvite(tx, { empresaId: o.empresa_id, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id,
    tipo: r.estado === 'VENCIDA' ? 'OFERTA_VENCIDA' : 'OFERTA_REVOGADA', origem: 'SISTEMA', usuarioId: null, dados: { motivo: r.motivo_fim }, criadoEm: r.em });
}

/**
 * Conflito novo no aceite: a resposta depende do PRÓPRIO convite (tela B r2, P2 do Astra), não de quantos convites da vaga
 * venceram agora (com a 175 a vaga pode ter vários). Vencido pelo relógio do banco, vira VENCIDA com evento e a resposta é
 * convite encerrado; no prazo, "não confirmado" e o convite segue aberto.
 */
/** Vence só a oferta do link (ABERTA ou ESPERA com prazo passado), com evento; nunca as de outras pessoas (r6, P1 do Astra). */
async function vencerPropria(tx: DbExecutor, o: OfertaPublica) {
  const v = (await tx.query<{ em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t)
    UPDATE festa_vaga_ofertas x SET estado='VENCIDA',encerrada_em=agora.t,motivo_fim='Prazo encerrado' FROM agora
    WHERE x.id=$1::uuid AND x.empresa_id=$2::uuid AND x.estado IN ('ABERTA','ESPERA') AND agora.t>=x.prazo RETURNING x.encerrada_em::text AS em`, [o.id, o.empresa_id])).rows[0];
  if (!v) return false;
  await eventoConvite(tx, { empresaId: o.empresa_id, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id,
    tipo: 'OFERTA_VENCIDA', origem: 'SISTEMA', usuarioId: null, dados: { motivo: 'Prazo encerrado' }, criadoEm: v.em });
  return true;
}

/**
 * Conflitos que o buffet não confirmou ao convidar. Confirmado = o token visto (designação e intervalo) E, quando o token vem em
 * milissegundos, a escala sem edição de horário depois do convite (B1b-3 r2, P2 do Astra): sem a 182, um token em milissegundos
 * (o formato de antes desta fatia) não prova o microssegundo, e uma edição podia levar a escala a outro intervalo com o mesmo texto.
 * Token com microssegundos já prova o intervalo. Escala em minuto cheio e sem edição continua aceita como antes.
 */
async function conflitosNovos(tx: DbExecutor, o: OfertaPublica, vagaId: string) {
  const autorizados = new Set(o.conflitos_autorizados);
  const todos = await conflitos(tx, o.empresa_id, o.prestador_id, { vagaId }, vagaId);
  // Token atual (seis dígitos) vale como está; token legado (milissegundo) só vale se a vaga do conflito não foi editada depois
  // do convite: o intervalo confirmado podia ter microssegundos que o token antigo não guardou (r2 da B1b-3, P2 do Astra).
  // Edição que não mudou os extremos (turnoMudou false) não conta; evento antigo, sem a marca, conta (r3, P2 do Astra).
  const soLegado = todos.filter(c => !autorizados.has(tokenConflito(c)) && autorizados.has(tokenLegado(c)));
  const emMs = soLegado.map(c => c.vaga_id);
  const editadas = emMs.length ? new Set((await tx.query<{ vaga_id: string }>(
    `SELECT DISTINCT vaga_id FROM festa_equipe_eventos WHERE empresa_id=$1::uuid AND vaga_id=ANY($2::uuid[]) AND tipo IN ('VAGA_ATUALIZADA','TURNO_REVISADO')
      AND criado_em>$3::timestamptz AND coalesce((dados->>'turnoMudou')::boolean,true)`, [o.empresa_id, emMs, o.criado_em])).rows.map(r => r.vaga_id)) : new Set<string>();
  return todos.filter(c => !autorizados.has(tokenConflito(c)) && !(autorizados.has(tokenLegado(c)) && !editadas.has(c.vaga_id)));
}

async function respostaAoConflito(tx: DbExecutor, o: OfertaPublica) {
  // Só a oferta respondida (r6, P1 do Astra): varrer a vaga gravaria eventos de ofertas vencidas de outras pessoas, cujo cadastro
  // outro aceite pode estar segurando (deadlock entre festas). As demais vencem na próxima varredura do painel ou do próprio link.
  if (await vencerPropria(tx, o)) return CONVITE_ENCERRADO;
  const atual = (await tx.query<{ estado: string }>('SELECT estado FROM festa_vaga_ofertas WHERE id=$1::uuid AND empresa_id=$2::uuid', [o.id, o.empresa_id])).rows[0];
  return atual?.estado === 'ABERTA' ? NAO_CONFIRMADO : CONVITE_ENCERRADO;
}

/** A oferta travada é a mesma que o segredo apontou antes das travas (id, empresa e criador): senão, nada. */
const mesmaOferta = (o: OfertaPublica | null, pre: OfertaPublica): o is OfertaPublica =>
  !!o && o.id === pre.id && o.empresa_id === pre.empresa_id && o.criado_por === pre.criado_por;

const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] ?? '';

/**
 * Como a oferta é achada e quem responde. LINK: posse do segredo (F2). CONTA: sessão do app (B1b); empresa e cadastro vêm do
 * vínculo da sessão, e `revalidar` prende a pessoa e confere sessão e vínculo de novo (lança 401 se não valem mais).
 */
export type Canal =
  | { tipo: 'LINK'; tokenHash: string }
  | { tipo: 'CONTA'; ofertaId: string; empresaId: string; prestadorId: string; revalidar: (tx: DbExecutor) => Promise<void> };
type Pedido = { acao: 'ver' } | { acao: 'aceitar' | 'recusar'; termos: string };
const origemDo = (c: Canal): 'POSSE_DO_LINK' | 'SESSAO_APP' => (c.tipo === 'LINK' ? 'POSSE_DO_LINK' : 'SESSAO_APP');

async function localizar(tx: DbExecutor, canal: Canal, travar: boolean) {
  if (canal.tipo === 'LINK') return ofertaDoSegredo(tx, canal.tokenHash, travar);
  return (await tx.query<OfertaPublica>(`SELECT ${COLUNAS} FROM festa_vaga_ofertas o WHERE o.id=$1::uuid AND o.empresa_id=$2::uuid AND o.prestador_id=$3::uuid${travar ? ' FOR UPDATE' : ''}`,
    [canal.ofertaId, canal.empresaId, canal.prestadorId])).rows[0] ?? null;
}

/** Conta do app: com o cadastro já travado, prende a pessoa e confere sessão e vínculo antes de gravar (ordem do painel: prestador → pessoa). */
async function confirmarQuem(tx: DbExecutor, canal: Canal) {
  if (canal.tipo === 'CONTA') await canal.revalidar(tx);
}

/**
 * Cadastro travado logo depois da oferta (ordem do painel: vaga → oferta → prestador → pessoa) e, pela conta, sessão e vínculo
 * conferidos de novo (r1 do Astra, P1): nada sai, nenhum estado volta e nada grava se o acesso acabou durante a espera (401).
 * SHARE para quem só lê (ver: a idade não muda no meio da leitura); UPDATE para quem pode gravar (aceite e recusa).
 */
async function prenderQuem(tx: DbExecutor, o: OfertaPublica, canal: Canal, modo: 'SHARE' | 'UPDATE') {
  const p = (await tx.query<{ ativo: boolean }>(`SELECT ativo FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR ${modo}`, [o.prestador_id, o.empresa_id])).rows[0];
  await confirmarQuem(tx, canal);
  return p ?? null;
}

/** 16 ou 17 anos e turno da noite, pelo turno gravado da vaga (só lê; quem chama decide se trava o cadastro antes). */
const menorNaVaga = (tx: DbExecutor, o: OfertaPublica, v: { id: string }) =>
  menorNoTurnoNoturno(tx, { empresaId: o.empresa_id, prestadorId: o.prestador_id, vagaId: v.id });

/**
 * Buffet inativo: convite encerrado. Pela conta, só depois de prender o cadastro e conferir sessão e vínculo (r2 do Astra, P2):
 * a sessão que acabou durante a espera pela empresa responde 401, não "convite encerrado". Ordem: empresa → prestador → pessoa.
 */
async function semBuffet(tx: DbExecutor, pre: OfertaPublica, canal: Canal) {
  if (canal.tipo === 'CONTA') {
    await tx.query('SELECT 1 FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR SHARE', [pre.prestador_id, pre.empresa_id]);
    await confirmarQuem(tx, canal);
  }
  return CONVITE_ENCERRADO;
}

/** ver | aceitar | recusar. Devolve sempre um objeto com `situacao`. */
export async function responderConvitePublico(raw: unknown) {
  const i = respostaPublicaSchema.parse(raw);
  const canal: Canal = { tipo: 'LINK', tokenHash: hashSegredo(i.segredo) };
  const pedido: Pedido = i.acao === 'ver' ? { acao: 'ver' } : { acao: i.acao, termos: i.termos };
  return withTransaction(async tx => {
    if (!(await convitesInstalados(tx))) return INDISPONIVEL;
    return responder(tx, pedido, canal);
  });
}

/** Convite respondido pela conta do app (B1b). Quem chama (lib/equipe-app/convite.ts) já conferiu a sessão e o vínculo, e a 181. */
export async function responderConviteDaConta(tx: DbExecutor, entrada: { ofertaId: string; empresaId: string; prestadorId: string; pedido: Pedido;
  revalidar: (tx: DbExecutor) => Promise<void> }) {
  if (!(await convitesInstalados(tx))) return INDISPONIVEL;
  const { pedido, ...resto } = entrada;
  return responder(tx, pedido, { tipo: 'CONTA', ...resto });
}

async function responder(tx: DbExecutor, i: Pedido, canal: Canal) {
  {
    // Tela B: convite de chamada em lote segue o caminho próprio (vagas da função travadas por id); o da F2 segue igual.
    const lote = await localizar(tx, canal, false);
    if (lote?.chamada_id) return responderChamada(tx, i, canal, lote);
    if (i.acao === 'ver') {
      // Mesma ordem de travas do painel e do aceite (contrato → vaga → oferta): revogação, remarcação, aceite ou recusa em
      // paralelo esperam (ou já valeram) e os detalhes só saem se o convite vale com as travas. Travar a oferta antes da vaga
      // dava deadlock: o evento LINK_ABERTO pede FOR KEY SHARE na vaga (chave estrangeira) que o painel já segura (r2).
      const pre = lote;
      if (!pre) return INDISPONIVEL;
      const buffet = await travarEmpresaAtiva(tx, pre);
      if (!buffet) return semBuffet(tx, pre, canal);
      // Pelo link, convite fechado responde já; pela conta, só depois de conferir a sessão com as travas (r1 do Astra, P1).
      if (pre.estado !== 'ABERTA' && canal.tipo === 'LINK') return fechado(tx, pre, 'ver');
      let ok = await conferir(tx, pre, buffet);
      const o = await localizar(tx, canal, true);
      if (!mesmaOferta(o, pre)) return INDISPONIVEL;
      const quem = await prenderQuem(tx, o, canal, 'SHARE');
      // Guarda da reabertura relida depois da trava do cadastro (B1b-2, P2 do Astra): se ela venceu nessa espera, a vaga não
      // está mais preenchida. Mesmas travas, na mesma ordem (a vaga já está presa por esta transação).
      if (!ok.ok && ok.guardada) ok = await conferir(tx, pre, buffet);
      if (o.estado !== 'ABERTA') return fechado(tx, o, 'ver');
      // Um só instante do banco (r6, P2 do Astra), lido com a oferta já travada: é ele que autoriza mostrar os detalhes e é ele
      // que fica gravado na primeira abertura. Prazo que vence entre a trava e a gravação = convite vencido, nada sai e nada grava.
      const agora = (await tx.query<{ t: string; no_prazo: boolean }>(`WITH agora AS (SELECT clock_timestamp() AS t)
        SELECT agora.t::text AS t,agora.t<x.prazo AS no_prazo FROM festa_vaga_ofertas x,agora WHERE x.id=$1 AND x.token_hash=$2 AND x.estado='ABERTA'`,
      [o.id, o.token_hash])).rows[0];
      if (!agora?.no_prazo) return fechado(tx, o, 'ver');
      if (!ok.ok) return ok.guardada || (await temTitular(tx, o)) ? VAGA_PREENCHIDA : CONVITE_ENCERRADO;
      // Cadastro lido com a trava (r3 do Astra, P2): inativado durante a espera, o convite não aparece aberto nem marca a abertura.
      if (!quem?.ativo) return CONVITE_ENCERRADO;
      // Abertura registrada uma vez por emissão do link (a ação é explícita: botão na página); releitura da mesma emissão não
      // grava de novo. O UPDATE confere o prazo com o mesmo instante, que também vai para o evento.
      const marcou = canal.tipo !== 'LINK' ? undefined : (await tx.query<{ em: string }>(`UPDATE festa_vaga_ofertas SET link_aberto_em=$3::timestamptz
        WHERE id=$1 AND token_hash=$2 AND estado='ABERTA' AND $3::timestamptz<prazo AND (link_aberto_em IS NULL OR link_aberto_em<link_emitido_em)
        RETURNING link_aberto_em::text AS em`, [o.id, o.token_hash, agora.t])).rows[0]?.em;
      if (marcou) await eventoConvite(tx, { empresaId: o.empresa_id, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id,
        prestadorId: o.prestador_id, tipo: 'LINK_ABERTO', origem: 'POSSE_DO_LINK', usuarioId: null, dados: {}, criadoEm: marcou });
      const unidades = await nomesDasUnidades(tx, o.empresa_id, [ok.v.ref_estabelecimento_id, ok.v.ref_salao_id]);
      const menor = await menorNaVaga(tx, o, ok.v);
      return {
        ...(menor ? { menorNoturno: true as const, aviso: MSG_MENOR_NOTURNO_PESSOA } : {}),
        situacao: 'ABERTA' as const, buffet: ok.buffet, nome: primeiroNome(ok.pessoa), funcao: ok.v.funcao, tarefas: ok.v.tarefas ?? '',
        inicio: localSaoPaulo(new Date(ok.v.inicio)), fim: localSaoPaulo(new Date(ok.v.fim)),
        local: { estabelecimento: nomeDe(unidades, ok.v.ref_estabelecimento_id), salao: nomeDe(unidades, ok.v.ref_salao_id) },
        valorCentavos: o.valor_centavos, compensacaoCentavos: o.compensacao_centavos, prazo: localSaoPaulo(new Date(o.prazo)), termos: o.termos_hash,
      };
    }
    const pre = lote;
    if (!pre) return INDISPONIVEL;
    // aceitar | recusar: mesma ordem de travas do painel (criador → empresa → contrato → vaga → oferta → profissional).
    const buffet = await travarEmpresaAtiva(tx, pre);
    if (!buffet) return semBuffet(tx, pre, canal);
    let ok = await conferir(tx, pre, buffet);
    const o = await localizar(tx, canal, true);
    if (!mesmaOferta(o, pre)) return INDISPONIVEL;
    // Profissional travado (mesma ordem da designação direta: vaga → profissional): dois aceites dele se enfileiram aqui. Antes de
    // qualquer estado ou gravação, para a conta conferir a sessão primeiro (r1 do Astra, P1).
    const p = await prenderQuem(tx, o, canal, 'UPDATE');
    // Guarda da reabertura relida depois da trava do cadastro (B1b-2, P2 do Astra), como no ver.
    if (!ok.ok && ok.guardada) ok = await conferir(tx, pre, buffet);
    if (o.estado !== 'ABERTA') return fechado(tx, o, i.acao, i.termos);
    if (o.vencida) { await encerrar(tx, o, 'Prazo encerrado'); return CONVITE_ENCERRADO; }
    // Prazo relido pelo relógio do banco depois da trava do cadastro (B1b-2 r2, P2 do Astra): vencido nessa espera, vira VENCIDA com
    // evento, antes de responder pela guarda da reabertura.
    if (await vencerPropria(tx, o)) return CONVITE_ENCERRADO;
    // Vaga guardada para uma reabertura da espera (decisão de Felipe na r10, P2 do Astra): a guarda só impede ocupar a vaga.
    // A recusa com segredo, termos e prazo válidos grava RECUSADA; sem isso o convite ficaria aberto e voltaria a valer quando
    // a reabertura vencesse.
    const recusaNaGuardada = !ok.ok && !!ok.guardada && i.acao === 'recusar';
    if (!ok.ok && !recusaNaGuardada) {
      // Remarcada (ou mudou de unidade) e ainda aberta: encerra de vez aqui também, com evento (a volta ao horário não a reabre).
      if (ok.remarcada) { await encerrar(tx, o, MOTIVO_REMARCADA); return CONVITE_ENCERRADO; }
      return ok.guardada || (await temTitular(tx, o)) ? VAGA_PREENCHIDA : CONVITE_ENCERRADO;
    }
    // Cadastro inativo, pela linha travada (r4 do Astra, P2): convite encerrado, antes dos termos, como antes.
    if (!p?.ativo) return CONVITE_ENCERRADO;
    if (o.termos_hash !== i.termos) return INDISPONIVEL;
    const ev = { empresaId: o.empresa_id, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id,
      origem: origemDo(canal), usuarioId: null };
    // 16 e 17 anos no turno da noite (B1b): o aceite não sai e nada grava; recusar continua valendo.
    // O prazo é conferido antes (r3 do Astra, P2): vencido durante a espera, vira VENCIDA com evento, e não "aviso de idade".
    if (i.acao === 'aceitar' && ok.ok && await menorNaVaga(tx, o, ok.v)) return (await vencerPropria(tx, o)) ? CONVITE_ENCERRADO : MENOR_NOTURNO;
    // Um só relógio (r5): o prazo conferido e o encerramento gravado são o mesmo instante, repetido no evento.
    const transicao = async (estado: 'ACEITA' | 'RECUSADA', motivo: string | null) => (await tx.query<{ em: string }>(
      `WITH agora AS (SELECT clock_timestamp() AS t) UPDATE festa_vaga_ofertas x SET estado=$3,encerrada_em=agora.t,motivo_fim=$4
        FROM agora WHERE x.id=$1 AND x.token_hash=$2 AND x.estado='ABERTA' AND agora.t<x.prazo RETURNING x.encerrada_em::text AS em`,
      [o.id, o.token_hash, estado, motivo])).rows[0]?.em ?? null;
    if (i.acao === 'recusar') {
      const em = await transicao('RECUSADA', 'Recusado por quem recebeu o convite');
      if (!em) { await encerrar(tx, o, 'Prazo encerrado'); return CONVITE_ENCERRADO; }
      await eventoConvite(tx, { ...ev, tipo: 'OFERTA_RECUSADA', dados: {}, criadoEm: em });
      return { situacao: 'RECUSADA' as const };
    }
    if (!ok.ok) return VAGA_PREENCHIDA;
    // Conflito com outra escala da mesma empresa: só os confirmados pelo buffet ao convidar passam; conflito novo não aceita
    // sozinho (quem decide é o buffet) e o convite segue aberto. Confirmado = mesma designação E mesmo intervalo que o buffet
    // viu (r5, P2 do Astra): a escala confirmada que mudou de horário depois do convite é conflito novo.
    const novos = await conflitosNovos(tx, o, ok.v.id);
    // r7 (P2 do Astra): o prazo pode ter vencido durante a espera pelo profissional ou pela leitura dos conflitos. Antes de
    // responder "não confirmado" (que deixa o convite aberto), o relógio do banco é conferido de novo: vencido, a oferta vira
    // VENCIDA com o evento na mesma transação e a resposta é a de convite encerrado, igual à que o painel já mostraria.
    if (novos.length) return respostaAoConflito(tx, o);
    const em = await transicao('ACEITA', null);
    if (!em) { await encerrar(tx, o, 'Prazo encerrado'); return CONVITE_ENCERRADO; }
    // O instante da transição (o que valeu contra o prazo) é o do aceite imutável, do início da escala, da vaga e do evento
    // (r6, P2 do Astra): nada do aceite fica com hora posterior ao prazo quando a transição foi tempestiva.
    const d = (await tx.query<{ id: string }>(`INSERT INTO festa_designacoes(empresa_id,vaga_id,prestador_id,valor_centavos,valor_a_confirmar,criada_por,inicio_vigencia)
      VALUES($1,$2,$3,$4,false,$5,$6::timestamptz) RETURNING id`, [o.empresa_id, o.vaga_id, o.prestador_id, o.valor_centavos, o.criado_por, em])).rows[0];
    await tx.query(`INSERT INTO festa_vaga_aceites(empresa_id,festa_id,vaga_id,oferta_id,prestador_id,designacao_id,termos,termos_hash,valor_centavos,compensacao_centavos,origem,aceito_em)
      VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$12,$11::timestamptz)`,
    [o.empresa_id, o.festa_id, o.vaga_id, o.id, o.prestador_id, d.id, JSON.stringify(o.termos), o.termos_hash, o.valor_centavos, o.compensacao_centavos, em, origemDo(canal)]);
    await tx.query('UPDATE festa_vagas SET revisao=revisao+1,atualizado_em=$3::timestamptz WHERE id=$1 AND empresa_id=$2', [o.vaga_id, o.empresa_id, em]);
    await eventoConvite(tx, { ...ev, tipo: 'OFERTA_ACEITA', dados: { designacaoId: d.id }, valores: { valor: o.valor_centavos, compensacao: o.compensacao_centavos }, criadoEm: em });
    return { situacao: 'ACEITA' as const };
  }
}

type Resposta = Pedido;

/**
 * Convite de chamada em lote (tela B, 175). Ordem de travas: criador (KEY SHARE) → empresa (SHARE) → configuração → fechamento →
 * contrato → fluxo → vagas da função na festa por id (FOR UPDATE, âncora incluída) → oferta → profissional → designação →
 * aceite → evento; a mesma do painel da chamada. O aceite ocupa a âncora se estiver livre, senão a primeira vaga livre do grupo;
 * com o grupo cheio, a oferta vai para a ESPERA (encerrada_em = hora do aceite, ordem da fila; o prazo do convite continua valendo).
 */
async function responderChamada(tx: DbExecutor, i: Resposta, canal: Canal, pre: OfertaPublica) {
  const buffet = await travarEmpresaAtiva(tx, pre);
  if (!buffet) return semBuffet(tx, pre, canal);
  const ok = await conferirChamada(tx, pre);
  const o = await localizar(tx, canal, true);
  if (!mesmaOferta(o, pre)) return INDISPONIVEL;
  const ev = { empresaId: o.empresa_id, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id,
    origem: origemDo(canal), usuarioId: null };
  // Travas dos profissionais (r4, P1 do Astra): com as vagas e as ofertas travadas, todos os profissionais que este aceite pode
  // tocar (o dele e os dos convites abertos ou vencidos da vaga que vai ocupar, que podem virar REVOGADA ou VENCIDA com evento)
  // são travados juntos, por id, antes de qualquer gravação. Dois aceites de festas diferentes com convites individuais cruzados
  // pegam os mesmos cadastros na mesma ordem e se enfileiram, sem deadlock. Uma vez só por transação; depois, a conta confere a
  // sessão. Pela conta, isso vem logo aqui, antes de qualquer estado, detalhe ou gravação (r1 do Astra, P1).
  // Desde a B1b-2 (P2 do Astra) é a vaga candidata: a livre do grupo sem descontar a guarda das reaberturas. Ela não muda enquanto
  // os titulares estão travados; a guarda é relida depois desta espera (uma reabertura pode vencer nela). Cadastros de ofertas de
  // outras vagas do grupo não são esperados (r2, P2 do Astra). Só o aceite de convite ABERTO pode ocupar a candidata (r3, P2 do
  // Astra): recusar, abrir ou responder da espera mudam só a própria oferta e travam só o próprio cadastro, sem esperar terceiros.
  // Convite já lido como vencido não ocupa nada (B1b-3, P2 do Astra na r4 da B1b-2): trava só o próprio cadastro e, pela conta,
  // confere a sessão antes de gravar o vencimento.
  const semTitular = ok.ok && ok.candidata && i.acao === 'aceitar' && o.estado === 'ABERTA' && !o.vencida ? [ok.candidata.id] : [];
  let cadastros: { id: string; ativo: boolean }[] | null = null;
  const prender = async () => {
    if (cadastros) return cadastros;
    const daVaga = semTitular.length ? (await tx.query<{ prestador_id: string }>(`SELECT prestador_id FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND vaga_id=ANY($2::uuid[])
      AND estado IN ('ABERTA','ESPERA') ORDER BY id FOR UPDATE`, [o.empresa_id, semTitular])).rows.map(r => r.prestador_id) : [];
    const travar = [...new Set([o.prestador_id, ...daVaga])].sort();
    cadastros = (await tx.query<{ id: string; ativo: boolean }>('SELECT id,ativo FROM prestadores WHERE empresa_id=$1::uuid AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',
      [o.empresa_id, travar])).rows;
    await confirmarQuem(tx, canal);
    return cadastros;
  };
  if (canal.tipo === 'CONTA') await prender();
  if (o.estado === 'ESPERA') {
    // Na fila: o prazo do convite vale também na espera (r2, P2 do Astra): passou, vira VENCIDA com evento. Festa cancelada ou
    // termos mudados = convite encerrado (sem gravar; quem encerra é o painel ou a F1; a remarcação já encerra pelo gatilho).
    // Decidido pelo relógio do banco no próprio UPDATE, depois das travas e da sessão (r2 do Astra, P2): o prazo que venceu
    // durante a espera pelos cadastros vira VENCIDA com evento, e nada de ESPERA nem termos sai.
    // Cadastro travado ANTES do vencimento também pelo link (B1b-2, P2 do Astra): pela conta, a trava de prender(); pelo link,
    // FOR SHARE aqui. Assim o prazo que vence enquanto o link espera o cadastro é decidido depois, com um só evento.
    const ativo = cadastros ? (cadastros as { id: string; ativo: boolean }[]).find(x => x.id === o.prestador_id)?.ativo
      : (await tx.query<{ ativo: boolean }>('SELECT ativo FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR SHARE', [o.prestador_id, o.empresa_id])).rows[0]?.ativo;
    if (await vencerPropria(tx, o)) return CONVITE_ENCERRADO;
    if (!ok.ok) return CONVITE_ENCERRADO;
    // Cadastro inativo: convite encerrado, lido com a trava.
    if (!ativo) return CONVITE_ENCERRADO;
    if (i.acao !== 'recusar') return { situacao: 'ESPERA' as const, mensagem: MSG_ESPERA, termos: o.termos_hash };
    if (o.termos_hash !== i.termos) return INDISPONIVEL;
    // RECUSADA ou VENCIDA decidida com um só instante do banco no próprio UPDATE (r4, P2 do Astra).
    const fim = (await tx.query<{ estado: string; em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t) UPDATE festa_vaga_ofertas x
      SET estado=CASE WHEN agora.t>=x.prazo THEN 'VENCIDA' ELSE 'RECUSADA' END,encerrada_em=agora.t,
        motivo_fim=CASE WHEN agora.t>=x.prazo THEN 'Prazo encerrado' ELSE $3 END
      FROM agora WHERE x.id=$1 AND x.token_hash=$2 AND x.estado='ESPERA' RETURNING x.estado,x.encerrada_em::text AS em`, [o.id, o.token_hash, MOTIVO_SAIU_DA_ESPERA])).rows[0];
    if (!fim) return CONVITE_ENCERRADO;
    if (fim.estado === 'VENCIDA') {
      await eventoConvite(tx, { ...ev, origem: 'SISTEMA', tipo: 'OFERTA_VENCIDA', dados: { motivo: 'Prazo encerrado' }, criadoEm: fim.em });
      return CONVITE_ENCERRADO;
    }
    await eventoConvite(tx, { ...ev, tipo: 'OFERTA_RECUSADA', dados: { motivo: MOTIVO_SAIU_DA_ESPERA }, criadoEm: fim.em });
    return { situacao: 'RECUSADA' as const, saiuDaEspera: true };
  }
  if (o.estado !== 'ABERTA') return fechadoChamada(tx, o, i);
  // Já escalada direto numa vaga do grupo (r4, P2 do Astra): o link da chamada encerra com evento, também ao só abrir.
  if (!ok.ok && 'jaEscalada' in ok && ok.jaEscalada) { await encerrar(tx, o, MOTIVO_JA_ESCALADA); return CONVITE_ENCERRADO; }
  if (i.acao === 'ver') {
    // Cadastro travado antes de ler a idade (r1 do Astra, P2): o aviso de menor não muda no meio da leitura.
    const quem = (await tx.query<{ ativo: boolean }>('SELECT ativo FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR SHARE', [o.prestador_id, o.empresa_id])).rows[0];
    const agora = (await tx.query<{ t: string; no_prazo: boolean }>(`WITH agora AS (SELECT clock_timestamp() AS t)
      SELECT agora.t::text AS t,agora.t<x.prazo AS no_prazo FROM festa_vaga_ofertas x,agora WHERE x.id=$1 AND x.token_hash=$2 AND x.estado='ABERTA'`,
    [o.id, o.token_hash])).rows[0];
    // Prazo passado: grava o vencimento da própria oferta com evento ao abrir (r8, P2 do Astra), como já fazia com a ESPERA.
    if (!agora?.no_prazo) { await vencerPropria(tx, o); return CONVITE_ENCERRADO; }
    // Cadastro lido com a trava (r3 do Astra, P2): inativado durante a espera, nada aparece e nada grava.
    if (!ok.ok || !quem?.ativo) return CONVITE_ENCERRADO;
    const marcou = canal.tipo !== 'LINK' ? undefined : (await tx.query<{ em: string }>(`UPDATE festa_vaga_ofertas SET link_aberto_em=$3::timestamptz
      WHERE id=$1 AND token_hash=$2 AND estado='ABERTA' AND $3::timestamptz<prazo AND (link_aberto_em IS NULL OR link_aberto_em<link_emitido_em)
      RETURNING link_aberto_em::text AS em`, [o.id, o.token_hash, agora.t])).rows[0]?.em;
    if (marcou) await eventoConvite(tx, { ...ev, tipo: 'LINK_ABERTO', dados: {}, criadoEm: marcou });
    const v = ok.ancora;
    // Vaga livre relida depois da trava do cadastro (B1b-2, P2 do Astra): a reabertura que venceu nessa espera não guarda mais.
    const livreVista = await ok.relerLivre();
    // Convite reaberto da lista de espera: a oferta anterior da mesma reserva e chamada foi revogada com esse motivo.
    const reaberto = !!(await tx.query(`SELECT 1 FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND reserva_id=$2::uuid AND id<>$3::uuid
      AND to_jsonb(festa_vaga_ofertas)->>'chamada_id'=$4 AND estado='REVOGADA' AND motivo_fim=$5 LIMIT 1`, [o.empresa_id, o.reserva_id, o.id, o.chamada_id, MOTIVO_REABERTO])).rowCount;
    const unidades = await nomesDasUnidades(tx, o.empresa_id, [v.ref_estabelecimento_id, v.ref_salao_id]);
    // A idade vale na âncora e na vaga que a pessoa ocuparia agora (r3 do Astra, P1).
    const menor = await menorNaVaga(tx, o, v) || (!!livreVista && livreVista.id !== v.id && await menorNaVaga(tx, o, livreVista));
    return {
      ...(menor ? { menorNoturno: true as const, aviso: MSG_MENOR_NOTURNO_PESSOA } : {}),
      situacao: 'ABERTA' as const, buffet, nome: primeiroNome(ok.pessoa), funcao: v.funcao, tarefas: v.tarefas ?? '',
      inicio: localSaoPaulo(new Date(v.inicio)), fim: localSaoPaulo(new Date(v.fim)),
      local: { estabelecimento: nomeDe(unidades, v.ref_estabelecimento_id), salao: nomeDe(unidades, v.ref_salao_id) },
      valorCentavos: o.valor_centavos, compensacaoCentavos: o.compensacao_centavos, prazo: localSaoPaulo(new Date(o.prazo)), termos: o.termos_hash,
      // Chamada: as vagas podem já estar preenchidas; quem aceitar assim entra na lista de espera.
      chamada: true, cheia: !livreVista, reaberto,
    };
  }
  if (o.vencida) { await encerrar(tx, o, 'Prazo encerrado'); return CONVITE_ENCERRADO; }
  if (!ok.ok) {
    if (ok.remarcada) { await encerrar(tx, o, MOTIVO_REMARCADA); return CONVITE_ENCERRADO; }
    return CONVITE_ENCERRADO;
  }
  // Cadastro inativo, pela linha travada (r4 do Astra, P2): convite encerrado, antes dos termos.
  if (!(await prender()).find(x => x.id === o.prestador_id)?.ativo) return CONVITE_ENCERRADO;
  if (o.termos_hash !== i.termos) return INDISPONIVEL;
  // Vaga livre recalculada com as ofertas e os cadastros já travados (B1b-2, P2 do Astra): uma reabertura que venceu enquanto o
  // aceite esperava não manda mais para a espera. A ordem de travas não muda: as ofertas candidatas já foram travadas em prender().
  const livre = await ok.relerLivre();
  // 16 e 17 anos no turno da noite (B1b): nem escala nem lista de espera; recusar continua valendo.
  // Conferida na âncora e na vaga que vai ser ocupada (r3 do Astra, P1); o prazo vem antes do aviso (r3 do Astra, P2).
  if (i.acao === 'aceitar' && (await menorNaVaga(tx, o, ok.ancora) || (!!livre && livre.id !== ok.ancora.id && await menorNaVaga(tx, o, livre)))) {
    return (await vencerPropria(tx, o)) ? CONVITE_ENCERRADO : MENOR_NOTURNO;
  }
  const transicao = async (estado: 'ACEITA' | 'RECUSADA' | 'ESPERA', motivo: string | null) => (await tx.query<{ em: string }>(
    `WITH agora AS (SELECT clock_timestamp() AS t) UPDATE festa_vaga_ofertas x SET estado=$3,encerrada_em=agora.t,motivo_fim=$4
      FROM agora WHERE x.id=$1 AND x.token_hash=$2 AND x.estado='ABERTA' AND agora.t<x.prazo RETURNING x.encerrada_em::text AS em`,
    [o.id, o.token_hash, estado, motivo])).rows[0]?.em ?? null;
  if (i.acao === 'recusar') {
    const em = await transicao('RECUSADA', 'Recusado por quem recebeu o convite');
    if (!em) { await encerrar(tx, o, 'Prazo encerrado'); return CONVITE_ENCERRADO; }
    await eventoConvite(tx, { ...ev, tipo: 'OFERTA_RECUSADA', dados: {}, criadoEm: em });
    return { situacao: 'RECUSADA' as const };
  }
  if (!livre) {
    // Grupo cheio: lista de espera. Sem conferir conflitos (ninguém é escalado agora; o convite novo da reabertura confere).
    const em = await transicao('ESPERA', null);
    if (!em) { await encerrar(tx, o, 'Prazo encerrado'); return CONVITE_ENCERRADO; }
    await eventoConvite(tx, { ...ev, tipo: 'OFERTA_EM_ESPERA', dados: {}, criadoEm: em });
    return { situacao: 'ESPERA' as const, mensagem: MSG_ESPERA, termos: o.termos_hash };
  }
  const novos = await conflitosNovos(tx, o, livre.id);
  if (novos.length) return respostaAoConflito(tx, o);
  const em = await transicao('ACEITA', null);
  if (!em) { await encerrar(tx, o, 'Prazo encerrado'); return CONVITE_ENCERRADO; }
  const d = (await tx.query<{ id: string }>(`INSERT INTO festa_designacoes(empresa_id,vaga_id,prestador_id,valor_centavos,valor_a_confirmar,criada_por,inicio_vigencia)
    VALUES($1,$2,$3,$4,false,$5,$6::timestamptz) RETURNING id`, [o.empresa_id, livre.id, o.prestador_id, o.valor_centavos, o.criado_por, em])).rows[0];
  await tx.query(`INSERT INTO festa_vaga_aceites(empresa_id,festa_id,vaga_id,oferta_id,prestador_id,designacao_id,termos,termos_hash,valor_centavos,compensacao_centavos,origem,aceito_em)
    VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$12,$11::timestamptz)`,
  [o.empresa_id, o.festa_id, livre.id, o.id, o.prestador_id, d.id, JSON.stringify(o.termos), o.termos_hash, o.valor_centavos, o.compensacao_centavos, em, origemDo(canal)]);
  await tx.query('UPDATE festa_vagas SET revisao=revisao+1,atualizado_em=$3::timestamptz WHERE id=$1 AND empresa_id=$2', [livre.id, o.empresa_id, em]);
  await eventoConvite(tx, { ...ev, tipo: 'OFERTA_ACEITA', dados: { designacaoId: d.id, vagaOcupada: livre.id }, valores: { valor: o.valor_centavos, compensacao: o.compensacao_centavos }, criadoEm: em });
  // Convite individual (F2) aberto na vaga que a chamada acabou de ocupar (r3, P1 do Astra): encerra junto, com evento, para não
  // ficar ABERTO com a revisão antiga e bloquear um convite novo. Os convites de chamada seguem (podem ocupar outra vaga ou esperar).
  await vencerSePassou(tx, o.empresa_id, livre.id);
  const individuais = (await tx.query<{ id: string; reserva_id: string; prestador_id: string }>(`SELECT id,reserva_id,prestador_id FROM festa_vaga_ofertas
    WHERE empresa_id=$1::uuid AND vaga_id=$2::uuid AND estado='ABERTA' AND chamada_id IS NULL ORDER BY id FOR UPDATE`, [o.empresa_id, livre.id])).rows;
  for (const x of individuais) {
    await tx.query(`UPDATE festa_vaga_ofertas SET estado='REVOGADA',encerrada_em=$3::timestamptz,motivo_fim=$4 WHERE id=$1 AND empresa_id=$2 AND estado='ABERTA'`,
      [x.id, o.empresa_id, em, MOTIVO_VAGA_OCUPADA_PELA_CHAMADA]);
    await eventoConvite(tx, { empresaId: o.empresa_id, festaId: o.festa_id, vagaId: livre.id, reservaId: x.reserva_id, ofertaId: x.id, prestadorId: x.prestador_id,
      origem: 'SISTEMA', usuarioId: null, tipo: 'OFERTA_REVOGADA', dados: { motivo: MOTIVO_VAGA_OCUPADA_PELA_CHAMADA, ofertaDaChamada: o.id }, criadoEm: em });
  }
  return { situacao: 'ACEITA' as const };
}

/** Festa → contrato (travas) → vagas da função; devolve a âncora e a vaga livre (null = cheia) ou o motivo de não valer. */
async function conferirChamada(tx: DbExecutor, o: OfertaPublica) {
  const nao = { ok: false as const, remarcada: false };
  const f = (await tx.query<{ contrato_id: string; invalidada_em: string | null }>(
    `SELECT f.contrato_id,f.invalidada_em::text FROM festas f JOIN contratos co ON co.id=f.contrato_id
       JOIN fechamentos fe ON fe.id=co.fechamento_id WHERE f.id=$1::uuid AND fe.empresa_id=$2::uuid`,
    [o.festa_id, o.empresa_id])).rows[0];
  if (!f || f.invalidada_em) return nao;
  const c = await contratoDaFesta(tx, f.contrato_id, true);
  if (!c || c.status === 'CANCELADO') return nao;
  const r = await conferirVagasDaChamada(tx, o, await refDaFesta(tx, c));
  if (!r.ok) return r;
  // Cadastro ativo decidido por quem chama, com a linha travada (r4 do Astra, P2).
  const p = (await tx.query<{ nome: string }>('SELECT nome FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid', [o.prestador_id, o.empresa_id])).rows[0];
  if (!p) return nao;
  return { ...r, pessoa: p.nome };
}

/** Convite de chamada que não está aberto nem na espera: aceite vigente, recusa repetida ou encerrado. */
async function fechadoChamada(tx: DbExecutor, o: OfertaPublica, i: Resposta) {
  if (o.estado === 'ACEITA' && i.acao !== 'recusar' && (i.acao === 'ver' || o.termos_hash === i.termos) && await aceiteVigente(tx, o)) return { situacao: 'ACEITA' as const };
  // Saiu da lista de espera (Fable r4, P3): o link reaberto depois continua dizendo isso, sem dado de terceiros.
  if (o.estado === 'RECUSADA' && i.acao !== 'aceitar') return { situacao: 'RECUSADA' as const, ...(o.motivo_fim === MOTIVO_SAIU_DA_ESPERA ? { saiuDaEspera: true } : {}) };
  return CONVITE_ENCERRADO;
}
