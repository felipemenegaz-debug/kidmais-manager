import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CONTRATO_OFICIAL_TEMPLATE_ATUAL, gerarPdfContratoOficial, renderizarContratoOficial, resolverModeloContratoOficial } from "../index.ts";
import { fonteDoDocumentoContrato } from "../fonte.ts";
import { CLAUSULAS_FIXAS_ALUGUEL, ehAluguelDoSalao, PERFIL_ALUGUEL_SALAO, renderizarContratoAluguelSalao } from "./aluguel-salao.ts";
import type { ContratoSnapshot } from "../../repositories/models.ts";
import { SNAP_V1, SNAP_V3_COM_SALAO, SNAP_V3_PACOTE_CONGELADO } from "../salao-snapshots.test-apoio.ts";

/** Contrato do Aluguel do Salão da Kidmais (09/12/2026): adaptado do contrato de festa V7 com as respostas de Felipe. */
const hash = "a".repeat(64);
const CODIGO = "P_9F2C4E1A7B3D4C5E8F6A0B1C2D3E4F5A";
const snap = (nome = "Aluguel do Salão", codigo = CODIGO, base: ContratoSnapshot = SNAP_V3_COM_SALAO as ContratoSnapshot) => {
  const s = structuredClone(base) as ContratoSnapshot;
  s.evento.pacote = { ...s.evento.pacote, codigo, nome };
  if ("pacoteAplicado" in s && s.pacoteAplicado) s.pacoteAplicado = { ...s.pacoteAplicado, codigo, nome };
  return s;
};
const gerar = (s: ContratoSnapshot, templateVersao?: 7 | 8 | 9) =>
  renderizarContratoOficial({ snapshot: s, numeroVersao: 1, snapshotHash: hash, geradoEm: "2026-12-09T12:00:00Z", templateVersao });
const festa = () => {
  const s = structuredClone(SNAP_V3_COM_SALAO) as ContratoSnapshot;
  s.evento.pacote.codigo = "POCKET";
  return gerar(s)!;
};

test("reconhece o Aluguel do Salão pelo nome, só com código de pacote extra", () => {
  for (const nome of ["Aluguel do Salão", "ALUGUEL DO SALAO", "  aluguel  do salão "]) assert.equal(ehAluguelDoSalao({ codigo: CODIGO, nome }), true, nome);
  assert.equal(ehAluguelDoSalao({ codigo: "POCKET", nome: "Aluguel do Salão" }), false, "código V1 nunca vira aluguel");
  assert.equal(ehAluguelDoSalao({ codigo: "pocket", nome: "Aluguel do Salão" }), false);
  assert.equal(ehAluguelDoSalao({ codigo: CODIGO, nome: "Aluguel do Salão Premium" }), false, "renomeado: sem modelo");
  assert.equal(ehAluguelDoSalao({ codigo: CODIGO, nome: null }), false);
});

test("contrato de locação: 15 cláusulas, sem as regras de festa", () => {
  const d = gerar(snap())!;
  assert.ok(d);
  assert.equal(d.modeloCodigo, "KIDMAIS_ALUGUEL_SALAO_V3");
  assert.equal(d.templateVersao, 9);
  assert.match(d.blocoAssinaturas!.criacao, /^Brasília\. Contrato criado em 09\/12\/2026\. Versão 1\.$/);
  assert.equal(d.criadoEm, "09/12/2026");
  const v7 = gerar(snap(), 7)!;
  assert.deepEqual([v7.modeloCodigo, v7.templateVersao, v7.criadoEm], ["KIDMAIS_ALUGUEL_SALAO_V1", 7, undefined]);
  const v8 = gerar(snap(), 8)!;
  assert.deepEqual([v8.modeloCodigo, v8.templateVersao, v8.criadoEm, v8.blocoAssinaturas], ["KIDMAIS_ALUGUEL_SALAO_V2", 8, "09/12/2026", undefined]);
  assert.deepEqual(d.clausulas, v7.clausulas, "cláusulas iguais às da versão 7");
  assert.equal(d.titulo, "CONTRATO DE LOCAÇÃO DE ESPAÇO PARA EVENTO");
  assert.equal(d.subtitulo, "ALUGUEL DO SALÃO");
  assert.equal(d.pacoteCodigo, CODIGO);
  assert.equal(d.layout, "compacto");
  assert.deepEqual(d.clausulas.map((c) => c.numero), Array.from({ length: 15 }, (_, i) => i + 1));
  assert.match(d.preambulo[0], /Contrato de Locação de Espaço para realização de evento/);
  const c = (n: number) => d.clausulas[n - 1].texto;
  assert.match(c(1), /^O presente contrato tem como objeto a locação do espaço da KidMais Festas para realização de evento do CONTRATANTE, .+ O evento será realizado no dia 24\/10\/2026, .+, para até __________ pessoas, na KidMais Festas localizada na .+, no salão Jardim\.$/);
  assert.match(c(2), /^O valor da locação contratada é de R\$\s/u);
  assert.equal(c(3), CLAUSULAS_FIXAS_ALUGUEL[3]);
  // 09/12 Felipe: não cobra por convidado, mas o número é definido porque mesas e cadeiras são limitadas.
  assert.match(c(3), /não varia conforme o número de pessoas/);
  assert.match(c(3), /mesas e cadeiras/);
  assert.doesNotMatch(c(3), /tabela vigente|pagamento correspondente|valor por pessoa/);
  assert.equal(c(4), CLAUSULAS_FIXAS_ALUGUEL[4]);
  assert.equal(c(5), CLAUSULAS_FIXAS_ALUGUEL[5]);
  assert.equal(c(8), CLAUSULAS_FIXAS_ALUGUEL[8]);
  assert.match(c(9), /20% do valor total da locação contratada/);
  assert.equal(c(13), CLAUSULAS_FIXAS_ALUGUEL[13]);
  // Iguais ao contrato de festa: pagamento, atraso, energia, danos e foro (09/12: cliente limpa, sem taxa de confete).
  const f = festa();
  for (const [aluguel, deFesta] of [[6, 6], [7, 7], [12, 13], [14, 15], [15, 18]]) assert.deepEqual(d.clausulas[aluguel - 1].texto, f.clausulas[deFesta - 1].texto, `cl. ${aluguel}`);
  assert.deepEqual([d.contratada, d.contratante, d.integridade, d.assinatura], [f.contratada, f.contratante, f.integridade, f.assinatura]);
  // Respostas de Felipe: sem excedente, sem cortesia, sem taxa de bebida, sem cardápio, atrações, balões nem parabéns.
  const texto = JSON.stringify(d.clausulas);
  for (const fora of [/excedente/i, /cortesia/i, /R\$ 180,00/, /cardápio/i, /20 \(vinte\) atrações/, /350 balões/, /parabéns/i, /festa contratada/, /Compacta/i, /buffet terminará/, /confete/i, /R\$ 150,00/, /serviço da limpeza/, /aniversariante/i])
    assert.doesNotMatch(texto, fora, String(fora));
  for (const clausula of d.clausulas) for (const destaque of clausula.destaques ?? []) assert.ok(clausula.texto.includes(destaque), destaque);
  // 09/12 Felipe: número de convidados em branco para preencher; o número do fechamento não aparece.
  assert.doesNotMatch(d.clausulas[0].texto, /60 pessoas/);
  assert.ok(!d.clausulas[0].destaques?.some((x) => /pessoas/.test(x)));
});

test("adicionais contratados aparecem na Cláusula 2, como na festa", () => {
  const s = snap();
  const d = gerar(s)!;
  const f = festa();
  assert.equal(d.clausulas[1].texto, f.clausulas[1].texto.replace("O valor da festa contratada é de ", "O valor da locação contratada é de "));
});

test("nome congelado no snapshot V3 também vale", () => {
  const d = gerar(snap("Aluguel do Salão", CODIGO, SNAP_V3_PACOTE_CONGELADO as ContratoSnapshot))!;
  assert.equal(d.modeloCodigo, "KIDMAIS_ALUGUEL_SALAO_V3");
  assert.doesNotMatch(JSON.stringify(d.clausulas), /Completa congelada/);
});

test("registro: só nas versões 7 a 9; outro nome, outro código ou versão anterior ficam sem modelo", () => {
  assert.equal(resolverModeloContratoOficial(snap())?.modeloCodigo, "KIDMAIS_ALUGUEL_SALAO_V3");
  assert.equal(resolverModeloContratoOficial(snap(), 7)?.modeloCodigo, "KIDMAIS_ALUGUEL_SALAO_V1");
  assert.equal(resolverModeloContratoOficial(snap(), 8)?.modeloCodigo, "KIDMAIS_ALUGUEL_SALAO_V2");
  for (const versao of [1, 2, 6, 10]) assert.equal(resolverModeloContratoOficial(snap(), versao), null, `V${versao}`);
  assert.equal(resolverModeloContratoOficial(snap("Salão Livre")), null);
  assert.equal(gerar(snap("Salão Livre")), null);
  assert.throws(() => renderizarContratoAluguelSalao({ snapshot: snap("Salão Livre"), numeroVersao: 1, snapshotHash: hash }), /divergente/);
});

test("fonte do documento: tela e servidor reconhecem o aluguel só na Kidmais", () => {
  const kidmais = { migration072: true, modeloEmpresaAtivo: false, empresaKidmais: true };
  assert.equal(fonteDoDocumentoContrato({ ...kidmais, pacoteCodigo: CODIGO, pacoteNome: "Aluguel do Salão" }), "OFICIAL_KIDMAIS");
  assert.equal(fonteDoDocumentoContrato({ ...kidmais, pacoteCodigo: CODIGO }), "SEM_TEMPLATE_OFICIAL");
  assert.equal(fonteDoDocumentoContrato({ ...kidmais, pacoteCodigo: CODIGO, pacoteNome: "Outro" }), "SEM_TEMPLATE_OFICIAL");
  assert.equal(fonteDoDocumentoContrato({ ...kidmais, empresaKidmais: false, pacoteCodigo: CODIGO, pacoteNome: "Aluguel do Salão" }), "SEM_MODELO_EMPRESA");
  assert.equal(fonteDoDocumentoContrato({ ...kidmais, modeloEmpresaAtivo: true, pacoteCodigo: CODIGO, pacoteNome: "Aluguel do Salão" }), "EMPRESA");
});

test("PDF do aluguel sai com o título de locação", () => {
  const pdf = gerarPdfContratoOficial(gerar(snap())!).toString("latin1");
  assert.ok(pdf.length > 1000);
  assert.doesNotMatch(pdf, /excedente/);
});

test("guarda: ao criar um template novo de contrato oficial, decidir o Aluguel do Salão junto", () => {
  assert.equal(PERFIL_ALUGUEL_SALAO.templateVersao, CONTRATO_OFICIAL_TEMPLATE_ATUAL,
    "o template atual mudou: o aluguel só existe da V7 à V9 e passaria a ser recusado no servidor enquanto a tela diz que há modelo");
});

test("snapshot sem pacote congelado (V1) também sai como locação, sem nome de pacote de festa", () => {
  const d = gerar(snap("Aluguel do Salão", CODIGO, SNAP_V1 as ContratoSnapshot))!;
  assert.equal(d.modeloCodigo, "KIDMAIS_ALUGUEL_SALAO_V3");
  assert.equal(d.subtitulo, "ALUGUEL DO SALÃO");
  assert.match(d.clausulas[0].texto, /^O presente contrato tem como objeto a locação do espaço/);
  assert.doesNotMatch(JSON.stringify(d), /Compacta|Festa Completa/i);
});

test("painel: a fonte do documento não importa o texto do contrato", () => {
  const fonte = readFileSync("lib/contratos/documento/fonte.ts", "utf8");
  const perfil = readFileSync("lib/contratos/documento/oficial/aluguel-salao-perfil.ts", "utf8");
  assert.doesNotMatch(fonte, /aluguel-salao\.ts|festas-v\d|festa-completa/);
  assert.doesNotMatch(perfil, /festas-v\d|festa-completa|\.\/aluguel-salao\.ts/);
});
