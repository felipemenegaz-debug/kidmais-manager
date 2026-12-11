import { FLAGS, type Flag, type LeituraFlag } from "./flags.ts";
import { normalizar, type Ambiente } from "./ler.ts";

/**
 * Conferência das flags na subida do servidor (instrumentation.ts). Só avisa: não derruba a subida e não muda o
 * comportamento de nenhuma flag (o dono continua lendo o valor como sempre). O aviso traz o NOME e o motivo, nunca o
 * valor: uma variável de ambiente pode ter sido preenchida por engano com um segredo.
 *
 * Reconhecido = o valor, normalizado como o dono normaliza (trim, maiúsculas), é uma grafia da convenção:
 *   - liga: o valor que liga ou a grafia de desligado ("true"/"false", "on"/"off", "1"/"0", "ligado"/"desligado");
 *   - invertida: o valor que desliga ou a grafia de ligado;
 *   - modo: um dos valores ou o padrão.
 * Ausente não é conferido. "" (ou só espaços, quando o dono faz trim) vale como ausente, salvo `vazio: "outro"`, em que o
 * dono trata o vazio como valor inválido. Flags `propria` ficam fora (comparadas com outra variável ou expressão).
 */

export type FlagForaDaConvencao = { readonly nome: string; readonly motivo: string };
export type ConferenciaFlags = { readonly conferidas: number; readonly foraDaConvencao: readonly FlagForaDaConvencao[] };

const descreverNormalizacao = (trim: boolean, caixa: string) =>
  [trim ? "com trim" : "sem trim", caixa === "minusculas" ? "levado a minúsculas" : caixa === "maiusculas" ? "levado a maiúsculas" : "diferenciando maiúsculas"].join(", ");

const lista = (valores: readonly string[]) => valores.map((v) => `"${v}"`).join(", ");

/** Motivo do aviso (sem o valor) ou null se o valor é reconhecido. `valor` já está definido. */
function motivoDe(leitura: Exclude<LeituraFlag, { forma: "propria" }>, valor: string): string | null {
  const v = normalizar(valor, leitura.trim, leitura.caixa) ?? "";
  const vazioComoAusente = leitura.forma === "invertida" || leitura.vazio === "ausente";
  if (v === "") return vazioComoAusente ? null : "valor vazio, que o dono trata como inválido (não como ausente)";
  const reconhecidos =
    leitura.forma === "liga" ? [leitura.valor, leitura.desligado]
    : leitura.forma === "invertida" ? [leitura.desliga, leitura.ligado]
    : [...leitura.valores, ...(leitura.padrao === null ? [] : [leitura.padrao])];
  const aceitos = reconhecidos.filter((x) => x !== "");
  if (aceitos.includes(v)) return null;
  const efeito =
    leitura.forma === "liga" ? (leitura.outroValor === "erro" ? "o dono trata como erro ou configuração inválida" : "fica DESLIGADA")
    : leitura.forma === "invertida" ? "fica LIGADA"
    : leitura.outroValor === "erro" ? "o dono trata como erro ou configuração inválida" : `vale o padrão${leitura.padrao === null ? " (sem modo)" : ` "${leitura.padrao}"`}`;
  return `valor fora da convenção (aceita ${lista(aceitos)}, ${descreverNormalizacao(leitura.trim, leitura.caixa)}); ${efeito}`;
}

/** Flags DEFINIDAS no ambiente cujo valor a convenção não reconhece. Função pura: não loga, não lança. */
export function conferirFlagsNaSubida(env: Ambiente, registro: readonly Flag[] = FLAGS): ConferenciaFlags {
  let conferidas = 0;
  const foraDaConvencao: FlagForaDaConvencao[] = [];
  for (const f of registro) {
    if (f.leitura.forma === "propria") continue;
    const valor = env[f.nome];
    if (valor === undefined) continue;
    conferidas += 1;
    const motivo = motivoDe(f.leitura, valor);
    if (motivo) foraDaConvencao.push({ nome: f.nome, motivo });
  }
  return { conferidas, foraDaConvencao };
}

/** Linhas de log da conferência: uma por flag fora da convenção (nome e motivo) ou uma com a contagem. */
export function linhasDaConferencia(c: ConferenciaFlags): string[] {
  if (c.foraDaConvencao.length === 0) {
    return [c.conferidas === 0 ? "[flags] nenhuma flag definida para conferir" : `[flags] ${c.conferidas} flag(s) definida(s) conferida(s); todas na convenção`];
  }
  return c.foraDaConvencao.map((f) => `[flags] ${f.nome}: ${f.motivo}`);
}
