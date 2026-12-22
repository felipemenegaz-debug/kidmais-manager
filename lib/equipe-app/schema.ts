import { z } from 'zod';
import { FORMATO_SEGREDO_APP } from './segredo.ts';

const segredo = z.string().regex(FORMATO_SEGREDO_APP);
const campo = z.string().max(300);

/**
 * Entrada pelo link pessoal. `como` é o que a tela mostrou: se a situação mudou no meio, nada acontece e a tela relê. Os campos do
 * cadastro chegam como texto e são conferidos no serviço, com mensagem própria para cada um.
 */
export const entradaSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('ver'), segredo }).strict(),
  z.object({ acao: z.literal('entrar'), segredo, como: z.enum(['ENTRAR', 'LIGAR']) }).strict(),
  z.object({
    acao: z.literal('cadastrar'), segredo, nome: campo, cpf: campo, email: campo, telefone: campo, nascimento: campo,
    responsavelNome: campo.optional(), responsavelTelefone: campo.optional(), responsavelAutoriza: z.boolean().optional(),
    aceite: z.boolean(), termosVersao: campo, privacidadeVersao: campo,
  }).strict(),
]);
export type Entrada = z.infer<typeof entradaSchema>;
export type Cadastro = Extract<Entrada, { acao: 'cadastrar' }>;

export const dadosSchema = z.object({ nome: campo, email: campo, telefone: campo }).strict();
export const sairSchema = z.object({ outros: z.boolean().default(false) }).strict();
export const painelSchema = z.object({ acao: z.enum(['emitir', 'encerrar']) }).strict();
export const idSchema = z.uuid();
