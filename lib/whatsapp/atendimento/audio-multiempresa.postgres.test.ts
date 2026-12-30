import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { conectarDescartavel } from "../../comercial/postgres-descartavel.ts";
import type { Interpretacao } from "./core.ts";
import { aplicar135, barreira, carregarMultiempresa, cod, comGancho, falhaUmaVez, fixturesMultiempresa, flags, semGanchos, SENHA } from "./harness-multiempresa.ts";
import type { AlvoEnvio, DependenciasWorker } from "./worker.ts";

/**
 * Wall-e A1 r3 (Astra r2, achado 1) no PostgreSQL DESCARTÁVEL (modelo 112; a suíte aplica 117, 135 e 144): empresa NÃO piloto
 * no modo MULTI recebe um áudio e perde o direito ao atendimento (C4: isenção revogada) entre a recepção e a reserva.
 *   definitivo  a nota vai para a equipe (PROCESSADA, id da mídia apagado, conversa AGUARDANDO_HUMANO com origem
 *               AUDIO_NAO_TRANSCRITO); nada é baixado, transcrito nem enviado; a piloto segue sendo atendida;
 *   transitório falha real (uma vez) na leitura do C4: nada encaminhado, a nota fica PENDENTE com o id; o ciclo seguinte,
 *               ainda sem direito, encaminha.
 * r4 (Astra r3, P1): a recusa definitiva apaga de uma vez o id de TODAS as notas pendentes da empresa:
 *   (a) 21 notas, um lote (maxTarefas=1) da recusa, direito restaurado, lotes seguintes: zero downloads e transcrições de B,
 *       as 21 com a equipe e sem id;
 *   (b) conversa travada por outra conexão real durante a recusa: a nota fica sem id sem esperar a trava e depois vai à equipe;
 *   (c) isolamento: D (com direito) segue transcrita (r5: no mesmo ciclo da recusa de B, antes da limpeza de B).
 * r5 (Astra r4, P1 e P2), com conexões reais concorrentes e esperas observadas em pg_stat_activity/pg_blocking_pids/pg_locks:
 *   P1 Astra     a recepção de uma nota de B, já depois da checagem do direito, espera a trava do contato (outra conexão);
 *                B perde o direito; a limpeza ESPERA a recepção (exclusiva × compartilhada); a nota gravada com id é limpa.
 *   P1 inverso   a limpeza segura a exclusiva (esperando a linha de uma nota travada por outra conexão); a recepção de áudio
 *                de B espera a compartilhada e, depois, relê o direito: recusa, nada gravado.
 *   P2           a limpeza espera a linha de uma nota de B FORA da trava do rodízio: outro worker atende D nesse meio tempo.
 *   controle     a recepção de TEXTO (B e D) não toma a trava das notas de voz; a de áudio de B espera; a de D, não.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const M117 = ["database/migrations/20261104_117_atendimento_multiempresa.sql", "database/checks/20261104_117_postcheck.sql"].map(ler);
const M144 = ["database/checks/20261129_144_precheck.sql", "database/migrations/20261129_144_whatsapp_audio_transcrito.sql", "database/checks/20261129_144_postcheck.sql"].map(ler);
const SEGREDO = Buffer.alloc(32, 7).toString("base64");
const VARIAVEIS = ["WHATSAPP_CREDENTIAL_ENCRYPTION_KEY", "WHATSAPP_CREDENTIAL_KEY_VERSION", "META_GRAPH_API_VERSION", "WHATSAPP_ATENDIMENTO_MULTIEMPRESA", "WHATSAPP_ATENDIMENTO_AUDIO"] as const;
const C4_SQL = "FROM assinatura_isencoes WHERE empresa_id";
const PLANO: Interpretacao = { intencao: "INTERESSE", perguntaId: null, data: null, convidados: null } as Interpretacao;

test("Wall-e A1 r3: áudio de empresa não piloto sem direito (MULTI) vai para a equipe; transitório não encaminha", { timeout: 600_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") {
    t.skip("opt-in ausente: harness PostgreSQL não executado");
    return;
  }
  const antes = Object.fromEntries(VARIAVEIS.map((k) => [k, process.env[k]]));
  Object.assign(process.env, { WHATSAPP_CREDENTIAL_ENCRYPTION_KEY: SEGREDO, WHATSAPP_CREDENTIAL_KEY_VERSION: "1", META_GRAPH_API_VERSION: "v23.0", WHATSAPP_ATENDIMENTO_AUDIO: "true" });
  const c = await conectarDescartavel();
  const q = (sql: string, v: unknown[] = []) => c.query(sql, v);
  try {
    await aplicar135(q);
    for (const sql of M117) await q(sql);
    for (const sql of M144) await q(sql);
    const criarUsuario = async (papel: string) => (await q(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Harness áudio MULTI', $2, $3, true) RETURNING id`, [`${cod("u")}@example.test`, SENHA, papel])).rows[0].id as string;
    const f = fixturesMultiempresa(q, criarUsuario);
    const A = await f.empresa("A piloto"), B = await f.empresa("B");
    flags.piloto = A; flags.kproc = true; flags.regras = false; // modelo ligado: com direito, o áudio seria transcrito
    const sA = await f.sessao(A), sB = await f.sessao(B);
    for (const e of [A, B]) await f.conectar(e, sA.usuario_id);
    await f.isentar(B, sA.usuario_id);
    process.env.WHATSAPP_ATENDIMENTO_MULTIEMPRESA = "true";
    const { servico, worker, meta } = carregarMultiempresa();
    const config = { ativo: true, nome: "Buffet sintético", perguntas: [], limites: { respostasPor24h: 50 } };
    await servico.salvarConfiguracao(sA as never, config);
    await servico.salvarConfiguracao(sB as never, config);

    const envios: AlvoEnvio[] = [];
    const chamadas = { baixar: 0, transcrever: 0, modelo: 0 };
    const baixados: string[] = [], transcritas: string[] = [];
    const deps: DependenciasWorker = {
      interpretar: async () => { chamadas.modelo++; return PLANO; },
      enviar: async (_c, _conteudo, alvo) => { envios.push(alvo); return cod("wamid."); },
      direitoModelo: async () => true,
      baixarAudio: async (_e: string, id: string) => { chamadas.baixar++; baixados.push(id); return { bytes: new Uint8Array([79, 103, 103, 83]), mime: "audio/ogg" } as never; },
      direitoAudio: async () => true,
      transcrever: async (e: string) => { chamadas.transcrever++; transcritas.push(e); return { ok: true, texto: "não deveria transcrever" }; },
    };
    const audio = (e: string, contato: string, midiaId: string, timestamp = Date.now()) => meta.receberEventosMeta({ entradas: [{ phoneNumberId: f.numero(e), wabaId: f.waba(e), id: cod("wamid.in."), contato, texto: null, timestamp, nomePerfil: "Cliente Sintético", midia: { tipo: "AUDIO", id: midiaId, mime: "audio/ogg; codecs=opus" } }] as never, status: [] }, { automacaoGlobal: true });
    const nota = async (e: string, contato: string) => (await q("SELECT m.estado, m.texto, m.entrada_midia_tipo AS tipo, m.entrada_midia_id AS midia, m.texto_origem AS origem FROM whatsapp_atendimento_mensagens m JOIN whatsapp_atendimento_conversas c ON c.id=m.conversa_id WHERE m.empresa_id=$1 AND c.contato=$2 AND m.direcao='ENTRADA' ORDER BY m.criada_em", [e, contato])).rows;
    const conversa = async (e: string, contato: string) => (await q("SELECT id, estado, passagem, versao, ultima_entrada_em FROM whatsapp_atendimento_conversas WHERE empresa_id=$1 AND contato=$2", [e, contato])).rows[0];
    const lote = () => worker.processarLote(deps, { maxTarefas: 10 });

    // ——— definitivo: revogação entre a recepção e a reserva ———
    const ctB = "5561910137001";
    await audio(B, ctB, "midia-b-definitivo");
    assert.deepEqual(await nota(B, ctB), [{ estado: "PENDENTE", texto: null, tipo: "AUDIO", midia: "midia-b-definitivo", origem: null }], "recebida com o id da mídia");
    await f.revogarIsencao(B);
    try {
      for (let i = 0; i < 3; i++) await lote();
      assert.deepEqual(await nota(B, ctB), [{ estado: "PROCESSADA", texto: null, tipo: "AUDIO", midia: null, origem: null }], "definitivo: nota PROCESSADA, id apagado");
      const cv = await conversa(B, ctB);
      assert.equal(cv.estado, "AGUARDANDO_HUMANO", "definitivo: conversa com a equipe");
      assert.equal(cv.passagem?.origem, "AUDIO_NAO_TRANSCRITO", "definitivo: motivo específico do áudio");
      assert.deepEqual([chamadas.baixar, chamadas.transcrever, envios.length], [0, 0, 0], "definitivo: nada baixado, transcrito nem enviado");
    } finally { await f.restaurarIsencao(B); }

    // ——— transitório: falha real na leitura do C4 de B ———
    const ctT = "5561910137002";
    await audio(B, ctT, "midia-b-transitorio");
    await f.revogarIsencao(B);
    try {
      const falha = falhaUmaVez((sql, origem) => origem === "tx" && sql.includes(C4_SQL));
      try { await worker.processarLote(deps, { maxTarefas: 1 }); } finally { falha.remover(); }
      assert.equal(falha.disparou(), 1, "transitório: a falha disparou na leitura do C4");
      assert.deepEqual(await nota(B, ctT), [{ estado: "PENDENTE", texto: null, tipo: "AUDIO", midia: "midia-b-transitorio", origem: null }], "transitório: nota PENDENTE com o id");
      assert.notEqual((await conversa(B, ctT)).estado, "AGUARDANDO_HUMANO", "transitório: nada encaminhado");
      for (let i = 0; i < 3; i++) await lote();
      assert.deepEqual((await nota(B, ctT)).map((m) => [m.estado, m.midia]), [["PROCESSADA", null]], "transitório: o ciclo seguinte, ainda sem direito, encaminha");
      assert.equal((await conversa(B, ctT)).passagem?.origem, "AUDIO_NAO_TRANSCRITO");
      assert.deepEqual([chamadas.baixar, chamadas.transcrever], [0, 0]);
    } finally { await f.restaurarIsencao(B); }

    // Controle: com o direito, o áudio de B é baixado e transcrito.
    const ctC = "5561910137003";
    await audio(B, ctC, "midia-b-controle");
    for (let i = 0; i < 3; i++) await lote();
    assert.deepEqual([chamadas.baixar, chamadas.transcrever], [1, 1], "controle: com direito, baixa e transcreve");

    // ——— Wall-e A1 r4 (Astra r3, P1): (a) 21 notas, um lote só da recusa, direito restaurado antes do lote seguinte ———
    // (c) junto: D (não piloto, com direito) tem uma nota PENDENTE com id durante a recusa de B; a vez de D no rodízio fica
    // depois da de B, para o lote único (maxTarefas=1) ser o da recusa de B.
    const D = await f.empresa("D");
    const sD = await f.sessao(D);
    await f.conectar(D, sA.usuario_id);
    await f.isentar(D, sA.usuario_id);
    await servico.salvarConfiguracao(sD as never, config);
    const baixadosAntes = baixados.length, transcritasAntes = transcritas.length;
    const contatos = Array.from({ length: 21 }, (_, i) => `55619101371${String(i).padStart(2, "0")}`);
    for (const [i, ct] of contatos.entries()) await audio(B, ct, `midia-b-lote-${i}`);
    const ctD = "5561910137200";
    await audio(D, ctD, "midia-d-isolamento");
    await q("INSERT INTO whatsapp_atendimento_rodizio(empresa_id,ambiente,ordem) VALUES($1,$2,1000000) ON CONFLICT(empresa_id,ambiente) DO UPDATE SET ordem=EXCLUDED.ordem", [D, flags.ambiente]);
    const notasLote = async () => (await q(`SELECT m.estado, m.entrada_midia_id AS midia, c.estado AS conversa, c.passagem->>'origem' AS origem FROM whatsapp_atendimento_mensagens m
      JOIN whatsapp_atendimento_conversas c ON c.id=m.conversa_id WHERE m.empresa_id=$1 AND c.contato = ANY($2::text[]) AND m.direcao='ENTRADA' ORDER BY c.contato`, [B, contatos])).rows;
    assert.equal((await notasLote()).filter((n) => n.estado === "PENDENTE" && n.midia).length, 21, "(a) 21 notas PENDENTES com id");
    await f.revogarIsencao(B);
    let restaurada = false;
    try {
      await worker.processarLote(deps, { maxTarefas: 1 });
      const depois = await notasLote();
      assert.equal(depois.filter((n) => n.midia !== null).length, 0, "(a) a recusa apaga o id das 21, inclusive as que ficam para o lote seguinte");
      assert.deepEqual([depois.filter((n) => n.estado === "PROCESSADA").length, depois.filter((n) => n.estado === "PENDENTE").length], [20, 1], "(a) o lote passa 20 à equipe; 1 fica PENDENTE sem id");
      // r5: a recusa de B não para o rodízio: no MESMO ciclo a tarefa de D (com direito) é reservada e executada antes da
      // limpeza de B (que roda depois, em transação própria). D já foi baixada e transcrita; B, não.
      assert.deepEqual(baixados.slice(baixadosAntes), ["midia-d-isolamento"], "(c) no mesmo ciclo da recusa de B, só D foi baixada");
      assert.deepEqual((await nota(D, ctD)).map((m) => [m.midia, m.origem]), [[null, "TRANSCRICAO_AUDIO"]], "(c) D transcrita no ciclo da recusa de B");
      await f.restaurarIsencao(B); restaurada = true;
      for (let i = 0; i < 6; i++) await lote();
    } finally { if (!restaurada) await f.restaurarIsencao(B); }
    const finais = await notasLote();
    assert.deepEqual(finais.filter((n) => !(n.estado === "PROCESSADA" && n.midia === null && n.conversa === "AGUARDANDO_HUMANO" && n.origem === "AUDIO_NAO_TRANSCRITO")), [], "(a) as 21 terminam com a equipe, sem id, motivo de áudio não transcrito");
    assert.deepEqual(baixados.slice(baixadosAntes).filter((id) => id.startsWith("midia-b-")), [], "(a) zero downloads das notas de B");
    assert.ok(!transcritas.slice(transcritasAntes).includes(B), "(a) zero transcrições de B");
    // (c) isolamento: D segue transcrita.
    assert.deepEqual(baixados.slice(baixadosAntes), ["midia-d-isolamento"], "(c) só o áudio de D foi baixado");
    assert.deepEqual(transcritas.slice(transcritasAntes), [D], "(c) só D foi transcrita");
    assert.deepEqual((await nota(D, ctD)).map((m) => [m.midia, m.origem]), [[null, "TRANSCRICAO_AUDIO"]], "(c) a nota de D virou texto transcrito");

    // ——— (b) conversa travada por outra conexão real durante o lote da recusa ———
    const ctL = "5561910137300";
    await audio(B, ctL, "midia-b-travada");
    assert.equal((await nota(B, ctL))[0]?.midia, "midia-b-travada");
    const baixadosAntesB = baixados.length;
    await f.revogarIsencao(B);
    restaurada = false;
    const x = await conectarDescartavel({ travar: false });
    let aberta = false;
    try {
      await x.query("BEGIN"); aberta = true;
      assert.equal((await x.query("SELECT id FROM whatsapp_atendimento_conversas WHERE empresa_id=$1 AND contato=$2 FOR UPDATE", [B, ctL])).rows.length, 1, "(b) conversa travada pela outra conexão");
      let prazo: ReturnType<typeof setTimeout> | undefined;
      const r = await Promise.race([
        worker.processarLote(deps, { maxTarefas: 1 }).then(() => "TERMINOU"),
        new Promise<string>((ok) => { prazo = setTimeout(() => ok("ESPEROU"), 10_000); }),
      ]);
      clearTimeout(prazo);
      assert.equal(r, "TERMINOU", "(b) o lote da recusa não espera a trava da conversa");
      assert.deepEqual((await q("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND cardinality(pg_blocking_pids(pid))>0")).rows[0].n, 0, "(b) ninguém esperando trava");
      assert.deepEqual(await nota(B, ctL), [{ estado: "PENDENTE", texto: null, tipo: "AUDIO", midia: null, origem: null }], "(b) a nota da conversa travada fica sem id");
      await f.restaurarIsencao(B); restaurada = true;
    } finally {
      if (aberta) await x.query("ROLLBACK");
      await x.end();
      if (!restaurada) await f.restaurarIsencao(B);
    }
    for (let i = 0; i < 3; i++) await lote();
    assert.deepEqual((await nota(B, ctL)).map((m) => [m.estado, m.midia]), [["PROCESSADA", null]], "(b) depois, a nota vai à equipe");
    const cvL = await conversa(B, ctL);
    assert.deepEqual([cvL.estado, cvL.passagem?.origem], ["AGUARDANDO_HUMANO", "AUDIO_NAO_TRANSCRITO"], "(b) equipe, motivo de áudio não transcrito");
    assert.deepEqual(baixados.slice(baixadosAntesB), [], "(b) sem download");

    // ——— Wall-e A1 r5 (Astra r4): concorrência real entre a recepção de áudio, a limpeza da recusa e o rodízio ———
    // As chaves são escritas aqui por extenso (não pela função do código), para que um erro na chave do código apareça.
    const chaveAudio = (e: string) => `wa-audio:${flags.ambiente}:${e}`;
    const texto = (e: string, contato: string) => meta.receberEventosMeta({ entradas: [{ phoneNumberId: f.numero(e), wabaId: f.waba(e), id: cod("wamid.in."), contato, texto: "Olá, quero orçamento", timestamp: Date.now(), nomePerfil: "Cliente Sintético" }] as never, status: [] }, { automacaoGlobal: true });
    const pidDe = async (x: Awaited<ReturnType<typeof conectarDescartavel>>) => Number((await x.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
    /** Espera (por consulta ao catálogo, sem pausa fixa como sincronização) UMA sessão esperando trava, bloqueada por `por`. */
    const bloqueadaPor = async (por: number, trecho: string, oque: string) => {
      for (const limite = Date.now() + 20_000; Date.now() < limite;) {
        const r = (await q("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND position($1 in query)>0 AND $2::int = ANY(pg_blocking_pids(pid))", [trecho, por])).rows;
        if (r.length === 1) return Number(r[0].pid);
      }
      throw new Error(`${oque}: ninguém esperando trava atrás do pid ${por} em ${trecho}`);
    };
    /** Modo e concessão da trava consultiva de `chave` (bigint em classid/objid, objsubid=1) na sessão `pid`. */
    const travaConsultiva = async (pid: number, chave: string) => (await q(`SELECT l.mode, l.granted FROM pg_locks l, (SELECT hashtextextended($2,0) AS k) h
      WHERE l.locktype='advisory' AND l.pid=$1 AND l.objsubid=1 AND l.classid::bigint=((h.k>>32)&4294967295) AND l.objid::bigint=(h.k&4294967295)`, [pid, chave])).rows;
    const comPendenteComId = async (e: string) => Number((await q("SELECT count(*)::int AS n FROM whatsapp_atendimento_mensagens WHERE empresa_id=$1 AND estado='PENDENTE' AND entrada_midia_id IS NOT NULL", [e])).rows[0].n);
    const comPrazo = <T,>(p: Promise<T>, oque: string) => {
      let prazo: ReturnType<typeof setTimeout> | undefined;
      return Promise.race([p.finally(() => clearTimeout(prazo)), new Promise<never>((_, falha) => { prazo = setTimeout(() => falha(new Error(`${oque}: não terminou em 20 s`)), 20_000); })]);
    };
    const travaContato = (e: string, contato: string) => `wa:${flags.ambiente}:${e}:${contato}`;
    const SQL_TRAVA = "pg_advisory_xact_lock(hashtextextended";
    const SQL_COMPARTILHADA = "pg_advisory_xact_lock_shared(hashtextextended";

    await t.test("P1 Astra: recepção de áudio já depois da checagem espera outra trava; a limpeza espera a recepção", async () => {
      const ct1 = "5561910137401", ct2 = "5561910137402";
      await audio(B, ct1, "midia-b-p1-primeira");
      const baixadosAntesP1 = baixados.length, transcritasAntesP1 = transcritas.length;
      const x = await conectarDescartavel({ travar: false });
      const pidX = await pidDe(x);
      let aberta = false, restaurada = false;
      try {
        await x.query("BEGIN"); aberta = true;
        await x.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [travaContato(B, ct2)]);
        // A recepção da 2ª nota de B passa pela checagem do direito (com direito), toma a compartilhada e espera o contato.
        const recepcao = audio(B, ct2, "midia-b-p1-segunda");
        recepcao.catch(() => {});
        const pidR = await bloqueadaPor(pidX, SQL_TRAVA, "P1: recepção na trava do contato");
        assert.deepEqual(await travaConsultiva(pidR, chaveAudio(B)), [{ mode: "ShareLock", granted: true }], "P1: a recepção segura a compartilhada das notas de voz de B");
        await f.revogarIsencao(B);
        const ciclo = lote();
        ciclo.catch(() => {});
        // A limpeza (transação própria) pede a EXCLUSIVA e espera a recepção.
        const pidL = await bloqueadaPor(pidR, SQL_TRAVA, "P1: limpeza atrás da recepção");
        assert.deepEqual(await travaConsultiva(pidL, chaveAudio(B)), [{ mode: "ExclusiveLock", granted: false }], "P1: a limpeza espera a exclusiva das notas de voz de B");
        await x.query("COMMIT"); aberta = false;
        await comPrazo(recepcao, "P1: recepção");
        await comPrazo(ciclo, "P1: ciclo");
        assert.equal(await comPendenteComId(B), 0, "P1: nenhuma nota de B PENDENTE com id depois da limpeza");
        for (const ct of [ct1, ct2]) {
          assert.deepEqual((await nota(B, ct)).map((m) => [m.estado, m.midia]), [["PROCESSADA", null]], `P1: nota ${ct} com a equipe, sem id`);
          const cv = await conversa(B, ct);
          assert.deepEqual([cv.estado, cv.passagem?.origem], ["AGUARDANDO_HUMANO", "AUDIO_NAO_TRANSCRITO"], `P1: conversa ${ct} com a equipe`);
        }
        await f.restaurarIsencao(B); restaurada = true;
        for (let i = 0; i < 3; i++) await lote();
        assert.deepEqual(baixados.slice(baixadosAntesP1).filter((id) => id.startsWith("midia-b-")), [], "P1: zero downloads de B");
        assert.ok(!transcritas.slice(transcritasAntesP1).includes(B), "P1: zero transcrições de B");
      } finally {
        if (aberta) await x.query("ROLLBACK");
        await x.end();
        if (!restaurada) await f.restaurarIsencao(B);
      }
    });

    await t.test("P1 inverso: a limpeza segura a exclusiva; a recepção de áudio espera a compartilhada e vê a recusa", async () => {
      const ct1 = "5561910137411", ct2 = "5561910137412";
      await audio(B, ct1, "midia-b-inv-primeira");
      const baixadosAntesI = baixados.length;
      const x = await conectarDescartavel({ travar: false });
      const pidX = await pidDe(x);
      let aberta = false, restaurada = false;
      const porta = barreira((sql, origem) => origem === "tx" && sql.includes(SQL_COMPARTILHADA));
      try {
        // A recepção da 2ª nota de B (com direito na 1ª checagem) fica parada logo antes de pedir a compartilhada.
        const recepcao = audio(B, ct2, "midia-b-inv-segunda");
        recepcao.catch(() => {});
        await porta.chegou;
        await x.query("BEGIN"); aberta = true;
        assert.equal((await x.query("SELECT m.id FROM whatsapp_atendimento_mensagens m JOIN whatsapp_atendimento_conversas c ON c.id=m.conversa_id WHERE m.empresa_id=$1 AND c.contato=$2 FOR UPDATE OF m", [B, ct1])).rows.length, 1, "inverso: outra conexão trava a linha da 1ª nota");
        await f.revogarIsencao(B);
        const ciclo = lote();
        ciclo.catch(() => {});
        // A limpeza já tem a exclusiva e espera a linha da nota no UPDATE em massa.
        const pidL = await bloqueadaPor(pidX, "SET entrada_midia_id=NULL", "inverso: UPDATE da limpeza atrás da linha travada");
        assert.deepEqual(await travaConsultiva(pidL, chaveAudio(B)), [{ mode: "ExclusiveLock", granted: true }], "inverso: a limpeza segura a exclusiva");
        porta.liberar();
        const pidR = await bloqueadaPor(pidL, SQL_COMPARTILHADA, "inverso: recepção atrás da limpeza");
        assert.deepEqual(await travaConsultiva(pidR, chaveAudio(B)), [{ mode: "ShareLock", granted: false }], "inverso: a recepção espera a compartilhada");
        await x.query("ROLLBACK"); aberta = false;
        await comPrazo(ciclo, "inverso: ciclo");
        await comPrazo(recepcao, "inverso: recepção");
        assert.deepEqual(await nota(B, ct2), [], "inverso: a recepção releu o direito, viu a recusa e não gravou nada");
        assert.deepEqual((await nota(B, ct1)).map((m) => [m.estado, m.midia]), [["PROCESSADA", null]], "inverso: a 1ª nota foi à equipe");
        assert.equal(await comPendenteComId(B), 0, "inverso: nenhuma nota de B PENDENTE com id");
        await f.restaurarIsencao(B); restaurada = true;
        for (let i = 0; i < 3; i++) await lote();
        assert.deepEqual(baixados.slice(baixadosAntesI).filter((id) => id.startsWith("midia-b-")), [], "inverso: zero downloads de B");
      } finally {
        porta.liberar(); porta.remover();
        if (aberta) await x.query("ROLLBACK");
        await x.end();
        if (!restaurada) await f.restaurarIsencao(B);
      }
    });

    await t.test("P2: a limpeza que espera a linha de uma nota de B não segura o rodízio; outro worker atende D", async () => {
      const ctB = "5561910137421", ctD2 = "5561910137422";
      const ctB3 = "5561910137423";
      await audio(B, ctB, "midia-b-p2");
      await audio(B, ctB3, "midia-b-p2-livre"); // linha livre: sem a exclusão da reserva durante a limpeza, seria baixada
      const baixadosAntesP2 = baixados.length;
      const x = await conectarDescartavel({ travar: false });
      const pidX = await pidDe(x);
      let aberta = false, restaurada = false;
      try {
        await x.query("BEGIN"); aberta = true;
        assert.equal((await x.query("SELECT m.id FROM whatsapp_atendimento_mensagens m JOIN whatsapp_atendimento_conversas c ON c.id=m.conversa_id WHERE m.empresa_id=$1 AND c.contato=$2 AND m.estado='PENDENTE' FOR UPDATE OF m", [B, ctB])).rows.length, 1, "P2: outra conexão trava a linha da nota PENDENTE de B");
        await f.revogarIsencao(B);
        const w1 = worker.processarLote(deps, { maxTarefas: 10 });
        w1.catch(() => {});
        const pidW1 = await bloqueadaPor(pidX, "SET entrada_midia_id=NULL", "P2: limpeza de W1 atrás da linha");
        assert.deepEqual(await travaConsultiva(pidW1, chaveAudio(B)), [{ mode: "ExclusiveLock", granted: true }], "P2: W1 segura a exclusiva das notas de voz de B");
        assert.deepEqual(await travaConsultiva(pidW1, `wa-rodizio:${flags.ambiente}`), [], "P2: W1 NÃO segura a trava do rodízio enquanto espera");
        // Enquanto W1 espera: a nota de D chega e outro worker (W2) a atende inteira.
        await comPrazo(audio(D, ctD2, "midia-d-p2"), "P2: recepção de D");
        await comPrazo(worker.processarLote(deps, { maxTarefas: 10 }), "P2: W2");
        assert.deepEqual(baixados.slice(baixadosAntesP2), ["midia-d-p2"], "P2: W2 baixou D com W1 ainda esperando");
        assert.deepEqual((await nota(D, ctD2)).map((m) => [m.midia, m.origem]), [[null, "TRANSCRICAO_AUDIO"]], "P2: D transcrita");
        assert.equal(await bloqueadaPor(pidX, "SET entrada_midia_id=NULL", "P2: W1 ainda esperando"), pidW1);
        // O direito volta DURANTE a limpeza (a recusa já foi relida por W1 sob a exclusiva): outro worker (W3) não reserva
        // nenhuma nota de B até a limpeza terminar (nem a da linha livre).
        // Um TEXTO de B chega nesse intervalo: a recepção de texto não espera a exclusiva (não usa a trava das notas de voz) e
        // grava a mensagem PENDENTE (fora do filtro do UPDATE, que só pega notas de voz); W3 também não a reserva.
        await f.restaurarIsencao(B); restaurada = true;
        const ctBTexto = "5561910137424";
        await comPrazo(texto(B, ctBTexto), "P2: texto de B durante a limpeza");
        const modeloAntes = chamadas.modelo;
        await comPrazo(worker.processarLote(deps, { maxTarefas: 10 }), "P2: W3");
        assert.deepEqual(baixados.slice(baixadosAntesP2), ["midia-d-p2"], "P2: nenhuma nota de B reservada durante a limpeza");
        assert.deepEqual((await nota(B, ctBTexto)).map((m) => m.estado), ["PENDENTE"], "P2: o texto de B não é reservado durante a limpeza");
        assert.equal(chamadas.modelo, modeloAntes, "P2: nada de B foi ao modelo durante a limpeza");
        assert.equal(await bloqueadaPor(pidX, "SET entrada_midia_id=NULL", "P2: W1 ainda esperando depois de W3"), pidW1);
        await x.query("ROLLBACK"); aberta = false;
        await comPrazo(w1, "P2: W1");
        for (const ct of [ctB, ctB3]) {
          assert.deepEqual(await nota(B, ct), [{ estado: "PROCESSADA", texto: null, tipo: "AUDIO", midia: null, origem: null }], `P2: nota ${ct} de B sem id, PROCESSADA`);
          const cv = await conversa(B, ct);
          assert.deepEqual([cv.estado, cv.passagem?.origem], ["AGUARDANDO_HUMANO", "AUDIO_NAO_TRANSCRITO"], `P2: conversa ${ct} de B com a equipe`);
        }
        for (let i = 0; i < 3; i++) await lote();
        assert.deepEqual(baixados.slice(baixadosAntesP2).filter((id) => id.startsWith("midia-b-")), [], "P2: zero downloads de B");
        assert.notDeepEqual((await nota(B, ctBTexto)).map((m) => m.estado), ["PENDENTE"], "P2: depois da limpeza, o texto de B (com direito) é atendido");
      } finally {
        if (aberta) await x.query("ROLLBACK");
        await x.end();
        if (!restaurada) await f.restaurarIsencao(B);
      }
    });

    await t.test("controle: texto não toma a trava das notas de voz; áudio de B espera, áudio de D não", async () => {
      const x = await conectarDescartavel({ travar: false });
      const pidX = await pidDe(x);
      const chaves: string[] = [];
      const espiao = comGancho((sql, _o, v) => { if (sql.includes("advisory") && typeof v[0] === "string" && v[0].startsWith("wa-audio")) chaves.push(v[0]); });
      let aberta = false;
      try {
        await x.query("BEGIN"); aberta = true;
        await x.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [chaveAudio(B)]);
        // Texto de B e de D, com a exclusiva das notas de voz de B tomada por outra conexão: terminam sem tocar a trava.
        await comPrazo(texto(B, "5561910137431"), "controle: texto de B");
        await comPrazo(texto(D, "5561910137432"), "controle: texto de D");
        assert.deepEqual(chaves, [], "controle: a recepção de texto não usa a trava das notas de voz");
        assert.equal((await q("SELECT count(*)::int AS n FROM whatsapp_atendimento_mensagens m JOIN whatsapp_atendimento_conversas c ON c.id=m.conversa_id WHERE c.contato = ANY($1::text[]) AND m.texto IS NOT NULL", [["5561910137431", "5561910137432"]])).rows[0].n, 2, "controle: os dois textos gravados");
        // Áudio de D (outra empresa): não espera a trava de B.
        await comPrazo(audio(D, "5561910137433", "midia-d-controle"), "controle: áudio de D");
        assert.deepEqual(chaves, [chaveAudio(D)], "controle: o áudio de D usou só a chave de D");
        // Áudio de B: espera a trava de B (mesma empresa e ambiente) até a outra conexão terminar.
        const recepcao = audio(B, "5561910137434", "midia-b-controle-espera");
        recepcao.catch(() => {});
        const pidR = await bloqueadaPor(pidX, SQL_COMPARTILHADA, "controle: áudio de B atrás da trava de B");
        assert.deepEqual(await travaConsultiva(pidR, chaveAudio(B)), [{ mode: "ShareLock", granted: false }]);
        await x.query("COMMIT"); aberta = false;
        await comPrazo(recepcao, "controle: áudio de B");
        assert.deepEqual((await nota(B, "5561910137434")).map((m) => [m.estado, m.midia]), [["PENDENTE", "midia-b-controle-espera"]], "controle: com direito, a nota de B entra com o id");
        for (let i = 0; i < 3; i++) await lote();
      } finally {
        espiao();
        if (aberta) await x.query("ROLLBACK");
        await x.end();
      }
    });
    await t.test("nota atrasada recebida preserva a resposta pendente e ela sai uma única vez", async () => {
      const contato = "5561910137441";
      const timestampAudio = Date.now() - 60_000;
      const enviosAntes = envios.length;
      const chamadasAntes = [chamadas.baixar, chamadas.transcrever];
      await servico.salvarConfiguracao(sA as never, { ...config, wallE: { ativo: true } });
      await texto(A, contato);
      await worker.processarLote({ ...deps, wallE: { responder: async () => ({
        saidas: [{ texto: "Resposta sintética do Wall-e", anexo: null, fontes: [] }], contexto: {} as never, passagem: null,
      }) } }, { maxTarefas: 1 });
      const antes = await conversa(A, contato);
      const saidas = async () => (await q("SELECT id, estado, versao_conversa FROM whatsapp_atendimento_mensagens WHERE conversa_id=$1 AND direcao='SAIDA'", [antes.id])).rows;
      assert.deepEqual((await nota(A, contato)).map((m) => m.estado), ["PROCESSADA"]);
      const pendentes = await saidas();
      assert.deepEqual(pendentes.map((m) => [m.estado, m.versao_conversa]), [["PENDENTE", antes.versao]]);

      await audio(A, contato, "midia-atrasada-recepcao", timestampAudio);
      assert.deepEqual(await conversa(A, contato), antes);
      assert.deepEqual((await nota(A, contato))[0], { estado: "PROCESSADA", texto: null, tipo: "AUDIO", midia: null, origem: null });
      assert.deepEqual(await saidas(), pendentes);

      await lote();
      await lote();
      assert.deepEqual(await saidas(), [{ ...pendentes[0], estado: "SUBMETIDA" }]);
      assert.deepEqual(envios.slice(enviosAntes).map((alvo) => alvo.saidaId), [pendentes[0].id]);
      assert.equal((await conversa(A, contato)).estado, "IA");
      assert.deepEqual([chamadas.baixar, chamadas.transcrever], chamadasAntes);
    });

    // Simula uma nota que já estava pendente quando a entrada posterior terminou.
    const notaPendenteComTextoTratado = async (empresa: string, contato: string, estado: "FALHOU" | "PROCESSADA") => {
      await audio(empresa, contato, "midia-atrasada-pendente", Date.now() - 60_000);
      const cv = await conversa(empresa, contato);
      assert.equal((await nota(empresa, contato))[0].estado, "PENDENTE");
      await q(`INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,externa_id,direcao,texto,estado,versao_conversa,criada_em)
        VALUES($1,$2,$3,$4,'ENTRADA','Texto sintético',$5,$6,clock_timestamp())`, [cv.id, empresa, flags.ambiente, cod("wamid.in."), estado, cv.versao]);
      return cv;
    };

    await t.test("revogação MULTI conclui a nota atrasada sem encaminhar a conversa", async () => {
      const contato = "5561910137442";
      const antes = await notaPendenteComTextoTratado(B, contato, "FALHOU");
      await f.revogarIsencao(B);
      try { await lote(); } finally { await f.restaurarIsencao(B); }
      assert.deepEqual((await nota(B, contato))[0], { estado: "PROCESSADA", texto: null, tipo: "AUDIO", midia: null, origem: null });
      assert.equal(antes.estado, "IA");
      assert.deepEqual(await conversa(B, contato), antes);
    });

    await t.test("desligamento global conclui ambas as notas e encaminha só a que não está atrasada", async () => {
      const atrasada = "5561910137443", regular = "5561910137444";
      const antes = await notaPendenteComTextoTratado(A, atrasada, "PROCESSADA");
      await audio(A, regular, "midia-regular-sem-automacao");
      await worker.processarLote(deps, { semAutomacao: true });
      for (const contato of [atrasada, regular]) {
        assert.deepEqual((await nota(A, contato))[0], { estado: "PROCESSADA", texto: null, tipo: "AUDIO", midia: null, origem: null });
      }
      assert.equal(antes.estado, "IA");
      assert.deepEqual(await conversa(A, atrasada), antes);
      const cv = await conversa(A, regular);
      assert.deepEqual([cv.estado, cv.passagem?.origem], ["AGUARDANDO_HUMANO", "AUDIO_NAO_TRANSCRITO"]);
    });
  } finally {
    semGanchos();
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await c.end();
  }
});
