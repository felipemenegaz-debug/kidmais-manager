import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { contrato as contratoDaFesta } from '../festas/repository';
import { localSaoPaulo, mudancas } from './domain';
import { COLUNAS_VAGA, conflitos, nomeDe, nomesDasUnidades, refDaFesta, refDaVaga, type VagaLinha } from './service';
import { hashSegredo, hashTermos, termosDaVaga } from './convites-dominio';
import { respostaPublicaSchema } from './convites-schema';
import { convitesInstalados, eventoConvite } from './convites';

/**
 * Página pública do convite (M02-F2): quem tem o link vê, aceita ou recusa. Sem sessão: a única credencial é a posse do
 * segredo (o banco só tem o hash). Regras:
 * - Nada antes da ação explícita: a página (GET/HEAD) é genérica; os detalhes saem só no POST "ver", que registra
 *   LINK_ABERTO. Leitura automática (pré-visualização de link, robô) não chega aqui, porque o segredo está no fragmento.
 * - Segredo inexistente (errado ou de link reemitido) responde sempre a mesma coisa genérica: INDISPONIVEL.
 * - Segredo válido de convite que já não vale (r2, decisão 3 do maestro): mensagem simples e específica, sem dado de
 *   terceiros: "Esta vaga já foi preenchida." (a vaga tem titular) ou "Este convite não está mais disponível.".
 * - "ver" trava a oferta antes de conferir: os detalhes só saem se o convite vale com a oferta travada (r2, P1).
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
 * - Plano: responder ao convite já criado não confere plano (decisão 1 do maestro: o link segue valendo no Essencial).
 */

export const INDISPONIVEL = { situacao: 'INDISPONIVEL' as const, mensagem: 'Este convite não está disponível. Se precisar, fale com o buffet que enviou o link.' };
export const VAGA_PREENCHIDA = { situacao: 'INDISPONIVEL' as const, mensagem: 'Esta vaga já foi preenchida.' };
export const CONVITE_ENCERRADO = { situacao: 'INDISPONIVEL' as const, mensagem: 'Este convite não está mais disponível.' };
export const NAO_CONFIRMADO = { situacao: 'NAO_CONFIRMADO' as const, mensagem: 'Não foi possível confirmar agora. Fale com o buffet que enviou o link.' };
export const MOTIVO_REMARCADA = 'A festa foi remarcada ou mudou de unidade ou salão.';

type OfertaPublica = {
  id: string; empresa_id: string; festa_id: string; vaga_id: string; reserva_id: string; prestador_id: string; vaga_revisao: number; termos_hash: string;
  token_hash: string; valor_centavos: number | null; compensacao_centavos: number | null; prazo: Date; estado: string; criado_por: string;
  link_aberto_em: string | null; link_emitido_em: string; vencida: boolean; termos: Record<string, unknown>; conflitos_autorizados: string[];
};
const COLUNAS = `o.id,o.empresa_id,o.festa_id,o.vaga_id,o.reserva_id,o.prestador_id,o.vaga_revisao,o.termos_hash,o.token_hash,o.valor_centavos::int AS valor_centavos,
  o.compensacao_centavos::int AS compensacao_centavos,o.prazo,o.estado,o.criado_por,o.link_aberto_em::text AS link_aberto_em,o.link_emitido_em::text AS link_emitido_em,
  clock_timestamp()>=o.prazo AS vencida,o.termos,o.conflitos_autorizados::text[] AS conflitos_autorizados`;

type Conferida = { ok: true; v: VagaLinha; buffet: string; pessoa: string } | { ok: false; remarcada: boolean };

/** Tudo o que precisa valer para a oferta ser mostrada ou respondida (exceto estado e prazo, conferidos por quem chama). */
async function conferir(tx: DbExecutor, o: OfertaPublica, travar: boolean): Promise<Conferida> {
  const nao = { ok: false as const, remarcada: false };
  const f = (await tx.query<{ contrato_id: string; invalidada_em: string | null; empresa_status: string; buffet: string }>(
    `SELECT f.contrato_id,f.invalidada_em::text,e.status AS empresa_status,e.nome AS buffet FROM festas f JOIN contratos co ON co.id=f.contrato_id
       JOIN fechamentos fe ON fe.id=co.fechamento_id JOIN empresas e ON e.id=fe.empresa_id WHERE f.id=$1::uuid AND fe.empresa_id=$2::uuid`,
    [o.festa_id, o.empresa_id])).rows[0];
  if (!f || f.invalidada_em || f.empresa_status !== 'ATIVA') return nao;
  const c = await contratoDaFesta(tx, f.contrato_id, travar);
  if (!c || c.status === 'CANCELADO') return nao;
  const v = (await tx.query<VagaLinha>(`SELECT ${COLUNAS_VAGA} FROM festa_vagas v WHERE v.id=$1::uuid AND v.empresa_id=$2::uuid AND v.festa_id=$3::uuid${travar ? ' FOR UPDATE' : ''}`,
    [o.vaga_id, o.empresa_id, o.festa_id])).rows[0];
  if (!v || v.encerrada_em || v.revisao !== o.vaga_revisao) return nao;
  const ref = await refDaFesta(tx, c);
  if (mudancas(refDaVaga(v), ref).length) return { ok: false, remarcada: true };
  if (hashTermos(termosDaVaga(v, o.valor_centavos, o.compensacao_centavos)) !== o.termos_hash) return nao;
  if (await temTitular(tx, o)) return nao;
  const p = (await tx.query<{ nome: string; ativo: boolean }>('SELECT nome,ativo FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid', [o.prestador_id, o.empresa_id])).rows[0];
  if (!p?.ativo) return nao;
  return { ok: true, v, buffet: f.buffet, pessoa: p.nome };
}

async function temTitular(tx: DbExecutor, o: OfertaPublica) {
  return !!(await tx.query('SELECT 1 FROM festa_designacoes WHERE empresa_id=$1::uuid AND vaga_id=$2::uuid AND fim_vigencia IS NULL', [o.empresa_id, o.vaga_id])).rowCount;
}

async function ofertaDoSegredo(tx: DbExecutor, tokenHash: string, travar: boolean) {
  return (await tx.query<OfertaPublica>(`SELECT ${COLUNAS} FROM festa_vaga_ofertas o WHERE o.token_hash=$1${travar ? ' FOR UPDATE' : ''}`, [tokenHash])).rows[0] ?? null;
}

/** Designação criada por este aceite ainda vigente (aceite repetido só confirma enquanto ela vale). */
async function aceiteVigente(tx: DbExecutor, ofertaId: string) {
  return (await tx.query<{ vigente: boolean }>(`SELECT d.fim_vigencia IS NULL AS vigente FROM festa_vaga_aceites a JOIN festa_designacoes d ON d.id=a.designacao_id
    WHERE a.oferta_id=$1::uuid`, [ofertaId])).rows[0]?.vigente === true;
}

/** Resposta para o segredo válido de um convite que já não está aberto (ou não vale mais). */
async function fechado(tx: DbExecutor, o: OfertaPublica, acao: 'ver' | 'aceitar' | 'recusar', termos?: string) {
  if (o.estado === 'ACEITA' && acao !== 'recusar' && (acao === 'ver' || o.termos_hash === termos) && await aceiteVigente(tx, o.id)) return { situacao: 'ACEITA' as const };
  if (o.estado === 'RECUSADA' && acao !== 'aceitar') return { situacao: 'RECUSADA' as const };
  return (await temTitular(tx, o)) ? VAGA_PREENCHIDA : CONVITE_ENCERRADO;
}

/** Encerra a oferta ABERTA (com a vaga e a oferta travadas) e grava o evento: VENCIDA se o prazo passou, senão REVOGADA. */
async function encerrar(tx: DbExecutor, o: OfertaPublica, motivo: string) {
  const r = (await tx.query<{ estado: string; motivo_fim: string }>(`UPDATE festa_vaga_ofertas SET estado=CASE WHEN clock_timestamp()>=prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,
      encerrada_em=clock_timestamp(),motivo_fim=CASE WHEN clock_timestamp()>=prazo THEN 'Prazo encerrado' ELSE $2 END
    WHERE id=$1 AND estado='ABERTA' RETURNING estado,motivo_fim`, [o.id, motivo])).rows[0];
  if (r) await eventoConvite(tx, { empresaId: o.empresa_id, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id,
    tipo: r.estado === 'VENCIDA' ? 'OFERTA_VENCIDA' : 'OFERTA_REVOGADA', origem: 'SISTEMA', usuarioId: null, dados: { motivo: r.motivo_fim } });
}

const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] ?? '';

/** ver | aceitar | recusar. Devolve sempre um objeto com `situacao`. */
export async function responderConvitePublico(raw: unknown) {
  const i = respostaPublicaSchema.parse(raw);
  const tokenHash = hashSegredo(i.segredo);
  return withTransaction(async tx => {
    if (!(await convitesInstalados(tx))) return INDISPONIVEL;
    if (i.acao === 'ver') {
      // Mesma ordem de travas do painel e do aceite (contrato → vaga → oferta): revogação, remarcação, aceite ou recusa em
      // paralelo esperam (ou já valeram) e os detalhes só saem se o convite vale com as travas. Travar a oferta antes da vaga
      // dava deadlock: o evento LINK_ABERTO pede FOR KEY SHARE na vaga (chave estrangeira) que o painel já segura (r2).
      const pre = await ofertaDoSegredo(tx, tokenHash, false);
      if (!pre) return INDISPONIVEL;
      if (pre.estado !== 'ABERTA') return fechado(tx, pre, 'ver');
      const ok = await conferir(tx, pre, true);
      const o = await ofertaDoSegredo(tx, tokenHash, true);
      if (!o || o.id !== pre.id) return INDISPONIVEL;
      if (o.estado !== 'ABERTA' || o.vencida) return fechado(tx, o, 'ver');
      if (!ok.ok) return (await temTitular(tx, o)) ? VAGA_PREENCHIDA : CONVITE_ENCERRADO;
      // Abertura registrada uma vez por emissão do link (a ação é explícita: botão na página).
      const marcou = (await tx.query(`UPDATE festa_vaga_ofertas SET link_aberto_em=clock_timestamp()
        WHERE id=$1 AND token_hash=$2 AND estado='ABERTA' AND (link_aberto_em IS NULL OR link_aberto_em<link_emitido_em)`, [o.id, tokenHash])).rowCount;
      if (marcou) await eventoConvite(tx, { empresaId: o.empresa_id, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id,
        prestadorId: o.prestador_id, tipo: 'LINK_ABERTO', origem: 'POSSE_DO_LINK', usuarioId: null, dados: {} });
      const unidades = await nomesDasUnidades(tx, o.empresa_id, [ok.v.ref_estabelecimento_id, ok.v.ref_salao_id]);
      return {
        situacao: 'ABERTA' as const, buffet: ok.buffet, nome: primeiroNome(ok.pessoa), funcao: ok.v.funcao, tarefas: ok.v.tarefas ?? '',
        inicio: localSaoPaulo(new Date(ok.v.inicio)), fim: localSaoPaulo(new Date(ok.v.fim)),
        local: { estabelecimento: nomeDe(unidades, ok.v.ref_estabelecimento_id), salao: nomeDe(unidades, ok.v.ref_salao_id) },
        valorCentavos: o.valor_centavos, compensacaoCentavos: o.compensacao_centavos, prazo: localSaoPaulo(new Date(o.prazo)), termos: o.termos_hash,
      };
    }
    const pre = await ofertaDoSegredo(tx, tokenHash, false);
    if (!pre) return INDISPONIVEL;
    // aceitar | recusar: mesma ordem de travas do painel (contrato antes da vaga, vaga antes da oferta, oferta antes do profissional).
    const ok = await conferir(tx, pre, true);
    const o = await ofertaDoSegredo(tx, tokenHash, true);
    if (!o || o.id !== pre.id) return INDISPONIVEL;
    if (o.estado !== 'ABERTA') return fechado(tx, o, i.acao, i.termos);
    if (o.vencida) { await encerrar(tx, o, 'Prazo encerrado'); return CONVITE_ENCERRADO; }
    if (!ok.ok) {
      // Remarcada (ou mudou de unidade) e ainda aberta: encerra de vez aqui também, com evento (a volta ao horário não a reabre).
      if (ok.remarcada) { await encerrar(tx, o, MOTIVO_REMARCADA); return CONVITE_ENCERRADO; }
      return (await temTitular(tx, o)) ? VAGA_PREENCHIDA : CONVITE_ENCERRADO;
    }
    if (o.termos_hash !== i.termos) return INDISPONIVEL;
    const ev = { empresaId: o.empresa_id, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id,
      origem: 'POSSE_DO_LINK' as const, usuarioId: null };
    // Profissional travado (mesma ordem da designação direta: vaga → profissional): dois aceites dele se enfileiram aqui.
    const p = (await tx.query<{ ativo: boolean }>('SELECT ativo FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR UPDATE', [o.prestador_id, o.empresa_id])).rows[0];
    if (!p?.ativo) return CONVITE_ENCERRADO;
    const transicao = async (estado: 'ACEITA' | 'RECUSADA', motivo: string | null) => (await tx.query(
      `UPDATE festa_vaga_ofertas SET estado=$3,encerrada_em=clock_timestamp(),motivo_fim=$4
        WHERE id=$1 AND token_hash=$2 AND estado='ABERTA' AND clock_timestamp()<prazo RETURNING id`, [o.id, tokenHash, estado, motivo])).rowCount === 1;
    if (i.acao === 'recusar') {
      if (!(await transicao('RECUSADA', 'Recusado por quem recebeu o convite'))) { await encerrar(tx, o, 'Prazo encerrado'); return CONVITE_ENCERRADO; }
      await eventoConvite(tx, { ...ev, tipo: 'OFERTA_RECUSADA', dados: {} });
      return { situacao: 'RECUSADA' as const };
    }
    // Conflito com outra escala da mesma empresa: só os confirmados pelo buffet ao convidar passam; conflito novo não aceita
    // sozinho (quem decide é o buffet) e o convite segue aberto.
    const autorizados = new Set(o.conflitos_autorizados);
    const novos = (await conflitos(tx, o.empresa_id, o.prestador_id, { inicio: new Date(ok.v.inicio), fim: new Date(ok.v.fim) }, ok.v.id))
      .filter(c => !autorizados.has(c.designacao_id));
    if (novos.length) return NAO_CONFIRMADO;
    if (!(await transicao('ACEITA', null))) { await encerrar(tx, o, 'Prazo encerrado'); return CONVITE_ENCERRADO; }
    const d = (await tx.query<{ id: string }>(`INSERT INTO festa_designacoes(empresa_id,vaga_id,prestador_id,valor_centavos,valor_a_confirmar,criada_por)
      VALUES($1,$2,$3,$4,false,$5) RETURNING id`, [o.empresa_id, o.vaga_id, o.prestador_id, o.valor_centavos, o.criado_por])).rows[0];
    await tx.query(`INSERT INTO festa_vaga_aceites(empresa_id,festa_id,vaga_id,oferta_id,prestador_id,designacao_id,termos,termos_hash,valor_centavos,compensacao_centavos,origem)
      VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,'POSSE_DO_LINK')`,
    [o.empresa_id, o.festa_id, o.vaga_id, o.id, o.prestador_id, d.id, JSON.stringify(o.termos), o.termos_hash, o.valor_centavos, o.compensacao_centavos]);
    await tx.query('UPDATE festa_vagas SET revisao=revisao+1,atualizado_em=clock_timestamp() WHERE id=$1 AND empresa_id=$2', [o.vaga_id, o.empresa_id]);
    await eventoConvite(tx, { ...ev, tipo: 'OFERTA_ACEITA', dados: { designacaoId: d.id }, valores: { valor: o.valor_centavos, compensacao: o.compensacao_centavos } });
    return { situacao: 'ACEITA' as const };
  });
}
