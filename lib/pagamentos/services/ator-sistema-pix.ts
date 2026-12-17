import type { PagamentoServiceContext } from './models';

/**
 * Ator SISTEMA da baixa automática do Pix das parcelas (166). Um contexto só vira SISTEMA quando
 * `registrarRecebimentoPixConciliado` (pagamento.service.ts) o marca aqui, depois de provar empresa e cobrança na
 * transação. A marca fica num WeakSet privado do módulo: um objeto montado por rota, corpo de pedido ou JSON nunca a
 * carrega. Só pagamento.service.ts e movimentos-consolidados.ts importam este arquivo (teste estático), e o banco
 * confere de novo pelo gatilho kidmais166_evento_sistema_pix.
 */
const MARCADOS = new WeakMap<object, { cobrancaPixId: string }>();

export function marcarSistemaPix(context: PagamentoServiceContext, cobrancaPixId: string) {
  if (context.usuarioId || context.token) throw new Error('Contexto do sistema não pode carregar usuário ou sessão.');
  MARCADOS.set(context, { cobrancaPixId });
  return context;
}

export function sistemaPixDo(context: PagamentoServiceContext) {
  return MARCADOS.get(context) ?? null;
}
