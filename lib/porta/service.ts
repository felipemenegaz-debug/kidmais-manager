import { createHash } from 'node:crypto';
import { withTransacaoLeitura, withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { consultarSessao, type SessaoAdmin } from '../autenticacao/service';
import { provarTenant, provarTenantParaLeitura, revalidarTenant } from '../saas/provar-tenant';
import { lerEstadoComercial } from '../assinatura/estado';
import { registrarAuditoria } from '../clientes/repositories/auditoria.repository';
import { flagLigada, type Ambiente } from '../config/ler.ts';
import { validarAmbienteFesta } from '../festas/ambiente';
import type { Familia } from '../convites/familias-domain';
import { montarListaPorta, type RespostaLida } from '../convites/lista-porta';
import { ATRASO_MAXIMO_S, contar, contratadosDoSnapshot, DESFAZER_SEM_MOTIVO_S, idadeTravada, janelaDaPorta, REGRA_SUGERIDA, repetidas, situacaoDaPorta, type LimiteTipo, type Marcacao, type Regra } from './domain';
import { comandoPortaSchema, salvarRegraSchema, type ComandoPorta } from './schema';

/**
 * Porta da festa (187, F1a): chegada dos convidados. Mesma ordem dos outros serviços da festa: sessão → empresa comprovada → 503 sem a
 * 187 → capacidade → situação comercial → posse da festa → ação.
 *
 * - A leitura se repete a cada 15 s em cada aparelho: roda numa transação só de leitura e NÃO trava contrato, festa nem convite.
 * - Cada marcação é uma linha com id do aparelho: dois aparelhos somam e o reenvio grava uma vez. Nada na festa, no contrato, no convite ou
 *   na resposta da família muda.
 * - A resposta nunca leva valor, telefone, endereço, idade nem a chave que permite alterar a resposta do convite.
 */
export type Contexto = { token: string; requestId: string; userAgent: string | null; empresaSolicitada?: string | null };
type Prova = { empresaComprovada: string; membershipId: string };

export const MSG_PORTA_INDISPONIVEL = 'A porta da festa ainda não está disponível.';
export const MSG_REGRA_PENDENTE = 'A Gestão precisa confirmar quem não paga nesta festa antes da primeira chegada.';
export const MSG_REGRA_MUDOU = 'A regra foi alterada por outra pessoa. Atualize a tela.';
export const MSG_IDADE_MUDOU = 'A idade de quem não paga mudou nesta festa. Confira as crianças e marque de novo.';
export const MSG_IDADE_TRAVADA = 'Já há crianças marcadas com a idade atual. Desfaça essas chegadas, mude a idade e marque de novo.';
const MSG_ID_USADO = 'Esta marcação já foi usada com outros dados. Atualize a tela.';

/**
 * Recusa com código estável, para a fila do aparelho (F1b) decidir sem ler o texto: REGRA_PENDENTE se resolve depois e merece nova
 * tentativa; IDADE_MUDOU pede que a pessoa confira as crianças antes de reenviar; PORTA_FECHADA, ENVIO_VENCIDO, MARCACAO_JA_USADA e JA_DESFEITA não mudam com outra tentativa.
 */
export class PortaError extends Error {
  constructor(message: string, readonly code: 'INDISPONIVEL' | 'SEM_PERMISSAO' | 'CEDO_PARA_CONFERIR' | 'SEM_CHEGADAS' | 'CONTAGEM_MUDOU' | 'REPETIDA_ABERTA' | 'NADA_A_COBRAR' | 'JA_CONFERIDA' | 'CONFERENCIA_NAO_ENCONTRADA' | 'COM_RECEBIMENTO' | 'ACESSO_COMERCIAL' | 'FESTA_NAO_ENCONTRADA' | 'CONVIDADO_NAO_ENCONTRADO' | 'CHEGADA_NAO_ENCONTRADA' | 'LIMITE_ATINGIDO' | 'REGRA_PENDENTE' | 'REGRA_MUDOU' | 'IDADE_MUDOU' | 'IDADE_TRAVADA' | 'PORTA_FECHADA' | 'ENVIO_VENCIDO' | 'MARCACAO_JA_USADA' | 'JA_DESFEITA' | 'MOTIVO_OBRIGATORIO' | 'DADOS_INVALIDOS' | 'FESTA_CANCELADA', readonly httpStatus = 409) { super(message); }
}
export function exigirPorta(condicao: unknown, code: PortaError['code'], mensagem: string, status = 409): asserts condicao { if (!condicao) throw new PortaError(mensagem, code, status); }

export function portaLigada(env: Ambiente = process.env) { return flagLigada('PORTA_FESTA_ENABLED', env); }

/** Código da resposta do link geral: derivado da chave real, que permite alterar a resposta e nunca sai do servidor. */
const CODIGO_RESPOSTA = "left(encode(sha256(convert_to('porta:' || r.convite_id::text || ':' || r.chave::text, 'UTF8')), 'hex'), 32)";

async function exigirInstalada(tx: DbExecutor) {
  const ok = (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.festa_chegadas') IS NOT NULL AS ok")).rows[0]?.ok === true;
  exigirPorta(ok, 'INDISPONIVEL', MSG_PORTA_INDISPONIVEL, 503);
}
async function capacidades(tx: DbExecutor, t: Prova) {
  return (await tx.query<{ capacidade: string }>('SELECT capacidade FROM festa_membership_capacidades WHERE membership_id=$1 AND empresa_id=$2 AND revogado_em IS NULL',
    [t.membershipId, t.empresaComprovada])).rows.map(r => r.capacidade);
}
async function exigirAcesso(tx: DbExecutor, empresaId: string, escrever: boolean) {
  const { nivel } = (await lerEstadoComercial(tx, empresaId)).acesso;
  exigirPorta(nivel === 'COMPLETO' || (!escrever && nivel === 'SOMENTE_LEITURA'), 'ACESSO_COMERCIAL', 'O buffet precisa regularizar o acesso ao sistema.', 402);
  return nivel;
}

/** `pode` diz o que a escrita aceitaria agora: capacidade e acesso comercial completo. */
export const abrirLeitura = <T>(ctx: Contexto, fn: (tx: DbExecutor, t: Prova, pode: (c: 'FESTA_OPERAR' | 'FESTA_CORRIGIR') => boolean, caps: readonly string[]) => Promise<T>) => withTransacaoLeitura(async tx => {
  await validarAmbienteFesta(tx);
  const s = await consultarSessao(ctx.token, tx, false);
  const t = await provarTenantParaLeitura(tx, s, ctx.empresaSolicitada);
  await exigirInstalada(tx);
  const caps = await capacidades(tx, t);
  exigirPorta(caps.includes('FESTA_CONSULTAR'), 'SEM_PERMISSAO', 'Capacidade necessária: FESTA_CONSULTAR.', 403);
  const nivel = await exigirAcesso(tx, t.empresaComprovada, false);
  return fn(tx, t, c => nivel === 'COMPLETO' && caps.includes(c), caps);
});
export const abrirEscrita = <T>(ctx: Contexto, capacidade: 'FESTA_OPERAR' | 'FESTA_CORRIGIR', fn: (tx: DbExecutor, s: SessaoAdmin, t: Prova, caps: string[]) => Promise<T>, recusa = 'Somente a Gestão define quem não paga.') => withTransaction(async tx => {
  await validarAmbienteFesta(tx);
  const s = await consultarSessao(ctx.token, tx, true);
  const t = await provarTenant(tx, s, ctx.empresaSolicitada);
  await exigirInstalada(tx);
  const caps = await capacidades(tx, t);
  exigirPorta(caps.includes(capacidade), 'SEM_PERMISSAO', capacidade === 'FESTA_CORRIGIR' ? recusa : `Capacidade necessária: ${capacidade}.`, 403);
  await exigirAcesso(tx, t.empresaComprovada, true);
  const r = await fn(tx, s, t, caps);
  await revalidarTenant(tx, t);
  return r;
});

// ---- Regra "Quem não paga" -------------------------------------------------------------------------------------------------------------

type LinhaRegra = { crianca_gratis_meses: number | null; limite_tipo: LimiteTipo; limite_fixo: number | null; aniversariante_paga: boolean; familia_paga: boolean; baba_paga: boolean; revisao: number };
const COLUNAS_REGRA = 'crianca_gratis_meses, limite_tipo, limite_fixo, aniversariante_paga, familia_paga, baba_paga';
const daLinha = (l: LinhaRegra): Regra => ({ criancaGratisMeses: l.crianca_gratis_meses, limiteTipo: l.limite_tipo, limiteFixo: l.limite_fixo,
  aniversariantePaga: l.aniversariante_paga, familiaPaga: l.familia_paga, babaPaga: l.baba_paga });
const valores = (r: Regra) => [r.criancaGratisMeses, r.limiteTipo, r.limiteFixo, r.aniversariantePaga, r.familiaPaga, r.babaPaga];
const soRegra = (r: Regra): Regra => ({ criancaGratisMeses: r.criancaGratisMeses, limiteTipo: r.limiteTipo, limiteFixo: r.limiteFixo,
  aniversariantePaga: r.aniversariantePaga, familiaPaga: r.familiaPaga, babaPaga: r.babaPaga });

async function regraDaEmpresa(tx: DbExecutor, empresaId: string) {
  return (await tx.query<LinhaRegra>(`SELECT ${COLUNAS_REGRA}, revisao FROM porta_regras_empresa WHERE empresa_id=$1::uuid ORDER BY revisao DESC LIMIT 1`, [empresaId])).rows[0] ?? null;
}
function auditar(tx: DbExecutor, s: SessaoAdmin, ctx: Contexto, acao: string, tipo: string, id: string, antes: Regra | null, depois: Regra) {
  return registrarAuditoria({ atorTipo: 'USUARIO', usuarioId: s.usuario_id, acao, entidadeTipo: tipo, entidadeId: id, dadosAntes: antes, dadosDepois: depois,
    justificativa: 'Quem não paga na porta da festa', origem: 'FESTA', requestId: ctx.requestId, userAgent: ctx.userAgent }, tx);
}

export async function consultarRegraDaEmpresa(ctx: Contexto) {
  return abrirLeitura(ctx, async (tx, t, pode) => {
    const l = await regraDaEmpresa(tx, t.empresaComprovada);
    return { regra: l ? daLinha(l) : REGRA_SUGERIDA, revisao: l?.revisao ?? 0, salva: !!l, podeEditar: pode('FESTA_CORRIGIR') };
  });
}

/** Cada gravação é uma versão nova: contrato feito antes continua com a versão da época dele, ou pede a confirmação da Gestão se não havia. */
export async function salvarRegraDaEmpresa(raw: unknown, ctx: Contexto) {
  const i = salvarRegraSchema.parse(raw), regra = soRegra(i);
  return abrirEscrita(ctx, 'FESTA_CORRIGIR', async (tx, s, t) => {
    // provarTenant já travou a empresa: duas gravações da regra da mesma empresa não correm juntas.
    const antes = await regraDaEmpresa(tx, t.empresaComprovada);
    exigirPorta((antes?.revisao ?? 0) === i.revisao, 'REGRA_MUDOU', MSG_REGRA_MUDOU);
    const revisao = i.revisao + 1;
    await tx.query(`INSERT INTO porta_regras_empresa (empresa_id, revisao, atualizado_por, ${COLUNAS_REGRA}) VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9)`,
      [t.empresaComprovada, revisao, s.usuario_id, ...valores(regra)]);
    await auditar(tx, s, ctx, 'PORTA_REGRA_EMPRESA_SALVA', 'EMPRESA', t.empresaComprovada, antes ? daLinha(antes) : null, regra);
    return { regra, revisao, salva: true, podeEditar: true };
  });
}

type RegraDaFesta = { situacao: 'CONFIRMADA' | 'AUTOMATICA' | 'PENDENTE'; regra: Regra; revisao: number };
/**
 * CONFIRMADA: gravada na festa. AUTOMATICA: vale a versão da regra do buffet que existia quando o contrato foi feito; é copiada na
 * primeira chegada.
 * PENDENTE: contrato anterior à regra, contrato importado (o documento antigo pode dizer outra coisa) ou buffet sem regra; `regra` é só a
 * sugestão para a Gestão confirmar.
 */
export async function regraDaFesta(tx: DbExecutor, empresaId: string, festaId: string): Promise<RegraDaFesta> {
  const propria = (await tx.query<LinhaRegra>(`SELECT ${COLUNAS_REGRA}, revisao FROM festa_porta_regras WHERE festa_id=$1::uuid AND empresa_id=$2::uuid`, [festaId, empresaId])).rows[0];
  if (propria) return { situacao: 'CONFIRMADA', regra: daLinha(propria), revisao: propria.revisao };
  const daEpoca = (await tx.query<LinhaRegra>(`SELECT ${COLUNAS_REGRA}, e.revisao FROM festas f JOIN contratos co ON co.id=f.contrato_id JOIN fechamentos fe ON fe.id=co.fechamento_id
    JOIN porta_regras_empresa e ON e.empresa_id=fe.empresa_id AND e.atualizado_em <= co.criado_em
    WHERE f.id=$1::uuid AND fe.empresa_id=$2::uuid AND fe.origem_fechamento <> 'IMPORTACAO_HISTORICA' ORDER BY e.revisao DESC LIMIT 1`, [festaId, empresaId])).rows[0];
  if (daEpoca) return { situacao: 'AUTOMATICA', regra: daLinha(daEpoca), revisao: 0 };
  const atual = await regraDaEmpresa(tx, empresaId);
  return { situacao: 'PENDENTE', regra: atual ? daLinha(atual) : REGRA_SUGERIDA, revisao: 0 };
}

// ---- Festa, lista e chegadas ----------------------------------------------------------------------------------------------------------

export type LinhaFesta = { id: string; invalidada: boolean; cancelada: boolean; snapshot: unknown; aniversariante: string | null; salao: string | null; agora: Date };
/** Festa da empresa comprovada, sem travas. De outra empresa e inexistente respondem o mesmo 404. */
export async function festaNaPorta(tx: DbExecutor, empresaId: string, festaId: string, aceitaCancelada = false) {
  const f = (await tx.query<LinhaFesta>(`SELECT f.id, f.invalidada_em IS NOT NULL AS invalidada, co.status='CANCELADO' AS cancelada, v.snapshot,
      v.snapshot#>>'{aniversariante,nome}' AS aniversariante, s.nome AS salao, clock_timestamp() AS agora
    FROM festas f JOIN contratos co ON co.id=f.contrato_id JOIN fechamentos fe ON fe.id=co.fechamento_id AND fe.empresa_id=$2::uuid
    JOIN contrato_fluxos cf ON cf.contrato_id=co.id JOIN contrato_versoes v ON v.id=cf.versao_vigente_id
    LEFT JOIN agenda_saloes s ON s.id=fe.salao_id AND s.empresa_id=fe.empresa_id WHERE f.id=$1::uuid`, [festaId, empresaId])).rows[0];
  exigirPorta(f, 'FESTA_NAO_ENCONTRADA', 'Festa não encontrada.', 404);
  exigirPorta(aceitaCancelada || (!f.invalidada && !f.cancelada), 'FESTA_CANCELADA', 'Esta festa foi cancelada. A porta está fechada.');
  return f;
}
export async function conviteDaFesta(tx: DbExecutor, empresaId: string, festaId: string) {
  return (await tx.query<{ id: string }>('SELECT id FROM convites WHERE festa_id=$1::uuid AND empresa_id=$2::uuid', [festaId, empresaId])).rows[0]?.id ?? null;
}

type LinhaChegada = { id: string; tipo: Marcacao['tipo'] | 'DESFAZER'; familia_id: string | null; resposta_codigo: string | null; nome: string | null; adultos: number; criancas: number;
  criancas_gratis: number; babas: number; aniversariantes: number; desfaz_id: string | null; motivo: string | null; aparelho: string; marcado_em: Date; usuario_id: string };
export const chaveDa = (c: LinhaChegada) => c.familia_id ? `f:${c.familia_id}` : c.resposta_codigo ? `g:${c.resposta_codigo}` : null;
export async function lerChegadas(tx: DbExecutor, festaId: string) {
  const linhas = (await tx.query<LinhaChegada>(`SELECT id, tipo, familia_id, resposta_codigo, nome, adultos, criancas, criancas_gratis, babas, aniversariantes, desfaz_id, motivo, aparelho,
    marcado_em, usuario_id FROM festa_chegadas WHERE festa_id=$1::uuid ORDER BY marcado_em, recebido_em, id`, [festaId])).rows;
  const desfeitas = new Map(linhas.filter(l => l.desfaz_id).map(l => [l.desfaz_id!, l]));
  const marcacoes = linhas.filter((l): l is LinhaChegada & { tipo: Marcacao['tipo'] } => l.tipo !== 'DESFAZER');
  return { linhas: linhas.length, marcacoes, desfeitas, validas: marcacoes.filter(m => !desfeitas.has(m.id)) };
}
export const paraContar = (validas: Awaited<ReturnType<typeof lerChegadas>>['validas']): Marcacao[] => validas.map(m => ({
  tipo: m.tipo, adultos: m.adultos, criancas: m.criancas, criancasGratis: m.criancas_gratis, babas: m.babas, aniversariantes: m.aniversariantes }));
const contarValidas = (validas: Awaited<ReturnType<typeof lerChegadas>>['validas'], regra: Regra, snapshot: unknown) => contar(paraContar(validas), regra, contratadosDoSnapshot(snapshot));

/** Mesma lista da porta do convite (lib/convites/lista-porta.ts), lida sem travas e com o código derivado no lugar da chave. */
export async function lerLista(tx: DbExecutor, conviteId: string | null, contratados: number | null, comChegada: ReadonlySet<string>) {
  if (!conviteId) return montarListaPorta([], [], contratados);
  const familias = (await tx.query<Familia>(`SELECT f.id, f.nome, f.adultos_previstos adultos, f.criancas_previstas criancas, f.ativa, f.revisao, (f.token_hash IS NOT NULL) "linkAtivo",
      r.presenca, r.adultos "adultosConfirmados", r.criancas "criancasConfirmadas"
    FROM convite_familias f LEFT JOIN convite_respostas r ON r.familia_id=f.id AND r.convite_id=f.convite_id WHERE f.convite_id=$1::uuid ORDER BY f.criado_em, f.id LIMIT 500`, [conviteId])).rows
    // Família retirada do convite depois de chegar continua na lista: a marcação dela não pode ficar sem dono na tela.
    .map(f => comChegada.has(`f:${f.id}`) ? { ...f, ativa: true } : f);
  const respostas = (await tx.query<RespostaLida>(`SELECT r.nome, r.presenca, r.adultos, r.criancas, r.familia_id "familiaId", ${CODIGO_RESPOSTA} codigo
    FROM convite_respostas r WHERE r.convite_id=$1::uuid AND r.familia_id IS NULL ORDER BY r.atualizado_em DESC LIMIT 2000`, [conviteId])).rows;
  return montarListaPorta(familias, respostas, contratados);
}

export async function consultarPorta(festaId: string, ctx: Contexto) {
  return abrirLeitura(ctx, async (tx, t, pode) => {
    const f = await festaNaPorta(tx, t.empresaComprovada, festaId);
    const regra = await regraDaFesta(tx, t.empresaComprovada, festaId);
    const { marcacoes, desfeitas, validas } = await lerChegadas(tx, festaId);
    const conviteId = await conviteDaFesta(tx, t.empresaComprovada, festaId);
    const { itens } = await lerLista(tx, conviteId, contratadosDoSnapshot(f.snapshot), new Set(validas.flatMap(m => chaveDa(m) ?? [])));
    const janela = janelaDaPorta(f.snapshot), evento = (f.snapshot as { evento?: { data?: string; horarioInicio?: string; horarioFim?: string } }).evento;
    const chegadas = marcacoes.map(m => {
      const d = desfeitas.get(m.id);
      return { id: m.id, tipo: m.tipo, chave: chaveDa(m), nome: m.nome, adultos: m.adultos, criancas: m.criancas, criancasGratis: m.criancas_gratis, babas: m.babas,
        aniversariantes: m.aniversariantes, aparelho: m.aparelho, marcadoEm: m.marcado_em, desfeita: d ? { em: d.marcado_em, motivo: d.motivo } : null };
    });
    return {
      festaId, agora: f.agora,
      festa: { nome: f.aniversariante?.trim().split(/\s+/)[0] ?? '', data: evento?.data?.slice(0, 10) ?? null, inicio: evento?.horarioInicio?.slice(0, 5) ?? null,
        fim: evento?.horarioFim?.slice(0, 5) ?? null, salao: f.salao },
      porta: { situacao: situacaoDaPorta(janela, f.agora), abre: janela?.abre ?? null, fecha: janela?.fecha ?? null },
      pode: { marcar: pode('FESTA_OPERAR'), definirRegra: pode('FESTA_CORRIGIR') },
      temConvite: !!conviteId, regra, idadeTravada: idadeTravada(validas), contagem: contarValidas(validas, regra.regra, f.snapshot),
      itens: itens.map(({ chave, nome, situacao, adultos, criancas }) => ({ chave, nome, situacao, adultos, criancas })),
      chegadas, repetidas: repetidas(itens, validas.map(m => ({ chave: chaveDa(m), aparelho: m.aparelho, adultos: m.adultos, criancas: m.criancas }))),
    };
  });
}

/** Contagem da porta para a página da festa, no lugar do total informado à mão. `contagem` null sem chegada valendo (também com tudo desfeito): a página fica com o informado. `conferencia`: a decisão valendo (190) e se a contagem mudou depois dela. */
export async function consultarResumoDaPorta(festaId: string, ctx: Contexto) {
  return abrirLeitura(ctx, async (tx, t, _pode, caps) => {
    const f = await festaNaPorta(tx, t.empresaComprovada, festaId, true), { linhas, validas } = await lerChegadas(tx, festaId);
    const c = (await lerConferencias(tx, festaId)).find(x => !x.cancelada_em);
    if (!validas.length && !c) return null;
    const { pagantes, contratados, acima } = contarValidas(validas, (await regraDaFesta(tx, t.empresaComprovada, festaId)).regra, f.snapshot);
    return { contagem: validas.length ? { pagantes, contratados, acima } : null, podeConferir: caps.includes('FESTA_CORRIGIR'), conferencia: c ? { decisao: c.decisao, mudou: c.pagantes !== pagantes || c.marcacoes !== linhas } : null };
  });
}
export type ResumoDaPorta = NonNullable<Awaited<ReturnType<typeof consultarResumoDaPorta>>>;
export type LinhaConferencia = { id: string; decisao: 'COBRAR' | 'NAO_COBRAR' | 'SEM_EXCEDENTE'; contagem: unknown; pagantes: number; contratados: number | null; marcacoes: number; quantidade: number | null;
  valor_unitario_centavos: number | null; vencimento: string | null; entrada_id: string | null; motivo: string | null; pedido_hash: string; criada_em: Date; cancelada_em: Date | null; cancelada_motivo: string | null; por: string };
export const temConferencias = async (tx: DbExecutor) => (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.festa_conferencias') IS NOT NULL AS ok")).rows[0]?.ok === true;
/** Da mais nova para a mais antiga; no máximo uma sem `cancelada_em`. */
export async function lerConferencias(tx: DbExecutor, festaId: string) {
  if (!(await temConferencias(tx))) return [];
  return (await tx.query<LinhaConferencia>(`SELECT c.id, c.decisao, c.contagem, c.pagantes, c.contratados, c.marcacoes, c.quantidade, c.valor_unitario_centavos, c.vencimento::text AS vencimento, c.entrada_id,
      c.motivo, c.pedido_hash, c.criada_em, c.cancelada_em, c.cancelada_motivo, u.nome AS por
    FROM festa_conferencias c JOIN usuarios_administrativos u ON u.id=c.criada_por WHERE c.festa_id=$1::uuid ORDER BY c.criada_em DESC, c.id LIMIT 50`, [festaId])).rows;
}

// ---- Comandos ---------------------------------------------------------------------------------------------------------------------------

/** Limite de segurança contra laço de envio; uma festa real tem poucas centenas de marcações. */
const MAXIMO_LINHAS = 5000;
type Marcar = Exclude<ComandoPorta, { acao: 'confirmar_regra' }>;
/**
 * O que identifica o pedido. Ficam de fora a idade (haSegundos), que muda a cada tentativa, e o nome: a fila do aparelho perde o nome quando
 * a página fecha, e o reenvio precisa casar. Sem o nome, o hash também não guarda pista dele depois de apagado.
 */
function hashDoPedido(i: Marcar) {
  const semIdade = Object.entries(i).filter(([k]) => k !== 'haSegundos' && k !== 'nome').sort(([a], [b]) => a < b ? -1 : 1);
  return createHash('sha256').update(JSON.stringify(semIdade)).digest('hex');
}

async function origem(tx: DbExecutor, empresaId: string, festaId: string, i: Extract<Marcar, { acao: 'marcar' }>) {
  if (i.tipo === 'SEM_CONVITE' || i.tipo === 'CASA') return { conviteId: null, familiaId: null, codigo: null };
  const conviteId = await conviteDaFesta(tx, empresaId, festaId);
  // Família retirada ainda vale: o aparelho sem internet pode ter a lista de antes, e a pessoa já entrou.
  const existe = conviteId && (await tx.query(i.tipo === 'FAMILIA' ? 'SELECT 1 FROM convite_familias WHERE convite_id=$1::uuid AND id=$2::uuid'
    : `SELECT 1 FROM convite_respostas r WHERE r.convite_id=$1::uuid AND r.familia_id IS NULL AND ${CODIGO_RESPOSTA}=$2`, [conviteId, i.tipo === 'FAMILIA' ? i.familiaId : i.codigo])).rows.length > 0;
  exigirPorta(existe, 'CONVIDADO_NAO_ENCONTRADO', 'Família não encontrada no convite desta festa.', 404);
  return { conviteId, familiaId: i.tipo === 'FAMILIA' ? i.familiaId : null, codigo: i.tipo === 'LINK_GERAL' ? i.codigo : null };
}

async function registrar(festaId: string, i: Marcar, ctx: Contexto) {
  return abrirEscrita(ctx, 'FESTA_OPERAR', async (tx, s, t, caps) => {
    const empresaId = t.empresaComprovada, f = await festaNaPorta(tx, empresaId, festaId), hash = hashDoPedido(i);
    let regra = await regraDaFesta(tx, empresaId, festaId);
    const responder = async (repetida: boolean) => ({ id: i.id, repetida, contagem: contarValidas((await lerChegadas(tx, festaId)).validas, regra.regra, f.snapshot) });

    // Reenvio primeiro: a marcação já gravada responde igual mesmo com a porta fechada nesse meio-tempo.
    const anterior = (await tx.query<{ festa_id: string; pedido_hash: string }>('SELECT festa_id, pedido_hash FROM festa_chegadas WHERE id=$1::uuid AND empresa_id=$2::uuid', [i.id, empresaId])).rows[0];
    if (anterior) { exigirPorta(anterior.festa_id === festaId && anterior.pedido_hash === hash, 'MARCACAO_JA_USADA', MSG_ID_USADO); return responder(true); }

    exigirPorta(i.haSegundos <= ATRASO_MAXIMO_S, 'ENVIO_VENCIDO', 'Esta marcação ficou mais de 48 horas sem ser enviada e não vale mais.');
    const marcadoEm = new Date(f.agora.getTime() - i.haSegundos * 1000), janela = janelaDaPorta(f.snapshot);
    // A chegada vale pela hora em que foi marcada (pode ter ficado na fila). O desfazer vale pela hora de agora, do servidor: a idade vem do
    // aparelho e não pode devolver à Equipe uma decisão que já é da Gestão.
    const situacao = situacaoDaPorta(janela, i.acao === 'desfazer' ? f.agora : marcadoEm);
    // Depois de fechar, só a Gestão ainda desfaz (com motivo): marcação atrasada pode repetir uma família e precisa ser resolvida.
    const acertoDaGestao = i.acao === 'desfazer' && situacao === 'ENCERRADA' && caps.includes('FESTA_CORRIGIR');
    exigirPorta(situacao === 'ABERTA' || acertoDaGestao, 'PORTA_FECHADA', situacao === 'ANTES' ? 'A porta abre 2 horas antes da festa.' : situacao === 'ENCERRADA' ? 'A porta fechou 3 horas depois do fim da festa.' : 'A festa está sem data no contrato.');
    // Só para chegadas: cada uma pode ser desfeita uma vez, mesmo com o teto atingido.
    if (i.acao === 'marcar') exigirPorta(Number((await tx.query<{ n: string }>('SELECT count(*) n FROM festa_chegadas WHERE festa_id=$1::uuid', [festaId])).rows[0].n) < MAXIMO_LINHAS, 'LIMITE_ATINGIDO', 'Limite de marcações desta festa atingido.');

    if (i.acao === 'desfazer') {
      const alvo = (await tx.query<{ marcado_em: Date; tipo: string; desfeita: boolean }>(`SELECT c.marcado_em, c.tipo, EXISTS (SELECT 1 FROM festa_chegadas d WHERE d.desfaz_id=c.id) AS desfeita
        FROM festa_chegadas c WHERE c.id=$1::uuid AND c.festa_id=$2::uuid`, [i.chegadaId, festaId])).rows[0];
      exigirPorta(alvo && alvo.tipo !== 'DESFAZER', 'CHEGADA_NAO_ENCONTRADA', 'Marcação não encontrada nesta festa.', 404);
      exigirPorta(!alvo.desfeita, 'JA_DESFEITA', 'Esta marcação já foi desfeita.');
      // Pela hora do servidor, não pela idade que o aparelho manda: o desfazer que chega depois do prazo leva motivo.
      const naHora = !acertoDaGestao && f.agora.getTime() - alvo.marcado_em.getTime() <= DESFAZER_SEM_MOTIVO_S * 1000;
      exigirPorta(naHora || i.motivo, 'MOTIVO_OBRIGATORIO', 'Escolha o motivo para desfazer.', 400);
    } else {
      exigirPorta(regra.situacao !== 'PENDENTE', 'REGRA_PENDENTE', MSG_REGRA_PENDENTE);
      // Aparelho com a tela antiga ou sem internet: a separação das crianças foi feita com outra idade. Sem criança, a idade não importa.
      if (i.tipo !== 'CASA' && i.criancas > 0) exigirPorta(i.criancaGratisMeses === regra.regra.criancaGratisMeses, 'IDADE_MUDOU', MSG_IDADE_MUDOU);
    }
    if (i.acao === 'marcar' && regra.situacao === 'AUTOMATICA') {
      await tx.query(`INSERT INTO festa_porta_regras (festa_id, empresa_id, origem, atualizado_por, ${COLUNAS_REGRA}) VALUES ($1::uuid, $2::uuid, 'AUTOMATICA', $3::uuid, $4, $5, $6, $7, $8, $9)`,
        [festaId, empresaId, s.usuario_id, ...valores(regra.regra)]);
      regra = { ...regra, situacao: 'CONFIRMADA', revisao: 1 };
    }

    const o = i.acao === 'marcar' ? await origem(tx, empresaId, festaId, i) : { conviteId: null, familiaId: null, codigo: null };
    const q = i.acao === 'desfazer' ? [0, 0, 0, 0, 0] : i.tipo === 'CASA' ? [i.adultos, i.criancas, 0, 0, i.aniversariantes] : [i.adultos, i.criancas, i.criancasGratis, i.babas, 0];
    const gravada = await tx.query(`INSERT INTO festa_chegadas (id, empresa_id, festa_id, tipo, convite_id, familia_id, resposta_codigo, nome, adultos, criancas, criancas_gratis, babas, aniversariantes,
        desfaz_id, motivo, aparelho, marcado_em, usuario_id, pedido_hash)
      VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6::uuid, $7, $8, $9, $10, $11, $12, $13, $14::uuid, $15, $16::uuid, $17::timestamptz, $18::uuid, $19)
      ON CONFLICT (id) DO NOTHING RETURNING id`, [i.id, empresaId, festaId, i.acao === 'desfazer' ? 'DESFAZER' : i.tipo, o.conviteId, o.familiaId, o.codigo,
      i.acao === 'marcar' && i.tipo === 'SEM_CONVITE' ? i.nome : null, ...q, i.acao === 'desfazer' ? i.chegadaId : null, i.acao === 'desfazer' ? i.motivo : null, i.aparelho,
      // O desfazer também é gravado com a hora do servidor: nunca aparece antes da chegada que ele desfaz.
      (i.acao === 'desfazer' ? f.agora : marcadoEm).toISOString(), s.usuario_id, hash]);
    // A empresa está travada, então o mesmo id só pode ter vindo de outra empresa: responde sem dizer isso.
    exigirPorta(gravada.rows.length, 'MARCACAO_JA_USADA', MSG_ID_USADO);
    return responder(false);
  });
}

/** A Gestão confirma (ou corrige) a regra desta festa. Pode mudar depois das chegadas, menos a idade de corte se
 * já há criança marcada: a contagem é recalculada e a mudança fica na auditoria. */
async function confirmarRegra(festaId: string, i: Extract<ComandoPorta, { acao: 'confirmar_regra' }>, ctx: Contexto) {
  const regra = soRegra(i.regra);
  return abrirEscrita(ctx, 'FESTA_CORRIGIR', async (tx, s, t) => {
    const f = await festaNaPorta(tx, t.empresaComprovada, festaId), antes = await regraDaFesta(tx, t.empresaComprovada, festaId);
    exigirPorta(antes.revisao === i.revisao, 'REGRA_MUDOU', MSG_REGRA_MUDOU);
    // provarTenant já travou a empresa: nenhuma marcação entra entre esta leitura e a gravação.
    const { validas } = await lerChegadas(tx, festaId);
    exigirPorta(antes.regra.criancaGratisMeses === regra.criancaGratisMeses || !idadeTravada(validas), 'IDADE_TRAVADA', MSG_IDADE_TRAVADA);
    const r = (await tx.query<{ revisao: number }>(`INSERT INTO festa_porta_regras (festa_id, empresa_id, origem, atualizado_por, ${COLUNAS_REGRA})
      VALUES ($1::uuid, $2::uuid, 'GESTAO', $3::uuid, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (festa_id) DO UPDATE SET crianca_gratis_meses=excluded.crianca_gratis_meses, limite_tipo=excluded.limite_tipo, limite_fixo=excluded.limite_fixo,
        aniversariante_paga=excluded.aniversariante_paga, familia_paga=excluded.familia_paga, baba_paga=excluded.baba_paga, origem='GESTAO',
        revisao=festa_porta_regras.revisao+1, atualizado_por=excluded.atualizado_por, atualizado_em=clock_timestamp()
      RETURNING revisao`, [festaId, t.empresaComprovada, s.usuario_id, ...valores(regra)])).rows[0];
    await auditar(tx, s, ctx, 'PORTA_REGRA_FESTA_CONFIRMADA', 'FESTA', festaId, antes.situacao === 'CONFIRMADA' ? antes.regra : null, regra);
    return { regra: { situacao: 'CONFIRMADA' as const, regra, revisao: r.revisao }, contagem: contarValidas(validas, regra, f.snapshot) };
  });
}

export async function comandarPorta(festaId: string, raw: unknown, ctx: Contexto) {
  const i = comandoPortaSchema.parse(raw);
  return i.acao === 'confirmar_regra' ? confirmarRegra(festaId, i, ctx) : registrar(festaId, i, ctx);
}
