import { z } from 'zod';
import { camposComerciaisFechamento, mensagemPeriodoDoPedido, pacoteDaTelaPublicaSchema, temPeriodoDoPedido } from './comercial-schema';

// Dados pessoais, origem e ator nunca são aceitos neste contrato de entrada.
export const fechamentoAdministrativoSchema = z.object({
    ...camposComerciaisFechamento,
    /** Id V1 (dona da agenda pública) ou código do pacote da empresa (POCKET, P_…); conferido no serviço. */
    pacote: pacoteDaTelaPublicaSchema,
    aniversarianteId: z.string().uuid(),
    responsavelAdicionalId: z.string().uuid().nullable().optional(),
    idadeAniversariante: z.union([z.number().int().min(0).max(120), z.literal('')]),
    temaFesta: z.string().trim().max(200).optional(),
    observacoesEquipe: z.string().trim().max(2000).optional(),
    /** Unidade da festa (062). Conferida no servidor contra a empresa comprovada; obrigatória com mais de uma. */
    estabelecimentoId: z.string().uuid().nullable().optional(),
    /**
     * Total de TABELA (centavos) que a prévia mostrou na revisão. O servidor recalcula e, se mudou, recusa com 409
     * TOTAL_TABELA_MUDOU; nunca é gravado nem decide a revisão comercial. Opcional: outros chamadores seguem sem ele.
     */
    totalTabelaVistoCentavos: z.number().int().min(1).max(999999999999).optional(),
    /**
     * F3a-1: chave da intenção (uuid criado pela tela na revisão). Repetir o mesmo pedido com a mesma chave devolve o
     * fechamento já criado, sem criar outro. Opcional: quem não manda segue como antes. Fica só na auditoria.
     */
    chaveIntencao: z.string().uuid().optional(),
    /**
     * F2b: percentual de desconto da forma de pagamento que a revisão mostrou. O servidor confere com a regra vigente da
     * empresa e, se mudou, recusa com 409 REGRAS_PAGAMENTO_MUDARAM sem gravar. Opcional; fora do resumo da intenção.
     */
    descontoFormaPagamentoExibido: z.number().int().min(0).max(100).optional(),
    /** A tela somou o Pix ao desconto do dia? Diferente da opção vigente (177) = 409 REGRAS_PAGAMENTO_MUDARAM. Ausente = não confere. */
    somaDescontoDiaExibida: z.boolean().optional(),
    /** O valor do contrato que a revisão mostrou, em centavos: recalculado na criação; diferente = 409 REGRAS_PAGAMENTO_MUDARAM. */
    valorFinalExibidoCentavos: z.number().int().nonnegative().max(999_999_999_999).optional(),
}).strict().refine(temPeriodoDoPedido, mensagemPeriodoDoPedido);
export type FechamentoAdministrativoInput = z.infer<typeof fechamentoAdministrativoSchema>;
