import { z } from 'zod';
import type { VerificacaoVenda } from './estado-venda.ts';

export const TIPOS_ACAO = ['Ligar', 'WhatsApp', 'Enviar proposta', 'Visita', 'Cobrar'] as const;
export const MOTIVOS_PERDA = ['Preço', 'Data ocupada', 'Fechou com outro buffet', 'Desistiu da festa', 'Parou de responder', 'Outro'] as const;
export const ETAPAS = ['Novo contato', 'Proposta', 'Contrato', 'Sinal'] as const;
export function etapaDoEstado(status: string, contato = false): typeof ETAPAS[number] | null {
  if (contato) return ['NOVO', 'EM_ATENDIMENTO'].includes(status) ? 'Novo contato' : null;
  if (['RASCUNHO', 'AGUARDANDO_APROVACAO', 'APROVADO'].includes(status)) return 'Proposta';
  if (status === 'AGUARDANDO_CONTRATO') return 'Contrato';
  if (['CONTRATO_ASSINADO', 'AGUARDANDO_PAGAMENTO'].includes(status)) return 'Sinal';
  return null;
}
export const alvoSchema = z.object({ tipo: z.enum(['CONTATO', 'FECHAMENTO']), id: z.string().uuid() }).strict();
const data = z.iso.date();
export const proximaSchema = z.object({ tipo: z.enum(TIPOS_ACAO), data, observacao: z.string().trim().max(1000).optional(), responsavelId: z.string().uuid() }).strict();
export const perdaSchema = z.object({ motivo: z.enum(MOTIVOS_PERDA), observacao: z.string().trim().max(1000).optional() }).strict()
  .refine(p => p.motivo !== "Outro" || Boolean(p.observacao), { path: ["observacao"], message: "Explique o motivo Outro." });
export const comandoSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('agendar'), alvo: alvoSchema, esperada: z.string().uuid().nullable(), proxima: proximaSchema }).strict(),
  z.object({ acao: z.literal('concluir'), alvo: alvoSchema, esperada: z.string().uuid(), proxima: proximaSchema.optional() }).strict(),
  z.object({ acao: z.literal('perder'), alvo: alvoSchema, esperada: z.string().uuid().nullable(), perda: perdaSchema, concluir: z.boolean().optional() }).strict(),
]);
export type Alvo = z.infer<typeof alvoSchema>;
export type Comando = z.infer<typeof comandoSchema>;
export type Acao = { id: string; tipo: string; data: string; observacao: string | null; responsavelId: string };
export type Oportunidade = { id: string; tipo: Alvo['tipo']; nome: string; clienteId: string | null; status: string; etapa: string; valor: string | null; dataEvento: string | null; responsavelId: string | null; proxima: Acao | null; sugerirPerda: boolean; href: string;
  /** Wall-e 1a: canal do contato (WHATSAPP, FORMULARIO_SITE…), se o cartão nasceu de uma conversa do Wall-e e qual. */
  versao?:string; versaoAcao?:string|null; estabelecimentoId?:string|null; promessa?:string|null; dataPromessa?:string|null; telefone?:string|null; motivoPerda?:string|null; alteradaEm?:string; criadaEm?:string;
  motivo?:string|null; retorno?:string|null; ultima?:string|null; campanha?:string|null; /** 162: META_ANUNCIO ou GOOGLE, sem campanha do iA.Fest. */ origemAnuncio?:string|null; naoContatar?:boolean;
  confirmadaEm?: string | null; verificacaoVenda?: VerificacaoVenda | null;
  canal?: string | null; origemWalle?: boolean; conversaId?: string | null };
export const paginaFollowupSchema = z.object({ inicio:z.number().int().min(0).default(0), limite:z.number().int().min(1).max(100).default(25) }).strict();
/** Limite do rascunho gravado (o mesmo CHECK da 148). */
export const LIMITE_RASCUNHO = 1000;
/**
 * Teto de entrada do rascunho no MCP. O assistente lê o rascunho com os dados ocultos, e cada marca ('[número omitido]')
 * é maior que o dado que substitui: devolver como foi lido um original de 1000 caracteres pode passar de 1000. A entrada
 * aceita essa cópia; o limite de 1000 vale para o texto que de fato é gravado (atualizarFollowup).
 */
export const LIMITE_RASCUNHO_VISTO = 16 * LIMITE_RASCUNHO;
/**
 * Entrada do painel. Rascunho null mantém o rascunho como está (Fable r9): o painel manda null quando o cartão não tem
 * rascunho e o campo não foi editado (o modelo de texto é só sugestão na tela), e nada é registrado como mudança.
 */
export const atualizarSchema = z.object({ alvo: alvoSchema, versao: z.string().regex(/^[0-9a-f]{64}$/),
  operacao: z.enum(['revisar','adiar','concluir']), data: z.iso.date().optional(),
  rascunho: z.string().trim().max(LIMITE_RASCUNHO).nullable(), responsavelId: z.string().uuid() }).strict();
/**
 * Entrada do MCP: a mesma, com o rascunho até o teto da cópia com dados ocultos, ou null para manter o rascunho como está
 * (inclusive sem rascunho: a listagem devolve null para o cartão sem rascunho, e devolver esse null não o muda).
 */
export const atualizarMcpSchema = atualizarSchema.extend({ rascunho: z.string().trim().max(LIMITE_RASCUNHO_VISTO).nullable() }).strict();
