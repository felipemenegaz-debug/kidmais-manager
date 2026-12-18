import type { z } from "zod";
import { registrar } from "../../log/registro.ts";
import { TAMANHO_MAXIMO_FALHA, type ROTULOS_LEITURA_DOCUMENTO } from "../../log/eventos.ts";

/**
 * Validação da saída do modelo na leitura de documentos (tabela de preços, modelo de contrato).
 *
 * O JSON Schema estrito enviado ao provedor não leva tamanhos (maxLength/maxItems), então um texto ou uma lista
 * acima do limite do schema do Core derrubava a leitura inteira. Aqui só isso é tolerado: o excesso é APARADO
 * no limite (nada é inventado nem reescrito) e a revisão humana vem depois. Qualquer outra divergência (campo
 * a mais, tipo errado, enum desconhecido, JSON cortado) continua recusada.
 *
 * Diagnóstico sem dado do documento, pelo logger (lib/log/eventos.ts): o rótulo, a etapa, o tamanho da resposta (ou,
 * no schema, o total de problemas) e o 1º problema ou o 1º caminho aparado convertido em código (falhaDoCaminho).
 */
export function validarLeitura<T>(schema: z.ZodType<T>, texto: string, rotulo: (typeof ROTULOS_LEITURA_DOCUMENTO)[number]): T {
  let valor: unknown;
  try {
    valor = JSON.parse(texto);
  } catch (erro) {
    registrar("[Kidmais IA]", "leitura fora do formato", { motivo: rotulo, codigo: "JSON", quantidade: texto.length }, "aviso");
    throw erro;
  }
  // Caminhos aparados guardados em partes (6b-2e P3): juntar por "." e separar de novo quebrava uma chave literal "a.b".
  const aparados: (readonly PropertyKey[])[] = [];
  for (let rodada = 0; rodada < 8; rodada++) {
    const r = schema.safeParse(valor);
    if (r.success) {
      if (aparados.length) registrar("[Kidmais IA]", "leitura aparada ao limite", { motivo: rotulo, falha: falhaDoCaminho("too_big", aparados[0]), quantidade: aparados.length }, "aviso");
      return r.data;
    }
    const aparaveis = r.error.issues.filter((p) => p.code === "too_big" && (p.origin === "string" || p.origin === "array") && p.path.length > 0);
    if (!aparaveis.length) {
      registrar("[Kidmais IA]", "leitura fora do formato", { motivo: rotulo, codigo: "SCHEMA", falha: falhaDoCaminho(r.error.issues[0].code, r.error.issues[0].path), quantidade: r.error.issues.length }, "aviso");
      throw r.error;
    }
    for (const p of aparaveis) {
      const limite = Number((p as { maximum?: number | bigint }).maximum);
      const pai = p.path.slice(0, -1).reduce<unknown>((no, chave) => (no as Record<PropertyKey, unknown> | null)?.[chave as PropertyKey], valor) as Record<PropertyKey, unknown> | null;
      const chave = p.path[p.path.length - 1] as PropertyKey;
      const atual = pai?.[chave];
      if (!Number.isFinite(limite) || !pai) continue;
      if (typeof atual === "string" || Array.isArray(atual)) {
        pai[chave] = atual.slice(0, limite);
        aparados.push(p.path);
      }
    }
  }
  registrar("[Kidmais IA]", "leitura fora do formato", { motivo: rotulo, codigo: "APARAR", quantidade: texto.length }, "aviso");
  throw new Error("leitura fora do formato");
}

/**
 * Código de um problema do zod para a chave `falha` do logger (observabilidade 6b-2e-2): o código do zod e as partes do
 * caminho que não são índice numérico, em maiúsculas, com todo caractere fora de `[A-Z0-9_]` trocado por `_`, unidas por
 * `:`; acima de 120 caracteres, corta no último `:` que caiba. Ex.: `invalid_type` + `pacotes.3.itens.0.nome` →
 * `INVALID_TYPE:PACOTES:ITENS:NOME`. O que ainda assim não passar no formato FALHA (lib/log/eventos.ts) o validador omite.
 */
export function falhaDoCaminho(codigo: string, caminho: readonly PropertyKey[]): string {
  const partes = [codigo, ...caminho.filter((p) => typeof p !== "number" && !/^\d+$/.test(String(p)))]
    .map((p) => String(p).toUpperCase().replace(/[^A-Z0-9_]/g, "_"));
  const inteiro = partes.join(":");
  if (inteiro.length <= TAMANHO_MAXIMO_FALHA) return inteiro;
  const corte = inteiro.lastIndexOf(":", TAMANHO_MAXIMO_FALHA);
  return corte > 0 ? inteiro.slice(0, corte) : inteiro;
}
