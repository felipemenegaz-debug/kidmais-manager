/**
 * r25/r26: as checagens de quem age no Pix das parcelas (166), comuns às ações da equipe (confirmação, "Já conferi",
 * lista aberta, conexão e desconexão). Todas são refeitas DENTRO de cada transação que lê ou grava (noTenantComSessaoVigente),
 * nunca só na entrada: sessão identificada (1), sessão vigente (1b, r26), situação comercial (2) e, em conectar e
 * desconectar, reautenticação recente pelo relógio do banco (exigirReautenticacaoNaTransacao, r26).
 *
 * 1. Sessão administrativa IDENTIFICADA (G4): o id da sessão e a empresa ativa gravada nela vêm sempre de consultarSessao
 *    (SessaoAdmin, como nas rotas de escrita do financeiro). Só com os dois a prova de tenant (executarNoTenant) relê a
 *    sessão no banco a cada transação e recusa a revogada, a vencida e a que trocou de empresa. Sem id (ou sem a empresa
 *    ativa lida): recusa com o MESMO erro da prova de tenant, antes de qualquer leitura, inclusive do retorno idempotente.
 *    O tipo SessaoPix exige o id: o compilador barra a chamada com uma sessão que não o tem.
 * 1b. Sessão VIGENTE (r26 P1): a prova de tenant não olha inatividade nem troca de senha; exigirSessaoVigente relê a sessão
 *    por id com o predicado de consultarSessao (lib/autenticacao/vigencia.ts, fonte única).
 *
 * 2. Situação comercial da empresa (G1): a MESMA função da guarda das rotas /api/admin (exigirAcessoComercial, a que a
 *    baixa manual de contas a receber passa), com o método da ação. Escrita = POST: só COMPLETO. Leitura = GET:
 *    COMPLETO ou SOMENTE_LEITURA; BLOQUEADO recusa. Chamada DENTRO da transação do tenant (empresa já comprovada), no
 *    início de cada transação que decide, então a mudança de situação durante a rede é vista na transação que grava.
 *
 * 3. r27: a última checagem (quemAgeAindaPode) vem DEPOIS da última espera por trava e antes do efeito, porque o teste
 *    comercial, a inatividade e a reautenticação vencem pelo relógio enquanto a transação espera.
 */
import type { DbExecutor } from '../../../db/contracts';
import { permiteEscrita } from '../../../assinatura/acesso.ts';
import { lerEstadoComercial } from '../../../assinatura/estado.ts';
import { exigirAcessoComercial } from '../../../assinatura/paywall.ts';
import { ClienteServiceError } from '../../../clientes/services/errors.ts';
import { PacoteAdminError } from '../../../comercial/pacotes-admin.ts';
import { executarNoTenant, type SessaoParaTenant, type TenantComprovado } from '../../../saas/provar-tenant.ts';
import { PREDICADO_SESSAO_VIGENTE } from '../../../autenticacao/vigencia.ts';
import { exigirReautenticacaoPerfil } from '../../../perfil/reautenticacao.ts';

/** Sessão das ações da equipe: o id da sessão é obrigatório (SessaoAdmin, de consultarSessao, satisfaz). */
export type SessaoPix = SessaoParaTenant & { id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Recusa (o mesmo erro da prova de tenant) a sessão sem id válido ou sem a empresa ativa lida do banco. */
export function exigirSessaoIdentificada(sessao: SessaoPix): void {
  if (typeof sessao?.id !== 'string' || !UUID.test(sessao.id) || sessao.empresa_ativa_id === undefined)
    throw new PacoteAdminError('TENANT_NAO_COMPROVADO', 'A sessão administrativa não comprova a empresa autorizada.', 403);
}

/**
 * r26 P1 (G4): a sessão ainda VIGENTE, relida por id na transação, com o MESMO predicado de consultarSessao
 * (PREDICADO_SESSAO_VIGENTE, fonte única): não revogada, usuário ativo, expiração absoluta, inatividade de 30 minutos e
 * troca de senha. A prova de tenant só olha revogação, expiração e empresa; sem esta releitura uma sessão vencida por
 * inatividade ou anterior à troca de senha passaria. Não renova a atividade (consultarSessao também não renova).
 * Recusa = o mesmo erro de consultarSessao (401, autenticação necessária). Devolve o instante da autenticação e o relógio
 * do banco, para a reautenticação recente ser conferida na mesma leitura.
 */
export async function exigirSessaoVigente(tx: DbExecutor, sessao: SessaoPix) {
  const linha = (await tx.query<{ autenticado_em: string; agora: string }>(
    `SELECT s.autenticado_em::text, clock_timestamp()::text AS agora
       FROM sessoes_administrativas s JOIN usuarios_administrativos u ON u.id=s.usuario_id
      WHERE s.id = $1::uuid AND s.usuario_id = $2::uuid AND ${PREDICADO_SESSAO_VIGENTE}`, [sessao.id, sessao.usuario_id])).rows[0];
  if (!linha) throw new ClienteServiceError('AUTENTICACAO_ADMINISTRATIVA', 'Autenticação administrativa necessária.', 401);
  return linha;
}

/**
 * r26 P2: reautenticação recente (5 minutos, exigirReautenticacaoPerfil) conferida pelo que está no BANCO agora, na
 * transação: autenticado_em da sessão vigente e o relógio do PostgreSQL. A janela que vence durante a consulta ao
 * provedor é vista pela transação final.
 */
export async function exigirReautenticacaoNaTransacao(tx: DbExecutor, sessao: SessaoPix) {
  const { autenticado_em, agora } = await exigirSessaoVigente(tx, sessao);
  exigirReautenticacaoPerfil({ autenticado_em }, new Date(agora).getTime());
}

/**
 * Toda transação das ações da equipe: prova de tenant (trava o usuário e relê sessão, empresa e membership) e, primeira
 * coisa do trabalho, a sessão vigente, antes de qualquer leitura de dado ou retorno idempotente. Com o usuário travado,
 * a troca de senha ou a desativação espera o COMMIT desta transação.
 */
export function noTenantComSessaoVigente<T>(tx: DbExecutor, sessao: SessaoPix, empresaSolicitada: string | null | undefined,
  trabalho: (tx: DbExecutor, tenant: TenantComprovado) => Promise<T>) {
  return executarNoTenant(tx, sessao, empresaSolicitada, async (t, tenant) => {
    await exigirSessaoVigente(t, sessao);
    return trabalho(t, tenant);
  });
}

/**
 * r27: a ÚLTIMA checagem de quem age, chamada DEPOIS da última espera por trava da transação e imediatamente antes do
 * efeito (gravação ou entrega): sessão vigente (com a reautenticação recente quando a ação a exige, pelo relógio do banco)
 * e situação comercial (metodo null = ação sem guarda comercial, como desconectar). As checagens do início da transação
 * continuam para falhar cedo; esta é a que vale, porque o teste comercial, a inatividade e a reautenticação vencem pelo
 * relógio enquanto a transação espera uma trava. Papel e membership não precisam ser relidos: a prova de tenant os trava
 * FOR UPDATE (provarTenant) até o COMMIT e executarNoTenant ainda os revalida antes de devolver.
 * Sessão recusada lança (desfaz tudo); comercial recusado devolve false (quem chama decide o retorno, sem gravar).
 */
export async function quemAgeAindaPode(tx: DbExecutor, sessao: SessaoPix, tenant: TenantComprovado, metodo: 'GET' | 'POST' | null,
  reautenticar = false) {
  if (reautenticar) await exigirReautenticacaoNaTransacao(tx, sessao);
  else await exigirSessaoVigente(tx, sessao);
  return metodo === null || acessoComercialPermite(tx, tenant, metodo);
}

/**
 * Caminho dado à guarda comercial: o das contas a receber do financeiro (onde mora a baixa manual). Ele não está nas
 * rotas sempre permitidas nem nas permitidas por método, então a decisão é só a do nível × método.
 */
export const CAMINHO_COMERCIAL_PIX = '/api/admin/financeiro/contas-receber';

/**
 * Emissão pela família (sem sessão; nenhuma rota chama ainda): a empresa vem da cadeia da parcela, não de uma pessoa.
 * Mesma regra da escrita pública da cotação: só COMPLETO (permiteEscrita). Em SOMENTE_LEITURA a equipe não confirmaria o
 * Pix recebido, e em BLOQUEADO nada novo sai em nome do buffet; o Pix da chave do buffet (QR estático) segue como hoje.
 */
export async function empresaPodeEmitir(tx: DbExecutor, empresaId: string) {
  return permiteEscrita((await lerEstadoComercial(tx, empresaId)).acesso);
}

/** A situação comercial da empresa comprovada permite a ação? Recusa = false (sem detalhe); outro erro sobe. */
export async function acessoComercialPermite(tx: DbExecutor, tenant: TenantComprovado, metodo: 'GET' | 'POST', caminho = CAMINHO_COMERCIAL_PIX) {
  try {
    await exigirAcessoComercial(tx, { usuario_id: tenant.usuarioId, empresa_ativa_id: tenant.empresaComprovada }, metodo, caminho);
    return true;
  } catch (e) {
    if (e instanceof ClienteServiceError && e.code === 'ASSINATURA_NECESSARIA') return false;
    throw e;
  }
}
