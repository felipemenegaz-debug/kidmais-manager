import { z } from 'zod';
import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { exigir, FestaError } from '../festas/domain';
import { responderConviteDaConta } from '../equipe/convites-publico';
import { ABERTO_NA_SESSAO, appInstalado, lerSessaoApp, travarPessoa, VINCULOS_DA_SESSAO } from './sessao';
import { MSG_SESSAO } from './textos';

/**
 * Convite respondido pela conta do aplicativo (fatia B1b da tela B, 23/12/2026). A pessoa logada vê, aceita ou recusa um convite
 * feito ao cadastro dela num buffet aberto nesta sessão, sem o segredo do link.
 *
 * - Quem é: a sessão do cookie. Empresa e cadastro saem do vínculo aberto nesta sessão, nunca do pedido; o pedido só traz o id do
 *   convite. Convite de outra pessoa, de outro buffet ou de buffet não aberto aqui = 404 igual a inexistente.
 * - Travas: a sessão é lida SEM trava no começo (exigirSessaoApp prende a pessoa primeiro, e o painel trava prestador → pessoa:
 *   prender a pessoa antes das travas do convite podia dar deadlock). O caminho do convite segue a ordem da F2 e, depois de travar
 *   o cadastro, `revalidar` prende a pessoa e a sessão e confere de novo sessão e vínculo antes de qualquer gravação da pessoa.
 *   Acesso encerrado no meio = 401 e nada gravado. Sem renovar a sessão aqui (gravaria a sessão antes das travas do convite).
 * - Sem a 181 (origem SESSAO_APP), 503 com o caminho do link; o resto do app segue igual.
 */

export const MSG_CONVITE_SO_PELO_LINK = 'Por enquanto, responda pelo link que o buffet mandou.';
const MSG_NAO_ENCONTRADO = 'Convite não encontrado.';

const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const conviteDaContaSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('ver'), ofertaId: z.uuid() }).strict(),
  z.object({ acao: z.literal('aceitar'), ofertaId: z.uuid(), termos: hash }).strict(),
  z.object({ acao: z.literal('recusar'), ofertaId: z.uuid(), termos: hash }).strict(),
]);

/** A 181 está no banco: os dois CHECKs de origem com SESSAO_APP. */
export async function contaNoConviteInstalada(tx: DbExecutor) {
  // Cada CHECK na sua tabela de public, validado (r1 do Astra): nome igual em outro schema não conta.
  return (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_constraint
    WHERE contype='c' AND convalidated AND (
      (conname='kidmais181_aceites_origem_check' AND conrelid=to_regclass('public.festa_vaga_aceites'))
      OR (conname='kidmais181_eventos_origem_check' AND conrelid=to_regclass('public.festa_equipe_convite_eventos')))`)).rows[0]?.n === 2;
}

/**
 * A 181 vale até o fim desta transação (r2 do Astra, P2): as duas tabelas ficam em ROW EXCLUSIVE (o modo do próprio INSERT, na
 * ordem aceite → evento) antes de ler os CHECKs. Um rollback da 181 (ACCESS EXCLUSIVE) que ainda não terminou espera este pedido;
 * um que já terminou é visto aqui e a resposta é o 503 que manda usar o link, nunca um erro de integridade no INSERT.
 */
export async function contaNoConviteGarantida(tx: DbExecutor) {
  const t = (await tx.query<{ a: string | null; e: string | null }>(`SELECT to_regclass('public.festa_vaga_aceites')::text AS a,
    to_regclass('public.festa_equipe_convite_eventos')::text AS e`)).rows[0];
  if (!t?.a || !t.e) return false;
  await tx.query('LOCK TABLE public.festa_vaga_aceites IN ROW EXCLUSIVE MODE');
  await tx.query('LOCK TABLE public.festa_equipe_convite_eventos IN ROW EXCLUSIVE MODE');
  return contaNoConviteInstalada(tx);
}

/** Vínculo aberto nesta sessão, com empresa ativa e cadastro ativo, do cadastro dono do convite. */
async function vinculoDoConvite(tx: DbExecutor, pessoaId: string, sessaoId: string, ofertaId: string) {
  return (await tx.query<{ empresa_id: string; prestador_id: string }>(`SELECT w.empresa_id,w.prestador_id FROM ${VINCULOS_DA_SESSAO}
    JOIN festa_vaga_ofertas o ON o.empresa_id=w.empresa_id AND o.prestador_id=w.prestador_id
    WHERE ${ABERTO_NA_SESSAO} AND o.id=$3::uuid`, [pessoaId, sessaoId, ofertaId])).rows[0] ?? null;
}

export async function responderConvitePeloApp(raw: unknown, token: string | null | undefined) {
  const i = conviteDaContaSchema.parse(raw);
  return withTransaction(async tx => {
    exigir(await appInstalado(tx), MSG_SESSAO, 401);
    const s = await lerSessaoApp(tx, token, { comBuffet: true });
    exigir(s, MSG_SESSAO, 401);
    if (!(await contaNoConviteGarantida(tx))) {
      // A espera pelas tabelas pode ter sido longa (rollback da 181 em curso): a sessão que acabou nesse tempo responde 401, não 503
      // (r3 do Astra, P2). Releitura sem gravar nada.
      exigir(await lerSessaoApp(tx, token, { comBuffet: true }), MSG_SESSAO, 401);
      throw new FestaError(MSG_CONVITE_SO_PELO_LINK, 503);
    }
    const v = await vinculoDoConvite(tx, s.pessoaId, s.id, i.ofertaId);
    if (!v) {
      // A espera pelas tabelas da 181 pode ter sido longa: a sessão que acabou nesse tempo responde 401, não 404 (r4 do Astra, P2).
      exigir(await lerSessaoApp(tx, token, { comBuffet: true }), MSG_SESSAO, 401);
      throw new FestaError(MSG_NAO_ENCONTRADO, 404);
    }
    const revalidar = async (t: DbExecutor) => {
      await travarPessoa(t, s.pessoaId);
      // Trava pela identidade e, depois dela, o vencimento conferido com o relógio do banco (r4 do Astra, P2): numa só consulta, o
      // predicado avaliado antes da espera pela linha valeria mesmo que a sessão vencesse nesse meio-tempo.
      await t.query('SELECT 1 FROM equipe_app_sessoes WHERE id=$1::uuid AND pessoa_id=$2::uuid FOR UPDATE', [s.id, s.pessoaId]);
      const viva = (await t.query('SELECT 1 FROM equipe_app_sessoes WHERE id=$1::uuid AND pessoa_id=$2::uuid AND encerrada_em IS NULL AND expira_em>clock_timestamp()',
        [s.id, s.pessoaId])).rowCount;
      exigir(viva, MSG_SESSAO, 401);
      const ainda = await vinculoDoConvite(t, s.pessoaId, s.id, i.ofertaId);
      exigir(ainda && ainda.empresa_id === v.empresa_id && ainda.prestador_id === v.prestador_id, MSG_SESSAO, 401);
    };
    const pedido = i.acao === 'ver' ? { acao: 'ver' as const } : { acao: i.acao, termos: i.termos };
    return responderConviteDaConta(tx, { ofertaId: i.ofertaId, empresaId: v.empresa_id, prestadorId: v.prestador_id, pedido, revalidar });
  });
}
