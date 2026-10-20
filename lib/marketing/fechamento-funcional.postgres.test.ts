import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { carregarComBanco, cliente, cod, comercial, contratoAssinado, empresa, executor, fechamento, pedido, type Resposta, vincular, SENHA_FALSA } from "./harness-postgres.ts";
import type { Client as ClientePg } from "pg";

/** Identidade sintética da suíte (senha_hash falsa: não autentica) + vínculo com a empresa. */
async function pessoa(c: ClientePg, empresaId: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO", nome = "Pessoa sintética") {
  const usuario = (await c.query<{ id: string }>(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, $2, $3, $4, true) RETURNING id::text AS id`,
    [`${cod("u")}@marketing.test`, nome, SENHA_FALSA, papel])).rows[0].id;
  return vincular(c, empresaId, usuario, papel, nome);
}

/**
 * Fechamento funcional do Marketing (goal 20/10/2026) no PostgreSQL descartável, modelo 086, pelas ROTAS reais (guarda
 * administrativa dublada pela sessão sintética; tenant, plano e capacidades reais no banco; transporte simulado). Tudo
 * numa transação desfeita no fim. Cobre o que as suítes A/B/R1–R4 não cobriam:
 *   1. "Processar agora" com PROPOSTA_PARADA + TAREFA_INTERNA: simular não grava e lista só o alvo elegível; um ciclo
 *      cria exatamente uma tarefa (cliente e negociação); o segundo não duplica; não elegíveis sem tarefa; a outra
 *      empresa (com regra ativa e alvo elegível) fica intacta; regra pausada não produz efeito novo;
 *   2. prazo 0 (a configuração do roteiro de staging): negociação recém-criada já é alvo, uma vez só;
 *   3. campanha criada, listada e arquivada pela API; arquivada não volta nem é editada; isolamento A×B;
 *   4. origem manual (W1) relida depois de gravada; Equipe sem concessão grava origem e é recusada no admin;
 *   5. Essencial confirmado: admin do Marketing 403 RECURSO_FORA_DO_PLANO; origem manual 200 (Gestão e Equipe).
 */
const BASE = "http://127.0.0.1:3000";
const PREFIXO = "HOM-MKT-20261020";
const JANELA = { janelaInicio: "00:00", janelaFim: "23:59", fuso: "America/Sao_Paulo", fimDeSemana: true };
type Rota = { GET?: (r: unknown, ctx?: unknown) => Promise<Resposta>; POST?: (r: unknown, ctx?: unknown) => Promise<Resposta> };

/** Data local de São Paulo daqui a `dias` dias (festa futura). */
const diaSP = (dias: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(Date.now() + dias * 86_400_000));

test("Fechamento funcional do Marketing: tarefa da proposta parada, idempotência, campanha, origem manual e plano", { timeout: 300_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const envAntes = { habilitadas: process.env.MARKETING_AUTOMACOES_ENABLED, transporte: process.env.MARKETING_TRANSPORTE };
  process.env.MARKETING_AUTOMACOES_ENABLED = "true";
  delete process.env.MARKETING_TRANSPORTE; // padrão = simulado; nenhum provedor real
  const c: Client = await conectarDescartavel();
  try {
    const tx = executor(c);
    let sessao: unknown = null;
    const cache = new Map();
    const carregar = <T>(arquivo: string) => carregarComBanco(arquivo, c, () => sessao, {}, cache) as unknown as T;
    const automacoes = carregar<Rota>("app/api/admin/marketing/automacoes/route.ts");
    const campanhas = carregar<Rota>("app/api/admin/marketing/campanhas/route.ts");
    const atribuicoes = carregar<Rota>("app/api/admin/marketing/atribuicoes/route.ts");
    const chamar = async (rota: Rota, metodo: "GET" | "POST", url: string, corpo?: unknown) => {
      const r = await rota[metodo]!(pedido(`${BASE}${url}`, corpo, metodo));
      return { status: r.status, corpo: await r.json() };
    };
    const ok = async (rota: Rota, metodo: "GET" | "POST", url: string, corpo?: unknown) => {
      const r = await chamar(rota, metodo, url, corpo);
      assert.equal(r.status, 200, `${metodo} ${url}: ${JSON.stringify(r.corpo)}`);
      return r.corpo.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
    const recusa = async (rota: Rota, metodo: "GET" | "POST", url: string, corpo: unknown, status: number, codigo: string) => {
      const r = await chamar(rota, metodo, url, corpo);
      assert.deepEqual([r.status, r.corpo.codigo], [status, codigo], `${metodo} ${url} ${JSON.stringify(corpo)}`);
    };
    const n = async (sql: string, v: unknown[] = []) => Number((await c.query(sql, v)).rows[0].n);
    const URL_AUT = "/api/admin/marketing/automacoes";
    const como = (s: { sessao: unknown }) => { sessao = s.sessao; };
    const regraTarefa = (esperaDias: number) => ({ acao: "salvar-regra", tipo: "PROPOSTA_PARADA", versao: 0, acaoRegra: "TAREFA_INTERNA", esperaDias, ...JANELA,
      limiteFrequenciaDias: 30, maxTentativas: 3, templateTexto: null, templateProvedor: null });
    const ativarPelaRota = async (esperaDias: number) => {
      const salva = await ok(automacoes, "POST", URL_AUT, regraTarefa(esperaDias));
      await ok(automacoes, "POST", URL_AUT, { acao: "ativar", regraId: salva.regra.id, versao: salva.regra.versao });
      return salva.regra.id as string;
    };
    const efeitos = async (E: string) => ({
      execucoes: await n(`SELECT count(*)::int AS n FROM marketing_automacao_execucoes WHERE empresa_id = $1`, [E]),
      tarefas: await n(`SELECT count(*)::int AS n FROM marketing_tarefas WHERE empresa_id = $1`, [E]),
      envios: await n(`SELECT count(*)::int AS n FROM marketing_transporte_simulado WHERE empresa_id = $1`, [E]),
    });

    await c.query("BEGIN");
    const A = await empresa(c, `${PREFIXO} Empresa A`), B = await empresa(c, `${PREFIXO} Empresa B`);
    const gestaoA = await pessoa(c, A, "REPRESENTANTE_AUTORIZADO", "Gestão A"), equipeA = await pessoa(c, A, "ADMINISTRATIVO", "Equipe A");
    const gestaoB = await pessoa(c, B, "REPRESENTANTE_AUTORIZADO", "Gestão B");
    const baseA = await comercial(c, A), baseB = await comercial(c, B);
    const festa = diaSP(60);
    const negociacao = async (E: string, base: typeof baseA, nome: string, telefone: string, status: string, atualizadoHaDias: number) => {
      const cl = await cliente(c, E, `${PREFIXO} ${nome}`, telefone);
      return { cl, f: await fechamento(c, E, base, cl, { data: festa, status, atualizadoHaDias }) };
    };
    const elegivel = await negociacao(A, baseA, "Elegível", "5511977700001", "AGUARDANDO_CONTRATO", 3);
    const recente = await negociacao(A, baseA, "Atualizada hoje", "5511977700002", "AGUARDANDO_CONTRATO", 0);
    const rascunho = await negociacao(A, baseA, "Rascunho", "5511977700003", "RASCUNHO", 3);
    const assinada = await negociacao(A, baseA, "Contrato assinado", "5511977700004", "AGUARDANDO_CONTRATO", 3);
    await contratoAssinado(c, assinada.f, 4500, 4500);
    const elegivelB = await negociacao(B, baseB, "Elegível B", "5511977700009", "AGUARDANDO_CONTRATO", 3);

    let regraA = "", tarefaA = "";
    await t.test("1. Processar agora: simulação lista só o elegível; um ciclo = uma tarefa ligada a cliente e negociação; B intacta", async () => {
      como(gestaoB);
      await ativarPelaRota(1); // B: regra ativa e alvo elegível próprios — não podem ser tocados pelo processamento de A
      como(gestaoA);
      regraA = await ativarPelaRota(1);
      const sim = await ok(automacoes, "POST", URL_AUT, { acao: "simular", regraId: regraA });
      assert.deepEqual(sim.simulacao.alvos.map((x: { clienteId: string }) => x.clienteId), [elegivel.cl], "só o alvo elegível aparece");
      assert.deepEqual(await efeitos(A), { execucoes: 0, tarefas: 0, envios: 0 }, "simular não grava");

      const r = await ok(automacoes, "POST", URL_AUT, { acao: "processar" });
      assert.equal(r.planejamento.criadas, 1);
      assert.equal(r.processadas, 1);
      assert.equal(r.resultados.TAREFA_CRIADA, 1);
      const tarefas = (await c.query(`SELECT id::text, cliente_id::text, fechamento_id::text, titulo, status FROM marketing_tarefas WHERE empresa_id = $1`, [A])).rows;
      assert.equal(tarefas.length, 1);
      assert.deepEqual([tarefas[0].cliente_id, tarefas[0].fechamento_id, tarefas[0].status], [elegivel.cl, elegivel.f, "ABERTA"]);
      assert.equal(tarefas[0].titulo, `Retomar proposta parada — ${PREFIXO} Elegível`);
      tarefaA = tarefas[0].id;
      const exec = (await c.query(`SELECT estado, acao FROM marketing_automacao_execucoes WHERE empresa_id = $1`, [A])).rows;
      assert.deepEqual(exec, [{ estado: "TAREFA_CRIADA", acao: "TAREFA_INTERNA" }]);
      for (const outro of [recente, rascunho, assinada]) {
        assert.equal(await n(`SELECT count(*)::int AS n FROM marketing_automacao_execucoes WHERE cliente_id = $1`, [outro.cl]), 0, "não elegível sem execução");
        assert.equal(await n(`SELECT count(*)::int AS n FROM marketing_tarefas WHERE cliente_id = $1`, [outro.cl]), 0, "não elegível sem tarefa");
      }
      assert.deepEqual(await efeitos(A), { execucoes: 1, tarefas: 1, envios: 0 }, "tarefa interna não envia nada");
      assert.deepEqual(await efeitos(B), { execucoes: 0, tarefas: 0, envios: 0 }, "Processar agora de A não toca B");
    });

    await t.test("1. segundo Processar agora não duplica execução nem tarefa", async () => {
      const r = await ok(automacoes, "POST", URL_AUT, { acao: "processar" });
      assert.equal(r.planejamento.criadas, 0);
      assert.equal(r.processadas, 0);
      assert.deepEqual(await efeitos(A), { execucoes: 1, tarefas: 1, envios: 0 });
    });

    await t.test("1. isolamento: B não acha a regra nem a tarefa de A; o processamento de B (controle) cria só a de B", async () => {
      como(gestaoB);
      try {
        await recusa(automacoes, "POST", URL_AUT, { acao: "simular", regraId: regraA }, 404, "MARKETING_NAO_ENCONTRADO");
        await recusa(automacoes, "POST", URL_AUT, { acao: "concluir-tarefa", tarefaId: tarefaA }, 404, "MARKETING_NAO_ENCONTRADO");
        const r = await ok(automacoes, "POST", URL_AUT, { acao: "processar" });
        assert.equal(r.resultados.TAREFA_CRIADA, 1, "o alvo de B era elegível: o isolamento acima não é falta de alvo");
        assert.equal(await n(`SELECT count(*)::int AS n FROM marketing_tarefas WHERE empresa_id = $1 AND cliente_id = $2`, [B, elegivelB.cl]), 1);
        assert.deepEqual(await efeitos(A), { execucoes: 1, tarefas: 1, envios: 0 }, "processar B não toca A");
      } finally { como(gestaoA); }
    });

    await t.test("1. Equipe sem concessão não simula, não processa e não pausa", async () => {
      como(equipeA);
      try {
        await recusa(automacoes, "POST", URL_AUT, { acao: "processar" }, 403, "MARKETING_SEM_PERMISSAO");
        await recusa(automacoes, "POST", URL_AUT, { acao: "pausar", regraId: regraA }, 403, "MARKETING_SEM_PERMISSAO");
        const r = await chamar(automacoes, "GET", URL_AUT);
        assert.equal(r.status, 403);
      } finally { como(gestaoA); }
      assert.deepEqual(await efeitos(A), { execucoes: 1, tarefas: 1, envios: 0 });
    });

    await t.test("1. regra pausada: novo alvo elegível não recebe nada; estado final PAUSADA", async () => {
      await ok(automacoes, "POST", URL_AUT, { acao: "pausar", regraId: regraA });
      const nova = await negociacao(A, baseA, "Depois da pausa", "5511977700005", "AGUARDANDO_CONTRATO", 3);
      const r = await ok(automacoes, "POST", URL_AUT, { acao: "processar" });
      assert.deepEqual([r.planejamento.criadas, r.processadas], [0, 0]);
      assert.equal(await n(`SELECT count(*)::int AS n FROM marketing_automacao_execucoes WHERE cliente_id = $1`, [nova.cl]), 0);
      assert.deepEqual(await efeitos(A), { execucoes: 1, tarefas: 1, envios: 0 });
      assert.equal((await c.query(`SELECT status FROM marketing_automacao_regras WHERE id = $1`, [regraA])).rows[0].status, "PAUSADA");
    });

    await t.test("1. com o processamento desligado no servidor: 409 e nada gravado", async () => {
      const C = await empresa(c, `${PREFIXO} Empresa desligada`);
      const g = await pessoa(c, C, "REPRESENTANTE_AUTORIZADO");
      const base = await comercial(c, C);
      await negociacao(C, base, "Elegível desligada", "5511977700006", "AGUARDANDO_CONTRATO", 3);
      como(g);
      try {
        await ativarPelaRota(1);
        delete process.env.MARKETING_AUTOMACOES_ENABLED;
        await recusa(automacoes, "POST", URL_AUT, { acao: "processar" }, 409, "MARKETING_AUTOMACOES_DESLIGADAS");
        assert.deepEqual(await efeitos(C), { execucoes: 0, tarefas: 0, envios: 0 });
      } finally { process.env.MARKETING_AUTOMACOES_ENABLED = "true"; como(gestaoA); }
    });

    await t.test("2. prazo 0 (roteiro de staging): negociação recém-criada vira tarefa uma vez só", async () => {
      const C = await empresa(c, `${PREFIXO} Empresa prazo zero`);
      const g = await pessoa(c, C, "REPRESENTANTE_AUTORIZADO");
      const base = await comercial(c, C);
      const alvo = await negociacao(C, base, "Criada agora", "5511977700007", "AGUARDANDO_CONTRATO", 0);
      como(g);
      try {
        const regra = await ativarPelaRota(0);
        const sim = await ok(automacoes, "POST", URL_AUT, { acao: "simular", regraId: regra });
        assert.deepEqual(sim.simulacao.alvos.map((x: { clienteId: string }) => x.clienteId), [alvo.cl]);
        assert.equal((await ok(automacoes, "POST", URL_AUT, { acao: "processar" })).resultados.TAREFA_CRIADA, 1);
        assert.equal((await ok(automacoes, "POST", URL_AUT, { acao: "processar" })).processadas, 0);
        assert.deepEqual(await efeitos(C), { execucoes: 1, tarefas: 1, envios: 0 });
        await ok(automacoes, "POST", URL_AUT, { acao: "pausar", regraId: regra });
      } finally { como(gestaoA); }
    });

    await t.test("3. campanha (W2): criar, listar, arquivar; arquivada não volta nem é editada; B não vê nem altera", async () => {
      const URL_CAMP = "/api/admin/marketing/campanhas";
      const dados = { nome: `${PREFIXO} Campanha`, canal: "INSTAGRAM", origemCodigo: "INSTAGRAM", inicio: diaSP(0), utmSource: "instagram", utmMedium: "social" };
      como(equipeA);
      try { await recusa(campanhas, "POST", URL_CAMP, { acao: "criar", codigo: "hom-mkt-20261020-eq", ...dados }, 403, "MARKETING_SEM_PERMISSAO"); } finally { como(gestaoA); }
      const criada = (await ok(campanhas, "POST", URL_CAMP, { acao: "criar", codigo: "hom-mkt-20261020", ...dados })).campanha;
      assert.equal(criada.status, "ATIVA");
      const ids = async (url: string) => (await ok(campanhas, "GET", url)).campanhas.map((x: { id: string; status: string }) => `${x.id}:${x.status}`);
      assert.deepEqual(await ids(URL_CAMP), [`${criada.id}:ATIVA`]);
      como(gestaoB);
      try {
        assert.deepEqual(await ids(`${URL_CAMP}?arquivadas=1`), [], "B não lista a campanha de A");
        await recusa(campanhas, "POST", URL_CAMP, { acao: "arquivar", id: criada.id, versao: criada.versao }, 404, "MARKETING_NAO_ENCONTRADO");
      } finally { como(gestaoA); }
      const arquivada = (await ok(campanhas, "POST", URL_CAMP, { acao: "arquivar", id: criada.id, versao: criada.versao })).campanha;
      assert.equal(arquivada.status, "ARQUIVADA");
      assert.deepEqual(await ids(URL_CAMP), [], "arquivada sai da lista padrão");
      assert.deepEqual(await ids(`${URL_CAMP}?arquivadas=1`), [`${criada.id}:ARQUIVADA`], "e continua consultável");
      await recusa(campanhas, "POST", URL_CAMP, { acao: "reativar", id: criada.id, versao: arquivada.versao }, 409, "MARKETING_CAMPANHA_ARQUIVADA");
      await recusa(campanhas, "POST", URL_CAMP, { acao: "editar", id: criada.id, versao: arquivada.versao, ...dados, nome: "Outro nome" }, 409, "MARKETING_CAMPANHA_ARQUIVADA");
      assert.equal(await n(`SELECT count(*)::int AS n FROM marketing_campanhas WHERE empresa_id = $1`, [A]), 1);
      assert.equal(await n(`SELECT count(*)::int AS n FROM marketing_campanhas WHERE empresa_id = $1`, [B]), 0);
    });

    await t.test("4. origem manual (W1): gravada e relida; Equipe sem concessão grava; B não lê nem grava", async () => {
      const URL_ATR = "/api/admin/marketing/atribuicoes";
      await ok(atribuicoes, "POST", URL_ATR, { alvoTipo: "CLIENTE", alvoId: recente.cl, origemCodigo: "INDICACAO", detalhe: `${PREFIXO} indicação` });
      const relida = await ok(atribuicoes, "GET", `${URL_ATR}?alvoTipo=CLIENTE&alvoId=${recente.cl}`);
      assert.deepEqual([relida.vigente.origemCodigo, relida.vigente.metodo], ["INDICACAO", "INFORMADO"], "releitura = recarregar a tela");
      como(equipeA);
      try {
        await ok(atribuicoes, "POST", URL_ATR, { alvoTipo: "FECHAMENTO", alvoId: recente.f, origemCodigo: "INSTAGRAM" });
        assert.equal((await ok(atribuicoes, "GET", `${URL_ATR}?alvoTipo=FECHAMENTO&alvoId=${recente.f}`)).vigente.origemCodigo, "INSTAGRAM");
        await recusa(campanhas, "GET", "/api/admin/marketing/campanhas", undefined, 403, "MARKETING_SEM_PERMISSAO");
      } finally { como(gestaoA); }
      como(gestaoB);
      try {
        await recusa(atribuicoes, "GET", `${URL_ATR}?alvoTipo=CLIENTE&alvoId=${recente.cl}`, undefined, 404, "MARKETING_NAO_ENCONTRADO");
        await recusa(atribuicoes, "POST", URL_ATR, { alvoTipo: "CLIENTE", alvoId: recente.cl, origemCodigo: "GOOGLE" }, 404, "MARKETING_NAO_ENCONTRADO");
      } finally { como(gestaoA); }
      assert.equal(await n(`SELECT count(*)::int AS n FROM marketing_atribuicoes WHERE empresa_id = $1`, [B]), 0);
    });

    await t.test("5. Essencial confirmado: admin do Marketing 403 RECURSO_FORA_DO_PLANO; origem manual 200 (Gestão e Equipe)", async () => {
      const D = await empresa(c, `${PREFIXO} Empresa Essencial`);
      const g = await pessoa(c, D, "REPRESENTANTE_AUTORIZADO", "Gestão Essencial"), eq = await pessoa(c, D, "ADMINISTRATIVO", "Equipe Essencial");
      await c.query(`INSERT INTO empresa_assinaturas (empresa_id, situacao, teste_inicio, teste_fim) VALUES ($1, 'TESTE', clock_timestamp() - interval '2 days', clock_timestamp() + interval '20 days')`, [D]);
      const contratacao = (await c.query<{ id: string }>(`INSERT INTO assinatura_contratacoes (empresa_id, chave_idempotencia, plano, ciclo, catalogo_versao, valor_regular_centavos, valor_final_centavos, criada_por)
        VALUES ($1, $2, 'ESSENCIAL', 'MENSAL', 'sintetico', 9900, 9900, $3) RETURNING id::text AS id`, [D, randomUUID(), g.usuario])).rows[0].id;
      const sub = `sub-${cod("")}`;
      await c.query(`UPDATE assinatura_contratacoes SET estado = 'CONFIRMADA', confirmada_em = clock_timestamp(), pagamento_confirmacao_id = $2, provedor_assinatura_id = $3 WHERE id = $1`,
        [contratacao, `pg-${cod("")}`, sub]);
      await c.query(`UPDATE empresa_assinaturas SET situacao = 'ATIVA', plano = 'ESSENCIAL', ciclo = 'MENSAL', provedor = 'ASAAS', contratacao_atual_id = $2, provedor_assinatura_id = $3,
          periodo_atual_fim = clock_timestamp() + interval '29 days' WHERE empresa_id = $1`, [D, contratacao, sub]);
      const cl = await cliente(c, D, `${PREFIXO} Cliente Essencial`, "5511977700008");
      como(g);
      try {
        await recusa(campanhas, "GET", "/api/admin/marketing/campanhas", undefined, 403, "RECURSO_FORA_DO_PLANO");
        await recusa(automacoes, "POST", URL_AUT, regraTarefa(1), 403, "RECURSO_FORA_DO_PLANO");
        await ok(atribuicoes, "POST", "/api/admin/marketing/atribuicoes", { alvoTipo: "CLIENTE", alvoId: cl, origemCodigo: "INDICACAO" });
        como(eq);
        await recusa(automacoes, "GET", URL_AUT, undefined, 403, "RECURSO_FORA_DO_PLANO");
        await ok(atribuicoes, "POST", "/api/admin/marketing/atribuicoes", { alvoTipo: "CLIENTE", alvoId: cl, origemCodigo: "INSTAGRAM", detalhe: "Equipe corrigiu" });
        assert.equal((await ok(atribuicoes, "GET", `/api/admin/marketing/atribuicoes?alvoTipo=CLIENTE&alvoId=${cl}`)).vigente.origemCodigo, "INSTAGRAM");
      } finally { como(gestaoA); }
      assert.deepEqual(await efeitos(D), { execucoes: 0, tarefas: 0, envios: 0 });
      assert.equal(await n(`SELECT count(*)::int AS n FROM marketing_automacao_regras WHERE empresa_id = $1`, [D]), 0, "recusa antes de gravar a regra");
    });
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(c);
    if (envAntes.habilitadas === undefined) delete process.env.MARKETING_AUTOMACOES_ENABLED; else process.env.MARKETING_AUTOMACOES_ENABLED = envAntes.habilitadas;
    if (envAntes.transporte !== undefined) process.env.MARKETING_TRANSPORTE = envAntes.transporte;
  }
});
