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
import { arquivoDaImportacao, gravarLeitura, registrarImportacao } from "../../comercial/importacao-tabela/servico.ts";
import type { ConteudoModelo } from "../../contratos/modelo-empresa/conteudo.ts";
import { conferidaDe, contratadaEfetiva } from "../../contratos/modelo-empresa/contratada.ts";
import {
  corrigirModeloEmUso, gravarLeituraContrato, lerImportacaoContrato, publicarModeloContrato, registrarImportacaoContrato,
} from "../../contratos/modelo-empresa/servico.ts";
import { atenderLeituraTabela } from "./tabela-precos.ts";

/**
 * Achado P1 do Astra r1 (04/12/2026), no PostgreSQL DESCARTÁVEL: a leitura da tabela de preços pela IA, com o id de um
 * rascunho de correção do modelo de contrato, é recusada ANTES do modelo e não grava nada no rascunho.
 * As recusas do serviço da tabela por id estão em lib/contratos/modelo-empresa/modelo-em-uso.postgres.test.ts.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const arquivo = (p: string) => readFileSync(resolve(root, p), "utf8");

let client: Client;
let tx: DbExecutor;
const usuario = randomUUID();
const ctx = (empresaId: string) => ({ empresaId, usuarioId: usuario, requestId: randomUUID() });
const gestao = (empresaComprovada: string): TenantComprovado => ({ empresaComprovada, membershipId: randomUUID(), usuarioId: usuario, papelAtual: "REPRESENTANTE_AUTORIZADO" });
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

async function emTransacao<T>(trabalho: () => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try { const r = await trabalho(); await client.query("COMMIT"); return r; } catch (e) { await client.query("ROLLBACK"); throw e; }
}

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

test("leitura da tabela pela IA com o id de uma correção do modelo: 404 antes do modelo, rascunho intacto", async () => {
  const codigo = `tc${randomBytes(4).toString("hex")}`;
  const empresa = (await client.query<{ id: string }>(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet TC', 'PROVISIONAMENTO') RETURNING id::text AS id`, [codigo])).rows[0].id;
  await client.query("UPDATE empresas SET status = 'ATIVA' WHERE id = $1", [empresa]);
  const bytes = new Uint8Array(Buffer.from(`%PDF-1.4\n${randomBytes(4).toString("hex")}\n%%EOF`));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const imp = await emTransacao(() => registrarImportacaoContrato(tx, ctx(empresa), { contentType: "application/pdf", nomeSeguro: "contrato.pdf", tamanhoBytes: bytes.length, sha256, bytes }));
  const lida = await emTransacao(() => gravarLeituraContrato(tx, ctx(empresa), imp, { ok: true, modelo: "fake", provedor: "FAKE", leitura: { conteudo: D1, avisos: [] } }));
  const conferida = conferidaDe(await emTransacao(() => contratadaEfetiva(tx, empresa, D1)))!;
  const pub = await emTransacao(() => publicarModeloContrato(tx, ctx(empresa), lida.id, lida.versao, { revisadoPorPessoa: true }, conferida));
  const aberto = await emTransacao(() => corrigirModeloEmUso(tx, gestao(empresa), { usuarioId: usuario, requestId: randomUUID() }, pub.modeloId));
  const linha = async () => (await client.query(`SELECT situacao, metodo, leitura, revisao, versao, provedor, modelo, avisos, arquivo_sha256 FROM importacoes_comerciais WHERE id = $1::uuid`, [aberto.id])).rows[0];
  const antes = await linha();

  let chamadasIa = 0;
  const resposta = await atenderLeituraTabela({ importacaoId: aberto.id, lerArquivo: async () => { throw new Error("sem upload"); } }, {
    emTenant: (trabalho) => emTransacao(() => trabalho(tx, gestao(empresa))),
    registrar: (t, c, a) => registrarImportacao(t, c, a), arquivoDe: arquivoDaImportacao, gravar: gravarLeitura,
    usuarioId: usuario, requestId: randomUUID(), limiteBytes: 15 * 1024 * 1024, hoje: "2026-12-04", roteador: null, envioExterno: true,
    ler: async () => { chamadasIa++; throw new Error("não devia chegar à IA"); },
  });
  assert.equal(resposta.status, 404);
  assert.equal(resposta.corpo.codigo, "NAO_ENCONTRADO");
  assert.equal(chamadasIa, 0, "recusa antes da IA");
  assert.deepEqual(await linha(), antes, "método, leitura, revisão e situação intactos");
  assert.equal((await emTransacao(() => lerImportacaoContrato(tx, empresa, aberto.id))).correcao, true);
});
