import { conferenciaRecente } from "./conferencia-recente.ts";

// O Next empacota as rotas separadamente; cada pacote teria a própria cópia deste módulo. A instância fica no globalThis
// (como o pool de lib/db/postgres.ts) para o health e as leituras dos convites dividirem o mesmo sucesso.
const CHAVE = Symbol.for("kidmais.saude.ambiente-festa-recente");
type Global = typeof globalThis & { [CHAVE]?: () => Promise<void> };

/**
 * Conferência da estrutura da Festa com o sucesso guardado por 5 minutos, uma por processo. Só para o health e para
 * leituras: quem escreve confere a cada operação (`ambienteFesta`). A falha sobe igual e nunca é guardada.
 * `conferir` vem da rota (este módulo não depende de banco nem de Festa) e é sempre `validarAmbienteFesta` sobre `db()`:
 * vale a da primeira chamada do processo.
 */
export function ambienteFestaRecente(conferir: () => Promise<void>): Promise<void> {
  const g = globalThis as Global;
  return (g[CHAVE] ??= conferenciaRecente(conferir))();
}
