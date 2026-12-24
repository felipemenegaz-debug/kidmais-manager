import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { exigir } from '../festas/domain';
import { revalidarTenant } from '../saas/provar-tenant';
import { abrir, autorizar, evento, hash, MSG_TELA_ANTIGA_PRESTADOR, repeticao, type Contexto } from './service';
import { FUSO, veValores } from './domain';
import { aceitesInstalados, revogarOfertasDoPrestador } from './aceite-vigencia';
import { dadosJaRemovidos, MSG_JA_REMOVIDO } from './remocao-marcador';
import { ANOS_DO_REGISTRO, limparDados, MOTIVO_REMOVIDO, NOME_REMOVIDO } from './remocao-dados-regra';
import { prestadorIdSchema, remocaoSchema } from './schema';

/**
 * Remoção dos dados do profissional a pedido dele (D-EF-8). Só a Gestão, com confirmação na tela; não tem volta.
 * Ordem: sessão → tenant → capacidade → vagas da pessoa (por id) → cadastro → conferências → limpeza e evento no mesmo tx.
 * - Recusa quem ainda está escalado em festa que não terminou e quem ainda usa o aplicativo: isso se resolve antes, nas telas próprias.
 * - Convites abertos são revogados e as reservas, retiradas. Escalas, valores e o aceite (imutável, sem nome) continuam.
 * - O cadastro removido não volta a ser editado nem reativado (comandarPrestador): a mesma pessoa entra com um cadastro novo.
 */
const MSG_SO_GESTAO = 'Somente a Gestão remove os dados de um profissional.';
const MSG_ESCALADO = 'Esta pessoa ainda está escalada em festa que não terminou. Troque ou retire a pessoa da escala antes de remover os dados.';
const MSG_NO_APLICATIVO = 'Esta pessoa ainda tem acesso ao aplicativo. Encerre o acesso antes de remover os dados.';
const MSG_MUDOU = 'A situação desta pessoa mudou. Confira de novo antes de remover.';

const existe = async (tx: DbExecutor, tabela: string) =>
  (await tx.query<{ ok: boolean }>('SELECT to_regclass($1) IS NOT NULL AS ok', [`public.${tabela}`])).rows[0]?.ok === true;

type Situacao = { removido: boolean; escalado: boolean; noAplicativo: boolean; nomeFicaAte: string | null };

async function situacao(tx: DbExecutor, empresaId: string, prestadorId: string): Promise<Situacao> {
  const v = [empresaId, prestadorId];
  const escalado = (await tx.query<{ ok: boolean }>(`SELECT EXISTS(SELECT 1 FROM festa_designacoes d
      JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id AND v.encerrada_em IS NULL
      JOIN festas f ON f.id=v.festa_id AND f.invalidada_em IS NULL
      JOIN contratos co ON co.id=f.contrato_id AND co.status<>'CANCELADO'
    WHERE d.empresa_id=$1::uuid AND d.prestador_id=$2::uuid AND d.fim_vigencia IS NULL AND v.fim>clock_timestamp()) AS ok`, v)).rows[0].ok;
  // Trabalhou: seguia na escala quando o turno começou. Compensação combinada por dispensa também é pagamento a comprovar.
  const comAceite = await aceitesInstalados(tx);
  const ultima = (await tx.query<{ ate: string | null }>(`SELECT to_char(max(x.fim) AT TIME ZONE '${FUSO}' + make_interval(years => $3::int),'YYYY-MM-DD') AS ate FROM (
      SELECT v.fim FROM festa_designacoes d JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id
        WHERE d.empresa_id=$1::uuid AND d.prestador_id=$2::uuid AND v.inicio<=clock_timestamp() AND (d.fim_vigencia IS NULL OR d.fim_vigencia>v.inicio)
      ${comAceite ? `UNION ALL SELECT v.fim FROM festa_vaga_aceites a JOIN festa_vagas v ON v.empresa_id=a.empresa_id AND v.id=a.vaga_id
        WHERE a.empresa_id=$1::uuid AND a.prestador_id=$2::uuid AND a.compensacao_centavos>0` : ''}
    ) x WHERE x.fim + make_interval(years => $3::int) > clock_timestamp()`, [...v, ANOS_DO_REGISTRO])).rows[0].ate;
  const noAplicativo = await existe(tx, 'equipe_pessoa_vinculos') && (await tx.query<{ ok: boolean }>(`SELECT
      EXISTS(SELECT 1 FROM equipe_pessoa_vinculos WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL)
      OR EXISTS(SELECT 1 FROM equipe_app_links WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL) AS ok`, v)).rows[0].ok;
  return { removido: await dadosJaRemovidos(tx, empresaId, prestadorId), escalado, noAplicativo, nomeFicaAte: ultima };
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

type EventoLido = { id: string; tipo: string; vaga_id: string | null; prestador_id: string | null; dados: Record<string, unknown> };

/** Tira nome e motivos escritos à mão dos históricos. Evento em que ela é "quem saiu" pode ser de outra pessoa: a busca olha o id nos dados. */
async function limparHistoricos(tx: DbExecutor, empresaId: string, id: string, comConvites: boolean) {
  for (const tabela of ['festa_equipe_eventos', ...(comConvites ? ['festa_equipe_convite_eventos'] : [])]) {
    const linhas = (await tx.query<EventoLido>(`SELECT id,tipo,vaga_id,prestador_id,dados FROM ${tabela}
      WHERE empresa_id=$1::uuid AND (prestador_id=$2::uuid OR position($2::text IN dados::text)>0) ORDER BY criado_em,id`, [empresaId, id])).rows;
    for (const e of linhas) {
      const r = limparDados(e.tipo, e.dados, id, e.prestador_id === id);
      if (r.mudou) await tx.query(`UPDATE ${tabela} SET dados=$3::jsonb WHERE id=$1::uuid AND empresa_id=$2::uuid`, [e.id, empresaId, JSON.stringify(r.dados)]);
      if (r.motivoAntes === null || !e.vaga_id) continue;
      const mesmo = [empresaId, e.vaga_id, r.motivoAntes, MOTIVO_REMOVIDO];
      await tx.query('UPDATE festa_designacoes SET motivo_fim=$4 WHERE empresa_id=$1::uuid AND vaga_id=$2::uuid AND motivo_fim=$3 AND prestador_id=$5::uuid', [...mesmo, id]);
      if (e.tipo === 'VAGA_ENCERRADA') await tx.query('UPDATE festa_vagas SET encerrada_motivo=$4 WHERE empresa_id=$1::uuid AND id=$2::uuid AND encerrada_motivo=$3', mesmo);
    }
  }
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
    // Todas as vagas em que a pessoa aparece, por id, antes do cadastro: a mesma ordem de quem escala, convida e aceita.
    const vagas = (await tx.query<{ id: string }>(`SELECT id FROM festa_vagas WHERE empresa_id=$1::uuid AND id IN (
        SELECT vaga_id FROM festa_designacoes WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid
        ${comConvites ? `UNION SELECT vaga_id FROM festa_vaga_reservas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND removida_em IS NULL
        UNION SELECT vaga_id FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND estado IN ('ABERTA','ESPERA')` : ''}
      ) ORDER BY id FOR UPDATE`, [empresaId, id])).rows.map(r => r.id);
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
    await limparHistoricos(tx, empresaId, id, comConvites);
    const novo = (await tx.query<{ revisao: number }>(`UPDATE prestadores SET nome=CASE WHEN $3 THEN nome ELSE $4 END,telefone=NULL,funcoes='{}'::text[],valor_padrao_centavos=NULL,
      ativo=false,revisao=revisao+1,atualizado_em=clock_timestamp() WHERE id=$1::uuid AND empresa_id=$2::uuid RETURNING revisao`, [id, empresaId, st.nomeFicaAte !== null, NOME_REMOVIDO])).rows[0];
    const resultado = { prestadorId: id, revisao: novo.revisao, nomeFicaAte: st.nomeFicaAte };
    await evento(tx, { empresaId, festaId: null, prestadorId: id, tipo: 'PRESTADOR_ATUALIZADO', usuarioId, chave: i.chave, payloadHash,
      dados: { remocao: { nomeFicaAte: st.nomeFicaAte }, convitesRevogados, reservasRetiradas, resultado } });
    await revalidarTenant(tx, tenant);
    return resultado;
  });
}
