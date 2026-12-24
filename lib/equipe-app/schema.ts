import { z } from 'zod';
import { FORMATO_SEGREDO_APP } from './segredo.ts';

const segredo = z.string().regex(FORMATO_SEGREDO_APP);
const campo = z.string().max(300);
/** Folga para a contagem em caracteres de conferirEndereco (até 160, e cada um pode ocupar dois aqui). */
const linha = z.string().max(600);
const endereco = z.object({ cep: campo, logradouro: linha, numero: campo, complemento: linha, bairro: linha, cidade: linha, uf: campo }).strict();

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
    endereco: endereco.optional(), aceite: z.boolean(), termosVersao: campo, privacidadeVersao: campo,
  }).strict(),
]);
export type Entrada = z.infer<typeof entradaSchema>;
export type Cadastro = Extract<Entrada, { acao: 'cadastrar' }>;

/** Corrigir os dados, ou aceitar os termos novos (conta criada antes de a Gestão ver celular e endereço). */
export const dadosSchema = z.union([
  z.object({ nome: campo, email: campo, telefone: campo, endereco: endereco.optional() }).strict(),
  z.object({ aceite: z.literal(true), termosVersao: campo, privacidadeVersao: campo }).strict(),
]);
export const sairSchema = z.object({ outros: z.boolean().default(false) }).strict();
/** Excluir a conta: `vistos` é o código dos convites que a prévia mostrou, para um convite novo não sumir sem a pessoa ver. */
export const contaSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('previa') }).strict(),
  z.object({ acao: z.literal('excluir'), nascimento: campo, vistos: z.string().regex(/^[0-9a-f]{64}$/), pedirRemocao: z.boolean() }).strict(),
]);
export const painelSchema = z.object({ acao: z.enum(['emitir', 'encerrar']) }).strict();
export const idSchema = z.uuid();

const codigo = z.string().regex(/^[A-HJ-NP-Z2-9]{6}$/);
/** Pedido de cadastro com o código do buffet (M02-F5b). "ver" só devolve o nome do buffet. */
export const pedidoSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('ver'), codigo }).strict(),
  z.object({ acao: z.literal('enviar'), codigo, nome: campo, telefone: campo, nascimento: campo, funcoes: z.array(campo).max(20), ciente: z.boolean(), privacidadeVersao: campo }).strict(),
]);
export const cadastrosSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('abrir') }).strict(),
  z.object({ acao: z.literal('pausar') }).strict(),
  z.object({ acao: z.literal('recusar'), pedidoId: z.uuid() }).strict(),
  z.object({ acao: z.literal('aprovar'), pedidoId: z.uuid(), cadastroId: z.uuid().optional(), criarOutro: z.boolean().default(false), reativar: z.boolean().default(false) }).strict(),
]);
