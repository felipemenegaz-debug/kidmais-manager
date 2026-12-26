import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { carregar, cenario, cpfValido, executor, id, type Cenario } from "../../scripts/integracao-importados-test-support.ts";

/**
 * Tetos por cliente do código de identidade (25/12/2026), no PostgreSQL DESCARTÁVEL e sem migration. Antes, cada desafio
 * novo devolvia 5 tentativas e nada somava os desafios do mesmo cliente: bastava trocar de origem e pedir outro código.
 * As consultas rodam em autocommit, como nas rotas reais (o "Meu pedido" passa o pool). Nenhum envio real.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const pular = () => ({ skip: !opt(), timeout: 300_000 });
let a: Client;
let c: Cenario;

type Servicos = typeof import("./services/index.ts");
type Envio = { canal: string; codigo: string; validacaoId: string };

function servico(enviados: Envio[], aoEnviar: () => Promise<unknown> = async () => {}) {
  return carregar<Servicos>("lib/identidade/services/index.ts").criarIdentityService({
    otpPepper: "pepper-sintetico-limite-cliente-0123456789",
    reservaEmail: true,
    reservaEmailEsperaMs: 1,
    enviarOtp: async (d) => {
      await aoEnviar();
      enviados.push({ canal: d.canal, codigo: d.codigo, validacaoId: d.validacaoId });
    },
  });
}
const codigoErrado = (certo: string) => (certo === "000000" ? "111111" : "000000");
const comCodigo = (codigo: string, status: number) => (e: unknown) => {
  const x = e as { code?: string; httpStatus?: number };
  assert.deepEqual([x.code, x.httpStatus], [codigo, status]);
  return true;
};

async function cliente() {
  const cpf = cpfValido();
  const clienteId = await id(a,
    `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
     VALUES ('Cliente Sintético', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
    [cpf, c.empresa, `${randomUUID()}@example.invalid`]);
  return { cpf, clienteId };
}
const pedido = (cpf: string) => ({ cpf, canal: "WHATSAPP" as const, escopo: { empresaId: c.empresa, incluirLegadoSemEmpresa: false } });
async function situacao(clienteId: string) {
  return (await a.query<{ status: string }>("SELECT status FROM validacoes_identidade_cliente WHERE cliente_id = $1::uuid ORDER BY criado_em", [clienteId])).rows.map((l) => l.status);
}
const envelhecer = (clienteId: string, prazo: string) =>
  a.query("UPDATE validacoes_identidade_cliente SET criado_em = criado_em - $2::interval WHERE cliente_id = $1::uuid", [clienteId, prazo]);

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  c = await cenario(a, 0);
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

test("1. código novo cancela o anterior: só o último recebido vale", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], s = servico(enviados), db = executor(a);
  const d1 = await s.iniciarDesafio(pedido(cpf), db);
  const d2 = await s.iniciarDesafio(pedido(cpf), db);
  assert.deepEqual(await situacao(clienteId), ["CANCELADA", "PENDENTE"]);
  await assert.rejects(s.confirmarCodigo({ validacaoId: d1.validacaoId, codigo: enviados[0].codigo }, db), comCodigo("VALIDACAO_NAO_PENDENTE", 409));
  assert.ok((await s.confirmarCodigo({ validacaoId: d2.validacaoId, codigo: enviados[1].codigo }, db)).provaToken);
});

test("2. seis por hora: o 7º é recusado sem envio e sem rastro, e o último código segue valendo; outro cliente não é afetado", pular(), async () => {
  const { cpf, clienteId } = await cliente(), outro = await cliente(), enviados: Envio[] = [], s = servico(enviados), db = executor(a);
  for (let i = 0; i < 6; i++) await s.iniciarDesafio(pedido(cpf), db);
  for (let i = 0; i < 3; i++) await assert.rejects(s.iniciarDesafio(pedido(cpf), db), comCodigo("LIMITE_ENVIOS_OTP", 429));
  assert.equal(enviados.length, 6);
  assert.equal((await situacao(clienteId)).length, 6, "recusado não ocupa a cota");
  assert.ok((await s.iniciarDesafio(pedido(outro.cpf), db)).validacaoId);
  const ultimo = enviados[5];
  assert.ok((await s.confirmarCodigo({ validacaoId: ultimo.validacaoId, codigo: ultimo.codigo }, db)).provaToken);
  await envelhecer(clienteId, "61 minutes");
  assert.ok((await s.iniciarDesafio(pedido(cpf), db)).validacaoId, "libera depois de uma hora");
});

test("3. doze por dia, somando fechamento e contrato; pedido de recuperação não conta", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], s = servico(enviados), db = executor(a);
  await s.solicitarRecuperacao(cpf, { empresaId: c.empresa, incluirLegadoSemEmpresa: false }, db);
  for (let i = 0; i < 12; i++) {
    if (i % 6 === 0) await envelhecer(clienteId, "2 hours");
    await s.iniciarDesafio({ ...pedido(cpf), finalidade: i % 2 ? "CONTRATO_ACEITE" : "FECHAMENTO_PUBLICO" }, db);
  }
  await envelhecer(clienteId, "2 hours");
  await assert.rejects(s.iniciarDesafio(pedido(cpf), db), comCodigo("LIMITE_ENVIOS_OTP", 429));
  await envelhecer(clienteId, "24 hours");
  assert.ok((await s.iniciarDesafio(pedido(cpf), db)).validacaoId);
});

test("4. erros somam entre desafios: depois de 15 não há código novo", pular(), async () => {
  const { cpf } = await cliente(), enviados: Envio[] = [], s = servico(enviados), db = executor(a);
  for (let d = 0; d < 3; d++) {
    const { validacaoId } = await s.iniciarDesafio(pedido(cpf), db);
    for (let i = 0; i < 5; i++)
      await assert.rejects(s.confirmarCodigo({ validacaoId, codigo: codigoErrado(enviados[d].codigo) }, db), comCodigo(i < 4 ? "CODIGO_INVALIDO" : "CODIGO_BLOQUEADO", i < 4 ? 400 : 429));
  }
  await assert.rejects(s.iniciarDesafio(pedido(cpf), db), comCodigo("LIMITE_ENVIOS_OTP", 429));
  assert.equal(enviados.length, 3);
});

test("5. no teto, a troca para o e-mail do último código continua funcionando", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], s = servico(enviados), db = executor(a);
  let validacaoId = "";
  for (let i = 0; i < 6; i++) ({ validacaoId } = await s.iniciarDesafio(pedido(cpf), db));
  await new Promise((r) => setTimeout(r, 20));
  const d = await s.receberCodigoPorEmail(validacaoId, db);
  assert.equal(d.canal, "EMAIL");
  assert.equal((await situacao(clienteId)).filter((x) => x === "PENDENTE").length, 1);
  assert.ok((await s.confirmarCodigo({ validacaoId: d.validacaoId, codigo: enviados[6].codigo }, db)).provaToken);
});

test("6. corrida REAL: 12 pedidos em 12 conexões não passam do teto e deixam no máximo um código valendo", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [];
  const conexoes = await Promise.all(Array.from({ length: 12 }, () => conectarDescartavel({ travar: false })));
  try {
    const s = servico(enviados, () => new Promise((r) => setTimeout(r, 50)));
    const r = await Promise.allSettled(conexoes.map((k) => s.iniciarDesafio(pedido(cpf), executor(k))));
    for (const x of r) if (x.status === "rejected") assert.ok(["LIMITE_ENVIOS_OTP", "VALIDACAO_NAO_PENDENTE", "FALHA_ENVIO_OTP"].includes((x.reason as { code: string }).code), String(x.reason));
    assert.ok(enviados.length <= 6, `${enviados.length} envios`);
    assert.ok((await situacao(clienteId)).filter((x) => x === "PENDENTE").length <= 1);
  } finally { for (const k of conexoes) await k.end().catch(() => undefined); }
});

test("7. pedido novo durante a troca de canal: o e-mail que falhou não reabre o código antigo", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], db = executor(a);
  const normal = servico(enviados);
  const { validacaoId } = await normal.iniciarDesafio(pedido(cpf), db);
  await new Promise((r) => setTimeout(r, 20));
  const falhaDepoisDeNovoPedido = servico(enviados, async () => { await normal.iniciarDesafio(pedido(cpf), db); throw new Error("e-mail sintético fora"); });
  await assert.rejects(falhaDepoisDeNovoPedido.receberCodigoPorEmail(validacaoId, db), comCodigo("FALHA_ENVIO_OTP", 503));
  assert.deepEqual(await situacao(clienteId), ["CANCELADA", "CANCELADA", "PENDENTE"]);
});
