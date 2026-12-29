import type { DbExecutor } from '../db/contracts';
import { isAcessoServiceError } from '../acessos/erros.ts';
import { ClienteServiceError } from '../clientes/services/errors.ts';
import { planoConfirmado } from './limites-usuarios.ts';
import { empresaIsenta, schemaPlanosInstalado } from './ofertas.ts';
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
 *   ATENDIMENTO_AUDIO   → nota de voz do cliente vira texto no Atendimento WhatsApp (Wall-e A1). Decisões D-OM-8 e D-WE-2
 *                         (29/12/2026): Profissional e Premium. É separado do ATENDIMENTO_WHATSAPP para que liberar o
 *                         atendimento num plano nunca libere o áudio junto. Lido por direitoAudioAtendimento
 *                         (lib/whatsapp/atendimento/multiempresa.ts), na mesma ordem do portão do atendimento.
 *   EQUIPE_CONVITES     → reservas em ordem e convites com link para a equipe da festa (M02-F2, D-EF-2): Profissional e
 *                         Premium. O Essencial segue com o cadastro e a escala da F1; o histórico continua visível em
 *                         qualquer plano (só criar reserva e convite é barrado). Conferido em lib/equipe/convites.ts.
 *                         NÃO é conferido por recursoIncluido (M02-F2 r6, P2 do Astra): D-EF-2 pede que o servidor COMPROVE
 *                         o direito, e recursoIncluido concede quando planoConfirmado devolve null (sem schema, isenção,
 *                         teste e legado juntos). Vale direitoComprovado, abaixo.
 */
export const RECURSOS_POR_PLANO = {
    FINANCEIRO_COMPLETO: ['profissional', 'premium'],
    ORCAMENTO_ONLINE: ['profissional', 'premium'],
    MARKETING: ['profissional', 'premium'],
    ATENDIMENTO_WHATSAPP: ['profissional', 'premium'],
    ATENDIMENTO_AUDIO: ['profissional', 'premium'],
    EQUIPE_CONVITES: ['profissional', 'premium'],
} as const satisfies Record<string, readonly PlanoComercialId[]>;
export type RecursoPlano = keyof typeof RECURSOS_POR_PLANO;

const RECUSA: Record<RecursoPlano, string> = {
    FINANCEIRO_COMPLETO: 'Contas a pagar, fluxo de caixa e relatórios não fazem parte do plano contratado.',
    ORCAMENTO_ONLINE: 'O orçamento online não faz parte do plano contratado.',
    MARKETING: 'Marketing (campanhas, site e automações) não faz parte do plano contratado.',
    ATENDIMENTO_WHATSAPP: 'O Atendimento WhatsApp não faz parte do plano contratado.',
    ATENDIMENTO_AUDIO: 'A leitura de áudio no Atendimento WhatsApp não faz parte do plano contratado.',
    EQUIPE_CONVITES: 'Reservas e convites com link para a equipe valem nos planos Profissional e Premium com a assinatura confirmada. Por enquanto, continue escalando a equipe direto em cada vaga.',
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

/**
 * Direito COMPROVADO ao recurso (M02-F2 r6): a regra restrita dos recursos pagos mais novos (Atendimento WhatsApp, D-ME-1, em
 * lib/whatsapp/atendimento/multiempresa.ts; várias unidades, em lib/assinatura/limites-unidades.ts). Nada de "sem informação
 * concede". Ordem fixa; a primeira situação que se aplica decide:
 *  1. schema comercial (074) ausente → NÃO (não há como comprovar);
 *  2. isenção (assinatura_isencoes) → SIM;
 *  3. empresa de origem: código `kidmais` SEM linha em empresa_assinaturas (a gratuidade da Kidmais, conferida todo dia por
 *     scripts/assinatura-reconciliar.cjs) → SIM;
 *  4. contrato CONFIRMADO atual → o que a matriz RECURSOS_POR_PLANO diz; plano desconhecido falha fechado (503);
 *  5. teste grátis em curso (situacao TESTE e teste_fim no futuro, pela hora do banco) → SIM;
 *  6. o resto (assinatura sem contrato confirmado, teste vencido, empresa sem nenhuma informação) → NÃO.
 */
export async function direitoComprovado(tx: DbExecutor, empresaId: string, recurso: RecursoPlano) {
    if (!await schemaPlanosInstalado(tx)) return false;
    if (await empresaIsenta(tx, empresaId)) return true;
    const origem = (await tx.query<{ origem: boolean }>(`SELECT EXISTS (SELECT 1 FROM empresas e WHERE e.id=$1::uuid AND e.codigo='kidmais'
        AND NOT EXISTS (SELECT 1 FROM empresa_assinaturas a WHERE a.empresa_id=e.id)) AS origem`, [empresaId])).rows[0]?.origem === true;
    if (origem) return true;
    let plano: PlanoComercialId | null;
    try {
        plano = await planoConfirmado(tx, empresaId);
    } catch (error) {
        if (isAcessoServiceError(error) && error.code === 'PLANOS_NAO_DISPONIVEIS')
            throw new ClienteServiceError('PLANOS_NAO_DISPONIVEIS', error.message, 503);
        throw error;
    }
    if (plano !== null) return planoIncluiRecurso(plano, recurso);
    return (await tx.query<{ teste: boolean }>("SELECT situacao='TESTE' AND teste_fim > clock_timestamp() AS teste FROM empresa_assinaturas WHERE empresa_id=$1::uuid",
        [empresaId])).rows[0]?.teste === true;
}

/** Como exigirRecursoPlano, mas pelo direito comprovado: 403 RECURSO_FORA_DO_PLANO com a mesma mensagem do recurso. */
export async function exigirDireitoComprovado(tx: DbExecutor, empresaId: string, recurso: RecursoPlano) {
    if (!await direitoComprovado(tx, empresaId, recurso))
        throw new ClienteServiceError('RECURSO_FORA_DO_PLANO', `${RECUSA[recurso]} Os dados já cadastrados continuam guardados.`, 403, { recurso });
}
