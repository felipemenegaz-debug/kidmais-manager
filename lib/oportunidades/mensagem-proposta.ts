/**
 * Autoria da saída (Astra r10): a mensagem é da EQUIPE quando tem autor registrado ou é o eco do app do WhatsApp
 * Business (fonte APP_WHATSAPP). O Wall-e grava a saída sem autor (fonte WALLE, ou nula nas antigas) e nunca é equipe.
 * A autoria é um fato da própria mensagem: nunca a deduza do estado ATUAL da conversa, que muda quando alguém assume
 * o atendimento. Condição SQL sobre uma linha de `whatsapp_atendimento_mensagens`, com colunas sem alias; nunca dá NULL.
 * `saidaDaEquipe` é a referência em TypeScript (a paridade está em fila-comercial.postgres.test.ts).
 */
export const SQL_SAIDA_DA_EQUIPE = `(autor_usuario_id IS NOT NULL OR coalesce(fonte->>'tipo','')='APP_WHATSAPP')`;
export function saidaDaEquipe(m: { autorUsuarioId: string | null; fonte: { tipo?: unknown } | null }) {
  return m.autorUsuarioId !== null || m.fonte?.tipo === 'APP_WHATSAPP';
}

/**
 * Regra ÚNICA da mensagem de proposta enviada pela equipe na conversa do WhatsApp (usada pela fila comercial e pela
 * conversão por campanha). Condição SQL sobre uma linha de `whatsapp_atendimento_mensagens`, com colunas sem alias:
 * saída entregue/submetida, escrita por alguém da equipe (SQL_SAIDA_DA_EQUIPE) e texto que começa com
 * "segue/envio/enviei/encaminho/encaminhei a/o/nossa/... proposta/orçamento". Nunca duplique a expressão: importe daqui.
 */
export const SQL_MENSAGEM_PROPOSTA = `direcao='SAIDA' AND estado IN ('SUBMETIDA','ENTREGUE')
      AND ${SQL_SAIDA_DA_EQUIPE}
      AND texto ~* '^(olá[!,. ]+)?(segue|envio|enviei|encaminho|encaminhei) (a |o |nossa |nosso |sua |seu )(proposta|orçamento)([[:space:][:punct:]]|$)'`;
