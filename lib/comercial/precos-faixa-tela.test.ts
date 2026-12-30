import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { gradesIguais, MAXIMO_FAIXAS, normalizarValorInformado, trechosQuePerdemPreco, validarGrades, type GradePreco } from "./modelo-preco.ts";
import { classificar } from "./pacote-precos.ts";
import { blocosDaTela, centavosDigitados, erroDasGrades, gradesDaTela, gradesMudaram, gradesParaTela, precoAnterior, precoInvalido, preencherFaixas, reajustarGrades, sugestaoPorFaixa, valorDoReajuste } from "./precos-faixa-tela.ts";

const faixas = (base: number) => [
  { convidadosMin: 50, convidadosMax: 50, valor: base.toFixed(2) },
  { convidadosMin: 51, convidadosMax: 60, valor: (base + 700).toFixed(2) },
  { convidadosMin: 61, convidadosMax: 70, valor: (base + 1400).toFixed(2) },
];
const limites = { minimo: 50, maximo: 70 };
const tela = () => gradesParaTela([{ categoria: "PADRAO", faixas: faixas(8490) }, { categoria: "NOBRE", faixas: faixas(8890) }]);
const comPreco = (valor: string) => tela().map((g, i) => i ? g : { ...g, faixas: g.faixas.map((f, l) => l === 1 ? { ...f, valor } : f) });

test("abrir e salvar sem mexer não muda nada; nobre vem primeiro e os horários ficam na mesma tabela", () => {
  assert.deepEqual(tela().map((g) => g.categoria), ["NOBRE", "PADRAO"]);
  assert.equal(gradesMudaram(tela(), tela()), false);
  assert.equal(gradesMudaram(comPreco("9590"), tela()), false, "mesmo valor com outra escrita");
  assert.deepEqual(gradesDaTela(tela())[0].faixas.map((f) => Number(f.valor)), [8890, 9590, 10290]);
  assert.deepEqual(blocosDaTela(tela()), [[0, 1]]);
  const outra = tela(); outra[1] = { ...outra[1], faixas: [{ min: "50", max: "70", valor: "8.000,00" }] };
  assert.deepEqual(blocosDaTela(outra), [[0], [1]]);
});

test("8.990 é oito mil novecentos e noventa; texto inválido é recusado com o horário e a faixa", () => {
  assert.equal(normalizarValorInformado("8.990"), "8990");
  assert.equal(normalizarValorInformado("8990.00"), "8990.00");
  assert.equal(normalizarValorInformado("8.990,50"), "8990.50");
  assert.equal(gradesDaTela(comPreco("9.790"))[0].faixas[1].valor, "9790");
  assert.equal(erroDasGrades(comPreco("9.790"), tela(), limites), null);
  assert.match(erroDasGrades(comPreco("abc"), tela(), limites)!, /Horário nobre: confira o preço de 51 a 60/);
  assert.match(erroDasGrades(comPreco("0"), tela(), limites)!, /confira o preço de 51 a 60/);
  assert.equal(precoAnterior(tela()[0], comPreco("9.790")[0].faixas[1]), 959000);
});

test("faixa apagada deixa quantidades sem preço e é recusada; buraco antigo não trava a edição", () => {
  const sem = tela().map((g) => ({ ...g, faixas: g.faixas.filter((_, l) => l !== 1) }));
  assert.match(erroDasGrades(sem, tela(), limites)!, /Horário nobre: falta o preço de 51 a 60 convidados/);
  const editada = sem.map((g) => ({ ...g, faixas: g.faixas.map((f) => ({ ...f, valor: "9.000,00" })) }));
  assert.equal(erroDasGrades(editada, sem, limites), null);
  assert.deepEqual(trechosQuePerdemPreco(faixas(1), [], { minimo: 50, maximo: 55 }), ["50 a 55"]);
});

test("reajuste por % ou R$, por horário, com arredondamento; nunca zera", () => {
  const nobre = (r: ReturnType<typeof reajustarGrades>) => r![0].faixas.map((f) => f.valor);
  const cinco = reajustarGrades(tela(), { tipo: "%", valor: 5, horario: "NOBRE", arredondamento: "final90" });
  assert.deepEqual(nobre(cinco), ["9.290,00", "10.090,00", "10.790,00"]);
  assert.deepEqual(cinco![1], tela()[1], "o promocional não muda");
  assert.deepEqual(nobre(reajustarGrades(tela(), { tipo: "%", valor: 5, horario: "TODOS", arredondamento: "nenhum" })), ["9.334,50", "10.069,50", "10.804,50"]);
  assert.deepEqual(nobre(reajustarGrades(tela(), { tipo: "R$", valor: -100, horario: "TODOS", arredondamento: "nenhum" })), ["8.790,00", "9.490,00", "10.190,00"]);
  const quebrada = [{ categoria: "GERAL" as const, faixas: [{ min: "50", max: "70", valor: "8.001,00" }] }];
  assert.equal(reajustarGrades(quebrada, { tipo: "%", valor: 0.5, horario: "TODOS", arredondamento: "nenhum" })![0].faixas[0].valor, "8.041,01", "meio centavo sobe");
  const dez = [{ categoria: "GERAL" as const, faixas: [{ min: "50", max: "70", valor: "10.000,00" }] }];
  assert.equal(reajustarGrades(dez, { tipo: "%", valor: valorDoReajuste("0,125", "%")!, horario: "TODOS", arredondamento: "nenhum" })![0].faixas[0].valor, "10.012,50");
  assert.deepEqual(["0.125", "2,5", "-5", "2.500", "5%", "5 0", ""].map((t) => valorDoReajuste(t, "%")), [0.125, 2.5, -5, 2.5, null, null, null]);
  assert.deepEqual(["200", "-200,50", "1.000", "1 00", "x"].map((t) => valorDoReajuste(t, "R$")), [200, -200.5, 1000, null, null]);
  const meia = comPreco("8 99,00");
  assert.equal(reajustarGrades(meia, { tipo: "%", valor: 10, horario: "TODOS", arredondamento: "nenhum" }), null, "não reajusta só uma parte");
  assert.match(precoInvalido(meia)!, /Horário nobre: confira o preço de 51 a 60/);
  assert.equal(precoInvalido(meia, "PADRAO"), null);
  assert.ok(reajustarGrades(meia, { tipo: "%", valor: 10, horario: "PADRAO", arredondamento: "nenhum" }), "o outro horário segue livre");
  assert.equal(reajustarGrades(tela(), { tipo: "%", valor: -100, horario: "TODOS", arredondamento: "final90" }), null);
  const alto = comPreco("10.000.000.000,00");
  assert.match(precoInvalido(alto)!, /Horário nobre: confira o preço de 51 a 60/, "passa do que o servidor aceita");
  assert.equal(reajustarGrades(alto, { tipo: "%", valor: 10, horario: "TODOS", arredondamento: "nenhum" }), null);
  const noTeto = comPreco("9.999.999.999,99");
  assert.equal(precoInvalido(noTeto), null, "o próprio limite vale");
  assert.equal(reajustarGrades(noTeto, { tipo: "%", valor: 10, horario: "TODOS", arredondamento: "nenhum" }), null, "o resultado passaria do limite");
});

test("milhar pela metade é recusado, nunca vira outro preço", () => {
  for (const ruim of ["8.99,00", "89.90,00", "1.2345,00", "8,990.00", "8 99,00", "8 990", "0.990"]) {
    assert.equal(centavosDigitados(ruim), null, ruim);
    assert.throws(() => validarGrades([{ categoria: "GERAL", faixas: [{ convidadosMin: 50, convidadosMax: 70, valor: ruim }] }],
      [{ categoria: "GERAL", faixas: [{ convidadosMin: 50, convidadosMax: 70, valor: "1.00" }] }], limites), /duas casas/, ruim);
  }
  for (const [bom, centavos] of [["8.990", 899000], ["8.990,00", 899000], ["8990.00", 899000], [" R$ 8.990,00 ", 899000], ["1.234.567,8", 123456780]] as const) assert.equal(centavosDigitados(bom), centavos, bom);
});

test("faixa importada sem fim se edita e passa a terminar no máximo do pacote; faixa nova precisa de fim", () => {
  const aberta: GradePreco[] = [{ categoria: "GERAL", faixas: [{ convidadosMin: 50, convidadosMax: null, valor: "8000.00" }] }];
  const nova = gradesParaTela(aberta).map((g) => ({ ...g, faixas: g.faixas.map((f) => ({ ...f, valor: "8.500" })) }));
  assert.equal(erroDasGrades(nova, gradesParaTela(aberta), limites), null);
  assert.deepEqual(validarGrades(gradesDaTela(nova), aberta, limites), [{ categoria: "GERAL", faixas: [{ convidadosMin: 50, convidadosMax: 70, valor: "8500.00" }] }]);
  const semFim = tela().map((g) => ({ ...g, faixas: g.faixas.map((f, l) => l === 2 ? { ...f, max: "" } : f) }));
  assert.match(erroDasGrades(semFim, tela(), limites)!, /até quantos convidados/);
});

test("o teto de faixas é o da importação", () => {
  const muitas = (n: number): GradePreco[] => [{ categoria: "GERAL", faixas: Array.from({ length: n }, (_, i) => ({ convidadosMin: i + 1, convidadosMax: i + 1, valor: "100.00" })) }];
  const amplo = { minimo: 1, maximo: 100 };
  assert.equal(validarGrades(muitas(MAXIMO_FAIXAS), muitas(MAXIMO_FAIXAS), amplo)[0].faixas.length, 60);
  assert.throws(() => validarGrades(muitas(MAXIMO_FAIXAS + 1), muitas(1), amplo), /no máximo 60/);
  assert.match(readFileSync("lib/comercial/importacao-tabela/revisao-schema.ts", "utf8"), new RegExp(`const grade = .*max\\(${MAXIMO_FAIXAS}\\)`));
  assert.match(readFileSync("app/api/admin/configuracoes/pacotes/route.ts", "utf8"), /max\(MAXIMO_FAIXAS\)/);
});

test("pacote com preço só de um horário se edita por grade, nunca por preço único", () => {
  const linha = (categoria: string) => ({ tabela_id: "t", publicada: true, convidados_min: 50, convidados_max: 70, tipo_calculo: "FIXO", valor: "8000", categoria_horario: categoria });
  for (const categoria of ["NOBRE", "PADRAO"]) {
    const leitura = classificar([linha(categoria)], limites);
    assert.equal(leitura.editavel, false, categoria);
    assert.equal(leitura.porFaixa, true, categoria);
  }
  assert.equal(classificar([linha("NOBRE"), linha("PADRAO")], limites).editavel, true);
  assert.equal(classificar([linha("GERAL")], limites).editavel, true);
});

test("máximo de convidados absurdo é recusado sem percorrer as quantidades", () => {
  const inicio = Date.now();
  assert.match(erroDasGrades(comPreco("9.790"), tela(), { minimo: 50, maximo: 1_000_000_000 })!, /até 10\.000/);
  assert.ok(Date.now() - inicio < 1000);
});

test("comparação das grades lidas ignora ordem e escrita, não valor", () => {
  const a = gradesDaTela(tela());
  assert.equal(gradesIguais(a, [...a].reverse().map((g) => ({ ...g, faixas: [...g.faixas].reverse() }))), true);
  assert.equal(gradesIguais(a, gradesDaTela(comPreco("9.591"))), false);
});

test("a tela do pacote usa a tabela editável e a importação avisa que troca os preços", () => {
  const pacotes = readFileSync("components/admin/PacotesAdmin.tsx", "utf8");
  assert.match(pacotes, /\{grades && <PrecosPorFaixa/);
  assert.match(pacotes, /!grades && !faixasEditaveis && gradesLeitura/);
  assert.match(readFileSync("components/admin/ImportacaoTabelaPrecos.tsx", "utf8"), /data-aviso-troca-precos/);
  assert.match(readFileSync("app/api/admin/configuracoes/pacotes/route.ts", "utf8"), /grades \? \{ grades, anteriores: gradesAnteriores \?\? \[\] \} : pontos/);
});

test("preencher automaticamente: só vazios, ou a coluna toda; ordem pelos convidados; texto ilegível fica", () => {
  const grade = (...valores: string[]) => [{ categoria: "GERAL" as const, faixas: valores.map((valor, i) => ({ min: String(50 + i * 10), max: String(59 + i * 10), valor })) }];
  const conta = (g: ReturnType<typeof grade>, somar: number, todos = false) => preencherFaixas(g, { horario: "GERAL", somar, todos })![0].faixas.map((f) => f.valor);
  assert.deepEqual(conta(grade("1000", "", "abc", "", "3000", ""), 10_000), ["1000", "1.100,00", "abc", "1.300,00", "3000", "3.100,00"]);
  assert.deepEqual(conta(grade("1000", "", "abc", "5"), 10_000, true), ["1000", "1.100,00", "1.200,00", "1.300,00"]);
  assert.deepEqual(conta(grade("", "2000", ""), 10_000, true), ["", "2000", ""], "sem o primeiro preço nada muda");
  assert.deepEqual(conta(grade("", "2000", ""), 10_000), ["", "2000", "2.100,00"]);
  const trocada = grade("", "1000");
  trocada[0].faixas.reverse();
  trocada[0].faixas[0].min = "40";
  assert.deepEqual(conta(trocada, 10_000), ["1000", "1.100,00"], "a faixa vazia vem depois da de 40");
  assert.equal(preencherFaixas(grade("9.999.999.999,00", ""), { horario: "GERAL", somar: 10_000, todos: false }), null);
  assert.deepEqual(preencherFaixas(grade("1000", ""), { horario: "NOBRE", somar: 10_000, todos: true }), grade("1000", ""));
  assert.equal(sugestaoPorFaixa(grade("1000", "", "1200")[0].faixas), 10_000);
  assert.equal(sugestaoPorFaixa(grade("1000", "900")[0].faixas), null);
  assert.equal(sugestaoPorFaixa(grade("1000", "")[0].faixas), null);
});
