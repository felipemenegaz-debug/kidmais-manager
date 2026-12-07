import type { DbExecutor } from "../../db/contracts.ts";
import type { SituacaoDoSinal } from "../../pre-reserva/apresentacao-familia.ts";
import { podeRenovarOferta, sinaisConferidos } from "../../pre-reserva/meu-pedido.ts";
import { ORIGEM_POR_PRIORIDADE, PRIORIDADE_REFERENCIA_SQL } from "../../contratos/services/lista-contratos.ts";
import { situacaoDoContrato, type Selo } from "../../contratos/situacao-contrato.ts";

/**
 * Etapa 5: situação do pedido (fechamento) criado por uma proposta concluída. Módulo só de leitura, sem dependência do
 * serviço do painel, usado pela revisão pós-conclusão (sob as travas) e pelas leituras (detalhe e lista).
 */
/** Situação do fechamento de uma proposta concluída, para a tela e a lista (R3-10). Só REVISAVEL aceita revisão. */
export type SituacaoPosConclusao =
  | "REVISAVEL" | "PRE_RESERVA_EM_CURSO" | "CONTRATO_EMITIDO" | "CONTRATO_EM_ASSINATURA" | "CONTRATO_ASSINADO" | "CANCELADO"
  | "FORA_DE_AGUARDANDO_CONTRATO" | "SEM_FECHAMENTO";

export type EstadoPosConclusao = {
  situacao: SituacaoPosConclusao;
  fechamentoId: string | null;
  fechamentoStatus: string | null;
  contratoId: string | null;
  festaId: string | null;
  /** Selo do contrato do pedido, o mesmo da lista de contratos (só apresentação; null sem contrato). */
  seloContrato: Selo | null;
};

type LinhaSituacao = {
  fechamento_id: string | null; fechamento_status: string | null; contrato_id: string | null; contrato_status: string | null;
  em_assinatura: boolean | null; festa_id: string | null; tem_pre_reserva: boolean | null;
  prioridade_ref: number | null; estado_referencia: string | null; estado_preparacao: string | null; tem_fluxo: boolean | null; tem_vigente: boolean | null;
};

/**
 * Selo do contrato do pedido pela função comum (`situacaoDoContrato`, F5/PR #678), com as mesmas entradas da lista de
 * contratos e da ficha da cliente: a lista de negociados mostra o mesmo texto que essas telas. Sem contrato: null.
 */
function seloDoContrato(l: LinhaSituacao): Selo | null {
  if (!l.contrato_id) return null;
  return situacaoDoContrato({ status: l.contrato_status ?? "", origem: ORIGEM_POR_PRIORIDADE[l.prioridade_ref ?? 5],
    temVersao: l.prioridade_ref != null, temFluxo: l.tem_fluxo === true, temVigente: l.tem_vigente === true,
    estadoPreparacao: l.estado_preparacao, estadoReferencia: l.estado_referencia }).selo;
}

/**
 * Contrato: qualquer contrato do pedido bloqueia; o mais avançado decide a situação (assinado > em assinatura > emitido;
 * cancelado só quando não há outro). Pré-reserva: `tem_pre_reserva` só diz se existe alguma linha; o ciclo é classificado
 * depois, pela regra do Core (cicloPreReservaEmCurso).
 */
const SITUACAO_SQL = `
  SELECT f.id::text AS fechamento_id, f.status AS fechamento_status,
         c.id::text AS contrato_id, c.status AS contrato_status,
         (c.id IS NOT NULL AND (
            EXISTS (SELECT 1 FROM contrato_assinaturas a JOIN contrato_versoes cv ON cv.id = a.contrato_versao_id WHERE cv.contrato_id = c.id)
            OR EXISTS (SELECT 1 FROM contrato_edicoes e JOIN contrato_versoes cv ON cv.id = e.contrato_versao_id
                        WHERE cv.contrato_id = c.id AND e.estado IN ('ASSINADA_KIDMAIS', 'AGUARDANDO_CLIENTE')))) AS em_assinatura,
         (SELECT ft.id::text FROM festas ft WHERE ft.contrato_id = c.id ORDER BY ft.id LIMIT 1) AS festa_id,
         ref.prioridade AS prioridade_ref, ref.estado AS estado_referencia, prep.estado AS estado_preparacao,
         (cf.contrato_id IS NOT NULL) AS tem_fluxo, (cf.versao_vigente_id IS NOT NULL) AS tem_vigente,
         (EXISTS (SELECT 1 FROM pre_reserva_aceites pa WHERE pa.empresa_id = f.empresa_id AND pa.fechamento_id = f.id)
          OR EXISTS (SELECT 1 FROM pre_reserva_comprovantes pc WHERE pc.empresa_id = f.empresa_id AND pc.fechamento_id = f.id)
          OR EXISTS (SELECT 1 FROM pre_reserva_recebimentos pr WHERE pr.empresa_id = f.empresa_id AND pr.fechamento_id = f.id)) AS tem_pre_reserva
    FROM fechamentos f
    LEFT JOIN LATERAL (
      SELECT x.id, x.status FROM contratos x WHERE x.fechamento_id = f.id
       ORDER BY CASE x.status WHEN 'ASSINADO' THEN 0 WHEN 'AGUARDANDO_ASSINATURA' THEN 1 ELSE 2 END, x.id LIMIT 1) c ON true
    LEFT JOIN contrato_fluxos cf ON cf.contrato_id = c.id
    -- Selo do contrato: versão de referência pela MESMA ordem da lista de contratos e da ficha da cliente (F5, PR #678).
    LEFT JOIN LATERAL (SELECT ${PRIORIDADE_REFERENCIA_SQL} AS prioridade, re.estado
      FROM contrato_versoes v LEFT JOIN contrato_edicoes re ON re.contrato_versao_id = v.id
     WHERE v.contrato_id = c.id ORDER BY prioridade, v.numero_versao DESC LIMIT 1) ref ON true
    LEFT JOIN contrato_edicoes prep ON prep.contrato_versao_id = cf.versao_em_preparacao_id
   WHERE f.empresa_id = $1::uuid AND f.proposta_id = $2::uuid`;

/**
 * r2 (Astra r1 P2): ciclo vigente da pré-reserva pela regra do Core (lib/pre-reserva/meu-pedido.ts), sem regra paralela:
 * o último aceite (maior sequência) e os sinais da visão pre_reserva_situacoes. Encerrado (não bloqueia) só quando o Meu
 * pedido renovaria a oferta: nenhuma garantia no pedido (temGarantia do Core), os sinais do último aceite integralmente
 * devolvidos sem garantia (sinaisConferidos + podeRenovarOferta), nenhum sinal com valor ainda a devolver e nenhum
 * comprovante em análise. Aceite sem sinal devolvido (pendente), comprovante sem conferência, garantia (ativa ou não) e
 * valor a devolver continuam em curso. Um aceite novo depois da devolução abre outro ciclo: volta a bloquear.
 */
async function cicloPreReservaEmCurso(tx: DbExecutor, empresaId: string, fechamentoId: string): Promise<boolean> {
  const ultimo = (await tx.query<{ sequencia: number }>(
    `SELECT sequencia FROM pre_reserva_aceites WHERE empresa_id = $1::uuid AND fechamento_id = $2::uuid ORDER BY sequencia DESC LIMIT 1`,
    [empresaId, fechamentoId])).rows[0];
  if (!ultimo) return true;
  const sinais = (await tx.query<SituacaoDoSinal>(
    `SELECT s.garantia, s.garantia_ate AS "garantiaAte", s.dinheiro, s.valor_centavos::text AS "valorCentavos", s.devolver_desde AS "devolverDesde",
            r.aceite_sequencia AS "aceiteSequencia", r.motivo_sem_garantia AS "motivoSemGarantia"
       FROM pre_reserva_situacoes s JOIN pre_reserva_recebimentos r USING (empresa_id, end_to_end_id)
      WHERE s.empresa_id = $1::uuid AND s.fechamento_id = $2::uuid ORDER BY r.confirmado_em, r.end_to_end_id`, [empresaId, fechamentoId])).rows;
  if (sinais.some((s) => s.garantiaAte !== null)) return true;
  if (sinais.some((s) => s.dinheiro !== "DEVOLVIDO")) return true;
  if (!podeRenovarOferta(sinaisConferidos(sinais, ultimo.sequencia))) return true;
  const emAnalise = (await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM pre_reserva_comprovantes WHERE empresa_id = $1::uuid AND fechamento_id = $2::uuid AND conferido_em IS NULL) AS ok`,
    [empresaId, fechamentoId])).rows[0]?.ok === true;
  return emAnalise;
}

function classificar(l: LinhaSituacao | undefined, preReservaEmCurso: boolean): EstadoPosConclusao {
  if (!l?.fechamento_id) return { situacao: "SEM_FECHAMENTO", fechamentoId: null, fechamentoStatus: null, contratoId: null, festaId: null, seloContrato: null };
  const base = { fechamentoId: l.fechamento_id, fechamentoStatus: l.fechamento_status, contratoId: l.contrato_id, festaId: l.festa_id,
    seloContrato: seloDoContrato(l) };
  let situacao: SituacaoPosConclusao;
  if (l.fechamento_status === "CANCELADO") situacao = "CANCELADO";
  else if (l.contrato_status === "ASSINADO") situacao = "CONTRATO_ASSINADO";
  else if (l.contrato_status === "AGUARDANDO_ASSINATURA") situacao = l.em_assinatura ? "CONTRATO_EM_ASSINATURA" : "CONTRATO_EMITIDO";
  else if (l.contrato_id) situacao = "CANCELADO";
  else if (preReservaEmCurso) situacao = "PRE_RESERVA_EM_CURSO";
  else if (l.fechamento_status !== "AGUARDANDO_CONTRATO") situacao = "FORA_DE_AGUARDANDO_CONTRATO";
  else situacao = "REVISAVEL";
  return { situacao, ...base };
}

/** Leitura (tela e lista) e revisão (sob as travas): situação do fechamento de uma proposta. Não trava nada. */
export async function situacaoPosConclusao(tx: DbExecutor, empresaId: string, propostaId: string): Promise<EstadoPosConclusao> {
  const linha = (await tx.query<LinhaSituacao>(SITUACAO_SQL, [empresaId, propostaId])).rows[0];
  const emCurso = Boolean(linha?.fechamento_id && linha.tem_pre_reserva) && await cicloPreReservaEmCurso(tx, empresaId, linha!.fechamento_id!);
  return classificar(linha, emCurso);
}
