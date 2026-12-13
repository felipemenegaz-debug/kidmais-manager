import { erroParaLog } from "../db/erro-seguro.ts";
import { ehMetodoHttp } from "./contexto.ts";

/**
 * Tabela de eventos do logger (observabilidade 6b-2b, 13/12/2026). Cada evento é o par `prefixo + evento` e declara
 * as suas chaves; o nome da chave escolhe o validador, de LISTA FECHADA (não existe validador de texto livre):
 *
 * - `erro`: saída de erroParaLog (lib/db/erro-seguro.ts), nunca a mensagem;
 * - `status`: inteiro; null só nos eventos com `aceitaNulo` (os três da 6b-1), nos demais null vira `[omitido]`;
 * - `codigo`: texto no formato estrito CODIGO (`^[A-Z][A-Z0-9_]{0,59}$`, sem 8 dígitos seguidos);
 * - `motivo`: um dos literais da enumeração `motivos` declarada no próprio evento;
 * - `metodo` e `ms`: só nos eventos que já existiam na 6b-1 (`[Kidmais requisição] lenta` e os funis de
 *   lib/http/erros-do-servidor.ts), que continuam com as quatro chaves de antes (`metodo`, `status`, `ms`, `erro`) e
 *   aceitam null em `metodo`, `status` e `ms` (`aceitaNulo`), como na 6b-1.
 *
 * Valor fora do validador sai como `[omitido]`; chave não declarada no evento é descartada; evento fora da tabela sai
 * só com o contexto (`req`, `rota`, `empresa`), sem nenhum campo. `req`, `rota` e `empresa` nunca são chaves de
 * evento: saem só do contexto (lib/log/registro.ts).
 *
 * Prefixos: os prefixos desta tabela formam a lista declarada de prefixos aceitos (PREFIXOS_DECLARADOS), além do
 * formato `[Kidmais …]`. Nenhum prefixo é renomeado: o evento repete o texto que a linha já tinha, sem o valor
 * variável (que passa para `status`, `codigo` ou `motivo`).
 *
 * Evento novo: acrescente a entrada aqui (prefixo e evento literais, chaves na ordem em que devem sair, enumeração se
 * houver `motivo`) e chame `registrar("<prefixo>", "<evento>", { ... })` com os mesmos literais. O teste
 * lib/log/eventos.test.ts reprova chamada em app/api com par fora da tabela, e a catraca do console
 * (lib/arquitetura/console-no-servidor.test.ts) reprova `console.*` novo. Como em lib/log/registro.ts, import relativo
 * com `.ts` (os crons carregam fora do Next). Nunca lança.
 */

export const OMITIDO = "[omitido]";

export type ChaveDoEvento = "erro" | "status" | "codigo" | "motivo" | "metodo" | "ms";

export type DeclaracaoDeEvento = Readonly<{
  prefixo: string;
  evento: string;
  /** Chaves aceitas, na ordem em que saem na linha (depois de `req` e `rota`, antes de `empresa`). */
  chaves: readonly ChaveDoEvento[];
  /** Enumeração fechada de `motivo` (obrigatória se, e só se, `motivo` está em `chaves`). */
  motivos?: readonly string[];
  /** Só nos eventos da 6b-1: `metodo`, `status` e `ms` aceitam null (ex.: status null de rota que lançou). */
  aceitaNulo?: true;
}>;

/** Código de aplicação: maiúsculas, dígitos e `_`, começando por letra; até 60 caracteres. */
export const CODIGO = /^[A-Z][A-Z0-9_]{0,59}$/;

/** Motivos fixos das recusas da disponibilidade (app/api/disponibilidade/route.ts). */
export const MOTIVOS_RECUSA_DISPONIBILIDADE = [
  "fila cheia",
  "pedido cancelado antes da admissão",
  "consulta cancelada pelo cliente",
] as const;

const SO_ERRO: readonly ChaveDoEvento[] = ["erro"];
const CHAVES_6B1: readonly ChaveDoEvento[] = ["metodo", "status", "ms", "erro"];

/** A tabela. A ordem é a do arquivo de origem; o par `prefixo + evento` não se repete. */
export const EVENTOS: readonly DeclaracaoDeEvento[] = [
  // 6b-1: eventos que já existiam (lib/log/rota.ts e os funis de lib/http/erros-do-servidor.ts).
  { prefixo: "[Kidmais requisição]", evento: "lenta", chaves: CHAVES_6B1, aceitaNulo: true },
  { prefixo: "[Kidmais requisição]", evento: "erro não tratado", chaves: CHAVES_6B1, aceitaNulo: true },
  { prefixo: "[Kidmais processo]", evento: "rejeição não tratada", chaves: CHAVES_6B1, aceitaNulo: true },

  // 6b-2b: lote piloto de app/api (33 linhas em 27 arquivos).
  { prefixo: "[PerfilEmpresa]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[UsuariosAdmin]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Contratos PDF Admin]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Resumo Contratação PDF Admin]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Contratos API]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Revisão comercial]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Festa]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Área da família]", evento: "configuração ausente", chaves: ["status", "codigo"] },
  { prefixo: "[Kidmais IA]", evento: "leitura do contrato indisponível", chaves: ["status", "erro"] },
  { prefixo: "[Kidmais IA]", evento: "leitura do contrato falhou", chaves: SO_ERRO },
  { prefixo: "[Kidmais IA]", evento: "leitura da tabela indisponível", chaves: ["status", "erro"] },
  { prefixo: "[Kidmais IA]", evento: "leitura da tabela falhou", chaves: SO_ERRO },
  { prefixo: "[Kidmais Contrato Público]", evento: "erro não tratado", chaves: SO_ERRO },
  {
    prefixo: "[Kidmais Disponibilidade API]",
    evento: "recusa",
    chaves: ["motivo", "status", "codigo"],
    motivos: MOTIVOS_RECUSA_DISPONIBILIDADE,
  },
  { prefixo: "[Kidmais Disponibilidade API]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Endereço API]", evento: "erro ao consultar CEP", chaves: SO_ERRO },
  { prefixo: "[Kidmais Fechamentos API]", evento: "diagnóstico da preferência falhou", chaves: SO_ERRO },
  { prefixo: "[Kidmais Fechamentos API]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro não tratado ao confirmar código", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro não tratado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro ao carregar contexto validado", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro não tratado ao iniciar desafio", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro não tratado ao enviar o código por e-mail", chaves: SO_ERRO },
  { prefixo: "[Kidmais Identidade API]", evento: "erro ao solicitar recuperação", chaves: SO_ERRO },
  { prefixo: "[Asaas webhook]", evento: "serviço respondeu", chaves: ["status"] },
  { prefixo: "[Asaas webhook]", evento: "falha ao registrar", chaves: SO_ERRO },
  { prefixo: "[Atendimento WhatsApp]", evento: "processador falhou", chaves: ["codigo", "erro"] },
  { prefixo: "[Atendimento WhatsApp]", evento: "retenção falhou", chaves: ["codigo"] },
  { prefixo: "[marketing-automacoes]", evento: "ciclo falhou", chaves: SO_ERRO },
  { prefixo: "[marketing-simulado]", evento: "configuração ausente", chaves: ["status", "codigo"] },
  { prefixo: "[Resend webhook]", evento: "serviço respondeu", chaves: ["status"] },
  { prefixo: "[Resend webhook]", evento: "falha ao registrar", chaves: SO_ERRO },
  { prefixo: "[marketing]", evento: "falha ao registrar pedido do site", chaves: SO_ERRO },
];

const chaveDoPar = (prefixo: string, evento: string) => `${prefixo}\u0000${evento}`;
const POR_PAR: ReadonlyMap<string, DeclaracaoDeEvento> = new Map(EVENTOS.map((e) => [chaveDoPar(e.prefixo, e.evento), e]));

/** Prefixos aceitos por lista (literais da tabela), além do formato `[Kidmais …]`. */
export const PREFIXOS_DECLARADOS: ReadonlySet<string> = new Set(EVENTOS.map((e) => e.prefixo));

/** A declaração do par, ou undefined (evento fora da tabela). Nunca lança. */
export function declaracaoDoEvento(prefixo: unknown, evento: unknown): DeclaracaoDeEvento | undefined {
  try {
    return typeof prefixo === "string" && typeof evento === "string" ? POR_PAR.get(chaveDoPar(prefixo, evento)) : undefined;
  } catch {
    return undefined;
  }
}

/** null só passa nos eventos com `aceitaNulo` (6b-1); nos demais vira `[omitido]`. */
const nulo = (declaracao: DeclaracaoDeEvento) => (declaracao.aceitaNulo === true ? null : OMITIDO);

/** O validador de cada chave, pela finalidade. Pode lançar (getter hostil): quem chama transforma em `[omitido]`. */
export function validarChave(chave: ChaveDoEvento, valor: unknown, declaracao: DeclaracaoDeEvento): unknown {
  switch (chave) {
    case "erro":
      return JSON.parse(erroParaLog(valor));
    case "status":
    case "ms":
      return Number.isSafeInteger(valor) ? valor : valor === null ? nulo(declaracao) : OMITIDO;
    case "metodo":
      return ehMetodoHttp(valor) ? valor : valor === null ? nulo(declaracao) : OMITIDO;
    case "codigo":
      return typeof valor === "string" && CODIGO.test(valor) && !/\d{8}/.test(valor) ? valor : OMITIDO;
    case "motivo":
      return typeof valor === "string" && (declaracao.motivos ?? []).includes(valor) ? valor : OMITIDO;
    default:
      return OMITIDO;
  }
}
