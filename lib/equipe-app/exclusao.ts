import { createHash } from 'node:crypto';
import { withTransacaoLeitura, withTransaction } from '../db/postgres';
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
import { appInstalado, CONTA_INTEIRA, eventoApp, lerSessaoApp, travarPessoa } from './sessao';
import { MSG_EXCLUIR_INDISPONIVEL, MSG_EXCLUIR_PARCIAL, MSG_SESSAO } from './textos';

/**
 * A pessoa exclui a própria conta pelo Perfil (regras aprovadas por Felipe em 24/12/2026). Não tem volta.
 *
 * - Sai na hora: CPF, nome, e-mail, celular, nascimento, responsável e endereço da conta. Fica a linha vazia, porque vínculos, aparelhos,
 *   histórico e contestações apontam para ela, com a data e se a pessoa tinha menos de 18 anos (a trava da noite usa: idade.ts).
 * - A ficha é do buffet e continua. Com `pedirRemocao`, cada ficha guarda o pedido e a Gestão decide no botão "Remover dados a pedido".
 * - Com festa marcada que não terminou, não exclui: devolve as festas para a pessoa resolver com o buffet.
 * - Só com a conta inteira aberta no aparelho: o link de um buffet não apaga a conta que serve aos outros. A data de nascimento confirma.
 * - Travas: vagas (por id) → cadastros (por id) → links → pessoa → sessões, a ordem do painel. A sessão é lida sem trava no começo e conferida de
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

/** `visivel`: o aplicativo mostra este buffet (empresa ativa e cadastro ativo), a mesma regra de VINCULOS_DA_SESSAO. */
type Ficha = { empresa_id: string; prestador_id: string; buffet: string; aberta: boolean; visivel: boolean };
/** Cadastros em que esta pessoa é a última que usou o aplicativo: com o acesso aberto ou já encerrado. */
async function fichasDaPessoa(tx: DbExecutor, pessoaId: string) {
  return (await tx.query<Ficha>(`SELECT u.empresa_id,u.prestador_id,e.nome AS buffet,u.aberta,(e.status='ATIVA' AND p.ativo AND p.tipo='PESSOA') AS visivel FROM (
      SELECT DISTINCT ON (w.empresa_id,w.prestador_id) w.empresa_id,w.prestador_id,w.pessoa_id,w.encerrado_em IS NULL AS aberta FROM equipe_pessoa_vinculos w
      WHERE (w.empresa_id,w.prestador_id) IN (SELECT x.empresa_id,x.prestador_id FROM equipe_pessoa_vinculos x WHERE x.pessoa_id=$1::uuid)
      ORDER BY w.empresa_id,w.prestador_id,(w.encerrado_em IS NULL) DESC,w.encerrado_em DESC,w.id) u
    JOIN empresas e ON e.id=u.empresa_id JOIN prestadores p ON p.empresa_id=u.empresa_id AND p.id=u.prestador_id WHERE u.pessoa_id=$1::uuid ORDER BY e.nome,u.prestador_id`, [pessoaId])).rows;
}
const pares = (fichas: Ficha[]) => [fichas.map(f => f.empresa_id), fichas.map(f => f.prestador_id)];

/** Festas das fichas abertas que ainda não terminaram: a mesma regra de "Remover dados a pedido". */
async function festasMarcadas(tx: DbExecutor, abertas: Ficha[]) {
  const festas = [];
  for (const f of abertas) for (const x of await escalasNaoTerminadas(tx, f.empresa_id, f.prestador_id))
    festas.push({ buffet: f.buffet, funcao: x.funcao, inicio: localSaoPaulo(x.inicio), fim: localSaoPaulo(x.fim) });
  return festas.sort((a, b) => a.inicio.localeCompare(b.inicio));
}
/** Convites que a pessoa ainda pode responder nas fichas dadas (id da oferta, o mesmo da lista de convites do aplicativo). */
async function convitesAbertos(tx: DbExecutor, abertas: Ficha[]) {
  if (!abertas.length || !await aceitesInstalados(tx)) return [];
  return (await tx.query<{ id: string }>(`SELECT o.id FROM festa_vaga_ofertas o JOIN unnest($1::uuid[],$2::uuid[]) f(empresa_id,prestador_id)
    ON f.empresa_id=o.empresa_id AND f.prestador_id=o.prestador_id WHERE o.estado='ABERTA' AND o.prazo>clock_timestamp() ORDER BY o.id`, pares(abertas))).rows.map(o => o.id);
}
/** Todos os convites que a exclusão cancelaria, também os de buffet que o aplicativo não mostra, num código de tamanho fixo: serve para conferir na confirmação, com um convite ou com mil. */
const referencia = (ids: string[]) => createHash('sha256').update([...ids].sort().join()).digest('hex');
async function exigirInteira(tx: DbExecutor, pessoaId: string, sessaoId: string) {
  exigir((await tx.query<{ inteira: boolean }>(`SELECT ${CONTA_INTEIRA} AS inteira`, [pessoaId, sessaoId])).rows[0].inteira, MSG_EXCLUIR_PARCIAL, 403);
}

/** `outraFesta`: há festa marcada com um buffet que o aplicativo não mostra agora (suspenso ou cadastro inativo); impede, sem dizer qual. */
export type PreviaDaExclusao = { festas: { buffet: string; funcao: string; inicio: string; fim: string }[]; outraFesta: boolean; convites: number; vistos: string };

/** Uma foto só do banco: a sessão que abre a conta inteira e o que ela vê saem do mesmo instante, sem mostrar um buffet ligado no meio. */
async function previa(token: string | null): Promise<PreviaDaExclusao> {
  return withTransacaoLeitura(async tx => {
    const s = await appInstalado(tx) ? await lerSessaoApp(tx, token, { comBuffet: true }) : null;
    exigir(s, MSG_SESSAO, 401);
    exigir(await exclusaoInstalada(tx), MSG_EXCLUIR_INDISPONIVEL, 503);
    await exigirInteira(tx, s.pessoaId, s.id);
    const abertas = (await fichasDaPessoa(tx, s.pessoaId)).filter(f => f.aberta);
    const visiveis = abertas.filter(f => f.visivel);
    return { festas: await festasMarcadas(tx, visiveis), outraFesta: (await festasMarcadas(tx, abertas.filter(f => !f.visivel))).length > 0,
      convites: (await convitesAbertos(tx, visiveis)).length, vistos: referencia(await convitesAbertos(tx, abertas)) };
  });
}

/** Foi este aparelho que excluiu a conta, com esta mesma escolha: a resposta se perdeu na volta, ou outra confirmação dele terminou primeiro. */
async function jaExcluida(tx: DbExecutor, token: string | null, pedirRemocao: boolean) {
  return !!token && FORMATO_SEGREDO_APP.test(token) && !!(await tx.query(`SELECT 1 FROM equipe_app_sessoes x JOIN equipe_app_eventos v ON v.pessoa_id=x.pessoa_id AND v.sessao_id=x.id
    AND v.tipo='CONTA_EXCLUIDA' AND (v.dados->>'pedirRemocao')=$3 WHERE x.token_hash=$1 AND x.motivo_fim=$2`, [hashSegredoApp(token), MOTIVO, String(pedirRemocao)])).rowCount;
}
/** Datas erradas por conta em 24 horas. Contadas no banco, com a pessoa presa: reiniciar o servidor não zera e duas ao mesmo tempo não passam. */
const TENTATIVAS_POR_DIA = 10;

type Pedido = { nascimento: string; vistos: string; pedirRemocao: boolean };
const EXCLUIDA = { excluida: true as const };

async function excluir(i: Pedido, token: string | null) {
  exigir(lerData(i.nascimento), MSG_NASCIMENTO_DIFERENTE, 400);
  const feito = await withTransaction(async tx => {
    exigir(await appInstalado(tx), MSG_SESSAO, 401);
    const instalada = await exclusaoGarantida(tx);
    // Lida depois da espera pelas tabelas: a sessão que acabou nesse tempo responde 401, ou o sucesso, se foi este aparelho que excluiu.
    const s = await lerSessaoApp(tx, token, { comBuffet: true });
    if (!s && await jaExcluida(tx, token, i.pedirRemocao)) return EXCLUIDA;
    exigir(s, MSG_SESSAO, 401);
    exigir(instalada, MSG_EXCLUIR_INDISPONIVEL, 503);
    // Antes de prender qualquer cadastro: aparelho com parte da conta não espera nem segura nada de buffet que não abre.
    await exigirInteira(tx, s.pessoaId, s.id);
    // As já encerradas só recebem o pedido de remoção: convite ou mudança nelas não é assunto desta conta.
    const fichas = await fichasDaPessoa(tx, s.pessoaId), abertas = fichas.filter(f => f.aberta), alvo = i.pedirRemocao ? fichas : abertas, comConvites = await aceitesInstalados(tx);
    // Todas as vagas com convite sem resposta dela, de todos os buffets, numa ordem só.
    const vagas = !comConvites ? [] : (await tx.query<{ id: string }>(`SELECT id FROM festa_vagas WHERE id IN (SELECT o.vaga_id FROM festa_vaga_ofertas o
        JOIN unnest($1::uuid[],$2::uuid[]) f(empresa_id,prestador_id) ON f.empresa_id=o.empresa_id AND f.prestador_id=o.prestador_id WHERE o.estado='ABERTA')
      ORDER BY id FOR UPDATE`, pares(abertas))).rows.map(v => v.id);
    await tx.query('SELECT 1 FROM prestadores p JOIN unnest($1::uuid[],$2::uuid[]) f(empresa_id,id) ON f.empresa_id=p.empresa_id AND f.id=p.id ORDER BY p.id FOR UPDATE OF p', pares(alvo));
    await tx.query(`SELECT 1 FROM equipe_app_links l JOIN unnest($1::uuid[],$2::uuid[]) f(empresa_id,prestador_id) ON f.empresa_id=l.empresa_id AND f.prestador_id=l.prestador_id
      WHERE l.encerrado_em IS NULL ORDER BY l.id FOR UPDATE OF l`, pares(abertas));
    // Quem sai de um aparelho prende a sessão e depois grava o evento, que referencia a pessoa: por isso a trava da pessoa não é FOR UPDATE,
    // e os dados dela só mudam com todas as sessões presas.
    await travarPessoa(tx, s.pessoaId);
    await tx.query('SELECT 1 FROM equipe_app_sessoes WHERE pessoa_id=$1::uuid AND encerrada_em IS NULL ORDER BY id FOR UPDATE', [s.pessoaId]);

    // Com tudo preso, confere de novo. Outro aparelho pode ter excluído a conta, ou um buffet pode ter encerrado o acesso.
    if (!await lerSessaoApp(tx, token, { comBuffet: true })) { if (await jaExcluida(tx, token, i.pedirRemocao)) return EXCLUIDA; throw new FestaError(MSG_SESSAO, 401); }
    await exigirInteira(tx, s.pessoaId, s.id);
    const retrato = (fs: Ficha[]) => JSON.stringify(fs.filter(f => f.aberta).map(f => [f.empresa_id, f.prestador_id]).sort());
    const agora = await fichasDaPessoa(tx, s.pessoaId);
    exigir(retrato(agora) === retrato(fichas), MSG_MUDOU);
    // O pedido só vai para cadastro que está preso: um ligado e encerrado no meio faz conferir de novo.
    exigir(!i.pedirRemocao || agora.every(f => alvo.some(a => a.prestador_id === f.prestador_id)), MSG_MUDOU);
    exigir(!(await festasMarcadas(tx, abertas)).length, MSG_TEM_FESTA);
    // Os convites têm de ser os da prévia: chegou, venceu ou saiu algum, a pessoa confere antes. Em vaga que não foi presa, também.
    exigir(referencia(await convitesAbertos(tx, abertas)) === i.vistos, MSG_MUDOU);
    exigir(!comConvites || !(await tx.query(`SELECT 1 FROM festa_vaga_ofertas o JOIN unnest($1::uuid[],$2::uuid[]) f(empresa_id,prestador_id) ON f.empresa_id=o.empresa_id AND f.prestador_id=o.prestador_id
      WHERE o.estado='ABERTA' AND NOT o.vaga_id=ANY($3::uuid[]) LIMIT 1`, [...pares(abertas), vagas])).rowCount, MSG_MUDOU);

    const p = (await tx.query<{ nascimento: string; hoje: string; erradas: number }>(`SELECT to_char(nascimento,'YYYY-MM-DD') AS nascimento,
      to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS hoje,
      (SELECT count(*)::int FROM equipe_app_eventos v WHERE v.pessoa_id=$1::uuid AND v.tipo='EXCLUSAO_RECUSADA' AND v.criado_em>clock_timestamp()-interval '24 hours') AS erradas
      FROM equipe_pessoas WHERE id=$1::uuid`, [s.pessoaId])).rows[0];
    exigir(p.erradas < TENTATIVAS_POR_DIA, MSG_MUITAS, 429);
    // Data errada: só o evento fica gravado (a tentativa conta), e o erro sobe depois do COMMIT.
    if (i.nascimento !== p.nascimento) {
      await eventoApp(tx, { origem: 'SESSAO_APP', pessoaId: s.pessoaId, sessaoId: s.id, tipo: 'EXCLUSAO_RECUSADA', dados: { motivo: 'NASCIMENTO_DIFERENTE' } });
      return null;
    }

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
    if (i.pedirRemocao) for (const f of agora) if (!await dadosJaRemovidos(tx, f.empresa_id, f.prestador_id))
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
    await eventoApp(tx, { ...base, sessaoId: s.id, tipo: 'CONTA_EXCLUIDA', dados: { pedirRemocao: i.pedirRemocao } });
    return EXCLUIDA;
  });
  exigir(feito, MSG_NASCIMENTO_DIFERENTE, 400);
  return feito;
}

/** previa | excluir. */
export async function comandarConta(raw: unknown, token: string | null) {
  const i = contaSchema.parse(raw);
  return i.acao === 'previa' ? previa(token) : excluir(i, token);
}
