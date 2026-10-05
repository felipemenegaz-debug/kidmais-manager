import { z } from 'zod';

/**
 * Mensagens prontas do atendimento (064). Biblioteca da EQUIPE: o atendente escolhe, revisa e envia.
 * Não são fontes da IA (as respostas publicadas ficam na configuração) nem automações: nada aqui sai sozinho.
 *
 * Tipos da fase A: TEXTO, LINK fixo (https) e LINK individual de fechamento. O link individual nunca é digitado:
 * é resolvido na hora do rascunho pelo fluxo autorizado do sistema (contratação aguardando a assinatura do cliente),
 * e só quando empresa, cliente e conversa formam um vínculo inequívoco (prontas-link.ts, só no servidor).
 * Fase B (066): IMAGEM e VIDEO por URL https pública da EMPRESA; o texto é a legenda. A mídia nunca vem da tela de
 * atendimento: no envio vão o id e a versão da mensagem pronta vistos na prévia; o servidor lê a URL do banco e recusa
 * se a pronta mudou depois (a mídia nunca é trocada em silêncio). Atalhos novos: salgados, bolos,
 * endereço e localização (texto/link; não há mensagem de localização nativa nesta entrega).
 * Este módulo é usado também no navegador: nada de Node aqui.
 */
export const ATALHOS = ['TABELA_PRECOS', 'DISPONIBILIDADE_FECHAMENTO', 'SALGADOS', 'BOLOS', 'ENDERECO', 'LOCALIZACAO'] as const;
export type Atalho = (typeof ATALHOS)[number];
export const NOME_ATALHO: Record<Atalho, string> = { TABELA_PRECOS: 'Tabela de preços', DISPONIBILIDADE_FECHAMENTO: 'Disponibilidade / fechamento', SALGADOS: 'Salgados', BOLOS: 'Bolos', ENDERECO: 'Endereço', LOCALIZACAO: 'Localização' };
/** Atalhos que só existem com a 066 aplicada (sem ela o banco recusa; a tela os mostra como indisponíveis). */
export const ATALHOS_066: readonly Atalho[] = ['SALGADOS', 'BOLOS', 'ENDERECO', 'LOCALIZACAO'];
export const TIPOS = ['TEXTO', 'LINK', 'LINK_FECHAMENTO_INDIVIDUAL', 'IMAGEM', 'VIDEO'] as const;
export type TipoPronta = (typeof TIPOS)[number];
export const NOME_TIPO: Record<TipoPronta, string> = { TEXTO: 'Texto', LINK: 'Link', LINK_FECHAMENTO_INDIVIDUAL: 'Link individual de fechamento', IMAGEM: 'Foto', VIDEO: 'Vídeo' };
export const TIPOS_MIDIA = ['IMAGEM', 'VIDEO'] as const;
export type TipoMidia = (typeof TIPOS_MIDIA)[number];
export const ehMidia = (tipo: TipoPronta): tipo is TipoMidia => tipo === 'IMAGEM' || tipo === 'VIDEO';
/**
 * Requisitos oficiais (Gupshup, mensagem de sessão; WhatsApp Cloud API, tipos de mídia), conferidos em 05/10/2026:
 * foto JPEG/PNG até 5 MB (8 bits, RGB/RGBA); vídeo MP4/3GPP, H.264 + AAC, até 16 MB (perfil Main/Baseline). A URL tem
 * de ser pública e https; endereço IP não vale. Tamanho e codec só o provedor confere (não baixamos a mídia).
 */
export const REQUISITO_MIDIA: Record<TipoMidia, string> = {
  IMAGEM: 'Foto JPEG ou PNG, até 5 MB, em link https público (.jpg, .jpeg ou .png).',
  VIDEO: 'Vídeo MP4 ou 3GP (H.264 com áudio AAC), até 16 MB, em link https público (.mp4 ou .3gp).',
};
const EXTENSOES: Record<TipoMidia, RegExp> = { IMAGEM: /\.(jpe?g|png)$/i, VIDEO: /\.(mp4|3gpp?)$/i };
/** Mesmo teto do campo de resposta do atendente (texto + link). */
export const LIMITE_RASCUNHO = 4000;
/** Legenda de foto/vídeo. Limite conservador (o da legenda não está explícito nas páginas oficiais conferidas). */
export const LIMITE_LEGENDA = 1024;
const LIMITE_LINK = 2048;

/** Link fixo: só https, sem usuário/senha, sem espaços. Devolve a URL normalizada ou null. */
export function linkSeguro(valor: string) {
  if (/\s/.test(valor) || valor.length > LIMITE_LINK) return null;
  try {
    const u = new URL(valor);
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return null;
    return u.toString();
  } catch { return null; }
}

/**
 * URL de foto/vídeo: link seguro (https, sem usuário/senha) cujo host é um nome (não IP, exigência do provedor) e cujo
 * caminho termina na extensão do formato aceito. Devolve a URL normalizada ou null.
 */
export function midiaSegura(tipo: TipoMidia, valor: string) {
  const url = linkSeguro(valor);
  if (!url) return null;
  const u = new URL(url);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname) || u.hostname.startsWith('[')) return null;
  return EXTENSOES[tipo].test(u.pathname) ? url : null;
}

export const prontaEntradaSchema = z.object({
  id: z.uuid().optional(),
  versao: z.number().int().nonnegative().optional(),
  titulo: z.string().trim().min(2).max(80),
  categoria: z.string().trim().min(2).max(40),
  tipo: z.enum(TIPOS),
  texto: z.string().trim().min(1).max(LIMITE_RASCUNHO),
  link: z.string().trim().max(LIMITE_LINK).nullable(),
  midiaUrl: z.string().trim().max(LIMITE_LINK).nullable().default(null),
  atalho: z.enum(ATALHOS).nullable(),
}).strict().superRefine((v, ctx) => {
  if (v.tipo === 'LINK') {
    const link = v.link ? linkSeguro(v.link) : null;
    if (!link) ctx.addIssue({ code: 'custom', path: ['link'], message: 'Informe um link https completo.' });
    else if (v.texto.length + 2 + link.length > LIMITE_RASCUNHO) ctx.addIssue({ code: 'custom', path: ['texto'], message: 'Texto e link passam do limite da resposta.' });
  } else if (v.link) ctx.addIssue({ code: 'custom', path: ['link'], message: v.tipo === 'TEXTO' ? 'Mensagem de texto não leva link.' : ehMidia(v.tipo) ? 'Foto e vídeo não levam link no texto; use o campo do link da mídia.' : 'O link individual vem do sistema; não digite o link.' });
  if (ehMidia(v.tipo)) {
    if (!v.midiaUrl || !midiaSegura(v.tipo, v.midiaUrl)) ctx.addIssue({ code: 'custom', path: ['midiaUrl'], message: REQUISITO_MIDIA[v.tipo] });
    if (v.texto.length > LIMITE_LEGENDA) ctx.addIssue({ code: 'custom', path: ['texto'], message: `A legenda passa de ${LIMITE_LEGENDA} caracteres.` });
  } else if (v.midiaUrl) ctx.addIssue({ code: 'custom', path: ['midiaUrl'], message: 'Só foto ou vídeo leva link de mídia.' });
});
export type ProntaEntrada = z.infer<typeof prontaEntradaSchema>;

export type Pronta = { id: string; titulo: string; categoria: string; tipo: TipoPronta; texto: string; link: string | null; midia_url: string | null; atalho: Atalho | null; versao: number; atualizada_em: string };

/** Busca da biblioteca (no navegador): título, categoria e texto, sem acento e sem caixa. */
export function normalizarBusca(valor: string) { return valor.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim(); }
export function filtrarProntas(prontas: readonly Pronta[], filtro: { busca: string; categoria: string | null; favoritas: ReadonlySet<string> | null }) {
  const termos = normalizarBusca(filtro.busca).split(/\s+/).filter(Boolean);
  return prontas.filter(p => (!filtro.categoria || p.categoria === filtro.categoria) && (!filtro.favoritas || filtro.favoritas.has(p.id))
    && termos.every(t => normalizarBusca(`${p.titulo} ${p.categoria} ${p.texto}`).includes(t)));
}
export function categorias(prontas: readonly Pronta[]) { return [...new Set(prontas.map(p => p.categoria))].sort((a, b) => a.localeCompare(b, 'pt-BR')); }

/** Rascunho = texto revisável; o link (fixo ou resolvido) vai numa linha própria. Nunca é enviado aqui. */
export function comporRascunho(texto: string, link: string | null) { return link ? `${texto}\n\n${link}` : texto; }
