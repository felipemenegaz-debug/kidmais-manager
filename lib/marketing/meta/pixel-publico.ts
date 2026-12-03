import { withTransaction } from '../../db/postgres.ts';
import { cicloMetaLigado } from './ciclo-embutido.ts';
import { escopoDaEmpresaMeta } from './escopo.ts';

/**
 * Pixel que a página pública da empresa carrega (depois do Aceitar): só com a integração LIGADA. Qualquer falha
 * (147 ausente, banco fora) abre a página sem aviso de cookies e sem pixel.
 */
export async function pixelPublicoDaEmpresa(empresaId: string | null | undefined) {
  if (!empresaId) return { pixelId: null };
  try {
    return await withTransaction(async (tx) => {
      await escopoDaEmpresaMeta(tx, empresaId);
      const { rows } = await tx.query<{ pixel_id: string }>(
        `SELECT c.pixel_id FROM meta_capi_configuracoes c
          WHERE c.empresa_id=$1 AND c.ligado AND c.pixel_id IS NOT NULL`,
        [empresaId]);
      const pixelId = rows[0]?.pixel_id ?? null;
      return { pixelId, empresaIdDeCaptura: pixelId && cicloMetaLigado(process.env) ? empresaId : undefined };
    });
  } catch {
    return { pixelId: null };
  }
}

/** Site de venda do iA.Fest (/conheca): pixel próprio por variável de ambiente; sem ela, nada carrega. */
export function pixelDoSiteIafest(env: Record<string, string | undefined> = process.env) {
  const v = env.NEXT_PUBLIC_META_PIXEL_IAFEST?.trim();
  return v && /^[0-9]{5,20}$/.test(v) ? v : null;
}

/** Empresa da página legada (Kidmais): o id configurado no ambiente, já conferido por modoEmpresaPublicaLegada. */
export function empresaDaPaginaLegada(env: Record<string, string | undefined> = process.env) {
  return env.AGENDA_PUBLICA_EMPRESA_ID?.trim().toLowerCase() || null;
}
