import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
import * as me from './multiempresa.ts';

/**
 * E-ME1 sem banco (executor simulado): chave, modo efetivo, direito comercial na ordem fixa (§2.3, D-ME-1), erros
 * transitórios (§2.3, casos 7 e 8b), portão da piloto sem consulta e unicidade do identificador (§5). Nenhuma rede.
 */
register('../../../scripts/walle-avaliacao/alias-hooks.mjs', import.meta.url);
type Linhas = Record<string, unknown>[];
function executor(responder: (sql: string, args: unknown[]) => Linhas | Error) {
  const sqls: string[] = [];
  return { sqls, tx: { query: async (sql: string, args: unknown[] = []) => { sqls.push(sql); const r = responder(sql, args); if (r instanceof Error) throw r; return { rows: r, rowCount: r.length }; } } as never };
}
const env = (valor?: string) => (valor === undefined ? {} : { WHATSAPP_ATENDIMENTO_MULTIEMPRESA: valor }) as NodeJS.ProcessEnv;
// Catálogo: UMA consulta por transação (P3 da revisão) com as tabelas da 117 e o schema comercial (074).
const CATALOGO = "to_regclass('public.whatsapp_atendimento_rodizio')";
const tabelas = (rodizio: boolean, colisoes: boolean, comercial = true) => (sql: string): Linhas | null => (sql.includes(CATALOGO) ? [{ rodizio, colisoes, comercial }] : null);

test('6: chave exatamente "true" liga; ausente, "false" ou inválida desliga', () => {
  assert.equal(me.chaveMultiempresa(env()), 'PILOTO');
  assert.equal(me.chaveMultiempresa(env('false')), 'PILOTO');
  for (const v of ['TRUE', '1', 'yes', ' true', '']) assert.equal(me.chaveMultiempresa(env(v)), 'INVALIDA', v);
  assert.equal(me.chaveMultiempresa(env('true')), 'MULTI');
});

test('§2.1: modo efetivo MULTI só com a chave E as duas tabelas da 117; sem a chave não consulta o banco', async () => {
  const sem = executor(() => { throw new Error('não deveria consultar'); });
  assert.equal(await me.modoEfetivo(sem.tx, env()), 'PILOTO');
  assert.equal(await me.modoEfetivo(sem.tx, env('TRUE')), 'PILOTO');
  assert.equal(sem.sqls.length, 0);
  for (const [r, c, esperado] of [[true, true, 'MULTI'], [true, false, 'PILOTO'], [false, true, 'PILOTO'], [false, false, 'PILOTO']] as const)
    assert.equal(await me.modoEfetivo(executor((sql) => tabelas(r, c)(sql) ?? []).tx, env('true')), esperado, `rodízio=${r} colisões=${c}`);
});

/** Banco comercial simulado na ordem de §2.3. */
function comercial(op: { schema?: boolean; isenta?: boolean; plano?: string | null; assinatura?: { teste: boolean } | null; falha?: string }) {
  return executor((sql) => {
    if (op.falha && sql.includes(op.falha)) return new Error('falha simulada de leitura');
    if (sql.includes(CATALOGO)) return [{ rodizio: true, colisoes: true, comercial: op.schema ?? true }];
    if (sql.includes('FROM assinatura_isencoes')) return [{ isenta: op.isenta ?? false }];
    if (sql.includes('JOIN assinatura_contratacoes')) return op.plano ? [{ plano: op.plano }] : [];
    if (sql.includes("situacao='TESTE'")) return op.assinatura ? [op.assinatura] : [];
    return [];
  });
}
test('8: direito comercial na ordem fixa (§2.3) com D-ME-1 e a decisão de 29/11 (Profissional e Premium)', async () => {
  const casos: [Parameters<typeof comercial>[0], me.SituacaoDireito, boolean][] = [
    [{ isenta: true, plano: 'essencial' }, 'ISENCAO', true],
    [{ plano: 'essencial' }, 'PLANO_NAO_INCLUI', false],
    [{ plano: 'ESSENCIAL', assinatura: { teste: true } }, 'PLANO_NAO_INCLUI', false],
    [{ plano: 'PROFISSIONAL' }, 'PLANO_INCLUI', true],
    [{ plano: 'profissional' }, 'PLANO_INCLUI', true],
    [{ plano: 'PREMIUM' }, 'PLANO_INCLUI', true],
    [{ plano: 'profissional', assinatura: { teste: true } }, 'PLANO_INCLUI', true],
    [{ plano: 'premium', assinatura: { teste: true } }, 'PLANO_INCLUI', true],
    [{ isenta: true }, 'ISENCAO', true],
    [{ assinatura: { teste: true } }, 'TESTE', true],
    [{ assinatura: { teste: false } }, 'LEGADO', false],
    [{}, 'SEM_INFORMACAO', false],
  ];
  for (const [op, situacao, direito] of casos) {
    assert.equal(await me.situacaoDireitoAtendimento(comercial(op).tx, 'b'), situacao, JSON.stringify(op));
    assert.equal(await me.direitoAtendimentoWhatsApp(comercial(op).tx, 'b'), direito, JSON.stringify(op));
  }
  assert.deepEqual([...me.PLANOS_ATENDIMENTO_WHATSAPP].sort(), ['premium', 'profissional'], '29/11: Profissional e Premium; Essencial não');
});

test('8b/7: schema comercial ausente, plano desconhecido ou erro de leitura = transitório (nunca SIM nem NÃO)', async () => {
  for (const op of [{ schema: false, isenta: true }, { schema: false }, { plano: 'diamante' }, { falha: 'FROM assinatura_isencoes' }, { falha: 'JOIN assinatura_contratacoes' }, { falha: "situacao='TESTE'" }]) {
    await assert.rejects(me.direitoAtendimentoWhatsApp(comercial(op).tx, 'b'), (e: unknown) => me.eTransitorio(e), JSON.stringify(op));
  }
});

test('D-WE-2: o áudio tem direito próprio, na mesma ordem do atendimento', async () => {
  for (const [op, direito] of [[{ plano: 'ESSENCIAL' }, false], [{ plano: 'PROFISSIONAL' }, true], [{ plano: 'premium' }, true], [{ isenta: true, plano: 'essencial' }, true],
    [{ assinatura: { teste: true } }, true], [{ plano: 'essencial', assinatura: { teste: true } }, false], [{ assinatura: { teste: false } }, false], [{}, false]] as const)
    assert.equal(await me.direitoAudioAtendimento(comercial(op).tx, 'b'), direito, JSON.stringify(op));
  await assert.rejects(me.direitoAudioAtendimento(comercial({ plano: 'diamante' }).tx, 'b'), (e: unknown) => me.eTransitorio(e));
  // Liberar o atendimento no Essencial (F4) não pode liberar o áudio: cada recurso lê a própria linha da matriz.
  const { RECURSOS_POR_PLANO } = await import('../../assinatura/recursos-plano.ts');
  const matriz = RECURSOS_POR_PLANO as unknown as Record<string, readonly string[]>;
  const antes = matriz.ATENDIMENTO_WHATSAPP;
  matriz.ATENDIMENTO_WHATSAPP = ['essencial', 'profissional', 'premium'];
  try {
    assert.equal(await me.direitoAtendimentoWhatsApp(comercial({ plano: 'essencial' }).tx, 'b'), true);
    assert.equal(await me.direitoAudioAtendimento(comercial({ plano: 'essencial' }).tx, 'b'), false);
  } finally { matriz.ATENDIMENTO_WHATSAPP = antes; }
});

test('D-WE-1: teto de IA só no contrato Essencial; falha de leitura é transitória, nunca "sem teto"', async () => {
  const teto = { moeda: 'USD', custoDiario: 0.4, custoMensal: 2 };
  for (const [op, esperado] of [[{ plano: 'ESSENCIAL' }, teto], [{ plano: 'essencial', assinatura: { teste: true } }, teto], [{ plano: 'profissional' }, null], [{ plano: 'premium' }, null],
    [{ isenta: true, plano: 'essencial' }, null], [{ assinatura: { teste: true } }, null], [{}, null]] as const)
    assert.deepEqual(await me.tetoIaDoPlano(comercial(op).tx, 'b'), esperado, JSON.stringify(op));
  for (const op of [{ schema: false }, { plano: 'diamante' }, { falha: 'JOIN assinatura_contratacoes' }])
    await assert.rejects(me.tetoIaDoPlano(comercial(op).tx, 'b'), (e: unknown) => me.eTransitorio(e), JSON.stringify(op));
});

test('D-WE-1: o teto do plano só restringe o orçamento do ambiente e chega à reserva', async (t) => {
  const modelo = await import(new URL('../../../app/api/admin/inteligencia/whatsapp/modelo.ts', import.meta.url).href) as typeof import('../../../app/api/admin/inteligencia/whatsapp/modelo.ts');
  const teto = me.TETO_IA_POR_PLANO.essencial!;
  const base = { moeda: 'USD', porEmpresa: { custoDiario: 0.6, custoMensal: 6 }, porCapacidade: { whatsapp_atendimento: { custoDiario: 5, custoMensal: 60, tokensDiario: 900 }, copiloto: { custoDiario: 1 } } };
  assert.equal(modelo.orcamentoComTetoDoPlano(base, null), base, 'sem teto no plano: o mesmo orçamento');
  assert.deepEqual(modelo.orcamentoComTetoDoPlano(base, teto), { ...base, porCapacidade: { ...base.porCapacidade, whatsapp_atendimento: { custoDiario: 0.4, custoMensal: 2, tokensDiario: 900 } } });
  assert.deepEqual(modelo.orcamentoComTetoDoPlano({ moeda: 'USD', porCapacidade: { whatsapp_atendimento: { custoDiario: 0.1, custoMensal: 1 } } }, teto).porCapacidade, { whatsapp_atendimento: { custoDiario: 0.1, custoMensal: 1 } }, 'o menor vale');
  assert.deepEqual(modelo.orcamentoComTetoDoPlano({ moeda: 'USD', porEmpresa: { custoMensal: 6 } }, teto).porCapacidade, { whatsapp_atendimento: { custoDiario: 0.4, custoMensal: 2 } });
  for (const moeda of ['BRL', undefined]) assert.throws(() => modelo.orcamentoComTetoDoPlano({ ...base, moeda }, teto), /ATENDIMENTO_ORCAMENTO_MOEDA_DO_PLANO/);
  // Pelo entendimento real: os limites que chegam ao registro são os do plano; o Profissional segue com os do ambiente.
  const ambiente = { WHATSAPP_ATENDIMENTO_MULTIEMPRESA: 'true', AI_BUDGET_JSON: JSON.stringify(base), AI_PROVIDER_PRIMARY: 'OPENAI', AI_OPENAI_MODEL_ECONOMY: 'modelo-economy', OPENAI_API_KEY: 'chave-sintetica-somente-teste',
    AI_PRICING_JSON: JSON.stringify({ moeda: 'USD', modelos: Object.fromEntries(['economy', 'standard', 'strong'].map((m) => [`OPENAI:modelo-${m}`, { entrada: 0.1, saida: 0.4 }])) }) } as unknown as NodeJS.ProcessEnv;
  const reservas: { empresa: string; limites: [string, string, number | null][] }[] = [];
  const periodos: unknown[] = [];
  const registro = { reservar: async (p: { empresaId: string; periodos: unknown; limites: { escopo: string; periodo: { tipo: string }; custoMaxMicros: number | null }[] }) => {
    periodos.push(p.periodos); reservas.push({ empresa: p.empresaId, limites: p.limites.map((l) => [l.escopo, l.periodo.tipo, l.custoMaxMicros]) }); return { ok: false, motivo: 'ORCAMENTO' }; }, recuperarOrfas: async () => 0, registrar: async () => {} } as never;
  const contexto = {} as never, catalogos = { hoje: '2026-12-29', pacotes: [], unidades: [], turnos: [], perguntas: [] } as never;
  const entender = modelo.entenderPeloRoteador(registro, ambiente, async (empresa) => empresa === 'essencial' ? teto : null);
  for (const empresa of ['essencial', 'profissional']) await assert.rejects(entender(empresa, 'quanto custa?', contexto, catalogos), /ATENDIMENTO_MODELO_INDISPONIVEL:ORCAMENTO/);
  assert.deepEqual(reservas, [
    { empresa: 'essencial', limites: [['EMPRESA', 'DIA', 600_000], ['EMPRESA', 'MES', 6_000_000], ['CAPACIDADE', 'DIA', 400_000], ['CAPACIDADE', 'MES', 2_000_000]] },
    { empresa: 'profissional', limites: [['EMPRESA', 'DIA', 600_000], ['EMPRESA', 'MES', 6_000_000], ['CAPACIDADE', 'DIA', 5_000_000], ['CAPACIDADE', 'MES', 60_000_000]] },
  ]);
  // Astra r1 (P2): orçamento que só cobre outra capacidade já recusava o atendimento; o teto do plano não pode autorizá-lo.
  const outras: Record<string, { custoDiario?: number }>[] = [{ copiloto: { custoDiario: 1 } }, { copiloto: { custoDiario: 1 }, whatsapp_atendimento: {} }];
  for (const porCapacidade of outras) {
    const so = { moeda: 'USD', porCapacidade };
    assert.equal(modelo.orcamentoComTetoDoPlano(so, teto), so);
    const piloto = { ...ambiente, WHATSAPP_ATENDIMENTO_MULTIEMPRESA: 'false', AI_BUDGET_JSON: JSON.stringify(so) } as unknown as NodeJS.ProcessEnv;
    await assert.rejects(modelo.entenderPeloRoteador(registro, piloto, async () => teto)('essencial', 'quanto custa?', contexto, catalogos), /ATENDIMENTO_MODELO_INDISPONIVEL:ORCAMENTO/);
  }
  assert.equal(reservas.length, 2, 'nenhuma reserva aberta');
  // Astra r1 (P2): o dia e o mês contábeis são os de Brasília (às 21h30 de 31/12 ainda é dezembro).
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-01T00:30:00Z') });
  await assert.rejects(entender('essencial', 'quanto custa?', contexto, catalogos), /ATENDIMENTO_MODELO_INDISPONIVEL:ORCAMENTO/);
  t.mock.timers.reset();
  assert.deepEqual(periodos.at(-1), { dia: '2026-12-31', mes: '2026-12' });
  reservas.pop();
  const { readFileSync } = await import('node:fs');
  const fonte = readFileSync('app/api/admin/inteligencia/whatsapp/modelo.ts', 'utf8');
  assert.doesNotMatch(fonte, /toISOString\(\)\.slice/, 'nenhum caminho do atendimento conta o dia em UTC');
  assert.equal(fonte.match(/correlationId: randomUUID\(\), hoje: hojeBrasilia\(new Date\(\)\)/g)?.length, 3, 'áudio, Wall-e e fase B');
  // Sem conseguir ler o plano, o modelo não é chamado (nada é reservado).
  await assert.rejects(modelo.entenderPeloRoteador(registro, ambiente, async () => { throw new me.ErroTransitorioAtendimento('LEITURA_COMERCIAL'); })('b', 'quanto custa?', contexto, catalogos), (e: unknown) => me.eTransitorio(e));
  assert.equal(reservas.length, 2);
});

test('§3: a piloto opera sem nenhuma consulta (regras de antes); outra empresa só no MULTI com C2 e C4', async () => {
  const nada = executor(() => { throw new Error('não deveria consultar'); });
  assert.equal(await me.empresaOperaAtendimento(nada.tx, 'A0', { piloto: 'a0', ambiente: 'staging', env: env('true') }), true);
  assert.equal(await me.empresaOperaAtendimento(nada.tx, 'b', { piloto: 'a', ambiente: 'staging', env: env() }), false, 'PILOTO: outra empresa não opera');
  const banco = (conectada: boolean, isenta: boolean) => executor((sql) => tabelas(true, true)(sql)
    ?? (sql.includes('FROM whatsapp_conexoes') ? (conectada ? [{ '?column?': 1 }] : []) : null)
    ?? (sql.includes('FROM assinatura_isencoes') ? [{ isenta }] : []));
  assert.equal(await me.empresaOperaAtendimento(banco(true, true).tx, 'b', { piloto: 'a', ambiente: 'staging', env: env('true') }), true);
  assert.equal(await me.empresaOperaAtendimento(banco(false, true).tx, 'b', { piloto: 'a', ambiente: 'staging', env: env('true') }), false, 'C2: sem conexão');
  // F4: escrever configuração/biblioteca exige só o modo efetivo (configurar antes de conectar); a piloto sem consulta.
  assert.equal(await me.escritaPermitida(banco(false, false).tx, 'b', { piloto: 'a', env: env('true') }), true, 'MULTI: configurar antes de conectar');
  assert.equal(await me.escritaPermitida(executor((sql) => tabelas(true, false)(sql) ?? []).tx, 'b', { piloto: 'a', env: env('true') }), false, '3c: 117 incompleta = PILOTO, B não escreve');
  assert.equal(await me.escritaPermitida(nada.tx, 'b', { piloto: 'a', env: env() }), false, 'PILOTO: B não escreve');
  assert.equal(await me.escritaPermitida(nada.tx, 'A', { piloto: 'a', env: env() }), true, 'a piloto como antes');
  assert.equal(await me.empresaOperaAtendimento(banco(true, false).tx, 'b', { piloto: null, ambiente: 'staging', env: env('true') }), false, 'C4: sem informação');
  await assert.rejects(me.empresaOperaAtendimento(executor(() => new Error('banco fora')).tx, 'b', { piloto: 'a', ambiente: 'staging', env: env('true') }), (e: unknown) => me.eTransitorio(e));
});

test('§5: unicidade do identificador — marca vigente bloqueia; duplicado grava a marca (com a 117) ou só registra (sem a 117)', async () => {
  const banco = (colisoes: boolean, marca: boolean, saidas: number) => executor((sql) => tabelas(true, colisoes)(sql)
    ?? (sql.startsWith('SELECT 1 FROM whatsapp_atendimento_status_colisoes') ? (marca ? [{ '?column?': 1 }] : []) : null)
    ?? (sql.includes('count(*) AS n') ? [{ n: String(saidas) }] : []));
  const unica = banco(true, false, 1);
  assert.equal(await me.identificadorUnico(unica.tx, 'staging', 'w'), true);
  const marcada = banco(true, true, 1);
  assert.equal(await me.identificadorUnico(marcada.tx, 'staging', 'w'), false, '1e: marca vigente');
  const dup = banco(true, false, 2);
  assert.equal(await me.identificadorUnico(dup.tx, 'staging', 'w'), false);
  assert.ok(dup.sqls.some((s) => s.startsWith('INSERT INTO whatsapp_atendimento_status_colisoes')), '1b: marca gravada');
  const sem117 = banco(false, false, 2);
  assert.equal(await me.identificadorUnico(sem117.tx, 'staging', 'w'), false);
  assert.ok(!sem117.sqls.some((s) => s.includes('status_colisoes') && !s.includes('to_regclass')), '3c-col: tabela ausente nunca é consultada');
});

test('12 / D-ME-4: no MULTI o modelo exige teto por empresa positivo; sem a chave nada muda', async () => {
  const { exigirTetoPorEmpresa } = await import(new URL('../../../app/api/admin/inteligencia/whatsapp/modelo.ts', import.meta.url).href) as typeof import('../../../app/api/admin/inteligencia/whatsapp/modelo.ts');
  const multi = env('true');
  assert.throws(() => exigirTetoPorEmpresa({}, multi), /ATENDIMENTO_ORCAMENTO_SEM_TETO_EMPRESA/, 'ausente');
  assert.throws(() => exigirTetoPorEmpresa({ porEmpresa: {} }, multi), /ATENDIMENTO_ORCAMENTO_SEM_TETO_EMPRESA/, '{}');
  assert.throws(() => exigirTetoPorEmpresa({ porCapacidade: { whatsapp_atendimento: { tokensDiario: 100 } } }, multi), /ATENDIMENTO_ORCAMENTO_SEM_TETO_EMPRESA/, 'só da capacidade');
  assert.doesNotThrow(() => exigirTetoPorEmpresa({ porEmpresa: { tokensDiario: 1000 } }, multi));
  assert.doesNotThrow(() => exigirTetoPorEmpresa({}, env()), 'PILOTO: regra de antes');
});

test('P3: o catálogo (117 + 074) é consultado UMA vez por transação, mesmo com várias empresas candidatas', async () => {
  const b = executor((sql) => tabelas(true, true)(sql) ?? (sql.includes('FROM whatsapp_conexoes') ? [{ '?column?': 1 }] : sql.includes('FROM assinatura_isencoes') ? [{ isenta: true }] : []));
  for (const empresa of ['b', 'c', 'd']) assert.equal(await me.empresaOperaAtendimento(b.tx, empresa, { piloto: 'a', ambiente: 'staging', env: env('true') }), true);
  assert.equal(b.sqls.filter((s) => s.includes(CATALOGO)).length, 1);
  const outra = executor((sql) => tabelas(true, true)(sql) ?? []);
  await me.modoEfetivo(outra.tx, env('true'));
  assert.equal(outra.sqls.filter((s) => s.includes(CATALOGO)).length, 1, 'outra transação consulta de novo');
  const falha = executor(() => new Error('catálogo fora'));
  await assert.rejects(me.modoEfetivo(falha.tx, env('true')));
  await assert.rejects(me.modoEfetivo(falha.tx, env('true')));
  assert.equal(falha.sqls.length, 2, 'falha não fica memorizada');
});

test('P3: a matriz de planos declara o Atendimento WhatsApp e o portão lê dela', async () => {
  const { RECURSOS_POR_PLANO } = await import('../../assinatura/recursos-plano.ts');
  assert.deepEqual([...RECURSOS_POR_PLANO.ATENDIMENTO_WHATSAPP], [...me.PLANOS_ATENDIMENTO_WHATSAPP]);
  assert.equal(me.PLANOS_ATENDIMENTO_WHATSAPP, RECURSOS_POR_PLANO.ATENDIMENTO_WHATSAPP);
});

test('F7: lerPortao converte qualquer falha de leitura em transitória (e mantém a transitória)', async () => {
  await assert.rejects(me.lerPortao('X', async () => { throw new Error('conexão caiu'); }), (e: unknown) => me.eTransitorio(e) && (e as me.ErroTransitorioAtendimento).motivo === 'X');
  await assert.rejects(me.lerPortao('X', async () => { throw new me.ErroTransitorioAtendimento('Y'); }), (e: unknown) => (e as me.ErroTransitorioAtendimento).motivo === 'Y');
  assert.equal(await me.lerPortao('X', async () => 7), 7);
});

test('12 (r2): fase B e Wall-e NÃO chamam o adaptador sem teto por empresa no MULTI (espiã de rede)', async () => {
  const modelo = await import(new URL('../../../app/api/admin/inteligencia/whatsapp/modelo.ts', import.meta.url).href) as typeof import('../../../app/api/admin/inteligencia/whatsapp/modelo.ts');
  const fetchAntes = globalThis.fetch;
  let rede = 0;
  globalThis.fetch = (async () => { rede++; throw new Error('rede proibida no teste'); }) as typeof fetch;
  const salvo = { multi: process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA, orcamento: process.env.AI_BUDGET_JSON };
  const registro = { reservar: async () => { throw new Error('registro não deveria ser usado'); } } as never;
  const capacidade = { porCapacidade: { whatsapp_atendimento: { tokensDiario: 100_000 } } };
  const casos: [string, string, RegExp][] = [
    ['porEmpresa ausente', JSON.stringify(capacidade), /ATENDIMENTO_ORCAMENTO_SEM_TETO_EMPRESA/],
    ['porEmpresa {}', JSON.stringify({ ...capacidade, porEmpresa: {} }), /ATENDIMENTO_ORCAMENTO_SEM_TETO_EMPRESA/],
    ['porEmpresa inválido', JSON.stringify({ ...capacidade, porEmpresa: { tokensDiario: -5 } }), /ATENDIMENTO_ORCAMENTO_(INVALIDO|SEM_TETO_EMPRESA)/],
    ['orçamento ilegível', '{não é json', /ATENDIMENTO_ORCAMENTO_INVALIDO/],
  ];
  try {
    for (const [rotulo, orcamento, erro] of casos) {
      const ambiente = { WHATSAPP_ATENDIMENTO_MULTIEMPRESA: 'true', AI_BUDGET_JSON: orcamento } as unknown as NodeJS.ProcessEnv;
      await assert.rejects(modelo.entenderPeloRoteador(registro, ambiente)('b', 'quanto custa?', {} as never, {} as never), erro, `Wall-e: ${rotulo}`);
      Object.assign(process.env, ambiente);
      await assert.rejects(modelo.interpretarMensagem('b', 'quanto custa?', { perguntas: [] } as never), erro, `fase B: ${rotulo}`);
    }
    assert.equal(rede, 0, 'nenhuma chamada ao adaptador (rede) sem teto por empresa');
    // Com teto por empresa válido, o portão do teto deixa passar (o erro, se houver, vem depois dele — nunca SEM_TETO).
    const valido = { WHATSAPP_ATENDIMENTO_MULTIEMPRESA: 'true', AI_BUDGET_JSON: JSON.stringify({ ...capacidade, porEmpresa: { tokensDiario: 1_000_000 } }) } as unknown as NodeJS.ProcessEnv;
    await assert.rejects(modelo.entenderPeloRoteador(registro, valido)('b', 'quanto custa?', {} as never, {} as never), (e: Error) => !/SEM_TETO|ORCAMENTO_INVALIDO/.test(e.message), 'Wall-e: teto válido passa do portão');
  } finally {
    globalThis.fetch = fetchAntes;
    if (salvo.multi === undefined) delete process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA; else process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA = salvo.multi;
    if (salvo.orcamento === undefined) delete process.env.AI_BUDGET_JSON; else process.env.AI_BUDGET_JSON = salvo.orcamento;
  }
});
