import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import type { DbExecutor } from "../../db/contracts.ts";
import type { TenantComprovado } from "../../saas/provar-tenant.ts";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { arquivoDaImportacao, descartarImportacao, gravarLeitura, lerImportacao, salvarRevisao } from "../../comercial/importacao-tabela/servico.ts";
import { lerBaseDocumentoContrato, semModeloProprioDaEmpresa } from "../documento/base-documento.ts";
import { fonteDoDocumentoContrato } from "../documento/fonte.ts";
import type { ConteudoModelo } from "./conteudo.ts";
import { conferidaDe, contratadaEfetiva } from "./contratada.ts";
import {
  METODO_CORRECAO, METODO_DO_ZERO, arquivoDaImportacaoContrato, corrigirModeloEmUso, criarModeloDoZero, descartarImportacaoContrato, desativarModeloContrato,
  gravarLeituraContrato, lerImportacaoContrato, modeloContratoAtivo, painelModeloContrato, pdfDoModeloEmUso, publicarModeloContrato, registrarImportacaoContrato,
  salvarRevisaoContrato,
} from "./servico.ts";
import { ESQUELETO_CONTRATO, NOME_RASCUNHO_DO_ZERO } from "./esqueleto.ts";

/**
 * Corrigir o modelo em uso e deixar de usar o modelo próprio (04/12/2026), no PostgreSQL DESCARTÁVEL, sem migration:
 * o rascunho de correção é uma importação MODELO_CONTRATO marcada (metodo CORRECAO, sem PDF); deixar de usar é a
 * transição ATIVO → SUBSTITUIDO que a 072 já aceita, auditada. Nada é apagado; a numeração continua.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const arquivo = (p: string) => readFileSync(resolve(root, p), "utf8");

let client: Client;
let tx: DbExecutor;
const usuario = randomUUID();
const ctx = (empresaId: string) => ({ empresaId, usuarioId: usuario, requestId: randomUUID() });
const autor = () => ({ usuarioId: usuario, requestId: randomUUID() });
// Tenant já comprovado pela rota (withTenantTransaction); aqui só o papel persistido importa.
const tenant = (empresaComprovada: string, papelAtual: TenantComprovado["papelAtual"]): TenantComprovado => ({ empresaComprovada, membershipId: randomUUID(), usuarioId: usuario, papelAtual });
const gestao = (empresaComprovada: string) => tenant(empresaComprovada, "REPRESENTANTE_AUTORIZADO");
const equipe = (empresaComprovada: string) => tenant(empresaComprovada, "ADMINISTRATIVO");
const executor = (c: Client): DbExecutor => ({ async query<Row extends object>(text: string, values?: readonly unknown[]) { const r = await c.query(text, values as unknown[]); return { rows: r.rows as Row[], rowCount: r.rowCount }; } });

const D1: ConteudoModelo = {
  titulo: "Contrato de Festa",
  contratada: { nome: "Buffet do Modelo", documento: "12.345.678/0001-95", endereco: "Rua do Modelo, 1", representante: "Ana Souza" },
  preambulo: ["Pelo presente instrumento."],
  clausulas: [
    { titulo: "Objeto", texto: "Festa {{festa.pacote}} em {{festa.data}}, das {{festa.inicio}} às {{festa.fim}}, {{festa.convidados}} convidados." },
    { titulo: "Valor", texto: "Total de {{valor.total}}, {{pagamento.condicao}}." },
    { titulo: null, texto: "Multa de 10% em caso de cancelamento." },
  ],
  observacoes: ["Valores sujeitos a reajuste."],
  cidadeAssinatura: "Goiânia/GO",
};

async function emTransacao<T>(trabalho: () => Promise<T>, c: Client = client): Promise<T> {
  await c.query("BEGIN");
  try { const r = await trabalho(); await c.query("COMMIT"); return r; } catch (e) { await c.query("ROLLBACK"); throw e; }
}

async function empresa(marca: string) {
  const codigo = `eu${marca.toLowerCase()}${randomBytes(3).toString("hex")}`;
  const id = (await client.query<{ id: string }>(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, $2, 'PROVISIONAMENTO') RETURNING id::text AS id`, [codigo, `Buffet ${marca}`])).rows[0].id;
  await client.query("UPDATE empresas SET status = 'ATIVA' WHERE id = $1", [id]);
  return id;
}

async function importado(empresaId: string, conteudo: ConteudoModelo) {
  const bytes = new Uint8Array(Buffer.from(`%PDF-1.4\n${randomBytes(4).toString("hex")}\n%%EOF`));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const id = await emTransacao(() => registrarImportacaoContrato(tx, ctx(empresaId), { contentType: "application/pdf", nomeSeguro: "contrato.pdf", tamanhoBytes: bytes.length, sha256, bytes }));
  return emTransacao(() => gravarLeituraContrato(tx, ctx(empresaId), id, { ok: true, modelo: "fake", provedor: "FAKE", leitura: { conteudo, avisos: [] } }));
}
async function publicar(empresaId: string, id: string, versao: number, conteudo: ConteudoModelo) {
  const conferida = conferidaDe(await emTransacao(() => contratadaEfetiva(tx, empresaId, conteudo)))!;
  return emTransacao(() => publicarModeloContrato(tx, ctx(empresaId), id, versao, { revisadoPorPessoa: true }, conferida));
}
async function comModeloPublicado(marca: string, conteudo: ConteudoModelo = D1) {
  const e = await empresa(marca);
  const r = await importado(e, conteudo);
  const pub = await publicar(e, r.id, r.versao, conteudo);
  return { empresa: e, ...pub };
}
const linhas = async (empresaId: string) => (await client.query<{ versao: number; situacao: string; conteudo_sha256: string; substituido_em: Date | null }>(
  `SELECT versao, situacao, conteudo_sha256, substituido_em FROM modelos_contrato_empresa WHERE empresa_id = $1::uuid ORDER BY versao`, [empresaId])).rows;
const auditorias = async (acao: string, entidade: string) => (await client.query<{ usuario_id: string; criado_em: Date; dados_antes: Record<string, unknown>; dados_depois: Record<string, unknown> }>(
  `SELECT usuario_id::text AS usuario_id, criado_em, dados_antes, dados_depois FROM auditoria WHERE acao = $1 AND entidade_id = $2::uuid`, [acao, entidade])).rows;
const codigo = (c: string, status?: number) => (e: { code?: string; httpStatus?: number }) => e.code === c && (status === undefined || e.httpStatus === status);

test.before(async () => {
  client = await conectarDescartavel();
  tx = executor(client);
  if (!(await client.query<{ ok: boolean }>(`SELECT to_regclass('public.modelos_contrato_empresa') IS NOT NULL AS ok`)).rows[0].ok) {
    for (const f of ["070_precheck", "070_adicionais_do_buffet", "070_postcheck", "071_precheck", "071_importacoes_comerciais", "071_postcheck", "072_precheck", "072_modelos_contrato_empresa", "072_postcheck"]) {
      await client.query(arquivo(`database/${/check/.test(f) ? "checks" : "migrations"}/20261007_${f}.sql`));
    }
  }
});
test.after(async () => { if (client) await encerrarDescartavel(client); });

test("corrigir: rascunho com o texto da versão ATIVA (sem a origem da contratada), sem PDF nem IA; a ativa continua valendo", async () => {
  const m = await comModeloPublicado("C1");
  const ativoAntes = await modeloContratoAtivo(tx, m.empresa);
  assert.ok(ativoAntes?.conteudo.contratadaOrigem, "publicado pela regra atual tem a origem");
  const aberto = await emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), m.modeloId));
  assert.equal(aberto.reaberto, false);
  const lido = await emTransacao(() => lerImportacaoContrato(tx, m.empresa, aberto.id));
  assert.equal(lido.situacao, "RASCUNHO");
  assert.equal(lido.correcao, true);
  assert.equal(lido.arquivoNome, "Correção da versão 1");
  assert.equal(lido.versao, 1);
  assert.deepEqual(lido.correcaoDe, { modeloId: m.modeloId, versao: 1 }, "a tela sabe de qual versão partiu");
  const { contratadaOrigem, ...semOrigem } = ativoAntes!.conteudo;
  assert.ok(contratadaOrigem);
  assert.deepEqual(lido.revisao?.conteudo, semOrigem, "cláusulas, ordem, outros textos e contratada da versão ativa");
  assert.deepEqual(lido.revisao?.avisos, []);
  const bruto = (await client.query<{ metodo: string; leitura: Record<string, unknown>; arquivo_bytes: Buffer; arquivo_sha256: string; provedor: string | null }>(
    `SELECT metodo, leitura, arquivo_bytes, arquivo_sha256, provedor FROM importacoes_comerciais WHERE id = $1::uuid`, [aberto.id])).rows[0];
  assert.equal(bruto.metodo, METODO_CORRECAO);
  assert.deepEqual(bruto.leitura, { modeloId: m.modeloId, versao: 1 });
  assert.equal(bruto.provedor, null, "sem IA");
  assert.equal(bruto.arquivo_sha256, createHash("sha256").update(bruto.arquivo_bytes).digest("hex"));
  assert.deepEqual(JSON.parse(bruto.arquivo_bytes.toString("utf8")), semOrigem, "o arquivo guarda o texto corrigido, não um PDF");
  // Leitura do arquivo (releitura pela IA) recusada com mensagem própria; nada muda.
  await assert.rejects(emTransacao(() => arquivoDaImportacaoContrato(tx, m.empresa, aberto.id)), codigo("CORRECAO_SEM_PDF", 409));
  // Listagem do painel: o rascunho aparece, a ativa continua.
  const painel = await emTransacao(() => painelModeloContrato(tx, m.empresa));
  assert.equal(painel.ativo?.id, m.modeloId);
  assert.deepEqual(painel.rascunhos.map((r) => [r.id, r.arquivoNome, r.correcao]), [[aberto.id, "Correção da versão 1", true]]);
  // Pedir de novo reabre o mesmo rascunho (não duplica).
  const de_novo = await emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), m.modeloId));
  assert.deepEqual(de_novo, { id: aberto.id, reaberto: true });
  // O mesmo id em maiúsculas (o schema aceita) é a mesma versão: não é "o modelo em uso mudou".
  assert.deepEqual(await emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), m.modeloId.toUpperCase())), { id: aberto.id, reaberto: true });
  assert.deepEqual(await modeloContratoAtivo(tx, m.empresa), ativoAntes, "a versão ativa continua valendo");
});

test("tabela de preços não enxerga o rascunho de correção: toda operação por id recusa, rascunho preservado", async () => {
  // A rota da IA (atenderLeituraTabela) recusando ANTES do modelo está em lib/inteligencia/documentos/tabela-precos-correcao.postgres.test.ts
  // (o Core não importa a camada de IA).
  const m = await comModeloPublicado("T1");
  const aberto = await emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), m.modeloId));
  const linha = async () => (await client.query(`SELECT situacao, metodo, leitura, revisao, versao, provedor, modelo, avisos, arquivo_sha256 FROM importacoes_comerciais WHERE id = $1::uuid`, [aberto.id])).rows[0];
  const antes = await linha();
  // Toda operação por id do serviço da tabela recusa o id do modelo de contrato e não grava nada.
  await assert.rejects(emTransacao(() => arquivoDaImportacao(tx, m.empresa, aberto.id)), codigo("NAO_ENCONTRADO", 404));
  await assert.rejects(emTransacao(() => gravarLeitura(tx, ctx(m.empresa), aberto.id, { ok: false, aviso: "falhou" } as Parameters<typeof gravarLeitura>[3])), codigo("NAO_ENCONTRADO", 404));
  await assert.rejects(emTransacao(() => lerImportacao(tx, m.empresa, aberto.id)), codigo("NAO_ENCONTRADO", 404));
  await assert.rejects(emTransacao(() => salvarRevisao(tx, ctx(m.empresa), aberto.id, 1, { pacotes: [], adicionais: [] } as unknown as Parameters<typeof salvarRevisao>[4])), codigo("NAO_ENCONTRADO", 404));
  await assert.rejects(emTransacao(() => descartarImportacao(tx, ctx(m.empresa), aberto.id)), codigo("IMPORTACAO_ENCERRADA", 409));
  assert.deepEqual(await linha(), antes, "método, leitura, revisão e situação intactos");
  assert.equal((await emTransacao(() => lerImportacaoContrato(tx, m.empresa, aberto.id))).correcao, true);
});

test("corrigir e publicar: versão N+1 ativa, anterior SUBSTITUIDA, auditoria da publicação; descartar outra correção não mexe na ativa", async () => {
  const m = await comModeloPublicado("C2");
  const aberto = await emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), m.modeloId));
  const lido = await emTransacao(() => lerImportacaoContrato(tx, m.empresa, aberto.id));
  const corrigido: ConteudoModelo = { ...lido.revisao!.conteudo, clausulas: [lido.revisao!.conteudo.clausulas[2], ...lido.revisao!.conteudo.clausulas.slice(0, 2)], observacoes: ["Valores reajustados em janeiro."] };
  const salvo = await emTransacao(() => salvarRevisaoContrato(tx, ctx(m.empresa), aberto.id, lido.versao, { conteudo: corrigido, avisos: [] }));
  const pub = await publicar(m.empresa, aberto.id, salvo.versao, corrigido);
  assert.equal(pub.versao, 2);
  const v = await linhas(m.empresa);
  assert.deepEqual(v.map((l) => [l.versao, l.situacao]), [[1, "SUBSTITUIDO"], [2, "ATIVO"]]);
  const ativo = await modeloContratoAtivo(tx, m.empresa);
  assert.equal(ativo?.id, pub.modeloId);
  assert.deepEqual(ativo?.conteudo.clausulas, corrigido.clausulas);
  assert.deepEqual(ativo?.conteudo.observacoes, ["Valores reajustados em janeiro."]);
  assert.equal(ativo?.conteudo.contratadaOrigem?.origem, "MODELO_SEM_PERFIL");
  const aud = await auditorias("MODELO_CONTRATO_PUBLICADO", pub.modeloId);
  assert.equal(aud.length, 1);
  assert.equal(aud[0].dados_depois.importacaoId, aberto.id);
  assert.equal(aud[0].dados_antes.versaoAnterior, 1);
  assert.equal((await emTransacao(() => lerImportacaoContrato(tx, m.empresa, aberto.id))).situacao, "PUBLICADA");

  // Outra correção, descartada: a versão 2 continua ativa e intacta.
  const outra = await emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), pub.modeloId));
  assert.equal(outra.reaberto, false, "correção da versão 2 é outro rascunho");
  assert.equal((await emTransacao(() => lerImportacaoContrato(tx, m.empresa, outra.id))).arquivoNome, "Correção da versão 2");
  await emTransacao(() => descartarImportacaoContrato(tx, ctx(m.empresa), outra.id));
  assert.deepEqual(await modeloContratoAtivo(tx, m.empresa), ativo);
  assert.deepEqual((await linhas(m.empresa)).map((l) => [l.versao, l.situacao]), [[1, "SUBSTITUIDO"], [2, "ATIVO"]]);
  assert.equal((await emTransacao(() => painelModeloContrato(tx, m.empresa))).rascunhos.length, 0, "descartado sai da lista");
});

test("corrigir modelo legado (publicado sem contratadaOrigem) abre e publica pela regra atual", async () => {
  const e = await empresa("C3");
  const r = await importado(e, D1);
  const json = JSON.stringify(D1);
  const legado = (await client.query<{ id: string }>(
    `INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, importacao_id, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid, $5::uuid) RETURNING id::text AS id`,
    [e, json, createHash("sha256").update(json).digest("hex"), r.id, usuario])).rows[0].id;
  assert.equal((await modeloContratoAtivo(tx, e))?.conteudo.contratadaOrigem, undefined);
  const aberto = await emTransacao(() => corrigirModeloEmUso(tx, gestao(e), autor(), legado));
  const lido = await emTransacao(() => lerImportacaoContrato(tx, e, aberto.id));
  assert.deepEqual(lido.revisao?.conteudo, D1);
  const pub = await publicar(e, aberto.id, lido.versao, D1);
  assert.equal(pub.versao, 2);
  assert.equal((await modeloContratoAtivo(tx, e))?.conteudo.contratadaOrigem?.origem, "MODELO_SEM_PERFIL");
});

test("deixar de usar: sem ativo, linhas, hash e histórico mantidos, auditoria com quem e qual versão; depois importar e corrigir seguem a numeração", async () => {
  const m = await comModeloPublicado("D1");
  const r2 = await importado(m.empresa, { ...D1, titulo: "Contrato v2" });
  const v2 = await publicar(m.empresa, r2.id, r2.versao, { ...D1, titulo: "Contrato v2" });
  const antes = await linhas(m.empresa);
  const contarImportacoes = async () => Number((await client.query<{ n: string }>(`SELECT count(*) AS n FROM importacoes_comerciais WHERE empresa_id = $1::uuid`, [m.empresa])).rows[0].n);
  // Rascunho de correção aberto ANTES de deixar de usar (publicado depois).
  const correcao = await emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), v2.modeloId));
  const importacoesAntes = await contarImportacoes();

  const d = await emTransacao(() => desativarModeloContrato(tx, gestao(m.empresa), autor(), v2.modeloId));
  assert.deepEqual(d, { modeloId: v2.modeloId, versao: 2, desativado: true });
  assert.equal(await modeloContratoAtivo(tx, m.empresa), null, "a empresa fica sem modelo próprio");
  const depois = await linhas(m.empresa);
  assert.equal(depois.length, antes.length, "nenhuma linha apagada");
  assert.deepEqual(depois.map((l) => [l.versao, l.situacao, l.conteudo_sha256]), antes.map((l) => [l.versao, "SUBSTITUIDO", l.conteudo_sha256]));
  assert.ok(depois[1].substituido_em, "quando deixou de valer");
  assert.equal(await contarImportacoes(), importacoesAntes);
  const aud = await auditorias("MODELO_CONTRATO_DESATIVADO", v2.modeloId);
  assert.equal(aud.length, 1);
  assert.equal(aud[0].usuario_id, usuario);
  assert.ok(aud[0].criado_em);
  assert.deepEqual(aud[0].dados_antes, { empresaId: m.empresa, versao: 2, situacao: "ATIVO" });
  assert.deepEqual(aud[0].dados_depois, { empresaId: m.empresa, versao: 2, situacao: "SUBSTITUIDO", modeloEmUso: null });
  const painel = await emTransacao(() => painelModeloContrato(tx, m.empresa));
  assert.equal(painel.ativo, null);
  assert.deepEqual(painel.versoes.map((v) => [v.id, v.versao, v.situacao]), [[v2.modeloId, 2, "SUBSTITUIDO"], [m.modeloId, 1, "SUBSTITUIDO"]]);
  assert.equal(painel.rascunhos.length, 1, "a correção aberta continua na lista");
  assert.deepEqual(painel.rascunhos[0].correcaoDe, { modeloId: v2.modeloId, versao: 2 });

  // Sem ativo: deixar de usar de novo é recusado; corrigir a ÚLTIMA versão reabre a correção já aberta; outra versão → 409.
  await assert.rejects(emTransacao(() => desativarModeloContrato(tx, gestao(m.empresa), autor(), v2.modeloId)), codigo("SEM_MODELO_ATIVO", 409));
  assert.deepEqual(await emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), v2.modeloId)), { id: correcao.id, reaberto: true });
  await assert.rejects(emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), m.modeloId)), codigo("MODELO_EM_USO_MUDOU", 409));
  assert.equal((await auditorias("MODELO_CONTRATO_DESATIVADO", v2.modeloId)).length, 1);
  assert.equal(await modeloContratoAtivo(tx, m.empresa), null);

  // A correção aberta antes publica como versão 3; depois de deixar de usar de novo, um PDF novo vira a versão 4.
  const lido = await emTransacao(() => lerImportacaoContrato(tx, m.empresa, correcao.id));
  const v3 = await publicar(m.empresa, correcao.id, lido.versao, lido.revisao!.conteudo);
  assert.equal(v3.versao, 3);
  assert.equal((await modeloContratoAtivo(tx, m.empresa))?.conteudo.titulo, "Contrato v2");
  await emTransacao(() => desativarModeloContrato(tx, gestao(m.empresa), autor(), v3.modeloId));
  const r4 = await importado(m.empresa, { ...D1, titulo: "Contrato v4" });
  const v4 = await publicar(m.empresa, r4.id, r4.versao, { ...D1, titulo: "Contrato v4" });
  assert.equal(v4.versao, 4);
  assert.deepEqual((await linhas(m.empresa)).map((l) => [l.versao, l.situacao]), [[1, "SUBSTITUIDO"], [2, "SUBSTITUIDO"], [3, "SUBSTITUIDO"], [4, "ATIVO"]]);
  assert.equal((await auditorias("MODELO_CONTRATO_PUBLICADO", v4.modeloId))[0].dados_antes.versaoAnterior, 3);
});

test("deixar de usar SEM correção aberta → corrigir a última versão pelo histórico → sem modelo próprio até publicar → publica N+1", async () => {
  const m = await comModeloPublicado("U1", { ...D1, titulo: "Contrato guardado" });
  // id em maiúsculas também vale para deixar de usar.
  await emTransacao(() => desativarModeloContrato(tx, gestao(m.empresa), autor(), m.modeloId.toUpperCase()));
  assert.equal(await modeloContratoAtivo(tx, m.empresa), null);
  assert.equal((await emTransacao(() => painelModeloContrato(tx, m.empresa))).rascunhos.length, 0, "nenhuma correção aberta antes");
  const aberto = await emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), m.modeloId.toUpperCase()));
  assert.equal(aberto.reaberto, false);
  assert.equal(await modeloContratoAtivo(tx, m.empresa), null, "continua sem modelo próprio até publicar");
  const lido = await emTransacao(() => lerImportacaoContrato(tx, m.empresa, aberto.id));
  assert.equal(lido.arquivoNome, "Correção da versão 1");
  assert.equal(lido.revisao?.conteudo.titulo, "Contrato guardado");
  assert.deepEqual(lido.correcaoDe, { modeloId: m.modeloId, versao: 1 });
  const corrigido: ConteudoModelo = { ...lido.revisao!.conteudo, titulo: "Contrato corrigido" };
  const salvo = await emTransacao(() => salvarRevisaoContrato(tx, ctx(m.empresa), aberto.id, lido.versao, { conteudo: corrigido, avisos: [] }));
  assert.equal(await modeloContratoAtivo(tx, m.empresa), null, "salvar a revisão não publica");
  const pub = await publicar(m.empresa, aberto.id, salvo.versao, corrigido);
  assert.equal(pub.versao, 2);
  assert.equal((await modeloContratoAtivo(tx, m.empresa))?.conteudo.titulo, "Contrato corrigido");
  assert.deepEqual((await linhas(m.empresa)).map((l) => [l.versao, l.situacao]), [[1, "SUBSTITUIDO"], [2, "ATIVO"]]);
  assert.equal((await auditorias("MODELO_CONTRATO_PUBLICADO", pub.modeloId))[0].dados_antes.versaoAnterior, 1, "a auditoria guarda a última versão numerada (regra atual da publicação)");
  // Empresa que nunca publicou: nada para corrigir.
  const nova = await empresa("U2");
  await assert.rejects(emTransacao(() => corrigirModeloEmUso(tx, gestao(nova), autor(), m.modeloId)), codigo("SEM_VERSAO_PUBLICADA", 409));
});

test("permissão: sem Gestão, corrigir e deixar de usar são recusados (403) sem gravar nada; versão mostrada diferente → 409", async () => {
  const m = await comModeloPublicado("P1");
  const outra = await empresa("P2");
  const importacoes = async () => Number((await client.query<{ n: string }>(`SELECT count(*) AS n FROM importacoes_comerciais WHERE empresa_id = $1::uuid`, [m.empresa])).rows[0].n);
  const antes = await importacoes();
  await assert.rejects(emTransacao(() => corrigirModeloEmUso(tx, equipe(m.empresa), autor(), m.modeloId)), codigo("PAPEL_NAO_AUTORIZADO", 403));
  await assert.rejects(emTransacao(() => desativarModeloContrato(tx, equipe(m.empresa), autor(), m.modeloId)), codigo("PAPEL_NAO_AUTORIZADO", 403));
  assert.equal(await importacoes(), antes);
  assert.equal((await modeloContratoAtivo(tx, m.empresa))?.id, m.modeloId);
  assert.equal((await auditorias("MODELO_CONTRATO_DESATIVADO", m.modeloId)).length, 0);
  // Gestão de OUTRA empresa com o id deste modelo: a empresa comprovada não tem modelo → recusa; este continua ativo.
  await assert.rejects(emTransacao(() => desativarModeloContrato(tx, gestao(outra), autor(), m.modeloId)), codigo("SEM_MODELO_ATIVO", 409));
  await assert.rejects(emTransacao(() => corrigirModeloEmUso(tx, gestao(outra), autor(), m.modeloId)), codigo("SEM_VERSAO_PUBLICADA", 409));
  assert.equal((await modeloContratoAtivo(tx, m.empresa))?.id, m.modeloId);
  // Tela desatualizada (outra versão foi publicada): recusa sem desativar a nova.
  await assert.rejects(emTransacao(() => desativarModeloContrato(tx, gestao(m.empresa), autor(), randomUUID())), codigo("MODELO_EM_USO_MUDOU", 409));
  await assert.rejects(emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), randomUUID())), codigo("MODELO_EM_USO_MUDOU", 409));
  assert.equal((await modeloContratoAtivo(tx, m.empresa))?.id, m.modeloId);
});

test("concorrência: deixar de usar e publicar ao mesmo tempo → nunca duas ATIVAS, auditorias completas; dois pedidos de correção → um rascunho só", async () => {
  const m = await comModeloPublicado("K1");
  const r = await importado(m.empresa, { ...D1, titulo: "Contrato concorrente" });
  const conferida = conferidaDe(await emTransacao(() => contratadaEfetiva(tx, m.empresa, D1)))!;
  // Segunda conexão sem a trava de teste (a primeira já a segura): as duas transações concorrem de verdade.
  const outro = await conectarDescartavel({ travar: false });
  try {
    const tx2 = executor(outro);
    await client.query("BEGIN");
    await desativarModeloContrato(tx, gestao(m.empresa), autor(), m.modeloId);
    const concorrente = emTransacao(() => publicarModeloContrato(tx2, ctx(m.empresa), r.id, r.versao, { revisadoPorPessoa: true }, conferida), outro);
    await new Promise((ok) => setTimeout(ok, 200));
    await client.query("COMMIT");
    const pub = await concorrente;
    assert.equal(pub.versao, 2);
    const ativas = (await linhas(m.empresa)).filter((l) => l.situacao === "ATIVO");
    assert.equal(ativas.length, 1);
    assert.equal((await modeloContratoAtivo(tx, m.empresa))?.id, pub.modeloId);
    assert.equal((await auditorias("MODELO_CONTRATO_DESATIVADO", m.modeloId)).length, 1);
    assert.equal((await auditorias("MODELO_CONTRATO_PUBLICADO", pub.modeloId)).length, 1);

    // Ordem inversa: a publicação segura a trava; deixar de usar com a versão que a tela mostrava → 409, a nova fica.
    const r3 = await importado(m.empresa, { ...D1, titulo: "Contrato 3" });
    const c3 = conferidaDe(await emTransacao(() => contratadaEfetiva(tx, m.empresa, D1)))!;
    await client.query("BEGIN");
    const v3 = await publicarModeloContrato(tx, ctx(m.empresa), r3.id, r3.versao, { revisadoPorPessoa: true }, c3);
    const desativa = emTransacao(() => desativarModeloContrato(tx2, gestao(m.empresa), autor(), pub.modeloId), outro);
    await new Promise((ok) => setTimeout(ok, 200));
    await client.query("COMMIT");
    await assert.rejects(desativa, codigo("MODELO_EM_USO_MUDOU", 409));
    assert.equal((await modeloContratoAtivo(tx, m.empresa))?.id, v3.modeloId);
    assert.equal((await auditorias("MODELO_CONTRATO_DESATIVADO", pub.modeloId)).length, 0);

    // Dois "Corrigir" simultâneos: o segundo espera a trava e reabre o rascunho do primeiro.
    await client.query("BEGIN");
    const primeiro = await corrigirModeloEmUso(tx, gestao(m.empresa), autor(), v3.modeloId);
    const segundo = emTransacao(() => corrigirModeloEmUso(tx2, gestao(m.empresa), autor(), v3.modeloId), outro);
    await new Promise((ok) => setTimeout(ok, 200));
    await client.query("COMMIT");
    assert.deepEqual(await segundo, { id: primeiro.id, reaberto: true });
  } finally {
    await encerrarDescartavel(outro);
  }
});

// Rodada 4 (QA Sol P1): o painel diz o que acontece sem modelo próprio pela MESMA base e regra do gerar_pdf.
test("sem modelo próprio: outro buffet → SEM_CONTRATO (a geração recusa); Kidmais → OFICIAL_KIDMAIS (modelo oficial só nos pacotes que têm)", async () => {
  const m = await comModeloPublicado("S1");
  await emTransacao(() => desativarModeloContrato(tx, gestao(m.empresa), autor(), m.modeloId));
  assert.equal(await semModeloProprioDaEmpresa(tx, m.empresa), "SEM_CONTRATO");
  const baseOutro = (await lerBaseDocumentoContrato(tx, m.empresa)).base;
  assert.equal(fonteDoDocumentoContrato({ ...baseOutro, pacoteCodigo: "ESSENCIAL" }), "SEM_MODELO_EMPRESA", "o gerar_pdf recusa, mesmo em pacote com modelo oficial");
  // Com modelo ativo o campo diz o que valeria SEM ele (a confirmação de "deixar de usar" é mostrada antes).
  const ativo = await comModeloPublicado("S2");
  assert.equal(await semModeloProprioDaEmpresa(tx, ativo.empresa), "SEM_CONTRATO");

  // A Kidmais (codigo 'kidmais'): usa a existente ou cria dentro da transação, desfeita no fim.
  await client.query("BEGIN");
  try {
    let kidmais = (await client.query<{ id: string }>(`SELECT id::text AS id FROM empresas WHERE codigo = 'kidmais'`)).rows[0]?.id;
    kidmais ??= (await client.query<{ id: string }>(`INSERT INTO empresas (codigo, nome, status) VALUES ('kidmais', 'Kidmais', 'PROVISIONAMENTO') RETURNING id::text AS id`)).rows[0].id;
    assert.equal(await semModeloProprioDaEmpresa(tx, kidmais), "OFICIAL_KIDMAIS");
    const base = (await lerBaseDocumentoContrato(tx, kidmais)).base;
    const semModelo = { ...base, modeloEmpresaAtivo: false };
    assert.equal(fonteDoDocumentoContrato({ ...semModelo, pacoteCodigo: "ESSENCIAL" }), "OFICIAL_KIDMAIS");
    assert.equal(fonteDoDocumentoContrato({ ...semModelo, pacoteCodigo: "PACOTE_SEM_OFICIAL" }), "SEM_TEMPLATE_OFICIAL", "nos demais pacotes não gera");
  } finally {
    await client.query("ROLLBACK");
  }
});

test("Documentos, criar do zero: rascunho com o esqueleto, sem PDF nem IA; reabre o mesmo; publicar recusa com a marca e aceita depois de escrito", async () => {
  const e = await empresa("Z1");
  const aberto = await emTransacao(() => criarModeloDoZero(tx, gestao(e), autor()));
  assert.equal(aberto.reaberto, false);
  const lido = await emTransacao(() => lerImportacaoContrato(tx, e, aberto.id));
  assert.equal(lido.situacao, "RASCUNHO");
  assert.equal(lido.doZero, true);
  assert.equal(lido.correcao, false);
  assert.equal(lido.correcaoDe, null);
  assert.equal(lido.arquivoNome, NOME_RASCUNHO_DO_ZERO);
  assert.deepEqual(lido.revisao, { conteudo: ESQUELETO_CONTRATO, avisos: [] });
  const bruto = (await client.query<{ metodo: string; leitura: unknown; provedor: string | null; arquivo_bytes: Buffer; arquivo_sha256: string }>(
    `SELECT metodo, leitura, provedor, arquivo_bytes, arquivo_sha256 FROM importacoes_comerciais WHERE id = $1::uuid`, [aberto.id])).rows[0];
  assert.equal(bruto.metodo, METODO_DO_ZERO);
  assert.equal(bruto.leitura, null);
  assert.equal(bruto.provedor, null, "sem IA");
  assert.equal(bruto.arquivo_sha256, createHash("sha256").update(bruto.arquivo_bytes).digest("hex"));
  await assert.rejects(emTransacao(() => arquivoDaImportacaoContrato(tx, e, aberto.id)), codigo("DO_ZERO_SEM_PDF", 409));
  // Pedir de novo reabre o mesmo rascunho.
  assert.deepEqual(await emTransacao(() => criarModeloDoZero(tx, gestao(e), autor())), { id: aberto.id, reaberto: true });
  assert.deepEqual((await emTransacao(() => painelModeloContrato(tx, e))).rascunhos.map((r) => [r.id, r.doZero]), [[aberto.id, true]]);
  // Esqueleto recém-criado (razão social e cidade vazias, marcas nas cláusulas): a recusa diz onde estão as marcas (Astra r1).
  await assert.rejects(publicar(e, aberto.id, lido.versao, ESQUELETO_CONTRATO), (err: { code?: string; message?: string }) =>
    err.code === "MODELO_INCOMPLETO" && /em: Cláusula 1, Cláusula 2, Cláusula 3, Cláusula 4, Cláusula 5\.$/.test(err.message ?? ""));
  // Contratada e cidade preenchidas, marca ainda no texto: publicar recusa e não grava versão.
  const comMarca: ConteudoModelo = { ...ESQUELETO_CONTRATO, contratada: D1.contratada, cidadeAssinatura: "Goiânia/GO" };
  const salvo = await emTransacao(() => salvarRevisaoContrato(tx, ctx(e), aberto.id, lido.versao, { conteudo: comMarca, avisos: [] }));
  await assert.rejects(publicar(e, aberto.id, salvo.versao, comMarca), (err: { code?: string; message?: string }) =>
    err.code === "MODELO_INCOMPLETO" && /escreva aqui/.test(err.message ?? ""));
  assert.deepEqual(await linhas(e), []);
  // Cláusulas escritas, mas a marca na cidade da assinatura: recusa e diz onde (revisão Astra r1).
  const escritoSemCidade: ConteudoModelo = { ...comMarca, cidadeAssinatura: "[escreva aqui a cidade]", clausulas: comMarca.clausulas.map((c) => ({ ...c, texto: c.texto.replace(/\[escreva aqui[^\]]*\]/g, "Texto do buffet.") })) };
  const salvoC = await emTransacao(() => salvarRevisaoContrato(tx, ctx(e), aberto.id, salvo.versao, { conteudo: escritoSemCidade, avisos: [] }));
  await assert.rejects(publicar(e, aberto.id, salvoC.versao, escritoSemCidade), (err: { code?: string; message?: string }) =>
    err.code === "MODELO_INCOMPLETO" && /em: a cidade da assinatura\.$/.test(err.message ?? ""));
  assert.deepEqual(await linhas(e), []);
  // Escrito: publica a versão 1.
  const escrito: ConteudoModelo = { ...comMarca, clausulas: comMarca.clausulas.map((c) => ({ ...c, texto: c.texto.replace(/\[escreva aqui[^\]]*\]/g, "Texto do buffet.") })) };
  const salvo2 = await emTransacao(() => salvarRevisaoContrato(tx, ctx(e), aberto.id, salvoC.versao, { conteudo: escrito, avisos: [] }));
  const pub = await publicar(e, aberto.id, salvo2.versao, escrito);
  assert.equal(pub.versao, 1);
  assert.deepEqual((await modeloContratoAtivo(tx, e))?.conteudo.clausulas, escrito.clausulas);
  // Publicado, um novo "criar do zero" abre OUTRO rascunho (o anterior não é mais rascunho).
  const outro = await emTransacao(() => criarModeloDoZero(tx, gestao(e), autor()));
  assert.equal(outro.reaberto, false);
  assert.notEqual(outro.id, aberto.id);
});

test("Documentos, criar do zero: sem Gestão → 403 sem gravar nada", async () => {
  const e = await empresa("Z2");
  await assert.rejects(emTransacao(() => criarModeloDoZero(tx, equipe(e), autor())), codigo("PAPEL_NAO_AUTORIZADO", 403));
  assert.equal((await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM importacoes_comerciais WHERE empresa_id = $1::uuid`, [e])).rows[0].n, 0);
});

test("Documentos, ver em PDF: a versão em uso vira PDF; outra versão ou sem modelo → 409; nada gravado", async () => {
  const m = await comModeloPublicado("Z3");
  const visto = await emTransacao(() => pdfDoModeloEmUso(tx, m.empresa, m.modeloId.toUpperCase()));
  assert.equal(visto.versao, 1);
  assert.equal(Buffer.from(visto.pdf).subarray(0, 5).toString("latin1"), "%PDF-");
  assert.match(visto.modeloCodigo, /_V1$/);
  // Versão 2 em uso: o PDF se identifica como a versão 2 e o modelo dela, não como a prévia "V1" (revisão Astra r1).
  const aberto = await emTransacao(() => corrigirModeloEmUso(tx, gestao(m.empresa), autor(), m.modeloId));
  const lido = await emTransacao(() => lerImportacaoContrato(tx, m.empresa, aberto.id));
  const v2 = await publicar(m.empresa, aberto.id, lido.versao, lido.revisao!.conteudo);
  assert.equal(v2.versao, 2);
  const visto2 = await emTransacao(() => pdfDoModeloEmUso(tx, m.empresa, v2.modeloId));
  assert.equal(visto2.versao, 2);
  assert.equal(visto2.modeloCodigo, `EMPRESA_${v2.modeloId.replaceAll("-", "").slice(0, 12).toUpperCase()}_V2`);
  // O rodapé do PDF (texto sem compressão) identifica o modelo ativo e a versão 2, nunca a prévia "V1" (revisão Astra r2).
  const textoPdf = Buffer.from(visto2.pdf).toString("latin1");
  assert.ok(textoPdf.includes(`${visto2.modeloCodigo} `), "código do modelo ativo no rodapé");
  assert.ok(textoPdf.includes("Template V2"), "rodapé com a versão 2");
  assert.ok(!textoPdf.includes("Template V1"), "nunca o rodapé da prévia");
  await assert.rejects(emTransacao(() => pdfDoModeloEmUso(tx, m.empresa, m.modeloId)), codigo("MODELO_EM_USO_MUDOU", 409));
  m.modeloId = v2.modeloId;
  await assert.rejects(emTransacao(() => pdfDoModeloEmUso(tx, m.empresa, randomUUID())), codigo("MODELO_EM_USO_MUDOU", 409));
  await emTransacao(() => desativarModeloContrato(tx, gestao(m.empresa), autor(), m.modeloId));
  await assert.rejects(emTransacao(() => pdfDoModeloEmUso(tx, m.empresa, m.modeloId)), codigo("SEM_MODELO_ATIVO", 409));
  const vazia = await empresa("Z4");
  await assert.rejects(emTransacao(() => pdfDoModeloEmUso(tx, vazia, m.modeloId)), codigo("SEM_MODELO_ATIVO", 409));
});
