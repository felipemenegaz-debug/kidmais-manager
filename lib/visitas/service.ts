import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DbExecutor } from '../db/contracts.ts';
import { recursoIncluido } from '../assinatura/recursos-plano.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import { registrarAuditoria } from '../clientes/repositories/auditoria.repository.ts';
import { atribuicaoDesconhecida, registrarSeAusente } from '../marketing/atribuicao.ts';
import { chaveTravaTelefone } from '../marketing/contatos.ts';
import { exigirContatoEditavel } from '../marketing/conversao.ts';
import { conflito, naoEncontrado } from '../marketing/erros.ts';
import { acaoAberta, executarOportunidade, exigirResponsavel } from '../oportunidades/service.ts';
import { etapaDoEstado, type Alvo } from '../oportunidades/modelo.ts';
import { comandoFamiliaSchema, comandoVisitaSchema, MOTIVO_FALTOU, pedidoFamiliaSchema, salvarHorariosSchema, type ComandoVisita } from './esquemas.ts';
import { CARTAO, cartaoDoTelefone, exigirInstalada, festasComVizinhas, lerAgora, lerConfiguracao, lerConfiguracoes, lerOcupacao, lerVisitas, real, recusar, telefoneReservado, unidades, type ConfiguracaoLida, type VisitaLida } from './leitura.ts';
import type { Intervalo } from './regras.ts';
import { DIAS_LINK_ABERTO, horariosLivres, impedimento, janela, PADRAO, passou, prazoDeResposta, type Agora, type Horario, type TipoVisita } from './regras.ts';

/**
 * Visita e degustação marcadas pelo cliente (189, fatia 1): horários, pedido, resposta do buffet e resultado.
 *
 * - Ordem das travas: empresa → configuração da agenda → vagas da unidade → telefone → visita → cartão. O painel já chega com a empresa em
 *   FOR UPDATE (provarTenant); a família entra com FOR KEY SHARE, então os dois lados nunca decidem a mesma vaga ao mesmo tempo.
 * - A vaga é conferida de novo ao pedir, ao aprovar e ao aceitar. Visita nunca trava nem impede festa (regra 8).
 * - Próxima ação e perda saem das mesmas funções do funil. O pedido da família não cria cliente: isso só acontece na aprovação.
 * - A família nunca recebe nome, telefone, motivo de falta de horário nem sinal de que o telefone já tinha visita.
 */
export type Gestor = { empresaId: string; usuarioId: string; membershipId: string; gestao: boolean };

const MSG_OCUPADO = 'Este horário não está mais livre. Escolha outro.';
const MSG_MUDOU = 'Esta visita mudou. Atualize a tela antes de continuar.';
const sha = (texto: string) => createHash('sha256').update(texto).digest('hex');
/** O mesmo pedido, com as chaves em ordem e sem a chave de repetição. */
const hashDoPedido = (p: Record<string, unknown>) => sha(JSON.stringify(Object.entries(p).filter(([k, v]) => k !== 'chave' && v !== undefined).sort(([a], [b]) => a < b ? -1 : 1)));
/** Derivado da chave sorteada no aparelho: repetir o envio devolve o mesmo link, e o banco guarda só o hash. */
const tokenDaChave = (empresaId: string, chave: string) => createHash('sha256').update(`visita-link:${empresaId}:${chave}`).digest('base64url');

const travarVagas = (tx: DbExecutor, empresaId: string, unidadeId: string | null, tipo: TipoVisita) =>
  tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`kidmais:visita-vagas:${empresaId}:${unidadeId ?? '-'}:${tipo}`]);
const travarTelefone = (tx: DbExecutor, empresaId: string, telefone: string) => tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [chaveTravaTelefone(empresaId, telefone)]);

const auditar = (tx: DbExecutor, acao: string, visitaId: string, usuarioId: string | null, depois: Record<string, unknown>) =>
  registrarAuditoria({ atorTipo: usuarioId ? 'USUARIO' : 'SISTEMA', usuarioId, acao, entidadeTipo: 'VISITA', entidadeId: visitaId, dadosDepois: depois, origem: 'CRM_INTERNO' }, tx);

async function gravarLink(tx: DbExecutor, empresaId: string, visitaId: string, token: string) {
  await tx.query('INSERT INTO visita_links(token_hash,empresa_id,visita_id) VALUES($1,$2::uuid,$3::uuid) ON CONFLICT (token_hash) DO NOTHING', [sha(token), empresaId, visitaId]);
}

/** Livre na grade de hoje (família e "Marcar visita"). */
async function exigirLivreNaGrade(tx: DbExecutor, empresaId: string, c: ConfiguracaoLida, agora: Agora, pedido: { data: string; inicio: string }, equipe: boolean, semVisita: string | null = null): Promise<Horario> {
  if (!c.ativa) recusar('VISITA_INDISPONIVEL', 'Os horários de visita estão desligados. Ligue em Horários antes de marcar.');
  const { ate } = janela(c, agora);
  const livre = pedido.data >= agora.data && pedido.data <= ate
    && horariosLivres(c, agora, await lerOcupacao(tx, empresaId, c, pedido.data, pedido.data, semVisita), equipe).find(h => h.data === pedido.data && h.inicio === pedido.inicio);
  return livre || recusar('HORARIO_OCUPADO', MSG_OCUPADO);
}
/** Ao aprovar ou aceitar: o buffet pode ter mudado a grade depois do pedido, então só a ocupação conta. */
async function exigirSemImpedimento(tx: DbExecutor, empresaId: string, c: ConfiguracaoLida, agora: Agora, h: Horario, semVisita: string, publico = false) {
  if (passou(agora, h)) recusar('HORARIO_PASSOU', 'Este horário já passou. Escolha outro.');
  const motivo = impedimento(c, h, await lerOcupacao(tx, empresaId, c, h.data, h.data, semVisita));
  if (motivo) recusar('HORARIO_OCUPADO', publico ? MSG_OCUPADO : motivo === 'FESTA' ? 'Há uma festa neste horário. Ofereça outro horário à família.'
    : motivo === 'BLOQUEIO' ? 'A Agenda está bloqueada neste horário. Ofereça outro horário à família.' : 'As vagas deste horário acabaram. Ofereça outro horário à família.');
}
/** Regra 12: todo pedido segura a vaga, mas a equipe só confirma ou oferece um horário por família. A empresa já está em FOR UPDATE: nenhum pedido da família corre junto. */
async function exigirTelefoneLivre(tx: DbExecutor, v: Pick<VisitaLida, 'id' | 'empresaId' | 'telefones'>) {
  if (await telefoneReservado(tx, v.empresaId, v.telefones, v.id)) recusar('TELEFONE_JA_TEM_VISITA', 'Esta família já tem outra visita confirmada ou outro horário oferecido. Recuse ou cancele o outro antes.');
}
/** Outro horário precisa ser outro: repetir o mesmo não muda nada. */
const exigirOutroHorario = (v: VisitaLida, h: Horario) => { if (v.situacao === 'CONFIRMADA' && h.data === v.data && h.inicio === v.inicio) recusar('MESMO_HORARIO', 'A visita já está marcada neste horário. Escolha outro.'); };
/** Na família, repetir o horário que já vale, o que ela já pediu ou o que o buffet ofereceu (esse ela aceita) só renovaria o prazo. Pedido vencido pode ser refeito. */
function mesmoDaFamilia(v: VisitaLida, situacao: ReturnType<typeof real>, h: Pick<Horario, 'data' | 'inicio'>) {
  const atual = h.data === v.data && h.inicio === v.inicio;
  return (atual && (v.situacao === 'CONFIRMADA' || situacao === 'AGUARDANDO')) || ((situacao === 'TROCA_PEDIDA' || situacao === 'OUTRO_HORARIO') && h.data === v.novaData && h.inicio === v.novaInicio);
}
const configuracaoDe = async (tx: DbExecutor, v: { empresaId: string; unidadeId: string | null; tipo: TipoVisita }) =>
  await lerConfiguracao(tx, v.empresaId, v.unidadeId, v.tipo) ?? recusar('VISITA_INDISPONIVEL', 'As visitas não estão disponíveis.', 404);

// ---- Horários do buffet -----------------------------------------------------------------------------------------------------------------

const publicar = ({ id: _id, ...c }: ConfiguracaoLida) => { void _id; return c; };

export async function consultarHorarios(tx: DbExecutor, empresaId: string) {
  await exigirInstalada(tx);
  const agora = await lerAgora(tx), salvas = await lerConfiguracoes(tx, empresaId), lista = [];
  for (const unidade of await unidades(tx, empresaId)) for (const tipo of ['VISITA', 'DEGUSTACAO'] as const) {
    const c = salvas.find(s => s.unidadeId === unidade.id && s.tipo === tipo);
    const livres = c?.ativa ? horariosLivres(c, agora, await lerOcupacao(tx, empresaId, c, agora.data, janela(c, agora).ate), true) : [];
    lista.push({ unidade, tipo, configuracao: c ? publicar(c) : { ...PADRAO, unidadeId: unidade.id, tipo, ativa: false, codigoConvite: null, revisao: 0 }, livres });
  }
  return { hoje: agora.data, lista };
}

export async function salvarHorarios(tx: DbExecutor, g: Gestor, entrada: unknown) {
  await exigirInstalada(tx);
  if (!g.gestao) recusar('VISITA_SEM_PERMISSAO', 'Somente a Gestão muda os horários de visita.', 403);
  const i = salvarHorariosSchema.parse(entrada);
  if (!(await unidades(tx, g.empresaId)).some(u => u.id === i.unidadeId)) naoEncontrado('Unidade indisponível nesta empresa.');
  await travarVagas(tx, g.empresaId, i.unidadeId, i.tipo);
  const antes = await lerConfiguracao(tx, g.empresaId, i.unidadeId, i.tipo);
  if ((antes?.revisao ?? 0) !== i.revisao) recusar('VISITA_MUDOU', 'Os horários foram alterados por outra pessoa. Atualize a tela.');
  const campos = [i.ativa, i.duracaoMin, i.folgaMin, i.vagas, i.antecedenciaDias, i.janelaDias, i.festaImpede, i.margemFestaMin, g.usuarioId];
  const id = antes ? antes.id : randomUUID();
  if (antes) await tx.query(`UPDATE visita_configuracoes SET ativa=$3,duracao_min=$4,folga_min=$5,vagas=$6,antecedencia_dias=$7,janela_dias=$8,festa_impede=$9,margem_festa_min=$10,atualizado_por=$11::uuid,
      atualizado_em=clock_timestamp(),revisao=revisao+1 WHERE empresa_id=$1::uuid AND id=$2::uuid`, [g.empresaId, id, ...campos]);
  else await tx.query(`INSERT INTO visita_configuracoes(empresa_id,id,ativa,duracao_min,folga_min,vagas,antecedencia_dias,janela_dias,festa_impede,margem_festa_min,atualizado_por,estabelecimento_id,tipo,codigo_convite)
      VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10,$11::uuid,$12::uuid,$13,$14)`, [g.empresaId, id, ...campos, i.unidadeId, i.tipo, randomBytes(16).toString('base64url')]);
  await tx.query('DELETE FROM visita_periodos WHERE empresa_id=$1::uuid AND configuracao_id=$2::uuid', [g.empresaId, id]);
  await tx.query('DELETE FROM visita_dias_fechados WHERE empresa_id=$1::uuid AND configuracao_id=$2::uuid', [g.empresaId, id]);
  await tx.query(`INSERT INTO visita_periodos(empresa_id,configuracao_id,dia_semana,inicio,fim) SELECT $1::uuid,$2::uuid,p.dia,p.inicio,p.fim FROM jsonb_to_recordset($3::jsonb) AS p(dia smallint,inicio time,fim time)`,
    [g.empresaId, id, JSON.stringify(i.periodos)]);
  await tx.query('INSERT INTO visita_dias_fechados(empresa_id,configuracao_id,data) SELECT $1::uuid,$2::uuid,d FROM unnest($3::date[]) d', [g.empresaId, id, i.diasFechados]);
  await registrarAuditoria({ atorTipo: 'USUARIO', usuarioId: g.usuarioId, acao: 'VISITA_HORARIOS_SALVOS', entidadeTipo: 'VISITA_CONFIGURACAO', entidadeId: id, dadosAntes: antes ? publicar(antes) : null,
    dadosDepois: i, origem: 'CRM_INTERNO' }, tx);
  return publicar((await lerConfiguracao(tx, g.empresaId, i.unidadeId, i.tipo))!);
}

// ---- Família ----------------------------------------------------------------------------------------------------------------------------

/** Desligada, fora do plano, unidade alheia, empresa inativa e convite errado respondem o mesmo. */
async function configuracaoPublica(tx: DbExecutor, empresaId: string, p: { unidadeId: string | null; tipo: TipoVisita; codigo?: string }) {
  const c = await lerConfiguracao(tx, empresaId, p.unidadeId, p.tipo);
  const vale = c?.ativa && (p.tipo === 'VISITA' || p.codigo === c.codigoConvite) && (await unidades(tx, empresaId)).some(u => u.id === p.unidadeId)
    && (await tx.query("SELECT 1 FROM empresas WHERE id=$1::uuid AND status='ATIVA'", [empresaId])).rows.length > 0 && await recursoIncluido(tx, empresaId, 'MARKETING');
  return vale ? c : recusar('VISITA_INDISPONIVEL', 'As visitas não estão disponíveis.', 404);
}

export async function horariosParaFamilia(tx: DbExecutor, empresaId: string, p: { unidadeId: string | null; tipo: TipoVisita; codigo?: string }) {
  await exigirInstalada(tx);
  const c = await configuracaoPublica(tx, empresaId, p), agora = await lerAgora(tx), { de, ate } = janela(c, agora);
  return { duracaoMin: c.duracaoMin, horarios: horariosLivres(c, agora, await lerOcupacao(tx, empresaId, c, de, ate)) };
}

type NovaVisita = { empresaId: string; unidadeId: string | null; tipo: TipoVisita; origem: 'SITE' | 'CONVITE' | 'WALLE' | 'EQUIPE'; cartao: { contatoId: string } | { fechamentoId: string }; h: Horario; pessoas: number;
  festaData?: string; festaConvidados?: number; venceEm: Date | null; chave: string; pedidoHash: string; usuarioId: string | null };
async function inserirVisita(tx: DbExecutor, n: NovaVisita) {
  return (await tx.query<{ id: string }>(`INSERT INTO visitas(empresa_id,estabelecimento_id,tipo,contato_id,fechamento_id,origem,situacao,data,inicio,fim,pessoas,festa_data,festa_convidados,vence_em,chave_hash,pedido_hash,criada_por,atualizada_por)
      VALUES($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6,$7,$8::date,$9::time,$10::time,$11,$12::date,$13,$14::timestamptz,$15,$16,$17::uuid,$17::uuid) RETURNING id::text AS id`,
    [n.empresaId, n.unidadeId, n.tipo, 'contatoId' in n.cartao ? n.cartao.contatoId : null, 'fechamentoId' in n.cartao ? n.cartao.fechamentoId : null, n.origem, n.venceEm ? 'PEDIDA' : 'CONFIRMADA', n.h.data, n.h.inicio, n.h.fim, n.pessoas,
      n.festaData ?? null, n.festaConvidados ?? null, n.venceEm?.toISOString() ?? null, sha(n.chave), n.pedidoHash, n.usuarioId])).rows[0].id;
}

/** Contato novo no funil, sem criar cliente: pedido falso não vira cadastro. */
async function criarContato(tx: DbExecutor, empresaId: string, unidadeId: string | null, canal: 'FORMULARIO_SITE' | 'TELEFONE' | 'PRESENCIAL' | 'WHATSAPP', p: { nome: string; telefone: string; chave: string; festaData?: string; festaConvidados?: number }) {
  const id = (await tx.query<{ id: string }>(`INSERT INTO marketing_contatos(empresa_id,estabelecimento_id,canal_atendimento,nome,telefone,data_desejada,convidados,chave_idempotencia,vinculo_cliente)
      VALUES($1::uuid,$2::uuid,$3,$4,$5,$6::date,$7,$8,'SEM_CLIENTE') RETURNING id::text AS id`,
    [empresaId, unidadeId, canal, p.nome, p.telefone, p.festaData ?? null, p.festaConvidados ?? null, `vis${sha(p.chave).slice(0, 40)}`])).rows[0].id;
  await registrarSeAusente(tx, empresaId, { ...atribuicaoDesconhecida('CONTATO', id, canal), contatoId: id });
  return { contatoId: id };
}

async function pedidoRepetido(tx: DbExecutor, empresaId: string, chave: string, pedidoHash: string) {
  const r = (await tx.query<{ id: string; pedido_hash: string }>('SELECT id::text AS id,pedido_hash FROM visitas WHERE empresa_id=$1::uuid AND chave_hash=$2', [empresaId, sha(chave)])).rows[0];
  if (r && r.pedido_hash !== pedidoHash) recusar('PEDIDO_JA_USADO', 'Este pedido já foi enviado com outros dados. Abra a página de novo.');
  return r?.id ?? null;
}

/** Pedido da família. `token` só existe nesta resposta: abre a página do pedido. */
export async function pedirVisita(tx: DbExecutor, empresaId: string, entrada: unknown) {
  const p = pedidoFamiliaSchema.parse(entrada);
  await exigirInstalada(tx);
  await tx.query('SELECT 1 FROM empresas WHERE id=$1::uuid FOR KEY SHARE', [empresaId]);
  await travarVagas(tx, empresaId, p.unidadeId, p.tipo);
  await travarTelefone(tx, empresaId, p.telefone);
  const hash = hashDoPedido(p), token = tokenDaChave(empresaId, p.chave);
  const anterior = await pedidoRepetido(tx, empresaId, p.chave, hash);
  if (anterior) return { visitaId: anterior, token, repetido: true };
  const c = await configuracaoPublica(tx, empresaId, p), agora = await lerAgora(tx);
  const h = await exigirLivreNaGrade(tx, empresaId, c, agora, p, false);
  if (p.festaData && p.festaData < agora.data) recusar('DATA_INVALIDA', 'A data da festa já passou.', 400);
  const cartao = await cartaoDoTelefone(tx, empresaId, p.telefone) ?? await criarContato(tx, empresaId, p.unidadeId, 'FORMULARIO_SITE', p);
  const origem = p.tipo === 'DEGUSTACAO' ? 'CONVITE' as const : 'SITE' as const;
  const visitaId = await inserirVisita(tx, { empresaId, unidadeId: p.unidadeId, tipo: p.tipo, origem, cartao, h, pessoas: p.pessoas, festaData: p.festaData, festaConvidados: p.festaConvidados,
    venceEm: prazoDeResposta(agora, h), chave: p.chave, pedidoHash: hash, usuarioId: null });
  await gravarLink(tx, empresaId, visitaId, token);
  await auditar(tx, 'VISITA_PEDIDA', visitaId, null, { empresaId, ...h, tipo: p.tipo, origem });
  return { visitaId, token, repetido: false };
}

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const linkInvalido = () => recusar('VISITA_LINK_INVALIDO', 'Este link não está mais disponível. Fale com o buffet.', 404);
async function empresaDoLink(tx: DbExecutor, token: string) {
  await exigirInstalada(tx);
  // Titular que pediu a exclusão (132): o link não abre mais.
  const com132 = (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.whatsapp_atendimento_oportunidades') IS NOT NULL AS ok")).rows[0]?.ok;
  const r = TOKEN.test(token) ? (await tx.query<{ e: string; v: string }>(`SELECT l.empresa_id::text AS e,l.visita_id::text AS v FROM visita_links l JOIN visitas v ON v.id=l.visita_id JOIN empresas em ON em.id=l.empresa_id
      WHERE l.token_hash=$1 AND em.status='ATIVA' AND greatest(v.data,v.nova_data)+${DIAS_LINK_ABERTO} >= (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date
        ${com132 ? 'AND NOT EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades w WHERE w.contato_id=v.contato_id AND w.anonimizado_em IS NOT NULL)' : ''}`, [sha(token)])).rows[0] : undefined;
  return r ?? linkInvalido();
}

/** O que a página da família mostra. O recado e a sugestão são do buffet; nada identifica a família. */
function paraFamilia(v: VisitaLida, agora: Agora, buffet: string, unidade: string) {
  const situacao = real(v, agora), nova = situacao === 'OUTRO_HORARIO' || situacao === 'TROCA_PEDIDA';
  return { buffet, unidade, tipo: v.tipo, situacao, data: v.data, inicio: v.inicio, fim: v.fim, pessoas: v.pessoas, novoHorario: nova ? { data: v.novaData!, inicio: v.novaInicio!, fim: v.novaFim! } : null,
    /** Visita confirmada continua valendo no horário antigo até o novo ser aceito (regra 18). */
    valeOAtual: v.situacao === 'CONFIRMADA' && v.cartaoAberto, recado: v.recado, revisao: v.revisao,
    pode: { aceitar: situacao === 'OUTRO_HORARIO', trocar: podeTrocar(v, agora), cancelar: ['AGUARDANDO', 'OUTRO_HORARIO', 'CONFIRMADA', 'TROCA_PEDIDA'].includes(situacao) && !passou(agora, v) } };
}
const podeTrocar = (v: VisitaLida, agora: Agora) => v.cartaoAberto && (v.situacao === 'PEDIDA' || (v.situacao === 'CONFIRMADA' && !passou(agora, v)));
async function paginaDaFamilia(tx: DbExecutor, empresaId: string, visitaId: string) {
  const [v] = await lerVisitas(tx, empresaId, 'v.id=$2::uuid', [visitaId]);
  const buffet = (await tx.query<{ nome: string }>('SELECT nome FROM empresas WHERE id=$1::uuid', [empresaId])).rows[0].nome;
  return paraFamilia(v, await lerAgora(tx), buffet, (await unidades(tx, empresaId)).find(u => u.id === v.unidadeId)?.nome ?? '');
}

/** Só lê: abrir o link não muda nada. */
export async function consultarPedido(tx: DbExecutor, token: string) {
  const { e, v } = await empresaDoLink(tx, token);
  return paginaDaFamilia(tx, e, v);
}
/** Horários para a família trocar, sem contar a vaga que ela mesma segura. */
export async function horariosParaTrocar(tx: DbExecutor, token: string) {
  const { e, v: id } = await empresaDoLink(tx, token), [v] = await lerVisitas(tx, e, 'v.id=$2::uuid', [id]), agora = await lerAgora(tx);
  const c = await lerConfiguracao(tx, e, v.unidadeId, v.tipo);
  if (!c?.ativa || !podeTrocar(v, agora)) return { horarios: [] };
  const { de, ate } = janela(c, agora);
  return { horarios: horariosLivres(c, agora, await lerOcupacao(tx, e, c, de, ate, v.id)).filter(h => !mesmoDaFamilia(v, real(v, agora), h)) };
}

export async function comandarPelaFamilia(tx: DbExecutor, token: string, entrada: unknown) {
  const i = comandoFamiliaSchema.parse(entrada), { e, v: id } = await empresaDoLink(tx, token);
  await travarConfiguracaoAgenda(tx, e, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
  const v = await travarVisita(tx, e, id, i.revisao), agora = await lerAgora(tx), situacao = real(v, agora);
  if (i.acao === 'cancelar') {
    if (!paraFamilia(v, agora, '', '').pode.cancelar) recusar('VISITA_MUDOU', MSG_MUDOU);
    await gravar(tx, v, null, { situacao: 'CANCELADA', encerradaPor: 'FAMILIA', venceEm: null, avisoPendente: false, funilPendente: false, recado: null }, true);
    if (v.situacao === 'CONFIRMADA') await retomarContato(tx, v, v.recebidaPor, agora, 'A família cancelou a visita.');
  } else if (i.acao === 'trocar') {
    if (!podeTrocar(v, agora)) recusar('VISITA_MUDOU', MSG_MUDOU);
    const c = await configuracaoDe(tx, v);
    if (!c.ativa) recusar('VISITA_INDISPONIVEL', 'As visitas não estão disponíveis.', 404);
    if (mesmoDaFamilia(v, situacao, i)) recusar('MESMO_HORARIO', 'Este já é o seu horário. Escolha outro.');
    const h = await exigirLivreNaGrade(tx, e, c, agora, i, false, v.id), prazo = prazoDeResposta(agora, h);
    if (v.situacao === 'PEDIDA') await gravar(tx, v, null, { data: h.data, inicio: h.inicio, fim: h.fim, venceEm: prazo, avisoPendente: false, recado: null }, true);
    else await gravar(tx, v, null, { novaData: h.data, novaInicio: h.inicio, novaFim: h.fim, novaPor: 'FAMILIA', novaVenceEm: prazo, novaAcaoId: null, avisoPendente: false, recado: null });
  } else {
    if (situacao !== 'OUTRO_HORARIO') recusar('VISITA_MUDOU', MSG_MUDOU);
    const h = { data: v.novaData!, inicio: v.novaInicio!, fim: v.novaFim! };
    await exigirSemImpedimento(tx, e, await configuracaoDe(tx, v), agora, h, v.id, true);
    await gravar(tx, v, null, { situacao: 'CONFIRMADA', data: h.data, inicio: h.inicio, fim: h.fim, venceEm: null, avisoPendente: false, recado: null }, true);
    // Quem sugeriu o horário responde pela próxima ação, e só vale se o cartão continua como essa pessoa viu. Ação combinada ou concluída depois fica como está.
    const usuarioId = v.atualizadaPor ?? v.recebidaPor, aberta = noFunil(v) ? (await acaoAberta(tx, e, v.alvo))?.id ?? null : null;
    if (!usuarioId || !v.recebidaPor || aberta !== v.novaAcaoId) await marcarFunilPendente(tx, v);
    else await tentarNoFunil(tx, v, () => agendarVisita(tx, v, h, { usuarioId, recebidaPor: v.recebidaPor!, esperada: aberta }));
  }
  await auditar(tx, `VISITA_FAMILIA_${i.acao.toUpperCase()}`, v.id, null, { empresaId: e, ...i });
  return paginaDaFamilia(tx, e, v.id);
}

// ---- Gravação e funil -------------------------------------------------------------------------------------------------------------------

async function travarVisita(tx: DbExecutor, empresaId: string, id: string, revisao: number | null) {
  const escopo = (await tx.query<{ u: string | null; t: TipoVisita }>('SELECT estabelecimento_id::text AS u,tipo AS t FROM visitas WHERE empresa_id=$1::uuid AND id=$2::uuid', [empresaId, id])).rows[0];
  if (!escopo) return naoEncontrado('Visita não encontrada.');
  await travarVagas(tx, empresaId, escopo.u, escopo.t);
  const [v] = await lerVisitas(tx, empresaId, 'v.id=$2::uuid', [id], true);
  if (revisao !== null && v.revisao !== revisao) recusar('VISITA_MUDOU', MSG_MUDOU);
  return v;
}

type Mudanca = Partial<Pick<VisitaLida, 'situacao' | 'data' | 'inicio' | 'fim' | 'venceEm' | 'recebidaPor' | 'recado' | 'encerradaPor' | 'resultado' | 'avisoPendente' | 'novaData' | 'novaInicio' | 'novaFim' | 'novaPor' | 'novaVenceEm' | 'novaAcaoId' | 'funilPendente'>>;
const SEM_NOVA = { novaData: null, novaInicio: null, novaFim: null, novaPor: null, novaVenceEm: null, novaAcaoId: null };
/** Grava a visita inteira, já travada e conferida pela revisão: o que não está em `m` fica como foi lido. */
async function gravar(tx: DbExecutor, v: VisitaLida, usuarioId: string | null, m: Mudanca, limparNova = false) {
  const n = { ...v, ...(limparNova ? SEM_NOVA : {}), ...m };
  await tx.query(`UPDATE visitas SET situacao=$4,data=$5::date,inicio=$6::time,fim=$7::time,vence_em=$8::timestamptz,recebida_por=$9::uuid,recado=$10,encerrada_por=$11,resultado=$12,aviso_pendente=$13,
      nova_data=$14::date,nova_inicio=$15::time,nova_fim=$16::time,nova_por=$17,nova_vence_em=$18::timestamptz,nova_acao_id=$19::uuid,funil_pendente=$20,revisao=revisao+1,atualizada_em=clock_timestamp(),atualizada_por=coalesce($3::uuid,atualizada_por)
    WHERE empresa_id=$1::uuid AND id=$2::uuid`,
    [v.empresaId, v.id, usuarioId, n.situacao, n.data, n.inicio, n.fim, n.venceEm?.toISOString() ?? null, n.recebidaPor, n.recado, n.encerradaPor, n.resultado, n.avisoPendente,
      n.novaData, n.novaInicio, n.novaFim, n.novaPor, n.novaVenceEm?.toISOString() ?? null, n.novaAcaoId, n.funilPendente]);
}

const noFunil = (v: VisitaLida) => etapaDoEstado(v.cartaoStatus, v.alvo.tipo === 'CONTATO') !== null;
const marcarFunilPendente = (tx: DbExecutor, v: Pick<VisitaLida, 'id' | 'empresaId'>) => tx.query('UPDATE visitas SET funil_pendente=true WHERE empresa_id=$1::uuid AND id=$2::uuid', [v.empresaId, v.id]);
/** A família não pode ficar presa a uma regra do funil (pessoa que saiu, cartão que mudou): a visita segue e o painel mostra a pendência. Erro
 *  que não é regra de negócio desfaz tudo. */
async function tentarNoFunil(tx: DbExecutor, v: VisitaLida, trabalho: () => Promise<unknown>) {
  await tx.query('SAVEPOINT visita_funil');
  try { await trabalho(); } catch (erro) {
    const status = (erro as { httpStatus?: unknown } | null)?.httpStatus;
    if (typeof status !== 'number' || status >= 500) throw erro;
    await tx.query('ROLLBACK TO SAVEPOINT visita_funil');
    await marcarFunilPendente(tx, v);
  }
  await tx.query('RELEASE SAVEPOINT visita_funil');
}

const dataBr = (d: string) => d.split('-').reverse().join('/');
/** Próxima ação "Visita" no cartão, no dia da visita, no lugar de `esperada`. Venda já fechada não tem próxima ação. */
async function agendarVisita(tx: DbExecutor, v: Pick<VisitaLida, 'id' | 'empresaId' | 'tipo' | 'alvo' | 'cartaoStatus'>, h: Horario, q: { usuarioId: string; recebidaPor: string; esperada: string | null }) {
  await exigirResponsavel(tx, v.empresaId, q.recebidaPor);
  let acaoId: string | null = null;
  if (noFunil(v as VisitaLida)) {
    acaoId = (await executarOportunidade(tx, v.empresaId, q.usuarioId, { acao: 'agendar', alvo: v.alvo, esperada: q.esperada, proxima: { tipo: 'Visita', data: h.data, responsavelId: q.recebidaPor,
      observacao: `${v.tipo === 'VISITA' ? 'Visita' : 'Degustação'} marcada: ${dataBr(h.data)}, ${h.inicio}.` } }, true, undefined, { manterResponsavelDoAlvo: true }) as { id: string }).id;
  }
  await tx.query('UPDATE visitas SET acao_id=$3::uuid,funil_pendente=false WHERE empresa_id=$1::uuid AND id=$2::uuid', [v.empresaId, v.id, acaoId]);
}

type Proxima = { tipo: 'Ligar' | 'WhatsApp' | 'Enviar proposta'; data: string; observacao: string };
/** Próxima ação depois da visita. Ação aberta que não é a desta visita foi combinada por alguém: fica como está. */
async function proximaAcao(tx: DbExecutor, v: VisitaLida, usuarioId: string, proxima: Proxima) {
  if (!noFunil(v)) return;
  const aberta = await acaoAberta(tx, v.empresaId, v.alvo);
  if (aberta && aberta.id !== v.acaoId) return;
  await executarOportunidade(tx, v.empresaId, usuarioId, { acao: 'agendar', alvo: v.alvo, esperada: aberta?.id ?? null, proxima: { ...proxima, responsavelId: await responsavelAtivo(tx, v, usuarioId) } }, true, undefined, { manterResponsavelDoAlvo: true });
}
/** Quem recebeu a família; se saiu da equipe, quem está respondendo agora. */
async function responsavelAtivo(tx: DbExecutor, v: VisitaLida, usuarioId: string) {
  if (!v.recebidaPor) return usuarioId;
  try { await exigirResponsavel(tx, v.empresaId, v.recebidaPor); return v.recebidaPor; } catch { return usuarioId; }
}
const retomarContato = (tx: DbExecutor, v: VisitaLida, usuarioId: string | null, agora: Agora, observacao: string) =>
  usuarioId ? tentarNoFunil(tx, v, () => proximaAcao(tx, v, usuarioId, { tipo: 'WhatsApp', data: agora.data, observacao })) : Promise.resolve();

// ---- Painel -----------------------------------------------------------------------------------------------------------------------------

const EM_ABERTO = `(v.aviso_pendente OR v.funil_pendente OR (v.situacao='REALIZADA' AND v.resultado IS NULL) OR (v.situacao IN ('PEDIDA','CONFIRMADA') AND ${CARTAO}))`;
export async function listarVisitas(tx: DbExecutor, empresaId: string, podeEditar: boolean) {
  await exigirInstalada(tx);
  const agora = await lerAgora(tx), configuracoes = await lerConfiguracoes(tx, empresaId);
  // O que ainda pede resposta vem inteiro; o corte vale só para o histórico. A lista sai em ordem de data.
  const lidas = (await lerVisitas(tx, empresaId, `NOT ${EM_ABERTO} AND v.data >= $2::date-60 ORDER BY v.data DESC,v.inicio DESC,v.id DESC LIMIT 500`, [agora.data]))
    .concat(await lerVisitas(tx, empresaId, EM_ABERTO)).sort((x, y) => `${x.data} ${x.inicio} ${x.id}` < `${y.data} ${y.inicio} ${y.id}` ? -1 : 1);
  // Regra 8: a festa entrou depois. Lê as festas uma vez por unidade, só dos dias com visita confirmada pela frente.
  const futuras = lidas.filter(v => v.situacao === 'CONFIRMADA' && !passou(agora, v)), festas = new Map<string | null, Intervalo[]>();
  for (const u of new Set(futuras.map(v => v.unidadeId))) {
    const datas = futuras.filter(v => v.unidadeId === u).map(v => v.data).sort();
    festas.set(u, await festasComVizinhas(tx, empresaId, u, datas[0], datas[datas.length - 1]));
  }
  // Regra 12: a mesma família com mais de um pedido ou visita pela frente. As ativas vêm todas em EM_ABERTO.
  const ativa = (v: VisitaLida) => ['AGUARDANDO', 'OUTRO_HORARIO', 'TROCA_PEDIDA'].includes(real(v, agora)) || (real(v, agora) === 'CONFIRMADA' && !passou(agora, v));
  const chaves = (v: VisitaLida) => new Set(v.telefones.map(n => chaveTravaTelefone(empresaId, n))), porTelefone = new Map<string, number>();
  for (const v of lidas.filter(ativa)) for (const k of chaves(v)) porTelefone.set(k, (porTelefone.get(k) ?? 0) + 1);
  const itens = lidas.map(v => {
    const situacao = real(v, agora), c = configuracoes.find(x => x.unidadeId === v.unidadeId && x.tipo === v.tipo);
    const conflitoComFesta = futuras.includes(v) && !!c && impedimento(c, v, { festas: festas.get(v.unidadeId) ?? [], bloqueios: [], visitas: [] }) === 'FESTA';
    const comoFoi = v.situacao === 'CONFIRMADA' && v.cartaoAberto && passou(agora, v), falta = v.situacao === 'REALIZADA' && v.resultado === null;
    const semResposta = v.situacao === 'PEDIDA' && situacao === 'NAO_MARCADA' && v.cartaoAberto;
    return { id: v.id, unidadeId: v.unidadeId, tipo: v.tipo, origem: v.origem, situacao, data: v.data, inicio: v.inicio, fim: v.fim, pessoas: v.pessoas, festaData: v.festaData, festaConvidados: v.festaConvidados,
      novoHorario: situacao === 'OUTRO_HORARIO' || situacao === 'TROCA_PEDIDA' ? { data: v.novaData!, inicio: v.novaInicio!, fim: v.novaFim! } : null, responderAte: situacao === 'AGUARDANDO' ? v.venceEm : situacao === 'TROCA_PEDIDA' ? v.novaVenceEm : null,
      jaTemVisita: ativa(v) && [...chaves(v)].some(k => porTelefone.get(k)! > 1), conflitoComFesta, comoFoi, semResposta, funilPendente: v.funilPendente && noFunil(v), avisoPendente: v.avisoPendente, recado: v.recado, resultado: v.resultado, encerradaPor: v.encerradaPor, recebidaPor: v.recebidaPor, revisao: v.revisao, alvo: v.alvo, nome: v.nome,
      ...(podeEditar ? { telefone: v.telefone } : {}), criadaEm: v.criadaEm,
      precisa: situacao === 'AGUARDANDO' || situacao === 'TROCA_PEDIDA' || conflitoComFesta || comoFoi || falta || semResposta || v.avisoPendente || (v.funilPendente && noFunil(v)) };
  });
  return { hoje: agora.data, itens, precisam: itens.filter(i => i.precisa).length };
}

/** Uma visita com a próxima ação aberta do cartão, para a tela avisar que ela será trocada (regra 15). */
export async function detalharVisita(tx: DbExecutor, empresaId: string, id: string) {
  await exigirInstalada(tx);
  const [v] = await lerVisitas(tx, empresaId, 'v.id=$2::uuid', [id]);
  if (!v) return naoEncontrado('Visita não encontrada.');
  return { id: v.id, revisao: v.revisao, alvo: v.alvo, acaoAberta: await proximaDoAlvo(tx, empresaId, v.alvo) };
}
async function proximaDoAlvo(tx: DbExecutor, empresaId: string, alvo: Alvo) {
  return (await tx.query<{ id: string; tipo: string; data: string }>(`SELECT id::text AS id,tipo,data::text AS data FROM oportunidades_acoes WHERE empresa_id=$1::uuid AND ${alvo.tipo === 'CONTATO' ? 'contato_id' : 'fechamento_id'}=$2::uuid AND encerrada_em IS NULL`,
    [empresaId, alvo.id])).rows[0] ?? null;
}

async function marcar(tx: DbExecutor, g: Gestor, i: Extract<ComandoVisita, { acao: 'marcar' }>) {
  await travarVagas(tx, g.empresaId, i.unidadeId, i.tipo);
  const { recebidaPor, acaoEsperada, ...pedido } = i, hash = hashDoPedido(pedido);
  const anterior = await pedidoRepetido(tx, g.empresaId, i.chave, hash);
  if (anterior) return { id: anterior, repetido: true };
  const c = await configuracaoDe(tx, { empresaId: g.empresaId, unidadeId: i.unidadeId, tipo: i.tipo }), agora = await lerAgora(tx);
  const h = await exigirLivreNaGrade(tx, g.empresaId, c, agora, i, true);
  let cartao: NovaVisita['cartao'];
  if ('alvo' in i.quem) {
    const { tipo, id } = i.quem.alvo;
    if (!(await tx.query(`SELECT 1 FROM ${tipo === 'CONTATO' ? 'marketing_contatos' : 'fechamentos'} WHERE empresa_id=$1::uuid AND id=$2::uuid`, [g.empresaId, id])).rows.length) naoEncontrado();
    if (tipo === 'CONTATO') await exigirContatoEditavel(tx, id);
    cartao = tipo === 'CONTATO' ? { contatoId: id } : { fechamentoId: id };
  } else {
    await travarTelefone(tx, g.empresaId, i.quem.telefone);
    cartao = await cartaoDoTelefone(tx, g.empresaId, i.quem.telefone) ?? await criarContato(tx, g.empresaId, i.unidadeId, i.quem.canal, { ...i.quem, chave: i.chave });
  }
  const id = await inserirVisita(tx, { empresaId: g.empresaId, unidadeId: i.unidadeId, tipo: i.tipo, origem: 'EQUIPE', cartao, h, pessoas: i.pessoas, venceEm: null, chave: i.chave, pedidoHash: hash, usuarioId: g.usuarioId });
  const [v] = await lerVisitas(tx, g.empresaId, 'v.id=$2::uuid', [id]);
  if (!v.cartaoAberto) recusar('CARTAO_ENCERRADO', 'Esta oportunidade já foi encerrada. Atualize a tela.');
  await exigirTelefoneLivre(tx, v);
  await tx.query('UPDATE visitas SET recebida_por=$3::uuid WHERE empresa_id=$1::uuid AND id=$2::uuid', [g.empresaId, id, recebidaPor]);
  await agendarVisita(tx, v, h, { usuarioId: g.usuarioId, recebidaPor, esperada: acaoEsperada });
  await auditar(tx, 'VISITA_MARCADA', id, g.usuarioId, { empresaId: g.empresaId, ...h, tipo: i.tipo });
  return { id, repetido: false };
}

async function confirmar(tx: DbExecutor, g: Gestor, v: VisitaLida, agora: Agora, h: Horario, funil: { recebidaPor: string; acaoEsperada: string | null }, recado?: string, avisar = true) {
  await exigirSemImpedimento(tx, g.empresaId, await configuracaoDe(tx, v), agora, h, v.id);
  await exigirTelefoneLivre(tx, v);
  await gravar(tx, v, g.usuarioId, { situacao: 'CONFIRMADA', data: h.data, inicio: h.inicio, fim: h.fim, venceEm: null, recebidaPor: funil.recebidaPor, recado: recado ?? null, avisoPendente: avisar }, true);
  await agendarVisita(tx, v, h, { usuarioId: g.usuarioId, recebidaPor: funil.recebidaPor, esperada: funil.acaoEsperada });
}

/** Comandos do painel, com o tenant comprovado e a empresa travada. */
export async function comandarVisita(tx: DbExecutor, g: Gestor, entrada: unknown): Promise<{ id: string; repetido?: boolean; token?: string }> {
  const i = comandoVisitaSchema.parse(entrada);
  await exigirInstalada(tx);
  await travarConfiguracaoAgenda(tx, g.empresaId, { modo: 'COMPARTILHADA', linha: 'JA_TRAVADA' });
  if (i.acao === 'marcar') return marcar(tx, g, i);
  const v = await travarVisita(tx, g.empresaId, i.id, i.acao === 'link' ? null : i.revisao), agora = await lerAgora(tx), situacao = real(v, agora);
  const exigir = (vale: boolean) => { if (!vale) recusar('VISITA_MUDOU', MSG_MUDOU); };
  const atual: Horario = { data: v.data, inicio: v.inicio, fim: v.fim };
  let token: string | undefined;
  switch (i.acao) {
    case 'aprovar':
      if (v.situacao === 'PEDIDA' && situacao === 'NAO_MARCADA') recusar('VISITA_VENCIDA', 'O prazo deste pedido acabou e a família já viu que não está marcado. Ofereça um horário.');
      exigir(situacao === 'AGUARDANDO' || situacao === 'TROCA_PEDIDA');
      await confirmar(tx, g, v, agora, situacao === 'TROCA_PEDIDA' ? { data: v.novaData!, inicio: v.novaInicio!, fim: v.novaFim! } : atual, i);
      break;
    case 'sugerir': {
      exigir(v.cartaoAberto && (v.situacao === 'PEDIDA' || v.situacao === 'CONFIRMADA') && !(v.situacao === 'CONFIRMADA' && passou(agora, v)));
      const h = await exigirLivreNaGrade(tx, g.empresaId, await configuracaoDe(tx, v), agora, i, true, v.id);
      exigirOutroHorario(v, h);
      if (i.combinado) { await confirmar(tx, g, v, agora, h, i, i.recado, false); break; }
      const prazo = prazoDeResposta(agora, h);
      if (prazo.getTime() <= agora.epoch) recusar('HORARIO_PROXIMO', 'Falta pouco para este horário. Combine com a família e marque "Já combinei".');
      await exigirResponsavel(tx, g.empresaId, i.recebidaPor);
      await exigirTelefoneLivre(tx, v);
      // A ação que a tela mostrou é a que a família poderá trocar ao aceitar.
      if (noFunil(v) && ((await acaoAberta(tx, g.empresaId, v.alvo))?.id ?? null) !== i.acaoEsperada) conflito('A próxima ação mudou. Atualize a tela antes de salvar.');
      await gravar(tx, v, g.usuarioId, { novaData: h.data, novaInicio: h.inicio, novaFim: h.fim, novaPor: 'BUFFET', novaVenceEm: prazo, novaAcaoId: noFunil(v) ? i.acaoEsperada : null, recebidaPor: i.recebidaPor, recado: i.recado ?? null, avisoPendente: true });
      break;
    }
    case 'recusar':
      // Troca pedida numa visita confirmada: recusa só a troca, e o horário antigo continua valendo.
      if (situacao === 'TROCA_PEDIDA') await gravar(tx, v, g.usuarioId, { recado: i.recado ?? null, avisoPendente: true }, true);
      else { exigir(v.situacao === 'PEDIDA'); await gravar(tx, v, g.usuarioId, { situacao: 'RECUSADA', encerradaPor: 'BUFFET', venceEm: null, recado: i.recado ?? null, avisoPendente: true }, true); }
      break;
    case 'cancelar':
      exigir(v.situacao === 'CONFIRMADA' && !passou(agora, v));
      await gravar(tx, v, g.usuarioId, { situacao: 'CANCELADA', encerradaPor: 'BUFFET', recado: i.recado ?? null, avisoPendente: true, funilPendente: false }, true);
      if (v.cartaoAberto) await proximaAcao(tx, v, g.usuarioId, { tipo: 'WhatsApp', data: agora.data, observacao: 'Visita cancelada pelo buffet. Avisar a família.' });
      break;
    case 'compareceu':
      exigir(v.situacao === 'CONFIRMADA' && v.cartaoAberto && passou(agora, v));
      await gravar(tx, v, g.usuarioId, { situacao: 'REALIZADA', avisoPendente: false, funilPendente: false }, true);
      if (noFunil(v) && v.acaoId && (await acaoAberta(tx, g.empresaId, v.alvo))?.id === v.acaoId)
        await executarOportunidade(tx, g.empresaId, g.usuarioId, { acao: 'concluir', alvo: v.alvo, esperada: v.acaoId }, g.gestao, g.membershipId);
      break;
    case 'fechou': case 'pensando': case 'nao-fechou':
      exigir(v.situacao === 'REALIZADA' && v.resultado === null);
      await gravar(tx, v, g.usuarioId, { resultado: i.acao === 'fechou' ? 'FECHOU' : i.acao === 'pensando' ? 'PENSANDO' : 'NAO_FECHOU' });
      if (i.acao === 'nao-fechou') { await perder(tx, g, v, i.perda); break; }
      if (i.acao === 'pensando' && i.data < agora.data) recusar('DATA_INVALIDA', 'Escolha hoje ou um dia à frente.', 400);
      // "Fechou" é a palavra da família. A venda continua contando só com contrato e sinal.
      await proximaAcao(tx, v, g.usuarioId, i.acao === 'fechou' ? { tipo: 'Enviar proposta', data: agora.data, observacao: 'A família visitou e quer fechar.' }
        : { tipo: i.contato, data: i.data, observacao: 'A família visitou e ainda está pensando.' });
      break;
    case 'faltou':
      exigir(v.situacao === 'CONFIRMADA' && v.cartaoAberto && passou(agora, v));
      await gravar(tx, v, g.usuarioId, { situacao: 'FALTOU', resultado: i.depois === 'ENCERRAR' ? 'ENCERRADA' : 'OUTRO_HORARIO', avisoPendente: false, funilPendente: false }, true);
      if (i.depois === 'ENCERRAR') await perder(tx, g, v, { motivo: MOTIVO_FALTOU });
      else await proximaAcao(tx, v, g.usuarioId, { tipo: 'WhatsApp', data: agora.data, observacao: 'A família faltou à visita. Oferecer outro horário.' });
      break;
    case 'avisada':
      exigir(v.avisoPendente);
      await gravar(tx, v, g.usuarioId, { avisoPendente: false });
      await tx.query('UPDATE visitas SET avisada_em=clock_timestamp() WHERE empresa_id=$1::uuid AND id=$2::uuid', [g.empresaId, v.id]);
      break;
    case 'funil-trocar':
      exigir(v.funilPendente && v.situacao === 'CONFIRMADA' && v.cartaoAberto && !passou(agora, v));
      await gravar(tx, v, g.usuarioId, { recebidaPor: i.recebidaPor, funilPendente: false });
      await agendarVisita(tx, v, atual, { usuarioId: g.usuarioId, recebidaPor: i.recebidaPor, esperada: i.acaoEsperada });
      break;
    case 'funil-manter':
      exigir(v.funilPendente);
      await gravar(tx, v, g.usuarioId, { funilPendente: false });
      break;
    case 'link':
      // Cada mensagem leva um link novo; os anteriores continuam abrindo. Guarda os 20 últimos e o primeiro, que é o da família.
      token = randomBytes(32).toString('base64url');
      await gravarLink(tx, g.empresaId, v.id, token);
      await tx.query('DELETE FROM visita_links WHERE visita_id=$1::uuid AND token_hash NOT IN ((SELECT token_hash FROM visita_links WHERE visita_id=$1::uuid ORDER BY criado_em DESC,token_hash LIMIT 20) UNION (SELECT token_hash FROM visita_links WHERE visita_id=$1::uuid ORDER BY criado_em,token_hash LIMIT 1))', [v.id]);
      break;
  }
  await auditar(tx, `VISITA_${i.acao.toUpperCase().replace('-', '_')}`, v.id, g.usuarioId, { empresaId: g.empresaId, de: situacao, ...atual });
  return { id: v.id, ...(token ? { token } : {}) };
}

/** Perda pelas regras do funil: numa negociação aberta, só a Gestão. */
async function perder(tx: DbExecutor, g: Gestor, v: VisitaLida, perda: Extract<ComandoVisita, { acao: 'nao-fechou' }>['perda']) {
  if (!noFunil(v)) return;
  await executarOportunidade(tx, g.empresaId, g.usuarioId, { acao: 'perder', alvo: v.alvo, esperada: (await acaoAberta(tx, g.empresaId, v.alvo))?.id ?? null, perda }, g.gestao, g.membershipId);
}
