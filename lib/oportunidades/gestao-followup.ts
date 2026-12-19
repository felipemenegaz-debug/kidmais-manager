import { createHash } from 'node:crypto';
import { atualizarMcpSchema, atualizarSchema, LIMITE_RASCUNHO, type Alvo } from './modelo.ts';
import { registrarEventoHistorico } from '../clientes/repositories/historico.repository.ts';
import type { DbExecutor } from '../db/contracts.ts';
import type { TenantComprovado, TenantLido } from '../saas/provar-tenant.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import { hojeSaoPaulo } from '../marketing/utm.ts';
import { conflito, MarketingError } from '../marketing/erros.ts';

import { dataDoItem, filaComercial, resumoFilaComercial, type Pagina } from './fila-comercial.ts';
import { acaoAberta, clienteDoAlvo, concluirAcao, executarOportunidade, exigirResponsavel, gravarResponsavelDoAlvo, responsavelDoAlvo, temRascunhoFollowup } from './service.ts';

/**
 * Fila comercial com a versão de cada item devolvido. Com `pagina`, só a página é lida e versionada; `total` conta todos.
 * A versão é o hash do item inteiro, e `responsavelId` é o responsável efetivo da ação aberta (fila-comercial.ts): uma
 * troca só da ação pelo MCP muda a versão, e o painel aberto antes recebe o conflito ao salvar (Astra r8).
 */
export async function lerFila(tx: DbExecutor, tenant: TenantComprovado | TenantLido, alvo?:Alvo, pagina?:Pagina) {
  if (!(await temRascunhoFollowup(tx))) throw new MarketingError('FOLLOWUP_INDISPONIVEL','A fila comercial aguarda a atualização do banco.',503);
  const hoje = hojeSaoPaulo();
  const { itens, total } = await filaComercial(tx, tenant.empresaComprovada, hoje, Date.now(), alvo, pagina);
  return { hoje, total, itens: itens.map(item => ({ ...item,
    versao: createHash('sha256').update(JSON.stringify(item)).digest('hex') })) };
}
export type ItemFila = Awaited<ReturnType<typeof lerFila>>['itens'][number];

/** Os contadores do Dashboard, contados no banco sobre a mesma classificação da fila (sem carregar os cartões). */
export async function resumoFila(tx: DbExecutor, tenant: TenantComprovado | TenantLido) {
  if (!(await temRascunhoFollowup(tx))) throw new MarketingError('FOLLOWUP_INDISPONIVEL','A fila comercial aguarda a atualização do banco.',503);
  return resumoFilaComercial(tx, tenant.empresaComprovada, hojeSaoPaulo(), Date.now());
}

/** Marca que o ocultador de dados pessoais deixa no lugar do dado ("[número omitido]", "[e-mail omitido]"...). */
const MARCA_OCULTA = /\[[^\]\n]{1,40} omitid[oa]s?\]/u;
/**
 * Rascunho a gravar (`valor`) ou recusa (null). `enviado` null (MCP, ou painel com o campo não editado) mantém o rascunho validado pela versão como
 * está, inclusive sem rascunho (NULL): é o que a listagem devolve para um cartão sem rascunho. Quem viu o rascunho por
 * `rascunhoVisto` (o assistente vê a versão com dados ocultos): devolver o que viu mantém o original; um texto novo com
 * marca de dado oculto apagaria o dado e é recusado.
 */
export function rascunhoParaGravar(enviado: string | null, original: string | null, rascunhoVisto?: (t: string) => string): { valor: string | null } | null {
  if (enviado === null) return { valor: original };
  if (!rascunhoVisto) return { valor: enviado };
  if (original !== null && enviado === rascunhoVisto(original).trim()) return { valor: original };
  return MARCA_OCULTA.test(enviado) ? null : { valor: enviado };
}

export async function atualizarFollowup(tx: DbExecutor, tenant: TenantComprovado, entrada: unknown,
  opcoes: { rascunhoVisto?: (t: string) => string; semCadastro?: boolean; responsavelSoDaAcao?: boolean } = {}) {
  // MCP (responsavelSoDaAcao, Astra r7): o responsável informado troca só o da ação; o do contato ou da negociação fica.
  const soAcao = opcoes.responsavelSoDaAcao === true;
  // Quem viu o rascunho com dados ocultos (o MCP) pode devolver a cópia que leu, maior que o original; o limite vale
  // para o texto gravado, conferido depois de reconhecer a cópia.
  const lido = (opcoes.rascunhoVisto ? atualizarMcpSchema : atualizarSchema).parse(entrada);
  // O banco devolve UUID em minúsculas (id::text). Um UUID válido em maiúsculas (o assistente pode mandar assim) não
  // acharia o cartão na fila (conflito falso) e pareceria troca de responsável no histórico: compara-se em minúsculas.
  const cmd = { ...lido, alvo: { ...lido.alvo, id: lido.alvo.id.toLowerCase() }, responsavelId: lido.responsavelId.toLowerCase() };
  const empresa = tenant.empresaComprovada;
  if (cmd.alvo.tipo === 'FECHAMENTO') await travarConfiguracaoAgenda(tx, empresa, { modo:'COMPARTILHADA', linha:'JA_TRAVADA' });
  // MCP (semCadastro): a escrita se limita à ação; o cartão sem cliente é recusado antes de qualquer gravação, e o adiar
  // abaixo (executarOportunidade) já encontra o cliente vinculado, sem criar nem vincular nada.
  const cliente = await clienteDoAlvo(tx, empresa, cmd.alvo, undefined, { semCadastro: opcoes.semCadastro });
  const { hoje, itens } = await lerFila(tx, tenant, cmd.alvo);
  const item = itens.find(i => i.id === cmd.alvo.id && i.tipo === cmd.alvo.tipo);
  if (!item || item.versao !== cmd.versao) return conflito('A oportunidade mudou. Reabra a fila.');
  if (cmd.operacao === 'adiar' && (!cmd.data || cmd.data <= hoje)) return conflito('Escolha uma data futura.');
  const gravar = rascunhoParaGravar(cmd.rascunho, item.rascunho, opcoes.rascunhoVisto);
  if (gravar === null) return conflito('O rascunho tem dados ocultos. Revise-o no painel.');
  const rascunho = gravar.valor;
  if (rascunho !== null && rascunho.length > LIMITE_RASCUNHO) throw new MarketingError('RASCUNHO_LONGO','O rascunho passa de 1000 caracteres.',400);
  if (cmd.operacao !== 'adiar' && item.acao) {
    // Revisar ou concluir a ação aberta que a versão validou: o rascunho e o responsável ficam nela e, ao concluir, é
    // ela que vira FEITA. Nenhuma ação substituta é criada.
    if ((await acaoAberta(tx, empresa, cmd.alvo))?.id !== item.acao) return conflito('A oportunidade mudou. Reabra a fila.');
    await exigirResponsavel(tx, empresa, cmd.responsavelId);
    const antes = (await tx.query<{ responsavel: string | null; rascunho: string | null }>(
      'SELECT responsavel_id::text AS responsavel,rascunho_followup AS rascunho FROM oportunidades_acoes WHERE empresa_id=$1 AND id=$2',[empresa,item.acao])).rows[0];
    const responsavelAlvoAnterior = await responsavelDoAlvo(tx, empresa, cmd.alvo);
    await tx.query('UPDATE oportunidades_acoes SET rascunho_followup=$3,responsavel_id=$4 WHERE empresa_id=$1 AND id=$2 AND encerrada_em IS NULL',
      [empresa,item.acao,rascunho,cmd.responsavelId]);
    if (!soAcao) await gravarResponsavelDoAlvo(tx, empresa, cmd.alvo, cmd.responsavelId);
    // A revisão entra no histórico de Oportunidades quando muda algo: quem revisou, a ação, a troca de responsável (da ação
    // e, pelo painel, do alvo) e se o rascunho mudou. O texto do rascunho fica só no campo próprio.
    const trocouResponsavel = antes?.responsavel !== cmd.responsavelId || (!soAcao && responsavelAlvoAnterior !== cmd.responsavelId);
    const rascunhoAlterado = (antes?.rascunho ?? null) !== rascunho;
    if (trocouResponsavel || rascunhoAlterado)
      await registrarEventoHistorico({clienteId:cliente.cliente_id,usuarioId:tenant.usuarioId,tipoEvento:'OPORTUNIDADE_ACAO_REVISADA',origem:'CRM_INTERNO',
        entidadeTipo:cmd.alvo.tipo,entidadeId:cmd.alvo.id,metadata:{acaoId:item.acao,responsavelAnteriorId:antes?.responsavel ?? null,
          responsavelAlvoAnteriorId:responsavelAlvoAnterior,responsavelId:cmd.responsavelId,rascunhoAlterado}},tx);
    if (cmd.operacao === 'concluir') await concluirAcao(tx, empresa, tenant.usuarioId, cliente.cliente_id, cmd.alvo, item.acao);
    return { registrada:true };
  }
  // Data da ação criada: a escolhida no adiar; senão a do compromisso pendente quando ele é o motivo; para mensagem nova
  // ou proposta, o dia da revisão. Uma promessa já cumprida não volta como data da ação (o cartão viraria "Retorno
  // vencido"; Astra r6).
  const dataDaAcao = cmd.operacao === 'adiar' ? cmd.data! : dataDoItem(item.motivo, item.data) ?? hoje;
  const criada = await executarOportunidade(tx, empresa, tenant.usuarioId, {
    acao:'agendar', alvo:cmd.alvo, esperada:item.acao, proxima:{ tipo:item.tipoAcao ?? 'WhatsApp',
      data:dataDaAcao, observacao:item.observacao ?? undefined, responsavelId:cmd.responsavelId }
  }, tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO', tenant.membershipId, { manterResponsavelDoAlvo: soAcao });
  if (!('id' in criada) || !criada.id) throw new Error('Ação comercial indisponível.');
  await tx.query('UPDATE oportunidades_acoes SET rascunho_followup=$3 WHERE empresa_id=$1 AND id=$2',[empresa,criada.id,rascunho]);
  if (cmd.operacao === 'concluir')
    await concluirAcao(tx, empresa, tenant.usuarioId, cliente.cliente_id, cmd.alvo, criada.id);
  return { registrada:true };
}
