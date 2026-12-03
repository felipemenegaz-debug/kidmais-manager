import { createHash } from 'node:crypto';
import { atualizarSchema, type Alvo } from './modelo.ts';
import type { DbExecutor } from '../db/contracts.ts';
import type { TenantComprovado } from '../saas/provar-tenant.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import { hojeSaoPaulo } from '../marketing/utm.ts';
import { conflito, MarketingError } from '../marketing/erros.ts';

import { filaComercial } from './fila-comercial.ts';
import { clienteDoAlvo, concluirAcao, executarOportunidade } from './service.ts';

export async function lerFila(tx: DbExecutor, tenant: TenantComprovado, alvo?:Alvo) {
  const schema=await tx.query<{ok:boolean}>(`SELECT EXISTS(SELECT 1 FROM pg_attribute
    WHERE attrelid=to_regclass('public.oportunidades_acoes') AND attname='rascunho_followup' AND NOT attisdropped) AS ok`);
  if (!schema.rows[0]?.ok) throw new MarketingError('FOLLOWUP_INDISPONIVEL','A fila comercial aguarda a atualização do banco.',503);
  const hoje = hojeSaoPaulo();
  const itens = await filaComercial(tx, tenant.empresaComprovada, hoje, Date.now(), alvo);
  return { hoje, itens: itens.map(item => ({ ...item,
    versao: createHash('sha256').update(JSON.stringify(item)).digest('hex') })) };
}
export type ItemFila = Awaited<ReturnType<typeof lerFila>>['itens'][number];

export async function atualizarFollowup(tx: DbExecutor, tenant: TenantComprovado, entrada: unknown) {
  const cmd = atualizarSchema.parse(entrada);
  const empresa = tenant.empresaComprovada;
  if (cmd.alvo.tipo === 'FECHAMENTO') await travarConfiguracaoAgenda(tx, empresa, { modo:'COMPARTILHADA', linha:'JA_TRAVADA' });
  const cliente = await clienteDoAlvo(tx, empresa, cmd.alvo);
  const { hoje, itens } = await lerFila(tx, tenant, cmd.alvo);
  const item = itens.find(i => i.id === cmd.alvo.id && i.tipo === cmd.alvo.tipo);
  if (!item || item.versao !== cmd.versao) return conflito('A oportunidade mudou. Reabra a fila.');
  if (cmd.operacao === 'adiar' && (!cmd.data || cmd.data <= hoje)) return conflito('Escolha uma data futura.');
  const criada = await executarOportunidade(tx, empresa, tenant.usuarioId, {
    acao:'agendar', alvo:cmd.alvo, esperada:item.acao, proxima:{ tipo:item.tipoAcao ?? 'WhatsApp',
      data:cmd.operacao === 'adiar' ? cmd.data! : item.data ?? hoje, observacao:item.observacao ?? undefined, responsavelId:cmd.responsavelId }
  }, tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO', tenant.membershipId);
  if (!('id' in criada) || !criada.id) throw new Error('Ação comercial indisponível.');
  await tx.query('UPDATE oportunidades_acoes SET rascunho_followup=$3 WHERE empresa_id=$1 AND id=$2',[empresa,criada.id,cmd.rascunho]);
  if (cmd.operacao === 'concluir')
    await concluirAcao(tx, empresa, tenant.usuarioId, cliente.cliente_id, cmd.alvo, criada.id);
  return { registrada:true };
}
