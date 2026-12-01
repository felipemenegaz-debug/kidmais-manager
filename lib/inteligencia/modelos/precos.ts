import { z } from "zod";
import type { IdProvedor } from "../contratos.ts";
import type { Ambiente } from "../flags.ts";

/**
 * Pricing configurável. Nenhum preço de provedor fica no código: o valor muda com o tempo e
 * precisa ser conferido na página oficial do provedor antes de configurar.
 *
 * AI_PRICING_JSON = {
 *   "moeda": "USD",
 *   "modelos": { "OPENAI:<modelo>": { "entrada": 0.0, "saida": 0.0, "cache": 0.0 } }
 * }
 * Valores por 1 milhão de tokens, na moeda informada. Sem preço ⇒ custo `null` (desconhecido), nunca zero.
 *
 * Wall-e A1: modelo cobrado por duração (transcrição de áudio) usa `porMinuto` (valor por minuto de áudio, na mesma
 * moeda): "OPENAI:<modelo>": { "porMinuto": 0.0 }. Uma entrada pode ter só `porMinuto`, só o preço por token
 * (`entrada` + `saida`, como sempre) ou os dois; `entrada` e `saida` vêm juntos ou não vêm.
 */
const preco = () => z.number().nonnegative().max(10_000);
const precoSchema = z.object({
  entrada: preco().optional(),
  saida: preco().optional(),
  cache: preco().optional(),
  porMinuto: preco().optional(),
}).strict().refine((p) => (p.entrada === undefined) === (p.saida === undefined), "entrada e saida vêm juntos")
  .refine((p) => p.entrada !== undefined || p.porMinuto !== undefined, "sem preço")
  .refine((p) => p.cache === undefined || p.entrada !== undefined, "cache exige preço por token");

const tabelaSchema = z.object({
  moeda: z.string().regex(/^[A-Z]{3}$/),
  modelos: z.record(z.string().regex(/^(OPENAI|DEEPSEEK|FAKE):[A-Za-z0-9._:\-/]{1,120}$/), precoSchema),
}).strict();

export type TabelaPrecos = z.infer<typeof tabelaSchema>;

/** JSON inválido ⇒ tabela vazia (custo desconhecido), nunca preço inventado. */
export function tabelaDoAmbiente(env: Ambiente): TabelaPrecos | null {
  const bruto = env.AI_PRICING_JSON;
  if (!bruto?.trim()) return null;
  try {
    const lido = tabelaSchema.safeParse(JSON.parse(bruto));
    return lido.success ? lido.data : null;
  } catch {
    return null;
  }
}

/** Custo em micro-unidades (1e-6) da moeda. Preço por 1M tokens × tokens = micro-unidades. */
export function custoEstimado(
  tabela: TabelaPrecos | null,
  provedor: IdProvedor,
  modelo: string,
  tokens: { entrada: number; saida: number; cache: number | null },
): { micros: number; moeda: string } | null {
  const preco = tabela?.modelos[`${provedor}:${modelo}`];
  // Entrada só por minuto (transcrição) não tem preço por token: custo desconhecido, nunca zero.
  if (!tabela || !preco || preco.entrada === undefined || preco.saida === undefined) return null;
  const cache = Math.min(tokens.cache ?? 0, tokens.entrada);
  const micros = (tokens.entrada - cache) * preco.entrada + cache * (preco.cache ?? preco.entrada) + tokens.saida * preco.saida;
  return { micros: Math.round(micros), moeda: tabela.moeda };
}

/** Teto de duração (segundos) aceito no cálculo por minuto: 1 hora. Acima disso a resposta do provedor é suspeita. */
export const SEGUNDOS_MAXIMOS_COBRANCA = 3600;

/**
 * Wall-e A1: custo em micro-unidades de `segundos` de áudio pelo `porMinuto` do modelo. Sem tabela, sem o modelo,
 * sem `porMinuto` ou duração fora de (0, 1 h] ⇒ `null` (o chamador recusa; nunca custo zero inventado).
 * Arredonda para cima: micro-unidade a menos nunca.
 */
export function custoPorMinutos(
  tabela: TabelaPrecos | null,
  provedor: IdProvedor,
  modelo: string,
  segundos: number,
): { micros: number; moeda: string } | null {
  const preco = tabela?.modelos[`${provedor}:${modelo}`];
  if (!tabela || preco?.porMinuto === undefined) return null;
  if (!Number.isFinite(segundos) || segundos <= 0 || segundos > SEGUNDOS_MAXIMOS_COBRANCA) return null;
  return { micros: Math.ceil((segundos / 60) * preco.porMinuto * 1_000_000), moeda: tabela.moeda };
}
