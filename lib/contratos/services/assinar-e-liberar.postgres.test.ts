import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, cenario, congelarEAssinarKidmais, cpfValido, dia, executor, id, poolNaTransacao, representante, validarAgora,
  type Cenario,
} from "../../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";
import { hashToken } from "../../autenticacao/senha.ts";
import { MENSAGEM_CHAVE_JA_USADA } from "../assinatura-repeticao.ts";

/**
 * F3b (Felipe 05/12/2026, "Aprovo assim"): ação `assinar_e_liberar` no PostgreSQL DESCARTÁVEL, num banco EXCLUSIVO copiado
 * do modelo 145 e apagado no fim (mesmo padrão de contrato-retomada.postgres.test.ts), com COMMIT real.
 *  1. Falha no meio (depois de assinar, na liberação) não grava nada; a nova tentativa com a mesma chave assina e libera.
 *  2. Repetida depois da liberação: devolve a mesma assinatura, sem evento novo.
 *  3. Repetida depois de "Só assinar": só libera (assinatura reaproveitada, um evento de cada).
 *  4. Chave já usada em outra versão: 409 antes de qualquer gravação.
 *  5. Papel sem capacidade e representante sem CONTRATO_ASSINAR_EMPRESA: 403; senha confirmada há mais de 5 min: 403.
 *  6. Assinada por outra pessoa: 409 com a orientação de usar "Liberar para o cliente".
 *  7. Revisão operacional (nova versão depois da assinatura do cliente): falha simulada na conferência da preparação
 *     congelada não grava nada; a nova tentativa assina, congela e libera; repetida com a agenda mudada devolve o que
 *     existe; depois de "Só assinar" por outra pessoa, 409 antes da conferência; pela mesma pessoa, conferida antes de liberar.
 * Só roda pelo `check:v1:postgres` com KIDMAIS_POSTGRES_DESCARTAVEL (nunca staging/produção nem `kidmais_manager`).
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const MODELO_145 = "kidmais_v1_modelo_145";
let admin: Client;
let proximoDia = 160;
type Operar = Parameters<typeof congelarEAssinarKidmais>[1];
type Adm = typeof import("./administrativo.service.ts");
const MODELO = {
  titulo: "Contrato F3b", contratada: { nome: "Buffet F3b Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 3", representante: "Pessoa Teste" },
  preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste", clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} para {{contratante.nome}}." }],
};
const ctx = () => ({ requestId: randomUUID(), ip: null, userAgent: "f3b" });

async function falha(p: Promise<unknown>, http: number, trecho?: RegExp) {
  await assert.rejects(p, (e: unknown) => {
    const x = e as { httpStatus?: number; message?: string };
    assert.equal(x.httpStatus, http, String(x.message));
    if (trecho) assert.match(String(x.message), trecho);
    return true;
  });
}

test.before(async () => { if (opt()) admin = await conectarDescartavel(); });
test.after(async () => { if (admin) await encerrarDescartavel(admin); });

async function comBancoExclusivo(corpo: (a: Client) => Promise<void>) {
  assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [MODELO_145])).rowCount, 1, "modelo 145 ausente no cluster");
  const nome = `kidmais_019_${process.pid}${Date.now() % 100_000}`;
  await admin.query("SET statement_timeout = 0");
  try { await admin.query(`CREATE DATABASE ${nome} TEMPLATE ${MODELO_145}`); }
  catch (erro) { await admin.query("SET statement_timeout = '30s'"); throw erro; }
  const falhasDaLimpeza: unknown[] = [];
  const tentar = async (passo: () => Promise<unknown>) => { try { await passo(); } catch (erro) { falhasDaLimpeza.push(erro); } };
  let corpoFalhou = false, a: Client | null = null;
  try {
    await admin.query("SET statement_timeout = '30s'");
    a = await conectarDescartavel({ database: nome, travar: false });
    await corpo(a);
  } catch (erro) { corpoFalhou = true; throw erro; }
  finally {
    await tentar(async () => { if (a) await encerrarDescartavel(a, false); });
    await tentar(() => admin.query("SET statement_timeout = 0"));
    await tentar(() => admin.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`));
    await tentar(() => admin.query("SET statement_timeout = '30s'"));
    if (falhasDaLimpeza.length && corpoFalhou) console.error("limpeza do banco exclusivo falhou depois do erro do teste:", falhasDaLimpeza);
    if (falhasDaLimpeza.length && !corpoFalhou) throw falhasDaLimpeza[0];
  }
}

/**
 * Destino indisponível simulado (P3 do Astra r1): a conferência da preparação começa travando as datas da revisão
 * (kidmais_lock_datas_revisao). "depois-de-congelar" falha só a conferência feita depois de congelar a revisão na
 * assinatura (a que antecede a primeira liberação); "sempre" falha qualquer conferência.
 */
let falhaDestino: null | "depois-de-congelar" | "sempre" = null;
let congelou = false;
function consultar(a: Client, sql: string, v?: unknown[]) {
  if (falhaDestino && /SET estado='CONGELADA'/.test(sql)) congelou = true;
  if (falhaDestino && sql.includes("kidmais_lock_datas_revisao") && (falhaDestino === "sempre" || congelou))
    return Promise.reject(new Error("destino simulado indisponível"));
  return a.query(sql, v);
}
function simularDestino(modo: typeof falhaDestino) { falhaDestino = modo; congelou = false; }

/** Pool global com o cliente real (BEGIN/COMMIT de verdade). */
function poolReal(a: Client) {
  const g = globalThis as { __kidmaisPgPool?: unknown };
  const anterior = g.__kidmaisPgPool;
  g.__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => consultar(a, sql, v), connect: async () => ({ query: (sql: string, v?: unknown[]) => consultar(a, sql, v), release() {} }) };
  return () => { g.__kidmaisPgPool = anterior; };
}
async function confirmado<T>(a: Client, corpo: () => Promise<T>) {
  await a.query("BEGIN");
  const restaurar = poolNaTransacao(a);
  try { const r = await corpo(); await a.query("COMMIT"); return r; }
  catch (erro) { await a.query("ROLLBACK"); throw erro; }
  finally { restaurar(); }
}

type Base = Cenario & { nativo: Awaited<ReturnType<typeof catalogoNativo>> };
async function base(a: Client): Promise<Base> {
  return confirmado(a, async () => {
    const b = await cenario(a, 0);
    const nativo = await catalogoNativo(a, b);
    await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)`,
      [b.empresa, JSON.stringify(MODELO), "a".repeat(64), b.usuario]);
    return { ...b, nativo };
  });
}
/** Contrato nativo V1 emitido (EM_ELABORACAO). */
async function emitido(a: Client, c: Base) {
  return confirmado(a, async () => {
    const cpf = cpfValido();
    const cliente = await id(a, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
       VALUES ('Cliente F3b', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`, [cpf, c.empresa, `${randomUUID()}@example.invalid`]);
    const aniversariante = await id(a, `INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, 'Aniversariante') RETURNING id`, [cliente]);
    await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const fechamento = await id(a, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
          categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, aniversariante_id, status)
        SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $5::uuid, $6::uuid, 'AGUARDANDO_CONTRATO'
          FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`,
      [dia(proximoDia++), c.nativo.turno, c.empresa, c.pacote, cliente, aniversariante]);
    const contratos = carregar<typeof import("./contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
    const gerado = await contratos.gerarContrato({ fechamentoId: fechamento } as never, { usuarioId: c.usuario, origem: "SISTEMA", executor: executor(a) } as never) as { contrato: { id: string }; versao: { id: string } };
    await validarAgora(a);
    return { contrato: gerado.contrato.id, v1: gerado.versao.id, cpf };
  });
}
/** Outro representante da empresa com sessão nova; com ou sem a capacidade de assinar. */
async function outroRepresentante(a: Client, c: Base, comCapacidade: boolean) {
  return confirmado(a, async () => {
    const rep = await representante(a, c);
    const token = randomBytes(32).toString("base64url");
    await a.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em)
       VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')`, [rep.usuarioId, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
    if (comCapacidade) await a.query(`INSERT INTO empresa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, 'CONTRATO_ASSINAR_EMPRESA', $3::uuid, 'F3b')`,
      [c.empresa, rep.membershipId, rep.usuarioId]);
    return token;
  });
}

const edicao = async (a: Client, v: string) => (await a.query<{ revisao: number; estado: string }>("SELECT revisao, estado FROM contrato_edicoes WHERE contrato_versao_id = $1", [v])).rows[0];
const assinaturas = async (a: Client, v: string) => (await a.query<{ id: string; chave: string }>("SELECT id::text, chave_idempotencia::text chave FROM contrato_assinaturas WHERE contrato_versao_id = $1 AND parte = 'KIDMAIS'", [v])).rows;
const eventos = async (a: Client, v: string) => (await a.query<{ acao: string; n: number }>(
  "SELECT acao, count(*)::int n FROM auditoria WHERE entidade_id = $1 AND acao IN ('CONTRATO_ASSINADO_KIDMAIS','CONTRATO_LIBERADO_CLIENTE') GROUP BY acao ORDER BY acao", [v])).rows.map((r) => `${r.acao}:${r.n}`);

test("F3b: assinar e liberar num só pedido (modelo 145, banco exclusivo, COMMIT real)", { skip: !opt(), timeout: 900_000 }, async () => {
  const restaurarAmbiente = ambienteAssinatura();
  try {
    await comBancoExclusivo(async (a) => {
      const restaurarPool = poolReal(a);
      try {
        const adm = carregar<Adm>("lib/contratos/services/administrativo.service.ts");
        const operar = adm.operarContrato as unknown as Operar;
        const c = await base(a);
        const rep = c.nativo.tokenRepresentante;
        /** PDF gerado e revisado pela Gestão; devolve o documento revisado. */
        const revisado = async (v: string) => {
          const pdf = await operar(v, { acao: "gerar_pdf", revisao: (await edicao(a, v)).revisao }, c.token, ctx(), c.empresa) as { documentoId: string };
          await operar(v, { acao: "revisar", revisao: (await edicao(a, v)).revisao, documentoId: pdf.documentoId }, c.token, ctx(), c.empresa);
          return pdf.documentoId;
        };
        const pedido = async (v: string, acao: string, documentoId: string, chave: string, token = rep) =>
          operar(v, { acao, revisao: (await edicao(a, v)).revisao, documentoId, chaveIdempotencia: chave }, token, ctx(), c.empresa);

        // 1. Falha na liberação (depois de assinar, na mesma transação): nada fica gravado.
        const x = await emitido(a, c);
        const docX = await revisado(x.v1);
        const chaveX = randomUUID();
        await a.query(`CREATE FUNCTION f3b_falhar() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
          IF NEW.acao = 'CONTRATO_LIBERADO_CLIENTE' THEN RAISE EXCEPTION 'falha simulada F3b'; END IF; RETURN NEW; END $$`);
        await a.query("CREATE TRIGGER f3b_falhar BEFORE INSERT ON auditoria FOR EACH ROW EXECUTE FUNCTION f3b_falhar()");
        await assert.rejects(pedido(x.v1, "assinar_e_liberar", docX, chaveX), /falha simulada F3b/);
        assert.equal((await edicao(a, x.v1)).estado, "EM_ELABORACAO");
        assert.deepEqual(await assinaturas(a, x.v1), [], "sem assinatura parcial");
        assert.deepEqual(await eventos(a, x.v1), [], "sem evento parcial");
        await a.query("DROP TRIGGER f3b_falhar ON auditoria"); await a.query("DROP FUNCTION f3b_falhar()");
        const r1 = await pedido(x.v1, "assinar_e_liberar", docX, chaveX);
        assert.equal(r1.liberado, true); assert.equal(r1.reutilizado, undefined);
        assert.equal((await edicao(a, x.v1)).estado, "AGUARDANDO_CLIENTE");
        assert.deepEqual((await assinaturas(a, x.v1)).map((s) => [s.id, s.chave]), [[r1.assinaturaId, chaveX]]);
        assert.deepEqual(await eventos(a, x.v1), ["CONTRATO_ASSINADO_KIDMAIS:1", "CONTRATO_LIBERADO_CLIENTE:1"]);

        // 2. Repetição depois da liberação (mesma chave ou página recarregada com chave nova): mesma assinatura, sem evento.
        for (const chave of [chaveX, randomUUID()]) {
          const r = await pedido(x.v1, "assinar_e_liberar", docX, chave);
          assert.deepEqual([r.assinaturaId, r.liberado, r.reutilizado], [r1.assinaturaId, true, true]);
        }
        assert.deepEqual(await eventos(a, x.v1), ["CONTRATO_ASSINADO_KIDMAIS:1", "CONTRATO_LIBERADO_CLIENTE:1"]);
        assert.equal((await assinaturas(a, x.v1)).length, 1);

        // 4. A chave da V1 de X usada em outra versão: 409 antes de gravar (mesmo depois de assinada a outra).
        const y = await emitido(a, c);
        const docY = await revisado(y.v1);
        await falha(pedido(y.v1, "assinar_e_liberar", docY, chaveX), 409, new RegExp(MENSAGEM_CHAVE_JA_USADA.slice(0, 30)));
        assert.equal((await edicao(a, y.v1)).estado, "EM_ELABORACAO");
        assert.deepEqual(await assinaturas(a, y.v1), []);

        // 3. "Só assinar" e depois "Assinar e liberar" (outra aba): reaproveita a assinatura e só libera.
        const chaveY = randomUUID();
        const so = await pedido(y.v1, "assinar", docY, chaveY);
        assert.equal((await edicao(a, y.v1)).estado, "ASSINADA_KIDMAIS");
        // "Assinar" continua como antes da F3b (critério 4): a repetição da mesma pessoa e documento devolve a assinatura
        // existente mesmo com a chave de outra versão (só a ação composta recusa a chave antes).
        const legado = await pedido(y.v1, "assinar", docY, chaveX) as { assinaturaId: string; reutilizado?: boolean };
        assert.deepEqual([legado.assinaturaId, legado.reutilizado], [so.assinaturaId, true]);
        await falha(pedido(y.v1, "assinar_e_liberar", docY, chaveX), 409, new RegExp(MENSAGEM_CHAVE_JA_USADA.slice(0, 30)));
        const r3 = await pedido(y.v1, "assinar_e_liberar", docY, randomUUID());
        assert.deepEqual([r3.assinaturaId, r3.liberado, r3.reutilizado], [so.assinaturaId, true, true]);
        assert.equal((await edicao(a, y.v1)).estado, "AGUARDANDO_CLIENTE");
        assert.deepEqual(await eventos(a, y.v1), ["CONTRATO_ASSINADO_KIDMAIS:1", "CONTRATO_LIBERADO_CLIENTE:1"]);

        // 5. Sem papel ou capacidade, e com a senha confirmada há mais de 5 min: 403, nada gravado.
        const z = await emitido(a, c);
        const docZ = await revisado(z.v1);
        const zStatus = (await a.query<{ status: string }>("SELECT status FROM contratos WHERE id = $1", [z.contrato])).rows[0].status;
        await falha(pedido(z.v1, "assinar_e_liberar", docZ, randomUUID(), c.token), 403);
        await falha(pedido(z.v1, "assinar_e_liberar", docZ, randomUUID(), await outroRepresentante(a, c, false)), 403);
        await a.query("UPDATE sessoes_administrativas SET criado_em = clock_timestamp() - interval '7 minutes', autenticado_em = clock_timestamp() - interval '6 minutes' WHERE token_hash = $1", [hashToken(rep)]);
        await a.query("UPDATE usuarios_administrativos SET senha_alterada_em = clock_timestamp() - interval '1 hour' WHERE id = (SELECT usuario_id FROM sessoes_administrativas WHERE token_hash = $1)", [hashToken(rep)]);
        await falha(pedido(z.v1, "assinar_e_liberar", docZ, randomUUID()), 403, /Confirme sua senha novamente/);
        // Revisão desatualizada também: a senha vem antes (403, não o 409 da revisão).
        await falha(operar(z.v1, { acao: "assinar_e_liberar", revisao: (await edicao(a, z.v1)).revisao + 99, documentoId: docZ, chaveIdempotencia: randomUUID() }, rep, ctx(), c.empresa), 403, /Confirme sua senha novamente/);
        // Contratação cancelada em outra aba (P2 do Astra r2): a senha vencida também vem antes (403, não CONTRATACAO_MUDOU).
        const statusContrato = (status: string) => confirmado(a, async () => {
          await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
          await a.query("UPDATE contratos SET status = $2::text, cancelado_em = CASE WHEN $2::text = 'CANCELADO' THEN clock_timestamp() END WHERE id = $1", [z.contrato, status]);
        });
        await statusContrato("CANCELADO");
        try { await falha(pedido(z.v1, "assinar_e_liberar", docZ, randomUUID()), 403, /Confirme sua senha novamente/); }
        finally { await statusContrato(zStatus); }
        await a.query("UPDATE sessoes_administrativas SET autenticado_em = clock_timestamp(), ultima_atividade_em = clock_timestamp() WHERE token_hash = $1", [hashToken(rep)]);
        assert.equal((await edicao(a, z.v1)).estado, "EM_ELABORACAO");
        assert.deepEqual(await assinaturas(a, z.v1), []);

        // 6. Assinada por outra pessoa ("Só assinar"): 409 com a orientação; a liberação continua pelo botão próprio.
        const outro = await outroRepresentante(a, c, true);
        await pedido(z.v1, "assinar", docZ, randomUUID(), outro);
        await falha(pedido(z.v1, "assinar_e_liberar", docZ, randomUUID()), 409, /Liberar para o cliente/);
        assert.equal((await edicao(a, z.v1)).estado, "ASSINADA_KIDMAIS");
        assert.deepEqual(await eventos(a, z.v1), ["CONTRATO_ASSINADO_KIDMAIS:1"]);
        await operar(z.v1, { acao: "liberar", revisao: (await edicao(a, z.v1)).revisao }, c.token, ctx(), c.empresa);
        assert.equal((await edicao(a, z.v1)).estado, "AGUARDANDO_CLIENTE");

        // 7. Revisão operacional: nova versão depois da assinatura do cliente → assina, congela a revisão e libera.
        const revisaoOperacional = async () => {
          const s = await emitido(a, c);
          await congelarEAssinarKidmais(a, operar, s.v1, c.empresa, c.token, rep);
          await confirmado(a, async () => { await assinarComoCliente(s.contrato, s.cpf); await validarAgora(a); });
          const nova = await operar(s.v1, { acao: "nova_versao", tipo: "NOVA_VERSAO", motivo: "Mudança F3b", chaveCriacao: randomUUID() }, c.token, ctx(), c.empresa) as { versaoId: string };
          assert.equal(await estadoRevisao(nova.versaoId), "EM_ELABORACAO");
          return nova.versaoId;
        };
        const estadoRevisao = async (v: string) => (await a.query<{ estado: string }>("SELECT estado FROM fechamento_revisoes WHERE contrato_versao_id = $1", [v])).rows[0]?.estado;
        const v2 = await revisaoOperacional();
        const doc2 = await revisado(v2);
        const chave7 = randomUUID();
        // 7a. A conferência da preparação congelada (antes da primeira liberação) falha: nada fica gravado.
        simularDestino("depois-de-congelar");
        try { await assert.rejects(pedido(v2, "assinar_e_liberar", doc2, chave7), /destino simulado indisponível/); }
        finally { simularDestino(null); }
        assert.equal((await edicao(a, v2)).estado, "EM_ELABORACAO");
        assert.equal(await estadoRevisao(v2), "EM_ELABORACAO");
        assert.deepEqual(await assinaturas(a, v2), []);
        assert.deepEqual(await eventos(a, v2), []);
        // 7b. Nova tentativa com a mesma chave: assina, congela e libera.
        const r7 = await pedido(v2, "assinar_e_liberar", doc2, chave7);
        assert.equal(r7.liberado, true);
        assert.equal((await edicao(a, v2)).estado, "AGUARDANDO_CLIENTE");
        assert.equal(await estadoRevisao(v2), "CONGELADA");
        assert.deepEqual(await eventos(a, v2), ["CONTRATO_ASSINADO_KIDMAIS:1", "CONTRATO_LIBERADO_CLIENTE:1"]);
        // 7c. Repetida depois da liberação com a agenda mudada: devolve a mesma assinatura, sem conferir nem gravar evento.
        simularDestino("sempre");
        try {
          const r7c = await pedido(v2, "assinar_e_liberar", doc2, randomUUID());
          assert.deepEqual([r7c.assinaturaId, r7c.liberado, r7c.reutilizado], [r7.assinaturaId, true, true]);
        } finally { simularDestino(null); }
        assert.deepEqual(await eventos(a, v2), ["CONTRATO_ASSINADO_KIDMAIS:1", "CONTRATO_LIBERADO_CLIENTE:1"]);
        // 7c'. A mesma chave com o UUID da versão em maiúsculas (a rota aceita): repetição, não "chave usada em outra versão".
        const r7m = await pedido(v2.toUpperCase(), "assinar_e_liberar", doc2, chave7);
        assert.deepEqual([r7m.assinaturaId, r7m.liberado, r7m.reutilizado], [r7.assinaturaId, true, true]);
        assert.deepEqual(await eventos(a, v2), ["CONTRATO_ASSINADO_KIDMAIS:1", "CONTRATO_LIBERADO_CLIENTE:1"]);

        // 7d. "Só assinar" por outra pessoa numa revisão operacional e o destino deixou de servir: a ação composta
        // identifica quem assinou antes de conferir o destino (409 com a orientação, não o conflito do salão).
        const v3 = await revisaoOperacional();
        const doc3 = await revisado(v3);
        await pedido(v3, "assinar", doc3, randomUUID(), outro);
        assert.equal(await estadoRevisao(v3), "CONGELADA");
        simularDestino("sempre");
        try { await falha(pedido(v3, "assinar_e_liberar", doc3, randomUUID()), 409, /Liberar para o cliente/); }
        finally { simularDestino(null); }
        // 7e. A mesma pessoa repetindo depois de "Só assinar": a preparação congelada é conferida antes de liberar.
        simularDestino("sempre");
        try { await assert.rejects(pedido(v3, "assinar_e_liberar", doc3, randomUUID(), outro), /destino simulado indisponível/); }
        finally { simularDestino(null); }
        assert.equal((await edicao(a, v3)).estado, "ASSINADA_KIDMAIS");
        assert.deepEqual(await eventos(a, v3), ["CONTRATO_ASSINADO_KIDMAIS:1"]);
        const r7e = await pedido(v3, "assinar_e_liberar", doc3, randomUUID(), outro);
        assert.equal(r7e.liberado, true);
        assert.deepEqual(await eventos(a, v3), ["CONTRATO_ASSINADO_KIDMAIS:1", "CONTRATO_LIBERADO_CLIENTE:1"]);
      } finally { restaurarPool(); }
    });
  } finally { restaurarAmbiente(); }
});
