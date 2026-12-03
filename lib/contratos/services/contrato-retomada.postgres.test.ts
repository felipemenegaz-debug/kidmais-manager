import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, cenario, congelarEAssinarKidmais, cpfValido, dia, executor, id, poolNaTransacao, validarAgora,
  type Cenario,
} from "../../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao.ts";
import { semVersaoUtilizavelSql } from "../versao-referencia.ts";

/**
 * F1a (contratação sem versão utilizável) no PostgreSQL DESCARTÁVEL, num banco EXCLUSIVO `kidmais_019_<n>` copiado do
 * modelo 145 e apagado no `finally` (o padrão de lib/fechamentos/previa-sem-trava.postgres.test.ts): as operações
 * confirmam de verdade (COMMIT) e a corrida usa duas conexões.
 *  1. V1 nativa assinada pelo buffet → substituir (V2) → descartar V2 (com o estado visto pela tela; 409 depois de uma
 *     mudança) → "sem versão utilizável" → retomar (V3): histórico, versao_atual=3, fechamento AGUARDANDO_CONTRATO,
 *     garantia da pré-reserva intacta, observações copiadas sem revisaoInicial; `SET CONSTRAINTS ALL IMMEDIATE` passa.
 *  2. Cancelar pelo contrato com o estado lido antes da retomada → 409 (ganhou preparação); retomada repetida → mesma V3.
 *  3. Duas retomadas concorrentes (chaves diferentes, duas conexões) → exatamente uma cria a versão.
 *  4. Substituição depois da assinatura do cliente: vigente e versao_atual mantidos; nunca "sem versão utilizável".
 *  5. Isolamento: outra empresa não retoma nem cancela; V1 nativa não aceita cancelar_revisao.
 *  6. Depois da assinatura do cliente, a retomada é recusada (CONTRATACAO_MUDOU).
 *  7. P2-a do Astra r1: a mesma chave em outra empresa cria a versão dela (chave por empresa).
 *  8. r4 (decisão de Felipe, sem conferência da base): fechamento mudado depois do descarte de uma V2 com proposta ⇒
 *     retomar recusa com 409 BASE_DO_FECHAMENTO_MUDOU sem gravar nada; cancelar a contratação continua funcionando.
 * P3: recusas conferidas por código + HTTP 409; descartes sem revisão operacional levam esperadoEdicao (P2-c).
 * Só roda pelo `check:v1:postgres` com KIDMAIS_POSTGRES_DESCARTAVEL (nunca staging/produção nem `kidmais_manager`).
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const MODELO_145 = "kidmais_v1_modelo_145";
let admin: Client;
/** Uma data por contrato (sem disputa de horário entre os contratos da suíte). */
let proximoDia = 140;
type Operar = Parameters<typeof congelarEAssinarKidmais>[1];
type Adm = typeof import("./administrativo.service.ts");
const MODELO = {
  titulo: "Contrato F1a", contratada: { nome: "Buffet F1a Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
  preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste", clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} para {{contratante.nome}}." }],
};
const ctx = () => ({ requestId: randomUUID(), ip: null, userAgent: "f1a" });
/** P3 do Astra r1: a recusa é conferida pelo código e pelo HTTP 409 (a mensagem só quando o código é o genérico). */
const MUDOU_TELA = "MUDOU_DESDE_A_TELA", MUDOU_CONTRATACAO = "CONTRATACAO_MUDOU", GENERICO = "DADOS_CONTRATUAIS_INCONSISTENTES";
async function recusa(p: Promise<unknown>, codigo: string, trecho?: RegExp) {
  await assert.rejects(p, (e: unknown) => {
    const x = e as { code?: string; httpStatus?: number; message?: string };
    assert.equal(x.code, codigo, String(x.message)); assert.equal(x.httpStatus, 409);
    if (trecho) assert.match(String(x.message), trecho);
    return true;
  });
}

test.before(async () => { if (opt()) admin = await conectarDescartavel(); });
test.after(async () => { if (admin) await encerrarDescartavel(admin); });

/** Banco exclusivo do teste: criado do modelo 145 e apagado no fim, passe ou falhe (mesma limpeza da prévia sem trava). */
async function comBancoExclusivo(corpo: (a: Client, b: Client) => Promise<void>) {
  assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [MODELO_145])).rowCount, 1, "modelo 145 ausente no cluster");
  const nome = `kidmais_019_${process.pid}${Date.now() % 100_000}`;
  await admin.query("SET statement_timeout = 0");
  try { await admin.query(`CREATE DATABASE ${nome} TEMPLATE ${MODELO_145}`); }
  catch (erro) { await admin.query("SET statement_timeout = '30s'"); throw erro; }
  const falhasDaLimpeza: unknown[] = [];
  const tentar = async (passo: () => Promise<unknown>) => { try { await passo(); } catch (erro) { falhasDaLimpeza.push(erro); } };
  let corpoFalhou = false, a: Client | null = null, b: Client | null = null;
  try {
    await admin.query("SET statement_timeout = '30s'");
    a = await conectarDescartavel({ database: nome, travar: false });
    b = await conectarDescartavel({ database: nome, travar: false });
    await corpo(a, b);
  } catch (erro) { corpoFalhou = true; throw erro; }
  finally {
    await tentar(async () => { if (b) await encerrarDescartavel(b, false); });
    await tentar(async () => { if (a) await encerrarDescartavel(a, false); });
    await tentar(() => admin.query("SET statement_timeout = 0"));
    await tentar(() => admin.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`));
    await tentar(() => admin.query("SET statement_timeout = '30s'"));
    if (falhasDaLimpeza.length && corpoFalhou) console.error("limpeza do banco exclusivo falhou depois do erro do teste:", falhasDaLimpeza);
    if (falhasDaLimpeza.length && !corpoFalhou) throw falhasDaLimpeza[0];
  }
}

/** Pool global com clientes reais (BEGIN/COMMIT de verdade): cada connect() entrega o próximo da fila, ou `a`. */
function poolReal(a: Client, fila: Client[] = []) {
  const g = globalThis as { __kidmaisPgPool?: unknown };
  const anterior = g.__kidmaisPgPool;
  g.__kidmaisPgPool = {
    query: (sql: string, v?: unknown[]) => a.query(sql, v),
    connect: async () => { const c = fila.shift() ?? a; return { query: (sql: string, v?: unknown[]) => c.query(sql, v), release() {} }; },
  };
  return () => { g.__kidmaisPgPool = anterior; };
}
/** Setup e passos com gatilhos diferidos numa transação explícita (serviços em SAVEPOINT), confirmada no fim. */
async function confirmado<T>(a: Client, corpo: () => Promise<T>) {
  await a.query("BEGIN");
  const restaurar = poolNaTransacao(a);
  try { const r = await corpo(); await a.query("COMMIT"); return r; }
  catch (erro) { await a.query("ROLLBACK"); throw erro; }
  finally { restaurar(); }
}

/** Empresa com catálogo nativo, modelo de contrato, Gestão com FESTA_CORRIGIR e um contrato nativo V1 emitido (EM_ELABORACAO). */
async function emitido(a: Client, c?: Cenario & { nativo: Awaited<ReturnType<typeof catalogoNativo>> }) {
  return confirmado(a, async () => {
    let x = c;
    if (!x) {
      const base = await cenario(a, 0);
      const nativo = await catalogoNativo(a, base);
      await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)`,
        [base.empresa, JSON.stringify(MODELO), "a".repeat(64), base.usuario]);
      await a.query("INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, 'FESTA_CORRIGIR', $3::uuid, 'Gestão F1a')",
        [base.empresa, base.membership, base.usuario]);
      x = { ...base, nativo };
    }
    const cpf = cpfValido();
    const cliente = await id(a, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
       VALUES ('Cliente F1a', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`, [cpf, x.empresa, `${randomUUID()}@example.invalid`]);
    const aniversariante = await id(a, `INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, 'Aniversariante') RETURNING id`, [cliente]);
    await travarConfiguracaoAgenda(executor(a), x.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const fechamento = await id(a, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
          categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, aniversariante_id, status)
        SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $5::uuid, $6::uuid, 'AGUARDANDO_CONTRATO'
          FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`,
      [dia(proximoDia++), x.nativo.turno, x.empresa, x.pacote, cliente, aniversariante]);
    const contratos = carregar<typeof import("./contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
    const gerado = await contratos.gerarContrato({ fechamentoId: fechamento } as never, { usuarioId: x.usuario, origem: "SISTEMA", executor: executor(a) } as never) as { contrato: { id: string }; versao: { id: string } };
    await validarAgora(a);
    return { c: x, contrato: gerado.contrato.id, v1: gerado.versao.id, fechamento, cpf };
  });
}

/**
 * Sinal garantido da pré-reserva (garantia ativa), como em assinatura-papel-cliente.postgres.test.ts (inserirSinal). Os INSERTs
 * passam pelo gatilho a131 (kidmais114_exigir_configuracao): a trava compartilhada da configuração vem antes, na mesma
 * transação, como em lib/pre-reserva/comprovante.postgres.test.ts.
 */
async function sinal(a: Client, empresa: string, fechamento: string, usuario: string) {
  await confirmado(a, async () => {
    await travarConfiguracaoAgenda(executor(a), empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    await a.query(`INSERT INTO pre_reserva_aceites (empresa_id,fechamento_id,cliente_id,inicio_evento,fim_evento,preco_aceito_centavos,sinal_centavos,recebedor,chave_pix,termos_versao,termos_aceitos)
      SELECT empresa_id,id,cliente_id,(data_evento+horario_inicio) AT TIME ZONE 'America/Sao_Paulo',(data_evento+horario_fim) AT TIME ZONE 'America/Sao_Paulo',20000,5000,'Teste','pix@example.test','1','Termos'
      FROM fechamentos WHERE id=$1`, [fechamento]);
    await a.query(`INSERT INTO pre_reserva_recebimentos (empresa_id,fechamento_id,end_to_end_id,valor_centavos,confirmado_por,sinal_garantido_centavos,confirmado_em,garantia_ate)
      VALUES($1,$2,$3,5000,$4,5000,clock_timestamp()-interval '26 hours',clock_timestamp()+interval '22 hours')`, [empresa, fechamento, "E12345678202612021234Ab123456789", usuario]);
  });
}

const estado = async (a: Client, contrato: string) => (await a.query<{ status: string; atual: number; vigente: string | null; prep: string | null; sem: boolean; fech: string }>(
  `SELECT c.status, c.versao_atual atual, cf.versao_vigente_id::text vigente, cf.versao_em_preparacao_id::text prep, ${semVersaoUtilizavelSql("c", "cf")} sem, f.status fech
     FROM contratos c LEFT JOIN contrato_fluxos cf ON cf.contrato_id = c.id JOIN fechamentos f ON f.id = c.fechamento_id WHERE c.id = $1`, [contrato])).rows[0];
const versoes = async (a: Client, contrato: string) => (await a.query<{ n: number; status: string }>(
  "SELECT numero_versao n, status FROM contrato_versoes WHERE contrato_id = $1 ORDER BY numero_versao", [contrato])).rows.map((r) => `V${r.n}:${r.status}`);
const edicao = async (a: Client, versao: string) => (await a.query<{ revisao: number; estado: string; origem: string | null; tipo: string; fonte: Record<string, unknown> | null }>(
  "SELECT revisao, estado, origem_versao_id::text origem, (to_jsonb(e)->>'tipo') tipo, dados_fonte fonte FROM contrato_edicoes e WHERE contrato_versao_id = $1", [versao])).rows[0];
/** Estado da edição e do ponteiro como a tela leu (P2-c: obrigatório no descarte sem revisão operacional). */
const vistoDe = async (a: Client, versao: string, contrato: string) => {
  const e = await edicao(a, versao);
  return { versaoId: versao, revisao: e.revisao, estado: e.estado, versaoEmPreparacaoId: (await estado(a, contrato)).prep };
};

test("F1a: retomar a contratação sem versão utilizável (modelo 145, banco exclusivo, COMMIT real)", { skip: !opt(), timeout: 900_000 }, async () => {
  const restaurarAmbiente = ambienteAssinatura();
  try {
    await comBancoExclusivo(async (a, b) => {
      const g = globalThis as { __kidmaisPgPool?: unknown }, original = g.__kidmaisPgPool;
      poolReal(a);
      try {
        const adm = carregar<Adm>("lib/contratos/services/administrativo.service.ts");
        const operar = adm.operarContrato as unknown as Operar;
        const porContrato = (contrato: string, corpo: Record<string, unknown>, token: string, empresa: string) =>
          adm.operarContratoPorContrato(contrato, corpo as never, token, ctx(), empresa) as Promise<Record<string, unknown>>;

        // 1. V1 nativa assinada pelo buffet → substituir (V2) → observação na V2 → descarte com o estado visto pela tela.
        const x = await emitido(a);
        const { c } = x;
        await congelarEAssinarKidmais(a, operar, x.v1, c.empresa, c.token, c.nativo.tokenRepresentante);
        await sinal(a, c.empresa, x.fechamento, c.usuario);
        const v2 = (await operar(x.v1, { acao: "substituir_preparacao", motivo: "Mais convidados", chaveCriacao: randomUUID() }, c.token, ctx(), c.empresa) as { versaoId: string }).versaoId;
        const visto = { versaoId: v2, revisao: (await edicao(a, v2)).revisao, estado: "EM_ELABORACAO", versaoEmPreparacaoId: v2 };
        await operar(v2, { acao: "salvar", revisao: visto.revisao, observacoesDocumentais: "Levar bolo F1a" }, c.token, ctx(), c.empresa);
        const depois = (await edicao(a, v2)).revisao;
        assert.ok(depois > visto.revisao, "salvar muda a revisão da edição");
        const descartar = (esperadoEdicao: typeof visto) => operar(v2, { acao: "cancelar_revisao", revisao: depois, motivo: "Desistiu da troca", esperadoEdicao }, c.token, ctx(), c.empresa);
        await recusa(descartar(visto), MUDOU_TELA);
        assert.deepEqual(await versoes(a, x.contrato), ["V1:CANCELADA", "V2:ATIVA"], "a recusa não escreveu");
        assert.deepEqual(await descartar({ ...visto, revisao: depois }), { cancelada: true });
        assert.deepEqual(await versoes(a, x.contrato), ["V1:CANCELADA", "V2:CANCELADA"]);
        const semVersao = await estado(a, x.contrato);
        assert.deepEqual(semVersao, { status: "AGUARDANDO_ASSINATURA", atual: semVersao.atual, vigente: null, prep: null, sem: true, fech: "AGUARDANDO_CONTRATO" });

        // 2. Retomada (com COMMIT depois de SET CONSTRAINTS ALL IMMEDIATE) e o cancelamento lido antes dela.
        const esperado = { ultimaVersaoId: v2, semVersaoUtilizavel: true };
        const chave = randomUUID();
        const r = await confirmado(a, async () => {
          const feito = await porContrato(x.contrato, { acao: "retomar_contratacao", motivo: "Cliente voltou", chaveCriacao: chave, esperado }, c.token, c.empresa);
          await a.query("SET CONSTRAINTS ALL IMMEDIATE");
          return feito;
        });
        // Só informativo: o horário (data exclusiva deste contrato) só é ocupado pela PRÓPRIA pré-reserva garantida, que não
        // conta contra ela mesma (destinoDaPropostaDisponivel exclui a contratação da consulta) ⇒ disponível.
        assert.equal(r.destinoDisponivel, true, "a própria garantia não gera aviso de horário indisponível");
        const v3 = r.versaoId as string;
        assert.deepEqual(await versoes(a, x.contrato), ["V1:CANCELADA", "V2:CANCELADA", "V3:ATIVA"]);
        assert.deepEqual(await estado(a, x.contrato), { status: "AGUARDANDO_ASSINATURA", atual: 3, vigente: null, prep: v3, sem: false, fech: "AGUARDANDO_CONTRATO" });
        const e3 = await edicao(a, v3);
        assert.equal(e3.estado, "EM_ELABORACAO"); assert.equal(e3.origem, v2);
        assert.equal(e3.fonte?.revisaoInicial, undefined, "V2 sem proposta: nada de revisaoInicial");
        const snap = (await a.query<{ obs: string; mesmo: boolean }>(`SELECT n.snapshot->'documental'->>'observacoes' obs, (n.snapshot - 'documental') = (o.snapshot - 'documental') mesmo
          FROM contrato_versoes n, contrato_versoes o WHERE n.id = $1 AND o.id = $2`, [v3, v2])).rows[0];
        assert.deepEqual(snap, { obs: "Levar bolo F1a", mesmo: true }, "mesmos dados e observações da V2");
        assert.equal((await a.query("SELECT 1 FROM auditoria WHERE acao = 'CONTRATO_CONTRATACAO_RETOMADA' AND dados_depois->>'chaveCriacao' = $1", [chave])).rowCount, 1);
        assert.equal((await a.query("SELECT 1 FROM fechamento_revisoes WHERE contrato_versao_id = $1", [v3])).rowCount, 0, "sem revisão operacional");
        assert.deepEqual((await a.query("SELECT encerramento FROM pre_reserva_recebimentos WHERE fechamento_id = $1", [x.fechamento])).rows, [{ encerramento: null }], "garantia intacta");
        // Repetição da mesma retomada: mesma versão, nada novo; o cancelamento com o estado antigo é recusado.
        assert.deepEqual(await porContrato(x.contrato, { acao: "retomar_contratacao", motivo: "Cliente voltou", chaveCriacao: chave, esperado }, c.token, c.empresa),
          { versaoId: v3, reutilizado: true, destinoDisponivel: r.destinoDisponivel });
        // P2-a: a mesma chave na mesma empresa com outro motivo é outro pedido (recusa genérica, sem escrever).
        await recusa(porContrato(x.contrato, { acao: "retomar_contratacao", motivo: "Outro motivo", chaveCriacao: chave, esperado }, c.token, c.empresa), GENERICO, /Chave usada por outro pedido/);
        await recusa(porContrato(x.contrato, { acao: "cancelar_contratacao", motivo: "Cliente desistiu", perda: { motivo: "Preço" }, esperado }, c.token, c.empresa), MUDOU_CONTRATACAO);
        assert.deepEqual(await versoes(a, x.contrato), ["V1:CANCELADA", "V2:CANCELADA", "V3:ATIVA"]);

        // 3. Corrida: duas retomadas com chaves diferentes em duas conexões → uma cria, a outra recebe 409 sem escrever.
        const y = await emitido(a, c);
        const w2 = (await (async () => {
          await congelarEAssinarKidmais(a, operar, y.v1, c.empresa, c.token, c.nativo.tokenRepresentante);
          return operar(y.v1, { acao: "substituir_preparacao", motivo: "Troca", chaveCriacao: randomUUID() }, c.token, ctx(), c.empresa) as Promise<{ versaoId: string }>;
        })()).versaoId;
        const vistoW2 = await vistoDe(a, w2, y.contrato);
        assert.deepEqual([vistoW2.estado, vistoW2.versaoEmPreparacaoId], ["EM_ELABORACAO", w2]);
        // P2-c: sem revisão operacional, descartar sem o estado visto é recusado antes de escrever.
        await recusa(operar(w2, { acao: "cancelar_revisao", revisao: vistoW2.revisao, motivo: "Desistiu" }, c.token, ctx(), c.empresa), MUDOU_TELA,
          /Esta versão mudou desde que você abriu a tela\. Atualize a tela antes de descartar\./);
        assert.deepEqual(await versoes(a, y.contrato), ["V1:CANCELADA", "V2:ATIVA"]);
        await operar(w2, { acao: "cancelar_revisao", revisao: vistoW2.revisao, motivo: "Desistiu", esperadoEdicao: vistoW2 }, c.token, ctx(), c.empresa);
        const restaurarCorrida = poolReal(a, [a, b]);
        const corrida = await Promise.allSettled([0, 1].map(() => porContrato(y.contrato,
          { acao: "retomar_contratacao", motivo: "Cliente voltou", chaveCriacao: randomUUID(), esperado: { ultimaVersaoId: w2, semVersaoUtilizavel: true } }, c.token, c.empresa)));
        restaurarCorrida();
        assert.equal(corrida.filter((s) => s.status === "fulfilled").length, 1, JSON.stringify(corrida.map((s) => s.status)));
        const perdeu = corrida.find((s) => s.status === "rejected") as PromiseRejectedResult;
        assert.deepEqual([perdeu.reason?.code, perdeu.reason?.httpStatus], [MUDOU_CONTRATACAO, 409], String(perdeu.reason?.message));
        assert.deepEqual(await versoes(a, y.contrato), ["V1:CANCELADA", "V2:CANCELADA", "V3:ATIVA"]);

        // 4. Isolamento: outra empresa (com Gestão) não retoma nem cancela o contrato de A.
        const outra = await emitido(a);
        const z = await emitido(a, c);
        await congelarEAssinarKidmais(a, operar, z.v1, c.empresa, c.token, c.nativo.tokenRepresentante);
        const z2 = (await operar(z.v1, { acao: "substituir_preparacao", motivo: "Troca", chaveCriacao: randomUUID() }, c.token, ctx(), c.empresa) as { versaoId: string }).versaoId;
        const vistoZ2 = await vistoDe(a, z2, z.contrato);
        await operar(z2, { acao: "cancelar_revisao", revisao: vistoZ2.revisao, motivo: "Desistiu", esperadoEdicao: vistoZ2 }, c.token, ctx(), c.empresa);
        const ez = { ultimaVersaoId: z2, semVersaoUtilizavel: true };
        for (const corpo of [{ acao: "retomar_contratacao", motivo: "Cliente voltou", chaveCriacao: randomUUID(), esperado: ez },
          { acao: "cancelar_contratacao", motivo: "Cliente desistiu", perda: { motivo: "Preço" }, esperado: ez }]) {
          await recusa(porContrato(z.contrato, corpo, outra.c.token, outra.c.empresa), GENERICO, /Versão não encontrada/);
          await assert.rejects(porContrato(z.contrato, corpo, outra.c.token, c.empresa));
        }
        assert.deepEqual(await versoes(a, z.contrato), ["V1:CANCELADA", "V2:CANCELADA"]);
        // E o cancelamento pela própria empresa, no estado visto, cancela de fato.
        assert.deepEqual(await porContrato(z.contrato, { acao: "cancelar_contratacao", motivo: "Cliente desistiu", perda: { motivo: "Preço" }, esperado: ez }, c.token, c.empresa), { cancelada: true });
        assert.equal((await estado(a, z.contrato)).status, "CANCELADO");
        // P3 do Astra r2: a outra aba, com o estado visto antes do cancelamento, recebe CONTRATACAO_MUDOU com a mensagem própria.
        await recusa(porContrato(z.contrato, { acao: "retomar_contratacao", motivo: "Outra aba", chaveCriacao: randomUUID(), esperado: ez }, c.token, c.empresa), MUDOU_CONTRATACAO);
        await recusa(porContrato(z.contrato, { acao: "cancelar_contratacao", motivo: "Outra aba", perda: { motivo: "Preço" }, esperado: ez }, c.token, c.empresa), MUDOU_CONTRATACAO);
        await assert.rejects(porContrato(z.contrato, { acao: "retomar_contratacao", motivo: "Outra aba", chaveCriacao: randomUUID(), esperado: ez }, c.token, c.empresa), /cancelada em outra tela/);
        assert.deepEqual(await versoes(a, z.contrato), ["V1:CANCELADA", "V2:CANCELADA"], "nada escrito depois do cancelamento");

        // 5. V1 nativa (sem origem, sem revisão operacional) não aceita descarte.
        const n = await emitido(a, c);
        const vistoN = await vistoDe(a, n.v1, n.contrato);
        await recusa(operar(n.v1, { acao: "cancelar_revisao", revisao: vistoN.revisao, motivo: "Desistiu", esperadoEdicao: vistoN }, c.token, ctx(), c.empresa),
          GENERICO, /Sem proposta legada aberta para cancelar/);
        assert.deepEqual(await versoes(a, n.contrato), ["V1:ATIVA"]);

        // 6. Depois da assinatura do cliente: nova versão e descarte mantêm vigente e versao_atual; nunca "sem versão".
        const s = await emitido(a, c);
        await congelarEAssinarKidmais(a, operar, s.v1, c.empresa, c.token, c.nativo.tokenRepresentante);
        await confirmado(a, async () => { await assinarComoCliente(s.contrato, s.cpf); await validarAgora(a); });
        const antes = await estado(a, s.contrato);
        assert.deepEqual([antes.status, antes.vigente, antes.atual, antes.sem], ["ASSINADO", s.v1, 1, false]);
        await operar(s.v1, { acao: "nova_versao", tipo: "NOVA_VERSAO", motivo: "Mudança pós-assinatura", chaveCriacao: randomUUID() }, c.token, ctx(), c.empresa);
        const s2 = (await estado(a, s.contrato)).prep!;
        assert.deepEqual(await estado(a, s.contrato), { ...antes, prep: s2 });
        const vistoS2 = await vistoDe(a, s2, s.contrato);
        await operar(s2, { acao: "cancelar_revisao", revisao: vistoS2.revisao, motivo: "Desistiu da mudança", esperadoEdicao: vistoS2 }, c.token, ctx(), c.empresa);
        assert.deepEqual(await estado(a, s.contrato), antes, "vigente e versao_atual intactos");
        await recusa(porContrato(s.contrato, { acao: "retomar_contratacao", motivo: "Tentativa", chaveCriacao: randomUUID(), esperado: { ultimaVersaoId: s2, semVersaoUtilizavel: true } }, c.token, c.empresa), MUDOU_CONTRATACAO);

        // 7. P2-a: a MESMA chave da retomada do passo 2, usada por outra empresa no próprio contrato, cria a versão dela
        //    (a chave vale dentro da empresa; o evento da empresa A não é reaproveitado nem recusa o pedido da B).
        await congelarEAssinarKidmais(a, operar, outra.v1, outra.c.empresa, outra.c.token, outra.c.nativo.tokenRepresentante);
        const o2 = (await operar(outra.v1, { acao: "substituir_preparacao", motivo: "Troca B", chaveCriacao: randomUUID() }, outra.c.token, ctx(), outra.c.empresa) as { versaoId: string }).versaoId;
        const vistoO2 = await vistoDe(a, o2, outra.contrato);
        await operar(o2, { acao: "cancelar_revisao", revisao: vistoO2.revisao, motivo: "Desistiu", esperadoEdicao: vistoO2 }, outra.c.token, ctx(), outra.c.empresa);
        const rb = await porContrato(outra.contrato, { acao: "retomar_contratacao", motivo: "Cliente voltou", chaveCriacao: chave, esperado: { ultimaVersaoId: o2, semVersaoUtilizavel: true } }, outra.c.token, outra.c.empresa);
        assert.equal(rb.reutilizado, undefined, "outra empresa não reaproveita a chave da empresa A");
        assert.notEqual(rb.versaoId, v3);
        assert.deepEqual(await versoes(a, outra.contrato), ["V1:CANCELADA", "V2:CANCELADA", "V3:ATIVA"]);
        assert.deepEqual(await versoes(a, x.contrato), ["V1:CANCELADA", "V2:CANCELADA", "V3:ATIVA"], "o contrato da empresa A não mudou");

        // 8. r4: a V2 com proposta (revisaoInicial) é descartada, o fechamento muda e a retomada é recusada sem gravar nada.
        const ri = carregar<typeof import("./revisao-inicial.ts")>("lib/contratos/services/revisao-inicial.ts");
        const repo = carregar<typeof import("../repositories/contrato.repository.ts")>("lib/contratos/repositories/contrato.repository.ts");
        const lerFonte = async (versao: string, fechamento: string) =>
          ri.fonteDaRevisaoInicial((await repo.buscarVersaoPorId(versao, executor(a)))!, await adm.fontesEdicao(fechamento, executor(a)) as never, executor(a));
        const editarFesta = async (versao: string, fechamento: string, motivo: string) => {
          const fonte = await lerFonte(versao, fechamento);
          const f = fonte.fechamento as unknown as Record<string, unknown> & { horarioInicio: string; horarioFim: string };
          const textos = Object.fromEntries(["buffetSalgados", "buffetBebidas", "buffetDoces", "buffetBolo", "buffetOutros", "buffetLembrancinha", "buffetEmpratado", "buffetBombom", "observacoesEquipe"]
            .map((k) => [k, f[k] ?? ""]));
          return operar(versao, { acao: "editar_festa", revisao: (await edicao(a, versao)).revisao, fonteHash: fonte.fonteHash, motivo,
            pacoteId: f.pacoteId, convidados: f.convidados, dataEvento: f.dataEvento, configuracaoAgendaId: f.configuracaoAgendaId,
            horarioInicio: f.horarioInicio.slice(0, 5), horarioFim: f.horarioFim.slice(0, 5), adicionais: fonte.adicionais,
            idadeAniversarianteEvento: f.idadeAniversarianteEvento, temaFesta: f.temaFesta ?? "", buffetStatus: f.buffetStatus, ...textos,
            comercial: { confirmarAprovacao: true, forma: "CARTAO_CIELO", baseNegociada: null, condicaoPix: null } } as never, c.token, ctx(), c.empresa);
        };
        const pb = await emitido(a, c);
        await congelarEAssinarKidmais(a, operar, pb.v1, c.empresa, c.token, c.nativo.tokenRepresentante);
        const p2 = (await operar(pb.v1, { acao: "substituir_preparacao", motivo: "Troca com proposta", chaveCriacao: randomUUID() }, c.token, ctx(), c.empresa) as { versaoId: string }).versaoId;
        await editarFesta(p2, pb.fechamento, "Proposta da V2");
        const proposta = (await edicao(a, p2)).fonte?.revisaoInicial as { baseHash?: string } | undefined;
        assert.ok(proposta?.baseHash, "editar_festa na V2 grava a proposta com a base");
        const vistoP2 = await vistoDe(a, p2, pb.contrato);
        await operar(p2, { acao: "cancelar_revisao", revisao: vistoP2.revisao, motivo: "Desistiu", esperadoEdicao: vistoP2 }, c.token, ctx(), c.empresa);
        // Mudança no fechamento depois do descarte (gatilhos do 114: trava compartilhada da configuração antes, na mesma transação).
        await confirmado(a, async () => {
          await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
          await a.query("UPDATE fechamentos SET tema_festa = 'Base mudou F1a' WHERE id = $1", [pb.fechamento]);
        });
        const ep = { ultimaVersaoId: p2, semVersaoUtilizavel: true };
        const antesDaRecusa = await estado(a, pb.contrato);
        await recusa(confirmado(a, () => porContrato(pb.contrato, { acao: "retomar_contratacao", motivo: "Cliente voltou", chaveCriacao: randomUUID(), esperado: ep }, c.token, c.empresa)),
          "BASE_DO_FECHAMENTO_MUDOU", /Cancele esta contratação e faça um novo fechamento para este cliente/);
        assert.deepEqual(await versoes(a, pb.contrato), ["V1:CANCELADA", "V2:CANCELADA"], "nenhuma versão criada");
        assert.deepEqual(await estado(a, pb.contrato), antesDaRecusa, "sem ponteiro de preparação nem versao_atual nova");
        assert.equal(antesDaRecusa.prep, null);
        assert.equal((await a.query("SELECT 1 FROM auditoria WHERE acao = 'CONTRATO_CONTRATACAO_RETOMADA' AND dados_depois->>'contratoId' = $1", [pb.contrato])).rowCount, 0, "sem evento de retomada");
        // A orientação da recusa é cancelar: o cancelamento pelo contrato continua funcionando.
        assert.deepEqual(await confirmado(a, () => porContrato(pb.contrato, { acao: "cancelar_contratacao", motivo: "Base mudou", perda: { motivo: "Preço" }, esperado: ep }, c.token, c.empresa)), { cancelada: true });
        assert.equal((await estado(a, pb.contrato)).status, "CANCELADO");
      } finally { g.__kidmaisPgPool = original; }
    });
  } finally { restaurarAmbiente(); }
});
