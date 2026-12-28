import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normalizarValorInformado, trechosQuePerdemPreco } from "./modelo-preco.ts";
import { blocosDaTela, erroDasGrades, gradesDaTela, gradesMudaram, gradesParaTela, precoAnterior, reajustarGrades } from "./precos-faixa-tela.ts";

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
  assert.match(erroDasGrades(sem, tela(), limites)!, /Falta o preço de 51 a 60 convidados/);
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
  assert.equal(reajustarGrades(tela(), { tipo: "%", valor: -100, horario: "TODOS", arredondamento: "final90" }), null);
});

test("a tela do pacote usa a tabela editável e a importação avisa que troca os preços", () => {
  const pacotes = readFileSync("components/admin/PacotesAdmin.tsx", "utf8");
  assert.match(pacotes, /\{grades && <PrecosPorFaixa/);
  assert.match(pacotes, /!grades && !faixasEditaveis && gradesLeitura/);
  assert.match(readFileSync("components/admin/ImportacaoTabelaPrecos.tsx", "utf8"), /data-aviso-troca-precos/);
  assert.match(readFileSync("app/api/admin/configuracoes/pacotes/route.ts", "utf8"), /grades \? \{ grades \} : pontos/);
});
