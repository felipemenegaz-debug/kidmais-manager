/**
 * Códigos de cadastro ativos em memória, só para escolher a cota quando não há origem confiável (mesmo desenho de
 * lib/http/empresas-publicas.ts). Código fora do índice dispara no máximo uma carga por intervalo, compartilhada: tentativas em série não
 * viram uma consulta cada. Nada aqui libera acesso; quem decide se o código vale é o banco, na hora de responder e de gravar.
 */
export const INTERVALO_MS = 30_000;
const CAPACIDADE = 20_000;
export type CarregarCodigos = (limite: number) => Promise<Array<{ codigo: string; empresa_id: string }>>;

export function criarCodigosAtivos(carregar: CarregarCodigos, agora: () => number = Date.now) {
  let ativos = new Map<string, string>(), ultima = Number.NEGATIVE_INFINITY, emCurso: Promise<void> | null = null;
  return async (codigo: string): Promise<string | null> => {
    if (!ativos.has(codigo)) {
      if (!emCurso && agora() - ultima >= INTERVALO_MS) {
        ultima = agora();
        emCurso = carregar(CAPACIDADE).then(ls => { ativos = new Map(ls.map(l => [l.codigo, l.empresa_id])); }, () => undefined).finally(() => { emCurso = null; });
      }
      await emCurso;
    }
    return ativos.get(codigo) ?? null;
  };
}
