/**
 * H-1 (29/11/2026): ajuste do início da festa por horário, escolhido pelo buffet em Configurações › Agenda.
 * H-2 (30/11/2026, migration 143): `tolerancia_inicio_minutos` passa a ser "minutos antes" e a coluna nova
 * `tolerancia_inicio_depois_minutos` guarda "minutos depois" (NULL = igual ao antes; o código lê coalesce(depois, antes)).
 * O CHECK da 005 aceita 0–180 com a tolerância múltipla do passo; os CHECKs da 143 fazem o mesmo com o "depois".
 * A tela oferece de 30 em 30. Sem dependência de servidor: tela e serviço usam.
 */
export const AJUSTE_INICIO_MAXIMO = 180;
export const AJUSTE_INICIO_PASSO = 30;
export const AJUSTE_INICIO_OPCOES: readonly number[] = [30, 60, 90, 120, 150, 180];
/** H-2: opções de cada lado (antes e depois), com o 0 = "nada desse lado". */
export const AJUSTE_INICIO_OPCOES_LADO: readonly number[] = [0, 30, 60, 90, 120, 150, 180];

/** Ajuste com os dois lados efetivos (o "depois" já resolvido: NULL vira o antes). */
export type AjusteDoisLados = { antes: number; depois: number };

/**
 * Texto da tela para o valor escolhido (0 = desligado). Não cita o passo: um horário antigo pode manter outro passo
 * (ex.: 45 de 15 em 15) enquanto o buffet não mudar o ajuste (Astra r1 da H-1, P3).
 * H-2: com um argumento (ou depois igual ao antes) o texto é o da H-1; os quatro casos do plano §1.
 */
export function textoAjusteInicio(antes: number, depois: number = antes) {
  const a = Math.max(0, antes);
  const d = Math.max(0, depois);
  if (a <= 0 && d <= 0) return "As famílias só podem escolher o horário de início original.";
  const fim = "do horário original, quando a agenda do dia permitir.";
  if (a === d) return `As famílias poderão escolher começar até ${a} minutos antes ou depois ${fim}`;
  if (d <= 0) return `As famílias poderão escolher começar até ${a} minutos antes ${fim}`;
  if (a <= 0) return `As famílias poderão escolher começar até ${d} minutos depois ${fim}`;
  return `As famílias poderão escolher começar até ${a} minutos antes ou até ${d} minutos depois ${fim}`;
}

/** Forma canônica da gravação (plano H-2 §3.1): depois igual ao antes ⇒ NULL. */
export function normalizarAjuste({ antes, depois }: { antes: number; depois: number | null }): { antes: number; depois: number | null } {
  return { antes, depois: depois === null || depois === antes ? null : depois };
}

/** "Depois" efetivo de uma linha gravada: NULL (ou ausente, sem a 143) = igual ao antes. */
export function depoisEfetivo(antes: number, depois: number | null | undefined): number {
  return depois === null || depois === undefined ? antes : depois;
}
