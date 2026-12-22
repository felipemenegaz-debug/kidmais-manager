import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularEquipe, normalizarChave } from './regra-calculo.ts';
import { conferirFaixas, FOLGA_MAX_SOMADA, LIMITE_NOME_FUNCAO, LIMITES_REGRA, RegraInvalida, regraParaCalculo, salvarRegraSchema, validarRegra, type SalvarRegra } from './regra-schema.ts';

// M02-F1c.1: conferências do envio da regra de equipe, com a mensagem que o buffet vê. O banco repete a proteção contra
// sobreposição (EXCLUDE da 169); aqui a recusa sai antes, com texto humano.

const PACOTE = '11111111-1111-4111-8111-111111111111';
const envio = (faixas: SalvarRegra['faixas'], funcoes: SalvarRegra['funcoes'] = [
  { rotulo: 'Monitor', minutosAntes: 60, minutosDepois: 60 },
  { rotulo: 'Garçom', minutosAntes: 30, minutosDepois: 30, valorCentavos: 12000 },
]): SalvarRegra => salvarRegraSchema.parse({ pacoteId: PACOTE, revisao: 0, funcoes, faixas });
const faixa = (de: number, ate: number, ...q: number[]) => ({ de, ate, quantidades: q.map((quantidade, funcao) => ({ funcao, quantidade })) });
const recusa = (f: () => unknown, msg: RegExp) => assert.throws(f, (e: unknown) => e instanceof RegraInvalida && msg.test(e.message));

test('faixas que se tocam na borda se sobrepõem (inclusivas); vizinhas e com buraco passam', () => {
  recusa(() => validarRegra(envio([faixa(1, 50, 1), faixa(50, 80, 1)])), /As faixas de 1 a 50 e de 50 a 80 se sobrepõem/);
  recusa(() => validarRegra(envio([faixa(1, 100, 1), faixa(20, 30, 1)])), /se sobrepõem/);
  recusa(() => validarRegra(envio([faixa(51, 80, 1), faixa(1, 51, 1)])), /As faixas de 1 a 51 e de 51 a 80 se sobrepõem/);
  assert.deepEqual(validarRegra(envio([faixa(51, 80, 1), faixa(1, 50, 2)])).faixas.map((f) => [f.de, f.ate]), [[1, 50], [51, 80]], 'ordem pelo início');
  assert.deepEqual(validarRegra(envio([faixa(1, 30, 1), faixa(60, 90, 1)])).faixas.map((f) => [f.de, f.ate]), [[1, 30], [60, 90]], 'buraco é permitido');
  assert.equal(validarRegra(envio([faixa(40, 40, 1)])).faixas[0].de, 40, 'faixa de um número só');
});

test('fim antes do início, função inexistente ou repetida na faixa e teto de vagas', () => {
  recusa(() => validarRegra(envio([faixa(50, 10, 1)])), /o fim precisa ser maior ou igual ao início/);
  recusa(() => validarRegra(envio([{ de: 1, ate: 10, quantidades: [{ funcao: 2, quantidade: 1 }] }])), /função que não existe/);
  recusa(() => validarRegra(envio([{ de: 1, ate: 10, quantidades: [{ funcao: 0, quantidade: 1 }, { funcao: 0, quantidade: 2 }] }])), /"Monitor" aparece duas vezes/);
  const teto = LIMITES_REGRA.vagasPorFaixa;
  assert.equal(validarRegra(envio([faixa(1, 10, teto - 1, 1)])).faixas[0].quantidades.length, 2, `${teto} vagas passam`);
  recusa(() => validarRegra(envio([faixa(1, 10, teto, 1)])), new RegExp(`no máximo ${teto} vagas por festa \\(a faixa soma ${teto + 1}\\)`));
});

test('nome de função repetido conta depois de normalizar; quantidade zero some; valor opcional vira null', () => {
  recusa(() => validarRegra(envio([], [{ rotulo: 'Monitor', minutosAntes: 60, minutosDepois: 60 }, { rotulo: '  MONITOR ', minutosAntes: 60, minutosDepois: 60 }])), /aparece duas vezes/);
  const r = validarRegra(envio([faixa(1, 10, 0, 3)], [{ rotulo: ' Garçom   de  salão ', minutosAntes: 60, minutosDepois: 60 }, { rotulo: 'Monitor', minutosAntes: 15, minutosDepois: 0 }]));
  assert.deepEqual(r.funcoes.map((f) => [f.chave, f.rotulo, f.ordem, f.valorCentavos]), [['garçom de salão', 'Garçom de salão', 0, null], ['monitor', 'Monitor', 1, null]]);
  assert.deepEqual(r.faixas[0].quantidades, [{ chave: 'monitor', quantidade: 3 }]);
});

test('o formato do envio é estrito: campo a mais, folga e quantidades fora dos limites recusam; folga padrão 60', () => {
  const base = { pacoteId: PACOTE, revisao: 0, funcoes: [{ rotulo: 'Monitor' }], faixas: [] };
  assert.deepEqual(salvarRegraSchema.parse(base).funcoes[0], { rotulo: 'Monitor', minutosAntes: 60, minutosDepois: 60 });
  assert.equal(salvarRegraSchema.safeParse({ ...base, empresaId: PACOTE }).success, false, 'empresa nunca vem do envio');
  assert.equal(salvarRegraSchema.safeParse({ ...base, funcoes: [{ rotulo: 'Monitor', minutosAntes: LIMITES_REGRA.folgaMinutos + 1 }] }).success, false);
  assert.equal(salvarRegraSchema.safeParse({ ...base, funcoes: [{ rotulo: '' }] }).success, false);
  assert.equal(salvarRegraSchema.safeParse({ ...base, faixas: [{ de: 1, ate: 2, quantidades: [{ funcao: 0, quantidade: LIMITES_REGRA.quantidadePorFuncao + 1 }] }] }).success, false);
  assert.equal(salvarRegraSchema.safeParse({ ...base, faixas: [{ de: -1, ate: 2, quantidades: [] }] }).success, false);
  assert.equal(salvarRegraSchema.safeParse({ ...base, revisao: -1 }).success, false);
  assert.equal(salvarRegraSchema.safeParse({ ...base, pacoteId: 'nao-e-uuid' }).success, false);
});

test('r2 (P2-1 do Astra): folga somada que nunca cabe numa vaga recusa ao salvar; a que só estoura com festa longa passa', () => {
  assert.equal(FOLGA_MAX_SOMADA, 1438, '24 h − 1 min de festa − 1 min para a vaga durar menos de 24 h');
  recusa(() => validarRegra(envio([], [{ rotulo: 'Limpeza', minutosAntes: 720, minutosDepois: 719 }])),
    /"Limpeza" tem 720 min antes e 719 min depois: somadas, as folgas passam de 1438 min/);
  recusa(() => validarRegra(envio([], [{ rotulo: 'Limpeza', minutosAntes: 720, minutosDepois: 720 }])), /passam de 1438 min/);
  const r = validarRegra(envio([faixa(1, 10, 1)], [{ rotulo: 'Limpeza', minutosAntes: 719, minutosDepois: 719 }]));
  // Com 1438 min somados, a festa de 1 min ainda cabe (23 h 59 min); festas maiores viram ajuste na prévia, não recusa.
  const curta = calcularEquipe({ pacoteId: 'p', convidados: 5, data: '2026-12-19', horaInicio: '10:00', horaFim: '10:01', regra: regraParaCalculo('p', r) });
  assert.ok(curta.ok && curta.vagas.length === 1 && curta.ajustes.length === 0);
  const longa = calcularEquipe({ pacoteId: 'p', convidados: 5, data: '2026-12-19', horaInicio: '10:00', horaFim: '10:02', regra: regraParaCalculo('p', r) });
  assert.ok(longa.ok && longa.vagas.length === 0 && longa.ajustes.length === 1 && longa.ajustes[0].quantidade === 1);
});

test('r2 (P3-4 do Astra): nome com caractere nulo ou chave longa demais depois de normalizar é erro do campo', () => {
  recusa(() => validarRegra(envio([], [{ rotulo: 'Moni\u0000tor', minutosAntes: 60, minutosDepois: 60 }])), /caractere inválido/);
  const turco = '\u0130'.repeat(31);
  assert.equal(turco.length, 31, 'passa no limite de 60 do formato');
  assert.equal([...normalizarChave(turco)].length, 62, 'mas a chave em minúsculas tem 62 caracteres (CHECK da 169: até 60)');
  recusa(() => validarRegra(envio([], [{ rotulo: turco, minutosAntes: 60, minutosDepois: 60 }])), new RegExp(`até ${LIMITE_NOME_FUNCAO} letras`));
  assert.equal(validarRegra(envio([], [{ rotulo: '\u0130'.repeat(30), minutosAntes: 60, minutosDepois: 60 }])).funcoes.length, 1, '60 caracteres cabem');
  assert.equal(validarRegra(envio([], [{ rotulo: 'á'.repeat(60), minutosAntes: 60, minutosDepois: 60 }])).funcoes[0].chave, 'á'.repeat(60), 'acento não sai da chave');
});

test('M02-F1c.3: só a última faixa (maior início) pode ficar sem teto; o texto nunca mostra o número do banco', () => {
  const T = LIMITES_REGRA.convidados;
  assert.equal(T, 32767, 'o mesmo teto do CHECK kidmais169_faixas_limites_check');
  assert.deepEqual(validarRegra(envio([faixa(51, T, 2), faixa(1, 50, 1)])).faixas.map((f) => [f.de, f.ate]), [[1, 50], [51, T]], 'última aberta: aceita, com ate numérico');
  assert.equal(validarRegra(envio([faixa(1, T, 1)])).faixas.length, 1, 'faixa única aberta');
  recusa(() => validarRegra(envio([faixa(1, T, 1), faixa(51, 80, 1)])), /^Faixa de 1 a \?: preencha o Até\. Só a última faixa pode ficar sem ele\.$/);
  recusa(() => validarRegra(envio([faixa(1, T, 1), faixa(51, T, 1)])), /^Faixa de 1 a \?: preencha o Até/);
  recusa(() => validarRegra(envio([faixa(51, T, 1), faixa(51, T, 1)])), /^Faixa de 51 a \?: preencha o Até/);
  recusa(() => validarRegra(envio([faixa(1, 60, 1), faixa(51, T, 1)])), /^As faixas de 1 a 60 e de 51 em diante se sobrepõem/);
  recusa(() => validarRegra(envio([faixa(51, T, 40, 21)])), /^Faixa de 51 em diante: no máximo 60 vagas/);
  // Um erro por faixa, sem o de uma esconder o da outra; Até ilegível (null) conta só para saber qual é a última.
  assert.deepEqual(conferirFaixas([{ de: 1, ate: 100 }, { de: 20, ate: 30 }, { de: 40, ate: 50 }, { de: 200, ate: 150 }]).map((e) => [e.indice, e.campo]), [[1, 'de'], [2, 'de'], [3, 'ate']]);
  assert.deepEqual(conferirFaixas([{ de: 1, ate: T }, { de: 51, ate: null }]).map((e) => [e.indice, e.campo]), [[0, 'ate']]);
});

test('M02-F1c.3: 51, 5000 e 32767 convidados caem na faixa sem teto', () => {
  const regra = regraParaCalculo('p', validarRegra(envio([faixa(1, 50, 1), faixa(51, LIMITES_REGRA.convidados, 3)])));
  const vagas = (convidados: number) => { const r = calcularEquipe({ pacoteId: 'p', convidados, data: '2026-12-19', horaInicio: '14:00', horaFim: '18:00', regra }); return r.ok ? [r.faixa.de, r.vagas[0].quantidade] : r.motivo; };
  assert.deepEqual(vagas(50), [1, 1]);
  for (const n of [51, 80, 5000, 32767]) assert.deepEqual(vagas(n), [51, 3], String(n));
});
