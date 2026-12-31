import { z } from 'zod';
import { MOTIVOS_PERDA, perdaSchema } from '../oportunidades/modelo.ts';
import { minutos, RECADO_HORARIOS_MAX, TIPOS_VISITA } from './regras.ts';

const uuid = z.string().uuid().transform(v => v.toLowerCase());
const horaCurta = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const data = z.iso.date();
export const tipoVisita = z.enum(TIPOS_VISITA);
const telefone = z.string().max(30).transform(v => v.replace(/\D/g, '')).pipe(z.string().regex(/^[0-9]{10,15}$/, 'Informe o WhatsApp com DDD.'));
const nome = z.string().trim().min(2, 'Informe o nome.').max(120);
const revisao = z.number().int().min(1);
const recado = z.string().trim().min(1).max(300).optional();
const pessoas = z.number().int().min(1).max(50);

/** Recado dos horários: texto puro, uma ou mais linhas. Vazio = sem recado. Controle e emoji pela metade são recusados antes do trim: a auditoria (jsonb) não os aceita. */
const recadoDosHorarios = z.string().transform(t => t.replace(/\r\n?/g, '\n').replace(/\t/g, ' '))
  .pipe(z.string().refine(t => !/[\p{Cc}\p{Cs}]/u.test(t.replaceAll('\n', ' ')), 'O recado tem um caractere que não pode ser usado.').trim().max(RECADO_HORARIOS_MAX, `Use até ${RECADO_HORARIOS_MAX} letras no recado.`))
  .transform(t => t || null).nullable();

/** Ordem e sobreposição dos períodos do mesmo dia; no máximo três por dia (regra 2). */
const periodos = z.array(z.object({ dia: z.number().int().min(0).max(6), inicio: horaCurta, fim: horaCurta }).strict()).max(21).superRefine((lista, ctx) => {
  for (let dia = 0; dia < 7; dia++) {
    const doDia = lista.filter(p => p.dia === dia).sort((a, b) => a.inicio.localeCompare(b.inicio));
    if (doDia.length > 3) ctx.addIssue({ code: 'custom', message: 'Use no máximo três períodos por dia.' });
    if (doDia.some((p, i) => p.fim <= p.inicio || (i > 0 && p.inicio < doDia[i - 1].fim))) ctx.addIssue({ code: 'custom', message: 'Confira os períodos: o fim vem depois do início e um não entra no outro.' });
  }
});
export const salvarHorariosSchema = z.object({
  unidadeId: uuid.nullable(), tipo: tipoVisita, revisao: z.number().int().min(0), ativa: z.boolean(),
  duracaoMin: z.union([z.literal(30), z.literal(45), z.literal(60), z.literal(90)]), folgaMin: z.union([z.literal(0), z.literal(15), z.literal(30)]),
  vagas: z.number().int().min(1).max(5), antecedenciaDias: z.number().int().min(0).max(30), janelaDias: z.number().int().min(1).max(90),
  festaImpede: z.boolean(), margemFestaMin: z.number().int().min(0).max(240), recado: recadoDosHorarios, periodos,
  diasFechados: z.array(data).max(366).transform(l => [...new Set(l)].sort()),
}).strict().refine(c => c.antecedenciaDias <= c.janelaDias, { path: ['janelaDias'], message: 'Os dias à frente precisam passar da antecedência.' })
  .refine(c => !c.ativa || c.periodos.some(p => minutos(p.fim) - minutos(p.inicio) >= c.duracaoMin), { path: ['periodos'], message: 'Escolha pelo menos um período em que caiba uma visita.' });

/** A chave é sorteada no aparelho da família: repetir o envio devolve o mesmo pedido e o mesmo link. */
export const pedidoFamiliaSchema = z.object({
  unidadeId: uuid.nullable(), tipo: tipoVisita, codigo: z.string().regex(/^[A-Za-z0-9_-]{22}$/).optional(), data, inicio: horaCurta,
  nome, telefone, pessoas, festaData: data.optional(), festaConvidados: z.number().int().min(1).max(5000).optional(),
  /** Caixa desmarcada por padrão: só chega quando a família marcou. */
  autorizaWhatsapp: z.literal(true).optional(), chave: z.string().uuid(),
}).strict();
export type PedidoFamilia = z.infer<typeof pedidoFamiliaSchema>;

export const comandoFamiliaSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('aceitar'), revisao }).strict(),
  z.object({ acao: z.literal('cancelar'), revisao }).strict(),
  z.object({ acao: z.literal('trocar'), revisao, data, inicio: horaCurta }).strict(),
]);

const alvo = z.object({ tipo: z.enum(['CONTATO', 'FECHAMENTO']), id: uuid }).strict();
/** acaoEsperada: a próxima ação que a tela mostrou. Ela será trocada pela visita (regra 15); se mudou, a tela atualiza antes. */
const funil = { recebidaPor: uuid, acaoEsperada: uuid.nullable() };
const id = uuid;
export const comandoVisitaSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('marcar'), chave: z.string().uuid(), unidadeId: uuid.nullable(), tipo: tipoVisita, data, inicio: horaCurta, pessoas, ...funil,
    // cartaoEsperado: o cartão que a conferência do telefone mostrou; null = nenhum. Se outro assumiu o número, a tela confere de novo.
    quem: z.union([z.object({ alvo }).strict(), z.object({ cartaoEsperado: alvo.nullable(), nome, telefone, canal: z.enum(['TELEFONE', 'PRESENCIAL', 'WHATSAPP']) }).strict()]) }).strict(),
  z.object({ acao: z.literal('aprovar'), id, revisao, ...funil }).strict(),
  z.object({ acao: z.literal('sugerir'), id, revisao, data, inicio: horaCurta, combinado: z.boolean(), recado, ...funil }).strict(),
  z.object({ acao: z.literal('recusar'), id, revisao, recado }).strict(),
  z.object({ acao: z.literal('cancelar'), id, revisao, recado }).strict(),
  z.object({ acao: z.literal('compareceu'), id, revisao }).strict(),
  z.object({ acao: z.literal('fechou'), id, revisao }).strict(),
  z.object({ acao: z.literal('pensando'), id, revisao, data, contato: z.enum(['Ligar', 'WhatsApp']) }).strict(),
  z.object({ acao: z.literal('nao-fechou'), id, revisao, perda: perdaSchema.optional() }).strict(),
  z.object({ acao: z.literal('faltou'), id, revisao, depois: z.enum(['OUTRO_HORARIO', 'ENCERRAR']) }).strict(),
  z.object({ acao: z.literal('avisada'), id, revisao }).strict(),
  // A próxima ação não acompanhou a visita: trocar pela "Visita" ou deixar a que está.
  z.object({ acao: z.literal('funil-trocar'), id, revisao, ...funil }).strict(),
  z.object({ acao: z.literal('funil-manter'), id, revisao }).strict(),
  z.object({ acao: z.literal('link'), id }).strict(),
]);
/** "Marcar visita" por telefone: o número vai no corpo, nunca no endereço. */
export const conferirTelefoneSchema = z.object({ acao: z.literal('conferir-telefone'), telefone }).strict();
export type ComandoVisita = z.infer<typeof comandoVisitaSchema>;
export const MOTIVO_FALTOU: (typeof MOTIVOS_PERDA)[number] = 'Parou de responder';
