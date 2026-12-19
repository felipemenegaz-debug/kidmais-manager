/**
 * r25: as duas checagens de quem age no Pix das parcelas (166), comuns às ações da equipe (confirmação, "Já conferi",
 * lista aberta, conexão e desconexão).
 *
 * 1. Sessão administrativa IDENTIFICADA (G4): o id da sessão e a empresa ativa gravada nela vêm sempre de consultarSessao
 *    (SessaoAdmin, como nas rotas de escrita do financeiro). Só com os dois a prova de tenant (executarNoTenant) relê a
 *    sessão no banco a cada transação e recusa a revogada, a vencida e a que trocou de empresa. Sem id (ou sem a empresa
 *    ativa lida): recusa com o MESMO erro da prova de tenant, antes de qualquer leitura, inclusive do retorno idempotente.
 *    O tipo SessaoPix exige o id: o compilador barra a chamada com uma sessão que não o tem.
 *
 * 2. Situação comercial da empresa (G1): a MESMA função da guarda das rotas /api/admin (exigirAcessoComercial, a que a
 *    baixa manual de contas a receber passa), com o método da ação. Escrita = POST: só COMPLETO. Leitura = GET:
 *    COMPLETO ou SOMENTE_LEITURA; BLOQUEADO recusa. Chamada DENTRO da transação do tenant (empresa já comprovada), no
 *    início de cada transação que decide, então a mudança de situação durante a rede é vista na transação que grava.
 */
import type { DbExecutor } from '../../../db/contracts';
import { permiteEscrita } from '../../../assinatura/acesso.ts';
import { lerEstadoComercial } from '../../../assinatura/estado.ts';
import { exigirAcessoComercial } from '../../../assinatura/paywall.ts';
import { ClienteServiceError } from '../../../clientes/services/errors.ts';
import { PacoteAdminError } from '../../../comercial/pacotes-admin.ts';
import type { SessaoParaTenant, TenantComprovado } from '../../../saas/provar-tenant.ts';

/** Sessão das ações da equipe: o id da sessão é obrigatório (SessaoAdmin, de consultarSessao, satisfaz). */
export type SessaoPix = SessaoParaTenant & { id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Recusa (o mesmo erro da prova de tenant) a sessão sem id válido ou sem a empresa ativa lida do banco. */
export function exigirSessaoIdentificada(sessao: SessaoPix): void {
  if (typeof sessao?.id !== 'string' || !UUID.test(sessao.id) || sessao.empresa_ativa_id === undefined)
    throw new PacoteAdminError('TENANT_NAO_COMPROVADO', 'A sessão administrativa não comprova a empresa autorizada.', 403);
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
