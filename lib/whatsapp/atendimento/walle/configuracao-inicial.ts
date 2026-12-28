import type { DbExecutor } from '../../../db/contracts.ts';
import type { ConfiguracaoAtendimento } from '../core.ts';

/**
 * Configuração de quem ainda não salvou a do atendimento: desligada, sem respostas e com o nome do cadastro DESTA
 * empresa. Um nome fixo aqui apresentaria o Wall-e em nome de outra empresa. Só leitura, na transação do tenant.
 */
export async function configuracaoInicial(tx: DbExecutor, empresaId: string): Promise<ConfiguracaoAtendimento> {
  const nome = (await tx.query<{ nome: string }>('SELECT nome FROM empresas WHERE id=$1::uuid', [empresaId])).rows[0]?.nome?.trim();
  return { ativo: false, nome: nome || 'nossa empresa', perguntas: [], limites: { respostasPor24h: 20 } };
}
