import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { conectarDescartavel } from "../comercial/postgres-descartavel.ts";
import { carregarAtendimento, cod, db, withTransaction } from "../whatsapp/atendimento/harness-postgres.ts";
import type { ConteudoSaida } from "../whatsapp/atendimento/transporte.ts";
import type { DependenciasWorker, PortaWallE } from "../whatsapp/atendimento/worker.ts";
import { AudioIndisponivel, type AudioBaixado } from "../whatsapp/atendimento/midia-meta.ts";
import { dadoSensivel, MENSAGEM_ENCAMINHAMENTO, pausaPedidaNaRecepcao } from "../whatsapp/atendimento/core.ts";
import { criarRegistroUsoPostgres } from "./uso.ts";
import { orcamentoDoAmbiente } from "../inteligencia/modelos/orcamento.ts";
import { tabelaDoAmbiente } from "../inteligencia/modelos/precos.ts";
import { criarTranscritorOpenAI, transcreverComOrcamento } from "../inteligencia/modelos/transcricao.ts";
import type { DbExecutor } from "../db/contracts.ts";

/**
 * Wall-e A1 — áudio vira texto, com recepção, worker e registro de uso REAIS no PostgreSQL descartável
 * (postgres-descartavel; modelo "082", que já tem o atendimento e ia_uso_modelo da 055a; a 144 é aplicada no meio da
 * suíte), só pelo check:v1:postgres. Fica em lib/ia-persistencia porque compõe o adaptador e o registro de uso da IA
 * (o Core não importa a IA, nem em teste: lib/inteligencia/arquitetura.test.ts, regra 10),
 * com opt-in. Dados sintéticos. Download da Meta e transcrição por portas simuladas que contam as chamadas (nenhuma rede);
 * no caso do orçamento, o adaptador OpenAI REAL com um fetch falso e o registro de uso REAL (ia_uso_modelo).
 *
 *  S0 sem a 144: o áudio é guardado sem tipo nem id e vai para a equipe; nada é baixado nem transcrito;
 *  S1 com a 144: áudio → transcrição (tarefa própria, o id some na reserva) → texto + "Transcrito de áudio" de volta na
 *     fila → resposta do Wall-e com o texto transcrito; reentrega do mesmo evento não duplica nem transcreve de novo;
 *  S2 Wall-e desligado (fase B): texto transcrito com dado de saúde vai para a equipe sem o modelo; texto comum vai ao
 *     modelo (que só classifica);
 *  S3 chave desligada (na recepção e entre a recepção e o worker), S4 sem direito ao modelo, S5 orçamento recusado pela
 *     porta, falha do download e texto inválido: equipe sem resposta automática; nada sai para o cliente;
 *  S6 uma recuperação que devolve a entrada à fila depois da reserva não transcreve de novo (o id já foi consumido);
 *  S7 adaptador OpenAI real + registro de uso real: uso gravado em ia_uso_modelo (tokens 0/0, custo pelos minutos) e,
 *     com teto de custo menor que a reserva de 60 s, recusa sem chamar o provedor;
 *  S8 duas empresas: cada worker baixa e transcreve só o áudio da própria empresa; textos não se cruzam;
 *  Fim: nenhuma linha com entrada_midia_id preenchido.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const M144 = ["database/checks/20261129_144_precheck.sql", "database/migrations/20261129_144_whatsapp_audio_transcrito.sql", "database/checks/20261129_144_postcheck.sql"].map(ler);
const SENHA = `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`;
const VARIAVEIS = ["WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO", "WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO", "WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS", "WHATSAPP_ATENDIMENTO_AUDIO", "AI_BUDGET_JSON"] as const;
const SENSIVEL = "meu filho tem alergia a amendoim, vocês fazem bolo sem?";
function paginaOgg(flags: number, granule: bigint, dados: number[]) {
  const bytes = new Uint8Array(28 + dados.length);
  bytes.set([79, 103, 103, 83, 0, flags]);
  const v = new DataView(bytes.buffer);
  v.setBigUint64(6, granule, true);
  v.setUint32(14, 1, true);
  bytes.set([1, dados.length, ...dados], 26);
  return bytes;
}
const AUDIO: AudioBaixado = {
  bytes: new Uint8Array([
    ...paginaOgg(2, 0n, [...Buffer.from("OpusHead"), 1, 1, 0, 0, 128, 187, 0, 0, 0, 0, 0]),
    ...paginaOgg(4, 576_000n, [0]),
  ]),
  mime: "audio/ogg; codecs=opus",
};
type Resultado = Awaited<ReturnType<NonNullable<DependenciasWorker["transcrever"]>>>;

test("Wall-e A1: áudio vira texto — recepção, transcrição, pipeline normal, falhas para a equipe, reentrega, uso e duas empresas", { timeout: 300_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  const q = (sql: string, v: unknown[] = []) => c.query(sql, v);
  const antes = Object.fromEntries(VARIAVEIS.map((k) => [k, process.env[k]]));
  try {
    // Modo modelo (como na produção autorizada) e a chave do áudio ligada; o orçamento da porta real é passado à parte.
    Object.assign(process.env, { WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO: "modelo", WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO: "R6-teste-sintetico", WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS: "5561900000000", WHATSAPP_ATENDIMENTO_AUDIO: "true" });
    delete process.env.AI_BUDGET_JSON;
    const id = async (sql: string, v: unknown[]) => (await q(sql, v)).rows[0].id as string;
    const empresa = async (nome: string) => {
      const e = await id(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, $2, 'PROVISIONAMENTO') RETURNING id`, [cod("au"), nome]);
      await q(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [e]);
      const u = await id(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Harness áudio', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id`, [`${cod("u")}@example.test`, SENHA]);
      const m = await id(`INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'REPRESENTANTE_AUTORIZADO') RETURNING id`, [e, u]);
      await q(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [m]);
      // Modelo 082 (com a 063): sessão com a empresa ativa, como nas suítes do Wall-e.
      const s = await id(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em, empresa_ativa_id)
        VALUES ($1, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '1 hour', $4) RETURNING id`, [u, randomBytes(32).toString("hex"), randomBytes(32).toString("hex"), e]);
      return { id: e, sessao: { id: s, usuario_id: u, papel: "REPRESENTANTE_AUTORIZADO", empresa_ativa_id: e, autenticado_em: new Date().toISOString() } as never };
    };
    const A = await empresa("Buffet sintético A (áudio)");
    const B = await empresa("Buffet sintético B (áudio)");
    const atA = carregarAtendimento(A.id), atB = carregarAtendimento(B.id);
    await atA.servico.salvarConfiguracao(A.sessao, { ativo: true, nome: "Buffet A", perguntas: [], limites: { respostasPor24h: 50 }, wallE: { ativo: true } });
    await atB.servico.salvarConfiguracao(B.sessao, { ativo: true, nome: "Buffet B", perguntas: [], limites: { respostasPor24h: 50 }, wallE: { ativo: true } });

    // Portas simuladas que contam as chamadas.
    const chamadas = { wallE: [] as string[], interpretar: [] as string[], baixar: [] as [string, string][], transcrever: [] as string[] };
    const envios: { contato: string; conteudo: ConteudoSaida }[] = [];
    let direito = true;
    let roteiro: (empresa: string) => Resultado | Promise<Resultado> = (e) => ({ ok: true, texto: `Quero uma festa no dia 14 para 50 crianças (${e === A.id ? "A" : "B"})` });
    let baixar: (empresa: string, midiaId: string) => Promise<AudioBaixado> = async () => AUDIO;
    const porta: PortaWallE = { async responder(e) { chamadas.wallE.push(e.texto); return { saidas: [{ texto: "Resposta sintética do Wall-e", anexo: null, fontes: [] }], contexto: {} as never, passagem: null }; } };
    const deps: DependenciasWorker = {
      // A fase B entrega ao modelo o pacote da conversa (JSON); a suíte guarda só a mensagem atual.
      interpretar: async (_e, pacote) => { chamadas.interpretar.push(String(JSON.parse(pacote).mensagemAtual)); return { intencao: "OUTRO" as const, perguntaId: null, data: null, convidados: null }; },
      enviar: async (contato: string, conteudo: ConteudoSaida) => { envios.push({ contato, conteudo }); return cod("gs-"); },
      wallE: porta, direitoModelo: async () => direito,
      baixarAudio: async (e, midiaId) => { chamadas.baixar.push([e, midiaId]); return baixar(e, midiaId); },
      transcrever: async (e, audio) => { assert.deepEqual([...audio.bytes], [...AUDIO.bytes], "a porta recebe os bytes baixados (só em memória)"); chamadas.transcrever.push(e); return roteiro(e); },
    } as DependenciasWorker;
    const audio = (at: typeof atA, contato: string, midiaId: string, evento = cod("wamid-")) =>
      at.servico.receberEntrada({ id: evento, app: "KidmaisManager", source: contato, texto: null, timestamp: Date.now(), nomePerfil: null, midia: { tipo: "AUDIO", id: midiaId, mime: "audio/ogg; codecs=opus" } });
    const tem144 = async () => (await q("SELECT count(*)::int n FROM pg_attribute WHERE attrelid='public.whatsapp_atendimento_mensagens'::regclass AND attname='texto_origem' AND NOT attisdropped")).rows[0].n === 1;
    const linhas = async (e: string, contato: string) => {
      const extra = (await tem144()) ? ", m.entrada_midia_tipo AS tipo, m.entrada_midia_id AS midia, m.texto_origem AS origem" : "";
      return (await q(`SELECT m.direcao, m.estado, m.texto${extra} FROM whatsapp_atendimento_mensagens m JOIN whatsapp_atendimento_conversas cv ON cv.id = m.conversa_id
        WHERE cv.empresa_id = $1 AND cv.contato = $2 ORDER BY m.criada_em, m.id`, [e, contato])).rows;
    };
    const conversa = async (e: string, contato: string) => (await q("SELECT id, estado, passagem, nao_contatar, contexto FROM whatsapp_atendimento_conversas WHERE empresa_id = $1 AND contato = $2", [e, contato])).rows[0];
    const enviadosPara = (contato: string) => envios.filter((x) => x.contato === contato).map((x) => (x.conteudo.tipo === "TEXTO" ? x.conteudo.texto : x.conteudo.tipo));
    const rodar = async (at: typeof atA, d: DependenciasWorker = deps) => { for (let i = 0; i < 3; i++) await at.worker.processarLote(d, { maxTarefas: 10 }); };
    const comEquipe = async (e: string, contato: string, rotulo: string) => {
      const cv = await conversa(e, contato);
      assert.equal(cv.estado, "AGUARDANDO_HUMANO", `${rotulo}: conversa com a equipe`);
      assert.deepEqual(cv.passagem?.motivos, ["SEM_RESPOSTA_AUTOMATICA"], `${rotulo}: motivo para a equipe`);
      assert.equal(cv.passagem?.origem, "AUDIO_NAO_TRANSCRITO", `${rotulo}: motivo específico do áudio`);
      assert.deepEqual(enviadosPara(contato), [], `${rotulo}: nada enviado ao cliente`);
    };

    // S0 — sem a 144: como antes, o áudio vai para a equipe; nada é baixado nem transcrito.
    const s0 = "5561900013700";
    await audio(atA, s0, "midia-s0");
    assert.deepEqual(await linhas(A.id, s0), [{ direcao: "ENTRADA", estado: "PROCESSADA", texto: null }], "S0: entrada sem texto, fora da fila");
    await rodar(atA);
    assert.equal((await conversa(A.id, s0)).estado, "AGUARDANDO_HUMANO");
    assert.deepEqual([chamadas.baixar, chamadas.transcrever, enviadosPara(s0)], [[], [], []], "S0: nenhuma rede, nenhuma transcrição");

    for (const sql of M144) await q(sql);

    // S1 — áudio transcrito e respondido pelo Wall-e; o id da mídia some na reserva.
    const s1 = "5561900013701", evento1 = cod("wamid-");
    await audio(atA, s1, "midia-s1", evento1);
    assert.deepEqual(await linhas(A.id, s1), [{ direcao: "ENTRADA", estado: "PENDENTE", texto: null, tipo: "AUDIO", midia: "midia-s1", origem: null }], "S1: na fila com o id da mídia");
    await atA.worker.processarLote(deps, { maxTarefas: 1 });
    const textoS1 = "Quero uma festa no dia 14 para 50 crianças (A)";
    assert.deepEqual(await linhas(A.id, s1), [{ direcao: "ENTRADA", estado: "PENDENTE", texto: textoS1, tipo: "AUDIO", midia: null, origem: "TRANSCRICAO_AUDIO" }], "S1: transcrita, de volta na fila, sem o id");
    assert.deepEqual(chamadas.baixar, [[A.id, "midia-s1"]]);
    assert.equal(chamadas.wallE.length, 0, "S1: a tarefa da transcrição não responde");
    await rodar(atA);
    assert.deepEqual(chamadas.wallE, [textoS1], "S1: o Wall-e recebe o texto transcrito");
    assert.deepEqual(enviadosPara(s1), ["Resposta sintética do Wall-e"]);
    assert.deepEqual((await linhas(A.id, s1)).map((x) => `${x.direcao}:${x.estado}:${x.origem ?? "-"}`), ["ENTRADA:PROCESSADA:TRANSCRICAO_AUDIO", "SAIDA:SUBMETIDA:-"]);
    // Reentrega do MESMO evento (retry da Meta): nada novo, nada transcrito de novo.
    await audio(atA, s1, "midia-s1", evento1);
    await rodar(atA);
    assert.equal((await linhas(A.id, s1)).length, 2, "S1: reentrega não duplica");
    assert.deepEqual([chamadas.transcrever.length, chamadas.wallE.length, enviadosPara(s1).length], [1, 1, 1], "S1: reentrega não transcreve nem responde de novo");
    // Reentrega ANTES do processamento: uma linha, uma transcrição.
    const s1b = "5561900013711", evento1b = cod("wamid-");
    await audio(atA, s1b, "midia-s1b", evento1b);
    await audio(atA, s1b, "midia-s1b", evento1b);
    await rodar(atA);
    assert.equal((await linhas(A.id, s1b)).filter((x) => x.direcao === "ENTRADA").length, 1);
    assert.deepEqual([chamadas.transcrever.length, enviadosPara(s1b).length], [2, 1], "S1: duas entregas antes do worker = uma transcrição, uma resposta");

    // S2 — Wall-e desligado (fase B): dado de saúde transcrito vai para a equipe sem o modelo; texto comum vai ao modelo.
    await atA.servico.salvarConfiguracao(A.sessao, { ativo: true, nome: "Buffet A", perguntas: [], limites: { respostasPor24h: 50 } });
    assert.equal(dadoSensivel(SENSIVEL), true, "texto sintético é dado de saúde");
    const s2 = "5561900013702";
    roteiro = () => ({ ok: true, texto: SENSIVEL });
    await audio(atA, s2, "midia-s2");
    await rodar(atA);
    assert.deepEqual(chamadas.interpretar, [], "S2: o modelo não vê o dado de saúde transcrito");
    assert.equal((await conversa(A.id, s2)).estado, "AGUARDANDO_HUMANO");
    assert.deepEqual(enviadosPara(s2), [MENSAGEM_ENCAMINHAMENTO], "S2: só o texto fixo de encaminhamento");
    assert.equal((await linhas(A.id, s2))[0].origem, "TRANSCRICAO_AUDIO");
    const s2b = "5561900013712";
    roteiro = () => ({ ok: true, texto: "qual o horário de visita?" });
    await audio(atA, s2b, "midia-s2b");
    await rodar(atA);
    assert.deepEqual(chamadas.interpretar, ["qual o horário de visita?"], "S2: texto comum transcrito vai ao modelo (que só classifica)");
    assert.equal(chamadas.wallE.length, 2, "S2: Wall-e desligado não é chamado");
    await atA.servico.salvarConfiguracao(A.sessao, { ativo: true, nome: "Buffet A", perguntas: [], limites: { respostasPor24h: 50 }, wallE: { ativo: true } });
    roteiro = () => ({ ok: true, texto: "não deveria aparecer" });

    // S3 — chave desligada: na recepção (nem entra na fila) e entre a recepção e o worker (equipe, sem baixar).
    const baixadosAntes = chamadas.baixar.length, transcritosAntes = chamadas.transcrever.length;
    const s3 = "5561900013703", s3b = "5561900013713";
    delete process.env.WHATSAPP_ATENDIMENTO_AUDIO;
    await audio(atA, s3, "midia-s3");
    assert.deepEqual(await linhas(A.id, s3), [{ direcao: "ENTRADA", estado: "PROCESSADA", texto: null, tipo: null, midia: null, origem: null }], "S3: chave desligada na recepção");
    process.env.WHATSAPP_ATENDIMENTO_AUDIO = "true";
    await audio(atA, s3b, "midia-s3b");
    delete process.env.WHATSAPP_ATENDIMENTO_AUDIO;
    await rodar(atA);
    process.env.WHATSAPP_ATENDIMENTO_AUDIO = "true";
    await comEquipe(A.id, s3b, "S3");
    assert.deepEqual(await linhas(A.id, s3b), [{ direcao: "ENTRADA", estado: "PROCESSADA", texto: null, tipo: "AUDIO", midia: null, origem: null }], "S3: entrada encaminhada, id apagado");
    // S3c — conversa já com a equipe (entrada não automática): a recepção não grava o id da mídia por conta própria,
    // independentemente do gatilho da 144 (desligado só neste passo, no banco descartável, para isolar a regra do serviço).
    await q("ALTER TABLE whatsapp_atendimento_mensagens DISABLE TRIGGER kidmais_144_midia_so_pendente");
    try {
      await audio(atA, s3b, "midia-s3c");
    } finally {
      await q("ALTER TABLE whatsapp_atendimento_mensagens ENABLE TRIGGER kidmais_144_midia_so_pendente");
    }
    assert.deepEqual((await linhas(A.id, s3b)).map((x) => [x.estado, x.tipo, x.midia]), [["PROCESSADA", "AUDIO", null], ["PROCESSADA", "AUDIO", null]], "S3c: entrada não automática sem id de mídia");
    // S4 — sem direito ao modelo.
    const s4 = "5561900013704";
    direito = false;
    await audio(atA, s4, "midia-s4");
    await rodar(atA);
    direito = true;
    await comEquipe(A.id, s4, "S4");
    assert.deepEqual([chamadas.baixar.length, chamadas.transcrever.length], [baixadosAntes, transcritosAntes], "S3/S4: nada baixado nem transcrito");
    // S5 — orçamento recusado pela porta, download indisponível e texto inválido: equipe.
    const s5 = "5561900013705", s5b = "5561900013715", s5c = "5561900013725";
    roteiro = () => ({ ok: false, causa: "ORCAMENTO" });
    await audio(atA, s5, "midia-s5");
    await rodar(atA);
    await comEquipe(A.id, s5, "S5 orçamento");
    baixar = async () => { throw new AudioIndisponivel("GRANDE_DEMAIS"); };
    await audio(atA, s5b, "midia-s5b");
    await rodar(atA);
    baixar = async () => AUDIO;
    await comEquipe(A.id, s5b, "S5 download");
    roteiro = () => ({ ok: false, causa: "TEXTO_INVALIDO" });
    await audio(atA, s5c, "midia-s5c");
    await rodar(atA);
    await comEquipe(A.id, s5c, "S5 texto inválido");
    assert.equal(chamadas.transcrever.length, transcritosAntes + 2, "S5: o download que falhou não chega à transcrição");
    for (const contato of [s5, s5b, s5c]) assert.deepEqual((await linhas(A.id, contato)).map((x) => [x.estado, x.texto, x.midia, x.origem]), [["PROCESSADA", null, null, null]], `${contato}: sem texto, sem id`);
    assert.equal(chamadas.wallE.length, 2, "S3–S5: Wall-e nunca chamado");

    // S6 — recuperação depois da reserva: o id já foi consumido; a entrada vai para a equipe sem nova transcrição.
    const s6 = "5561900013706";
    await audio(atA, s6, "midia-s6");
    const linha6 = (await q("SELECT m.id FROM whatsapp_atendimento_mensagens m JOIN whatsapp_atendimento_conversas cv ON cv.id = m.conversa_id WHERE cv.empresa_id = $1 AND cv.contato = $2", [A.id, s6])).rows[0].id;
    await q("UPDATE whatsapp_atendimento_mensagens SET estado = 'PROCESSANDO', iniciada_em = clock_timestamp() WHERE id = $1", [linha6]);
    await q("UPDATE whatsapp_atendimento_mensagens SET estado = 'PENDENTE', iniciada_em = NULL WHERE id = $1", [linha6]);
    const antes6 = chamadas.baixar.length;
    await rodar(atA);
    assert.equal(chamadas.baixar.length, antes6, "S6: nada baixado de novo");
    await comEquipe(A.id, s6, "S6");

    // S7 — adaptador OpenAI REAL (fetch falso) + registro de uso REAL (ia_uso_modelo).
    const precos = tabelaDoAmbiente({ AI_PRICING_JSON: JSON.stringify({ moeda: "USD", modelos: { "OPENAI:gpt-6-luna": { entrada: 0.10, saida: 0.50, cache: 0.01 }, "OPENAI:whisper-1": { porMinuto: 0.006 } } }) });
    assert.ok(precos, "tabela com porMinuto válida");
    const pedidos: string[] = [];
    const buscar = (async (url: string) => { pedidos.push(String(url)); return new Response(JSON.stringify({ text: "Tem horário no sábado dia 20?", duration: 12.3 }), { status: 200, headers: { "content-type": "application/json" } }); }) as unknown as typeof fetch;
    const transcritor = criarTranscritorOpenAI({ OPENAI_API_KEY: "chave-falsa-de-teste-0123456789", AI_TRANSCRIPTION_MODEL: "whisper-1", AI_OPENAI_BASE_URL: "https://api.openai.com/v1" }, buscar);
    const registro = criarRegistroUsoPostgres({ executor: () => db() as unknown as DbExecutor, transacao: withTransaction }, () => undefined);
    const portaReal = (orcamentoJson: string): DependenciasWorker["transcrever"] => (e, a, autorizarEnvio) => transcreverComOrcamento({ transcritor, precos, orcamento: orcamentoDoAmbiente({ AI_BUDGET_JSON: orcamentoJson }), registro,
      novoId: randomUUID, agora: () => new Date(), relogio: () => performance.now(), autorizarEnvio }, a, { empresaId: e, capacidade: "whatsapp_atendimento", correlationId: randomUUID(), hoje: new Date().toISOString().slice(0, 10) });
    const s7 = "5561900013707";
    await audio(atA, s7, "midia-s7");
    await rodar(atA, { ...deps, transcrever: portaReal(JSON.stringify({ moeda: "USD", porEmpresa: { custoDiario: 1 } })) });
    assert.equal(pedidos.length, 1, "S7: uma chamada ao provedor (falso)");
    assert.equal((await linhas(A.id, s7))[0].texto, "Tem horário no sábado dia 20?");
    assert.equal(chamadas.wallE.at(-1), "Tem horário no sábado dia 20?", "S7: Wall-e respondeu ao texto transcrito");
    const usos = (await q("SELECT workload, provedor, modelo, tokens_entrada, tokens_saida, custo_estimado_micros::int AS custo, moeda, sucesso FROM ia_uso_modelo WHERE empresa_id = $1 AND workload = 'TRANSCREVER_AUDIO'", [A.id])).rows;
    assert.deepEqual(usos, [{ workload: "TRANSCREVER_AUDIO", provedor: "OPENAI", modelo: "whisper-1", tokens_entrada: 0, tokens_saida: 0, custo: 1200, moeda: "USD", sucesso: true }], "S7: uso com tokens 0/0 e custo pelos 12 s medidos");
    assert.deepEqual((await q("SELECT estado FROM ia_orcamento_reservas WHERE empresa_id = $1 AND capacidade = 'whatsapp_atendimento'", [A.id])).rows.map((x) => x.estado), ["RECONCILIADA"]);
    const s7b = "5561900013717";
    await audio(atA, s7b, "midia-s7b");
    await rodar(atA, { ...deps, transcrever: portaReal(JSON.stringify({ moeda: "USD", porEmpresa: { custoDiario: 0.001 } })) });
    assert.equal(pedidos.length, 1, "S7: teto de custo menor que a reserva de 60 s: o provedor não é chamado");
    await comEquipe(A.id, s7b, "S7 orçamento");
    assert.equal((await q("SELECT count(*)::int n FROM ia_uso_modelo WHERE empresa_id = $1 AND workload = 'TRANSCREVER_AUDIO'", [A.id])).rows[0].n, 1, "S7: recusa não grava uso");

    // S8 — duas empresas, mesmo contato: cada worker só baixa e transcreve o áudio da própria empresa.
    roteiro = (e) => ({ ok: true, texto: `Quero uma festa no dia 14 para 50 crianças (${e === A.id ? "A" : "B"})` });
    const s8 = "5561900013708";
    const marca = chamadas.baixar.length;
    await audio(atA, s8, "midia-A");
    await audio(atB, s8, "midia-B");
    await rodar(atA);
    assert.deepEqual(chamadas.baixar.slice(marca), [[A.id, "midia-A"]], "S8: o worker de A não toca o áudio de B");
    assert.deepEqual((await linhas(B.id, s8)).map((x) => [x.estado, x.midia]), [["PENDENTE", "midia-B"]], "S8: o áudio de B continua na fila de B");
    await rodar(atB);
    assert.deepEqual(chamadas.baixar.slice(marca), [[A.id, "midia-A"], [B.id, "midia-B"]]);
    assert.equal((await linhas(A.id, s8))[0].texto, "Quero uma festa no dia 14 para 50 crianças (A)");
    assert.equal((await linhas(B.id, s8))[0].texto, "Quero uma festa no dia 14 para 50 crianças (B)");
    assert.deepEqual(chamadas.transcrever.slice(-2), [A.id, B.id]);

    // Duas notas antes da reserva: nenhuma é perdida do histórico e não se responde com contexto incompleto.
    const seguidas = "5561900013730";
    const antesSeguidas = chamadas.baixar.length;
    await audio(atA, seguidas, "midia-seguida-1");
    await audio(atA, seguidas, "midia-seguida-2");
    await rodar(atA);
    await comEquipe(A.id, seguidas, "duas notas");
    assert.equal(chamadas.baixar.length, antesSeguidas);
    assert.deepEqual((await linhas(A.id, seguidas)).map((m) => [m.estado, m.tipo, m.midia]), [["PROCESSADA", "AUDIO", null], ["PROCESSADA", "AUDIO", null]]);

    const duranteDownload = "5561900013731";
    const antesDownload = chamadas.transcrever.length;
    baixar = async () => {
      await atA.servico.receberEntrada({ id: cod("wamid-"), app: "KidmaisManager", source: duranteDownload, texto: "São 50 convidados", timestamp: Date.now(), nomePerfil: null });
      return AUDIO;
    };
    await audio(atA, duranteDownload, "midia-durante-download");
    await rodar(atA);
    await comEquipe(A.id, duranteDownload, "texto durante download");
    assert.equal(chamadas.transcrever.length, antesDownload);
    assert.deepEqual((await linhas(A.id, duranteDownload)).map((m) => [m.estado, m.texto]), [["PROCESSADA", null], ["PROCESSADA", "São 50 convidados"]]);

    for (const portao of ["direito", "flag"]) {
      const revogar = () => {
        if (portao === "direito") direito = false;
        else delete process.env.WHATSAPP_ATENDIMENTO_AUDIO;
      };
      for (const etapa of ["download", "transcrição"]) {
        const contato = `55619000137${40 + (portao === "flag" ? 2 : 0) + (etapa === "transcrição" ? 1 : 0)}`;
        baixar = async () => { if (etapa === "download") revogar(); return AUDIO; };
        roteiro = () => { revogar(); return { ok: true, texto: "texto após revogação" }; };
        const antes = chamadas.transcrever.length;
        await audio(atA, contato, "midia-revogada");
        await rodar(atA);
        direito = true;
        process.env.WHATSAPP_ATENDIMENTO_AUDIO = "true";
        await comEquipe(A.id, contato, `${portao} durante ${etapa}`);
        assert.equal(chamadas.transcrever.length, antes + (etapa === "transcrição" ? 1 : 0));
        assert.deepEqual((await linhas(A.id, contato)).map((m) => [m.estado, m.texto, m.origem]), [["PROCESSADA", null, null]]);
      }
    }

    // r3 (Astra r2, P2): empresa suspensa durante o download ou a transcrição, com a entrada ainda PROCESSANDO na conversa
    // certa: a nota vai para a equipe (não é cancelada em silêncio) e, depois da reativação, um texto novo do cliente NÃO
    // recebe resposta automática (a conversa ficou com a equipe).
    for (const etapa of ["download", "transcrição"]) {
      const contato = `55619000137${etapa === "download" ? 50 : 51}`;
      const suspender = () => q("UPDATE empresas SET status = 'SUSPENSA' WHERE id = $1", [A.id]);
      baixar = async () => { if (etapa === "download") await suspender(); return AUDIO; };
      roteiro = async () => { await suspender(); return { ok: true, texto: "texto durante a suspensão" }; };
      const antes: number = chamadas.transcrever.length, wallEAntes: number = chamadas.wallE.length;
      await audio(atA, contato, "midia-suspensa");
      // A suspensão revoga as sessões que escolheram A (gatilho da 063); a sessão sintética do teste volta junto com a empresa.
      const revogadaEm = new Date(Date.now() - 1000);
      try { await rodar(atA); } finally {
        await q("UPDATE empresas SET status = 'ATIVA' WHERE id = $1", [A.id]);
        await q("UPDATE sessoes_administrativas SET revogado_em = NULL WHERE empresa_ativa_id = $1 AND revogado_em >= $2", [A.id, revogadaEm]);
      }
      await comEquipe(A.id, contato, `suspensa durante ${etapa}`);
      assert.equal(chamadas.transcrever.length, antes + (etapa === "transcrição" ? 1 : 0));
      assert.deepEqual((await linhas(A.id, contato)).map((m) => [m.estado, m.texto, m.midia, m.origem]), [["PROCESSADA", null, null, null]], `suspensa durante ${etapa}: PROCESSADA sem texto`);
      baixar = async () => AUDIO;
      roteiro = () => ({ ok: true, texto: "não deveria aparecer" });
      await atA.servico.receberEntrada({ id: cod("wamid-"), app: "KidmaisManager", source: contato, texto: "E aí, conseguiram ouvir?", timestamp: Date.now(), nomePerfil: null });
      await rodar(atA);
      assert.equal(chamadas.wallE.length, wallEAntes, `suspensa durante ${etapa}: reativada, o Wall-e não responde`);
      assert.deepEqual(enviadosPara(contato), [], `suspensa durante ${etapa}: nada enviado depois da reativação`);
      assert.equal((await conversa(A.id, contato)).estado, "AGUARDANDO_HUMANO");
    }

    baixar = async () => AUDIO;
    await atA.servico.salvarConfiguracao(A.sessao, { ativo: true, nome: "Buffet A", perguntas: [], limites: { respostasPor24h: 1 }, wallE: { ativo: true } });
    assert.equal((await linhas(A.id, s1)).filter((m) => m.direcao === "SAIDA" && m.estado === "SUBMETIDA").length, 1, "limite diário já atingido");
    roteiro = () => ({ ok: true, texto: "PARAR" });
    await audio(atA, s1, "midia-parar");
    await rodar(atA);
    assert.equal((await conversa(A.id, s1)).nao_contatar, true);
    assert.equal((await conversa(A.id, s1)).estado, "ENCERRADA");
    assert.equal(enviadosPara(s1).length, 1, "apenas o envio anterior ao PARAR");
    assert.deepEqual((await linhas(A.id, s1)).filter((m) => m.texto === "PARAR").map((m) => [m.estado, m.origem]), [["PROCESSADA", "TRANSCRICAO_AUDIO"]]);

    const pausa = "5561900013732";
    const textoPausa = "por enquanto não precisa me mandar mais nada, depois eu chamo vocês";
    roteiro = () => ({ ok: true, texto: textoPausa });
    assert.equal(pausaPedidaNaRecepcao(textoPausa), true);
    await audio(atA, pausa, "midia-pausa");
    await rodar(atA);
    const pausada = await conversa(A.id, pausa);
    assert.equal(pausada.estado, "AGUARDANDO_HUMANO");
    assert.equal(pausada.nao_contatar, false);
    assert.equal(pausada.contexto?.semAutomatico?.origem, "RECEPCAO");
    assert.deepEqual(enviadosPara(pausa), []);

    // Fim — nenhum id de mídia sobra em lugar nenhum.
    assert.equal((await q("SELECT count(*)::int n FROM whatsapp_atendimento_mensagens WHERE entrada_midia_id IS NOT NULL")).rows[0].n, 0, "entrada_midia_id nulo ao fim de todos os casos");
  } finally {
    for (const k of VARIAVEIS) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
    await c.end();
  }
});
