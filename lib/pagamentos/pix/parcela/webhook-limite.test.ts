import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { carregarModulo } from '../../../acessos/teste-carregador.ts';
import type * as Webhook from './webhook.ts';

/**
 * Limite por origem do aviso Pix sem banco: IPv6 conta pela rede /64, IPv4 inteiro e, sem origem confiável, a chave
 * SEM_ORIGEM de sempre. O SQL real do webhook é exercitado em baixa-pix.postgres.test.ts.
 */
const EMPRESA = '11111111-1111-4111-8111-111111111111';
const CONEXAO = '22222222-2222-4222-8222-222222222222';
const CODIGO = 'c'.repeat(32);
const TOKEN = 'token-do-aviso-pix-de-teste';
const sha256 = (texto: string) => createHash('sha256').update(texto).digest('hex');

const { receberWebhookPix, REGRA_IP_PIX, REGRA_CODIGO_PIX } = carregarModulo('lib/pagamentos/pix/parcela/webhook.ts', {
  'pagamentos/pix/parcela/banco': { sha256, pixProvedorInstalado: async () => true, escopoPix: async () => undefined, travarContaPix: async () => undefined },
}) as unknown as typeof Webhook;

function ambiente() {
  const limites = new Map<string, number>();
  const agendados: string[] = [];
  const query = async (sql: string) => {
    if (/kidmais166_rota_webhook/.test(sql)) return { rows: [{ empresa_id: EMPRESA, conexao_id: CONEXAO }] };
    if (/webhook_token_hash/.test(sql)) return { rows: [{ webhook_token_hash: sha256(TOKEN), provedor: 'ASAAS' }] };
    if (/INSERT INTO pix_provedor_eventos/.test(sql)) return { rows: [{ id: 'evento' }] };
    if (/FROM empresa_pix_provedor/.test(sql)) return { rows: [{ empresa_id: EMPRESA, provedor: 'ASAAS', ambiente: 'SANDBOX', conta_id: 'conta' }] };
    throw new Error(`SQL não previsto: ${sql}`);
  };
  const enviar = async (ip: string | null, token = TOKEN) => (await receberWebhookPix(new Request('https://kidmais.example/api/integracoes/pix/asaas/x', {
    method: 'POST', headers: { 'content-type': 'application/json', 'asaas-access-token': token },
    body: JSON.stringify({ id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1' } }),
  }), CODIGO, {
    ip,
    transacao: async (trabalho) => trabalho({ query } as never),
    consumirLimite: async (_tx, tipo, valor, regra) => {
      const chave = `${regra.namespace}|${tipo}|${valor}`;
      limites.set(chave, (limites.get(chave) ?? 0) + 1);
      // Só a cota por origem interessa aqui; a do código (600/60 s) é comum a todas as origens.
      return regra.namespace === REGRA_CODIGO_PIX.namespace || limites.get(chave)! <= regra.limite;
    },
    agendar: (empresaId) => { agendados.push(empresaId); },
  })).status;
  const porOrigem = () => [...limites].filter(([k]) => k.startsWith(`${REGRA_IP_PIX.namespace}|`));
  return { enviar, porOrigem, agendados };
}

test('aviso Pix: endereços da mesma /64 dividem a cota; outra rede e IPv4 seguem independentes; token válido é aceito', async () => {
  const { enviar, porOrigem, agendados } = ambiente();
  assert.equal(await enviar('2804:14c:65:a1::1'), 200);
  assert.deepEqual(agendados, [EMPRESA]);
  for (let i = 1; i < REGRA_IP_PIX.limite; i += 1)
    assert.equal(await enviar(`2804:14c:65:a1::${(i + 1).toString(16)}`, 'token-errado'), 401);
  assert.equal(await enviar('2804:14c:65:a1:ffff:1:2:3'), 429, 'mesma /64, cota já gasta');
  assert.equal(await enviar('2804:14c:65:a2::1'), 200, 'outra /64 tem a própria cota');
  assert.equal(await enviar('177.10.20.30'), 200);
  assert.equal(await enviar('177.10.20.31'), 200);
  assert.deepEqual(porOrigem(), [
    ['WEBHOOK_PIX_PARCELA|ORIGEM|2804:14c:65:a1::/64', REGRA_IP_PIX.limite + 1], ['WEBHOOK_PIX_PARCELA|ORIGEM|2804:14c:65:a2::/64', 1],
    ['WEBHOOK_PIX_PARCELA|ORIGEM|177.10.20.30', 1], ['WEBHOOK_PIX_PARCELA|ORIGEM|177.10.20.31', 1],
  ]);
});

test('aviso Pix sem origem confiável: a chave SEM_ORIGEM não muda', async () => {
  const { enviar, porOrigem } = ambiente();
  assert.equal(await enviar(null), 200);
  assert.deepEqual(porOrigem(), [['WEBHOOK_PIX_PARCELA|ORIGEM|SEM_ORIGEM', 1]]);
});
