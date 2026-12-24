import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import type { SessaoAdmin } from '../autenticacao/service';
import { SQL_NOME_NO_HISTORICO } from './remocao-marcador';
import { revalidarTenant, type TenantComprovado } from '../saas/provar-tenant';
import { exigir, FestaError } from '../festas/domain';
import { contrato as contratoDaFesta, type Contrato } from '../festas/repository';
import { direitoComprovado, exigirDireitoComprovado } from '../assinatura/recursos-plano';
import { reconciliarEquipe } from '../contratos/services/equipe-cancelamento.service';
import { localSaoPaulo, mudancas, veValores, type RefFesta } from './domain';
import {
  abrir, autorizar, avisosDoTurno, capacidades, COLUNAS_VAGA, EquipeAvisos, festaNoTenant, hash, local, MSG_REVISAR, MSG_SO_GESTAO_VALOR,
  MSG_TELA_ANTIGA_FESTA, MSG_TELA_ANTIGA_VAGA, nomeDe, nomesDasUnidades, refDaFesta, refDaVaga, schemaInstalado, type Contexto, type VagaLinha,
} from './service';
import { diaEHora } from './convites-mensagem';
import { MOTIVO_TERMOS_MUDARAM } from './aceite-vigencia';
import { menorNoTurnoNoturno, mensagemMenorNoturnoPainel } from './menor-noturno';
import { hashTermos, mesmoTurnoExato, novoSegredo, oQueFazer, ordemValida, proximaReserva, situacaoDaVaga, termosDaVaga, versaoDaLista, type EstadoOferta } from './convites-dominio';
import { comandoConviteSchema, type ComandoConvite } from './convites-schema';

/**
 * Reservas e convites da equipe (M02-F2), no painel. Mesma ordem da F1: sessão travada → tenant comprovado → capacidade →
 * plano (Profissional e Premium; D-EF-2) → posse da festa → travas (fechamento → contrato → fluxo) → repetição → tela
 * antiga → vaga travada → ação + evento na mesma transação → revalidarTenant.
 *
 * - Reservas: profissionais da empresa em ordem por vaga. A Gestão aprova a reserva com valor e compensação por dispensa
 *   (D-EF-6); a aprovação vale só para os termos daquele momento (hash). Quem só opera adiciona, reordena, remove e cria
 *   a oferta da reserva aprovada, sem ver nem mandar valor.
 * - Oferta: uma ABERTA por vaga (índice único da 168 + vaga travada), com prazo pela hora do servidor; o segredo do link
 *   só volta na resposta de quem criou ou reemitiu (nunca gravado, nunca no evento, nunca na repetição).
 * - Nada aqui cria conta a pagar nem envia mensagem: a mensagem pronta é montada na tela e quem envia é a pessoa.
 * - A leitura não confere plano para mostrar o histórico (fica visível depois de mudar de plano); devolve convitesNoPlano.
 * - Plano (r6, P2 do Astra): o direito precisa estar COMPROVADO (direitoComprovado em lib/assinatura/recursos-plano.ts):
 *   isenção, empresa de origem, contrato confirmado Profissional ou Premium, ou teste grátis em curso. Empresa sem contrato
 *   confirmado e sem nenhuma dessas situações não cria reserva nem convite; lê o histórico e revoga o convite aberto.
 * - Primeira operação depois da pausa da chave (r6, P2 do Astra): a leitura faz a retomada da F1 limitada a esta festa
 *   (reconciliarEquipe) antes de montar a resposta, como a leitura da equipe. As duas leituras do painel se enfileiram na
 *   trava da empresa (provarTenant) e a segunda não acha mais nada aberto: um evento só.
 */

export const MSG_TERMOS_MUDARAM = 'Os termos desta vaga mudaram desde a aprovação da reserva (função, tarefas, turno, local, valor ou compensação). Peça uma nova aprovação da Gestão.';
export const MSG_JA_HA_CONVITE = 'Já existe um convite aguardando resposta nesta vaga.';
export const MSG_LISTA_MUDOU = 'A lista de reservas mudou. Atualize a tela.';
export const MSG_NAO_APROVADA = 'Esta reserva ainda não foi aprovada pela Gestão.';
export const MSG_CONVITE_FECHADO = 'Este convite não está mais aberto.';
export const MSG_CONVITES_INDISPONIVEIS = 'Reservas e convites ainda não estão disponíveis.';
export const MOTIVO_NOVA_APROVACAO = 'A Gestão aprovou novos termos para esta reserva.';
export const MOTIVO_RESERVA_REMOVIDA = 'A reserva foi removida.';
export const MSG_ESTA_NA_ESPERA = 'Esta pessoa está na lista de espera desta vaga: reabra o convite dela pela lista de espera.';
export const MSG_APROVACAO_MUDOU = 'A aprovação desta reserva mudou depois que a tela foi aberta. Atualize a tela e confira os termos.';

/** Hora gravada pelo banco (timestamptz em texto ou Date) como horário local de São Paulo, "AAAA-MM-DDTHH:MM". */
const localDoBanco = (t: string | Date | null) => t === null ? null : localSaoPaulo(new Date(t));

export { chamadaInstalada, convitesInstalados, eventoConvite, LIMITE_CONFLITOS, MSG_CONFLITOS_DEMAIS, vencerSePassou, type EventoConvite } from './convites-eventos';
import { chamadaInstalada, convitesInstalados, eventoConvite, LIMITE_CONFLITOS, MSG_CONFLITOS_DEMAIS, temChamadaNoGrupo, vencerSePassou } from './convites-eventos';
import { chamadasDaFesta, chamarPessoas, equipeDaUltimaFesta, MOTIVO_JA_ESCALADA, MSG_CHAMADA_INDISPONIVEL, MSG_REABERTA_AGUARDANDO, ofertaAfastada, primeiroNome, reabrirEspera,
  vagaGuardadaParaReaberta, vagasGuardadas } from './convites-chamada';

async function repeticao(tx: DbExecutor, empresaId: string, chave: string, payloadHash: string, s: SessaoAdmin, festaId: string) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('kidmais:equipe-convite:' || $1::text || ':' || $2::text, 0))", [empresaId, chave]);
  const e = (await tx.query<{ payload_hash: string; usuario_id: string | null; festa_id: string; dados: { resultado?: unknown } }>(
    'SELECT payload_hash,usuario_id,festa_id,dados FROM festa_equipe_convite_eventos WHERE empresa_id=$1::uuid AND chave_idempotencia=$2::uuid', [empresaId, chave])).rows[0];
  if (!e) return null;
  exigir(e.payload_hash === payloadHash && e.usuario_id === s.usuario_id && e.festa_id === festaId, 'Chave já utilizada com outro comando.');
  // A repetição nunca devolve o segredo do link (ele não é gravado): a tela oferece "Gerar link novo".
  const r: Record<string, unknown> = { ...((e.dados.resultado ?? {}) as Record<string, unknown>), repetido: true };
  // Recibo da chamada guarda só ids (r4, P3 do Astra): os primeiros nomes vêm do OFERTA_CRIADA de cada oferta, o nome da emissão.
  if (Array.isArray(r.convites)) {
    const lista = r.convites as Array<{ ofertaId: string; prestadorId: string }>;
    const nomes = new Map((await tx.query<{ oferta_id: string; nome: string | null }>(`SELECT oferta_id,dados->>'nome' AS nome FROM festa_equipe_convite_eventos
      WHERE empresa_id=$1::uuid AND oferta_id=ANY($2::uuid[]) AND tipo='OFERTA_CRIADA'`, [empresaId, lista.map(x => x.ofertaId)])).rows.map(x => [x.oferta_id, x.nome ?? ''] as const));
    r.convites = lista.map(x => ({ ...x, nome: primeiroNome(nomes.get(x.ofertaId) ?? '') }));
  }
  return r;
}

type ReservaLinha = {
  id: string; vaga_id: string; prestador_id: string; ordem: number; termos_hash: string | null; valor_centavos: number | null; compensacao_centavos: number | null;
  aprovada_em: string | null; aprovacao_id: string | null; nome: string; telefone: string | null; ativo: boolean;
};
const COLUNAS_RESERVA = `r.id,r.vaga_id,r.prestador_id,r.ordem,r.termos_hash,r.valor_centavos::int AS valor_centavos,r.compensacao_centavos::int AS compensacao_centavos,
  r.aprovada_em::text AS aprovada_em,r.aprovacao_id::text AS aprovacao_id,${SQL_NOME_NO_HISTORICO},p.telefone,p.ativo`;

type OfertaLinha = {
  id: string; vaga_id: string; reserva_id: string; prestador_id: string; vaga_revisao: number; termos_hash: string; valor_centavos: number | null;
  compensacao_centavos: number | null; prazo: Date; estado: EstadoOferta; emissoes: number; link_emitido_em: string; link_aberto_em: string | null;
  encerrada_em: Date | null; motivo_fim: string | null; criado_em: Date; nome: string; telefone: string | null;
  /** Chamada em lote (175); lida por to_jsonb para a mesma consulta servir sem a migration. */
  chamada_id: string | null;
  /** Só no painel: prazo passado no instante único da leitura, comparado no banco em microssegundos (B1b-3). */
  vencida_agora?: boolean;
};
const COLUNAS_OFERTA = `o.id,o.vaga_id,o.reserva_id,o.prestador_id,o.vaga_revisao,o.termos_hash,o.valor_centavos::int AS valor_centavos,
  o.compensacao_centavos::int AS compensacao_centavos,o.prazo,o.estado,o.emissoes,o.link_emitido_em::text AS link_emitido_em,
  o.link_aberto_em::text AS link_aberto_em,o.encerrada_em,o.motivo_fim,o.criado_em,${SQL_NOME_NO_HISTORICO},p.telefone,to_jsonb(o)->>'chamada_id' AS chamada_id`;

async function reservasAtivas(tx: DbExecutor, empresaId: string, vagaIds: string[], lock = false) {
  if (!vagaIds.length) return [];
  return (await tx.query<ReservaLinha>(`SELECT ${COLUNAS_RESERVA} FROM festa_vaga_reservas r JOIN prestadores p ON p.empresa_id=r.empresa_id AND p.id=r.prestador_id
    WHERE r.empresa_id=$1::uuid AND r.vaga_id=ANY($2::uuid[]) AND r.removida_em IS NULL ORDER BY r.ordem,r.criado_em,r.id${lock ? ' FOR UPDATE OF r' : ''}`, [empresaId, vagaIds])).rows;
}

async function titularAberto(tx: DbExecutor, empresaId: string, vagaId: string) {
  return (await tx.query<{ id: string; prestador_id: string }>('SELECT id,prestador_id FROM festa_designacoes WHERE empresa_id=$1::uuid AND vaga_id=$2::uuid AND fim_vigencia IS NULL',
    [empresaId, vagaId])).rows[0] ?? null;
}

const termosValem = (v: VagaLinha, r: ReservaLinha) => !!r.termos_hash && hashTermos(termosDaVaga(v, r.valor_centavos, r.compensacao_centavos)) === r.termos_hash;
const listaDe = (rs: ReservaLinha[]) => versaoDaLista(rs);

type AmbitoConvite = { tx: DbExecutor; s: SessaoAdmin; tenant: TenantComprovado; gestao: boolean; festaId: string; c: Contrato; ref: RefFesta; v: VagaLinha; chave: string; payloadHash: string };

async function executar(a: AmbitoConvite, i: Exclude<ComandoConvite, { acao: 'chamar_pessoas' | 'reabrir_espera' }>): Promise<{ resultado: Record<string, unknown>; segredo?: string }> {
  const { tx, s, tenant, gestao, festaId, ref, v, chave, payloadHash } = a;
  const empresaId = tenant.empresaComprovada;
  const base = { empresaId, festaId, vagaId: v.id, origem: 'PAINEL' as const, usuarioId: s.usuario_id, chave, payloadHash };
  const pendente = mudancas(refDaVaga(v), ref).length > 0;
  // gerar_link e revogar_oferta decidem o vencimento no próprio UPDATE da oferta (r3); os demais vencem antes de decidir.
  if (i.acao !== 'gerar_link' && i.acao !== 'revogar_oferta') await vencerSePassou(tx, empresaId, v.id);
  // Comandos da lista: a revisão da vaga que a tela viu também precisa valer (r3): vaga editada ou convite criado = tela antiga.
  if (i.acao === 'adicionar_reserva' || i.acao === 'reordenar_reservas' || i.acao === 'remover_reserva') exigir(v.revisao === i.revisao, MSG_TELA_ANTIGA_VAGA);

  if (i.acao === 'adicionar_reserva') {
    const p = (await tx.query<{ id: string; nome: string; ativo: boolean }>('SELECT id,nome,ativo FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR SHARE',
      [i.prestadorId, empresaId])).rows[0];
    exigir(p, 'Profissional não encontrado.', 404);
    exigir(p.ativo, 'Profissional inativo: reative o cadastro antes de reservar.');
    const atuais = await reservasAtivas(tx, empresaId, [v.id], true);
    exigir(listaDe(atuais) === i.lista, MSG_LISTA_MUDOU);
    exigir(!atuais.some(r => r.prestador_id === p.id), 'Este profissional já está na lista de reservas desta vaga.');
    exigir(atuais.length < 50, 'A lista de reservas desta vaga está cheia.');
    // Posições compactas: a lista ativa volta a 1..n antes de entrar a nova (remoções não deixam buracos crescendo).
    for (const [n, r] of atuais.entries()) if (r.ordem !== n + 1) await tx.query('UPDATE festa_vaga_reservas SET ordem=$3 WHERE id=$1 AND empresa_id=$2', [r.id, empresaId, n + 1]);
    const ordem = atuais.length + 1;
    const r = (await tx.query<{ id: string }>(`INSERT INTO festa_vaga_reservas(empresa_id,festa_id,vaga_id,prestador_id,ordem,criado_por) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [empresaId, festaId, v.id, p.id, ordem, s.usuario_id])).rows[0];
    const resultado = { vagaId: v.id, reservaId: r.id };
    await eventoConvite(tx, { ...base, reservaId: r.id, prestadorId: p.id, tipo: 'RESERVA_ADICIONADA', dados: { nome: p.nome, ordem, resultado } });
    return { resultado };
  }
  if (i.acao === 'reordenar_reservas') {
    const atuais = await reservasAtivas(tx, empresaId, [v.id], true);
    exigir(listaDe(atuais) === i.lista && ordemValida(atuais.map(r => r.id), i.ordem), MSG_LISTA_MUDOU);
    for (const [n, id] of i.ordem.entries()) await tx.query('UPDATE festa_vaga_reservas SET ordem=$3 WHERE id=$1 AND empresa_id=$2', [id, empresaId, n + 1]);
    const resultado = { vagaId: v.id };
    await eventoConvite(tx, { ...base, tipo: 'RESERVA_REORDENADA', dados: {
      antes: atuais.map(r => r.prestador_id), depois: i.ordem.map(id => atuais.find(r => r.id === id)!.prestador_id), resultado } });
    return { resultado };
  }
  if (i.acao === 'remover_reserva') {
    const atuais = await reservasAtivas(tx, empresaId, [v.id], true);
    exigir(listaDe(atuais) === i.lista, MSG_LISTA_MUDOU);
    const r = atuais.find(x => x.id === i.reservaId);
    exigir(r, 'Reserva não encontrada.', 404);
    const aberta = (await tx.query('SELECT 1 FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND reserva_id=$2::uuid AND estado=\'ABERTA\'', [empresaId, r.id])).rowCount;
    exigir(!aberta, 'Esta reserva tem convite aguardando resposta: revogue o convite antes de remover.');
    // Lista de espera da chamada (175) desta reserva: sai junto, com evento (r2, P2 do Astra). Vencida pelo prazo vira VENCIDA.
    const esperas = (await tx.query<{ id: string; estado: string; motivo_fim: string; em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t)
      UPDATE festa_vaga_ofertas x SET estado=CASE WHEN agora.t>=x.prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,encerrada_em=agora.t,
        motivo_fim=CASE WHEN agora.t>=x.prazo THEN 'Prazo encerrado' ELSE $3 END
      FROM agora WHERE x.empresa_id=$1::uuid AND x.reserva_id=$2::uuid AND x.estado='ESPERA' RETURNING x.id,x.estado,x.motivo_fim,x.encerrada_em::text AS em`,
    [empresaId, r.id, MOTIVO_RESERVA_REMOVIDA])).rows;
    for (const o of esperas) await eventoConvite(tx, { empresaId, festaId, vagaId: v.id, reservaId: r.id, ofertaId: o.id, prestadorId: r.prestador_id,
      tipo: o.estado === 'VENCIDA' ? 'OFERTA_VENCIDA' : 'OFERTA_REVOGADA', origem: 'PAINEL', usuarioId: s.usuario_id, dados: { nome: r.nome, motivo: o.motivo_fim }, criadoEm: o.em });
    // Um só relógio (r5): a remoção gravada é o instante do evento.
    const removida = (await tx.query<{ em: string }>('UPDATE festa_vaga_reservas SET removida_em=clock_timestamp(),removida_por=$3 WHERE id=$1 AND empresa_id=$2 RETURNING removida_em::text AS em',
      [r.id, empresaId, s.usuario_id])).rows[0]?.em ?? null;
    const resultado = { vagaId: v.id, reservaId: r.id };
    await eventoConvite(tx, { ...base, reservaId: r.id, prestadorId: r.prestador_id, tipo: 'RESERVA_REMOVIDA', dados: { nome: r.nome, resultado }, criadoEm: removida });
    return { resultado };
  }
  if (i.acao === 'aprovar_reserva') {
    exigir(gestao, MSG_SO_GESTAO_VALOR, 403);
    // Aprovação sobre a vaga e a lista que a tela viu (r2, P1): edição do turno ou da lista em paralelo = tela antiga.
    exigir(v.revisao === i.revisao, MSG_TELA_ANTIGA_VAGA);
    exigir(!pendente, MSG_REVISAR);
    const atuais = await reservasAtivas(tx, empresaId, [v.id], true);
    exigir(listaDe(atuais) === i.lista, MSG_LISTA_MUDOU);
    const r = atuais.find(x => x.id === i.reservaId);
    exigir(r, 'Reserva não encontrada.', 404);
    exigir(r.ativo, 'Profissional inativo: reative o cadastro antes de aprovar.');
    const termos = termosDaVaga(v, i.valorCentavos, i.compensacaoCentavos);
    const termosHash = hashTermos(termos);
    // Nova aprovação com termos diferentes revoga o convite aberto desta reserva na mesma transação (r2, decisão 8): a tela
    // aberta antes da nova aprovação não aceita os termos antigos. A lista de espera da chamada também (tela B r2, P1 do Astra).
    const abertas = (await tx.query<{ id: string; termos_hash: string }>(`SELECT id,termos_hash FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND reserva_id=$2::uuid
      AND estado IN ('ABERTA','ESPERA') ORDER BY id FOR UPDATE`, [empresaId, r.id])).rows;
    for (const o of abertas) if (o.termos_hash !== termosHash) {
      const fim = (await tx.query<{ estado: string; motivo_fim: string; em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t)
        UPDATE festa_vaga_ofertas x SET estado=CASE WHEN agora.t>=x.prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,
          encerrada_em=agora.t,motivo_fim=CASE WHEN agora.t>=x.prazo THEN 'Prazo encerrado' ELSE $3 END
        FROM agora WHERE x.id=$1 AND x.empresa_id=$2 AND x.estado IN ('ABERTA','ESPERA') RETURNING x.estado,x.motivo_fim,x.encerrada_em::text AS em`,
      [o.id, empresaId, MOTIVO_NOVA_APROVACAO])).rows[0];
      if (fim) await eventoConvite(tx, { empresaId, festaId, vagaId: v.id, reservaId: r.id, ofertaId: o.id, prestadorId: r.prestador_id,
        tipo: fim.estado === 'VENCIDA' ? 'OFERTA_VENCIDA' : 'OFERTA_REVOGADA', origem: 'PAINEL', usuarioId: s.usuario_id, dados: { nome: r.nome, motivo: fim.motivo_fim },
        criadoEm: fim.em });
    }
    // Id opaco da aprovação (r3): os mesmos termos mantêm o id (a tela de quem vai convidar continua valendo); termos novos
    // geram outro id, e a oferta pedida com o id antigo é recusada.
    // Um só relógio (r5): a aprovação gravada é o instante do evento.
    const aprovada = (await tx.query<{ em: string }>(`UPDATE festa_vaga_reservas SET termos_hash=$3,valor_centavos=$4,compensacao_centavos=$5,aprovada_em=clock_timestamp(),aprovada_por=$6,
        aprovacao_id=CASE WHEN aprovacao_id IS NOT NULL AND termos_hash=$3 THEN aprovacao_id ELSE gen_random_uuid() END
      WHERE id=$1 AND empresa_id=$2 RETURNING aprovada_em::text AS em`, [r.id, empresaId, termosHash, i.valorCentavos, i.compensacaoCentavos, s.usuario_id])).rows[0]?.em ?? null;
    const resultado = { vagaId: v.id, reservaId: r.id };
    await eventoConvite(tx, { ...base, reservaId: r.id, prestadorId: r.prestador_id, tipo: 'RESERVA_APROVADA', dados: {
      nome: r.nome, termos: { funcao: termos.funcao, tarefas: termos.tarefas, turno: { inicio: local(v.inicio), fim: local(v.fim) } }, resultado },
    valores: { valor: i.valorCentavos, compensacao: i.compensacaoCentavos }, criadoEm: aprovada });
    return { resultado };
  }
  if (i.acao === 'criar_oferta') {
    exigir(v.revisao === i.revisao, MSG_TELA_ANTIGA_VAGA);
    exigir(!pendente, MSG_REVISAR);
    exigir(!(await titularAberto(tx, empresaId, v.id)), 'A vaga já tem titular.');
    const r = (await reservasAtivas(tx, empresaId, [v.id], true)).find(x => x.id === i.reservaId);
    exigir(r, 'Reserva não encontrada.', 404);
    exigir(r.aprovada_em && r.termos_hash, MSG_NAO_APROVADA);
    // A aprovação que a tela mostrou (id opaco, sem valores) é a que vale agora, conferida com a vaga e as reservas travadas (r3).
    exigir(r.aprovacao_id === i.aprovacao, MSG_APROVACAO_MUDOU);
    exigir(r.ativo, 'Profissional inativo: reative o cadastro antes de convidar.');
    // Valor e compensação são os aprovados. A Gestão pode mandá-los para conferir; diferente do aprovado = nova aprovação.
    const valor = i.valorCentavos ?? r.valor_centavos, compensacao = i.compensacaoCentavos ?? r.compensacao_centavos;
    const termos = termosDaVaga(v, valor, compensacao);
    const termosHash = hashTermos(termos);
    if (termosHash !== r.termos_hash) throw new FestaError(MSG_TERMOS_MUDARAM, 409);
    const aberta = (await tx.query('SELECT 1 FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND vaga_id=$2::uuid AND estado=\'ABERTA\'', [empresaId, v.id])).rowCount;
    exigir(!aberta, MSG_JA_HA_CONVITE);
    // Na lista de espera desta vaga (175): um convite vivo por vaga e pessoa; o caminho é reabrir pela espera (r2, P2 do Astra).
    const naEspera = (await tx.query('SELECT 1 FROM festa_vaga_ofertas WHERE empresa_id=$1::uuid AND vaga_id=$2::uuid AND prestador_id=$3::uuid AND estado=\'ESPERA\'',
      [empresaId, v.id, r.prestador_id])).rowCount;
    exigir(!naEspera, MSG_ESTA_NA_ESPERA);
    // Chamada viva da pessoa noutra vaga igual (r9, P1 do Astra): o convite individual não sai; o caminho é o convite da chamada.
    // As vagas da função já estão travadas em ordem de id (comandarConvites), como em chamar_pessoas.
    exigir(!(await chamadaInstalada(tx) && await temChamadaNoGrupo(tx, { empresaId, festaId, vaga: v, prestadorId: r.prestador_id })),
      `${r.nome} já foi chamada para esta função.`);
    // Vaga guardada para a reabertura da espera em outra vaga do grupo (r6, P2 do Astra): o convite individual não sai, porque o
    // link já nasceria respondendo "Esta vaga já foi preenchida".
    exigir(!(await chamadaInstalada(tx) && await vagaGuardadaParaReaberta(tx, empresaId, festaId, v, ref)), MSG_REABERTA_AGUARDANDO);
    const turno = { inicio: new Date(v.inicio), fim: new Date(v.fim) };
    // Profissional travado (a escala da F1 e o aceite travam o mesmo cadastro): os conflitos lidos agora não mudam até o fim.
    // O "ativo" que vale é o lido com o cadastro travado (r4, P2 do Astra): inativação em paralelo que grava antes = nada gravado aqui.
    const cadastro = (await tx.query<{ ativo: boolean }>('SELECT ativo FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR UPDATE', [r.prestador_id, empresaId])).rows[0];
    exigir(cadastro?.ativo === true, 'Profissional inativo: reative o cadastro antes de convidar.');
    // Trava de 16 e 17 anos no turno da noite (B1b, regra de Felipe 22/12): lida com o cadastro já travado, antes de gravar.
    exigir(!(await menorNoTurnoNoturno(tx, { empresaId, prestadorId: r.prestador_id, vagaId: v.id })), mensagemMenorNoturnoPainel(r.nome));
    const avisos = await avisosDoTurno(tx, empresaId, turno, ref, r.prestador_id, v.id, true, true);
    const atuais = avisos.flatMap(x => x.conflitoVisto ? [x.conflitoVisto] : []);
    // Mais de 50 escalas no horário: recusa clara (a oferta guarda até 50; nunca um recorte silencioso).
    if (atuais.length > LIMITE_CONFLITOS) throw new FestaError(MSG_CONFLITOS_DEMAIS, 409);
    // A confirmação vale para os conflitos que a tela mostrou (r3), cada um pela designação E pelo intervalo visto (r5, P2 do
    // Astra): apareceu um conflito novo, ou a escala vista mudou de horário depois, a pessoa confere de novo.
    const vistos = new Set(i.conflitosVistos);
    if (avisos.length && (!i.confirmarAvisos || atuais.some(t => !vistos.has(t)))) throw new EquipeAvisos(avisos);
    // Conflitos confirmados (designação e intervalo) ficam gravados na oferta: no aceite só um conflito NOVO segura (r2, decisão 2).
    const autorizados = atuais;
    const revisao = (await tx.query<{ revisao: number }>('UPDATE festa_vagas SET revisao=revisao+1,atualizado_em=clock_timestamp() WHERE id=$1 AND empresa_id=$2 RETURNING revisao',
      [v.id, empresaId])).rows[0].revisao;
    const { segredo, hash: tokenHash } = novoSegredo();
    // Um só relógio para criação, emissão e prazo (a restrição de prazo da 168 compara com criado_em).
    const o = (await tx.query<{ id: string; prazo: Date; em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t)
      INSERT INTO festa_vaga_ofertas(empresa_id,festa_id,vaga_id,reserva_id,prestador_id,vaga_revisao,termos,termos_hash,
        valor_centavos,compensacao_centavos,prazo,token_hash,criado_por,criado_em,link_emitido_em,conflitos_autorizados)
      SELECT $1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,agora.t+make_interval(mins=>$11::int),$12,$13,agora.t,agora.t,$14::text[] FROM agora RETURNING id,prazo,criado_em::text AS em`,
    [empresaId, festaId, v.id, r.id, r.prestador_id, revisao, JSON.stringify(termos), termosHash, valor, compensacao, i.prazoMinutos, tokenHash, s.usuario_id, autorizados])).rows[0];
    const resultado = { vagaId: v.id, ofertaId: o.id, prazo: new Date(o.prazo).toISOString(), revisao };
    await eventoConvite(tx, { ...base, reservaId: r.id, ofertaId: o.id, prestadorId: r.prestador_id, tipo: 'OFERTA_CRIADA', dados: {
      nome: r.nome, prazo: localSaoPaulo(new Date(o.prazo)), avisos: avisos.map(x => x.tipo), resultado }, valores: { valor, compensacao }, criadoEm: o.em });
    return { resultado, segredo };
  }
  // gerar_link e revogar_oferta: a oferta desta vaga, travada. O vencimento é decidido pela hora do banco DENTRO do UPDATE
  // (r3): prazo passado vira VENCIDA com evento, a transação grava (sem erro) e nenhum segredo sai.
  const o = (await tx.query<OfertaLinha>(`SELECT ${COLUNAS_OFERTA} FROM festa_vaga_ofertas o JOIN prestadores p ON p.empresa_id=o.empresa_id AND p.id=o.prestador_id
    WHERE o.id=$1::uuid AND o.empresa_id=$2::uuid AND o.vaga_id=$3::uuid FOR UPDATE OF o`, [i.ofertaId, empresaId, v.id])).rows[0];
  exigir(o, 'Convite não encontrado.', 404);
  // Tela B: quem está na lista de espera de uma chamada pode ser tirado dela (revogar); link só de convite aberto.
  exigir(o.estado === 'ABERTA' || (i.acao === 'revogar_oferta' && o.estado === 'ESPERA' && !!o.chamada_id), MSG_CONVITE_FECHADO);
  const daOferta = { reservaId: o.reserva_id, ofertaId: o.id, prestadorId: o.prestador_id };
  if (i.acao === 'gerar_link') {
    // Convite de chamada de quem foi designado direto no grupo depois do convite (r7, P2 do Astra): o link não é reemitido; o
    // convite é encerrado com o motivo, como faria a página pública ao ser aberta.
    if (o.chamada_id && await ofertaAfastada(tx, empresaId, festaId, v.funcao, o, ref)) {
      const em = (await tx.query<{ em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t) UPDATE festa_vaga_ofertas x SET estado='REVOGADA',encerrada_em=agora.t,motivo_fim=$3
        FROM agora WHERE x.id=$1 AND x.empresa_id=$2 AND x.estado='ABERTA' RETURNING x.encerrada_em::text AS em`, [o.id, empresaId, MOTIVO_JA_ESCALADA])).rows[0].em;
      const resultado = { vagaId: v.id, ofertaId: o.id, encerrada: true, motivo: MOTIVO_JA_ESCALADA };
      await eventoConvite(tx, { ...base, ...daOferta, tipo: 'OFERTA_REVOGADA', dados: { nome: o.nome, motivo: MOTIVO_JA_ESCALADA, resultado }, criadoEm: em });
      return { resultado };
    }
    // Vencimento gravado com a chave do comando (o mesmo de sempre): só sobre a ABERTA e, com soPassado, só se o prazo já passou
    // pelo relógio do banco no próprio UPDATE.
    const vencer = async (soPassado: boolean) => {
      const em = (await tx.query<{ em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t)
        UPDATE festa_vaga_ofertas x SET estado='VENCIDA',encerrada_em=agora.t,motivo_fim='Prazo encerrado'
        FROM agora WHERE x.id=$1 AND x.empresa_id=$2 AND x.estado='ABERTA'${soPassado ? ' AND agora.t>=x.prazo' : ''} RETURNING x.encerrada_em::text AS em`,
      [o.id, empresaId])).rows[0]?.em;
      if (soPassado && !em) return null;
      const resultado = { vagaId: v.id, ofertaId: o.id, vencida: true };
      await eventoConvite(tx, { ...base, ...daOferta, tipo: 'OFERTA_VENCIDA', dados: { nome: o.nome, motivo: 'Prazo encerrado', resultado }, criadoEm: em ?? null });
      return { resultado };
    };
    // 16 e 17 anos no turno da noite (r1 do Astra, P2): o link não é reemitido. Cadastro travado depois da oferta (vaga → oferta →
    // prestador). Com ele travado, o prazo é conferido pelo banco antes da idade (r2 do Astra, P2): oferta vencida vira VENCIDA com
    // a chave, como sempre; no prazo, a idade decide e a recusa não grava nada.
    await tx.query('SELECT 1 FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR UPDATE', [o.prestador_id, empresaId]);
    const vencida = await vencer(true);
    if (vencida) return vencida;
    exigir(!(await menorNoTurnoNoturno(tx, { empresaId, prestadorId: o.prestador_id, vagaId: v.id })), mensagemMenorNoturnoPainel(o.nome));
    // Reemissão: mesma oferta, mesmo prazo e mesmos termos; o segredo muda e o link anterior (e a tela aberta com ele) morre.
    const { segredo, hash: tokenHash } = novoSegredo();
    // A abertura registrada era do link anterior: volta a "não aberto" até a pessoa abrir o link novo.
    // Um só relógio (r5): a emissão gravada é o instante em que o prazo foi conferido.
    const trocou = (await tx.query<{ em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t)
      UPDATE festa_vaga_ofertas x SET token_hash=$3,emissoes=x.emissoes+1,link_emitido_em=agora.t,link_aberto_em=NULL
      FROM agora WHERE x.id=$1 AND x.empresa_id=$2 AND x.estado='ABERTA' AND agora.t<x.prazo RETURNING x.link_emitido_em::text AS em`,
    [o.id, empresaId, tokenHash])).rows[0]?.em;
    if (!trocou) return (await vencer(false))!;
    const resultado = { vagaId: v.id, ofertaId: o.id, prazo: new Date(o.prazo).toISOString() };
    await eventoConvite(tx, { ...base, ...daOferta, tipo: 'LINK_GERADO', dados: { nome: o.nome, emissao: o.emissoes + 1, resultado }, criadoEm: trocou });
    return { resultado, segredo };
  }
  // Um só relógio para estado, data e motivo. A ESPERA vencida também vira VENCIDA, não revogada (r3, P2 do Astra).
  const fim = (await tx.query<{ estado: string; motivo_fim: string; em: string }>(`WITH agora AS (SELECT clock_timestamp() AS t)
    UPDATE festa_vaga_ofertas o SET estado=CASE WHEN agora.t>=o.prazo THEN 'VENCIDA' ELSE 'REVOGADA' END,
      encerrada_em=agora.t,motivo_fim=CASE WHEN agora.t>=o.prazo THEN 'Prazo encerrado' ELSE $3 END
    FROM agora WHERE o.id=$1 AND o.empresa_id=$2 AND o.estado IN ('ABERTA','ESPERA') RETURNING o.estado,o.motivo_fim,o.encerrada_em::text AS em`, [o.id, empresaId, i.motivo])).rows[0];
  exigir(fim, MSG_CONVITE_FECHADO);
  const vencidaAgora = fim.estado === 'VENCIDA';
  const resultado = vencidaAgora ? { vagaId: v.id, ofertaId: o.id, vencida: true } : { vagaId: v.id, ofertaId: o.id };
  await eventoConvite(tx, { ...base, ...daOferta, tipo: vencidaAgora ? 'OFERTA_VENCIDA' : 'OFERTA_REVOGADA', dados: { nome: o.nome, motivo: fim.motivo_fim, resultado },
    criadoEm: fim.em });
  return { resultado };
}

/** Comandos das reservas e convites. Devolve o segredo do link só na criação e na reemissão (nunca na repetição). */
export async function comandarConvites(festaId: string, raw: unknown, ctx: Contexto) {
  const i = comandoConviteSchema.parse(raw);
  return withTransaction(async tx => {
    const { s, tenant } = await abrir(tx, ctx, true);
    exigir(await convitesInstalados(tx), MSG_CONVITES_INDISPONIVEIS, 503);
    const emLote = i.acao === 'chamar_pessoas' || i.acao === 'reabrir_espera';
    // Tela B: sem a 175 os comandos da chamada em lote respondem 503; os da F2 seguem iguais.
    if (emLote) exigir(await chamadaInstalada(tx), MSG_CHAMADA_INDISPONIVEL, 503);
    await autorizar(tx, tenant, 'FESTA_OPERAR');
    const empresaId = tenant.empresaComprovada, gestao = veValores(tenant.papelAtual);
    // D-EF-2: reservas e convites só no Profissional e no Premium, conferido aqui (o Essencial segue com a F1). Revogar o
    // convite que ficou aberto depois de mudar para o Essencial continua permitido (decisão 1 do maestro, r2).
    // r6 (P2 do Astra): direito comprovado; "sem contrato confirmado" não concede mais.
    if (i.acao !== 'revogar_oferta') await exigirDireitoComprovado(tx, empresaId, 'EQUIPE_CONVITES');
    const pre = await festaNoTenant(tx, empresaId, festaId);
    exigir(pre, 'Festa não encontrada.', 404);
    const c = await contratoDaFesta(tx, pre.contrato_id, true);
    const f = await festaNoTenant(tx, empresaId, festaId);
    exigir(f, 'Festa não encontrada.', 404);
    const payloadHash = hash({ festaId, ...i });
    const replay = await repeticao(tx, empresaId, i.chave, payloadHash, s, festaId);
    if (replay) { await revalidarTenant(tx, tenant); return replay; }
    exigir(c.versao_id === i.versaoId, MSG_TELA_ANTIGA_FESTA);
    exigir(!f.invalidada_em, 'Esta Festa foi removida e permanece somente para consulta.');
    exigir(c.status !== 'CANCELADO', 'Contratação cancelada: Festa disponível somente para consulta.');
    const mandaValor = i.acao === 'aprovar_reserva' || (i.acao === 'criar_oferta' && (i.valorCentavos !== undefined || i.compensacaoCentavos !== undefined))
      || (i.acao === 'chamar_pessoas' && i.valorCentavos !== undefined);
    if (!gestao && mandaValor) throw new FestaError(MSG_SO_GESTAO_VALOR, 403);
    if (i.acao === 'chamar_pessoas' || i.acao === 'reabrir_espera') {
      // Chamada em lote: trava as vagas da função (por id, âncora incluída) dentro do executor, não só a âncora.
      const a = { tx, s, tenant, gestao, festaId, c, ref: await refDaFesta(tx, c), chave: i.chave, payloadHash };
      if (i.acao === 'chamar_pessoas') {
        const { resultado, segredos } = await chamarPessoas(a, i);
        await revalidarTenant(tx, tenant);
        const convites = (resultado.convites as Array<{ ofertaId: string }>).map(x => ({ ...x, segredo: segredos[x.ofertaId] }));
        return { ...resultado, convites };
      }
      const { resultado, segredo } = await reabrirEspera(a, i);
      await revalidarTenant(tx, tenant);
      return segredo ? { ...resultado, segredo } : resultado;
    }
    // Convite individual com a 175 (r9, P1 do Astra): as vagas da função são travadas em ordem de id antes da vaga, como na
    // chamada, porque o convite confere a chamada da pessoa nas vagas iguais. Sem a 175 e nos demais comandos, igual a antes.
    const comChamada = i.acao === 'criar_oferta' && await chamadaInstalada(tx);
    const funcaoLida = comChamada ? (await tx.query<{ funcao: string }>('SELECT funcao FROM festa_vagas WHERE id=$1::uuid AND empresa_id=$2::uuid AND festa_id=$3::uuid',
      [i.vagaId, empresaId, festaId])).rows[0]?.funcao : undefined;
    if (comChamada && funcaoLida !== undefined) await tx.query(`SELECT id FROM festa_vagas WHERE empresa_id=$1::uuid AND festa_id=$2::uuid AND (funcao=$3 OR id=$4::uuid)
      ORDER BY id FOR UPDATE`, [empresaId, festaId, funcaoLida, i.vagaId]);
    const v = (await tx.query<VagaLinha>(`SELECT ${COLUNAS_VAGA} FROM festa_vagas v WHERE v.id=$1::uuid AND v.empresa_id=$2::uuid AND v.festa_id=$3::uuid FOR UPDATE`,
      [i.vagaId, empresaId, festaId])).rows[0];
    exigir(v, 'Vaga não encontrada.', 404);
    // A função mudou entre a leitura e a trava: o conjunto travado não é o da vaga.
    if (comChamada) exigir(v.funcao === funcaoLida, MSG_TELA_ANTIGA_VAGA);
    exigir(!v.encerrada_em, 'Esta vaga foi encerrada.');
    const { resultado, segredo } = await executar({ tx, s, tenant, gestao, festaId, c, ref: await refDaFesta(tx, c), v, chave: i.chave, payloadHash }, i);
    await revalidarTenant(tx, tenant);
    return segredo ? { ...resultado, segredo } : resultado;
  });
}

/** Leitura das reservas e convites da festa: em qualquer plano (histórico visível), valores só para a Gestão. */
export async function consultarConvitesDaFesta(festaId: string, ctx: Contexto) {
  return withTransaction(async tx => {
    // r7 (P2 do Astra): a leitura não exige a 167 para abrir. Sessão, empresa, capacidade e posse da festa são conferidas do
    // mesmo jeito; sem a 167 ou sem a 168 a resposta é "não instalado" (a tela esconde o bloco). Os comandos seguem com 503.
    const { s, tenant } = await abrir(tx, ctx, false, false);
    const caps = await capacidades(tx, tenant);
    exigir(caps.includes('FESTA_CONSULTAR'), 'Capacidade necessária: FESTA_CONSULTAR.', 403);
    const empresaId = tenant.empresaComprovada, gestao = veValores(tenant.papelAtual);
    const f = await festaNoTenant(tx, empresaId, festaId);
    exigir(f, 'Festa não encontrada.', 404);
    // Retomada (r6, P2 do Astra): festa removida ou contratação cancelada com a chave desligada. O que ficou aberto NESTA festa
    // (vaga, escala e convite) é encerrado antes de ler, pela mesma função da leitura da equipe; sem isso, esta leitura como
    // primeira operação mostraria AGUARDANDO ou ACEITA de festa cancelada. Pré-condição cumprida: usuário e empresa travados
    // por provarTenant (abrir). Em paralelo com a leitura da equipe, quem chega depois não acha nada e não grava evento.
    await reconciliarEquipe(tx, empresaId, s.usuario_id, { provocadaPor: 'LEITURA_DA_FESTA', festaId });
    const noPlano = await direitoComprovado(tx, empresaId, 'EQUIPE_CONVITES');
    if (!(await schemaInstalado(tx)) || !(await convitesInstalados(tx))) { await revalidarTenant(tx, tenant); return { festaId, instalado: false, convitesNoPlano: noPlano, vagas: [], eventos: [] }; }
    const c = await contratoDaFesta(tx, f.contrato_id);
    const ref = await refDaFesta(tx, c);
    let agora = (await tx.query<{ agora: string }>('SELECT clock_timestamp()::text AS agora')).rows[0].agora;
    const buffet = (await tx.query<{ nome: string }>('SELECT nome FROM empresas WHERE id=$1::uuid', [empresaId])).rows[0]?.nome ?? '';
    const vagas = (await tx.query<VagaLinha>(`SELECT ${COLUNAS_VAGA} FROM festa_vagas v WHERE v.empresa_id=$1::uuid AND v.festa_id=$2::uuid ORDER BY v.inicio,v.criado_em`,
      [empresaId, festaId])).rows;
    // Tela B: chamadas em lote (só com a 175). Calculadas antes do resto (B1b-2 r2, P2 do Astra): marcarMenores trava cadastros e
    // pode esperar; ofertas e guardas são lidos depois. Um só instante do banco, lido depois dessas travas (r3, P2 do Astra), vale
    // para chamadas, vagas e guardas: a resposta não se contradiz entre os blocos.
    const chamadaPronta = await chamadaInstalada(tx);
    const relogio = { agora };
    const chamadas = chamadaPronta ? await chamadasDaFesta(tx, empresaId, festaId, vagas, ref, relogio, gestao) : [];
    agora = relogio.agora;
    const ids = vagas.map(v => v.id);
    const reservas = await reservasAtivas(tx, empresaId, ids);
    const ofertas = ids.length ? (await tx.query<OfertaLinha>(`SELECT ${COLUNAS_OFERTA},$3::timestamptz>=o.prazo AS vencida_agora FROM festa_vaga_ofertas o JOIN prestadores p ON p.empresa_id=o.empresa_id AND p.id=o.prestador_id
      WHERE o.empresa_id=$1::uuid AND o.vaga_id=ANY($2::uuid[]) ORDER BY o.criado_em,o.id`, [empresaId, ids, agora])).rows : [];
    const titulares = ids.length ? (await tx.query<{ vaga_id: string; id: string; por_aceite: boolean }>(`SELECT d.vaga_id,d.id,EXISTS(SELECT 1 FROM festa_vaga_aceites a WHERE a.designacao_id=d.id) AS por_aceite
      FROM festa_designacoes d WHERE d.empresa_id=$1::uuid AND d.vaga_id=ANY($2::uuid[]) AND d.fim_vigencia IS NULL`, [empresaId, ids])).rows : [];
    // Aceites cuja escala já terminou (termos mudaram, titular removido, trocado ou vaga encerrada), com o motivo (r4, P1 do Astra).
    const aceitesEncerrados = new Map(ids.length ? (await tx.query<{ oferta_id: string; motivo_fim: string | null }>(`SELECT a.oferta_id,d.motivo_fim FROM festa_vaga_aceites a
      JOIN festa_designacoes d ON d.empresa_id=a.empresa_id AND d.id=a.designacao_id WHERE a.empresa_id=$1::uuid AND a.vaga_id=ANY($2::uuid[]) AND d.fim_vigencia IS NOT NULL`,
    [empresaId, ids])).rows.map(x => [x.oferta_id, x.motivo_fim] as const) : []);
    const unidades = await nomesDasUnidades(tx, empresaId, [], vagas);
    // Vagas livres guardadas para uma reabertura da espera (r6): sem próxima reserva a indicar, como com a chamada aberta.
    const guardadas = chamadaPronta ? await vagasGuardadas(tx, empresaId, vagas, ref, agora) : new Set<string>();
    // Reservas cuja última aprovação foi apagada pela mudança de termos da vaga (gatilho da 168, r3).
    const invalidadas = new Set(reservas.length ? (await tx.query<{ reserva_id: string; tipo: string }>(`SELECT DISTINCT ON (reserva_id) reserva_id,tipo FROM festa_equipe_convite_eventos
      WHERE empresa_id=$1::uuid AND reserva_id=ANY($2::uuid[]) AND tipo IN ('RESERVA_APROVADA','APROVACAO_INVALIDADA') ORDER BY reserva_id,criado_em DESC,id`,
    [empresaId, reservas.map(r => r.id)])).rows.filter(x => x.tipo === 'APROVACAO_INVALIDADA').map(x => x.reserva_id) : []);
    const valores = <T extends object>(x: T) => (gestao ? x : {});
    const opera = caps.includes('FESTA_OPERAR') && c.status !== 'CANCELADO' && !f.invalidada_em;
    const saida = vagas.map(v => {
      // Convites de chamada em lote ficam no bloco `chamadas` (servem a várias vagas); a vaga mostra só os da F2.
      const daVaga = ofertas.filter(o => o.vaga_id === v.id && !o.chamada_id);
      const ultima = daVaga.at(-1) ?? null;
      const t = titulares.find(x => x.vaga_id === v.id) ?? null;
      const encerrada = !!v.encerrada_em;
      const sit = situacaoDaVaga({ encerrada, titular: !!t, titularPorAceite: !!t?.por_aceite, ultima: ultima ? { estado: ultima.estado, prazo: ultima.prazo, vencida: !!ultima.vencida_agora } : null }, new Date(0));
      const daLista = reservas.filter(r => r.vaga_id === v.id);
      const rs = daLista.map(r => ({ r, valem: termosValem(v, r) }));
      // Aceite que deixou de valer porque os termos mudaram: a mesma pessoa pode ser convidada de novo (não conta como "já ofertada").
      const termosMudaram = (o: OfertaLinha) => o.estado === 'ACEITA' && aceitesEncerrados.get(o.id) === MOTIVO_TERMOS_MUDARAM;
      // Convites de chamada vivos presos a esta vaga (r3, P2 do Astra): quem foi chamado conta como já convidado, e com um deles
      // ABERTO o convite individual não sai (criar_oferta recusa), então não há próxima a indicar.
      const daChamadaVivas = ofertas.filter(o => o.vaga_id === v.id && !!o.chamada_id && (o.estado === 'ABERTA' || o.estado === 'ESPERA') && !o.vencida_agora);
      const chamadaAberta = daChamadaVivas.some(o => o.estado === 'ABERTA') || guardadas.has(v.id);
      // Quem já foi chamado por esta vaga conta como já convidado em qualquer desfecho (r6, P2 do Astra: quem recusou a chamada não
      // volta como próxima reserva), como nos convites individuais; aceite que caiu porque os termos mudaram fica de fora.
      const daChamada = ofertas.filter(o => o.vaga_id === v.id && !!o.chamada_id && !termosMudaram(o));
      const ofertados = new Set([...daVaga.filter(o => !termosMudaram(o)).map(o => o.prestador_id), ...daChamada.map(o => o.prestador_id)]);
      const reconvidar = !t && !encerrada && !!ultima && termosMudaram(ultima);
      // Quem tem chamada viva noutra vaga igual (r10, P2 do Astra) não é indicado como próxima: criar_oferta recusa pela mesma
      // regra (temChamadaNoGrupo: mesma função e os termos desta vaga com o valor e a compensação da própria oferta dão o hash
      // dela, no prazo). Quem vem atrás na lista passa a ser indicado; vencida a chamada, a pessoa volta a contar.
      const chamadasNoGrupo = ofertas.filter(o => o.vaga_id !== v.id && !!o.chamada_id && (o.estado === 'ABERTA' || o.estado === 'ESPERA') && !o.vencida_agora
        && vagas.some(w => w.id === o.vaga_id && w.funcao === v.funcao && mesmoTurnoExato(w, v)) && hashTermos(termosDaVaga(v, o.valor_centavos, o.compensacao_centavos)) === o.termos_hash);
      const naoIndicar = new Set([...ofertados, ...chamadasNoGrupo.map(o => o.prestador_id)]);
      const prox = !chamadaAberta && (sit === 'RECUSADA' || sit === 'VENCIDA' || sit === 'DESCOBERTA')
        ? proximaReserva(rs.map(({ r, valem }) => ({ id: r.id, prestadorId: r.prestador_id, ordem: r.ordem, aprovada: !!r.aprovada_em, termosValem: valem, ativo: r.ativo })), naoIndicar) : null;
      const proxNome = prox ? rs.find(x => x.r.id === prox.id)!.r.nome : null;
      const pendente = !encerrada && mudancas(refDaVaga(v), ref).length > 0;
      const aberta = ultima && ultima.estado === 'ABERTA' && !ultima.vencida_agora ? ultima : null;
      return {
        vagaId: v.id, revisao: v.revisao, lista: listaDe(daLista), funcao: v.funcao, inicio: local(v.inicio), fim: local(v.fim), encerrada, situacao: sit, revisarTurno: pendente,
        local: { estabelecimento: nomeDe(unidades, v.ref_estabelecimento_id), salao: nomeDe(unidades, v.ref_salao_id) },
        termosMudaramDepoisDoAceite: reconvidar,
        oQueFazer: oQueFazer(sit, { noPlano, gestao, opera, pendente, reconvidar, chamada: chamadaAberta && !t, proxima: proxNome, aprovadas: rs.filter(x => x.r.aprovada_em && x.valem).length, reservas: rs.length,
          prazo: aberta ? diaEHora(new Date(aberta.prazo)) : null }),
        reservas: rs.map(({ r, valem }) => ({
          id: r.id, prestadorId: r.prestador_id, nome: r.nome, telefone: r.telefone, ordem: r.ordem, ativo: r.ativo,
          aprovada: !!r.aprovada_em, aprovacaoVale: !!r.aprovada_em && valem, jaConvidado: ofertados.has(r.prestador_id),
          // Id opaco da aprovação (sem valores, para todos): volta no criar_oferta. Invalidada = a última aprovação caiu porque os termos mudaram.
          aprovacao: r.aprovacao_id, aprovacaoInvalidada: !r.aprovada_em && invalidadas.has(r.id),
          ...valores({ valorCentavos: r.valor_centavos, compensacaoCentavos: r.compensacao_centavos }),
        })),
        proxima: prox ? { reservaId: prox.id, nome: proxNome } : null,
        convite: aberta ? {
          id: aberta.id, prestadorId: aberta.prestador_id, nome: aberta.nome, telefone: aberta.telefone, prazo: new Date(aberta.prazo).toISOString(),
          emissoes: aberta.emissoes, linkAbertoEm: aberta.link_aberto_em,
          ...valores({ valorCentavos: aberta.valor_centavos, compensacaoCentavos: aberta.compensacao_centavos }),
        } : null,
        historico: daVaga.map(o => ({
          id: o.id, prestadorId: o.prestador_id, nome: o.nome, criadoEm: localDoBanco(o.criado_em)!,
          // Aceito cuja escala terminou: "aceito, deixou de valer" com o motivo do fim (o aceite e os termos aceitos continuam guardados).
          estado: o.estado === 'ABERTA' && o.vencida_agora ? 'VENCIDA' : o.estado === 'ACEITA' && aceitesEncerrados.has(o.id) ? 'ACEITE_ENCERRADO' : o.estado,
          prazo: new Date(o.prazo).toISOString(), encerradaEm: localDoBanco(o.encerrada_em), motivoFim: o.estado === 'ACEITA' && aceitesEncerrados.has(o.id) ? aceitesEncerrados.get(o.id) ?? null : o.motivo_fim,
          ...valores({ valorCentavos: o.valor_centavos, compensacaoCentavos: o.compensacao_centavos }),
        })),
      };
    });
    const eventos = (await tx.query<{ tipo: string; origem: string; criado_em: Date; usuario: string | null; vaga_id: string; dados: Record<string, unknown>; valores: Record<string, unknown> | null }>(
      `SELECT e.tipo,e.origem,e.criado_em,u.nome AS usuario,e.vaga_id,e.dados,e.valores FROM festa_equipe_convite_eventos e LEFT JOIN usuarios_administrativos u ON u.id=e.usuario_id
        WHERE e.empresa_id=$1::uuid AND e.festa_id=$2::uuid ORDER BY e.criado_em,e.id`, [empresaId, festaId])).rows
      .map(e => { const { resultado: _r, ...dados } = e.dados; void _r; return { tipo: e.tipo, origem: e.origem, em: localDoBanco(e.criado_em)!, usuario: e.usuario, vagaId: e.vaga_id, dados, ...(gestao ? { valores: e.valores } : {}) }; });
    // Tela B: chamadas em lote (só com a 175) e a equipe da última festa (nomes por função, para chamar de novo).
    const ultimaFesta = await equipeDaUltimaFesta(tx, empresaId, festaId, ref);
    await revalidarTenant(tx, tenant);
    return { festaId, instalado: true, convitesNoPlano: noPlano, veValores: gestao, podeOperar: opera,
      buffet, vagas: saida, eventos, chamadaInstalada: chamadaPronta, chamadas, ultimaFesta };
  });
}
