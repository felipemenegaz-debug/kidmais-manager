import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { exigir, FestaError } from '../festas/domain';
import { localSaoPaulo } from '../equipe/domain';
import { aceitesInstalados, revogarOfertasDoPrestador } from '../equipe/aceite-vigencia';
import { escalasNaoTerminadas } from '../equipe/remocao-dados';
import { dadosJaRemovidos } from '../equipe/remocao-marcador';
import { cadastroAppInstalado } from './endereco';
import { idadeEm, lerData, MAIORIDADE } from './idade';
import { contaSchema } from './schema';
import { FORMATO_SEGREDO_APP, hashSegredoApp } from './segredo';
import { appInstalado, CONTA_INTEIRA, eventoApp, lerSessaoApp } from './sessao';
import { MSG_EXCLUIR_INDISPONIVEL, MSG_EXCLUIR_PARCIAL, MSG_SESSAO } from './textos';

/**
 * A pessoa exclui a própria conta pelo Perfil (regras aprovadas por Felipe em 24/12/2026). Não tem volta.
 *
 * - Sai na hora: CPF, nome, e-mail, celular, nascimento, responsável e endereço da conta. Fica a linha vazia, porque vínculos, aparelhos,
 *   histórico e contestações apontam para ela, com a data e se a pessoa tinha menos de 18 anos (a trava da noite usa: idade.ts).
 * - A ficha é do buffet e continua. Com `pedirRemocao`, cada ficha guarda o pedido e a Gestão decide no botão "Remover dados a pedido".
 * - Com festa marcada que não terminou, não exclui: devolve as festas para a pessoa resolver com o buffet.
 * - Só com a conta inteira aberta no aparelho: o link de um buffet não apaga a conta que serve aos outros. A data de nascimento confirma.
 * - Travas: vagas (por id) → cadastros (por id) → pessoa → sessão, a ordem do painel. A sessão é lida sem trava no começo e conferida de
 *   novo com tudo preso, como no convite pela conta. O que a pessoa viu na prévia e mudou no meio = 409, nada gravado.
 * - Sem a 183, a prévia e a exclusão respondem 503 com o caminho do e-mail.
 */
const MOTIVO = 'EXCLUSAO_A_PEDIDO';
export const MOTIVO_CONTA_EXCLUIDA = 'A pessoa excluiu a conta do aplicativo.';
export const MSG_NASCIMENTO_DIFERENTE = 'A data de nascimento não é a da sua conta. Confira e tente de novo.';
export const MSG_TEM_FESTA = 'Você ainda está na equipe de uma festa que não terminou. Fale com o buffet antes de excluir a conta.';
const MSG_MUDOU = 'Algo mudou na sua conta agora há pouco. Confira de novo antes de excluir.';
const MSG_MUITAS = 'Muitas tentativas em pouco tempo. Tente de novo amanhã ou escreva para contato@demerzellabs.com.br.';

/** A 183 está no banco: os três CHECKs dela, cada um na sua tabela e validado. */
export async function exclusaoInstalada(tx: DbExecutor) {
  return (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_constraint WHERE contype='c' AND convalidated AND (
      (conname='kidmais183_links_motivo_check' AND conrelid=to_regclass('public.equipe_app_links'))
      OR (conname='kidmais183_pessoas_exclusao_check' AND conrelid=to_regclass('public.equipe_pessoas'))
      OR (conname='kidmais183_eventos_tipo_check' AND conrelid=to_regclass('public.equipe_app_eventos')))`)).rows[0]?.n === 3;
}
/** A 183 vale até o fim desta transação: um rollback dela (ACCESS EXCLUSIVE) espera, ou já terminou e é visto aqui (503, nunca erro de SQL). */
async function exclusaoGarantida(tx: DbExecutor) {
  await tx.query('LOCK TABLE public.equipe_app_links,public.equipe_pessoas,public.equipe_app_eventos IN ROW EXCLUSIVE MODE');
  return exclusaoInstalada(tx);
}

type Ficha = { empresa_id: string; prestador_id: string; buffet: string; aberta: boolean };
/** Cadastros em que esta pessoa é a última que usou o aplicativo: com o acesso aberto ou já encerrado. */
async function fichasDaPessoa(tx: DbExecutor, pessoaId: string) {
  return (await tx.query<Ficha>(`SELECT u.empresa_id,u.prestador_id,e.nome AS buffet,u.aberta FROM (
      SELECT DISTINCT ON (w.empresa_id,w.prestador_id) w.empresa_id,w.prestador_id,w.pessoa_id,w.encerrado_em IS NULL AS aberta FROM equipe_pessoa_vinculos w
      WHERE (w.empresa_id,w.prestador_id) IN (SELECT x.empresa_id,x.prestador_id FROM equipe_pessoa_vinculos x WHERE x.pessoa_id=$1::uuid)
      ORDER BY w.empresa_id,w.prestador_id,(w.encerrado_em IS NULL) DESC,w.encerrado_em DESC,w.id) u
    JOIN empresas e ON e.id=u.empresa_id WHERE u.pessoa_id=$1::uuid ORDER BY e.nome,u.prestador_id`, [pessoaId])).rows;
}
const pares = (fichas: Ficha[]) => [fichas.map(f => f.empresa_id), fichas.map(f => f.prestador_id)];

/** Festas das fichas abertas que ainda não terminaram: a mesma regra de "Remover dados a pedido". */
async function festasMarcadas(tx: DbExecutor, abertas: Ficha[]) {
  const festas = [];
  for (const f of abertas) for (const x of await escalasNaoTerminadas(tx, f.empresa_id, f.prestador_id))
    festas.push({ buffet: f.buffet, funcao: x.funcao, inicio: localSaoPaulo(x.inicio), fim: localSaoPaulo(x.fim) });
  return festas.sort((a, b) => a.inicio.localeCompare(b.inicio));
}
/** Convites que a pessoa ainda pode responder nas fichas dadas. */
async function convitesAbertos(tx: DbExecutor, abertas: Ficha[]) {
  if (!abertas.length || !await aceitesInstalados(tx)) return 0;
  return (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM festa_vaga_ofertas o JOIN unnest($1::uuid[],$2::uuid[]) f(empresa_id,prestador_id)
    ON f.empresa_id=o.empresa_id AND f.prestador_id=o.prestador_id WHERE o.estado='ABERTA' AND o.prazo>clock_timestamp()`, pares(abertas))).rows[0].n;
}
async function exigirInteira(tx: DbExecutor, pessoaId: string, sessaoId: string) {
  exigir((await tx.query<{ inteira: boolean }>(`SELECT ${CONTA_INTEIRA} AS inteira`, [pessoaId, sessaoId])).rows[0].inteira, MSG_EXCLUIR_PARCIAL, 403);
}

export type PreviaDaExclusao = { festas: { buffet: string; funcao: string; inicio: string; fim: string }[]; convites: number; buffets: string[] };

async function previa(token: string | null): Promise<PreviaDaExclusao> {
  return withTransaction(async tx => {
    const s = await appInstalado(tx) ? await lerSessaoApp(tx, token, { comBuffet: true }) : null;
    exigir(s, MSG_SESSAO, 401);
    exigir(await exclusaoInstalada(tx), MSG_EXCLUIR_INDISPONIVEL, 503);
    await exigirInteira(tx, s.pessoaId, s.id);
    const abertas = (await fichasDaPessoa(tx, s.pessoaId)).filter(f => f.aberta);
    return { festas: await festasMarcadas(tx, abertas), convites: await convitesAbertos(tx, abertas), buffets: [...new Set(abertas.map(f => f.buffet))] };
  });
}

/** Este aparelho já excluiu a conta: a resposta se perdeu na volta e a pessoa tentou de novo. */
async function jaExcluida(tx: DbExecutor, token: string | null) {
  return !!token && FORMATO_SEGREDO_APP.test(token) && !!(await tx.query('SELECT 1 FROM equipe_app_sessoes WHERE token_hash=$1 AND motivo_fim=$2', [hashSegredoApp(token), MOTIVO])).rowCount;
}

type Pedido = { nascimento: string; convites: number; pedirRemocao: boolean };
/** `podeTentar`: cota de confirmações por conta (lib/http/limite-publico.ts), para ninguém descobrir a data tentando. */
async function excluir(i: Pedido, token: string | null, podeTentar: (pessoaId: string) => boolean) {
  return withTransaction(async tx => {
    exigir(await appInstalado(tx), MSG_SESSAO, 401);
    if (await jaExcluida(tx, token)) return { excluida: true as const };
    const instalada = await exclusaoGarantida(tx);
    // Lida depois da espera pelas tabelas: a sessão que acabou nesse tempo responde 401.
    const s = await lerSessaoApp(tx, token, { comBuffet: true });
    exigir(s, MSG_SESSAO, 401);
    exigir(instalada, MSG_EXCLUIR_INDISPONIVEL, 503);
    const fichas = await fichasDaPessoa(tx, s.pessoaId), comConvites = await aceitesInstalados(tx);
    // Todas as vagas com convite dela, de todos os buffets, numa ordem só.
    const vagas = !comConvites ? [] : (await tx.query<{ id: string }>(`SELECT id FROM festa_vagas WHERE id IN (SELECT o.vaga_id FROM festa_vaga_ofertas o
        JOIN unnest($1::uuid[],$2::uuid[]) f(empresa_id,prestador_id) ON f.empresa_id=o.empresa_id AND f.prestador_id=o.prestador_id WHERE o.estado IN ('ABERTA','ESPERA'))
      ORDER BY id FOR UPDATE`, pares(fichas))).rows.map(v => v.id);
    await tx.query('SELECT 1 FROM prestadores p JOIN unnest($1::uuid[],$2::uuid[]) f(empresa_id,id) ON f.empresa_id=p.empresa_id AND f.id=p.id ORDER BY p.id FOR UPDATE OF p', pares(fichas));
    await tx.query('SELECT 1 FROM equipe_pessoas WHERE id=$1::uuid FOR UPDATE', [s.pessoaId]);
    await tx.query('SELECT 1 FROM equipe_app_sessoes WHERE id=$1::uuid FOR UPDATE', [s.id]);

    // Com tudo preso, confere de novo. Outro aparelho pode ter excluído a conta, ou um buffet pode ter encerrado o acesso.
    if (await jaExcluida(tx, token)) return { excluida: true as const };
    exigir(await lerSessaoApp(tx, token, { comBuffet: true }), MSG_SESSAO, 401);
    await exigirInteira(tx, s.pessoaId, s.id);
    const agora = await fichasDaPessoa(tx, s.pessoaId), retrato = (fs: Ficha[]) => JSON.stringify(fs.map(f => [f.empresa_id, f.prestador_id, f.aberta]).sort());
    exigir(retrato(agora) === retrato(fichas), MSG_MUDOU);
    const abertas = fichas.filter(f => f.aberta);
    exigir(!(await festasMarcadas(tx, abertas)).length, MSG_TEM_FESTA);
    // Convite novo depois da prévia: a pessoa confere antes. Em vaga que não foi presa, também.
    exigir(await convitesAbertos(tx, abertas) <= i.convites, MSG_MUDOU);
    exigir(!comConvites || !(await tx.query(`SELECT 1 FROM festa_vaga_ofertas o JOIN unnest($1::uuid[],$2::uuid[]) f(empresa_id,prestador_id) ON f.empresa_id=o.empresa_id AND f.prestador_id=o.prestador_id
      WHERE o.estado IN ('ABERTA','ESPERA') AND NOT o.vaga_id=ANY($3::uuid[]) LIMIT 1`, [...pares(fichas), vagas])).rowCount, MSG_MUDOU);

    if (!podeTentar(s.pessoaId)) throw new FestaError(MSG_MUITAS, 429);
    const p = (await tx.query<{ nascimento: string; hoje: string }>(`SELECT to_char(nascimento,'YYYY-MM-DD') AS nascimento,
      to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS hoje FROM equipe_pessoas WHERE id=$1::uuid`, [s.pessoaId])).rows[0];
    exigir(lerData(i.nascimento) && i.nascimento === p.nascimento, MSG_NASCIMENTO_DIFERENTE, 400);

    const base = { origem: 'SESSAO_APP' as const, pessoaId: s.pessoaId }, dados = { motivo: MOTIVO };
    for (const f of abertas) {
      const ficha = { empresaId: f.empresa_id, prestadorId: f.prestador_id };
      await revogarOfertasDoPrestador(tx, { ...ficha, usuarioId: null, motivo: MOTIVO_CONTA_EXCLUIDA });
      const v = [f.empresa_id, f.prestador_id, MOTIVO];
      const links = (await tx.query<{ id: string }>(`UPDATE equipe_app_links SET encerrado_em=clock_timestamp(),motivo_fim=$3
        WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL RETURNING id`, v)).rows;
      for (const l of links) await eventoApp(tx, { ...base, ...ficha, linkId: l.id, tipo: 'LINK_ENCERRADO', dados });
      await tx.query(`UPDATE equipe_pessoa_vinculos SET encerrado_em=clock_timestamp(),motivo_fim=$3 WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL`, v);
      await eventoApp(tx, { ...base, ...ficha, tipo: 'VINCULO_ENCERRADO', dados });
    }
    if (i.pedirRemocao) for (const f of fichas) if (!await dadosJaRemovidos(tx, f.empresa_id, f.prestador_id))
      await eventoApp(tx, { ...base, empresaId: f.empresa_id, prestadorId: f.prestador_id, tipo: 'REMOCAO_PEDIDA' });
    const sessoes = (await tx.query<{ id: string }>(`UPDATE equipe_app_sessoes SET encerrada_em=clock_timestamp(),motivo_fim=$2
      WHERE pessoa_id=$1::uuid AND encerrada_em IS NULL RETURNING id`, [s.pessoaId, MOTIVO])).rows;
    for (const x of sessoes) await eventoApp(tx, { ...base, sessaoId: x.id, tipo: 'SESSAO_ENCERRADA', dados });
    if (await cadastroAppInstalado(tx)) {
      await tx.query('DELETE FROM equipe_pessoa_enderecos WHERE pessoa_id=$1::uuid', [s.pessoaId]);
      // O pedido aprovado guarda o nascimento até a pessoa abrir o link; aqui o link acabou de ser encerrado.
      await tx.query(`UPDATE equipe_cadastro_pedidos c SET nascimento=NULL FROM unnest($1::uuid[],$2::uuid[]) f(empresa_id,prestador_id)
        WHERE c.empresa_id=f.empresa_id AND c.prestador_id=f.prestador_id AND c.nascimento IS NOT NULL`, pares(abertas));
    }
    const idade = idadeEm(p.nascimento, p.hoje), menor = idade === null || idade < MAIORIDADE;
    await tx.query(`UPDATE equipe_pessoas SET cpf=NULL,nome=NULL,email=NULL,telefone=NULL,nascimento=NULL,responsavel_nome=NULL,responsavel_telefone=NULL,
      responsavel_autorizou_em=NULL,menor_na_exclusao=$2,excluida_em=agora.t,atualizado_em=agora.t FROM (SELECT clock_timestamp() AS t) agora WHERE id=$1::uuid`, [s.pessoaId, menor]);
    await eventoApp(tx, { ...base, sessaoId: s.id, tipo: 'CONTA_EXCLUIDA' });
    return { excluida: true as const };
  });
}

/** previa | excluir. */
export async function comandarConta(raw: unknown, token: string | null, podeTentar: (pessoaId: string) => boolean) {
  const i = contaSchema.parse(raw);
  return i.acao === 'previa' ? previa(token) : excluir(i, token, podeTentar);
}
