import { z } from 'zod';
import { FORMATO_SEGREDO, PRAZO_MAX_MINUTOS, PRAZO_MIN_MINUTOS, TOKEN_CONFLITO_RE } from './convites-dominio.ts';

const uuid = z.string().uuid().transform(v => v.toLowerCase());
const centavos = z.number().int().min(0).max(99999999);
const base = { chave: uuid, versaoId: uuid, vagaId: uuid };
const lista = z.string().regex(/^[0-9a-f]{64}$/);
const revisao = z.number().int().min(1);
const prazo = z.number().int().min(PRAZO_MIN_MINUTOS).max(PRAZO_MAX_MINUTOS);

/**
 * Comandos das reservas e convites (M02-F2). Todos levam a versão vigente da festa vista na tela; a oferta e a aprovação
 * levam também a revisão da vaga; os comandos da lista de reservas levam a versão da lista e a revisão da vaga vistas na
 * tela (r2 e r3). A oferta leva o id opaco da aprovação que a tela mostrou e os conflitos de agenda que a pessoa confirmou
 * (r3): aprovação trocada ou conflito novo = conferir de novo.
 * Valores (aprovação) só da Gestão; quem só opera cria a oferta da reserva aprovada sem mandar valor.
 */
export const comandoConviteSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('adicionar_reserva'), ...base, lista, revisao, prestadorId: uuid }).strict(),
  z.object({ acao: z.literal('reordenar_reservas'), ...base, lista, revisao, ordem: z.array(uuid).min(1).max(50) }).strict(),
  z.object({ acao: z.literal('remover_reserva'), ...base, lista, revisao, reservaId: uuid }).strict(),
  z.object({ acao: z.literal('aprovar_reserva'), ...base, lista, revisao, reservaId: uuid, valorCentavos: centavos, compensacaoCentavos: centavos }).strict(),
  z.object({ acao: z.literal('criar_oferta'), ...base, revisao, reservaId: uuid, aprovacao: uuid,
    prazoMinutos: z.number().int().min(PRAZO_MIN_MINUTOS).max(PRAZO_MAX_MINUTOS),
    valorCentavos: centavos.optional(), compensacaoCentavos: centavos.optional(), confirmarAvisos: z.boolean().default(false),
    // r5: cada conflito visto é a designação e o intervalo (tokenConflito), não só o id.
    conflitosVistos: z.array(z.string().regex(TOKEN_CONFLITO_RE)).max(50).default([]) }).strict(),
  z.object({ acao: z.literal('gerar_link'), ...base, ofertaId: uuid }).strict(),
  // Tela B (175): chamar várias pessoas para as vagas iguais da função da vaga âncora. Valor só da Gestão (valor da função
  // usado quando a vaga, o profissional e a regra não têm valor); conflitos vistos de todas as pessoas juntos.
  z.object({ acao: z.literal('chamar_pessoas'), ...base, revisao, pessoas: z.array(uuid).min(1).max(20),
    prazoMinutos: prazo.default(1440), valorCentavos: centavos.optional(), confirmarAvisos: z.boolean().default(false),
    conflitosVistos: z.array(z.string().regex(TOKEN_CONFLITO_RE)).max(1000).default([]) }).strict(),
  z.object({ acao: z.literal('reabrir_espera'), ...base, ofertaId: uuid, prazoMinutos: prazo.default(1440), confirmarAvisos: z.boolean().default(false),
    conflitosVistos: z.array(z.string().regex(TOKEN_CONFLITO_RE)).max(50).default([]) }).strict(),
  z.object({ acao: z.literal('revogar_oferta'), ...base, ofertaId: uuid, motivo: z.string().trim().min(3).max(300) }).strict(),
]);
export type ComandoConvite = z.infer<typeof comandoConviteSchema>;

const segredo = z.string().regex(FORMATO_SEGREDO);
const hash = z.string().regex(/^[0-9a-f]{64}$/);

/** Página pública: ver os detalhes (ação explícita), aceitar ou recusar. Aceitar e recusar levam os termos que estavam na tela. */
export const respostaPublicaSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('ver'), segredo }).strict(),
  z.object({ acao: z.literal('aceitar'), segredo, termos: hash }).strict(),
  z.object({ acao: z.literal('recusar'), segredo, termos: hash }).strict(),
]);
export type RespostaPublica = z.infer<typeof respostaPublicaSchema>;
