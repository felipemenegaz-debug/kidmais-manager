import assert from "node:assert/strict";
import test from "node:test";
import { gerarPdfContratoOficial, renderizarContratoOficial, type ContratoOficialTemplateVersao } from "./index.ts";
import { textoAdicionalContrato } from "./oficial/festas-v6.ts";
import type { ContratoSnapshot } from "../repositories/models.ts";
import { SNAP_V1, SNAP_V3_COM_SALAO } from "./salao-snapshots.test-apoio.ts";

/** Contrato V6 (01/12/2026): adicionais na Cláusula 2, sem testemunhas, sem o tema repetido, em 2 páginas. */
const hash = "b".repeat(64);
const oficial = (snapshot: ContratoSnapshot, templateVersao?: ContratoOficialTemplateVersao) => {
  const d = renderizarContratoOficial({ snapshot, numeroVersao: 1, snapshotHash: hash, geradoEm: "2026-12-01T12:00:00Z", templateVersao });
  assert.ok(d);
  return d;
};
const paginas = (pdf: Buffer) => Number(/\/Type \/Pages[^>]*\/Count (\d+)/.exec(pdf.toString("latin1"))?.[1] ?? /\/Count (\d+)/.exec(pdf.toString("latin1"))?.[1]);

const ADICIONAIS: ContratoSnapshot["contratacao"]["adicionais"] = [
  { adicionalId: "00000000-0000-4000-8000-0000000000a1", nome: "Penne à bolonhesa e molho branco", unidadeCobranca: "PACOTE", quantidade: 1, valorUnitario: 390, valorTotal: 390, observacoes: null },
  { adicionalId: "00000000-0000-4000-8000-0000000000a2", nome: "Docinhos finos", unidadeCobranca: "CENTO", quantidade: 2, valorUnitario: 180, valorTotal: 360, observacoes: "brigadeiro e beijinho." },
  { adicionalId: "00000000-0000-4000-8000-0000000000a3", nome: "Cortesia de boas-vindas", unidadeCobranca: "VALOR_FIXO", quantidade: 1, valorUnitario: 0, valorTotal: 0, observacoes: null },
];

/** Caso pesado: endereço longo, observação longa do cliente e 3 adicionais. */
function snapshotPesado(codigo: string): ContratoSnapshot {
  const s = structuredClone(SNAP_V3_COM_SALAO) as ContratoSnapshot;
  s.evento.pacote.codigo = codigo;
  s.contratante.nomeCompleto = "Maria Eduarda Martinazzo de Albuquerque Bottin";
  s.contratante.endereco = { cep: "71000000", logradouro: "Quadra 205 Conjunto 14 Casa 22, Condomínio Residencial Jardim das Paineiras", numero: "22", complemento: "Bloco C, apartamento 1204", bairro: "Águas Claras Norte", cidade: "Brasília", uf: "DF" };
  s.contratacao.adicionais = structuredClone(ADICIONAIS);
  s.contratacao.observacoesCliente = "Montagem da mesa principal com o tema escolhido, com bolo cenográfico e iluminação mais suave no salão durante os parabéns.";
  s.comercial.valorAdicionais = 750;
  s.comercial.valorFinalContrato = s.comercial.valorPacoteAplicado + 750;
  return s;
}

test("V6 é o padrão para documento novo e as versões registradas continuam valendo", () => {
  const atual = oficial(SNAP_V1);
  assert.equal(atual.templateVersao, 6);
  assert.equal(atual.modeloCodigo, "FESTA_COMPLETA_V6");
  assert.equal(atual.layout, "compacto");
  for (const v of [1, 2, 3, 4, 5] as const) assert.equal(oficial(SNAP_V1, v).layout, undefined, `V${v} sem layout compacto`);
});

test("V6: adicionais na Cláusula 2, como estão no snapshot", () => {
  const d = oficial(snapshotPesado("COMPACTA"));
  const v5 = oficial(snapshotPesado("COMPACTA"), 5);
  assert.equal(
    d.clausulas[1].texto,
    `${v5.clausulas[1].texto.slice(0, -1)}, já incluídos os itens adicionais contratados: `
      + "Penne à bolonhesa e molho branco (1 pacote, R$ 390,00); "
      + "Docinhos finos (2 centos, R$ 180,00 cada, total R$ 360,00; brigadeiro e beijinho); "
      + "Cortesia de boas-vindas (sem custo adicional).",
  );
  assert.deepEqual({ ...d.clausulas[1], texto: "" }, { ...v5.clausulas[1], texto: "" }, "destaques iguais");
  assert.deepEqual(d.clausulas.filter((_, i) => i !== 1), v5.clausulas.filter((_, i) => i !== 1), "demais cláusulas iguais à V5");
  // Sem adicionais, a Cláusula 2 fica como na V5.
  const sem = structuredClone(snapshotPesado("COMPACTA"));
  sem.contratacao.adicionais = [];
  assert.equal(oficial(sem).clausulas[1].texto, oficial(sem, 5).clausulas[1].texto);
});

test("V6: texto de cada adicional", () => {
  const base = ADICIONAIS[0];
  assert.equal(textoAdicionalContrato({ ...base, unidadeCobranca: "CONVIDADO", quantidade: 30, valorUnitario: 15, valorTotal: 450 }), "Penne à bolonhesa e molho branco (30 convidados, R$ 15,00 cada, total R$ 450,00)");
  assert.equal(textoAdicionalContrato({ ...base, unidadeCobranca: "VALOR_FIXO", quantidade: 1, valorUnitario: 200, valorTotal: 200 }), "Penne à bolonhesa e molho branco (R$ 200,00)");
  assert.equal(textoAdicionalContrato({ ...base, unidadeCobranca: "VALOR_FIXO", quantidade: 2, valorUnitario: 200, valorTotal: 400 }), "Penne à bolonhesa e molho branco (2x, R$ 200,00 cada, total R$ 400,00)");
  assert.equal(textoAdicionalContrato({ ...base, unidadeCobranca: "HORA", quantidade: 1, valorUnitario: 300, valorTotal: 300, observacoes: "  após as 21h;  " }), "Penne à bolonhesa e molho branco (1 hora, R$ 300,00; após as 21h)");
});

test("V6: sem testemunhas e sem o tema repetido nas observações", () => {
  const s = snapshotPesado("COMPLETA");
  const v5 = oficial(s, 5);
  const d = oficial(s);
  assert.ok(v5.assinatura.some((item) => item.startsWith("TESTEMUNHA")), "a V5 tinha testemunhas");
  assert.equal(d.assinatura.some((item) => /TESTEMUNHA/i.test(item)), false);
  assert.deepEqual(d.assinatura, v5.assinatura.filter((item) => !item.startsWith("TESTEMUNHA")));
  assert.equal(d.observacoes.some((item) => item.startsWith("Tema: ")), false);
  assert.deepEqual(d.observacoes, v5.observacoes.filter((item) => !item.startsWith("Tema: ")));
  assert.match(d.contratante.join(" "), /Tema: /, "o tema continua na identificação das partes");
});

test("V6: PDF determinístico e em 2 páginas em todos os pacotes, mesmo no caso pesado", () => {
  for (const codigo of ["POCKET", "MINI_FESTA", "COMPACTA", "ESSENCIAL", "COMPLETA", "PREMIUM", "PIZZA_PARTY"]) {
    const d = oficial(snapshotPesado(codigo));
    const pdf = gerarPdfContratoOficial(d);
    assert.deepEqual(pdf, gerarPdfContratoOficial(oficial(snapshotPesado(codigo))), `${codigo} determinístico`);
    assert.equal(paginas(pdf), 2, `${codigo} em 2 páginas`);
    assert.ok(paginas(gerarPdfContratoOficial(oficial(snapshotPesado(codigo), 5))) >= 3, `${codigo}: a V5 ocupava 3 páginas`);
  }
});
