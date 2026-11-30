/**
 * H-1 (29/11/2026): ajuste do início da festa por horário, escolhido pelo buffet em Configurações › Agenda.
 * Grava em configuracao_agenda.tolerancia_inicio_minutos (o mesmo valor vale para antes e depois). O CHECK da 005 aceita
 * 0–180 com a tolerância múltipla do passo; a tela oferece de 30 em 30. Sem dependência de servidor: tela e serviço usam.
 * Minutos diferentes para antes e depois pedem migration (pendência H-2).
 */
export const AJUSTE_INICIO_MAXIMO = 180;
export const AJUSTE_INICIO_PASSO = 30;
export const AJUSTE_INICIO_OPCOES: readonly number[] = [30, 60, 90, 120, 150, 180];

/**
 * Texto da tela para o valor escolhido (0 = desligado). Não cita o passo: um horário antigo pode manter outro passo
 * (ex.: 45 de 15 em 15) enquanto o buffet não mudar o ajuste (Astra r1 da H-1, P3).
 */
export function textoAjusteInicio(minutos: number) {
  if (minutos <= 0) return "As famílias só podem escolher o horário de início original.";
  return `As famílias poderão escolher começar até ${minutos} minutos antes ou depois do horário original, quando a agenda do dia permitir.`;
}
