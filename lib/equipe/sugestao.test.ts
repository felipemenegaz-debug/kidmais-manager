import test from 'node:test';
import assert from 'node:assert/strict';
import type { Regra } from './regra-calculo.ts';
import { type EntradaDaFesta, compararSugestao, conferirSelecao, entradaDoSnapshot, MAX_VAGAS_LOTE, mesmaPrevia, previaDe, sugestaoDaFesta } from './sugestao.ts';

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
  assert.equal(s.sobram, 1); assert.equal(s.ajustes, 1);
  assert.equal(m.foraDoHorario, true, 'folga antes do início = fora do horário (aviso da F1)');
  assert.equal(g.foraDoHorario, false);
  assert.deepEqual(m.entrada, { data: '2028-03-05', horaInicio: '13:00', horaFim: '18:30' });
  assert.deepEqual(previaDe(s), [{ chave: 'monitor', faltam: 1 }, { chave: 'garçom', faltam: 0 }]);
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
