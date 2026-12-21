/**
 * Credencial do provedor Pix por empresa: AES-256-GCM com AAD da empresa (a cifra de uma empresa não abre na outra) e
 * versão da chave para troca sem apagar nada. Copiado do clone de referência (sinal Pix 3a), sem merge.
 *   PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY (base64, 32 bytes) + PIX_PROVEDOR_CREDENTIAL_KEY_VERSION (inteiro > 0)
 *   *_ANTERIOR: a versão anterior, só para decifrar durante a troca.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ProvedorPixError, type AmbientePix } from './contrato.ts';

export type CredencialPixCifrada = { cifrado: Buffer; iv: Buffer; tag: Buffer; versao: number };
const aad = (empresa: string) => Buffer.from(JSON.stringify(['pix-provedor', empresa.toLowerCase()]));

function lerChave(valor: string | undefined, versao: string | undefined) {
  const chave = Buffer.from(valor?.trim() ?? '', 'base64');
  const numero = Number(versao);
  return chave.length === 32 && Number.isSafeInteger(numero) && numero > 0 ? { chave, versao: numero } : null;
}

export function chaveDeCifraConfigurada(env: AmbientePix = process.env) {
  return lerChave(env.PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY, env.PIX_PROVEDOR_CREDENTIAL_KEY_VERSION) !== null;
}

function chaveAtual(env: AmbientePix) {
  const atual = lerChave(env.PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY, env.PIX_PROVEDOR_CREDENTIAL_KEY_VERSION);
  if (!atual) throw new ProvedorPixError('NAO_ENVIADO');
  return atual;
}

export function cifrarCredencialPix(credencial: string, empresa: string, env: AmbientePix = process.env): CredencialPixCifrada {
  if (!credencial.trim()) throw new ProvedorPixError('NAO_ENVIADO');
  const { chave, versao } = chaveAtual(env);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', chave, iv);
  cipher.setAAD(aad(empresa));
  return { cifrado: Buffer.concat([cipher.update(credencial, 'utf8'), cipher.final()]), iv, tag: cipher.getAuthTag(), versao };
}

export function decifrarCredencialPix(entrada: CredencialPixCifrada, empresa: string, env: AmbientePix = process.env) {
  const atual = chaveAtual(env);
  const candidata = atual.versao === entrada.versao ? atual
    : lerChave(env.PIX_PROVEDOR_CREDENTIAL_ENCRYPTION_KEY_ANTERIOR, env.PIX_PROVEDOR_CREDENTIAL_KEY_VERSION_ANTERIOR);
  if (!candidata || candidata.versao !== entrada.versao) throw new ProvedorPixError('NAO_ENVIADO');
  try {
    const decipher = createDecipheriv('aes-256-gcm', candidata.chave, entrada.iv);
    decipher.setAAD(aad(empresa));
    decipher.setAuthTag(entrada.tag);
    return Buffer.concat([decipher.update(entrada.cifrado), decipher.final()]).toString('utf8');
  } catch {
    throw new ProvedorPixError('NAO_ENVIADO');
  }
}
