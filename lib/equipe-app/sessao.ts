import type { DbExecutor } from '../db/contracts';
import { exigir } from '../festas/domain';
import { FORMATO_SEGREDO_APP, hashSegredoApp } from './segredo';
import { MSG_SESSAO } from './textos';

/**
 * Sessão do aparelho (M02-F5a): 30 dias, renovada no uso, sem senha nem PIN. Só o hash do cookie fica no banco.
 *
 * O que uma sessão mostra: SÓ os buffets cujo link pessoal foi aberto NELA. Quem gera o link é o buffet; se a posse do link de um
 * buffet abrisse a conta inteira, ele poderia abrir o próprio link e ver as festas da pessoa em outros buffets. A prova é o evento
 * LINK_ATIVADO, gravado com a sessão na mesma transação da ativação e nunca alterado; ele precisa ser posterior ao vínculo, para uma
 * ativação antiga não reabrir um acesso que o buffet encerrou e refez.
 *
 * O que uma sessão comanda segue a mesma regra: contato, correção de dados e "sair dos outros" só alcançam o que ela já abre.
 * - Contato e correção: só com a conta inteira aberta nela (CONTA_INTEIRA).
 * - Outros aparelhos: só os que não abrem nada além do que ela abre (AO_ALCANCE).
 * Travas: ... → pessoa → sessão. Quem muda vínculo, sessão ou alcance prende a pessoa antes, e assim decide um de cada vez.
 */
export type SessaoApp = { id: string; pessoaId: string; renovadaAte: Date | null };

export async function appInstalado(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>(`SELECT to_regclass('public.equipe_pessoas') IS NOT NULL AND to_regclass('public.equipe_app_links') IS NOT NULL
    AND to_regclass('public.equipe_pessoa_vinculos') IS NOT NULL AND to_regclass('public.equipe_app_sessoes') IS NOT NULL
    AND to_regclass('public.equipe_app_eventos') IS NOT NULL AS ok`)).rows[0]?.ok === true;
}

/** Vínculos `w` da pessoa ($1) abertos na sessão ($2), com a empresa `e` ativa e o cadastro `p` ativo. Os demais parâmetros começam em $3. */
export const VINCULOS_DA_SESSAO = `equipe_pessoa_vinculos w
  JOIN empresas e ON e.id=w.empresa_id AND e.status='ATIVA'
  JOIN prestadores p ON p.empresa_id=w.empresa_id AND p.id=w.prestador_id AND p.ativo AND p.tipo='PESSOA'`;
/** O link do vínculo `w` foi aberto nesta sessão (expressão SQL do id dela). */
export const abertoEm = (sessao: '$2::uuid' | 'x.id') => `EXISTS(SELECT 1 FROM equipe_app_eventos a
  WHERE a.empresa_id=w.empresa_id AND a.prestador_id=w.prestador_id AND a.sessao_id=${sessao} AND a.tipo='LINK_ATIVADO' AND a.criado_em>=w.criado_em)`;
export const ABERTO_NA_SESSAO = `w.pessoa_id=$1::uuid AND w.encerrado_em IS NULL AND ${abertoEm('$2::uuid')}`;
/** Nenhum vínculo aberto da pessoa ($1) fora desta sessão ($2). Conta também empresa suspensa e cadastro inativo. */
export const CONTA_INTEIRA = `NOT EXISTS(SELECT 1 FROM equipe_pessoa_vinculos w WHERE w.pessoa_id=$1::uuid AND w.encerrado_em IS NULL AND NOT ${abertoEm('$2::uuid')})`;
/** A sessão `x` da pessoa ($1) não abre nenhum buffet que esta sessão ($2) não abra. */
export const AO_ALCANCE = `NOT EXISTS(SELECT 1 FROM equipe_pessoa_vinculos w WHERE w.pessoa_id=$1::uuid AND w.encerrado_em IS NULL
  AND ${abertoEm('x.id')} AND NOT ${abertoEm('$2::uuid')})`;

export async function travarPessoa(tx: DbExecutor, pessoaId: string) { await tx.query('SELECT 1 FROM equipe_pessoas WHERE id=$1::uuid FOR NO KEY UPDATE', [pessoaId]); }

/** Sessão válida pelo cookie, ou null. `comBuffet` exige algum buffet utilizável aberto nela, e sem ele nem renova. `travar` prende a pessoa e a sessão até o COMMIT (quem encerra o acesso espera ou já valeu). */
type OpcoesDaSessao = { travar?: boolean; renovar?: boolean; comBuffet?: boolean };
export async function lerSessaoApp(tx: DbExecutor, token: string | null | undefined, opcoes: OpcoesDaSessao = {}): Promise<SessaoApp | null> {
  if (!token || !FORMATO_SEGREDO_APP.test(token)) return null;
  if (opcoes.travar) {
    const dona = (await tx.query<{ pessoa_id: string }>('SELECT pessoa_id FROM equipe_app_sessoes WHERE token_hash=$1', [hashSegredoApp(token)])).rows[0];
    if (!dona) return null;
    await travarPessoa(tx, dona.pessoa_id);
  }
  const s = (await tx.query<{ id: string; pessoa_id: string }>(`SELECT id,pessoa_id FROM equipe_app_sessoes
    WHERE token_hash=$1 AND encerrada_em IS NULL AND expira_em>clock_timestamp()${opcoes.travar ? ' FOR UPDATE' : ''}`, [hashSegredoApp(token)])).rows[0];
  if (!s) return null;
  if (opcoes.comBuffet && !(await tx.query(`SELECT 1 FROM ${VINCULOS_DA_SESSAO} WHERE ${ABERTO_NA_SESSAO} LIMIT 1`, [s.pessoa_id, s.id])).rowCount) return null;
  // Renovação no uso, no máximo uma gravação por hora. Um só relógio para a atividade e o prazo.
  const r = opcoes.renovar ? (await tx.query<{ expira_em: Date }>(`WITH agora AS (SELECT clock_timestamp() AS t)
    UPDATE equipe_app_sessoes x SET ultima_atividade_em=agora.t,expira_em=agora.t+interval '30 days' FROM agora
     WHERE x.id=$1::uuid AND x.encerrada_em IS NULL AND x.expira_em>agora.t AND x.ultima_atividade_em<agora.t-interval '1 hour' RETURNING x.expira_em`, [s.id])).rows[0] : null;
  return { id: s.id, pessoaId: s.pessoa_id, renovadaAte: r ? new Date(r.expira_em) : null };
}

/**
 * Para ler e comandar. Sempre com a pessoa e a sessão presas: o que se decide aqui vale até o fim da transação, mesmo com um buffet
 * encerrando ao mesmo tempo. Sem nenhum buffet utilizável (cadastro inativo, empresa suspensa), 401 até ele voltar a valer.
 */
export async function exigirSessaoApp(tx: DbExecutor, token: string | null | undefined, opcoes: { renovar?: boolean } = {}): Promise<SessaoApp> {
  const s = await appInstalado(tx) ? await lerSessaoApp(tx, token, { ...opcoes, travar: true, comBuffet: true }) : null;
  exigir(s, MSG_SESSAO, 401);
  return s;
}

export type EventoApp = {
  tipo: 'LINK_EMITIDO' | 'LINK_ENCERRADO' | 'LINK_ATIVADO' | 'CADASTRO_CRIADO' | 'VINCULO_CRIADO' | 'VINCULO_ENCERRADO' | 'SESSAO_ENCERRADA' | 'DADOS_ATUALIZADOS'
    /** Só com a 183. */ | 'CONTA_EXCLUIDA' | 'REMOCAO_PEDIDA' | 'EXCLUSAO_RECUSADA';
  /** SISTEMA: a limpeza por prazo, sem autor. */
  origem: 'PAINEL' | 'POSSE_DO_LINK' | 'SESSAO_APP' | 'SISTEMA'; empresaId?: string | null; prestadorId?: string | null; pessoaId?: string | null; linkId?: string | null;
  sessaoId?: string | null; usuarioId?: string | null; dados?: Record<string, unknown>;
};
/** Histórico do aplicativo. `dados` nunca leva segredo, CPF, nascimento, telefone nem e-mail. */
export async function eventoApp(tx: DbExecutor, e: EventoApp) {
  await tx.query(`INSERT INTO equipe_app_eventos(empresa_id,prestador_id,pessoa_id,link_id,sessao_id,tipo,origem,usuario_id,dados)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`, [e.empresaId ?? null, e.prestadorId ?? null, e.pessoaId ?? null, e.linkId ?? null, e.sessaoId ?? null,
    e.tipo, e.origem, e.usuarioId ?? null, JSON.stringify(e.dados ?? {})]);
}
