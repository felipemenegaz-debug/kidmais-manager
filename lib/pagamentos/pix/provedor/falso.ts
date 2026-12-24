/**
 * Simulador da API Asaas para os testes e o uso local (provedor FALSO). Responde no formato do Asaas por um `fetch`
 * injetado, então o adaptador real (asaas.ts) é o mesmo nos testes. Nunca abre rede. Controles para os cenários da L1:
 * resposta perdida depois de criar, tempo esgotado, busca vazia, cobranças duplicadas pela mesma referência, pagamento
 * (Pix, em dinheiro, valor divergente), devolução parcial/total, disputa e recusa 4xx. Listas paginadas como no Asaas
 * (offset/limit, hasMore); `paginaMax` encolhe a página para os testes de paginação. Não há DELETE (C1: o sistema nunca
 * exclui nada no provedor); toda chamada fica em `chamadas`, para os testes provarem que nenhuma exclusão sai.
 */
import { createHash } from 'node:crypto';
import { ambienteDoDeploy } from '../../../oportunidades/ambiente.ts';
import { crc16 } from '../brcode.ts';
import type { AmbientePix } from './contrato.ts';

const hash = (texto: string) => createHash('sha256').update(texto).digest('hex');

export function falsoPermitido(env: AmbientePix = process.env) {
  const producao = env.NODE_ENV === 'production';
  const deploy = ambienteDoDeploy({ NODE_ENV: producao ? 'production' : 'development', KIDMAIS_DEPLOY_ENV: env.KIDMAIS_DEPLOY_ENV?.trim() });
  return deploy === null && !env.RENDER?.trim() && !env.RENDER_SERVICE_ID?.trim() && (!producao || env.PIX_PROVEDOR_FALSO_PERMITIDO === 'on');
}

/** O servidor LOCAL escolheu o simulador para o conectar da tela: configuração explícita e nunca num deploy. */
export function simuladorEscolhido(env: AmbientePix = process.env) {
  return env.PIX_PROVEDOR_FALSO_PERMITIDO === 'on' && falsoPermitido(env);
}

function payloadFalso(id: string, centavos: number) {
  const campo = (tag: string, valor: string) => tag + String(valor.length).padStart(2, '0') + valor;
  const conta = campo('00', 'br.gov.bcb.pix') + campo('25', 'pix.invalid/' + id);
  const payload = '000201010212' + campo('26', conta) + '520400005303986' + campo('54', (centavos / 100).toFixed(2))
    + '5802BR' + campo('59', 'PIX TESTE') + campo('60', 'SAO PAULO') + '62070503***6304';
  return payload + crc16(payload);
}

type Pagamento = {
  id: string; customer: string; value: number; netValue: number; billingType: string; status: string; dueDate: string;
  externalReference: string | null; deleted: boolean; paymentDate: string | null; clientPaymentDate: string | null;
  refunds: Array<{ id: string; status: string; value: number; dateCreated: string }>;
};
type Conta = { wallet: string; chavesPix: number; clientes: Map<string, string>; pagamentos: Map<string, Pagamento> };
type Pendencia = 'PERDER_RESPOSTA' | 'TEMPO_ESGOTADO' | 'ERRO_5XX' | 'RECUSA_400' | 'BUSCA_VAZIA' | 'DUPLICAR';

export function criarSimuladorAsaas(opcoes: { hoje?: () => string; paginaMax?: number; validadeQrDias?: number; devolucoesVaziasComoLista?: boolean } = {}) {
  const devolucoesVaziasComoLista = opcoes.devolucoesVaziasComoLista === true;
  const contas = new Map<string, Conta>();
  const revogadas = new Set<string>();
  const pendencias: Array<{ tipo: Pendencia; metodo?: string; caminho?: RegExp }> = [];
  const chamadas: Array<{ metodo: string; caminho: string }> = [];
  const hoje = opcoes.hoje ?? (() => new Date().toISOString().slice(0, 10));
  let seq = 0;
  /** Campos impostos à PRÓXIMA cobrança criada (POST que volta, por exemplo, como boleto ou já excluída). */
  const criacoes: Array<Partial<Pick<Pagamento, 'billingType' | 'status' | 'deleted' | 'customer'>>> = [];
  let validadeQrDias = opcoes.validadeQrDias ?? 0;

  function conta(credencial: string) {
    let c = contas.get(credencial);
    if (!c) {
      c = { wallet: 'wal_' + hash(credencial).slice(0, 24), chavesPix: 1, clientes: new Map(), pagamentos: new Map() };
      contas.set(credencial, c);
    }
    return c;
  }
  const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
  const tirar = (tipo: Pendencia, metodo: string, caminho: string) => {
    const i = pendencias.findIndex((p) => p.tipo === tipo && (!p.metodo || p.metodo === metodo) && (!p.caminho || p.caminho.test(caminho)));
    if (i < 0) return false;
    pendencias.splice(i, 1);
    return true;
  };
  const visivel = (p: Pagamento) => ({ object: 'payment', ...p, refunds: undefined });
  /**
   * Página da lista como o Asaas: devolve o offset e o limit pedidos (limit até 100), hasMore e totalCount. `paginaMax`
   * entrega menos itens que o limit (provedor que devolve página curta), sem mudar o limit ecoado (r19: a régua do adaptador
   * exige offset e limit iguais aos pedidos quando presentes).
   */
  const pagina = (u: URL, itens: unknown[]) => {
    const offset = Math.max(0, Number(u.searchParams.get('offset') ?? 0) || 0);
    const limit = Math.min(100, Math.max(1, Number(u.searchParams.get('limit') ?? 10) || 10));
    const data = itens.slice(offset, offset + Math.min(limit, opcoes.paginaMax ?? 100));
    return json(200, { object: 'list', hasMore: offset + data.length < itens.length, totalCount: itens.length, limit, offset, data });
  };
  const somarDias = (data: string, dias: number) => new Date(Date.parse(data + 'T12:00:00Z') + dias * 86_400_000).toISOString().slice(0, 10);

  async function fetchSimulado(url: string, init: RequestInit): Promise<Response> {
    const u = new URL(url);
    if (u.hostname !== 'asaas-simulado.invalid' && u.hostname !== 'api-sandbox.asaas.com' && u.hostname !== 'api.asaas.com') throw new Error('host fora do simulador');
    if (init.redirect !== 'error') throw new Error('o adaptador precisa proibir redirecionamento');
    const credencial = String((init.headers as Record<string, string>).access_token ?? '');
    if (!credencial || revogadas.has(credencial)) return json(401, {});
    const metodo = String(init.method ?? 'GET');
    const caminho = u.pathname.replace(/^\/v3/, '');
    // r21 P3 (LGPD no simulador): o histórico nunca guarda o documento pesquisado; método, caminho e paginação bastam.
    chamadas.push({ metodo, caminho: caminho + u.search.replace(/([?&]cpfCnpj=)[^&]*/g, '$1***') });
    if (tirar('TEMPO_ESGOTADO', metodo, caminho)) throw new DOMException('aborted', 'AbortError');
    if (tirar('ERRO_5XX', metodo, caminho)) return json(503, {});
    if (tirar('RECUSA_400', metodo, caminho)) return json(400, { errors: [{ code: 'invalid' }] });
    const c = conta(credencial);
    const corpo = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    let m: RegExpMatchArray | null;
    if (metodo === 'GET' && caminho === '/wallets') return pagina(u, [{ object: 'wallet', id: c.wallet }]);
    if (metodo === 'GET' && caminho === '/pix/addressKeys') return pagina(u, Array.from({ length: c.chavesPix }, (_, i) => ({ id: `k${i}`, status: 'ACTIVE' })));
    if (metodo === 'GET' && caminho === '/customers') {
      // Como o Asaas: cada cliente volta com o próprio cpfCnpj (o adaptador confere antes de reutilizar).
      const doc = u.searchParams.get('cpfCnpj') ?? '';
      const id = c.clientes.get(doc);
      return pagina(u, id ? [{ id, deleted: false, cpfCnpj: doc }] : []);
    }
    if (metodo === 'GET' && (m = caminho.match(/^\/customers\/([^/]+)$/))) {
      const doc = [...c.clientes].find(([, id]) => id === m![1])?.[0];
      return doc === undefined ? json(404, {}) : json(200, { id: m[1], deleted: false, cpfCnpj: doc });
    }
    if (metodo === 'POST' && caminho === '/customers') {
      const id = 'cus_' + hash(credencial + String(corpo.cpfCnpj)).slice(0, 16);
      c.clientes.set(String(corpo.cpfCnpj), id);
      return json(200, { id, cpfCnpj: String(corpo.cpfCnpj) });
    }
    if (metodo === 'POST' && caminho === '/payments') {
      const criar = () => {
        seq += 1;
        const id = 'pay_' + hash(`${credencial}:${seq}`).slice(0, 20);
        const value = Number(corpo.value);
        const p: Pagamento = { id, customer: String(corpo.customer), value, netValue: Math.round(value * 100 - 99) / 100, billingType: 'PIX', status: 'PENDING',
          dueDate: String(corpo.dueDate), externalReference: (corpo.externalReference as string) ?? null, deleted: false, paymentDate: null, clientPaymentDate: null, refunds: [] };
        c.pagamentos.set(id, p);
        return p;
      };
      const p = Object.assign(criar(), criacoes.shift() ?? {});
      while (tirar('DUPLICAR', metodo, caminho)) criar();
      if (tirar('PERDER_RESPOSTA', metodo, caminho)) throw new DOMException('aborted', 'AbortError');
      return json(200, visivel(p));
    }
    if (metodo === 'GET' && caminho === '/payments') {
      const ref = u.searchParams.get('externalReference');
      if (tirar('BUSCA_VAZIA', metodo, caminho)) return pagina(u, []);
      return pagina(u, [...c.pagamentos.values()].filter((p) => p.externalReference === ref && !p.deleted).map(visivel));
    }
    if ((m = caminho.match(/^\/payments\/([^/]+)(\/pixQrCode|\/refunds)?$/))) {
      const p = c.pagamentos.get(decodeURIComponent(m[1]));
      if (!p) return json(404, {});
      if (m[2] === '/pixQrCode' && metodo === 'GET') return json(200, { success: true, payload: payloadFalso(p.id, Math.round(p.value * 100)), expirationDate: `${somarDias(p.dueDate, validadeQrDias)} 23:59:59` });
      if (m[2] === '/refunds' && metodo === 'GET') {
        // Como o Asaas (visto no sandbox em 19/12/2026): cobrança sem devolução volta com data null, não com lista vazia.
        // `devolucoesVaziasComoLista` mantém a página vazia ([]) para cobrir os dois formatos.
        if (p.refunds.length === 0 && !devolucoesVaziasComoLista) {
          const offset = Math.max(0, Number(u.searchParams.get('offset') ?? 0) || 0);
          const limit = Math.min(100, Math.max(1, Number(u.searchParams.get('limit') ?? 10) || 10));
          return json(200, { object: 'list', hasMore: false, totalCount: 0, limit, offset, data: null });
        }
        return pagina(u, p.refunds);
      }
      if (!m[2] && metodo === 'GET') return json(200, visivel(p));
    }
    return json(404, {});
  }

  const achar = (credencial: string, id: string) => {
    const p = conta(credencial).pagamentos.get(id);
    if (!p) throw new Error('cobrança inexistente no simulador');
    return p;
  };

  return {
    fetch: fetchSimulado,
    chamadas,
    proxima(tipo: Pendencia, filtro: { metodo?: string; caminho?: RegExp } = {}) { pendencias.push({ tipo, ...filtro }); },
    /** A próxima cobrança criada nasce com estes campos (forma, status ou exclusão divergentes do pedido). */
    proximaCriacao(campos: Partial<Pick<Pagamento, 'billingType' | 'status' | 'deleted' | 'customer'>>) { criacoes.push(campos); },
    /** Validade do QR em dias depois do vencimento (expirationDate), para as próximas leituras do QR. */
    validadeQr(dias: number) { validadeQrDias = dias; },
    /** Chave nova da MESMA conta de `existente` (mesma wallet, mesmos pagamentos). */
    ligarChave(nova: string, existente: string) { contas.set(nova, conta(existente)); },
    /** Chave revogada ou expirada: 401 em tudo. */
    revogar(credencial: string) { revogadas.add(credencial); },
    semChavePix(credencial: string) { conta(credencial).chavesPix = 0; },
    pagamentos(credencial: string) { return [...conta(credencial).pagamentos.values()]; },
    /** Pagamento recebido: Pix por padrão; `valor` diverge o bruto; `liquido` define a tarifa. */
    pagar(credencial: string, id: string, extra: { billingType?: string; status?: string; valor?: number; liquido?: number; data?: string } = {}) {
      const p = achar(credencial, id);
      p.status = extra.status ?? 'RECEIVED';
      p.billingType = extra.billingType ?? 'PIX';
      if (extra.valor != null) p.value = extra.valor;
      p.netValue = extra.liquido ?? Math.round(p.value * 100 - 99) / 100;
      p.paymentDate = p.clientPaymentDate = extra.data ?? hoje();
    },
    estornar(credencial: string, id: string, valor: number) {
      const p = achar(credencial, id);
      p.refunds.push({ id: `ref_${p.refunds.length + 1}_${p.id.slice(4, 12)}`, status: 'DONE', value: valor, dateCreated: hoje() });
      const total = p.refunds.reduce((s, r) => s + r.value, 0);
      if (Math.round(total * 100) >= Math.round(p.value * 100)) p.status = 'REFUNDED';
    },
    disputar(credencial: string, id: string) { achar(credencial, id).status = 'CHARGEBACK_REQUESTED'; },
    expirar(credencial: string, id: string) { achar(credencial, id).status = 'OVERDUE'; },
  };
}
export type SimuladorAsaas = ReturnType<typeof criarSimuladorAsaas>;

// Uso local (provedor FALSO fora dos testes): um simulador por processo.
const processoLocal = globalThis as typeof globalThis & { simuladorAsaasPixParcela?: SimuladorAsaas };
export function simuladorLocal() {
  return (processoLocal.simuladorAsaasPixParcela ??= criarSimuladorAsaas());
}
