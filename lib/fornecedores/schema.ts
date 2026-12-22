import { z } from 'zod';
import { somenteDigitos } from '../equipe/domain.ts';

/** Fornecedores da festa (M02-F6). Sem CPF, CNPJ nem chave Pix: strict recusa campo a mais. */

const uuid = z.string().uuid().transform(v => v.toLowerCase());
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const centavos = z.number().int().min(0).max(99999999);
const revisao = z.number().int().min(1);

/** Telefone obrigatório: só dígitos, 10 a 13 (com DDD). */
const telefone = z.string().transform((v, ctx) => {
  const d = somenteDigitos(v);
  if (!/^[0-9]{10,13}$/.test(d)) { ctx.addIssue({ code: 'custom', message: 'Telefone inválido.' }); return z.NEVER; }
  return d;
});

/** E-mail opcional: vazio vira null. Conferência simples (algo@algo), igual à do banco. */
const email = z.union([z.string(), z.null()]).optional().transform((v, ctx) => {
  if (v === undefined || v === null || v.trim() === '') return null;
  const e = v.trim().toLowerCase();
  if (e.length > 254 || !/^[^@\s]+@[^@\s]+$/.test(e)) { ctx.addIssue({ code: 'custom', message: 'E-mail inválido.' }); return z.NEVER; }
  return e;
});

/** Texto livre opcional: vazio vira null. */
const opcional = (max: number) => z.union([z.string(), z.null()]).optional().transform((v, ctx) => {
  const t = (v ?? '').trim();
  if (t.length > max) { ctx.addIssue({ code: 'custom', message: `Use até ${max} caracteres.` }); return z.NEVER; }
  return t === '' ? null : t;
});

const servicos = z.array(texto(1, 60)).max(12).default([]).transform(lista => [...new Set(lista)]);
const cadastro = { nome: texto(1, 120), servicos, telefone, email, observacoes: opcional(500) };

export const comandoFornecedorSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('criar'), chave: uuid, ...cadastro, ativo: z.boolean().default(true) }).strict(),
  z.object({ acao: z.literal('editar'), chave: uuid, id: uuid, revisao, ...cadastro, ativo: z.boolean() }).strict(),
]);
export type ComandoFornecedor = z.infer<typeof comandoFornecedorSchema>;

export const SITUACOES = ['COMBINADO', 'CONFIRMADO', 'ENTREGUE', 'CANCELADO'] as const;
export type Situacao = typeof SITUACOES[number];

/**
 * Vínculo do fornecedor com a festa. `valorCentavos` ausente = "não mexer"; null = "sem valor". Só a Gestão envia valor.
 * Não existe exclusão: desistência é a situação CANCELADO.
 */
export const comandoFornecimentoSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('vincular'), chave: uuid, fornecedorId: uuid, item: texto(1, 120), situacao: z.enum(SITUACOES).default('COMBINADO'),
    observacao: opcional(500), valorCentavos: centavos.nullable().optional() }).strict(),
  z.object({ acao: z.literal('editar'), chave: uuid, id: uuid, revisao, item: texto(1, 120), situacao: z.enum(SITUACOES),
    observacao: opcional(500), valorCentavos: centavos.nullable().optional() }).strict(),
]);
export type ComandoFornecimento = z.infer<typeof comandoFornecimentoSchema>;
