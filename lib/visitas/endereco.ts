import type { DbExecutor } from '../db/contracts.ts';
import { enderecoPublicoAbsoluto } from '../fechamentos/rota-publica.ts';

/** Endereço completo da página de visita do buffet, para copiar ou enviar. Origem da configuração do servidor, nunca do pedido. Null = sem link. */
export async function paginaDaVisita(tx: DbExecutor, empresaId: string, origem = process.env.SITE_URL || process.env.ADMIN_AUTH_ORIGIN) {
  const codigo = (await tx.query<{ codigo: string | null }>('SELECT codigo FROM empresas WHERE id=$1::uuid', [empresaId])).rows[0]?.codigo;
  return codigo ? enderecoPublicoAbsoluto(origem, codigo, '/visita') : null;
}
