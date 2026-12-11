import type { DbExecutor } from "../db/contracts.ts";

/**
 * Eliminação controlada da importação por IA (A2 do plano A; banco da migration 157).
 * A única escrita é `kidmais_157_eliminar_documento`: os gatilhos da 157 recusam qualquer outra mudança nas tabelas
 * da importação. Sem a 157, nada aqui escreve: `eliminacaoDisponivel` é falso e a rotina não roda.
 *
 * Regra (D-IMP-1 = 30 dias; D-IMP-2 pela recomendação: o PDF da importação concluída fica com o contrato):
 * - importação não concluída, parada há mais de 30 dias: elimina tudo (PDF, leitura, trechos, dados revisados);
 * - importação concluída, parada há mais de 30 dias: elimina só a leitura e os trechos; o PDF fica com o contrato;
 * - a pedido (script de suporte): motivo PEDIDO, com protocolo.
 */

export const DIAS_RETENCAO = 30;
export const LIMITE_POR_CICLO = 200;
/** Lotes de LIMITE_POR_CICLO por ciclo (P2 do recorte A4): o acúmulo vencido sai no mesmo dia, com teto para o ciclo terminar. */
export const MAX_LOTES_POR_CICLO = 50;

export type Motivo = "RETENCAO_NAO_CONCLUIDA" | "RETENCAO_LEITURA_CONCLUIDA" | "PEDIDO";
export type Escopo = "TUDO" | "LEITURA";
export type AlvoEliminacao = { empresaId: string; documentoId: string; motivo: Motivo; escopo: Escopo };
/** Posição de um candidato na ordem da retenção (atividade, documento): o lote seguinte começa depois dela. */
export type PosicaoRetencao = { atividade: string; documentoId: string };
export type CandidatoRetencao = AlvoEliminacao & { posicao: PosicaoRetencao };

export type Transacao = <T>(trabalho: (tx: DbExecutor) => Promise<T>) => Promise<T>;

export const ASSINATURA_157 = "public.kidmais_157_eliminar_documento(uuid,uuid,text,text,text,uuid)";

export async function eliminacaoDisponivel(tx: DbExecutor) {
  const r = await tx.query<{ ok: boolean }>(
    `SELECT to_regprocedure('${ASSINATURA_157}') IS NOT NULL AND to_regclass('public.ia_eliminacoes') IS NOT NULL AS ok`,
  );
  return r.rows[0]?.ok === true;
}

/**
 * Última atividade do documento: envio, leituras, revisões e o vínculo do contrato (061). A conclusão conta como
 * atividade, e uma releitura depois dela também, para a retenção nunca esvaziar uma leitura recém-feita.
 */
const ATIVIDADE = `greatest(
    d.enviado_em,
    (SELECT max(x.concluido_em) FROM public.ia_extracoes x WHERE x.documento_id = d.id AND x.empresa_id = d.empresa_id),
    (SELECT max(i.atualizado_em) FROM public.ia_importacoes i WHERE i.documento_id = d.id AND i.empresa_id = d.empresa_id),
    (SELECT max(ci.conferido_em) FROM public.contrato_importacoes ci JOIN public.ia_importacoes i ON i.id = ci.importacao_id
      WHERE i.documento_id = d.id AND i.empresa_id = d.empresa_id))`;

/**
 * Documentos parados há mais de `dias` com algo a eliminar, do mais antigo para o mais novo. Só leitura.
 * Não concluída: o documento ainda não foi eliminado. Concluída: resta leitura viva, revisão aberta sem contrato ou, com a
 * 158 no banco, leitura revisada guardada na importação (dados, fora a substituicao da 064).
 */
export async function candidatosRetencao(
  tx: DbExecutor,
  opcoes: { dias?: number; limite?: number; depois?: PosicaoRetencao | null } = {},
): Promise<CandidatoRetencao[]> {
  const dias = opcoes.dias ?? DIAS_RETENCAO;
  const limite = opcoes.limite ?? LIMITE_POR_CICLO;
  const depois = opcoes.depois ?? null;
  const r = await tx.query<{ empresa_id: string; documento_id: string; concluida: boolean; atividade: string }>(
    `SELECT c.empresa_id::text, c.documento_id::text, c.concluida, c.atividade::text AS atividade
       FROM (SELECT d.empresa_id, d.id AS documento_id, d.eliminado_em,
                    public.kidmais_157_concluida(d.empresa_id, d.id) AS concluida, ${ATIVIDADE} AS atividade
               FROM public.ia_documentos d) c
      WHERE c.atividade < clock_timestamp() - make_interval(days => $1::int)
        -- Paginação estável (P2 do recorte A4): o lote seguinte começa depois do último lido; o pulado e o que falhou
        -- não voltam no mesmo ciclo.
        AND ($3::timestamptz IS NULL OR (c.atividade, c.documento_id) > ($3::timestamptz, $4::uuid))
        AND CASE WHEN c.concluida THEN
              EXISTS (SELECT 1 FROM public.ia_extracoes x WHERE x.documento_id = c.documento_id AND x.empresa_id = c.empresa_id AND x.eliminado_em IS NULL)
              OR EXISTS (SELECT 1 FROM public.ia_importacoes i WHERE i.documento_id = c.documento_id AND i.empresa_id = c.empresa_id
                           AND i.eliminado_em IS NULL AND i.status <> 'IMPORTADA'
                           AND NOT EXISTS (SELECT 1 FROM public.contrato_importacoes ci WHERE ci.importacao_id = i.id))
              -- 158: a concluída que ainda guarda a leitura revisada em dados (fora a substituicao da 064). Sem a 158 no banco,
              -- a função da 157 não esvazia a concluída, e o documento não volta todo dia como candidato.
              OR ((SELECT to_regprocedure('public.kidmais_158_dados_eliminados(jsonb)') IS NOT NULL)
                  AND EXISTS (SELECT 1 FROM public.ia_importacoes i WHERE i.documento_id = c.documento_id AND i.empresa_id = c.empresa_id
                                AND i.eliminado_em IS NULL AND (i.dados - 'substituicao') <> '{}'::jsonb))
            ELSE c.eliminado_em IS NULL END
      ORDER BY c.atividade, c.documento_id
      LIMIT $2::int`,
    [dias, limite, depois?.atividade ?? null, depois?.documentoId ?? null],
  );
  return r.rows.map((l): CandidatoRetencao => ({
    empresaId: l.empresa_id,
    documentoId: l.documento_id,
    ...(l.concluida
      ? { motivo: "RETENCAO_LEITURA_CONCLUIDA" as const, escopo: "LEITURA" as const }
      : { motivo: "RETENCAO_NAO_CONCLUIDA" as const, escopo: "TUDO" as const }),
    posicao: { atividade: l.atividade, documentoId: l.documento_id },
  }));
}

export type ResultadoEliminacao =
  | { tipo: "ELIMINADO"; eliminacaoId: string }
  | { tipo: "SEM_MUDANCA" }
  | { tipo: "PULADO"; razao: RazaoPulo };

export type RazaoPulo = "CORRIDA" | "LEITURA_EM_ANDAMENTO" | "REVISAO_EM_USO" | "CONCLUIDA_NO_MEIO" | "NAO_ENCONTRADO" | "ATIVIDADE_RECENTE";

/** Mensagens da 157 que mudam com o estado do documento: o ciclo pula e tenta de novo no dia seguinte. */
const RAZOES: Array<[RegExp, RazaoPulo]> = [
  [/^Eliminação divergente/, "CORRIDA"],
  [/ é somente inserção/, "CORRIDA"],
  [/^Leitura em andamento/, "LEITURA_EM_ANDAMENTO"],
  [/^Importação em revisão/, "REVISAO_EM_USO"],
  [/^Importação concluída: o original fica com o contrato/, "CONCLUIDA_NO_MEIO"],
  [/^Retenção da leitura vale só para importação concluída/, "CONCLUIDA_NO_MEIO"],
  [/^Documento não encontrado nesta empresa/, "NAO_ENCONTRADO"],
];

export function razaoDoPulo(erro: unknown): RazaoPulo | null {
  const e = erro as { code?: unknown; message?: unknown } | null;
  if (!e || (e.code !== "P0001" && e.code !== "P0002") || typeof e.message !== "string") return null;
  const msg = e.message;
  for (const [padrao, razao] of RAZOES) if (padrao.test(msg)) return razao;
  return null;
}

type Pedido = { pedidoRef?: string | null; solicitadoPor?: string | null };

/**
 * Retenção (r4 P2 da A3): a escolha dos candidatos é uma leitura anterior; entre ela e a escrita, a importação pode ganhar
 * vínculo com a festa (061), uma releitura ou uma revisão. Na MESMA transação da eliminação, antes da função: trava o
 * documento e as importações dele (FOR UPDATE; o vínculo novo da 061 espera, porque a chave estrangeira pede KEY SHARE na
 * importação) e recalcula a última atividade. Atividade dentro da janela ⇒ pula sem escrever; volta no ciclo em que
 * estiver parada há mais da janela. O pedido não passa por aqui: elimina na hora.
 */
async function atividadeRecente(tx: DbExecutor, alvo: AlvoEliminacao, dias: number) {
  await tx.query(`SELECT 1 FROM public.ia_documentos WHERE id = $1::uuid AND empresa_id = $2::uuid FOR UPDATE`, [alvo.documentoId, alvo.empresaId]);
  await tx.query(`SELECT 1 FROM public.ia_importacoes WHERE documento_id = $1::uuid AND empresa_id = $2::uuid ORDER BY id FOR UPDATE`, [alvo.documentoId, alvo.empresaId]);
  const r = await tx.query<{ recente: boolean }>(
    `SELECT ${ATIVIDADE} >= clock_timestamp() - make_interval(days => $3::int) AS recente
       FROM public.ia_documentos d WHERE d.id = $1::uuid AND d.empresa_id = $2::uuid`,
    [alvo.documentoId, alvo.empresaId, dias],
  );
  return r.rows[0]?.recente === true;
}

async function chamar(transacao: Transacao, alvo: AlvoEliminacao, pedido: Pedido, dias: number): Promise<ResultadoEliminacao> {
  return transacao(async (tx) => {
    if (alvo.motivo !== "PEDIDO" && await atividadeRecente(tx, alvo, dias)) return { tipo: "PULADO", razao: "ATIVIDADE_RECENTE" };
    const r = await tx.query<{ id: string | null }>(
      `SELECT public.kidmais_157_eliminar_documento($1::uuid, $2::uuid, $3, $4, $5, $6::uuid)::text AS id`,
      [alvo.empresaId, alvo.documentoId, alvo.motivo, alvo.escopo, pedido.pedidoRef ?? null, pedido.solicitadoPor ?? null],
    );
    const id = r.rows[0]?.id ?? null;
    return id ? { tipo: "ELIMINADO", eliminacaoId: id } : { tipo: "SEM_MUDANCA" };
  });
}

/**
 * Uma eliminação, numa transação própria. A corrida com a confirmação da importação (P3-C da A1) aborta a transação com
 * "Eliminação divergente" ou "<tabela> é somente inserção": repete uma vez, com o estado novo; na segunda, pula.
 * Recusas de estado (leitura em andamento, revisão em uso, concluída no meio, atividade recente na retenção) pulam sem erro.
 * O resto sobe.
 */
export async function eliminarDocumento(transacao: Transacao, alvo: AlvoEliminacao, pedido: Pedido = {}, opcoes: { dias?: number } = {}): Promise<ResultadoEliminacao> {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return await chamar(transacao, alvo, pedido, opcoes.dias ?? DIAS_RETENCAO);
    } catch (erro) {
      const razao = razaoDoPulo(erro);
      if (!razao) throw erro;
      if (razao === "CORRIDA" && tentativa === 1) continue;
      return { tipo: "PULADO", razao };
    }
  }
}

/** `continuar` só aparece quando o ciclo parou no teto com lote cheio: é a posição de onde a continuação retoma. */
export type ResumoRetencao = { candidatos: number; eliminados: number; semMudanca: number; pulados: number; falhas: number; codigosFalha: string[]; continuar?: PosicaoRetencao };

/** Só o SQLSTATE (5 caracteres), nunca a mensagem: a mensagem pode carregar dados do banco. */
function sqlstate(erro: unknown) {
  const c = (erro as { code?: unknown } | null)?.code;
  return typeof c === "string" && /^[0-9A-Z]{5}$/.test(c) ? c : "SEM_CODIGO";
}

/**
 * Um ciclo da retenção: lê os candidatos em lotes de `limite` e elimina um por vez, cada um na sua transação. Lote cheio
 * ⇒ lê o seguinte, depois do último (atividade, documento) lido, até acabar o vencido ou chegar a `maxLotes` (P2 do
 * recorte A4: com só um lote por dia, o acúmulo crescia sempre que vencessem mais de 200 documentos num dia).
 * `inicio` retoma depois de uma posição (r2 P2 do recorte): no teto com lote cheio, o resumo devolve `continuar` e o
 * agendador roda uma continuação dali, em vez de recomeçar do início e reler os mesmos lotes que falham todo dia.
 */
export async function processarRetencao(deps: { transacao: Transacao; dias?: number; limite?: number; maxLotes?: number; inicio?: PosicaoRetencao | null }): Promise<ResumoRetencao | null> {
  const limite = deps.limite ?? LIMITE_POR_CICLO;
  // O teto vale sempre (r1 P3): um valor maior não passa de MAX_LOTES_POR_CICLO; menor só nos testes.
  const maxLotes = Math.min(deps.maxLotes ?? MAX_LOTES_POR_CICLO, MAX_LOTES_POR_CICLO);
  const resumo: ResumoRetencao = { candidatos: 0, eliminados: 0, semMudanca: 0, pulados: 0, falhas: 0, codigosFalha: [] };
  let depois: PosicaoRetencao | null = deps.inicio ?? null;
  let cheio = false; // r1 P3 da correção: `continuar` só depois de um lote cheio lido NESTA chamada (teto 0 não devolve o início).
  for (let lote = 1; lote <= maxLotes; lote++) {
    const posicao: PosicaoRetencao | null = depois;
    const lidos: CandidatoRetencao[] | null = await deps.transacao(async (tx): Promise<CandidatoRetencao[] | null> =>
      (await eliminacaoDisponivel(tx)) ? candidatosRetencao(tx, { dias: deps.dias, limite, depois: posicao }) : null);
    if (!lidos) return lote === 1 ? null : resumo;
    resumo.candidatos += lidos.length;
    for (const alvo of lidos) {
      try {
        const r = await eliminarDocumento(deps.transacao, alvo, {}, { dias: deps.dias });
        if (r.tipo === "ELIMINADO") resumo.eliminados++;
        else if (r.tipo === "SEM_MUDANCA") resumo.semMudanca++;
        else resumo.pulados++;
      } catch (erro) {
        // Só o SQLSTATE (ex.: 42501 sem privilégio na função): o texto pode carregar dados do banco. Volta no ciclo seguinte.
        resumo.falhas++;
        const c = sqlstate(erro);
        if (!resumo.codigosFalha.includes(c) && resumo.codigosFalha.length < 5) resumo.codigosFalha.push(c);
      }
    }
    if (lidos.length === 0 || lidos.length < limite) return resumo;
    depois = lidos[lidos.length - 1].posicao;
    cheio = true;
  }
  // Teto com o último lote cheio: pode haver mais vencido depois dele.
  if (cheio && depois) resumo.continuar = depois;
  return resumo;
}
