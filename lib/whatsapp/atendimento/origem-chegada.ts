import type { DbExecutor } from '../../db/contracts.ts';
import { registrar } from '../../log/registro.ts';
import { recursoIncluido } from '../../assinatura/recursos-plano.ts';
import { lerEstadoComercial } from '../../assinatura/estado.ts';
import { registrarSeAusente } from '../../marketing/atribuicao.ts';
import { lerCampanha } from '../../marketing/campanhas.ts';
import { ORIGEM_ANUNCIO_META } from '../../marketing/origem-anuncio.ts';
import { cliqueDoGoogle, consumirProtocolo } from '../../marketing/protocolo-whatsapp.ts';
import type { IdentificadoresClique } from '../../marketing/identificadores-clique.ts';

/**
 * Origem comprovada de uma mensagem recebida no WhatsApp (162).
 *
 * Duas provas, só estas: o `referral` assinado pela Meta (anúncio Click to WhatsApp) e o protocolo do clique no nosso
 * site. Telefone, nome, texto livre, título do anúncio ou um clique sem mensagem nunca atribuem.
 *
 * - Gravar a origem não pode impedir a recepção: roda num SAVEPOINT próprio. Falha = mensagem gravada sem origem.
 * - Uma origem por mensagem (UNIQUE): reentrega não duplica. Some com a mensagem ou a conversa (exclusão e retenção).
 * - A atribuição do cartão é feita na captura do funil, só quando o cartão ainda não tem origem (registrarSeAusente):
 *   nunca troca a escolha da equipe nem o histórico. O ID do anúncio NÃO é campanha: fica na chegada, à parte.
 */
/** Só o que a Meta assinou e o webhook validou. Título, texto e links do anúncio são descartados na entrada. */
export type ReferralAnuncio = { anuncioId: string; ctwaClid: string | null };
/** A chegada vale para o pedido feito em até 7 dias (a janela de clique da Meta). */
export const JANELA_ATRIBUICAO_DIAS = 7;

export async function temOrigens(tx: DbExecutor) {
  return !!(await tx.query<{ ok: boolean }>("SELECT to_regclass('public.whatsapp_atendimento_origens') IS NOT NULL AS ok")).rows[0]?.ok;
}

/** Plano com Marketing e situação comercial que não bloqueia: sem isso nada é guardado nem atribuído. */
export async function marketingDisponivel(tx: DbExecutor, empresa: string) {
  return await recursoIncluido(tx, empresa, 'MARKETING') && (await lerEstadoComercial(tx, empresa)).acesso.nivel !== 'BLOQUEADO';
}

/** Falha recuperável desfaz só `fn` e deixa no log só o SQLSTATE (nunca IDs, contato ou texto); conexão, transação e serialização (08/25/2D/3B/40) seguem para o dono da transação. */
export async function emSavepoint(tx: DbExecutor, fn: () => Promise<void>): Promise<boolean> {
  await tx.query('SAVEPOINT origem_chegada');
  try { await fn(); } catch (erro) {
    await tx.query('ROLLBACK TO SAVEPOINT origem_chegada');
    await tx.query('RELEASE SAVEPOINT origem_chegada');
    const code = (erro as { code?: unknown } | null)?.code;
    if (typeof code === 'string' && /^(08|25|2D|3B|40)/.test(code)) throw erro;
    registrar('[Atendimento WhatsApp]', 'origem da mensagem não aplicada', { erro }, 'aviso');
    return false;
  }
  await tx.query('RELEASE SAVEPOINT origem_chegada');
  return true;
}

export type SinaisDaEntrada = { referral?: ReferralAnuncio; token: string | null; numeroDestino?: string | null };

/** Chamado logo depois do INSERT da mensagem, na mesma transação. Sem sinal, não consulta nada. */
export async function registrarOrigemDaEntrada(tx: DbExecutor, alvo: { empresa: string; ambiente: string; externaId: string; em: string }, sinais: SinaisDaEntrada) {
  if (!sinais.referral && !sinais.token) return;
  await emSavepoint(tx, async () => {
    if (!await temOrigens(tx) || !await marketingDisponivel(tx, alvo.empresa)) return;
    const gravar = (tipo: string, v: { anuncio?: string; ctwa?: string | null; unidade?: string | null; campanha?: string | null; ids?: IdentificadoresClique }) => tx.query(
      `INSERT INTO whatsapp_atendimento_origens(empresa_id,ambiente,conversa_id,mensagem_id,tipo,anuncio_id,ctwa_clid,estabelecimento_id,campanha_id,identificadores,recebida_em)
       SELECT m.empresa_id,m.ambiente,m.conversa_id,m.id,$4,$5,$6,$7::uuid,$8::uuid,$9::jsonb,m.criada_em FROM whatsapp_atendimento_mensagens m
        WHERE m.empresa_id=$1::uuid AND m.ambiente=$2 AND m.externa_id=$3 AND m.direcao='ENTRADA' ON CONFLICT (mensagem_id) DO NOTHING`,
      [alvo.empresa, alvo.ambiente, alvo.externaId, tipo, v.anuncio ?? null, v.ctwa ?? null, v.unidade ?? null, v.campanha ?? null, JSON.stringify(v.ids ?? {})]);
    // O anúncio assinado pela Meta vence o protocolo (que pode ter sido copiado no texto).
    if (sinais.referral) { await gravar('ANUNCIO_META', { anuncio: sinais.referral.anuncioId, ctwa: sinais.referral.ctwaClid }); return; }
    const p = await consumirProtocolo(tx, { empresaId: alvo.empresa, ambiente: alvo.ambiente, numero: sinais.numeroDestino ?? null, token: sinais.token!, em: alvo.em });
    if (p) await gravar('SITE', { unidade: p.estabelecimentoId, campanha: p.campanhaId, ids: p.identificadores });
  });
}

type LinhaOrigem = { id: string; tipo: 'ANUNCIO_META' | 'SITE'; campanha_id: string | null; identificadores: IdentificadoresClique; antes_do_cartao: boolean };

/**
 * Atribui o cartão à chegada mais recente da conversa, anterior ao pedido que o abriu. As chegadas usadas (ou já
 * superadas) ficam ligadas ao cartão e não servem a outro. `pedidoNovo`: cartão criado ou reativado por este pedido. Num
 * cartão que já estava aberto a chegada só é ligada, nunca vira a origem: a hora de criação dele é a do worker, posterior à
 * do pedido, e não prova que a chegada veio antes.
 * A Meta manda a hora em segundos: chegada de OUTRA mensagem no mesmo segundo do pedido não tem ordem provada e não conta.
 * Devolve SEM_CHEGADA só quando nenhuma chegada comprovada serve a este pedido; COM_CHEGADA mesmo que ela não tenha virado
 * origem (campanha arquivada, por exemplo); FALHOU se a atribuição falhou (o cartão segue sem ela).
 * `pedido`: ids das mensagens que pediram a festa. O limite é a hora da mensagem, nunca a da marca pendente, que avança
 * quando a captura é adiada: `primeiro` limita o que pode ser a origem; `ultimo`, o que fica ligado a este cartão. Sem a
 * mensagem comprovada na própria conversa, nada é atribuído nem ligado.
 */
export type ResultadoChegada = 'SEM_CHEGADA' | 'COM_CHEGADA' | 'FALHOU';
export async function atribuirChegada(tx: DbExecutor, conversa: { id: string; empresa: string; ambiente: string }, pedido: { primeiro: unknown; ultimo: unknown }, contatoId: string, pedidoNovo: boolean): Promise<ResultadoChegada> {
  if (typeof pedido.primeiro !== 'string' || typeof pedido.ultimo !== 'string') return 'SEM_CHEGADA';
  if (!await temOrigens(tx)) return 'SEM_CHEGADA';
  let comChegada = false;
  const feito = await emSavepoint(tx, async () => {
    const origens = (await tx.query<LinhaOrigem>(`SELECT o.id::text,o.tipo,o.campanha_id::text,o.identificadores,
        ($5::boolean AND (o.mensagem_id = p.id OR o.recebida_em < p.criada_em)) AS antes_do_cartao
      FROM whatsapp_atendimento_origens o
      JOIN whatsapp_atendimento_mensagens p ON p.id::text=$4 AND p.conversa_id=o.conversa_id AND p.empresa_id=o.empresa_id AND p.ambiente=o.ambiente AND p.direcao='ENTRADA'
      JOIN whatsapp_atendimento_mensagens u ON u.id::text=$7 AND u.conversa_id=o.conversa_id AND u.empresa_id=o.empresa_id AND u.ambiente=o.ambiente AND u.direcao='ENTRADA'
      WHERE o.conversa_id=$1 AND o.empresa_id=$2 AND o.ambiente=$3 AND o.contato_id IS NULL
        AND (o.mensagem_id IN (p.id,u.id) OR o.recebida_em < GREATEST(p.criada_em,u.criada_em)) AND o.recebida_em > p.criada_em - make_interval(days => $6)
      ORDER BY o.recebida_em DESC,o.id DESC`, [conversa.id, conversa.empresa, conversa.ambiente, pedido.primeiro, pedidoNovo, JANELA_ATRIBUICAO_DIAS, pedido.ultimo])).rows;
    if (!origens.length) {
      // Ao repetir o pedido, a prova já ligada ao cartão ainda prevalece sobre a referência escrita.
      if (!pedidoNovo) {
        comChegada = (await tx.query(`SELECT 1 FROM whatsapp_atendimento_origens
          WHERE empresa_id=$1 AND ambiente=$2 AND contato_id=$3 AND conversa_id=$4 LIMIT 1`,
        [conversa.empresa, conversa.ambiente, contatoId, conversa.id])).rows.length > 0;
      }
      return;
    }
    if (!await marketingDisponivel(tx, conversa.empresa)) return;
    const base = { alvoTipo: 'CONTATO' as const, alvoId: contatoId, contatoId, canalAtendimento: 'WHATSAPP' as const, metodo: 'CAPTURADO' as const };
    const o = origens.find((x) => x.antes_do_cartao);
    // Em cartão aberto a chegada só fica ligada, mas também impede a referência escrita.
    comChegada = !!o || !pedidoNovo;
    if (o?.tipo === 'ANUNCIO_META') await registrarSeAusente(tx, conversa.empresa, { ...base, origemCodigo: ORIGEM_ANUNCIO_META });
    else if (o) {
      const campanha = o.campanha_id ? await lerCampanha(tx, conversa.empresa, o.campanha_id) : null;
      if (campanha && campanha.status !== 'ARQUIVADA') await registrarSeAusente(tx, conversa.empresa, { ...base, origemCodigo: campanha.origemCodigo, campanhaId: campanha.id });
      else if (cliqueDoGoogle(o.identificadores)) await registrarSeAusente(tx, conversa.empresa, { ...base, origemCodigo: 'GOOGLE' });
    }
    await tx.query('UPDATE whatsapp_atendimento_origens SET contato_id=$2::uuid WHERE id=ANY($1::uuid[]) AND contato_id IS NULL', [origens.map((x) => x.id), contatoId]);
  });
  return !feito ? 'FALHOU' : comChegada ? 'COM_CHEGADA' : 'SEM_CHEGADA';
}

/** O que a tela mostra. ctwa_clid, gclid e demais identificadores de clique nunca saem daqui. */
export type ChegadaDoContato = { tipo: 'ANUNCIO_META' | 'SITE'; anuncioId: string | null; campanhaGoogleId: string | null; campanhaNome: string | null; recebidaEm: string };

const CAMPOS_CHEGADA = `o.tipo, o.anuncio_id AS "anuncioId", o.identificadores->>'gad_campaignid' AS "campanhaGoogleId",
      c.nome AS "campanhaNome", to_char(o.recebida_em AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "recebidaEm"
    FROM whatsapp_atendimento_origens o LEFT JOIN marketing_campanhas c ON c.id=o.campanha_id AND c.empresa_id=o.empresa_id`;

/**
 * Chegada mais recente da conversa aberta no Atendimento: a origem aparece ali mesmo sem negociação (Wall-e desligado,
 * conversa conduzida pela equipe). Sem a 162: null.
 */
export async function chegadaDaConversa(tx: DbExecutor, empresa: string, ambiente: string, conversaId: string): Promise<ChegadaDoContato | null> {
  if (!await temOrigens(tx)) return null;
  return (await tx.query<ChegadaDoContato>(`SELECT ${CAMPOS_CHEGADA}
    WHERE o.empresa_id=$1::uuid AND o.ambiente=$2 AND o.conversa_id=$3::uuid ORDER BY o.recebida_em DESC, o.id DESC LIMIT 1`, [empresa, ambiente, conversaId])).rows[0] ?? null;
}

/** Chegadas ligadas ao cartão, só deste ambiente e de cartão não anonimizado. Sem a 162: vazio. */
export async function chegadasDoContato(tx: DbExecutor, empresa: string, ambiente: string | null, contatoId: string): Promise<ChegadaDoContato[]> {
  if (!ambiente || !await temOrigens(tx)) return [];
  return (await tx.query<ChegadaDoContato>(`SELECT ${CAMPOS_CHEGADA}
    WHERE o.empresa_id=$1::uuid AND o.ambiente=$2 AND o.contato_id=$3::uuid
      AND NOT EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades w WHERE w.contato_id=o.contato_id AND w.anonimizado_em IS NOT NULL)
    ORDER BY o.recebida_em DESC LIMIT 5`, [empresa, ambiente, contatoId])).rows;
}
