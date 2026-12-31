import { db } from '../db/postgres.ts';
import { nomePublicoDaEmpresa } from '../perfil/nome-publico.ts';
import { marcaDoBuffet } from './logo-buffet.ts';

export type MarcaDoTopo = { nome: string; logo: string | null };

/**
 * Nome e logo do buffet para o topo de uma página pública da família (hoje, a da proposta), pela mesma regra da área
 * "Minha festa": empresa ATIVA com nome público. Só enfeita: qualquer falha deixa o topo neutro, sem impedir a página.
 */
export async function marcaDoTopo(codigo: string): Promise<MarcaDoTopo | null> {
  try {
    const { rows } = await db().query<{ id: string }>("SELECT id::text AS id FROM empresas WHERE codigo = $1 AND status = 'ATIVA'", [codigo]);
    if (rows.length !== 1) return null;
    const nome = await nomePublicoDaEmpresa(db(), rows[0].id);
    if (!nome) return null;
    return { nome, logo: await marcaDoBuffet(db(), rows[0].id).then((m) => m.logoDataUrl).catch(() => null) };
  } catch {
    return null;
  }
}
