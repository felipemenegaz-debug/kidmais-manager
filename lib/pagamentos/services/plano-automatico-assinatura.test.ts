import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// O orquestrador usa imports sem extensão: carrega pelo mesmo hook TypeScript da rotina do legado (sem banco).
const require = createRequire(import.meta.url);
const { carregarServicos } = require('../../../scripts/plano-financeiro-legado.cjs');
const { plano } = carregarServicos() as { plano: typeof import('./plano-automatico-assinatura') };

type Consulta = { sql: string; params?: unknown[] };
function executorFalso(responder: (sql: string) => { rows: unknown[] } | Error) {
  const consultas: Consulta[] = [];
  const tx = {
    async query(sql: string, params?: unknown[]) {
      consultas.push({ sql: sql.trim(), params });
      if (/^(SAVEPOINT|ROLLBACK TO SAVEPOINT|RELEASE SAVEPOINT)/.test(sql.trim())) return { rows: [], rowCount: 0 };
      const r = responder(sql);
      if (r instanceof Error) throw r;
      return { ...r, rowCount: r.rows.length };
    },
  };
  return { tx, consultas, controle: () => consultas.map((c) => c.sql).filter((s) => /SAVEPOINT|INSERT INTO auditoria/.test(s)).map((s) => s.split('(')[0].trim()) };
}
const pedido = { fechamentoId: '11111111-1111-4111-8111-111111111111', dataReferencia: '2026-12-07', gatilho: 'ASSINATURA_OTP' as const };

test('chave: só o valor exato "true" liga', () => {
  assert.equal(plano.planoFinanceiroAutomaticoLigado({}), false);
  assert.equal(plano.planoFinanceiroAutomaticoLigado({ PLANO_FINANCEIRO_AUTOMATICO_ENABLED: 'TRUE' }), false);
  assert.equal(plano.planoFinanceiroAutomaticoLigado({ PLANO_FINANCEIRO_AUTOMATICO_ENABLED: ' true' }), false);
  assert.equal(plano.planoFinanceiroAutomaticoLigado({ PLANO_FINANCEIRO_AUTOMATICO_ENABLED: '1' }), false);
  assert.equal(plano.planoFinanceiroAutomaticoLigado({ PLANO_FINANCEIRO_AUTOMATICO_ENABLED: 'true' }), true);
});

test('data civil de Brasília: 23h30 de 07/12 em SP ainda é 07/12', () => {
  assert.equal(plano.dataCivilBrasilia('2026-12-08T02:30:00Z'), '2026-12-07');
  assert.equal(plano.dataCivilBrasilia(new Date('2026-12-08T03:00:00Z')), '2026-12-08');
});

test('erro do banco dentro da criação volta ao SAVEPOINT, audita em savepoint próprio e não propaga', async () => {
  const erroPg = Object.assign(new Error('falha simulada'), { code: 'XX000' });
  const f = executorFalso((sql) => (/INSERT INTO auditoria/.test(sql) ? { rows: [{}] } : erroPg));
  const avisos: string[] = [];
  const warn = console.warn; console.warn = (m: string) => { avisos.push(m); };
  try {
    const r = await plano.criarPlanoFinanceiroAutomatico(f.tx as never, pedido);
    assert.deepEqual(r, { criado: false, motivo: 'XX000', mensagem: 'falha simulada', auditada: true, auditoria: 'CRIADA' });
  } finally { console.warn = warn; }
  assert.deepEqual(f.controle(), [
    'SAVEPOINT kidmais_plano_financeiro_automatico',
    'ROLLBACK TO SAVEPOINT kidmais_plano_financeiro_automatico',
    'RELEASE SAVEPOINT kidmais_plano_financeiro_automatico',
    'SAVEPOINT kidmais_plano_financeiro_automatico_auditoria',
    'INSERT INTO auditoria',
    'RELEASE SAVEPOINT kidmais_plano_financeiro_automatico_auditoria',
  ]);
  const auditoria = f.consultas.find((c) => c.sql.startsWith('INSERT INTO auditoria'))!;
  assert.equal(auditoria.params?.[1], 'SISTEMA');
  assert.equal(auditoria.params?.[3], 'PLANO_FINANCEIRO_AUTOMATICO_NAO_CRIADO');
  assert.equal(auditoria.params?.[4], 'FECHAMENTO');
  assert.equal(auditoria.params?.[5], pedido.fechamentoId);
  assert.equal(auditoria.params?.[9], 'PLANO_FINANCEIRO_AUTOMATICO');
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /motivo=XX000$/);
});

test('falha também na auditoria da recusa: volta ao savepoint da auditoria e a assinatura segue', async () => {
  const f = executorFalso(() => Object.assign(new Error('sem banco'), { code: '57014' }));
  const warn = console.warn; console.warn = () => undefined;
  try {
    const r = await plano.criarPlanoFinanceiroAutomatico(f.tx as never, pedido);
    // A assinatura segue (nada propaga); o resultado distingue a falha da auditoria (o legado sai com 3).
    assert.deepEqual(r.criado ? r : [r.auditada, r.auditoria], [false, 'FALHOU']);
  } finally { console.warn = warn; }
  assert.deepEqual(f.controle().slice(-3), [
    'INSERT INTO auditoria',
    'ROLLBACK TO SAVEPOINT kidmais_plano_financeiro_automatico_auditoria',
    'RELEASE SAVEPOINT kidmais_plano_financeiro_automatico_auditoria',
  ]);
});

test('legado: a mesma recusa (fechamento, gatilho ROTINA_LEGADO e motivo) não se repete na reexecução', async () => {
  const erroPg = Object.assign(new Error('falha simulada'), { code: 'XX000' });
  const legado = { ...pedido, gatilho: 'ROTINA_LEGADO' as const };
  for (const jaRegistrada of [true, false]) {
    const f = executorFalso((sql) => {
      if (/FROM auditoria WHERE acao = 'PLANO_FINANCEIRO_AUTOMATICO_NAO_CRIADO'/.test(sql)) return { rows: jaRegistrada ? [{}] : [] };
      if (/INSERT INTO auditoria/.test(sql)) return { rows: [{}] };
      return erroPg;
    });
    const warn = console.warn; console.warn = () => undefined;
    let r;
    try { r = await plano.criarPlanoFinanceiroAutomatico(f.tx as never, legado); } finally { console.warn = warn; }
    assert.deepEqual(r, { criado: false, motivo: 'XX000', mensagem: 'falha simulada', auditada: !jaRegistrada, auditoria: jaRegistrada ? 'JA_REGISTRADA' : 'CRIADA' });
    const busca = f.consultas.find((c) => /FROM auditoria WHERE acao/.test(c.sql))!;
    assert.deepEqual(busca.params, [pedido.fechamentoId, 'XX000']);
    assert.match(busca.sql, /dados_depois->>'gatilho' = 'ROTINA_LEGADO'/);
    assert.deepEqual(f.controle().slice(3), jaRegistrada
      ? ['SAVEPOINT kidmais_plano_financeiro_automatico_auditoria', 'RELEASE SAVEPOINT kidmais_plano_financeiro_automatico_auditoria']
      : ['SAVEPOINT kidmais_plano_financeiro_automatico_auditoria', 'INSERT INTO auditoria', 'RELEASE SAVEPOINT kidmais_plano_financeiro_automatico_auditoria']);
  }
});

test('assinatura (OTP/papel): a recusa não consulta duplicidade, sempre registra', async () => {
  const erroPg = Object.assign(new Error('falha simulada'), { code: 'XX000' });
  const f = executorFalso((sql) => (/INSERT INTO auditoria/.test(sql) ? { rows: [{}] } : erroPg));
  const warn = console.warn; console.warn = () => undefined;
  try { await plano.criarPlanoFinanceiroAutomatico(f.tx as never, { ...pedido, gatilho: 'ASSINATURA_PAPEL_CLIENTE' }); } finally { console.warn = warn; }
  assert.equal(f.consultas.some((c) => /FROM auditoria WHERE acao/.test(c.sql)), false);
});

test('validações diferidas: savepoint interno, SET CONSTRAINTS ALL IMMEDIATE e desfaz o savepoint (modo da chamadora volta)', async () => {
  const f = executorFalso(() => ({ rows: [] }));
  await plano.conferirRestricoesDiferidas(f.tx as never);
  assert.deepEqual(f.consultas.map((c) => c.sql), [
    'SAVEPOINT kidmais_plano_financeiro_automatico_diferidas',
    'SET CONSTRAINTS ALL IMMEDIATE',
    'ROLLBACK TO SAVEPOINT kidmais_plano_financeiro_automatico_diferidas',
    'RELEASE SAVEPOINT kidmais_plano_financeiro_automatico_diferidas',
  ]);
  // Recusa de uma restrição diferida: o erro sobe (para o catch da criação, que volta ao SAVEPOINT do plano e audita).
  const recusa = Object.assign(new Error('recusa diferida'), { code: '23514' });
  const g = executorFalso((sql) => (/^SET CONSTRAINTS/.test(sql.trim()) ? recusa : { rows: [] }));
  await assert.rejects(plano.conferirRestricoesDiferidas(g.tx as never), /recusa diferida/);
});

test('criação: as validações diferidas rodam dentro do try, depois de criar e antes de liberar o SAVEPOINT do plano', () => {
  const src = readFileSync('lib/pagamentos/services/plano-automatico-assinatura.ts', 'utf8').replace(/\r\n/g, '\n');
  const corpo = src.slice(src.indexOf('export async function criarPlanoFinanceiroAutomatico('), src.indexOf('async function registrarFalha('));
  const criar = corpo.indexOf('await criarPagamentoAutomaticoNaTransacao(');
  const diferidas = corpo.indexOf('await conferirRestricoesDiferidas(tx);');
  const liberar = corpo.indexOf('await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT}`);');
  const captura = corpo.indexOf('} catch (erro) {');
  assert.ok(criar > 0 && criar < diferidas && diferidas < liberar && liberar < captura);
});

test('importado: to_regclass em comando próprio; sem a tabela, não consulta contrato_importacoes', async () => {
  const contrato = '22222222-2222-4222-8222-222222222222';
  const sem = executorFalso(() => ({ rows: [{ existe: false }] }));
  assert.equal(await plano.contratoImportado(sem.tx as never, contrato), false);
  assert.equal(sem.consultas.length, 1);
  assert.match(sem.consultas[0].sql, /^SELECT to_regclass\('public\.contrato_importacoes'\) IS NOT NULL AS existe$/);

  const com = executorFalso((sql) => (/to_regclass/.test(sql) ? { rows: [{ existe: true }] } : { rows: [{ importado: true }] }));
  assert.equal(await plano.contratoImportado(com.tx as never, contrato), true);
  assert.equal(com.consultas.length, 2);
  assert.doesNotMatch(com.consultas[1].sql, /to_regclass|CASE/);
  assert.deepEqual(com.consultas[1].params, [contrato]);
});

test('fora do escopo (fechamento ausente) não audita nem cria', async () => {
  const f = executorFalso(() => ({ rows: [] }));
  const r = await plano.criarPlanoFinanceiroAutomatico(f.tx as never, pedido);
  assert.equal(r.criado, false);
  if (!r.criado) assert.equal(r.motivo, 'FECHAMENTO_NAO_ENCONTRADO');
  assert.deepEqual(f.controle(), [
    'SAVEPOINT kidmais_plano_financeiro_automatico',
    'ROLLBACK TO SAVEPOINT kidmais_plano_financeiro_automatico',
    'RELEASE SAVEPOINT kidmais_plano_financeiro_automatico',
  ]);
});

test('ganchos: só com a chave, só na primeira formalização, depois do histórico e da auditoria da assinatura', () => {
  const otp = readFileSync('lib/contratos/services/contrato-publico.service.ts', 'utf8');
  const corpo = otp.slice(otp.indexOf('export async function assinarContratoPublico('));
  const gancho = corpo.indexOf("if (fechamento.status === 'AGUARDANDO_CONTRATO' && planoFinanceiroAutomaticoLigado())");
  assert.ok(gancho > 0, 'gancho OTP condicionado à chave e ao status anterior');
  assert.ok(corpo.indexOf('await garantirFestaFormalizada(tx, contrato.id, versaoAssinada.id, context);') < gancho);
  assert.ok(corpo.indexOf('acao: "CONTRATO_ACEITO_CLIENTE"') < gancho, 'depois da auditoria da assinatura');
  assert.match(corpo.slice(corpo.indexOf('return {', gancho)), /^return \{\s+contrato: contratoAssinado,\s+versao: versaoAssinada,\s+fechamentoStatus: fechamentoAssinado\.status,/, 'antes do retorno; resposta com o status da assinatura');
  assert.match(corpo.slice(gancho, gancho + 600), /gatilho: 'ASSINATURA_OTP'/);
  // O retry (já assinado) volta antes do gancho: não cria plano.
  assert.ok(corpo.indexOf("garantirFestaFormalizada(tx, contrato.id, versao.id, context, 'RETRY')") < gancho);

  const papel = readFileSync('lib/contratos/services/assinatura-papel-cliente.service.ts', 'utf8');
  const g2 = papel.indexOf('if (planoFinanceiroAutomaticoLigado())');
  assert.ok(g2 > papel.indexOf("acao: 'CONTRATO_ASSINADO_PAPEL_CLIENTE'"), 'papel: depois da auditoria');
  assert.ok(g2 > papel.indexOf("if (fechamento.status !== 'AGUARDANDO_CONTRATO')"), 'papel: status conferido antes');
  assert.ok(g2 > papel.indexOf("return { reutilizado: true"), 'papel: repetição idempotente volta antes');
  assert.match(papel.slice(g2, g2 + 400), /dataReferencia: papel\.data_declarada, gatilho: 'ASSINATURA_PAPEL_CLIENTE'/);
});

test('criação manual intacta: trava da configuração antes; a variante automática exige a trava e não a toma', () => {
  const svc = readFileSync('lib/pagamentos/services/pagamento.service.ts', 'utf8').replace(/\r\n/g, '\n');
  const manual = svc.slice(svc.indexOf('export async function criarPagamentoDoFechamento('), svc.indexOf('export type MarcaPlanoAutomatico'));
  assert.match(manual, /travarConfiguracaoAgenda\(tx, empresa, \{ modo: "COMPARTILHADA", linha: "KEY_SHARE" \}\);\n\s+return criarPagamentoComTravas\(tx, input, context, empresa \?\? null\);/);
  const auto = svc.slice(svc.indexOf('export async function criarPagamentoAutomaticoNaTransacao('), svc.indexOf('async function criarPagamentoComTravas('));
  assert.match(auto, /await exigirTravaConfiguracao\(tx, empresa\);/);
  assert.doesNotMatch(auto, /travarConfiguracaoAgenda\(/);
  assert.match(auto, /usuarioId: null/);
});

test('baixa do sinal no plano automático: exige a trava da configuração; recebimentos manuais seguem tomando', () => {
  const svc = readFileSync('lib/pagamentos/services/pagamento.service.ts', 'utf8').replace(/\r\n/g, '\n');
  // Criação (manual e automática): a baixa do sinal passa o modo pela marca do plano automático.
  const criacao = svc.slice(svc.indexOf('async function criarPagamentoComTravas('), svc.indexOf('export async function obterPagamentoPorFechamento('));
  assert.match(criacao, /await registrarRecebimentoComTrava\(\{[\s\S]+?\}, \{ \.\.\.context, executor: tx \}, marca \? "EXIGIR" : "TOMAR"\);/);
  assert.doesNotMatch(criacao, /registrarRecebimentoPagamento\(/);
  // Entrada exportada (rotas de recebimento): sempre TOMAR, como antes.
  assert.match(svc, /export async function registrarRecebimentoPagamento\([^)]*\): Promise<RegistrarRecebimentoResult> \{\n\s+return registrarRecebimentoComTrava\(input, context, "TOMAR"\);\n\}/);
  // Sequência interna: registrarRecebimentoComTrava → bloquearPagamento(…, trava) → exigir OU tomar, nunca os dois.
  const registrar = svc.slice(svc.indexOf('async function registrarRecebimentoComTrava('), svc.indexOf('export type ContextoPagamentoNoTenant'));
  assert.match(registrar, /await bloquearPagamento\(input\.pagamentoId, tx, trava\);/);
  const bloquear = svc.slice(svc.indexOf('async function bloquearPagamento('), svc.indexOf('async function validarContextoRecebimento('));
  assert.match(bloquear, /trava: TravaConfiguracaoRecebimento = "TOMAR"/);
  assert.match(bloquear, /if \(empresa && trava === "EXIGIR"\) await exigirTravaConfiguracao\(tx, empresa\);\n\s+else if \(empresa\) await travarConfiguracaoAgenda\(tx, empresa, \{ modo: "COMPARTILHADA", linha: "KEY_SHARE" \}\);/);
  // As demais entradas que bloqueiam o pagamento não mudam (modo padrão TOMAR).
  for (const chamada of ['bloquearPagamento(pagamentoId, tx);', 'bloquearPagamento(input.pagamentoId, tx);']) assert.ok(svc.includes(chamada), chamada);
});

/** Executor falso com um contrato assinado elegível; a versão traz `snapshot` (forma ausente = sem regra). */
function executorElegivel(snapshot: unknown) {
  return executorFalso((sql) => {
    if (/to_regclass/.test(sql)) return { rows: [{ existe: false }] };
    if (/FROM contrato_versoes/.test(sql)) return { rows: [{ id: 'v1', contrato_id: 'c1', numero_versao: 1, status: 'ASSINADA', snapshot }] };
    if (/FROM contratos/.test(sql)) return { rows: [{ id: 'c1', fechamento_id: pedido.fechamentoId, status: 'ASSINADO', versao_atual: 1 }] };
    if (/FROM pagamentos/.test(sql)) return { rows: [] };
    if (/FROM fechamentos/.test(sql)) return { rows: [{ id: pedido.fechamentoId, cliente_id: null, status: 'CONTRATO_ASSINADO', origem_fechamento: 'ATENDIMENTO_KIDMAIS' }] };
    if (/FROM auditoria WHERE acao/.test(sql)) return { rows: [] };
    if (/INSERT INTO auditoria/.test(sql)) return { rows: [{}] };
    return new Error('consulta inesperada: ' + sql.slice(0, 60));
  });
}

test('legado: festa anterior à referência fica FORA antes de derivar (forma sem regra), na listagem e sob a trava, sem escrita', async () => {
  const passada = { comercial: { valorFinalContrato: 100, formaPagamentoPretendida: null }, evento: { data: '2026-12-01' } };
  const lista = await plano.avaliarPlanoAutomatico(executorElegivel(passada).tx as never, pedido.fechamentoId, '2026-12-07', { festaPassadaForaDoEscopo: true });
  assert.deepEqual(lista.elegivel ? lista : [lista.elegivel, lista.motivo], [false, 'FESTA_PASSADA']);

  const f = executorElegivel(passada);
  const r = await plano.criarPlanoFinanceiroAutomatico(f.tx as never, { ...pedido, gatilho: 'ROTINA_LEGADO', autorizacao: 'registro-1', versaoId: 'v1' });
  assert.deepEqual(r.criado ? r : [r.motivo, r.auditada, r.auditoria], ['FESTA_PASSADA', false, 'NAO_SE_APLICA']);
  assert.equal(f.consultas.some((c) => /auditoria/.test(c.sql)), false, 'nenhuma escrita nem busca de auditoria');

  // Ganchos da assinatura não mudam: sem a opção, a mesma versão segue para a derivação e a recusa é auditada.
  const g = executorElegivel(passada);
  const warn = console.warn; console.warn = () => undefined;
  let gancho;
  try { gancho = await plano.criarPlanoFinanceiroAutomatico(g.tx as never, pedido); } finally { console.warn = warn; }
  assert.equal(gancho.criado, false);
  if (!gancho.criado) {
    assert.notEqual(gancho.motivo, 'FESTA_PASSADA');
    assert.equal(gancho.auditoria, 'CRIADA');
  }
  const semOpcao = await plano.avaliarPlanoAutomatico(executorElegivel(passada).tx as never, pedido.fechamentoId, '2026-12-07');
  assert.equal(semOpcao.elegivel, true);
});
