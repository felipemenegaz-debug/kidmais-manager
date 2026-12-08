/**
 * Autoria da saída (Astra r10): a mensagem é da EQUIPE quando tem autor registrado ou é o eco do app do WhatsApp
 * Business (fonte APP_WHATSAPP). O Wall-e grava a saída sem autor (fonte WALLE, ou nula nas antigas) e nunca é equipe.
 * A autoria é um fato da própria mensagem. Condição SQL sobre uma linha de `whatsapp_atendimento_mensagens`, com colunas
 * sem alias; nunca dá NULL. `saidaDaEquipe` é a referência em TypeScript (a paridade está em fila-comercial.postgres.test.ts).
 * Promessa e proposta exigem esta autoria em qualquer estado da conversa.
 */
export const SQL_SAIDA_DA_EQUIPE = `(autor_usuario_id IS NOT NULL OR coalesce(fonte->>'tipo','')='APP_WHATSAPP')`;
export function saidaDaEquipe(m: { autorUsuarioId: string | null; fonte: { tipo?: unknown } | null }) {
  return m.autorUsuarioId !== null || m.fonte?.tipo === 'APP_WHATSAPP';
}

/** Estados em que a conversa está com a equipe (passada para humano ou assumida): aí o Wall-e não responde por ela. */
export const ESTADOS_COM_A_EQUIPE = ['AGUARDANDO_HUMANO', 'HUMANO'] as const;
/**
 * Quando uma saída RESPONDE ao cliente na fila comercial (decisão de Felipe, opção A, 07/12/2026): a da equipe sempre;
 * a do Wall-e só enquanto a conversa está com o robô (IA). Em AGUARDANDO_HUMANO e HUMANO só a autoria da equipe fecha a
 * pendência. Decide pelo estado ATUAL da conversa (não há registro histórico da passagem): ao devolver a conversa ao robô,
 * uma resposta antiga do Wall-e volta a contar. `estado` é a expressão SQL do estado da conversa (por exemplo
 * `cv.estado`); colunas da mensagem sem alias. `saidaResponde` é a referência em TypeScript.
 */
export function sqlSaidaResponde(estado: string) {
  return `(coalesce(${estado},'') NOT IN (${ESTADOS_COM_A_EQUIPE.map((e) => `'${e}'`).join(',')}) OR ${SQL_SAIDA_DA_EQUIPE})`;
}
export function saidaResponde(m: { autorUsuarioId: string | null; fonte: { tipo?: unknown } | null }, estado: string | null) {
  return saidaDaEquipe(m) || !(ESTADOS_COM_A_EQUIPE as readonly string[]).includes(estado ?? '');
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
