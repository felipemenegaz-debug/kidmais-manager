import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { cenario, representante } from "../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../agenda/trava-configuracao.ts";
import { corrigirAtribuicao, lerAtribuicoesVisiveis, registrarOrigemManual } from "./atribuicao.ts";
import { painelMarketing } from "./metricas.ts";
import { carregarComBanco, cliente, comercial, empresa, executor, pedido, SENHA_FALSA, vincular, type Resposta } from "./harness-postgres.ts";
import { conversaoDoPainel, exigirLeituraConversao, mascararConversaoParaIa } from "./conversao-canais.ts";
import type { TenantComprovado } from "../saas/provar-tenant.ts";
import {
  chaveOrigem, detalheConversaoCampanha, LINHA_TOTAL, resumoConversaoCampanha, SEM_PERMISSAO_FINANCEIRO, type FiltroConversao, type Leitura, type ResumoConversao,
} from "./conversao-campanha.ts";

/**
 * Conversão por campanha (F1, decisões de Felipe de 03/12/2026) no modelo 148, numa transação desfeita no fim.
 * Empresa A = conjunto de aceite da seção 7 (medida desde 01/11/2026, campanhas IG e GG; leitura em 31/01/2027).
 * Empresa B = Hugo, só para isolamento. Empresa C = casos extras (duas festas, parcelas, estorno, só WhatsApp, origem
 * desconhecida, proposta identificada na conversa, sinal da pré-reserva, importado sem data, conversa sem cartão).
 */
const dia = (d: string) => `${d}T12:00:00-03:00`;
const REF = "2027-01-31";

test("conversão por campanha: conjunto de aceite, correção, isolamento, permissão e casos extras", { timeout: 300_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const anterior = process.env.KIDMAIS_DEPLOY_ENV;
  t.after(() => { if (anterior === undefined) delete process.env.KIDMAIS_DEPLOY_ENV; else process.env.KIDMAIS_DEPLOY_ENV = anterior; });
  process.env.KIDMAIS_DEPLOY_ENV = "staging"; // Só o discriminador das conversas sintéticas.
  const c: Client = await conectarDescartavel();
  const tx = executor(c);
  const id = async (sql: string, v: unknown[]) => (await c.query<{ id: string }>(sql, v)).rows[0].id as string;
  const replica = async <T>(fn: () => Promise<T>) => {
    await c.query("SET session_replication_role = replica");
    try { return await fn(); } finally { await c.query("SET session_replication_role = origin"); }
  };
  try {
    await c.query("BEGIN");

    // ---------- fixtures ----------
    const usuario = async (nome: string) => id(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, $2, $3, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id`,
      [`${randomUUID()}@conversao.test`, nome, SENHA_FALSA]);
    const campanha = (e: string, u: string, codigo: string, nome: string, origem: string) => id(`INSERT INTO marketing_campanhas
      (empresa_id, codigo, nome, canal, origem_codigo, inicio, utm_source, utm_medium, criada_por, atualizada_por)
      VALUES ($1::uuid, $2, $3, $4, $4, '2026-10-01', lower($4), 'social', $5::uuid, $5::uuid) RETURNING id::text AS id`, [e, codigo, nome, origem, u]);
    type Base = Awaited<ReturnType<typeof comercial>>;
    let dataEvento = 0;
    const negociacao = (e: string, b: Base, clienteId: string | null, iniciado: string, status = "AGUARDANDO_CONTRATO") => {
      const data = new Date(Date.UTC(2027, 5, 1) + dataEvento++ * 86_400_000).toISOString().slice(0, 10);
      return id(`INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
          categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, status,
          atualizado_em, iniciado_em)
        VALUES ($1::date, '14:00', '18:00', $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, 'PADRAO', 'PADRAO', 50, 50, 4500, 4500, 4500, 'ATENDIMENTO_KIDMAIS', $7::uuid, $8,
          $9::timestamptz, $9::timestamptz) RETURNING id::text AS id`, [data, b.agenda, e, b.pacote, b.tabela, b.preco, clienteId, status, dia(iniciado)]);
    };
    const contato = (e: string, nome: string, telefone: string | null, recebido: string,
      o: { clienteId?: string | null; fechamentoId?: string | null; canal?: string; status?: string; perda?: [string, string] } = {}) =>
      id(`INSERT INTO marketing_contatos (empresa_id, cliente_id, fechamento_id, canal_atendimento, nome, telefone, email, chave_idempotencia, vinculo_cliente, status, recebido_em,
          perda_motivo, perdida_em)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz, $12, $13::timestamptz) RETURNING id::text AS id`,
      [e, o.clienteId ?? null, o.fechamentoId ?? null, o.canal ?? "FORMULARIO_SITE", nome, telefone, telefone ? null : "sem.telefone@conversao.test",
        randomUUID().replace(/-/g, ""), o.clienteId ? "MANUAL" : "SEM_CLIENTE", o.status ?? (o.fechamentoId ? "CONVERTIDO" : "EM_ATENDIMENTO"), dia(recebido),
        o.perda?.[0] ?? null, o.perda ? dia(o.perda[1]) : null]);
    const atribuir = (e: string, alvoTipo: string, alvoId: string, origem: string, campanhaId: string | null, canal: string | null, contatoId: string | null, quando: string) =>
      id(`INSERT INTO marketing_atribuicoes (empresa_id, alvo_tipo, alvo_id, origem_codigo, canal_atendimento, campanha_id, metodo, contato_id, registrado_em)
        VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6::uuid, $7, $8::uuid, $9::timestamptz) RETURNING id::text AS id`,
      [e, alvoTipo, alvoId, origem, canal, campanhaId, origem === "DESCONHECIDA" ? "DESCONHECIDO" : campanhaId ? "CAPTURADO" : "INFORMADO", contatoId, dia(quando)]);
    const contrato = async (fechamentoId: string, valor: number, assinado: string, cancelado: string | null = null) => {
      const ct = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em) VALUES ($1::uuid, 'ASSINADO', $2::timestamptz) RETURNING id::text AS id`, [fechamentoId, dia(assinado)]);
      const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
        VALUES ($1::uuid, 1, 'ASSINADA', $2::jsonb, $3, $4::timestamptz, 1, $5, 'OTP') RETURNING id::text AS id`,
        [ct, JSON.stringify({ comercial: { valorFinalContrato: valor } }), "a".repeat(64), dia(assinado), "c".repeat(64)]);
      const pagamento = await id(`INSERT INTO pagamentos (contrato_versao_id, valor_total_contratado) VALUES ($1::uuid, $2) RETURNING id::text AS id`, [versao, valor]);
      if (cancelado) await c.query(`UPDATE contratos SET status = 'CANCELADO', cancelado_em = $2::timestamptz WHERE id = $1::uuid`, [ct, dia(cancelado)]);
      return { ct, versao, pagamento };
    };
    const receber = (pagamento: string, valor: number, quando: string) => id(`INSERT INTO pagamento_recebimentos (pagamento_id, status, meio_pagamento, valor_bruto, recebido_em, confirmado_em, chave_idempotencia, metadata_provedor)
      VALUES ($1::uuid, 'CONFIRMADO', 'PIX', $2, $3::timestamptz, $3::timestamptz, $4, '{"forma":"PIX"}'::jsonb) RETURNING id::text AS id`, [pagamento, valor, dia(quando), randomUUID()]);
    const devolver = (pagamento: string, ct: string, centavos: number, quando: string) => replica(async () => {
      await c.query(`INSERT INTO pagamento_gestoes (pagamento_id, contrato_id) VALUES ($1::uuid, $2::uuid) ON CONFLICT DO NOTHING`, [pagamento, ct]);
      await c.query(`INSERT INTO pagamento_devolucoes (pagamento_id, reserva_id, evento_solicitacao_id, evento_conclusao_id, estado, valor_centavos, beneficiario_snapshot, motivo,
          devolvido_em, meio_devolucao, observacao_execucao)
        VALUES ($1::uuid, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'CONCLUIDA', $2, '{}'::jsonb, 'Cancelamento sintético', $3::timestamptz, 'PIX', 'Devolvido')`,
      [pagamento, centavos, dia(quando)]);
    });
    const estornar = (recebimento: string, valor: number, quando: string) => replica(() => c.query(`INSERT INTO pagamento_estornos (recebimento_id, parcela_id, valor, status, confirmado_em)
      VALUES ($1::uuid, gen_random_uuid(), $2, 'CONFIRMADO', $3::timestamptz)`, [recebimento, valor, dia(quando)]));
    const propostaFeita = (e: string, responsavel: string, alvo: { contato?: string; fechamento?: string }, quando: string) =>
      c.query(`INSERT INTO oportunidades_acoes (empresa_id, contato_id, fechamento_id, responsavel_id, tipo, data, criada_por, criada_em, encerrada_em, resultado)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Enviar proposta', $5::date, $4::uuid, $6::timestamptz, $6::timestamptz, 'FEITA')`,
      [e, alvo.contato ?? null, alvo.fechamento ?? null, responsavel, quando, dia(quando)]);

    // ---------- Empresa A: conjunto de aceite ----------
    const A = await empresa(c, "Buffet Alfa sintético");
    const gestorA = await usuario("Gestão Alfa");
    const vinculoA = await vincular(c, A, gestorA, "REPRESENTANTE_AUTORIZADO", "Gestão Alfa");
    await travarConfiguracaoAgenda(tx, A, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const bA = await comercial(c, A);
    const IG = await campanha(A, gestorA, "ig-nov", "Instagram Novembro", "INSTAGRAM");
    const GG = await campanha(A, gestorA, "gg-dez", "Google Dezembro", "GOOGLE");
    // Íris: primeiro contato registrado da empresa (medido desde 01/11), por indicação.
    const iris = await contato(A, "Íris Indicação", "11900000009", "2026-11-01");
    await atribuir(A, "CONTATO", iris, "INDICACAO", null, "FORMULARIO_SITE", iris, "2026-11-01");
    // Ana: pedido 12/11 IG; propostas 20/11 e 28/11; contrato 09/12 R$ 8.000; sinal R$ 2.000 em 10/01; 2ª festa: contrato 20/01 R$ 5.000 sem origem.
    const ana = await cliente(c, A, "Ana Aceite", "11900000001");
    const fAna = await negociacao(A, bA, ana, "2026-11-12");
    const kAna = await contato(A, "Ana Aceite", "11900000001", "2026-11-12", { clienteId: ana, fechamentoId: fAna });
    await atribuir(A, "CONTATO", kAna, "INSTAGRAM", IG, "FORMULARIO_SITE", kAna, "2026-11-12");
    const atribAna = await atribuir(A, "FECHAMENTO", fAna, "INSTAGRAM", IG, "FORMULARIO_SITE", kAna, "2026-11-12");
    await propostaFeita(A, gestorA, { fechamento: fAna }, "2026-11-20");
    await propostaFeita(A, gestorA, { fechamento: fAna }, "2026-11-28");
    const ctAna = await contrato(fAna, 8000, "2026-12-09");
    await receber(ctAna.pagamento, 2000, "2027-01-10");
    const fAna2 = await negociacao(A, bA, ana, "2027-01-15");
    await contrato(fAna2, 5000, "2027-01-20");
    // Bruno: pedidos 15/11 (repetido, descartado) e 18/11 IG; proposta 22/11; perdido 30/11 por Preço.
    const bruno = await cliente(c, A, "Bruno Aceite", "11900000002");
    const kBruno1 = await contato(A, "Bruno Aceite", "11900000002", "2026-11-15", { clienteId: bruno, status: "DESCARTADO", perda: ["Outro", "2026-11-18"] });
    await atribuir(A, "CONTATO", kBruno1, "INSTAGRAM", IG, "FORMULARIO_SITE", kBruno1, "2026-11-15");
    const fBruno = await negociacao(A, bA, bruno, "2026-11-18", "RASCUNHO");
    const kBruno2 = await contato(A, "Bruno Aceite", "11900000002", "2026-11-18", { clienteId: bruno, fechamentoId: fBruno });
    await atribuir(A, "CONTATO", kBruno2, "INSTAGRAM", IG, "FORMULARIO_SITE", kBruno2, "2026-11-18");
    await propostaFeita(A, gestorA, { fechamento: fBruno }, "2026-11-22");
    await c.query(`UPDATE fechamentos SET status = 'CANCELADO', perda_motivo = 'Preço', perdida_em = $2::timestamptz WHERE id = $1::uuid`, [fBruno, dia("2026-11-30")]);
    // Carla: pedido 20/11 IG; em aberto.
    const kCarla = await contato(A, "Carla Aceite", "11900000003", "2026-11-20");
    await atribuir(A, "CONTATO", kCarla, "INSTAGRAM", IG, "FORMULARIO_SITE", kCarla, "2026-11-20");
    // Dora: pedido 25/11 IG; contrato 15/12 R$ 6.000 sem registro de proposta; recebeu R$ 1.500 em 16/12; cancelou 20/01; devolução R$ 1.500 em 22/01.
    const dora = await cliente(c, A, "Dora Aceite", "11900000004");
    const fDora = await negociacao(A, bA, dora, "2026-11-25");
    const kDora = await contato(A, "Dora Aceite", "11900000004", "2026-11-25", { clienteId: dora, fechamentoId: fDora });
    await atribuir(A, "CONTATO", kDora, "INSTAGRAM", IG, "FORMULARIO_SITE", kDora, "2026-11-25");
    const ctDora = await contrato(fDora, 6000, "2026-12-15", "2027-01-20");
    await receber(ctDora.pagamento, 1500, "2026-12-16");
    await devolver(ctDora.pagamento, ctDora.ct, 150000, "2027-01-22");
    // Edu: WhatsApp 03/12 sem campanha; contrato 18/12 R$ 7.000; pago R$ 7.000 em 18/12.
    const edu = await cliente(c, A, "Edu Aceite", "11900000005");
    const fEdu = await negociacao(A, bA, edu, "2026-12-03");
    await contato(A, "Edu Aceite", "11900000005", "2026-12-03", { clienteId: edu, fechamentoId: fEdu, canal: "WHATSAPP" });
    const ctEdu = await contrato(fEdu, 7000, "2026-12-18");
    await receber(ctEdu.pagamento, 7000, "2026-12-18");
    // Fábio: pedido 02/12 GG; proposta 05/12; em aberto.
    const kFabio = await contato(A, "Fábio Aceite", "11900000006", "2026-12-02");
    await atribuir(A, "CONTATO", kFabio, "GOOGLE", GG, "FORMULARIO_SITE", kFabio, "2026-12-02");
    await propostaFeita(A, gestorA, { contato: kFabio }, "2026-12-05");
    // Gil: contrato 10/10 R$ 9.000 (antes da medição); parcela R$ 3.000 em 05/12.
    const gil = await cliente(c, A, "Gil Aceite", "11900000007");
    const fGil = await negociacao(A, bA, gil, "2026-10-05");
    const ctGil = await contrato(fGil, 9000, "2026-10-10");
    await receber(ctGil.pagamento, 3000, "2026-12-05");

    // ---------- Empresa B: Hugo (isolamento) ----------
    const B = await empresa(c, "Buffet Beta sintético");
    const gestorB = await usuario("Gestão Beta");
    const vinculoB = await vincular(c, B, gestorB, "REPRESENTANTE_AUTORIZADO", "Gestão Beta");
    await travarConfiguracaoAgenda(tx, B, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const bB = await comercial(c, B);
    const IGB = await campanha(B, gestorB, "ig-nov", "Instagram Novembro", "INSTAGRAM");
    const hugo = await cliente(c, B, "Hugo Outra Empresa", "11900000008");
    const fHugo = await negociacao(B, bB, hugo, "2026-11-12");
    const kHugo = await contato(B, "Hugo Outra Empresa", "11900000008", "2026-11-12", { clienteId: hugo, fechamentoId: fHugo });
    await atribuir(B, "CONTATO", kHugo, "INSTAGRAM", IGB, "FORMULARIO_SITE", kHugo, "2026-11-12");
    const ctHugo = await contrato(fHugo, 50000, "2026-12-09");
    await receber(ctHugo.pagamento, 10000, "2026-12-10");

    /**
     * Relógio determinístico das evidências (rodada 1, P1-5): marco e contrato nascem com o relógio real; aqui ficam
     * na data da assinatura sintética, para a evidência inferida ser datada pelo próprio fato.
     */
    const fixarRelogio = () => replica(async () => {
      await c.query(`UPDATE contratos SET criado_em = assinado_em WHERE assinado_em IS NOT NULL AND criado_em IS DISTINCT FROM assinado_em`);
      await c.query(`UPDATE oportunidades_marcos mc SET ocorrido_em = x.em FROM (SELECT fechamento_id, min(assinado_em) AS em FROM contratos GROUP BY 1) x
        WHERE x.fechamento_id = mc.fechamento_id AND x.em IS NOT NULL`);
    });
    /** Telefones concretos das fixtures (rodada 1, P3-4: o controle antigo terminava na letra "d" e nunca falhava). */
    const TELEFONES = ["11900000001", "11900000002", "11900000003", "11900000004", "11900000005", "11900000006", "11900000007", "11900000008", "11900000009",
      "11911110001", "11911110002", "11911110003", "11911110004", "11911110005", "11911110009",
      "11977770001", "11977770002", "11977770003", "11977770004", "11977770005", "11977770006", "61987654321"];
    const temTelefone = (texto: string) => TELEFONES.some((t) => texto.includes(t) || texto.includes("55" + t));
    assert.equal(/119(0000000|1111000)d/.test(JSON.stringify({ telefone: "11900000001" })), false, "o controle antigo não detectava telefone nenhum");
    assert.equal(temTelefone(JSON.stringify({ telefone: "11900000001" })), true, "o controle novo falha quando o telefone aparece");
    assert.equal(temTelefone(JSON.stringify({ telefone: "5511911110002" })), true);

    await fixarRelogio();

    // ---------- leitura ----------
    const filtro = (e: string, de: string, ate: string, extra: Partial<FiltroConversao> = {}): FiltroConversao =>
      ({ empresaId: e, de, ate, permissoes: { valores: true }, agora: new Date("2027-01-31T20:00:00Z"), ...extra });
    /** Rodada 3 (simplificação 1): a leitura é sempre o estado atual; o relógio injetável (agora) só fixa o "hoje" do teste. */
    const em = (d: string) => new Date(d + "T20:00:00Z");
    const ler = (e: string, de: string, ate: string, extra: Partial<FiltroConversao> = {}) => resumoConversaoCampanha(tx, filtro(e, de, ate, extra));
    const NOV = ["2026-11-01", "2026-11-30"] as const, DEZ = ["2026-12-01", "2026-12-31"] as const, JAN = ["2027-01-01", "2027-01-31"] as const;
    const linha = (r: ResumoConversao, leitura: Leitura, chave: string) => {
      const b = leitura === "SAFRA" ? r.safra : r.movimento;
      return chave === LINHA_TOTAL ? b.total : b.linhas.find((l) => l.chave === chave);
    };
    const qv = (r: ResumoConversao, leitura: Leitura, chave: string, ind: string) => {
      const l = linha(r, leitura, chave);
      return l ? [l.indicadores[ind].quantidade, l.indicadores[ind].valorCentavos] : null;
    };
    const ig = `campanha:${IG}`, gg = `campanha:${GG}`;
    /** Detalhe = resumo em toda linha e indicador; soma das linhas = total para contratos e lançamentos; pessoas únicas no total. */
    const conferirDetalhe = async (r: ResumoConversao, e: string, de: string, ate: string, extra: Partial<FiltroConversao> = {}) => {
      for (const b of [r.safra, r.movimento]) {
        for (const l of [...b.linhas, b.total]) {
          for (const [codigo, ind] of Object.entries(l.indicadores)) {
            const d = await detalheConversaoCampanha(tx, { ...filtro(e, de, ate, extra), leitura: b.leitura, indicador: codigo, linha: l.chave });
            assert.equal(d.itens.length, ind.quantidade, `${b.leitura}/${l.chave}/${codigo}`);
            assert.ok(!temTelefone(JSON.stringify(d)), `${b.leitura}/${l.chave}/${codigo}: telefone no detalhe`);
            for (const i of d.itens) if (i.tipo === "PESSOA") assert.match(i.id, /^(cliente|pessoa):/);
            assert.deepEqual(d.valorCentavos, ind.valorCentavos, `${b.leitura}/${l.chave}/${codigo} valor`);
            if (typeof ind.valorCentavos === "number") {
              assert.equal(d.itens.reduce((s, i) => s + (i.valorCentavos as number ?? 0), 0), ind.valorCentavos, `${b.leitura}/${l.chave}/${codigo} soma`);
            }
          }
        }
        // Partição da safra (rodada 1, P1-6): assinaram + em aberto + perdidas = contatos, em cada linha e no total.
        if (b.leitura === "SAFRA") for (const l of [...b.linhas, b.total]) {
          const q = (c0: string) => l.indicadores[c0].quantidade;
          assert.equal(q("assinaram") + q("emAberto") + q("perdidas"), q("contatos"), `partição em ${l.chave}`);
        }
        for (const [codigo, ind] of Object.entries(b.total.indicadores)) {
          const soma = b.linhas.reduce((s, l) => s + l.indicadores[codigo].quantidade, 0);
          if (ind.unidade === "PESSOA") assert.ok(soma >= ind.quantidade, `${b.leitura}/${codigo}: pessoa conta uma vez no total`);
          else assert.equal(soma, ind.quantidade, `${b.leitura}/${codigo}: soma das linhas = total`);
          if (typeof ind.valorCentavos === "number") assert.equal(b.linhas.reduce((s, l) => s + (l.indicadores[codigo].valorCentavos as number ?? 0), 0), ind.valorCentavos);
        }
      }
    };

    await t.test("safra de novembro, IG: 5 pedidos, 4 pessoas, propostas, contratos, perdas, valores", async () => {
      const r = await ler(A, ...NOV);
      assert.equal(r.medidoDesde, "2026-11-01");
      assert.equal(r.universo, "contatos registrados");
      assert.equal(r.safra.total.tipo, "TOTAL");
      const l = linha(r, "SAFRA", ig)!;
      const n = (c0: string) => l.indicadores[c0].quantidade;
      assert.deepEqual([n("pedidos"), n("contatos"), n("proposta"), n("propostaRegistrada"), n("propostaInferidaPelaEtapa"), n("propostaIdentificadaNaConversa")], [5, 4, 3, 2, 1, 0]);
      assert.deepEqual([n("assinaram"), n("cancelaram"), n("perdidas"), n("emAberto")], [2, 1, 1, 1]);
      // Base pequena (abaixo de 10): só "n de d", valor null em todos os canais.
      assert.deepEqual(l.taxas!.contatoProposta, { numerador: 3, denominador: 4, valor: null, semDados: false, basePequena: true });
      assert.deepEqual(l.taxas!.contatoContrato, { numerador: 2, denominador: 4, valor: null, semDados: false, basePequena: true });
      assert.deepEqual(l.taxas!.propostaContrato, { numerador: 2, denominador: 3, valor: null, semDados: false, basePequena: true });
      assert.deepEqual(qv(r, "SAFRA", ig, "contratos"), [2, 1_400_000]);
      assert.deepEqual(qv(r, "SAFRA", ig, "cancelamentos"), [1, 600_000]);
      assert.equal(l.indicadores.recebidoLiquido.valorCentavos, 200_000);
      const perdida = await detalheConversaoCampanha(tx, { ...filtro(A, ...NOV), leitura: "SAFRA", indicador: "perdidas", linha: ig });
      assert.deepEqual(perdida.itens.map((i) => [i.nome, i.motivo]), [["Bruno Aceite", "Preço"]]);
      assert.deepEqual(l.porOndeChegou, ["FORMULARIO_SITE"]);
      assert.equal(linha(r, "SAFRA", chaveOrigem("INDICACAO"))!.indicadores.contatos.quantidade, 1, "indicação em linha própria");
      await conferirDetalhe(r, A, ...NOV);
    });

    await t.test("rodada 1 (P1-5, P1-6): referência antes e depois na mesma safra; partição por pessoa", async () => {
      await fixarRelogio();
      const antes = linha(await ler(A, ...NOV, { agora: em("2026-11-30") }), "SAFRA", ig)!;
      const depois = linha(await ler(A, ...NOV), "SAFRA", ig)!;
      const n = (l: typeof antes, c0: string) => l.indicadores[c0].quantidade;
      const props = (l: typeof antes) => ["proposta", "propostaRegistrada", "propostaIdentificadaNaConversa", "propostaInferidaPelaEtapa"].map((c0) => n(l, c0));
      const desfecho = (l: typeof antes) => ["assinaram", "emAberto", "perdidas"].map((c0) => n(l, c0));
      // Antes (30/11): só as propostas FEITAS de Ana (20/11) e Bruno (22/11); o contrato da Dora (15/12) ainda não existia.
      assert.deepEqual(props(antes), [2, 2, 0, 0]);
      assert.deepEqual(desfecho(antes), [0, 3, 1], "ninguém assinou até 30/11; Bruno perdeu em 30/11");
      assert.deepEqual(props(depois), [3, 2, 0, 1]);
      assert.deepEqual(desfecho(depois), [2, 1, 1]);
      for (const l of [antes, depois]) assert.equal(desfecho(l).reduce((s, x) => s + x, 0), n(l, "contatos"), "assinaram + em aberto + perdidas = contatos");
      const doraAntes = await detalheConversaoCampanha(tx, { ...filtro(A, ...NOV, { agora: em("2026-11-30") }), leitura: "SAFRA", indicador: "propostaInferidaPelaEtapa", linha: ig });
      assert.equal(doraAntes.itens.length, 0);
      const doraDepois = await detalheConversaoCampanha(tx, { ...filtro(A, ...NOV), leitura: "SAFRA", indicador: "proposta", linha: ig });
      assert.deepEqual(doraDepois.itens.map((i) => [i.nome, i.data, i.nivel]),
        [["Dora Aceite", null, "INFERIDA_PELA_ETAPA"], ["Ana Aceite", "2026-11-20", "REGISTRADA"], ["Bruno Aceite", "2026-11-22", "REGISTRADA"]],
        "data = primeira evidência datada; só inferida fica sem data (P2-a)");
      // Movimento: a proposta inferida não tem data de envio e não entra em mês nenhum.
      assert.deepEqual(qv(await ler(A, ...DEZ), "MOVIMENTO", ig, "propostas"), [0, undefined]);
    });

    await t.test("movimento de dezembro: 3 contratos R$ 21.000 e recebido R$ 11.500 por linha", async () => {
      const r = await ler(A, ...DEZ);
      assert.deepEqual(qv(r, "MOVIMENTO", LINHA_TOTAL, "contratos"), [3, 2_100_000]);
      assert.deepEqual(qv(r, "MOVIMENTO", ig, "contratos"), [2, 1_400_000]);
      assert.deepEqual(qv(r, "MOVIMENTO", "desconhecida", "contratos"), [1, 700_000], "Edu: só WhatsApp, sem campanha");
      assert.deepEqual(linha(r, "MOVIMENTO", "desconhecida")!.porOndeChegou, ["WHATSAPP"]);
      assert.deepEqual(qv(r, "MOVIMENTO", gg, "contratos"), [0, 0], "GG aparece pela proposta do Fábio, sem contrato");
      assert.deepEqual(qv(r, "MOVIMENTO", LINHA_TOTAL, "recebidoLiquido"), [3, 1_150_000]);
      assert.equal(linha(r, "MOVIMENTO", ig)!.indicadores.recebidoLiquido.valorCentavos, 150_000);
      assert.equal(linha(r, "MOVIMENTO", "desconhecida")!.indicadores.recebidoLiquido.valorCentavos, 700_000);
      assert.equal(linha(r, "MOVIMENTO", "anterior")!.indicadores.recebidoLiquido.valorCentavos, 300_000);
      assert.equal(linha(r, "MOVIMENTO", "anterior")!.indicadores.contratos.quantidade, 0, "contrato do Gil é de outubro");
      assert.deepEqual(r.cobertura.motivos.find((m) => m.codigo === "ANTERIOR_A_MEDICAO")!.quantidade, 1);
      assert.equal(r.correcoesDepoisDoPeriodo.quantidade, 0);
      await conferirDetalhe(r, A, ...DEZ);
    });

    await t.test("movimento de janeiro: contrato da 2ª festa sem origem; cancelamento e devolução na IG", async () => {
      const r = await ler(A, ...JAN);
      assert.deepEqual(qv(r, "MOVIMENTO", LINHA_TOTAL, "contratos"), [1, 500_000]);
      assert.deepEqual(qv(r, "MOVIMENTO", "nao_registrada", "contratos"), [1, 500_000]);
      assert.deepEqual(qv(r, "MOVIMENTO", ig, "cancelamentos"), [1, 600_000]);
      assert.deepEqual(qv(r, "MOVIMENTO", ig, "recebidoLiquido"), [2, 50_000]);
      assert.deepEqual(qv(r, "MOVIMENTO", ig, "devolucoes"), [1, 150_000]);
      await conferirDetalhe(r, A, ...JAN);
    });

    await t.test("dezembro relido depois do cancelamento: igual", async () => {
      const antes = await ler(A, ...DEZ, { agora: em("2026-12-31") });
      const depois = await ler(A, ...DEZ);
      assert.deepEqual(depois.movimento, antes.movimento);
    });

    await t.test("safra de dezembro GG: 0 de 1; safra de janeiro GG: sem dados", async () => {
      const dez = linha(await ler(A, ...DEZ), "SAFRA", gg)!;
      assert.deepEqual(dez.taxas!.contatoContrato, { numerador: 0, denominador: 1, valor: null, semDados: false, basePequena: true });
      const jan = await ler(A, ...JAN);
      assert.equal(linha(jan, "SAFRA", gg), undefined);
      assert.equal(jan.safra.total.taxas!.contatoContrato.semDados, true);
      assert.equal(jan.safra.total.taxas!.contatoContrato.valor, null);
    });

    await t.test("Empresa B não aparece; B lê só o Hugo", async () => {
      for (const [de, ate] of [NOV, DEZ, JAN]) {
        const r = await ler(A, de, ate);
        const nomes = await Promise.all(["contratos", "recebidoLiquido"].map((ind) =>
          detalheConversaoCampanha(tx, { ...filtro(A, de, ate), leitura: "MOVIMENTO", indicador: ind, linha: LINHA_TOTAL })));
        assert.ok(nomes.flatMap((d) => d.itens).every((i) => i.nome !== "Hugo Outra Empresa"));
        assert.ok(r.movimento.linhas.every((l) => l.campanhaId !== IGB));
      }
      const rb = await ler(B, ...DEZ);
      assert.deepEqual(qv(rb, "MOVIMENTO", LINHA_TOTAL, "contratos"), [1, 5_000_000]);
      assert.deepEqual(rb.movimento.linhas.map((l) => l.chave), [`campanha:${IGB}`]);
    });

    await t.test("sem permissão financeira: quantidades iguais, valores indisponíveis no resumo e no detalhe", async () => {
      const r = await ler(A, ...DEZ, { permissoes: { valores: false } });
      assert.deepEqual(qv(r, "MOVIMENTO", LINHA_TOTAL, "contratos"), [3, SEM_PERMISSAO_FINANCEIRO]);
      assert.deepEqual(r.permissoes, { valores: false });
      const d = await detalheConversaoCampanha(tx, { ...filtro(A, ...DEZ, { permissoes: { valores: false } }), leitura: "MOVIMENTO", indicador: "contratos", linha: LINHA_TOTAL });
      assert.equal(d.itens.length, 3);
      assert.ok(d.itens.every((i) => i.valorCentavos === SEM_PERMISSAO_FINANCEIRO));
      await conferirDetalhe(r, A, ...DEZ, { permissoes: { valores: false } });
    });

    /** Painel atual (metricas.ts): as mesmas regras corrigidas em 03/12/2026, para não divergir do módulo novo. */
    const painelLinha = async (e: string, de: string, ate: string, campanhaId: string | null, origem: string | null = null) =>
      (await painelMarketing(tx, e, { de, ate, unidadeId: null, agora: em(REF) })).linhas.find((l) => (campanhaId ? l.campanhaId === campanhaId : !l.campanhaId && l.origemCodigo === origem));

    await t.test("painel atual: contrato cancelado depois fica no mês da assinatura; só WhatsApp sem atribuição é DESCONHECIDA", async () => {
      assert.equal((await painelLinha(A, ...DEZ, IG))!.contratos, 2, "Ana e Dora (Dora cancelou em janeiro e continua em dezembro)");
      assert.equal((await painelLinha(A, ...JAN, IG))!.cancelamentos, 1, "o cancelamento da Dora conta em janeiro");
      const desconhecida = await painelLinha(A, ...DEZ, null, "DESCONHECIDA");
      assert.deepEqual([desconhecida?.contatos, desconhecida?.contratos], [1, 1], "Edu: contato e contrato na mesma linha");
    });

    await t.test("Ana corrigida para GG em fevereiro: todos os períodos reapresentados, trilha da correção", async () => {
      await corrigirAtribuicao(tx, A, { alvoTipo: "FECHAMENTO", alvoId: fAna, origemCodigo: "GOOGLE", campanhaId: GG, metodo: "INFORMADO", canalAtendimento: "FORMULARIO_SITE",
        contatoId: kAna, registradoPor: gestorA, motivo: "Cliente contou que veio pelo Google", idEsperado: atribAna });
      // A correção acontece "em fevereiro": data da troca levada para 10/02/2027 (o relógio do teste é o de hoje).
      await replica(() => c.query(`UPDATE marketing_atribuicoes SET registrado_em = CASE WHEN id = $1::uuid THEN registrado_em ELSE $2::timestamptz END,
          substituida_em = CASE WHEN id = $1::uuid THEN $2::timestamptz END
        WHERE id = $1::uuid OR substitui_id = $1::uuid`, [atribAna, dia("2027-02-10")]));
      const dez = await ler(A, ...DEZ, { agora: em("2027-02-28") });
      assert.deepEqual(qv(dez, "MOVIMENTO", LINHA_TOTAL, "contratos"), [3, 2_100_000]);
      assert.deepEqual(qv(dez, "MOVIMENTO", ig, "contratos"), [1, 600_000]);
      assert.deepEqual(qv(dez, "MOVIMENTO", gg, "contratos"), [1, 800_000]);
      assert.equal(dez.correcoesDepoisDoPeriodo.quantidade, 1);
      const [corr] = dez.correcoesDepoisDoPeriodo.itens;
      assert.deepEqual([corr.alvoTipo, corr.data, corr.anterior.campanhaNome, corr.nova.campanhaNome, corr.motivo, corr.autor],
        ["FECHAMENTO", "2027-02-10", "Instagram Novembro", "Google Dezembro", "Cliente contou que veio pelo Google", "Gestão Alfa"]);
      const nov = await ler(A, ...NOV, { agora: em("2027-02-28") });
      assert.equal(linha(nov, "SAFRA", ig)!.indicadores.contatos.quantidade, 3);
      assert.equal(linha(nov, "SAFRA", gg)!.indicadores.contatos.quantidade, 1);
      assert.equal(nov.safra.total.indicadores.contatos.quantidade, 5, "Ana, Bruno, Carla, Dora e Íris: o total não muda");
      await conferirDetalhe(nov, A, ...NOV, { agora: em("2027-02-28") });
      // Painel atual: o contato da Ana segue a negociação corrigida (atribuição do próprio contato continua IG).
      assert.deepEqual([(await painelLinha(A, ...NOV, IG))!.contatos, (await painelLinha(A, ...NOV, GG))?.contatos], [4, 1]);
      assert.equal((await painelLinha(A, ...DEZ, GG))!.contratos, 1, "contrato da Ana na mesma campanha do contato");
      const fev = await ler(A, "2027-02-01", "2027-02-28", { agora: em("2027-02-28") });
      assert.equal(fev.correcoesDepoisDoPeriodo.quantidade, 0, "correção dentro do período não é posterior a ele");
    });

    // ---------- Empresa C: casos extras ----------
    const cC = await cenario(c, 0);
    const C = cC.empresa;
    const gestorC = await representante(c, cC);
    await travarConfiguracaoAgenda(tx, C, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const bC = await comercial(c, C);
    // Lia: duas festas no mês (uma pessoa, dois contratos), parcelas em meses diferentes e estorno em dezembro.
    const lia = await cliente(c, C, "Lia Duas Festas", "11911110001");
    const fLia1 = await negociacao(C, bC, lia, "2026-11-01");
    const kLia1 = await contato(C, "Lia Duas Festas", "11911110001", "2026-11-01", { clienteId: lia, fechamentoId: fLia1 });
    await atribuir(C, "CONTATO", kLia1, "INDICACAO", null, "FORMULARIO_SITE", kLia1, "2026-11-01");
    const fLia2 = await negociacao(C, bC, lia, "2026-11-20");
    const kLia2 = await contato(C, "Lia Duas Festas", "11911110001", "2026-11-20", { clienteId: lia, fechamentoId: fLia2 });
    await atribuir(C, "CONTATO", kLia2, "INDICACAO", null, "FORMULARIO_SITE", kLia2, "2026-11-20");
    const ctLia1 = await contrato(fLia1, 1000, "2026-11-10");
    await contrato(fLia2, 2000, "2026-11-25");
    const parcelaNov = await receber(ctLia1.pagamento, 500, "2026-11-10");
    await receber(ctLia1.pagamento, 500, "2026-12-10");
    await estornar(parcelaNov, 200, "2026-12-12");
    // Mel: só WhatsApp, sem cliente e sem atribuição; proposta identificada na conversa.
    const kMel = await contato(C, "Mel WhatsApp", "11911110002", "2026-11-06", { canal: "WHATSAPP" });
    const cvMel = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato) VALUES ($1::uuid, 'staging', '5511911110002') RETURNING id::text AS id`, [C]);
    await c.query(`INSERT INTO whatsapp_atendimento_oportunidades (empresa_id, ambiente, contato_id, conversa_id) VALUES ($1::uuid, 'staging', $2::uuid, $3::uuid)`, [C, kMel, cvMel]);
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens (empresa_id, ambiente, conversa_id, direcao, texto, estado, versao_conversa, criada_em, autor_usuario_id)
      VALUES ($1::uuid, 'staging', $2::uuid, 'SAIDA', 'Segue a proposta da festa.', 'ENTREGUE', 0, $3::timestamptz, $4::uuid)`, [C, cvMel, dia("2026-11-08"), gestorC.usuarioId]);
    // Nina: origem informada como desconhecida.
    const kNina = await contato(C, "Nina Desconhecida", "11911110003", "2026-11-07");
    await atribuir(C, "CONTATO", kNina, "DESCONHECIDA", null, "FORMULARIO_SITE", kNina, "2026-11-07");
    // Otto: sinal Pix da pré-reserva conferido em 10/11, sem contrato; garantia até 15/12 (rodada 2: data fixa, não o relógio).
    const otto = await cliente(c, C, "Otto Sinal", "11911110004");
    const fOtto = await negociacao(C, bC, otto, "2026-11-09");
    await contato(C, "Otto Sinal", "11911110004", "2026-11-09", { clienteId: otto, fechamentoId: fOtto });
    const evento = (await c.query<{ d: string }>(`SELECT data_evento::text AS d FROM fechamentos WHERE id = $1::uuid`, [fOtto])).rows[0].d;
    await c.query(`INSERT INTO pre_reserva_aceites (empresa_id, fechamento_id, cliente_id, inicio_evento, fim_evento, preco_aceito_centavos, sinal_centavos, recebedor, chave_pix, termos_versao, termos_aceitos)
      VALUES ($1::uuid, $2::uuid, $3::uuid, ($4::date + time '18:00') AT TIME ZONE 'UTC', ($4::date + time '21:00') AT TIME ZONE 'UTC', 25000, 10000, 'Teste', 'pix@example.test', '1', 'Teste')`,
    [C, fOtto, otto, evento]);
    await c.query(`INSERT INTO pre_reserva_recebimentos (empresa_id, fechamento_id, end_to_end_id, valor_centavos, confirmado_por, confirmado_em, sinal_garantido_centavos, garantia_ate)
      VALUES ($1::uuid, $2::uuid, 'E12345678202612030000Ab123456789', 10000, $3::uuid, $4::timestamptz, 10000, $5::timestamptz)`, [C, fOtto, gestorC.usuarioId, dia("2026-11-10"), dia("2026-12-15")]);
    // Paulo: contrato importado (sem data de assinatura confiável): só na lacuna, a partir da integração (02/12).
    const paulo = await cliente(c, C, "Paulo Importado", "11911110005");
    const fPaulo = await negociacao(C, bC, paulo, "2026-11-11");
    await contato(C, "Paulo Importado", "11911110005", "2026-11-11", { clienteId: paulo, fechamentoId: fPaulo });
    const ctPaulo = await contrato(fPaulo, 3000, "2026-11-12");
    await replica(() => c.query(`INSERT INTO contrato_importacoes (empresa_id, importacao_id, cliente_id, fechamento_id, contrato_id, contrato_versao_id, documento_original_id, documento_sha256,
        situacao_contrato, financeiro_declarado, agenda_a_partir_de, data_evento, horario_inicio, horario_fim, decisoes, declaracao, chave_idempotencia, payload_hash,
        conferido_por, conferido_papel, conferido_em, request_id)
      VALUES ($1::uuid, gen_random_uuid(), $2::uuid, $3::uuid, $4::uuid, $5::uuid, gen_random_uuid(), repeat('a', 64), 'VIGENTE', 'CONFERIDO', '2026-11-12', '2027-06-01', '14:00', '18:00',
        '{}'::jsonb, 'Declaração sintética de importação', gen_random_uuid(), repeat('b', 64), $6::uuid, 'REPRESENTANTE_AUTORIZADO', $7::timestamptz, gen_random_uuid())`,
    [C, paulo, fPaulo, ctPaulo.ct, ctPaulo.versao, gestorC.usuarioId, dia("2026-12-02")]));
    // Conversa do WhatsApp sem cartão com mensagem recebida em novembro.
    const cvSolta = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato) VALUES ($1::uuid, 'staging', '5511911110009') RETURNING id::text AS id`, [C]);
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens (empresa_id, ambiente, conversa_id, direcao, externa_id, estado, versao_conversa, criada_em)
      VALUES ($1::uuid, 'staging', $2::uuid, 'ENTRADA', 'solta', 'PROCESSADA', 0, $3::timestamptz)`, [C, cvSolta, dia("2026-11-15")]);

    await fixarRelogio();

    await t.test("extras: duas festas, parcelas, estorno, só WhatsApp, desconhecida, conversa, sinal, importado, cobertura", async () => {
      const nov = await ler(C, ...NOV);
      const indicacao = linha(nov, "SAFRA", chaveOrigem("INDICACAO"))!;
      assert.deepEqual([indicacao.indicadores.pedidos.quantidade, indicacao.indicadores.contatos.quantidade, indicacao.indicadores.contratos.quantidade], [2, 1, 2], "Lia: uma pessoa, dois contratos");
      assert.equal(indicacao.indicadores.contratos.valorCentavos, 300_000);
      assert.equal(indicacao.indicadores.recebidoLiquido.valorCentavos, 80_000, "500 + 500 − 200 até a referência");
      const desconhecida = linha(nov, "SAFRA", "desconhecida")!;
      assert.equal(desconhecida.indicadores.contatos.quantidade, 2, "Mel (só WhatsApp) e Nina (informada desconhecida)");
      assert.deepEqual(desconhecida.porOndeChegou, ["FORMULARIO_SITE", "WHATSAPP"]);
      assert.equal(desconhecida.indicadores.propostaIdentificadaNaConversa.quantidade, 1);
      assert.deepEqual(qv(nov, "MOVIMENTO", "desconhecida", "propostas"), [1, undefined]);
      // Rodada 2 (classe 4): o sinal parte da confirmação do Pix (10/11) e é classificado pela situação NA referência:
      // em garantia até 15/12 conta; na mesma leitura com referência depois do vencimento (a devolver), não conta.
      assert.deepEqual(qv(await ler(C, ...NOV, { agora: em("2026-12-10") }), "MOVIMENTO", LINHA_TOTAL, "recebidoSemContratoVinculado"), [1, 10_000], "antes do vencimento");
      assert.equal(qv(nov, "MOVIMENTO", LINHA_TOTAL, "recebidoSemContratoVinculado")![0], 0, "referência 31/01: garantia vencida em 15/12, a devolver");
      assert.equal(qv(await ler(C, ...NOV, { agora: em("2026-12-15") }), "MOVIMENTO", LINHA_TOTAL, "recebidoSemContratoVinculado")![0], 0, "vence às 12:00 de 15/12: fim do dia já vencido");
      assert.equal(qv(await ler(C, "2026-10-01", "2026-10-31", { agora: em("2026-12-10") }), "MOVIMENTO", LINHA_TOTAL, "recebidoSemContratoVinculado")?.[0] ?? 0, 0, "antes da confirmação do Pix, nada");
      // Rodada 2 (classe 3): o importado só existe a partir da integração (02/12): com referência 30/11 não há lacuna.
      const novAntesDaIntegracao = await ler(C, ...NOV, { agora: em("2026-11-30") });
      assert.equal(novAntesDaIntegracao.lacunas.semDataDeAssinatura.quantidade, 0, "antes da integração");
      assert.deepEqual(qv(novAntesDaIntegracao, "MOVIMENTO", LINHA_TOTAL, "contratos"), [2, 300_000]);
      assert.deepEqual(qv(nov, "MOVIMENTO", LINHA_TOTAL, "recebimentos"), [1, 50_000], "o sinal fica fora do recebido");
      assert.deepEqual(qv(nov, "MOVIMENTO", LINHA_TOTAL, "contratos"), [2, 300_000], "o importado não entra");
      assert.equal(nov.lacunas.semDataDeAssinatura.quantidade, 1);
      assert.deepEqual(nov.lacunas.semDataDeAssinatura.itens.map((i) => [i.nome, i.valorCentavos]), [["Paulo Importado", 300_000]]);
      // Rodada 1 (P2-f): proposta só inferida conta como cobertura parcial (quantidade) e o histórico sem evidência é não mensurável (null).
      const soInferidas = nov.safra.total.indicadores.propostaInferidaPelaEtapa.quantidade;
      assert.ok(soInferidas >= 1, "Lia assinou sem registro de proposta");
      assert.deepEqual(nov.cobertura.motivos.map((m) => [m.codigo, m.quantidade]),
        [["CONVERSAS_WHATSAPP_SEM_CARTAO", 1], ["ANTERIOR_A_MEDICAO", 0], ["SEM_DATA_DE_ASSINATURA", 1], ["PROPOSTA_SO_INFERIDA", soInferidas], ["PROPOSTA_HISTORICO_SEM_EVIDENCIA", null],
          ["PERDA_SEM_DATA", 0]]);
      assert.equal(nov.cobertura.parcial, true);
      const painelNov = await painelMarketing(tx, C, { de: NOV[0], ate: NOV[1], unidadeId: null, agora: em(REF) });
      assert.equal(painelNov.total.contratos, 2, "painel atual: o importado não entra em período nenhum");
      await conferirDetalhe(nov, C, ...NOV);
      const dez = await ler(C, ...DEZ);
      assert.deepEqual([qv(dez, "MOVIMENTO", LINHA_TOTAL, "recebimentos"), qv(dez, "MOVIMENTO", LINHA_TOTAL, "estornos"), qv(dez, "MOVIMENTO", LINHA_TOTAL, "recebidoLiquido")],
        [[1, 50_000], [1, 20_000], [2, 30_000]]);
      await conferirDetalhe(dez, C, ...DEZ);
      const semAmbiente = await (async () => { delete process.env.KIDMAIS_DEPLOY_ENV; try { return await ler(C, ...NOV); } finally { process.env.KIDMAIS_DEPLOY_ENV = "staging"; } })();
      assert.equal(semAmbiente.cobertura.motivos[0].quantidade, null, "sem ambiente a conversa sem cartão não é mensurável");
    });


    await t.test("paridade F2: painel e MCP devolvem o mesmo JSON; permissões e isolamento nos dois canais", async (tt) => {
      // Relógio fixo para os dois canais (a rota real usa new Date()): só o Date é dublado.
      const AGORA = new Date("2027-01-31T20:00:00Z");
      tt.mock.timers.enable({ apis: ["Date"], now: AGORA.getTime() });
      const tenantDe = (e: string, membershipId: string, usuarioId: string, papelAtual: string): TenantComprovado =>
        ({ empresaComprovada: e, membershipId, usuarioId, papelAtual });
      const gestaoA = tenantDe(A, vinculoA.membership, gestorA, "REPRESENTANTE_AUTORIZADO");
      const gestaoB = tenantDe(B, vinculoB.membership, gestorB, "REPRESENTANTE_AUTORIZADO");
      type Pedido = { de: string; ate: string; leitura?: Leitura; indicador?: string; linha?: string; unidadeId?: string; empresaId?: string };
      type Sessao = typeof vinculoA.sessao;
      const json = (v: unknown) => JSON.parse(JSON.stringify(v));
      // Módulos do MCP carregados como em followup.postgres.test.ts.
      const cache = new Map();
      const { registrarConversao } = carregarComBanco("lib/integracoes/mcp/conversao.ts", c, () => null, {}, cache) as typeof import("../integracoes/mcp/conversao.ts");
      const { conversaoNoTenant } = carregarComBanco("lib/integracoes/mcp/conversao-tenant.ts", c, () => null, {}, cache) as typeof import("../integracoes/mcp/conversao-tenant.ts");
      // Painel: a rota real (sessão → tenant → plano → MARKETING_VISUALIZAR → conversaoDoPainel).
      type Rota = { GET: (r: unknown) => Promise<Resposta> };
      const rota = (sessao: Sessao, detalhe: boolean) =>
        carregarComBanco("app/api/admin/marketing/conversao/" + (detalhe ? "detalhe/" : "") + "route.ts", c, () => sessao) as Rota;
      const painelHttp = async (sessao: Sessao, p: Pedido) => {
        const r = await rota(sessao, Boolean(p.leitura)).GET(pedido("http://127.0.0.1:3000/api/admin/marketing/conversao?" + new URLSearchParams(p)));
        const j = await r.json();
        return { status: r.status, codigo: j.codigo, data: j.data };
      };
      const painel = async (sessao: Sessao, p: Pedido) => {
        const r = await painelHttp(sessao, p);
        assert.equal(r.status, 200, JSON.stringify(r));
        return json(r.data);
      };
      // MCP: o handler real de registrarConversao, com a dependência real (conversaoNoTenant) e o relógio fixo.
      const mcp = async (tenant: TenantComprovado, p: Pedido, escopos: string[]) => {
        const ferramentas: Record<string, (input: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>> = {};
        const servidor = { registerTool: (nome: string, _def: unknown, h: (input: unknown) => Promise<never>) => { ferramentas[nome] = h; } };
        const eventos: unknown[] = [];
        const deps = {
          env: { MCP_ENABLED: "true", INTELIGENCIA_ENABLED: "true", MCP_TENANT_ALLOWLIST: tenant.empresaComprovada },
          withTenantTransaction: (_s: unknown, _e: string, fn: (tx: unknown, tenant: TenantComprovado) => Promise<unknown>) => fn(tx, tenant),
          concessaoVigente: async () => true, leituraComercialPermitida: async () => true,
          conversao: conversaoNoTenant, agora: () => new Date(), registrar: (e: unknown) => eventos.push(e),
        };
        registrarConversao(servidor as never, { concessaoId: randomUUID(), usuarioId: tenant.usuarioId, empresaId: tenant.empresaComprovada, clientId: "cliente-sintetico",
          escopos: escopos as never, papel: "REPRESENTANTE_AUTORIZADO" }, deps as never);
        const nome = p.leitura ? "iafest_detalhar_conversao_campanhas" : "iafest_consultar_conversao_campanhas";
        if (!ferramentas[nome]) return { ausente: true };
        const r = await ferramentas[nome](p);
        assert.equal(eventos.length, 1, "evento auditado");
        return r.isError ? { erro: r.content[0].text } : JSON.parse(r.content[0].text);
      };
      const TODOS = ["oportunidades:read", "financeiro:read"];
      const pedidos: Pedido[] = [
        { de: NOV[0], ate: NOV[1] }, { de: DEZ[0], ate: DEZ[1] },
        { de: DEZ[0], ate: DEZ[1], leitura: "MOVIMENTO", indicador: "contratos", linha: LINHA_TOTAL },
        { de: NOV[0], ate: NOV[1], leitura: "SAFRA", indicador: "contatos", linha: ig },
        { de: NOV[0], ate: NOV[1], leitura: "SAFRA", indicador: "recebidoLiquido", linha: ig },
        { de: JAN[0], ate: JAN[1], leitura: "MOVIMENTO", indicador: "cancelamentos", linha: LINHA_TOTAL },
        // Simplificação 3: a chave opaca da origem (origem:<hash>) é a mesma nos dois canais.
        { de: NOV[0], ate: NOV[1], leitura: "SAFRA", indicador: "contatos", linha: chaveOrigem("INDICACAO") },
      ];
      const nomeDe = (p: Pedido) => [p.de, p.leitura ?? "RESUMO", p.indicador, p.linha].join("/");
      for (const p of pedidos) {
        const daTela = await painel(vinculoA.sessao, p);
        assert.equal(daTela.lidoEm, AGORA.toISOString(), nomeDe(p) + ": relógio fixo");
        assert.deepEqual(await mcp(gestaoA, p, TODOS), json(mascararConversaoParaIa(daTela)), nomeDe(p) + ": MCP = mascarador(painel)");
        assert.equal(daTela.permissoes.valores, true);
        assert.ok(!temTelefone(JSON.stringify(daTela)), nomeDe(p) + ": nenhum telefone");
        assert.ok(!JSON.stringify(daTela).includes("Hugo"), nomeDe(p) + ": nada da empresa B");
      }
      const contratosDez = await painel(vinculoA.sessao, pedidos[2]);
      assert.deepEqual([contratosDez.quantidade, contratosDez.valorCentavos], [3, 2_100_000], "um detalhe com valor: Ana, Dora e Edu em dezembro");
      assert.equal(contratosDez.itens.reduce((s: number, i: { valorCentavos: number }) => s + i.valorCentavos, 0), 2_100_000);

      // Sem Financeiro: todo valor indisponível (nunca 0) e nenhuma lista carrega valor, nos dois canais.
      // Hoje todo papel de membership (ADMINISTRATIVO, REPRESENTANTE_AUTORIZADO) lê o Financeiro: na tela o caso
      // é exercitado com um papel sintético fora da porta financeira, no corpo da rota (conversaoDoPainel),
      // com a capacidade MARKETING_VISUALIZAR concedida à membership. No MCP o discriminador é o escopo financeiro:read.
      const adm = await usuario("Administrativo Alfa");
      const vinculoAdm = await vincular(c, A, adm, "ADMINISTRATIVO", "Administrativo Alfa");
      await c.query(`INSERT INTO marketing_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo)
        VALUES ($1::uuid, $2::uuid, 'MARKETING_VISUALIZAR', $3::uuid, 'Paridade sintética')`, [A, vinculoAdm.membership, gestorA]);
      const semFinanceiro = tenantDe(A, vinculoAdm.membership, adm, "OPERACIONAL");
      const marca = SEM_PERMISSAO_FINANCEIRO.indisponivel;
      const semValor = (v: unknown, nome: string) => {
        const texto = JSON.stringify(v);
        assert.ok(!/"valorCentavos":-?\d/.test(texto), nome + ": nenhum valor numérico");
        assert.ok(texto.includes(marca), nome + ": valor marcado como indisponível");
      };
      const contagens = (v: unknown) => JSON.stringify(v, (k, x) => (k === "valorCentavos" || k === "permissoes" ? undefined : x));
      for (const p of pedidos) {
        await exigirLeituraConversao(tx, semFinanceiro);
        const daTela = json(await conversaoDoPainel(tx, semFinanceiro, new URLSearchParams(p), Boolean(p.leitura)));
        assert.equal(daTela.permissoes.valores, false);
        if (p.indicador !== "contatos") semValor(daTela, nomeDe(p) + " painel");
        const peloMcp = await mcp(gestaoA, p, ["oportunidades:read"]);
        assert.deepEqual(peloMcp, json(mascararConversaoParaIa(daTela)), nomeDe(p) + ": MCP sem financeiro:read = mascarador(painel sem Financeiro)");
        // Mesmas contagens com e sem Financeiro: só os valores mudam.
        assert.equal(contagens(daTela), contagens(await painel(vinculoA.sessao, p)), nomeDe(p) + ": contagens iguais sem Financeiro");
      }

      // Sem leitura comercial: membership ADMINISTRATIVO sem MARKETING_VISUALIZAR ⇒ rota 403;
      // MCP sem oportunidades:read ⇒ ferramenta ausente.
      await c.query(`UPDATE marketing_membership_capacidades SET revogado_por = $2::uuid, revogado_em = now(), motivo_revogacao = 'Fim da paridade'
        WHERE membership_id = $1::uuid`, [vinculoAdm.membership, gestorA]);
      for (const p of [pedidos[0], pedidos[2]]) {
        const negado = await painelHttp(vinculoAdm.sessao, p);
        assert.deepEqual([negado.status, negado.codigo, negado.data], [403, "MARKETING_SEM_PERMISSAO", undefined]);
        assert.deepEqual(await mcp(gestaoA, p, ["financeiro:read"]), { ausente: true });
        assert.deepEqual(await mcp(gestaoA, p, ["agenda:read"]), { ausente: true });
      }
      // Empresa no pedido: recusada pelo schema estrito do MCP (a empresa vem só do token).
      assert.match(String((await mcp(gestaoA, { ...pedidos[0], empresaId: B }, TODOS)).erro), /Consulta indisponível/);

      // Outra empresa: B lê só o Hugo, igual nos dois canais; nada de A vaza.
      for (const p of [pedidos[0], pedidos[1], pedidos[2]]) {
        const deB = await painel(vinculoB.sessao, p);
        assert.deepEqual(await mcp(gestaoB, p, TODOS), json(mascararConversaoParaIa(deB)));
        for (const nome of ["Ana", "Bruno", "Carla", "Dora", "Edu", "Fábio", "Gil", "Íris", IG, GG]) assert.ok(!JSON.stringify(deB).includes(nome), "B não vê " + nome);
      }
      const contratosB = await painel(vinculoB.sessao, pedidos[2]);
      assert.deepEqual([contratosB.quantidade, contratosB.valorCentavos, contratosB.itens.map((i: { nome: string }) => i.nome)], [1, 5_000_000, ["Hugo Outra Empresa"]]);
      // Unidade de outra empresa: recusada no painel e no MCP.
      const unidadeB = await id(`INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, 'conv-b1', 'Sintético B1', 'SUSPENSO') RETURNING id::text AS id`, [B]);
      const outraUnidade = await painelHttp(vinculoA.sessao, { ...pedidos[0], unidadeId: unidadeB });
      assert.deepEqual([outraUnidade.status, outraUnidade.data], [404, undefined]);
      assert.match(String((await mcp(gestaoA, { ...pedidos[0], unidadeId: unidadeB }, TODOS)).erro), /Consulta indisponível/);
      // Detalhe com a chave pública de cada campanha: a mesma lista nos dois canais.
      for (const linha of [ig, gg]) {
        const p = { de: DEZ[0], ate: DEZ[1], leitura: "SAFRA" as const, indicador: "contatos", linha };
        const daTela = await painel(vinculoA.sessao, p);
        assert.deepEqual(await mcp(gestaoA, p, TODOS), json(mascararConversaoParaIa(daTela)), linha);
      }
      // Simplificação 3: chave fora das existentes na leitura (bem formada ou não) ⇒ erro genérico, sem eco, nos dois canais.
      for (const linhaRuim of ["origem:000000000000", "origem:" + "INDICACAO", "campanha:" + IGB, "P_ALFA"]) {
        const p = { de: NOV[0], ate: NOV[1], leitura: "SAFRA" as const, indicador: "contatos", linha: linhaRuim };
        const http = await painelHttp(vinculoA.sessao, p);
        assert.deepEqual([http.status, http.codigo, http.data], [400, "MARKETING_LINHA_INVALIDA", undefined], linhaRuim);
        const peloMcp = await mcp(gestaoA, p, TODOS);
        assert.ok("erro" in peloMcp && !String(peloMcp.erro).includes(linhaRuim), linhaRuim + ": MCP sem eco " + JSON.stringify(peloMcp));
      }
    });

    await t.test("filtro de unidade e filtro inválido", async () => {
      await assert.rejects(ler(A, "2026-12-01", "2026-11-01"), /Período inválido/);
      // Rodada 3 (simplificação 1): período que passa de hoje é aceito; o que acontece depois de hoje não entra.
      assert.deepEqual(qv(await ler(A, ...DEZ, { agora: em("2026-12-17") }), "MOVIMENTO", LINHA_TOTAL, "contratos"), [2, 1_400_000], "Edu (18/12) ainda não assinou em 17/12");
      const r = await ler(A, ...DEZ, { unidadeId: randomUUID() });
      assert.equal(r.movimento.total.indicadores.contratos.quantidade, 0);
      assert.equal(r.cobertura.motivos[0].quantidade, null);
    });

    await t.test("filtro de unidade real: pessoa de outra unidade não entra em contagem nenhuma (nem a 2ª festa da Ana)", async () => {
      const unidade = (codigo: string) => id(`INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, $3, 'SUSPENSO') RETURNING id::text AS id`,
        [A, codigo, "Sintético " + codigo]);
      const U1 = await unidade("conv-u1"), U2 = await unidade("conv-u2");
      // Ana (1ª festa) na U1; a 2ª festa da Ana e a Dora na U2; o resto sem unidade.
      await replica(async () => {
        await c.query(`UPDATE fechamentos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid`, [fAna, U1]);
        await c.query(`UPDATE marketing_contatos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid`, [kAna, U1]);
        await c.query(`UPDATE fechamentos SET estabelecimento_id = $2::uuid WHERE id = ANY($1::uuid[])`, [[fAna2, fDora], U2]);
        await c.query(`UPDATE marketing_contatos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid`, [kDora, U2]);
      });
      const permitidas = new Map([[U1, new Set([fAna])], [U2, new Set([fAna2, fDora])]]);
      for (const [u, ops] of permitidas) {
        for (const [de, ate] of [NOV, DEZ, JAN]) {
          const r = await ler(A, de, ate, { unidadeId: u });
          for (const b of [r.safra, r.movimento]) for (const l of [...b.linhas, b.total]) for (const codigo of Object.keys(l.indicadores)) {
            const d = await detalheConversaoCampanha(tx, { ...filtro(A, de, ate, { unidadeId: u }), leitura: b.leitura, indicador: codigo, linha: l.chave });
            for (const i of d.itens) assert.ok(i.oportunidadeIds.every((o) => ops.has(o)), `${u === U1 ? "U1" : "U2"} ${de} ${b.leitura}/${l.chave}/${codigo}: ${i.nome}`);
          }
          await conferirDetalhe(r, A, de, ate, { unidadeId: u });
        }
      }
      const dez1 = await ler(A, ...DEZ, { unidadeId: U1 });
      assert.deepEqual(qv(dez1, "MOVIMENTO", LINHA_TOTAL, "contratos"), [1, 800_000], "só o contrato da Ana na U1");
      const jan1 = await ler(A, ...JAN, { unidadeId: U1 });
      assert.deepEqual([qv(jan1, "MOVIMENTO", LINHA_TOTAL, "contratos"), qv(jan1, "MOVIMENTO", LINHA_TOTAL, "cancelamentos")], [[0, 0], [0, 0]], "2ª festa e Dora são da U2");
      const jan2 = await ler(A, ...JAN, { unidadeId: U2 });
      assert.deepEqual([qv(jan2, "MOVIMENTO", LINHA_TOTAL, "contratos"), qv(jan2, "MOVIMENTO", LINHA_TOTAL, "cancelamentos")], [[1, 500_000], [1, 600_000]]);
      const nov2 = await ler(A, ...NOV, { unidadeId: U2 });
      assert.equal(nov2.safra.total.indicadores.contatos.quantidade, 1, "só a Dora: a Ana da U2 começou em janeiro");
      assert.equal(nov2.safra.total.indicadores.pedidos.quantidade, 1);
    });

    // ---------- Empresa D: rodada 1 do Astra (ambiente, anonimizado, família, cadeia da correção, dados pessoais) ----------
    await t.test("rodada 1 (P1-2, P1-3, P1-4, P1-6, P2-d, P2-e, P2-g): ambiente, anonimizados, família, correção e mascaramento", async (tt) => {
      tt.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-31T20:00:00Z").getTime() });
      const D = await empresa(c, "Buffet Delta sintético");
      const gestorD = await usuario("Gestão Delta");
      const vinculoD = await vincular(c, D, gestorD, "REPRESENTANTE_AUTORIZADO", "Gestão Delta");
      await travarConfiguracaoAgenda(tx, D, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
      const bD = await comercial(c, D);
      const IGD = await campanha(D, gestorD, "ig-d", "Instagram Delta", "INSTAGRAM");
      const GGD = await campanha(D, gestorD, "gg-d", "Google Delta", "GOOGLE");
      const cartao = (k: string, ambiente: "staging" | "production", anonimizadoEm: string | null = null) =>
        c.query(`INSERT INTO whatsapp_atendimento_oportunidades (empresa_id, ambiente, contato_id, anonimizado_em) VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz)`,
          [D, ambiente, k, anonimizadoEm]);
      // Ambiente (P1-2): o cartão de production é o primeiro contato da empresa e tem correção depois do período.
      const kProd = await contato(D, "Pedro Produção", "11977770001", "2026-10-20", { canal: "WHATSAPP" });
      await cartao(kProd, "production");
      const atribProd = await atribuir(D, "CONTATO", kProd, "INSTAGRAM", IGD, "WHATSAPP", kProd, "2026-10-20");
      const kProd2 = await contato(D, "Paula Produção", "11977770002", "2026-11-04", { canal: "WHATSAPP" });
      await cartao(kProd2, "production");
      const kStg = await contato(D, "Sara Staging", "11977770003", "2026-11-03", { canal: "WHATSAPP" });
      await cartao(kStg, "staging");
      await atribuir(D, "CONTATO", kStg, "INSTAGRAM", IGD, "WHATSAPP", kStg, "2026-11-03");
      // Anonimizados (P1-3, P2-e): dois cartões com o telefone sentinela, campanha IG, um com correção depois do período.
      const kAn1 = await contato(D, "Contato anonimizado", "0000000000", "2026-11-06", { canal: "WHATSAPP" });
      const kAn2 = await contato(D, "Contato anonimizado", "0000000000", "2026-11-07", { canal: "WHATSAPP" });
      for (const k of [kAn1, kAn2]) await cartao(k, "staging", dia("2026-12-20"));
      const atribAn1 = await atribuir(D, "CONTATO", kAn1, "INSTAGRAM", IGD, "WHATSAPP", kAn1, "2026-11-06");
      await atribuir(D, "CONTATO", kAn2, "INSTAGRAM", IGD, "WHATSAPP", kAn2, "2026-11-07");
      // Família (P1-6): uma negociação assinada e outra em aberto, ambas na IG.
      const fam = await cliente(c, D, "Família Dupla", "11977770004");
      const fFam1 = await negociacao(D, bD, fam, "2026-11-08");
      const kFam1 = await contato(D, "Família Dupla", "11977770004", "2026-11-08", { clienteId: fam, fechamentoId: fFam1 });
      await atribuir(D, "FECHAMENTO", fFam1, "INSTAGRAM", IGD, "FORMULARIO_SITE", kFam1, "2026-11-08");
      await contrato(fFam1, 4000, "2026-11-20");
      const fFam2 = await negociacao(D, bD, fam, "2026-11-12");
      const kFam2 = await contato(D, "Família Dupla", "11977770004", "2026-11-12", { clienteId: fam, fechamentoId: fFam2 });
      await atribuir(D, "FECHAMENTO", fFam2, "INSTAGRAM", IGD, "FORMULARIO_SITE", kFam2, "2026-11-12");
      // Cadeia da correção (P2-d): a 1ª negociação herda a origem do cliente; a 2ª tem campanha própria (GG) em dezembro.
      const her = await cliente(c, D, "Hera Herdada", "11977770005");
      const atribHer = await atribuir(D, "CLIENTE", her, "INSTAGRAM", IGD, "FORMULARIO_SITE", null, "2026-11-09");
      const fHer1 = await negociacao(D, bD, her, "2026-11-09");
      await contato(D, "Hera Herdada", "11977770005", "2026-11-09", { clienteId: her, fechamentoId: fHer1 });
      const fHer2 = await negociacao(D, bD, her, "2026-12-05");
      const kHer2 = await contato(D, "Hera Herdada", "11977770005", "2026-12-05", { clienteId: her, fechamentoId: fHer2 });
      await atribuir(D, "FECHAMENTO", fHer2, "GOOGLE", GGD, "FORMULARIO_SITE", kHer2, "2026-12-05");
      // Dados pessoais no nome e no motivo da correção (P1-4): e-mail, telefone e CPF fictícios. O motivo da perda é lista fechada (CHECK da 122).
      const PII = "rui.ficticio@exemplo.test 61 98765-4321 111.444.777-35";
      const rui = await cliente(c, D, "Rui " + PII, "11977770006");
      const fRui = await negociacao(D, bD, rui, "2026-11-10");
      const kRui = await contato(D, "Rui " + PII, null, "2026-11-10", { clienteId: rui, fechamentoId: fRui });
      const atribRui = await atribuir(D, "FECHAMENTO", fRui, "INSTAGRAM", IGD, "FORMULARIO_SITE", kRui, "2026-11-10");
      await c.query(`UPDATE fechamentos SET status = 'CANCELADO', perda_motivo = $2, perdida_em = $3::timestamptz WHERE id = $1::uuid`, [fRui, "Preço", dia("2026-11-25")]);
      await fixarRelogio();
      // Correções "em janeiro" (10/01/2027), gravadas como a correção real grava (vigente desativada + nova com substitui_id).
      const corrigir = (alvoTipo: string, alvoId: string, contatoId: string | null, anterior: string, motivo: string, autor: string | null = gestorD) => replica(async () => {
        await c.query(`UPDATE marketing_atribuicoes SET vigente = false, substituida_em = $2::timestamptz WHERE id = $1::uuid`, [anterior, dia("2027-01-10")]);
        await c.query(`INSERT INTO marketing_atribuicoes (empresa_id, alvo_tipo, alvo_id, origem_codigo, canal_atendimento, campanha_id, metodo, contato_id, substitui_id, motivo,
            registrado_por, registrado_em)
          VALUES ($1::uuid, $2, $3::uuid, 'GOOGLE', 'FORMULARIO_SITE', $4::uuid, 'INFORMADO', $5::uuid, $6::uuid, $7, $8::uuid, $9::timestamptz)`,
        [D, alvoTipo, alvoId, GGD, contatoId, anterior, motivo, autor, dia("2027-01-10")]);
      });
      await corrigir("CONTATO", kProd, kProd, atribProd, "Correção do cartão de production");
      await corrigir("CONTATO", kAn1, kAn1, atribAn1, "Motivo identificável do anonimizado");
      await corrigir("CLIENTE", her, null, atribHer, "Cliente veio pelo Google");
      await corrigir("FECHAMENTO", fRui, kRui, atribRui, "Pediu correção " + PII, null);

      const nov = await ler(D, ...NOV);
      const dez = await ler(D, ...DEZ);
      // P1-2: production não entra em contagem, medição, lacuna nem correção.
      assert.equal(nov.medidoDesde, "2026-11-03", "o primeiro contato visível é o de staging (o de production é de 20/10)");
      const json = JSON.stringify(nov);
      const contatosNov = await detalheConversaoCampanha(tx, { ...filtro(D, ...NOV), leitura: "SAFRA", indicador: "contatos", linha: LINHA_TOTAL });
      for (const nome of ["Pedro Produção", "Paula Produção"]) {
        assert.ok(!JSON.stringify(contatosNov).includes(nome) && !json.includes(nome), "outro ambiente fora: " + nome);
      }
      assert.ok(!json.includes("Correção do cartão de production"), "correção do cartão de production fora");
      assert.equal(nov.safra.total.indicadores.contatos.quantidade, 6, "Sara, 2 anonimizados, Família, Hera, Rui");
      const outubro = await ler(D, "2026-10-01", "2026-10-31");
      assert.equal(outubro.safra.total.indicadores.contatos.quantidade, 0, "o contato de production de outubro não existe nesta leitura");
      // P1-3 + P2-e: os anonimizados CONTAM (duas pessoas), sem campanha, e a correção chega sem motivo e sem campanha.
      const an = contatosNov.itens.filter((i) => i.oportunidadeIds.some((o) => o === kAn1 || o === kAn2));
      assert.deepEqual(an.map((i) => i.id).sort(), [`pessoa:${kAn1}`, `pessoa:${kAn2}`].sort(), "duas pessoas, sem fundir pelo telefone sentinela");
      assert.equal(linha(nov, "SAFRA", chaveOrigem("INSTAGRAM"))!.indicadores.contatos.quantidade, 1, "o anonimizado sem correção conta na origem, sem a campanha");
      assert.equal(linha(nov, "SAFRA", chaveOrigem("GOOGLE"))!.indicadores.contatos.quantidade, 1, "o anonimizado corrigido conta na origem nova, sem a campanha");
      const igLinha = await detalheConversaoCampanha(tx, { ...filtro(D, ...NOV), leitura: "SAFRA", indicador: "contatos", linha: `campanha:${IGD}` });
      assert.ok(!igLinha.itens.some((i) => i.oportunidadeIds.includes(kAn1) || i.oportunidadeIds.includes(kAn2)), "a campanha não identifica o anonimizado");
      const corrAn = nov.correcoesDepoisDoPeriodo.itens.filter((x) => x.anonimizada);
      assert.equal(corrAn.length, 1, "a correção do anonimizado aparece (ele conta), cortada");
      assert.deepEqual([corrAn[0].anterior.campanhaNome, corrAn[0].nova.campanhaNome, corrAn[0].motivo, corrAn[0].anterior.origemCodigo], [null, null, null, "INSTAGRAM"]);
      assert.ok(!json.includes("Motivo identificável"));
      assert.ok(!temTelefone(JSON.stringify(contatosNov)), "nenhum telefone");
      // P1-6: a família assinou e tem outra em aberto; partição em toda linha.
      const assinaram = await detalheConversaoCampanha(tx, { ...filtro(D, ...NOV), leitura: "SAFRA", indicador: "assinaram", linha: LINHA_TOTAL });
      assert.deepEqual(assinaram.itens.filter((i) => i.nome === "Família Dupla").map((i) => i.outrasEmAberto), [1]);
      const abertos = await detalheConversaoCampanha(tx, { ...filtro(D, ...NOV), leitura: "SAFRA", indicador: "emAberto", linha: LINHA_TOTAL });
      assert.ok(!abertos.itens.some((i) => i.nome === "Família Dupla"), "quem assinou não fica também em aberto");
      // P2-d: em novembro aparece a correção do cliente (credita a 1ª negociação); em dezembro (só a 2ª, campanha própria), não.
      assert.ok(nov.correcoesDepoisDoPeriodo.itens.some((x) => x.alvoTipo === "CLIENTE" && x.motivo === "Cliente veio pelo Google"));
      assert.equal(linha(dez, "SAFRA", `campanha:${GGD}`)!.indicadores.contatos.quantidade, 1, "Hera em dezembro pela 2ª negociação");
      assert.ok(!dez.correcoesDepoisDoPeriodo.itens.some((x) => x.alvoTipo === "CLIENTE"), "a correção do cliente não credita a 2ª negociação");
      // P2-g: autor e instante; sem autor registrado ⇒ null (a tela escreve "autor não registrado").
      const porMotivo = new Map(nov.correcoesDepoisDoPeriodo.itens.map((x) => [x.alvoTipo + (x.anonimizada ? ":an" : ""), x]));
      assert.equal(porMotivo.get("CLIENTE")!.autor, "Gestão Delta");
      assert.equal(porMotivo.get("FECHAMENTO")!.autor, null);
      assert.ok(nov.correcoesDepoisDoPeriodo.itens.every((x) => x.registradoEm.startsWith("2027-01-10")));
      // Astra r5 (P3): só o resumo consulta as correções de atribuição; nenhum detalhe as lê, e a trilha do resumo continua.
      const consultas: string[] = [];
      const espiao = { query: ((texto: string, valores?: readonly unknown[]) => { consultas.push(texto); return tx.query(texto, valores); }) as typeof tx.query };
      const ehCorrecoes = (t: string) => /ant\.id\s*=\s*a\.substitui_id/.test(t);
      const resumoEspiado = await resumoConversaoCampanha(espiao, filtro(D, ...NOV));
      assert.equal(consultas.filter(ehCorrecoes).length, 1, "o resumo consulta as correções uma vez");
      assert.deepEqual(resumoEspiado.correcoesDepoisDoPeriodo, nov.correcoesDepoisDoPeriodo, "a trilha do resumo continua inteira");
      assert.ok(resumoEspiado.correcoesDepoisDoPeriodo.quantidade >= 3, "a trilha tem as correções do cenário");
      for (const b of [nov.safra, nov.movimento]) for (const l of [b.total, ...b.linhas]) for (const indicador of Object.keys(l.indicadores)) {
        consultas.length = 0;
        await detalheConversaoCampanha(espiao, { ...filtro(D, ...NOV), leitura: b.leitura, indicador, linha: l.chave });
        assert.ok(consultas.length > 0 && !consultas.some(ehCorrecoes), `detalhe ${b.leitura}/${l.chave}/${indicador} sem a consulta de correções`);
      }
      await conferirDetalhe(nov, D, ...NOV);
      await conferirDetalhe(dez, D, ...DEZ);

      // P1-4: MCP = mascarador aplicado ao painel; a tela fica com o texto integral.
      const tenantD: TenantComprovado = { empresaComprovada: D, membershipId: vinculoD.membership, usuarioId: gestorD, papelAtual: "REPRESENTANTE_AUTORIZADO" };
      const cache = new Map();
      const { conversaoNoTenant } = carregarComBanco("lib/integracoes/mcp/conversao-tenant.ts", c, () => null, {}, cache) as typeof import("../integracoes/mcp/conversao-tenant.ts");
      const j = (v: unknown) => JSON.parse(JSON.stringify(v));
      const pedidosD: Array<Record<string, string>> = [{ de: NOV[0], ate: NOV[1] }, { de: NOV[0], ate: NOV[1], leitura: "SAFRA", indicador: "perdidas", linha: LINHA_TOTAL },
        { de: NOV[0], ate: NOV[1], leitura: "SAFRA", indicador: "contatos", linha: LINHA_TOTAL }];
      for (const p of pedidosD) {
        const detalhe = "leitura" in p;
        const daTela = j(await conversaoDoPainel(tx, tenantD, new URLSearchParams(p), detalhe));
        assert.ok(JSON.stringify(daTela).includes("rui.ficticio@exemplo.test"), "a tela mantém o texto integral");
        const peloMcp = j(await conversaoNoTenant(tx, tenantD, detalhe, p, { valores: true, agora: new Date() }));
        assert.deepEqual(peloMcp, j(mascararConversaoParaIa(daTela)), "MCP = mascarador(painel)");
        const texto = JSON.stringify(peloMcp);
        for (const dado of ["rui.ficticio@exemplo.test", "98765-4321", "111.444.777-35"]) assert.ok(!texto.includes(dado), `MCP: ${dado} em ${JSON.stringify(p)}`);
      }
      const perdidaIa = j(await conversaoNoTenant(tx, tenantD, true, pedidosD[1], { valores: true, agora: new Date() })) as { itens: Array<{ nome: string; motivo: string | null }> };
      assert.ok(perdidaIa.itens.some((i) => i.nome.startsWith("Rui") && String(i.motivo).includes("Preço")), "nome e motivo seguem para a IA, sem o dado pessoal");
      // Rodada 3 do Astra (P2): com só oportunidades:read (sem valores), o resumo da IA traz as correções depois do período
      // sem quem corrigiu e sem o motivo digitado; a tela continua com os dois.
      for (const valores of [false, true]) {
        const resumoIa = j(await conversaoNoTenant(tx, tenantD, false, pedidosD[0], { valores, agora: new Date() })) as ResumoConversao;
        const itensIa = resumoIa.correcoesDepoisDoPeriodo.itens as Array<Record<string, unknown>>;
        assert.equal(itensIa.length, nov.correcoesDepoisDoPeriodo.itens.length, "as mesmas correções, valores=" + valores);
        assert.ok(itensIa.length >= 3, "há correções depois do período");
        for (const item of itensIa) assert.deepEqual(["autor", "motivo"].filter((k) => k in item), [], "sem autor nem motivo: " + JSON.stringify(item));
        assert.ok(itensIa.some((x) => x.alvoTipo === "CLIENTE" && (x.nova as { origemCodigo: string }).origemCodigo === "GOOGLE"), "a trilha segue com alvo e origem");
        const textoIa = JSON.stringify(resumoIa);
        for (const dado of ["Gestão Delta", "Cliente veio pelo Google", "Pediu correção"]) assert.ok(!textoIa.includes(dado), "IA sem " + dado);
      }
      const resumoTela = j(await conversaoDoPainel(tx, tenantD, new URLSearchParams(pedidosD[0]), false)) as ResumoConversao;
      assert.ok(resumoTela.correcoesDepoisDoPeriodo.itens.some((x) => x.autor === "Gestão Delta" && x.motivo === "Cliente veio pelo Google"), "a tela mantém autor e motivo");
    });

    // ---------- Empresa E: rodada 2 do Astra (datas civis, perda sem data, trilha da herança, anonimizado, texto livre) ----------
    await t.test("rodada 2 (classes 1, 2, 3 e 7): data civil do recebimento, perda legada, retirada da herança, anonimizado e mascarador profundo", async () => {
      const E = await empresa(c, "Buffet Eco sintético");
      const PII_E = ["bia.teste@exemplo.com", "(61) 99876-5432", "987.654.321-00"];
      const VAZADOS = [...PII_E, "99876-5432", "98765432100"];
      const gestorE = await usuario("Gestão " + PII_E.join(" "));
      await vincular(c, E, gestorE, "REPRESENTANTE_AUTORIZADO", "Gestão Eco");
      await travarConfiguracaoAgenda(tx, E, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
      const bE = await comercial(c, E);
      const IGE = await campanha(E, gestorE, "ig-e", "Instagram Eco", "INSTAGRAM");
      const PIIE = await campanha(E, gestorE, "verao-e", "Verão " + PII_E.join(" "), "INSTAGRAM");
      const igE = `campanha:${IGE}`;
      const op = async (nome: string, tel: string, quando: string, camp: string | null, status?: string) => {
        const cl = await cliente(c, E, nome, tel);
        const f = await negociacao(E, bE, cl, quando, status);
        const k = await contato(E, nome, tel, quando, { clienteId: cl, fechamentoId: f });
        if (camp) await atribuir(E, "CONTATO", k, "INSTAGRAM", camp, "FORMULARIO_SITE", k, quando);
        return { cl, f, k };
      };
      const recebe = (pagamento: string, valor: number, instante: string, sinalDoContrato: string | null = null) => id(`INSERT INTO pagamento_recebimentos
          (pagamento_id, status, meio_pagamento, valor_bruto, recebido_em, confirmado_em, chave_idempotencia, metadata_provedor)
        VALUES ($1::uuid, 'CONFIRMADO', 'PIX', $2, $3::timestamptz, $3::timestamptz, $4, $5::jsonb) RETURNING id::text AS id`,
      [pagamento, valor, instante, sinalDoContrato ? "PRE_RESERVA:" + sinalDoContrato : randomUUID(), JSON.stringify(sinalDoContrato ? { origem: "PRE_RESERVA" } : { forma: "PIX" })]);
      // Classe 3: baixa manual gravada à meia-noite UTC de 01/01 (= a data escolhida) e baixa do sinal Pix no mesmo instante
      // (horário real: 31/12 21:00 em Brasília). Contratos assinados em 20/12.
      const mara = await op("Mara Manual", "11966660001", "2026-11-03", IGE);
      const ctMara = await contrato(mara.f, 1000, "2026-12-20");
      await recebe(ctMara.pagamento, 300, "2027-01-01T00:00:00Z");
      const pia = await op("Pia Pix", "11966660002", "2026-11-04", IGE);
      const ctPia = await contrato(pia.f, 1000, "2026-12-20");
      await recebe(ctPia.pagamento, 200, "2027-01-01T00:00:00Z", ctPia.ct);
      // Classe 3: perda legada sem data (negociação expirada sem perdida_em).
      await op("Lena Legado", "11966660003", "2026-11-05", IGE, "EXPIRADO");
      // Classe 7: a 1ª negociação do Hélio herda a campanha do cliente (com dado pessoal no nome); o contato tem origem própria
      // (Google). A correção do cliente para "desconhecida" em janeiro retira a herança: a efetiva muda para a do contato.
      const helioCl = await cliente(c, E, "Hélio Herança", "11966660004");
      const atribHelio = await atribuir(E, "CLIENTE", helioCl, "INSTAGRAM", PIIE, "FORMULARIO_SITE", null, "2026-11-06");
      const fHelio = await negociacao(E, bE, helioCl, "2026-11-06");
      const kHelio = await contato(E, "Hélio Herança", "11966660004", "2026-11-06", { clienteId: helioCl, fechamentoId: fHelio });
      await atribuir(E, "CONTATO", kHelio, "GOOGLE", null, "FORMULARIO_SITE", kHelio, "2026-11-06");
      // Classe 1: dois cartões anonimizados; um sem atribuição (lacuna "sem campanha"), outro com campanha IG.
      const cartaoAnonimizado = (k: string) => c.query(`INSERT INTO whatsapp_atendimento_oportunidades (empresa_id, ambiente, contato_id, anonimizado_em)
        VALUES ($1::uuid, 'staging', $2::uuid, $3::timestamptz)`, [E, k, dia("2026-12-20")]);
      const kAnSem = await contato(E, "Contato anonimizado", "0000000000", "2026-11-07", { canal: "WHATSAPP" });
      await cartaoAnonimizado(kAnSem);
      const kAnCom = await contato(E, "Contato anonimizado", "0000000000", "2026-11-08", { canal: "WHATSAPP" });
      await cartaoAnonimizado(kAnCom);
      await atribuir(E, "CONTATO", kAnCom, "INSTAGRAM", IGE, "WHATSAPP", kAnCom, "2026-11-08");
      await fixarRelogio();

      // Classe 3: a data civil do recebimento é a do Financeiro, e o corte pela referência usa a mesma data.
      const dez = await ler(E, ...DEZ);
      const jan = await ler(E, ...JAN);
      assert.deepEqual(qv(dez, "MOVIMENTO", LINHA_TOTAL, "recebimentos"), [1, 20_000], "baixa do sinal Pix à 00:00Z = 31/12 em Brasília");
      assert.deepEqual(qv(jan, "MOVIMENTO", LINHA_TOTAL, "recebimentos"), [1, 30_000], "baixa manual à 00:00Z = o próprio 01/01");
      assert.equal(linha(await ler(E, ...NOV, { agora: em("2026-12-31") }), "SAFRA", igE)!.indicadores.recebidoLiquido.valorCentavos, 20_000, "referência 31/12: só o Pix");
      assert.equal(linha(await ler(E, ...NOV, { agora: em("2027-01-01") }), "SAFRA", igE)!.indicadores.recebidoLiquido.valorCentavos, 50_000, "referência 01/01: as duas");

      // Classe 3 (rodada 3, simplificação 1): a leitura é sempre o estado atual; a perda legada sem data conta como perdida
      // em qualquer "hoje" (não há reconstrução de uma data passada), sem data da perda e com a limitação declarada.
      const nomes = async (referencia: string, indicador: string) => (await detalheConversaoCampanha(tx,
        { ...filtro(E, ...NOV, { agora: em(referencia) }), leitura: "SAFRA", indicador, linha: LINHA_TOTAL })).itens.map((i) => i.nome);
      for (const hoje of [REF, "2026-12-31"]) {
        assert.ok((await nomes(hoje, "perdidas")).includes("Lena Legado"), "estado atual: perdida em " + hoje);
        assert.ok(!(await nomes(hoje, "emAberto")).includes("Lena Legado"), "estado atual: não em aberto em " + hoje);
      }
      for (const referencia of [REF, "2026-12-31"]) {
        const r = await ler(E, ...NOV, { agora: em(referencia) });
        assert.equal(r.cobertura.motivos.find((m) => m.codigo === "PERDA_SEM_DATA")!.quantidade, 1, "limitação declarada em " + referencia);
      }

      // Classe 7: antes da correção, a 1ª negociação do Hélio conta na campanha herdada.
      const antes = await ler(E, ...NOV);
      assert.equal(linha(antes, "SAFRA", `campanha:${PIIE}`)!.indicadores.contatos.quantidade, 1);
      await corrigirAtribuicao(tx, E, { alvoTipo: "CLIENTE", alvoId: helioCl, origemCodigo: "DESCONHECIDA", campanhaId: null, metodo: "DESCONHECIDO",
        canalAtendimento: "FORMULARIO_SITE", registradoPor: gestorE, motivo: "Cliente não lembra " + PII_E.join(" "), idEsperado: atribHelio });
      await replica(() => c.query(`UPDATE marketing_atribuicoes SET registrado_em = CASE WHEN id = $1::uuid THEN registrado_em ELSE $2::timestamptz END,
          substituida_em = CASE WHEN id = $1::uuid THEN $2::timestamptz END
        WHERE id = $1::uuid OR substitui_id = $1::uuid`, [atribHelio, dia("2027-01-10")]));
      const depois = await ler(E, ...NOV);
      assert.equal(linha(depois, "SAFRA", `campanha:${PIIE}`), undefined, "sem a herança a campanha sai");
      assert.equal(linha(depois, "SAFRA", chaveOrigem("GOOGLE"))!.indicadores.contatos.quantidade, 1, "efetiva = a do contato");
      const trilha = depois.correcoesDepoisDoPeriodo.itens.filter((x) => x.alvoTipo === "CLIENTE");
      assert.equal(trilha.length, 1, "a retirada da herança mudou a efetiva: entra na trilha");
      assert.deepEqual([trilha[0].anterior.campanhaNome, trilha[0].nova.origemCodigo, trilha[0].nova.campanhaNome, trilha[0].data],
        ["Verão " + PII_E.join(" "), "DESCONHECIDA", null, "2027-01-10"]);

      // Classe 1: o anonimizado conta, mas a lacuna não abre editor (marcado) e a leitura de atribuições corta campanha e motivo.
      const lacunas = depois.lacunas.semCampanha.itens;
      assert.deepEqual(lacunas.filter((i) => i.id === kAnSem).map((i) => [i.alvoTipo, i.anonimizado]), [["CONTATO", true]]);
      assert.ok(lacunas.filter((i) => i.id !== kAnSem).every((i) => i.anonimizado === false));
      const visto = await lerAtribuicoesVisiveis(tx, E, "CONTATO", kAnCom, { revisarPrivacidade: false });
      assert.deepEqual([visto.vigente?.origemCodigo, visto.vigente?.campanhaId, visto.vigente?.campanhaNome, visto.alvoAnonimizado, visto.somenteLeitura],
        ["INSTAGRAM", null, null, true, true]);
      assert.ok(visto.historico.every((a) => a.campanhaId === null && a.campanhaNome === null && a.motivo === null));
      assert.equal((await lerAtribuicoesVisiveis(tx, E, "CONTATO", kAnCom, { revisarPrivacidade: true })).vigente?.campanhaId, IGE, "revisão de privacidade vê");
      const comum = await lerAtribuicoesVisiveis(tx, E, "CONTATO", mara.k, { revisarPrivacidade: false });
      assert.deepEqual([comum.vigente?.campanhaId, comum.somenteLeitura], [IGE, false], "contato comum não é cortado");
      for (const alvo of [kAnSem, kAnCom]) {
        await assert.rejects(registrarOrigemManual(tx, E, gestorE, { alvoTipo: "CONTATO", alvoId: alvo, origemCodigo: "INSTAGRAM" }),
          (e: { code?: string; httpStatus?: number }) => e.code === "MARKETING_CONTATO_ANONIMIZADO" && e.httpStatus === 409);
      }

      // Classe 2: JSON inteiro sem dado pessoal na saída para a IA (nome de campanha, autor e motivo da trilha); a tela mantém.
      const leituras = [antes, depois,
        ...await Promise.all([["SAFRA", "contatos", LINHA_TOTAL], ["SAFRA", "contatos", chaveOrigem("GOOGLE")], ["SAFRA", "assinaram", igE], ["MOVIMENTO", "recebimentos", LINHA_TOTAL]]
          .map(([leitura, indicador, l]) => detalheConversaoCampanha(tx, { ...filtro(E, ...NOV), leitura: leitura as Leitura, indicador, linha: l })))];
      assert.ok(JSON.stringify(depois).includes(PII_E[0]) && JSON.stringify(antes).includes(PII_E[2]), "a tela mantém o texto integral");
      for (const r of leituras) {
        const ia = JSON.stringify(mascararConversaoParaIa(r));
        for (const dado of VAZADOS) assert.ok(!ia.includes(dado), `${dado} vazou em ${"indicador" in r ? r.indicador : "resumo"}`);
      }

      // Revisão adversarial da classe 1: o cartão anonimizado ligado a um cliente não mostra a campanha herdada do CLIENTE.
      const clAn = await cliente(c, E, "Cliente do cartão anonimizado", "11966660009");
      await atribuir(E, "CLIENTE", clAn, "INSTAGRAM", IGE, "FORMULARIO_SITE", null, "2026-11-09");
      const kAnCli = await contato(E, "Contato anonimizado", "0000000000", "2026-11-09", { clienteId: clAn, canal: "WHATSAPP" });
      await cartaoAnonimizado(kAnCli);
      const kCli = await contato(E, "Contato comum do cliente", "11966660009", "2026-11-09", { clienteId: clAn });
      const { detalheContato } = carregarComBanco("lib/marketing/contatos.ts", c, () => null) as typeof import("./contatos.ts");
      const origemDo = async (k: string, revisarPrivacidade: boolean) => {
        const o = (await detalheContato(tx, E, k, { revisarPrivacidade })).origemCliente;
        return [o?.origemCodigo, o?.campanhaId ?? null, o?.campanhaNome ?? null];
      };
      assert.deepEqual(await origemDo(kAnCli, false), ["INSTAGRAM", null, null], "anonimizado: sem campanha do cliente");
      assert.deepEqual(await origemDo(kAnCli, true), ["INSTAGRAM", IGE, "Instagram Eco"], "revisão de privacidade vê");
      assert.deepEqual(await origemDo(kCli, false), ["INSTAGRAM", IGE, "Instagram Eco"], "cartão comum não é cortado");

      // Revisão adversarial da classe 4: sinal formalizado (crédito no contrato) com uma baixa PRE_RESERVA CANCELADA. Só a
      // baixa confirmada tira o sinal da lista (é a única que entra nos recebimentos); a cancelada não pode sumir com ele.
      const sofia = await op("Sofia Sinal", "11966660010", "2026-11-10", IGE);
      const ctSofia = await contrato(sofia.f, 1000, "2026-11-20");
      const eventoS = (await c.query<{ d: string }>(`SELECT data_evento::text AS d FROM fechamentos WHERE id = $1::uuid`, [sofia.f])).rows[0].d;
      await c.query(`INSERT INTO pre_reserva_aceites (empresa_id, fechamento_id, cliente_id, inicio_evento, fim_evento, preco_aceito_centavos, sinal_centavos, recebedor, chave_pix, termos_versao, termos_aceitos)
        VALUES ($1::uuid, $2::uuid, $3::uuid, ($4::date + time '18:00') AT TIME ZONE 'UTC', ($4::date + time '21:00') AT TIME ZONE 'UTC', 25000, 10000, 'Teste', 'pix@example.test', '1', 'Teste')`,
      [E, sofia.f, sofia.cl, eventoS]);
      await c.query(`INSERT INTO pre_reserva_recebimentos (empresa_id, fechamento_id, end_to_end_id, valor_centavos, confirmado_por, confirmado_em, sinal_garantido_centavos, garantia_ate,
          encerramento, encerrado_em, contrato_id)
        VALUES ($1::uuid, $2::uuid, 'E12345678202611100000Sf123456789', 10000, $3::uuid, $4::timestamptz, 10000, $5::timestamptz, 'FORMALIZACAO', $6::timestamptz, $7::uuid)`,
      [E, sofia.f, gestorE, dia("2026-11-10"), dia("2026-12-30"), dia("2026-11-20"), ctSofia.ct]);
      const sinaisSofia = async () => (await detalheConversaoCampanha(tx, { ...filtro(E, ...NOV, { agora: em("2026-11-30") }), leitura: "MOVIMENTO",
        indicador: "recebidoSemContratoVinculado", linha: LINHA_TOTAL })).itens.filter((i) => i.nome === "Sofia Sinal").length;
      assert.equal(await sinaisSofia(), 1, "crédito no contrato, sem baixa: conta");
      await c.query(`INSERT INTO pagamento_recebimentos (pagamento_id, status, meio_pagamento, valor_bruto, recebido_em, cancelado_em, chave_idempotencia, metadata_provedor)
        VALUES ($1::uuid, 'CANCELADO', 'PIX', 100, $2::timestamptz, $2::timestamptz, $3, '{"origem":"PRE_RESERVA"}'::jsonb)`,
      [ctSofia.pagamento, dia("2026-11-21"), "PRE_RESERVA:" + ctSofia.ct]);
      assert.equal(await sinaisSofia(), 1, "baixa cancelada não tira o sinal");
      assert.equal(qv(await ler(E, ...NOV, { agora: em("2026-11-30") }), "MOVIMENTO", LINHA_TOTAL, "recebimentos")?.[0] ?? 0, 0, "e não entra nos recebimentos");
    });
    // ---------- Empresa F: rodada 3 do Astra (nome anonimizado com cliente, correção de FECHAMENTO sem contato, ambiente na
    // escrita/leitura de atribuições, data do recebimento no painel atual, sinal de novembro baixado em dezembro) ----------
    await t.test("rodada 3: anonimizado com cliente, correção sem contato, ambiente nas atribuições, metricas e sinal nov/dez", async () => {
      const F = await empresa(c, "Buffet Foxtrot sintético");
      const gestorF = await usuario("Gestão Foxtrot");
      await vincular(c, F, gestorF, "REPRESENTANTE_AUTORIZADO", "Gestão Foxtrot");
      await travarConfiguracaoAgenda(tx, F, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
      const bF = await comercial(c, F);
      const IGF = await campanha(F, gestorF, "ig-f", "Instagram Foxtrot", "INSTAGRAM");
      const GGF = await campanha(F, gestorF, "gg-f", "Google Foxtrot", "GOOGLE");
      const cartaoF = (k: string, ambiente: "staging" | "production", anonimizadoEm: string | null = null) =>
        c.query(`INSERT INTO whatsapp_atendimento_oportunidades (empresa_id, ambiente, contato_id, anonimizado_em) VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz)`,
          [F, ambiente, k, anonimizadoEm]);
      // P1 (nome): cartão anonimizado ligado a cliente identificado, com contrato. A chave da pessoa segue a do cliente.
      const zeca = await cliente(c, F, "Zeca Identificado", "11955550001");
      const fZeca = await negociacao(F, bF, zeca, "2026-11-05");
      const kZeca = await contato(F, "Contato anonimizado", "0000000000", "2026-11-05", { clienteId: zeca, fechamentoId: fZeca, canal: "WHATSAPP" });
      await cartaoF(kZeca, "staging", dia("2026-12-20"));
      await atribuir(F, "CONTATO", kZeca, "INSTAGRAM", IGF, "WHATSAPP", kZeca, "2026-11-05");
      await contrato(fZeca, 2000, "2026-11-20");
      // P1 (trilha): correção manual de FECHAMENTO com contato_id nulo, negociação com cartão anonimizado.
      const yara = await cliente(c, F, "Yara Identificada", "11955550002");
      const fYara = await negociacao(F, bF, yara, "2026-11-06");
      const kYara = await contato(F, "Contato anonimizado", "0000000000", "2026-11-06", { clienteId: yara, fechamentoId: fYara, canal: "WHATSAPP" });
      await cartaoF(kYara, "staging", dia("2026-12-20"));
      const atribYara = await atribuir(F, "FECHAMENTO", fYara, "INSTAGRAM", IGF, "WHATSAPP", null, "2026-11-06");
      // P2 (ambiente): cartão de production (contato existe, mas de outro ambiente) e um de staging comum (controle).
      const kProdF = await contato(F, "Pietra Produção", "11955550003", "2026-11-07", { canal: "WHATSAPP" });
      await cartaoF(kProdF, "production");
      const atribProdF = await atribuir(F, "CONTATO", kProdF, "INSTAGRAM", IGF, "WHATSAPP", kProdF, "2026-11-07");
      const kStgF = await contato(F, "Sônia Staging", "11955550004", "2026-11-07", { canal: "WHATSAPP" });
      await cartaoF(kStgF, "staging");
      const atribStgF = await atribuir(F, "CONTATO", kStgF, "INSTAGRAM", IGF, "WHATSAPP", kStgF, "2026-11-07");
      // P2 (metricas): baixa manual da data 01/12 gravada à meia-noite UTC (21:00 de 30/11 em Brasília).
      const wagner = await cliente(c, F, "Wagner Virada", "11955550005");
      const fWagner = await negociacao(F, bF, wagner, "2026-11-08");
      const kWagner = await contato(F, "Wagner Virada", "11955550005", "2026-11-08", { clienteId: wagner, fechamentoId: fWagner });
      await atribuir(F, "CONTATO", kWagner, "INSTAGRAM", IGF, "FORMULARIO_SITE", kWagner, "2026-11-08");
      const ctWagner = await contrato(fWagner, 1000, "2026-11-20");
      await c.query(`INSERT INTO pagamento_recebimentos (pagamento_id, status, meio_pagamento, valor_bruto, recebido_em, confirmado_em, chave_idempotencia, metadata_provedor)
        VALUES ($1::uuid, 'CONFIRMADO', 'PIX', 500, '2026-12-01T00:00:00Z', '2026-12-01T13:00:00Z', $2, '{"forma":"PIX"}'::jsonb)`, [ctWagner.pagamento, randomUUID()]);
      // P1 (sinais): sinal Pix confirmado em 25/11, contrato assinado em 05/12 (formalização) e baixa do sinal no pagamento
      // conferida em 05/12 com o instante real do Pix (25/11), como o serviço de pagamento grava.
      const vera = await cliente(c, F, "Vera Sinal", "11955550006");
      const fVera = await negociacao(F, bF, vera, "2026-11-09");
      const kVera = await contato(F, "Vera Sinal", "11955550006", "2026-11-09", { clienteId: vera, fechamentoId: fVera });
      await atribuir(F, "CONTATO", kVera, "INSTAGRAM", IGF, "FORMULARIO_SITE", kVera, "2026-11-09");
      const ctVera = await contrato(fVera, 3000, "2026-12-05");
      const eventoV = (await c.query<{ d: string }>(`SELECT data_evento::text AS d FROM fechamentos WHERE id = $1::uuid`, [fVera])).rows[0].d;
      await c.query(`INSERT INTO pre_reserva_aceites (empresa_id, fechamento_id, cliente_id, inicio_evento, fim_evento, preco_aceito_centavos, sinal_centavos, recebedor, chave_pix, termos_versao, termos_aceitos)
        VALUES ($1::uuid, $2::uuid, $3::uuid, ($4::date + time '18:00') AT TIME ZONE 'UTC', ($4::date + time '21:00') AT TIME ZONE 'UTC', 300000, 10000, 'Teste', 'pix@example.test', '1', 'Teste')`,
      [F, fVera, vera, eventoV]);
      await c.query(`INSERT INTO pre_reserva_recebimentos (empresa_id, fechamento_id, end_to_end_id, valor_centavos, confirmado_por, confirmado_em, sinal_garantido_centavos, garantia_ate,
          encerramento, encerrado_em, contrato_id)
        VALUES ($1::uuid, $2::uuid, 'E12345678202611250000Vr123456789', 10000, $3::uuid, $4::timestamptz, 10000, $5::timestamptz, 'FORMALIZACAO', $6::timestamptz, $7::uuid)`,
      [F, fVera, gestorF, dia("2026-11-25"), dia("2027-03-01"), dia("2026-12-05"), ctVera.ct]);
      await fixarRelogio();
      // Correção da Yara "em janeiro", como a correção real grava, sem contato (correção manual pela tela da negociação).
      await replica(async () => {
        await c.query(`UPDATE marketing_atribuicoes SET vigente = false, substituida_em = $2::timestamptz WHERE id = $1::uuid`, [atribYara, dia("2027-01-10")]);
        await c.query(`INSERT INTO marketing_atribuicoes (empresa_id, alvo_tipo, alvo_id, origem_codigo, canal_atendimento, campanha_id, metodo, contato_id, substitui_id, motivo,
            registrado_por, registrado_em)
          VALUES ($1::uuid, 'FECHAMENTO', $2::uuid, 'GOOGLE', 'WHATSAPP', $3::uuid, 'INFORMADO', NULL, $4::uuid, 'Motivo identificável da Yara', $5::uuid, $6::timestamptz)`,
        [F, fYara, GGF, atribYara, gestorF, dia("2027-01-10")]);
      });

      const nov = await ler(F, ...NOV);
      const dez = await ler(F, ...DEZ);
      // Nome: o cartão anonimizado ligado a cliente identificado sai com o nome anonimizado em toda lista; a chave é a do cliente.
      const textoNov = JSON.stringify(nov);
      const listas = await Promise.all(([["SAFRA", "contatos"], ["SAFRA", "assinaram"], ["SAFRA", "contratos"], ["MOVIMENTO", "contratos"]] as const)
        .map(([leitura, indicador]) => detalheConversaoCampanha(tx, { ...filtro(F, ...NOV), leitura, indicador, linha: LINHA_TOTAL })));
      for (const nome of ["Zeca Identificado", "Yara Identificada"]) {
        assert.ok(!textoNov.includes(nome) && !JSON.stringify(listas).includes(nome), "nome do cliente do cartão anonimizado: " + nome);
      }
      const doZeca = listas.flatMap((d) => d.itens).filter((i) => i.oportunidadeIds.includes(kZeca) || i.oportunidadeIds.includes(fZeca));
      assert.ok(doZeca.length >= 3, "Zeca aparece em contatos, assinaram e contratos");
      assert.ok(doZeca.every((i) => i.nome === "Contato anonimizado"), JSON.stringify(doZeca.map((i) => i.nome)));
      assert.ok(doZeca.filter((i) => i.tipo === "PESSOA").every((i) => i.id === `cliente:${zeca}`), "a chave da pessoa segue a do cliente");
      // Trilha: a correção de FECHAMENTO sem contato numa negociação de cartão anonimizado sai sem motivo e sem campanha.
      const corrYara = nov.correcoesDepoisDoPeriodo.itens.filter((x) => x.alvoTipo === "FECHAMENTO");
      assert.equal(corrYara.length, 1, "a correção aparece (a oportunidade conta), cortada");
      assert.deepEqual([corrYara[0].anonimizada, corrYara[0].motivo, corrYara[0].anterior.campanhaNome, corrYara[0].nova.campanhaNome, corrYara[0].nova.origemCodigo],
        [true, null, null, null, "GOOGLE"]);
      assert.ok(!textoNov.includes("Motivo identificável da Yara") && !textoNov.includes("Google Foxtrot"), "nem motivo nem campanha no JSON");
      assert.ok(nov.correcoesDepoisDoPeriodo.observacao.length > 0);
      // Histórico de atribuições: a MESMA regra (reconhece o cartão pela negociação vinculada, sem contato_id).
      const vistoYara = await lerAtribuicoesVisiveis(tx, F, "FECHAMENTO", fYara, { revisarPrivacidade: false });
      assert.deepEqual([vistoYara.vigente?.origemCodigo, vistoYara.vigente?.campanhaId, vistoYara.vigente?.campanhaNome, vistoYara.vigente?.motivo ?? null],
        ["GOOGLE", null, null, null]);
      assert.ok(vistoYara.historico.length >= 2 && vistoYara.historico.every((a) => a.campanhaId === null && a.campanhaNome === null && a.motivo === null),
        JSON.stringify(vistoYara.historico));
      assert.equal((await lerAtribuicoesVisiveis(tx, F, "FECHAMENTO", fYara, { revisarPrivacidade: true })).vigente?.campanhaId, GGF, "revisão de privacidade vê");
      // Ambiente: contato de outro ambiente é alvo inexistente na leitura e na escrita (registro e correção); o de staging segue.
      const inexistente = (e: { message?: string }) => /indisponível nesta empresa/.test(String(e.message));
      await assert.rejects(lerAtribuicoesVisiveis(tx, F, "CONTATO", kProdF, { revisarPrivacidade: false }), inexistente);
      await assert.rejects(lerAtribuicoesVisiveis(tx, F, "CONTATO", kProdF, { revisarPrivacidade: true }), inexistente);
      await assert.rejects(registrarOrigemManual(tx, F, gestorF, { alvoTipo: "CONTATO", alvoId: kProdF, origemCodigo: "GOOGLE" }), inexistente);
      await assert.rejects(registrarOrigemManual(tx, F, gestorF, { alvoTipo: "CONTATO", alvoId: kProdF, origemCodigo: "GOOGLE", corrigeId: atribProdF, motivo: "Correção cruzada" }),
        inexistente);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM marketing_atribuicoes WHERE alvo_id = $1::uuid`, [kProdF])).rows[0].n, 1, "nada gravado no outro ambiente");
      const vistoStg = await lerAtribuicoesVisiveis(tx, F, "CONTATO", kStgF, { revisarPrivacidade: false });
      assert.equal(vistoStg.vigente?.campanhaId, IGF, "controle: o cartão do ambiente atual é lido");
      await registrarOrigemManual(tx, F, gestorF, { alvoTipo: "CONTATO", alvoId: kStgF, origemCodigo: "GOOGLE", corrigeId: atribStgF, motivo: "Controle do ambiente" });
      assert.equal((await lerAtribuicoesVisiveis(tx, F, "CONTATO", kStgF, { revisarPrivacidade: false })).vigente?.origemCodigo, "GOOGLE", "controle: escrita no ambiente atual");
      // metricas (P2): a baixa manual de 01/12 (00:00Z) é de dezembro no painel atual, como no Financeiro e na conversão.
      const painelNovF = await painelMarketing(tx, F, { de: NOV[0], ate: NOV[1], unidadeId: null, agora: em(REF) });
      const painelDezF = await painelMarketing(tx, F, { de: DEZ[0], ate: DEZ[1], unidadeId: null, agora: em(REF) });
      assert.equal(painelNovF.total.receitaRecebidaCentavos, 0, "não cai em 30/11");
      assert.equal(painelDezF.total.receitaRecebidaCentavos, 50_000, "baixa manual de 01/12");
      const recebDez = await detalheConversaoCampanha(tx, { ...filtro(F, ...DEZ), leitura: "MOVIMENTO", indicador: "recebimentos", linha: LINHA_TOTAL });
      assert.ok(recebDez.itens.some((i) => i.nome === "Wagner Virada" && i.valorCentavos === 50_000), "a conversão concorda com o painel");
      // Sinal de novembro baixado em dezembro, lido hoje: antes da baixa, só no "recebido sem contrato" de novembro.
      const sinalEm = async (mes: readonly [string, string]) => {
        const out: string[] = [];
        for (const indicador of ["recebimentos", "recebidoSemContratoVinculado"]) {
          const d = await detalheConversaoCampanha(tx, { ...filtro(F, ...mes), leitura: "MOVIMENTO", indicador, linha: LINHA_TOTAL });
          for (const i of d.itens) if (i.nome === "Vera Sinal") out.push(`${indicador}:${String(i.data).slice(0, 10)}:${i.valorCentavos}`);
        }
        return out;
      };
      assert.deepEqual([await sinalEm(NOV), await sinalEm(DEZ)], [["recebidoSemContratoVinculado:2026-11-25:10000"], []], "sem baixa: novembro, sem contrato vinculado");
      await c.query(`INSERT INTO pagamento_recebimentos (pagamento_id, status, meio_pagamento, valor_bruto, recebido_em, confirmado_em, chave_idempotencia, metadata_provedor)
        VALUES ($1::uuid, 'CONFIRMADO', 'PIX', 100, $2::timestamptz, $3::timestamptz, $4, '{"origem":"PRE_RESERVA"}'::jsonb)`,
      [ctVera.pagamento, dia("2026-11-25"), dia("2026-12-05"), "PRE_RESERVA:" + ctVera.ct]);
      assert.deepEqual([await sinalEm(NOV), await sinalEm(DEZ)], [["recebimentos:2026-11-25:10000"], []],
        "com a baixa: um só lugar em cada mês (novembro nos recebimentos, pelo instante do Pix; dezembro nada)");
      assert.deepEqual(qv(await ler(F, ...DEZ), "MOVIMENTO", LINHA_TOTAL, "recebimentos"), [1, 50_000], "dezembro: só a baixa do Wagner");
      assert.ok(dez.movimento.total.indicadores.contratos.quantidade >= 1, "o contrato da Vera é de dezembro (fato próprio, não o sinal)");
      await conferirDetalhe(await ler(F, ...NOV), F, ...NOV);
      await conferirDetalhe(await ler(F, ...DEZ), F, ...DEZ);
    });
    await t.test("rodada 5: origem anonimizada por herança (conversão, detalhe do cartão, fila), metricas = conversão, Pix às 18h e corte em hoje", async () => {
      const G = await empresa(c, "Buffet Golf sintético");
      const gestorG = await usuario("Gestão Golf");
      await vincular(c, G, gestorG, "REPRESENTANTE_AUTORIZADO", "Gestão Golf");
      await travarConfiguracaoAgenda(tx, G, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
      const bG = await comercial(c, G);
      const HER = await campanha(G, gestorG, "her-g", "Campanha Herdada Golf", "INSTAGRAM");
      const VIS = await campanha(G, gestorG, "vis-g", "Campanha Visível Golf", "GOOGLE");
      const cartaoG = (k: string, ambiente: "staging" | "production", anonimizadoEm: string | null = null) =>
        c.query(`INSERT INTO whatsapp_atendimento_oportunidades (empresa_id, ambiente, contato_id, anonimizado_em) VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz)`,
          [G, ambiente, k, anonimizadoEm]);
      const { detalheContato } = carregarComBanco("lib/marketing/contatos.ts", c, () => null) as typeof import("./contatos.ts");
      const { filaComercial } = await import("../oportunidades/fila-comercial.ts");

      // (P1-a) Gabi: cartão anonimizado registrou a atribuição do CLIENTE; a 1ª negociação, sem cartão, herda dela.
      const gabi = await cliente(c, G, "Gabi Herança", "11966660001");
      const kGabi = await contato(G, "Contato anonimizado", "0000000000", "2026-11-05", { clienteId: gabi, canal: "WHATSAPP" });
      await cartaoG(kGabi, "staging", dia("2026-12-02"));
      await atribuir(G, "CLIENTE", gabi, "INSTAGRAM", HER, "WHATSAPP", kGabi, "2026-11-05");
      const fGabi = await negociacao(G, bG, gabi, "2026-11-06");
      await contrato(fGabi, 4000, "2026-11-15");
      // (P1-b) Duda: o cartão anonimizado registrou a atribuição do CLIENTE; o 2º cartão do mesmo cliente é comum.
      const duda = await cliente(c, G, "Duda Dois Cartões", "11966660002");
      const kDuda1 = await contato(G, "Contato anonimizado", "0000000000", "2026-11-07", { clienteId: duda, canal: "WHATSAPP" });
      await cartaoG(kDuda1, "staging", dia("2026-12-02"));
      await atribuir(G, "CLIENTE", duda, "GOOGLE", VIS, "WHATSAPP", kDuda1, "2026-11-07");
      const kDuda2 = await contato(G, "Duda Dois Cartões", "11966660002", "2026-11-08", { clienteId: duda, canal: "WHATSAPP" });
      await cartaoG(kDuda2, "staging");
      // Fila (follow-up/MCP): negociação herdando de cartão anonimizado × controle com cartão comum.
      const hana = await cliente(c, G, "Hana Fila", "11966660003");
      const kHana = await contato(G, "Contato anonimizado", "0000000000", "2026-11-09", { clienteId: hana, canal: "WHATSAPP" });
      await cartaoG(kHana, "staging", dia("2026-12-02"));
      await atribuir(G, "CLIENTE", hana, "GOOGLE", VIS, "WHATSAPP", kHana, "2026-11-09");
      const fHana = await negociacao(G, bG, hana, "2026-11-10", "RASCUNHO");
      const ivo = await cliente(c, G, "Ivo Fila", "11966660004");
      const kIvo = await contato(G, "Ivo Fila", "11966660004", "2026-11-09", { clienteId: ivo, canal: "WHATSAPP" });
      await cartaoG(kIvo, "staging");
      await atribuir(G, "CLIENTE", ivo, "GOOGLE", VIS, "WHATSAPP", kIvo, "2026-11-09");
      const fIvo = await negociacao(G, bG, ivo, "2026-11-10", "RASCUNHO");
      for (const f of [fHana, fIvo]) {
        await c.query(`INSERT INTO oportunidades_acoes (empresa_id, fechamento_id, responsavel_id, tipo, data, criada_por, criada_em)
          VALUES ($1::uuid, $2::uuid, $3::uuid, 'WhatsApp', '2026-11-20', $3::uuid, $4::timestamptz)`, [G, f, gestorG, dia("2026-11-10")]);
      }
      // (P2 metricas) janeiro: cartão comum (staging), cartão de outro ambiente (production) e cartão anonimizado, todos na VIS.
      const kVisG = await contato(G, "Vânia Visível", "11966660005", "2027-01-05", { canal: "WHATSAPP" });
      await cartaoG(kVisG, "staging");
      await atribuir(G, "CONTATO", kVisG, "GOOGLE", VIS, "WHATSAPP", kVisG, "2027-01-05");
      const kProdG = await contato(G, "Paula Produção", "11966660006", "2027-01-06", { canal: "WHATSAPP" });
      await cartaoG(kProdG, "production");
      await atribuir(G, "CONTATO", kProdG, "GOOGLE", VIS, "WHATSAPP", kProdG, "2027-01-06");
      const kAnG = await contato(G, "Contato anonimizado", "0000000000", "2027-01-07", { canal: "WHATSAPP" });
      await cartaoG(kAnG, "staging", dia("2027-01-20"));
      await atribuir(G, "CONTATO", kAnG, "GOOGLE", VIS, "WHATSAPP", kAnG, "2027-01-07");
      // (P2 Pix) Pia: sinal confirmado em 01/12 com garantia até 03/12 às 18h (Brasília), sem contrato.
      const pia = await cliente(c, G, "Pia Sinal", "11966660007");
      const fPia = await negociacao(G, bG, pia, "2026-11-20");
      const eventoP = (await c.query<{ d: string }>(`SELECT data_evento::text AS d FROM fechamentos WHERE id = $1::uuid`, [fPia])).rows[0].d;
      await c.query(`INSERT INTO pre_reserva_aceites (empresa_id, fechamento_id, cliente_id, inicio_evento, fim_evento, preco_aceito_centavos, sinal_centavos, recebedor, chave_pix, termos_versao, termos_aceitos)
        VALUES ($1::uuid, $2::uuid, $3::uuid, ($4::date + time '18:00') AT TIME ZONE 'UTC', ($4::date + time '21:00') AT TIME ZONE 'UTC', 300000, 10000, 'Teste', 'pix@example.test', '1', 'Teste')`,
      [G, fPia, pia, eventoP]);
      await c.query(`INSERT INTO pre_reserva_recebimentos (empresa_id, fechamento_id, end_to_end_id, valor_centavos, confirmado_por, confirmado_em, sinal_garantido_centavos, garantia_ate)
        VALUES ($1::uuid, $2::uuid, 'E12345678202612010000Pi123456789', 10000, $3::uuid, $4::timestamptz, 10000, '2026-12-03T18:00:00-03:00')`,
      [G, fPia, gestorG, dia("2026-12-01")]);
      // (P2 corte) Rui: assinou 02/12 e cancelou 20/12; Tito: assinou 10/12; contato futuro de 10/12.
      const rui = await cliente(c, G, "Rui Corte", "11966660008");
      const fRui = await negociacao(G, bG, rui, "2026-11-21");
      await contrato(fRui, 2500, "2026-12-02", "2026-12-20");
      const tito = await cliente(c, G, "Tito Corte", "11966660009");
      const fTito = await negociacao(G, bG, tito, "2026-11-22");
      await contrato(fTito, 3500, "2026-12-10");
      const kFut = await contato(G, "Fábio Futuro", "11966660010", "2026-12-10");
      await atribuir(G, "CONTATO", kFut, "GOOGLE", VIS, "FORMULARIO_SITE", kFut, "2026-12-10");
      await fixarRelogio();

      // ---- P1-a: conversão (atribuição efetiva) ----
      const her = `campanha:${HER}`, vis = `campanha:${VIS}`, oIG = chaveOrigem("INSTAGRAM"), oGG = chaveOrigem("GOOGLE");
      for (const mes of [NOV, DEZ] as ReadonlyArray<readonly [string, string]>) {
        const r = await ler(G, ...mes);
        assert.equal(linha(r, "SAFRA", her), undefined, "nenhuma linha da campanha herdada do anonimizado (safra)");
        assert.equal(linha(r, "MOVIMENTO", her), undefined, "nenhuma linha da campanha herdada do anonimizado (movimento)");
        assert.ok(!JSON.stringify(r).includes("Campanha Herdada Golf"), "nome da campanha fora do JSON");
        await conferirDetalhe(r, G, ...mes);
      }
      const movNovIG = await detalheConversaoCampanha(tx, { ...filtro(G, ...NOV), leitura: "MOVIMENTO", indicador: "contratos", linha: oIG });
      assert.ok(movNovIG.itens.some((i) => i.oportunidadeIds.includes(fGabi)), "a oportunidade conta, na linha da origem sem campanha");
      assert.ok(!JSON.stringify(movNovIG).includes("Campanha Herdada Golf"));
      const painelNovG = await painelMarketing(tx, G, { de: NOV[0], ate: NOV[1], unidadeId: null, agora: em(REF) });
      assert.equal(painelNovG.linhas.find((l) => l.chave === `c:${HER}`)?.contratos ?? 0, 0, "painel: a campanha herdada do anonimizado não recebe o contrato");

      // ---- P1-b: detalhe do cartão comum = histórico visível do CLIENTE ----
      const detDuda = await detalheContato(tx, G, kDuda2, { revisarPrivacidade: false });
      const visCliente = await lerAtribuicoesVisiveis(tx, G, "CLIENTE", duda, { revisarPrivacidade: false });
      assert.equal(detDuda.origemCliente?.campanhaId ?? null, null, "detalhe do cartão comum não mostra a campanha do anonimizado");
      assert.equal(visCliente.vigente?.campanhaId ?? null, null, "histórico visível do cliente também não");
      assert.equal(detDuda.origemCliente?.origemCodigo ?? null, visCliente.vigente?.origemCodigo ?? null, "mesma regra: mesma origem");
      assert.ok(!JSON.stringify(detDuda).includes("Campanha Visível Golf"), "nome da campanha fora do detalhe");
      const detDudaRev = await detalheContato(tx, G, kDuda2, { revisarPrivacidade: true });
      const visClienteRev = await lerAtribuicoesVisiveis(tx, G, "CLIENTE", duda, { revisarPrivacidade: true });
      assert.deepEqual([detDudaRev.origemCliente?.campanhaId, visClienteRev.vigente?.campanhaId], [VIS, VIS], "revisão de privacidade vê nos dois");

      // ---- P1 (demais leitores): fila de follow-up/MCP ----
      const { itens: fila } = await filaComercial(tx, G, "2026-12-03", Date.parse("2026-12-03T15:00:00Z"));
      const doHana = fila.find((l) => l.id === fHana), doIvo = fila.find((l) => l.id === fIvo);
      assert.ok(doHana && doIvo, "as duas negociações estão na fila: " + JSON.stringify(fila.map((l) => l.id)));
      assert.equal(doHana!.campanha, null, "fila: a campanha herdada do cartão anonimizado some");
      assert.equal(doIvo!.campanha, "Campanha Visível Golf", "controle: cartão comum mostra a campanha");

      // ---- P2 metricas = conversão (ambiente e anonimizado) ----
      const painelJan = await painelMarketing(tx, G, { de: JAN[0], ate: JAN[1], unidadeId: null, agora: em(REF) });
      const convJan = await ler(G, ...JAN);
      const pVis = painelJan.linhas.find((l) => l.chave === `c:${VIS}`);
      assert.equal(pVis?.contatos, 1, "painel: só o cartão comum na campanha");
      assert.equal(linha(convJan, "SAFRA", vis)?.indicadores.contatos.quantidade, 1, "conversão: só o cartão comum na campanha");
      const pGoogle = painelJan.linhas.filter((l) => l.campanhaId === null && l.origemCodigo === "GOOGLE").reduce((s, l) => s + l.contatos, 0);
      assert.equal(pGoogle, 1, "painel: o anonimizado conta na origem, sem campanha");
      assert.equal(linha(convJan, "SAFRA", oGG)?.indicadores.contatos.quantidade, 1, "conversão: o anonimizado conta na origem, sem campanha");
      assert.equal(painelJan.total.contatos, convJan.safra.total.indicadores.contatos.quantidade, "mesmo total (o de production não entra em nenhum)");
      assert.equal(painelJan.total.contatos, 2);
      assert.ok(!JSON.stringify(convJan).includes("Paula Produção") && !JSON.stringify(painelJan).includes("Paula Produção"));
      await conferirDetalhe(convJan, G, ...JAN);

      // ---- P2 Pix no instante da leitura: mesmo dia, antes e depois das 18h ----
      const sinalPia = async (agora: string) => (await detalheConversaoCampanha(tx, { ...filtro(G, ...DEZ, { agora: new Date(agora) }), leitura: "MOVIMENTO",
        indicador: "recebidoSemContratoVinculado", linha: LINHA_TOTAL })).itens.filter((i) => i.nome === "Pia Sinal").length;
      assert.equal(await sinalPia("2026-12-03T13:00:00Z"), 1, "às 10h a garantia ainda vale");
      assert.equal(await sinalPia("2026-12-03T22:00:00Z"), 0, "às 19h a garantia venceu");
      const resumo10h = await ler(G, ...DEZ, { agora: new Date("2026-12-03T13:00:00Z") });
      const resumo19h = await ler(G, ...DEZ, { agora: new Date("2026-12-03T22:00:00Z") });
      assert.deepEqual([qv(resumo10h, "MOVIMENTO", LINHA_TOTAL, "recebidoSemContratoVinculado")?.[0], qv(resumo19h, "MOVIMENTO", LINHA_TOTAL, "recebidoSemContratoVinculado")?.[0]],
        [1, 0], "o resumo segue o mesmo instante");

      // ---- P2 corte dos fatos em min(fim pedido, hoje) ----
      const hoje3 = { agora: new Date("2026-12-03T15:00:00Z") }, depois = { agora: new Date("2026-12-21T20:00:00Z") };
      const cortado = await ler(G, ...DEZ, hoje3);
      assert.deepEqual([cortado.filtros.de, cortado.filtros.ate], ["2026-12-01", "2026-12-31"], "o cabeçalho mantém o período pedido");
      assert.equal(cortado.corteDeFatos?.ate, "2026-12-03", "e informa o corte");
      assert.ok(cortado.notas.some((n) => n.includes("03/12/2026")), "nota do corte");
      const ids = async (extra: Partial<FiltroConversao>, leitura: Leitura, indicador: string) =>
        (await detalheConversaoCampanha(tx, { ...filtro(G, ...DEZ, extra), leitura, indicador, linha: LINHA_TOTAL })).itens.flatMap((i) => i.oportunidadeIds);
      const contratosCortados = await ids(hoje3, "MOVIMENTO", "contratos");
      assert.ok(contratosCortados.includes(fRui), "assinatura de 02/12 (antes de hoje) entra");
      assert.ok(!contratosCortados.includes(fTito), "assinatura de 10/12 (depois de hoje) fica fora");
      assert.ok(!(await ids(hoje3, "MOVIMENTO", "cancelamentos")).includes(fRui), "cancelamento de 20/12 do mesmo contrato fica fora");
      assert.ok(!(await ids(hoje3, "SAFRA", "contatos")).includes(kFut), "contato de 10/12 fica fora da safra");
      await conferirDetalhe(cortado, G, ...DEZ, hoje3);
      // Controle: lido em 21/12, tudo entra; e novembro lido em 03/12 não tem corte.
      const inteiro = await ler(G, ...DEZ, depois);
      assert.equal(inteiro.corteDeFatos?.ate, "2026-12-21");
      const contratosDepois = await ids(depois, "MOVIMENTO", "contratos");
      assert.ok(contratosDepois.includes(fRui) && contratosDepois.includes(fTito), "controle: as duas assinaturas");
      assert.ok((await ids(depois, "MOVIMENTO", "cancelamentos")).includes(fRui), "controle: o cancelamento de 20/12");
      assert.ok((await ids(depois, "SAFRA", "contatos")).includes(kFut), "controle: o contato de 10/12");
      assert.equal((await ler(G, ...NOV, hoje3)).corteDeFatos, null, "período inteiro antes de hoje: sem corte");
      assert.equal((await ler(G, ...DEZ)).corteDeFatos, null, "lido em 31/01: dezembro sem corte");
    });

    await t.test("rodada 6: origem de outro ambiente, cadeia longa (falha fechada), anonimizado × oculta, medido desde até hoje e painel cortado em hoje", async () => {
      const H = await empresa(c, "Buffet Hotel sintético");
      const gestorH = await usuario("Gestão Hotel");
      await vincular(c, H, gestorH, "REPRESENTANTE_AUTORIZADO", "Gestão Hotel");
      await travarConfiguracaoAgenda(tx, H, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
      const bH = await comercial(c, H);
      const OUT = await campanha(H, gestorH, "out-h", "Campanha Outro Ambiente Hotel", "INSTAGRAM");
      const LON = await campanha(H, gestorH, "lon-h", "Campanha Cadeia Longa Hotel", "GOOGLE");
      const CUR = await campanha(H, gestorH, "cur-h", "Campanha Cadeia Curta Hotel", "GOOGLE");
      const NIN = await campanha(H, gestorH, "nin-h", "Campanha Nina Hotel", "INSTAGRAM");
      const cartaoH = (k: string, ambiente: "staging" | "production", anonimizadoEm: string | null = null) =>
        c.query(`INSERT INTO whatsapp_atendimento_oportunidades (empresa_id, ambiente, contato_id, anonimizado_em) VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz)`,
          [H, ambiente, k, anonimizadoEm]);
      const { detalheContato } = carregarComBanco("lib/marketing/contatos.ts", c, () => null) as typeof import("./contatos.ts");
      const { atribuicoesOcultas, LIMITE_CADEIA_ATRIBUICAO } = await import("./atribuicao.ts");
      const { carregarBaseConversao } = await import("./conversao-campanha.ts");
      const corrigirVezes = async (alvoId: string, primeira: string, vezes: number, campanhaId: string) => {
        let atual = primeira;
        for (let i = 0; i < vezes; i++) {
          atual = (await corrigirAtribuicao(tx, H, { alvoTipo: "CLIENTE", alvoId, origemCodigo: "GOOGLE", campanhaId, metodo: "INFORMADO",
            canalAtendimento: "WHATSAPP", motivo: "Correção " + i, idEsperado: atual })).id;
        }
        return atual;
      };

      // (a) Lia: a atribuição CLIENTE nasceu num cartão de OUTRO ambiente (production); a 1ª negociação, sem cartão, herda
      // dela; o 2º cartão do mesmo cliente é visível (staging).
      const lia = await cliente(c, H, "Lia Ambiente", "11955550001");
      const kLiaProd = await contato(H, "Lia Produção", "11955550001", "2026-11-03", { clienteId: lia, canal: "WHATSAPP" });
      await cartaoH(kLiaProd, "production");
      const atribLia = await atribuir(H, "CLIENTE", lia, "INSTAGRAM", OUT, "WHATSAPP", kLiaProd, "2026-11-03");
      await replica(() => c.query(`UPDATE marketing_atribuicoes SET detalhe = 'Texto da equipe sobre a Lia', utm = '{"utm_content":"lia-secreta"}'::jsonb WHERE id = $1::uuid`, [atribLia]));
      const fLia = await negociacao(H, bH, lia, "2026-11-04");
      await contrato(fLia, 4100, "2026-11-14");
      const kLia2 = await contato(H, "Lia Ambiente", "11955550001", "2026-11-05", { clienteId: lia, canal: "WHATSAPP" });
      await cartaoH(kLia2, "staging");

      // (b) Lu: cadeia de LIMITE+1 correções (LIMITE+2 elos) cuja origem é um cartão anonimizado; Mia: a mesma cadeia SEM
      // cartão nenhum (só falha fechada); Téo: controle com a cadeia no limite (LIMITE elos), sem cartão, visível.
      const lu = await cliente(c, H, "Lu Cadeia", "11955550002");
      const kLuAn = await contato(H, "Contato anonimizado", "0000000000", "2026-11-06", { canal: "WHATSAPP" });
      await cartaoH(kLuAn, "staging", dia("2026-12-01"));
      const vigLu = await corrigirVezes(lu, await atribuir(H, "CLIENTE", lu, "GOOGLE", LON, "WHATSAPP", kLuAn, "2026-11-06"), LIMITE_CADEIA_ATRIBUICAO + 1, LON);
      const fLu = await negociacao(H, bH, lu, "2026-11-07");
      await contrato(fLu, 4200, "2026-11-15");
      const mia = await cliente(c, H, "Mia Cadeia", "11955550003");
      const vigMia = await corrigirVezes(mia, await atribuir(H, "CLIENTE", mia, "GOOGLE", LON, "WHATSAPP", null, "2026-11-06"), LIMITE_CADEIA_ATRIBUICAO + 1, LON);
      const teo = await cliente(c, H, "Téo Cadeia", "11955550004");
      const vigTeo = await corrigirVezes(teo, await atribuir(H, "CLIENTE", teo, "GOOGLE", CUR, "WHATSAPP", null, "2026-11-06"), LIMITE_CADEIA_ATRIBUICAO - 1, CUR);
      const fTeo = await negociacao(H, bH, teo, "2026-11-08");
      await contrato(fTeo, 4300, "2026-11-16");
      // Ciclo (só possível com as travas desligadas): dois elos que se substituem; sem origem provada ⇒ oculta.
      const ze = await cliente(c, H, "Zé Ciclo", "11955550005");
      const [cx, cy] = [randomUUID(), randomUUID()];
      await replica(async () => {
        for (const [eu, outro] of [[cx, cy], [cy, cx]]) {
          await c.query(`INSERT INTO marketing_atribuicoes (id, empresa_id, alvo_tipo, alvo_id, origem_codigo, canal_atendimento, campanha_id, metodo, substitui_id, motivo, vigente, substituida_em)
            VALUES ($1::uuid, $2::uuid, 'CLIENTE', $3::uuid, 'GOOGLE', 'WHATSAPP', $4::uuid, 'INFORMADO', $5::uuid, 'Ciclo', false, now())`, [eu, H, ze, CUR, outro]);
        }
      });

      // (c) Nina: cartão COMUM vinculado à 1ª negociação, que herda a origem do cliente registrada por um cartão anonimizado.
      const nina = await cliente(c, H, "Nina Própria", "11955550006");
      const kNinaAn = await contato(H, "Contato anonimizado", "0000000000", "2026-11-09", { canal: "WHATSAPP" });
      await cartaoH(kNinaAn, "staging", dia("2026-12-01"));
      await atribuir(H, "CLIENTE", nina, "INSTAGRAM", NIN, "WHATSAPP", kNinaAn, "2026-11-09");
      const fNina = await negociacao(H, bH, nina, "2026-11-10");
      const kNina = await contato(H, "Nina Própria", "11955550006", "2026-11-10", { clienteId: nina, fechamentoId: fNina, canal: "WHATSAPP" });
      await cartaoH(kNina, "staging");
      await fixarRelogio();

      // ---- (a) origem em outro ambiente = origem não visível ----
      const r = await ler(H, ...NOV);
      const out = `campanha:${OUT}`, lon = `campanha:${LON}`, cur = `campanha:${CUR}`;
      for (const l of [out, lon]) {
        assert.equal(linha(r, "SAFRA", l), undefined, l + ": sem linha na safra");
        assert.equal(linha(r, "MOVIMENTO", l), undefined, l + ": sem linha no movimento");
      }
      for (const nome of ["Campanha Outro Ambiente Hotel", "Campanha Cadeia Longa Hotel", "Campanha Nina Hotel", "Lia Produção"]) assert.ok(!JSON.stringify(r).includes(nome), nome);
      const movIG = await detalheConversaoCampanha(tx, { ...filtro(H, ...NOV), leitura: "MOVIMENTO", indicador: "contratos", linha: chaveOrigem("INSTAGRAM") });
      assert.ok(movIG.itens.some((i) => i.oportunidadeIds.includes(fLia)), "a oportunidade da Lia conta, na origem sem campanha");
      const painelNov = await painelMarketing(tx, H, { de: NOV[0], ate: NOV[1], unidadeId: null, agora: em(REF) });
      assert.equal(painelNov.linhas.find((l) => l.chave === `c:${OUT}`)?.contratos ?? 0, 0, "painel: a campanha de outro ambiente não recebe o contrato");
      // Foco r2 (P1): as MESMAS asserções com a revisão de privacidade (REPRESENTANTE_AUTORIZADO): outro ambiente (b) não abre.
      for (const revisarPrivacidade of [false, true]) {
        const detLia = await detalheContato(tx, H, kLia2, { revisarPrivacidade });
        const visLia = await lerAtribuicoesVisiveis(tx, H, "CLIENTE", lia, { revisarPrivacidade });
        const visFLia = await lerAtribuicoesVisiveis(tx, H, "FECHAMENTO", fLia, { revisarPrivacidade });
        assert.equal(detLia.origemCliente?.campanhaId ?? null, null, `revisar=${revisarPrivacidade}: detalhe do cartão visível sem a campanha`);
        assert.equal(visLia.vigente?.campanhaId ?? null, null, `revisar=${revisarPrivacidade}: histórico sem a campanha`);
        assert.equal(visFLia.herdadaDoCliente?.campanhaId ?? null, null, `revisar=${revisarPrivacidade}: herdada pela negociação sem a campanha`);
        for (const v of [detLia, visLia, visFLia]) {
          const texto = JSON.stringify(v);
          assert.ok(!texto.includes("Texto da equipe sobre a Lia") && !texto.includes("lia-secreta") && !texto.includes("Campanha Outro Ambiente Hotel"),
            `revisar=${revisarPrivacidade}: sem os textos`);
        }
        assert.equal(visLia.vigente?.origemCodigo, "INSTAGRAM", `revisar=${revisarPrivacidade}: a origem fica`);
      }

      // ---- (b) cadeia longa: busca até a origem com limite; sem prova da origem, oculta ----
      const ocultas = await atribuicoesOcultas(tx, H, [vigLu, vigMia, vigTeo, cx]);
      assert.ok(ocultas.has(vigLu), "cadeia acima do limite com origem anonimizada: oculta");
      assert.ok(ocultas.has(vigMia), "cadeia acima do limite sem origem provada: oculta (falha fechada)");
      assert.ok(ocultas.has(cx), "ciclo: oculta (falha fechada)");
      assert.equal(ocultas.has(vigTeo), false, "controle: cadeia no limite com a origem provada fica visível");
      assert.ok(linha(r, "MOVIMENTO", cur), "controle: a campanha da cadeia no limite recebe o contrato");
      // Foco r2 (P1): procedência não comprovada (c) também não abre na revisão de privacidade; o controle segue visível.
      const { classificarAtribuicoes } = await import("./atribuicao.ts");
      const classes = await classificarAtribuicoes(tx, H, [vigLu, vigMia, vigTeo, cx]);
      assert.deepEqual([vigLu, vigMia, cx, vigTeo].map((id) => classes.inacessiveis.has(id)), [true, true, true, false], "inacessíveis: (c) sim, controle não");
      for (const [alvo, rotulo] of [[mia, "Mia"], [lu, "Lu"]] as const) {
        const vis = await lerAtribuicoesVisiveis(tx, H, "CLIENTE", alvo, { revisarPrivacidade: true });
        assert.deepEqual([vis.vigente?.origemCodigo, vis.vigente?.campanhaId, vis.vigente?.motivo], ["GOOGLE", null, null], rotulo + ": revisão não abre (c)");
      }
      const visZe = await lerAtribuicoesVisiveis(tx, H, "CLIENTE", ze, { revisarPrivacidade: true });
      assert.ok(visZe.historico.length === 2 && visZe.historico.every((a) => a.campanhaId === null && a.motivo === null), "Zé (ciclo): revisão não abre (c)");
      assert.equal((await lerAtribuicoesVisiveis(tx, H, "CLIENTE", teo, { revisarPrivacidade: true })).vigente?.campanhaId, CUR, "controle com revisão: visível");
      const movGG = await detalheConversaoCampanha(tx, { ...filtro(H, ...NOV), leitura: "MOVIMENTO", indicador: "contratos", linha: chaveOrigem("GOOGLE") });
      assert.ok(movGG.itens.some((i) => i.oportunidadeIds.includes(fLu)), "a oportunidade do Lu conta, na origem sem campanha");
      assert.equal(painelNov.linhas.find((l) => l.chave === `c:${LON}`)?.contratos ?? 0, 0, "painel: a campanha da cadeia longa não recebe o contrato");
      await conferirDetalhe(r, H, ...NOV);

      // ---- (c) anonimizado (nome, aviso, editor) × atribuição oculta (campanha e textos) ----
      const baseH = await carregarBaseConversao(tx, filtro(H, ...NOV));
      const opNina = baseH.oportunidades.find((o) => o.id === fNina);
      assert.ok(opNina, "a oportunidade da Nina está na base");
      assert.deepEqual([opNina!.anonimizado, opNina!.atribuicaoOculta, opNina!.nome, opNina!.campanhaId], [false, true, "Nina Própria", null],
        "cartão comum: não anonimizado, atribuição oculta, nome próprio, sem campanha");
      const pessoas = await detalheConversaoCampanha(tx, { ...filtro(H, ...NOV), leitura: "SAFRA", indicador: "contatos", linha: LINHA_TOTAL });
      assert.ok(pessoas.itens.some((i) => i.id === `cliente:${nina}` && i.nome === "Nina Própria"), "nome próprio no detalhe");
      assert.ok(r.lacunas.semCampanha.itens.every((i) => i.id !== fNina || i.anonimizado === false), "sem aviso de anonimização");
      // Foco r2 (P1): o motivo (a), cartão anonimizado do ambiente atual, continua aberto só para a revisão de privacidade.
      assert.equal((await lerAtribuicoesVisiveis(tx, H, "CLIENTE", nina, { revisarPrivacidade: false })).vigente?.campanhaId ?? null, null, "(a) sem revisão: cortada");
      assert.equal((await lerAtribuicoesVisiveis(tx, H, "CLIENTE", nina, { revisarPrivacidade: true })).vigente?.campanhaId, NIN, "(a) com revisão: devolvida");
      assert.equal((await detalheContato(tx, H, kNina, { revisarPrivacidade: true })).origemCliente?.campanhaId, NIN, "(a) no detalhe com revisão: devolvida");

      // ---- (d) medido desde = primeiro contato visível até hoje ----
      const I = await empresa(c, "Buffet Índia sintético");
      const bI = await comercial(c, I);
      await travarConfiguracaoAgenda(tx, I, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
      await contato(I, "Ícaro Futuro", "11955550007", "2026-12-10");
      const isa = await cliente(c, I, "Isa Sem Origem", "11955550011");
      const fIsa = await negociacao(I, bI, isa, "2026-11-25");
      await contrato(fIsa, 3000, "2026-12-02");
      await fixarRelogio();
      const em3 = { agora: new Date("2026-12-03T15:00:00Z") };
      const rI = await ler(I, ...DEZ, em3);
      assert.equal(rI.medidoDesde, null, "cabeçalho: o cartão futuro não abre a medição");
      assert.ok(rI.cobertura.motivos.some((m) => m.codigo === "SEM_PRIMEIRO_CONTATO"), "aviso de cobertura: sem primeiro contato");
      assert.equal(rI.movimento.linhas.find((l) => l.tipo === "NAO_REGISTRADA")?.indicadores.contratos.quantidade, 1, "contrato em origem não registrada");
      assert.equal(rI.movimento.linhas.find((l) => l.tipo === "ANTERIOR_A_MEDICAO"), undefined, "nada anterior a uma medição que não existe");
      // Controle: lido em 11/12, o contato de 10/12 abre a medição e a negociação de 25/11 vira anterior a ela.
      const rI11 = await ler(I, ...DEZ, { agora: new Date("2026-12-11T15:00:00Z") });
      assert.equal(rI11.medidoDesde, "2026-12-10");
      assert.equal(rI11.movimento.linhas.find((l) => l.tipo === "ANTERIOR_A_MEDICAO")?.indicadores.contratos.quantidade, 1);

      // ---- (e) painel legado = conversão no fim efetivo dos fatos (min(fim pedido, hoje)), pelo mesmo relógio ----
      const J = await empresa(c, "Buffet Juliett sintético");
      const bJ = await comercial(c, J);
      await travarConfiguracaoAgenda(tx, J, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
      await contato(J, "Júlia Primeira", "11955550008", "2026-11-20");
      const jo = await cliente(c, J, "Jonas Corte", "11955550009");
      const fJo = await negociacao(J, bJ, jo, "2026-11-21");
      await contrato(fJo, 2600, "2026-12-02", "2026-12-20");
      await contato(J, "Jade Futura", "11955550010", "2026-12-10");
      // Foco r2 (P2): o mesmo contato (recebido em 02/12) com assinatura em 10/12, lido antes e depois da assinatura:
      // "contatos com contrato" (painel) e "assinaram" (safra da conversão) só contam depois de 10/12.
      const kai = await cliente(c, J, "Kai Assinatura", "11955550011");
      const fKai = await negociacao(J, bJ, kai, "2026-12-02");
      await contato(J, "Kai Assinatura", "11955550011", "2026-12-02", { clienteId: kai, fechamentoId: fKai });
      await contrato(fKai, 2700, "2026-12-10");
      await fixarRelogio();
      for (const [agora, esperado] of [["2026-12-03T15:00:00Z", [1, 0, 1, 0]], ["2026-12-10T02:00:00Z", [1, 0, 1, 0]],
        ["2026-12-11T15:00:00Z", [2, 0, 2, 1]], ["2026-12-21T20:00:00Z", [2, 1, 2, 1]]] as const) {
        const relogio = new Date(agora);
        const p = await painelMarketing(tx, J, { de: DEZ[0], ate: DEZ[1], unidadeId: null, agora: relogio });
        const cv = await ler(J, ...DEZ, { agora: relogio });
        const q = (b: ResumoConversao["movimento"], ind: string) => b.total.indicadores[ind].quantidade;
        assert.deepEqual([p.total.contratos, p.total.cancelamentos, p.total.contatos, p.total.contatosComContrato], esperado, agora + ": painel");
        assert.deepEqual([q(cv.movimento, "contratos"), q(cv.movimento, "cancelamentos"), q(cv.safra, "contatos"), q(cv.safra, "assinaram")], esperado,
          agora + ": conversão");
        assert.deepEqual([p.periodo.de, p.periodo.ate], [DEZ[0], DEZ[1]], "o painel devolve o período pedido");
      }

      // Focal r3 (P2): sem filtro.agora, o painel captura UM instante na entrada. O relógio controlado marca 23:59:59 de
      // 09/12 em São Paulo e vira para 00:00:01 de 10/12 na primeira consulta ao banco: a resposta inteira fica em 09/12
      // (a assinatura do Kai, em 10/12, não entra em "contatos com contrato", como não entra em contratos).
      const DataReal = Date;
      let instante = DataReal.parse("2026-12-10T02:59:59Z");
      class Relogio extends DataReal {
        constructor(...a: unknown[]) {
          super(a.length === 0 ? instante : 0);
          if (a.length) return Reflect.construct(DataReal, a, new.target) as Relogio;
        }
        static now() { return instante; }
      }
      const txVirada = { query: (sql: string, v?: unknown[]) => { instante = DataReal.parse("2026-12-10T03:00:01Z"); return tx.query(sql, v as never); } } as unknown as typeof tx;
      globalThis.Date = Relogio as DateConstructor;
      let virada: Awaited<ReturnType<typeof painelMarketing>>;
      try {
        virada = await painelMarketing(txVirada, J, { de: DEZ[0], ate: DEZ[1], unidadeId: null });
      } finally {
        globalThis.Date = DataReal;
      }
      assert.equal(instante, DataReal.parse("2026-12-10T03:00:01Z"), "o relógio virou durante a leitura");
      assert.deepEqual([virada.total.contratos, virada.total.cancelamentos, virada.total.contatos, virada.total.contatosComContrato], [1, 0, 1, 0],
        "virada da meia-noite: um só dia de referência (09/12)");

      // ---- (f) Focal r3 (P1): base SEM a 132 — a cadeia (motivo c) é verificada em marketing_atribuicoes mesmo sem a
      // tabela dos cartões; 100 elos (origem comprovada no limite) fica visível, 101 elos fica oculta para todos ----
      const K = await empresa(c, "Buffet Kilo sintético");
      const gestorK = await usuario("Gestão Kilo");
      await vincular(c, K, gestorK, "REPRESENTANTE_AUTORIZADO", "Gestão Kilo");
      await travarConfiguracaoAgenda(tx, K, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
      const bK = await comercial(c, K);
      const C100 = await campanha(K, gestorK, "c100-k", "Campanha Cem Elos Kilo", "GOOGLE");
      const C101 = await campanha(K, gestorK, "c101-k", "Campanha Cento e Um Elos Kilo", "GOOGLE");
      const cadeia = async (alvoTipo: string, alvoId: string, elos: number, campanhaId: string) => {
        const ids = Array.from({ length: elos }, () => randomUUID());
        await replica(async () => {
          for (let i = 0; i < elos; i++) {
            const vigente = i === elos - 1;
            await c.query(`INSERT INTO marketing_atribuicoes (id, empresa_id, alvo_tipo, alvo_id, origem_codigo, canal_atendimento, campanha_id, metodo, substitui_id, motivo,
                vigente, substituida_em, registrado_em)
              VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'GOOGLE', 'WHATSAPP', $5::uuid, 'INFORMADO', $6::uuid, $7, $8, $9::timestamptz, $10::timestamptz)`,
              [ids[i], K, alvoTipo, alvoId, campanhaId, i ? ids[i - 1] : null, i ? "Correção " + i : null, vigente, vigente ? null : dia("2026-11-07"), dia("2026-11-06")]);
          }
        });
        return ids[elos - 1];
      };
      const cli100 = await cliente(c, K, "Cem Elos", "11955550012");
      const cli101 = await cliente(c, K, "Cento e Um Elos", "11955550013");
      const vig100 = await cadeia("CLIENTE", cli100, LIMITE_CADEIA_ATRIBUICAO, C100);
      const vig101 = await cadeia("CLIENTE", cli101, LIMITE_CADEIA_ATRIBUICAO + 1, C101);
      const f100 = await negociacao(K, bK, cli100, "2026-11-10");
      await contrato(f100, 3100, "2026-11-12");
      const f101 = await negociacao(K, bK, cli101, "2026-11-10");
      await contrato(f101, 3200, "2026-11-12");
      const k100 = await contato(K, "Cem Elos", "11955550012", "2026-11-09", { clienteId: cli100 });
      const k101 = await contato(K, "Cento e Um Elos", "11955550013", "2026-11-09", { clienteId: cli101 });
      const kc100 = await cadeia("CONTATO", k100, LIMITE_CADEIA_ATRIBUICAO, C100);
      const kc101 = await cadeia("CONTATO", k101, LIMITE_CADEIA_ATRIBUICAO + 1, C101);
      await fixarRelogio();
      const { listarContatos } = carregarComBanco("lib/marketing/contatos.ts", c, () => null) as typeof import("./contatos.ts");
      const { tabelaAnonimizacaoExiste } = await import("./atribuicao.ts");
      await c.query("SAVEPOINT sem_132");
      try {
        await c.query("ALTER TABLE whatsapp_atendimento_oportunidades RENAME TO wao_fora_do_teste_sem_132");
        assert.equal(await tabelaAnonimizacaoExiste(tx), false, "base sem a 132");
        const clsK = await classificarAtribuicoes(tx, K, [vig100, vig101, kc100, kc101]);
        assert.deepEqual([vig100, vig101, kc100, kc101].map((x) => clsK.inacessiveis.has(x)), [false, true, false, true], "sem a 132: 101 elos inacessível, 100 visível");
        for (const revisarPrivacidade of [false, true]) {
          const rot = "sem a 132, revisar=" + revisarPrivacidade + ": ";
          const v100 = await lerAtribuicoesVisiveis(tx, K, "CLIENTE", cli100, { revisarPrivacidade });
          const v101 = await lerAtribuicoesVisiveis(tx, K, "CLIENTE", cli101, { revisarPrivacidade });
          assert.equal(v100.vigente?.campanhaId, C100, rot + "100 elos: histórico com a campanha");
          assert.deepEqual([v101.vigente?.origemCodigo, v101.vigente?.campanhaId ?? null, v101.vigente?.motivo ?? null, JSON.stringify(v101.vigente?.utm ?? {})],
            ["GOOGLE", null, null, "{}"], rot + "101 elos: histórico sem campanha nem textos");
          const lista = await listarContatos(tx, K, { revisarPrivacidade });
          assert.equal(lista.find((l) => l.id === k100)?.campanhaId, C100, rot + "lista: 100 elos com a campanha");
          assert.deepEqual([lista.find((l) => l.id === k101)?.campanhaId ?? null, lista.find((l) => l.id === k101)?.campanhaNome ?? null], [null, null],
            rot + "lista: 101 elos sem a campanha");
          const d101 = await detalheContato(tx, K, k101, { revisarPrivacidade });
          const vigD101 = d101.atribuicoes.find((a) => a.id === kc101);
          assert.deepEqual([vigD101?.campanhaId ?? null, vigD101?.motivo ?? null], [null, null], rot + "detalhe: a vigente de 101 elos sem campanha nem motivo");
          assert.equal(d101.origemCliente?.campanhaId ?? null, null, rot + "detalhe: origem do cliente de 101 elos sem a campanha");
          const d100 = await detalheContato(tx, K, k100, { revisarPrivacidade });
          assert.equal(d100.origemCliente?.campanhaId, C100, rot + "detalhe: origem do cliente de 100 elos com a campanha");
        }
        const pK = await painelMarketing(tx, K, { de: NOV[0], ate: NOV[1], unidadeId: null, agora: em(REF) });
        assert.equal(pK.linhas.find((l) => l.chave === "c:" + C101)?.contratos ?? 0, 0, "painel sem a 132: a campanha de 101 elos não recebe o contrato");
        assert.equal(pK.linhas.find((l) => l.chave === "c:" + C100)?.contratos, 1, "painel sem a 132: a campanha de 100 elos recebe o contrato");
        assert.equal(pK.total.contratos, 2, "painel sem a 132: os dois contratos contam");
      } finally {
        await c.query("ROLLBACK TO SAVEPOINT sem_132");
      }
    });

    // ---------- Rodada 3 do Astra no recorte: id opaco do sinal (P1) e lançamentos recortados sem mudar número (P3) ----------
    await t.test("rodada 3 do Astra (recorte): sinal sem EndToEndId no painel e no MCP; lançamentos recortados com paridade", async () => {
      const AGORA = new Date("2027-01-31T20:00:00Z");
      const L = await empresa(c, "Buffet Lima sintético");
      const gestorL = await usuario("Gestão Lima");
      const vinculoL = await vincular(c, L, gestorL, "REPRESENTANTE_AUTORIZADO", "Gestão Lima");
      await travarConfiguracaoAgenda(tx, L, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
      const bL = await comercial(c, L);
      // Dois sinais Pix de negociações diferentes, em janeiro, em garantia até 20/02 (sem contrato).
      const E2E = ["E12345678202701100000Lm123456789", "E12345678202701120000Ln123456789"];
      const fechamentos: string[] = [];
      for (const [i, nome] of ["Lara Sinal", "Leo Sinal"].entries()) {
        const cl = await cliente(c, L, nome, "1194444000" + i);
        const fL = await negociacao(L, bL, cl, "2027-01-0" + (5 + i));
        await contato(L, nome, "1194444000" + i, "2027-01-0" + (5 + i), { clienteId: cl, fechamentoId: fL });
        const evento = (await c.query<{ d: string }>(`SELECT data_evento::text AS d FROM fechamentos WHERE id = $1::uuid`, [fL])).rows[0].d;
        await c.query(`INSERT INTO pre_reserva_aceites (empresa_id, fechamento_id, cliente_id, inicio_evento, fim_evento, preco_aceito_centavos, sinal_centavos, recebedor, chave_pix, termos_versao, termos_aceitos)
          VALUES ($1::uuid, $2::uuid, $3::uuid, ($4::date + time '18:00') AT TIME ZONE 'UTC', ($4::date + time '21:00') AT TIME ZONE 'UTC', 300000, 10000, 'Teste', 'pix@example.test', '1', 'Teste')`,
        [L, fL, cl, evento]);
        await c.query(`INSERT INTO pre_reserva_recebimentos (empresa_id, fechamento_id, end_to_end_id, valor_centavos, confirmado_por, confirmado_em, sinal_garantido_centavos, garantia_ate)
          VALUES ($1::uuid, $2::uuid, $3, 10000, $4::uuid, $5::timestamptz, 10000, $6::timestamptz)`,
        [L, fL, E2E[i], gestorL, dia(i === 0 ? "2027-01-10" : "2027-01-12"), dia("2027-02-20")]);
        fechamentos.push(fL);
      }
      await fixarRelogio();

      // P1: o detalhe do sinal no painel (corpo da rota) e no MCP (dependência real do handler), com e sem financeiro:read.
      const tenantL: TenantComprovado = { empresaComprovada: L, membershipId: vinculoL.membership, usuarioId: gestorL, papelAtual: "REPRESENTANTE_AUTORIZADO" };
      const { conversaoNoTenant } = carregarComBanco("lib/integracoes/mcp/conversao-tenant.ts", c, () => null, {}, new Map()) as typeof import("../integracoes/mcp/conversao-tenant.ts");
      const j = (v: unknown) => JSON.parse(JSON.stringify(v));
      const pedidoSinal = { de: JAN[0], ate: JAN[1], leitura: "MOVIMENTO", indicador: "recebidoSemContratoVinculado", linha: LINHA_TOTAL };
      const daTela = j(await conversaoDoPainel(tx, tenantL, new URLSearchParams(pedidoSinal), true, AGORA)) as { quantidade: number; itens: Array<{ id: string; oportunidadeIds: string[] }> };
      const respostas: Array<[string, typeof daTela]> = [["painel", daTela]];
      for (const valores of [true, false]) {
        respostas.push(["MCP valores=" + valores, j(await conversaoNoTenant(tx, tenantL, true, pedidoSinal, { valores, agora: AGORA }))]);
        respostas.push(["MCP resumo valores=" + valores, j(await conversaoNoTenant(tx, tenantL, false, { de: JAN[0], ate: JAN[1] }, { valores, agora: AGORA }))]);
      }
      respostas.push(["painel resumo", j(await conversaoDoPainel(tx, tenantL, new URLSearchParams({ de: JAN[0], ate: JAN[1] }), false, AGORA))]);
      for (const [canal, r] of respostas) {
        const texto = JSON.stringify(r);
        for (const e2e of E2E) assert.ok(!texto.includes(e2e), canal + ": o EndToEndId do Pix não sai");
        assert.ok(!/E\d{20}[A-Za-z0-9]{11}/.test(texto), canal + ": nenhum identificador no formato EndToEndId");
      }
      for (const [canal, r] of respostas.filter(([n]) => !n.includes("resumo"))) {
        assert.equal(r.quantidade, 2, canal + ": os dois sinais");
        const ids = r.itens.map((i) => i.id);
        assert.equal(new Set(ids).size, 2, canal + ": dois sinais distinguíveis");
        for (const [k, fL] of fechamentos.entries()) {
          const item = r.itens.find((i) => i.oportunidadeIds.includes(fL));
          assert.equal(item?.id, "sinal:" + fL + ":1", canal + ": id opaco e estável do sinal " + k);
        }
      }
      // Estável entre leituras: o mesmo sinal tem o mesmo id com outro período e outra referência.
      const outraLeitura = await detalheConversaoCampanha(tx, { ...filtro(L, "2026-12-01", JAN[1], { agora: new Date("2027-01-20T20:00:00Z") }),
        leitura: "MOVIMENTO", indicador: "recebidoSemContratoVinculado", linha: LINHA_TOTAL });
      assert.deepEqual(outraLeitura.itens.map((i) => i.id).sort(), daTela.itens.map((i) => i.id).sort());

      // P3: o recorte dos lançamentos não muda número nenhum. Para toda empresa sintética, período e unidade: resumo e cada
      // detalhe (toda leitura, linha e indicador) com a carga recortada = com a carga completa antiga.
      const { carregarBaseConversao, cargaDoDetalhe, montarResumoConversao, montarDetalheConversao } = await import("./conversao-campanha.ts");
      const empresas = (await c.query<{ id: string }>(`SELECT DISTINCT empresa_id::text AS id FROM fechamentos ORDER BY 1`)).rows.map((r) => r.id);
      assert.ok(empresas.length >= 8, "várias empresas sintéticas: " + empresas.length);
      let completos = 0, recortados = 0, comparados = 0, semLancamentos = 0, comMovimento = 0;
      for (const e of empresas) {
        const unidades = (await c.query<{ id: string }>(`SELECT DISTINCT estabelecimento_id::text AS id FROM fechamentos WHERE empresa_id = $1::uuid AND estabelecimento_id IS NOT NULL ORDER BY 1`, [e])).rows.map((r) => r.id);
        for (const unidadeId of [null, ...unidades]) {
          for (const [de, ate] of [NOV, DEZ, JAN, ["2026-11-15", "2026-12-20"], ["2026-01-01", "2027-12-31"]] as ReadonlyArray<readonly [string, string]>) {
            for (const agora of [AGORA, new Date("2026-12-10T20:00:00Z")]) {
              const f = filtro(e, de, ate, { unidadeId, agora });
              const completa = await carregarBaseConversao(tx, f, "COMPLETO");
              const resumo = await carregarBaseConversao(tx, f, "RESUMO");
              const soPeriodo = await carregarBaseConversao(tx, f, "SO_PERIODO");
              // Rodada 4 do Astra (P3): detalhe que não soma lançamentos não carrega nenhum lançamento individual, só a
              // existência de movimento no período por contrato.
              const soExistencia = await carregarBaseConversao(tx, f, "SO_EXISTENCIA");
              assert.equal(soExistencia.lancamentos.length, 0, "sem lançamentos individuais");
              assert.ok(Array.isArray(soExistencia.contratosComMovimento));
              comMovimento += soExistencia.contratosComMovimento!.length;
              completos += completa.lancamentos.length; recortados += soPeriodo.lancamentos.length;
              const rotulo = `${e} ${unidadeId ?? "todas"} ${de}..${ate} ${agora.toISOString()}`;
              const esperado = montarResumoConversao(completa, f);
              assert.deepEqual(montarResumoConversao(resumo, f), esperado, rotulo + ": resumo");
              for (const b of [esperado.safra, esperado.movimento]) for (const l of [...b.linhas, b.total]) for (const indicador of Object.keys(l.indicadores)) {
                const p = { leitura: b.leitura, indicador, linha: l.chave };
                const carga = cargaDoDetalhe(b.leitura, indicador);
                const recortada = carga === "RESUMO" ? resumo : carga === "SO_PERIODO" ? soPeriodo : soExistencia;
                assert.deepEqual(montarDetalheConversao(recortada, f, p), montarDetalheConversao(completa, f, p), `${rotulo}: ${b.leitura}/${l.chave}/${indicador}`);
                comparados++;
                if (carga === "SO_EXISTENCIA") semLancamentos++;
                // Os indicadores que somam lançamentos são os únicos com carga de lançamentos.
                assert.equal(carga === "SO_EXISTENCIA", !["recebimentos", "estornos", "devolucoes", "recebidoLiquido"].includes(indicador), `${b.leitura}/${indicador}: carga ${carga}`);
              }
            }
          }
        }
      }
      assert.ok(comparados > 1000, "detalhes comparados: " + comparados);
      assert.ok(semLancamentos > 500, "detalhes sem lançamentos comparados: " + semLancamentos);
      assert.ok(comMovimento > 0, "a existência de movimento foi exercitada: " + comMovimento);
      assert.ok(recortados < completos, `a carga recortada lê menos lançamentos (${recortados} < ${completos})`);
    });

    await t.test("Astra r9 (P2): unidade efetiva da oportunidade igual no resumo de Marketing e na conversão", async () => {
      const M = await empresa(c, "Buffet Mike sintético");
      const gM = await usuario("Gestão Mike");
      await vincular(c, M, gM, "REPRESENTANTE_AUTORIZADO", "Gestão Mike");
      await travarConfiguracaoAgenda(tx, M, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
      const bM = await comercial(c, M);
      const IGM = await campanha(M, gM, "ig-mike", "Instagram Mike", "INSTAGRAM");
      const unidade = (codigo: string) => id(`INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, $3, 'SUSPENSO') RETURNING id::text AS id`,
        [M, codigo, `Sintético ${codigo}`]);
      const UA = await unidade("mike-a"), UB = await unidade("mike-b");
      /** Negociação (unidade da negociação) com o contato vinculado (unidade do cartão), ambos em dezembro, pela IG. */
      const caso = async (nome: string, telefone: string, unidadeNegociacao: string | null, unidadeContato: string | null) => {
        const cl = await cliente(c, M, nome, telefone);
        const f = await negociacao(M, bM, cl, "2026-12-05");
        const k = await contato(M, nome, telefone, "2026-12-05", { clienteId: cl, fechamentoId: f });
        // Unidades sintéticas (SUSPENSO, sem habilitação de agenda): como no filtro de unidade real acima, sem os gatilhos.
        await replica(async () => {
          await c.query(`UPDATE fechamentos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid`, [f, unidadeNegociacao]);
          await c.query(`UPDATE marketing_contatos SET estabelecimento_id = $2::uuid WHERE id = $1::uuid`, [k, unidadeContato]);
        });
        await atribuir(M, "CONTATO", k, "INSTAGRAM", IGM, "FORMULARIO_SITE", k, "2026-12-05");
        return { f, k };
      };
      await caso("Contato sem unidade, negociação na B", "11966660001", UB, null);
      await caso("Contato na A, negociação na B", "11966660002", UB, UA);
      await caso("Contato na A, negociação sem unidade", "11966660003", null, UA);
      // Unidade efetiva = a da negociação; sem ela, a do contato: A tem 1 (o 3º caso), B tem 2; todas, 3.
      for (const [unidadeId, esperado] of [[null, 3], [UA, 1], [UB, 2]] as const) {
        const rotulo = unidadeId === null ? "todas" : unidadeId === UA ? "A" : "B";
        const painel = await painelMarketing(tx, M, { de: DEZ[0], ate: DEZ[1], unidadeId, agora: em(REF) });
        const conv = await ler(M, ...DEZ, { unidadeId });
        assert.equal(painel.total.contatos, esperado, `${rotulo}: contatos no resumo de Marketing`);
        assert.equal(conv.safra.total.indicadores.contatos.quantidade, esperado, `${rotulo}: contatos na conversão`);
        assert.equal(painel.total.negociacoes, esperado, `${rotulo}: negociações no resumo de Marketing`);
        assert.equal(painel.linhas.find((l) => l.campanhaId === IGM)?.contatos ?? 0, linha(conv, "SAFRA", `campanha:${IGM}`)?.indicadores.contatos.quantidade ?? 0,
          `${rotulo}: a linha da campanha é igual nas duas leituras`);
        await conferirDetalhe(conv, M, ...DEZ, { unidadeId });
      }
    });
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(c);
  }
});

test("conversão no MCP (Astra r10): 10.001 itens devolvem a resposta completa, auditam 10.000 e marcam o último uso", { timeout: 120_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c: Client = await conectarDescartavel();
  try {
    await c.query("BEGIN");
    const { criarRepositorioOAuthPostgres } = await import("../integracoes/oauth/postgres.ts");
    const { hashSegredo, novoSegredo } = await import("../integracoes/oauth/repositorio.ts");
    const { registrarConversao } = await import("../integracoes/mcp/conversao.ts");
    const { ITENS_AUDITORIA_MAX } = await import("../integracoes/mcp/ferramentas.ts");
    const e = await empresa(c, "Buffet auditoria MCP sintético");
    const u = (await c.query<{ id: string }>(`INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo)
      VALUES($1,'Gestão MCP',$2,'ADMINISTRATIVO',true) RETURNING id::text AS id`, [randomUUID() + "@teste.invalid", SENHA_FALSA])).rows[0].id;
    const { membership } = await vincular(c, e, u, "ADMINISTRATIVO");
    // Repositório OAuth REAL sobre a transação do teste (desfeita no fim).
    const repo = criarRepositorioOAuthPostgres(() => executor(c), (w) => w(executor(c)));
    const CLIENTE = { clientId: "https://cliente.example.test/oauth/client.json", nome: "Cliente sintético", redirectUris: ["https://cliente.example.test/retorno"], validoAte: new Date(Date.now() + 3_600_000) };
    await repo.guardarCliente(CLIENTE);
    const concessao = await repo.criarConcessaoComCodigo({ usuarioId: u, empresaId: e, clientId: CLIENTE.clientId, clienteNome: CLIENTE.nome, redirectUri: CLIENTE.redirectUris[0],
      escopos: ["oportunidades:read"], recurso: "https://manager.example.test/api/mcp" }, hashSegredo(novoSegredo("kmc")), new Date(Date.now() + 60_000), "A".repeat(43));
    const tenant: TenantComprovado = { empresaComprovada: e, membershipId: membership, usuarioId: u, papelAtual: "ADMINISTRATIVO" };
    const N = ITENS_AUDITORIA_MAX + 1;
    const ferramentas: Record<string, (input: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>> = {};
    const pendentes: Promise<unknown>[] = [];
    registrarConversao({ registerTool: (nome: string, _d: unknown, h: never) => { ferramentas[nome] = h; } } as never,
      { concessaoId: concessao, usuarioId: u, empresaId: e, clientId: CLIENTE.clientId, escopos: ["oportunidades:read"], papel: "ADMINISTRATIVO" } as never, {
        env: { MCP_ENABLED: "true", INTELIGENCIA_ENABLED: "true", MCP_TENANT_ALLOWLIST: e },
        withTenantTransaction: (_s: unknown, _e: string, fn: (tx: unknown, t: TenantComprovado) => Promise<unknown>) => fn(executor(c), tenant),
        concessaoVigente: async () => true, leituraComercialPermitida: async () => true, agora: () => new Date(),
        // Leitura com 10.001 itens (detalhe) ou linhas (resumo: safra + movimento); o volume é o que importa para a auditoria.
        conversao: async (_tx: unknown, _t: unknown, detalhe: boolean) => detalhe
          ? { itens: Array.from({ length: N }, (_, i) => ({ id: "item-" + i })) }
          : { safra: { linhas: Array.from({ length: 5_000 }, (_, i) => ({ linha: "s" + i })) }, movimento: { linhas: Array.from({ length: 5_001 }, (_, i) => ({ linha: "m" + i })) } },
        // A mesma composição do registrador de produção (app/api/mcp/dependencias.ts): auditar e, com OK ou SEM_DADOS,
        // marcar o uso da concessão; aqui com a promessa guardada para o teste esperar.
        registrar: (evento: { concessaoId: string; resultado: string }) => {
          pendentes.push(repo.auditar({ evento: "FERRAMENTA", ...evento } as never)
            .then(() => (evento.resultado === "OK" || evento.resultado === "SEM_DADOS" ? repo.marcarUso(evento.concessaoId, true) : undefined)));
        },
      } as never);
    const auditoria = async () => (await c.query<{ capacidade: string; itens: number; resultado: string }>(`SELECT capacidade, itens, resultado FROM mcp_auditoria
      WHERE concessao_id=$1 ORDER BY id`, [concessao])).rows;
    const uso = async () => (await c.query<{ u: Date | null; f: Date | null }>("SELECT ultimo_uso_em AS u, ultima_ferramenta_em AS f FROM mcp_oauth_concessoes WHERE id=$1", [concessao])).rows[0];
    assert.equal((await uso()).f, null, "antes: nenhuma ferramenta usada");

    const detalhe = await ferramentas.iafest_detalhar_conversao_campanhas({});
    assert.equal(detalhe.isError, undefined);
    assert.equal(JSON.parse(detalhe.content[0].text).itens.length, N, "a resposta continua completa");
    await Promise.all(pendentes);
    assert.deepEqual(await auditoria(), [{ capacidade: "iafest_detalhar_conversao_campanhas", itens: ITENS_AUDITORIA_MAX, resultado: "OK" }], "auditoria com 10.000");
    const depois = await uso();
    assert.ok(depois.u !== null && depois.f !== null, "último uso da concessão atualizado");

    const resumo = await ferramentas.iafest_consultar_conversao_campanhas({});
    const lido = JSON.parse(resumo.content[0].text);
    assert.equal(lido.safra.linhas.length + lido.movimento.linhas.length, N, "resumo completo");
    await Promise.all(pendentes);
    assert.deepEqual((await auditoria()).map((a) => [a.capacidade, a.itens]), [["iafest_detalhar_conversao_campanhas", ITENS_AUDITORIA_MAX],
      ["iafest_consultar_conversao_campanhas", ITENS_AUDITORIA_MAX]], "resumo também auditado com o teto");
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(c);
  }
});
