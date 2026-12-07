import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, cenario, comSalaoEscolhido, congelarEAssinarKidmais, cpfValido, decisoes, dia, executor, id, importacao,
  integrar, poolNaTransacao, validarAgora, type Cenario, type Servico,
} from "../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../agenda/trava-configuracao.ts";

/**
 * Plano financeiro automático na assinatura (D-FA-1..3, 07/12/2026) no PostgreSQL DESCARTÁVEL. Contrato nativo real
 * (gerado, assinado pelo buffet, liberado ao cliente) e assinatura do cliente pelo OTP ou pelo papel, com a chave
 * PLANO_FINANCEIRO_AUTOMATICO_ENABLED ligada ou não por teste. Cada teste termina em ROLLBACK.
 * Fixture copiada de lib/contratos/assinatura-papel-cliente.postgres.test.ts (sem exportar helpers de outro teste).
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
let a: Client;
type Operar = Parameters<typeof congelarEAssinarKidmais>[1];
type Forma = "PIX_AVISTA" | "PIX_PARCELADO" | "CARTAO_CIELO";
const CHAVE = "PLANO_FINANCEIRO_AUTOMATICO_ENABLED";
const MODELO = {
  titulo: "Contrato", contratada: { nome: "Buffet Teste Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
  preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste",
  clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} das {{festa.inicio}} às {{festa.fim}} ({{festa.pacote}}), {{festa.convidados}} convidados, {{valor.total}}, {{pagamento.condicao}}. {{contratante.tipo_documento}} {{contratante.documento}}." }],
};

const plano = () => carregar<typeof import("./services/plano-automatico-assinatura.ts")>("lib/pagamentos/services/plano-automatico-assinatura.ts");
const papel = () => carregar<typeof import("../contratos/services/assinatura-papel-cliente.service.ts")>("lib/contratos/services/assinatura-papel-cliente.service.ts");

async function emTx(chave: string | undefined, corpo: () => Promise<void>) {
  const antes = process.env[CHAVE];
  if (chave === undefined) delete process.env[CHAVE]; else process.env[CHAVE] = chave;
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try { await corpo(); } finally {
    await a.query("ROLLBACK"); restaurarAmbiente(); restaurarPool();
    if (antes === undefined) delete process.env[CHAVE]; else process.env[CHAVE] = antes;
  }
}
const hojeSp = async () => (await a.query<{ d: string }>("SELECT (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date::text AS d")).rows[0].d;

type Aguardando = { c: Cenario; nativo: Awaited<ReturnType<typeof catalogoNativo>>; contratoId: string; versaoId: string; fechamentoId: string; cpf: string };

/** Contrato nativo V1 assinado pelo buffet e liberado ao cliente (AGUARDANDO_CLIENTE); festa daqui a `diasAteFesta`. */
async function aguardandoCliente(diasAteFesta: number, forma: Forma): Promise<Aguardando> {
  const c = await cenario(a, 0);
  const nativo = await catalogoNativo(a, c);
  await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)`,
    [c.empresa, JSON.stringify(MODELO), "a".repeat(64), c.usuario]);
  const cpf = cpfValido();
  const clienteId = await id(a,
    `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
     VALUES ('Cliente Plano Sintético', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
    [cpf, c.empresa, `${randomUUID()}@example.invalid`]);
  const aniversariante = await id(a, `INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, 'Aniversariante') RETURNING id`, [clienteId]);
  await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
  const fechamento = await id(a, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
        categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, aniversariante_id, status)
      SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $5::uuid, $6::uuid, 'AGUARDANDO_CONTRATO'
        FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`,
    [dia(diasAteFesta), nativo.turno, c.empresa, c.pacote, clienteId, aniversariante]);
  await a.query("UPDATE fechamentos SET forma_pagamento_pretendida = $2 WHERE id = $1", [fechamento, forma]);
  const contratos = carregar<typeof import("../contratos/services/contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
  const gerado = await contratos.gerarContrato({ fechamentoId: fechamento } as never, { usuarioId: c.usuario, origem: "SISTEMA", executor: executor(a) } as never) as { contrato: { id: string }; versao: { id: string } };
  const adm = carregar<typeof import("../contratos/services/administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
  await congelarEAssinarKidmais(a, adm.operarContrato as unknown as Operar, gerado.versao.id, c.empresa, c.token, nativo.tokenRepresentante);
  await validarAgora(a);
  return { c, nativo, contratoId: gerado.contrato.id, versaoId: gerado.versao.id, fechamentoId: fechamento, cpf };
}

/** Estado financeiro do contrato: plano (meio/modalidade), parcelas (vencimento e centavos) e status do fechamento. */
async function estado(x: Aguardando) {
  const planos = (await a.query(`SELECT pl.meio_pagamento AS meio, pl.modalidade, pg.id::text AS pagamento
      FROM pagamentos pg JOIN pagamento_planos pl ON pl.pagamento_id = pg.id
      JOIN contrato_versoes cv ON cv.id = pg.contrato_versao_id WHERE cv.contrato_id = $1::uuid`, [x.contratoId])).rows;
  const parcelas = (await a.query(`SELECT p.vencimento::text AS vencimento, (p.valor_previsto * 100)::int AS centavos
      FROM pagamento_parcelas p JOIN pagamento_planos pl ON pl.id = p.plano_id JOIN pagamentos pg ON pg.id = pl.pagamento_id
      JOIN contrato_versoes cv ON cv.id = pg.contrato_versao_id WHERE cv.contrato_id = $1::uuid ORDER BY p.numero`, [x.contratoId])).rows as Array<{ vencimento: string; centavos: number }>;
  const fechamento = (await a.query("SELECT status FROM fechamentos WHERE id = $1::uuid", [x.fechamentoId])).rows[0].status as string;
  const contrato = (await a.query("SELECT status FROM contratos WHERE id = $1::uuid", [x.contratoId])).rows[0].status as string;
  return { planos, parcelas, fechamento, contrato };
}
const auditorias = async (acao: string, entidadeId: string) => (await a.query(
  `SELECT ator_tipo, origem, dados_depois FROM auditoria WHERE acao = $1 AND entidade_id = $2::uuid`, [acao, entidadeId])).rows;

test.before(async () => {
  if (!opt()) return;
  process.env.FESTA_ENABLED = "true";
  a = await conectarDescartavel();
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

for (const caso of [
  { forma: "PIX_AVISTA" as const, meio: "PIX", modalidade: "AVISTA", regra: "D-FA-1" },
  { forma: "CARTAO_CIELO" as const, meio: "CARTAO", modalidade: "AVISTA", regra: "D-FA-3" },
  { forma: "PIX_PARCELADO" as const, meio: "PIX", modalidade: "PARCELADO", regra: "D-FA-2-MENSAL" },
]) test(`OTP com a chave ligada: ${caso.forma} cria o plano (${caso.regra}) na mesma transação da assinatura`, { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx("true", async () => {
    const x = await aguardandoCliente(130, caso.forma);
    const hoje = await hojeSp();
    const r = await assinarComoCliente(x.contratoId, x.cpf) as { fechamentoStatus: string };
    await validarAgora(a);
    assert.equal(r.fechamentoStatus, "CONTRATO_ASSINADO", "a resposta da assinatura segue com o status da assinatura");
    const e = await estado(x);
    assert.equal(e.contrato, "ASSINADO");
    assert.equal(e.fechamento, "AGUARDANDO_PAGAMENTO");
    assert.equal(e.planos.length, 1);
    assert.equal(e.planos[0].meio, caso.meio);
    assert.equal(e.planos[0].modalidade, caso.modalidade);
    assert.equal(e.parcelas.reduce((s, p) => s + p.centavos, 0), 10_000, "total = valor final do contrato (R$ 100)");
    if (caso.modalidade === "AVISTA") {
      assert.deepEqual(e.parcelas.map((p) => p.vencimento), [new Date(Date.parse(`${hoje}T12:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10)], "assinatura + 3 dias");
    } else {
      assert.ok(e.parcelas.length >= 2);
      assert.equal(e.parcelas[0].vencimento, hoje, "1ª parcela no dia da assinatura");
      assert.ok(e.parcelas.every((p) => p.vencimento <= dia(130)), "última até a festa");
    }
    const criado = await auditorias("PAGAMENTO_CRIADO", e.planos[0].pagamento);
    assert.equal(criado.length, 1);
    assert.equal(criado[0].ator_tipo, "SISTEMA");
    assert.equal(criado[0].origem, "PLANO_FINANCEIRO_AUTOMATICO");
    assert.equal(criado[0].dados_depois.planoAutomatico.gatilho, "ASSINATURA_OTP");
    assert.equal(criado[0].dados_depois.planoAutomatico.regra, caso.regra);
    assert.equal((await auditorias("PLANO_FINANCEIRO_AUTOMATICO_NAO_CRIADO", x.fechamentoId)).length, 0);
  });
});

test("PIX parcelado com festa a 10 dias: assinatura segue, sem plano, recusa auditada", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx("true", async () => {
    const x = await aguardandoCliente(10, "PIX_PARCELADO");
    await assinarComoCliente(x.contratoId, x.cpf);
    await validarAgora(a);
    const e = await estado(x);
    assert.equal(e.contrato, "ASSINADO");
    assert.equal(e.fechamento, "CONTRATO_ASSINADO");
    assert.equal(e.planos.length, 0);
    const recusa = await auditorias("PLANO_FINANCEIRO_AUTOMATICO_NAO_CRIADO", x.fechamentoId);
    assert.equal(recusa.length, 1);
    assert.equal(recusa[0].ator_tipo, "SISTEMA");
    assert.equal(recusa[0].origem, "PLANO_FINANCEIRO_AUTOMATICO");
    assert.equal(recusa[0].dados_depois.motivo, "PARCELAMENTO_INVIAVEL");
  });
});

test("chave desligada (ausente ou diferente de \"true\"): assinatura não cria plano", { skip: !opt(), timeout: 300_000 }, async () => {
  for (const chave of [undefined, "TRUE"]) {
    await emTx(chave, async () => {
      const x = await aguardandoCliente(130, "PIX_AVISTA");
      await assinarComoCliente(x.contratoId, x.cpf);
      await validarAgora(a);
      const e = await estado(x);
      assert.equal(e.fechamento, "CONTRATO_ASSINADO");
      assert.equal(e.planos.length, 0);
      assert.equal((await auditorias("PLANO_FINANCEIRO_AUTOMATICO_NAO_CRIADO", x.fechamentoId)).length, 0);
    });
  }
});

test("repetição: segunda chamada devolve PAGAMENTO_EXISTENTE e não duplica", { skip: !opt(), timeout: 300_000 }, async () => {
  await emTx("true", async () => {
    const x = await aguardandoCliente(130, "PIX_AVISTA");
    await assinarComoCliente(x.contratoId, x.cpf);
    await validarAgora(a);
    await travarConfiguracaoAgenda(executor(a), x.c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const r = await plano().criarPlanoFinanceiroAutomatico(executor(a) as never, { fechamentoId: x.fechamentoId, dataReferencia: await hojeSp(), gatilho: "ROTINA_LEGADO", autorizacao: "teste-pg" });
    assert.equal(r.criado, false);
    if (!r.criado) assert.equal(r.motivo, "PAGAMENTO_EXISTENTE");
    assert.equal((await estado(x)).planos.length, 1);
  });
});

test("contrato importado de verdade (integração 061, pagamento não conferido) fica fora mesmo chamado direto", { skip: !opt(), timeout: 300_000 }, async (t) => {
  // Só pula se o recurso não existe no modelo (sem a 055d/061 não há como importar).
  const recursos = (await a.query<{ ia: boolean; vinculo: boolean }>(
    "SELECT to_regclass('public.ia_importacoes') IS NOT NULL AS ia, to_regclass('public.contrato_importacoes') IS NOT NULL AS vinculo")).rows[0];
  if (!recursos.ia || !recursos.vinculo) return t.skip("modelo sem a integração de importados (055d/061)");
  const antesImport = process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED;
  process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED = "true";
  try {
    await emTx("true", async () => {
      // Fixture da suíte da 061 (lib/contratos/integracao-importados/integracao.postgres.test.ts): importação real, sem
      // pagamento conferido, então o contrato importado fica ASSINADO e SEM pagamento (o caso que a rotina listaria).
      const s = carregar<Servico>("lib/contratos/integracao-importados/servico.ts");
      const { coreNativo } = carregar<typeof import("../contratos/integracao-importados/composicao.ts")>("lib/contratos/integracao-importados/composicao.ts");
      const c = await cenario(a, 0);
      const ev = { data: dia(50), inicio: "10:00", fim: "13:00" };
      const imp = await importacao(a, c, ev);
      const r = await integrar(s, coreNativo, a, c, imp.id, await comSalaoEscolhido(s, a, c, imp.id, decisoes(c, ev, { situacao: "NAO_CONFERIDO" })));
      await validarAgora(a);
      const linha = (await a.query(`SELECT f.id::text AS fechamento, f.origem_fechamento, c.status FROM contratos c JOIN fechamentos f ON f.id = c.fechamento_id WHERE c.id = $1::uuid`,
        [r.contratoId])).rows[0];
      assert.deepEqual([linha.origem_fechamento, linha.status], ["IMPORTACAO_HISTORICA", "ASSINADO"]);
      const pagamentos = async () => (await a.query(`SELECT count(*)::int AS n FROM pagamentos p JOIN contrato_versoes v ON v.id = p.contrato_versao_id WHERE v.contrato_id = $1::uuid`,
        [r.contratoId])).rows[0].n as number;
      assert.equal(await pagamentos(), 0, "importado sem pagamento conferido: sem plano");
      // As duas marcas do importado: a origem do fechamento e o vínculo em contrato_importacoes (consulta própria).
      assert.equal(await plano().contratoImportado(executor(a) as never, r.contratoId), true);
      const avaliacao = await plano().avaliarPlanoAutomatico(executor(a) as never, linha.fechamento, await hojeSp());
      assert.equal(avaliacao.elegivel, false);
      if (!avaliacao.elegivel) assert.equal(avaliacao.motivo, "CONTRATO_IMPORTADO");

      await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
      const criado = await plano().criarPlanoFinanceiroAutomatico(executor(a) as never, { fechamentoId: linha.fechamento, dataReferencia: await hojeSp(), gatilho: "ROTINA_LEGADO", autorizacao: "teste-pg" });
      assert.deepEqual(criado.criado ? criado : { motivo: criado.motivo, auditada: criado.auditada }, { motivo: "CONTRATO_IMPORTADO", auditada: false });
      await validarAgora(a);
      assert.equal(await pagamentos(), 0);
      assert.equal((await auditorias("PLANO_FINANCEIRO_AUTOMATICO_NAO_CRIADO", linha.fechamento)).length, 0, "fora do escopo não audita");
    });
  } finally {
    if (antesImport === undefined) delete process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED; else process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED = antesImport;
  }
});

/** Sinal da pré-reserva garantido (copiado de lib/contratos/assinatura-papel-cliente.postgres.test.ts, inserirSinal). */
async function inserirSinal(x: Aguardando, sinal: number) {
  const ref = "E12345678202611201234Ab123456789";
  await a.query(`INSERT INTO pre_reserva_aceites
    (empresa_id,fechamento_id,cliente_id,inicio_evento,fim_evento,preco_aceito_centavos,sinal_centavos,recebedor,chave_pix,termos_versao,termos_aceitos)
    SELECT empresa_id,id,cliente_id,(data_evento+horario_inicio) AT TIME ZONE 'America/Sao_Paulo',
    (data_evento+horario_fim) AT TIME ZONE 'America/Sao_Paulo',20000,$2,'Teste','pix@example.test','1','Termos'
    FROM fechamentos WHERE id=$1`, [x.fechamentoId, sinal]);
  await a.query(`INSERT INTO pre_reserva_recebimentos
    (empresa_id,fechamento_id,end_to_end_id,valor_centavos,confirmado_por,sinal_garantido_centavos,confirmado_em,garantia_ate)
    VALUES($1,$2,$3,$4::int,$5,$4::int,clock_timestamp()-interval '26 hours',clock_timestamp()+interval '22 hours')`,
    [x.c.empresa, x.fechamentoId, ref, sinal, x.nativo.representante.usuarioId]);
  return ref;
}

test("validação DIFERIDA recusa a baixa do sinal: assinatura confirmada, recusa auditada, pagamento e baixa desfeitos", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!(await a.query("SELECT to_regclass('public.contrato_assinaturas_papel') IS NOT NULL AS ok")).rows[0].ok) return t.skip("modelo sem a 124");
  if (!(await a.query("SELECT to_regprocedure('pre_reserva_exigir_configuracao()') IS NOT NULL AS ok")).rows[0].ok) return t.skip("modelo sem a 131");
  await emTx("true", async () => {
    const x = await aguardandoCliente(130, "PIX_AVISTA");
    const ref = await inserirSinal(x, 2500);
    // Restrição DIFERIDA só deste teste (desfeita no ROLLBACK): recusa a baixa do sinal no plano. Sem a conferência
    // antecipada ela só dispararia no COMMIT e derrubaria também a assinatura.
    await a.query(`CREATE FUNCTION public.plano_auto_falha_diferida_pg() RETURNS trigger LANGUAGE plpgsql AS $f$
      BEGIN RAISE EXCEPTION 'falha diferida sintetica' USING ERRCODE = '23514'; END $f$`);
    await a.query(`CREATE CONSTRAINT TRIGGER plano_auto_falha_diferida_pg AFTER INSERT ON public.pagamento_recebimentos
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.chave_idempotencia LIKE 'PRE_RESERVA:%') EXECUTE FUNCTION public.plano_auto_falha_diferida_pg()`);
    const dataDeclarada = await hojeSp();
    // Sequência real dos comandos (critério 2, P2 da r2): registra o texto de cada consulta da assinatura.
    const sqls: string[] = [];
    const original = a.query;
    (a as unknown as { query: (...args: unknown[]) => unknown }).query = (...args: unknown[]) => {
      const texto = typeof args[0] === "string" ? args[0] : (args[0] as { text?: unknown } | null)?.text;
      if (typeof texto === "string") sqls.push(texto);
      return (original as unknown as (...x: unknown[]) => unknown).apply(a, args);
    };
    try {
      await papel().registrarAssinaturaPapelCliente(x.versaoId, { chaveIdempotencia: randomUUID(), dataDeclarada }, null, x.nativo.tokenRepresentante,
        { requestId: randomUUID(), ip: null, userAgent: "pg-plano" }, x.c.empresa);
    } finally { a.query = original; }
    // A entrada toma a configuração da agenda; dentro do plano (criação e baixa do sinal) ela só é EXIGIDA (pg_locks).
    const tomaConfiguracao = /pg_advisory_xact_lock(_shared)?\(hashtextextended\('kidmais:agenda-config:'/;
    const inicioPlano = sqls.findIndex((s) => s.trim() === "SAVEPOINT kidmais_plano_financeiro_automatico");
    assert.ok(inicioPlano > 0, "o plano automático rodou");
    assert.ok(sqls.slice(0, inicioPlano).some((s) => tomaConfiguracao.test(s)), "a entrada toma a trava da configuração antes do plano");
    const doPlano = sqls.slice(inicioPlano);
    assert.equal(doPlano.filter((s) => tomaConfiguracao.test(s)).length, 0, "o plano (inclusive a baixa do sinal) não toma a trava de novo");
    assert.ok(doPlano.some((s) => s.includes("INSERT INTO pagamento_recebimentos")), "a baixa do sinal aconteceu");
    assert.ok(doPlano.filter((s) => /FROM pg_locks/.test(s)).length >= 2, "criação e baixa do sinal exigem a trava");
    // O que o COMMIT avaliaria: nada pendente (a restrição de teste não tem mais linha a validar).
    await validarAgora(a);
    const e = await estado(x);
    assert.equal(e.contrato, "ASSINADO", "assinatura confirmada");
    assert.equal(e.fechamento, "CONTRATO_ASSINADO", "fechamento não andou para AGUARDANDO_PAGAMENTO");
    assert.equal(e.planos.length, 0, "pagamento desfeito");
    assert.equal(e.parcelas.length, 0);
    const baixas = (await a.query(`SELECT count(*)::int AS n FROM pagamento_recebimentos WHERE chave_idempotencia = 'PRE_RESERVA:' || $1::text`, [x.contratoId])).rows[0].n;
    assert.equal(baixas, 0, "baixa do sinal desfeita");
    // O sinal segue formalizado como crédito do contrato (parte da assinatura, não do plano).
    const sinal = (await a.query(`SELECT encerramento, contrato_id::text AS contrato FROM pre_reserva_recebimentos WHERE empresa_id = $1::uuid AND end_to_end_id = $2`,
      [x.c.empresa, ref])).rows[0];
    assert.deepEqual({ ...sinal }, { encerramento: "FORMALIZACAO", contrato: x.contratoId });
    const recusa = await auditorias("PLANO_FINANCEIRO_AUTOMATICO_NAO_CRIADO", x.fechamentoId);
    assert.equal(recusa.length, 1);
    assert.equal(recusa[0].dados_depois.motivo, "23514");
    assert.equal(recusa[0].dados_depois.mensagem, "falha diferida sintetica");
    assert.equal(recusa[0].dados_depois.gatilho, "ASSINATURA_PAPEL_CLIENTE");
  });
});

test("papel do cliente com a chave ligada: plano pela data declarada", { skip: !opt(), timeout: 300_000 }, async (t) => {
  if (!(await a.query("SELECT to_regclass('public.contrato_assinaturas_papel') IS NOT NULL AS ok")).rows[0].ok) return t.skip("modelo sem a 124");
  await emTx("true", async () => {
    const x = await aguardandoCliente(130, "PIX_AVISTA");
    // A data declarada não pode ser anterior à liberação do contrato ao cliente (feita agora pela fixture): hoje.
    const declarada = await hojeSp();
    await papel().registrarAssinaturaPapelCliente(x.versaoId, { chaveIdempotencia: randomUUID(), dataDeclarada: declarada }, null, x.nativo.tokenRepresentante,
      { requestId: randomUUID(), ip: null, userAgent: "pg-plano" }, x.c.empresa);
    await validarAgora(a);
    const e = await estado(x);
    assert.equal(e.fechamento, "AGUARDANDO_PAGAMENTO");
    assert.deepEqual(e.parcelas.map((p) => p.vencimento), [new Date(Date.parse(`${declarada}T12:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10)]);
    const criado = await auditorias("PAGAMENTO_CRIADO", e.planos[0].pagamento);
    assert.equal(criado[0].dados_depois.planoAutomatico.gatilho, "ASSINATURA_PAPEL_CLIENTE");
  });
});
