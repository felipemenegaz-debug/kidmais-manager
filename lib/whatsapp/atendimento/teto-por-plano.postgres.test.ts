import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { conectarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { tetoDoMes } from "./teto-mensal.ts";
import { direitoAudioAtendimento, situacaoDireitoAtendimento, tetoIaDoPlano } from "./multiempresa.ts";
import { aplicar135, carregarMultiempresa, cod, fixturesMultiempresa, flags, semGanchos, SENHA } from "./harness-multiempresa.ts";
import type { AlvoEnvio, DependenciasWorker, PortaWallE } from "./worker.ts";

/**
 * P3 do Astra (r3 da entrega "Wall-e no Profissional", 29/11/2026): o teto mensal provado PELO WORKER (processarLote →
 * processarAtendimento), com o portão de plano real do MULTI (C4: contrato CONFIRMADA atual), para uma empresa de cada plano.
 * Até aqui o teto só era provado no modo piloto (teto-mensal.postgres.test.ts), onde o portão de plano não é consultado.
 *
 * PostgreSQL DESCARTÁVEL (modelo 112; a suíte aplica a 135 e a 117), chave WHATSAPP_ATENDIMENTO_MULTIEMPRESA real, recepção
 * Meta, serviço da equipe e worker REAIS; Wall-e e transporte falsos (nenhuma rede, nenhum modelo). Dados sintéticos.
 * A = piloto (fora do teto); E = Essencial; P = Profissional; R = Premium. Todas conectadas e com o Wall-e ligado.
 * Teto padrão 1.000 (o consumo é posto em 799/999 direto na linha agregada, para não gerar mil mensagens).
 *
 *  E  Essencial: o Wall-e não responde. Configurada no teste grátis; confirmado o Essencial vale o contrato (PLANO_NAO_INCLUI):
 *     a entrada já na fila não é reservada pelo worker, nenhum envio, nenhum consumo; a recepção nova nem grava.
 *  P/R  Profissional e Premium, com o MESMO resultado (Decisão de Felipe 29/11 e 30/11: mesmo teto, sem teto maior):
 *     1. 799 → o Wall-e responde → 800, estado AVISO (80%);
 *     2. 999 → o Wall-e responde → 1.000, estado ATINGIDO;
 *     3. ATINGIDO → nova entrada: o Wall-e nem é chamado, nada sai, a conversa vai à equipe com LIMITE_MENSAL;
 *     4. a equipe assume e responde → 1.001 (acima da franquia da Meta) e a mensagem sai pela conexão da própria empresa;
 *     5. isolamento: o consumo de P não mexe no de R, e vice-versa; a piloto não tem linha de consumo.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const UP_117 = ler("database/migrations/20261104_117_atendimento_multiempresa.sql");
const POS_117 = ler("database/checks/20261104_117_postcheck.sql");
const SEGREDO = Buffer.alloc(32, 7).toString("base64");
Object.assign(process.env, { WHATSAPP_CREDENTIAL_ENCRYPTION_KEY: SEGREDO, WHATSAPP_CREDENTIAL_KEY_VERSION: "1", META_GRAPH_API_VERSION: "v23.0" });
const CHAVE = "WHATSAPP_ATENDIMENTO_MULTIEMPRESA";
const MES = "to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM')";
const RESPOSTA = "Resposta sintética do Wall-e";

test("P3: teto mensal pelo worker, com o portão de plano do MULTI, para Essencial, Profissional e Premium", { timeout: 600_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") {
    t.skip("opt-in ausente: harness PostgreSQL não executado");
    return;
  }
  const envAntes = { chave: process.env[CHAVE], teto: process.env.WHATSAPP_TETO_MENSAL_RESPOSTAS };
  delete process.env.WHATSAPP_TETO_MENSAL_RESPOSTAS;
  const c = await conectarDescartavel();
  const q = (sql: string, v: unknown[] = []) => c.query(sql, v);
  try {
    await aplicar135(q);
    await q(UP_117); await q(POS_117);
    process.env[CHAVE] = "true";
    const criarUsuario = async (papel: string) => (await q(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Harness teto por plano', $2, $3, true) RETURNING id`, [`${cod("u")}@example.test`, SENHA, papel])).rows[0].id as string;
    const f = fixturesMultiempresa(q, criarUsuario);
    const A = await f.empresa("A piloto"), E = await f.empresa("E Essencial"), P = await f.empresa("P Profissional"), R = await f.empresa("R Premium");
    flags.piloto = A; flags.kproc = true; flags.regras = true; flags.ambiente = "staging";
    const sA = await f.sessao(A), sE = await f.sessao(E), sP = await f.sessao(P), sR = await f.sessao(R);
    const autor = sA.usuario_id;
    for (const e of [A, E, P, R]) await f.conectar(e, autor);

    // Contrato CONFIRMADA atual (o C4 lê assinatura_contratacoes pela contratacao_atual_id), como na confirmação do Asaas.
    const iniciarTeste = (e: string) => q(`INSERT INTO empresa_assinaturas (empresa_id, situacao, teste_inicio, teste_fim) VALUES ($1, 'TESTE', clock_timestamp() - interval '2 days', clock_timestamp() + interval '20 days')`, [e]);
    const contratar = async (e: string, plano: "ESSENCIAL" | "PROFISSIONAL" | "PREMIUM") => {
      const contratacao = (await q(`INSERT INTO assinatura_contratacoes (empresa_id, chave_idempotencia, plano, ciclo, catalogo_versao, valor_regular_centavos, valor_final_centavos, criada_por)
        VALUES ($1, $2, $3, 'MENSAL', 'sintetico', 9900, 9900, $4) RETURNING id::text AS id`, [e, randomUUID(), plano, autor])).rows[0].id as string;
      const sub = `sub-${randomBytes(4).toString("hex")}`;
      await q(`UPDATE assinatura_contratacoes SET estado = 'CONFIRMADA', confirmada_em = clock_timestamp(), pagamento_confirmacao_id = $2, provedor_assinatura_id = $3 WHERE id = $1`,
        [contratacao, `pg-${randomBytes(4).toString("hex")}`, sub]);
      await q(`UPDATE empresa_assinaturas SET situacao = 'ATIVA', plano = $4, ciclo = 'MENSAL', provedor = 'ASAAS', contratacao_atual_id = $2, provedor_assinatura_id = $3,
          periodo_atual_fim = clock_timestamp() + interval '29 days' WHERE empresa_id = $1`, [e, contratacao, sub, plano]);
    };
    // E configura o Wall-e e recebe uma entrada ainda no teste grátis (C4 TESTE = SIM); depois confirma o Essencial e o
    // contrato passa a valer (o C4 lê o contrato antes do teste). Isenção não serve aqui: a guarda da 074 não deixa
    // empresa isenta contratar nem isentar quem já tem contratação.
    for (const e of [E, P, R]) await iniciarTeste(e);
    await contratar(P, "PROFISSIONAL"); await contratar(R, "PREMIUM");

    const { servico, worker, meta } = carregarMultiempresa();
    const config = { ativo: true, nome: "Buffet sintético", perguntas: [], limites: { respostasPor24h: 50 }, wallE: { ativo: true } };
    for (const s of [sA, sE, sP, sR]) await servico.salvarConfiguracao(s as never, config);

    // Situação de direito pelo módulo real, na mesma conexão de controle.
    const cx = () => c as never;
    assert.deepEqual([await situacaoDireitoAtendimento(cx(), P), await situacaoDireitoAtendimento(cx(), R)], ["PLANO_INCLUI", "PLANO_INCLUI"], "P e R: o plano inclui");

    const chamadasWallE: string[] = [];
    const porta: PortaWallE = { async responder(e) {
      chamadasWallE.push(e.empresa);
      return { saidas: [{ texto: RESPOSTA, anexo: null, fontes: [] }], contexto: {} as never, passagem: null };
    } };
    const envios: { contato: string; alvo: AlvoEnvio; texto: string | null }[] = [];
    const deps: DependenciasWorker = {
      interpretar: null,
      enviar: async (contato, conteudo, alvo) => { envios.push({ contato, alvo, texto: (conteudo as { texto?: string }).texto ?? null }); return cod("wamid."); },
      wallE: porta,
    };
    let seq = 100;
    const contato = () => `556192${String(seq++).padStart(7, "0")}`;
    const entrada = (e: string, ct: string, texto = "quanto custa a festa?") => ({ phoneNumberId: f.numero(e), wabaId: f.waba(e), id: cod("wamid.in."), contato: ct, texto, timestamp: Date.now(), nomePerfil: "Cliente Sintético" });
    const receber = (e: string, ct: string) => meta.receberEventosMeta({ entradas: [entrada(e, ct)], status: [] }, { automacaoGlobal: true });
    const processar = async () => {
      for (let i = 0; i < 6; i++) {
        const r = await worker.processarLote(deps, { maxTarefas: 10 });
        if (r.estado === "SEM_TAREFA" || r.estado === "DESLIGADO") return;
      }
    };
    const enviosPara = (e: string, ct: string) => envios.filter((x) => x.alvo.empresaId === e && x.contato === ct);
    const conversa = async (e: string, ct: string) => (await q("SELECT * FROM whatsapp_atendimento_conversas WHERE empresa_id = $1 AND contato = $2", [e, ct])).rows[0];
    const entradaDe = async (e: string, ct: string) => (await q(`SELECT m.estado FROM whatsapp_atendimento_mensagens m JOIN whatsapp_atendimento_conversas cv ON cv.id = m.conversa_id
      WHERE m.empresa_id = $1 AND cv.contato = $2 AND m.direcao = 'ENTRADA' ORDER BY m.criada_em DESC LIMIT 1`, [e, ct])).rows[0]?.estado as string | undefined;
    const linhas = async (e: string) => Number((await q("SELECT count(*)::int AS n FROM whatsapp_atendimento_consumo_mensal WHERE empresa_id = $1", [e])).rows[0].n);
    const teto = (e: string) => tetoDoMes(c as never, e, "staging");
    const fixar = (e: string, n: number) => q(`INSERT INTO whatsapp_atendimento_consumo_mensal (empresa_id, ambiente, mes, usadas) VALUES ($1, 'staging', ${MES}, $2)
      ON CONFLICT (empresa_id, ambiente, mes) DO UPDATE SET usadas = EXCLUDED.usadas`, [e, n]);

    // ——— E: Essencial ———
    const ctE = contato();
    await receber(E, ctE);
    assert.equal(await situacaoDireitoAtendimento(cx(), E), "TESTE", "E: ainda no teste grátis");
    assert.deepEqual([await direitoAudioAtendimento(cx(), E), await tetoIaDoPlano(cx(), E)], [true, null], "E: no teste grátis, áudio e sem teto próprio");
    assert.equal(await entradaDe(E, ctE), "PENDENTE", "E: entrada gravada no teste grátis");
    await contratar(E, "ESSENCIAL");
    assert.equal(await situacaoDireitoAtendimento(cx(), E), "PLANO_NAO_INCLUI", "E: com o contrato vale o Essencial");
    // Wall-e no Essencial, F1 (29/12/2026): direito ao áudio e teto de IA pelo contrato real, cada um pelo próprio plano.
    assert.deepEqual([await direitoAudioAtendimento(cx(), E), await direitoAudioAtendimento(cx(), P), await direitoAudioAtendimento(cx(), R)], [false, true, true], "áudio: só Profissional e Premium");
    assert.deepEqual([await tetoIaDoPlano(cx(), E), await tetoIaDoPlano(cx(), P), await tetoIaDoPlano(cx(), R)], [{ moeda: "USD", custoDiario: 0.4, custoMensal: 2 }, null, null], "teto de IA: só o Essencial");
    await processar();
    assert.equal(await entradaDe(E, ctE), "PENDENTE", "E: o worker não reserva a entrada de empresa sem o recurso no plano");
    assert.equal(chamadasWallE.filter((x) => x === E).length, 0, "E: o Wall-e não é chamado");
    assert.equal(envios.filter((x) => x.alvo.empresaId === E).length, 0, "E: nada sai");
    assert.equal(await linhas(E), 0, "E: nenhum consumo");
    const ctE2 = contato();
    await receber(E, ctE2);
    assert.equal(await entradaDe(E, ctE2), undefined, "E: a recepção nova confirma sem gravar");

    // ——— P e R: o mesmo teto, pelo worker ———
    const sessaoDe: Record<string, typeof sP> = { [P]: sP, [R]: sR };
    for (const [X, rotulo, outra] of [[P, "Profissional", R], [R, "Premium", P]] as const) {
      const outraAntes = (await teto(outra))?.usadas;

      // 1. 799 → 800: AVISO.
      await fixar(X, 799);
      const c1 = contato();
      await receber(X, c1);
      await processar();
      assert.deepEqual(enviosPara(X, c1).map((x) => x.texto), [RESPOSTA], `${rotulo}: o Wall-e responde com 799 usadas`);
      assert.equal(enviosPara(X, c1)[0].alvo.empresaId, X, `${rotulo}: sai pela própria empresa`);
      assert.deepEqual([(await teto(X))?.usadas, (await teto(X))?.estado], [800, "AVISO"], `${rotulo}: 800 de 1.000, aviso em 80%`);

      // 2. 999 → 1.000: ATINGIDO.
      await fixar(X, 999);
      const c2 = contato();
      await receber(X, c2);
      await processar();
      assert.equal(enviosPara(X, c2).length, 1, `${rotulo}: a última vaga ainda responde`);
      assert.deepEqual([(await teto(X))?.usadas, (await teto(X))?.estado], [1000, "ATINGIDO"], `${rotulo}: 1.000 de 1.000`);

      // 3. ATINGIDO: nem chama o Wall-e, nada sai, a conversa vai à equipe com LIMITE_MENSAL.
      const chamadas0 = chamadasWallE.length;
      const c3 = contato();
      await receber(X, c3);
      await processar();
      assert.equal(chamadasWallE.length, chamadas0, `${rotulo}: no teto o Wall-e nem é chamado`);
      assert.equal(enviosPara(X, c3).length, 0, `${rotulo}: nada sai no teto`);
      const cv3 = await conversa(X, c3);
      assert.equal(cv3.estado, "AGUARDANDO_HUMANO", `${rotulo}: a conversa vai à equipe`);
      assert.deepEqual(cv3.passagem?.motivos, ["LIMITE_MENSAL"], `${rotulo}: o resumo diz teto mensal`);
      assert.equal(await entradaDe(X, c3), "PROCESSADA", `${rotulo}: a entrada termina PROCESSADA`);
      assert.equal((await teto(X))?.usadas, 1000, `${rotulo}: consumo intacto no teto`);

      // 4. A equipe continua: assume, responde, soma acima da franquia e a mensagem sai pela conexão da empresa.
      const s = sessaoDe[X];
      await servico.controlarAtendimento(s as never, { acao: "assumir", conversaId: cv3.id, versao: Number(cv3.versao) });
      const cv3b = await conversa(X, c3);
      await servico.controlarAtendimento(s as never, { acao: "enviar", conversaId: cv3b.id, versao: Number(cv3b.versao), texto: "Oi! Aqui é da equipe (sintético)." });
      assert.deepEqual([(await teto(X))?.usadas, (await teto(X))?.acimaDaFranquia], [1001, true], `${rotulo}: a equipe soma acima da franquia`);
      await processar();
      assert.deepEqual(enviosPara(X, c3).map((x) => x.texto), ["Oi! Aqui é da equipe (sintético)."], `${rotulo}: a resposta da equipe sai`);
      assert.equal(chamadasWallE.length, chamadas0, `${rotulo}: e o Wall-e continua sem ser chamado`);

      // 5. Isolamento: a outra empresa paga não mudou.
      assert.equal((await teto(outra))?.usadas, outraAntes, `${rotulo}: o consumo da outra empresa não muda`);
    }
    assert.equal(await linhas(A), 0, "A piloto: fora do teto, sem linha de consumo");
    assert.deepEqual([(await teto(P))?.usadas, (await teto(R))?.usadas], [1001, 1001], "P e R terminam iguais: mesmo teto nos dois planos");
  } finally {
    semGanchos();
    if (envAntes.chave === undefined) delete process.env[CHAVE]; else process.env[CHAVE] = envAntes.chave;
    if (envAntes.teto === undefined) delete process.env.WHATSAPP_TETO_MENSAL_RESPOSTAS; else process.env.WHATSAPP_TETO_MENSAL_RESPOSTAS = envAntes.teto;
    await c.end();
  }
});
