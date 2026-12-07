import { z } from "zod";
import { ORIGENS_CONTRATADA, conteudoEdicaoSchema, conteudoRascunhoSchema } from "./conteudo.ts";

/**
 * Corpos aceitos por app/api/admin/configuracoes/modelo-contrato/[id] (estritos; testados sem servidor). O PATCH leva o
 * conteúdo do RASCUNHO (razão social e cidade da assinatura vazias ou com 2+ caracteres); a prévia leva a edição ainda
 * não salva (aceita 1 caractere) e o serviço a recusa, como a publicação, com a mensagem que nomeia o campo.
 */
const empresaId = z.string().uuid().nullable().optional();
// envioId (plano v3, rev. 10): dentro de revisao, opcional (clientes antigos); o corpo externo do PATCH não muda.
const revisao = z.object({ conteudo: conteudoRascunhoSchema, avisos: z.array(z.string().max(400)).max(40), envioId: z.string().uuid().optional() }).strict();
export const corpoPatchModeloSchema = z.object({ versao: z.number().int().min(1), revisao, empresaId }).strict();

const contratadaConferida = z.object({
  origem: z.enum(ORIGENS_CONTRATADA), perfilVersao: z.number().int().nullable(), sha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
export const acaoModeloSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("publicar"), versao: z.number().int().min(1), revisadoPorPessoa: z.literal(true), contratadaConferida, empresaId }).strict(),
  z.object({ acao: z.literal("descartar"), empresaId }).strict(),
  z.object({ acao: z.literal("previa"), conteudo: conteudoEdicaoSchema, empresaId }).strict(),
]);

/**
 * POST de app/api/admin/configuracoes/modelo-contrato (painel "Modelo em uso"): corrigir abre rascunho com o texto da
 * versão ativa; desativar deixa de usar o modelo próprio. modeloId = a versão ativa que a tela mostrou (outra → 409).
 */
export const acaoModeloEmUsoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("corrigir"), modeloId: z.string().uuid(), empresaId }).strict(),
  z.object({ acao: z.literal("desativar"), modeloId: z.string().uuid(), empresaId }).strict(),
  // Área Documentos (07/12/2026): "Criar do zero" abre o rascunho do esqueleto; "Ver em PDF" mostra a versão em uso.
  z.object({ acao: z.literal("criar"), empresaId }).strict(),
  z.object({ acao: z.literal("ver"), modeloId: z.string().uuid(), empresaId }).strict(),
]);
