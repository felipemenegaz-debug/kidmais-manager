import type { DbExecutor } from '../../db/contracts.ts';
import { ContratoServiceError } from '../services/errors.ts';
import { ANCORA_101, DEFINICOES_101, SQL_ANCORA_101, SQL_PROBLEMAS_101 } from './inventario-101.ts';

/**
 * Acesso público do contrato — fase 3 (envio manual do link e revogação), migration 101. Desenho rev. 6 aprovado
 * (fase 3 isolada) no vault "Contratos envio do link de assinatura".
 *
 * Regras centrais (todas no servidor; o navegador nunca escolhe versão nem liberação):
 * - Versão sem nenhuma liberação registrada = legado anterior à 101 (comportamento de hoje). Com linhas, só a liberação
 *   ATIVA abre a preparação; revogada ⇒ a página cai na vigente (consulta) ou fica suspensa.
 * - Token de acesso v2 carrega a liberação do desafio; todo uso confere no banco o desafio gravado e a liberação:
 *   LEITURA aceita a ativa ou a encerrada por ASSINADA; ACEITE só a ativa. Token v1 (legado, 30 min) só vale em versão
 *   sem nenhuma linha. Revogar L1 e liberar L2 nunca reativa tokens de L1.
 * - Ordem de locks (inclui os gatilhos da 101): fechamento → contrato → fluxo → liberação → envios.
 */

export const TABELAS_101 = ['contrato_liberacoes', 'contrato_acesso_desafios', 'contrato_acesso_envios', 'contrato_acesso_eventos'] as const;

export type FinalidadeDesafio = 'ACEITE' | 'CONSULTA';
export type ModoAutorizacao = 'LEITURA' | 'ACEITE';
export type Liberacao = {
  id: string; empresa_id: string; contrato_id: string; versao_id: string; geracao: number; origem: string;
  liberado_em: string; revogado_em: string | null; encerrada_em: string | null; motivo_encerramento: string | null;
};

const negado = (): never => { throw new ContratoServiceError('CONTRATO_ACESSO_NAO_AUTORIZADO', 'Não foi possível validar o acesso a este Contrato.', 404); };

/** Tempos de recuperação dos envios (usados pelo envio e pela leitura do painel). */
export const PENDENTE_EXPIRA_S = 120;
export const ENVIANDO_INCERTO_S = 300;

const parcial = (): never => { throw new ContratoServiceError('ACESSO_PUBLICO_SCHEMA_PARCIAL', 'Estrutura do acesso público incompleta (101). Avise o suporte.', 500); };
const conferidos = new WeakMap<object, boolean>();

/**
 * Nenhuma tabela da 101 ⇒ legado (código anterior continua igual, sem outra consulta). Alguma ⇒ o contrato semântico
 * inteiro (inventario-101.ts, o mesmo do postcheck) tem de bater: definição exata de colunas, constraints, índices,
 * gatilhos (habilitados) e funções (corpo e atributos). Qualquer divergência ⇒ erro visível; schema parcial ou adulterado
 * nunca vira legado silencioso nem "instalado".
 * O resultado fica guardado para o MESMO executor (`tx`): os executores do app são criados por transação/consulta e
 * nenhum fluxo faz DDL; DDL privilegiada no meio de uma transação do app não é reconferida (limitação declarada).
 */
export async function acessoPublicoInstalado(tx: DbExecutor): Promise<boolean> {
  const memo = conferidos.get(tx as object);
  if (memo !== undefined) return memo;
  const r = await tx.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM unnest($1::text[]) t WHERE to_regclass('public.' || t) IS NOT NULL`, [TABELAS_101]);
  const n = r.rows[0]?.n ?? 0;
  if (n === 0) { conferidos.set(tx as object, false); return false; }
  if (n !== TABELAS_101.length) parcial();
  // Âncora primeiro: a função de definições é conferida no catálogo (corpo e atributos) antes de ser chamada.
  if ((await tx.query<{ def: string }>(SQL_ANCORA_101)).rows[0]?.def !== ANCORA_101) parcial();
  const problemas = (await tx.query<{ problema: string }>(SQL_PROBLEMAS_101, [JSON.stringify(DEFINICOES_101)])).rows;
  if (problemas.length) parcial();
  conferidos.set(tx as object, true);
  return true;
}

export async function liberacoesDaVersao(tx: DbExecutor, versaoId: string, travar = false): Promise<Liberacao[]> {
  return (await tx.query<Liberacao>(`SELECT id, empresa_id, contrato_id, versao_id, geracao, origem, liberado_em::text, revogado_em::text,
      encerrada_em::text, motivo_encerramento FROM public.contrato_liberacoes WHERE versao_id = $1 ORDER BY geracao ${travar ? 'FOR UPDATE' : ''}`, [versaoId])).rows;
}
export const ativa = (l: Liberacao) => !l.revogado_em && !l.encerrada_em;

/** A preparação AGUARDANDO_CLIENTE pode ser oferecida sem token? (sem linhas = legado; com linhas, só com uma ativa) */
export async function preparacaoAberta(tx: DbExecutor, versaoId: string): Promise<boolean> {
  if (!(await acessoPublicoInstalado(tx))) return true;
  const linhas = await liberacoesDaVersao(tx, versaoId);
  return linhas.length === 0 || linhas.some(ativa);
}

/**
 * Registra (ou reaproveita) a liberação ativa da versão. Chamar com fechamento → contrato → fluxo já travados e a
 * edição em AGUARDANDO_CLIENTE. Depois de uma revogação, cria a próxima geração (nunca reabre a antiga).
 */
export async function registrarLiberacao(tx: DbExecutor, p: { empresaId: string; contratoId: string; versaoId: string; usuarioId: string }) {
  if (!(await acessoPublicoInstalado(tx))) return null;
  const linhas = await liberacoesDaVersao(tx, p.versaoId, true);
  const viva = linhas.find(ativa);
  if (viva) return { id: viva.id, geracao: viva.geracao, reutilizada: true };
  const geracao = (linhas.at(-1)?.geracao ?? 0) + 1;
  const id = (await tx.query<{ id: string }>(`INSERT INTO public.contrato_liberacoes (empresa_id, contrato_id, versao_id, geracao, origem, liberado_por)
      VALUES ($1, $2, $3, $4, 'MANUAL', $5) RETURNING id`, [p.empresaId, p.contratoId, p.versaoId, geracao, p.usuarioId])).rows[0].id;
  return { id, geracao, reutilizada: false };
}

/**
 * Revoga o acesso da versão AGUARDANDO_CLIENTE (locks do chamador já tomados). Sem liberação registrada (legado), grava
 * a revogação legada, que passa a valer para todos os tokens da versão. Cancela o envio ainda não despachado.
 */
const acessoMudou = (): never => { throw new ContratoServiceError('ACESSO_PUBLICO_MUDOU', 'O link mudou desde que a tela foi aberta. Atualize a tela.', 409); };

export async function revogarLiberacao(tx: DbExecutor, p: { empresaId: string; contratoId: string; versaoId: string; usuarioId: string; motivo: string; geracaoEsperada: number }) {
  if (!(await acessoPublicoInstalado(tx))) throw new ContratoServiceError('ACESSO_PUBLICO_INDISPONIVEL', 'Suspender o link ainda não está disponível neste ambiente.', 409);
  const linhas = await liberacoesDaVersao(tx, p.versaoId, true);
  const viva = linhas.find(ativa);
  // Ação antiga nunca alcança outra geração: suspende só a ativa que a tela exibiu (0 = legado ainda sem nenhuma linha).
  if (viva ? viva.geracao !== p.geracaoEsperada : (linhas.length > 0 || p.geracaoEsperada !== 0)) acessoMudou();
  if (!viva) {
    const id = (await tx.query<{ id: string }>(`INSERT INTO public.contrato_liberacoes (empresa_id, contrato_id, versao_id, geracao, origem, revogado_em, revogado_por, motivo_revogacao)
        VALUES ($1, $2, $3, 1, 'LEGADO_REVOGACAO', clock_timestamp(), $4, $5) RETURNING id`, [p.empresaId, p.contratoId, p.versaoId, p.usuarioId, p.motivo])).rows[0].id;
    return { liberacaoId: id, legado: true };
  }
  await tx.query("UPDATE public.contrato_acesso_envios SET estado = 'CANCELADO', motivo = 'REVOGADA' WHERE liberacao_id = $1 AND estado = 'PENDENTE'", [viva.id]);
  await tx.query('UPDATE public.contrato_liberacoes SET revogado_em = clock_timestamp(), revogado_por = $2, motivo_revogacao = $3 WHERE id = $1', [viva.id, p.usuarioId, p.motivo]);
  return { liberacaoId: viva.id, legado: false };
}

/**
 * Reativa o link suspenso (locks do chamador tomados; edição AGUARDANDO_CLIENTE): só se a última geração for a revogada
 * que a tela exibiu. Cria a próxima geração; nunca reabre a revogada. Um "liberar" ou "reativar" antigo não reabre
 * uma suspensão posterior.
 */
export async function reativarLiberacao(tx: DbExecutor, p: { empresaId: string; contratoId: string; versaoId: string; usuarioId: string; geracaoEsperada: number }) {
  if (!(await acessoPublicoInstalado(tx))) throw new ContratoServiceError('ACESSO_PUBLICO_INDISPONIVEL', 'Reativar o link ainda não está disponível neste ambiente.', 409);
  const linhas = await liberacoesDaVersao(tx, p.versaoId, true);
  const ultima = linhas.at(-1);
  if (!ultima || !ultima.revogado_em || ultima.geracao !== p.geracaoEsperada) acessoMudou();
  const geracao = ultima!.geracao + 1;
  const id = (await tx.query<{ id: string }>(`INSERT INTO public.contrato_liberacoes (empresa_id, contrato_id, versao_id, geracao, origem, liberado_por)
      VALUES ($1, $2, $3, $4, 'MANUAL', $5) RETURNING id`, [p.empresaId, p.contratoId, p.versaoId, geracao, p.usuarioId])).rows[0].id;
  return { id, geracao };
}

/** Liberação a que o desafio se liga: ACEITE → ativa; CONSULTA → a encerrada por ASSINADA (nula só no legado). */
export async function liberacaoDoDesafio(tx: DbExecutor, versaoId: string, finalidade: FinalidadeDesafio): Promise<string | null> {
  if (!(await acessoPublicoInstalado(tx))) return null;
  const linhas = await liberacoesDaVersao(tx, versaoId);
  if (!linhas.length) return null;
  const alvo = finalidade === 'ACEITE' ? linhas.find(ativa) : linhas.find((l) => l.motivo_encerramento === 'ASSINADA');
  return alvo ? alvo.id : negado();
}

export async function registrarDesafio(tx: DbExecutor, p: { validacaoId: string; empresaId: string; contratoId: string; versaoId: string; liberacaoId: string | null; finalidade: FinalidadeDesafio }) {
  await tx.query(`INSERT INTO public.contrato_acesso_desafios (validacao_id, empresa_id, contrato_id, versao_id, liberacao_id, finalidade) VALUES ($1, $2, $3, $4, $5, $6)`,
    [p.validacaoId, p.empresaId, p.contratoId, p.versaoId, p.liberacaoId, p.finalidade]);
}

export type TokenAcesso = { v: 1 | 2; contratoId: string; versaoId: string; validacaoId: string; liberacaoId?: string | null };

/**
 * Autorização central de todo uso do token de acesso (contexto, PDF, resumo, comprovante e aceite). Devolve a liberação
 * (ou null no legado). `travar` = FOR UPDATE nas liberações (aceite, sob fechamento → contrato → fluxo já travados).
 */
export async function autorizarTokenAcesso(tx: DbExecutor, token: TokenAcesso, modo: ModoAutorizacao, travar = false): Promise<string | null> {
  // Sem a 101 (legado): nada a conferir no banco; o token assinado basta, como antes.
  if (!(await acessoPublicoInstalado(tx))) return null;
  const linhas = await liberacoesDaVersao(tx, token.versaoId, travar);
  if (token.v === 1) return linhas.length ? negado() : null;
  const d = (await tx.query<{ contrato_id: string; versao_id: string; liberacao_id: string | null; finalidade: FinalidadeDesafio }>(
    'SELECT contrato_id, versao_id, liberacao_id, finalidade FROM public.contrato_acesso_desafios WHERE validacao_id = $1', [token.validacaoId])).rows[0];
  if (!d || d.contrato_id !== token.contratoId || d.versao_id !== token.versaoId || d.liberacao_id !== (token.liberacaoId ?? null)) return negado();
  if (modo === 'ACEITE' && d.finalidade !== 'ACEITE') return negado();
  if (!linhas.length) return token.liberacaoId == null ? null : negado();
  const l = linhas.find((x) => x.id === token.liberacaoId);
  if (!l) return negado();
  const ok = modo === 'ACEITE' ? ativa(l) : ativa(l) || l.motivo_encerramento === 'ASSINADA';
  return ok ? l.id : negado();
}

/** Primeira ocorrência por liberação (sem CPF, OTP, token ou texto da mensagem). Nunca falha a operação principal. */
export async function registrarEvento(tx: DbExecutor, versaoId: string, tipo: 'ABERTURA' | 'IDENTIDADE_COMPROVADA', requestId?: string | null) {
  if (!(await acessoPublicoInstalado(tx))) return;
  await tx.query(`INSERT INTO public.contrato_acesso_eventos (liberacao_id, empresa_id, tipo, request_id)
      SELECT id, empresa_id, $2, $3 FROM public.contrato_liberacoes WHERE versao_id = $1 AND revogado_em IS NULL AND encerrada_em IS NULL
      ON CONFLICT (liberacao_id, tipo) DO NOTHING`, [versaoId, tipo, requestId?.slice(0, 120) ?? null]);
}

/**
 * Leitura do painel: liberação vigente da versão, último envio e eventos. Sem nenhuma linha, `legado: true` (link
 * anterior à 101 ainda aberto se a edição aguarda o cliente; a tela oferece suspender com a geração 0). O estado do envio
 * é DERIVADO na leitura: PENDENTE vencido aparece como ABANDONADO e ENVIANDO sem resultado como INCERTO (`vencido`),
 * sem gravar nada — a recuperação persistida continua no próximo envio, sob os locks.
 */
export async function estadoAcessoPublico(tx: DbExecutor, versaoId: string) {
  if (!(await acessoPublicoInstalado(tx))) return { instalado: false as const };
  const linhas = await liberacoesDaVersao(tx, versaoId);
  const atual = linhas.at(-1) ?? null;
  if (!atual) return { instalado: true as const, legado: true as const, liberacao: null, envio: null, eventos: [] as string[] };
  const envio = (await tx.query<{ estado: string; vencido: boolean; despachado_em: string | null; resultado_em: string | null; aceito_em: string | null }>(
    `SELECT CASE WHEN estado = 'PENDENTE' AND reservado_em < clock_timestamp() - make_interval(secs => $2) THEN 'ABANDONADO'
                 WHEN estado = 'ENVIANDO' AND despachado_em < clock_timestamp() - make_interval(secs => $3) THEN 'INCERTO' ELSE estado END AS estado,
            (estado = 'PENDENTE' AND reservado_em < clock_timestamp() - make_interval(secs => $2))
              OR (estado = 'ENVIANDO' AND despachado_em < clock_timestamp() - make_interval(secs => $3)) AS vencido,
            despachado_em::text, resultado_em::text, aceito_em::text
       FROM public.contrato_acesso_envios WHERE liberacao_id = $1 ORDER BY reservado_em DESC LIMIT 1`, [atual.id, PENDENTE_EXPIRA_S, ENVIANDO_INCERTO_S])).rows[0] ?? null;
  const eventos = (await tx.query<{ tipo: string }>('SELECT tipo FROM public.contrato_acesso_eventos WHERE liberacao_id = $1', [atual.id])).rows.map((e) => e.tipo);
  return {
    instalado: true as const,
    legado: false as const,
    liberacao: { id: atual.id, geracao: atual.geracao, ativa: ativa(atual), revogada: !!atual.revogado_em, encerrada: atual.motivo_encerramento, liberadaEm: atual.liberado_em },
    envio, eventos,
  };
}

/**
 * Repete a transação inteira em erro de serialização (40001 — vínculo mudou enquanto o gatilho travava os pais) ou
 * deadlock (40P01), no máximo `tentativas` vezes. Qualquer outro erro sobe na hora. Esgotado, responde 409 recuperável.
 */
export async function comRetrySerializacao<T>(trabalho: () => Promise<T>, tentativas = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await trabalho(); } catch (e) {
      const codigo = (e as { code?: string })?.code;
      if (codigo !== '40001' && codigo !== '40P01') throw e;
      if (i >= tentativas) throw new ContratoServiceError('ACESSO_PUBLICO_CONCORRENCIA', 'O contrato mudou enquanto o acesso era preparado. Tente de novo.', 409);
    }
  }
}
