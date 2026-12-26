import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { carregar, cenario, cpfValido, executor, id, poolDescartavel, type Cenario } from "../../scripts/integracao-importados-test-support.ts";

/**
 * Tetos por cliente do código de identidade (25/12/2026), no PostgreSQL DESCARTÁVEL e sem migration. Antes, cada desafio
 * novo devolvia 5 tentativas e nada somava os desafios do mesmo cliente: bastava trocar de origem e pedir outro código.
 * Tudo usa o pool, como nas rotas reais; onde o teste passa `executor(a)`, prova que a trava não depende dele. Nenhum envio real.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const pular = () => ({ skip: !opt(), timeout: 300_000 });
let a: Client;
let c: Cenario;
let restaurarPool = () => {};

type Servicos = typeof import("./services/index.ts");
type Envio = { canal: string; codigo: string; validacaoId: string };

function servico(enviados: Envio[], aoEnviar: (canal: string) => Promise<unknown> = async () => {}) {
  return carregar<Servicos>("lib/identidade/services/index.ts").criarIdentityService({
    otpPepper: "pepper-sintetico-limite-cliente-0123456789",
    reservaEmail: true,
    reservaEmailEsperaMs: 1,
    enviarOtp: async (d) => {
      await aoEnviar(d.canal);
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
const mesclar = (velho: string, principal: string) =>
  a.query("UPDATE clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid", [velho, principal]);
async function situacao(clienteId: string) {
  return (await a.query<{ status: string }>("SELECT status FROM validacoes_identidade_cliente WHERE cliente_id = $1::uuid ORDER BY criado_em", [clienteId])).rows.map((l) => l.status);
}
const envelhecer = (clienteId: string, prazo: string) =>
  a.query("UPDATE validacoes_identidade_cliente SET criado_em = criado_em - $2::interval WHERE cliente_id = $1::uuid", [clienteId, prazo]);

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  c = await cenario(a, 0);
  restaurarPool = poolDescartavel(() => conectarDescartavel({ travar: false }));
});
test.after(async () => { restaurarPool(); if (a) await encerrarDescartavel(a); });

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

/** Faz o envio em curso parecer antigo (processo caiu no meio): o gatilho de atualizado_em é pulado só nesta conexão. */
async function vencerEnvioEmCurso(clienteId: string) {
  await a.query("SET session_replication_role = replica");
  try { await a.query("UPDATE validacoes_identidade_cliente SET atualizado_em = atualizado_em - interval '2 minutes' WHERE cliente_id = $1::uuid", [clienteId]); }
  finally { await a.query("SET session_replication_role = origin"); }
}
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

for (const previos of [0, 5]) test(`6. corrida REAL com ${previos} emissões na hora: 12 pedidos juntos dão UM código, e é o entregue que vale`, pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [];
  // Barreira: o primeiro envio só termina depois que os outros 11 pedidos já foram respondidos.
  let soltar = () => {}, barreira = Promise.resolve();
  const s = servico(enviados, () => barreira);
  for (let i = 0; i < previos; i++) await s.iniciarDesafio(pedido(cpf));
  barreira = new Promise<void>((r) => { soltar = r; });
  let recusados = 0;
  const pedidos = Array.from({ length: 12 }, () => s.iniciarDesafio(pedido(cpf)).catch((e) => {
    if (++recusados === 11) soltar();
    throw e;
  }));
  const limite = setTimeout(() => soltar(), 60_000);
  const r = await Promise.allSettled(pedidos);
  clearTimeout(limite);
  const aceitos = r.flatMap((x) => (x.status === "fulfilled" ? [x.value] : []));
  for (const x of r) if (x.status === "rejected") comCodigo("LIMITE_ENVIOS_OTP", 429)(x.reason);
  assert.equal(aceitos.length, 1, "exatamente um vencedor");
  assert.equal(enviados.length, previos + 1);
  assert.equal((await situacao(clienteId)).filter((x) => x === "PENDENTE").length, 1);
  const entregue = enviados.at(-1)!;
  assert.equal(entregue.validacaoId, aceitos[0].validacaoId);
  assert.ok((await s.confirmarCodigo({ validacaoId: aceitos[0].validacaoId, codigo: entregue.codigo })).provaToken);
});

test("7. no teto, pedidos simultâneos recusados preservam o código que o cliente já tem", pular(), async () => {
  const { cpf } = await cliente(), enviados: Envio[] = [], s = servico(enviados);
  for (let i = 0; i < 6; i++) await s.iniciarDesafio(pedido(cpf));
  const r = await Promise.allSettled(Array.from({ length: 6 }, () => s.iniciarDesafio(pedido(cpf))));
  assert.ok(r.every((x) => x.status === "rejected"));
  assert.ok((await s.confirmarCodigo({ validacaoId: enviados[5].validacaoId, codigo: enviados[5].codigo })).provaToken);
});

test("8. a troca automática para o e-mail é a mesma emissão: seis pedidos com o WhatsApp fora cabem na hora", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], db = executor(a);
  const s = servico(enviados, async (canal) => { if (canal === "WHATSAPP") throw new Error("provedor sintético fora"); });
  for (let i = 0; i < 6; i++) assert.equal((await s.iniciarDesafio(pedido(cpf), db)).canal, "EMAIL");
  assert.equal((await situacao(clienteId)).length, 12);
  await assert.rejects(s.iniciarDesafio(pedido(cpf), db), comCodigo("LIMITE_ENVIOS_OTP", 429));
  assert.equal(enviados.length, 6);
});

test("9. os 15 erros do dia valem na confirmação, somando fechamento e contrato, também em pedidos simultâneos", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], s = servico(enviados);
  for (const erros of [5, 5, 4]) {
    const { validacaoId } = await s.iniciarDesafio(pedido(cpf));
    for (let i = 0; i < erros; i++) await assert.rejects(s.confirmarCodigo({ validacaoId, codigo: codigoErrado(enviados.at(-1)!.codigo) }));
  }
  const fechamento = enviados.at(-1)!;
  await s.iniciarDesafio({ ...pedido(cpf), finalidade: "CONTRATO_ACEITE" });
  const contrato = enviados.at(-1)!;
  const r = await Promise.allSettled([fechamento, contrato, contrato, contrato].map((e) => s.confirmarCodigo({ validacaoId: e.validacaoId, codigo: codigoErrado(e.codigo) })));
  for (const x of r) comCodigo("CODIGO_BLOQUEADO", 429)((x as PromiseRejectedResult).reason);
  const soma = await a.query<{ n: number }>("SELECT sum(tentativas)::int AS n FROM validacoes_identidade_cliente WHERE cliente_id = $1::uuid", [clienteId]);
  assert.equal(soma.rows[0].n, 15, "nenhum palpite além do teto foi avaliado");
  await assert.rejects(s.confirmarCodigo({ validacaoId: contrato.validacaoId, codigo: contrato.codigo }), comCodigo("CODIGO_BLOQUEADO", 429));
});

test("10. a troca de canal não repete os erros no total do dia", pular(), async () => {
  const { cpf } = await cliente(), enviados: Envio[] = [], s = servico(enviados), db = executor(a);
  for (let d = 0; d < 3; d++) {
    const w = await s.iniciarDesafio(pedido(cpf), db);
    for (let i = 0; i < 4; i++) await assert.rejects(s.confirmarCodigo({ validacaoId: w.validacaoId, codigo: codigoErrado(enviados.at(-1)!.codigo) }, db), comCodigo("CODIGO_INVALIDO", 400));
    await espera(20);
    await s.receberCodigoPorEmail(w.validacaoId, db);
  }
  assert.ok((await s.iniciarDesafio(pedido(cpf), db)).validacaoId, "12 erros em 3 emissões, não 24");
});

test("11. pedido novo durante o envio do e-mail é recusado; se o e-mail falha, o código do WhatsApp volta a valer", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], db = executor(a), normal = servico(enviados);
  const { validacaoId } = await normal.iniciarDesafio(pedido(cpf), db);
  await espera(20);
  const s = servico(enviados, async () => {
    await assert.rejects(normal.iniciarDesafio(pedido(cpf), db), comCodigo("LIMITE_ENVIOS_OTP", 429));
    throw new Error("e-mail sintético fora");
  });
  await assert.rejects(s.receberCodigoPorEmail(validacaoId, db), comCodigo("FALHA_ENVIO_OTP", 503));
  assert.equal((await situacao(clienteId)).filter((x) => x === "PENDENTE").length, 1);
  assert.ok((await normal.confirmarCodigo({ validacaoId, codigo: enviados[0].codigo }, db)).provaToken);
});

test("12. e-mail que falha depois de um código mais novo já CONFIRMADO não reabre o WhatsApp antigo", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], db = executor(a), normal = servico(enviados);
  const { validacaoId } = await normal.iniciarDesafio(pedido(cpf), db);
  await espera(20);
  const s = servico(enviados, async () => {
    await vencerEnvioEmCurso(clienteId);
    const novo = await normal.iniciarDesafio(pedido(cpf), db);
    await normal.confirmarCodigo({ validacaoId: novo.validacaoId, codigo: enviados.at(-1)!.codigo }, db);
    throw new Error("e-mail sintético fora");
  });
  await assert.rejects(s.receberCodigoPorEmail(validacaoId, db), comCodigo("FALHA_ENVIO_OTP", 503));
  assert.deepEqual((await situacao(clienteId)).sort(), ["CANCELADA", "CANCELADA", "CONFIRMADA"]);
});

test("13. envio que demorou além do prazo perde para o pedido mais novo: recusa como superado, sem trocar de canal nem cancelar o novo", pular(), async () => {
  for (const falha of [false, true]) {
    const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], db = executor(a), normal = servico(enviados);
    let novo = "";
    const s = servico(enviados, async () => {
      await vencerEnvioEmCurso(clienteId);
      novo = (await normal.iniciarDesafio(pedido(cpf), db)).validacaoId;
      if (falha) throw new Error("provedor sintético fora");
    });
    await assert.rejects(s.iniciarDesafio(pedido(cpf), db), comCodigo("VALIDACAO_NAO_PENDENTE", 409));
    const e = enviados.find((x) => x.validacaoId === novo)!;
    assert.ok(!enviados.some((x) => x.canal === "EMAIL"));
    assert.ok((await normal.confirmarCodigo({ validacaoId: novo, codigo: e.codigo }, db)).provaToken);
  }
});

test("14. erro no fim da validade ainda conta até completar 24 horas dele, e não do pedido do código", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], s = servico(enviados);
  for (let d = 0; d < 3; d++) {
    const { validacaoId } = await s.iniciarDesafio(pedido(cpf));
    for (let i = 0; i < 5; i++) await assert.rejects(s.confirmarCodigo({ validacaoId, codigo: codigoErrado(enviados[d].codigo) }));
  }
  await envelhecer(clienteId, "24 hours 1 minute");
  await assert.rejects(s.iniciarDesafio(pedido(cpf)), comCodigo("LIMITE_ENVIOS_OTP", 429));
  await envelhecer(clienteId, "1 hour");
  assert.ok((await s.iniciarDesafio(pedido(cpf))).validacaoId);
});

test("15. dois códigos pendentes de antes da mudança: só o mais novo confirma ou troca de canal, também depois de usado", pular(), async () => {
  const { cpf } = await cliente(), enviados: Envio[] = [], s = servico(enviados);
  const d1 = await s.iniciarDesafio(pedido(cpf)), d2 = await s.iniciarDesafio(pedido(cpf));
  await a.query("UPDATE validacoes_identidade_cliente SET status = 'PENDENTE' WHERE id = $1::uuid", [d1.validacaoId]);
  await espera(20);
  const antigoNaoVale = async () => {
    await assert.rejects(s.confirmarCodigo({ validacaoId: d1.validacaoId, codigo: enviados[0].codigo }), comCodigo("VALIDACAO_NAO_PENDENTE", 409));
    await assert.rejects(s.receberCodigoPorEmail(d1.validacaoId), comCodigo("VALIDACAO_NAO_PENDENTE", 409));
  };
  await antigoNaoVale();
  assert.ok((await s.confirmarCodigo({ validacaoId: d2.validacaoId, codigo: enviados[1].codigo })).provaToken);
  await antigoNaoVale();
  assert.equal(enviados.length, 2);
});

test("16. pedidos independentes contam um a um, mesmo quando o cadastro passa a receber só por e-mail", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], s = servico(enviados);
  for (let i = 0; i < 5; i++) await s.iniciarDesafio(pedido(cpf));
  await a.query("UPDATE clientes SET whatsapp = NULL WHERE id = $1::uuid", [clienteId]);
  const porEmail = { ...pedido(cpf), canal: "EMAIL" as const };
  await s.iniciarDesafio(porEmail);
  await assert.rejects(s.iniciarDesafio(porEmail), comCodigo("LIMITE_ENVIOS_OTP", 429));
  assert.equal(enviados.length, 6);
});

test("17. cadastro mesclado entre o pedido e a troca: o código do cadastro antigo não troca nem confirma, e o do principal segue valendo", pular(), async () => {
  const velho = await cliente(), principal = await cliente(), enviados: Envio[] = [], s = servico(enviados);
  const w = await s.iniciarDesafio(pedido(velho.cpf));
  const p = await s.iniciarDesafio(pedido(principal.cpf));
  await mesclar(velho.clienteId, principal.clienteId);
  await espera(20);
  await assert.rejects(s.receberCodigoPorEmail(w.validacaoId), comCodigo("RESERVA_EMAIL_INDISPONIVEL", 409));
  const repo = carregar<typeof import("./repositories/identidade.repository.ts")>("lib/identidade/repositories/identidade.repository.ts");
  const outro = { clienteId: principal.clienteId, finalidade: "FECHAMENTO_PUBLICO" as const, canal: "EMAIL" as const, codigoHash: "x".repeat(64), codigoExpiraEm: new Date(Date.now() + 60_000).toISOString() };
  assert.equal(await repo.trocarDesafio(w.validacaoId, outro), null, "a gravação também exige o mesmo cliente");
  assert.deepEqual(await situacao(principal.clienteId), ["PENDENTE"]);
  await assert.rejects(s.confirmarCodigo({ validacaoId: w.validacaoId, codigo: enviados[0].codigo }), comCodigo("VALIDACAO_NAO_PENDENTE", 409));
  assert.ok((await s.confirmarCodigo({ validacaoId: p.validacaoId, codigo: enviados[1].codigo })).provaToken);
});

test("18. transação aberta de quem chama: a trava já caiu durante o envio e o rollback não desfaz a contagem", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [];
  let livre: boolean | undefined;
  const obs = await conectarDescartavel({ travar: false });
  const s = servico(enviados, async () => {
    livre = (await obs.query<{ ok: boolean }>("SELECT pg_try_advisory_xact_lock(hashtextextended('kidmais:codigo-identidade:' || $1::text, 0)) AS ok", [clienteId])).rows[0].ok;
  });
  try {
    await a.query("BEGIN");
    try { await s.iniciarDesafio(pedido(cpf), executor(a)); } finally { await a.query("ROLLBACK"); }
  } finally { await obs.end(); }
  assert.equal(livre, true);
  assert.deepEqual(await situacao(clienteId), ["PENDENTE"]);
});

test("19. o prazo do envio em curso começa na gravação, não no início de uma transação que esperou", pular(), async () => {
  const { clienteId } = await cliente();
  const repo = carregar<typeof import("./repositories/identidade.repository.ts")>("lib/identidade/repositories/identidade.repository.ts");
  await a.query("BEGIN");
  try {
    await a.query("SELECT pg_sleep(0.5)");
    await repo.criarDesafioIdentidade({ clienteId, canal: "WHATSAPP", codigoHash: "x".repeat(64), codigoExpiraEm: new Date(Date.now() + 60_000).toISOString() }, executor(a));
    const r = await a.query<{ ok: boolean }>("SELECT atualizado_em >= now() + interval '0.5 seconds' AS ok FROM validacoes_identidade_cliente WHERE cliente_id = $1::uuid", [clienteId]);
    assert.equal(r.rows[0].ok, true);
  } finally { await a.query("ROLLBACK"); }
});

test("20. e-mail com resultado incerto gasta o envio: a repetição para no teto e o código do WhatsApp segue valendo", pular(), async () => {
  const { cpf } = await cliente(), enviados: Envio[] = [];
  let tentativas = 0;
  const s = servico(enviados, async (canal) => { if (canal === "EMAIL") { tentativas++; throw new Error("tempo esgotado sintético"); } });
  const w = await s.iniciarDesafio(pedido(cpf));
  await espera(20);
  for (let i = 0; i < 2; i++) await assert.rejects(s.receberCodigoPorEmail(w.validacaoId), comCodigo("FALHA_ENVIO_OTP", 503));
  for (let i = 0; i < 2; i++) await assert.rejects(s.receberCodigoPorEmail(w.validacaoId), comCodigo("LIMITE_ENVIOS_OTP", 429));
  assert.equal(tentativas, 2);
  assert.ok((await s.confirmarCodigo({ validacaoId: w.validacaoId, codigo: enviados[0].codigo })).provaToken);
});

test("21. cadastro mesclado enquanto o WhatsApp falha: nenhum código sai para o e-mail do cadastro antigo", pular(), async () => {
  const velho = await cliente(), principal = await cliente(), enviados: Envio[] = [];
  const s = servico(enviados, async (canal) => {
    if (canal !== "WHATSAPP") return;
    await mesclar(velho.clienteId, principal.clienteId);
    throw new Error("falha sintética");
  });
  await assert.rejects(s.iniciarDesafio(pedido(velho.cpf)), comCodigo("VALIDACAO_NAO_PENDENTE", 409));
  assert.equal(enviados.length, 0);
});

test("22. código que vence enquanto a troca espera a trava não ganha validade nova", pular(), async () => {
  const { cpf, clienteId } = await cliente(), enviados: Envio[] = [], s = servico(enviados);
  const w = await s.iniciarDesafio(pedido(cpf));
  await espera(20);
  const outra = await conectarDescartavel({ travar: false });
  try {
    await outra.query("BEGIN");
    await outra.query("SELECT pg_advisory_xact_lock(hashtextextended('kidmais:codigo-identidade:' || $1::text, 0))", [clienteId]);
    const troca = assert.rejects(s.receberCodigoPorEmail(w.validacaoId), comCodigo("VALIDACAO_NAO_PENDENTE", 409));
    for (let i = 0; ; i++) {
      const { rows } = await a.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())");
      if (rows[0].n) break;
      assert.ok(i < 200, "a troca espera a trava");
      await espera(25);
    }
    await a.query("UPDATE validacoes_identidade_cliente SET criado_em = criado_em - interval '10 minutes', codigo_expira_em = clock_timestamp() - interval '1 second' WHERE id = $1::uuid", [w.validacaoId]);
    await outra.query("COMMIT");
    await troca;
  } finally { await outra.end(); }
  assert.equal(enviados.length, 1);
  assert.equal((await situacao(clienteId)).length, 1);
});

test("23. a troca não aceita o código de outro cliente", pular(), async () => {
  const dono = await cliente(), outro = await cliente(), enviados: Envio[] = [], s = servico(enviados);
  const repo = carregar<typeof import("./repositories/identidade.repository.ts")>("lib/identidade/repositories/identidade.repository.ts");
  const w = await s.iniciarDesafio(pedido(dono.cpf));
  const troca = await repo.trocarDesafio(w.validacaoId, {
    clienteId: outro.clienteId, canal: "EMAIL", finalidade: "FECHAMENTO_PUBLICO",
    codigoHash: "x".repeat(64), codigoExpiraEm: new Date(Date.now() + 60_000).toISOString(),
  });
  assert.equal(troca, null);
  assert.deepEqual([await situacao(dono.clienteId), await situacao(outro.clienteId)], [["PENDENTE"], []]);
  assert.ok((await s.confirmarCodigo({ validacaoId: w.validacaoId, codigo: enviados[0].codigo })).provaToken);
});
