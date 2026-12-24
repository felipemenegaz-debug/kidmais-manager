import type { DbExecutor } from '../../db/contracts.ts';
import { flagLigada, type Ambiente } from '../../config/ler.ts';
import { revogarOfertasAbertas } from './equipe-ofertas-invalidar.ts';
import { MOTIVO_CANCELADA_REMOVIDO, PREFIXO_CANCELADA, SQL_DADOS_REMOVIDOS } from './equipe-dados-removidos.ts';

/**
 * Equipe da festa vista de fora do módulo da equipe (M02-F1): cancelamento, remoção da festa e retomada.
 *
 * "Desligada" (C1): com EQUIPE_ENABLED desligada nenhum caminho daqui consulta o catálogo nem as tabelas da equipe; a
 * chave é lida ANTES de qualquer consulta. Sem a 167 no banco, idem depois do catálogo. A exportação é a única leitura
 * das tabelas com a chave desligada (definição do plano: com a 167 as 4 entidades entram no pacote).
 *
 * Retomada: o que acontecer na pausa (contratação cancelada ou festa removida com a chave desligada) é reconciliado com a
 * chave ligada pela leitura da equipe DA FESTA lida (consultarEquipeDaFesta; D6 da revisão r2: a leitura não encerra
 * escala de outra festa) e pela exportação completa (a empresa inteira, antes da fotografia): a designação aberta e a
 * vaga são encerradas, com evento próprio marcado como reconciliação automática (D4). Os comandos da equipe NÃO reconciliam; eles e os conflitos já ignoram festa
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

/**
 * Encerra vagas e designações abertas (já travadas) e grava um evento por festa. `encerradaPor` = quem encerrou
 * (cancelamento: quem cancelou); null na reconciliação automática, que não tem autor (D4). O evento sempre leva
 * `usuarioId` (coluna obrigatória da 167): no cancelamento é o autor; na reconciliação é só quem estava na tela que a
 * provocou, e `dados.origem` diz isso.
 */
async function encerrar(tx: DbExecutor, empresaId: string, vagas: VagaAberta[], usuarioId: string, encerradaPor: string | null, texto: string, tipo: string,
  extra: (festaId: string) => Record<string, unknown>) {
  if (!vagas.length) return { vagas: 0, designacoes: 0 };
  const ids = vagas.map(v => v.id);
  // M02-F2: convite aberto das vagas encerradas é revogado junto (sem a 168, nada). Evento sem autor (SISTEMA) na
  // reconciliação automática; com autor (PAINEL) no cancelamento.
  await revogarOfertasAbertas(tx, { empresaId, vagaIds: ids, motivo: texto, usuarioId: encerradaPor });
  const fechadas = (await tx.query<{ vaga_id: string }>(`UPDATE festa_designacoes SET fim_vigencia=clock_timestamp(),motivo_fim=$3,encerrada_por=$4
    WHERE empresa_id=$1::uuid AND vaga_id=ANY($2::uuid[]) AND fim_vigencia IS NULL RETURNING vaga_id`, [empresaId, ids, texto, encerradaPor])).rows;
  await tx.query(`UPDATE festa_vagas SET encerrada_em=clock_timestamp(),encerrada_motivo=$3,revisao=revisao+1,atualizado_em=clock_timestamp()
    WHERE empresa_id=$1::uuid AND id=ANY($2::uuid[]) AND encerrada_em IS NULL`, [empresaId, ids, texto]);
  for (const festaId of [...new Set(vagas.map(v => v.festa_id))]) {
    const daFesta = vagas.filter(v => v.festa_id === festaId).map(v => v.id);
    await tx.query('INSERT INTO festa_equipe_eventos(empresa_id,festa_id,tipo,usuario_id,dados) VALUES($1,$2,$3,$4,$5::jsonb)',
      [empresaId, festaId, tipo, usuarioId, JSON.stringify({ motivo: texto, vagas: daFesta.length, designacoes: fechadas.filter(d => daFesta.includes(d.vaga_id)).length, ...extra(festaId) })]);
  }
  return { vagas: ids.length, designacoes: fechadas.length };
}

/**
 * Cancelamento da contratação: na MESMA transação do cancelamento (contrato já travado), encerra as designações abertas
 * e as vagas das festas do contrato. Chave desligada ou 167 ausente: no-op sem tocar a equipe (a retomada reconcilia).
 */
export async function encerrarEquipeDoContrato(tx: DbExecutor, empresaId: string, contratoId: string, usuarioId: string, motivo: string) {
  if (!(await equipeAtiva(tx))) return { vagas: 0, designacoes: 0 };
  const vagas = (await tx.query<VagaAberta>(`SELECT v.id,v.festa_id FROM festa_vagas v JOIN festas f ON f.id=v.festa_id
    WHERE f.contrato_id=$1::uuid AND v.empresa_id=$2::uuid AND v.encerrada_em IS NULL ORDER BY v.id FOR UPDATE OF v`, [contratoId, empresaId])).rows;
  // Titular com os dados removidos a pedido (D-EF-8) numa festa passada: o motivo livre fica só no contrato, sem voltar para a equipe.
  const comRemovido = vagas.length > 0 && (await tx.query<{ ok: boolean }>(`SELECT EXISTS(SELECT 1 FROM festa_designacoes d JOIN prestadores p ON p.empresa_id=d.empresa_id AND p.id=d.prestador_id
    WHERE d.empresa_id=$1::uuid AND d.vaga_id=ANY($2::uuid[]) AND d.fim_vigencia IS NULL AND NOT p.ativo AND ${SQL_DADOS_REMOVIDOS}) AS ok`, [empresaId, vagas.map(v => v.id)])).rows[0]?.ok === true;
  const texto = comRemovido ? MOTIVO_CANCELADA_REMOVIDO : (PREFIXO_CANCELADA + motivo.trim()).slice(0, 300);
  return encerrar(tx, empresaId, vagas, usuarioId, usuarioId, texto, 'EQUIPE_ENCERRADA_CANCELAMENTO', () => ({}));
}

/**
 * Retomada (C1): vagas ainda abertas de festa removida ou de contratação cancelada (o que aconteceu com a chave
 * desligada) são encerradas agora. Chamada pela leitura da equipe (só a festa lida, D6) e pela exportação completa (a
 * empresa inteira); não pelos comandos. Idempotente e seguro em paralelo: o FOR UPDATE reavalia `encerrada_em IS NULL`
 * depois da espera, então a segunda chamada não acha nada.
 *
 * Autoria (D4, sem mudar a 167): a designação fica com encerrada_por NULL (ninguém encerrou; foi reconciliação
 * automática). O evento leva dados.origem = 'RECONCILIACAO_AUTOMATICA', dados.provocadaPor ('LEITURA_DA_FESTA' ou
 * 'EXPORTACAO'), dados.fatoEm (hora real do cancelamento ou da remoção, de contratos.cancelado_em ou
 * festas.invalidada_em) e retomada: true; a hora da reconciliação é criado_em do evento e fim_vigencia/encerrada_em.
 * usuario_id do evento (obrigatório) é quem estava na tela que provocou a reconciliação, não o autor do fato.
 *
 * PRÉ-CONDIÇÃO (P2-1 do QA r2 e N1 do QA r3): chamar só DEPOIS da prova travada do tenant na MESMA transação —
 * provarTenant (leitura da equipe) ou a guarda da exportação (retomarEquipeNaExportacao, em lib/exportacao/servico.ts). Esta função não pega trava
 * de usuário nem de empresa: elas vêm da prova, no caminho e na ordem únicos dos fluxos de tenant.
 *
 * Inventário das travas da transação da retomada, na ordem em que são pegas (FK = trava implícita da checagem de chave
 * estrangeira, FOR KEY SHARE na linha referida; só quando a coluna da FK é gravada com valor novo):
 *   1. catálogo: to_regclass (equipeAtiva) — sem trava de linha.
 *   2. prova do tenant: usuarios_administrativos(usuário) FOR UPDATE → sessoes_administrativas lida sem trava →
 *      empresas de TODAS as memberships do usuário FOR UPDATE, por id → memberships ATIVAS FOR UPDATE, por id.
 *      (Empresa suspensa, na exportação: usuário FOR UPDATE → as empresas do usuário, pela tentativa de provarTenant que
 *      recusa depois de travá-las → a empresa pedida FOR UPDATE → a membership FOR UPDATE.)
 *   3. festa_vagas abertas da empresa FOR UPDATE OF v, por id (festas e contratos só lidos, sem trava).
 *   4. UPDATE festa_designacoes (linhas das vagas já travadas): encerrada_por = NULL (D4), sem checagem de FK; vaga_id e
 *      prestador_id não mudam: sem checagem (o prestador nunca é travado).
 *   5. UPDATE festa_vagas (já travadas; só colunas sem FK nem chave referida: FOR NO KEY UPDATE, sem KEY SHARE).
 *   6. INSERT festa_equipe_eventos: FK empresa → KEY SHARE na empresa (já em FOR UPDATE), FK festa → KEY SHARE na
 *      festa (única trava nova), FK usuário → KEY SHARE no usuário (já em FOR UPDATE); vaga_id e prestador_id nulos, sem
 *      checagem. O gatilho kidmais167_evento_conferir só lê (sem trava).
 * Comparação: provarTenant e os comandos seguem usuário → empresas → memberships → (agenda) → contrato → festa FOR UPDATE
 * → vagas; o cancelamento real, idem, até as vagas do contrato. A retomada pega usuário → empresas → memberships → vagas →
 * KEY SHARE na festa: a festa vem depois das vagas, mas todo escritor de vagas, designações e festa desses fluxos já
 * segura a empresa FOR UPDATE antes, então eles se serializam na empresa e esse trecho nunca corre em paralelo.
 * A trava das vagas (passo 3) é redundante para esses fluxos e fica como defesa: um escritor que encerre a vaga sem passar
 * pela empresa faz a retomada esperar e reavaliar `encerrada_em IS NULL`; sem ela, a retomada gravaria evento de uma vaga
 * que outra transação encerrou (teste N2 em equipe-retomada.postgres.test.ts).
 */
export type OrigemDaRetomada = { provocadaPor: 'LEITURA_DA_FESTA'; festaId: string } | { provocadaPor: 'EXPORTACAO' };

export async function reconciliarEquipe(tx: DbExecutor, empresaId: string, usuarioId: string, origem: OrigemDaRetomada) {
  if (!(await equipeAtiva(tx))) return { vagas: 0, designacoes: 0 };
  const festaId = origem.provocadaPor === 'LEITURA_DA_FESTA' ? origem.festaId : null;
  const linhas = (await tx.query<VagaAberta & { removida: boolean; fato_em: string | null }>(`SELECT v.id,v.festa_id,(f.invalidada_em IS NOT NULL) AS removida,
      to_char(CASE WHEN f.invalidada_em IS NOT NULL THEN f.invalidada_em ELSE co.cancelado_em END AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS fato_em
      FROM festa_vagas v JOIN festas f ON f.id=v.festa_id JOIN contratos co ON co.id=f.contrato_id
     WHERE v.empresa_id=$1::uuid AND ($2::uuid IS NULL OR v.festa_id=$2::uuid) AND v.encerrada_em IS NULL
       AND (f.invalidada_em IS NOT NULL OR co.status='CANCELADO')
     ORDER BY v.id FOR UPDATE OF v`, [empresaId, festaId])).rows;
  const removidas = linhas.filter(v => v.removida), canceladas = linhas.filter(v => !v.removida);
  const extra = (fId: string) => ({ retomada: true, origem: 'RECONCILIACAO_AUTOMATICA', provocadaPor: origem.provocadaPor, fatoEm: linhas.find(v => v.festa_id === fId)?.fato_em ?? null });
  const a = await encerrar(tx, empresaId, removidas, usuarioId, null, 'Festa removida enquanto a equipe estava desligada.', 'EQUIPE_ENCERRADA_FESTA_REMOVIDA', extra);
  const b = await encerrar(tx, empresaId, canceladas, usuarioId, null, 'Contratação cancelada enquanto a equipe estava desligada.', 'EQUIPE_ENCERRADA_CANCELAMENTO', extra);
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
