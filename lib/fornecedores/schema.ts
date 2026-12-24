import { z } from 'zod';
import { somenteDigitos } from '../equipe/domain.ts';

/** Fornecedores da festa (M02-F6). Sem CPF, CNPJ nem chave Pix: strict recusa campo a mais. */

const uuid = z.string().uuid().transform(v => v.toLowerCase());
/** O PostgreSQL não guarda o caractere NUL em text: recusado na entrada (400), nunca na gravação (500). */
const semNul = (v: string) => !v.includes('\u0000');
const texto = (min: number, max: number) => z.string().trim().min(min).max(max).refine(semNul, 'Texto com caractere inválido.');
const centavos = z.number().int().min(0).max(99999999);
const revisao = z.number().int().min(1);

/**
 * Telefone obrigatório, do Brasil: DDD + número (10 ou 11 dígitos) ou com o 55 na frente (12 ou 13). Código de outro país
 * ("+1 …") é recusado: guardado só em dígitos ele viraria outro número brasileiro no link de ligar. Letras (ramal, "ou")
 * também: juntar os dígitos do ramal ao número daria outro telefone.
 */
export const MSG_TELEFONE_INVALIDO = 'Telefone inválido. Use só DDD e número do Brasil, sem ramal.';
export function telefoneBrasil(v: string): string | null {
  const t = v.trim();
  if (/[^0-9\s()+.-]/.test(t)) return null;
  // Sinal de DDI: no máximo um, só no começo e só com 55 ("(+1) 202…" viraria DDD 12 no link).
  const sinais = (t.match(/\+/g) ?? []).length;
  if (sinais > 1 || (sinais === 1 && !/^\+\s*55/.test(t))) return null;
  const d = somenteDigitos(t);
  if (/^[0-9]{10,11}$/.test(d) && !t.startsWith('+')) return d;
  return /^55[0-9]{10,11}$/.test(d) ? d : null;
}
const telefone = z.string().transform((v, ctx) => {
  const d = telefoneBrasil(v);
  if (!d) { ctx.addIssue({ code: 'custom', message: MSG_TELEFONE_INVALIDO }); return z.NEVER; }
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
  if (!semNul(t)) { ctx.addIssue({ code: 'custom', message: 'Texto com caractere inválido.' }); return z.NEVER; }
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

/** Termo da busca: texto literal (curingas escapados) e, só quando o termo tem cara de telefone, os dígitos. */
export function termoDeBusca(bruto: string | null | undefined) {
  const busca = (bruto ?? '').replace(/\u0000/g, '').trim().slice(0, 120);
  // Com "+55" na frente, procura pela parte nacional: é assim que o número digitado sem DDI fica gravado.
  const digitos = /^[0-9\s()+.-]+$/.test(busca) ? busca.replace(/\D+/g, '').replace(/^55(?=[0-9]{10,11}$)/, '') : '';
  return { padrao: busca.replace(/[\\%_]/g, c => '\\' + c), digitos: digitos.length >= 4 ? digitos : '' };
}
