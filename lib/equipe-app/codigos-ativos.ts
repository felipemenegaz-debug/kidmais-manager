/**
 * Códigos de cadastro ativos em memória, só para escolher a cota quando não há origem confiável (mesmo desenho de
 * lib/http/empresas-publicas.ts). Qualquer consulta dispara no máximo uma carga por intervalo, compartilhada: tentativas em série não viram
 * uma consulta cada, e código pausado ou aberto em outro processo é percebido na carga seguinte. Abrir e pausar aqui valem na hora
 * (`anotar`, depois do commit). Nada aqui libera acesso; quem decide se o código vale é o banco, na hora de responder e de gravar.
 */
export const INTERVALO_MS = 30_000;
const CAPACIDADE = 20_000;
export type CarregarCodigos = (limite: number) => Promise<Array<{ codigo: string; empresa_id: string }>>;

export function criarCodigosAtivos(carregar: CarregarCodigos, agora: () => number = () => Date.now()) {
  let ativos = new Map<string, string>(), ultima = Number.NEGATIVE_INFINITY, emCurso: Promise<void> | null = null;
  const noMeio = new Map<string, string | null>();
  const aplicar = (empresaId: string, codigo: string | null) => {
    for (const [c, e] of ativos) if (e === empresaId) ativos.delete(c);
    if (codigo) ativos.set(codigo, empresaId);
  };
  return {
    async empresaDo(codigo: string): Promise<string | null> {
      if (!emCurso && agora() - ultima >= INTERVALO_MS) {
        ultima = agora(); noMeio.clear();
        // O que mudou durante a carga vence o que ela leu.
        emCurso = carregar(CAPACIDADE).then(ls => { ativos = new Map(ls.map(l => [l.codigo, l.empresa_id])); for (const [e, c] of noMeio) aplicar(e, c); }, () => undefined).finally(() => { emCurso = null; });
      }
      await emCurso;
      return ativos.get(codigo) ?? null;
    },
    /** O código que a empresa tem aberto agora; null, pausado. */
    anotar(empresaId: string, codigo: string | null) { if (emCurso) noMeio.set(empresaId, codigo); aplicar(empresaId, codigo); },
  };
}
