import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { exigir } from '../festas/domain';
import { MOTIVO_CANCELADA_REMOVIDO, PREFIXO_CANCELADA } from '../contratos/services/equipe-dados-removidos';
import { revalidarTenant } from '../saas/provar-tenant';
import { abrir, autorizar, evento, hash, MSG_TELA_ANTIGA_PRESTADOR, repeticao, type Contexto } from './service';
import { eventoApp } from '../equipe-app/sessao';
import { FUSO, veValores } from './domain';
import { aceitesInstalados, revogarOfertasDoPrestador } from './aceite-vigencia';
import { dadosJaRemovidos, MSG_JA_REMOVIDO } from './remocao-marcador';
import { ANOS_DO_REGISTRO, escalaNaoTerminou, limparDados, MOTIVO_REMOVIDO, NOME_REMOVIDO, trabalhou } from './remocao-dados-regra';
import { prestadorIdSchema, remocaoSchema } from './schema';

/**
 * Remoção dos dados do profissional a pedido dele (D-EF-8). Só a Gestão, com confirmação na tela; não tem volta.
 * Ordem: sessão → tenant → capacidade → vagas da pessoa (por id) → cadastro → conferências → limpeza e evento no mesmo tx.
 * - Recusa quem ainda está escalado em festa que não terminou e quem ainda usa o aplicativo: isso se resolve antes, nas telas próprias.
 * - Convites e links do aplicativo ainda abertos são encerrados e as reservas, retiradas. Escalas, valores e o aceite (imutável, sem nome) continuam.
 * - O cadastro removido não volta a ser editado nem reativado (comandarPrestador): a mesma pessoa entra com um cadastro novo.
 * - Vale também para o que for gravado depois: titularAberto (service.ts) devolve o nome trocado, a escala passada não vai para um turno
 *   futuro e o histórico de festas (lib/equipe-app/historico.ts) não aceita texto novo.
 */
const MSG_SO_GESTAO = 'Somente a Gestão remove os dados de um profissional.';
const MSG_ESCALADO = 'Esta pessoa ainda está escalada em festa que não terminou. Troque ou retire a pessoa da escala antes de remover os dados.';
const MSG_NO_APLICATIVO = 'Esta pessoa ainda tem acesso ao aplicativo. Encerre o acesso antes de remover os dados.';
const MSG_MUDOU = 'A situação desta pessoa mudou. Confira de novo antes de remover.';

export const existe = async (tx: DbExecutor, tabela: string) =>
  (await tx.query<{ ok: boolean }>('SELECT to_regclass($1) IS NOT NULL AS ok', [`public.${tabela}`])).rows[0]?.ok === true;

/** `ultimoTrabalho`: fim da última festa trabalhada ou com compensação combinada; null = nunca trabalhou. `nomeFicaAte`: null = os 5 anos já passaram, ou nunca trabalhou. */
export type Situacao = { removido: boolean; escalado: boolean; noAplicativo: boolean; ultimoTrabalho: Date | null; nomeFicaAte: string | null };

type EscalaLida = {
  inicio: Date; fim: Date; entrou_em: Date; saiu_em: Date | null; cancelada_em: Date | null; com_valor: boolean;
  tipo: string | null; avisado_em: Date | null; contestado: boolean;
};
/** As escalas da pessoa com o turno de cada uma: o do registro, o de antes da primeira mudança depois da saída ou o da vaga (como no histórico). */
async function escalasDaPessoa(tx: DbExecutor, empresaId: string, prestadorId: string) {
  const comFatos = await existe(tx, 'equipe_escala_fatos');
  const turno = (lado: 'inicio' | 'fim') => `COALESCE(${comFatos ? `CASE WHEN h.tipo<>'RETIRADO' THEN h.turno_${lado} END,` : ''}(t.turno->>'${lado}')::timestamp AT TIME ZONE '${FUSO}',v.${lado})`;
  return (await tx.query<EscalaLida>(`SELECT ${turno('inicio')} AS inicio,${turno('fim')} AS fim,d.inicio_vigencia AS entrou_em,d.fim_vigencia AS saiu_em,
      LEAST(f.invalidada_em,CASE WHEN co.status='CANCELADO' THEN co.cancelado_em END) AS cancelada_em,(d.valor_centavos IS NOT NULL OR d.valor_a_confirmar) AS com_valor,
      ${comFatos ? "NULLIF(h.tipo,'RETIRADO') AS tipo,h.avisado_em,(h.contestado_em IS NOT NULL AND h.respondido_em IS NULL) AS contestado" : 'NULL::text AS tipo,NULL::timestamptz AS avisado_em,false AS contestado'}
    FROM festa_designacoes d JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id JOIN festas f ON f.id=v.festa_id JOIN contratos co ON co.id=f.contrato_id
      ${comFatos ? 'LEFT JOIN equipe_escala_fatos h ON h.designacao_id=d.id' : ''}
      LEFT JOIN LATERAL (SELECT ev.dados->'antes'->'turno' AS turno FROM festa_equipe_eventos ev WHERE d.fim_vigencia IS NOT NULL AND ev.empresa_id=d.empresa_id AND ev.festa_id=v.festa_id
        AND ev.vaga_id=d.vaga_id AND ev.tipo IN ('VAGA_ATUALIZADA','TURNO_REVISADO') AND ev.criado_em>=d.fim_vigencia ORDER BY ev.criado_em,ev.id LIMIT 1) t ON true
    WHERE d.empresa_id=$1::uuid AND d.prestador_id=$2::uuid`, [empresaId, prestadorId])).rows;
}
const instante = (d: Date | null) => d && new Date(d);

export const agoraDoBanco = async (tx: DbExecutor) => new Date((await tx.query<{ t: Date }>('SELECT clock_timestamp() AS t')).rows[0].t);

/**
 * Escalas em que a pessoa ainda está: enquanto o turno dela OU a festa não terminou (quem sai mais cedo ainda está na festa em andamento).
 * Vale também para a pessoa excluir a própria conta (lib/equipe-app/exclusao.ts).
 */
export async function escalasNaoTerminadas(tx: DbExecutor, empresaId: string, prestadorId: string, agora?: Date) {
  const instanteAgora = agora ?? await agoraDoBanco(tx);
  const abertas = (await tx.query<{ funcao: string; inicio: Date; fim: Date; evento: { data?: string } | null }>(`SELECT v.funcao,v.inicio,v.fim,cv.snapshot->'evento' AS evento FROM festa_designacoes d
      JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id AND v.encerrada_em IS NULL
      JOIN festas f ON f.id=v.festa_id AND f.invalidada_em IS NULL
      JOIN contratos co ON co.id=f.contrato_id AND co.status<>'CANCELADO'
      LEFT JOIN contrato_fluxos cf ON cf.contrato_id=co.id LEFT JOIN contrato_versoes cv ON cv.id=cf.versao_vigente_id
    WHERE d.empresa_id=$1::uuid AND d.prestador_id=$2::uuid AND d.fim_vigencia IS NULL`, [empresaId, prestadorId])).rows;
  return abertas.filter(e => escalaNaoTerminou(new Date(e.fim), e.evento, instanteAgora)).map(e => ({ funcao: e.funcao, inicio: new Date(e.inicio), fim: new Date(e.fim) }));
}

export async function situacao(tx: DbExecutor, empresaId: string, prestadorId: string): Promise<Situacao> {
  const v = [empresaId, prestadorId], agora = await agoraDoBanco(tx);
  const escalado = (await escalasNaoTerminadas(tx, empresaId, prestadorId, agora)).length > 0;
  const fins = (await escalasDaPessoa(tx, empresaId, prestadorId)).map(e => ({
    inicio: new Date(e.inicio), fim: new Date(e.fim), entrouEm: new Date(e.entrou_em), saiuEm: instante(e.saiu_em), canceladaEm: instante(e.cancelada_em),
    comValor: e.com_valor, tipo: e.tipo, avisadoEm: instante(e.avisado_em), contestado: e.contestado,
  })).filter(e => trabalhou(e, agora)).map(e => e.fim);
  // Compensação combinada por dispensa também é pagamento a comprovar. O prazo é do turno aceito (termos imutáveis), não do atual.
  if (await aceitesInstalados(tx)) fins.push(...(await tx.query<{ fim: string }>(`SELECT termos->>'fim' AS fim FROM festa_vaga_aceites
    WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND compensacao_centavos>0`, v)).rows.map(a => new Date(a.fim)));
  const ultimo = fins.length ? new Date(Math.max(...fins.map(Number))) : null;
  const nomeFicaAte = ultimo && (await tx.query<{ ate: string | null }>(`SELECT CASE WHEN x.ate>$3::timestamptz AT TIME ZONE '${FUSO}' THEN to_char(x.ate,'YYYY-MM-DD') END AS ate
    FROM (SELECT $1::timestamptz AT TIME ZONE '${FUSO}' + make_interval(years => $2::int) AS ate) x`, [ultimo, ANOS_DO_REGISTRO, agora])).rows[0].ate;
  // Só o vínculo é acesso vivo. Link ainda não usado é encerrado junto com a remoção.
  const noAplicativo = await existe(tx, 'equipe_pessoa_vinculos') && (await tx.query<{ ok: boolean }>(
    'SELECT EXISTS(SELECT 1 FROM equipe_pessoa_vinculos WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL) AS ok', v)).rows[0].ok;
  return { removido: await dadosJaRemovidos(tx, empresaId, prestadorId), escalado, noAplicativo, ultimoTrabalho: ultimo, nomeFicaAte };
}

/** O que vai acontecer, para a tela mostrar antes de confirmar. */
export async function consultarRemocao(prestadorId: string, ctx: Contexto) {
  const id = prestadorIdSchema.parse(prestadorId);
  return withTransaction(async tx => {
    const { tenant } = await abrir(tx, ctx, false);
    await autorizar(tx, tenant, 'FESTA_OPERAR');
    exigir(veValores(tenant.papelAtual), MSG_SO_GESTAO, 403);
    const p = (await tx.query<{ revisao: number }>('SELECT revisao FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid', [id, tenant.empresaComprovada])).rows[0];
    exigir(p, 'Profissional não encontrado.', 404);
    const s = await situacao(tx, tenant.empresaComprovada, id);
    await revalidarTenant(tx, tenant);
    return { revisao: p.revisao, nomeFicaAte: s.nomeFicaAte, impede: s.removido ? MSG_JA_REMOVIDO : s.escalado ? MSG_ESCALADO : s.noAplicativo ? MSG_NO_APLICATIVO : null };
  });
}

type EventoLido = { id: string; oferta_id: string | null; tipo: string; vaga_id: string | null; prestador_id: string | null; dados: Record<string, unknown> };

/**
 * O cancelamento da contratação copia o motivo da Gestão para a equipe toda, num evento da festa que não traz o id de ninguém. As cópias
 * são reconhecidas pelo que as gravou, não só pelo texto: escala e vaga encerradas à mão têm evento próprio da vaga, e a revogação à mão
 * tem `resultado` no evento do convite. `c` é o evento do cancelamento.
 */
const COPIA_NA_ESCALA = `d.motivo_fim=c.dados->>'motivo' AND NOT EXISTS(SELECT 1 FROM festa_equipe_eventos m WHERE m.empresa_id=d.empresa_id AND m.vaga_id=d.vaga_id
    AND m.tipo IN ('TITULAR_TROCADO','TITULAR_REMOVIDO','VAGA_ENCERRADA') AND m.dados->>'motivo'=d.motivo_fim AND m.criado_em>=d.fim_vigencia
    AND d.prestador_id::text IN (m.dados->'de'->>'prestadorId',m.dados->'titular'->>'prestadorId'))`;
const COPIA_NO_CONVITE = "o.tipo='OFERTA_REVOGADA' AND o.dados->'resultado' IS NULL AND o.dados->>'motivo'=c.dados->>'motivo'";
const sqlCancelamentosDela = (comConvites: boolean) => `SELECT c.id,c.festa_id FROM festa_equipe_eventos c
    WHERE c.empresa_id=$1::uuid AND c.tipo='EQUIPE_ENCERRADA_CANCELAMENTO' AND c.dados->>'motivo' LIKE '${PREFIXO_CANCELADA}%' AND (
      EXISTS(SELECT 1 FROM festa_designacoes d JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id WHERE d.empresa_id=c.empresa_id AND v.festa_id=c.festa_id AND d.prestador_id=$2::uuid AND ${COPIA_NA_ESCALA})
      ${comConvites ? `OR EXISTS(SELECT 1 FROM festa_equipe_convite_eventos o WHERE o.empresa_id=c.empresa_id AND o.festa_id=c.festa_id AND o.prestador_id=$2::uuid AND ${COPIA_NO_CONVITE})` : ''})`;
async function limparCancelamentos(tx: DbExecutor, empresaId: string, id: string, comConvites: boolean) {
  const eventos = (await tx.query<{ id: string }>(sqlCancelamentosDela(comConvites), [empresaId, id])).rows;
  for (const { id: evento } of eventos) {
    const v = [empresaId, evento, MOTIVO_CANCELADA_REMOVIDO], doEvento = 'c.empresa_id=$1::uuid AND c.id=$2::uuid';
    await tx.query(`UPDATE festa_designacoes d SET motivo_fim=$3 FROM festa_equipe_eventos c,festa_vagas v WHERE ${doEvento} AND v.empresa_id=c.empresa_id AND v.festa_id=c.festa_id
      AND d.empresa_id=v.empresa_id AND d.vaga_id=v.id AND ${COPIA_NA_ESCALA}`, v);
    await tx.query(`UPDATE festa_vagas v SET encerrada_motivo=$3 FROM festa_equipe_eventos c WHERE ${doEvento} AND v.empresa_id=c.empresa_id AND v.festa_id=c.festa_id AND v.encerrada_motivo=c.dados->>'motivo'
      AND NOT EXISTS(SELECT 1 FROM festa_equipe_eventos m WHERE m.empresa_id=v.empresa_id AND m.vaga_id=v.id AND m.tipo='VAGA_ENCERRADA')`, v);
    if (comConvites) {
      await tx.query(`UPDATE festa_vaga_ofertas x SET motivo_fim=$3 FROM festa_equipe_eventos c,festa_equipe_convite_eventos o WHERE ${doEvento} AND o.empresa_id=c.empresa_id AND o.festa_id=c.festa_id
        AND x.empresa_id=o.empresa_id AND x.id=o.oferta_id AND x.motivo_fim=c.dados->>'motivo' AND ${COPIA_NO_CONVITE}`, v);
      await tx.query(`UPDATE festa_equipe_convite_eventos o SET dados=o.dados||jsonb_build_object('motivo',$3::text) FROM festa_equipe_eventos c WHERE ${doEvento} AND o.empresa_id=c.empresa_id
        AND o.festa_id=c.festa_id AND ${COPIA_NO_CONVITE}`, v);
    }
    // Por último: as cópias são achadas pelo texto deste evento.
    await tx.query("UPDATE festa_equipe_eventos SET dados=dados||jsonb_build_object('motivo',$3::text) WHERE empresa_id=$1::uuid AND id=$2::uuid", v);
  }
}

/** Tira nome e motivos escritos à mão dos históricos. Evento em que ela é "quem saiu" pode ser de outra pessoa: a busca olha o id nos dados. */
async function limparHistoricos(tx: DbExecutor, empresaId: string, id: string, comConvites: boolean) {
  for (const tabela of ['festa_equipe_eventos', ...(comConvites ? ['festa_equipe_convite_eventos'] : [])]) {
    const linhas = (await tx.query<EventoLido>(`SELECT id,${tabela === 'festa_equipe_convite_eventos' ? 'oferta_id' : 'NULL::uuid AS oferta_id'},tipo,vaga_id,prestador_id,dados FROM ${tabela}
      WHERE empresa_id=$1::uuid AND (prestador_id=$2::uuid OR position($2::text IN dados::text)>0) ORDER BY criado_em,id`, [empresaId, id])).rows;
    for (const e of linhas) {
      const r = limparDados(e.tipo, e.dados, id, e.prestador_id === id);
      if (r.mudou) await tx.query(`UPDATE ${tabela} SET dados=$3::jsonb WHERE id=$1::uuid AND empresa_id=$2::uuid`, [e.id, empresaId, JSON.stringify(r.dados)]);
      if (r.revogadoAMao && e.oferta_id) await tx.query("UPDATE festa_vaga_ofertas SET motivo_fim=$3 WHERE empresa_id=$1::uuid AND id=$2::uuid AND estado='REVOGADA'", [empresaId, e.oferta_id, MOTIVO_REMOVIDO]);
      if (r.motivoAntes === null || !e.vaga_id) continue;
      const mesmo = [empresaId, e.vaga_id, r.motivoAntes, MOTIVO_REMOVIDO];
      // A justificativa é copiada na escala que ESTE evento encerrou, de quem saiu (na troca, pode ser a outra pessoa). Outra saída na
      // mesma vaga com texto igual não muda.
      if (r.quemSaiu) await tx.query(`UPDATE festa_designacoes SET motivo_fim=$4 WHERE id=(SELECT d.id FROM festa_designacoes d JOIN festa_equipe_eventos ev ON ev.id=$5::uuid
        WHERE d.empresa_id=$1::uuid AND d.vaga_id=$2::uuid AND d.motivo_fim=$3 AND d.prestador_id=$6::uuid AND d.fim_vigencia<=ev.criado_em ORDER BY d.fim_vigencia DESC LIMIT 1)`, [...mesmo, e.id, r.quemSaiu]);
      if (e.tipo === 'VAGA_ENCERRADA') await tx.query('UPDATE festa_vagas SET encerrada_motivo=$4 WHERE empresa_id=$1::uuid AND id=$2::uuid AND encerrada_motivo=$3', mesmo);
    }
  }
  await limparCancelamentos(tx, empresaId, id, comConvites);
  // O valor padrão também fica nos eventos do cadastro (padraoAntes, padraoNovo). Os valores combinados são de outros tipos de evento.
  await tx.query("UPDATE festa_equipe_eventos SET valores=NULL WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND tipo IN ('PRESTADOR_CRIADO','PRESTADOR_ATUALIZADO') AND valores IS NOT NULL", [empresaId, id]);
  if (await existe(tx, 'equipe_escala_fatos')) {
    await tx.query(`UPDATE equipe_escala_fatos SET observacao=NULL,contestacao=CASE WHEN contestacao IS NULL THEN NULL ELSE $3 END,resposta=CASE WHEN resposta IS NULL THEN NULL ELSE $3 END
      WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid`, [empresaId, id, MOTIVO_REMOVIDO]);
    await tx.query(`UPDATE equipe_escala_fato_eventos e SET texto=NULL FROM equipe_escala_fatos f
      WHERE f.designacao_id=e.designacao_id AND f.empresa_id=e.empresa_id AND f.empresa_id=$1::uuid AND f.prestador_id=$2::uuid AND e.texto IS NOT NULL`, [empresaId, id]);
  }
  if (await existe(tx, 'equipe_cadastro_pedidos')) await tx.query('UPDATE equipe_cadastro_pedidos SET nascimento=NULL WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND nascimento IS NOT NULL', [empresaId, id]);
}

/** Retira a pessoa das listas de reserva. As vagas já estão travadas; reserva criada no meio do caminho recusa a remoção. */
async function retirarReservas(tx: DbExecutor, e: { empresaId: string; prestadorId: string; usuarioId: string; vagas: string[] }) {
  const linhas = (await tx.query<{ id: string; festa_id: string; vaga_id: string; em: string }>(`UPDATE festa_vaga_reservas SET removida_em=clock_timestamp(),removida_por=$3::uuid
    WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND removida_em IS NULL RETURNING id,festa_id,vaga_id,removida_em::text AS em`, [e.empresaId, e.prestadorId, e.usuarioId])).rows;
  exigir(linhas.every(r => e.vagas.includes(r.vaga_id)), MSG_MUDOU);
  for (const r of linhas) await tx.query(`INSERT INTO festa_equipe_convite_eventos(empresa_id,festa_id,vaga_id,reserva_id,prestador_id,tipo,origem,usuario_id,dados,criado_em)
    VALUES($1,$2,$3,$4,$5,'RESERVA_REMOVIDA','PAINEL',$6,$7::jsonb,$8::timestamptz)`,
  [e.empresaId, r.festa_id, r.vaga_id, r.id, e.prestadorId, e.usuarioId, JSON.stringify({ nome: NOME_REMOVIDO }), r.em]);
  return linhas.length;
}

/** Link do aplicativo ainda não usado: deixa de valer com a remoção. O cadastro já está travado, na ordem de quem emite e de quem ativa. */
async function encerrarLinks(tx: DbExecutor, e: { empresaId: string; prestadorId: string; usuarioId: string | null }) {
  if (!(await existe(tx, 'equipe_app_links'))) return;
  const motivo = e.usuarioId === null ? 'PROFISSIONAL_INATIVADO' : 'ENCERRADO_PELO_BUFFET';
  const linhas = (await tx.query<{ id: string }>(`UPDATE equipe_app_links SET encerrado_em=clock_timestamp(),encerrado_por=$3::uuid,motivo_fim=$4
    WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL RETURNING id`, [e.empresaId, e.prestadorId, e.usuarioId, motivo])).rows;
  for (const l of linhas) await eventoApp(tx, { origem: e.usuarioId === null ? 'SISTEMA' : 'PAINEL', ...e, linkId: l.id, tipo: 'LINK_ENCERRADO', dados: { motivo } });
}

/** Todas as vagas em que a pessoa aparece, por id. */
export async function vagasDaPessoa(tx: DbExecutor, empresaId: string, id: string, comConvites: boolean, travar = false) {
  return (await tx.query<{ id: string }>(`SELECT id FROM festa_vagas WHERE empresa_id=$1::uuid AND id IN (
      SELECT vaga_id FROM festa_designacoes WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid
      UNION SELECT x.id FROM festa_vagas x JOIN (${sqlCancelamentosDela(comConvites)}) c ON c.festa_id=x.festa_id WHERE x.empresa_id=$1::uuid
      ${comConvites ? `UNION SELECT vaga_id FROM festa_vaga_reservas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND removida_em IS NULL
      UNION SELECT vaga_id FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND estado IN ('ABERTA','ESPERA')` : ''}
    ) ORDER BY id${travar ? ' FOR UPDATE' : ''}`, [empresaId, id])).rows.map(r => r.id);
}
/** Travadas antes do cadastro: a mesma ordem de quem escala, convida e aceita. */
export const travarVagasDaPessoa = (tx: DbExecutor, empresaId: string, id: string, comConvites: boolean) => vagasDaPessoa(tx, empresaId, id, comConvites, true);

/**
 * A limpeza em si, igual a pedido e por prazo: links, históricos e cadastro. Com `usuarioId` null é a limpeza por prazo. Chamar com as
 * vagas e o cadastro travados e a situação conferida; o chamador grava o evento, que é o marcador da remoção.
 */
export async function limparPessoa(tx: DbExecutor, e: { empresaId: string; prestadorId: string; usuarioId: string | null; comConvites: boolean; nomeFica: boolean }) {
  await encerrarLinks(tx, { empresaId: e.empresaId, prestadorId: e.prestadorId, usuarioId: e.usuarioId });
  await limparHistoricos(tx, e.empresaId, e.prestadorId, e.comConvites);
  return (await tx.query<{ revisao: number }>(`UPDATE prestadores SET nome=CASE WHEN $3 THEN nome ELSE $4 END,telefone=NULL,funcoes='{}'::text[],valor_padrao_centavos=NULL,
    ativo=false,revisao=revisao+1,atualizado_em=clock_timestamp() WHERE id=$1::uuid AND empresa_id=$2::uuid RETURNING revisao`, [e.prestadorId, e.empresaId, e.nomeFica, NOME_REMOVIDO])).rows[0].revisao;
}

export async function removerDados(prestadorId: string, raw: unknown, ctx: Contexto) {
  const id = prestadorIdSchema.parse(prestadorId), i = remocaoSchema.parse(raw);
  return withTransaction(async tx => {
    const { s, tenant } = await abrir(tx, ctx, true);
    await autorizar(tx, tenant, 'FESTA_OPERAR');
    exigir(veValores(tenant.papelAtual), MSG_SO_GESTAO, 403);
    const empresaId = tenant.empresaComprovada, usuarioId = s.usuario_id;
    const payloadHash = hash({ acao: 'remover_dados', prestadorId: id, ...i });
    const replay = await repeticao(tx, empresaId, i.chave, payloadHash, s, null);
    if (replay) { await revalidarTenant(tx, tenant); return replay; }
    const comConvites = await aceitesInstalados(tx);
    const vagas = await travarVagasDaPessoa(tx, empresaId, id, comConvites);
    const convitesRevogados = await revogarOfertasDoPrestador(tx, { empresaId, prestadorId: id, usuarioId });
    const p = (await tx.query<{ revisao: number }>('SELECT revisao FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR UPDATE', [id, empresaId])).rows[0];
    exigir(p, 'Profissional não encontrado.', 404);
    const st = await situacao(tx, empresaId, id);
    exigir(!st.removido, MSG_JA_REMOVIDO);
    exigir(p.revisao === i.revisao, MSG_TELA_ANTIGA_PRESTADOR);
    exigir(!st.escalado, MSG_ESCALADO);
    exigir(!st.noAplicativo, MSG_NO_APLICATIVO);
    exigir(st.nomeFicaAte === i.nomeFicaAte, MSG_MUDOU);
    const reservasRetiradas = comConvites ? await retirarReservas(tx, { empresaId, prestadorId: id, usuarioId, vagas }) : 0;
    const revisao = await limparPessoa(tx, { empresaId, prestadorId: id, usuarioId, comConvites, nomeFica: st.nomeFicaAte !== null });
    const resultado = { prestadorId: id, revisao, nomeFicaAte: st.nomeFicaAte };
    await evento(tx, { empresaId, festaId: null, prestadorId: id, tipo: 'PRESTADOR_ATUALIZADO', usuarioId, chave: i.chave, payloadHash,
      dados: { remocao: { nomeFicaAte: st.nomeFicaAte }, convitesRevogados, reservasRetiradas, resultado } });
    await revalidarTenant(tx, tenant);
    return resultado;
  });
}
