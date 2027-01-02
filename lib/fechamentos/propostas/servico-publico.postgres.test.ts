import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { carregarComBanco, porSavepoint } from "../../marketing/harness-postgres.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, congelarEAssinarKidmais, cenario, cod, cpfValido, dia, executor, id, poolNaTransacao,
} from "../../../scripts/integracao-importados-test-support.ts";
import { idSalaoFixture } from "../../../scripts/guarda-salao-fixture-test-support.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";

/**
 * Fechamento negociado por link, Etapa 4 (lado do CLIENTE: abrir e concluir) no PostgreSQL DESCARTÁVEL, modelo 151.
 * Dados sintéticos; cada cenário numa transação desfeita (ROLLBACK), menos os de concorrência, que rodam num banco
 * EXCLUSIVO `kidmais_019_<n>` copiado do modelo 151 e apagado no fim (mesmo molde da Etapa 2). OTP só pelo emissor
 * sintético (código capturado em memória), nunca envio real.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const MODELO_151 = "kidmais_v1_modelo_151";
let a: Client;

type Admin = typeof import("./servico-admin.ts");
type Publico = typeof import("./servico-publico.ts");
type Tenant = typeof import("../../saas/provar-tenant.ts");
/**
 * r3 (Astra r2 P1): a publicação exige a `assinaturaCondicoes` que a prévia devolve. Este auxiliar faz o que a tela faz:
 * pede a prévia com a MESMA entrada (sem os campos da gravação) no mesmo tenant e envia a assinatura. A prévia roda num
 * SAVEPOINT (é só leitura; se ela recusar — papel, situação, horário —, nada da transação do teste se perde) e, sem
 * prévia válida, vai uma assinatura que não confere: a recusa esperada pelo teste vem antes da comparação. Corpo que já
 * traz `assinaturaCondicoes` passa como está (os testes da assinatura mandam a sua).
 */
const CAMPOS_DA_GRAVACAO = new Set(["chavePublicacao", "estadoEsperado", "versaoBaseEsperada", "assinaturaCondicoes"]);
const SEM_PREVIA = "0".repeat(64);
let savepointsDaPrevia = 0;
async function comAssinaturaDaPrevia(tx: { query: (sql: string) => Promise<unknown> }, corpo: unknown,
  previa: (entrada: Record<string, unknown>) => Promise<{ assinaturaCondicoes: string | null }>) {
  if (!corpo || typeof corpo !== "object" || "assinaturaCondicoes" in corpo) return corpo;
  const entradaDaPrevia = Object.fromEntries(Object.entries(corpo).filter(([k]) => !CAMPOS_DA_GRAVACAO.has(k)));
  const nome = `previa_assinatura_${++savepointsDaPrevia}`;
  let emTransacao = true;
  try { await tx.query(`SAVEPOINT ${nome}`); } catch { emTransacao = false; }
  let assinatura = SEM_PREVIA;
  try {
    assinatura = (await previa(entradaDaPrevia)).assinaturaCondicoes ?? SEM_PREVIA;
    if (emTransacao) await tx.query(`RELEASE SAVEPOINT ${nome}`);
  } catch {
    if (emTransacao) await tx.query(`ROLLBACK TO SAVEPOINT ${nome}`);
  }
  return { ...corpo, assinaturaCondicoes: assinatura };
}
const admin = (): Admin => {
  const s = carregar<Admin>("lib/fechamentos/propostas/servico-admin.ts");
  return new Proxy(s, { get(alvo, nome, rec) {
    const original = Reflect.get(alvo, nome, rec);
    if (nome !== "publicarProposta" && nome !== "publicarRevisao") return original;
    return async (tx: never, tenant: never, propostaId: string, raw: unknown, c: never) =>
      (original as (...x: unknown[]) => unknown)(tx, tenant, propostaId, await comAssinaturaDaPrevia(tx, raw, (e) => alvo.previaNoTenant(tx, tenant, e)), c);
  } });
};
const publico = () => carregar<Publico>("lib/fechamentos/propostas/servico-publico.ts");
const ctx = () => ({ requestId: randomUUID(), userAgent: "pg-151-publico" });
const ctxPublico = () => ({ requestId: randomUUID(), ip: null, userAgent: "pg-151-cliente" });
const validade = (dias = 7) => new Date(Date.now() + dias * 86_400_000).toISOString();
const DATA = dia(170);
const ARQUIVO = "lib/fechamentos/propostas/servico-publico.postgres.test.ts";
const T = (t: unknown) => t as never;

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

async function emTx(corpo: () => Promise<void>) {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try { await corpo(); } finally { await a.query("ROLLBACK"); restaurarAmbiente(); restaurarPool(); }
}
type Erro = { code?: string; message?: string; httpStatus?: number; status?: number; name?: string; details?: unknown; detalhes?: unknown };
async function recusa(p: () => Promise<unknown>, codigo: string, db: Client = a): Promise<Erro> {
  await db.query("SAVEPOINT recusa");
  let erro: Erro | null = null;
  try { await p(); } catch (e) { erro = e as Erro; }
  await db.query("ROLLBACK TO SAVEPOINT recusa");
  assert.ok(erro, `${codigo}: passou`);
  assert.equal(erro.code, codigo, `${codigo}: ${erro.code} ${erro.message}`);
  return erro;
}
const n = async (sql: string, v: unknown[], db: Client = a) => Number((await db.query<{ n: number }>(sql, v)).rows[0].n);

/** Mesma empresa sintética da Etapa 2 (pacote COMPLETA, adicional do pacote, buffet com 2 itens, Pix à vista 10%). */
async function montar(db: Client = a, unidades = 0) {
  const c = await cenario(db, unidades);
  const e = c.empresa;
  const tabela = (await db.query<{ id: string }>(`SELECT id::text AS id FROM tabelas_preco WHERE empresa_id = $1::uuid AND publicada_em IS NULL`, [e])).rows[0].id;
  const codigoInelegivel = cod().toUpperCase();
  const inelegivel = await id(db, `INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, $2, 'Festa inelegível', 2, true, true) RETURNING id`, [e, codigoInelegivel]);
  await id(db, `INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 100, 'FIXO', 900, 'PADRAO') RETURNING id`, [tabela, inelegivel]);
  const escopoInelegivel = await id(db, `INSERT INTO tabela_preco_escopos (tabela_preco_id, pacote_id, categoria_horario, cobertura_continua) VALUES ($1::uuid, $2::uuid, 'PADRAO', true) RETURNING id`, [tabela, inelegivel]);
  await db.query(`INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max) VALUES ($1::uuid, 100, NULL)`, [escopoInelegivel]);
  const catCodigo = cod();
  const catAdicional = await id(db, `INSERT INTO adicional_categorias (codigo, nome) VALUES ($1, 'Categoria proposta') RETURNING id`, [catCodigo]);
  const adicionalCodigo = cod().toUpperCase();
  const adicional = await id(db, `INSERT INTO adicionais (empresa_id, codigo, nome, categoria, categoria_id, unidade_cobranca, ordem_exibicao) VALUES ($1::uuid, $2, 'Pula-pula', $3, $4::uuid, 'PACOTE', 1) RETURNING id`,
    [e, adicionalCodigo, catCodigo, catAdicional]);
  await db.query(`INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor) VALUES ($1::uuid, $2::uuid, 1, NULL, 25.50)`, [tabela, adicional]);
  await db.query(`INSERT INTO pacote_adicionais (pacote_id, adicional_id, modalidade) VALUES ($1::uuid, $2::uuid, 'EXTRA')`, [c.pacote, adicional]);
  const categoria = await id(db, `INSERT INTO buffet_categorias (empresa_id, codigo, nome) VALUES ($1::uuid, $2, 'Salgados') RETURNING id`, [e, cod().toUpperCase()]);
  await id(db, `INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, $2::uuid, $3, 'Coxinha') RETURNING id`, [e, categoria, cod().toUpperCase()]);
  await id(db, `INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, $2::uuid, $3, 'Empada') RETURNING id`, [e, categoria, cod().toUpperCase()]);
  await db.query(`INSERT INTO pacote_buffet_categorias (pacote_id, categoria_id, modo_itens, escolhas_min, escolhas_max) VALUES ($1::uuid, $2::uuid, 'TODOS_ATIVOS', 0, 2)`, [c.pacote, categoria]);
  await db.query(`INSERT INTO empresa_regras_pagamento (empresa_id, pix_avista_percentual, pix_parcelado_percentual, cartao_rotulo, desconto_dia_util, motivo)
     VALUES ($1::uuid, 10, 3, 'Cartão', false, 'Cenário sintético 151')`, [e]);
  const nativo = await catalogoNativo(db, c);
  const codigo = (await db.query<{ codigo: string }>(`SELECT codigo FROM empresas WHERE id = $1::uuid`, [e])).rows[0].codigo;
  return { c, nativo, codigo, gestao: nativo.representante, equipe: c.tenant, tabela, inelegivel, codigoInelegivel, adicionalCodigo, categoria };
}
type Empresa = Awaited<ReturnType<typeof montar>>;

const entrada = (f: Empresa, extra: Record<string, unknown> = {}) => ({
  nomeReferencia: "Festa da Lia", unidadeId: f.c.unidade, data: DATA, configuracaoId: f.nativo.turno, inicio: "10:00", fim: "22:00",
  ajusteMinutos: 0, pacote: "completa", convidados: 30, minimoFaturavel: 30,
  cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: 9_990 },
  adicionais: [{ codigo: f.adicionalCodigo, quantidade: 1 }], formaPagamento: "PIX_AVISTA", validaAte: validade(),
  motivoInterno: "Motivo interno sigiloso", ...extra,
});
// Integração com a etapa 3: as gravações do painel exigem `estadoEsperado`; os auxiliares reenviam o `estado` que o
// próprio serviço devolveu na gravação anterior (como a tela).
type Estado = Awaited<ReturnType<Admin["prepararProposta"]>>["estado"];
const publicacao = (f: Empresa, estado: Estado, extra: Record<string, unknown> = {}) =>
  ({ ...entrada(f, extra), chavePublicacao: `pub-${randomUUID()}`, estadoEsperado: estado });
async function emitida(f: Empresa, extra: Record<string, unknown> = {}, db: Client = a) {
  const s = admin();
  const r = await s.prepararProposta(executor(db), T(f.equipe), entrada(f, extra), ctx());
  // r3 (Astra r2 P1): a Gestão confere a prévia e publica com a assinatura das condições.
  const previa = await s.previaNoTenant(executor(db), T(f.gestao), entrada(f, extra));
  const p = await s.publicarProposta(executor(db), T(f.gestao), r.propostaId,
    { ...publicacao(f, r.estado, extra), assinaturaCondicoes: previa.assinaturaCondicoes }, ctx());
  return { ...p, token: p.token!, propostaId: r.propostaId };
}

const dadosCliente = (cpf = cpfValido(), extra: Record<string, unknown> = {}) => ({
  nomeCompleto: "Cliente Sintética da Silva", cpf, telefone: "11999998888", whatsapp: "11999998888", email: `${randomUUID()}@example.invalid`,
  cep: "01001000", logradouro: "Rua Sintética", numero: "1", complemento: null, bairro: "Centro", cidade: "São Paulo", uf: "SP", ...extra,
});
type Vista = { versaoId: string; conteudoHash: string; pacoteComposicao: { buffet: Array<{ opcoes: Array<{ chave: string }> }> } };
function conclusao(token: string, v: Vista, extra: Record<string, unknown> = {}) {
  return {
    token, versaoId: v.versaoId, conteudoHash: v.conteudoHash, chaveIntencao: `intencao-${randomUUID()}`,
    identidade: { tipo: "NOVO_CLIENTE" }, cliente: dadosCliente(),
    aniversariante: { nome: "Lia", idade: 6 }, temaFesta: "Fundo do mar", buffet: { modo: "DEPOIS" }, ...extra,
  };
}
async function abrir(f: Empresa, token: string, db: Client = a) {
  return publico().abrirProposta(executor(db), f.c.empresa, { token }) as Promise<Vista & { situacao: string }>;
}
async function concluir(f: Empresa, corpo: unknown, db: Client = a) {
  return publico().concluirProposta(executor(db), f.c.empresa, corpo, ctxPublico());
}
/** Prova de identidade pelo emissor sintético (código capturado em memória). */
async function prova(f: Empresa, documento: string, db: Client = a) {
  let codigo = "";
  const s = carregar<typeof import("../../identidade/services/index.ts")>("lib/identidade/services/index.ts")
    .criarIdentityServiceComAmbiente((async (x: { codigo: string }) => { codigo = x.codigo; }) as never);
  // A emissão e a confirmação abrem transação própria pelo pool: nos bancos exclusivos ele é a conexão do cenário.
  const g = globalThis as { __kidmaisPgPool?: unknown };
  const anterior = g.__kidmaisPgPool;
  if (db !== a) g.__kidmaisPgPool = { connect: async () => ({ query: (sql: string, v?: unknown[]) => db.query(sql, v), release: () => undefined }) };
  try {
    const desafio = await s.iniciarDesafio({ cpf: documento, canal: "WHATSAPP", escopo: { empresaId: f.c.empresa, incluirLegadoSemEmpresa: false } } as never, executor(db));
    return (await s.confirmarCodigo({ validacaoId: desafio.validacaoId, codigo }, executor(db))).provaToken;
  } finally { g.__kidmaisPgPool = anterior; }
}
async function clientePf(f: Empresa, cpf: string, db: Client = a) {
  return id(db, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
     VALUES ('Cliente Sintética da Silva', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
  [cpf, f.c.empresa, `${randomUUID()}@example.invalid`]);
}
const fechamentoDa = async (propostaId: string, db: Client = a) => (await db.query<Record<string, unknown>>(
  `SELECT to_jsonb(f) AS f FROM fechamentos f WHERE proposta_id = $1::uuid`, [propostaId])).rows.map((r) => r.f as Record<string, unknown>);

// ---------------------------------------------------------------------------------------------------------------------

test("caminho feliz: abrir sem vazar dado interno, concluir (cliente nova, buffet agora), repetir e reenviar diferente; regra de pagamento mudou e vale o percentual congelado", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const pub = await emitida(f);
    const v = await abrir(f, pub.token);
    assert.equal(v.situacao, "EMITIDA");
    const texto = JSON.stringify(v);
    for (const proibido of ["Motivo interno sigiloso", "Festa da Lia", pub.propostaId, f.c.usuario, f.gestao.usuarioId, f.c.empresa, f.nativo.turno, f.tabela, "referenciaEstrutural", "motivo"]) {
      assert.ok(!texto.includes(proibido), `vazou ${proibido}`);
    }
    // Regra de pagamento muda depois da emissão: a conclusão usa o percentual CONGELADO (10%), não o atual (25%).
    await a.query(`UPDATE empresa_regras_pagamento SET pix_avista_percentual = 25 WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    const chave = v.pacoteComposicao.buffet[0].opcoes[0].chave;
    const corpo = conclusao(pub.token, v, { buffet: { modo: "AGORA", escolhas: [chave] } });
    const r = await concluir(f, corpo);
    assert.equal(r.repetida, false);
    assert.equal(r.status, "AGUARDANDO_CONTRATO");
    assert.match(r.protocolo, /^KM-[0-9A-F]{8}$/);
    const [fe] = await fechamentoDa(pub.propostaId);
    assert.equal(fe.base_preco, "NEGOCIADA");
    assert.equal(fe.proposta_versao_id, pub.versaoId);
    assert.equal(fe.origem_fechamento, "PROPOSTA_NEGOCIADA");
    assert.equal(fe.estabelecimento_id, null);
    assert.equal(Number(fe.convidados), 30);
    assert.equal(fe.buffet_status, "DEFINIDO");
    assert.ok(Object.entries(fe).some(([k, v]) => k.startsWith("buffet_") && typeof v === "string" && v.includes("Coxinha")), "escolha do buffet gravada");
    assert.equal((fe.condicao_pagamento as { descontoPercentual: number }).descontoPercentual, 10);
    assert.equal(await n(`SELECT count(*)::int AS n FROM fechamento_adicionais WHERE fechamento_id = $1::uuid`, [fe.id]), 1);
    const p = (await a.query(`SELECT situacao, token_hash IS NOT NULL AS com_token FROM propostas_fechamento WHERE id = $1::uuid`, [pub.propostaId])).rows[0];
    assert.equal(p.situacao, "CONCLUIDA");

    // Duplo clique / reenvio depois do timeout: mesma chave e mesmo corpo = o mesmo protocolo, nada novo.
    const de_novo = await concluir(f, corpo);
    assert.deepEqual(de_novo, { protocolo: r.protocolo, repetida: true }, "repetição: só protocolo, sem status (P2-5)");
    // Outra chave ou outro corpo com a mesma chave: 409.
    await recusa(() => concluir(f, { ...corpo, chaveIntencao: `intencao-${randomUUID()}` }), "PROPOSTA_JA_CONCLUIDA");
    await recusa(() => concluir(f, { ...corpo, temaFesta: "Outro tema" }), "PROPOSTA_JA_CONCLUIDA");
    assert.equal((await fechamentoDa(pub.propostaId)).length, 1);
    // Abrir depois de concluída: só o protocolo.
    assert.deepEqual(await abrir(f, pub.token), { situacao: "CONCLUIDA", protocolo: r.protocolo });

    // Auditoria do cliente, sem o token nem o hash dele; histórico da cliente.
    const aud = (await a.query<{ ator_tipo: string; texto: string }>(`SELECT ator_tipo, dados_antes::text || dados_depois::text AS texto FROM auditoria
      WHERE entidade_id = $1::uuid AND acao = 'PROPOSTA_FECHAMENTO_CONCLUIDA'`, [pub.propostaId])).rows;
    assert.equal(aud.length, 1);
    assert.equal(aud[0].ator_tipo, "CLIENTE");
    assert.ok(!aud[0].texto.includes(pub.token) && !aud[0].texto.includes(createHash("sha256").update(pub.token).digest("hex")));
    assert.equal(await n(`SELECT count(*)::int AS n FROM eventos_historico_cliente WHERE entidade_id = $1::uuid AND tipo_evento = 'FECHAMENTO_CRIADO'`, [fe.id]), 1);
  });
});

test("cliente nova não depende do OTP: com o provedor de código indisponível, a conclusão sem prova passa (como no fluxo de hoje)", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const pub = await emitida(f);
    const v = await abrir(f, pub.token);
    // Fora de production o modo "disabled" é configuração recusada: criar o serviço de identidade aqui falharia (500/503).
    const antes = process.env.IDENTIDADE_OTP_PROVIDER;
    process.env.IDENTIDADE_OTP_PROVIDER = "disabled";
    try {
      const r = await concluir(f, conclusao(pub.token, v)) as { protocolo: string };
      assert.ok(r.protocolo);
      await recusa(() => concluir(f, conclusao(pub.token, v, { chaveIntencao: `intencao-${randomUUID()}`, identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: "x".repeat(40), atualizarCadastro: false } })), "PROPOSTA_JA_CONCLUIDA");
    } finally { if (antes === undefined) delete process.env.IDENTIDADE_OTP_PROVIDER; else process.env.IDENTIDADE_OTP_PROVIDER = antes; }
  });
});

test("entrada estrita: campo proibido (valor, unidade, pacote, horário, desconto) e chave desconhecida = recusa da validação, nada gravado", { skip: !opt(), timeout: 300_000 }, async () => {
  // ZodError (a rota responde 400 DADOS_INVALIDOS; conferido no teste das rotas).
  await emTx(async () => {
    const f = await montar();
    const pub = await emitida(f);
    const v = await abrir(f, pub.token);
    for (const extra of [{ valor: 1 }, { valorTotal: 1 }, { estabelecimentoId: randomUUID() }, { pacoteId: randomUUID() }, { horarioInicio: "08:00" },
      { descontoPercentual: 50 }, { convidados: 10 }, { salaoId: randomUUID() }, { campoNovo: true }]) {
      await a.query("SAVEPOINT proibido");
      await assert.rejects(concluir(f, conclusao(pub.token, v, extra)), (e: Erro) => e.name === "ZodError", JSON.stringify(extra));
      await a.query("ROLLBACK TO SAVEPOINT proibido");
    }
    assert.equal((await fechamentoDa(pub.propostaId)).length, 0);
  });
});

test("mesma recusa para token inexistente, de outra empresa, substituído e proposta cancelada; só o token vigente de proposta vencida recebe o aviso, sem valores", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const s = admin();
    const f = await montar();
    const g = await montar();
    const daOutra = await emitida(g);
    const substituida = await emitida(f, { data: dia(171) });
    const novo = await s.gerarNovoLink(executor(a), T(f.gestao), substituida.propostaId, { estadoEsperado: substituida.estado }, ctx());
    const cancelada = await emitida(f, { data: dia(172) });
    await s.cancelarProposta(executor(a), T(f.gestao), cancelada.propostaId, { motivo: "Desistiu", estadoEsperado: cancelada.estado }, ctx());
    const inexistente = randomBytes(32).toString("base64url");
    const erros: Erro[] = [];
    for (const token of [inexistente, daOutra.token, substituida.token, cancelada.token]) {
      erros.push(await recusa(() => abrir(f, token), "PROPOSTA_INDISPONIVEL"));
      const e = await recusa(() => concluir(f, conclusao(token, { versaoId: randomUUID(), conteudoHash: "a".repeat(64), pacoteComposicao: { buffet: [] } })), "PROPOSTA_INDISPONIVEL");
      erros.push(e);
    }
    const formas = new Set(erros.map((e) => JSON.stringify({ c: e.code, m: e.message, s: e.httpStatus ?? e.status, d: e.detalhes ?? e.details ?? null })));
    assert.equal(formas.size, 1, `respostas diferentes: ${[...formas].join(" | ")}`);
    // Token malformado: a mesma recusa.
    await recusa(() => abrir(f, "curto"), "PROPOSTA_INDISPONIVEL");
    // O link novo continua abrindo; o da outra empresa abre na empresa dela.
    assert.equal((await abrir(f, novo.token)).situacao, "EMITIDA");
    assert.equal((await abrir(g, daOutra.token)).situacao, "EMITIDA");

    // Vencida: só o token vigente recebe EXPIRADA, sem valores; concluir = PROPOSTA_VENCIDA.
    const vence = new Date(Date.now() + 2_000).toISOString();
    const vencida = await emitida(f, { data: dia(173), validaAte: vence });
    const vistaAntes = await abrir(f, vencida.token);
    await new Promise((fim) => setTimeout(fim, 2_500));
    assert.deepEqual(await abrir(f, vencida.token), { situacao: "EXPIRADA" });
    await recusa(() => concluir(f, conclusao(vencida.token, vistaAntes)), "PROPOSTA_VENCIDA");
    await recusa(() => abrir(g, vencida.token), "PROPOSTA_INDISPONIVEL");
  });
});

test("revisão publicada com a cliente na tela: a versão antiga recebe PROPOSTA_REVISADA; a nova abre e conclui", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const s = admin();
    const f = await montar();
    const pub = await emitida(f);
    const antiga = await abrir(f, pub.token);
    const rascunho = await s.salvarRascunho(executor(a), T(f.equipe), pub.propostaId, { ...entrada(f, { convidados: 40 }), estadoEsperado: pub.estado }, ctx());
    await s.publicarRevisao(executor(a), T(f.gestao), pub.propostaId, publicacao(f, rascunho.estado, { convidados: 40 }), ctx());
    await recusa(() => concluir(f, conclusao(pub.token, antiga)), "PROPOSTA_REVISADA");
    // Mesmo id de versão com hash adulterado também é revisão (a página não pode inventar o conteúdo).
    const nova = await abrir(f, pub.token);
    assert.notEqual(nova.versaoId, antiga.versaoId);
    await recusa(() => concluir(f, conclusao(pub.token, { ...nova, conteudoHash: antiga.conteudoHash })), "PROPOSTA_REVISADA");
    await concluir(f, conclusao(pub.token, nova));
    const [fe] = await fechamentoDa(pub.propostaId);
    assert.equal(Number(fe.convidados), 40);
    assert.equal(fe.proposta_versao_id, nova.versaoId);
  });
});

test("valor fechado sem adicionais, cliente existente com prova (sem prova = 401; CPF existente como nova = 409); pacote sem preço na quantidade", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const cpf = cpfValido();
    const cliente = await clientePf(f, cpf);
    const pub = await emitida(f, { cobranca: { modo: "VALOR_FECHADO", valorCentavos: 450_000 }, adicionais: [] });
    const v = await abrir(f, pub.token);
    await recusa(() => concluir(f, conclusao(pub.token, v, { cliente: dadosCliente(cpf) })), "CADASTRO_NAO_CONCLUIDO");
    const sem =await recusa(() => concluir(f, conclusao(pub.token, v, { cliente: dadosCliente(cpf), identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: "x", atualizarCadastro: false } })), "IDENTIDADE_OBRIGATORIA");
    assert.equal(sem.httpStatus ?? sem.status, 401);
    // Prova inventada (formato válido): recusada pelo serviço de identidade, nada gravado.
    await a.query("SAVEPOINT falsa");
    await assert.rejects(concluir(f, conclusao(pub.token, v, { cliente: dadosCliente(cpf), identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: randomBytes(32).toString("base64url"), atualizarCadastro: false } })),
      (e: Erro) => (e.httpStatus ?? e.status) === 401 || (e.httpStatus ?? e.status) === 403, "prova inventada");
    await a.query("ROLLBACK TO SAVEPOINT falsa");
    const r = await concluir(f, conclusao(pub.token, v, {
      cliente: dadosCliente(cpf), identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: await prova(f, cpf), atualizarCadastro: false },
    }));
    const [fe] = await fechamentoDa(pub.propostaId);
    assert.equal(fe.cliente_id, cliente);
    assert.equal(Number(fe.valor_adicionais), 0);
    assert.equal(fe.buffet_status, "PENDENTE");
    assert.ok(r.protocolo);

    // Pacote inelegível (preço só a partir de 100) publicado para 30: conclui com o preço da proposta.
    const ine = await emitida(f, { pacote: f.codigoInelegivel, data: dia(174), adicionais: [] });
    await concluir(f, conclusao(ine.token, await abrir(f, ine.token)));
    const [fi] = await fechamentoDa(ine.propostaId);
    assert.equal(fi.pacote_id, f.inelegivel);
    assert.equal(fi.base_preco, "NEGOCIADA");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Data de nascimento na contratação (site e proposta)

/** Nascimento de quem faz `idade` anos `depois` dias após a festa. */
function nascido(festa: string, idade: number, depois: number) {
  const d = new Date(`${festa}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + depois);
  return new Date(Date.UTC(d.getUTCFullYear() - idade, d.getUTCMonth(), d.getUTCDate())).toISOString().slice(0, 10);
}
const criancas = async (cliente: unknown, db: Client = a) => (await db.query<{ id: string; nome: string; nascimento: string | null }>(
  "SELECT id::text AS id, nome, data_nascimento::text AS nascimento FROM aniversariantes WHERE cliente_id = $1::uuid ORDER BY criado_em, nome", [cliente])).rows;
const crianca = (cliente: string, nascimento: string | null, db: Client = a) =>
  id(db, "INSERT INTO aniversariantes (cliente_id, nome, data_nascimento) VALUES ($1::uuid, 'Theo Exemplo', $2::date) RETURNING id", [cliente, nascimento]);

test("nascimento na proposta: cadastro novo grava a data e a idade é a calculada; a repetição não duplica; data ruim não grava nada", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const pub = await emitida(f);
    const v = await abrir(f, pub.token);
    const amanha = dia(1);
    const ruim = await recusa(() => concluir(f, conclusao(pub.token, v, { aniversariante: { nome: "Lia", dataNascimento: amanha } })), "DADOS_INVALIDOS");
    assert.equal(ruim.message, "A data de nascimento não pode ser no futuro.");
    await recusa(() => concluir(f, conclusao(pub.token, v, { aniversariante: { nome: "Lia", dataNascimento: "1850-01-01" } })), "DADOS_INVALIDOS");
    assert.equal((await fechamentoDa(pub.propostaId)).length, 0);

    // Festa 30 dias antes do aniversário: vale a idade que vai fazer. A idade digitada (99) não conta.
    const data = nascido(DATA, 6, 30);
    const corpo = conclusao(pub.token, v, { aniversariante: { nome: "Lia", idade: 99, dataNascimento: data } });
    const r = await concluir(f, corpo);
    assert.deepEqual(await concluir(f, corpo), { protocolo: r.protocolo, repetida: true });
    await recusa(() => concluir(f, { ...corpo, aniversariante: { ...corpo.aniversariante, dataNascimento: nascido(DATA, 7, 30) } }), "PROPOSTA_JA_CONCLUIDA");
    const [fe, ...resto] = await fechamentoDa(pub.propostaId);
    assert.equal(resto.length, 0);
    assert.equal(fe.idade_aniversariante_evento, 6);
    assert.deepEqual((await criancas(fe.cliente_id)).map(({ nome, nascimento }) => [nome, nascimento]), [["Lia", data]]);
    // Informar a data não autoriza lembrete (160).
    const painel = carregar<typeof import("../../area-familia/lembrete-painel.ts")>("lib/area-familia/lembrete-painel.ts");
    assert.deepEqual((await painel.lerLembretesDoCliente(executor(a), f.c.empresa, String(fe.cliente_id)))?.lembretes, []);
  });
});

test("nascimento na proposta: cadastro sem data é completado uma vez, com histórico; a data guardada nunca é trocada; criança de outra família é recusada", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const cpf = cpfValido();
    const cliente = await clientePf(f, cpf);
    const theo = await crianca(cliente, null);
    const alheia = await crianca(await clientePf(f, cpfValido()), null);
    const existente = async () => ({ cliente: dadosCliente(cpf), identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: await prova(f, cpf), atualizarCadastro: false } });
    // Longe do limite de 60 dias, que é do teste da regra: aqui um 29/02 no caminho muda um dia.
    const data = nascido(DATA, 6, 70);

    const p1 = await emitida(f);
    const v1 = await abrir(f, p1.token);
    const comum = await existente();
    await recusa(() => concluir(f, conclusao(p1.token, v1, { ...comum, aniversariante: { aniversarianteIdExistente: alheia, nome: "", dataNascimento: data } })), "ANIVERSARIANTE_INVALIDO");
    assert.equal((await a.query("SELECT data_nascimento FROM aniversariantes WHERE id = $1::uuid", [alheia])).rows[0].data_nascimento, null);

    await concluir(f, conclusao(p1.token, v1, { ...comum, aniversariante: { aniversarianteIdExistente: theo, nome: "", dataNascimento: data } }));
    assert.equal((await fechamentoDa(p1.propostaId))[0].idade_aniversariante_evento, 5, "70 dias antes do aniversário: a idade do dia");
    assert.deepEqual((await criancas(cliente)).map((c) => c.nascimento), [data]);
    const historico = (await a.query<{ detalhe: string; origem: string }>(
      "SELECT detalhe, origem FROM eventos_historico_cliente WHERE entidade_id = $1::uuid AND tipo_evento = 'ANIVERSARIANTE_ATUALIZADO'", [theo])).rows;
    assert.equal(historico.length, 1);
    assert.equal(historico[0].origem, "FECHAMENTO_PUBLICO");
    const auditoria = (await a.query("SELECT ator_tipo, dados_antes, dados_depois FROM auditoria WHERE entidade_id = $1::uuid AND acao = 'ANIVERSARIANTE_ATUALIZADO'", [theo])).rows;
    assert.deepEqual(auditoria, [{ ator_tipo: "CLIENTE", dados_antes: { dataNascimento: null }, dados_depois: { dataNascimento: data } }]);

    // Segunda contratação com outra data: fica a guardada, e a idade sai dela.
    const p2 = await emitida(f, { data: dia(190) });
    await concluir(f, conclusao(p2.token, await abrir(f, p2.token), { ...(await existente()),
      aniversariante: { aniversarianteIdExistente: theo, nome: "", idade: 500, dataNascimento: nascido(DATA, 12, 10) } }));
    assert.equal((await fechamentoDa(p2.propostaId))[0].idade_aniversariante_evento, 6, "50 dias antes: a idade que vai fazer");
    assert.deepEqual((await criancas(cliente)).map((c) => c.nascimento), [data]);
    assert.equal(await n("SELECT count(*)::int AS n FROM auditoria WHERE entidade_id = $1::uuid AND acao = 'ANIVERSARIANTE_ATUALIZADO'", [theo]), 1);
  });
});

test("nascimento no site: mesma regra do fluxo da proposta; sem data vale a idade informada", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const site = carregar<typeof import("../services/fechamento-publico.service.ts")>("lib/fechamentos/services/fechamento-publico.service.ts");
    const enviar = (aniversariante: Record<string, unknown>, idade: number | null, extra: Record<string, unknown> = {}) => site.criarFechamentoPublicoComIdentidade({
      dataEvento: dia(176), horarioInicio: "10:00", horarioFim: "22:00", configuracaoAgendaId: f.nativo.turno, pacoteId: f.c.pacote,
      convidados: 30, adicionais: [], formaPagamentoPretendida: "PIX_AVISTA", buffetStatus: "PENDENTE", empresaEsperada: f.c.empresa,
      identidade: { tipo: "NOVO_CLIENTE" }, cliente: dadosCliente(), aniversariante: { temaPadrao: null, ...aniversariante }, idadeAniversarianteEvento: idade,
      cpfSemRevelarCadastro: true, ...extra,
    } as never, executor(a));
    const data = nascido(dia(176), 1, 0);
    const nova = await enviar({ nome: "Bia", dataNascimento: data }, null);
    assert.equal(nova.fechamento.idadeAniversarianteEvento, 1);
    assert.deepEqual((await criancas(nova.fechamento.clienteId)).map((c) => c.nascimento), [data]);
    const semData = await enviar({ nome: "Caio" }, 0);
    assert.equal(semData.fechamento.idadeAniversarianteEvento, 0, "zero é idade, não falta");
    assert.deepEqual((await criancas(semData.fechamento.clienteId)).map((c) => c.nascimento), [null]);
    assert.equal((await enviar({ nome: "Duda" }, null)).fechamento.idadeAniversarianteEvento, null);
    await recusa(() => enviar({ nome: "Eva", dataNascimento: dia(1) }, null), "DADOS_INVALIDOS");

    // Cadastro antigo sem data: a idade digitada vale e nada é gravado; com a data, completa.
    const cpf = cpfValido();
    const cliente = await clientePf(f, cpf);
    const theo = await crianca(cliente, null);
    const existente = async () => ({ cliente: dadosCliente(cpf), identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: await prova(f, cpf), atualizarCadastro: false } });
    assert.equal((await enviar({ aniversarianteIdExistente: theo, nome: "Theo Exemplo" }, 7, await existente())).fechamento.idadeAniversarianteEvento, 7);
    assert.deepEqual((await criancas(cliente)).map((c) => c.nascimento), [null]);
    assert.equal((await enviar({ aniversarianteIdExistente: theo, nome: "Theo Exemplo", dataNascimento: data }, 7, await existente())).fechamento.idadeAniversarianteEvento, 1);
    assert.deepEqual((await criancas(cliente)).map((c) => c.nascimento), [data]);
  });
});

test("nascimento: duas contratações ao mesmo tempo para a mesma criança sem data; vale a primeira que gravou", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    await x.query("BEGIN");
    const f = await montar(x);
    const cpf = cpfValido();
    const cliente = await clientePf(f, cpf, x);
    const theo = await crianca(cliente, null, x);
    const p1 = await emitida(f, {}, x);
    const p2 = await emitida(f, { data: dia(179) }, x);
    await x.query("COMMIT");
    const pidY = await pidDe(y);
    const corpo = async (p: { token: string }, db: Client, data: string) => conclusao(p.token, await abrir(f, p.token, db), {
      cliente: dadosCliente(cpf), identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: await prova(f, cpf, db), atualizarCadastro: false },
      aniversariante: { aniversarianteIdExistente: theo, nome: "", dataNascimento: data } });
    const primeira = nascido(DATA, 6, 0);
    const c1 = await corpo(p1, x, primeira);
    const c2 = await corpo(p2, y, nascido(DATA, 9, 0));
    await x.query("BEGIN");
    await concluir(f, c1, x);
    await y.query("BEGIN");
    const segunda = resultado(concluir(f, c2, y));
    await esperarTrava(pidY);
    await x.query("COMMIT");
    const r = await segunda;
    await y.query(r.erro ? "ROLLBACK" : "COMMIT");
    assert.equal(r.erro, null, `${r.erro?.code} ${r.erro?.message}`);
    assert.deepEqual((await criancas(cliente, x)).map((c) => c.nascimento), [primeira]);
    assert.equal((await fechamentoDa(p2.propostaId, x))[0].idade_aniversariante_evento, 6);
  });
});

test("horário ocupado (festa e bloqueio) e unidade secundária", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const primeira = await emitida(f);
    const segunda = await emitida(f);
    await concluir(f, conclusao(primeira.token, await abrir(f, primeira.token)));
    // AGUARDANDO_CONTRATO não ocupa (como no fluxo comum); a festa confirmada ocupa (kidmais019_ocupa).
    await a.query(`UPDATE fechamentos SET status = 'CONFIRMADO' WHERE proposta_id = $1::uuid`, [primeira.propostaId]);
    await recusa(async () => concluir(f, conclusao(segunda.token, await abrir(f, segunda.token))), "HORARIO_INDISPONIVEL");
    const bloqueada = await emitida(f, { data: dia(175) });
    await a.query(`INSERT INTO bloqueios_agenda (data, dia_inteiro, horario_inicio, horario_fim, motivo, empresa_id) VALUES ($1::date, false, '12:00', '13:00', 'Manutenção', $2::uuid)`, [dia(175), f.c.empresa]);
    await recusa(async () => concluir(f, conclusao(bloqueada.token, await abrir(f, bloqueada.token))), "HORARIO_INDISPONIVEL");
    assert.equal((await fechamentoDa(segunda.propostaId)).length + (await fechamentoDa(bloqueada.propostaId)).length, 0);
  });
  await emTx(async () => {
    const f = await montar(a, 2);
    const [u1, u2] = f.c.unidades;
    for (const u of [u1, u2]) {
      await a.query(`INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
        VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova da Etapa 4')`, [f.c.empresa, u, f.gestao.usuarioId]);
    }
    const pub = await emitida(f, { unidadeId: u2 });
    const v = await abrir(f, pub.token) as unknown as { unidade: { nome: string } | null } & Vista;
    assert.equal(v.unidade?.nome, "Unidade 2");
    await concluir(f, conclusao(pub.token, v));
    const [fe] = await fechamentoDa(pub.propostaId);
    assert.equal(fe.estabelecimento_id, u2);
  });
});

test("salão da VERSÃO ocupado com outro livre, capacidade do salão e tabela alterada depois da emissão", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    // Como a entrada administrativa: trava da configuração antes de mexer em salões e fechamentos (guarda da 114).
    await travarConfiguracaoAgenda(executor(a), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    await a.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
                   VALUES ($1::uuid, 'FIXO', 'POR_SALAO', NULL, 0, $2::uuid)`, [f.c.empresa, f.c.usuario]);
    const pequeno = await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem, capacidade_convidados) VALUES ($1::uuid, 'Pequeno', 1, 50) RETURNING id`, [f.c.empresa]);
    await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem, capacidade_convidados) VALUES ($1::uuid, 'Grande', 2, 120) RETURNING id`, [f.c.empresa]);
    const noPequeno = await emitida(f, { salaoId: pequeno });
    const capacidade = await emitida(f, { salaoId: pequeno, data: dia(176) });

    // Festa confirmada no Pequeno, mesmo horário; o Grande segue livre e NÃO substitui o salão da versão.
    await idSalaoFixture(a, ARQUIVO, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
        categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, status, salao_id)
      SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100,
             'ATENDIMENTO_KIDMAIS', NULL, 'CONFIRMADO', $5::uuid FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`,
      [DATA, f.nativo.turno, f.c.empresa, f.c.pacote, pequeno]);
    await recusa(async () => concluir(f, conclusao(noPequeno.token, await abrir(f, noPequeno.token))), "SALAO_INDISPONIVEL");
    assert.equal((await fechamentoDa(noPequeno.propostaId)).length, 0);

    // Capacidade: o Pequeno passa a caber 20 (a versão tem 30 convidados reais).
    const vCap = await abrir(f, capacidade.token);
    await a.query("SAVEPOINT capacidade");
    await a.query(`UPDATE agenda_saloes SET capacidade_convidados = 20 WHERE id = $1::uuid`, [pequeno]);
    await recusa(() => concluir(f, conclusao(capacidade.token, vCap)), "SALAO_INDISPONIVEL");
    await a.query("ROLLBACK TO SAVEPOINT capacidade");
  });
  await emTx(async () => {
    const f = await montar();
    const tabela = await emitida(f, { data: dia(177) });
    // Tabela alterada depois da emissão: a conclusão grava os valores publicados, não os da tabela atual.
    const v = await abrir(f, tabela.token);
    // A tabela publicada é imutável pelos gatilhos; como na Etapa 2, a prova força a mudança (réplica, só nesta transação desfeita).
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`UPDATE precos_pacote SET valor = valor * 3 WHERE pacote_id = $1::uuid`, [f.c.pacote]);
    await a.query(`UPDATE precos_adicional SET valor = 99 WHERE tabela_preco_id = $1::uuid`, [f.tabela]);
    await a.query("SET LOCAL session_replication_role = origin");
    await concluir(f, conclusao(tabela.token, v));
    const [fe] = await fechamentoDa(tabela.propostaId);
    assert.equal(fe.base_preco, "NEGOCIADA");
    assert.equal(Number(fe.valor_adicionais), 25.5, "adicional pelo valor publicado");
    assert.equal(Number(fe.valor_aprovado ?? fe.valor_negociado ?? fe.valor_tabela) > 0, true);
    const publicada = (await a.query(`SELECT conteudo FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [tabela.versaoId])).rows[0].conteudo as { composicao: { totalCentavos: number } };
    assert.equal(Math.round(Number(fe.valor_tabela) * 100), publicada.composicao.totalCentavos, "total gravado = total publicado");
  });
});

test("convivência com o cancelamento (#669): cancelar o fechamento negociado mantém a proposta CONCLUIDA coerente com a 151 e o link mostra concluída", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const pub = await emitida(f);
    const r = await concluir(f, conclusao(pub.token, await abrir(f, pub.token))) as { protocolo: string };
    const [fe] = await fechamentoDa(pub.propostaId);
    const op = carregar<typeof import("../../oportunidades/service.ts")>("lib/oportunidades/service.ts");
    await op.recusarPedido(executor(a), T(f.gestao), String(fe.id), { motivo: "Preço" } as never);
    const [depois] = await fechamentoDa(pub.propostaId);
    assert.equal(depois.status, "CANCELADO");
    assert.equal(depois.base_preco, "NEGOCIADA");
    // Estado final adiado da 151 conferido agora (proposta CONCLUIDA ⇔ um fechamento NEGOCIADA, qualquer status).
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("SET CONSTRAINTS ALL DEFERRED");
    const p = (await a.query<{ situacao: string }>(`SELECT situacao FROM propostas_fechamento WHERE id = $1::uuid`, [pub.propostaId])).rows[0];
    assert.equal(p.situacao, "CONCLUIDA");
    assert.deepEqual(await abrir(f, pub.token), { situacao: "CONCLUIDA", protocolo: r.protocolo });
    await recusa(() => concluir(f, conclusao(pub.token, { versaoId: pub.versaoId, conteudoHash: "0".repeat(64), pacoteComposicao: { buffet: [] } })), "PROPOSTA_JA_CONCLUIDA");
  });
});

test("guardas recusam o fechamento negociado (edição, preparação pós-assinatura) e o contrato leva a base negociada; o de tabela fica sem a marca", { skip: !opt(), timeout: 300_000 }, async () => {
  // r2 (Astra r1 P2): o endereço só existe com a chave ligada; desligada, a recusa fica e o texto diz por quê.
  const chaveAntes = process.env.FECHAMENTO_NEGOCIADO_ENABLED;
  process.env.FECHAMENTO_NEGOCIADO_ENABLED = "true";
  try { await emTx(async () => {
    const f = await montar();
    const pub = await emitida(f);
    await concluir(f, conclusao(pub.token, await abrir(f, pub.token)));
    const [fe] = await fechamentoDa(pub.propostaId);
    const repo = carregar<typeof import("../repositories/fechamento.repository.ts")>("lib/fechamentos/repositories/fechamento.repository.ts");
    const registro = await repo.buscarFechamentoPorId(String(fe.id), executor(a));
    assert.equal(registro?.basePreco, "NEGOCIADA");
    const edicao = carregar<typeof import("../services/edicao-administrativa.service.ts")>("lib/fechamentos/services/edicao-administrativa.service.ts");
    // Etapa 5: a recusa leva o caminho "Revisar proposta" (a proposta que criou o pedido).
    const revisarHref = { propostaId: pub.propostaId, revisarPropostaHref: `/admin/fechamentos/negociados/${pub.propostaId}` };
    const ligada = await recusa(() => edicao.calcularEdicaoFechamento(registro!, {} as never, executor(a)), "FECHAMENTO_NEGOCIADO");
    assert.deepEqual(ligada.details, revisarHref);
    assert.match(String(ligada.message), /use "Revisar proposta"/);
    delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
    const desligada = await recusa(() => edicao.calcularEdicaoFechamento(registro!, {} as never, executor(a)), "FECHAMENTO_NEGOCIADO");
    assert.deepEqual(desligada.details, { propostaId: pub.propostaId, revisarPropostaHref: null }, "desligada: sem endereço");
    assert.equal(desligada.message, "Este fechamento veio de uma proposta negociada: o valor não é o de tabela. As condições negociadas só mudam pelo fechamento negociado, que está desligado no momento.");
    process.env.FECHAMENTO_NEGOCIADO_ENABLED = "true";

    const contratos = carregar<typeof import("../../contratos/services/contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
    const gerado = await contratos.gerarContrato({ fechamentoId: String(fe.id) }, { usuarioId: f.c.usuario, origem: "SISTEMA", executor: executor(a) } as never);
    const versao = gerado.versao;
    const comercial = versao.snapshot.comercial;
    assert.equal(comercial.basePreco, "NEGOCIADA");
    assert.deepEqual(comercial.negociada, { modo: "POR_CONVIDADO", valor: 99.9, convidadosReais: 30, convidadosFaturados: 30, descontoPercentual: 10,
      valorContrato: comercial.valorFinalContrato });
    assert.equal(comercial.descontoFormaPagamentoPercentual, 10);
    const rev = carregar<typeof import("../services/revisao-operacional.service.ts")>("lib/fechamentos/services/revisao-operacional.service.ts");
    assert.deepEqual((await recusa(() => rev.iniciarPreparacao(executor(a), versao, versao, "Troca", randomUUID(), { usuarioId: f.c.usuario } as never), "FECHAMENTO_NEGOCIADO")).details, revisarHref);
    // Prévia e gravação de "Editar festa" (rota de edição e administrativo.service) passam por fonteDaRevisaoInicial.
    const adm = carregar<typeof import("../../contratos/services/administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
    const ri = carregar<typeof import("../../contratos/services/revisao-inicial.ts")>("lib/contratos/services/revisao-inicial.ts");
    assert.deepEqual((await recusa(async () => ri.fonteDaRevisaoInicial(versao, await adm.fontesEdicao(String(fe.id), executor(a)) as never, executor(a)), "FECHAMENTO_NEGOCIADO")).details, revisarHref);
    const doc = carregar<typeof import("../../contratos/documento/template-v1.ts")>("lib/contratos/documento/template-v1.ts")
      .renderizarContratoTemplateV1({ snapshot: versao.snapshot, numeroVersao: 1, snapshotHash: versao.snapshotHash } as never);
    assert.ok(doc.linhas.some((l) => l.texto.startsWith("Preço negociado: R$") && l.texto.includes("por convidado faturado")));
    const rotulos = carregar<typeof import("../../contratos/services/negociada-snapshot.ts")>("lib/contratos/services/negociada-snapshot.ts");
    assert.equal(rotulos.rotuloValorReferencia(rotulos.basePrecoDoSnapshot(versao.snapshot)), "Valor negociado");

    // Fechamento de TABELA (fluxo público comum): sem a chave basePreco no registro nem no snapshot (hash de antes).
    const comum = carregar<typeof import("../services/fechamento-publico.service.ts")>("lib/fechamentos/services/fechamento-publico.service.ts");
    const tabela = await comum.criarFechamentoPublicoComIdentidade({
      dataEvento: dia(176), horarioInicio: "10:00", horarioFim: "22:00", configuracaoAgendaId: f.nativo.turno, pacoteId: f.c.pacote,
      convidados: 30, adicionais: [], formaPagamentoPretendida: "PIX_AVISTA", buffetStatus: "PENDENTE", empresaEsperada: f.c.empresa,
      identidade: { tipo: "NOVO_CLIENTE" }, cliente: dadosCliente(), aniversariante: { nome: "Bia", temaPadrao: null }, cpfSemRevelarCadastro: true,
    } as never, executor(a));
    const registroTabela = await repo.buscarFechamentoPorId(tabela.fechamento.id, executor(a));
    assert.equal("basePreco" in registroTabela!, false);
    const contratoTabela = await contratos.gerarContrato({ fechamentoId: tabela.fechamento.id }, { usuarioId: f.c.usuario, origem: "SISTEMA", executor: executor(a) } as never);
    assert.equal("basePreco" in contratoTabela.versao.snapshot.comercial, false);
    assert.equal("negociada" in contratoTabela.versao.snapshot.comercial, false);
    assert.equal(rotulos.rotuloValorReferencia(rotulos.basePrecoDoSnapshot(contratoTabela.versao.snapshot)), "Valor de tabela");
  }); } finally {
    if (chaveAntes === undefined) delete process.env.FECHAMENTO_NEGOCIADO_ENABLED; else process.env.FECHAMENTO_NEGOCIADO_ENABLED = chaveAntes;
  }
});

test("PJ: empresa nova com modelo compatível conclui; modelo que qualifica como PF recusa sem gravar", { skip: !opt(), timeout: 300_000 }, async (t) => {
  const com112 = (await a.query("SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.clientes'::regclass AND attname = 'tipo_pessoa' AND NOT attisdropped) AS ok")).rows[0].ok;
  if (!com112) return t.skip("modelo sem a 112");
  const modelo = (qualificacao: string) => ({
    titulo: "Contrato", contratada: { nome: "Buffet PJ Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
    preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste",
    clausulas: [{ titulo: "Objeto", texto: `Festa em {{festa.data}} ({{festa.pacote}}), {{valor.total}}, {{pagamento.condicao}}. ${qualificacao}` }],
  });
  const publicarModelo = async (f: Empresa, m: object, versao: number) => {
    await a.query(`UPDATE modelos_contrato_empresa SET situacao = 'SUBSTITUIDO', substituido_em = now() WHERE empresa_id = $1::uuid AND situacao = 'ATIVO'`, [f.c.empresa]);
    await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, $2, $3::jsonb, $4, $5::uuid)`,
      [f.c.empresa, versao, JSON.stringify(m), String(versao).repeat(64).slice(0, 64), f.c.usuario]);
  };
  const pj = (cnpj: string) => dadosCliente("", { nomeCompleto: "Escola Sintética Ltda", cnpj, representanteNome: "Ana Representante", representanteCpf: cpfValido() });
  await emTx(async () => {
    const f = await montar();
    await publicarModelo(f, modelo("{{contratante.tipo_documento}} {{contratante.documento}}."), 1);
    const ok = await emitida(f);
    await concluir(f, conclusao(ok.token, await abrir(f, ok.token), { cliente: pj("11222333000181") }));
    assert.equal((await fechamentoDa(ok.propostaId)).length, 1);
    await publicarModelo(f, modelo("Contratante inscrito no CPF sob o nº {{contratante.cpf}}."), 2);
    const recusada = await emitida(f, { data: dia(177) });
    await recusa(async () => concluir(f, conclusao(recusada.token, await abrir(f, recusada.token), { cliente: pj("12ABC34501DE35") })), "MODELO_INCOMPATIVEL_PJ");
    assert.equal((await fechamentoDa(recusada.propostaId)).length, 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Rotas com Request real

type Rota = { POST(r: Request): Promise<Response> };
test("rotas públicas com Request real: chave desligada 404, código da empresa ausente/vazio/de outra 404 igual, abrir 200, campo proibido 400, concluir 201 e repetir", { skip: !opt(), timeout: 300_000 }, async () => {
  const chaveAntes = process.env.FECHAMENTO_NEGOCIADO_ENABLED;
  try {
    await emTx(async () => {
      const f = await montar();
      const g = await montar();
      const pub = await emitida(f);
      const cache = new Map();
      const extras = { "db/postgres": { db: () => executor(a), withTransaction: porSavepoint(a), withTransacaoLeitura: porSavepoint(a) } };
      const rota = (arquivo: string) => carregarComBanco(`app/api/propostas/${arquivo}/route.ts`, a, () => null, extras, cache) as unknown as Rota;
      const abrirRota = rota("abrir"), concluirRota = rota("concluir");
      const req = (caminho: string, consulta: string, corpo: unknown) => new Request(`http://127.0.0.1:3000/api/propostas/${caminho}${consulta}`, {
        method: "POST", headers: { "content-type": "application/json", "user-agent": "pg-151" }, body: JSON.stringify(corpo),
      });
      const json = async (r: Response) => ({ status: r.status, corpo: await r.json() as Record<string, unknown> });

      delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
      assert.equal((await abrirRota.POST(req("abrir", `?empresa=${f.codigo}`, { token: pub.token }))).status, 404);
      assert.equal((await concluirRota.POST(req("concluir", `?empresa=${f.codigo}`, {}))).status, 404);
      process.env.FECHAMENTO_NEGOCIADO_ENABLED = "true";

      const indisponiveis = [];
      for (const consulta of ["", "?empresa=", `?empresa=${g.codigo}`, "?empresa=zz-nao-existe"]) {
        indisponiveis.push(await json(await abrirRota.POST(req("abrir", consulta, { token: pub.token }))));
      }
      for (const r of indisponiveis) assert.deepEqual(r, indisponiveis[0]);
      assert.equal(indisponiveis[0].status, 404);
      assert.equal(indisponiveis[0].corpo.codigo, "PROPOSTA_INDISPONIVEL");

      const aberta = await json(await abrirRota.POST(req("abrir", `?empresa=${f.codigo}`, { token: pub.token })));
      assert.equal(aberta.status, 200, JSON.stringify(aberta.corpo));
      const vista = aberta.corpo as unknown as Vista;
      const proibido = await json(await concluirRota.POST(req("concluir", `?empresa=${f.codigo}`, conclusao(pub.token, vista, { valorTotal: 1 }))));
      assert.deepEqual({ s: proibido.status, c: proibido.corpo.codigo }, { s: 400, c: "DADOS_INVALIDOS" });
      const semEmpresa = await json(await concluirRota.POST(req("concluir", "", conclusao(pub.token, vista))));
      assert.deepEqual(semEmpresa, indisponiveis[0]);
      const corpo = conclusao(pub.token, vista);
      const feita = await json(await concluirRota.POST(req("concluir", `?empresa=${f.codigo}`, corpo)));
      assert.equal(feita.status, 201, JSON.stringify(feita.corpo));
      assert.match(String(feita.corpo.protocolo), /^KM-/);
      const repetida = await json(await concluirRota.POST(req("concluir", `?empresa=${f.codigo}`, corpo)));
      assert.equal(repetida.corpo.protocolo, feita.corpo.protocolo);
      assert.equal(repetida.corpo.repetida, true);
    });
  } finally {
    if (chaveAntes === undefined) delete process.env.FECHAMENTO_NEGOCIADO_ENABLED;
    else process.env.FECHAMENTO_NEGOCIADO_ENABLED = chaveAntes;
  }
});

test("R3-1: código da empresa ausente ou vazio é recusado antes de qualquer leitura do banco", { skip: !opt() }, async () => {
  const { empresaDaPropostaPublica } = carregar<typeof import("./empresa-publica.ts")>("lib/fechamentos/propostas/empresa-publica.ts");
  let leituras = 0;
  const espiao = { query: async () => { leituras++; return { rows: [], rowCount: 0 }; } } as never;
  for (const codigo of [null, undefined, "", " "]) {
    await assert.rejects(empresaDaPropostaPublica(espiao, codigo as never), (e: Erro) => e.code === "PROPOSTA_INDISPONIVEL");
  }
  assert.equal(leituras, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// Concorrência em duas conexões (banco exclusivo)

async function comBancoExclusivo(corpo: (x: Client, y: Client) => Promise<void>) {
  assert.equal((await a.query("SELECT 1 FROM pg_database WHERE datname = $1", [MODELO_151])).rowCount, 1, "modelo 151 ausente no cluster");
  const nome = `kidmais_019_${process.pid}${Date.now() % 100_000}`;
  await a.query("SET statement_timeout = 0");
  try { await a.query(`CREATE DATABASE ${nome} TEMPLATE ${MODELO_151}`); }
  catch (erro) { await a.query("SET statement_timeout = '30s'"); throw erro; }
  const falhas: unknown[] = [];
  const tentar = async (passo: () => Promise<unknown>) => { try { await passo(); } catch (erro) { falhas.push(erro); } };
  let corpoFalhou = false;
  let x: Client | null = null;
  let y: Client | null = null;
  const restaurarAmbiente = ambienteAssinatura();
  try {
    await a.query("SET statement_timeout = '30s'");
    x = await conectarDescartavel({ database: nome, travar: false });
    y = await conectarDescartavel({ database: nome, travar: false });
    await corpo(x, y);
  } catch (erro) {
    corpoFalhou = true;
    throw erro;
  } finally {
    restaurarAmbiente();
    await tentar(async () => { if (y) await encerrarDescartavel(y, false); });
    await tentar(async () => { if (x) await encerrarDescartavel(x, false); });
    await tentar(() => a.query("SET statement_timeout = 0"));
    await tentar(() => a.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`));
    await tentar(() => a.query("SET statement_timeout = '30s'"));
    if (falhas.length && corpoFalhou) console.error("limpeza do banco exclusivo falhou depois do erro do teste:", falhas);
    if (falhas.length && !corpoFalhou) throw falhas[0];
  }
}

/** Espera a conexão `pid` parar numa trava; devolve o tipo da trava esperada (advisory = data; transactionid/tuple = linha). */
async function esperarTrava(pid: number) {
  for (let i = 0; i < 200; i++) {
    const r = await a.query<{ w: string | null }>(`SELECT wait_event_type AS w FROM pg_stat_activity WHERE pid = $1`, [pid]);
    if (r.rows[0]?.w === "Lock") {
      const tipos = (await a.query<{ t: string }>(`SELECT locktype AS t FROM pg_locks WHERE pid = $1 AND NOT granted`, [pid])).rows.map((l) => l.t);
      return tipos;
    }
    await new Promise((fim) => setTimeout(fim, 50));
  }
  return assert.fail("a segunda conexão não esperou a trava");
}
const pidDe = async (c: Client) => (await c.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
const resultado = <T>(p: Promise<T>) => p.then((v) => ({ v, erro: null as Erro | null }), (e: Erro) => ({ v: null, erro: e }));

test("duplo envio em duas conexões: a segunda espera a trava da PROPOSTA; mesma chave = mesmo protocolo, outra chave = 409", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    await x.query("BEGIN");
    const f = await montar(x);
    const pub = await emitida(f, {}, x);
    await x.query("COMMIT");
    const v = await abrir(f, pub.token, x);
    const corpo = conclusao(pub.token, v);
    const pidY = await pidDe(y);

    await x.query("BEGIN");
    const primeira = await concluir(f, corpo, x);
    await y.query("BEGIN");
    const segunda = resultado(concluir(f, corpo, y));
    const tipos = await esperarTrava(pidY);
    assert.ok(!tipos.includes("advisory"), `esperou a data antes da proposta: ${tipos}`);
    await x.query("COMMIT");
    const r = await segunda;
    await y.query("COMMIT");
    assert.equal(r.erro, null, `${r.erro?.code} ${r.erro?.message}`);
    assert.deepEqual(r.v, { protocolo: primeira.protocolo, repetida: true });

    const outra = await resultado(concluir(f, { ...corpo, chaveIntencao: `intencao-${randomUUID()}` }, y));
    assert.equal(outra.erro?.code, "PROPOSTA_JA_CONCLUIDA");
    assert.equal(await n(`SELECT count(*)::int AS n FROM fechamentos WHERE proposta_id = $1::uuid`, [pub.propostaId], x), 1);
  });
});

test("revisão × conclusão nas duas ordens: quem chega depois espera a trava da proposta e recebe a recusa certa", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    const s = admin();
    const { provarTenant } = carregar<Tenant>("lib/saas/provar-tenant.ts");
    await x.query("BEGIN");
    const f = await montar(x);
    const p1 = await emitida(f, {}, x);
    const p2 = await emitida(f, { data: dia(178) }, x);
    const rasc1 = await s.salvarRascunho(executor(x), T(f.equipe), p1.propostaId, { ...entrada(f, { convidados: 41 }), estadoEsperado: p1.estado }, ctx());
    const rasc2 = await s.salvarRascunho(executor(x), T(f.equipe), p2.propostaId, { ...entrada(f, { convidados: 41, data: dia(178) }), estadoEsperado: p2.estado }, ctx());
    await x.query("COMMIT");
    const gestao = { usuario_id: f.gestao.usuarioId, papel: "ADMINISTRATIVO" };
    const pidY = await pidDe(y);

    // Ordem 1: revisão primeiro (x segura a proposta); a conclusão (y) espera e recebe PROPOSTA_REVISADA.
    const v1 = await abrir(f, p1.token, x);
    await x.query("BEGIN");
    const tx1 = await provarTenant(executor(x), gestao, f.c.empresa);
    await s.publicarRevisao(executor(x), tx1, p1.propostaId, publicacao(f, rasc1.estado, { convidados: 41 }), ctx());
    await y.query("BEGIN");
    const conclusaoY = resultado(concluir(f, conclusao(p1.token, v1), y));
    await esperarTrava(pidY);
    await x.query("COMMIT");
    const r1 = await conclusaoY;
    await y.query("ROLLBACK");
    assert.equal(r1.erro?.code, "PROPOSTA_REVISADA", `${r1.erro?.code} ${r1.erro?.message}`);

    // Ordem 2: conclusão primeiro (x); a revisão (y) espera e encontra a proposta CONCLUIDA.
    const v2 = await abrir(f, p2.token, x);
    await x.query("BEGIN");
    await concluir(f, conclusao(p2.token, v2), x);
    await y.query("BEGIN");
    const revisaoY = resultado((async () => {
      const ty = await provarTenant(executor(y), gestao, f.c.empresa);
      return s.publicarRevisao(executor(y), ty, p2.propostaId, publicacao(f, rasc2.estado, { convidados: 41, data: dia(178) }), ctx());
    })());
    await esperarTrava(pidY);
    await x.query("COMMIT");
    const r2 = await revisaoY;
    await y.query("ROLLBACK");
    // Etapa 3: a tela viu EMITIDA; sob a trava a proposta já é CONCLUIDA = 409 PROPOSTA_ALTERADA (estadoEsperado é
    // conferido antes da situação), com a situação real nos detalhes.
    assert.equal(r2.erro?.code, "PROPOSTA_ALTERADA", `${r2.erro?.code} ${r2.erro?.message}`);
    assert.equal((r2.erro?.details as { situacao?: string } | null)?.situacao, "CONCLUIDA");
    assert.equal((await x.query(`SELECT situacao FROM propostas_fechamento WHERE id = $1::uuid`, [p2.propostaId])).rows[0].situacao, "CONCLUIDA");
  });
});

test("R3-3: mesma cliente, mesma data, duas conclusões (proposta × proposta e proposta × fluxo comum): a segunda espera a CLIENTE, nunca 40P01", { skip: !opt(), timeout: 600_000 }, async () => {
  await comBancoExclusivo(async (x, y) => {
    await x.query("BEGIN");
    const f = await montar(x);
    const cpf = cpfValido();
    await clientePf(f, cpf, x);
    const p1 = await emitida(f, {}, x);
    const p2 = await emitida(f, {}, x);
    const p3 = await emitida(f, { data: dia(179) }, x);
    await x.query("COMMIT");
    const pidY = await pidDe(y);
    const existente = async (db: Client) => ({ cliente: dadosCliente(cpf), identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: await prova(f, cpf, db), atualizarCadastro: false } });

    // Proposta × proposta: x conclui e segura; y espera a linha da cliente (não a data) e depois vê o horário ocupado.
    const c1 = conclusao(p1.token, await abrir(f, p1.token, x), await existente(x));
    const c2 = conclusao(p2.token, await abrir(f, p2.token, y), { ...(await existente(y)), aniversariante: { nome: "Bia", idade: 6 } });
    await x.query("BEGIN");
    await concluir(f, c1, x);
    await x.query(`UPDATE fechamentos SET status = 'CONFIRMADO' WHERE proposta_id = $1::uuid`, [p1.propostaId]);
    await y.query("BEGIN");
    const segunda = resultado(concluir(f, c2, y));
    const tipos = await esperarTrava(pidY);
    assert.ok(!tipos.includes("advisory"), `y esperou a data antes da cliente: ${tipos}`);
    await x.query("COMMIT");
    const r = await segunda;
    await y.query("ROLLBACK");
    assert.notEqual(r.erro?.code, "40P01");
    assert.equal(r.erro?.code, "HORARIO_INDISPONIVEL", `${r.erro?.code} ${r.erro?.message}`);

    // Fluxo comum (tabela) × proposta, mesma cliente e mesma data: o comum segura; a conclusão espera a cliente.
    const comum = carregar<typeof import("../services/fechamento-publico.service.ts")>("lib/fechamentos/services/fechamento-publico.service.ts");
    const c3 = conclusao(p3.token, await abrir(f, p3.token, y), { ...(await existente(y)), aniversariante: { nome: "Duda", idade: 6 } });
    const provaComum = await prova(f, cpf, x);
    await x.query("BEGIN");
    await comum.criarFechamentoPublicoComIdentidade({
      dataEvento: dia(179), horarioInicio: "10:00", horarioFim: "22:00", configuracaoAgendaId: f.nativo.turno, pacoteId: f.c.pacote,
      convidados: 30, adicionais: [], formaPagamentoPretendida: "PIX_AVISTA", buffetStatus: "PENDENTE", empresaEsperada: f.c.empresa,
      identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: provaComum, atualizarCadastro: false }, cliente: dadosCliente(cpf),
      aniversariante: { nome: "Caio", temaPadrao: null }, cpfSemRevelarCadastro: true,
    } as never, executor(x));
    await x.query(`UPDATE fechamentos SET status = 'CONFIRMADO' WHERE empresa_id = $1::uuid AND data_evento = $2::date`, [f.c.empresa, dia(179)]);
    await y.query("BEGIN");
    const terceira = resultado(concluir(f, c3, y));
    const tipos3 = await esperarTrava(pidY);
    assert.ok(!tipos3.includes("advisory"), `y esperou a data antes da cliente: ${tipos3}`);
    await x.query("COMMIT");
    const r3 = await terceira;
    await y.query("ROLLBACK");
    assert.equal(r3.erro?.code, "HORARIO_INDISPONIVEL", `${r3.erro?.code} ${r3.erro?.message}`);
  });
});

// =====================================================================================================================
// r1 do Astra (Etapa 4): provas novas por achado e lacunas da matriz E
// =====================================================================================================================

async function comChaveLigada<T>(corpo: () => Promise<T>) {
  const antes = process.env.FECHAMENTO_NEGOCIADO_ENABLED;
  process.env.FECHAMENTO_NEGOCIADO_ENABLED = "true";
  try { return await corpo(); } finally {
    if (antes === undefined) delete process.env.FECHAMENTO_NEGOCIADO_ENABLED; else process.env.FECHAMENTO_NEGOCIADO_ENABLED = antes;
  }
}
/** Rotas com Request real sobre a conexão `db` (cache novo = limitador público novo). */
function rotas(db: Client, cache = new Map()) {
  const extras = { "db/postgres": { db: () => executor(db), withTransaction: porSavepoint(db), withTransacaoLeitura: porSavepoint(db) } };
  const carregarRota = (arquivo: string) => carregarComBanco(arquivo, db, () => null, extras, cache) as unknown as Rota;
  return { abrir: carregarRota("app/api/propostas/abrir/route.ts"), concluir: carregarRota("app/api/propostas/concluir/route.ts"),
    consultarCpf: carregarRota("app/api/identidade/consultar-cpf/route.ts"), iniciarDesafio: carregarRota("app/api/identidade/iniciar-desafio/route.ts") };
}
function pedido(url: string, corpo: unknown, cabecalhos: Record<string, string> = {}) {
  const r = new Request(url, { method: "POST", headers: { "content-type": "application/json", "user-agent": "pg-151-r1", ...cabecalhos }, body: JSON.stringify(corpo) });
  // As rotas de identidade leem `request.nextUrl` (NextRequest); o Request padrão recebe a mesma URL.
  return Object.assign(r, { nextUrl: new URL(url) });
}
const respostaJson = async (r: Response) => ({ status: r.status, corpo: await r.json() as Record<string, unknown> });
const urlProposta = (caminho: string, codigo: string) => `http://127.0.0.1:3000/api/propostas/${caminho}?empresa=${codigo}`;
const urlIdentidade = (caminho: string, codigo: string) => `http://127.0.0.1:3000/api/identidade/${caminho}?empresa=${codigo}&fluxo=proposta`;
async function modeloAtivo(f: Empresa, versao: number, qualificacao = "{{contratante.tipo_documento}} {{contratante.documento}}.", db: Client = a) {
  await db.query(`UPDATE modelos_contrato_empresa SET situacao = 'SUBSTITUIDO', substituido_em = now() WHERE empresa_id = $1::uuid AND situacao = 'ATIVO'`, [f.c.empresa]);
  const m = { titulo: "Contrato", contratada: { nome: "Buffet Sintético Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
    preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste",
    clausulas: [{ titulo: "Objeto", texto: `Festa em {{festa.data}} ({{festa.pacote}}) para {{contratante.nome}}, {{valor.total}}, {{pagamento.condicao}}. ${qualificacao}` }] };
  await db.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, $2, $3::jsonb, $4, $5::uuid)`,
    [f.c.empresa, versao, JSON.stringify(m), String(versao).repeat(64).slice(0, 64), f.c.usuario]);
}
const contratos = () => carregar<typeof import("../../contratos/services/contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
async function gerar(f: Empresa, fechamentoId: string, db: Client = a) {
  return contratos().gerarContrato({ fechamentoId } as never, { usuarioId: f.c.usuario, origem: "SISTEMA", executor: executor(db) } as never) as unknown as Promise<{
    contrato: { id: string }; versao: { id: string; snapshot: { contratante: Record<string, unknown>; comercial: Record<string, unknown> } } }>;
}
const conteudoDa = async (versaoId: string) => (await a.query<{ c: { composicao: { totalCentavos: number; valorContratoCentavos: number; pacoteCentavos: number; adicionaisCentavos: number } } }>(
  `SELECT conteudo AS c FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [versaoId])).rows[0].c;

// ---------------------------------------------------------------------------------------------------------------------
// P1-1: identificação presa a contexto curto e selado pelo servidor

test("P1-1: rotas de identidade com ?fluxo=proposta só atendem com contexto válido; sem ele, a resposta de HOJE; adulterado, de outra empresa, cancelada e vencida = a mesma recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  await comChaveLigada(() => emTx(async () => {
    const s = admin();
    const f = await montar();
    const g = await montar();
    const cpf = cpfValido();
    await clientePf(f, cpf);
    const pub = await emitida(f);
    const aberta = await abrir(f, pub.token) as unknown as { contextoIdentificacao: string };
    assert.match(aberta.contextoIdentificacao, /^[A-Za-z0-9_-]{60,400}$/);
    const daOutra = await emitida(g);
    const contextoG = (await abrir(g, daOutra.token) as unknown as { contextoIdentificacao: string }).contextoIdentificacao;
    const cancelada = await emitida(f, { data: dia(181) });
    const contextoCancelada = (await abrir(f, cancelada.token) as unknown as { contextoIdentificacao: string }).contextoIdentificacao;
    await s.cancelarProposta(executor(a), T(f.gestao), cancelada.propostaId, { motivo: "Desistiu", estadoEsperado: cancelada.estado }, ctx());
    const vence = await emitida(f, { data: dia(182), validaAte: new Date(Date.now() + 2_000).toISOString() });
    const contextoVencida = (await abrir(f, vence.token) as unknown as { contextoIdentificacao: string }).contextoIdentificacao;
    await new Promise((fim) => setTimeout(fim, 2_500));

    const adulterado = (() => { const b = Buffer.from(aberta.contextoIdentificacao, "base64url"); b[20] ^= 1; return b.toString("base64url"); })();
    const corpoCpf = { cpf };
    const r = rotas(a);
    const consultar = async (codigo: string, contexto?: string) => respostaJson(await r.consultarCpf.POST(pedido(urlIdentidade("consultar-cpf", codigo), corpoCpf,
      contexto === undefined ? {} : { "x-proposta-contexto": contexto })));
    // Regra de hoje: sem contexto, a identidade segue a cotação pública (desligada aqui) = recusa.
    const hoje = await respostaJson(await r.consultarCpf.POST(pedido(`http://127.0.0.1:3000/api/identidade/consultar-cpf?empresa=${f.codigo}`, corpoCpf)));
    assert.notEqual(hoje.status, 200, JSON.stringify(hoje));
    assert.deepEqual(await consultar(f.codigo), hoje, "sem contexto = exatamente a resposta de hoje");
    for (const [nome, contexto] of [["adulterado", adulterado], ["de outra empresa", contextoG], ["cancelada", contextoCancelada], ["vencida", contextoVencida], ["lixo", "x".repeat(80)]] as const) {
      assert.deepEqual(await consultar(f.codigo, contexto), hoje, nome);
    }
    // Contexto de f usado no endereço de g: recusa igual à de hoje em g.
    const hojeG = await respostaJson(await r.consultarCpf.POST(pedido(`http://127.0.0.1:3000/api/identidade/consultar-cpf?empresa=${g.codigo}`, corpoCpf)));
    assert.deepEqual(await consultar(g.codigo, aberta.contextoIdentificacao), hojeG);
    // Com a chave da Etapa 4 desligada, nem o contexto válido abre a identidade.
    process.env.FECHAMENTO_NEGOCIADO_ENABLED = "false";
    assert.deepEqual(await consultar(f.codigo, aberta.contextoIdentificacao), hoje, "chave desligada");
    process.env.FECHAMENTO_NEGOCIADO_ENABLED = "true";
    // Contexto válido: consulta só na empresa da proposta.
    const ok = await consultar(f.codigo, aberta.contextoIdentificacao);
    assert.equal(ok.status, 200, JSON.stringify(ok));
    assert.equal(ok.corpo.situacao, "CLIENTE_EXISTENTE", JSON.stringify(ok));

    // Início do desafio: mesma regra (contexto conferido ANTES de iniciar).
    const r2 = rotas(a);
    const iniciar = async (contexto?: string) => respostaJson(await r2.iniciarDesafio.POST(pedido(urlIdentidade("iniciar-desafio", f.codigo), { cpf, canal: "WHATSAPP" },
      contexto === undefined ? {} : { "x-proposta-contexto": contexto })));
    const hojeDesafio = await respostaJson(await r2.iniciarDesafio.POST(pedido(`http://127.0.0.1:3000/api/identidade/iniciar-desafio?empresa=${f.codigo}`, { cpf, canal: "WHATSAPP" })));
    assert.notEqual(hojeDesafio.status, 200, JSON.stringify(hojeDesafio));
    // Provedor local `console` (sintético; nenhum envio real) também nas recusas: elas param ANTES do desafio.
    process.env.IDENTIDADE_OTP_PROVIDER = "console";
    try {
      const desafios = () => n(`SELECT count(*)::int AS n FROM validacoes_identidade_cliente`, []);
      const antesDesafios = await desafios();
      for (const contexto of [undefined, adulterado, contextoG, contextoCancelada, contextoVencida]) assert.deepEqual(await iniciar(contexto), hojeDesafio);
      assert.equal(await desafios(), antesDesafios, "nenhum desafio iniciado sem contexto válido");
      const iniciado = await iniciar(aberta.contextoIdentificacao);
      assert.equal(iniciado.status, 201, JSON.stringify(iniciado));
      assert.equal(await desafios(), antesDesafios + 1);
    } finally { delete process.env.IDENTIDADE_OTP_PROVIDER; }
  }));
});

// ---------------------------------------------------------------------------------------------------------------------
// P2-5 e P2-6 pela rota real

test("P2-5/P2-6 pela rota: criação 201 com status; repetição 200 só com protocolo (depois do cancelamento, da prova consumida e do vencimento); prova ausente ou em branco 401; campo a mais 400", { skip: !opt(), timeout: 300_000 }, async () => {
  await comChaveLigada(() => emTx(async () => {
    const f = await montar();
    const r = rotas(a);
    const enviar = async (corpo: unknown) => respostaJson(await r.concluir.POST(pedido(urlProposta("concluir", f.codigo), corpo)));
    const repeticao = (protocolo: unknown) => ({ status: 200, corpo: { ok: true, protocolo, repetida: true } });

    // Criação = 201 com status; repetição = 200 sem status.
    const p1 = await emitida(f);
    const corpo1 = conclusao(p1.token, await abrir(f, p1.token));
    const criada = await enviar(corpo1);
    assert.equal(criada.status, 201, JSON.stringify(criada));
    assert.equal(criada.corpo.status, "AGUARDANDO_CONTRATO");
    assert.equal(criada.corpo.repetida, false);
    assert.deepEqual(await enviar(corpo1), repeticao(criada.corpo.protocolo));
    // Depois do cancelamento do fechamento (#669): a repetição não afirma estado comercial.
    const [fe1] = await fechamentoDa(p1.propostaId);
    const op = carregar<typeof import("../../oportunidades/service.ts")>("lib/oportunidades/service.ts");
    await op.recusarPedido(executor(a), T(f.gestao), String(fe1.id), { motivo: "Preço" } as never);
    assert.deepEqual(await enviar(corpo1), repeticao(criada.corpo.protocolo), "depois do cancelamento");

    // Cliente existente: a prova é consumida na criação; o mesmo corpo depois = repetição (não 401).
    const cpf = cpfValido();
    await clientePf(f, cpf);
    const p2 = await emitida(f, { data: dia(183) });
    const v2 = await abrir(f, p2.token);
    // P2-6: prova ausente, nula ou em branco = 401 IDENTIDADE_OBRIGATORIA (não 400).
    for (const identidade of [{ tipo: "CLIENTE_EXISTENTE", atualizarCadastro: false }, { tipo: "CLIENTE_EXISTENTE", provaToken: null, atualizarCadastro: false },
      { tipo: "CLIENTE_EXISTENTE", provaToken: "   ", atualizarCadastro: false }, { tipo: "CLIENTE_EXISTENTE", provaToken: "", atualizarCadastro: false }]) {
      const sem = await enviar(conclusao(p2.token, v2, { cliente: dadosCliente(cpf), identidade }));
      assert.deepEqual({ s: sem.status, c: sem.corpo.codigo }, { s: 401, c: "IDENTIDADE_OBRIGATORIA" }, JSON.stringify(identidade));
    }
    const extra = await enviar(conclusao(p2.token, v2, { cliente: dadosCliente(cpf), identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: "p".repeat(43), atualizarCadastro: false, outro: 1 } }));
    assert.deepEqual({ s: extra.status, c: extra.corpo.codigo }, { s: 400, c: "DADOS_INVALIDOS" });
    const corpo2 = conclusao(p2.token, v2, { cliente: dadosCliente(cpf), identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: await prova(f, cpf), atualizarCadastro: false } });
    const criada2 = await enviar(corpo2);
    assert.equal(criada2.status, 201, JSON.stringify(criada2));
    assert.deepEqual(await enviar(corpo2), repeticao(criada2.corpo.protocolo), "prova já consumida");

    // Vencida depois da conclusão: a repetição continua 200 (vem antes da validade).
    const p3 = await emitida(f, { data: dia(184), validaAte: new Date(Date.now() + 3_000).toISOString() });
    const corpo3 = conclusao(p3.token, await abrir(f, p3.token));
    const criada3 = await enviar(corpo3);
    assert.equal(criada3.status, 201, JSON.stringify(criada3));
    await new Promise((fim) => setTimeout(fim, 3_500));
    assert.deepEqual(await enviar(corpo3), repeticao(criada3.corpo.protocolo), "depois do vencimento");
    // P2-7: IP da auditoria pela origem confiável da requisição; sem origem (pedido local sem cabeçalho) = null.
    const ips = (await a.query<{ ip: string | null }>(`SELECT ip::text AS ip FROM auditoria WHERE entidade_id = ANY($1::uuid[]) AND acao = 'PROPOSTA_FECHAMENTO_CONCLUIDA'`,
      [[p1.propostaId, p2.propostaId, p3.propostaId]])).rows;
    assert.equal(ips.length, 3);
    for (const l of ips) assert.equal(l.ip, null);
  }));
});

// ---------------------------------------------------------------------------------------------------------------------
// P2-1: reancoragem do pacote e de cada adicional

test("P2-1: valor fechado com adicional (desconto sobre o total); reancoragem do pacote e de cada par adicional/preço; revisão só sem referência coerente", { skip: !opt(), timeout: 300_000 }, async () => {
  const adicionalDe = async (f: Empresa) => (await a.query<{ id: string }>(`SELECT id::text AS id FROM adicionais WHERE empresa_id = $1::uuid AND codigo = $2`, [f.c.empresa, f.adicionalCodigo])).rows[0].id;
  const congelado = async (versaoId: string) => (await a.query<{ pp: string; pa: string }>(
    `SELECT v.preco_pacote_id::text AS pp, va.preco_adicional_id::text AS pa FROM proposta_fechamento_versoes v
       JOIN proposta_fechamento_versao_adicionais va ON va.versao_id = v.id WHERE v.id = $1::uuid`, [versaoId])).rows[0];
  const precoAdicionalGravado = async (fechamentoId: unknown) => (await a.query<{ pa: string }>(
    `SELECT preco_adicional_id::text AS pa FROM fechamento_adicionais WHERE fechamento_id = $1::uuid`, [fechamentoId])).rows[0].pa;
  async function tabelaNova(f: Empresa, comAdicional: boolean) {
    const nova = await id(a, `INSERT INTO tabelas_preco (codigo, nome, vigencia_inicio, ativa, empresa_id) VALUES ($1, 'Tabela nova', '2020-01-01', false, $2::uuid) RETURNING id`, [cod(), f.c.empresa]);
    const pp = await id(a, `INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 1, 'FIXO', 777, 'PADRAO') RETURNING id`, [nova, f.c.pacote]);
    const escopo = await id(a, `INSERT INTO tabela_preco_escopos (tabela_preco_id, pacote_id, categoria_horario, cobertura_continua) VALUES ($1::uuid, $2::uuid, 'PADRAO', true) RETURNING id`, [nova, f.c.pacote]);
    await a.query(`INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max) VALUES ($1::uuid, 1, NULL)`, [escopo]);
    const pa = comAdicional ? await id(a, `INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor) VALUES ($1::uuid, $2::uuid, 1, NULL, 88) RETURNING id`, [nova, await adicionalDe(f)]) : null;
    // Supersessão como a publicação faz (048): a antiga aponta para a nova; a publicada é imutável, então a prova usa réplica.
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`UPDATE tabelas_preco SET substituida_em = clock_timestamp(), substituida_por_id = $2::uuid WHERE id = $1::uuid`, [f.tabela, nova]);
    await a.query(`UPDATE tabelas_preco SET publicada_em = clock_timestamp() WHERE id = $1::uuid`, [nova]);
    await a.query("SET LOCAL session_replication_role = origin");
    return { nova, pp, pa };
  }

  // Valor fechado + adicional: total = 4.500,00 + 25,50; desconto de 10% sobre o TOTAL.
  await emTx(async () => {
    const f = await montar();
    const pub = await emitida(f, { cobranca: { modo: "VALOR_FECHADO", valorCentavos: 450_000 } });
    const conteudo = await conteudoDa(pub.versaoId);
    assert.deepEqual([conteudo.composicao.pacoteCentavos, conteudo.composicao.adicionaisCentavos, conteudo.composicao.totalCentavos, conteudo.composicao.valorContratoCentavos],
      [450_000, 2_550, 452_550, 407_295]);
    await concluir(f, conclusao(pub.token, await abrir(f, pub.token)));
    const [fe] = await fechamentoDa(pub.propostaId);
    assert.equal(Math.round(Number(fe.valor_tabela) * 100), 452_550);
    assert.equal(Number(fe.valor_adicionais), 25.5);
    const { comercial } = (await gerar(f, String(fe.id))).versao.snapshot;
    assert.equal(Math.round(Number(comercial.valorFinalContrato) * 100), 407_295, "contrato = total publicado com o desconto sobre o total");
  });

  // Mesma tabela: linha do pacote congelada deixou de ser coerente (passou a outro pacote) = outra linha do MESMO pacote.
  await emTx(async () => {
    const f = await montar();
    const pub = await emitida(f);
    const v = await abrir(f, pub.token);
    const { pp, pa } = await congelado(pub.versaoId);
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`UPDATE precos_pacote SET pacote_id = $2::uuid WHERE id = $1::uuid`, [pp, f.inelegivel]);
    const outra = await id(a, `INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 1, 'FIXO', 321, 'PADRAO') RETURNING id`, [f.tabela, f.c.pacote]);
    await a.query("SET LOCAL session_replication_role = origin");
    await concluir(f, conclusao(pub.token, v));
    const [fe] = await fechamentoDa(pub.propostaId);
    assert.deepEqual([fe.tabela_preco_id, fe.preco_pacote_id], [f.tabela, outra]);
    assert.equal(await precoAdicionalGravado(fe.id), pa, "par do adicional coerente = mantido");
    assert.equal(Math.round(Number(fe.valor_tabela) * 100), (await conteudoDa(pub.versaoId)).composicao.totalCentavos, "valores publicados");
  });

  // Mesma tabela: preço congelado do adicional incoerente (passou a outro adicional); sem nenhuma linha do adicional = 409
  // PROPOSTA_PRECISA_REVISAO, nada gravado; com outra linha do MESMO adicional = essa linha.
  await emTx(async () => {
    const f = await montar();
    const pub = await emitida(f);
    const semLinha = await emitida(f, { data: dia(185) });
    const v = await abrir(f, pub.token);
    const vSem = await abrir(f, semLinha.token);
    const { pp, pa } = await congelado(pub.versaoId);
    const outroAdicional = await id(a, `INSERT INTO adicionais (empresa_id, codigo, nome, categoria, categoria_id, unidade_cobranca, ordem_exibicao)
      SELECT empresa_id, $2, 'Outro', categoria, categoria_id, unidade_cobranca, 9 FROM adicionais WHERE id = (SELECT adicional_id FROM precos_adicional WHERE id = $1::uuid) RETURNING id`, [pa, cod().toUpperCase()]);
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`UPDATE precos_adicional SET adicional_id = $2::uuid WHERE id = $1::uuid`, [pa, outroAdicional]);
    await a.query("SET LOCAL session_replication_role = origin");
    const erro = await recusa(() => concluir(f, conclusao(semLinha.token, vSem)), "PROPOSTA_PRECISA_REVISAO");
    assert.equal(erro.httpStatus ?? erro.status, 409);
    assert.equal((await fechamentoDa(semLinha.propostaId)).length, 0);
    await a.query("SET LOCAL session_replication_role = replica");
    const novaLinha = await id(a, `INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor)
      SELECT $1::uuid, adicional_id, 1, NULL, 99 FROM proposta_fechamento_versao_adicionais WHERE versao_id = $2::uuid RETURNING id`, [f.tabela, pub.versaoId]);
    await a.query("SET LOCAL session_replication_role = origin");
    await concluir(f, conclusao(pub.token, v));
    const [fe] = await fechamentoDa(pub.propostaId);
    assert.equal(fe.preco_pacote_id, pp, "linha do pacote coerente = mantida");
    assert.equal(await precoAdicionalGravado(fe.id), novaLinha);
    assert.equal(Number(fe.valor_adicionais), 25.5, "valor publicado, não o da linha nova");
  });

  // Tabela NOVA na data: pacote e adicional reancorados nela; sem preço do adicional na nova = 409, nada gravado.
  await emTx(async () => {
    const f = await montar();
    const pub = await emitida(f);
    const v = await abrir(f, pub.token);
    const { nova, pp, pa } = await tabelaNova(f, true);
    await concluir(f, conclusao(pub.token, v));
    const [fe] = await fechamentoDa(pub.propostaId);
    assert.deepEqual([fe.tabela_preco_id, fe.preco_pacote_id, await precoAdicionalGravado(fe.id)], [nova, pp, pa]);
    assert.equal(Math.round(Number(fe.valor_tabela) * 100), (await conteudoDa(pub.versaoId)).composicao.totalCentavos);
    assert.equal(Number(fe.valor_adicionais), 25.5);
  });
  await emTx(async () => {
    const f = await montar();
    const pub = await emitida(f);
    const semAdicional = await emitida(f, { data: dia(186), adicionais: [] });
    const v = await abrir(f, pub.token);
    const vSemAdicional = await abrir(f, semAdicional.token);
    await tabelaNova(f, false);
    await recusa(() => concluir(f, conclusao(pub.token, v)), "PROPOSTA_PRECISA_REVISAO");
    assert.equal((await fechamentoDa(pub.propostaId)).length, 0);
    // Sem adicional na proposta, a mesma tabela nova serve.
    await concluir(f, conclusao(semAdicional.token, vSemAdicional));
    assert.equal((await fechamentoDa(semAdicional.propostaId)).length, 1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// P2-2: descrição e duração do pacote congeladas na versão

test("P2-2: descrição e duração do pacote congeladas na publicação chegam ao snapshot mesmo se o pacote mudar; versão antiga sem os campos = null", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    await a.query(`UPDATE pacotes SET descricao = 'Descrição publicada', duracao_minutos = 240 WHERE id = $1::uuid`, [f.c.pacote]);
    const pub = await emitida(f);
    const antiga = await emitida(f, { data: dia(187) });
    const conteudo = (await a.query<{ c: { pacote: Record<string, unknown> } }>(`SELECT conteudo AS c FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [pub.versaoId])).rows[0].c;
    assert.deepEqual([conteudo.pacote.descricao, conteudo.pacote.duracaoMinutos], ["Descrição publicada", 240]);
    await a.query(`UPDATE pacotes SET descricao = 'Descrição nova', duracao_minutos = 300 WHERE id = $1::uuid`, [f.c.pacote]);
    await concluir(f, conclusao(pub.token, await abrir(f, pub.token)));
    const snapshotDo = async (propostaId: string) => {
      const [fe] = await fechamentoDa(propostaId);
      return (await a.query<{ d: string | null; m: number | null }>(`SELECT descricao_aplicada AS d, duracao_minutos_aplicada AS m FROM fechamento_pacote_snapshots WHERE fechamento_id = $1::uuid`, [fe.id])).rows;
    };
    assert.deepEqual(await snapshotDo(pub.propostaId), [{ d: "Descrição publicada", m: 240 }]);
    // Versão publicada antes do campo existir (conteúdo sem as chaves): null, nunca o cadastro atual.
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`UPDATE proposta_fechamento_versoes SET conteudo = conteudo #- '{pacote,descricao}' #- '{pacote,duracaoMinutos}' WHERE id = $1::uuid`, [antiga.versaoId]);
    await a.query("SET LOCAL session_replication_role = origin");
    await concluir(f, conclusao(antiga.token, await abrir(f, antiga.token)));
    assert.deepEqual(await snapshotDo(antiga.propostaId), [{ d: null, m: null }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// P1-2 e P1-3: corpo do formulário real até o snapshot do contrato

test("P1-2: PJ nova pelo corpo do formulário real: razão social e representante distintos até o snapshot do contrato; representante opcional", { skip: !opt(), timeout: 300_000 }, async (t) => {
  const com112 = (await a.query("SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.clientes'::regclass AND attname = 'tipo_pessoa' AND NOT attisdropped) AS ok")).rows[0].ok;
  if (!com112) return t.skip("modelo sem a 112");
  const form = await import("../../../components/proposta/proposta-cliente-dados.ts");
  await emTx(async () => {
    const f = await montar();
    await modeloAtivo(f, 1);
    for (const [cnpj, representante, data] of [["11.222.333/0001-81", "Ana Representante", DATA], ["12.ABC.345/01DE-35", "", dia(188)]] as const) {
      const pub = await emitida(f, { data });
      const v = await abrir(f, pub.token);
      const cadastro = { ...form.CADASTRO_VAZIO, nomeCompleto: "Escola Sintética Ltda", email: `${randomUUID()}@example.invalid`, whatsapp: "(11) 99999-8888",
        cep: "01001-000", logradouro: "Rua Sintética", numero: "1", bairro: "Centro", cidade: "São Paulo", uf: "SP", nomeFantasia: "Escolinha", representanteNome: representante };
      assert.equal(form.cadastroCompleto(cadastro), true);
      const corpo = form.corpoDaConclusao({ token: pub.token, versaoId: v.versaoId, conteudoHash: v.conteudoHash, chave: `intencao-${randomUUID()}`, documento: cnpj, pj: true,
        identidade: { tipo: "NOVO_CLIENTE" }, cadastro, aniversarianteId: "", aniversarianteNome: "Lia", idade: "6", tema: "", observacoes: "", buffet: { modo: "DEPOIS" } });
      await concluir(f, corpo);
      const [fe] = await fechamentoDa(pub.propostaId);
      const cliente = (await a.query<{ c: Record<string, unknown> }>(`SELECT to_jsonb(c) AS c FROM clientes c WHERE id = $1::uuid`, [fe.cliente_id])).rows[0].c;
      assert.equal(cliente.nome_completo, "Escola Sintética Ltda");
      assert.equal(cliente.representante_nome ?? null, representante || null);
      const contratante = (await gerar(f, String(fe.id))).versao.snapshot.contratante;
      const texto = JSON.stringify(contratante);
      assert.deepEqual([contratante.tipoPessoa, contratante.nomeCompleto, contratante.razaoSocial], ["PJ", "Escola Sintética Ltda", "Escola Sintética Ltda"], texto);
      if (representante) {
        assert.equal((contratante.representante as { nome: string }).nome, "Ana Representante", texto);
      } else {
        assert.ok(!texto.includes("Ana Representante"), texto);
      }
    }
  });
});

test("P1-3: cliente existente com endereço parcial atualiza o cadastro (autorizado) pelo corpo do formulário real e o contrato sai com o endereço novo", { skip: !opt(), timeout: 300_000 }, async () => {
  const form = await import("../../../components/proposta/proposta-cliente-dados.ts");
  await emTx(async () => {
    const f = await montar();
    const cpf = cpfValido();
    const email = `${randomUUID()}@example.invalid`;
    const cliente = await id(a, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp) VALUES ('Maria Sintética', $1, $2::uuid, $3, '1133334444', '11999998888') RETURNING id`,
      [cpf, f.c.empresa, email]);
    const pub = await emitida(f);
    const v = await abrir(f, pub.token);
    const base = form.cadastroDoContexto({ nomeCompleto: "Maria Sintética", email, telefone: "1133334444", whatsapp: "11999998888" });
    assert.equal(form.cadastroCompleto(base), false, "cadastro comprovado sem endereço");
    const cadastro = { ...base, cep: "01310-100", logradouro: "Avenida Nova", numero: "1000", bairro: "Bela Vista", cidade: "São Paulo", uf: "SP" };
    const corpo = form.corpoDaConclusao({ token: pub.token, versaoId: v.versaoId, conteudoHash: v.conteudoHash, chave: `intencao-${randomUUID()}`, documento: cpf, pj: false,
      identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: await prova(f, cpf), base, atualizar: true }, cadastro,
      aniversarianteId: "", aniversarianteNome: "Lia", idade: "6", tema: "", observacoes: "", buffet: { modo: "DEPOIS" } });
    assert.equal((corpo.identidade as { atualizarCadastro: boolean }).atualizarCadastro, true);
    await concluir(f, corpo);
    const [fe] = await fechamentoDa(pub.propostaId);
    assert.equal(fe.cliente_id, cliente);
    const linha = (await a.query(`SELECT cep, logradouro, numero, bairro, cidade, uf, telefone FROM clientes WHERE id = $1::uuid`, [cliente])).rows[0];
    assert.deepEqual(linha, { cep: "01310100", logradouro: "Avenida Nova", numero: "1000", bairro: "Bela Vista", cidade: "São Paulo", uf: "SP", telefone: "1133334444" });
    const contratante = (await gerar(f, String(fe.id))).versao.snapshot.contratante;
    assert.ok(JSON.stringify(contratante).includes("Avenida Nova"), JSON.stringify(contratante));
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Lacunas da matriz E

test("matriz E: cadeia completa — conclusão → contrato → assinatura Kidmais (sem Festa) → assinatura da cliente (Festa) → parcelas somam o total publicado", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    await modeloAtivo(f, 1);
    const cpf = cpfValido();
    const pub = await emitida(f);
    await concluir(f, conclusao(pub.token, await abrir(f, pub.token), { cliente: dadosCliente(cpf) }));
    const [fe] = await fechamentoDa(pub.propostaId);
    const gerado = await gerar(f, String(fe.id));
    const adm = carregar<typeof import("../../contratos/services/administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
    await congelarEAssinarKidmais(a, adm.operarContrato as never, gerado.versao.id, f.c.empresa, f.c.token, f.nativo.tokenRepresentante);
    const festas = async () => n(`SELECT count(*)::int AS n FROM festas WHERE contrato_id = $1::uuid AND invalidada_em IS NULL`, [gerado.contrato.id]);
    assert.equal(await festas(), 0, "só a assinatura Kidmais não cria a Festa");
    await assinarComoCliente(gerado.contrato.id, cpf);
    assert.equal(await festas(), 1, "as duas assinaturas criam a Festa");
    const publicado = await conteudoDa(pub.versaoId);
    const vigente = (await a.query<{ t: string }>(`SELECT v.snapshot->'comercial'->>'valorFinalContrato' AS t FROM contrato_fluxos cf JOIN contrato_versoes v ON v.id = cf.versao_vigente_id
      WHERE cf.contrato_id = $1::uuid`, [gerado.contrato.id])).rows[0].t;
    assert.equal(Math.round(Number(vigente) * 100), publicado.composicao.valorContratoCentavos);
    const pag = carregar<typeof import("../../pagamentos/services/pagamento.service.ts")>("lib/pagamentos/services/pagamento.service.ts");
    const contexto = { token: f.c.token, usuarioId: f.c.usuario, origem: "ADMIN_FINANCEIRO", requestId: randomUUID(), ip: null, userAgent: "pg-151-r1", executor: executor(a) };
    const plano = (valor: number) => ({ fechamentoId: String(fe.id), plano: { meioPagamento: "PIX", modalidade: "AVISTA", parcelas: [{ valor, vencimento: dia(1), confirmaReserva: true }] } });
    await a.query("SAVEPOINT plano_errado");
    await assert.rejects(pag.criarPagamentoDoFechamento(plano(Number(vigente) - 1) as never, contexto as never), "parcela que não soma o total");
    await a.query("ROLLBACK TO SAVEPOINT plano_errado");
    await pag.criarPagamentoDoFechamento(plano(Number(vigente)) as never, contexto as never);
    const soma = (await a.query<{ s: string; t: string }>(`SELECT sum(pp.valor_previsto)::text AS s, max(p.valor_total_contratado)::text AS t FROM pagamentos p
      JOIN pagamento_planos pl ON pl.pagamento_id = p.id AND pl.status = 'ATIVO' JOIN pagamento_parcelas pp ON pp.plano_id = pl.id
      JOIN contrato_versoes cv ON cv.id = p.contrato_versao_id WHERE cv.contrato_id = $1::uuid`, [gerado.contrato.id])).rows[0];
    assert.equal(Math.round(Number(soma.s) * 100), publicado.composicao.valorContratoCentavos);
    assert.equal(Math.round(Number(soma.t) * 100), publicado.composicao.valorContratoCentavos);
  });
});

test("matriz E: Pocket no sábado, 20/20 por convidado acima e abaixo da tabela (mínimo sintético da tabela = 40); o fluxo público segue anunciando, aceitando e cobrando como antes", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    let d = 180;
    while (new Date(`${dia(d)}T12:00:00Z`).getUTCDay() !== 6) d++;
    const sabado = dia(d);
    const sabado2 = dia(d + 7);
    const pocket = await id(a, `INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, 'POCKET', 'Pocket', 3, true, true) RETURNING id`, [f.c.empresa]);
    // Mínimos SINTÉTICOS explícitos: a tabela só tem a Pocket a partir de 40 convidados, R$ 150,00 por convidado.
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query(`INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 40, 'POR_CONVIDADO', 150, 'PADRAO')`, [f.tabela, pocket]);
    const escopo = await id(a, `INSERT INTO tabela_preco_escopos (tabela_preco_id, pacote_id, categoria_horario, cobertura_continua) VALUES ($1::uuid, $2::uuid, 'PADRAO', true) RETURNING id`, [f.tabela, pocket]);
    await a.query(`INSERT INTO tabela_preco_escopo_faixas (escopo_id, convidados_min, convidados_max) VALUES ($1::uuid, 40, NULL)`, [escopo]);
    await a.query("SET LOCAL session_replication_role = origin");
    for (let ds = 1; ds <= 7; ds++) {
      await a.query(`INSERT INTO regras_disponibilidade_pacote (pacote_id, dia_semana, configuracao_agenda_id, estado, vigencia_inicio) VALUES ($1::uuid, $2, $3::uuid, 'DISPONIVEL', '2020-01-01')
        ON CONFLICT (pacote_id, dia_semana, configuracao_agenda_id, vigencia_inicio) DO NOTHING`, [pocket, ds, f.nativo.turno]);
    }
    const pricing = carregar<typeof import("../../comercial/services/pricing.service.ts")>("lib/comercial/services/pricing.service.ts");
    const publico = async (convidados: number) => {
      await a.query("SAVEPOINT publico");
      try {
        const r = await pricing.calcularResumoComercial({ data: sabado, configuracaoAgendaId: f.nativo.turno, pacoteId: pocket, convidados, empresaEsperada: f.c.empresa } as never, executor(a));
        await a.query("RELEASE SAVEPOINT publico");
        return { ok: JSON.parse(JSON.stringify(r)) as Record<string, unknown> };
      } catch (e) { await a.query("ROLLBACK TO SAVEPOINT publico"); return { erro: (e as Erro).code ?? (e as Erro).message }; }
    };
    const linhas = () => n(`SELECT count(*)::int AS n FROM precos_pacote WHERE pacote_id = $1::uuid`, [pocket]);
    const antes = { com20: await publico(20), com40: await publico(40), linhas: await linhas() };
    assert.ok("erro" in antes.com20 && antes.com20.erro, `o fluxo público não aceita 20: ${JSON.stringify(antes.com20)}`);
    assert.ok("ok" in antes.com40, JSON.stringify(antes.com40));
    assert.ok(JSON.stringify(antes.com40).includes("6000"), `40 × 150 = 6.000 na tabela: ${JSON.stringify(antes.com40)}`);

    for (const [valor, data, total, contrato] of [[22_000, sabado, 440_000, 396_000], [9_000, sabado2, 180_000, 162_000]] as const) {
      const pub = await emitida(f, { pacote: "POCKET", data, convidados: 20, minimoFaturavel: 20, adicionais: [], cobranca: { modo: "POR_CONVIDADO", valorPorConvidadoCentavos: valor } });
      const c = await conteudoDa(pub.versaoId);
      assert.deepEqual([c.composicao.totalCentavos, c.composicao.valorContratoCentavos], [total, contrato]);
      await concluir(f, conclusao(pub.token, await abrir(f, pub.token)));
      const [fe] = await fechamentoDa(pub.propostaId);
      assert.deepEqual([fe.base_preco, fe.pacote_id, Number(fe.convidados), Number(fe.convidados_faturados)], ["NEGOCIADA", pocket, 20, 20]);
      assert.equal(Math.round(Number(fe.valor_tabela) * 100), total);
      assert.equal((fe.condicao_pagamento as { descontoPercentual: number }).descontoPercentual, 10);
      const { comercial } = (await gerar(f, String(fe.id))).versao.snapshot;
      assert.equal(Math.round(Number(comercial.valorFinalContrato) * 100), contrato, "desconto sobre o total negociado");
    }
    assert.deepEqual({ com20: await publico(20), com40: await publico(40), linhas: await linhas() }, antes, "fluxo público e tabela iguais aos de antes");
  });
});

test("matriz E: contato de Marketing existente é vinculado com origem CRM_INTERNO; pré-reserva com garantia vigente ocupa o horário (HORARIO_INDISPONIVEL)", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const cpf = cpfValido();
    const cliente = await clientePf(f, cpf);
    const contato = await id(a, `INSERT INTO marketing_contatos (empresa_id, cliente_id, canal_atendimento, nome, telefone, chave_idempotencia, vinculo_cliente)
      VALUES ($1::uuid, $2::uuid, 'FORMULARIO_SITE', 'Contato sintético', '5511999998888', $3, 'NOVO') RETURNING id::text AS id`, [f.c.empresa, cliente, `chave-151-${cod()}`]);
    const pub = await emitida(f);
    const segunda = await emitida(f);
    await concluir(f, conclusao(pub.token, await abrir(f, pub.token), { cliente: dadosCliente(cpf), identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: await prova(f, cpf), atualizarCadastro: false } }));
    const [fe] = await fechamentoDa(pub.propostaId);
    // CRM_INTERNO: o fechamento negociado não é o pedido da própria cliente pelo site.
    const mk = (await a.query(`SELECT status, fechamento_id::text AS fechamento FROM marketing_contatos WHERE id = $1::uuid`, [contato])).rows[0];
    assert.deepEqual(mk, { status: "CONVERTIDO", fechamento: fe.id });
    const evento = (await a.query<{ e: Record<string, unknown> }>(`SELECT to_jsonb(e) AS e FROM eventos_historico_cliente e WHERE cliente_id = $1::uuid AND tipo_evento = 'CONTATO_MARKETING_NEGOCIACAO'`, [cliente])).rows;
    assert.equal(evento.length, 1);
    assert.equal(evento[0].e.origem, "CRM_INTERNO", JSON.stringify(evento[0].e));

    // Pré-reserva com garantia vigente no primeiro fechamento: o mesmo horário fica indisponível para a segunda proposta.
    await travarConfiguracaoAgenda(executor(a), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
    await a.query(`INSERT INTO pre_reserva_aceites (empresa_id, fechamento_id, cliente_id, inicio_evento, fim_evento, preco_aceito_centavos, sinal_centavos, recebedor, chave_pix, termos_versao, termos_aceitos)
      VALUES ($1::uuid, $2::uuid, $3::uuid, ($4::date + time '10:00') AT TIME ZONE 'America/Sao_Paulo', ($4::date + time '22:00') AT TIME ZONE 'America/Sao_Paulo', 25000, 10000, 'Teste', 'pix@example.test', '1', 'Teste')`,
      [f.c.empresa, fe.id, cliente, DATA]);
    await a.query(`INSERT INTO pre_reserva_recebimentos (empresa_id, fechamento_id, end_to_end_id, valor_centavos, confirmado_por, sinal_garantido_centavos, confirmado_em, garantia_ate)
      VALUES ($1::uuid, $2::uuid, 'E12345678202612051234Ab123456789', 10000, $3::uuid, 10000, now(), now() + interval '48 hours')`, [f.c.empresa, fe.id, f.c.usuario]);
    await recusa(async () => concluir(f, conclusao(segunda.token, await abrir(f, segunda.token))), "HORARIO_INDISPONIVEL");
    assert.equal((await fechamentoDa(segunda.propostaId)).length, 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// P1-4 e P2-8 em duas conexões

test("P1-4: empresa suspensa ou desativada enquanto a conclusão espera a trava da empresa = recusa do link, sem fechamento", { skip: !opt(), timeout: 600_000 }, async () => {
  await comChaveLigada(() => comBancoExclusivo(async (x, y) => {
    await x.query("BEGIN");
    const f = await montar(x);
    const g = await montar(x);
    const pf = await emitida(f, {}, x);
    const pg = await emitida(g, {}, x);
    await x.query("COMMIT");
    const corpoF = conclusao(pf.token, await abrir(f, pf.token, x));
    const corpoG = conclusao(pg.token, await abrir(g, pg.token, x));
    const pidY = await pidDe(y);
    for (const [e, corpo, mudanca, propostaId] of [
      // O código da empresa é imutável (063); as transições reais que fecham o link são suspensão e desativação.
      [f, corpoF, `UPDATE empresas SET status = 'SUSPENSA' WHERE id = $1::uuid`, pf.propostaId],
      [g, corpoG, `UPDATE empresas SET status = 'DESATIVADA' WHERE id = $1::uuid`, pg.propostaId],
    ] as const) {
      await x.query("BEGIN");
      await x.query(`SELECT 1 FROM empresas WHERE id = $1::uuid FOR UPDATE`, [e.c.empresa]);
      await y.query("BEGIN");
      const r = rotas(y);
      const resposta = resultado(r.concluir.POST(pedido(urlProposta("concluir", e.codigo), corpo)).then(respostaJson));
      const tipos = await esperarTrava(pidY);
      assert.ok(!tipos.includes("advisory"), `esperou outra trava: ${tipos}`);
      await x.query(mudanca, [e.c.empresa]);
      await x.query("COMMIT");
      const fim = await resposta;
      await y.query("ROLLBACK");
      assert.equal(fim.erro, null, `${fim.erro?.code} ${fim.erro?.message}`);
      assert.deepEqual({ s: fim.v!.status, c: fim.v!.corpo.codigo }, { s: 404, c: "PROPOSTA_INDISPONIVEL" }, JSON.stringify(fim.v));
      assert.equal(await n(`SELECT count(*)::int AS n FROM fechamentos WHERE proposta_id = $1::uuid`, [propostaId], x), 0);
    }
  }));
});

test("P2-8 (R3-3, POR_SALAO): proposta com salão concluindo × fluxo comum com salão preferido, mesma cliente e data: o comum espera a CLIENTE antes da data e conclui depois, sem 40P01", { skip: !opt(), timeout: 600_000 }, async () => {
  const sharp = (await import("sharp")).default;
  const { normalizarWebp } = await import("../../imagens/normalizar-webp.ts");
  const ap = await import("../../agenda/salao-apresentacao.ts");
  const antes = process.env.SALOES_PUBLICOS;
  process.env.SALOES_PUBLICOS = "true";
  try {
    await comBancoExclusivo(async (x, y) => {
      const emCommit = async <R>(fn: () => Promise<R>) => { await x.query("BEGIN"); try { const r = await fn(); await x.query("COMMIT"); return r; } catch (e) { await x.query("ROLLBACK"); throw e; } };
      const imagem = async () => normalizarWebp(await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: randomBytes(1)[0]!, g: randomBytes(1)[0]!, b: randomBytes(1)[0]! } } }).png().toBuffer());
      const f = await emCommit(() => montar(x));
      await emCommit(async () => {
        await travarConfiguracaoAgenda(executor(x), f.c.empresa, { modo: "COMPARTILHADA", linha: "JA_TRAVADA" });
        await x.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
                       VALUES ($1::uuid, 'FIXO', 'POR_SALAO', NULL, 0, $2::uuid)`, [f.c.empresa, f.c.usuario]);
      });
      const ctxSalao = () => ({ empresaId: f.c.empresa, usuarioId: f.c.usuario, requestId: randomUUID() });
      const pronto = async (nome: string, capacidade: number, ordem: number) => {
        const s = await emCommit(() => idSalaoFixture(x, ARQUIVO, `INSERT INTO agenda_saloes (empresa_id, nome, capacidade_convidados, ordem) VALUES ($1::uuid, $2, $3, $4) RETURNING id`, [f.c.empresa, nome, capacidade, ordem]));
        const v0 = (await x.query<{ v: number }>(`SELECT conteudo_versao AS v FROM agenda_saloes WHERE id = $1`, [s])).rows[0]!.v;
        const campos = { convidadosMinimo: null, convidadosSentados: null, areaM2: 100, idadeMin: 3, idadeMax: 10, frase: `Salão ${nome}`, outraFestaSimultanea: true, exclusivos: ["ENTRADA"], fotosReferencia: "2026-09" };
        let r = await emCommit(() => ap.salvarApresentacao(executor(x), ctxSalao(), s, v0, campos as never, []));
        for (let i = 0; i < 6; i++) { const img = await imagem(); r = await emCommit(() => ap.adicionarFoto(executor(x), ctxSalao(), s, r.conteudoVersao, img, `Ambiente ${i + 1}`)); }
        await emCommit(() => ap.confirmarDeclaracao(executor(x), ctxSalao(), s, r.conteudoVersao));
        return s;
      };
      const pequeno = await pronto("Pequeno", 50, 1);
      const grande = await pronto("Grande", 120, 2);
      const cpf = cpfValido();
      const p = await emCommit(async () => { await clientePf(f, cpf, x); return emitida(f, { salaoId: pequeno }, x); });
      const pidY = await pidDe(y);
      const corpo = conclusao(p.token, await abrir(f, p.token, x), { cliente: dadosCliente(cpf), identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: await prova(f, cpf, x), atualizarCadastro: false } });
      const provaComum = await prova(f, cpf, y);
      const comum = carregar<typeof import("../services/fechamento-publico.service.ts")>("lib/fechamentos/services/fechamento-publico.service.ts");

      await x.query("BEGIN");
      await concluir(f, corpo, x);
      await y.query("BEGIN");
      const segunda = resultado(comum.criarFechamentoPublicoComIdentidade({
        dataEvento: DATA, horarioInicio: "10:00", horarioFim: "22:00", configuracaoAgendaId: f.nativo.turno, pacoteId: f.c.pacote,
        convidados: 30, adicionais: [], formaPagamentoPretendida: "PIX_AVISTA", buffetStatus: "PENDENTE", empresaEsperada: f.c.empresa,
        identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: provaComum, atualizarCadastro: false }, cliente: dadosCliente(cpf),
        aniversariante: { nome: "Caio", temaPadrao: null }, cpfSemRevelarCadastro: true, salaoPreferido: grande,
      } as never, executor(y)));
      const tipos = await esperarTrava(pidY);
      // Sem a trava da cliente no fluxo comum, ele passaria da cliente e pararia na trava da DATA (advisory) do salão preferido.
      assert.ok(!tipos.includes("advisory"), `o fluxo comum esperou a data antes da cliente: ${tipos}`);
      await x.query("COMMIT");
      const r = await segunda;
      assert.notEqual(r.erro?.code, "40P01");
      assert.equal(r.erro, null, `${r.erro?.code} ${r.erro?.message}`);
      await y.query("COMMIT");
      const gravados = (await x.query<{ salao: string | null; proposta: string | null }>(`SELECT salao_preferido_id::text AS salao, proposta_id::text AS proposta FROM fechamentos
        WHERE empresa_id = $1::uuid AND data_evento = $2::date ORDER BY proposta_id NULLS LAST`, [f.c.empresa, DATA])).rows;
      assert.deepEqual(gravados, [{ salao: pequeno, proposta: p.propostaId }, { salao: grande, proposta: null }]);
    });
  } finally { if (antes === undefined) delete process.env.SALOES_PUBLICOS; else process.env.SALOES_PUBLICOS = antes; }
});

// ---------------------------------------------------------------------------------------------------------------------
// r2 do Astra (0 P0, 1 P1, 5 P2)

/** Prova vencida no banco (sintético): confirmada há 1 h e vencida há 1 min, sem consumo. */
async function vencerProvas(clienteId: string) {
  await a.query(`UPDATE validacoes_identidade_cliente SET confirmado_em = now() - interval '1 hour', prova_expira_em = now() - interval '1 minute'
     WHERE cliente_id = $1::uuid AND consumido_em IS NULL AND prova_expira_em IS NOT NULL`, [clienteId]);
}
const provasLivres = (clienteId: string) => n(`SELECT count(*)::int AS n FROM validacoes_identidade_cliente
   WHERE cliente_id = $1::uuid AND consumido_em IS NULL AND prova_expira_em IS NOT NULL AND prova_expira_em > now()`, [clienteId]);
const situacaoDa = async (propostaId: string) => (await a.query<{ situacao: string }>(`SELECT situacao FROM propostas_fechamento WHERE id = $1::uuid`, [propostaId])).rows[0].situacao;

test("r2 P1: gerar novo link com a página antiga aberta — o selo da abertura anterior é recusado (cotação desligada); só o selo do link novo identifica", { skip: !opt(), timeout: 300_000 }, async () => {
  await comChaveLigada(() => emTx(async () => {
    const s = admin();
    const f = await montar();
    const cpf = cpfValido();
    await clientePf(f, cpf);
    const pub = await emitida(f);
    const seloAntigo = (await abrir(f, pub.token) as unknown as { contextoIdentificacao: string }).contextoIdentificacao;
    const r = rotas(a);
    const consultar = async (contexto?: string) => respostaJson(await r.consultarCpf.POST(pedido(urlIdentidade("consultar-cpf", f.codigo), { cpf },
      contexto === undefined ? {} : { "x-proposta-contexto": contexto })));
    const hoje = await consultar();
    assert.notEqual(hoje.status, 200, "cotação pública desligada: sem selo, recusa de hoje");
    assert.equal((await consultar(seloAntigo)).status, 200, "antes da rotação o selo vale");

    const novo = await s.gerarNovoLink(executor(a), T(f.gestao), pub.propostaId, { estadoEsperado: pub.estado }, ctx());
    assert.deepEqual(await consultar(seloAntigo), hoje, "selo do link antigo = a mesma recusa de hoje");
    const cp = carregar<typeof import("./contexto-identificacao.ts")>("lib/fechamentos/propostas/contexto-identificacao.ts");
    assert.equal(await cp.contextoPropostaValido(executor(a), f.c.empresa, seloAntigo), false);
    // Início do desafio também recusa o selo antigo (nenhum desafio criado).
    process.env.IDENTIDADE_OTP_PROVIDER = "console";
    try {
      const desafios = () => n(`SELECT count(*)::int AS n FROM validacoes_identidade_cliente`, []);
      const antes = await desafios();
      const iniciar = async (contexto: string) => respostaJson(await r.iniciarDesafio.POST(pedido(urlIdentidade("iniciar-desafio", f.codigo), { cpf, canal: "WHATSAPP" },
        { "x-proposta-contexto": contexto })));
      assert.notEqual((await iniciar(seloAntigo)).status, 201);
      assert.equal(await desafios(), antes, "selo antigo não inicia desafio");
      const seloNovo = (await abrir(f, novo.token!) as unknown as { contextoIdentificacao: string }).contextoIdentificacao;
      assert.equal((await consultar(seloNovo)).status, 200, "selo do link novo identifica");
      assert.equal((await iniciar(seloNovo)).status, 201);
      assert.equal(await desafios(), antes + 1);
    } finally { delete process.env.IDENTIDADE_OTP_PROVIDER; }
  }));
});

test("r2 P2: cadastro EFETIVO incompleto (endereço parcial, sem autorização) = CADASTRO_INCOMPLETO, proposta aberta e prova disponível; autorizado depois conclui com a MESMA prova", { skip: !opt(), timeout: 300_000 }, async () => {
  const form = await import("../../../components/proposta/proposta-cliente-dados.ts");
  await emTx(async () => {
    const f = await montar();
    const cpf = cpfValido();
    const email = `${randomUUID()}@example.invalid`;
    const cliente = await id(a, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro) VALUES ('Maria Sintética', $1, $2::uuid, $3, '1133334444', '11999998888', '01001000', 'Rua Velha') RETURNING id`,
      [cpf, f.c.empresa, email]);
    const pub = await emitida(f);
    const v = await abrir(f, pub.token);
    const base = form.cadastroDoContexto({ nomeCompleto: "Maria Sintética", email, telefone: "1133334444", whatsapp: "11999998888", cep: "01001000", logradouro: "Rua Velha" });
    const cadastro = { ...base, logradouro: "Avenida Nova", numero: "1000", bairro: "Bela Vista", cidade: "São Paulo", uf: "SP" };
    const provaToken = await prova(f, cpf);
    const corpo = (atualizar: boolean | null) => form.corpoDaConclusao({ token: pub.token, versaoId: v.versaoId, conteudoHash: v.conteudoHash, chave: `intencao-${randomUUID()}`,
      documento: cpf, pj: false, identidade: { tipo: "CLIENTE_EXISTENTE", provaToken, base, atualizar }, cadastro,
      aniversarianteId: "", aniversarianteNome: "Lia", idade: "6", tema: "", observacoes: "", buffet: { modo: "DEPOIS" } });
    // Corpo completo, sem autorização (a página não deixaria; a rota precisa recusar sozinha).
    assert.equal((corpo(false).identidade as { atualizarCadastro: boolean }).atualizarCadastro, false);
    const e = await recusa(() => concluir(f, corpo(false)), "CADASTRO_INCOMPLETO");
    assert.equal(e.httpStatus ?? e.status, 409);
    assert.match(String(e.message), /Autorize a atualização/);
    assert.equal(await situacaoDa(pub.propostaId), "EMITIDA", "proposta continua aberta");
    assert.equal((await fechamentoDa(pub.propostaId)).length, 0);
    assert.equal(await provasLivres(cliente), 1, "prova NÃO consumida");
    // Pela rota real: o mesmo 409 com código e mensagem.
    await comChaveLigada(async () => {
      const r = rotas(a);
      const resp = await respostaJson(await r.concluir.POST(pedido(urlProposta("concluir", f.codigo), corpo(false))));
      assert.deepEqual({ s: resp.status, c: resp.corpo.codigo }, { s: 409, c: "CADASTRO_INCOMPLETO" }, JSON.stringify(resp));
    });
    assert.equal(await provasLivres(cliente), 1, "prova NÃO consumida (rota)");
    // Autorizada: conclui com a MESMA prova e o contrato sai.
    await concluir(f, corpo(true));
    const [fe] = await fechamentoDa(pub.propostaId);
    assert.equal(fe.cliente_id, cliente);
    assert.equal(await provasLivres(cliente), 0, "prova consumida na conclusão");
    assert.ok(JSON.stringify((await gerar(f, String(fe.id))).versao.snapshot.contratante).includes("Avenida Nova"));
  });
});

test("r3 P2: cadastro EFETIVO sem telefone nem WhatsApp (PF e PJ) — a guarda usa a MESMA regra do contrato: recusa sem autorização (proposta aberta, prova livre); autorizado conclui e o contrato É gerado", { skip: !opt(), timeout: 300_000 }, async () => {
  const form = await import("../../../components/proposta/proposta-cliente-dados.ts");
  const com112 = (await a.query("SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.clientes'::regclass AND attname = 'tipo_pessoa' AND NOT attisdropped) AS ok")).rows[0].ok;
  const casos: Array<{ pj: boolean; documento: string; inserir: (f: Empresa, email: string) => Promise<string>; nome: string }> = [
    { pj: false, documento: cpfValido(), nome: "Maria Sem Contato",
      inserir: (f, email) => id(a, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
        VALUES ('Maria Sem Contato', $1, $2::uuid, $3, '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`, [casos[0].documento, f.c.empresa, email]) },
  ];
  if (com112) {
    casos.push({ pj: true, documento: "11222333000181", nome: "Escola Sem Contato Ltda",
      inserir: (f, email) => id(a, `INSERT INTO clientes (nome_completo, tipo_pessoa, cpf, cnpj, razao_social, representante_nome, representante_cpf, empresa_id, email, whatsapp,
          cep, logradouro, numero, bairro, cidade, uf)
        VALUES ('Escola Sem Contato Ltda', 'PJ', NULL, $1, 'Escola Sem Contato Ltda', 'Rep Sintético', '52998224725', $2::uuid, $3, '11999998888',
          '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`, ["11222333000181", f.c.empresa, email]) });
  }
  for (const caso of casos) {
    await emTx(async () => {
      const f = await montar();
      if (caso.pj) await modeloAtivo(f, 1);
      const email = `${randomUUID()}@example.invalid`;
      const cliente = await caso.inserir(f, email);
      const pub = await emitida(f);
      const v = await abrir(f, pub.token);
      const base = form.cadastroDoContexto({ nomeCompleto: caso.nome, email, cep: "01001000", logradouro: "Rua Sintética", numero: "1", bairro: "Centro", cidade: "São Paulo", uf: "SP" });
      assert.equal(form.cadastroCompleto(base), false, "na página, sem contato = cadastro incompleto");
      const cadastro = { ...base, telefone: "11999997777", whatsapp: "11999997777" };
      // O código sai pelo WhatsApp de então; depois o buffet apaga o contato (o registro EFETIVO fica sem telefone nem WhatsApp).
      const provaToken = await prova(f, caso.documento);
      await a.query(`UPDATE clientes SET telefone = NULL, whatsapp = NULL WHERE id = $1::uuid`, [cliente]);
      const corpo = (atualizar: boolean | null) => form.corpoDaConclusao({ token: pub.token, versaoId: v.versaoId, conteudoHash: v.conteudoHash, chave: `intencao-${randomUUID()}`,
        documento: caso.documento, pj: caso.pj, identidade: { tipo: "CLIENTE_EXISTENTE", provaToken, base, atualizar }, cadastro,
        aniversarianteId: "", aniversarianteNome: "Lia", idade: "6", tema: "", observacoes: "", buffet: { modo: "DEPOIS" } });
      // Telefone válido no corpo e atualizarCadastro=false: o registro relido sob a trava continua sem contato = recusa.
      const sem = corpo(false);
      assert.equal(sem.cliente.whatsapp, "11999997777");
      const e = await recusa(() => concluir(f, sem), "CADASTRO_INCOMPLETO");
      assert.equal(e.httpStatus ?? e.status, 409);
      assert.deepEqual((e.details as { campos?: string[] } | null)?.campos, ["contato"], caso.nome);
      assert.equal(await situacaoDa(pub.propostaId), "EMITIDA", "proposta continua aberta");
      assert.equal((await fechamentoDa(pub.propostaId)).length, 0);
      assert.equal(await provasLivres(cliente), 1, "prova NÃO consumida");
      // Autorizada: conclui com a MESMA prova, o cadastro ganha contato e o contrato é gerado.
      await concluir(f, corpo(true));
      const [fe] = await fechamentoDa(pub.propostaId);
      assert.equal(fe.cliente_id, cliente);
      assert.equal(await provasLivres(cliente), 0);
      const linha = (await a.query(`SELECT whatsapp FROM clientes WHERE id = $1::uuid`, [cliente])).rows[0];
      assert.equal(linha.whatsapp, "11999997777");
      const gerado = await gerar(f, String(fe.id));
      assert.ok(gerado.contrato.id, `contrato gerado (${caso.nome})`);
    });
  }
});

test("r2 P2: PJ EXISTENTE com representante — o corpo da página não leva representante novo e o contrato mantém o cadastrado", { skip: !opt(), timeout: 300_000 }, async (t) => {
  const com112 = (await a.query("SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.clientes'::regclass AND attname = 'tipo_pessoa' AND NOT attisdropped) AS ok")).rows[0].ok;
  if (!com112) return t.skip("modelo sem a 112");
  const form = await import("../../../components/proposta/proposta-cliente-dados.ts");
  await emTx(async () => {
    const f = await montar();
    await modeloAtivo(f, 1);
    const cnpj = "11222333000181";
    const email = `${randomUUID()}@example.invalid`;
    const cliente = await id(a, `INSERT INTO clientes (nome_completo, tipo_pessoa, cpf, cnpj, razao_social, nome_fantasia, representante_nome, representante_cpf, empresa_id, email, telefone, whatsapp,
        cep, logradouro, numero, bairro, cidade, uf)
      VALUES ('Escola Sintética Ltda', 'PJ', NULL, $1, 'Escola Sintética Ltda', 'Escolinha', 'Rep Antigo', '52998224725', $2::uuid, $3, '1133334444', '11999998888',
        '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`, [cnpj, f.c.empresa, email]);
    const pub = await emitida(f);
    const v = await abrir(f, pub.token);
    const base = form.cadastroDoContexto({ nomeCompleto: "Escola Sintética Ltda", email, telefone: "1133334444", whatsapp: "11999998888", cep: "01001000",
      logradouro: "Rua Sintética", numero: "1", bairro: "Centro", cidade: "São Paulo", uf: "SP" });
    // Mesmo que o estado da tela trouxesse outro representante, o corpo de PJ existente não o envia.
    const corpo = form.corpoDaConclusao({ token: pub.token, versaoId: v.versaoId, conteudoHash: v.conteudoHash, chave: `intencao-${randomUUID()}`, documento: cnpj, pj: true,
      identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: await prova(f, cnpj), base, atualizar: null },
      cadastro: { ...base, nomeFantasia: "Outra", representanteNome: "Rep Novo", representanteCpf: "11144477735" },
      aniversarianteId: "", aniversarianteNome: "Lia", idade: "6", tema: "", observacoes: "", buffet: { modo: "DEPOIS" } });
    assert.equal("representanteNome" in corpo.cliente, false);
    await concluir(f, corpo);
    const [fe] = await fechamentoDa(pub.propostaId);
    assert.equal(fe.cliente_id, cliente);
    const linha = (await a.query(`SELECT nome_fantasia, representante_nome, representante_cpf FROM clientes WHERE id = $1::uuid`, [cliente])).rows[0];
    assert.deepEqual(linha, { nome_fantasia: "Escolinha", representante_nome: "Rep Antigo", representante_cpf: "52998224725" });
    const contratante = (await gerar(f, String(fe.id))).versao.snapshot.contratante;
    const texto = JSON.stringify(contratante);
    assert.equal((contratante.representante as { nome: string }).nome, "Rep Antigo", texto);
    assert.ok(!texto.includes("Rep Novo"), texto);
  });
});

test("r3 P2: sem pepper e com a cotação desligada, a cliente NOVA conclui sem consulta prévia de documento; a rota /api/propostas/documento não existe; documento já cadastrado (CPF ou CNPJ, com ou sem selo) = recusa genérica idêntica, nada gravado", { skip: !opt(), timeout: 300_000 }, async () => {
  const com112 = (await a.query("SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.clientes'::regclass AND attname = 'tipo_pessoa' AND NOT attisdropped) AS ok")).rows[0].ok;
  assert.equal(existsSync(new URL("../../../app/api/propostas/documento/route.ts", import.meta.url)), false, "rota de consulta de documento removida");
  assert.equal(existsSync(new URL("../../../app/api/propostas/documento", import.meta.url)), false, "sem pasta da rota");
  await comChaveLigada(() => emTx(async () => {
    const f = await montar();
    await modeloAtivo(f, 1);
    const pepper = process.env.IDENTIDADE_OTP_PEPPER;
    const cadastrado = cpfValido();
    const cnpjCadastrado = "11222333000181";
    await clientePf(f, cadastrado);
    if (com112) {
      await a.query(`INSERT INTO clientes (nome_completo, tipo_pessoa, cpf, cnpj, razao_social, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
        VALUES ('Escola Sintética Ltda', 'PJ', NULL, $1, 'Escola Sintética Ltda', $2::uuid, $3, '1133334444', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP')`,
        [cnpjCadastrado, f.c.empresa, `${randomUUID()}@example.invalid`]);
    }
    const clientes = () => n(`SELECT count(*)::int AS n FROM clientes WHERE empresa_id = $1::uuid`, [f.c.empresa]);
    /** Conclusão como NOVA pela rota real; devolve status e corpo inteiros. */
    const comoNova = async (cliente: Record<string, unknown>, data: string) => {
      const p = await emitida(f, { data });
      const aberta = await respostaJson(await rotas(a).abrir.POST(pedido(urlProposta("abrir", f.codigo), { token: p.token })));
      assert.equal(aberta.status, 200, JSON.stringify(aberta));
      const antes = await clientes();
      const r = await respostaJson(await rotas(a).concluir.POST(pedido(urlProposta("concluir", f.codigo), conclusao(p.token, aberta.corpo as unknown as Vista, { cliente }))));
      return { r, p, antes, selo: aberta.corpo.contextoIdentificacao };
    };
    const generica = { status: 409, corpo: { ok: false, codigo: "CADASTRO_NAO_CONCLUIDO", mensagem: "Não foi possível concluir com estes dados. Fale com o buffet para continuar." } };
    const conferirRecusa = async (x: Awaited<ReturnType<typeof comoNova>>, rotulo: string) => {
      assert.equal(x.r.status, generica.status, `${rotulo}: ${JSON.stringify(x.r)}`);
      assert.equal(x.r.corpo.codigo, generica.corpo.codigo, rotulo);
      assert.equal(x.r.corpo.mensagem ?? x.r.corpo.message ?? x.r.corpo.erro, generica.corpo.mensagem, `${rotulo}: ${JSON.stringify(x.r.corpo)}`);
      assert.equal(await clientes(), x.antes, `${rotulo}: nada gravado`);
      assert.equal(await situacaoDa(x.p.propostaId), "EMITIDA", `${rotulo}: proposta aberta`);
      assert.equal((await fechamentoDa(x.p.propostaId)).length, 0, rotulo);
    };
    const pj = (cnpj: string) => dadosCliente("", { nomeCompleto: "Escola Sintética Ltda", cnpj, representanteNome: "Ana Representante", representanteCpf: cpfValido() });
    const recusas: Array<Awaited<ReturnType<typeof comoNova>>> = [];
    delete process.env.IDENTIDADE_OTP_PEPPER;
    try {
      // Sem selo: a cliente nova conclui direto (sem consulta prévia de existência).
      const nova = await comoNova(dadosCliente(cpfValido()), dia(185));
      assert.equal(nova.selo, null, "sem pepper não há selo");
      assert.equal(nova.r.status, 201, JSON.stringify(nova.r));
      assert.equal(await clientes(), nova.antes + 1);
      // Comum (sem selo, cotação desligada): a consulta de identidade continua fechada.
      const comum = await respostaJson(await rotas(a).consultarCpf.POST(pedido(urlIdentidade("consultar-cpf", f.codigo), { cpf: cadastrado })));
      assert.notEqual(comum.status, 200, JSON.stringify(comum));
      recusas.push(await comoNova(dadosCliente(cadastrado), dia(186)));
      if (com112) recusas.push(await comoNova(pj(cnpjCadastrado), dia(187)));
    } finally { if (pepper === undefined) delete process.env.IDENTIDADE_OTP_PEPPER; else process.env.IDENTIDADE_OTP_PEPPER = pepper; }
    // Com selo (pepper presente, se o harness o define): a mesma recusa genérica.
    const comSelo = await comoNova(dadosCliente(cadastrado), dia(188));
    if (pepper !== undefined) assert.equal(typeof comSelo.selo, "string", "com pepper há selo");
    recusas.push(comSelo);
    if (com112) recusas.push(await comoNova(pj(cnpjCadastrado), dia(189)));
    for (const [i, x] of recusas.entries()) await conferirRecusa(x, `recusa ${i}`);
    assert.equal(new Set(recusas.map((x) => JSON.stringify(x.r))).size, 1, "uma só forma de recusa (status e corpo inteiros)");
    // Nem o serviço revela: o código interno de documento existente não vaza.
    const p = await emitida(f, { data: dia(190) });
    const e = await recusa(async () => concluir(f, conclusao(p.token, await abrir(f, p.token), { cliente: dadosCliente(cadastrado) })), "CADASTRO_NAO_CONCLUIDO");
    assert.ok(!JSON.stringify(e).includes("EXISTENTE"), JSON.stringify(e));
  }));
});

test("r2 P2: prova vencida no meio do preenchimento — a conclusão recusa com PROVA_INVALIDA_OU_EXPIRADA, nada gravado; prova nova conclui o MESMO corpo", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx(async () => {
    const f = await montar();
    const cpf = cpfValido();
    const cliente = await clientePf(f, cpf);
    const pub = await emitida(f);
    const v = await abrir(f, pub.token);
    const corpo = (provaToken: string) => conclusao(pub.token, v, { chaveIntencao: "intencao-fixa-r2", cliente: dadosCliente(cpf),
      identidade: { tipo: "CLIENTE_EXISTENTE", provaToken, atualizarCadastro: false } });
    const antiga = await prova(f, cpf);
    await vencerProvas(cliente);
    const e = await recusa(() => concluir(f, corpo(antiga)), "PROVA_INVALIDA_OU_EXPIRADA");
    assert.equal(e.httpStatus ?? e.status, 401);
    assert.equal(await situacaoDa(pub.propostaId), "EMITIDA");
    assert.equal((await fechamentoDa(pub.propostaId)).length, 0);
    await concluir(f, corpo(await prova(f, cpf)));
    assert.equal((await fechamentoDa(pub.propostaId)).length, 1);
  });
});

test("154 (modelo A, Felipe 07/12): promoção da 153 (só Pix/cartão) não muda mais o pagamento; a proposta congela o Pix normal, sem promoção", { skip: !opt(), timeout: 300_000 }, async (t) => {
  const com153 = (await a.query("SELECT to_regclass('public.empresa_promocoes_pagamento') IS NOT NULL AS ok")).rows[0].ok === true;
  if (!com153) return t.skip("modelo sem a 153");
  await emTx(async () => {
    const f = await montar();
    await a.query(`INSERT INTO empresa_promocoes_pagamento (empresa_id, nome, inicio, fim, pix_avista_percentual, pix_parcelado_percentual, cartao_percentual)
       VALUES ($1::uuid, 'Black Friday', (now() AT TIME ZONE 'America/Sao_Paulo')::date, (now() AT TIME ZONE 'America/Sao_Paulo')::date + 3, 15, 0, 5)`, [f.c.empresa]);
    const pub = await emitida(f);
    const conteudo = (await a.query<{ c: { pagamento: { descontoPercentual: number; promocao?: unknown } } }>(
      `SELECT conteudo AS c FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [pub.versaoId])).rows[0].c;
    assert.deepEqual([conteudo.pagamento.descontoPercentual, conteudo.pagamento.promocao ?? null], [10, null], "Pix normal, a substituição saiu");
    const v = await abrir(f, pub.token);
    const r = await concluir(f, conclusao(pub.token, v));
    assert.equal(r.repetida, false);
    const [fe] = await fechamentoDa(pub.propostaId);
    const c = fe.condicao_pagamento as { descontoPercentual: number; promocao?: unknown };
    assert.deepEqual([c.descontoPercentual, c.promocao ?? null], [10, null]);
  });
});
