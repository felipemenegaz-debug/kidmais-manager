import { z } from 'zod';
import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { exigir } from '../festas/domain';
import { revalidarTenant } from '../saas/provar-tenant';
import { localSaoPaulo, mudancas, refDoSnapshot } from '../equipe/domain';
import { abrir, autorizar, capacidades, COLUNAS_VAGA, refDaVaga, schemaInstalado, type Contexto, type VagaLinha } from '../equipe/service';
import { desdeQuando, notaDe, pontosDa, situacaoDa, TIPOS, type EscalaDaNota, type Lado, type Tipo } from './nota';
import { idSchema } from './schema';
import { ABERTO_NA_SESSAO, exigirSessaoApp, VINCULOS_DA_SESSAO } from './sessao';
import { letras } from './textos';

/**
 * Histórico de festas e nota (M02-F5b, fatia 2). Cada escala (festa_designacoes) tem no máximo um registro do que aconteceu, feito por um
 * dos lados; o outro pode contestar, e contestado não entra na nota até quem registrou responder (manter, corrigir ou retirar).
 * - Buffet: lê com FESTA_CONSULTAR e registra com FESTA_OPERAR, só as próprias escalas.
 * - Pessoa: só as escalas dos buffets abertos na sessão do aparelho (sessao.ts). Registra que o buffet a dispensou e contesta.
 * A nota de cada lado sai só das escalas daquele buffet: enquanto a rede não abre, ninguém vê a nota formada em outro lugar.
 * Travas: (pessoa →) escala. Nada aqui muda a escala, a vaga nem os convites.
 */
const texto = z.string().max(600);
const comandoSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('registrar'), escalaId: z.uuid(), revisao: z.int().min(0), tipo: z.enum(TIPOS), avisadoEm: z.string().max(40).optional(), texto: texto.optional() }).strict(),
  z.object({ acao: z.literal('contestar'), escalaId: z.uuid(), revisao: z.int().min(1), texto }).strict(),
  z.object({ acao: z.literal('manter'), escalaId: z.uuid(), revisao: z.int().min(1), texto }).strict(),
  z.object({ acao: z.literal('retirar'), escalaId: z.uuid(), revisao: z.int().min(1) }).strict(),
]);
type Comando = z.infer<typeof comandoSchema>;
const MSG_MUDOU = 'Este registro mudou enquanto a tela estava aberta. Confira de novo.';
const MSG_INDISPONIVEL = 'O histórico ainda não está disponível.';
/** Quantas escalas a tela mostra. A nota é sempre calculada sobre todas as dos últimos 12 meses. */
const NA_TELA = 100;

export async function historicoInstalado(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.equipe_escala_fatos') IS NOT NULL AND to_regclass('public.equipe_historico_inicio') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

type Linha = VagaLinha & {
  escala_id: string; empresa_id: string; prestador_id: string; comecou_em: Date; saiu_em: Date | null; cancelada: boolean; desde: Date; festa_snapshot: unknown;
  festa_estabelecimento_id: string | null; festa_salao_id: string | null; tipo: Tipo | 'RETIRADO' | null; lado: Lado | null; avisado_em: Date | null;
  turno_inicio: Date | null; turno_fim: Date | null; observacao: string | null; fato_revisao: number | null; contestado_em: Date | null; contestacao: string | null;
  respondido_em: Date | null; resposta: string | null;
};
const ESCALAS = `SELECT ${COLUNAS_VAGA},d.id AS escala_id,d.empresa_id,d.prestador_id,d.inicio_vigencia AS comecou_em,d.fim_vigencia AS saiu_em,
    (f.invalidada_em IS NOT NULL OR co.status='CANCELADO') AS cancelada,i.desde,CASE WHEN cv.id IS NOT NULL THEN jsonb_build_object('evento',cv.snapshot->'evento') END AS festa_snapshot,
    fe.estabelecimento_id AS festa_estabelecimento_id,fe.salao_id AS festa_salao_id,h.tipo,h.lado,h.avisado_em,h.turno_inicio,h.turno_fim,h.observacao,
    h.revisao AS fato_revisao,h.contestado_em,h.contestacao,h.respondido_em,h.resposta
  FROM festa_designacoes d JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id JOIN festas f ON f.id=v.festa_id JOIN contratos co ON co.id=f.contrato_id
  JOIN fechamentos fe ON fe.id=co.fechamento_id AND fe.empresa_id=d.empresa_id
  LEFT JOIN contrato_fluxos cf ON cf.contrato_id=co.id LEFT JOIN contrato_versoes cv ON cv.id=cf.versao_vigente_id
  CROSS JOIN equipe_historico_inicio i LEFT JOIN equipe_escala_fatos h ON h.designacao_id=d.id`;

const vale = (l: Linha) => l.tipo !== null && l.tipo !== 'RETIRADO';
/** Turno como estava no registro; sem registro, o da vaga. Uma vaga remarcada depois não muda a antecedência já registrada. */
const inicioDe = (l: Linha) => new Date(vale(l) ? l.turno_inicio! : l.inicio), fimDe = (l: Linha) => new Date(vale(l) ? l.turno_fim! : l.fim);
function paraNota(l: Linha): EscalaDaNota {
  const inicio = inicioDe(l);
  return {
    inicio, fim: fimDe(l), saiuEm: l.saiu_em && new Date(l.saiu_em), cancelada: l.cancelada, antiga: inicio < new Date(l.desde),
    // A festa mudou de dia, hora ou lugar e a escala ainda não foi revista: ninguém sabe se este turno aconteceu.
    emRevisao: !vale(l) && !!l.festa_snapshot && mudancas(refDaVaga(l), { ...refDoSnapshot(l.festa_snapshot), estabelecimentoId: l.festa_estabelecimento_id, salaoId: l.festa_salao_id }).length > 0,
    fato: vale(l) ? { tipo: l.tipo as Tipo, avisadoEm: l.avisado_em && new Date(l.avisado_em), contestado: !!l.contestado_em && !l.respondido_em } : null,
  };
}
const outro = (lado: Lado): Lado => lado === 'PESSOA' ? 'BUFFET' : 'PESSOA';

/** O que este lado pode registrar agora. As mesmas perguntas valem para a tela e para o comando. */
function podeRegistrar(l: Linha, e: EscalaDaNota, lado: Lado, agora: Date): Tipo[] {
  if (e.antiga || e.cancelada || e.inicio < desdeQuando(agora) || (vale(l) && l.lado !== lado)) return [];
  const comecou = e.inicio <= agora, estava = !e.saiuEm || e.saiuEm > e.inicio;
  const saiu = !!e.saiuEm && e.saiuEm < e.fim;
  if (e.emRevisao && !saiu) return [];
  const fora = saiu || comecou;
  if (lado === 'PESSOA') return fora ? ['DISPENSADO_PELO_BUFFET'] : [];
  return [...(estava && e.fim <= agora ? ['CUMPRIU' as const] : []), ...(estava && comecou ? ['FALTA_SEM_AVISO' as const] : []),
    ...(fora ? ['DESISTIU' as const, 'DISPENSADO_PELO_BUFFET' as const, 'MOTIVO_ACEITO' as const] : [])];
}

function escalaNaTela(l: Linha, lado: Lado, agora: Date) {
  const e = paraNota(l), registro = vale(l), recente = e.inicio >= desdeQuando(agora);
  return {
    id: l.escala_id, funcao: l.funcao, inicio: localSaoPaulo(e.inicio), fim: localSaoPaulo(e.fim), situacao: situacaoDa(e, agora),
    pontos: recente ? pontosDa(e, 'PESSOA', agora) : null, pontosDoBuffet: recente ? pontosDa(e, 'BUFFET', agora) : null,
    revisao: l.fato_revisao ?? 0, saiuEm: e.saiuEm ? localSaoPaulo(e.saiuEm) : null,
    registro: registro ? {
      seu: l.lado === lado, avisadoEm: l.avisado_em ? localSaoPaulo(new Date(l.avisado_em)) : null, observacao: l.observacao,
      contestacao: l.contestacao, resposta: l.resposta, contestado: !!e.fato?.contestado,
    } : null,
    podeRegistrar: podeRegistrar(l, e, lado, agora), podeContestar: registro && l.lado !== lado && !l.contestado_em,
  };
}
export type EscalaNaTela = ReturnType<typeof escalaNaTela>;

const relogio = async (tx: DbExecutor) => new Date((await tx.query<{ t: Date }>('SELECT clock_timestamp() AS t')).rows[0].t);
async function escalasDaEmpresa(tx: DbExecutor, empresaId: string, agora: Date) {
  return (await tx.query<Linha>(`${ESCALAS} WHERE d.empresa_id=$1::uuid AND COALESCE(h.turno_inicio,v.inicio)>=$2::timestamptz`, [empresaId, desdeQuando(agora)])).rows;
}
async function escalasDaPessoa(tx: DbExecutor, empresaId: string, prestadorId: string) {
  return (await tx.query<Linha>(`${ESCALAS} WHERE d.empresa_id=$1::uuid AND d.prestador_id=$2::uuid ORDER BY COALESCE(h.turno_inicio,v.inicio) DESC,d.id`, [empresaId, prestadorId])).rows;
}
function historico(linhas: Linha[], lado: Lado, agora: Date) {
  const itens = linhas.map(l => escalaNaTela(l, lado, agora)).filter(x => x.situacao !== 'MARCADA');
  return { nota: notaDe(linhas.map(paraNota), 'PESSOA', agora), escalas: itens.slice(0, NA_TELA), mais: Math.max(0, itens.length - NA_TELA) };
}

/** Ficha do profissional: histórico com este buffet e a nota dele aqui. */
export async function consultarHistorico(prestadorId: string, ctx: Contexto) {
  const id = idSchema.parse(prestadorId);
  return withTransaction(async tx => {
    const { tenant } = await abrir(tx, ctx, false);
    await autorizar(tx, tenant, 'FESTA_CONSULTAR');
    const r = await naFicha(tx, tenant.empresaComprovada, id, (await capacidades(tx, tenant)).includes('FESTA_OPERAR'));
    await revalidarTenant(tx, tenant);
    return r;
  });
}
async function naFicha(tx: DbExecutor, empresaId: string, id: string, podeOperar: boolean) {
  exigir((await tx.query("SELECT 1 FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid AND tipo='PESSOA'", [id, empresaId])).rowCount, 'Profissional não encontrado.', 404);
  if (!(await historicoInstalado(tx))) return { disponivel: false as const };
  const agora = await relogio(tx), usaOApp = !!(await tx.query('SELECT 1 FROM equipe_pessoa_vinculos WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL', [empresaId, id])).rowCount;
  return { disponivel: true as const, podeOperar, usaOApp, ...historico(await escalasDaPessoa(tx, empresaId, id), 'BUFFET', agora) };
}

/** Nota do buffet e a de cada profissional, para a lista. */
export async function consultarNotas(ctx: Contexto) {
  return withTransaction(async tx => {
    const { tenant } = await abrir(tx, ctx, false);
    await autorizar(tx, tenant, 'FESTA_CONSULTAR');
    if (!(await historicoInstalado(tx))) return { disponivel: false as const };
    const agora = await relogio(tx), linhas = await escalasDaEmpresa(tx, tenant.empresaComprovada, agora), porPessoa = new Map<string, EscalaDaNota[]>();
    for (const l of linhas) porPessoa.set(l.prestador_id, [...porPessoa.get(l.prestador_id) ?? [], paraNota(l)]);
    const esperando = linhas.filter(l => vale(l) && l.lado === 'BUFFET' && l.contestado_em && !l.respondido_em).map(l => l.prestador_id);
    await revalidarTenant(tx, tenant);
    return { disponivel: true as const, buffet: notaDe(linhas.map(paraNota), 'BUFFET', agora), pessoas: [...porPessoa].flatMap(([id, es]) => { const n = notaDe(es, 'PESSOA', agora).nota; return n === null ? [] : [{ id, nota: n }]; }), esperandoResposta: [...new Set(esperando)] };
  });
}

/** Horário local de São Paulo digitado na tela ("2026-12-22T14:30") como instante. */
async function instante(tx: DbExecutor, local: string | undefined) {
  exigir(local && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) && !Number.isNaN(Date.parse(local + 'Z')) && new Date(local + 'Z').toISOString().startsWith(local), 'Informe o dia e a hora do aviso.', 400);
  return new Date((await tx.query<{ t: Date }>("SELECT ($1::timestamp AT TIME ZONE 'America/Sao_Paulo') AS t", [local])).rows[0].t);
}
function frase(v: string | undefined, falta: string | null) {
  const t = (v ?? '').trim();
  exigir(!falta || letras(t) >= 3, falta ?? '', 400);
  exigir(letras(t) <= 300, 'Escreva no máximo 300 caracteres.', 400);
  return t || null;
}

type Autor = { lado: Lado; usuarioId: string | null; pessoaId: string | null };
/** Aplica o comando na escala já presa. Quem chama já provou que ela é deste lado. */
async function aplicar(tx: DbExecutor, l: Linha, i: Comando, autor: Autor) {
  const agora = await relogio(tx), e = paraNota(l), registro = vale(l);
  exigir((l.fato_revisao ?? 0) === i.revisao, MSG_MUDOU);
  const gravar = async (acao: 'REGISTRADO' | 'CORRIGIDO' | 'CONTESTADO' | 'MANTIDO' | 'RETIRADO', tipo: string, avisado: Date | null, t: string | null) => {
    await tx.query(`INSERT INTO equipe_escala_fato_eventos(designacao_id,empresa_id,revisao,acao,lado,usuario_id,pessoa_id,tipo,avisado_em,texto) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [l.escala_id, l.empresa_id, i.revisao + 1, acao, autor.lado, autor.usuarioId, autor.pessoaId, tipo, avisado, t]);
  };
  if (i.acao === 'registrar') {
    exigir(!registro || l.lado === autor.lado, 'O outro lado já registrou esta festa. Se não foi assim, conteste.');
    exigir(podeRegistrar(l, e, autor.lado, agora).includes(i.tipo), e.emRevisao ? 'O horário desta festa está em revisão. Reveja a escala antes de registrar.' : 'Este registro não vale para esta festa.');
    const comAviso = i.tipo === 'DESISTIU' || i.tipo === 'DISPENSADO_PELO_BUFFET', avisado = comAviso ? await instante(tx, i.avisadoEm) : null, obs = frase(i.texto, null);
    if (avisado) {
      exigir(avisado <= agora, 'O aviso não pode ser depois de agora.', 400);
      exigir(avisado.getTime() >= Math.floor(new Date(l.comecou_em).getTime() / 60_000) * 60_000, 'O aviso não pode ser antes de a pessoa entrar na escala.', 400);
    }
    await tx.query(`INSERT INTO equipe_escala_fatos(designacao_id,empresa_id,vaga_id,prestador_id,tipo,lado,avisado_em,turno_inicio,turno_fim,observacao)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(designacao_id) DO UPDATE SET tipo=EXCLUDED.tipo,lado=EXCLUDED.lado,avisado_em=EXCLUDED.avisado_em,
        turno_inicio=EXCLUDED.turno_inicio,turno_fim=EXCLUDED.turno_fim,observacao=EXCLUDED.observacao,revisao=equipe_escala_fatos.revisao+1,registrado_em=clock_timestamp(),
        contestado_em=NULL,contestacao=NULL,respondido_em=NULL,resposta=NULL`,
    [l.escala_id, l.empresa_id, l.id, l.prestador_id, i.tipo, autor.lado, avisado, e.inicio, e.fim, obs]);
    return gravar(registro ? 'CORRIGIDO' : 'REGISTRADO', i.tipo, avisado, obs);
  }
  exigir(registro, MSG_MUDOU);
  if (i.acao === 'contestar') {
    exigir(l.lado === outro(autor.lado), 'Este registro é seu. Corrija ou retire.');
    exigir(!l.contestado_em, 'Este registro já foi contestado.');
    const t = frase(i.texto, 'Conte em poucas palavras o que aconteceu.');
    await tx.query('UPDATE equipe_escala_fatos SET contestado_em=clock_timestamp(),contestacao=$2,revisao=revisao+1 WHERE designacao_id=$1', [l.escala_id, t]);
    return gravar('CONTESTADO', l.tipo!, l.avisado_em, t);
  }
  exigir(l.lado === autor.lado, 'Só quem registrou pode mudar este registro.', 403);
  if (i.acao === 'manter') {
    exigir(l.contestado_em && !l.respondido_em, 'Não há contestação à espera de resposta.');
    const t = frase(i.texto, 'Explique em poucas palavras por que o registro fica.');
    await tx.query('UPDATE equipe_escala_fatos SET respondido_em=clock_timestamp(),resposta=$2,revisao=revisao+1 WHERE designacao_id=$1', [l.escala_id, t]);
    return gravar('MANTIDO', l.tipo!, l.avisado_em, t);
  }
  await tx.query(`UPDATE equipe_escala_fatos SET tipo='RETIRADO',avisado_em=NULL,observacao=NULL,contestado_em=NULL,contestacao=NULL,respondido_em=NULL,resposta=NULL,
    revisao=revisao+1,registrado_em=clock_timestamp() WHERE designacao_id=$1`, [l.escala_id]);
  return gravar('RETIRADO', l.tipo!, l.avisado_em, null);
}

async function prenderEscala(tx: DbExecutor, id: string) {
  await tx.query('SELECT 1 FROM festa_designacoes WHERE id=$1::uuid FOR NO KEY UPDATE', [id]);
  return (await tx.query<Linha>(`${ESCALAS} WHERE d.id=$1::uuid`, [id])).rows[0];
}

export async function comandarHistorico(prestadorId: string, raw: unknown, ctx: Contexto) {
  const id = idSchema.parse(prestadorId), i = comandoSchema.parse(raw);
  return withTransaction(async tx => {
    const { s, tenant } = await abrir(tx, ctx, true);
    await autorizar(tx, tenant, 'FESTA_OPERAR');
    exigir(await historicoInstalado(tx), MSG_INDISPONIVEL, 503);
    const empresaId = tenant.empresaComprovada;
    exigir((await tx.query('SELECT 1 FROM festa_designacoes WHERE id=$1::uuid AND empresa_id=$2::uuid AND prestador_id=$3::uuid', [i.escalaId, empresaId, id])).rowCount, 'Festa não encontrada.', 404);
    await aplicar(tx, await prenderEscala(tx, i.escalaId), i, { lado: 'BUFFET', usuarioId: s.usuario_id, pessoaId: null });
    const r = await naFicha(tx, empresaId, id, true);
    await revalidarTenant(tx, tenant);
    return r;
  });
}

async function noApp(tx: DbExecutor, pessoaId: string, sessaoId: string) {
  const agora = await relogio(tx);
  const vinculos = (await tx.query<{ empresa_id: string; prestador_id: string; nome: string }>(`SELECT w.empresa_id,w.prestador_id,e.nome FROM ${VINCULOS_DA_SESSAO} WHERE ${ABERTO_NA_SESSAO} ORDER BY e.nome,w.id`, [pessoaId, sessaoId])).rows;
  const buffets = [];
  for (const v of vinculos) buffets.push({ buffet: v.nome, notaDoBuffet: notaDe((await escalasDaEmpresa(tx, v.empresa_id, agora)).map(paraNota), 'BUFFET', agora), ...historico(await escalasDaPessoa(tx, v.empresa_id, v.prestador_id), 'PESSOA', agora) });
  return { disponivel: true as const, buffets };
}
export async function consultarHistoricoDoApp(token: string | null) {
  return withTransaction(async tx => {
    const s = await exigirSessaoApp(tx, token);
    if (!(await schemaInstalado(tx)) || !(await historicoInstalado(tx))) return { disponivel: false as const };
    return noApp(tx, s.pessoaId, s.id);
  });
}
export async function comandarHistoricoDoApp(raw: unknown, token: string | null) {
  const i = comandoSchema.parse(raw);
  return withTransaction(async tx => {
    const s = await exigirSessaoApp(tx, token);
    exigir(await historicoInstalado(tx), MSG_INDISPONIVEL, 503);
    exigir((await tx.query(`SELECT 1 FROM ${VINCULOS_DA_SESSAO} JOIN festa_designacoes d ON d.empresa_id=w.empresa_id AND d.prestador_id=w.prestador_id AND d.id=$3::uuid WHERE ${ABERTO_NA_SESSAO}`, [s.pessoaId, s.id, i.escalaId])).rowCount, 'Festa não encontrada.', 404);
    await aplicar(tx, await prenderEscala(tx, i.escalaId), i, { lado: 'PESSOA', usuarioId: null, pessoaId: s.pessoaId });
    return noApp(tx, s.pessoaId, s.id);
  });
}
export type HistoricoDaFicha = Awaited<ReturnType<typeof consultarHistorico>>;
export type HistoricoDoApp = Awaited<ReturnType<typeof consultarHistoricoDoApp>>;
export type Notas = Awaited<ReturnType<typeof consultarNotas>>;
