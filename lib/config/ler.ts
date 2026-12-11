import { FLAGS, type CaixaFlag, type LeituraFlag, type NomeFlagLigavel, type NomeFlagModo } from "./flags.ts";

/**
 * Leitor único das flags de ambiente (fatia 3b-2 da análise de arquitetura de 09/12/2026).
 *
 * Interpreta o valor pela `leitura` da ficha em lib/config/flags.ts, que descreve o código de hoje: nenhuma flag muda de
 * comportamento ao passar por aqui. Sem cache: cada chamada lê `env` de novo. `env` padrão = process.env; o módulo dono
 * repassa o mesmo objeto que já recebia (testes passam o próprio ambiente).
 *
 * `nome` é tipado pelo registro: nome que não existe, flag de modo em flagLigada (ou o contrário), flag `propria` e
 * flag cujo valor desconhecido é erro no dono não compilam — essas continuam com o leitor do próprio dono.
 *
 * lib/config não importa nenhum outro módulo de lib/ (catraca de fronteiras: config é infraestrutura).
 */

export type Ambiente = Readonly<Record<string, string | undefined>>;

const POR_NOME: ReadonlyMap<string, LeituraFlag> = new Map(FLAGS.map((f) => [f.nome, f.leitura]));

function leituraDe(nome: string): LeituraFlag {
  const leitura = POR_NOME.get(nome);
  if (!leitura) throw new Error(`Flag sem ficha em lib/config/flags.ts: ${nome}.`);
  return leitura;
}

/** Normaliza como o dono normaliza (trim e maiúsculas/minúsculas); ausente continua ausente. */
export function normalizar(valor: string | undefined, trim: boolean, caixa: CaixaFlag): string | undefined {
  if (valor === undefined) return undefined;
  const v = trim ? valor.trim() : valor;
  return caixa === "minusculas" ? v.toLowerCase() : caixa === "maiusculas" ? v.toUpperCase() : v;
}

/** A flag está ligada? (`liga`: só o valor que liga; `invertida`: tudo menos o valor que desliga.) */
export function flagLigada(nome: NomeFlagLigavel, env: Ambiente = process.env): boolean {
  const leitura = leituraDe(nome);
  if (leitura.forma === "liga" && leitura.outroValor === "desliga") return normalizar(env[nome], leitura.trim, leitura.caixa) === leitura.valor;
  if (leitura.forma === "invertida") return normalizar(env[nome], leitura.trim, leitura.caixa) !== leitura.desliga;
  throw new Error(`${nome} não é flag liga/desliga do leitor único (forma ${leitura.forma}; outro valor = erro fica no dono).`);
}

/** Modo escolhido: um dos `valores` (já normalizado); ausente ou valor desconhecido = padrão ("" se não há padrão). */
export function modoDaFlag(nome: NomeFlagModo, env: Ambiente = process.env): string {
  const leitura = leituraDe(nome);
  if (leitura.forma !== "modo" || leitura.outroValor !== "padrao") throw new Error(`${nome} não é flag de modo (forma ${leitura.forma}).`);
  const v = normalizar(env[nome], leitura.trim, leitura.caixa);
  return v !== undefined && leitura.valores.includes(v) ? v : (leitura.padrao ?? "");
}
