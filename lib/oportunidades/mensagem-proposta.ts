/**
 * Regra ÚNICA da mensagem de proposta enviada pela equipe na conversa do WhatsApp (usada pela fila comercial e pela
 * conversão por campanha). Condição SQL sobre uma linha de `whatsapp_atendimento_mensagens`, com colunas sem alias:
 * saída entregue/submetida, escrita por alguém da equipe (autor ou app do WhatsApp) e texto que começa com
 * "segue/envio/enviei/encaminho/encaminhei a/o/nossa/... proposta/orçamento". Nunca duplique a expressão: importe daqui.
 */
export const SQL_MENSAGEM_PROPOSTA = `direcao='SAIDA' AND estado IN ('SUBMETIDA','ENTREGUE')
      AND (autor_usuario_id IS NOT NULL OR fonte->>'tipo'='APP_WHATSAPP')
      AND texto ~* '^(olá[!,. ]+)?(segue|envio|enviei|encaminho|encaminhei) (a |o |nossa |nosso |sua |seu )(proposta|orçamento)([[:space:][:punct:]]|$)'`;
