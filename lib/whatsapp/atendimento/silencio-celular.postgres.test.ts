import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { conectarDescartavel } from "../../comercial/postgres-descartavel.ts";
import type { DbExecutor } from "../../db/contracts.ts";
import { adiado, carregarAtendimento, cod, db, noPrazo, withTransaction } from "./harness-postgres.ts";
import * as multiempresaReal from "./multiempresa.ts";
import * as silencioReal from "./silencio-celular.ts";
import { silencioDoWallE } from "./silencio.ts";
import * as tetoReal from "./teto-mensal.ts";
import type { ConteudoSaida } from "./transporte.ts";
import type { PortaWallE } from "./worker.ts";

/**
 * F3 do Wall-e no Essencial (30/12/2026): a equipe responde pelo celular ⇒ o Wall-e fica quieto na conversa por 1, 7 ou 15
 * dias; na virada do mês ele volta só às conversas que pararam pelo limite. Serviço e worker REAIS no PostgreSQL
 * descartável (modelo 131; a suíte aplica a 135 e a 144). Dados sintéticos, nenhuma rede.
 *  S1 eco cala: a mensagem seguinte fica no histórico, sem envio e sem fila da equipe; o motivo e as datas na lista;
 *  S2 borda do prazo com 7, 1 e 15 dias, e a volta sozinha; o prazo conta da ÚLTIMA resposta;
 *  S3 "Devolver ao Wall-e" encerra; eco anterior à devolução que chega depois não cala; eco novo cala de novo;
 *  S4 corridas: entrada na fila, resposta pronta na fila, eco durante o modelo, durante a transcrição e durante o envio;
 *     prazo aumentado durante a passagem para a equipe; falha passageira ao ler o silêncio;
 *     tarefa largada pelo worker antes do eco; prazo aumentado com a entrada ou a resposta na fila, e no meio do modelo;
 *  S5 encerrada que reabre, foto, áudio, PARAR e pausa durante o silêncio; assumida e aguardando equipe não mudam;
 *  S6 isolamento: o mesmo contato em outra empresa e a outra conversa da mesma empresa seguem com o Wall-e;
 *  S7 virada: volta só com limite de mês anterior, sem ninguém assumir, com saldo, sem silêncio e sem pausa;
 *  S8 a configuração guarda só a escolha diferente de 7 e recusa valor fora de 1, 7 e 15.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const SENHA = `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`;
const LIGADA = { WHATSAPP_ATENDIMENTO_ECOS_META: "true" } as unknown as NodeJS.ProcessEnv;
const DIA = 86_400_000, MIN = 60_000;

test("F3: silêncio de 1, 7 ou 15 dias depois da resposta pelo celular, e a volta na virada do mês", { timeout: 600_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const VARIAVEIS = { WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO: "modelo", WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO: "R6-teste-sintetico", WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS: "5561900000000", WHATSAPP_ATENDIMENTO_AUDIO: "true", WHATSAPP_TETO_MENSAL_RESPOSTAS: undefined, AI_BUDGET_JSON: undefined };
  const antes = Object.fromEntries(Object.keys(VARIAVEIS).map((k) => [k, process.env[k]]));
  const definir = (valores: Record<string, string | undefined>) => { for (const [k, v] of Object.entries(valores)) if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  definir(VARIAVEIS);
  const c = await conectarDescartavel();
  const q = (sql: string, v: unknown[] = []) => c.query(sql, v);
  try {
    if (!(await q("SELECT to_regclass('public.whatsapp_atendimento_consumo_mensal') IS NOT NULL AS e")).rows[0].e) {
      await q("SET kidmais.portao_135 = 'deploy-novo-live-sem-gravador-antigo'");
      await q(ler("database/migrations/20261123_135_whatsapp_consumo_mensal.sql"));
      await q("RESET kidmais.portao_135");
    }
    await q(ler("database/migrations/20261129_144_whatsapp_audio_transcrito.sql"));
    const id = async (sql: string, v: unknown[]) => (await q(sql, v)).rows[0].id as string;
    let seqNumero = 0;
    async function conectar(e: string, usuario: string, numero: string, waba: string) {
      await q(`WITH instante AS (SELECT clock_timestamp() AS agora)
        INSERT INTO whatsapp_conexoes(ambiente,empresa_id,meta_app_id,business_id,waba_id,phone_number_id,numero_exibicao,nome_verificado,coexistencia_confirmada,status,escopos,credencial_cifrada,credencial_iv,credencial_tag,credencial_chave_versao,token_tipo,token_expira_em,meta_validada_em,criada_por_usuario_id,sessao_referencia_id,criada_em,atualizada_em)
        SELECT 'STAGING',$1::uuid,'1622943079270352','1591095999057604',$2,$3,'+55 61 90000-0000','Buffet sintético',true,'CONFIGURADA',ARRAY['whatsapp_business_messaging'],$4,$5,$6,1,'bearer',NULL,agora,$7::uuid,$8::uuid,agora,agora FROM instante`,
        [e, waba, numero, randomBytes(48), randomBytes(12), randomBytes(16), usuario, randomUUID()]);
    }
    const BASE = { ativo: true, nome: "Buffet sintético", perguntas: [], limites: { respostasPor24h: 100 }, wallE: { ativo: true } };
    // Ganchos do worker: antes de cada leitura do portão e na leitura do silêncio (com a configuração já lida).
    let noPortao: (motivo: string) => Promise<void> = async () => {}, naLeituraDoSilencio: (tx: DbExecutor) => Promise<void> = async () => {};
    const ganchos = {
      "./multiempresa.ts": { ...multiempresaReal,
        lerPortao: async (motivo: string, f: () => Promise<unknown>) => { await noPortao(motivo); return multiempresaReal.lerPortao(motivo, f); } },
      "./silencio-celular.ts": { ...silencioReal, automaticaCalada: async (...a: Parameters<typeof silencioReal.automaticaCalada>) => { await naLeituraDoSilencio(a[0]); return silencioReal.automaticaCalada(...a); } },
    };
    // Antes de cada consulta do serviço e do worker: o gancho pode falhar como o banco falharia.
    let naConsulta: (sql: string) => Promise<void> = async () => {};
    const vigiar = (x: DbExecutor) => ({ query: async (sql: string, v?: unknown[]) => { await naConsulta(sql); return x.query(sql, v as never); } }) as unknown as DbExecutor;
    const banco = { db: () => vigiar(db()), withTransaction: <T,>(f: (tx: DbExecutor) => Promise<T>) => withTransaction((tx) => f(vigiar(tx))) } as never;
    /** Falha uma vez, na primeira consulta que casar, depois de `antes`. */
    const falharNa = (alvo: RegExp, antes: () => Promise<unknown> = async () => {}) => { naConsulta = async (sql) => { if (!alvo.test(sql)) return; naConsulta = async () => {}; await antes(); throw new Error("canceling statement due to statement timeout"); }; };
    async function empresa() {
      const e = await id("INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Empresa sintética (silêncio)', 'PROVISIONAMENTO') RETURNING id", [cod("sc")]);
      await q("UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid", [e]);
      const u = await id("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Harness silêncio', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id", [`${cod("u")}@example.test`, SENHA]);
      const m = await id("INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'REPRESENTANTE_AUTORIZADO') RETURNING id", [e, u]);
      await q("UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid", [m]);
      seqNumero += 1;
      const numero = "39" + String(Date.now()).slice(-7) + seqNumero, waba = "29" + String(Date.now()).slice(-7) + seqNumero;
      await conectar(e, u, numero, waba);
      const sessao = { usuario_id: u, papel: "REPRESENTANTE_AUTORIZADO" } as never;
      // A empresa conta no teto (para ele, a piloto é outra), para a virada do mês usar a conta real.
      const h = carregarAtendimento(e, "staging", ganchos, { ...tetoReal, contaNoTeto: (x: string) => tetoReal.contaNoTeto(x, "00000000-0000-4000-8000-000000000000") }, banco);
      const configurar = (extra: object = {}) => h.servico.salvarConfiguracao(sessao, { ...BASE, ...extra });
      await configurar();
      return { e, sessao, numero, waba, configurar, ...h };
    }
    type Emp = Awaited<ReturnType<typeof empresa>>;
    const envios: { contato: string; texto: string }[] = [];
    let noModelo: () => Promise<void> = async () => {}, noEnvio: () => Promise<void> = async () => {}, naTranscricao: () => Promise<void> = async () => {};
    let transcreveu = true, passagem: unknown = null, silencio = false;
    const wallE: PortaWallE = { responder: async () => { await noModelo(); if (passagem) return { saidas: silencio ? [] : [{ texto: "Vou chamar a equipe", anexo: null, fontes: [] }], contexto: {} as never, passagem: passagem as never, silencio }; return { saidas: [{ texto: "Resposta sintética do Wall-e", anexo: null, fontes: [] }], contexto: {} as never, passagem: null }; } };
    const deps = { interpretar: async () => ({ intencao: "OUTRO" as const, perguntaId: null, data: null, convidados: null }), wallE,
      enviar: async (contato: string, conteudo: ConteudoSaida) => { await noEnvio(); envios.push({ contato, texto: conteudo.tipo === "TEXTO" ? conteudo.texto : conteudo.tipo }); return cod("gs-"); },
      direitoModelo: async () => true, direitoAudio: async () => true, transcricaoDisponivel: () => true, baixarAudio: async () => ({}) as never,
      transcrever: async () => { await naTranscricao(); if (!transcreveu) return { ok: false } as never; return { ok: true as const, texto: "Quero um orçamento" } as never; } };
    let seq = 100;
    const contato = () => `55619000${String(seq++).padStart(5, "0")}`;
    const receber = (h: Emp, x: string, texto: string | null = "Olá, quero saber mais", extra: object = {}) =>
      h.servico.receberEntrada({ id: cod("evt-"), app: "KidmaisManager", source: x, texto, timestamp: Date.now(), nomePerfil: null, ...extra } as never);
    const eco = async (h: Emp, x: string, idade = 5000) =>
      assert.equal(await h.servico.receberEco({ id: cod("wamid.S-"), contato: x, texto: "Oi, aqui é a equipe", timestamp: Math.floor((Date.now() - idade) / 1000) * 1000 }, { empresa: h.e, numero: { phoneNumberId: h.numero, wabaId: h.waba }, env: LIGADA }), "MENSAGEM");
    const processar = (h: Emp) => h.worker.processarLote(deps as never, { maxTarefas: 20 });
    const conversa = async (h: Emp, x: string) => (await q("SELECT * FROM whatsapp_atendimento_conversas WHERE empresa_id = $1 AND contato = $2", [h.e, x])).rows[0];
    const agir = async (h: Emp, x: string, acao: "assumir" | "retomar" | "encerrar") => { const k = await conversa(h, x); await h.servico.controlarAtendimento(h.sessao, { acao, conversaId: k.id, versao: Number(k.versao) }); };
    const respostas = (x: string) => envios.filter((s) => s.contato === x).length;
    const naLista = async (h: Emp, x: string) => (await h.servico.listarAtendimento(h.sessao)).conversas.find((k) => k.contato === x)!;
    const estados = async (h: Emp, x: string, direcao: string) => (await q("SELECT m.estado FROM whatsapp_atendimento_mensagens m JOIN whatsapp_atendimento_conversas v ON v.id = m.conversa_id WHERE v.empresa_id = $1 AND v.contato = $2 AND m.direcao = $3 AND m.fonte IS DISTINCT FROM '{}'::jsonb AND (m.fonte IS NULL OR m.fonte->>'tipo' IS DISTINCT FROM 'APP_WHATSAPP') ORDER BY m.criada_em, m.id", [h.e, x, direcao])).rows.map((r) => r.estado as string);
    /** Uma conversa já atendida uma vez pelo Wall-e. */
    const atendida = async (h: Emp) => { const x = contato(); await receber(h, x); await processar(h); assert.equal(respostas(x), 1); return x; };
    /** Escreve, processa e diz se o Wall-e respondeu. */
    const responde = async (h: Emp, x: string) => { const n = respostas(x); await receber(h, x, "E o preço?"); await processar(h); return respostas(x) === n + 1; };
    const A = await empresa(), B = await empresa();

    // S1
    const s1 = await atendida(A);
    await eco(A, s1);
    assert.equal(await responde(A, s1), false, "S1: calado");
    assert.equal((await conversa(A, s1)).estado, "IA", "S1: não entra na fila da equipe");
    assert.equal((await conversa(A, s1)).contexto?.avisoEquipe, undefined, "S1: nenhum aviso de passagem por e-mail");
    const l1 = await naLista(A, s1), cel = l1.silencio!.celular!;
    assert.equal(Date.parse(cel.ate) - Date.parse(cel.em), 7 * DIA, "S1: 7 dias da resposta");
    assert.equal(silencioDoWallE(l1, { ligado: true, uso: null, audioNoPlano: true, agora: new Date() })?.tipo, "CELULAR");

    // S2
    const s2 = await atendida(A);
    await eco(A, s2, 7 * DIA + MIN);
    assert.equal(await responde(A, s2), true, "S2: 7 dias e 1 minuto: o Wall-e volta sozinho");
    assert.equal((await naLista(A, s2)).silencio?.celular ?? null, null);
    await eco(A, s2, 7 * DIA - MIN);
    assert.equal(await responde(A, s2), false, "S2: faltando 1 minuto, ainda calado");
    await A.configurar({ silencioCelularDias: 1 });
    assert.equal(await responde(A, s2), true, "S2: a escolha de 1 dia vale na hora");
    await eco(A, s2, DIA - MIN);
    assert.equal(await responde(A, s2), false, "S2: 1 dia conta da última resposta");
    await A.configurar({ silencioCelularDias: 15 });
    const s2b = await atendida(A);
    await eco(A, s2b, 15 * DIA + MIN);
    assert.equal(await responde(A, s2b), true, "S2: 15 dias e 1 minuto");
    await eco(A, s2b, 15 * DIA - MIN);
    assert.equal(await responde(A, s2b), false, "S2: 15 dias menos 1 minuto");
    await A.configurar();

    // S3
    await agir(A, s1, "retomar");
    assert.equal(await responde(A, s1), true, "S3: devolvida, responde");
    await eco(A, s1, 2 * MIN);
    assert.equal(await responde(A, s1), true, "S3: eco de antes da devolução que chegou atrasado não cala");
    await q("UPDATE whatsapp_atendimento_auditoria SET criada_em = criada_em - interval '1 hour' WHERE empresa_id = $1 AND acao = 'retomar'", [A.e]);
    const s3 = await atendida(A);
    await eco(A, s3, 3 * MIN); await agir(A, s3, "retomar");
    assert.equal(await responde(A, s3), true);
    await new Promise((r) => setTimeout(r, 2100));
    await eco(A, s3, 0);
    assert.equal(await responde(A, s3), false, "S3: resposta nova pelo celular cala de novo");

    // S4
    const s4a = contato(); await receber(A, s4a); await eco(A, s4a); await processar(A);
    assert.equal(respostas(s4a), 0, "S4: entrada na fila deixa de valer"); assert.deepEqual(await estados(A, s4a, "ENTRADA"), ["PROCESSADA"]);
    const s4b = contato(); await receber(A, s4b); await A.worker.processarLote(deps as never, { maxTarefas: 1 });
    assert.deepEqual(await estados(A, s4b, "SAIDA"), ["PENDENTE"], "S4: resposta pronta, ainda não enviada");
    await eco(A, s4b); await processar(A);
    assert.equal(respostas(s4b), 0); assert.deepEqual(await estados(A, s4b, "SAIDA"), ["CANCELADA"], "S4: não sai");
    const s4c = contato(); let vezes = 0; noModelo = async () => { vezes++; await eco(A, s4c); }; await receber(A, s4c); await processar(A); noModelo = async () => {};
    assert.equal(vezes, 1, "S4: o modelo foi chamado"); assert.equal(respostas(s4c), 0, "S4: eco enquanto o modelo escrevia"); assert.equal((await conversa(A, s4c)).estado, "IA");
    const audio = { midia: { tipo: "AUDIO", id: "1234567890" } };
    const s4d = contato(); naTranscricao = async () => { vezes++; await eco(A, s4d); }; await receber(A, s4d, null, audio); await processar(A); naTranscricao = async () => {};
    assert.equal(vezes, 2, "S4: a transcrição foi chamada"); assert.equal(respostas(s4d), 0, "S4: eco durante a transcrição"); assert.equal((await conversa(A, s4d)).estado, "IA", "S4: o áudio não leva a conversa para a fila");
    const s4e = contato(), chegou = adiado(), solta = adiado();
    noEnvio = async () => { chegou.liberar(); await solta.p; }; await receber(A, s4e);
    const emVoo = processar(A); await noPrazo(chegou.p, 15_000, "S4: envio iniciado");
    await noPrazo(eco(A, s4e), 15_000, "S4: o eco não espera o provedor"); solta.liberar(); await emVoo; noEnvio = async () => {};
    assert.equal(respostas(s4e), 1, "S4: o que já estava no provedor sai"); assert.equal(await responde(A, s4e), false, "S4: e depois cala");

    const s4f = contato(); await receber(A, s4f);
    const k4f = await conversa(A, s4f);
    await q("UPDATE whatsapp_atendimento_mensagens SET estado = 'PROCESSANDO', iniciada_em = clock_timestamp() - interval '11 minutes' WHERE conversa_id = $1", [k4f.id]);
    await eco(A, s4f); await A.servico.recuperarTrabalhosInterrompidos();
    assert.equal((await conversa(A, s4f)).estado, "IA", "S4: tarefa largada pelo worker não leva a conversa calada para a fila"); assert.deepEqual(await estados(A, s4f, "ENTRADA"), ["FALHOU"]);
    const s4g = contato(); await receber(A, s4g);
    await q("UPDATE whatsapp_atendimento_mensagens SET estado = 'PROCESSANDO', iniciada_em = clock_timestamp() - interval '11 minutes' WHERE conversa_id = $1", [(await conversa(A, s4g)).id]);
    await A.servico.recuperarTrabalhosInterrompidos();
    assert.equal((await conversa(A, s4g)).estado, "AGUARDANDO_HUMANO", "S4: sem resposta pelo celular, vai para a equipe como antes");
    const s4i = contato(); await receber(A, s4i);
    await q("UPDATE whatsapp_atendimento_mensagens SET estado = 'PROCESSANDO', iniciada_em = clock_timestamp() - interval '11 minutes' WHERE conversa_id = $1", [(await conversa(A, s4i)).id]);
    await eco(A, s4i); await agir(A, s4i, "retomar"); await A.servico.recuperarTrabalhosInterrompidos();
    assert.equal((await conversa(A, s4i)).estado, "IA", "S4: tarefa largada antes do eco não desfaz a devolução ao Wall-e"); assert.equal(await responde(A, s4i), true);
    // Prazo de 1 dia e eco de 2 dias: não cala. Salvar 7 dias com a tarefa no meio do caminho passa a calar.
    for (const [caso, passos] of [["entrada na fila", 0], ["resposta na fila", 1]] as const) {
      await A.configurar({ silencioCelularDias: 1 });
      const x = await atendida(A); await eco(A, x, 2 * DIA); await receber(A, x, "E o preço?");
      if (passos) await A.worker.processarLote(deps as never, { maxTarefas: passos });
      await A.configurar(); await processar(A);
      assert.equal(respostas(x), 1, `S4: prazo aumentado com ${caso}`); assert.equal((await conversa(A, x)).estado, "IA", `S4: ${caso}: fora da fila da equipe`);
    }
    await A.configurar({ silencioCelularDias: 1 });
    const s4h = await atendida(A); await eco(A, s4h, 2 * DIA); noModelo = async () => { await A.configurar(); }; await receber(A, s4h, "E o preço?"); await processar(A); noModelo = async () => {};
    assert.equal(respostas(s4h), 1, "S4: prazo aumentado enquanto o modelo escrevia"); await A.configurar();
    // O mesmo com o Wall-e passando a conversa para a equipe, com texto e em silêncio: nada é aplicado. Pedido de pausa vale.
    const usadas = async () => Number((await q("SELECT coalesce(sum(usadas),0)::int AS n FROM whatsapp_atendimento_consumo_mensal WHERE empresa_id = $1", [A.e])).rows[0].n);
    for (const [motivo, emSilencio, estado] of [["NEGOCIACAO", false, "IA"], ["NEGOCIACAO", true, "IA"], ["PARAR_A_CONFIRMAR", true, "AGUARDANDO_HUMANO"]] as const) {
      await A.configurar({ silencioCelularDias: 1 });
      const x = await atendida(A); await eco(A, x, 2 * DIA); const gasto = await usadas();
      passagem = { motivos: [motivo], em: new Date().toISOString(), resumo: "" }; silencio = emSilencio; noModelo = async () => { await A.configurar(); };
      await receber(A, x, "Consegue um desconto?"); await processar(A); noModelo = async () => {}; passagem = null; silencio = false;
      const k = await conversa(A, x), caso = `S4: ${motivo}${emSilencio ? " em silêncio" : ""}`;
      assert.equal(k.estado, estado, caso); assert.equal(respostas(x), 1, caso); assert.equal(await usadas(), gasto, `${caso}: nada consumido`);
      if (estado === "IA") { assert.equal(k.passagem ?? null, null, `${caso}: sem passagem`); assert.equal(k.contexto?.avisoEquipe, undefined, `${caso}: sem aviso`); }
      else assert.ok(k.contexto?.semAutomatico, `${caso}: a marca fica`);
    }
    await A.configurar();
    // Wall-e fora do ar (texto fixo de encaminhamento) com o prazo já aumentado: cala, e o retorno diz isso.
    const falhar = () => { throw new Error("modelo fora do ar"); };
    await A.configurar({ silencioCelularDias: 1 });
    const s4j = await atendida(A); await eco(A, s4j, 2 * DIA); let gasto = await usadas(); noModelo = async () => { await A.configurar(); falhar(); };
    await receber(A, s4j, "E o preço?"); assert.equal(await A.worker.processarAtendimento(deps as never), "PROCESSADA", "S4: calada não é passagem"); noModelo = async () => {};
    assert.equal((await conversa(A, s4j)).estado, "IA"); assert.equal(await usadas(), gasto, "S4: Wall-e fora do ar e calada: nada consumido");
    // O salvamento que chega DEPOIS de o prazo ser lido espera a passagem terminar: nunca fica no meio. Com o texto fixo, a
    // trava da empresa já segurava; na passagem em silêncio, só a trava da configuração.
    /** O salvamento está parado por uma trava que ESTA sessão da passagem segura? */
    const bloqueado = async (passagemPid: number, trecho: string, terminou: () => boolean) => {
      for (const fim = Date.now() + 15_000; Date.now() < fim && !terminou(); await new Promise((r) => setTimeout(r, 50)))
        if ((await q("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND $2::int = ANY(pg_blocking_pids(pid)) AND strpos(query, $1) > 0", [trecho, passagemPid])).rows.length) return true;
      return false;
    };
    for (const emSilencio of [false, true]) {
      await A.configurar({ silencioCelularDias: 1 });
      const x = await atendida(A); await eco(A, x, 2 * DIA); let salvou = false, salvando: Promise<void> | null = null, esperou = false;
      noModelo = async () => { naLeituraDoSilencio = async (tx) => { naLeituraDoSilencio = async () => {}; const { pid } = (await tx.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]; salvando = A.configurar().then(() => { salvou = true; }); esperou = await bloqueado(pid, emSilencio ? "INSERT INTO whatsapp_atendimento_config" : "FROM empresas", () => salvou); }; if (!emSilencio) falhar(); };
      if (emSilencio) { passagem = { motivos: ["NEGOCIACAO"], em: new Date().toISOString(), resumo: "" }; silencio = true; }
      await receber(A, x, "E o preço?"); await A.worker.processarAtendimento(deps as never); noModelo = async () => {}; passagem = null; silencio = false; await noPrazo(salvando!, 15_000, "S4: salvamento depois da passagem");
      assert.equal(esperou, true, `S4: o salvamento espera a passagem${emSilencio ? " em silêncio" : ""}`); assert.equal((await conversa(A, x)).estado, "AGUARDANDO_HUMANO"); await processar(A);
    }
    // Limite diário esgotado com o prazo aumentado logo antes da passagem.
    await A.configurar({ silencioCelularDias: 1, limites: { respostasPor24h: 1 } });
    const s4l = await atendida(A); await eco(A, s4l, 2 * DIA); let armado = true; noPortao = async (motivo) => { if (armado && motivo === "LEITURA_EMPRESA") { armado = false; await A.configurar(); } };
    await receber(A, s4l, "E o preço?"); assert.equal(await A.worker.processarAtendimento(deps as never), "PROCESSADA", "S4: limite diário e calada"); noPortao = async () => {};
    assert.equal(armado, false); assert.equal((await conversa(A, s4l)).estado, "IA");
    // Falha passageira ao ler o silêncio depois da resposta do modelo: volta à fila e a conversa segue calada, fora da equipe.
    await A.configurar({ silencioCelularDias: 1 });
    const s4m = await atendida(A); await eco(A, s4m, 2 * DIA); gasto = await usadas();
    noModelo = async () => { await A.configurar(); naLeituraDoSilencio = async () => { naLeituraDoSilencio = async () => {}; throw new Error("canceling statement due to statement timeout"); }; };
    await receber(A, s4m, "E o preço?"); assert.equal(await A.worker.processarAtendimento(deps as never), "ADIADA", "S4: falha passageira adia"); noModelo = async () => {};
    assert.deepEqual((await estados(A, s4m, "ENTRADA")).at(-1), "PENDENTE"); assert.equal((await conversa(A, s4m)).estado, "IA", "S4: falha passageira não leva à equipe");
    await processar(A); assert.equal(respostas(s4m), 1); assert.equal((await conversa(A, s4m)).estado, "IA"); assert.equal(await usadas(), gasto);

    // Áudio que não deu para transcrever, com o prazo aumentado no meio: cala; falha passageira ao conferir a 082: adia.
    for (const falha of [false, true]) {
      await A.configurar({ silencioCelularDias: 1 });
      const x = await atendida(A); await eco(A, x, 2 * DIA); transcreveu = false;
      naTranscricao = async () => { await A.configurar(); if (falha) falharNa(/attname='origem_grupo_id'/); };
      await receber(A, x, null, audio); assert.equal(await A.worker.processarAtendimento(deps as never), falha ? "ADIADA" : "PROCESSADA", `S4: áudio${falha ? " com falha passageira" : ""}`);
      naTranscricao = async () => {}; assert.equal((await conversa(A, x)).estado, "IA"); assert.equal((await estados(A, x, "ENTRADA")).at(-1), falha ? "PENDENTE" : "PROCESSADA");
      await processar(A); transcreveu = true; assert.equal((await conversa(A, x)).estado, "IA"); assert.equal(respostas(x), 1);
    }
    // Qualquer outra falha antes de responder: calada, a conversa não vai para a equipe; sem silêncio, vai como antes.
    for (const calada of [true, false]) {
      await A.configurar({ silencioCelularDias: 1 });
      const x = await atendida(A); if (calada) await eco(A, x, 2 * DIA); await receber(A, x, "E o preço?");
      falharNa(/AS texto_origem FROM/, () => A.configurar());
      assert.equal(await A.worker.processarAtendimento(deps as never), calada ? "PROCESSADA" : "ENCAMINHADA", `S4: falha geral, calada ${calada}`);
      assert.equal((await conversa(A, x)).estado, calada ? "IA" : "AGUARDANDO_HUMANO"); assert.equal((await estados(A, x, "ENTRADA")).at(-1), "FALHOU");
    }
    // A equipe respondeu e devolveu ao Wall-e com a tarefa em andamento: a falha dela é de uma versão que já passou.
    await A.configurar();
    const s4n = await atendida(A); await receber(A, s4n, "E o preço?"); falharNa(/AS texto_origem FROM/, async () => { await eco(A, s4n); await agir(A, s4n, "retomar"); });
    assert.equal(await A.worker.processarAtendimento(deps as never), "PROCESSADA", "S4: falha de tarefa antiga não é passagem"); assert.equal((await conversa(A, s4n)).estado, "IA", "S4: falha de tarefa antiga não desfaz a devolução");
    assert.equal((await estados(A, s4n, "ENTRADA")).at(-1), "FALHOU"); assert.equal(await responde(A, s4n), true, "S4: e o Wall-e responde a próxima");

    // S5
    const s5 = await atendida(A); await eco(A, s5); await agir(A, s5, "encerrar");
    assert.equal(await responde(A, s5), false); assert.equal((await conversa(A, s5)).estado, "IA", "S5: reabre em silêncio");
    await receber(A, s5, null); await receber(A, s5, null, audio); await processar(A);
    assert.equal((await conversa(A, s5)).estado, "IA", "S5: foto e áudio ficam no histórico"); assert.equal(respostas(s5), 1);
    await receber(A, s5, "PARAR"); assert.equal((await conversa(A, s5)).nao_contatar, true, "S5: PARAR vale no silêncio");
    const s5b = await atendida(A); await eco(A, s5b); await receber(A, s5b, "Por favor, não me mande mais mensagens por enquanto");
    const k5b = await conversa(A, s5b);
    assert.ok(k5b.nao_contatar || k5b.contexto?.semAutomatico, "S5: pedido de pausa vale no silêncio");
    const s5c = await atendida(A); await agir(A, s5c, "assumir"); const v5c = Number((await conversa(A, s5c)).versao); await eco(A, s5c);
    assert.equal((await conversa(A, s5c)).estado, "HUMANO"); assert.equal(Number((await conversa(A, s5c)).versao), v5c, "S5: assumida: a tela do atendente não fica desatualizada");
    const s5d = contato(); await receber(A, s5d, null); assert.equal((await conversa(A, s5d)).estado, "AGUARDANDO_HUMANO"); await eco(A, s5d);
    assert.equal(await responde(A, s5d), false); assert.equal((await conversa(A, s5d)).estado, "AGUARDANDO_HUMANO", "S5: a passagem anterior continua valendo");

    // S6
    const s6 = await atendida(A); await receber(B, s6); await processar(B); const n6 = respostas(s6);
    await eco(A, s6); await receber(B, s6, "E o preço?"); await processar(B);
    assert.equal(respostas(s6), n6 + 1, "S6: a outra empresa segue atendendo o mesmo contato"); assert.equal((await naLista(B, s6)).silencio?.celular ?? null, null);
    assert.equal(await responde(A, await atendida(A)), true, "S6: as outras conversas seguem");

    // S7
    const MES = "to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM')";
    const fixar = (n: number) => q(`INSERT INTO whatsapp_atendimento_consumo_mensal (empresa_id, ambiente, mes, usadas) VALUES ($1, 'staging', ${MES}, $2) ON CONFLICT (empresa_id, ambiente, mes) DO UPDATE SET usadas = EXCLUDED.usadas`, [A.e, n]);
    const parada = async (mes: string | null = "2020-01") => {
      const x = contato(); await fixar(1000); await receber(A, x); await processar(A); await fixar(10);
      const k = await conversa(A, x); assert.equal(k.estado, "AGUARDANDO_HUMANO"); assert.deepEqual(k.passagem.motivos, ["LIMITE_MENSAL"]);
      if (mes) await q("UPDATE whatsapp_atendimento_conversas SET passagem = jsonb_set(passagem, '{limite,mes}', to_jsonb($2::text)) WHERE id = $1", [k.id, mes]);
      return x;
    };
    const s7 = await parada(); await processar(A);
    assert.equal(respostas(s7), 0, "S7: a mensagem antiga não é respondida");
    assert.equal(await responde(A, s7), true, "S7: a família escreveu de novo: volta"); assert.equal(respostas(s7), 1, "S7: só a nova");
    const k7 = await conversa(A, s7); assert.equal(k7.estado, "IA"); assert.equal(k7.contexto?.avisoEquipe, undefined, "S7: saiu da fila");
    const s7h = await parada("2020-01"), inicioDoMes = (await q(`SELECT (date_trunc('month', clock_timestamp() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo') AS i`)).rows[0].i as Date;
    if (Date.now() - inicioDoMes.getTime() < 30 * DIA - 10 * MIN) {
      await receber(A, s7h, "Escrita antes da virada", { timestamp: inicioDoMes.getTime() - MIN }); await processar(A);
      assert.equal((await conversa(A, s7h)).estado, "AGUARDANDO_HUMANO", "S7: escrita antes da virada e entregue depois: segue com a equipe"); assert.equal(respostas(s7h), 0);
      assert.deepEqual((await conversa(A, s7h)).passagem.motivos, ["LIMITE_MENSAL"], "S7: nem passou pelo Wall-e");
    }
    assert.equal(await responde(A, await parada(null)), false, "S7: no mesmo mês, segue com a equipe");
    const s7b = await parada(); await agir(A, s7b, "assumir"); assert.equal(await responde(A, s7b), false, "S7: assumida, segue com a equipe");
    const s7c = await parada(); await fixar(1000); assert.equal(await responde(A, s7c), false, "S7: mês novo também sem saldo"); await fixar(10);
    const s7d = await parada(); await eco(A, s7d); assert.equal(await responde(A, s7d), false, "S7: a equipe respondeu pelo celular");
    const s7e = await parada(); await q("UPDATE whatsapp_atendimento_conversas SET contexto = contexto #- '{avisoEquipe}', passagem = jsonb_set(passagem, '{motivos}', '[\"NEGOCIACAO\"]') WHERE empresa_id = $1 AND contato = $2", [A.e, s7e]);
    assert.equal(await responde(A, s7e), false, "S7: outro motivo, segue com a equipe");
    const s7f = await parada(); await q("UPDATE whatsapp_atendimento_conversas SET passagem = passagem - 'limite' WHERE empresa_id = $1 AND contato = $2", [A.e, s7f]);
    assert.equal(await responde(A, s7f), false, "S7: passagem que não guardou o mês, segue com a equipe");
    const s7g = await parada(); await receber(A, s7g, null); assert.equal((await conversa(A, s7g)).estado, "AGUARDANDO_HUMANO", "S7: foto não traz o Wall-e de volta");

    // S8
    const guardada = async () => (await q("SELECT configuracao FROM whatsapp_atendimento_config WHERE empresa_id = $1", [A.e])).rows[0].configuracao;
    assert.equal("silencioCelularDias" in (await guardada()), false);
    await A.configurar({ silencioCelularDias: 15 }); assert.equal((await guardada()).silencioCelularDias, 15);
    await A.configurar({ silencioCelularDias: 7 }); assert.equal("silencioCelularDias" in (await guardada()), false, "S8: 7 explícito também não é gravado");
    await assert.rejects(A.configurar({ silencioCelularDias: 3 }));
  } finally {
    definir(antes);
    await c.end();
  }
});
