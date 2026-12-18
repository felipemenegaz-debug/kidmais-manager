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
 * - Segredo errado, de link reemitido, de oferta revogada, recusada, aceita ou vencida, de vaga mudada ou de festa
 *   cancelada respondem a MESMA coisa que segredo inexistente: { situacao: 'INDISPONIVEL' }.
 * - Aceitar segue a ordem de travas do painel (fechamento → contrato → fluxo → vaga → oferta) e confere tudo com a vaga
 *   travada e a hora do servidor; a designação nasce na mesma transação, com o aceite imutável (origem POSSE_DO_LINK).
 * - O segredo nunca é gravado, registrado em log nem devolvido; erro nunca leva o segredo.
 * - Plano: a resposta ao convite já criado não confere plano (dúvida de produto registrada no relatório da F2).
 */

export const INDISPONIVEL = { situacao: 'INDISPONIVEL' as const, mensagem: 'Este convite não está disponível. Se precisar, fale com o buffet que enviou o link.' };

type OfertaPublica = {
  id: string; empresa_id: string; festa_id: string; vaga_id: string; reserva_id: string; prestador_id: string; vaga_revisao: number; termos_hash: string;
  token_hash: string; valor_centavos: number | null; compensacao_centavos: number | null; prazo: Date; estado: string; criado_por: string;
  link_aberto_em: string | null; link_emitido_em: string; vencida: boolean; termos: Record<string, unknown>;
};
const COLUNAS = `o.id,o.empresa_id,o.festa_id,o.vaga_id,o.reserva_id,o.prestador_id,o.vaga_revisao,o.termos_hash,o.token_hash,o.valor_centavos::int AS valor_centavos,
  o.compensacao_centavos::int AS compensacao_centavos,o.prazo,o.estado,o.criado_por,o.link_aberto_em::text AS link_aberto_em,o.link_emitido_em::text AS link_emitido_em,
  clock_timestamp()>=o.prazo AS vencida,o.termos`;

/** Tudo o que precisa valer para a oferta ser mostrada ou respondida; qualquer falha = indisponível. */
async function conferir(tx: DbExecutor, o: OfertaPublica, tokenHash: string, travar: boolean) {
  if (o.token_hash !== tokenHash || o.estado !== 'ABERTA' || o.vencida) return null;
  const f = (await tx.query<{ contrato_id: string; invalidada_em: string | null; empresa_status: string; buffet: string }>(
    `SELECT f.contrato_id,f.invalidada_em::text,e.status AS empresa_status,e.nome AS buffet FROM festas f JOIN contratos co ON co.id=f.contrato_id
       JOIN fechamentos fe ON fe.id=co.fechamento_id JOIN empresas e ON e.id=fe.empresa_id WHERE f.id=$1::uuid AND fe.empresa_id=$2::uuid`,
    [o.festa_id, o.empresa_id])).rows[0];
  if (!f || f.invalidada_em || f.empresa_status !== 'ATIVA') return null;
  const c = await contratoDaFesta(tx, f.contrato_id, travar);
  if (!c || c.status === 'CANCELADO') return null;
  const v = (await tx.query<VagaLinha>(`SELECT ${COLUNAS_VAGA} FROM festa_vagas v WHERE v.id=$1::uuid AND v.empresa_id=$2::uuid AND v.festa_id=$3::uuid${travar ? ' FOR UPDATE' : ''}`,
    [o.vaga_id, o.empresa_id, o.festa_id])).rows[0];
  if (!v || v.encerrada_em || v.revisao !== o.vaga_revisao) return null;
  const ref = await refDaFesta(tx, c);
  if (mudancas(refDaVaga(v), ref).length) return null;
  if (hashTermos(termosDaVaga(v, o.valor_centavos, o.compensacao_centavos)) !== o.termos_hash) return null;
  const titular = (await tx.query('SELECT 1 FROM festa_designacoes WHERE empresa_id=$1::uuid AND vaga_id=$2::uuid AND fim_vigencia IS NULL', [o.empresa_id, v.id])).rowCount;
  if (titular) return null;
  const p = (await tx.query<{ nome: string; ativo: boolean }>('SELECT nome,ativo FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid', [o.prestador_id, o.empresa_id])).rows[0];
  if (!p?.ativo) return null;
  return { v, buffet: f.buffet, pessoa: p.nome };
}

async function ofertaDoSegredo(tx: DbExecutor, tokenHash: string, travar: boolean) {
  return (await tx.query<OfertaPublica>(`SELECT ${COLUNAS} FROM festa_vaga_ofertas o WHERE o.token_hash=$1${travar ? ' FOR UPDATE' : ''}`, [tokenHash])).rows[0] ?? null;
}

const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] ?? '';

/** ver | aceitar | recusar. Devolve sempre um objeto com `situacao`; nada aqui diferencia o motivo da indisponibilidade. */
export async function responderConvitePublico(raw: unknown) {
  const i = respostaPublicaSchema.parse(raw);
  const tokenHash = hashSegredo(i.segredo);
  return withTransaction(async tx => {
    if (!(await convitesInstalados(tx))) return INDISPONIVEL;
    const pre = await ofertaDoSegredo(tx, tokenHash, false);
    if (!pre) return INDISPONIVEL;
    if (i.acao === 'ver') {
      const ok = await conferir(tx, pre, tokenHash, false);
      if (!ok) return INDISPONIVEL;
      // Abertura registrada uma vez por emissão do link (a ação é explícita: botão na página).
      const marcou = (await tx.query(`UPDATE festa_vaga_ofertas SET link_aberto_em=clock_timestamp()
        WHERE id=$1 AND token_hash=$2 AND estado='ABERTA' AND (link_aberto_em IS NULL OR link_aberto_em<link_emitido_em)`, [pre.id, tokenHash])).rowCount;
      if (marcou) await eventoConvite(tx, { empresaId: pre.empresa_id, festaId: pre.festa_id, vagaId: pre.vaga_id, reservaId: pre.reserva_id, ofertaId: pre.id,
        prestadorId: pre.prestador_id, tipo: 'LINK_ABERTO', origem: 'POSSE_DO_LINK', usuarioId: null, dados: {} });
      const unidades = await nomesDasUnidades(tx, pre.empresa_id, [ok.v.ref_estabelecimento_id, ok.v.ref_salao_id]);
      return {
        situacao: 'ABERTA' as const, buffet: ok.buffet, nome: primeiroNome(ok.pessoa), funcao: ok.v.funcao, tarefas: ok.v.tarefas ?? '',
        inicio: localSaoPaulo(new Date(ok.v.inicio)), fim: localSaoPaulo(new Date(ok.v.fim)),
        local: { estabelecimento: nomeDe(unidades, ok.v.ref_estabelecimento_id), salao: nomeDe(unidades, ok.v.ref_salao_id) },
        valorCentavos: pre.valor_centavos, compensacaoCentavos: pre.compensacao_centavos, prazo: localSaoPaulo(new Date(pre.prazo)), termos: pre.termos_hash,
      };
    }
    // aceitar | recusar: mesma ordem de travas do painel (contrato antes da vaga, vaga antes da oferta), tudo reconferido.
    const ok = await conferir(tx, pre, tokenHash, true);
    const o = await ofertaDoSegredo(tx, tokenHash, true);
    if (i.acao === 'aceitar' && o && o.estado === 'ACEITA' && o.token_hash === tokenHash && o.termos_hash === i.termos) {
      // Clique duplo: o segundo pedido espera o primeiro e devolve o mesmo resultado, sem segunda designação.
      return { situacao: 'ACEITA' as const };
    }
    if (o && o.estado === 'ABERTA' && o.vencida) {
      await tx.query(`UPDATE festa_vaga_ofertas SET estado='VENCIDA',encerrada_em=clock_timestamp(),motivo_fim='Prazo encerrado' WHERE id=$1`, [o.id]);
      await eventoConvite(tx, { empresaId: o.empresa_id, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id,
        tipo: 'OFERTA_VENCIDA', origem: 'SISTEMA', usuarioId: null, dados: { motivo: 'Prazo encerrado' } });
      return INDISPONIVEL;
    }
    if (!ok || !o || o.id !== pre.id || o.token_hash !== tokenHash || o.estado !== 'ABERTA' || o.vencida || o.termos_hash !== i.termos) return INDISPONIVEL;
    const ev = { empresaId: o.empresa_id, festaId: o.festa_id, vagaId: o.vaga_id, reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id,
      origem: 'POSSE_DO_LINK' as const, usuarioId: null };
    if (i.acao === 'recusar') {
      await tx.query(`UPDATE festa_vaga_ofertas SET estado='RECUSADA',encerrada_em=clock_timestamp(),motivo_fim='Recusado por quem recebeu o convite' WHERE id=$1`, [o.id]);
      await eventoConvite(tx, { ...ev, tipo: 'OFERTA_RECUSADA', dados: {} });
      return { situacao: 'RECUSADA' as const };
    }
    // Conflito com outra escala da mesma empresa: não aceita sozinho (quem decide é o buffet); o convite segue aberto.
    if ((await conflitos(tx, o.empresa_id, o.prestador_id, { inicio: new Date(ok.v.inicio), fim: new Date(ok.v.fim) }, ok.v.id)).length) {
      return { situacao: 'NAO_CONFIRMADO' as const, mensagem: 'Não foi possível confirmar agora. Fale com o buffet que enviou o link.' };
    }
    const d = (await tx.query<{ id: string }>(`INSERT INTO festa_designacoes(empresa_id,vaga_id,prestador_id,valor_centavos,valor_a_confirmar,criada_por)
      VALUES($1,$2,$3,$4,false,$5) RETURNING id`, [o.empresa_id, o.vaga_id, o.prestador_id, o.valor_centavos, o.criado_por])).rows[0];
    await tx.query(`UPDATE festa_vaga_ofertas SET estado='ACEITA',encerrada_em=clock_timestamp() WHERE id=$1`, [o.id]);
    await tx.query(`INSERT INTO festa_vaga_aceites(empresa_id,festa_id,vaga_id,oferta_id,prestador_id,designacao_id,termos,termos_hash,valor_centavos,compensacao_centavos,origem)
      VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,'POSSE_DO_LINK')`,
    [o.empresa_id, o.festa_id, o.vaga_id, o.id, o.prestador_id, d.id, JSON.stringify(o.termos), o.termos_hash, o.valor_centavos, o.compensacao_centavos]);
    await tx.query('UPDATE festa_vagas SET revisao=revisao+1,atualizado_em=clock_timestamp() WHERE id=$1 AND empresa_id=$2', [o.vaga_id, o.empresa_id]);
    await eventoConvite(tx, { ...ev, tipo: 'OFERTA_ACEITA', dados: { designacaoId: d.id }, valores: { valor: o.valor_centavos, compensacao: o.compensacao_centavos } });
    return { situacao: 'ACEITA' as const };
  });
}
