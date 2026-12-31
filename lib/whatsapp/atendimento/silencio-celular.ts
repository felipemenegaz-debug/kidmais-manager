import type { DbExecutor } from '../../db/contracts.ts';
import { DIAS_SILENCIO_PADRAO, diasDeSilencio, type ConfiguracaoAtendimento } from './core.ts';

/**
 * F3 do Wall-e no Essencial (30/12/2026): a equipe respondeu pelo aplicativo do celular ⇒ o Wall-e fica quieto NAQUELA
 * conversa por 1, 7 (padrão) ou 15 dias, contados da última resposta. Nada é gravado para isso: o período sai do próprio
 * histórico (o eco do app, fonte APP_WHATSAPP). "Devolver ao Wall-e" encerra: só valem os ecos depois da última devolução
 * registrada na auditoria. A conversa continua no estado IA, então o Wall-e volta sozinho quando o prazo passa.
 */
export type SilencioCelular = { em: string; ate: string };

/** Última resposta pelo celular que ainda pode valer (até 15 dias, a maior escolha), da conversa `c`. Só com a 082.
 *  statement_timestamp(): estável na instrução, o corte de 15 dias pode usar o índice (conversa_id, criada_em). */
export const ULTIMA_DO_CELULAR_SQL = `(SELECT max(e.criada_em) FROM whatsapp_atendimento_mensagens e
        WHERE e.conversa_id=c.id AND e.empresa_id=c.empresa_id AND e.ambiente=c.ambiente AND e.direcao='SAIDA' AND e.fonte->>'tipo'='APP_WHATSAPP'
          AND e.criada_em > statement_timestamp()-interval '15 days'
          AND e.criada_em > COALESCE((SELECT max(a.criada_em) FROM whatsapp_atendimento_auditoria a WHERE a.empresa_id=c.empresa_id AND a.ambiente=c.ambiente
            AND a.conversa_id=c.id AND a.acao='retomar' AND a.criada_em > statement_timestamp()-interval '15 days'),'-infinity'::timestamptz))`;

export function periodoDeSilencio(ultima: string | Date | null | undefined, dias: number, agora: Date): SilencioCelular | null {
  if (!ultima) return null;
  const em = new Date(ultima), ate = new Date(em.getTime() + dias * 86_400_000);
  return ate.getTime() > agora.getTime() ? { em: em.toISOString(), ate: ate.toISOString() } : null;
}

/** Silêncio em vigor na conversa. Chamar com a 082 presente e, para decidir, sob a trava da conversa. */
export async function silencioPeloCelular(tx: DbExecutor, conversaId: string, config: ConfiguracaoAtendimento | null, agora = new Date()) {
  const r = await tx.query<{ ultima: string | null }>(`SELECT ${ULTIMA_DO_CELULAR_SQL} AS ultima FROM whatsapp_atendimento_conversas c WHERE c.id=$1`, [conversaId]);
  return periodoDeSilencio(r.rows[0]?.ultima, diasDeSilencio(config), agora);
}

/**
 * A tarefa automática (entrada na fila ou resposta por sair) caiu num silêncio em vigor? O eco já invalida pela versão; isto
 * cobre o silêncio que passou a valer SEM eco novo: o buffet aumentou os dias com a tarefa na fila.
 */
export async function automaticaCalada(tx: DbExecutor, mensagem: { autor_usuario_id?: string | null }, conversaId: string, config: ConfiguracaoAtendimento | null, com082: boolean) {
  return !mensagem.autor_usuario_id && com082 && !!(await silencioPeloCelular(tx, conversaId, config));
}

/** Conversas (alias `c`) em silêncio agora, com os dias da configuração vigente. Só com a 082. */
export const EM_SILENCIO_SQL = `(${ULTIMA_DO_CELULAR_SQL} + make_interval(days => COALESCE((SELECT (g.configuracao->>'silencioCelularDias')::int
        FROM whatsapp_atendimento_config g WHERE g.empresa_id=c.empresa_id AND g.ambiente=c.ambiente),${DIAS_SILENCIO_PADRAO})) > statement_timestamp())`;
