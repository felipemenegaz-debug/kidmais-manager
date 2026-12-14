import { z } from "zod";
import type { MotivoRecusaAcao } from "./acoes.ts";

/**
 * Regras puras da rota de ações da família (F3), sem Next nem banco: o corpo aceito (zod estrito, uma ação por vez)
 * e a mensagem de cada recusa. Testadas em acoes.test.ts.
 * `festa`: a festa que a tela mostra, obrigatória em toda ação (conferida na transação; ver agirComSessao).
 */
const festa = z.string().uuid();
export const corpoAcaoFamilia = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("AVISAR_PAGAMENTO"), festa, parcela: z.string().uuid(), observacao: z.string().max(280).nullish() }).strict(),
  z.object({ acao: z.literal("PENDENCIA_FEITA"), festa, pendencia: z.string().uuid() }).strict(),
  z.object({
    acao: z.literal("CONVIDAR_SEGUNDO"),
    festa,
    nome: z.string().trim().min(1).max(120),
    whatsapp: z.string().max(40),
    documento: z.string().max(20).nullish(),
  }).strict(),
  z.object({ acao: z.literal("LINK_SEGUNDO"), festa }).strict(),
  z.object({ acao: z.literal("REMOVER_SEGUNDO"), festa }).strict(),
  // Fidelidade 3b (160): avisoVersao é a versão do Aviso que a tela mostrou (conferida contra a vigente na transação).
  z.object({ acao: z.literal("AUTORIZAR_LEMBRETE"), festa, aniversariante: z.string().uuid(), avisoVersao: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]{1,30}$/) }).strict(),
  z.object({ acao: z.literal("DESLIGAR_LEMBRETE"), festa, autorizacao: z.string().uuid() }).strict(),
]);

export const MENSAGENS_ACAO: Record<MotivoRecusaAcao, readonly [string, number]> = {
  NAO_ENCONTRADO: ["Não encontramos este item. Atualize a página.", 404],
  PARCELA_SEM_SALDO: ["Esta parcela já está paga.", 409],
  AVISO_JA_ENVIADO: ["Você já avisou o buffet sobre esta parcela. Aguarde a conferência.", 409],
  PENDENCIA_INDISPONIVEL: ["Este item já foi encerrado pelo buffet.", 409],
  PENDENCIA_JA_FEITA: ["Você já marcou este item como feito.", 409],
  SO_CONTRATANTE: ["Só quem contratou a festa pode convidar ou remover pessoas.", 403],
  SEGUNDO_JA_CADASTRADO: ["Já existe um segundo responsável. Remova o atual antes de convidar outro.", 409],
  SEGUNDO_AUSENTE: ["Não há segundo responsável nesta festa.", 409],
  DADOS_INVALIDOS: ["Confira os dados informados.", 400],
  FESTA_TROCADA: ["Esta página mostra outra festa. Atualize a página antes de continuar.", 409],
  SEM_DATA_NASCIMENTO: ["O buffet ainda não tem a data de nascimento da criança. Peça ao buffet para completar o cadastro.", 409],
  LEMBRETE_JA_AUTORIZADO: ["O lembrete já está autorizado. Atualize a página.", 409],
  LEMBRETE_AUSENTE: ["Este lembrete já foi desligado. Atualize a página.", 409],
  CRIANCA_DIFERENTE: ["Os dados desta festa mudaram. Atualize a página.", 409],
  NAO_DISPONIVEL_PJ: ["O lembrete não está disponível para contratos em nome de empresa.", 409],
  AVISO_ATUALIZADO: ["O aviso de privacidade foi atualizado. Leia a versão nova e marque de novo, se quiser.", 409],
};
