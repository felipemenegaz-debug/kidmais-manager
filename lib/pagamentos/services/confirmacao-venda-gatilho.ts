import { empresaDoFechamento } from '../../agenda/trava-configuracao.ts';
import { registrarAuditoria } from '../../clientes/repositories/auditoria.repository.ts';
import type { DbExecutor } from '../../db/contracts.ts';
import { registrar } from '../../log/registro.ts';
import type { PagamentoServiceContext } from './models.ts';

const ORIGEM = {
  ASSINATURA_OTP: 'CONTRATO_PUBLICO',
  ASSINATURA_PAPEL_CLIENTE: 'CONTRATO_ADMIN',
  ALTERACAO_FINANCEIRA: 'ALTERACAO_FINANCEIRA',
  CRONOGRAMA_REPROGRAMADO: 'CRONOGRAMA_FINANCEIRO',
} as const;

type GatilhoVenda = keyof typeof ORIGEM;
type PedidoGatilho = { fechamentoId: string; empresaId?: string; gatilho: GatilhoVenda };
type ContextoGatilho = Pick<PagamentoServiceContext, 'usuarioId' | 'requestId' | 'ip' | 'userAgent'>;

const VERIFICACAO = 'kidmais_venda_gatilho';
const DIFERIDAS = 'kidmais_venda_gatilho_diferidas';
const AUDITORIA = 'kidmais_venda_gatilho_auditoria';

function codigoSeguro(erro: unknown) {
  const codigo = (erro as { code?: unknown } | null)?.code;
  if (codigo === 'TRAVA_CONFIGURACAO_AUSENTE') return codigo;
  return typeof codigo === 'string' && /^[0-9A-Z]{5}$/.test(codigo) ? `SQLSTATE_${codigo}` : 'ERRO_INTERNO';
}

/** Reavalia a venda depois da última escrita do gatilho, sob as travas já obtidas pelo chamador. */
export async function verificarVendaDoGatilho(tx: DbExecutor, pedido: PedidoGatilho, contexto: ContextoGatilho) {
  const { gatilho, fechamentoId } = pedido;
  const auditoria = { origem: ORIGEM[gatilho], usuarioId: contexto.usuarioId ?? null,
    requestId: contexto.requestId ?? null, ip: contexto.ip ?? null, userAgent: contexto.userAgent ?? null };
  let empresaId = pedido.empresaId ?? null;
  await tx.query(`SAVEPOINT ${VERIFICACAO}`);
  try {
    empresaId ??= await empresaDoFechamento(tx, fechamentoId);
    if (empresaId) {
      // Este módulo também é usado pela regularização financeira, alcançável a partir do serviço de pagamento.
      const { verificarEConcluirVenda } = await import('./pagamento.service.ts');
      const opcoes = { configuracaoJaTravada: true, requestId: auditoria.requestId, auditoria };
      await verificarEConcluirVenda(tx, { empresaId, fechamentoId }, opcoes);
      // Valida ainda no savepoint, como no plano financeiro da assinatura. O rollback interno restaura
      // o modo das restrições da transação chamadora sem desfazer a verificação.
      await tx.query(`SAVEPOINT ${DIFERIDAS}`);
      await tx.query('SET CONSTRAINTS ALL IMMEDIATE');
      await tx.query(`ROLLBACK TO SAVEPOINT ${DIFERIDAS}`);
      await tx.query(`RELEASE SAVEPOINT ${DIFERIDAS}`);
    }
  } catch (erro) {
    await tx.query(`ROLLBACK TO SAVEPOINT ${VERIFICACAO}`);
    await tx.query(`RELEASE SAVEPOINT ${VERIFICACAO}`);
    const motivo = codigoSeguro(erro);
    await tx.query(`SAVEPOINT ${AUDITORIA}`);
    try {
      await registrarAuditoria({
        ...auditoria, atorTipo: auditoria.usuarioId ? 'USUARIO' : 'SISTEMA',
        acao: 'VERIFICACAO_VENDA_FALHOU', entidadeTipo: 'FECHAMENTO', entidadeId: fechamentoId,
        dadosDepois: { empresaId, gatilho, motivo },
      }, tx);
    } catch {
      await tx.query(`ROLLBACK TO SAVEPOINT ${AUDITORIA}`);
      registrar('[Venda]', 'falha da verificação automática sem auditoria', { gatilho, motivo });
    }
    await tx.query(`RELEASE SAVEPOINT ${AUDITORIA}`);
    return;
  }
  await tx.query(`RELEASE SAVEPOINT ${VERIFICACAO}`);
}
