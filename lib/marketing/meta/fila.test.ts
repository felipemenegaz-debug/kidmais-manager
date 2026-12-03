// Meta CAPI (147): fila — Lead só com consentimento, deduplicação, varredura, posse da reserva, envio, confirmação pela
// contagem, divisão do lote, nova tentativa, rotação da chave e erro só em código.
// Banco FALSO (DbExecutor em memória por padrão de SQL); a Graph API é um fetch injetado. Nada toca Postgres nem a Meta.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import type { DbExecutor } from '../../db/contracts.ts';
import { cifrarTokenMeta } from './credencial.ts';
import {
  EMPRESAS_POR_CICLO, ESPERA_CONFIGURACAO_MINUTOS, MAX_TENTATIVAS, SQL_VARRER_CONTRATO, SQL_VARRER_SINAL, concluir, empresasComFila, esperaMinutos, painelMeta, processarCiclo,
  registrarLeadDoPedido, sinaisParaGravar, urlOrigemCanonica, type SinaisDoPedido,
} from './fila.ts';
import type { DependenciasGraph } from './graph.ts';

const EMP = '11111111-1111-4111-8111-111111111111';
const PIXEL = '123456789012';
const PED = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const PED2 = '4f2504e0-4f89-41d3-9a0c-0305e82c3302';
const env = { META_CAPI_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('base64'), META_CAPI_CREDENTIAL_KEY_VERSION: '1' };
const TOKEN = 'EAAG_token_de_teste_que_nao_e_real_0123456789';

type Chamada = { sql: string; valores: unknown[] };
function bancoFalso(responder: (sql: string, v: unknown[]) => { rows?: unknown[]; rowCount?: number } | undefined) {
  const chamadas: Chamada[] = [];
  const tx = {
    async query(sql: string, valores: unknown[] = []) {
      chamadas.push({ sql, valores });
      const r = responder(sql, valores) ?? {};
      return { rows: r.rows ?? [], rowCount: r.rowCount ?? (r.rows?.length ?? 1) };
    },
  } as unknown as DbExecutor;
  return { tx, chamadas, transacao: async <T>(fn: (t: DbExecutor) => Promise<T>) => fn(tx) };
}
const ehEscopo = (c: Chamada) => c.sql.includes('set_config');

const sinaisBase: SinaisDoPedido = { consentiu: true, fbcCookie: null, fbpCookie: 'fb.1.1764633600000.987',
  clique: { empresaId: EMP, pixelId: PIXEL, fbclid: 'IwAR_abc123XYZ', ms: 1764633600000 },
  ip: '200.1.2.3', navegador: 'Mozilla/5.0' };

test('sinais: consentimento obrigatório, IP validado e navegador limitado', () => {
  const gravar = (mudancas: Partial<SinaisDoPedido> = {}) => sinaisParaGravar({ ...sinaisBase, ...mudancas }, EMP, PIXEL);
  assert.equal(gravar({ consentiu: false }), null);
  assert.deepEqual(gravar(), { fbc: 'fb.1.1764633600000.IwAR_abc123XYZ', fbp: 'fb.1.1764633600000.987', ip: '200.1.2.3', navegador: 'Mozilla/5.0' });
  for (const ip of ["1.2.3.4'; drop", '999.999.999.999', 'fe80::1%eth0']) assert.equal(gravar({ ip })!.ip, null);
  assert.equal(gravar({ ip: '2001:db8::1' })!.ip, '2001:db8::1');
  assert.equal(gravar({ navegador: 'x'.repeat(900) })!.navegador!.length, 512);
});

test('URL de origem: sem consulta nem fragmento; só http(s)', () => {
  assert.equal(urlOrigemCanonica('https://iafest.com.br/b/kidmais/disponibilidade?fbclid=IwAR&email=a@b.c#x'), 'https://iafest.com.br/b/kidmais/disponibilidade');
  assert.equal(urlOrigemCanonica('javascript:alert(1)'), null);
  assert.equal(urlOrigemCanonica('não é url'), null);
  assert.equal(urlOrigemCanonica(null), null);
});

test('Lead: sem consentimento não grava nada nem consulta o banco', async () => {
  const b = bancoFalso((sql) => sql.includes('SELECT ligado') ? { rows: [{ ligado: true }] } : undefined);
  assert.equal(await registrarLeadDoPedido(b.tx, EMP, PED, { ...sinaisBase, consentiu: false }), null);
  assert.equal(b.chamadas.length, 0);
});

test('Lead: empresa desligada não grava nada', async () => {
  const b = bancoFalso((sql) => sql.includes('SELECT ligado') ? { rows: [{ ligado: false }] } : undefined);
  assert.equal(await registrarLeadDoPedido(b.tx, EMP, PED, sinaisBase), null);
  assert.equal(b.chamadas.filter((c) => c.sql.includes('INSERT')).length, 0);
});

test('Lead: ligada declara o alcance da empresa e grava sinais e evento, deduplicado, com a URL limpa', async () => {
  const b = bancoFalso((sql) => sql.includes('SELECT ligado') ? { rows: [{ ligado: true, pixel_id: PIXEL }] } : undefined);
  assert.equal(await registrarLeadDoPedido(b.tx, EMP, PED, sinaisBase,
    'https://iafest.com.br/b/kidmais/disponibilidade?fbclid=x', { META_CAPI_EMBUTIDO: 'on' }), `lead-${PED}`);
  assert.ok(ehEscopo(b.chamadas[0]) && b.chamadas[0].valores[0] === EMP);
  const [sinais, evento] = b.chamadas.filter((c) => c.sql.includes('INSERT'));
  assert.match(sinais.sql, /INSERT INTO meta_capi_sinais[\s\S]*FROM fechamentos f WHERE f\.empresa_id=\$1 AND f\.id=\$2[\s\S]*ON CONFLICT \(empresa_id, fechamento_id\) DO NOTHING/);
  assert.deepEqual(sinais.valores, [EMP, PED, PIXEL, 'fb.1.1764633600000.IwAR_abc123XYZ', 'fb.1.1764633600000.987', '200.1.2.3', 'Mozilla/5.0']);
  assert.match(evento.sql, /INSERT INTO meta_capi_eventos[\s\S]*WHERE f\.empresa_id=\$1 AND f\.id=\$2[\s\S]*ON CONFLICT \(empresa_id, event_id\) DO NOTHING/);
  assert.match(evento.sql, /url_origem, pixel_id\)\s+SELECT .*\$4, \$5 FROM fechamentos/);
  assert.deepEqual(evento.valores, [EMP, PED, `lead-${PED}`, 'https://iafest.com.br/b/kidmais/disponibilidade', PIXEL]);
});

test('Lead: sem ciclo de retenção grava o evento sem armazenar sinais', async () => {
  const b = bancoFalso((sql) => sql.includes('SELECT ligado') ? { rows: [{ ligado: true, pixel_id: PIXEL }] } : undefined);
  assert.equal(await registrarLeadDoPedido(b.tx, EMP, PED, sinaisBase, 'https://iafest.com.br/fechamento', {}), `lead-${PED}`);
  const gravacoes = b.chamadas.filter((c) => c.sql.includes('INSERT'));
  assert.equal(gravacoes.length, 1);
  assert.match(gravacoes[0].sql, /INSERT INTO meta_capi_eventos/);
});

test('varredura: sinal com garantia e contrato assinado depois de ligar; importado fora; dedup por event_id', () => {
  assert.match(SQL_VARRER_SINAL, /ocorrido_em, pixel_id\)[\s\S]*r\.confirmado_em, c\.pixel_id/);
  assert.match(SQL_VARRER_CONTRATO, /ocorrido_em, pixel_id\)[\s\S]*ct\.assinado_em, c\.pixel_id/);
  assert.match(SQL_VARRER_SINAL, /garantia_ate IS NOT NULL AND r\.confirmado_em >= c\.ligado_em/);
  assert.match(SQL_VARRER_SINAL, /'sinal-' \|\| r\.fechamento_id::text/);
  assert.match(SQL_VARRER_SINAL, /ON CONFLICT \(empresa_id, event_id\) DO NOTHING/);
  assert.match(SQL_VARRER_CONTRATO, /ct\.status = 'ASSINADO' AND ct\.assinado_em >= c\.ligado_em/);
  assert.match(SQL_VARRER_CONTRATO, /NOT EXISTS \(SELECT 1 FROM contrato_importacoes/);
  assert.match(SQL_VARRER_CONTRATO, /'purchase-' \|\| ct\.id::text/);
  assert.match(SQL_VARRER_CONTRATO, /valorFinalContrato[\s\S]*status = 'ASSINADA' ORDER BY v\.numero_versao LIMIT 1/);
  assert.match(SQL_VARRER_CONTRATO, /ON CONFLICT \(empresa_id, event_id\) DO NOTHING/);
});

test('espera cresce e para em 6 horas', () => {
  assert.deepEqual([1, 2, 3, 4, 10, 20].map(esperaMinutos), [1, 2, 4, 8, 360, 360]);
});

type Opcoes = { ligado?: boolean; tentativas?: number; cifrado?: ReturnType<typeof cifrarTokenMeta>; doisComContato?: boolean;
  perderPosseNaRenovacao?: number; pixelAtual?: () => string; configAtual?: () => { ligado: boolean; versao: number } };
const ehRenovacao = (sql: string) => sql.includes('WITH reservados AS');
function cenario(opcoes: Opcoes = {}) {
  let renovacoes = 0;
  const cif = opcoes.cifrado ?? cifrarTokenMeta(TOKEN, EMP, env);
  const reservados = [
    { id: '1', empresa_id: EMP, event_id: `purchase-${PED}`, evento: 'Purchase', fechamento_id: PED, valor_centavos: '850000', ocorrido_em: new Date('2026-12-02T12:00:00Z'), tentativas: opcoes.tentativas ?? 0, url_origem: null },
    { id: '2', empresa_id: EMP, event_id: `lead-${PED2}`, evento: 'Lead', fechamento_id: PED2, valor_centavos: null, ocorrido_em: new Date('2026-12-02T12:00:00Z'), tentativas: 0, url_origem: 'https://iafest.com.br/b/kidmais/disponibilidade' },
  ];
  return bancoFalso((sql, v) => {
    if (sql.includes('INSERT INTO meta_capi_eventos')) return { rowCount: 0 };
    if (sql.includes('GROUP BY e.empresa_id')) return { rows: [{ empresa_id: EMP }] };
    if (ehRenovacao(sql)) return { rowCount: ++renovacoes === opcoes.perderPosseNaRenovacao ? 0 : (v[2] as string[]).length };
    if (sql.includes('UPDATE meta_capi_eventos e SET posse_ate')) {
      assert.match(sql, /RETURNING[\s\S]*e\.pixel_id/);
      return { rows: reservados.map((r) => ({ ...r, pixel_id: PIXEL })) };
    }
    if (sql.includes('FOR SHARE')) return { rows: [opcoes.configAtual?.() ?? { ligado: true, versao: 1 }] };
    if (sql.includes("estado='DESCARTADO'") && sql.includes('ANY')) return { rowCount: (v[2] as string[]).length };
    if (sql.includes('FROM meta_capi_configuracoes WHERE empresa_id')) {
      return { rows: [{ pixel_id: opcoes.pixelAtual?.() ?? PIXEL, token_cifrado: cif.cifrado, token_iv: cif.iv, token_tag: cif.tag, token_chave_versao: cif.versao,
        codigo_teste: 'TEST77', ligado: opcoes.ligado ?? true, versao: 1 }] };
    }
    if (sql.includes('LEFT JOIN clientes')) {
      return v[1] === PED || opcoes.doisComContato
        ? { rows: [{ cliente_id: 'c1', email: 'Ana@Ex.com', telefone: '6133445566', whatsapp: '61998765432' }] }
        : { rows: [{ cliente_id: null, email: null, telefone: null, whatsapp: null }] };
    }
    if (sql.startsWith('SELECT fbc, fbp')) {
      assert.match(sql, /WHERE empresa_id=\$1 AND fechamento_id=\$2 AND pixel_id=\$3/);
      assert.equal(v[2], PIXEL);
      return { rows: [] };
    }
    return undefined;
  });
}

type Corpo = { data: Array<{ event_id: string; custom_data?: unknown; event_source_url?: string }>; test_event_code?: string };
function graphFalso(responder: (corpo: Corpo) => { status?: number; json: unknown } = (c) => ({ json: { events_received: c.data.length } })) {
  const enviados: Array<{ url: string; corpo: Corpo; auth: string }> = [];
  const deps: DependenciasGraph = { modo: 'REAL', base: 'http://graph.falso', versao: 'v23.0', fetch: (async (url: string, init: RequestInit) => {
    const corpo = JSON.parse(String(init.body)) as Corpo;
    enviados.push({ url, corpo, auth: String((init.headers as Record<string, string>).authorization) });
    const r = responder(corpo);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch };
  return { deps, enviados };
}
const ehReserva = (sql: string) => sql.includes('UPDATE meta_capi_eventos e SET posse_ate') && !ehRenovacao(sql);
const posseDa = (b: ReturnType<typeof bancoFalso>) => b.chamadas.find((c) => ehReserva(c.sql))!.valores[1];
const falhas = (b: ReturnType<typeof bancoFalso>) => b.chamadas.filter((c) => c.sql.includes('ultimo_erro=$4'));

test('ciclo: alcance global, envia o lote da empresa com hash, descarta evento sem identificador, marca ENVIADO sob a posse', async () => {
  const b = cenario();
  const g = graphFalso();
  const r = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  assert.deepEqual(r, { varridos: 0, enviados: 1, simulados: 0, falhas: 0, descartados: 1 });
  assert.ok(b.chamadas.some((c) => ehEscopo(c) && c.sql.includes("'kidmais.meta_global', 'on'")));
  assert.equal(g.enviados.length, 1);
  assert.equal(g.enviados[0].url, 'http://graph.falso/v23.0/123456789012/events');
  assert.equal(g.enviados[0].auth, `Bearer ${TOKEN}`);
  const corpo = g.enviados[0].corpo;
  assert.equal(corpo.test_event_code, 'TEST77');
  assert.deepEqual(corpo.data.map((e) => e.event_id), [`purchase-${PED}`]);
  assert.deepEqual(corpo.data[0].custom_data, { currency: 'BRL', value: 8500 });
  const texto = JSON.stringify(corpo);
  for (const claro of ['Ana@Ex.com', 'ana@ex.com', '33445566', '998765432']) assert.ok(!texto.includes(claro), claro);
  const posse = posseDa(b);
  assert.match(String(posse), /^[0-9a-f-]{36}$/);
  const descartado = b.chamadas.find((c) => c.sql.includes("estado='DESCARTADO'") && c.valores[0] === '2');
  assert.deepEqual(descartado!.valores, ['2', posse, 'SEM_IDENTIFICADOR']);
  const enviado = b.chamadas.find((c) => c.sql.includes("estado='ENVIADO'"))!;
  assert.match(enviado.sql, /WHERE id=\$1 AND posse_id=\$2/);
  assert.deepEqual(enviado.valores, ['1', posse, false]);
});

test('Lead da fila leva a URL pública guardada como event_source_url', async () => {
  const b = cenario({ doisComContato: true });
  const g = graphFalso();
  await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  const lead = g.enviados[0].corpo.data.find((e) => e.event_id === `lead-${PED2}`)!;
  assert.equal(lead.event_source_url, 'https://iafest.com.br/b/kidmais/disponibilidade');
});

test('posse: conclusão de uma reserva vencida (posse_id trocado) não altera a linha', async () => {
  const b = bancoFalso((sql, v) => sql.includes('posse_id=$2') ? { rowCount: v[1] === 'atual' ? 1 : 0 } : undefined);
  assert.equal(await concluir(b.tx, '1', 'antiga', { ok: true, simulado: false }), false);
  assert.equal(await concluir(b.tx, '1', 'atual', { ok: true, simulado: false }), true);
  assert.equal(await concluir(b.tx, '1', 'antiga', { descartar: 'DESLIGADO' }), false);
  assert.equal(await concluir(b.tx, '1', 'antiga', { ok: false, erro: 'HTTP_500', definitivo: false, tentativas: 0 }), false);
  assert.ok(b.chamadas.every((c) => /WHERE id=\$1 AND posse_id=\$2/.test(c.sql)));
});

test('reserva por empresa, perto do envio: uma reserva por empresa listada, com posse própria', async () => {
  const b = cenario();
  await processarCiclo({ transacao: b.transacao, graph: graphFalso().deps, env });
  const reservas = b.chamadas.filter((c) => ehReserva(c.sql));
  assert.equal(reservas.length, 1);
  assert.equal(reservas[0].valores[0], EMP);
  assert.match(reservas[0].sql, /WHERE empresa_id = \$1/);
});

test('seleção de empresas aplica o limite depois de priorizar o evento elegível mais antigo', async () => {
  const eventos = Array.from({ length: 21 }, (_, i) => ({ empresa_id: String(i).padStart(2, '0'), proxima: 10 }));
  eventos[20].proxima = 1;
  const b = bancoFalso((sql, v) => {
    if (sql.includes('set_config')) return;
    assert.match(sql, /WHERE estado = 'PENDENTE'[\s\S]*posse_ate[\s\S]*GROUP BY e\.empresa_id ORDER BY min\(e\.proxima_tentativa_em\), e\.empresa_id LIMIT \$1/);
    assert.deepEqual(v, [EMPRESAS_POR_CICLO]);
    return { rows: [...eventos].sort((a, b) => a.proxima - b.proxima || a.empresa_id.localeCompare(b.empresa_id)).slice(0, Number(v[0])) };
  });
  assert.deepEqual(await empresasComFila(b.tx), ['20', ...eventos.slice(0, 19).map((e) => e.empresa_id)]);
});

test('ciclo simulado: nada sai, evento marcado como simulado', async () => {
  const b = cenario();
  let chamou = false;
  const r = await processarCiclo({ transacao: b.transacao, env, graph: { modo: 'SIMULADO', base: 'http://x', versao: 'v23.0', fetch: (async () => { chamou = true; }) as unknown as typeof fetch } });
  assert.equal(chamou, false);
  assert.equal(r.simulados, 1);
  assert.deepEqual(b.chamadas.find((c) => c.sql.includes("estado='ENVIADO'"))!.valores, ['1', posseDa(b), true]);
});

test('confirmação inconclusiva (events_received diferente do enviado): volta para a fila com os mesmos ids', async () => {
  const b = cenario();
  const r = await processarCiclo({ transacao: b.transacao, graph: graphFalso(() => ({ json: { events_received: 0 } })).deps, env });
  assert.equal(r.falhas, 1);
  assert.equal(b.chamadas.filter((c) => c.sql.includes("estado='ENVIADO'")).length, 0);
  assert.deepEqual(falhas(b)[0].valores, ['1', posseDa(b), 'PENDENTE', 'CONFIRMACAO_INCONCLUSIVA', 1]);
  const c = cenario();
  await processarCiclo({ transacao: c.transacao, graph: graphFalso(() => ({ json: 'corpo estranho' })).deps, env });
  assert.equal(falhas(c)[0].valores[3], 'CONFIRMACAO_INCONCLUSIVA');
});

test('rejeição de conteúdo divide o lote: o evento bom vai, só o ruim vira ERRO', async () => {
  const b = cenario({ doisComContato: true });
  const ruim = `lead-${PED2}`;
  const g = graphFalso((c) => c.data.some((e) => e.event_id === ruim)
    ? { status: 400, json: { error: { code: 100 } } }
    : { json: { events_received: c.data.length } });
  const r = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  assert.deepEqual(g.enviados.map((e) => e.corpo.data.length), [2, 1, 1]);
  assert.equal(r.enviados, 1);
  assert.equal(r.falhas, 1);
  assert.deepEqual(b.chamadas.find((c) => c.sql.includes("estado='ENVIADO'"))!.valores[0], '1');
  assert.deepEqual(falhas(b).map((c) => [c.valores[0], c.valores[2], c.valores[3]]), [['2', 'ERRO', 'HTTP_400:META_100']]);
});

test('divisão conclui cada sublote e para se perder a posse do restante', async () => {
  const b = cenario({ doisComContato: true, perderPosseNaRenovacao: 3 });
  const g = graphFalso((c) => c.data.length > 1
    ? { status: 400, json: { error: { code: 100 } } }
    : { json: { events_received: 1 } });
  const r = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  assert.deepEqual(g.enviados.map((e) => e.corpo.data.length), [2, 1]);
  assert.equal(r.enviados, 1);
  const renovacoes = b.chamadas.filter((c) => ehRenovacao(c.sql));
  assert.deepEqual(renovacoes.map((c) => c.valores.slice(0, 3)), [
    [EMP, posseDa(b), ['1', '2']], [EMP, posseDa(b), ['2', '1']], [EMP, posseDa(b), ['2']],
  ]);
  assert.ok(renovacoes.every((c) => /posse_ate > clock_timestamp\(\)/.test(c.sql)));
  const conclusao = b.chamadas.findIndex((c) => c.sql.includes("estado='ENVIADO'"));
  assert.ok(conclusao >= 0 && conclusao < b.chamadas.indexOf(renovacoes[2]));
});

test('divisão para após desligar ou mudar a configuração e descarta só os eventos restantes sob a posse vigente', async () => {
  for (const ligado of [false, true]) {
    let versao = 1;
    const b = cenario({ doisComContato: true, configAtual: () => ({ ligado: versao === 1 || ligado, versao }) });
    const g = graphFalso((c) => {
      if (c.data.length > 1) return { status: 400, json: { error: { code: 100 } } };
      versao = 2;
      return { json: { events_received: 1 } };
    });
    const r = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
    assert.deepEqual(g.enviados.map((e) => e.corpo.data.length), [2, 1]);
    assert.equal(r.enviados, 1);
    assert.equal(r.descartados, 1);
    const descarte = b.chamadas.find((c) => c.sql.includes("estado='DESCARTADO'"))!;
    assert.match(descarte.sql, /empresa_id=\$1 AND posse_id=\$2 AND id=ANY[\s\S]*posse_ate > clock_timestamp/);
    assert.deepEqual(descarte.valores, [EMP, posseDa(b), ['2'], ligado ? 'CONFIGURACAO_ALTERADA' : 'DESLIGADO']);
  }
});

test('falha temporária volta para a fila com espera; esgotou as tentativas vira ERRO; erro só em código', async () => {
  const b = cenario();
  await processarCiclo({ transacao: b.transacao, graph: graphFalso(() => ({ status: 500, json: { error: { code: 2, message: 'eco ana@ex.com' } } })).deps, env });
  assert.deepEqual(falhas(b)[0].valores, ['1', posseDa(b), 'PENDENTE', 'HTTP_500:META_2', 1]);
  const c = cenario({ tentativas: MAX_TENTATIVAS - 1 });
  await processarCiclo({ transacao: c.transacao, graph: graphFalso(() => ({ status: 500, json: {} })).deps, env });
  assert.equal(falhas(c)[0].valores[2], 'ERRO');
  const d = cenario();
  await processarCiclo({ transacao: d.transacao, graph: graphFalso(() => ({ status: 400, json: { error: { code: 190 } } })).deps, env });
  assert.deepEqual(falhas(d)[0].valores.slice(2, 4), ['ERRO', 'HTTP_400:META_190']);
  const e = cenario();
  await processarCiclo({ transacao: e.transacao, graph: graphFalso(() => ({ status: 400, json: { error: { code: 2, is_transient: true } } })).deps, env });
  assert.deepEqual(falhas(e)[0].valores.slice(2, 4), ['PENDENTE', 'HTTP_400:META_2']);
});

test('troca de pixel após erro transitório descarta os eventos na nova reserva', async () => {
  let pixelAtual = PIXEL;
  const b = cenario({ doisComContato: true, pixelAtual: () => pixelAtual });
  const g = graphFalso(() => ({ status: 500, json: {} }));
  const primeira = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  assert.equal(primeira.falhas, 2);
  assert.ok(falhas(b).every((c) => c.valores[2] === 'PENDENTE'));
  assert.deepEqual(g.enviados[0].corpo.data.map((e) => e.event_id), [`purchase-${PED}`, `lead-${PED2}`]);
  const posseAnterior = posseDa(b);
  b.chamadas.length = 0;

  pixelAtual = '999999';
  const nova = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  assert.equal(g.enviados.length, 1);
  assert.equal(nova.descartados, 2);
  assert.notEqual(posseDa(b), posseAnterior);
  const descartes = b.chamadas.filter((c) => c.sql.includes("estado='DESCARTADO'"));
  assert.ok(descartes.every((c) => /WHERE id=\$1 AND posse_id=\$2/.test(c.sql)));
  assert.deepEqual(descartes.map((c) => c.valores), [['1', posseDa(b), 'PIXEL_ALTERADO'], ['2', posseDa(b), 'PIXEL_ALTERADO']]);
});

test('empresa desligada depois de enfileirar: descarta sob a posse, não envia', async () => {
  const b = cenario({ ligado: false });
  const g = graphFalso();
  const r = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  assert.equal(g.enviados.length, 0);
  assert.equal(r.descartados, 2);
  assert.ok(b.chamadas.filter((c) => c.sql.includes("estado='DESCARTADO'")).every((c) => c.valores[1] === posseDa(b)));
});

test('token que não abre (outra chave da mesma versão): falha com código, sem enviar', async () => {
  const outra = { META_CAPI_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('base64'), META_CAPI_CREDENTIAL_KEY_VERSION: '1' };
  const b = cenario({ cifrado: cifrarTokenMeta(TOKEN, EMP, outra) });
  const g = graphFalso();
  const r = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  assert.equal(g.enviados.length, 0);
  assert.equal(r.falhas, 2);
  assert.equal(falhas(b)[0].valores[3], 'TOKEN_INTEGRIDADE');
});

test('rotação: token de versão sem chave no ambiente espera sem gastar tentativa; com a chave anterior, envia', async () => {
  const antiga = { META_CAPI_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('base64'), META_CAPI_CREDENTIAL_KEY_VERSION: '7' };
  const cif = cifrarTokenMeta(TOKEN, EMP, antiga);
  const b = cenario({ cifrado: cif });
  const g = graphFalso();
  await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  assert.equal(g.enviados.length, 0);
  const adiados = b.chamadas.filter((c) => c.sql.includes('ESPERA') || c.valores.includes(ESPERA_CONFIGURACAO_MINUTOS));
  assert.equal(adiados.length, 2);
  assert.ok(adiados.every((c) => !c.sql.includes('tentativas+1') && c.valores[2] === 'CHAVE_INDISPONIVEL'));
  const c = cenario({ cifrado: cif });
  const g2 = graphFalso();
  const durante = { ...env, META_CAPI_CREDENTIAL_ENCRYPTION_KEY_ANTERIOR: antiga.META_CAPI_CREDENTIAL_ENCRYPTION_KEY, META_CAPI_CREDENTIAL_KEY_VERSION_ANTERIOR: '7' };
  await processarCiclo({ transacao: c.transacao, graph: g2.deps, env: durante });
  assert.equal(g2.enviados[0].auth, `Bearer ${TOKEN}`);
});

test('painel: declara o alcance da empresa e filtra sempre pela empresa', async () => {
  const b = bancoFalso((sql) => {
    if (sql.includes("estado='ENVIADO'")) return { rows: [{ evento: 'Purchase', enviado_em: '2026-12-02 12:00:00+00', simulado: true }] };
    if (sql.includes("estado='ERRO'")) return { rows: [{ evento: 'Lead', ultimo_erro: 'HTTP_400:META_190', tentativas: 1, quando: '2026-12-02 12:01:00+00' }] };
    if (sql.includes('GROUP BY estado')) return { rows: [{ estado: 'PENDENTE', n: '3' }, { estado: 'ENVIADO', n: '5' }] };
    if (sql.includes("estado='PENDENTE'")) return { rows: [{ n: '4' }] };
    return undefined;
  });
  const p = await painelMeta(b.tx, EMP);
  assert.deepEqual(p.ultimoEnviado, { evento: 'Purchase', enviadoEm: '2026-12-02 12:00:00+00', simulado: true });
  assert.equal(p.pendentes, 4);
  assert.equal(p.contagem.PENDENTE, 3);
  assert.deepEqual(p.comErro, [{ evento: 'Lead', erro: 'HTTP_400:META_190', tentativas: 1, quando: '2026-12-02 12:01:00+00' }]);
  assert.ok(ehEscopo(b.chamadas[0]) && b.chamadas[0].valores[0] === EMP);
  assert.ok(b.chamadas.slice(1).every((c) => c.valores[0] === EMP && /empresa_id=\$1/.test(c.sql)));
});
