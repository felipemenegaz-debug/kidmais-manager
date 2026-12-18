import type { DbExecutor } from '../db/contracts';
import { isAcessoServiceError } from '../acessos/erros.ts';
import { ClienteServiceError } from '../clientes/services/errors.ts';
import { planoConfirmado } from './limites-usuarios.ts';
import type { PlanoComercialId } from './planos-comerciais.ts';

/**
 * Recursos que dependem do plano contratado (servidor). A vitrine (lib/site/catalogo.ts) descreve a oferta;
 * esta matriz é a barreira. Só contrato confirmado restringe: teste, legado e empresa isenta usam tudo o que está
 * disponível. A situação comercial (pagamento, leitura, suspensão) continua decidida pelo paywall, separadamente.
 *
 *   FINANCEIRO_COMPLETO → contas a pagar, fluxo de caixa e relatórios. Pix e contas a receber são de todos os planos.
 *   ORCAMENTO_ONLINE    → cotação e fechamento públicos pelo endereço da empresa (/b/<código>).
 *   MARKETING           → campanhas, site público por unidade, domínio, painel e automações (goal local 14/10/2026).
 *                         Planos provisórios: os mesmos do orçamento online (escolha comercial pendente; esta linha é a
 *                         única mudança no mapa de recursos). Hipóteses de preço (R$ 99/149/249) NÃO estão aprovadas;
 *                         preços, catálogo e cobrança não mudam. Origem manual no CRM fica fora (básico).
 *   ATENDIMENTO_WHATSAPP → Atendimento WhatsApp por empresa (E-ME1). Decisão de Felipe de 29/11/2026: Profissional e
 *                         Premium, sem franquia de conversas; o limite é o teto mensal de mensagens por empresa que já
 *                         vale para todos (lib/whatsapp/atendimento/teto-mensal.ts, 135: até 1.000, aviso a partir de 80% do teto, 800 no padrão de 1.000).
 *                         Substitui a D-OF-1 de 13/11 (só o Premium); o Essencial continua sem.
 *                         NÃO é conferido por recursoIncluido: o portão do atendimento (lib/whatsapp/atendimento/
 *                         multiempresa.ts) segue a ordem própria de §2.3 (isenção, contrato, teste, legado) e nega sem
 *                         informação. Esta linha é a matriz declarada que aquele portão lê.
 *   EQUIPE_CONVITES     → reservas em ordem e convites com link para a equipe da festa (M02-F2, D-EF-2): Profissional e
 *                         Premium. O Essencial segue com o cadastro e a escala da F1; o histórico continua visível em
 *                         qualquer plano (só criar reserva e convite é barrado). Conferido em lib/equipe/convites.ts.
 */
export const RECURSOS_POR_PLANO = {
    FINANCEIRO_COMPLETO: ['profissional', 'premium'],
    ORCAMENTO_ONLINE: ['profissional', 'premium'],
    MARKETING: ['profissional', 'premium'],
    ATENDIMENTO_WHATSAPP: ['profissional', 'premium'],
    EQUIPE_CONVITES: ['profissional', 'premium'],
} as const satisfies Record<string, readonly PlanoComercialId[]>;
export type RecursoPlano = keyof typeof RECURSOS_POR_PLANO;

const RECUSA: Record<RecursoPlano, string> = {
    FINANCEIRO_COMPLETO: 'Contas a pagar, fluxo de caixa e relatórios não fazem parte do plano contratado.',
    ORCAMENTO_ONLINE: 'O orçamento online não faz parte do plano contratado.',
    MARKETING: 'Marketing (campanhas, site e automações) não faz parte do plano contratado.',
    ATENDIMENTO_WHATSAPP: 'O Atendimento WhatsApp não faz parte do plano contratado.',
    EQUIPE_CONVITES: 'Reservas e convites com link para a equipe fazem parte dos planos Profissional e Premium. No seu plano, continue escalando a equipe direto em cada vaga.',
};

export function planoIncluiRecurso(plano: PlanoComercialId, recurso: RecursoPlano) {
    return (RECURSOS_POR_PLANO[recurso] as readonly PlanoComercialId[]).includes(plano);
}

/** true quando a empresa pode usar o recurso. Falha de leitura do contrato recusa (503), nunca concede. */
export async function recursoIncluido(tx: DbExecutor, empresaId: string, recurso: RecursoPlano) {
    let plano: PlanoComercialId | null;
    try {
        plano = await planoConfirmado(tx, empresaId);
    } catch (error) {
        if (isAcessoServiceError(error) && error.code === 'PLANOS_NAO_DISPONIVEIS')
            throw new ClienteServiceError('PLANOS_NAO_DISPONIVEIS', error.message, 503);
        throw error;
    }
    return plano === null || planoIncluiRecurso(plano, recurso);
}

/** Recusa com 403 RECURSO_FORA_DO_PLANO. A empresa vem do tenant comprovado, nunca do navegador. */
export async function exigirRecursoPlano(tx: DbExecutor, empresaId: string, recurso: RecursoPlano) {
    if (!await recursoIncluido(tx, empresaId, recurso))
        throw new ClienteServiceError('RECURSO_FORA_DO_PLANO', `${RECUSA[recurso]} Os dados já cadastrados continuam guardados.`, 403, { recurso });
}
