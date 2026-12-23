import type { DbExecutor } from '../../../db/contracts';
import { escopoPix, pixProvedorInstalado } from './banco.ts';
import { modoPixDaEmpresa } from './conexao.ts';
import { cadeiaDaParcela } from './elegibilidade.ts';
import type { ResultadoEmissao } from './emissao.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * C2 (área da família): antes de pedir a cobrança ao Asaas, confere — na transação que releu a sessão — o modo do buffet
 * e se a parcela é do contrato da sessão. Parcela de outro contrato (mesmo do mesmo buffet) ou inexistente é "não
 * encontrada", sem revelar mais nada. A emissão em si (emitirPixDaParcela) roda fora desta transação: chama o provedor.
 */
export type PreparoPixFamilia =
  | { modo: 'CHAVE' }
  | { modo: 'ASAAS'; parcelaId: string }
  | { modo: 'ASAAS'; motivo: 'PARCELA_NAO_ENCONTRADA' };

export async function prepararPixDaFamilia(tx: DbExecutor, empresaId: string, contratoId: string, parcelaRaw: string, env: Record<string, string | undefined> = process.env): Promise<PreparoPixFamilia> {
  if (await modoPixDaEmpresa(tx, empresaId, env, true) !== 'ASAAS') return { modo: 'CHAVE' };
  if (!UUID.test(parcelaRaw)) return { modo: 'ASAAS', motivo: 'PARCELA_NAO_ENCONTRADA' };
  const parcelaId = parcelaRaw.toLowerCase();
  const cadeia = await cadeiaDaParcela(tx, empresaId, parcelaId);
  if (!cadeia || cadeia.contrato_id.toLowerCase() !== contratoId.toLowerCase()) return { modo: 'ASAAS', motivo: 'PARCELA_NAO_ENCONTRADA' };
  return { modo: 'ASAAS', parcelaId };
}

type MotivoEmissao = Extract<ResultadoEmissao, { ok: false }>['motivo'];
const FORA_DO_AR: readonly [string, number] = ['O Pix não está disponível agora. Tente mais tarde ou fale com o buffet.', 503];

/** Mensagens da família para cada recusa da emissão. Nenhuma revela chave, conta ou dado do contratante. */
export const MENSAGENS_EMISSAO_FAMILIA: Record<MotivoEmissao, readonly [string, number]> = {
  EMISSAO_DESLIGADA: FORA_DO_AR,
  EMISSAO_SUSPENSA: FORA_DO_AR,
  PIX_INDISPONIVEL: FORA_DO_AR,
  PIX_NAO_CONECTADO: FORA_DO_AR,
  PROVEDOR_RECUSOU: FORA_DO_AR,
  PARCELA_NAO_ENCONTRADA: ['Parcela não encontrada.', 404],
  PARCELA_SEM_SALDO: ['Esta parcela já está paga.', 409],
  PIX_EM_ANDAMENTO: ['Esta parcela tem um pagamento Pix em andamento. Aguarde a confirmação.', 409],
  PIX_EM_CONFERENCIA: ['Recebemos seu Pix. O buffet está confirmando.', 409],
  ACESSO_ENCERRADO: ['Sua sessão terminou. Entre de novo.', 401],
  CONTRATANTE_SEM_DOCUMENTO: ['O contrato desta festa está sem o CPF ou CNPJ de quem contratou, e o Pix precisa dele. Peça ao buffet para completar o contrato.', 409],
};

/** Motivo fixo do log para as recusas 503 (lista fechada em MOTIVOS_AREA_FAMILIA_INDISPONIVEL); null = não é 503. */
export function motivoIndisponivelDaEmissao(motivo: MotivoEmissao) {
  switch (motivo) {
    case 'EMISSAO_DESLIGADA': case 'EMISSAO_SUSPENSA': case 'PIX_INDISPONIVEL': case 'PIX_NAO_CONECTADO': case 'PROVEDOR_RECUSOU':
      return motivo;
    default: return null;
  }
}

/** Leitura da tela (sem travas): parcelas com cobrança do Asaas ainda pagável, mesmo com a emissão desligada depois. */
export async function parcelasComCobrancaAberta(tx: DbExecutor, empresaId: string, parcelaIds: string[]): Promise<Set<string>> {
  if (!parcelaIds.length || !await pixProvedorInstalado(tx)) return new Set();
  await escopoPix(tx, empresaId);
  const r = await tx.query<{ parcela_id: string }>(
    `SELECT DISTINCT parcela_id::text FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND parcela_id = ANY($2::uuid[]) AND estado IN ('CRIANDO', 'INCERTA', 'ATIVA')`,
    [empresaId, parcelaIds]);
  return new Set(r.rows.map((l) => l.parcela_id));
}

/**
 * Leitura da tela (sem travas): parcelas com Pix recebido aguardando a confirmação do buffet (linha ABERTA). Só mostra
 * o aviso "Em confirmação"; quem decide o QR continua sendo o bloqueio da rota do Pix, sob a trava do pagamento.
 */
export async function parcelasEmConfirmacao(tx: DbExecutor, empresaId: string, parcelaIds: string[]): Promise<Set<string>> {
  if (!parcelaIds.length || !await pixProvedorInstalado(tx)) return new Set();
  await escopoPix(tx, empresaId);
  const r = await tx.query<{ parcela_id: string }>(
    `SELECT DISTINCT parcela_id::text FROM pix_a_conferir WHERE empresa_id = $1::uuid AND parcela_id = ANY($2::uuid[]) AND estado = 'ABERTO'`,
    [empresaId, parcelaIds]);
  return new Set(r.rows.map((l) => l.parcela_id));
}
