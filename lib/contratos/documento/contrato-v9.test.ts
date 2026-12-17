import assert from "node:assert/strict";
import test from "node:test";
import { gerarPdfContratoOficial, hashPdfContratoOficial, renderizarContratoOficial, type ContratoOficialTemplateVersao } from "./index.ts";
import { MODELOS_OFICIAIS } from "./oficial/configuracao.ts";
import type { ContratoOficialRenderizado } from "./oficial/models.ts";
import { AREA_ASSINATURAS, CHAVE_AREA_ASSINATURAS } from "./oficial/pdf.ts";
import { anexarRegistroAssinaturas, type DadosRegistroAssinaturas } from "./oficial/registro-assinaturas-pdf.ts";
import { larguraTextoPdf } from "./nome-empresa-pdf.ts";
import { renderizarModeloEmpresa } from "../modelo-empresa/renderizar.ts";
import type { ContratoSnapshot } from "../repositories/models.ts";
import { SNAP_V3_COM_SALAO } from "./salao-snapshots.test-apoio.ts";

/** Contrato V9 (16/12/2026): bloco único "Assinaturas" na última página, preenchido depois da última assinatura. */
const hash = "d".repeat(64);
const NOITE = "2026-12-17T01:30:00Z"; // 22h30 de 16/12 em Brasília
const CODIGOS = Object.keys(MODELOS_OFICIAIS);
const oficial = (codigo: string, templateVersao?: ContratoOficialTemplateVersao, mudar: (s: ContratoSnapshot) => void = () => {}, geradoEm: string | undefined = NOITE) => {
  const snapshot = structuredClone(SNAP_V3_COM_SALAO) as ContratoSnapshot;
  snapshot.evento.pacote.codigo = codigo;
  mudar(snapshot);
  const d = renderizarContratoOficial({ snapshot, numeroVersao: 3, snapshotHash: hash, geradoEm, templateVersao });
  assert.ok(d, codigo);
  return d;
};
const lido = (pdf: Buffer) => pdf.toString("latin1").replace(/\\([()\\])/g, "$1");
const paginas = (pdf: Buffer) => Number([...pdf.toString("latin1").matchAll(/\/Type \/Pages .*\/Count (\d+)/g)].at(-1)?.[1]);
const dados = (cliente = "Maria da Conceição Araújo", buffet = "Ana Souza"): DadosRegistroAssinaturas => ({
  numeroVersao: 3, criadoEm: NOITE, marca: { kidmais: true, nome: "Kidmais" },
  assinaturas: [
    { parte: "CONTRATANTE", nome: cliente, assinadoEm: "2026-12-18T02:30:59Z", metodo: "Código", metodoCurto: "Com código enviado ao cliente" },
    { parte: "CONTRATADA", nome: buffet, assinadoEm: "2026-12-17T12:05:00Z", metodo: "Sessão", metodoCurto: "Com senha confirmada" },
  ],
});
/** Texto da página na ordem em que foi escrito, sem espaços. */
const escrito = (conteudo: string) => [...conteudo.matchAll(/ Tm \((.*)\) Tj/g)].map((m) => m[1]).join("").replaceAll(" ", "");
const dentroDaMargem = (conteudo: string) => {
  for (const m of conteudo.matchAll(/\/F[12] (\S+) Tf .*? 1 0 0 1 (\S+) \S+ Tm \((.*)\) Tj/g))
    assert.ok(Number(m[2]) + larguraTextoPdf(m[3], Number(m[1])) <= 48 + AREA_ASSINATURAS.largura + 0.01, m[3]);
};
/** Última definição de cada objeto, como um leitor de PDF resolve (a xref mais nova vence). */
function objetos(pdf: Buffer) {
  const s = pdf.toString("latin1");
  const achados = new Map<number, string>();
  let pos = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)![1]);
  for (;;) {
    const fim = s.indexOf("trailer\n", pos);
    const linhas = s.slice(pos, fim).split("\n");
    assert.equal(linhas[0], "xref");
    for (let i = 1; linhas[i];) {
      const [primeiro, quantos] = linhas[i++].split(" ").map(Number);
      for (let k = 0; k < quantos; k++, i++) {
        assert.equal(linhas[i].length, 19);
        if (!linhas[i].endsWith("n ")) continue;
        const inicio = Number(linhas[i].slice(0, 10));
        assert.ok(s.startsWith(`${primeiro + k} 0 obj\n`, inicio), `objeto ${primeiro + k}`);
        if (!achados.has(primeiro + k)) achados.set(primeiro + k, s.slice(inicio, s.indexOf("\nendobj\n", inicio)));
      }
    }
    const anterior = /\/Prev (\d+)/.exec(s.slice(fim, s.indexOf("startxref", fim)));
    if (!anterior) return achados;
    pos = Number(anterior[1]);
  }
}
/** Conteúdo da última página depois de resolver as referências. */
function ultimaPagina(pdf: Buffer) {
  const o = objetos(pdf);
  const ultima = Number(/(\d+) 0 R\]/.exec(o.get(2)!)![1]);
  const refs = /\/Contents (?:\[([^\]]+)\]|(\d+ 0 R))/.exec(o.get(ultima)!)!;
  return [...(refs[1] ?? refs[2]).matchAll(/(\d+) 0 R/g)].map((m) => o.get(Number(m[1]))!.replace(/\\([()\\])/g, "$1")).join("");
}

test("V9 é o padrão: cláusulas, partes e observações da V8; só o fecho muda", () => {
  for (const codigo of CODIGOS) {
    const v8 = oficial(codigo, 8);
    const { blocoAssinaturas, ...v9 } = oficial(codigo);
    assert.deepEqual(v9, { ...v8, modeloCodigo: v8.modeloCodigo.replace(/_V8$/, "_V9"), templateVersao: 9 }, codigo);
    assert.equal(v8.blocoAssinaturas, undefined);
    assert.equal(blocoAssinaturas?.criacao, "Brasília. Contrato criado em 16/12/2026. Versão 3.");
    assert.match(blocoAssinaturas!.partes[0], /^Contratante: .+, CPF /);
    assert.match(blocoAssinaturas!.partes[1], /^Contratada: .+, CNPJ /);
  }
  assert.equal(oficial("POCKET", 9, undefined, "").blocoAssinaturas, undefined, "sem instante (Wall-e), só o texto");
});

test("V9: bloco único na última página, sem os dois fechos antigos e sem mais páginas que a V8", () => {
  for (const codigo of CODIGOS) {
    const d = oficial(codigo);
    d.integridade.push("Assinaturas eletrônicas: a data e a hora de cada uma constam dos comprovantes desta versão.");
    const pdf = gerarPdfContratoOficial(d);
    const tudo = lido(pdf);
    assert.doesNotMatch(tudo, /INTEGRIDADE E ACEITE|FORMALIZAÇÃO|SHA-256|constam dos comprovantes/, codigo);
    assert.ok(!tudo.includes(hash), "hash completo só nos comprovantes");
    assert.ok(tudo.includes(`Integridade ${hash.slice(0, 16)}`), "rodapé mantém o começo do hash");
    const fim = ultimaPagina(pdf);
    for (const t of ["(ASSINATURAS)", "Brasília. Contrato criado em 16/12/2026. Versão 3.", "(As partes aceitam a assinatura eletrônica deste contrato.)", "Registro das assinaturas eletrônicas. Horário de Brasília.", "CONTRATADA (BUFFET)", "CONTRATANTE (CLIENTE)", "Comprovantes individuais"])
      assert.ok(fim.includes(t), `${codigo}: ${t}`);
    assert.doesNotMatch(tudo, /OTP|Alterações materiais/, codigo);
    assert.doesNotMatch(fim, /Assinado em/, "nada preenchido antes das assinaturas");
    assert.ok(paginas(pdf) <= paginas(gerarPdfContratoOficial(oficial(codigo, 8))), `${codigo}: ${paginas(pdf)} páginas`);
    assert.equal(tudo.split(`/${CHAVE_AREA_ASSINATURAS} [`).length, 2, "uma só área");
  }
});

test("assinado: datas na última página, sem página a mais e com os bytes aceitos no começo", () => {
  for (const codigo of CODIGOS) {
    const original = gerarPdfContratoOficial(oficial(codigo));
    const junto = anexarRegistroAssinaturas(original, dados());
    assert.ok(junto.subarray(0, original.length).equals(original), codigo);
    assert.equal(paginas(junto), paginas(original));
    const fim = ultimaPagina(junto);
    for (const t of ["CLÁUSULAS", "(ASSINATURAS)"]) assert.ok(lido(original).includes(t));
    assert.ok(fim.includes("(ASSINATURAS)"), "o conteúdo aceito continua na página");
    for (const t of ["(Ana Souza)", "(Assinado em 17/12/2026 às 09:05)", "(Com senha confirmada)", "(Maria da Conceição Araújo)", "(Assinado em 17/12/2026 às 23:30)", "(Com código enviado ao cliente)"])
      assert.ok(fim.includes(t), `${codigo}: ${t}`);
    assert.ok(fim.indexOf("(Ana Souza)") < fim.indexOf("(Maria da"), "buffet à esquerda");
    assert.doesNotMatch(lido(junto), /REGISTRO DAS ASSINATURAS/);
    assert.ok(anexarRegistroAssinaturas(original, dados()).equals(junto), "determinístico");
    assert.throws(() => anexarRegistroAssinaturas(junto, dados()), /fora do formato/, "nunca duas vezes");
  }
});

test("a área fica inteira dentro da página em qualquer ponto de quebra do contrato", () => {
  const base = oficial("COMPLETA");
  const normal: ContratoOficialRenderizado = { ...base, layout: undefined };
  for (const d of [base, normal]) for (let n = 0; n < 60; n++) {
    const pdf = gerarPdfContratoOficial({ ...d, observacoes: Array.from({ length: n }, (_, i) => `Linha ${i}`) });
    const area = new RegExp(`/${CHAVE_AREA_ASSINATURAS} \\[(\\S+) (\\S+) (\\S+) (\\S+)\\]`).exec(pdf.toString("latin1"))!.slice(1).map(Number);
    assert.ok(area[1] - area[3] - 11 >= 60 && area[1] < 742, `${n} linhas: topo ${area[1]}`);
    const fim = ultimaPagina(anexarRegistroAssinaturas(pdf, dados()));
    assert.ok(fim.includes("(ASSINATURAS)") && fim.includes("Contratante:"), `${n}: bloco inteiro na mesma página`);
    for (const m of fim.matchAll(/1 0 0 1 \S+ (\S+) Tm \((?:Com |Assinado|Maria|Ana )/g)) assert.ok(Number(m[1]) > area[1] - area[3] && Number(m[1]) < area[1] - 28, "dentro da caixa");
  }
});

test("nomes: quebram na coluna pela largura real; o que não cabe em duas linhas vai para a página separada, sem corte", () => {
  const original = gerarPdfContratoOficial(oficial("COMPLETA"));
  const maiusculas = "MARIA APARECIDA DOS SANTOS WANDERLEY ALBUQUERQUE";
  const fim = ultimaPagina(anexarRegistroAssinaturas(original, dados(maiusculas)));
  const linhas = [...fim.matchAll(/\/F2 8\.80 Tf \S+ \S+ \S+ rg 1 0 0 1 (\S+) (\S+) Tm \(([^)]+)\)/g)].filter((m) => maiusculas.includes(m[3]));
  assert.equal(linhas.map((m) => m[3]).join(" "), maiusculas);
  assert.equal(linhas.length, 2);
  for (const m of linhas) assert.ok(Number(m[1]) + larguraTextoPdf(m[3], 8.8) <= 48 + AREA_ASSINATURAS.largura);
  const larga = "W".repeat(30);
  const comLarga = anexarRegistroAssinaturas(original, dados(larga));
  assert.equal(paginas(comLarga), paginas(original), "palavra larga que cabe em duas linhas fica no bloco");
  const pedacos = [...ultimaPagina(comLarga).matchAll(/1 0 0 1 (\S+) \S+ Tm \((W+)\)/g)];
  assert.equal(pedacos.map((m) => m[2]).join(""), larga);
  assert.equal(pedacos.length, 2);
  for (const m of pedacos) assert.ok(Number(m[1]) + larguraTextoPdf(m[2], 8.8) <= 48 + AREA_ASSINATURAS.largura - AREA_ASSINATURAS.margem + 0.01);
  for (const nome of ["Maria Aparecida dos Santos Albuquerque de Oliveira ".repeat(4).trim(), "W".repeat(60)]) {
    const junto = anexarRegistroAssinaturas(original, dados(nome));
    assert.equal(paginas(junto), paginas(original) + 1, "página separada");
    const o = objetos(junto);
    const penultima = o.get(Number(/(\d+) 0 R \d+ 0 R\]/.exec(o.get(2)!)![1]))!;
    const aviso = Number(/\/Contents \[\d+ 0 R (\d+) 0 R\]/.exec(penultima)![1]);
    assert.match(o.get(aviso)!, /\(Nomes, datas e horários das duas assinaturas na página seguinte\.\)/, "a área não fica vazia");
    assert.doesNotMatch(ultimaPagina(junto), /sem alteração/);
    assert.ok(junto.subarray(0, original.length).equals(original));
    assert.match(ultimaPagina(junto), /REGISTRO DAS ASSINATURAS/);
    assert.doesNotMatch(ultimaPagina(junto), /[0-9a-f]{64}|SHA-256/, "código completo só nos comprovantes");
    assert.ok(escrito(ultimaPagina(junto)).includes(nome.replaceAll(" ", "")), "nome inteiro na página separada");
    dentroDaMargem(ultimaPagina(junto));
  }
});

test("nome mais largo que a página: quebra dentro da margem, sem perder letra e sem invadir a área", () => {
  for (const nome of ["W".repeat(80), "W".repeat(200), "MARIA WANDERLEY ".repeat(9).trim()]) {
    const original = gerarPdfContratoOficial(oficial("COMPLETA", undefined, (s) => { s.contratante.nomeCompleto = nome; }));
    const fim = ultimaPagina(original);
    const bloco = fim.slice(fim.indexOf("(ASSINATURAS)"));
    dentroDaMargem(bloco);
    assert.ok(escrito(bloco).includes(`Contratante:${nome.replaceAll(" ", "")},CPF`), nome.slice(0, 20));
    assert.equal(paginas(anexarRegistroAssinaturas(original, dados())), paginas(original));
  }
});

test("nome com quebra de linha não impede a emissão; V9 sem data de criação não vira PDF", () => {
  for (const codigo of CODIGOS) assert.equal(oficial(codigo, undefined, (s) => { s.contratante.nomeCompleto = "Maria\nSilva"; }).blocoAssinaturas!.partes[0].startsWith("Contratante: Maria Silva, CPF "), true);
  assert.throws(() => gerarPdfContratoOficial(oficial("POCKET", 9, undefined, "")), /sem a data de criação/);
  assert.ok(gerarPdfContratoOficial(oficial("POCKET", 8, undefined, "")).length, "até a V8, como antes");
});

test("contrato até a V8 continua com a página separada", () => {
  const original = gerarPdfContratoOficial(oficial("COMPLETA", 8));
  assert.ok(!original.includes(CHAVE_AREA_ASSINATURAS));
  const junto = anexarRegistroAssinaturas(original, dados());
  assert.equal(paginas(junto), paginas(original) + 1);
  assert.match(ultimaPagina(junto), /REGISTRO DAS ASSINATURAS/);
  assert.ok(ultimaPagina(junto).includes(hashPdfContratoOficial(original)), "até a V8 o código completo continua na página");
});

test("texto do contrato não forja a área: quem manda é o dicionário da última página", () => {
  const falso = `/Contents 9 0 R /${CHAVE_AREA_ASSINATURAS} [48 400.00 499.28 80] >>`;
  const d = oficial("POCKET", 8, (s) => { s.contratante.nomeCompleto = falso; });
  const junto = anexarRegistroAssinaturas(gerarPdfContratoOficial(d), dados());
  assert.match(ultimaPagina(junto), /REGISTRO DAS ASSINATURAS/);
});

test("modelo da empresa: o mesmo bloco, sem frase que o buffet não escreveu, e preenchido na última página", () => {
  const conteudo = { titulo: "Contrato do Buffet", contratada: { nome: "Buffet Alegria Ltda", documento: "", endereco: "", representante: "" }, preambulo: [],
    clausulas: [{ titulo: "Objeto", texto: "Festa {{festa.pacote}} em {{festa.data}}." }], observacoes: [], cidadeAssinatura: "Goiânia/GO" };
  const d = renderizarModeloEmpresa({ id: "11111111-2222-4333-8444-555555555555", versao: 3, conteudo }, { snapshot: SNAP_V3_COM_SALAO as ContratoSnapshot, numeroVersao: 1, snapshotHash: hash, geradoEm: NOITE });
  const original = gerarPdfContratoOficial({ ...d, marca: { kidmais: false, nome: "Buffet Alegria" } }, { logo: false });
  const antes = ultimaPagina(original);
  assert.ok(antes.includes("(Goiânia/GO. Contrato criado em 16/12/2026. Versão 1.)") && antes.includes("(Contratada: Buffet Alegria Ltda)"));
  assert.doesNotMatch(antes, /As partes aceitam|OTP|FORMALIZAÇÃO|INTEGRIDADE E/);
  const junto = anexarRegistroAssinaturas(original, { ...dados(), marca: { kidmais: false, nome: "Buffet Alegria" } });
  assert.equal(paginas(junto), paginas(original));
  assert.ok(ultimaPagina(junto).includes("(Assinado em 17/12/2026 às 23:30)"));
  assert.doesNotMatch(lido(junto), /Kidmais|\/Logo/);
});
