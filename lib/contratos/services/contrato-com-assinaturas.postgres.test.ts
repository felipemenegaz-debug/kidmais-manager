import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, cenario, congelarEAssinarKidmais, cpfValido, dia, executor, id, poolNaTransacao, validarAgora,
} from "../../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";

/**
 * Contrato com as datas das assinaturas (164) no PostgreSQL DESCARTÁVEL, pelo caminho real: gerar, buffet assina, libera,
 * cliente assina com código. Roda na 164 (grava o arquivo único) e na 162 (código novo sobre schema anterior: nada muda).
 * Cada teste termina em ROLLBACK.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
let a: Client;
let com164 = false;
type Operar = Parameters<typeof congelarEAssinarKidmais>[1];
const MODELO = {
  titulo: "Contrato", contratada: { nome: "Buffet Teste Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
  preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste",
  clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} para {{contratante.nome}}." }],
};
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  com164 = (await a.query<{ ok: boolean }>("SELECT to_regprocedure('kidmais164_contrato_assinado_coerente()') IS NOT NULL AS ok")).rows[0].ok;
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

async function emTx(corpo: () => Promise<void>) {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try { await corpo(); } finally { await a.query("ROLLBACK"); restaurarAmbiente(); restaurarPool(); }
}
async function recusa(p: () => Promise<unknown>, re: RegExp, rotulo: string) {
  await a.query("SAVEPOINT recusa");
  try { await assert.rejects(p(), (e) => re.test((e as Error).message), rotulo); } finally { await a.query("ROLLBACK TO SAVEPOINT recusa"); }
}

/** Contrato nativo assinado pelo buffet e liberado ao cliente. */
async function aguardandoCliente(diasAteFesta = 130) {
  const c = await cenario(a, 0);
  const nativo = await catalogoNativo(a, c);
  await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)`,
    [c.empresa, JSON.stringify(MODELO), "a".repeat(64), c.usuario]);
  const cpf = cpfValido();
  const clienteId = await id(a,
    `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
     VALUES ('Cliente Papel Sintético', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
    [cpf, c.empresa, `${randomUUID()}@example.invalid`]);
  const aniversariante = await id(a, `INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, 'Aniversariante') RETURNING id`, [clienteId]);
  await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
  const fechamento = await id(a, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
        categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, aniversariante_id, status)
      SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $5::uuid, $6::uuid, 'AGUARDANDO_CONTRATO'
        FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`,
    [dia(diasAteFesta), nativo.turno, c.empresa, c.pacote, clienteId, aniversariante]);
  const contratos = carregar<typeof import("./contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
  const gerado = await contratos.gerarContrato({ fechamentoId: fechamento } as never, { usuarioId: c.usuario, origem: "SISTEMA", executor: executor(a) } as never) as { contrato: { id: string }; versao: { id: string } };
  const adm = carregar<typeof import("./administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
  await congelarEAssinarKidmais(a, adm.operarContrato as unknown as Operar, gerado.versao.id, c.empresa, c.token, nativo.tokenRepresentante);
  await validarAgora(a);
  return { c, nativo, contratoId: gerado.contrato.id, versaoId: gerado.versao.id, cpf };
}

type Doc = { id: string; categoria: string; revisao: number; snapshot_hash: string; pdf_hash: string; conteudo_pdf: Buffer; criado_em: Date; documento_origem_id?: string };
const documentos = async (versaoId: string) => (await a.query<Doc>("SELECT * FROM contrato_documentos WHERE contrato_versao_id=$1 ORDER BY criado_em", [versaoId])).rows;
const brasilia = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const inserir = (versaoId: string, d: { revisao: number; snapshot: string; pdf: Buffer; origem: string | null; categoria?: string }) =>
  a.query(`INSERT INTO contrato_documentos(contrato_versao_id,categoria,revisao,snapshot_hash,template_codigo,template_versao,pdf_hash,tamanho_bytes,conteudo_pdf,documento_origem_id)
    VALUES($1,$2,$3,$4,'CONTRATO_COM_ASSINATURAS_V1',1,$5,$6,$7,$8)`, [versaoId, d.categoria ?? "CONTRATO_ASSINADO", d.revisao, d.snapshot, sha(d.pdf), d.pdf.length, d.pdf, d.origem]);

test("aceite real: um arquivo único com as datas, ligado ao contrato aceito e com os bytes dele no começo", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const x = await aguardandoCliente();
    const antes = await documentos(x.versaoId);
    const original = antes.filter((d) => d.categoria === "CONTRATO").at(-1)!;
    assert.match(original.conteudo_pdf.toString("latin1"), new RegExp("Contrato criado em " + brasilia(original.criado_em)), "data de criação no contrato");
    assert.equal(antes.filter((d) => d.categoria === "CONTRATO_ASSINADO").length, 0, "só o buffet assinou: nenhum arquivo único");
    await assinarComoCliente(x.contratoId, x.cpf);
    await validarAgora(a);
    const depois = await documentos(x.versaoId);
    assert.equal(depois.find((d) => d.id === original.id)!.pdf_hash, original.pdf_hash);
    assert.equal(depois.filter((d) => d.categoria === "COMPROVANTE_ASSINATURA").length, 2, "comprovantes continuam");
    const unico = depois.filter((d) => d.categoria === "CONTRATO_ASSINADO");
    const servico = carregar<typeof import("./contrato-com-assinaturas.ts")>("lib/contratos/services/contrato-com-assinaturas.ts");
    const publicos = await servico.comprovantesDoContextoPublico(executor(a), x.versaoId);
    assert.deepEqual(publicos.map((p) => p.parte).sort(), ["CLIENTE", "KIDMAIS"]);
    // Aqui tudo corre numa transação só e o now() do cliente é o início dela; por isso a ordem é conferida pelo instante.
    assert.deepEqual(publicos.map((p) => p.assinado_em), publicos.map((p) => p.assinado_em).sort(), "por instante");
    for (const p of publicos) {
      assert.match(p.assinado_em, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "ISO, lido por todo navegador");
      const gravado = (await a.query<{ em: Date }>("SELECT assinado_em AS em FROM contrato_assinaturas WHERE contrato_versao_id=$1 AND parte=$2", [x.versaoId, p.parte])).rows[0].em;
      assert.equal(new Date(p.assinado_em).getTime(), gravado.getTime(), "mesmo instante");
    }
    if (!com164) { assert.equal(unico.length, 0); assert.equal(await servico.contratoComAssinaturasDaVersao(executor(a), x.versaoId), null); return; }
    assert.equal(unico.length, 1);
    const u = unico[0];
    assert.equal(u.documento_origem_id, original.id);
    assert.equal(u.pdf_hash, sha(u.conteudo_pdf));
    assert.ok(u.conteudo_pdf.subarray(0, original.conteudo_pdf.length).equals(original.conteudo_pdf), "bytes do contrato aceito intactos");
    const texto = u.conteudo_pdf.subarray(original.conteudo_pdf.length).toString("latin1");
    const paginas = (pdf: Buffer) => [...pdf.toString("latin1").matchAll(/\/Type \/Pages .*\/Count (\d+)/g)].at(-1)![1];
    assert.equal(paginas(u.conteudo_pdf), paginas(original.conteudo_pdf), "datas no bloco da última página, sem página a mais");
    assert.doesNotMatch(texto, /REGISTRO DAS ASSINATURAS/);
    assert.ok(texto.includes("Com senha confirmada") && texto.includes("Com código enviado ao cliente"));
    const assinaturas = (await a.query<{ parte: string; assinado_em: Date; metodo: string }>("SELECT parte,assinado_em,metodo FROM contrato_assinaturas WHERE contrato_versao_id=$1", [x.versaoId])).rows;
    assert.equal(assinaturas.length, 2);
    for (const s of assinaturas) assert.ok(texto.includes("Assinado em " + brasilia(s.assinado_em)), s.parte);
    assert.equal(await servico.contratoComAssinaturasDaVersao(executor(a), x.versaoId), u.id);

    const maisBytes = Buffer.concat([original.conteudo_pdf, Buffer.from("x")]);
    const base = { revisao: original.revisao, snapshot: original.snapshot_hash, pdf: maisBytes, origem: original.id };
    await recusa(() => inserir(x.versaoId, base), /kidmais164_documentos_assinado_uk/, "segundo arquivo único");
    await recusa(() => inserir(x.versaoId, { ...base, pdf: original.conteudo_pdf }), /preservar os bytes/, "sem página nova");
    const trocado = Buffer.from(maisBytes); trocado[20] ^= 1;
    await recusa(() => inserir(x.versaoId, { ...base, pdf: trocado }), /preservar os bytes/, "byte alterado");
    await recusa(() => inserir(x.versaoId, { ...base, origem: u.id }), /sem o contrato aceito correspondente/, "origem que não é contrato");
    await recusa(() => inserir(x.versaoId, { ...base, origem: null }), /sem o contrato aceito correspondente/, "sem origem");
    await recusa(() => inserir(x.versaoId, { ...base, snapshot: "f".repeat(64) }), /sem o contrato aceito correspondente|snapshot|retrato/i, "outro retrato");
    await recusa(() => inserir(x.versaoId, { ...base, categoria: "COMPROVANTE_ASSINATURA" }), /kidmais164_documentos_origem_check/, "origem em outra categoria");
    const down = readFileSync("database/rollback/20261216_164_contrato_com_assinaturas_down.sql", "utf8").replace(/^BEGIN[^;]*;/m, "").replace(/^COMMIT;/m, "");
    await recusa(() => a.query("SET LOCAL kidmais.rollback_164 = 'remover-contrato-com-assinaturas-vazio';" + down), /há contratos com assinaturas gravados/, "down com dados");
  });
});

test("só a assinatura do buffet não basta para o arquivo único", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com164) return t.skip("modelo sem a 164");
  await emTx(async () => {
    const x = await aguardandoCliente();
    const o = (await documentos(x.versaoId)).filter((d) => d.categoria === "CONTRATO").at(-1)!;
    await recusa(() => inserir(x.versaoId, { revisao: o.revisao, snapshot: o.snapshot_hash, pdf: Buffer.concat([o.conteudo_pdf, Buffer.from("x")]), origem: o.id }),
      /exige as duas assinaturas/, "só o buffet");
  });
});

test("falha ao gravar o arquivo único não derruba a assinatura do cliente", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com164) return t.skip("modelo sem a 164");
  await emTx(async () => {
    const x = await aguardandoCliente();
    await a.query(`CREATE FUNCTION pg_temp.falhar() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'falha simulada'; END $$`);
    await a.query("CREATE TRIGGER a_falha BEFORE INSERT ON contrato_documentos FOR EACH ROW WHEN (NEW.categoria='CONTRATO_ASSINADO') EXECUTE FUNCTION pg_temp.falhar()");
    await assinarComoCliente(x.contratoId, x.cpf);
    await validarAgora(a);
    const docs = await documentos(x.versaoId);
    assert.equal(docs.filter((d) => d.categoria === "CONTRATO_ASSINADO").length, 0);
    assert.equal(docs.filter((d) => d.categoria === "COMPROVANTE_ASSINATURA").length, 2);
    assert.equal((await a.query("SELECT status FROM contrato_versoes WHERE id=$1", [x.versaoId])).rows[0].status, "ASSINADA");
  });
});

test("falha já na consulta que detecta a 164 não derruba a assinatura do cliente", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const x = await aguardandoCliente();
    const original = a.query.bind(a);
    let falhas = 0;
    // Erro real do servidor (a transação fica abortada): só o SAVEPOINT aberto antes da consulta a recupera.
    (a as unknown as { query: unknown }).query = (sql: unknown, ...resto: unknown[]) => {
      const texto = typeof sql === "string" ? sql : (sql as { text?: string })?.text ?? "";
      if (/attname='documento_origem_id'/.test(texto)) { falhas++; return original("SELECT 1/0 AS ok"); }
      return (original as (...p: unknown[]) => unknown)(sql, ...resto);
    };
    try { await assinarComoCliente(x.contratoId, x.cpf); } finally { delete (a as unknown as { query?: unknown }).query; }
    assert.ok(falhas > 0, "a detecção falhou de verdade");
    await validarAgora(a);
    const docs = await documentos(x.versaoId);
    assert.equal(docs.filter((d) => d.categoria === "CONTRATO_ASSINADO").length, 0);
    assert.equal(docs.filter((d) => d.categoria === "COMPROVANTE_ASSINATURA").length, 2);
    assert.equal((await a.query("SELECT status FROM contrato_versoes WHERE id=$1", [x.versaoId])).rows[0].status, "ASSINADA");
  });
});

test("original logo abaixo de 10 MiB ainda ganha o arquivo único; o limite do original não muda", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!com164) return t.skip("modelo sem a 164");
  const LIMITE = 10 * 1024 * 1024;
  const { anexarRegistroAssinaturas } = carregar<typeof import("../documento/oficial/registro-assinaturas-pdf.ts")>("lib/contratos/documento/oficial/registro-assinaturas-pdf.ts");
  const { gerarPdfContratoOficial } = carregar<typeof import("../documento/oficial/pdf.ts")>("lib/contratos/documento/oficial/pdf.ts");
  const { guardarDocumento } = carregar<typeof import("../storage/postgres.ts")>("lib/contratos/storage/postgres.ts");
  const comTexto = (n: number) => gerarPdfContratoOficial({
    templateVersao: 1, modeloCodigo: "TESTE_V1", pacoteCodigo: "TESTE", pacoteNome: "Teste", homologadoParaProducao: true, titulo: "Contrato", subtitulo: "Teste",
    avisoHomologacao: null, contratada: ["CONTRATADA: Teste."], contratante: ["CONTRATANTE: Teste."], preambulo: [], observacoes: [], integridade: [], assinatura: ["Teste."],
    clausulas: Array.from({ length: n }, (_, i) => ({ numero: i + 1, texto: "Texto longo da cláusula. ".repeat(400) })),
  } as never, { logo: false });
  // Tamanho por cláusula medido; chega perto do limite sem passar dele.
  const porClausula = (comTexto(40).length - comTexto(20).length) / 20;
  let n = Math.floor(LIMITE / porClausula);
  let original = comTexto(n);
  while (original.length > LIMITE) original = comTexto(--n);
  assert.ok(LIMITE - original.length < 2 * porClausula, "perto do limite");
  const unico = anexarRegistroAssinaturas(original, { numeroVersao: 1, criadoEm: "2026-12-14T13:00:00Z", marca: { kidmais: false, nome: "Buffet Teste" }, assinaturas: [
    { parte: "CONTRATADA", nome: "Ana", assinadoEm: "2026-12-15T12:00:00Z", metodo: "Sessão", metodoCurto: "Com senha confirmada" }, { parte: "CONTRATANTE", nome: "Maria", assinadoEm: "2026-12-16T12:00:00Z", metodo: "Código", metodoCurto: "Com código enviado ao cliente" }] });
  assert.ok(unico.subarray(0, original.length).equals(original));
  const gravados: number[] = [];
  const tx = { query: async (_s: string, v: unknown[]) => { gravados.push(v[6] as number); return { rows: [{}], rowCount: 1 }; } } as never;
  const guardar = (categoria: "CONTRATO" | "CONTRATO_ASSINADO", pdf: Buffer) =>
    guardarDocumento(tx, { versaoId: "v", categoria, revisao: 1, snapshotHash: "a", templateCodigo: "T", usuarioId: null, pdf, ...(categoria === "CONTRATO" ? {} : { origemId: "o" }) });
  const cheio = Buffer.concat([original, Buffer.alloc(LIMITE - original.length)]);
  await guardar("CONTRATO", cheio);
  await guardar("CONTRATO_ASSINADO", Buffer.concat([cheio, unico.subarray(original.length)]));
  assert.equal(gravados[0], LIMITE);
  assert.ok(gravados[1] > LIMITE, "o original no teto e a página das assinaturas cabem");
  await assert.rejects(guardar("CONTRATO", Buffer.alloc(LIMITE + 1)), /limite de 10 MB/);
  await assert.rejects(guardar("CONTRATO_ASSINADO", Buffer.alloc(LIMITE + 1024 * 1024 + 1)), /limite de 10 MB/);

  // No banco de verdade: o gatilho e as restrições da 164 aceitam o arquivo acima de 10 MiB ligado ao original no teto.
  await emTx(async () => {
    const x = await aguardandoCliente();
    const o = (await documentos(x.versaoId)).filter((d) => d.categoria === "CONTRATO").at(-1)!;
    await recusa(() => inserir(x.versaoId, { revisao: o.revisao, snapshot: o.snapshot_hash, pdf: Buffer.concat([o.conteudo_pdf, Buffer.alloc(LIMITE)]), origem: o.id }),
      /exige as duas assinaturas/, "o tamanho não é o motivo da recusa");
  });
});
