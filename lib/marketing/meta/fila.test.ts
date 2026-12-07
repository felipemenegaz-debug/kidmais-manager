// Meta CAPI (147): fila — consentimento por pedido, deduplicação, varredura, posse da reserva, envio, confirmação pela
// contagem, nova tentativa do lote, rotação da chave e erro só em código.
// Banco FALSO (DbExecutor em memória por padrão de SQL); a Graph API é um fetch injetado. Nada toca Postgres nem a Meta.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { ReactElement } from 'react';
import { carregarModulo } from '../../acessos/teste-carregador.ts';
import type { DbExecutor } from '../../db/contracts.ts';
import { guardarClique, lerFbc } from './clique.ts';
import { cifrarTokenMeta } from './credencial.ts';
import { escopoDaEmpresaMeta } from './escopo.ts';
import { registrarLeadPublico } from './lead-publico.ts';
import {
  EMPRESAS_POR_CICLO, ESPERA_CONFIGURACAO_MINUTOS, EVENTOS_POR_RECONCILIACAO, EVENTOS_POR_VARREDURA, MAX_TENTATIVAS, SQL_VARRER_CONTRATO,
  SQL_VARRER_SINAL, concluir, empresasComFila, esperaMinutos, painelMeta, processarCiclo,
  registrarLeadDoPedido, urlOrigemCanonica, varrer,
} from './fila.ts';
import type { DependenciasGraph } from './graph.ts';
import { sha256Hex } from './normalizacao.ts';
import type { EventoCapi, HashesContato } from './payload.ts';

const EMP = '11111111-1111-4111-8111-111111111111';
const EMP_A = '22222222-2222-4222-8222-222222222222';
const AGORA = 1764633600000;
const PIXEL = '123456789012';
const PED = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const PED2 = '4f2504e0-4f89-41d3-9a0c-0305e82c3302';
const FBC = 'fb.1.1764633600000.clique-de-A';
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
type LeadGravado = { empresa_id: string; event_id: string; ativacao: number };

function temLead(leads: LeadGravado[], empresaId: string, fechamentoId: string, ativacao: number) {
  return leads.some((l) => l.empresa_id === empresaId && l.event_id === 'lead-' + fechamentoId && l.ativacao === ativacao);
}

test('URL de origem: sem consulta nem fragmento; só http(s)', () => {
  assert.equal(urlOrigemCanonica('https://iafest.com.br/b/kidmais/disponibilidade?email=a@b.c#x'), 'https://iafest.com.br/b/kidmais/disponibilidade');
  assert.equal(urlOrigemCanonica('javascript:alert(1)'), null);
  assert.equal(urlOrigemCanonica('não é url'), null);
  assert.equal(urlOrigemCanonica(null), null);
});

test('Lead: sem consentimento não grava nada nem consulta o banco', async () => {
  const b = bancoFalso(() => assert.fail('consulta sem aceite'));
  assert.equal(await registrarLeadDoPedido(b.tx, EMP, PED, undefined, {}, null, FBC), null);
  assert.equal(b.chamadas.length, 0);
});

test('Lead: a inserção exige pedido e aceite da ativação vigente da empresa', async () => {
  const b = bancoFalso((sql, v) => {
    if (!sql.includes('INSERT')) return;
    assert.match(sql, /JOIN meta_capi_configuracoes c ON c\.empresa_id=f\.empresa_id AND c\.ligado/);
    assert.match(sql, /WHERE f\.empresa_id=\$1 AND f\.id=\$2 AND c\.ativacao=\$5 AND f\.criado_em >= c\.ligado_em/);
    assert.match(sql, /ON CONFLICT \(empresa_id, event_id\) DO NOTHING/);
    assert.deepEqual(v.slice(0, 4), [EMP, PED, `lead-${PED}`, 'https://iafest.com.br/b/kidmais/fechamento']);
    return { rowCount: v[4] === 2 ? 1 : 0 };
  });
  const url = 'https://iafest.com.br/b/kidmais/fechamento?email=x#y';
  assert.equal(await registrarLeadDoPedido(b.tx, EMP, PED, 1, {}, url), null);
  assert.equal(await registrarLeadDoPedido(b.tx, EMP, PED, 2, {}, url), `lead-${PED}`);
  assert.ok(ehEscopo(b.chamadas[0]) && b.chamadas[0].valores[0] === EMP);
});

test('varredura lê páginas por chave antes da deduplicação e salva o último registro lido', () => {
  for (const [sql, select, ordenacao] of [
    [SQL_VARRER_SINAL, /FROM pre_reserva_recebimentos r\s+WHERE r\.empresa_id = \$1 AND r\.garantia_ate IS NOT NULL/,
      /ORDER BY r\.confirmado_em, r\.end_to_end_id/],
    [SQL_VARRER_CONTRATO, /FROM fechamentos f\s+CROSS JOIN LATERAL \(\s*SELECT assinado_em, id FROM contratos\s+WHERE fechamento_id = f\.id AND status = 'ASSINADO'\s+OFFSET 0\s*\) ct\s+WHERE f\.empresa_id = \$1/,
      /ORDER BY ct\.assinado_em, ct\.id/],
  ] as const) {
    const [leitura, restante] = sql.split('LIMIT faixa.limite');
    assert.match(leitura, /(?:r\.confirmado_em, r\.end_to_end_id|ct\.assinado_em, ct\.id)\) >= \(faixa\.inicio, faixa\.inicio_id/);
    assert.match(leitura, /p\.evento = '[^']+' AND p\.ativacao = c\.ativacao/);
    assert.match(leitura, /coalesce\(ultima_data, ligado_em\)/);
    assert.match(leitura, /coalesce\(p\.revisao_fim_data, p\.ultima_data\) AS revisao_fim_data/);
    assert.match(leitura, /coalesce\(p\.revisao_fim_id, p\.ultimo_id\) AS revisao_fim_id/);
    assert.match(leitura, /coalesce\(revisao_data, greatest\(ligado_em, revisao_fim_data - interval '24 hours'\)\)/);
    assert.match(leitura, /coalesce\(revisao_id, '[^']*'\), revisao_id IS NOT NULL, revisao_fim_data, revisao_fim_id, \$3::int/);
    assert.match(leitura, /\) <= \(faixa\.fim, faixa\.fim_id/);
    assert.match(leitura, select);
    assert.match(leitura, ordenacao);
    assert.doesNotMatch(leitura, /EXISTS|DISTINCT|GROUP BY|ROW_NUMBER/);
    assert.match(restante, /FROM candidatos WHERE NOT revisao ORDER BY data DESC, chave DESC LIMIT 1/);
    assert.match(restante, /FROM candidatos WHERE revisao ORDER BY data DESC, chave DESC LIMIT 1/);
    assert.match(restante, /revisao ON \(revisao\.data, revisao\.chave\) < \(p\.revisao_fim_data, p\.revisao_fim_id/);
    assert.match(restante, /INSERT INTO meta_capi_cursores[\s\S]*CASE WHEN revisao\.data IS NOT NULL THEN p\.revisao_fim_data END,[\s\S]*CASE WHEN revisao\.data IS NOT NULL THEN p\.revisao_fim_id END/);
    assert.match(restante, /ON CONFLICT \(empresa_id, evento\) DO UPDATE SET ativacao = EXCLUDED.ativacao[\s\S]*revisao_fim_data = EXCLUDED\.revisao_fim_data, revisao_fim_id = EXCLUDED\.revisao_fim_id/);
    assert.match(restante, /NOT EXISTS \(\s*SELECT 1 FROM meta_capi_eventos e\s*WHERE e\.empresa_id = p\.empresa_id AND e\.event_id = '[^']+' \|\| c\.\w+::text\s*OFFSET 0/);
    assert.match(restante, /INSERT INTO meta_capi_eventos[\s\S]*FROM candidatos c CROSS JOIN progresso p\s+WHERE EXISTS \(\s*SELECT 1 FROM meta_capi_eventos lead\s+WHERE lead\.empresa_id = p\.empresa_id AND lead\.event_id = 'lead-' \|\| c\.fechamento_id::text\s+AND lead\.evento = 'Lead' AND lead\.ativacao = p\.ativacao\s+OFFSET 0\s*\)/);
    assert.match(restante, /ON CONFLICT \(empresa_id, event_id\) DO NOTHING/);
  }
  assert.match(SQL_VARRER_SINAL, /anterior\.confirmado_em >= p\.ligado_em[\s\S]*< \(c\.data, c\.chave\)/);
  assert.match(SQL_VARRER_CONTRATO, /NOT EXISTS \(SELECT 1 FROM contrato_importacoes/);
  assert.match(SQL_VARRER_CONTRATO, /valorFinalContrato[\s\S]*status = 'ASSINADA' ORDER BY v\.numero_versao LIMIT 1/);
});

test('varredura enfileira sinal e contrato somente com o Lead da empresa e ativação do pedido', async () => {
  for (const [leads, inseridos] of [
    [[], 0],
    [[{ empresa_id: EMP_A, event_id: `lead-${PED}`, ativacao: 2 }], 0],
    [[{ empresa_id: EMP, event_id: `lead-${PED}`, ativacao: 1 }], 0],
    [[{ empresa_id: EMP, event_id: `lead-${PED2}`, ativacao: 2 }], 0],
    [[{ empresa_id: EMP, event_id: `lead-${PED}`, ativacao: 2 }], 1],
  ] satisfies [LeadGravado[], number][]) {
    const b = bancoFalso((sql, v) => {
      if (sql.includes('ORDER BY varrido_em, empresa_id')) return { rows: [{ empresa_id: EMP }] };
      if (sql === SQL_VARRER_SINAL || sql === SQL_VARRER_CONTRATO) {
        return { rowCount: Number(temLead(leads, String(v[0]), PED, 2)) };
      }
    });
    assert.deepEqual(await varrer(b.tx), { sinais: inseridos, contratos: inseridos });
  }
});

test('reconciliação alcança tardio atrás da página revista mesmo com avanço principal em todo ciclo', async () => {
  const tamanhoJanela = EVENTOS_POR_RECONCILIACAO * 3;
  const fontes = [SQL_VARRER_SINAL, SQL_VARRER_CONTRATO].map((sql) => {
    const chaves = Array.from({ length: tamanhoJanela }, (_, i) => i * 2);
    return { sql, chaves, fila: new Set(chaves), avanco: -1, revisao: -1, fimRevisao: null as number | null, lidas: 0 };
  });
  const b = bancoFalso((sql, valores) => {
    if (sql.includes('set_config')) return;
    if (sql.includes('ORDER BY varrido_em, empresa_id')) {
      assert.match(sql, /LIMIT \$1 FOR NO KEY UPDATE SKIP LOCKED/);
      assert.deepEqual(valores, [EMPRESAS_POR_CICLO]);
      return { rows: [{ empresa_id: EMP }] };
    }
    if (sql.includes('SET varrido_em')) {
      assert.deepEqual(valores, [EMP]);
      return;
    }
    const fonte = fontes.find((f) => f.sql === sql)!;
    assert.ok(fonte);
    assert.deepEqual(valores, [EMP, EVENTOS_POR_VARREDURA, EVENTOS_POR_RECONCILIACAO]);
    // Todos na mesma data: o id desempata o avanço e a revisão.
    const nova = fonte.chaves.filter((id) => id > fonte.avanco).slice(0, Number(valores[1]));
    const fim = fonte.fimRevisao ?? fonte.avanco;
    const revisada = fonte.chaves.filter((id) => id > fonte.revisao && id <= fim).slice(0, Number(valores[2]));
    fonte.avanco = nova.at(-1) ?? fonte.avanco;
    const ultimaRevisada = revisada.at(-1);
    fonte.fimRevisao = ultimaRevisada !== undefined && ultimaRevisada < fim ? fim : null;
    fonte.revisao = fonte.fimRevisao === null ? -1 : ultimaRevisada!;
    fonte.lidas = nova.length + revisada.length;
    const antes = fonte.fila.size;
    for (const id of [...nova, ...revisada]) fonte.fila.add(id);
    return { rowCount: fonte.fila.size - antes };
  });
  const paginasPrincipais = Math.ceil(tamanhoJanela / EVENTOS_POR_VARREDURA);
  for (let i = 0; i < paginasPrincipais; i++) {
    assert.deepEqual(await varrer(b.tx), { sinais: 0, contratos: 0 });
    assert.ok(fontes.every((f) => f.lidas <= EVENTOS_POR_VARREDURA + EVENTOS_POR_RECONCILIACAO));
  }
  const fimHistorico = (tamanhoJanela - 1) * 2;
  assert.ok(fontes.every((f) => f.avanco === fimHistorico));
  // Isola a passagem que começa no fim do histórico, com exatamente três páginas cheias.
  for (let i = 0; i < tamanhoJanela && fontes.some((f) => f.fimRevisao !== null); i++) await varrer(b.tx);
  await varrer(b.tx);
  for (const f of fontes) {
    assert.equal(f.fimRevisao, fimHistorico);
    assert.ok(f.revisao > 3);
    f.chaves.splice(2, 0, 3);
  }
  const paginasRevisao = Math.ceil(tamanhoJanela / EVENTOS_POR_RECONCILIACAO);
  for (let i = 1; i <= paginasRevisao; i++) {
    for (const f of fontes) f.chaves.push(fimHistorico + i * 2);
    const novos = i === paginasRevisao ? 2 : 1;
    assert.deepEqual(await varrer(b.tx), { sinais: novos, contratos: novos });
    assert.ok(fontes.every((f) => f.avanco === fimHistorico + i * 2 && f.lidas <= 1 + EVENTOS_POR_RECONCILIACAO));
    if (i === paginasRevisao - 1) assert.ok(fontes.every((f) => f.fimRevisao === null));
  }
  assert.ok(fontes.every((f) => f.fila.has(3)));
});

test('Purchase: o cursor visível à empresa A só avança por contratos da própria empresa', async () => {
  const empresaB = '22222222-2222-4222-8222-222222222222';
  const contratoA = { empresa: EMP, id: PED, data: '2026-12-02T12:00:00Z' };
  const contratoB = { empresa: empresaB, id: PED2, data: '2026-12-02T13:00:00Z' };
  const assinados = [contratoB];
  const cursores = new Map<string, { ultima_data: string; ultimo_id: string }>();
  let escopo: unknown;
  const b = bancoFalso((sql, valores) => {
    if (sql.includes('set_config')) {
      escopo = valores[0];
      return;
    }
    if (sql.includes('ORDER BY varrido_em, empresa_id')) return { rows: [EMP, empresaB].map((empresa_id) => ({ empresa_id })) };
    if (sql === SQL_VARRER_CONTRATO) {
      const [empresa, limite] = valores as [string, number];
      assert.match(sql.split('LIMIT faixa.limite')[0], /\) ct\s+WHERE f\.empresa_id = \$1/);
      assert.match(sql, /SELECT p\.empresa_id, 'Purchase', p\.ativacao, coalesce\(nova\.data, p\.ultima_data\),\s+coalesce\(nova\.chave::text, p\.ultimo_id\)/);
      const cursor = cursores.get(empresa);
      const ultimo = assinados.filter((c) => c.empresa === empresa && (!cursor || c.data > cursor.ultima_data))
        .slice(0, limite).at(-1);
      if (ultimo) cursores.set(empresa, { ultima_data: ultimo.data, ultimo_id: ultimo.id });
      return { rowCount: 0 }; // Os contratos da origem ainda não têm Lead.
    }
    if (sql.includes('SELECT ultima_data, ultimo_id FROM meta_capi_cursores')) {
      const cursor = cursores.get(String(escopo));
      return { rows: cursor ? [cursor] : [] };
    }
    return { rowCount: 0 };
  });
  const lerCursorDeA = async () => {
    await escopoDaEmpresaMeta(b.tx, EMP);
    return (await b.tx.query("SELECT ultima_data, ultimo_id FROM meta_capi_cursores WHERE evento = 'Purchase'")).rows;
  };
  assert.equal((await varrer(b.tx)).contratos, 0);
  assert.deepEqual(await lerCursorDeA(), []);

  assinados.unshift(contratoA);
  assert.equal((await varrer(b.tx)).contratos, 0);
  assert.deepEqual(await lerCursorDeA(), [{ ultima_data: contratoA.data, ultimo_id: contratoA.id }]);
});

test('espera cresce e para em 6 horas', () => {
  assert.deepEqual([1, 2, 3, 4, 10, 20].map(esperaMinutos), [1, 2, 4, 8, 360, 360]);
});

type Opcoes = { ligado?: boolean; tentativas?: number; cifrado?: ReturnType<typeof cifrarTokenMeta>; doisComContato?: boolean;
  perderPosseNaRenovacao?: number; ativacaoAtual?: () => number;
  configAtual?: () => { ligado: boolean; ativacao: number; versao: number; codigo_teste: string | null };
  leadDoFormulario?: boolean; emailAtual?: () => string; conversoesDoFormulario?: boolean; fbcInicial?: string;
  ativacaoConversoes?: number; outroLead?: LeadGravado };
const ehRenovacao = (sql: string) => sql.includes('WITH reservados AS');
function cenario(opcoes: Opcoes = {}) {
  let renovacoes = 0;
  let hashesLeadGravados: HashesContato = opcoes.doisComContato ? { em: [sha256Hex('ana@ex.com')] } : {};
  const leads: LeadGravado[] = opcoes.leadDoFormulario ? [] : [PED, PED2].map((pedido) => ({
    empresa_id: EMP, event_id: 'lead-' + pedido, ativacao: 1,
  }));
  if (opcoes.outroLead) leads.push(opcoes.outroLead);
  let fbcGravado = opcoes.fbcInicial ?? null;
  const cif = opcoes.cifrado ?? cifrarTokenMeta(TOKEN, EMP, env);
  const reservados = [
    { id: '1', empresa_id: EMP, event_id: `purchase-${PED}`, evento: 'Purchase', fechamento_id: PED, valor_centavos: '850000', ocorrido_em: new Date('2026-12-02T12:00:00Z'), tentativas: opcoes.tentativas ?? 0, url_origem: null },
    { id: '2', empresa_id: EMP, event_id: `lead-${PED2}`, evento: 'Lead', fechamento_id: PED2, valor_centavos: null, ocorrido_em: new Date('2026-12-02T12:00:00Z'), tentativas: 0, url_origem: 'https://iafest.com.br/b/kidmais/disponibilidade' },
  ];
  return bancoFalso((sql, v) => {
    if (sql.includes('to_regclass')) return { rows: [{ ok: true }] };
    if (sql.includes('FROM public.empresas')) return { rows: [{ codigo: 'buffet-b' }] };
    if (sql.includes("SELECT f.empresa_id, $3, 'Lead'")) {
      assert.match(sql, /ativacao, hashes_lead, fbc\)\s+SELECT [^\n]+c\.ativacao, \$6, \$7/);
      assert.deepEqual(v.slice(0, 5), [EMP, PED2, 'lead-' + PED2, 'https://iafest.com.br/b/buffet-b/fechamento', 1]);
      hashesLeadGravados = structuredClone(v[5] as HashesContato);
      fbcGravado = v[6] as string | null;
      leads.push({ empresa_id: EMP, event_id: 'lead-' + PED2, ativacao: 1 });
      return { rowCount: 1 };
    }
    if (sql.includes('ORDER BY varrido_em, empresa_id')) return { rows: [] };
    if (sql.includes('INSERT INTO meta_capi_eventos')) return { rowCount: 0 };
    if (sql.includes('CROSS JOIN LATERAL')) return { rows: [{ empresa_id: EMP }] };
    if (ehRenovacao(sql)) return { rowCount: ++renovacoes === opcoes.perderPosseNaRenovacao ? 0 : (v[2] as string[]).length };
    if (sql.includes('UPDATE meta_capi_eventos e SET posse_ate')) {
      assert.match(sql, /RETURNING[\s\S]*e\.ativacao/);
      assert.match(sql, /RETURNING[\s\S]*e\.hashes_lead/);
      assert.match(sql, /\(e\.evento = 'Lead' OR EXISTS \(\s*SELECT 1 FROM meta_capi_eventos lead\s+WHERE lead\.empresa_id = e\.empresa_id AND lead\.event_id = 'lead-' \|\| e\.fechamento_id::text\s+AND lead\.evento = 'Lead' AND lead\.ativacao = e\.ativacao\s+OFFSET 0\s*\)\) AS tem_consentimento/);
      assert.match(sql, /CASE WHEN e\.evento = 'Lead' THEN e\.fbc ELSE \(\s*SELECT l\.fbc FROM meta_capi_eventos l\s*WHERE l\.empresa_id = e\.empresa_id AND l\.fechamento_id = e\.fechamento_id\s*AND l\.ativacao = e\.ativacao\s*AND l\.event_id = 'lead-' \|\| e\.fechamento_id::text AND l\.evento = 'Lead'/);
      const leadGravado = temLead(leads, EMP, PED2, 1);
      const lote = opcoes.leadDoFormulario ? (leadGravado ? [reservados[1]] : []) : reservados;
      const conversoes = opcoes.conversoesDoFormulario ? [PED, PED2].flatMap((pedido) => [
        { ...reservados[0], id: `s-${pedido}`, event_id: `sinal-${pedido}`, evento: 'SinalConfirmado', fechamento_id: pedido },
        { ...reservados[0], id: `p-${pedido}`, event_id: `purchase-${pedido}`, fechamento_id: pedido },
      ]) : [];
      return { rows: [...lote, ...conversoes].map((r) => {
        const ativacao = r.evento === 'Lead' ? 1 : (opcoes.ativacaoConversoes ?? 1);
        return {
          ...r, ativacao, hashes_lead: r.evento === 'Lead' ? hashesLeadGravados : null,
          tem_consentimento: r.evento === 'Lead' || temLead(leads, r.empresa_id, r.fechamento_id, ativacao),
          fbc: leadGravado && r.fechamento_id === PED2 && ativacao === 1 ? fbcGravado : null,
        };
      }) };
    }
    if (sql.includes('FOR SHARE')) {
      return { rows: [opcoes.configAtual?.() ?? { ligado: true, ativacao: 1, versao: 1, codigo_teste: 'TEST77' }] };
    }
    if (sql.includes("estado='DESCARTADO'") && sql.includes('ANY')) return { rowCount: (v[2] as string[]).length };
    if (sql.includes('FROM meta_capi_configuracoes WHERE empresa_id')) {
      return { rows: [{ pixel_id: PIXEL, ativacao: opcoes.ativacaoAtual?.() ?? 1, token_cifrado: cif.cifrado, token_iv: cif.iv, token_tag: cif.tag, token_chave_versao: cif.versao,
        codigo_teste: 'TEST77', ligado: opcoes.ligado ?? true, versao: 1 }] };
    }
    if (sql.includes('LEFT JOIN clientes')) {
      if (v[1] === PED) return { rows: [{ cliente_id: 'c1', email: 'Ana@Ex.com', telefone: '6133445566', whatsapp: '61998765432' }] };
      return { rows: [{ cliente_id: 'c2', email: opcoes.emailAtual?.(), telefone: '6133330000', whatsapp: null }] };
    }
    return undefined;
  });
}

type Corpo = { data: EventoCapi[]; test_event_code?: string };
function graphFalso(responder: (corpo: Corpo) => { status?: number; json?: unknown; bruto?: string; location?: string } = (c) => ({ json: { events_received: c.data.length } })) {
  const enviados: Array<{ url: string; corpo: Corpo; auth: string; redirect: RequestRedirect | undefined }> = [];
  const deps: DependenciasGraph = { modo: 'REAL', base: 'http://graph.falso', versao: 'v23.0', fetch: (async (url: string, init: RequestInit) => {
    const corpo = JSON.parse(String(init.body)) as Corpo;
    enviados.push({ url, corpo, auth: String((init.headers as Record<string, string>).authorization), redirect: init.redirect });
    const r = responder(corpo);
    return new Response(r.bruto ?? JSON.stringify(r.json), {
      status: r.status ?? 200, headers: { 'content-type': 'application/json', ...(r.location && { location: r.location }) },
    });
  }) as unknown as typeof fetch };
  return { deps, enviados };
}
const ehReserva = (sql: string) => sql.includes('UPDATE meta_capi_eventos e SET posse_ate') && !ehRenovacao(sql);
const posseDa = (b: ReturnType<typeof bancoFalso>) => b.chamadas.find((c) => ehReserva(c.sql))!.valores[1];
const falhas = (b: ReturnType<typeof bancoFalso>) => b.chamadas.filter((c) => c.sql.includes('ultimo_erro=$4'));

test('ciclo: alcance global, envia o lote da empresa com hash, descarta evento sem identificador, marca ENVIADO sob a posse', async () => {
  const b = cenario({ fbcInicial: FBC });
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
  assert.deepEqual(b.chamadas.find((c) => c.sql.includes('SET erro_credencial'))?.valores, [EMP, 1, null]);
});

test('Lead da fila leva a URL pública guardada como event_source_url', async () => {
  const b = cenario({ doisComContato: true });
  const g = graphFalso();
  await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  const lead = g.enviados[0].corpo.data.find((e) => e.event_id === `lead-${PED2}`)!;
  assert.equal(lead.event_source_url, 'https://iafest.com.br/b/kidmais/disponibilidade');
});

for (const [nome, empresaClique, fbcEsperado, legado] of [
  ['entrada direta em fechamento e retorno pelo orçamento do mesmo buffet', EMP, FBC],
  ['entrada direta no orçamento legado e retorno ao fechamento com consentimento', EMP, FBC, true],
  ['clique em outro buffet na mesma origem', EMP_A, null],
  ['fbc inválido na API', null, null],
] as const)
test(`Lead mantém o contato do pedido nas tentativas: ${nome}`, async () => {
  const dados = new Map<string, string>();
  const storage = {
    getItem: (chave: string) => dados.get(chave) ?? null,
    setItem: (chave: string, valor: string) => { dados.set(chave, valor); },
    removeItem: (chave: string) => { dados.delete(chave); },
  };
  const inicial = new URL(legado ? 'https://iafest.com.br/b/buffet-b/orcamento?fbclid=clique-de-A'
    : `https://iafest.com.br/b/${empresaClique === EMP ? 'buffet-b' : 'buffet-a'}/fechamento?fbclid=clique-de-A`);
  const retorno = new URL(`https://iafest.com.br/b/buffet-b/${legado ? 'fechamento' : 'orcamento'}?origem=DISPONIBILIDADE`);
  let empresaInicial: string | undefined = empresaClique ?? undefined;
  let empresaRetorno: string | undefined = EMP;
  let ativacao = 1;
  if (legado) {
    const dubles = {
      'lib/db/postgres': { withTransaction: () => assert.fail('banco fora do teste') },
      'lib/marketing/meta/lead-publico': { ativacaoMetaPublica: async (_tx: unknown, empresaId: string) => {
        assert.equal(empresaId, EMP);
        return 1;
      } },
      'components/fechamento/FechamentoWizard': 'FechamentoWizard',
      'components/fechamento/MarcaPublica': {},
      'app/b/[empresa]/empresa-publica': {
        codigoDaEmpresaLegada: async (params: Promise<{ empresa: string }>) => (await params).empresa,
        redirecionarAtalhoDoPainel: async () => undefined,
      },
    };
    type PropsWizard = { base: string; empresaIdMeta?: string; ativacaoMeta?: number };
    const abrirPagina = (url: URL) => {
      const [, , empresa, pagina] = url.pathname.split('/');
      const abrir = carregarModulo(`app/b/[empresa]/${pagina}/page.tsx`, dubles).default as (props: {
        params: Promise<{ empresa: string }>; searchParams: Promise<Record<string, string>>;
      }) => Promise<ReactElement<PropsWizard>>;
      return abrir({ params: Promise.resolve({ empresa }), searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) });
    };
    const empresaConfigurada = process.env.AGENDA_PUBLICA_EMPRESA_ID;
    process.env.AGENDA_PUBLICA_EMPRESA_ID = ` ${EMP} `;
    try {
      const orcamento = await abrirPagina(inicial);
      const fechamento = await abrirPagina(retorno);
      for (const pagina of [orcamento, fechamento]) {
        assert.equal(pagina.type, 'FechamentoWizard');
        assert.equal(pagina.props.base, 'buffet-b');
        assert.equal(pagina.props.ativacaoMeta, 1);
      }
      empresaInicial = orcamento.props.empresaIdMeta;
      empresaRetorno = fechamento.props.empresaIdMeta;
      ativacao = fechamento.props.ativacaoMeta!;
    } finally {
      if (empresaConfigurada === undefined) delete process.env.AGENDA_PUBLICA_EMPRESA_ID;
      else process.env.AGENDA_PUBLICA_EMPRESA_ID = empresaConfigurada;
    }
  }
  if (empresaInicial) guardarClique(storage, empresaInicial, inicial.searchParams, AGORA);
  if (empresaRetorno) guardarClique(storage, empresaRetorno, retorno.searchParams, AGORA + 1);
  const entradaFbc = empresaClique
    ? (empresaRetorno && lerFbc(storage, empresaRetorno, AGORA + 1))
    : 'fb.1.1764633600000.invalido!';
  let emailAtual = 'cadastro@buffet.test';
  const clienteId = 'ad969525-9422-4de0-b18e-d488adf062bd';
  const banco = cenario({ leadDoFormulario: true, emailAtual: () => emailAtual });
  const tarefas: Array<() => Promise<unknown>> = [];
  const rota = carregarModulo('app/api/fechamentos/route.ts', {
    'next/server': { NextResponse: Response, after: (fn: () => Promise<unknown>) => tarefas.push(fn) },
    'lib/db/postgres': { db: () => banco.tx, withTransaction: banco.transacao },
    'lib/http/limite-publico': { limitarPublico: () => null },
    'lib/http/api-response': { apiErrorResponse: (erro: unknown) => { throw erro; } },
    'lib/comercial/cotacao-publica': {
      codigoEmpresaDoPedido: () => 'buffet-b', escopoCotacaoPublica: () => ({ empresaId: EMP, porCodigo: true }),
    },
    'lib/disponibilidade/escopo': { escopoDaEmpresa: () => ({ estabelecimentoId: 'unidade-1' }) },
    'lib/disponibilidade/services': { isAvailabilityServiceError: () => false,
      revalidarHorarioSelecionado: () => ({ candidato: { inicio: '12:00', fim: '16:00' }, periodo: { configuracaoId: 'turno-1' } }) },
    'lib/agenda/combinados-publicos': { combinadosPublicos: () => false },
    'lib/comercial/repositories': { buscarPacoteVigenteDaEmpresaPorCodigo: () => ({ id: 'pacote-1' }) },
    'lib/fechamentos/services': { criarFechamentoPublicoComIdentidade: () => ({
      fechamento: { id: PED2, clienteId, status: 'PENDENTE' },
      resumoComercial: { pacote: { pacote: { codigo: 'POCKET' }, tabelaPreco: {} }, adicionais: { itens: [] } },
    }) },
    'lib/site/configuracao': { configuracaoSite: () => ({ origem: 'https://iafest.com.br' }) },
    'lib/marketing/meta/lead-publico': { registrarLeadPublico },
  }) as { POST: (r: Request & { nextUrl: URL }) => Promise<Response> };

  const enviarPedido = (consentimentoMeta?: number) => {
    const nextUrl = new URL(legado ? 'https://iafest.com.br/api/fechamentos'
      : 'https://iafest.com.br/api/fechamentos?empresa=buffet-b&fbclid=clique-de-A');
    const req = new Request(nextUrl, { method: 'POST',
      headers: { cookie: 'iafest_consentimento=aceito; _fbp=fb.1.1764633600000.987; _fbc=fb.1.1764633600000.clique-de-A; iafest_fbclid=clique-de-A' },
      body: JSON.stringify({ consentimentoMeta, fbc: !legado || consentimentoMeta === ativacao ? entradaFbc : undefined,
        identidadeTipo: 'NOVO_CLIENTE', dataFesta: '2026-11-14', horarioBase: 'almoco',
        ajusteHorario: '0', horarioInicio: '12:00', horarioFim: '16:00', statusDisponibilidade: 'disponivel', convidadosPagantes: 40,
        buffetDefinicao: 'depois', adicionaisSelecionados: [], pacote: 'pocket', formaPagamento: 'pix_avista', nomeCliente: 'Cliente Sintético',
        cpf: '00000000191', email: 'Cliente@Buffet.test', telefone: '+1 (202) 555-0147', whatsapp: '(61) 99876-5432',
        cep: '70000000', logradouro: 'Rua Sintética', numero: '1', bairro: 'Centro',
        cidade: 'Brasília', uf: 'DF', nomeAniversariante: 'Aniversariante', idadeAniversariante: 6 }),
    });
    return rota.POST(Object.assign(req, { nextUrl }));
  };
  let tentativas = 0;
  const graph = graphFalso(() => ++tentativas === 1 ? { status: 500, json: {} } : { json: { events_received: 1 } });
  assert.equal((await enviarPedido()).status, 201);
  assert.equal(tarefas.length, 0);
  assert.equal(banco.chamadas.length, 0);
  await processarCiclo({ transacao: banco.transacao, graph: graph.deps, env });
  assert.equal(graph.enviados.length, 0);

  const resposta = await enviarPedido(ativacao);
  assert.equal(resposta.status, 201);
  assert.equal((await resposta.json()).metaEventId, undefined);
  assert.equal(tarefas.length, 1);
  assert.ok(!banco.chamadas.some((c) => c.sql.includes("SELECT f.empresa_id, $3, 'Lead'")));
  assert.equal(await tarefas[0](), 'lead-' + PED2);
  const hashesEsperados = {
    em: [sha256Hex('cliente@buffet.test')],
    ph: [sha256Hex('5561998765432'), sha256Hex('12025550147')],
    external_id: [sha256Hex(clienteId)],
  };
  assert.deepEqual(banco.chamadas.find((c) => c.sql.includes("SELECT f.empresa_id, $3, 'Lead'"))?.valores.slice(5), [hashesEsperados, fbcEsperado]);

  emailAtual = 'alterado@buffet.test';
  assert.equal((await processarCiclo({ transacao: banco.transacao, graph: graph.deps, env })).falhas, 1);
  emailAtual = 'alterado-novamente@buffet.test';
  assert.equal((await processarCiclo({ transacao: banco.transacao, graph: graph.deps, env })).enviados, 1);
  assert.equal(graph.enviados.length, 2);
  const corpo = graph.enviados[0].corpo;
  assert.deepEqual(corpo.data.map((e) => e.event_id), ['lead-' + PED2]);
  assert.deepEqual(corpo.data[0].user_data, fbcEsperado ? { ...hashesEsperados, fbc: fbcEsperado } : hashesEsperados);
  assert.deepEqual(graph.enviados[1].corpo, corpo);
  assert.ok(!banco.chamadas.some((c) => c.sql.includes('LEFT JOIN clientes')));
  assert.doesNotMatch(JSON.stringify(corpo), /fbp|fbclid|client_ip_address|client_user_agent/);
});

test('Sinal e Purchase com consentimento enviam o fbc do Lead do pedido', async () => {
  const banco = cenario({ leadDoFormulario: true, conversoesDoFormulario: true });
  const g = graphFalso();
  await registrarLeadDoPedido(banco.tx, EMP, PED2, 1, { em: [sha256Hex('cliente@ex.com')] },
    'https://iafest.com.br/b/buffet-b/fechamento', FBC);
  const resumo = await processarCiclo({ transacao: banco.transacao, graph: g.deps, env });
  const eventos = g.enviados[0].corpo.data;
  assert.deepEqual(eventos.map((e) => e.event_id),
    [`lead-${PED2}`, `sinal-${PED2}`, `purchase-${PED2}`]);
  assert.ok(eventos.every((e) => e.user_data.fbc === FBC));
  assert.equal(resumo.enviados, 3);
  assert.equal(resumo.descartados, 2);
});

test('Sinal e Purchase antigos na fila são descartados sem Lead da empresa e ativação vigentes', async () => {
  for (const outroLead of [
    undefined,
    { empresa_id: EMP_A, event_id: `lead-${PED2}`, ativacao: 2 },
    { empresa_id: EMP, event_id: `lead-${PED2}`, ativacao: 1 },
  ]) {
    const banco = cenario({
      leadDoFormulario: true, conversoesDoFormulario: true, ativacaoConversoes: 2, ativacaoAtual: () => 2, outroLead,
    });
    const g = graphFalso();
    const resumo = await processarCiclo({ transacao: banco.transacao, graph: g.deps, env });
    assert.equal(g.enviados.length, 0);
    assert.equal(resumo.enviados, 0);
    assert.equal(resumo.descartados, 4 + Number(outroLead?.empresa_id === EMP));
    assert.ok(!banco.chamadas.some((c) => c.sql.includes('LEFT JOIN clientes')));
    const descartes = banco.chamadas.filter((c) => c.sql.includes("estado='DESCARTADO'") && c.valores[2] === 'SEM_CONSENTIMENTO');
    assert.deepEqual(descartes.map((c) => c.valores), [PED, PED2].flatMap((pedido) => [
      [`s-${pedido}`, posseDa(banco), 'SEM_CONSENTIMENTO'], [`p-${pedido}`, posseDa(banco), 'SEM_CONSENTIMENTO'],
    ]));
  }
});

test('posse: conclusão de uma reserva vencida (posse_id trocado) não altera a linha', async () => {
  const b = bancoFalso((sql, v) => sql.includes('posse_id=$2') ? { rowCount: v[1] === 'atual' ? 1 : 0 } : undefined);
  assert.equal(await concluir(b.tx, '1', 'antiga', { ok: true, simulado: false }), false);
  assert.equal(await concluir(b.tx, '1', 'atual', { ok: true, simulado: false }), true);
  assert.equal(await concluir(b.tx, '1', 'antiga', { descartar: 'DESLIGADO' }), false);
  assert.equal(await concluir(b.tx, '1', 'antiga', { ok: false, erro: 'HTTP_500', tentativas: 0 }), false);
  assert.ok(b.chamadas.every((c) => /WHERE id=\$1 AND posse_id=\$2/.test(c.sql)));
});

test('reserva por empresa, perto do envio: uma reserva por empresa listada, com posse própria', async () => {
  const b = cenario();
  await processarCiclo({ transacao: b.transacao, graph: graphFalso().deps, env });
  const reservas = b.chamadas.filter((c) => ehReserva(c.sql));
  assert.equal(reservas.length, 1);
  assert.equal(reservas[0].valores[0], EMP);
  assert.match(reservas[0].sql, /WHERE empresa_id = \$1/);
  assert.match(reservas[0].sql, /ORDER BY proxima_tentativa_em, id LIMIT \$4 FOR UPDATE SKIP LOCKED/);
});

test('seleção de empresas aplica o limite depois de priorizar o evento elegível mais antigo', async () => {
  const eventos = Array.from({ length: 21 }, (_, i) => ({ empresa_id: String(i).padStart(2, '0'), proxima: 10 }));
  eventos[20].proxima = 1;
  const b = bancoFalso((sql, v) => {
    if (sql.includes('set_config')) return;
    assert.match(sql, /CROSS JOIN LATERAL \([\s\S]*WHERE empresa_id = c\.id AND estado = 'PENDENTE' AND proxima_tentativa_em <= statement_timestamp\(\)[\s\S]*posse_ate[\s\S]*ORDER BY proxima_tentativa_em, id LIMIT 1\s*\) e\s*ORDER BY e\.proxima_tentativa_em, c\.id LIMIT \$1/);
    assert.doesNotMatch(sql, /\bGROUP BY\b/);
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
  assert.ok(!b.chamadas.some((c) => c.sql.includes('SET erro_credencial')));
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

test('erro de conteúdo, permissão, corpo ilegível e limitação tentam o lote inteiro uma vez', async () => {
  for (const [resposta, erro, credencial] of [
    [{ status: 400, json: { error: { code: 100 } } }, 'HTTP_400:META_100', false],
    [{ status: 400, json: { error: { code: 10 } } }, 'HTTP_400:META_10', true],
    [{ status: 400, json: { error: { code: 190 } } }, 'HTTP_400:META_190', true],
    [{ status: 400, bruto: '{"error":' }, 'HTTP_400', false],
    [{ status: 400, json: { error: { code: 4 } } }, 'HTTP_400:META_4', false],
    [{ status: 403, json: { error: { code: 4 } } }, 'HTTP_403:META_4', false],
    [{ status: 429, json: {} }, 'HTTP_429', false],
    [{ status: 307, location: 'http://outro.falso/events', json: { error: { code: 190 } } }, 'HTTP_307', false],
  ] as const) {
    const b = cenario({ doisComContato: true, tentativas: 2 });
    const g = graphFalso(() => resposta);
    const r = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
    assert.deepEqual(g.enviados.map((e) => e.corpo.data.length), [2]);
    assert.equal(g.enviados[0].redirect, 'manual');
    assert.equal(r.enviados, 0);
    assert.equal(r.falhas, 2);
    assert.deepEqual(falhas(b).map((c) => c.valores), [
      ['1', posseDa(b), 'PENDENTE', erro, 4], ['2', posseDa(b), 'PENDENTE', erro, 1],
    ]);
    assert.ok(falhas(b).every((c) => /tentativas=tentativas\+1[\s\S]*WHERE id=\$1 AND posse_id=\$2/.test(c.sql)));
    const configs = b.chamadas.filter((c) => c.sql.includes('SET erro_credencial'));
    assert.equal(configs.length, Number(credencial));
    if (credencial) {
      assert.deepEqual(configs[0].valores, [EMP, 1, erro]);
      assert.match(configs[0].sql, /SET erro_credencial = \$3\s+WHERE empresa_id = \$1 AND ativacao = \$2 AND ligado/);
    }
  }
});

test('sem renovar a posse de todos os eventos, o lote inteiro fica sem envio', async () => {
  const b = cenario({ doisComContato: true, perderPosseNaRenovacao: 1 });
  const g = graphFalso();
  const r = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  assert.equal(g.enviados.length, 0);
  assert.equal(r.enviados, 0);
  const [renovacao] = b.chamadas.filter((c) => ehRenovacao(c.sql));
  assert.deepEqual(renovacao.valores.slice(0, 3), [EMP, posseDa(b), ['1', '2']]);
  assert.match(renovacao.sql, /posse_ate > clock_timestamp\(\)[\s\S]*cardinality/);
});

test('salvar após a reserva preserva o lote na mesma ativação e usa o código de teste vigente', async () => {
  for (const codigo_teste of ['TEST77', null]) {
    const b = cenario({ doisComContato: true, configAtual: () => ({
      ligado: true, ativacao: 1, versao: 2, codigo_teste,
    }) });
    const g = graphFalso();
    const r = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
    assert.equal(r.enviados, 2);
    assert.equal(r.descartados, 0);
    assert.equal(g.enviados[0].corpo.test_event_code, codigo_teste ?? undefined);
    assert.ok(b.chamadas.findIndex((c) => ehReserva(c.sql)) < b.chamadas.findIndex((c) => c.sql.includes('FOR SHARE')));
  }
});

test('desligar ou mudar de ativação após a reserva descarta o lote inteiro sob a posse', async () => {
  for (const ligado of [false, true]) {
    const b = cenario({ doisComContato: true, configAtual: () => ({
      ligado, ativacao: ligado ? 2 : 1, versao: 2, codigo_teste: 'TEST77',
    }) });
    const g = graphFalso();
    const r = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
    assert.equal(g.enviados.length, 0);
    assert.equal(r.descartados, 2);
    const descarte = b.chamadas.find((c) => c.sql.includes("estado='DESCARTADO'"))!;
    assert.match(descarte.sql, /empresa_id=\$1 AND posse_id=\$2 AND id=ANY[\s\S]*posse_ate > clock_timestamp/);
    assert.deepEqual(descarte.valores, [EMP, posseDa(b), ['1', '2'], ligado ? 'CONFIGURACAO_ALTERADA' : 'DESLIGADO']);
  }
});

test('falha temporária volta para a fila com espera; esgotou as tentativas vira ERRO; erro só em código', async () => {
  const b = cenario();
  await processarCiclo({ transacao: b.transacao, graph: graphFalso(() => ({ status: 500, json: { error: { code: 2, message: 'eco ana@ex.com' } } })).deps, env });
  assert.deepEqual(falhas(b)[0].valores, ['1', posseDa(b), 'PENDENTE', 'HTTP_500:META_2', 1]);
  const c = cenario({ tentativas: MAX_TENTATIVAS - 1 });
  await processarCiclo({ transacao: c.transacao, graph: graphFalso(() => ({ status: 500, json: {} })).deps, env });
  assert.equal(falhas(c)[0].valores[2], 'ERRO');
  const d = cenario({ tentativas: MAX_TENTATIVAS - 1 });
  await processarCiclo({ transacao: d.transacao, graph: graphFalso(() => ({ status: 400, json: { error: { code: 190 } } })).deps, env });
  assert.deepEqual(falhas(d)[0].valores.slice(2, 4), ['ERRO', 'HTTP_400:META_190']);
  const e = cenario();
  await processarCiclo({ transacao: e.transacao, graph: graphFalso(() => ({ status: 400, json: { error: { code: 2, is_transient: true } } })).deps, env });
  assert.deepEqual(falhas(e)[0].valores.slice(2, 4), ['PENDENTE', 'HTTP_400:META_2']);
});

test('reativação com o mesmo pixel descarta os eventos pendentes da ativação anterior sob nova posse', async () => {
  let ativacaoAtual = 1;
  const b = cenario({ doisComContato: true, ativacaoAtual: () => ativacaoAtual });
  const g = graphFalso(() => ({ status: 500, json: {} }));
  const primeira = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  assert.equal(primeira.falhas, 2);
  assert.ok(falhas(b).every((c) => c.valores[2] === 'PENDENTE'));
  assert.deepEqual(g.enviados[0].corpo.data.map((e) => e.event_id), [`purchase-${PED}`, `lead-${PED2}`]);
  const posseAnterior = posseDa(b);
  b.chamadas.length = 0;

  ativacaoAtual = 2;
  const nova = await processarCiclo({ transacao: b.transacao, graph: g.deps, env });
  assert.equal(g.enviados.length, 1);
  assert.equal(nova.descartados, 2);
  assert.notEqual(posseDa(b), posseAnterior);
  const descartes = b.chamadas.filter((c) => c.sql.includes("estado='DESCARTADO'"));
  assert.ok(descartes.every((c) => /WHERE id=\$1 AND posse_id=\$2/.test(c.sql)));
  assert.deepEqual(descartes.map((c) => c.valores), [['1', posseDa(b), 'ATIVACAO_ENCERRADA'], ['2', posseDa(b), 'ATIVACAO_ENCERRADA']]);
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
    if (sql.includes("SELECT erro_credencial")) return { rows: [{ erro_credencial: "HTTP_400:META_10" }] };
    if (sql.includes("estado='ENVIADO'")) return { rows: [{ evento: 'Purchase', enviado_em: new Date('2026-12-02T12:00:00Z'), simulado: true }] };
    if (sql.includes("estado='ERRO'")) {
      assert.match(sql, /SELECT evento, estado,/);
      const quando = new Date('2026-12-02T09:01:00-03:00');
      return { rows: [
        { evento: 'Lead', estado: 'PENDENTE', ultimo_erro: 'REDE', tentativas: MAX_TENTATIVAS - 1, quando },
        { evento: 'Lead', estado: 'ERRO', ultimo_erro: 'TEMPO', tentativas: MAX_TENTATIVAS, quando },
      ] };
    }
    if (sql.includes('GROUP BY estado')) return { rows: [{ estado: 'PENDENTE', n: '3' }, { estado: 'ENVIADO', n: '5' }] };
    if (sql.includes("estado='PENDENTE'")) return { rows: [{ n: '4' }] };
    return undefined;
  });
  const p = await painelMeta(b.tx, EMP);
  assert.ok(b.chamadas.every(({ sql }) => !/(enviado_em|criado_em\))::text/.test(sql)));
  assert.deepEqual(p.ultimoEnviado, { evento: 'Purchase', enviadoEm: '2026-12-02T12:00:00.000Z', simulado: true });
  assert.equal(p.erroCredencial, "HTTP_400:META_10");
  assert.equal(p.pendentes, 4);
  assert.equal(p.contagem.PENDENTE, 3);
  assert.deepEqual(p.comErro, [
    { evento: 'Lead', estado: 'PENDENTE', erro: 'REDE', tentativas: MAX_TENTATIVAS - 1, quando: '2026-12-02T12:01:00.000Z' },
    { evento: 'Lead', estado: 'ERRO', erro: 'TEMPO', tentativas: MAX_TENTATIVAS, quando: '2026-12-02T12:01:00.000Z' },
  ]);
  assert.ok(ehEscopo(b.chamadas[0]) && b.chamadas[0].valores[0] === EMP);
  assert.ok(b.chamadas.slice(1).every((c) => c.valores[0] === EMP && /empresa_id=\$1/.test(c.sql)));
});

test('isca de usuário fica logo antes da senha, para o Edge não pôr o e-mail no código de teste', () => {
  const componente = readFileSync('components/admin/marketing/meta/MetaConfiguracao.tsx', 'utf8');
  assert.equal(componente.match(/autoComplete="username"/g)?.length, 1);
  assert.match(componente, /<input type="text" name="username" autoComplete="username" tabIndex=\{-1\} aria-hidden="true"\s+className=\{styles\.srOnly\} defaultValue="" data-meta-fora-da-config \/>\s*<label>Sua senha para salvar\s*<input type="password" autoComplete="current-password" value=\{senha\} required disabled=\{salvando\} data-meta-fora-da-config/);
  // O código de teste vem antes da isca e continua sem autocompletar.
  const posCodigo = componente.indexOf('name="meta-codigo-teste"');
  const posIsca = componente.indexOf('autoComplete="username"');
  assert.ok(posCodigo >= 0 && posCodigo < posIsca);
});

test('confirmação fala em novo ID só quando o ID muda; trocar só o token mantém o conjunto de dados', () => {
  const componente = readFileSync('components/admin/marketing/meta/MetaConfiguracao.tsx', 'utf8');
  assert.match(componente, /confirmarTroca && <p role="status">\{\(pixelId\.trim\(\) \|\| null\) !== dados\.pixelId\s*\? 'Trocar o conjunto de dados\? Os próximos eventos vão para o novo ID; os pendentes do anterior não serão enviados\.'\s*: 'Trocar o token\? O conjunto de dados continua o mesmo; os eventos pendentes da ativação anterior não serão enviados\.'\}<\/p>\}/);
  // A mesma regra de "mudou o ID" decide se há troca ao salvar.
  assert.match(componente, /const troca = dados\.ligado && ligado && \(\(pixelId\.trim\(\) \|\| null\) !== dados\.pixelId \|\| Boolean\(token\.trim\(\)\)\);/);
});

test('painel só promete nova tentativa quando o evento está PENDENTE', () => {
  const componente = readFileSync('components/admin/marketing/meta/MetaConfiguracao.tsx', 'utf8');
  assert.match(componente, /painel\.comErro\.map\(\(e, i\) =>[\s\S]*?textoDoErro\(e\.erro\)[\s\S]*?e\.estado === 'PENDENTE' \? 'Vamos tentar de novo\.' : 'As tentativas se esgotaram\. Não haverá nova tentativa\.'/);
  assert.match(componente, /REDE: 'Sem conexão com a Meta\.', TEMPO: 'A Meta demorou demais\.'/);
  assert.equal(componente.match(/Vamos tentar de novo\./g)?.length, 1);
});
