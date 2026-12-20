import type { DbExecutor } from './contracts.ts';

/**
 * Catálogo da 169 (M02-F1c.1), em lib/db como as outras sondagens de catálogo (comercial e equipe já dependem de db; uma
 * dependência direta comercial -> equipe fecharia um ciclo, regra 7 de lib/arquitetura): a MESMA verificação
 * para o serviço da regra (equipe/regra.service.ts) e para a exclusão de pacote (comercial/pacotes-admin.ts).
 * Uma consulta: quantas das quatro tabelas existem e se a proteção contra faixas sobrepostas (EXCLUDE
 * kidmais169_faixas_sem_sobreposicao em equipe_regra_faixas) está lá. r3 (P3 do Astra): a exclusão não pode achar
 * "completo" um catálogo que o serviço acha indisponível.
 */
export type CatalogoRegra = { tabelas: number; protecao: boolean };

export async function catalogoRegra(tx: DbExecutor): Promise<CatalogoRegra> {
  const r = await tx.query<{ tabelas: number; protecao: boolean }>(`SELECT ((to_regclass('public.equipe_regras') IS NOT NULL)::int
      + (to_regclass('public.equipe_regra_faixas') IS NOT NULL)::int
      + (to_regclass('public.equipe_regra_funcoes') IS NOT NULL)::int
      + (to_regclass('public.equipe_regra_faixa_funcoes') IS NOT NULL)::int) AS tabelas,
    EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kidmais169_faixas_sem_sobreposicao' AND contype = 'x'
             AND conrelid = to_regclass('public.equipe_regra_faixas')) AS protecao`);
  return { tabelas: Number(r.rows[0]?.tabelas ?? -1), protecao: r.rows[0]?.protecao === true };
}

/** As quatro tabelas e a proteção: o que a regra precisa para funcionar. */
export const catalogoCompleto = (c: CatalogoRegra) => c.tabelas === 4 && c.protecao;
/** Nenhuma das quatro tabelas nem a proteção: banco antes da 169. */
export const catalogoAusente = (c: CatalogoRegra) => c.tabelas === 0 && !c.protecao;
