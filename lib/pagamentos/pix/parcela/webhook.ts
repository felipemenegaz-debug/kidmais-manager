/**
 * Webhook do provedor Pix da conta do BUFFET (166, L1). Rota pública: app/api/integracoes/pix/asaas/[codigo]/route.ts.
 *
 * O código da URL (por conexão) só é resolvido pelo hash (kidmais166_rota_webhook); o token do cabeçalho é comparado
 * em tempo constante com o hash guardado. Corpo ≤ 64 KB. Grava só id do evento, tipo, id do pagamento e a referência
 * (só UUID completo; nada de CPF, valor ou corpo) e responde 200; a leitura liga o aviso à cobrança só pelo banco e
 * reconsulta o provedor. Nunca grava dinheiro. Ordem e repetição são indiferentes. A rota de qualquer versão vale, desconectada e sem
 * credencial inclusive (a rota nunca é apagada). Sem a 166: 404.
 */
import { timingSafeEqual } from 'node:crypto';
import type { DbExecutor } from '../../../db/contracts';
import { CABECALHO_TOKEN, CorpoInvalido, lerCorpoLimitado, type ConsumirLimite } from '../../../assinatura/webhook-asaas.ts';
import { chaveDaOrigem } from '../../../http/origem-cliente.ts';
import { extrairEventoPix } from './evento.ts';
import { escopoPix, pixProvedorInstalado, sha256, travarContaPix, type ContaPix } from './banco.ts';

export { extrairEventoPix };
export const REGRA_IP_PIX = { namespace: 'WEBHOOK_PIX_PARCELA', janelaSegundos: 60, limite: 600 };
export const REGRA_CODIGO_PIX = { namespace: 'WEBHOOK_PIX_PARCELA_CODIGO', janelaSegundos: 60, limite: 600 };

export type DepsWebhookPix = {
  ip: string | null;
  transacao: <T>(trabalho: (tx: DbExecutor) => Promise<T>) => Promise<T>;
  consumirLimite: ConsumirLimite;
  /** Agenda a conciliação da empresa para depois da resposta (na rota: `after` do Next). */
  agendar: (empresaId: string) => void;
};

const resposta = (status: number, corpo?: unknown) => new Response(corpo === undefined ? null : JSON.stringify(corpo), {
  status, headers: { 'Cache-Control': 'no-store', ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }) },
});

export async function receberWebhookPix(request: Request, codigo: string, deps: DepsWebhookPix): Promise<Response> {
  if (request.method !== 'POST') return resposta(405);
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(codigo)) return resposta(404);
  const hash = sha256(codigo);
  const recebido = request.headers.get(CABECALHO_TOKEN);

  const triagem = await deps.transacao(async (tx) => {
    if (!await pixProvedorInstalado(tx)) return { status: 404 } as const;
    // IPv6 conta pela rede /64: trocar de endereço dentro dela não abre cota nova.
    if (!await deps.consumirLimite(tx, 'ORIGEM', deps.ip ? chaveDaOrigem(deps.ip) : 'SEM_ORIGEM', REGRA_IP_PIX)) return { status: 429 } as const;
    const rota = (await tx.query<{ empresa_id: string; conexao_id: string }>('SELECT empresa_id::text, conexao_id::text FROM kidmais166_rota_webhook($1)', [hash])).rows[0];
    if (!rota) return { status: 404 } as const;
    if (!await deps.consumirLimite(tx, 'IDENTIFICADOR', hash, REGRA_CODIGO_PIX)) return { status: 429 } as const;
    await escopoPix(tx, rota.empresa_id);
    const conexao = (await tx.query<{ webhook_token_hash: string; provedor: string }>(
      'SELECT webhook_token_hash, provedor FROM empresa_pix_provedor WHERE id = $1::uuid AND empresa_id = $2::uuid', [rota.conexao_id, rota.empresa_id])).rows[0];
    // O token guardado é o hash; comparar o hash do recebido em tempo constante.
    if (!conexao || !recebido || recebido.length > 1024) return { status: 401 } as const;
    const guardado = Buffer.from(conexao.webhook_token_hash, 'hex'), calculado = Buffer.from(sha256(recebido), 'hex');
    if (guardado.length !== 32 || calculado.length !== 32 || !timingSafeEqual(calculado, guardado)) return { status: 401 } as const;
    return { status: 0, empresaId: rota.empresa_id, conexaoId: rota.conexao_id, provedor: conexao.provedor } as const;
  });
  if (triagem.status) return resposta(triagem.status);

  let evento;
  try {
    const tipo = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (tipo && tipo !== 'application/json') return resposta(415);
    evento = extrairEventoPix(JSON.parse(await lerCorpoLimitado(request)));
  } catch (error) {
    return resposta(error instanceof CorpoInvalido ? error.status : 400);
  }
  if (!evento) return resposta(400);
  const { empresaId, conexaoId, provedor } = triagem;
  // Todo aviso válido com id de pagamento ou referência vai à fila, qualquer que seja o tipo (prefixo inclusive): quem
  // decide é a conciliação (liga pela conta e pela lista fechada TIPOS_NORMAIS; tipo desconhecido ligado = pendência).
  const relevante = evento.pagamentoId !== null || evento.referencia !== null;
  const gravado = await deps.transacao(async (tx) => {
    await escopoPix(tx, empresaId);
    // Serializa a chegada do aviso com o apagamento da credencial (que trava a conexão FOR UPDATE e só depois confere os
    // avisos pendentes): o aviso gravado antes segura a credencial da conta. Sem credencial também grava: ligado a uma
    // cobrança nossa, ele ainda acorda (e, se anormal, abre pendência) pela versão mais nova da mesma conta.
    // Idempotente por VERSÃO da conexão: o mesmo evento chegando pela rota da versão nova (mesma conta reconectada) não
    // impede a rota da versão que drena de guardar o seu; cada versão concilia só as próprias cobranças.
    // Trava comum da conta, COMPARTILHADA, antes da conexão (ordem conta → conexão): o clique (exclusiva) ou vê este aviso
    // já gravado, ou o aviso só é gravado depois do commit do clique (e então abre linha nova se não for normal).
    const conta = (await tx.query<ContaPix>('SELECT empresa_id::text, provedor, ambiente, conta_id FROM empresa_pix_provedor WHERE id = $1::uuid AND empresa_id = $2::uuid',
      [conexaoId, empresaId])).rows[0];
    if (!conta) return 'SEM_CONEXAO' as const;
    await travarContaPix(tx, conta, false);
    const existe = (await tx.query('SELECT 1 FROM empresa_pix_provedor WHERE id = $1::uuid AND empresa_id = $2::uuid FOR SHARE',
      [conexaoId, empresaId])).rows.length > 0;
    if (!existe) return 'SEM_CONEXAO' as const;
    return (await tx.query<{ id: string }>(
      `INSERT INTO pix_provedor_eventos (empresa_id, conexao_id, provedor, evento_id, tipo, pagamento_externo_id, referencia, estado)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::uuid, $8) ON CONFLICT (empresa_id, conexao_id, provedor, evento_id) DO NOTHING RETURNING id::text`,
      [empresaId, conexaoId, provedor, evento.id, evento.tipo, evento.pagamentoId, evento.referencia, relevante ? 'PENDENTE' : 'DESCARTADO'])).rows[0] ?? null;
  });
  if (gravado === 'SEM_CONEXAO') return resposta(404);
  if (gravado && relevante) deps.agendar(empresaId);
  return resposta(200, { recebido: true, duplicado: !gravado });
}
