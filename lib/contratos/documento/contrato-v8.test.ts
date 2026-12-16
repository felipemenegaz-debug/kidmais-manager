import assert from "node:assert/strict";
import test from "node:test";
import { gerarPdfContratoOficial, hashPdfContratoOficial, renderizarContratoOficial, type ContratoOficialTemplateVersao } from "./index.ts";
import { diaBrasilia, diaBrasiliaIso, diaEHoraBrasilia, momentoBrasilia } from "./datas-brasilia.ts";
import { MODELOS_OFICIAIS } from "./oficial/configuracao.ts";
import { anexarRegistroAssinaturas, type DadosRegistroAssinaturas } from "./oficial/registro-assinaturas-pdf.ts";
import { renderizarModeloEmpresa } from "../modelo-empresa/renderizar.ts";
import type { ConteudoModelo } from "../modelo-empresa/conteudo.ts";
import type { ContratoSnapshot } from "../repositories/models.ts";
import { SNAP_V3_COM_SALAO } from "./salao-snapshots.test-apoio.ts";

/** Contrato V8 e contrato com assinaturas (16/12/2026): o dia da criação no contrato e as datas numa página final. */
const hash = "c".repeat(64);
const NOITE = "2026-12-17T01:30:00Z"; // 22h30 de 16/12 em Brasília
const oficial = (codigo: string, templateVersao: ContratoOficialTemplateVersao = 8, geradoEm: string | undefined = NOITE) => {
  const snapshot = structuredClone(SNAP_V3_COM_SALAO) as ContratoSnapshot;
  snapshot.evento.pacote.codigo = codigo;
  const d = renderizarContratoOficial({ snapshot, numeroVersao: 1, snapshotHash: hash, geradoEm, templateVersao });
  assert.ok(d, codigo);
  return d;
};
const paginas = (pdf: Buffer) => Number([...pdf.toString("latin1").matchAll(/\/Type \/Pages .*\/Count (\d+)/g)].at(-1)?.[1]);

test("dia e hora de Brasília: às 22h30 ainda é o mesmo dia", () => {
  assert.equal(diaBrasiliaIso(NOITE), "2026-12-16");
  assert.equal(diaBrasilia(new Date(NOITE)), "16/12/2026");
  assert.equal(diaEHoraBrasilia("2026-12-16 22:30:05.123456-03"), "16/12/2026 às 22:30:05");
  assert.equal(diaEHoraBrasilia("2026-12-17 03:00:00+00"), "17/12/2026 às 00:00:00");
  assert.throws(() => diaBrasilia("sem data"), /inválida/);
  assert.equal(momentoBrasilia(NOITE), "16/12/2026 às 22:30");
  assert.equal(momentoBrasilia("sem data"), null);
});

test("V8 registrada continua valendo (a V9 é o padrão desde 16/12/2026): mesmas cláusulas da V7, com o dia da criação na primeira página e na formalização", () => {
  for (const codigo of Object.keys(MODELOS_OFICIAIS)) {
    const v7 = oficial(codigo, 7);
    const v8 = oficial(codigo);
    assert.equal(v8.templateVersao, 8, codigo);
    assert.equal(v8.modeloCodigo, v7.modeloCodigo.replace(/_V7$/, "_V8"));
    assert.equal(v8.criadoEm, "16/12/2026");
    assert.equal(v8.assinatura[0], "Brasília. Contrato criado em 16/12/2026.");
    assert.deepEqual(v8.assinatura.slice(1), v7.assinatura.slice(1));
    const semDatas = { modeloCodigo: "", templateVersao: 0, criadoEm: undefined, assinatura: [] };
    assert.deepEqual({ ...v8, ...semDatas }, { ...v7, ...semDatas }, `${codigo}: só código, versão e datas mudam`);
    const pdf = gerarPdfContratoOficial(v8);
    assert.ok(pdf.toString("latin1").includes("(Contrato criado em 16/12/2026)"), codigo);
    assert.equal(paginas(pdf), paginas(gerarPdfContratoOficial(v7)), `${codigo}: mesmo número de páginas`);
    assert.equal(v7.criadoEm, undefined);
    assert.doesNotMatch(gerarPdfContratoOficial(v7).toString("latin1"), /Contrato criado em/);
  }
});

const DADOS: DadosRegistroAssinaturas = {
  numeroVersao: 2, criadoEm: "2026-12-14T13:00:00Z", marca: { kidmais: true, nome: "Kidmais" },
  assinaturas: [
    { parte: "CONTRATANTE", nome: "Maria da Conceição Araújo", assinadoEm: NOITE, metodo: "Código de confirmação enviado ao contratante", metodoCurto: "Com código enviado ao cliente" },
    { parte: "CONTRATADA", nome: "Ana Souza", assinadoEm: "2026-12-15T12:00:00Z", metodo: "Sessão reautenticada", metodoCurto: "Com senha confirmada" },
  ],
};

/** Confere o arquivo como um leitor: segue startxref → /Prev e acha cada objeto na posição declarada. */
function conferirPdf(pdf: Buffer) {
  const s = pdf.toString("latin1");
  let pos = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)![1]);
  let secoes = 0;
  for (;;) {
    secoes++;
    const fim = s.indexOf("trailer\n", pos);
    const linhas = s.slice(pos, fim).split("\n");
    assert.equal(linhas[0], "xref");
    for (let i = 1; i < linhas.length && linhas[i];) {
      const [primeiro, quantos] = linhas[i++].split(" ").map(Number);
      for (let k = 0; k < quantos; k++, i++) {
        assert.equal(linhas[i].length, 19, "cada entrada tem 20 bytes com a quebra");
        if (linhas[i].endsWith("n ")) assert.ok(s.startsWith(`${primeiro + k} 0 obj\n`, Number(linhas[i].slice(0, 10))), `objeto ${primeiro + k}`);
      }
    }
    const anterior = /\/Prev (\d+)/.exec(s.slice(fim, s.indexOf("startxref", fim)));
    if (!anterior) return secoes;
    pos = Number(anterior[1]);
  }
}

test("contrato com assinaturas: bytes originais no começo, uma página a mais e as datas de cada parte", () => {
  for (const codigo of Object.keys(MODELOS_OFICIAIS)) {
    const original = gerarPdfContratoOficial(oficial(codigo));
    const junto = anexarRegistroAssinaturas(original, DADOS);
    assert.ok(junto.subarray(0, original.length).equals(original), `${codigo}: o contrato aceito continua inteiro`);
    assert.equal(paginas(junto), paginas(original) + 1, codigo);
    assert.equal(conferirPdf(junto), 2);
    const novo = junto.subarray(original.length).toString("latin1");
    for (const trecho of ["Contrato criado em 14/12/2026 às 10:00:00", "Assinado por todas as partes em 16/12/2026 às 22:30:00", "CONTRATANTE (cliente): assinado por Maria da Conceição Araújo",
      "Assinou em 16/12/2026 às 22:30:00", "CONTRATADA (buffet): assinado por Ana Souza", "Assinou em 15/12/2026 às 09:00:00", "(UTC-03:00", hashPdfContratoOficial(original), "/Logo Do"])
      assert.ok(novo.includes(trecho) || novo.includes(trecho.replace(/[()]/g, "\\$&")), `${codigo}: ${trecho}`);
    assert.ok(novo.indexOf("Ana Souza") < novo.indexOf("Maria da"), "na ordem em que assinaram");
    assert.ok(anexarRegistroAssinaturas(original, DADOS).equals(junto), "determinístico");
  }
});

test("contrato com assinaturas: modelo da empresa, sem logo, leva o nome do buffet e iA.Fest", () => {
  const conteudo: ConteudoModelo = { titulo: "Contrato do Buffet", contratada: { nome: "Buffet Alegria Ltda", documento: "", endereco: "", representante: "" }, preambulo: [],
    clausulas: [{ titulo: "Objeto", texto: "Festa {{festa.pacote}} em {{festa.data}}." }], observacoes: [], cidadeAssinatura: "Goiânia/GO" };
  const d = renderizarModeloEmpresa({ id: "11111111-2222-4333-8444-555555555555", versao: 3, conteudo }, { snapshot: SNAP_V3_COM_SALAO as ContratoSnapshot, numeroVersao: 1, snapshotHash: hash, geradoEm: NOITE });
  assert.equal(d.criadoEm, "16/12/2026");
  assert.equal(d.assinatura[0], "Goiânia/GO. Contrato criado em 16/12/2026.", "o fecho tem o mesmo dia da primeira página");
  // Gerado antes do bloco único (16/12/2026): sem a área reservada, o registro continua na página separada.
  const original = gerarPdfContratoOficial({ ...d, blocoAssinaturas: undefined, marca: { kidmais: false, nome: "Buffet Alegria" } }, { logo: false });
  const junto = anexarRegistroAssinaturas(original, { ...DADOS, marca: { kidmais: false, nome: "Buffet Alegria" } });
  assert.equal(conferirPdf(junto), 2);
  const novo = junto.subarray(original.length).toString("latin1");
  assert.ok(novo.includes("Buffet Alegria") && novo.includes("iA.Fest"));
  assert.doesNotMatch(novo, /Kidmais|\/Logo/);
});

test("contrato com assinaturas: PDF de outra origem, alterado ou com uma só assinatura é recusado", () => {
  const original = gerarPdfContratoOficial(oficial("POCKET"));
  assert.throws(() => anexarRegistroAssinaturas(original, { ...DADOS, assinaturas: DADOS.assinaturas.slice(0, 1) }), /todas as partes/);
  assert.throws(() => anexarRegistroAssinaturas(Buffer.from("%PDF-1.7\nqualquer"), DADOS), /fora do formato/);
  assert.throws(() => anexarRegistroAssinaturas(original.subarray(0, original.length - 3), DADOS), /fora do formato/);
  assert.throws(() => anexarRegistroAssinaturas(anexarRegistroAssinaturas(original, DADOS), DADOS), /fora do formato/, "nunca duas vezes");
});

test("contrato com assinaturas: nomes muito longos ainda cabem numa página", () => {
  const nome = "Maria Aparecida dos Santos Albuquerque de Oliveira Cavalcanti ".repeat(3).trim();
  const junto = anexarRegistroAssinaturas(gerarPdfContratoOficial(oficial("COMPLETA")), { ...DADOS, assinaturas: DADOS.assinaturas.map((a) => ({ ...a, nome })) });
  assert.equal(conferirPdf(junto), 2);
});

test("contrato com assinaturas: contrato longo, com lista de páginas acima de 4.096 bytes", () => {
  const d = oficial("POCKET");
  const original = gerarPdfContratoOficial({ ...d, clausulas: Array.from({ length: 500 }, (_, i) => ({ numero: i + 1, texto: "Texto longo da cláusula. ".repeat(260) })) });
  const lista = /\/Type \/Pages \/Kids \[([^\]]+)\]/.exec(original.toString("latin1"))![1];
  assert.ok(lista.length > 4096, "lista com " + lista.length + " bytes");
  const junto = anexarRegistroAssinaturas(original, DADOS);
  assert.ok(junto.subarray(0, original.length).equals(original));
  assert.equal(paginas(junto), paginas(original) + 1);
  assert.equal(conferirPdf(junto), 2);
});
