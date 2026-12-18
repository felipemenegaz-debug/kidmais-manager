import type { DbExecutor } from '../../db/contracts.ts';
import { flagLigada, type Ambiente } from '../../config/ler.ts';

/**
 * Equipe da festa vista de fora do módulo da equipe (M02-F1): cancelamento, remoção da festa e retomada.
 *
 * "Desligada" (C1): com EQUIPE_ENABLED desligada nenhum caminho daqui consulta o catálogo nem as tabelas da equipe; a
 * chave é lida ANTES de qualquer consulta. Sem a 167 no banco, idem depois do catálogo. A exportação é a única leitura
 * das tabelas com a chave desligada (definição do plano: com a 167 as 4 entidades entram no pacote).
 *
 * Retomada: o que acontecer na pausa (contratação cancelada ou festa removida com a chave desligada) é reconciliado na
 * primeira leitura da equipe (consultarEquipeDaFesta) ou exportação completa com a chave ligada: a designação aberta e a
 * vaga são encerradas, com evento próprio. Os comandos da equipe NÃO reconciliam; eles e os conflitos já ignoram festa
 * cancelada ou removida, então nada volta a parecer vigente (nem no previsto, nos conflitos ou no pacote exportado).
 * Nada aqui cria ou altera conta a pagar.
 */

export function equipeLigadaNoAmbiente(env: Ambiente = process.env) { return flagLigada('EQUIPE_ENABLED', env); }

/** Chave ligada E 167 presente. Com a chave desligada devolve false sem nenhuma consulta. */
export async function equipeAtiva(tx: DbExecutor, env: Ambiente = process.env) {
  if (!equipeLigadaNoAmbiente(env)) return false;
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.festa_equipe_eventos') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

type VagaAberta = { id: string; festa_id: string };

/** Encerra vagas e designações abertas (já travadas) e grava um evento por festa. */
async function encerrar(tx: DbExecutor, empresaId: string, vagas: VagaAberta[], usuarioId: string, texto: string, tipo: string, extra: Record<string, unknown>) {
  if (!vagas.length) return { vagas: 0, designacoes: 0 };
  const ids = vagas.map(v => v.id);
  const fechadas = (await tx.query<{ vaga_id: string }>(`UPDATE festa_designacoes SET fim_vigencia=clock_timestamp(),motivo_fim=$3,encerrada_por=$4
    WHERE empresa_id=$1::uuid AND vaga_id=ANY($2::uuid[]) AND fim_vigencia IS NULL RETURNING vaga_id`, [empresaId, ids, texto, usuarioId])).rows;
  await tx.query(`UPDATE festa_vagas SET encerrada_em=clock_timestamp(),encerrada_motivo=$3,revisao=revisao+1,atualizado_em=clock_timestamp()
    WHERE empresa_id=$1::uuid AND id=ANY($2::uuid[]) AND encerrada_em IS NULL`, [empresaId, ids, texto]);
  for (const festaId of [...new Set(vagas.map(v => v.festa_id))]) {
    const daFesta = vagas.filter(v => v.festa_id === festaId).map(v => v.id);
    await tx.query('INSERT INTO festa_equipe_eventos(empresa_id,festa_id,tipo,usuario_id,dados) VALUES($1,$2,$3,$4,$5::jsonb)',
      [empresaId, festaId, tipo, usuarioId, JSON.stringify({ motivo: texto, vagas: daFesta.length, designacoes: fechadas.filter(d => daFesta.includes(d.vaga_id)).length, ...extra })]);
  }
  return { vagas: ids.length, designacoes: fechadas.length };
}

/**
 * Cancelamento da contratação: na MESMA transação do cancelamento (contrato já travado), encerra as designações abertas
 * e as vagas das festas do contrato. Chave desligada ou 167 ausente: no-op sem tocar a equipe (a retomada reconcilia).
 */
export async function encerrarEquipeDoContrato(tx: DbExecutor, empresaId: string, contratoId: string, usuarioId: string, motivo: string) {
  if (!(await equipeAtiva(tx))) return { vagas: 0, designacoes: 0 };
  const texto = ('Contratação cancelada: ' + motivo.trim()).slice(0, 300);
  const vagas = (await tx.query<VagaAberta>(`SELECT v.id,v.festa_id FROM festa_vagas v JOIN festas f ON f.id=v.festa_id
    WHERE f.contrato_id=$1::uuid AND v.empresa_id=$2::uuid AND v.encerrada_em IS NULL ORDER BY v.id FOR UPDATE OF v`, [contratoId, empresaId])).rows;
  return encerrar(tx, empresaId, vagas, usuarioId, texto, 'EQUIPE_ENCERRADA_CANCELAMENTO', {});
}

/**
 * Retomada (C1): vagas ainda abertas de festa removida ou de contratação cancelada (o que aconteceu com a chave
 * desligada) são encerradas agora. Chamada pela leitura da equipe e pela exportação completa (não pelos comandos).
 * Idempotente e seguro em paralelo: o FOR UPDATE reavalia `encerrada_em IS NULL` depois da espera, então a segunda
 * chamada não acha nada. Escopo: a empresa (e a festa, quando informada).
 *
 * Ordem das travas (P2-1 do QA r2): a empresa (FOR UPDATE) ANTES das vagas, a mesma ordem de todos os caminhos que
 * passam por provarTenant (leitura e comandos da equipe, cancelamento e remoção reais: usuário → empresas → contrato/
 * festa → vagas). Na leitura a empresa já está travada (no-op); na exportação a transação da retomada é própria e, sem
 * esta trava, pegava as vagas e só depois a empresa (FOR KEY SHARE pela FK do evento): ciclo 40P01 com a leitura.
 * Agora a segunda retomada da mesma empresa (leitura, exportação de outra instância) espera a primeira e não acha nada.
 */
export async function reconciliarEquipe(tx: DbExecutor, empresaId: string, usuarioId: string, festaId: string | null = null) {
  if (!(await equipeAtiva(tx))) return { vagas: 0, designacoes: 0 };
  await tx.query('SELECT id FROM empresas WHERE id=$1::uuid FOR UPDATE', [empresaId]);
  const linhas = (await tx.query<VagaAberta & { removida: boolean }>(`SELECT v.id,v.festa_id,(f.invalidada_em IS NOT NULL) AS removida
      FROM festa_vagas v JOIN festas f ON f.id=v.festa_id JOIN contratos co ON co.id=f.contrato_id
     WHERE v.empresa_id=$1::uuid AND ($2::uuid IS NULL OR v.festa_id=$2::uuid) AND v.encerrada_em IS NULL
       AND (f.invalidada_em IS NOT NULL OR co.status='CANCELADO')
     ORDER BY v.id FOR UPDATE OF v`, [empresaId, festaId])).rows;
  const removidas = linhas.filter(v => v.removida), canceladas = linhas.filter(v => !v.removida);
  const a = await encerrar(tx, empresaId, removidas, usuarioId, 'Festa removida enquanto a equipe estava desligada.', 'EQUIPE_ENCERRADA_FESTA_REMOVIDA', { retomada: true });
  const b = await encerrar(tx, empresaId, canceladas, usuarioId, 'Contratação cancelada enquanto a equipe estava desligada.', 'EQUIPE_ENCERRADA_CANCELAMENTO', { retomada: true });
  return { vagas: a.vagas + b.vagas, designacoes: a.designacoes + b.designacoes };
}

/**
 * Remoção da festa (C6): vaga (aberta ou encerrada) ou designação conta como atividade registrada. Chamado com o
 * contrato e a festa já travados (mesma trava dos comandos da equipe). Chave desligada ou 167 ausente: false, sem
 * consulta da equipe.
 */
export async function festaTemEscala(tx: DbExecutor, festaId: string) {
  if (!(await equipeAtiva(tx))) return false;
  return (await tx.query<{ tem: boolean }>('SELECT EXISTS(SELECT 1 FROM festa_vagas WHERE festa_id=$1::uuid) AS tem', [festaId])).rows[0]?.tem === true;
}
