/**
 * Conexão do buffet com o provedor Pix (166): conectar, desconectar e apagar a credencial depois da drenagem.
 * - Só a Gestão da empresa comprovada, com reautenticação recente (mesma regra da chave Pix estática).
 * - A credencial é validada no provedor FORA da transação (conta e chave Pix ativa) e gravada cifrada; o banco só vê bytes.
 * - O código e o token do webhook são devolvidos UMA vez; o banco guarda só o hash.
 * - Desconectar não apaga nada: aposenta do nosso lado as cobranças abertas (CANCELADA, sem DELETE no provedor) e encerra a
 *   emissão. A credencial fica até não haver cobrança lida pela rotina nem aviso pendente na conta (apagarCredenciaisDrenadas).
 * - Cobrança terminal (aposentada, PAGA, FALHOU) não segura a credencial; aviso do provedor sobre ela abre CONFERIR sem
 *   consulta. Com a mesma conta conectada, a rotina relê as terminais por um período (conciliacao.ts). Limite aceito: buffet
 *   que desconecta e não reconecta a mesma conta deixa de ser acompanhado no provedor; a tela diz quantas ficaram em aberto.
 *
 * Ordem única de travas (ninguém inverte): agenda/empresa → fechamento → pagamento → CONEXÃO → cobrança → evento.
 * - emissão: pagamento → conexão FOR SHARE (revalida ATIVA depois da espera) → cobrança; segura até o COMMIT da reserva;
 * - desconectar: conexão FOR UPDATE → cobranças (conflita com a reserva: ou espera a CRIANDO ser gravada e a aposenta, ou a
 *   reserva espera e relê a conexão já DESCONECTADA);
 * - aviso (webhook): conexão FOR SHARE (qualquer versão, com ou sem credencial: a rota nunca é apagada) → INSERT do evento;
 * - apagar a credencial: TODAS as versões com credencial da empresa FOR UPDATE em ordem de id → conferências da CONTA
 *   em comandos novos (cobranças e avisos de qualquer versão dela) → UPDATE (o gatilho trava as versões da conta, mesma ordem).
 * Trocar credencial não existe: conectar outra só depois de desconectar (nova linha, nova versão).
 */
import { randomBytes } from 'node:crypto';
import type { DbExecutor } from '../../../db/contracts';
import { travarConfiguracaoAgenda } from '../../../agenda/trava-configuracao';
import type { SessaoAdmin } from '../../../autenticacao/service';
import { registrarAuditoria } from '../../../clientes/repositories/auditoria.repository';
import { PacoteAdminError } from '../../../comercial/pacotes-admin.ts';
import { flagLigada } from '../../../config/ler';
import { podeLerFinanceiro } from '../../../financeiro/leitura.ts';
import { ambienteDaChave, ambientePermitido, criarProvedorAsaas } from '../provedor/asaas.ts';
import { ProvedorPixError, type AmbienteProvedor, type ProvedorCodigo, type ProvedorPix } from '../provedor/contrato.ts';
import { cifrarCredencialPix, decifrarCredencialPix } from '../provedor/credencial.ts';
import { falsoPermitido, simuladorLocal } from '../provedor/falso.ts';
import { escopoPix, hojeBrasilia, pixProvedorInstalado, sha256, type DepsPix } from './banco.ts';
import { STATUS_CREDITO } from './decisao.ts';
import { acessoComercialPermite, exigirReautenticacaoNaTransacao, exigirSessaoIdentificada, noTenantComSessaoVigente, quemAgeAindaPode } from './autorizacao.ts';

/** Texto curto da recusa comercial (o detalhe da situação fica na tela de Assinatura). */
const SEM_ASSINATURA = 'A situação da assinatura não permite conectar a conta de recebimento Pix.';

function erro(code: string, message: string, status: number): never {
  throw new PacoteAdminError(code, message, status);
}

export type LinhaConexao = {
  id: string; empresa_id: string; versao: number; provedor: ProvedorCodigo; ambiente: AmbienteProvedor; conta_id: string;
  credencial_cifrada: Buffer | null; credencial_iv: Buffer | null; credencial_tag: Buffer | null; chave_versao: number | null;
  webhook_token_hash: string; estado: 'ATIVA' | 'DESCONECTADA' | 'COM_ERRO';
};

export const COLUNAS_CONEXAO = `id::text, empresa_id::text, versao, provedor, ambiente, conta_id, credencial_cifrada, credencial_iv, credencial_tag,
  chave_versao, webhook_token_hash, estado`;

export async function conexaoPorId(tx: DbExecutor, empresaId: string, conexaoId: string) {
  await escopoPix(tx, empresaId);
  return (await tx.query<LinhaConexao>(`SELECT ${COLUNAS_CONEXAO} FROM empresa_pix_provedor WHERE id = $1::uuid AND empresa_id = $2::uuid`, [conexaoId, empresaId])).rows[0] ?? null;
}

/** Conexão ATIVA da empresa. travar = FOR SHARE (reserva da emissão): conflita com desconectar e revalida ATIVA depois da espera. */
export async function conexaoAtiva(tx: DbExecutor, empresaId: string, travar = false) {
  await escopoPix(tx, empresaId);
  return (await tx.query<LinhaConexao>(`SELECT ${COLUNAS_CONEXAO} FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND estado = 'ATIVA'${travar ? ' FOR SHARE' : ''}`, [empresaId])).rows[0] ?? null;
}

/**
 * Credencial da MESMA conta da versão dona (empresa, provedor, ambiente e conta_id): sempre a da versão mais nova da conta
 * que ainda tem credencial, inclusive quando a dona guarda a sua (chave revogada no provedor e conta reconectada com chave
 * nova: a antiga só daria 401 e a cobrança nunca drenaria). Outra conta ou outro ambiente: nunca. Nulo = nenhuma.
 */
export async function credencialDaConta(tx: DbExecutor, dona: LinhaConexao) {
  await escopoPix(tx, dona.empresa_id);
  return (await tx.query<LinhaConexao>(
    `SELECT ${COLUNAS_CONEXAO} FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND provedor = $2 AND ambiente = $3 AND conta_id = $4
        AND credencial_cifrada IS NOT NULL ORDER BY versao DESC LIMIT 1`, [dona.empresa_id, dona.provedor, dona.ambiente, dona.conta_id])).rows[0] ?? null;
}

/** Adaptador da conexão: mesma API Asaas para ASAAS e FALSO (este só local, sobre o simulador). */
export function provedorDaConexao(conexao: LinhaConexao, deps: DepsPix): ProvedorPix {
  if (!conexao.credencial_cifrada || !conexao.credencial_iv || !conexao.credencial_tag || !conexao.chave_versao) throw new ProvedorPixError('NAO_ENVIADO');
  if (conexao.provedor === 'FALSO' && !falsoPermitido(deps.env)) throw new ProvedorPixError('NAO_ENVIADO');
  const credencial = decifrarCredencialPix({ cifrado: conexao.credencial_cifrada, iv: conexao.credencial_iv, tag: conexao.credencial_tag, versao: conexao.chave_versao }, conexao.empresa_id, deps.env);
  const base = deps.fetch ?? (conexao.provedor === 'FALSO' ? simuladorLocal().fetch : (url: string, init: RequestInit) => globalThis.fetch(url, init));
  // Prazo do item estourado: nenhuma chamada nova (o adaptador a trata como incerta).
  const fetch = (url: string, init: RequestInit) => deps.esgotado?.() ? Promise.reject(new Error('PRAZO_DO_ITEM')) : base(url, init);
  return criarProvedorAsaas({ ambiente: conexao.ambiente, credencial, fetch, env: deps.env });
}

type Contexto = { requestId: string; ip?: string | null; userAgent?: string | null };
const GESTAO = 'REPRESENTANTE_AUTORIZADO';

/** Conecta a conta do provedor do buffet. Devolve código e token do webhook uma única vez. */
export async function conectarProvedorPix(deps: DepsPix, sessao: SessaoAdmin, empresaSolicitada: string | null | undefined,
  entrada: { credencial: string; provedor?: ProvedorCodigo }, ctx: Contexto) {
  const credencial = String(entrada.credencial ?? '').trim();
  const provedor: ProvedorCodigo = entrada.provedor === 'FALSO' ? 'FALSO' : 'ASAAS';
  // r25 G4: sessão identificada; r26 P1: cada transação relê a sessão vigente (mesmo predicado de consultarSessao).
  exigirSessaoIdentificada(sessao);
  const exigir = async (tx: DbExecutor) => noTenantComSessaoVigente(tx, sessao, empresaSolicitada, async (t, tenant) => {
    if (tenant.papelAtual !== GESTAO) erro('PIX_SEM_PERMISSAO', 'Somente a Gestão desta empresa conecta a conta de recebimento Pix.', 403);
    await exigirReautenticacaoNaTransacao(t, sessao);
    // r25 G1: conectar é escrita (cria a conexão e passa a emitir cobranças): só COMPLETO, antes da rede.
    if (!await acessoComercialPermite(t, tenant, 'POST')) erro('ASSINATURA_NECESSARIA', SEM_ASSINATURA, 402);
    if (!await pixProvedorInstalado(t)) erro('PIX_INDISPONIVEL', 'O recebimento automático por Pix ainda não está disponível neste ambiente.', 503);
    return tenant;
  });
  const tenant = await deps.transacao(exigir);
  const empresaId = tenant.empresaComprovada;

  let ambiente: AmbienteProvedor;
  if (provedor === 'FALSO') {
    if (!falsoPermitido(deps.env)) erro('PIX_PROVEDOR_INVALIDO', 'Provedor de teste indisponível neste ambiente.', 400);
    ambiente = 'LOCAL';
  } else {
    const declarado = ambienteDaChave(credencial);
    if (!declarado || !ambientePermitido(declarado, deps.env)) erro('PIX_CREDENCIAL_INVALIDA', 'Confira a chave de API: ela não vale para este ambiente.', 400);
    ambiente = declarado;
  }
  // Rede fora da transação: valida a credencial, descobre a conta e exige chave Pix ativa.
  const provisoria = criarProvedorAsaas({ ambiente, credencial, fetch: deps.fetch ?? (provedor === 'FALSO' ? simuladorLocal().fetch : (u, i) => globalThis.fetch(u, i)), env: deps.env });
  let conta: string;
  try {
    conta = await provisoria.conta();
    if (!await provisoria.temChavePixAtiva()) erro('PIX_SEM_CHAVE', 'Cadastre uma chave Pix na conta do provedor antes de conectar.', 409);
  } catch (e) {
    if (e instanceof ProvedorPixError) erro('PIX_CREDENCIAL_INVALIDA', 'Não foi possível validar a conta com esta chave de API.', 400);
    throw e;
  }
  const cifrada = cifrarCredencialPix(credencial, empresaId, deps.env);
  const codigo = randomBytes(24).toString('base64url');
  const token = randomBytes(32).toString('base64url');

  // Transação final: TODAS as checagens de quem age de novo (a consulta ao provedor leva tempo): sessão vigente, Gestão,
  // reautenticação recente (r26 P2: a janela de 5 minutos pode vencer durante a rede) e situação comercial.
  const conexaoId = await deps.transacao((tx) => noTenantComSessaoVigente(tx, sessao, empresaId, async (t, revalidado) => {
    if (revalidado.papelAtual !== GESTAO) erro('PIX_SEM_PERMISSAO', 'Somente a Gestão desta empresa conecta a conta de recebimento Pix.', 403);
    await exigirReautenticacaoNaTransacao(t, sessao);
    if (!await acessoComercialPermite(t, revalidado, 'POST')) erro('ASSINATURA_NECESSARIA', SEM_ASSINATURA, 402);
    if (!await pixProvedorInstalado(t)) erro('PIX_INDISPONIVEL', 'O recebimento automático por Pix ainda não está disponível neste ambiente.', 503);
    await escopoPix(t, empresaId);
    // Também COM_ERRO: ela segura a vaga única da empresa (kidmais166_provedor_uma_ativa) até ser desconectada.
    if ((await t.query(`SELECT 1 FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND estado <> 'DESCONECTADA' LIMIT 1`, [empresaId])).rows.length) erro('PIX_JA_CONECTADO', 'Já existe uma conta conectada. Desconecte antes de conectar outra.', 409);
    const versao = Number((await t.query<{ v: number }>('SELECT coalesce(max(versao), 0) + 1 AS v FROM empresa_pix_provedor WHERE empresa_id = $1::uuid', [empresaId])).rows[0].v);
    const id = (await t.query<{ id: string }>(
      `INSERT INTO empresa_pix_provedor (empresa_id, versao, provedor, ambiente, conta_id, credencial_cifrada, credencial_iv, credencial_tag, chave_versao,
         webhook_codigo_hash, webhook_token_hash, criado_por)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::uuid) RETURNING id::text`,
      [empresaId, versao, provedor, ambiente, conta, cifrada.cifrado, cifrada.iv, cifrada.tag, cifrada.versao, sha256(codigo), sha256(token), sessao.usuario_id])).rows[0].id;
    await registrarAuditoria({
      atorTipo: 'USUARIO', usuarioId: sessao.usuario_id, acao: 'PIX_PROVEDOR_CONECTADO', entidadeTipo: 'EMPRESA_PIX_PROVEDOR', entidadeId: id,
      dadosAntes: null, dadosDepois: { empresaId, provedor, ambiente, versao },
      origem: 'ADMIN_PIX', requestId: ctx.requestId, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null,
    }, t);
    // r27: a última checagem de quem age vem depois do INSERT, antes do COMMIT, e desfaz tudo se recusar. Defesa em
    // profundidade: outra transação que insira conexão desta empresa toma FOR KEY SHARE em empresas (FK), o que conflita
    // com o FOR UPDATE do tenant; por isso a espera acontece antes das checagens acima, não no INSERT.
    if (!await quemAgeAindaPode(t, sessao, revalidado, 'POST', true)) erro('ASSINATURA_NECESSARIA', SEM_ASSINATURA, 402);
    return id;
  }));
  return { conexaoId, codigoWebhook: codigo, tokenWebhook: token, ambiente };
}

/**
 * Cobranças que a família talvez ainda consiga pagar no Asaas (nada é cancelado lá). abertas: as que o desconectar encerra.
 * antigas: já encerradas aqui, da mesma conta (qualquer versão), com QR entregue e ainda válido (mesma regra de
 * qrVencido) e sem crédito visto no próprio id; a excluída no provedor não conta. O banco não sabe se o buffet as cancelou no Asaas: a tela diz que "podem" estar abertas.
 */
async function cobrancasPagaveis(tx: DbExecutor, empresaId: string, conexaoId: string, agora: Date) {
  const r = (await tx.query<{ abertas: number; antigas: number }>(
    `SELECT count(*) FILTER (WHERE c.estado IN ('CRIANDO', 'INCERTA', 'ATIVA'))::int AS abertas,
            count(*) FILTER (WHERE c.estado IN ('CANCELADA', 'EXPIRADA') AND c.motivo_cancelamento <> 'EXCLUIDA_NO_PROVEDOR' AND c.copia_e_cola IS NOT NULL
              AND coalesce(c.expira_em > $3::timestamptz, c.vencimento >= $4::date)
              AND NOT EXISTS (SELECT 1 FROM pix_cobranca_vistos f WHERE f.cobranca_id = c.id AND f.tipo = 'FATO' AND split_part(f.valor, ':', 1) = c.id_externo
                               AND split_part(f.valor, ':', 2) = ANY($5::text[])))::int AS antigas
       FROM empresa_pix_provedor a
       JOIN empresa_pix_provedor d ON d.empresa_id = a.empresa_id AND d.provedor = a.provedor AND d.ambiente = a.ambiente AND d.conta_id = a.conta_id
       JOIN parcela_cobrancas_pix c ON c.empresa_id = d.empresa_id AND c.conexao_id = d.id
      WHERE a.empresa_id = $1::uuid AND a.id = $2::uuid`, [empresaId, conexaoId, agora.toISOString(), hojeBrasilia(agora), [...STATUS_CREDITO]])).rows[0];
  return { abertas: Number(r.abertas), antigas: Number(r.antigas) };
}

export type EstadoConexaoPix =
  | { ok: true; instalado: false; podeGerir: boolean }
  | { ok: true; instalado: true; podeGerir: boolean; podeConectar: boolean; emissaoLigada: boolean; conexao: null | {
      versao: number; comErro: boolean; provedor: ProvedorCodigo; ambiente: AmbienteProvedor; conectadaEm: string; conectadaPor: string | null; pixAConfirmar: number | null;
      /** Só para quem pode desconectar: em aberto aqui e, à parte, já encerradas aqui que ainda podem estar abertas no Asaas. */
      cobrancasAbertas: number | null; cobrancasAntigas: number | null } }
  | { ok: false; motivo: 'ASSINATURA_NECESSARIA' };

/**
 * C2: estado da conexão para a tela do Perfil. Lê SÓ colunas sem segredo (nunca COLUNAS_CONEXAO, credencial ou hash do
 * webhook). Qualquer vínculo ativo lê (como a chave Pix estática); a contagem da lista só vai para quem lê o Financeiro;
 * podeGerir = Gestão (desconectar); podeConectar = Gestão com acesso COMPLETO. Mesmas checagens de sessão das ações
 * (identificada e vigente). Em BLOQUEADO só a Gestão lê, e só o mínimo para desconectar (sem nome nem contagem da lista; a das cobranças que seguem pagáveis vai).
 * Conexão COM_ERRO também aparece (ela segura a vaga da empresa e precisa do desconectar). `versao` volta no pedido de
 * desconexão. emissaoLigada: a família já paga pela cobrança do Asaas? (PIX_PARCELA_PROVEDOR_ENABLED)
 */
export async function estadoConexaoPix(deps: DepsPix, sessao: SessaoAdmin, empresaSolicitada: string | null | undefined): Promise<EstadoConexaoPix> {
  exigirSessaoIdentificada(sessao);
  return deps.transacao((tx) => noTenantComSessaoVigente(tx, sessao, empresaSolicitada, async (t, tenant): Promise<EstadoConexaoPix> => {
    const podeGerir = tenant.papelAtual === GESTAO;
    const podeLer = await acessoComercialPermite(t, tenant, 'GET');
    if (!podeLer && !podeGerir) return { ok: false, motivo: 'ASSINATURA_NECESSARIA' };
    if (!await pixProvedorInstalado(t)) return { ok: true, instalado: false, podeGerir };
    const empresaId = tenant.empresaComprovada;
    await escopoPix(t, empresaId);
    const base = { ok: true, instalado: true, podeGerir, podeConectar: podeGerir && await acessoComercialPermite(t, tenant, 'POST'), emissaoLigada: flagLigada('PIX_PARCELA_PROVEDOR_ENABLED', deps.env) } as const;
    const linha = (await t.query<{ id: string; versao: number; estado: string; provedor: ProvedorCodigo; ambiente: AmbienteProvedor; criado: string; por: string | null }>(
      `SELECT c.id::text, c.versao, c.estado, c.provedor, c.ambiente, to_char(c.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS criado, u.nome AS por
         FROM empresa_pix_provedor c LEFT JOIN usuarios_administrativos u ON u.id = c.criado_por
        WHERE c.empresa_id = $1::uuid AND c.estado <> 'DESCONECTADA'`, [empresaId])).rows[0];
    if (!linha) return { ...base, conexao: null };
    const pixAConfirmar = podeLer && podeLerFinanceiro(tenant) ? Number((await t.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pix_a_conferir WHERE empresa_id = $1::uuid AND estado = 'ABERTO'`, [empresaId])).rows[0].n) : null;
    const pagaveis = podeGerir ? await cobrancasPagaveis(t, empresaId, linha.id, deps.agora()) : null;
    return { ...base, conexao: { versao: Number(linha.versao), comErro: linha.estado === 'COM_ERRO', provedor: linha.provedor, ambiente: linha.ambiente, conectadaEm: linha.criado,
      conectadaPor: podeLer ? linha.por : null, pixAConfirmar, cobrancasAbertas: pagaveis?.abertas ?? null, cobrancasAntigas: pagaveis?.antigas ?? null } };
  }));
}

/**
 * C2: trava da empresa como PRIMEIRO passo de uma transação da família que vai decidir o QR. Tem de vir antes de lerSessao:
 * ela pode marcar o uso (trava a sessão), e a remoção do segundo responsável trava a empresa e depois revoga a sessão.
 */
export async function travarEmpresaParaPix(tx: DbExecutor, empresaId: string) {
  if (await pixProvedorInstalado(tx)) await travarConfiguracaoAgenda(tx, empresaId, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
}

/**
 * C2: a área da família emite pela conta do buffet? Só com a 166 instalada, a chave de emissão ligada e uma conexão ATIVA.
 * Lê só a existência da conexão (nenhuma coluna de credencial). Sem isso, o Pix da chave estática segue como hoje.
 * travar: para quem vai entregar um QR. Espera o conectar em curso (FOR UPDATE na empresa) e segura a decisão até o fim da
 * transação; mesma ordem do bloqueio (empresa, configuração compartilhada, pagamento).
 */
export async function modoPixDaEmpresa(tx: DbExecutor, empresaId: string, env: Record<string, string | undefined> = process.env, travar = false): Promise<'ASAAS' | 'CHAVE'> {
  if (!flagLigada('PIX_PARCELA_PROVEDOR_ENABLED', env)) return 'CHAVE';
  if (!await pixProvedorInstalado(tx)) return 'CHAVE';
  if (travar) await travarConfiguracaoAgenda(tx, empresaId, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
  await escopoPix(tx, empresaId);
  const ativa = (await tx.query(`SELECT 1 FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND estado = 'ATIVA' LIMIT 1`, [empresaId])).rows.length > 0;
  return ativa ? 'ASAAS' : 'CHAVE';
}

/**
 * Desconecta: encerra a emissão e aposenta (só do nosso lado) as cobranças abertas. A credencial fica até a drenagem.
 * r25: sessão identificada como nas demais; SEM guarda comercial, de propósito: desligar a integração é segurança (como
 * desconectar o MCP, permitido pela guarda em qualquer situação). Não grava dinheiro e só reduz o que o sistema faz.
 * C2: `versaoEsperada` é a conexão que a pessoa viu na tela; se outra a substituiu, nada muda (409).
 */
export async function desconectarProvedorPix(deps: DepsPix, sessao: SessaoAdmin, empresaSolicitada: string | null | undefined, ctx: Contexto, versaoEsperada?: number) {
  exigirSessaoIdentificada(sessao);
  return deps.transacao((tx) => noTenantComSessaoVigente(tx, sessao, empresaSolicitada, async (t, tenant) => {
    if (tenant.papelAtual !== GESTAO) erro('PIX_SEM_PERMISSAO', 'Somente a Gestão desta empresa desconecta a conta de recebimento Pix.', 403);
    await exigirReautenticacaoNaTransacao(t, sessao);
    if (!await pixProvedorInstalado(t)) erro('PIX_INDISPONIVEL', 'O recebimento automático por Pix ainda não está disponível neste ambiente.', 503);
    const empresaId = tenant.empresaComprovada;
    await escopoPix(t, empresaId);
    const conexao = (await t.query<{ id: string; versao: number; estado: string }>(`SELECT id::text, versao, estado FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND estado <> 'DESCONECTADA' FOR UPDATE`, [empresaId])).rows[0];
    // r27: a última checagem de quem age (sessão vigente e reautenticação pelo relógio do banco) depois da trava da conexão.
    await quemAgeAindaPode(t, sessao, tenant, null, true);
    if (!conexao) erro('PIX_NAO_CONECTADO', 'Nenhuma conta de recebimento Pix conectada.', 404);
    if (versaoEsperada !== undefined && Number(conexao.versao) !== versaoEsperada) erro('PIX_CONEXAO_MUDOU', 'A conta conectada mudou depois que você abriu esta tela. Nada foi desconectado. Confira e tente de novo.', 409);
    await t.query(
      `UPDATE empresa_pix_provedor SET estado = 'DESCONECTADA', desconectado_por = $2::uuid, desconectado_em = clock_timestamp() WHERE id = $1::uuid`,
      [conexao.id, sessao.usuario_id]);
    const { antigas } = await cobrancasPagaveis(t, empresaId, conexao.id, deps.agora());
    const marcadas = (await t.query(
      `UPDATE parcela_cobrancas_pix SET estado = 'CANCELADA', motivo_cancelamento = coalesce(motivo_cancelamento, 'DESCONECTADA')
        WHERE conexao_id = $1::uuid AND estado IN ('CRIANDO', 'INCERTA', 'ATIVA')`, [conexao.id])).rowCount ?? 0;
    await registrarAuditoria({
      atorTipo: 'USUARIO', usuarioId: sessao.usuario_id, acao: 'PIX_PROVEDOR_DESCONECTADO', entidadeTipo: 'EMPRESA_PIX_PROVEDOR', entidadeId: conexao.id,
      dadosAntes: { estado: conexao.estado }, dadosDepois: { estado: 'DESCONECTADA', cobrancasParaCancelar: marcadas },
      origem: 'ADMIN_PIX', requestId: ctx.requestId, ip: ctx.ip ?? null, userAgent: ctx.userAgent ?? null,
    }, t);
    return { conexaoId: conexao.id, cobrancasParaCancelar: marcadas, cobrancasAntigas: antigas };
  }));
}

/**
 * Apaga a credencial das conexões desconectadas já drenadas, por CONTA (empresa, provedor, ambiente, conta_id) e não por
 * versão: a consulta usa sempre a credencial mais nova da conta (credencialDaConta), então uma versão desconectada só perde
 * a dela se uma versão MAIS NOVA da mesma conta ainda tem credencial (a antiga nunca mais seria usada) ou se NENHUMA versão
 * da conta tem cobrança lida pela rotina (CRIANDO, INCERTA ou ATIVA) ou aviso PENDENTE. Nada terminal segura a credencial:
 * aposentada, PAGA, linha aberta na lista e acordada_em de cobrança terminal não contam (desenho reduzido). A rota do
 * webhook fica (só hash): aviso pela URL antiga ainda é gravado e ligado. Trava todas as versões com credencial da empresa
 * em ordem de id (FOR UPDATE: espera o aviso que está sendo gravado, que segura a versão FOR SHARE, e a emissão) e só
 * depois confere, em comandos novos, para enxergar o que foi gravado durante a espera. O gatilho da 166 confere de novo.
 */
export async function apagarCredenciaisDrenadas(tx: DbExecutor, empresaId: string) {
  await escopoPix(tx, empresaId);
  const versoes = (await tx.query<{ id: string; estado: string; conta: string; versao: number }>(
    `SELECT id::text, estado, provedor || ':' || ambiente || ':' || conta_id AS conta, versao FROM empresa_pix_provedor
      WHERE empresa_id = $1::uuid AND credencial_cifrada IS NOT NULL ORDER BY id FOR UPDATE`, [empresaId])).rows;
  let apagadas = 0;
  for (const conta of new Set(versoes.filter((v) => v.estado === 'DESCONECTADA').map((v) => v.conta))) {
    const daConta = versoes.filter((v) => v.conta === conta).sort((a, b) => a.versao - b.versao);
    const pendente = (await tx.query(
      `SELECT 1 FROM parcela_cobrancas_pix c JOIN empresa_pix_provedor v ON v.id = c.conexao_id
        WHERE v.empresa_id = $1::uuid AND v.provedor || ':' || v.ambiente || ':' || v.conta_id = $2
          AND c.estado IN ('CRIANDO', 'INCERTA', 'ATIVA')
       UNION ALL SELECT 1 FROM pix_provedor_eventos e JOIN empresa_pix_provedor v ON v.id = e.conexao_id
        WHERE v.empresa_id = $1::uuid AND v.provedor || ':' || v.ambiente || ':' || v.conta_id = $2 AND e.estado = 'PENDENTE' LIMIT 1`,
      [empresaId, conta])).rows.length > 0;
    for (const [i, v] of daConta.entries()) {
      if (v.estado !== 'DESCONECTADA') continue;
      // Com trabalho pendente na conta, só a mais nova com credencial fica (a última da lista).
      if (pendente && i === daConta.length - 1) continue;
      apagadas += (await tx.query(
        `UPDATE empresa_pix_provedor SET credencial_cifrada = NULL, credencial_iv = NULL, credencial_tag = NULL, chave_versao = NULL,
                credencial_apagada_em = clock_timestamp()
          WHERE id = $1::uuid AND credencial_cifrada IS NOT NULL`, [v.id])).rowCount ?? 0;
    }
  }
  return apagadas;
}
