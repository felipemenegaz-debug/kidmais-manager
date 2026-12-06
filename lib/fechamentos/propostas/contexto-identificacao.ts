import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import type { DbExecutor } from "../../db/contracts.ts";

/**
 * Contexto de identificação da proposta (151, Etapa 4, P1-1 do Astra r1). A página da proposta só usa as rotas de
 * identidade (`/api/identidade/*?fluxo=proposta`) com um contexto CURTO emitido pelo servidor numa abertura VÁLIDA:
 * selado (AES-256-GCM, chave derivada do pepper da identidade), com empresa, proposta e validade. Mesmo padrão de
 * `lib/pre-reserva/acesso-pedido.ts`. Viaja no cabeçalho `x-proposta-contexto`, nunca na URL.
 *
 * Sem contexto válido, a rota de identidade segue a regra de HOJE da cotação pública (nenhum relaxamento): quem não
 * veio de uma proposta aberta recebe exatamente a mesma resposta de antes.
 */

export { CABECALHO_CONTEXTO_PROPOSTA } from "./contexto-identificacao-nome.ts";
/** Curto: cobre a identificação (consulta, código, recuperação); a página renova a cada abertura. */
export const TTL_CONTEXTO_PROPOSTA_MS = 30 * 60_000;

/** `t` = hash do token de abertura (r2 do Astra, P1): o selo pertence à GERAÇÃO do link; "Gerar novo link" o revoga. */
const dados = z.object({ e: z.uuid(), p: z.uuid(), t: z.string().regex(/^[0-9a-f]{64}$/), x: z.number().int() }).strict();

function chave(pepper: string) {
  return createHmac("sha256", pepper).update("proposta-fechamento:identificacao:v1").digest();
}

export function pepperDaIdentidade(env: Record<string, string | undefined> = process.env): string | null {
  const pepper = env.IDENTIDADE_OTP_PEPPER;
  return pepper && pepper.trim().length >= 16 ? pepper : null;
}

/** null quando não há pepper configurado (sem ele também não há OTP): a página segue só com a cliente nova. */
export function selarContextoProposta(empresaId: string, propostaId: string, tokenHash: string, agora = Date.now(), pepper = pepperDaIdentidade()): string | null {
  if (!pepper || !/^[0-9a-f]{64}$/.test(tokenHash)) return null;
  const iv = randomBytes(12);
  const cifra = createCipheriv("aes-256-gcm", chave(pepper), iv);
  const corpo = Buffer.concat([cifra.update(JSON.stringify({ e: empresaId, p: propostaId, t: tokenHash, x: agora + TTL_CONTEXTO_PROPOSTA_MS }), "utf8"), cifra.final()]);
  return Buffer.concat([iv, cifra.getAuthTag(), corpo]).toString("base64url");
}

/** Abre o selo: empresa igual e dentro da validade; qualquer outra coisa = null (sem dizer o motivo). */
export function abrirContextoProposta(empresaId: string, selo: string | null | undefined, agora = Date.now(), pepper = pepperDaIdentidade()) {
  if (!pepper || !selo || !/^[A-Za-z0-9_-]{60,600}$/.test(selo)) return null;
  try {
    const bytes = Buffer.from(selo, "base64url");
    const decifra = createDecipheriv("aes-256-gcm", chave(pepper), bytes.subarray(0, 12));
    decifra.setAuthTag(bytes.subarray(12, 28));
    const d = dados.parse(JSON.parse(Buffer.concat([decifra.update(bytes.subarray(28)), decifra.final()]).toString("utf8")));
    return d.e === empresaId && d.x > agora ? { empresaId: d.e, propostaId: d.p, tokenHash: d.t, expiraEm: d.x } : null;
  } catch {
    return null;
  }
}

/**
 * Selo válido E proposta ainda aberta na empresa: EMITIDA, com versão publicada vigente e dentro do prazo. Conferido
 * ANTES da consulta de documento e do início do desafio (o selo sozinho não basta: cancelada ou vencida depois = recusa).
 * E da MESMA geração do link: o hash selado tem de ser o `token_hash` vigente (link rotacionado = recusa).
 */
export async function contextoPropostaValido(db: DbExecutor, empresaId: string, selo: string | null | undefined): Promise<boolean> {
  const aberto = abrirContextoProposta(empresaId, selo);
  if (!aberto) return false;
  const r = await db.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM propostas_fechamento p
         JOIN proposta_fechamento_versoes v ON v.id = p.versao_vigente_id AND v.empresa_id = p.empresa_id AND v.publicada
        WHERE p.id = $2::uuid AND p.empresa_id = $1::uuid AND p.situacao = 'EMITIDA' AND p.token_hash = $3 AND v.valida_ate > clock_timestamp()) AS ok`,
    [empresaId, aberto.propostaId, aberto.tokenHash]);
  return r.rows[0]?.ok === true;
}
