/**
 * Chave de repetição dos comandos da tela da equipe (C2), sem banco e sem React.
 *
 * O comando só é dado como concluído com resultado DEFINITIVO do servidor: resposta JSON com `ok` booleano e status
 * abaixo de 500 (sucesso, recusa de regra, tela antiga, avisos a confirmar). Timeout, queda de rede, 5xx e corpo que não
 * é a resposta da API são INCERTOS: o servidor pode ter gravado. Enquanto o resultado for incerto, a tela guarda a chave
 * e o corpo e a próxima tentativa do MESMO comando (mesmo endereço e mesmo corpo) leva a MESMA chave; o servidor devolve
 * o resultado gravado em vez de criar outra vaga ou outro profissional. Chave nova só quando o comando muda (outro
 * corpo, outro alvo, avisos confirmados) ou depois de um resultado definitivo.
 */

export type ComandoPendente = { chave: string; assinatura: string };
export type Desfecho = 'DEFINITIVO' | 'INCERTO';

/** JSON com chaves em ordem: o mesmo comando tem sempre a mesma assinatura. */
function estavel(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(estavel);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map(k => [k, estavel((v as Record<string, unknown>)[k])]));
  return v;
}

export function assinaturaDoComando(url: string, corpoSemChave: Record<string, unknown>) {
  const { chave: _ignorada, ...resto } = corpoSemChave; void _ignorada;
  return url + '\n' + JSON.stringify(estavel(resto));
}

/** Chave do próximo envio: a pendente quando o comando é o mesmo; senão uma nova. */
export function chaveDoEnvio(pendente: ComandoPendente | null, url: string, corpoSemChave: Record<string, unknown>, gerar: () => string): ComandoPendente {
  const assinatura = assinaturaDoComando(url, corpoSemChave);
  if (pendente && pendente.assinatura === assinatura) return pendente;
  return { chave: gerar(), assinatura };
}

/** Desfecho de uma tentativa: `falhou` = exceção (rede, timeout, abort); senão status HTTP e corpo lido (ou null). */
export function desfecho(r: { falhou: true } | { falhou?: false; status: number; corpo: unknown }): Desfecho {
  if (r.falhou) return 'INCERTO';
  if (r.status >= 500) return 'INCERTO';
  const c = r.corpo as { ok?: unknown } | null;
  if (!c || typeof c !== 'object' || typeof c.ok !== 'boolean') return 'INCERTO';
  return 'DEFINITIVO';
}

/** Pendente depois da tentativa: incerto mantém chave e corpo; definitivo libera. */
export function depoisDoEnvio(enviado: ComandoPendente, d: Desfecho): ComandoPendente | null { return d === 'INCERTO' ? enviado : null; }

export const MSG_RESULTADO_INCERTO = 'Não foi possível confirmar se o comando foi salvo. Tente de novo: a repetição usa a mesma chave e não duplica.';
