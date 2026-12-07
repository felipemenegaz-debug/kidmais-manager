import type { DbExecutor } from '../../db/contracts';
import type { RevisaoInicial } from '../services/revisao-inicial';
import { lerControleCriacao, reservaAoLiberarLigada, reservasInstaladas } from './instaladas';
import { lerFechamentoDaReserva, travarCatalogo, travarSinal, type FechamentoDaReserva, type SinalTravado } from './fontes';

/**
 * Resultado das pré-travas da criação (21.36.2, 21.37 P2-1):
 * - HOJE: chave desligada (E1), tabela ausente ou criação suspensa (E3): liberação de hoje, nenhuma conferência da F4;
 * - HABILITADA (E4): C pega, recebimento e catálogo travados e, com unidade, a habilitação; a marca "feitas" só existe
 *   neste estado e só depois da habilitação. Quem já tem o contexto (composta nativa) não repete nada.
 */
export type ContextoReserva =
    | { modo: 'HOJE'; instalada: boolean }
    | { modo: 'HABILITADA'; instalada: true; feitas: true; f: FechamentoDaReserva; sinal: SinalTravado | null };

/**
 * Passo 1, itens 6 a 9, depois de empresa → G → fechamento → contrato → fluxo (travarContratacao) e ANTES de qualquer
 * trava de data: C + controle (instrução separada); recebimento `FOR UPDATE` e validade em instrução separada; catálogo
 * `FOR KEY SHARE`; `kidmais062_travar_habilitacao(unidade)` quando a unidade está preenchida. Fora de SAVEPOINT.
 * Sem controle: 503 (E2), nada gravado.
 */
export async function preTravasDaReserva(tx: DbExecutor, alvo: { fechamentoId: string; proposta: RevisaoInicial | null },
    ja?: ContextoReserva): Promise<ContextoReserva> {
    if (ja) return ja;
    if (!reservaAoLiberarLigada()) return { modo: 'HOJE', instalada: await reservasInstaladas(tx) };
    if (!(await reservasInstaladas(tx))) return { modo: 'HOJE', instalada: false };
    if ((await lerControleCriacao(tx)) === 'SUSPENSA') return { modo: 'HOJE', instalada: true };
    return travarFontesDaCriacao(tx, alvo);
}

/** Itens 7 a 9 (depois de C e do controle): recebimento, catálogo e habilitação; a marca "feitas" vem por último. */
export async function travarFontesDaCriacao(tx: DbExecutor, alvo: { fechamentoId: string; proposta: RevisaoInicial | null })
    : Promise<Extract<ContextoReserva, { modo: 'HABILITADA' }>> {
    const f = await lerFechamentoDaReserva(tx, alvo.fechamentoId);
    const sinal = await travarSinal(tx, f);
    await travarCatalogo(tx, f, alvo.proposta);
    if (f.unidadeId) await tx.query('SELECT public.kidmais062_travar_habilitacao($1::uuid)', [f.unidadeId]);
    return { modo: 'HABILITADA', instalada: true, feitas: true, f, sinal };
}
