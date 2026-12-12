import { erroParaLog } from "../db/erro-seguro.ts";

/**
 * A linha crua do próprio Next sem dado pessoal quando o valor é um `Error` (observabilidade 6a-2, 12/12/2026). O Next
 * 16.3.4 imprime o erro cru em cerca de 20 pontos, sempre por `console.*`
 * (orquestracao/loop/observabilidade-6a2-20261212/mapa-next-16.3.4.md), e o formatador de `Error` que ele instala em
 * produção (next/dist/server/patch-error-inspect.js) copia mensagem, `cause` e todas as propriedades enumeráveis: é por
 * ele que o `detail` do pg sai. Aqui, só em produção e só no runtime Node, o formatador de `Error.prototype` passa a ser
 * o NOSSO, de LISTA DE PERMISSÃO: `[erro <erroParaLog(erro)>]`.
 *
 * Só isso: nenhum ouvinte de processo é lido, trocado ou reordenado, nenhuma chave global do Next é escrita, o `console`
 * não é embrulhado e texto livre não é mascarado. Valor que não é `Error` (objeto, texto) continua saindo como o Next o
 * imprime: resíduo, com as provas, em docs/arquitetura/README.md.
 */

const INSPECIONAR = Symbol.for("nodejs.util.inspect.custom");
/** Marca (no globalThis compartilhado) do nosso formatador, para a instalação ser idempotente entre cópias do módulo. */
const MARCA_DO_FORMATADOR = Symbol.for("kidmais.erroDoProcesso");
const ILEGIVEL = '{"nome":"ERRO_ILEGIVEL"}';
/** Linha fixa, sem dado variável, quando o formatador não pôde ser instalado. */
export const AVISO_SEM_FORMATADOR = "[Kidmais processo] formatador de erro indisponível: linhas de erro do Next sem proteção";

type Ambiente = Readonly<Record<string, string | undefined>>;

/** Só no `next start`: runtime Node e NODE_ENV=production (nunca `next dev`, nunca testes). */
export function deveInstalar(ambiente: Ambiente): boolean {
  try {
    return ambiente.NEXT_RUNTIME === "nodejs" && ambiente.NODE_ENV === "production";
  } catch {
    return false;
  }
}

/** O formatador: `this` é qualquer coisa (chamada direta do método, objeto que herda de Error.prototype). */
function formatarErroDoKidmais(this: unknown): string {
  try {
    return `[erro ${erroParaLog(this)}]`;
  } catch {
    return `[erro ${ILEGIVEL}]`;
  }
}
Object.defineProperty(formatarErroDoKidmais, MARCA_DO_FORMATADOR, { value: true });

function ehNosso(valor: unknown): boolean {
  try {
    return typeof valor === "function" && (valor as unknown as Record<symbol, unknown>)[MARCA_DO_FORMATADOR] === true;
  } catch {
    return false;
  }
}

/**
 * Troca o formatador de `Error.prototype` (o do Next foi instalado antes, ao carregar node-environment) pelo nosso.
 * Idempotente; nunca lança. Não toca em `Error.prepareStackTrace`. Devolve se o nosso está instalado.
 */
export function instalarFormatadorDeErro(prototipo: object = Error.prototype): boolean {
  try {
    const alvo = prototipo as Record<symbol, unknown>;
    if (ehNosso(alvo[INSPECIONAR])) return true;
    alvo[INSPECIONAR] = formatarErroDoKidmais;
    return alvo[INSPECIONAR] === formatarErroDoKidmais;
  } catch {
    return false;
  }
}

/**
 * O que o `register()` chama. Só com NEXT_RUNTIME=nodejs e NODE_ENV=production (senão devolve null sem tocar em nada);
 * nunca lança. Se o formatador não puder ser instalado (descritor não gravável, por exemplo), sai UMA linha fixa de
 * aviso (`AVISO_SEM_FORMATADOR`), sem dado variável, e nada mais muda. Devolve se o formatador está instalado.
 */
export function instalarErrosDoProcesso(ambiente: Ambiente, aviso: (linha: string) => void = console.error): boolean | null {
  try {
    if (!deveInstalar(ambiente)) return null;
    const formatador = instalarFormatadorDeErro();
    if (!formatador) {
      try {
        aviso(AVISO_SEM_FORMATADOR);
      } catch {
        // Sem aviso: nada mais a fazer.
      }
    }
    return formatador;
  } catch {
    return null;
  }
}
