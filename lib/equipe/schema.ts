import { z } from 'zod';
import { dataValida, horaValida, somenteDigitos } from './domain';

const uuid = z.string().uuid().transform(v => v.toLowerCase());
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const centavos = z.number().int().min(0).max(99999999);
const data = z.string().refine(dataValida, 'Data inválida.');
const hora = z.string().refine(horaValida, 'Hora inválida.');
const motivo = texto(3, 300);

/** Telefone opcional: só dígitos, 10 a 13. Nunca é identificador do profissional. */
const telefone = z.union([z.string(), z.null()]).optional().transform((v, ctx) => {
  if (v === undefined || v === null || v.trim() === '') return null;
  const d = somenteDigitos(v);
  if (!/^[0-9]{10,13}$/.test(d)) { ctx.addIssue({ code: 'custom', message: 'Telefone inválido.' }); return z.NEVER; }
  return d;
});

const funcoes = z.array(texto(1, 60)).max(12).default([]).transform(lista => [...new Set(lista)]);

/** Cadastro mínimo de profissional. Sem CPF, CNPJ nem chave Pix (strict recusa campo a mais). */
export const prestadorSchema = z.discriminatedUnion('acao', [
  z.object({
    acao: z.literal('criar'), chave: uuid, tipo: z.enum(['PESSOA', 'FORNECEDOR']), nome: texto(1, 120), telefone, funcoes,
    valorPadraoCentavos: centavos.nullable().optional(), ativo: z.boolean().default(true),
  }).strict(),
  z.object({
    acao: z.literal('editar'), chave: uuid, id: uuid, revisao: z.number().int().min(1), tipo: z.enum(['PESSOA', 'FORNECEDOR']),
    nome: texto(1, 120), telefone, funcoes, valorPadraoCentavos: centavos.nullable().optional(), ativo: z.boolean(),
  }).strict(),
]);
export type ComandoPrestador = z.infer<typeof prestadorSchema>;

/** Remoção dos dados a pedido (D-EF-8): leva a revisão e o prazo do nome vistos na tela; se mudaram, recusa. */
export const prestadorIdSchema = uuid;
export const remocaoSchema = z.object({ chave: uuid, revisao: z.number().int().min(1), nomeFicaAte: z.string().refine(dataValida, 'Data inválida.').nullable() }).strict();

const base = { chave: uuid, versaoId: uuid };
const daVaga = { ...base, vagaId: uuid, revisao: z.number().int().min(1) };
const turno = { data, horaInicio: hora, horaFim: hora, confirmarAvisos: z.boolean().default(false) };

/**
 * Comandos da equipe da festa. Todo comando leva a versão vigente da festa vista na tela (`versaoId`) e, quando mexe numa
 * vaga, a revisão dela: tela antiga é recusada. A chave torna a repetição idempotente.
 * `valorCentavos` ausente = "não mexer"; null = "desconhecido". Só a Gestão pode enviar valor.
 */
export const comandoEquipeSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('criar_vaga'), ...base, funcao: texto(1, 60), tarefas: z.string().trim().max(500).optional().default(''),
    ...turno, valorCentavos: centavos.nullable().optional() }).strict(),
  z.object({ acao: z.literal('editar_vaga'), ...daVaga, funcao: texto(1, 60), tarefas: z.string().trim().max(500).optional().default(''),
    ...turno, valorCentavos: centavos.nullable().optional() }).strict(),
  z.object({ acao: z.literal('designar'), ...daVaga, prestadorId: uuid, valorCentavos: centavos.nullable().optional(),
    motivo: z.string().trim().max(300).optional().default(''), confirmarAvisos: z.boolean().default(false) }).strict(),
  z.object({ acao: z.literal('remover_titular'), ...daVaga, motivo }).strict(),
  z.object({ acao: z.literal('confirmar_valor'), ...daVaga, valorCentavos: centavos }).strict(),
  z.object({ acao: z.literal('revisar_turno'), ...daVaga, ...turno }).strict(),
  z.object({ acao: z.literal('encerrar_vaga'), ...daVaga, motivo }).strict(),
  // Tela B: mais vagas iguais à vaga dada (função, tarefas, turno e valor copiados), para chamar várias pessoas de uma vez.
  z.object({ acao: z.literal('mais_vagas'), ...daVaga, quantidade: z.number().int().min(1).max(60), confirmarAvisos: z.boolean().default(false) }).strict(),
  // M02-F1c.2: cria em lote as vagas que faltam pela regra do pacote. A tela devolve a revisão da regra e a prévia que viu
  // (função → quantas faltavam) e escolhe quantas criar de cada função (zero ou menos que o déficit valem). Nunca valor.
  // M02-F1c.4 r2 (P2-1 do Astra): regraId diz QUAL regra a tela viu (duas revisões do pacote podem ter regras com a mesma
  // revisão). Opcional só para o pedido montado antes do campo existir: já concluído, a repetição devolve o resultado; novo, 409.
  z.object({ acao: z.literal('aplicar_sugestao'), ...base, regraId: uuid.optional(), regraRevisao: z.number().int().min(1),
    previa: z.array(z.object({ chave: texto(1, 60), faltam: z.number().int().min(0).max(99) }).strict()).max(20),
    selecao: z.array(z.object({ chave: texto(1, 60), quantidade: z.number().int().min(0).max(99) }).strict()).max(20),
    confirmarAvisos: z.boolean().default(false) }).strict(),
]);
export type ComandoEquipe = z.infer<typeof comandoEquipeSchema>;
