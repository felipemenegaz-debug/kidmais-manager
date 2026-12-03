import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Token da CAPI de cada empresa, cifrado com AES-256-GCM (mesmo padrão de lib/whatsapp/credencial.ts), com chave PRÓPRIA:
 * `META_CAPI_CREDENTIAL_ENCRYPTION_KEY` (32 bytes em base64) e `META_CAPI_CREDENTIAL_KEY_VERSION`. A empresa entra como
 * dado associado: o token cifrado de uma empresa não decifra na linha de outra.
 * O token nunca volta para a tela: a API só informa se há token e quando foi salvo.
 *
 * Rotação: o token é aberto pela chave da VERSÃO gravada na linha. Durante a troca, a chave antiga continua disponível em
 * `META_CAPI_CREDENTIAL_ENCRYPTION_KEY_ANTERIOR` + `META_CAPI_CREDENTIAL_KEY_VERSION_ANTERIOR`; cada token salvo de novo já sai
 * com a chave atual. Versão sem chave no ambiente = CHAVE_INDISPONIVEL (configuração, não defeito do evento).
 */

export class CredencialMetaError extends Error {
  readonly code: 'CHAVE_INDISPONIVEL' | 'TOKEN_INVALIDO' | 'TOKEN_INTEGRIDADE';
  readonly httpStatus: number;
  constructor(code: CredencialMetaError['code'], message: string, httpStatus = 503) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

type Env = Record<string, string | undefined>;

function aad(empresaId: string) {
  return Buffer.from(JSON.stringify(['meta-capi', empresaId.toLowerCase()]), 'utf8');
}

export function chaveMetaDisponivel(env: Env = process.env) {
  try { carregarChave(env); return true; } catch { return false; }
}

function lerChave(chave: string | undefined, versao: string | undefined) {
  const key = Buffer.from(chave?.trim() ?? '', 'base64');
  const version = Number(versao);
  return key.length === 32 && Number.isSafeInteger(version) && version > 0 ? { key, version } : null;
}

function carregarChave(env: Env) {
  const atual = lerChave(env.META_CAPI_CREDENTIAL_ENCRYPTION_KEY, env.META_CAPI_CREDENTIAL_KEY_VERSION);
  if (!atual) throw new CredencialMetaError('CHAVE_INDISPONIVEL', 'A guarda segura do token da Meta não está configurada neste ambiente.');
  return atual;
}

/** Chave da versão gravada: a atual ou a anterior (rotação). */
function chaveDaVersao(env: Env, versao: number) {
  const atual = carregarChave(env);
  if (atual.version === versao) return atual.key;
  const anterior = lerChave(env.META_CAPI_CREDENTIAL_ENCRYPTION_KEY_ANTERIOR, env.META_CAPI_CREDENTIAL_KEY_VERSION_ANTERIOR);
  if (anterior && anterior.version === versao) return anterior.key;
  throw new CredencialMetaError('CHAVE_INDISPONIVEL', 'A chave da versão deste token não está configurada neste ambiente.');
}

/** Token de acesso da Meta: só caracteres de token, sem espaços, tamanho razoável. */
export const TOKEN_META = /^[A-Za-z0-9_|.-]{20,1024}$/;

export function cifrarTokenMeta(token: string, empresaId: string, env: Env = process.env) {
  if (!TOKEN_META.test(token)) throw new CredencialMetaError('TOKEN_INVALIDO', 'O token colado não parece um token de acesso da Meta.', 400);
  const { key, version } = carregarChave(env);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(empresaId));
  const cifrado = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return { cifrado, iv, tag: cipher.getAuthTag(), versao: version };
}

export function decifrarTokenMeta(entrada: { cifrado: Buffer; iv: Buffer; tag: Buffer; versao: number }, empresaId: string, env: Env = process.env) {
  const key = chaveDaVersao(env, entrada.versao);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, entrada.iv);
    decipher.setAAD(aad(empresaId));
    decipher.setAuthTag(entrada.tag);
    return Buffer.concat([decipher.update(entrada.cifrado), decipher.final()]).toString('utf8');
  } catch {
    throw new CredencialMetaError('TOKEN_INTEGRIDADE', 'O token guardado não passou na verificação de integridade.');
  }
}
