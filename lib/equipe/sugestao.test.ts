import test from 'node:test';
import assert from 'node:assert/strict';
import type { Regra } from './regra-calculo.ts';
import { abreviarRotulos, type EntradaDaFesta, compararSugestao, conferirSelecao, entradaDoSnapshot, MAX_VAGAS_LOTE, mesmaPrevia, previaDe, reciboDoLote, sugestaoDaFesta, tamanhoJsonbTexto, LIMITE_RECIBO_BYTES } from './sugestao.ts';

/** M02-F1c.2: comparação pura da regra com as vagas abertas, a mesma no detalhe, na lista e na confirmação. */
const P = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const regra: Regra = {
  pacoteId: P,
  funcoes: [
    { chave: 'monitor', rotulo: 'Monitor', minutosAntes: 60, minutosDepois: 30, valorCentavos: 15000 },
    { chave: 'garçom', rotulo: 'Garçom', minutosAntes: 0, minutosDepois: 0, valorCentavos: null },
    { chave: 'vigia', rotulo: 'Vigia', minutosAntes: 720, minutosDepois: 720, valorCentavos: null },
  ],
  faixas: [{ de: 1, ate: 50, quantidades: [{ chave: 'monitor', quantidade: 2 }, { chave: 'garçom', quantidade: 1 }, { chave: 'vigia', quantidade: 1 }] }],
};
const festa = { pacoteId: P, convidados: 40, data: '2028-03-05', horaInicio: '14:00', horaFim: '18:00' };

test('entrada: pacote por id canônico, convidados (nunca os faturados), data e horários do evento', () => {
  const e = entradaDoSnapshot({ evento: { pacote: { id: P.toUpperCase(), nome: 'X' }, convidados: 40, convidadosFaturados: 90, data: '2028-03-05T00:00:00', horarioInicio: '14:00', horarioFim: '18:00:00' } });
  assert.deepEqual(e, { pacoteId: P, convidados: 40, data: '2028-03-05', horaInicio: '14:00', horaFim: '18:00' });
  assert.equal(entradaDoSnapshot({ evento: { pacote: { codigo: 'COMPLETA', nome: 'Completa' }, convidados: 40 } }).pacoteId, null, 'snapshot antigo sem id');
  assert.equal(entradaDoSnapshot({ evento: { pacote: { id: 'abc' } } }).pacoteId, null);
  assert.equal(entradaDoSnapshot({ evento: { pacote: { id: P }, convidadosFaturados: 90 } }).convidados, null, 'faturados não contam');
  assert.equal(entradaDoSnapshot({ evento: { convidados: '35' } }).convidados, 35);
  assert.equal(entradaDoSnapshot(JSON.parse('{"evento":{"convidados":40.0}}')).convidados, 40, 'r2 (P3-4): número 40.0 do jsonb');
  assert.equal(entradaDoSnapshot({ evento: { convidados: '40.0' } }).convidados, null, 'r2 (P3-4): texto "40.0" não é inteiro');
  for (const c of [-1, 2.5, 'muitos', null, '']) assert.equal(entradaDoSnapshot({ evento: { convidados: c } }).convidados, null);
  assert.deepEqual(entradaDoSnapshot(null), { pacoteId: null, convidados: null, data: null, horaInicio: null, horaFim: null });
});

test('comparação: faltam, sobram, iguais, por função normalizada; ajustes não entram no que falta', () => {
  const s = sugestaoDaFesta(festa, regra, [{ funcao: '  MONITOR ', temTitular: true }, { funcao: 'Garçom', temTitular: false }, { funcao: 'garçom', temTitular: true }, { funcao: 'Cozinha', temTitular: false }]);
  assert.ok(s.ok);
  const [m, g, v] = s.funcoes;
  assert.deepEqual([m.chave, m.exigidas, m.abertas, m.faltam, m.sobram, m.titularesFaltando], ['monitor', 2, 1, 1, 0, 0]);
  assert.deepEqual([g.chave, g.exigidas, g.abertas, g.faltam, g.sobram], ['garçom', 1, 2, 0, 1]);
  assert.equal(v.ajuste?.motivo, 'TURNO_LONGO'); assert.equal(v.entrada, null); assert.equal(v.faltam, 1);
  assert.equal(s.faltam, 1, 'o vigia (ajuste) não entra no que pode ser criado');
  // r2 (P2-2 do Astra): a Cozinha só existe nas vagas da festa; são duas sobras (Garçom e Cozinha), não uma.
  assert.equal(s.sobram, 2); assert.equal(s.ajustes, 1); assert.equal(s.faltamAjuste, 1);
  const c = s.funcoes[3];
  assert.deepEqual([c.chave, c.rotulo, c.exigidas, c.abertas, c.faltam, c.sobram, c.titularesFaltando, c.soNaFesta, c.entrada, c.ajuste],
    ['cozinha', 'Cozinha', 0, 1, 0, 1, 0, true, null, null]);
  assert.equal(s.funcoes.length, 4);
  assert.equal(m.foraDoHorario, true, 'folga antes do início = fora do horário (aviso da F1)');
  assert.equal(g.foraDoHorario, false);
  assert.deepEqual(m.entrada, { data: '2028-03-05', horaInicio: '13:00', horaFim: '18:30' });
  assert.deepEqual(previaDe(s), [{ chave: 'monitor', faltam: 1 }, { chave: 'garçom', faltam: 0 }]);
});

test('r2 (P2-2): função só na festa, por chave normalizada, rótulo da vaga, fora da prévia e da seleção', () => {
  const s = sugestaoDaFesta(festa, regra, [{ funcao: ' Recepção  Bilingue ', temTitular: true }, { funcao: 'recepção bilingue', temTitular: false },
    { funcao: 'MONITOR', temTitular: false }]);
  assert.ok(s.ok);
  const so = s.funcoes.filter((f) => f.soNaFesta);
  assert.equal(so.length, 1, 'as duas grafias são a mesma função');
  assert.deepEqual([so[0].chave, so[0].rotulo, so[0].exigidas, so[0].abertas, so[0].sobram, so[0].faltam], ['recepção bilingue', 'Recepção Bilingue', 0, 2, 2, 0]);
  assert.equal(s.sobram, 2);
  assert.equal(s.funcoes.filter((f) => f.chave === 'monitor').length, 1, 'função da faixa não vira linha "só na festa"');
  assert.ok(!previaDe(s).some((p) => p.chave === 'recepção bilingue'), 'fora da prévia (outra tela criar vaga dela não muda a prévia)');
  assert.equal(conferirSelecao(s, [{ chave: 'recepção bilingue', quantidade: 0 }]), null, 'nunca entra na seleção');
});

test('r2 (P2-4): faltantes que dependem de ajuste de folga são contados à parte', () => {
  const r2: Regra = { ...regra, faixas: [{ de: 1, ate: 50, quantidades: [{ chave: 'monitor', quantidade: 1 }, { chave: 'vigia', quantidade: 2 }] }] };
  const s = sugestaoDaFesta(festa, r2, [{ funcao: 'Monitor', temTitular: true }]);
  assert.ok(s.ok);
  assert.deepEqual([s.faltam, s.faltamAjuste, s.ajustes], [0, 2, 1]);
});

test('dois Monitores com duas vagas e um titular: nada a criar, um titular faltando', () => {
  const s = sugestaoDaFesta(festa, { ...regra, faixas: [{ de: 1, ate: 50, quantidades: [{ chave: 'monitor', quantidade: 2 }] }] },
    [{ funcao: 'Monitor', temTitular: true }, { funcao: 'Monitor', temTitular: false }]);
  assert.ok(s.ok);
  assert.equal(s.faltam, 0); assert.equal(s.titularesFaltando, 1); assert.equal(s.funcoes[0].faltam, 0);
});

test('motivos sem sugestão, cada um distinto', () => {
  const motivo = (e: Partial<EntradaDaFesta>, r: Regra | null = regra) => { const s = sugestaoDaFesta({ ...festa, ...e }, r, []); return s.ok ? 'ok' : s.motivo; };
  assert.equal(motivo({ pacoteId: null }), 'PACOTE_NAO_IDENTIFICADO');
  assert.equal(motivo({}, null), 'SEM_REGRA');
  assert.equal(motivo({ convidados: null }), 'CONVIDADOS_NAO_INFORMADOS');
  assert.equal(motivo({ convidados: 51 }), 'FORA_DAS_FAIXAS');
  assert.equal(motivo({ horaInicio: null }), 'HORARIO_NAO_INFORMADO');
  assert.equal(motivo({ horaFim: '14:00' }), 'HORARIO_SEM_DURACAO');
  assert.equal(compararSugestao({ ok: false, motivo: 'SEM_REGRA', mensagem: 'x' }, []).ok, false);
});

test('prévia e seleção: mesma prévia em qualquer ordem; seleção até o que falta, sem repetir, zero permitido', () => {
  assert.ok(mesmaPrevia([{ chave: 'b', faltam: 0 }, { chave: 'a', faltam: 2 }], [{ chave: 'a', faltam: 2 }, { chave: 'b', faltam: 0 }]));
  assert.ok(!mesmaPrevia([{ chave: 'a', faltam: 2 }], [{ chave: 'a', faltam: 1 }]), 'outra tela criou uma vaga');
  assert.ok(!mesmaPrevia([{ chave: 'a', faltam: 2 }], [{ chave: 'a', faltam: 2 }, { chave: 'b', faltam: 1 }]), 'regra ganhou função');
  assert.ok(!mesmaPrevia([{ chave: 'a', faltam: 2 }, { chave: 'a', faltam: 2 }], [{ chave: 'a', faltam: 2 }, { chave: 'b', faltam: 2 }]));
  const s = sugestaoDaFesta(festa, regra, []);
  assert.ok(s.ok); assert.equal(s.faltam, 3);
  assert.deepEqual(conferirSelecao(s, [{ chave: 'monitor', quantidade: 1 }])?.total, 1, 'menos que o déficit');
  assert.deepEqual(conferirSelecao(s, [])?.total, 0, 'zero criações');
  assert.equal(conferirSelecao(s, [{ chave: 'monitor', quantidade: 3 }]), null, 'mais que o que falta');
  assert.equal(conferirSelecao(s, [{ chave: 'vigia', quantidade: 1 }]), null, 'função que pede ajuste nunca é criada');
  assert.equal(conferirSelecao(s, [{ chave: 'cozinha', quantidade: 1 }]), null);
  assert.equal(conferirSelecao(s, [{ chave: 'monitor', quantidade: 1 }, { chave: 'monitor', quantidade: 1 }]), null, 'chave repetida');
  assert.equal(conferirSelecao(s, [{ chave: 'monitor', quantidade: -1 }]), null);
  const grande = sugestaoDaFesta(festa, { ...regra, faixas: [{ de: 1, ate: 50, quantidades: [{ chave: 'monitor', quantidade: 99 }] }] }, []);
  assert.equal(conferirSelecao(grande, [{ chave: 'monitor', quantidade: MAX_VAGAS_LOTE + 1 }]), null, 'teto do lote');
  assert.equal(conferirSelecao(grande, [{ chave: 'monitor', quantidade: MAX_VAGAS_LOTE }])?.total, MAX_VAGAS_LOTE);
});

test('r2 (P2-1 do Astra): recibo do lote cabe no CHECK da 167 no lote máximo (60 vagas, 20 funções, rótulos multibyte), sem perder o resultado', () => {
  const ids = Array.from({ length: 60 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  const base = { regraId: 'ffffffff-ffff-4fff-8fff-ffffffffffff', regraRevisao: 2147483647, faixa: { de: 1, ate: 100000 }, convidados: 100000, avisos: ['FORA_DO_HORARIO', 'CONFLITO'], vagaIds: ids };
  // Pior caso por caractere: 4 bytes (emoji) e 6 bytes (controle escapado como \u00XX), 60 caracteres por rótulo (teto do schema).
  for (const ch of ['🎉', '\u0001', 'ç"']) {
    const funcoes = Array.from({ length: 20 }, (_, i) => ({ rotulo: String(i).padStart(2, '0') + [...ch.repeat(58)].slice(0, 58).join(''), faltavam: 3, pedidas: 3 }));
    const r = reciboDoLote({ ...base, funcoes });
    assert.ok(tamanhoJsonbTexto(r) <= LIMITE_RECIBO_BYTES, `${JSON.stringify(ch)}: ${tamanhoJsonbTexto(r)}`);
    assert.equal(r.funcoes.length, 20, 'cada função uma vez');
    assert.deepEqual(r.resultado, { vagaIds: ids, criadas: 60 }, 'vagaIds e criadas preservados');
    r.funcoes.forEach((f, i) => { assert.equal(f.faltavam, 3); assert.equal(f.pedidas, 3); assert.ok(f.funcao.startsWith(String(i).padStart(2, '0')), f.funcao); });
    const inteiro = tamanhoJsonbTexto({ ...r, funcoes: funcoes.map(f => ({ funcao: f.rotulo, faltavam: 3, pedidas: 3 })) });
    if (inteiro > LIMITE_RECIBO_BYTES) assert.ok(r.funcoes.every(f => f.funcao.endsWith('…')), 'rótulos cortados com reticências por igual');
    else assert.deepEqual(r.funcoes.map(f => f.funcao), funcoes.map(f => f.rotulo), 'cabe inteiro: sem corte');
  }
  // Lote comum: rótulos inteiros, mesma forma.
  const pequeno = reciboDoLote({ ...base, vagaIds: ids.slice(0, 2), funcoes: [{ rotulo: 'Monitor Bilíngue', faltavam: 2, pedidas: 2 }] });
  assert.deepEqual(pequeno.funcoes, [{ funcao: 'Monitor Bilíngue', faltavam: 2, pedidas: 2 }]);
  // O tamanho calculado é o do texto que o jsonb devolve (", " e ": "), conferido contra o JSON compacto + separadores.
  const amostra = { a: [1, 'x"y', { b: 'ç\n' }], c: null };
  assert.equal(tamanhoJsonbTexto(amostra), Buffer.byteLength('{"a": [1, "x\\"y", {"b": "ç\\n"}], "c": null}'));
});

test('M02-F1c.3 (P3-1 do Astra r12): rótulos abreviados no recibo não ficam iguais e mostram o trecho que distingue', () => {
  const ids = Array.from({ length: 60 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  const nn = (i: number) => String(i).padStart(2, '0');
  const e = '🎉';
  const casos: Array<[string, (i: number) => string]> = [
    ['no fim (o caso do Astra)', (i) => e.repeat(58) + nn(i)],
    ['no meio', (i) => e.repeat(29) + nn(i) + e.repeat(29)],
    ['no começo', (i) => nn(i) + e.repeat(58)],
  ];
  for (const [nome, rotulo] of casos) {
    const r = reciboDoLote({ regraId: ids[0], regraRevisao: 1, faixa: { de: 51, ate: 32767 }, convidados: 80, avisos: ['FORA_DO_HORARIO'], vagaIds: ids,
      funcoes: Array.from({ length: 20 }, (_, i) => ({ rotulo: rotulo(i), faltavam: 3, pedidas: 3 })) });
    assert.ok(tamanhoJsonbTexto(r) <= 7900, nome);
    assert.equal(new Set(r.funcoes.map((f) => f.funcao)).size, 20, `${nome}: vinte nomes distintos`);
    r.funcoes.forEach((f, i) => { assert.ok(f.funcao.includes(nn(i)), `${nome}: ${f.funcao}`); assert.ok(f.funcao.includes('…')); });
    assert.equal(r.resultado.criadas, 60);
  }
  // Diferenças em pontos diferentes: cada grupo mostra o trecho dele; quem só é o começo do outro também se distingue.
  const p = 'a'.repeat(30);
  const varios = [`${p}${p}1`, `${p}${p}2`, `${p}b${p}`, `${p}${p}`, 'Monitor'];
  const curtos = abreviarRotulos(varios, 24);
  assert.equal(new Set(curtos).size, varios.length, JSON.stringify(curtos));
  assert.match(curtos[0], /…1$/); assert.match(curtos[1], /…2$/); assert.match(curtos[2], /…b/); assert.equal(curtos[4], 'Monitor');
  for (const c of curtos) assert.ok(tamanhoJsonbTexto(c) <= 24, c);
  // Rótulos montados para colidir com um já abreviado: o número no fim distingue.
  const armados = [`${p}x`, `${p}y`, abreviarRotulos([`${p}x`, `${p}y`], 24)[0]];
  assert.equal(new Set(abreviarRotulos(armados, 24)).size, 3);
});
