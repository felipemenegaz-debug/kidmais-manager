import type { DbExecutor } from "../db/contracts.ts";

/** A 161 inteira está aplicada? (as duas tabelas, a função de revogação e o gatilho da mescla, ligado) */
export async function linkClienteInstalado(conexao: DbExecutor): Promise<boolean> {
  const r = await conexao.query<{ ok: boolean }>(
    `SELECT to_regclass('public.cliente_links_area') IS NOT NULL
        AND to_regclass('public.area_familia_link_eventos') IS NOT NULL
        AND to_regprocedure('public.kidmais161_revogar_link_cliente(uuid,uuid,text)') IS NOT NULL
        AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('public.clientes')
                     AND tgname = 'kidmais161_clientes_mesclado_trg' AND tgenabled = 'O') AS ok`,
  );
  return r.rows[0]?.ok === true;
}

/** Segredo dos links calculados, só com a 161 no banco. Sem ela o link da festa continua aleatório, como antes (D-LC-7). */
export async function segredoSeInstalado(conexao: DbExecutor, segredo: Buffer | null): Promise<Buffer | null> {
  return segredo && (await linkClienteInstalado(conexao)) ? segredo : null;
}
