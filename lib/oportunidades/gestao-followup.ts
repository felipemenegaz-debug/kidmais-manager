import { createHash } from 'node:crypto';
import { atualizarSchema, type Alvo } from './modelo.ts';
import type { DbExecutor } from '../db/contracts.ts';
import type { TenantComprovado } from '../saas/provar-tenant.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import { hojeSaoPaulo } from '../marketing/utm.ts';
import { conflito, MarketingError } from '../marketing/erros.ts';

import { filaComercial, type Pagina } from './fila-comercial.ts';
import { acaoAberta, clienteDoAlvo, concluirAcao, executarOportunidade, exigirResponsavel, gravarResponsavelDoAlvo } from './service.ts';

/** Fila comercial com a versão de cada item devolvido. Com `pagina`, só a página é lida e versionada; `total` conta todos. */
export async function lerFila(tx: DbExecutor, tenant: TenantComprovado, alvo?:Alvo, pagina?:Pagina) {
  const schema=await tx.query<{ok:boolean}>(`SELECT EXISTS(SELECT 1 FROM pg_attribute
    WHERE attrelid=to_regclass('public.oportunidades_acoes') AND attname='rascunho_followup' AND NOT attisdropped) AS ok`);
  if (!schema.rows[0]?.ok) throw new MarketingError('FOLLOWUP_INDISPONIVEL','A fila comercial aguarda a atualização do banco.',503);
  const hoje = hojeSaoPaulo();
  const { itens, total } = await filaComercial(tx, tenant.empresaComprovada, hoje, Date.now(), alvo, pagina);
  return { hoje, total, itens: itens.map(item => ({ ...item,
    versao: createHash('sha256').update(JSON.stringify(item)).digest('hex') })) };
}
export type ItemFila = Awaited<ReturnType<typeof lerFila>>['itens'][number];

/** Marca que o ocultador de dados pessoais deixa no lugar do dado ("[telefone omitido]", "[e-mail omitido]"...). */
const MARCA_OCULTA = /\[[^\]\n]{1,40} omitid[oa]s?\]/u;
/**
 * Rascunho a gravar quando quem escreve viu o rascunho por `rascunhoVisto` (o assistente vê a versão com dados ocultos):
 * devolver o que viu mantém o original; um texto novo com marca de dado oculto apagaria o dado e é recusado (null).
 */
export function rascunhoParaGravar(enviado: string, original: string | null, rascunhoVisto?: (t: string) => string) {
  if (!rascunhoVisto) return enviado;
  if (original !== null && enviado === rascunhoVisto(original).trim()) return original;
  return MARCA_OCULTA.test(enviado) ? null : enviado;
}

export async function atualizarFollowup(tx: DbExecutor, tenant: TenantComprovado, entrada: unknown,
  opcoes: { rascunhoVisto?: (t: string) => string } = {}) {
  const cmd = atualizarSchema.parse(entrada);
  const empresa = tenant.empresaComprovada;
  if (cmd.alvo.tipo === 'FECHAMENTO') await travarConfiguracaoAgenda(tx, empresa, { modo:'COMPARTILHADA', linha:'JA_TRAVADA' });
  const cliente = await clienteDoAlvo(tx, empresa, cmd.alvo);
  const { hoje, itens } = await lerFila(tx, tenant, cmd.alvo);
  const item = itens.find(i => i.id === cmd.alvo.id && i.tipo === cmd.alvo.tipo);
  if (!item || item.versao !== cmd.versao) return conflito('A oportunidade mudou. Reabra a fila.');
  if (cmd.operacao === 'adiar' && (!cmd.data || cmd.data <= hoje)) return conflito('Escolha uma data futura.');
  const rascunho = rascunhoParaGravar(cmd.rascunho, item.rascunho, opcoes.rascunhoVisto);
  if (rascunho === null) return conflito('O rascunho tem dados ocultos. Revise-o no painel.');
  if (cmd.operacao !== 'adiar' && item.acao) {
    // Revisar ou concluir a ação aberta que a versão validou: o rascunho e o responsável ficam nela e, ao concluir, é
    // ela que vira FEITA. Nenhuma ação substituta é criada.
    if ((await acaoAberta(tx, empresa, cmd.alvo))?.id !== item.acao) return conflito('A oportunidade mudou. Reabra a fila.');
    await exigirResponsavel(tx, empresa, cmd.responsavelId);
    await tx.query('UPDATE oportunidades_acoes SET rascunho_followup=$3,responsavel_id=$4 WHERE empresa_id=$1 AND id=$2 AND encerrada_em IS NULL',
      [empresa,item.acao,rascunho,cmd.responsavelId]);
    await gravarResponsavelDoAlvo(tx, empresa, cmd.alvo, cmd.responsavelId);
    if (cmd.operacao === 'concluir') await concluirAcao(tx, empresa, tenant.usuarioId, cliente.cliente_id, cmd.alvo, item.acao);
    return { registrada:true };
  }
  const criada = await executarOportunidade(tx, empresa, tenant.usuarioId, {
    acao:'agendar', alvo:cmd.alvo, esperada:item.acao, proxima:{ tipo:item.tipoAcao ?? 'WhatsApp',
      data:cmd.operacao === 'adiar' ? cmd.data! : item.data ?? hoje, observacao:item.observacao ?? undefined, responsavelId:cmd.responsavelId }
  }, tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO', tenant.membershipId);
  if (!('id' in criada) || !criada.id) throw new Error('Ação comercial indisponível.');
  await tx.query('UPDATE oportunidades_acoes SET rascunho_followup=$3 WHERE empresa_id=$1 AND id=$2',[empresa,criada.id,rascunho]);
  if (cmd.operacao === 'concluir')
    await concluirAcao(tx, empresa, tenant.usuarioId, cliente.cliente_id, cmd.alvo, criada.id);
  return { registrada:true };
}
