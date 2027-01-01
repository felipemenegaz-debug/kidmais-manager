/* eslint-disable @typescript-eslint/no-require-imports */
// Ordem da promoção de production (scripts/promocao-production-ordem.cjs): a ordem bate com o inventário aprovado (mesma
// ordem relativa, sem a 098), todo passo aponta para um aplicador que existe e aceita as flags declaradas — ou está entre os
// quatro que o outro lote entrega —, qualquer código diferente de 0 para a cadeia e o roteiro em docs/ é o gerado. Sem rede,
// sem banco e sem env: os aplicadores só são chamados sem RENDER, para provar que as flags são reconhecidas (recusa
// FORA_DO_RENDER antes de qualquer conexão).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const o = require('./promocao-production-ordem.cjs');

const raiz = path.resolve(__dirname, '..');
/** Os ÚNICOS aplicadores cuja ausência este teste aceita: são entregues pelo outro agente (102–103, 104–106, 107–108 e 109). */
const AUSENCIA_ACEITA_SO_DO_OUTRO_LOTE = Object.freeze(['scripts/migration-102-103-production.cjs', 'scripts/migration-104-106-production.cjs',
  'scripts/migration-107-108-production.cjs', 'scripts/migration-109-production.cjs']);
const PRIMEIRA = '089';
const existe = a => fs.existsSync(path.join(raiz, a));
const arquivoDe = p => (p.aplicador === 'generico' ? o.GENERICO : p.aplicador);
const ok = (lista, ate) => lista.slice(0, ate).map(x => ({...x, codigo: 0}));
const SEQUENCIA = o.PASSOS.flatMap(p => o.FASES.map(fase => ({id: p.id, fase})));

test('a ordem bate com approvedFiles do inventário: mesma ordem relativa a partir da 089, sem a 098; 099 e 105 já aplicadas', async () => {
  const {approvedFiles} = await import('./production/check-migrations.mjs');
  const inventario = approvedFiles.map(f => f.split('_')[1]);
  const daPromocao = inventario.slice(inventario.indexOf(PRIMEIRA));
  assert.equal(daPromocao[0], PRIMEIRA); assert.ok(!inventario.slice(0, inventario.indexOf(PRIMEIRA)).some(id => Number.parseInt(id, 10) >= 89));
  // Toda migration do inventário a partir da 089 aparece exatamente uma vez na ORDEM (aplicar, excluída ou já aplicada).
  const todas = o.ORDEM.flatMap(p => p.migrations);
  assert.deepEqual([...todas].sort(), [...daPromocao].sort()); assert.equal(new Set(todas).size, todas.length);
  // Fora da cadeia: só a 098 (excluída) e a 099/105 (já aplicadas), marcadas explicitamente e sem aplicador.
  const fora = o.ORDEM.filter(p => p.situacao !== 'APLICAR');
  assert.deepEqual(fora.map(p => [p.id, p.situacao, p.aplicador]), [['098', 'EXCLUIDA', null], ['099', 'JA_APLICADA', null], ['105', 'JA_APLICADA', null],
    ['129', 'PELO_REGISTRO', null], ['130', 'PELO_REGISTRO', null], ['131', 'PELO_REGISTRO', null], ['132', 'PELO_REGISTRO', null], ['133', 'PELO_REGISTRO', null], ['134', 'PELO_REGISTRO', null], ['135', 'PELO_REGISTRO', null], ['136', 'PELO_REGISTRO', null], ['138', 'PELO_REGISTRO', null], ['139', 'PELO_REGISTRO', null], ['140', 'PELO_REGISTRO', null], ['143', 'PELO_REGISTRO', null], ['144', 'PELO_REGISTRO', null], ['145', 'PELO_REGISTRO', null], ['147', 'PELO_REGISTRO', null], ['149', 'PELO_REGISTRO', null], ['150', 'PELO_REGISTRO', null], ['148', 'PELO_REGISTRO', null], ['151', 'PELO_REGISTRO', null], ['152', 'PELO_REGISTRO', null], ['153', 'PELO_REGISTRO', null], ['146', 'PELO_REGISTRO', null], ['154', 'PELO_REGISTRO', null], ['155', 'PELO_REGISTRO', null], ['156', 'PELO_REGISTRO', null], ['157', 'PELO_REGISTRO', null], ['158', 'PELO_REGISTRO', null], ['159', 'PELO_REGISTRO', null], ['160', 'PELO_REGISTRO', null], ['161', 'PELO_REGISTRO', null], ['162', 'PELO_REGISTRO', null], ['163', 'PELO_REGISTRO', null], ['164', 'PELO_REGISTRO', null], ['165', 'PELO_REGISTRO', null], ['167', 'PELO_REGISTRO', null], ['168', 'PELO_REGISTRO', null], ['169', 'PELO_REGISTRO', null], ['166', 'PELO_REGISTRO', null], ['170', 'PELO_REGISTRO', null], ['172', 'PELO_REGISTRO', null], ['171', 'PELO_REGISTRO', null], ['173', 'PELO_REGISTRO', null], ['177', 'PELO_REGISTRO', null], ['176', 'PELO_REGISTRO', null], ['178', 'PELO_REGISTRO', null], ['180', 'PELO_REGISTRO', null], ['175', 'PELO_REGISTRO', null], ['181', 'PELO_REGISTRO', null], ['182', 'PELO_REGISTRO', null], ['183', 'PELO_REGISTRO', null], ['185', 'PELO_REGISTRO', null], ['186', 'PELO_REGISTRO', null], ['187', 'PELO_REGISTRO', null], ['188', 'PELO_REGISTRO', null], ['189', 'PELO_REGISTRO', null], ['190', 'PELO_REGISTRO', null]]);
  for (const p of fora.filter(x => x.situacao === 'PELO_REGISTRO')) { assert.equal(p.registro, o.REGISTRO); assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-' + (p.id === '129' ? '129-bootstrap' : p.id) + '-autorizado'), p.id); }
  assert.match(fora[0].escopo, /nunca entra/); assert.match(fora[0].escopo, /a 102 e a 108 recusam/);
  // Os passos que rodam, achatados, são o inventário sem 098, 099 e 105, NA MESMA ORDEM.
  const executadas = o.PASSOS.flatMap(p => p.migrations);
  assert.deepEqual(executadas, daPromocao.filter(id => !['098', '099', '105', '129', '130', '131', '132', '133', '134', '135', '136', '138', '139', '140', '143', '144', '145', '147', '149', '150', '148', '151', '152', '153', '146', '154', '155', '156', '157', '158', '159', '160', '161', '162', '163', '164', '165', '167', '168', '169', '166', '170', '172', '171', '173', '177', '176', '178', '180', '175', '181', '182', '183', '185', '186', '187', '188', '189', '190'].includes(id)));
  assert.ok(!executadas.includes('098') && !o.PASSOS.some(p => /098/.test(p.id) || /098/.test(arquivoDe(p))));
  // A cadeia pedida, passo a passo.
  assert.deepEqual(o.PASSOS.map(p => p.id), ['089', '090', '091', '092-093', '094', '095', '096', '097', '100', '102-103', '104-106', '107-108', '109',
    '114', '112', '116', '117', '118', '120', '121', '110', '111', '115', '123', '122', '124', '125', '126', '127', '128']);
  assert.deepEqual(o.PASSOS.filter(p => p.aplicador === 'generico').map(p => p.id), ['120', '121', '110', '111', '115', '123', '124', '125', '126', '127', '128']);
  assert.deepEqual(o.PASSOS.filter(p => p.aplicador === 'generico').map(p => p.id), [...require('./migration-generico-production.cjs').IDS]);
  for (const p of o.ORDEM) { assert.ok(Object.isFrozen(p) && Object.isFrozen(p.migrations), p.id); assert.ok(typeof p.escopo === 'string' && p.escopo.length > 10, p.id); }
});

test('todo passo aponta para um aplicador que EXISTE, ou está na lista nomeada dos quatro que o outro lote entrega', () => {
  assert.deepEqual([...o.PENDENTES_DO_OUTRO_LOTE], [...AUSENCIA_ACEITA_SO_DO_OUTRO_LOTE]);
  const ausentes = [];
  for (const p of o.PASSOS) {
    const a = arquivoDe(p);
    assert.match(a, /^scripts\/migration-[0-9a-z-]+-production\.cjs$/, p.id);
    if (!existe(a)) { ausentes.push(a); assert.ok(AUSENCIA_ACEITA_SO_DO_OUTRO_LOTE.includes(a), `aplicador ausente fora do outro lote: ${a}`); }
    assert.equal(Boolean(p.outroLote), AUSENCIA_ACEITA_SO_DO_OUTRO_LOTE.includes(a), p.id);
  }
  assert.ok(ausentes.every(a => AUSENCIA_ACEITA_SO_DO_OUTRO_LOTE.includes(a)));
  // Os passos deste lote e os já existentes NÃO podem faltar.
  for (const id of ['089', '090', '091', '092-093', '094', '095', '096', '097', '100', '114', '112', '116', '117', '118', '120', '121', '110', '111', '115', '123', '122', '124', '125', '126', '127'])
    assert.ok(existe(arquivoDe(o.PASSOS.find(p => p.id === id))), id);
  assert.ok(existe(o.GENERICO));
  // Geradores de bloco citados existem.
  for (const p of o.PASSOS.filter(x => x.bloco)) assert.ok(existe(/^node (scripts\/[^ ]+)/.exec(p.bloco)[1]), p.id + ': ' + p.bloco);
});

test('as flags declaradas são as que o aplicador de produção reconhece: sem RENDER, recusa FORA_DO_RENDER (e não ARGUMENTOS_RECUSADOS), sem conectar', async () => {
  const Proibido = class { constructor() { assert.fail('não pode conectar'); } };
  for (const p of o.PASSOS.filter(x => existe(arquivoDe(x)))) {
    const aplicador = require(path.join(raiz, arquivoDe(p)));
    await assert.rejects(aplicador.principal(p.conferir.split(' '), {}, {Client: Proibido}), /FORA_DO_RENDER/, `${p.id} conferir`);
    // 118: o registro do backup tem formato próprio (PITR com horário recente), conferido antes do alvo.
    const backup = p.id === '118' ? `PITR ${new Date(Date.now() - 60000).toISOString().slice(0, 16)}Z ensaio` : 'dump 2026-11-12T03:00Z PITR';
    const extra = p.aposBackup ? ['--drenagem', 'web em manutencao 2026-11-12T03:00Z cron suspenso'] : [];
    await assert.rejects(aplicador.principal([...p.aplicar.split(' '), '--backup', backup, ...extra], {}, {Client: Proibido}), /FORA_DO_RENDER/, `${p.id} aplicar`);
    assert.equal(o.comando(p, 'CONFERIR'), `node ${arquivoDe(p)} ${p.conferir}`); assert.equal(o.comando(p, 'CONFERIR_DEPOIS'), o.comando(p, 'CONFERIR'));
    assert.equal(o.comando(p, 'APLICAR'), `node ${arquivoDe(p)} ${p.aplicar} --backup "<registro-do-backup>"${p.aposBackup ? ' ' + p.aposBackup : ''}`);
  }
  assert.throws(() => o.comando(o.PASSOS[0], 'DOWN'), /FASE_DESCONHECIDA/);
});

test('proximoPasso: começa no CONFERIR da 089, segue CONFERIR → APLICAR → CONFERIR_DEPOIS de cada passo e conclui só com tudo 0', () => {
  assert.deepEqual(o.FASES, ['CONFERIR', 'APLICAR', 'CONFERIR_DEPOIS']);
  const primeiro = o.proximoPasso([]);
  assert.equal(primeiro.acao, 'EXECUTAR'); assert.equal(primeiro.id, '089'); assert.equal(primeiro.fase, 'CONFERIR');
  assert.equal(primeiro.comando, 'node scripts/migration-089-production.cjs --conferir-089'); assert.deepEqual(o.proximoPasso(), primeiro);
  for (let n = 0; n < SEQUENCIA.length; n++) {
    const r = o.proximoPasso(ok(SEQUENCIA, n));
    assert.equal(r.acao, 'EXECUTAR'); assert.deepEqual({id: r.id, fase: r.fase}, SEQUENCIA[n]);
    assert.equal(r.exige !== undefined, r.fase === 'APLICAR', 'autorização e backup lembrados só no APLICAR');
  }
  assert.deepEqual(o.proximoPasso(ok(SEQUENCIA, SEQUENCIA.length)), {acao: 'CONCLUIDA', passos: o.PASSOS.length});
  // O 094 lembra o deploy do código novo antes do CONFERIR dele.
  const i094 = SEQUENCIA.findIndex(x => x.id === '094');
  assert.match(o.proximoPasso(ok(SEQUENCIA, i094)).exigeAntes, /código NOVO já implantado/);
  assert.equal(o.proximoPasso(ok(SEQUENCIA, i094 - 1)).exigeAntes, undefined);
  // O genérico recebe o id como argumento.
  const i120 = SEQUENCIA.findIndex(x => x.id === '120');
  assert.equal(o.proximoPasso(ok(SEQUENCIA, i120 + 1)).comando, 'node scripts/migration-generico-production.cjs --aplicar-autorizado 120 --backup "<registro-do-backup>"');
});

test('QUALQUER código diferente de 0 para a cadeia, em qualquer passo e fase; nunca devolve o passo seguinte', () => {
  for (let n = 0; n < SEQUENCIA.length; n++) {
    for (const codigo of [1, 2, 3, 4, 127, 143, -1, null, undefined, '0', '', true, false, 0.5, NaN]) {
      const r = o.proximoPasso([...ok(SEQUENCIA, n), {...SEQUENCIA[n], codigo}]);
      assert.equal(r.acao, 'PARAR', `${SEQUENCIA[n].id} ${SEQUENCIA[n].fase} ${String(codigo)}`); assert.equal(r.motivo, 'CODIGO_DIFERENTE_DE_ZERO');
      assert.deepEqual({id: r.id, fase: r.fase}, SEQUENCIA[n]); assert.ok(typeof r.significado === 'string' && r.significado.length > 0);
      // Mesmo que venham resultados 0 depois, a cadeia continua parada no primeiro diferente de 0.
      const depois = o.proximoPasso([...ok(SEQUENCIA, n), {...SEQUENCIA[n], codigo}, ...SEQUENCIA.slice(n + 1, n + 3).map(x => ({...x, codigo: 0}))]);
      assert.equal(depois.acao, 'PARAR'); assert.deepEqual({id: depois.id, fase: depois.fase}, SEQUENCIA[n]);
    }
  }
  const falha = o.proximoPasso([...ok(SEQUENCIA, 1), {...SEQUENCIA[1], codigo: 2}]);
  assert.match(falha.significado, /FALHA registrada/); assert.equal(falha.reconciliar, 'node scripts/migration-089-production.cjs --conferir-089');
  assert.match(o.proximoPasso([{...SEQUENCIA[0], codigo: 3}]).significado, /RECUSARIA/); assert.equal(o.proximoPasso([{...SEQUENCIA[0], codigo: 3}]).reconciliar, null);
  assert.match(o.proximoPasso([{...SEQUENCIA[0], codigo: 4}]).significado, /bloco de Shell/); assert.match(o.proximoPasso([{...SEQUENCIA[0], codigo: 9}]).significado, /desconhecido/);
});

test('entrada fora da sequência ou ilegível também para: passo ou fase pulados, repetidos, desconhecidos, a 098, resultados a mais', () => {
  const p = (lista, motivo) => { const r = o.proximoPasso(lista); assert.equal(r.acao, 'PARAR', JSON.stringify(lista).slice(0, 120)); assert.equal(r.motivo, motivo); return r; };
  p([{id: '090', fase: 'CONFERIR', codigo: 0}], 'FORA_DA_ORDEM');
  p([{id: '089', fase: 'APLICAR', codigo: 0}], 'FORA_DA_ORDEM');
  p([{...SEQUENCIA[0], codigo: 0}, {...SEQUENCIA[0], codigo: 0}], 'FORA_DA_ORDEM');
  p([...ok(SEQUENCIA, 3), {id: '091', fase: 'CONFERIR', codigo: 0}], 'FORA_DA_ORDEM');
  p([{id: '098', fase: 'CONFERIR', codigo: 0}], 'FORA_DA_ORDEM');
  p([{id: '099', fase: 'CONFERIR', codigo: 0}], 'FORA_DA_ORDEM');
  assert.deepEqual(p([{id: 'x', fase: 'CONFERIR', codigo: 0}], 'FORA_DA_ORDEM').esperado, {id: '089', fase: 'CONFERIR'});
  p([null], 'RESULTADOS_ILEGIVEIS'); p([0], 'RESULTADOS_ILEGIVEIS'); p('tudo certo', 'RESULTADOS_ILEGIVEIS'); p({}, 'RESULTADOS_ILEGIVEIS'); p(null, 'RESULTADOS_ILEGIVEIS');
  p([...ok(SEQUENCIA, SEQUENCIA.length), {id: '115', fase: 'CONFERIR', codigo: 0}], 'RESULTADO_ALEM_DA_CADEIA');
});

test('regra de volta: antes da 094 o deploy anterior basta; da 094 em diante, restaurar o backup ou corrigir para a frente', () => {
  assert.equal(o.PONTO_SEM_VOLTA_POR_DEPLOY, '094');
  assert.deepEqual(o.PASSOS.filter(p => o.volta(p.id) === 'DEPLOY_ANTERIOR').map(p => p.id), ['089', '090', '091', '092-093']);
  for (const p of o.PASSOS.slice(4)) assert.equal(o.volta(p.id), 'RESTAURAR_BACKUP_OU_CORRIGIR_PARA_A_FRENTE', p.id);
  assert.throws(() => o.volta('098'), /PASSO_DESCONHECIDO/);
  assert.equal(o.proximoPasso([]).volta, 'DEPLOY_ANTERIOR');
  assert.equal(o.proximoPasso([...ok(SEQUENCIA, 12), {...SEQUENCIA[12], codigo: 2}]).volta, 'RESTAURAR_BACKUP_OU_CORRIGIR_PARA_A_FRENTE');
});

test('módulo puro: não conecta, não lê env, não grava; o roteiro em docs/ é exatamente o texto gerado, sem promessa de execução', () => {
  const fonte = fs.readFileSync(path.join(__dirname, 'promocao-production-ordem.cjs'), 'utf8');
  assert.deepEqual([...fonte.matchAll(/require\('([^']+)'\)/g)].map(m => m[1]), ['node:assert/strict'], 'só o assert: nem pg, nem fs, nem rede');
  assert.doesNotMatch(fonte, /process\.env|DATABASE_URL|writeFile|child_process|fetch\(/);
  const doc = fs.readFileSync(path.join(raiz, 'docs/PROMOCAO_UNICA_PRODUCTION_20261112.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(doc, o.roteiro());
  assert.match(doc, /Isto é um roteiro, não uma autorização/); assert.match(doc, /Nada aqui foi executado em production nem em staging/);
  assert.match(doc, /Qualquer código de saída diferente de 0 para a cadeia/);
  for (const p of o.PASSOS) for (const fase of o.FASES) assert.ok(doc.includes('`' + o.comando(p, fase) + '`'), `${p.id} ${fase}`);
  assert.ok(doc.indexOf('### 1. 089') < doc.indexOf('### 5. 094') && doc.indexOf('### 5. 094') < doc.indexOf('### 23. 115') && doc.indexOf('### 23. 115') < doc.indexOf('### 24. 123') && doc.indexOf('### 24. 123') < doc.indexOf('### 25. 122') && doc.indexOf('### 25. 122') < doc.indexOf('### 26. 124') && doc.indexOf('### 26. 124') < doc.indexOf('### 27. 125'));
  assert.match(doc, /\| 098 \| EXCLUIDA \|/); assert.match(doc, /\| 099 \| JA_APLICADA \|/); assert.match(doc, /\| 105 \| JA_APLICADA \|/);
  assert.doesNotMatch(doc, /SENHA|postgres(ql)?:\/\/|dpg-/);
});

test('143 (Astra r1, P1): o passo e o roteiro dizem a sequência H-2a em todas as réplicas → 143 → H-2b e o piso de volta H-2a', () => {
  const p = o.ORDEM.find(x => x.id === '143');
  assert.ok(p, '143 na ordem');
  const texto = JSON.stringify(p);
  assert.match(texto, /SEQUÊNCIA: 1\) código H-2a LIVE em todas as réplicas \(web e worker\), nenhuma H-1 viva; 2\) a 143; 3\) só então a H-2b/);
  assert.match(texto, /PISO DE VOLTA depois da 143 = H-2a, nunca a H-1/);
  const linha = o.roteiro().split('\n').filter(l => l.includes('143'));
  assert.ok(linha.some(l => /SEQUÊNCIA/.test(l) && /PISO DE VOLTA/.test(l)), 'o roteiro gerado traz a sequência e o piso');
});

test('147 vai pelo registro e mantém o escopo, a antecessora e a autorização no roteiro', () => {
  assert.deepEqual(o.PENDENTES_SEM_APLICADOR, []);
  const p147 = o.ORDEM.find(p => p.id === '147');
  assert.deepEqual([p147.situacao, p147.aplicador, p147.registro], ['PELO_REGISTRO', null, o.REGISTRO]);
  assert.match(p147.escopo, /três tabelas novas: configurações, cursores e eventos/);
  assert.match(p147.escopo, /exige, no registro, a 145/);
  assert.ok(p147.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-147-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(p => p.migrations.includes('147')));
  assert.deepEqual(o.IDS_PELO_REGISTRO.slice(-39), [ '148', '151', '152', '153', '146', '154', '155', '156', '157', '158', '159', '160', '161', '162', '163', '164', '165', '167', '168', '169', '166', '170', '172', '171', '173', '177', '176', '178', '180', '175', '181', '182', '183', '185', '186', '187', '188', '189', '190']);
  assert.ok(o.roteiro().includes('| 147 | PELO_REGISTRO | Conversions API da Meta'));
});

test('148 vai pelo registro depois da 150, com os CHECKs NOT VALID e a validação como passo separado de Felipe', () => {
  const p148 = o.ORDEM.find(p => p.id === '148');
  assert.deepEqual([p148.situacao, p148.aplicador, p148.registro, p148.migrations], ['PELO_REGISTRO', null, o.REGISTRO, ['148']]);
  // Ordem de chegada do inventário: a 148 vem depois da 150, embora o nome a ponha entre a 147 e a 149; a 151, a 152, a 153, a 146, a 154, a 155, a 156, a 157, a 158, a 159, a 160, a 161, a 162, a 163, a 164, a 165, a 167, a 168, a 169, a 166, a 170, a 172, a 171, a 173, a 177, a 176, a 178, a 180 e a 175 vêm depois dela.
  assert.equal(o.ORDEM.at(-39), p148);
  assert.match(p148.escopo, /exige a 122 e a 126 e, no registro, a 150/);
  assert.match(p148.escopo, /NOT VALID/);
  assert.match(p148.escopo, /VALIDATE CONSTRAINT/); assert.match(p148.escopo, /decisão de Felipe/); assert.match(p148.escopo, /nenhum aplicador/);
  assert.ok(p148.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-148-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(p => p.migrations.includes('148')));
  assert.ok(o.roteiro().includes('| 148 | PELO_REGISTRO | follow-up comercial pelo MCP'));
});

test('151 vai pelo registro depois da 148, com as exigências e a trava de fechamentos no escopo', () => {
  const p151 = o.ORDEM.find(p => p.id === '151');
  assert.deepEqual([p151.situacao, p151.aplicador, p151.registro, p151.migrations], ['PELO_REGISTRO', null, o.REGISTRO, ['151']]);
  assert.equal(o.ORDEM.at(-38), p151);
  assert.match(p151.escopo, /exige a 043, a 053, a 061, a 078 e a 147 e, no registro, a 148/);
  assert.match(p151.escopo, /ACCESS EXCLUSIVE/); assert.match(p151.escopo, /padrão TABELA/);
  assert.ok(p151.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-151-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(p => p.migrations.includes('151')));
  assert.ok(o.roteiro().includes('| 151 | PELO_REGISTRO | fechamento negociado por link'));
});

test('152 vai pelo registro depois da 151 e exige a fila da 147', () => {
  const p152 = o.ORDEM.at(-37);
  assert.deepEqual([p152.id, p152.situacao, p152.aplicador, p152.registro], ['152', 'PELO_REGISTRO', null, o.REGISTRO]);
  assert.match(p152.escopo, /exige a 147 e, no registro, a 151/);
  assert.ok(!o.PASSOS.some(p => p.migrations.includes('152')));
});

test('153 vai pelo registro depois da 152, só cria a tabela de promoções', () => {
  const p153 = o.ORDEM.at(-36);
  assert.deepEqual([p153.id, p153.situacao, p153.aplicador, p153.registro, p153.migrations], ['153', 'PELO_REGISTRO', null, o.REGISTRO, ['153']]);
  assert.match(p153.escopo, /exige a 031 e, no registro, a 152/);
  assert.ok(p153.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-153-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(p => p.migrations.includes('153')));
  assert.ok(o.roteiro().includes('| 153 | PELO_REGISTRO | promoções de pagamento por empresa'));
});

test('146 vai pelo registro depois da 153 (ordem de chegada) e antes da 154, com a 150 como antecessora e as travas no escopo', () => {
  const p146 = o.ORDEM.find(p => p.id === '146');
  assert.deepEqual([p146.situacao, p146.aplicador, p146.registro, p146.migrations], ['PELO_REGISTRO', null, o.REGISTRO, ['146']]);
  assert.equal(o.ORDEM.at(-35), p146);
  assert.match(p146.escopo, /exige, no registro, a 150/); assert.match(p146.escopo, /SHARE UPDATE EXCLUSIVE/);
  assert.match(p146.escopo, /CONTRATO_RESERVA_AO_LIBERAR desligada/);
  assert.ok(p146.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-146-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(p => p.migrations.includes('146')));
  assert.ok(o.roteiro().includes('| 146 | PELO_REGISTRO | reserva do horário ao liberar o contrato'));
});

test('154 vai pelo registro depois da 146 (e antes da 155, da 156 e da 157), exige a 153 e é a sucessora de postcheck dela', () => {
  const p154 = o.ORDEM.at(-34);
  assert.deepEqual([p154.id, p154.situacao, p154.aplicador, p154.registro, p154.migrations], ['154', 'PELO_REGISTRO', null, o.REGISTRO, ['154']]);
  assert.match(p154.escopo, /exige, no registro, a 153/);
  assert.match(p154.escopo, /evidência vigente da 153 é o postcheck da 154/);
  assert.ok(p154.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-154-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(p => p.migrations.includes('154')));
  assert.ok(o.roteiro().includes('| 154 | PELO_REGISTRO | promoção como desconto no pacote'));
});

test('155 vai pelo registro depois da 146 e da 154 (antes da 156 e da 157), só cria a tabela dos sites da página embutida', () => {
  const p155 = o.ORDEM.at(-33);
  assert.deepEqual([p155.id, p155.situacao, p155.aplicador, p155.registro, p155.migrations], ['155', 'PELO_REGISTRO', null, o.REGISTRO, ['155']]);
  assert.match(p155.escopo, /exige a 031 e, no registro, a 146/);
  assert.ok(p155.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-155-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(p => p.migrations.includes('155')));
  assert.ok(o.roteiro().includes('| 155 | PELO_REGISTRO | sites onde o buffet embute a página pública'));
});

test('156 vai pelo registro depois da 155 (antes da 157) e exige a 154', () => {
  const p156 = o.ORDEM.at(-32);
  assert.deepEqual([p156.id, p156.situacao, p156.aplicador, p156.registro, p156.migrations], ['156', 'PELO_REGISTRO', null, o.REGISTRO, ['156']]);
  assert.match(p156.escopo, /exige, no registro, a 154, e a 123 e a 125 pelo precheck/);
  assert.ok(p156.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-156-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(p => p.migrations.includes('156')));
  assert.ok(o.roteiro().includes('| 156 | PELO_REGISTRO | área da família, várias festas do mesmo contratante'));
});

test('157 vai pelo registro depois da 155 (antes da 158), com as exigências da 055c/055d/061/064 e a trava no escopo', () => {
  const p157 = o.ORDEM.at(-31);
  assert.deepEqual([p157.id, p157.situacao, p157.aplicador, p157.registro, p157.migrations], ['157', 'PELO_REGISTRO', null, o.REGISTRO, ['157']]);
  assert.match(p157.escopo, /exige a 055c, a 055d, a 061 e a 064 e, no registro, a 155/);
  assert.match(p157.escopo, /ACCESS EXCLUSIVE/); assert.match(p157.escopo, /nenhuma linha muda/);
  assert.ok(p157.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-157-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(p => p.migrations.includes('157')));
  assert.ok(o.roteiro().includes('| 157 | PELO_REGISTRO | eliminação controlada da importação por IA'));
});

test('158 vai pelo registro (depois da 157), exige a 157 e diz a trava no escopo', () => {
  const p158 = o.ORDEM.at(-30);
  assert.deepEqual([p158.id, p158.situacao, p158.aplicador, p158.registro, p158.migrations], ['158', 'PELO_REGISTRO', null, o.REGISTRO, ['158']]);
  assert.match(p158.escopo, /exige, no registro, a 157/);
  assert.match(p158.escopo, /ACCESS EXCLUSIVE em ia_importacoes/); assert.match(p158.escopo, /nenhuma linha muda/);
  assert.ok(p158.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-158-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(p => p.migrations.includes('158')));
  assert.ok(o.roteiro().includes('| 158 | PELO_REGISTRO | eliminação da leitura revisada da importação concluída'));
});

test('159 exige o registro depois da 158 e declara a trava na tabela de contatos', () => {
  const p = o.ORDEM.at(-29);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['159', 'PELO_REGISTRO', null, o.REGISTRO, ['159']]);
  assert.match(p.escopo, /085, a 122 e, no registro, a 158/);
  assert.match(p.escopo, /ACCESS EXCLUSIVE em marketing_contatos/);
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('159')));
});

test('160 exige o registro depois da 159 e declara as travas da área da família', () => {
  const p = o.ORDEM.at(-28);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['160', 'PELO_REGISTRO', null, o.REGISTRO, ['160']]);
  assert.match(p.escopo, /123 e a 125 e, no registro, a 159/);
  assert.match(p.escopo, /ACCESS EXCLUSIVE em area_familia_eventos/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.ok(p.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-160-autorizado --backup "<registro-do-backup>" --portao-160 "<registro da conferência do deploy>"`));
  assert.match(p.escopo, /PORTÃO DE DEPLOY/); assert.match(p.escopo, /SEQUÊNCIA: 1\) código com a assinatura da 160/);
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('160')));
});

test('161 exige o registro depois da 160 e declara a trava em clientes', () => {
  const p = o.ORDEM.at(-27);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['161', 'PELO_REGISTRO', null, o.REGISTRO, ['161']]);
  assert.match(p.escopo, /Exige a 123, a 125 e a 156 e, no registro, a 160/);
  assert.match(p.escopo, /SHARE ROW EXCLUSIVE em clientes/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.ok(p.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-161-autorizado --backup "<registro-do-backup>" --portao-161 "<registro da conferência do deploy>"`));
  assert.match(p.escopo, /PORTÃO DE DEPLOY/); assert.match(p.escopo, /SEQUÊNCIA: 1\) código com o inventário da 161/); assert.match(p.escopo, /PISO DE VOLTA/);
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('161')));
});
test('162 exige o registro depois da 160 e declara a trava em marketing_atribuicoes', () => {
  const p = o.ORDEM.at(-26);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['162', 'PELO_REGISTRO', null, o.REGISTRO, ['162']]);
  assert.match(p.escopo, /a 080 e a 085 e, no registro, a 160/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.match(p.escopo, /ACCESS EXCLUSIVE em marketing_atribuicoes/);
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('162')));
});
test('164 exige o registro depois da 162 e declara a trava em contrato_documentos', () => {
  const p = o.ORDEM.at(-24);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['164', 'PELO_REGISTRO', null, o.REGISTRO, ['164']]);
  assert.match(p.escopo, /exige a 013 e, no registro, a 162/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.match(p.escopo, /ACCESS EXCLUSIVE em contrato_documentos/);
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('164')));
});

test('165 exige o registro depois da 163, sem portão e sem trava de tabela', () => {
  const p = o.ORDEM.at(-23);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['165', 'PELO_REGISTRO', null, o.REGISTRO, ['165']]);
  assert.match(p.escopo, /no registro, a 163 \(independente da 161, da 162 e da 164\)/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.match(p.escopo, /sem portão de deploy/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-165-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('165')));
});

test('163 exige o registro depois da 160, com o portão do conjunto da Festa', () => {
  const p = o.ORDEM.find(x => x.id === '163');
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['163', 'PELO_REGISTRO', null, o.REGISTRO, ['163']]);
  assert.match(p.escopo, /no registro, a 160 \(independente da 161 e da 162\)/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.ok(p.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-163-autorizado --backup "<registro-do-backup>" --portao-163 "<registro da conferência do deploy>"`));
  assert.match(p.escopo, /PORTÃO DE DEPLOY/); assert.match(p.escopo, /SEQUÊNCIA: 1\) código com o conjunto 163/); assert.match(p.escopo, /PISO DE VOLTA/);
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('163')));
});

test('SEM_APLICADOR sintética: bloqueio visível em cada EXECUTAR, no roteiro e ao fim da cadeia', () => {
  const pendente = o.semAplicador('999', 'migration sintética');
  const ordem = [...o.ORDEM, pendente];
  assert.deepEqual([pendente.situacao, pendente.aplicador, pendente.registro], ['SEM_APLICADOR', null, undefined]);
  for (let n = 0; n < SEQUENCIA.length; n++) assert.deepEqual(o.proximoPasso(ok(SEQUENCIA, n), ordem).pendentesSemAplicador, ['999'], 'EXECUTAR ' + n);
  assert.deepEqual(o.proximoPasso(ok(SEQUENCIA, SEQUENCIA.length), ordem), {acao: 'PARAR', motivo: 'MIGRATION_SEM_APLICADOR',
    passos: o.PASSOS.length, pendentes: ['999'], significado: 'migration(s) 999 sem aplicador de production: a promoção NÃO está completa'});
  const r = o.roteiro(ordem);
  assert.ok(r.includes('**SEM_APLICADOR** (999)')); assert.ok(r.includes('**não termina CONCLUIDA**'));
  assert.ok(r.includes('| 999 | SEM_APLICADOR | migration sintética'));
  const regraRegistro = r.split('\n').find(l => l.startsWith('- As PELO_REGISTRO ('));
  assert.ok(regraRegistro.includes(`(${o.IDS_PELO_REGISTRO.join(', ')})`) && !/\b999\b/.test(regraRegistro));
});

test('167 exige o registro depois da 165, sem portão e sem trava de tabela existente', () => {
  const p = o.ORDEM.at(-22);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['167', 'PELO_REGISTRO', null, o.REGISTRO, ['167']]);
  assert.match(p.escopo, /no registro, a 165 \(independente da 166, de outra frente\)/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.match(p.escopo, /EQUIPE_ENABLED/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-167-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('167')));
});

test('168 exige o registro depois da 167, sem portão, com o escopo real nas tabelas existentes (r5)', () => {
  const p = o.ORDEM.at(-21);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['168', 'PELO_REGISTRO', null, o.REGISTRO, ['168']]);
  assert.match(p.escopo, /no registro, a 167/); assert.match(p.escopo, /nenhuma linha muda/);
  // r5 (P2 do Astra): o roteiro diz o que a 168 faz em tabelas que já existem, com as travas que ela segura.
  assert.doesNotMatch(p.escopo, /só cria tabelas novas|sem mudar tabela existente/);
  assert.match(p.escopo, /quatro gatilhos/);
  for (const t of ['contrato_fluxos', 'fechamentos', 'festa_vagas', 'festa_designacoes']) assert.ok(p.escopo.includes(t), t);
  assert.match(p.escopo, /kidmais168_designacoes_aceite_uk/);
  assert.match(p.escopo, /ACCESS EXCLUSIVE em festa_designacoes/);
  assert.match(p.escopo, /SHARE ROW EXCLUSIVE em contrato_fluxos, fechamentos e festa_vagas/);
  assert.match(p.escopo, /sem CONCURRENTLY/);
  const generico = require('./migration-generico-production.cjs');
  assert.match(generico.MIGRATIONS['168'].escopo, /ACCESS EXCLUSIVE \(ADD CONSTRAINT UNIQUE com o índice criado na hora, sem CONCURRENTLY/);
  assert.match(p.escopo, /EQUIPE_ENABLED/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-168-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('168')));
});

test('169 exige o registro depois da 168, sem portão, com a extensão e a chave única de pacotes no escopo', () => {
  const p = o.ORDEM.at(-20);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['169', 'PELO_REGISTRO', null, o.REGISTRO, ['169']]);
  assert.match(p.escopo, /exige a 167 e, no registro, a 168/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.match(p.escopo, /btree_gist/); assert.match(p.escopo, /kidmais169_pacotes_empresa_id_uk/);
  assert.match(p.escopo, /ACCESS EXCLUSIVE em pacotes/); assert.match(p.escopo, /sem CONCURRENTLY/);
  assert.match(p.escopo, /EQUIPE_ENABLED/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-169-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('169')));
});

test('166 chegou depois da 169: exige o registro depois dela e declara as travas das tabelas financeiras', () => {
  const p = o.ORDEM.at(-19);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['166', 'PELO_REGISTRO', null, o.REGISTRO, ['166']]);
  assert.match(p.escopo, /exige a 013 e a 015 e, no registro, a 169/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.match(p.escopo, /independente da 167, da 168 e da 169/);
  assert.match(p.escopo, /travas fortes nas tabelas financeiras/);
  assert.ok(p.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-166-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('166')));
});

test('170 chegou depois da 166: exige o registro depois dela, sem portão, só troca o CHECK de tipos do histórico da equipe', () => {
  const p = o.ORDEM.at(-18);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['170', 'PELO_REGISTRO', null, o.REGISTRO, ['170']]);
  assert.match(p.escopo, /exige a 167 e a 169 e, no registro, a 166/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.match(p.escopo, /chegou depois da 166 \(ordem de chegada\) e é independente dela/);
  assert.match(p.escopo, /kidmais167_eventos_tipo_check/); assert.match(p.escopo, /SUGESTAO_APLICADA/); assert.match(p.escopo, /ACCESS EXCLUSIVE/);
  assert.match(p.escopo, /EQUIPE_ENABLED/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-170-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('170')));
});

test('172 segue a 170 no registro, sem portão: três tabelas novas dos fornecedores da festa, sem mudar tabela existente', () => {
  const p = o.ORDEM.at(-17);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['172', 'PELO_REGISTRO', null, o.REGISTRO, ['172']]);
  assert.match(p.escopo, /exige a 009, a 013, a 016 e a 043 e, no registro, a 170/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.match(p.escopo, /fornecedores, festa_fornecimentos e fornecedor_eventos/); assert.match(p.escopo, /sem conta a pagar/);
  assert.match(p.escopo, /EQUIPE_ENABLED/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-172-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('172')));
});

test('171 chegou depois da 172: exige o registro depois dela, sem portão, só cria as cinco tabelas do aplicativo do freelancer', () => {
  const p = o.ORDEM.at(-16);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['171', 'PELO_REGISTRO', null, o.REGISTRO, ['171']]);
  assert.match(p.escopo, /exige a 167 e, no registro, a 172/); assert.match(p.escopo, /nenhuma linha existente muda/);
  for (const t of ['equipe_pessoas', 'equipe_app_links', 'equipe_pessoa_vinculos', 'equipe_app_sessoes', 'equipe_app_eventos']) assert.ok(p.escopo.includes(t), t);
  assert.match(p.escopo, /SHARE ROW EXCLUSIVE em prestadores e usuarios_administrativos/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(`${o.REGISTRO} --ambiente production --aplicar-171-autorizado --backup "<registro-do-backup>" (o genérico recusa)`));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('171')));
});

test('173 revisões do WhatsApp só pelo registro depois da 171', () => {
  const p = o.ORDEM.at(-15);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['173', 'PELO_REGISTRO', null, o.REGISTRO, ['173']]);
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('173')));
});

test('177 segue a 173 no registro, sem portão: só a coluna da opção de somar o Pix ao desconto do dia', () => {
  const p = o.ORDEM.at(-14);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['177', 'PELO_REGISTRO', null, o.REGISTRO, ['177']]);
  assert.match(p.escopo, /exige a 077 e, no registro, a 173/); assert.match(p.escopo, /nenhuma linha muda/); assert.match(p.escopo, /nenhum buffet é ligado/);
  assert.match(p.escopo, /ACCESS EXCLUSIVE só durante o ALTER/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-177-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('177')));
});

test('176 segue a 177 no registro, sem portão: tabela nova do prazo e coluna anulável em contrato_versoes', () => {
  const p = o.ORDEM.at(-13);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['176', 'PELO_REGISTRO', null, o.REGISTRO, ['176']]);
  assert.match(p.escopo, /exige a 009, a 013 e a 031 e, no registro, a 177/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.match(p.escopo, /ACCESS EXCLUSIVE em contrato_versoes/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-176-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('176')));
});

test('178 tem a 171 como antecessora no registro e não depende da 176: sem portão, só cria as três tabelas do cadastro pelo aplicativo', () => {
  const p = o.ORDEM.at(-12);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['178', 'PELO_REGISTRO', null, o.REGISTRO, ['178']]);
  for (const t of ['equipe_cadastro_codigos', 'equipe_cadastro_pedidos', 'equipe_pessoa_enderecos']) assert.ok(p.escopo.includes(t), t);
  assert.match(p.escopo, /exige a 167 e a 171, e não a 176/); assert.match(p.escopo, /nenhuma linha existente muda/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('178')));
});

test('180 chegou depois da 178 e exige a 168 e a 171: sem portão, só cria as três tabelas do histórico', () => {
  const p = o.ORDEM.at(-11);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['180', 'PELO_REGISTRO', null, o.REGISTRO, ['180']]);
  for (const t of ['equipe_historico_inicio', 'equipe_escala_fatos', 'equipe_escala_fato_eventos']) assert.ok(p.escopo.includes(t), t);
  assert.match(p.escopo, /exige a 168 e a 171/); assert.match(p.escopo, /nenhuma linha existente muda/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('180')));
});

test('175 segue a 180 no registro, sem portão: chamada em lote nas tabelas da 168, sem mudar linha', () => {
  const p = o.ORDEM.at(-10);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['175', 'PELO_REGISTRO', null, o.REGISTRO, ['175']]);
  assert.match(p.escopo, /exige a 168 e, no registro, a 180/); assert.match(p.escopo, /nenhuma linha muda/);
  assert.match(p.escopo, /ACCESS EXCLUSIVE/); assert.match(p.escopo, /ESPERA/); assert.match(p.escopo, /503/);
  assert.match(p.escopo, /EQUIPE_ENABLED/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-175-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('175')));
});

test('181 segue a 175 no registro, sem portão: só os CHECKs de origem da 168, sem mudar linha', () => {
  const p = o.ORDEM.at(-9);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['181', 'PELO_REGISTRO', null, o.REGISTRO, ['181']]);
  assert.match(p.escopo, /exige a 168 e a 171 e, no registro, a 175/); assert.match(p.escopo, /nenhuma coluna, índice, função, gatilho ou linha muda/);
  assert.match(p.escopo, /SESSAO_APP/); assert.match(p.escopo, /503/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-181-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('181')));
});

test('182 segue a 181 no registro, sem portão: só o CHECK de minuto cheio em festa_vagas, sem mudar linha', () => {
  const p = o.ORDEM.at(-8);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['182', 'PELO_REGISTRO', null, o.REGISTRO, ['182']]);
  assert.match(p.escopo, /exige a 167 e, no registro, a 181/); assert.match(p.escopo, /nenhuma coluna, índice, função, gatilho ou linha muda/);
  assert.match(p.escopo, /kidmais182_vagas_minuto_check/); assert.match(p.escopo, /sem corrigir nada/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-182-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('182')));
});

test('183 segue a 182 no registro, sem portão: colunas e CHECKs do aplicativo do freelancer, sem mudar linha', () => {
  const p = o.ORDEM.at(-7);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['183', 'PELO_REGISTRO', null, o.REGISTRO, ['183']]);
  assert.match(p.escopo, /exige a 171 e a 181 e, no registro, a 182/); assert.match(p.escopo, /nenhuma linha, índice, função ou gatilho muda/);
  assert.match(p.escopo, /ACCESS EXCLUSIVE/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-183-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('183')));
});

test('185 segue a 170 no registro, sem portão e sem depender do aplicativo: só o autor do evento da limpeza por prazo, sem mudar linha', () => {
  const p = o.ORDEM.at(-6);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['185', 'PELO_REGISTRO', null, o.REGISTRO, ['185']]);
  assert.match(p.escopo, /exige a 167 e a 170 e, no registro, a 170/); assert.match(p.escopo, /nenhuma linha, índice, função ou gatilho muda/);
  assert.match(p.escopo, /EQUIPE_LIMPEZA_PRAZO, desligada por padrão/); assert.match(p.escopo, /ACCESS EXCLUSIVE/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-185-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('185')));
});

test('186 segue a 151 no registro, sem portão: só a tabela nova das opções da proposta, sem mudar linha', () => {
  const p = o.ORDEM.at(-5);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['186', 'PELO_REGISTRO', null, o.REGISTRO, ['186']]);
  assert.match(p.escopo, /exige a 151 e, no registro, a 151/); assert.match(p.escopo, /ganha só um índice único, alvo da ligação, e nenhuma coluna, função, gatilho ou linha existente muda/);
  assert.match(p.escopo, /ORCAMENTO_OPCOES_ENABLED, desligada por padrão/); assert.match(p.escopo, /SHARE ROW EXCLUSIVE/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-186-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('186')));
});

test('187 segue a 185 no registro, sem portão: só as três tabelas novas da porta da festa, sem mudar linha', () => {
  const p = o.ORDEM.at(-4);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['187', 'PELO_REGISTRO', null, o.REGISTRO, ['187']]);
  assert.match(p.escopo, /exige a 016, a 056, a 073 e a 074 e, no registro, a 185/); assert.match(p.escopo, /nenhuma tabela, coluna, função, gatilho ou linha existente muda/);
  assert.match(p.escopo, /PORTA_FESTA_ENABLED, desligada por padrão/); assert.match(p.escopo, /SHARE ROW EXCLUSIVE/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-187-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('187')));
});

test('188 segue a 187 no registro, sem portão: só as duas tabelas novas dos lembretes, sem mudar linha', () => {
  const p = o.ORDEM.at(-3);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['188', 'PELO_REGISTRO', null, o.REGISTRO, ['188']]);
  assert.match(p.escopo, /exige a 016, as parcelas e a 166 e, no registro, a 187/); assert.match(p.escopo, /nenhuma tabela, coluna, função, gatilho ou linha existente muda/);
  assert.match(p.escopo, /LEMBRETES_ENABLED, desligada por padrão/); assert.match(p.escopo, /nada é enviado/); assert.match(p.escopo, /SHARE ROW EXCLUSIVE/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-188-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('188')));
});

test('189 segue a 147 no registro, sem portão: cinco tabelas novas da visita e uma chave em oportunidades_acoes, sem mudar linha', () => {
  const p = o.ORDEM.at(-2);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['189', 'PELO_REGISTRO', null, o.REGISTRO, ['189']]);
  assert.match(p.escopo, /exige a 043, a 085, a 122 e a 147 e, no registro, a 147/); assert.match(p.escopo, /oportunidades_acoes ganha só a UNIQUE \(empresa_id, id\).*nenhuma coluna, função, gatilho ou linha existente muda/);
  assert.match(p.escopo, /VISITAS_ENABLED, desligada por padrão/); assert.match(p.escopo, /SHARE ROW EXCLUSIVE/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-189-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('189')));
});

test('190 segue a 187 no registro, sem portão: só a tabela nova da conferência da festa, sem mudar linha', () => {
  const p = o.ORDEM.at(-1);
  assert.deepEqual([p.id, p.situacao, p.aplicador, p.registro, p.migrations], ['190', 'PELO_REGISTRO', null, o.REGISTRO, ['190']]);
  assert.match(p.escopo, /exige a 120 e a 187 e, no registro, a 187/); assert.match(p.escopo, /nenhuma tabela, coluna, função, gatilho ou linha existente muda/);
  assert.match(p.escopo, /PORTA_FESTA_ENABLED, desligada por padrão/); assert.match(p.escopo, /SHARE ROW EXCLUSIVE/); assert.doesNotMatch(p.escopo, /--portao/);
  assert.ok(p.escopo.includes(o.REGISTRO + ' --ambiente production --aplicar-190-autorizado --backup "<registro-do-backup>" (o genérico recusa)'));
  assert.ok(!o.PASSOS.some(passo => passo.migrations.includes('190')));
});
