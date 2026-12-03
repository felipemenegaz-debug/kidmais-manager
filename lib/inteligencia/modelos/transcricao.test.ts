import assert from "node:assert/strict";
import test from "node:test";
import { criarRegistroUsoEmMemoria, orcamentoDoAmbiente } from "./orcamento.ts";
import { custoEstimado, custoPorMinutos, tabelaDoAmbiente } from "./precos.ts";
import {
  ADAPTADORES_TRANSCRICAO, BYTES_MAXIMOS_AUDIO, MODELO_TRANSCRICAO_PADRAO, criarTranscritorDoAmbiente, criarTranscritorFake, criarTranscritorOpenAI,
  duracaoOggOpus, extensaoDoAudio, textoTranscritoValido, transcreverComOrcamento, type DependenciasTranscricao, type TranscritorAudio,
} from "./transcricao.ts";
import { ErroModelo, type Buscador } from "./tipos.ts";

const CHAVE = "sk-teste-0000000000000000000000000000";
const EMPRESA = "11111111-1111-4111-8111-111111111111";
const alvo = { empresaId: EMPRESA, capacidade: "whatsapp_atendimento", correlationId: "wa-audio-1", hoje: "2026-11-29" };
const audio = { bytes: ogg(20), mime: "audio/ogg; codecs=opus" };
/** O AI_PRICING_JSON que o Wall-e usa hoje (só preço por token): continua válido. */
const PRECO_ATUAL = JSON.stringify({ moeda: "USD", modelos: { "OPENAI:gpt-6-luna": { entrada: 0.10, saida: 0.50, cache: 0.01 } } });
const PRECO_COM_MINUTO = JSON.stringify({ moeda: "USD", modelos: { "OPENAI:gpt-6-luna": { entrada: 0.10, saida: 0.50, cache: 0.01 }, "OPENAI:whisper-1": { porMinuto: 0.006 }, "OPENAI:gpt-transcribe": { porMinuto: 0.0045 }, "FAKE:transcricao-fake": { porMinuto: 0.006 } } });
const ORCAMENTO_CUSTO = JSON.stringify({ moeda: "USD", porEmpresa: { custoDiario: 1 } });

/** Ogg/Opus sintético com OpusHead (pre-skip 312), OpusTags e páginas de áudio. */
function ogg(segundos: number, {
  serial = 7, serialFinal = serial, paginasAnteriores = [], granuleFinal, marcarFim = true,
  pacotePendente = false, continuarPacote = false, canais = 1, mapeamento = [0],
}: {
  serial?: number;
  serialFinal?: number;
  paginasAnteriores?: { granule: bigint; segmentos?: number[] }[];
  granuleFinal?: bigint;
  marcarFim?: boolean;
  pacotePendente?: boolean;
  continuarPacote?: boolean;
  canais?: number;
  mapeamento?: number[];
} = {}) {
  const pagina = (granule: bigint, serialDaPagina: number, corpo: Uint8Array, flags: number, segmentos = [corpo.length]) => {
    const p = new Uint8Array(27 + segmentos.length + corpo.length);
    const v = new DataView(p.buffer);
    p.set([0x4f, 0x67, 0x67, 0x53, 0]);
    p[5] = flags;
    v.setBigUint64(6, granule, true);
    v.setUint32(14, serialDaPagina, true);
    p[26] = segmentos.length;
    p.set(segmentos, 27);
    p.set(corpo, 27 + segmentos.length);
    return p;
  };
  const cabeca = new Uint8Array(18 + mapeamento.length);
  cabeca.set(new TextEncoder().encode("OpusHead"));
  cabeca[8] = 1; cabeca[9] = canais;
  new DataView(cabeca.buffer).setUint16(10, 312, true);
  cabeca.set(mapeamento, 18);
  const tags = new Uint8Array(16);
  tags.set(new TextEncoder().encode("OpusTags"));
  const partes = [
    pagina(0n, serial, cabeca, 2),
    pagina(0n, serial, tags, 0),
  ];
  for (const { granule, segmentos = [30] } of paginasAnteriores) {
    const corpo = new Uint8Array(segmentos.reduce((total, tamanho) => total + tamanho, 0));
    partes.push(pagina(granule, serial, corpo, 0, segmentos));
  }
  const segmentosFinais = pacotePendente ? [30, 255] : [30];
  const flagsFinais = (marcarFim ? 4 : 0) | (continuarPacote ? 1 : 0);
  partes.push(pagina(granuleFinal ?? BigInt(Math.round(312 + segundos * 48_000)), serialFinal,
    new Uint8Array(pacotePendente ? 285 : 30), flagsFinais, segmentosFinais));
  const bytes = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of partes) { bytes.set(p, pos); pos += p.length; }
  return bytes;
}

function deps(transcritor: TranscritorAudio | null, extra: Partial<DependenciasTranscricao> = {}) {
  const registro = criarRegistroUsoEmMemoria();
  let n = 0;
  const d: DependenciasTranscricao = {
    transcritor,
    precos: tabelaDoAmbiente({ AI_PRICING_JSON: PRECO_COM_MINUTO }),
    orcamento: orcamentoDoAmbiente({ AI_BUDGET_JSON: ORCAMENTO_CUSTO }),
    registro,
    novoId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    agora: () => new Date("2026-11-29T15:00:00.000Z"),
    relogio: () => 0,
    ...extra,
  };
  return { d, registro };
}

test("A1 preços: o AI_PRICING_JSON atual continua válido e com o mesmo custo por token", () => {
  const atual = tabelaDoAmbiente({ AI_PRICING_JSON: PRECO_ATUAL });
  assert.ok(atual);
  assert.deepEqual(custoEstimado(atual, "OPENAI", "gpt-6-luna", { entrada: 1000, saida: 100, cache: 200 }), { micros: Math.round(800 * 0.10 + 200 * 0.01 + 100 * 0.50), moeda: "USD" });
  // Sem porMinuto: a transcrição não tem preço (o chamador recusa).
  assert.equal(custoPorMinutos(atual, "OPENAI", "gpt-6-luna", 30), null);
});

test("A1 preços: porMinuto sozinho é aceito; custo por minuto arredonda para cima; misturas inválidas recusadas", () => {
  const t = tabelaDoAmbiente({ AI_PRICING_JSON: PRECO_COM_MINUTO });
  assert.ok(t);
  assert.deepEqual(custoPorMinutos(t, "OPENAI", "whisper-1", 60), { micros: 6000, moeda: "USD" });
  assert.deepEqual(custoPorMinutos(t, "OPENAI", "whisper-1", 10), { micros: 1000, moeda: "USD" });
  assert.deepEqual(custoPorMinutos(t, "OPENAI", "whisper-1", 0.01), { micros: 1, moeda: "USD" });
  for (const s of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 3601]) assert.equal(custoPorMinutos(t, "OPENAI", "whisper-1", s), null, String(s));
  // Entrada só por minuto não tem preço por token: custo de chat desconhecido (null), nunca zero.
  assert.equal(custoEstimado(t, "OPENAI", "whisper-1", { entrada: 1, saida: 1, cache: null }), null);
  for (const ruim of [{ entrada: 1 }, { saida: 1 }, {}, { cache: 1, porMinuto: 1 }, { porMinuto: -1 }, { porMinuto: 10_001 }, { porMinuto: "1" }, { porMinuto: 1, extra: 1 }]) {
    assert.equal(tabelaDoAmbiente({ AI_PRICING_JSON: JSON.stringify({ moeda: "USD", modelos: { "OPENAI:m": ruim } }) }), null, JSON.stringify(ruim));
  }
  assert.ok(tabelaDoAmbiente({ AI_PRICING_JSON: JSON.stringify({ moeda: "USD", modelos: { "OPENAI:m": { entrada: 1, saida: 2, porMinuto: 0.01 } } }) }));
});

test("A1 adaptador FAKE: sucesso registra tokens 0/0 e custo pelos segundos; reserva de 60 s com 1 token", async () => {
  const fake = criarTranscritorFake(() => ({ texto: "  quero festa dia 20 para 50 convidados ", segundos: 30, modelo: "transcricao-fake" }));
  const { d, registro } = deps(fake);
  const r = await transcreverComOrcamento(d, audio, alvo);
  assert.deepEqual(r, { ok: true, texto: "quero festa dia 20 para 50 convidados", segundos: 20 });
  const reserva = [...registro.reservas.values()][0];
  assert.deepEqual([reserva.tokens, reserva.custoMicros, reserva.moeda, reserva.estado], [1, 6000, "USD", "RECONCILIADA"]);
  const u = registro.usos[0];
  assert.deepEqual([u.workload, u.tokensEntrada, u.tokensSaida, u.custoEstimadoMicros, u.moeda, u.sucesso, u.erro], ["TRANSCREVER_AUDIO", 0, 0, 2000, "USD", true, null]);
});

test("A1 adaptador: erro do provedor, duração informada acima de 60 s e texto inválido vão para a equipe", async () => {
  const casos: Array<[ReturnType<typeof criarTranscritorFake>, string, string, number | null, number | null]> = [
    [criarTranscritorFake(() => new ErroModelo("HTTP_5XX", false)), "FALHA_PROVEDOR", "USO_DESCONHECIDO", null, null],
    [criarTranscritorFake(() => new ErroModelo("HTTP_4XX", false)), "FALHA_PROVEDOR", "LIBERADA", 0, 0],
    [criarTranscritorFake(() => ({ texto: "oi", segundos: 61, modelo: "transcricao-fake" })), "LONGO_DEMAIS", "RECONCILIADA", 0, 2000],
    [criarTranscritorFake(() => ({ texto: "   ", segundos: 5, modelo: "transcricao-fake" })), "TEXTO_INVALIDO", "RECONCILIADA", 0, 2000],
    [criarTranscritorFake(() => ({ texto: "x".repeat(4001), segundos: 5, modelo: "transcricao-fake" })), "TEXTO_INVALIDO", "RECONCILIADA", 0, 2000],
  ];
  for (const [fake, causa, estado, tokens, custo] of casos) {
    const { d, registro } = deps(fake);
    assert.deepEqual(await transcreverComOrcamento(d, audio, alvo), { ok: false, causa });
    assert.equal([...registro.reservas.values()][0].estado, estado, causa);
    assert.equal(registro.usos[0].tokensEntrada, tokens, causa);
    assert.equal(registro.usos[0].custoEstimadoMicros, custo, causa);
    assert.equal(registro.usos[0].sucesso, false);
  }
});

test("A1 adaptador: sem porMinuto recusa sempre (qualquer orçamento); sem teto de custo, orçamento ausente ou moeda diferente também; nada é chamado", async () => {
  const fake = criarTranscritorFake(() => ({ texto: "oi", segundos: 5, modelo: "transcricao-fake" }));
  const semMinuto = deps(fake, { precos: tabelaDoAmbiente({ AI_PRICING_JSON: PRECO_ATUAL }) });
  assert.deepEqual(await transcreverComOrcamento(semMinuto.d, audio, alvo), { ok: false, causa: "SEM_PRECO" });
  const semMinutoSoTokens = deps(fake, { precos: tabelaDoAmbiente({ AI_PRICING_JSON: PRECO_ATUAL }), orcamento: orcamentoDoAmbiente({ AI_BUDGET_JSON: JSON.stringify({ porEmpresa: { tokensDiario: 100000 } }) }) });
  assert.deepEqual(await transcreverComOrcamento(semMinutoSoTokens.d, audio, alvo), { ok: false, causa: "SEM_PRECO" });
  const soTokens = deps(fake, { orcamento: orcamentoDoAmbiente({ AI_BUDGET_JSON: JSON.stringify({ moeda: "USD", porEmpresa: { tokensDiario: 100000 } }) }) });
  assert.deepEqual(await transcreverComOrcamento(soTokens.d, audio, alvo), { ok: false, causa: "ORCAMENTO" });
  const ausente = deps(fake, { orcamento: orcamentoDoAmbiente({}) });
  assert.deepEqual(await transcreverComOrcamento(ausente.d, audio, alvo), { ok: false, causa: "ORCAMENTO" });
  const outraMoeda = deps(fake, { orcamento: orcamentoDoAmbiente({ AI_BUDGET_JSON: JSON.stringify({ moeda: "BRL", porEmpresa: { custoDiario: 1 } }) }) });
  assert.deepEqual(await transcreverComOrcamento(outraMoeda.d, audio, alvo), { ok: false, causa: "SEM_PRECO" });
  const semRegistro = deps(fake, { registro: null });
  assert.deepEqual(await transcreverComOrcamento(semRegistro.d, audio, alvo), { ok: false, causa: "ORCAMENTO" });
  // Teto de custo esgotado: a reserva de 60 s não cabe.
  const apertado = deps(fake, { orcamento: orcamentoDoAmbiente({ AI_BUDGET_JSON: JSON.stringify({ moeda: "USD", porEmpresa: { custoDiario: 0.005 } }) }) });
  assert.deepEqual(await transcreverComOrcamento(apertado.d, audio, alvo), { ok: false, causa: "ORCAMENTO" });
  assert.equal(fake.chamadas.length, 0);
  for (const c of [semMinuto, soTokens, ausente, outraMoeda, apertado]) assert.equal(c.registro.reservas.size, 0);
});

test("A1 provedor de transcrição é papel próprio: conversa em DEEPSEEK e transcrição em OPENAI transcreve; DEEPSEEK, desconhecido, FAKE, sem chave ou modelo inválido = indisponível", async () => {
  const proibido: Buscador = async () => { throw new Error("não pode chamar"); };
  const conversa = { AI_PROVIDER_PRIMARY: "DEEPSEEK", AI_PROVIDER_FALLBACK: "OPENAI", DEEPSEEK_API_KEY: CHAVE, AI_DEEPSEEK_MODEL_ECONOMY: "deepseek-chat", AI_OPENAI_MODEL_ECONOMY: "gpt-6-luna" };
  // Sem as variáveis da transcrição: OPENAI com gpt-transcribe, qualquer que seja o primário da conversa.
  const pedidos: FormData[] = [];
  const buscar: Buscador = async (_url, init) => { pedidos.push(init.body as FormData); return Response.json({ text: "festa dia 20", languages: [{ code: "pt" }] }); };
  const t = criarTranscritorDoAmbiente({ ...conversa, OPENAI_API_KEY: CHAVE }, buscar);
  assert.ok(t);
  assert.deepEqual([t.id, t.modelo()], ["OPENAI", MODELO_TRANSCRICAO_PADRAO]);
  assert.equal(MODELO_TRANSCRICAO_PADRAO, "gpt-transcribe");
  const { d, registro } = deps(t);
  // A duração de 12 s medida no Ogg custa 900 micros a US$ 0,0045 por minuto.
  assert.deepEqual(await transcreverComOrcamento(d, { bytes: ogg(12), mime: "audio/ogg; codecs=opus" }, alvo), { ok: true, texto: "festa dia 20", segundos: 12 });
  assert.deepEqual([...pedidos[0].keys()], ["file", "model", "languages[]"]);
  assert.equal(pedidos[0].get("model"), "gpt-transcribe");
  assert.equal(pedidos[0].get("languages[]"), "pt");
  const u = registro.usos[0];
  assert.deepEqual([u.provedor, u.modelo, u.tokensEntrada, u.tokensSaida, u.custoEstimadoMicros, u.sucesso], ["OPENAI", "gpt-transcribe", 0, 0, 900, true]);
  // AI_TRANSCRIPTION_MODEL troca o modelo; o preço é procurado pelo par provedor+modelo da transcrição.
  const w = criarTranscritorDoAmbiente({ ...conversa, OPENAI_API_KEY: CHAVE, AI_TRANSCRIPTION_PROVIDER: " openai ", AI_TRANSCRIPTION_MODEL: "whisper-1" }, proibido);
  assert.deepEqual([w?.id, w?.modelo()], ["OPENAI", "whisper-1"]);
  const semPrecoDoPar = deps(criarTranscritorDoAmbiente({ OPENAI_API_KEY: CHAVE, AI_TRANSCRIPTION_MODEL: "gpt-4o-transcribe" }, proibido));
  assert.deepEqual(await transcreverComOrcamento(semPrecoDoPar.d, audio, alvo), { ok: false, causa: "SEM_PRECO" });
  // Indisponível (o worker manda o áudio para a equipe): nenhuma chamada, nenhuma reserva, nenhum erro lançado.
  for (const [nome, env] of [
    ["DEEPSEEK na transcrição", { ...conversa, OPENAI_API_KEY: CHAVE, AI_TRANSCRIPTION_PROVIDER: "DEEPSEEK" }],
    ["provedor desconhecido", { OPENAI_API_KEY: CHAVE, AI_TRANSCRIPTION_PROVIDER: "AZURE" }],
    ["FAKE pela variável", { OPENAI_API_KEY: CHAVE, AI_TRANSCRIPTION_PROVIDER: "FAKE" }],
    ["nome de propriedade herdada", { OPENAI_API_KEY: CHAVE, AI_TRANSCRIPTION_PROVIDER: "constructor" }],
    ["sem a chave do provedor (só a da conversa)", { ...conversa }],
    ["modelo inválido", { OPENAI_API_KEY: CHAVE, AI_TRANSCRIPTION_MODEL: "modelo com espaço" }],
    ["base sem https", { OPENAI_API_KEY: CHAVE, AI_OPENAI_BASE_URL: "http://api.exemplo" }],
  ] as const) {
    const ti = criarTranscritorDoAmbiente(env, proibido);
    assert.equal(ti, null, nome);
    const x = deps(ti);
    assert.deepEqual(await transcreverComOrcamento(x.d, audio, alvo), { ok: false, causa: "SEM_PROVEDOR" }, nome);
    assert.equal(x.registro.reservas.size, 0, nome);
  }
  // Mapa de adaptadores: hoje só OPENAI; um provedor novo entra pelo mapa, sem tocar no worker.
  assert.deepEqual(Object.keys(ADAPTADORES_TRANSCRICAO), ["OPENAI"]);
  const novo = criarTranscritorDoAmbiente({ AI_TRANSCRIPTION_PROVIDER: "DEEPSEEK" }, proibido, { DEEPSEEK: () => ({ ...criarTranscritorFake(() => ({ texto: "x", segundos: 1, modelo: "m" }), "m"), id: "DEEPSEEK" }) });
  assert.equal(novo?.id, "DEEPSEEK");
});

test("A1 duração: aceita Ogg/Opus sem marca de fim quando a última página está inteira e informa a duração", () => {
  // Sete páginas no mesmo serial: OpusHead, OpusTags e cinco páginas de áudio.
  const paginasAnteriores = [72_000n, 144_000n, 216_000n, 288_000n].map(granule => ({ granule }));
  const granuleFinal = 363_192n;
  const semFim = ogg(0, { marcarFim: false, paginasAnteriores, granuleFinal });
  assert.equal(duracaoOggOpus(semFim), 7.56);
  assert.equal(duracaoOggOpus(ogg(0, { paginasAnteriores, granuleFinal })), 7.56);
  assert.equal(duracaoOggOpus(new Uint8Array([...semFim, 0])), null, "byte após a última página");
  assert.equal(duracaoOggOpus(semFim.subarray(0, -1)), null, "corpo da última página truncado");
  assert.equal(duracaoOggOpus(ogg(0, { marcarFim: false, paginasAnteriores, granuleFinal: -1n })), null, "granule final igual a -1");
  assert.equal(duracaoOggOpus(ogg(0, { marcarFim: false, granuleFinal: -1n })), null, "sem granule de áudio válido");
  assert.equal(duracaoOggOpus(ogg(20, { marcarFim: false, pacotePendente: true })), null, "pacote pendente após pacote completo");

  const fimAntesDoAudio = semFim.slice();
  fimAntesDoAudio[27 + 1 + 19 + 5] = 4;
  assert.equal(duracaoOggOpus(fimAntesDoAudio), null, "página do mesmo fluxo depois da marca de fim");
});

test("A1 duração: recusa granule regressivo ou repetido em página de áudio sem fim antes da reserva", async () => {
  const fake = criarTranscritorFake(() => ({ texto: "oi", segundos: null, modelo: "transcricao-fake" }));
  const { d, registro } = deps(fake);
  let reservas = 0;
  const reservar = registro.reservar;
  registro.reservar = (pedido) => { reservas++; return reservar(pedido); };
  const granuleRepetido = 20n * 48_000n + 312n;
  for (const granule of [61n * 48_000n + 312n, granuleRepetido]) {
    const bytes = ogg(20, { marcarFim: false, paginasAnteriores: [{ granule }] });
    assert.equal(duracaoOggOpus(bytes), null);
    assert.deepEqual(await transcreverComOrcamento(d, { bytes, mime: "audio/ogg" }, alvo), { ok: false, causa: "SEM_DURACAO" });
  }
  assert.equal(reservas, 0);
  assert.equal(fake.chamadas.length, 0);
  assert.equal(duracaoOggOpus(ogg(20, { paginasAnteriores: [{ granule: granuleRepetido }] })), 20);
});

test("A1 duração: granule -1 intermediário exige que nenhum pacote termine na página", () => {
  const marcarFim = false;
  assert.equal(duracaoOggOpus(ogg(20, { marcarFim, paginasAnteriores: [{ granule: -1n }] })), null);
  for (const [segmentos, esperado] of [[[30, 255], null], [[255], 20]] as const) {
    const paginasAnteriores = [{ granule: -1n, segmentos: [...segmentos] }];
    assert.equal(duracaoOggOpus(ogg(20, { marcarFim, paginasAnteriores, continuarPacote: true })), esperado);
  }
});

test("A1 duração: bit de continuação precisa corresponder ao pacote pendente", () => {
  const marcarFim = false;
  const paginasAnteriores = [{ granule: 48_000n, segmentos: [30, 255] }];
  assert.equal(duracaoOggOpus(ogg(20, { marcarFim, paginasAnteriores })), null);
  assert.equal(duracaoOggOpus(ogg(20, { marcarFim, paginasAnteriores, continuarPacote: true })), 20);
  assert.equal(duracaoOggOpus(ogg(20, { marcarFim, continuarPacote: true })), null);
});

test("A1 duração: valida a versão e o mapeamento de canais do OpusHead", () => {
  const marcarFim = false;
  const incompativel = ogg(20, { marcarFim });
  incompativel[28 + 8] = 16;
  assert.equal(duracaoOggOpus(incompativel), null, "versão incompatível");
  assert.equal(duracaoOggOpus(ogg(20, { marcarFim, canais: 0 })), null, "zero canais");
  assert.equal(duracaoOggOpus(ogg(20, { marcarFim, canais: 3 })), null, "família 0 com três canais");

  const canais = 3;
  assert.equal(duracaoOggOpus(ogg(20, { marcarFim, canais, mapeamento: [1, 2, 1, 0, 2, 1] })), 20);
  for (const mapeamento of [[1, 2, 1, 0, 2], [1, 0, 0, 0, 2, 1], [1, 1, 2, 0, 2, 1], [1, 2, 1, 0, 3, 1]]) {
    assert.equal(duracaoOggOpus(ogg(20, { marcarFim, canais, mapeamento })), null, mapeamento.join(", "));
  }
});

test("A1 duração: mapeamento ambissônico exige ordem completa com par estéreo opcional", () => {
  const marcarFim = false;
  for (const [canais, esperado] of [[4, 20], [5, null], [6, 20]] as const) {
    const acoplados = canais === 6 ? 1 : 0;
    const mapeamento = [2, canais - acoplados, acoplados, ...Array.from({ length: canais }, (_, canal) => canal)];
    assert.equal(duracaoOggOpus(ogg(20, { marcarFim, canais, mapeamento })), esperado, `família 2 com ${canais} canais`);
  }
  const canais = 5;
  const mapeamento = [3, canais, 0, ...new Uint8Array(2 * canais * canais)];
  assert.equal(duracaoOggOpus(ogg(20, { marcarFim, canais, mapeamento })), null, "família 3 com cinco canais");
});

test("A1 duração: exige Ogg/Opus de fluxo único e até 60 s antes da reserva", async () => {
  assert.equal(duracaoOggOpus(ogg(12)), 12);
  assert.equal(duracaoOggOpus(ogg(59.5)), 59.5);
  for (const [nome, bytes] of [
    ["não é Ogg", new Uint8Array([1, 2, 3, 4])],
    ["OggS com versão errada", new Uint8Array([79, 103, 103, 83, 1, 2, 3])],
    ["só a primeira página", ogg(12).subarray(0, 27 + 1 + 19)],
    ["última página de outro fluxo", ogg(12, { serialFinal: 9 })],
    ["granule abaixo do pre-skip", ogg(0, { granuleFinal: 100n })],
  ] as const) assert.equal(duracaoOggOpus(bytes), null, nome);
  const vorbis = ogg(12);
  vorbis.set(new TextEncoder().encode("OpusTail"), 28);
  assert.equal(duracaoOggOpus(vorbis), null, "sem OpusHead");
  const fake = criarTranscritorFake(() => ({ texto: "oi", segundos: null, modelo: "transcricao-fake" }));
  const trechoA = ogg(40), trechoB = ogg(40, { serial: 9 });
  assert.equal(duracaoOggOpus(trechoA), 40);
  assert.equal(duracaoOggOpus(trechoB), 40);
  const concatenado = new Uint8Array([...trechoA, ...trechoB]);
  assert.equal(duracaoOggOpus(concatenado), null);
  for (const invalido of [{ bytes: concatenado, mime: "audio/ogg" }, { bytes: new Uint8Array([1, 2, 3]), mime: "audio/mpeg" }]) {
    const { d, registro } = deps(fake);
    assert.deepEqual(await transcreverComOrcamento(d, invalido, alvo), { ok: false, causa: "SEM_DURACAO" });
    assert.deepEqual([fake.chamadas.length, registro.reservas.size], [0, 0]);
  }
  for (const marcarFim of [true, false]) {
    const longo = deps(fake);
    assert.deepEqual(await transcreverComOrcamento(longo.d, { bytes: ogg(61, { marcarFim }), mime: "audio/ogg" }, alvo), { ok: false, causa: "LONGO_DEMAIS" });
    assert.deepEqual([fake.chamadas.length, longo.registro.reservas.size], [0, 0]);
  }
  const curto = deps(fake);
  assert.deepEqual(await transcreverComOrcamento(curto.d, { bytes: ogg(20), mime: "audio/ogg" }, alvo), { ok: true, texto: "oi", segundos: 20 });
  assert.equal(curto.registro.usos[0].custoEstimadoMicros, 2000);
  const informado = criarTranscritorFake(() => ({ texto: "oi", segundos: 30, modelo: "transcricao-fake" }));
  assert.deepEqual(await transcreverComOrcamento(deps(informado).d, audio, alvo), { ok: true, texto: "oi", segundos: 20 });
});

test("A1 adaptador OPENAI: variante de gpt-transcribe aceita resposta com languages vazio ou ausente e exige text", async () => {
  const modelo = "gpt-transcribe-variante-teste";
  const precos = tabelaDoAmbiente({ AI_PRICING_JSON: JSON.stringify({ moeda: "USD", modelos: { [`OPENAI:${modelo}`]: { porMinuto: 0.0045 } } }) });
  const pedidos: FormData[] = [];
  for (const corpo of [{ text: "oi", languages: [] }, { text: "oi" }, { languages: [{ code: "pt" }] }]) {
    const t = criarTranscritorOpenAI({ OPENAI_API_KEY: CHAVE, AI_TRANSCRIPTION_MODEL: modelo }, async (_url, init) => {
      pedidos.push(init.body as FormData);
      return Response.json(corpo);
    });
    const esperado = corpo.text === undefined ? { ok: false, causa: "TEXTO_INVALIDO" } : { ok: true, texto: "oi", segundos: 20 };
    assert.deepEqual(await transcreverComOrcamento(deps(t, { precos }).d, audio, alvo), esperado);
  }
  assert.equal(pedidos.length, 3);
  for (const form of pedidos) {
    assert.deepEqual([...form.keys()], ["file", "model", "languages[]"]);
    assert.equal(form.get("model"), modelo);
    assert.equal(form.get("languages[]"), "pt");
  }
});

test("A1 adaptador OPENAI: multipart com áudio, modelo, idioma e formato da resposta, com redirecionamento recusado", async () => {
  const pedidos: Array<{ url: string; init: RequestInit }> = [];
  const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
  let proxima: () => Response = () => resposta({ text: "festa dia 20", duration: 12.5 });
  const buscar: Buscador = async (url, init) => { pedidos.push({ url, init }); return proxima(); };
  const env = { OPENAI_API_KEY: CHAVE, AI_TRANSCRIPTION_MODEL: "whisper-1" };
  const t = criarTranscritorOpenAI(env, buscar);
  const { d, registro } = deps(t);
  assert.deepEqual(await transcreverComOrcamento(d, audio, alvo), { ok: true, texto: "festa dia 20", segundos: 20 });
  assert.equal(pedidos[0].url, "https://api.openai.com/v1/audio/transcriptions");
  assert.equal(pedidos[0].init.method, "POST");
  assert.equal(pedidos[0].init.redirect, "error");
  assert.equal((pedidos[0].init.headers as Record<string, string>).authorization, `Bearer ${CHAVE}`);
  const form = pedidos[0].init.body as FormData;
  assert.deepEqual([...form.keys()], ["file", "model", "response_format", "language"]);
  assert.equal(form.get("model"), "whisper-1");
  assert.equal(form.get("response_format"), "verbose_json");
  assert.equal(form.get("language"), "pt");
  const arquivo = form.get("file") as File;
  assert.equal(arquivo.name, "audio.ogg");
  assert.deepEqual(new Uint8Array(await arquivo.arrayBuffer()), audio.bytes);
  assert.equal(registro.usos[0].custoEstimadoMicros, 2000);

  // Família gpt-4o: json, duração em usage.type = duration.
  const t2 = criarTranscritorOpenAI({ ...env, AI_TRANSCRIPTION_MODEL: "gpt-4o-transcribe" }, buscar);
  proxima = () => resposta({ text: "oi", usage: { type: "duration", seconds: 61 } });
  const d2 = deps(t2, { precos: tabelaDoAmbiente({ AI_PRICING_JSON: JSON.stringify({ moeda: "USD", modelos: { "OPENAI:gpt-4o-transcribe": { porMinuto: 0.006 } } }) }) });
  assert.deepEqual(await transcreverComOrcamento(d2.d, { ...audio, bytes: ogg(20, { marcarFim: false }) }, alvo), { ok: false, causa: "LONGO_DEMAIS" });
  const formGpt4o = pedidos[1].init.body as FormData;
  assert.deepEqual([...formGpt4o.keys()], ["file", "model", "response_format", "language"]);
  assert.equal(formGpt4o.get("model"), "gpt-4o-transcribe");
  assert.equal(formGpt4o.get("response_format"), "json");
  assert.equal(formGpt4o.get("language"), "pt");
  // Com usage por tokens, basta a duração local já conferida.
  proxima = () => resposta({ text: "oi", usage: { type: "tokens", input_tokens: 10, output_tokens: 2 } });
  const d3 = deps(t2, { precos: d2.d.precos });
  assert.deepEqual(await transcreverComOrcamento(d3.d, audio, alvo), { ok: true, texto: "oi", segundos: 20 });
  assert.equal(d3.registro.usos[0].tokensEntrada, 0);
  proxima = () => { throw new TypeError("redirect mode is set to error"); };
  assert.deepEqual(await transcreverComOrcamento(deps(t).d, audio, alvo), { ok: false, causa: "FALHA_PROVEDOR" });
  // Erro HTTP 400: reserva liberada (não processado); 500: uso desconhecido.
  proxima = () => resposta({ error: { type: "invalid_request_error", code: "bad_audio", message: "conteúdo" } }, 400);
  const d4 = deps(t);
  assert.deepEqual(await transcreverComOrcamento(d4.d, audio, alvo), { ok: false, causa: "FALHA_PROVEDOR" });
  assert.equal([...d4.registro.reservas.values()][0].estado, "LIBERADA");
  assert.equal(d4.registro.usos[0].detalheErro?.codigo, "bad_audio");
  proxima = () => new Response("x", { status: 503 });
  const d5 = deps(t);
  assert.deepEqual(await transcreverComOrcamento(d5.d, audio, alvo), { ok: false, causa: "FALHA_PROVEDOR" });
  assert.equal([...d5.registro.reservas.values()][0].estado, "USO_DESCONHECIDO");
  // Corpo não JSON ⇒ uso desconhecido.
  proxima = () => new Response("<html>", { status: 200 });
  const d6 = deps(t);
  assert.deepEqual(await transcreverComOrcamento(d6.d, audio, alvo), { ok: false, causa: "FALHA_PROVEDOR" });
  assert.equal([...d6.registro.reservas.values()][0].estado, "USO_DESCONHECIDO");
  // Formato fora da lista (AMR, AAC, sem tipo) ou tamanho fora do limite: nenhuma chamada, nenhuma reserva.
  const antes = pedidos.length;
  for (const mime of ["audio/amr", "audio/aac", null]) {
    const dx = deps(t);
    assert.deepEqual(await transcreverComOrcamento(dx.d, { bytes: audio.bytes, mime }, alvo), { ok: false, causa: "FORMATO" });
    assert.equal(dx.registro.reservas.size, 0);
  }
  for (const bytes of [new Uint8Array(0), new Uint8Array(BYTES_MAXIMOS_AUDIO + 1)]) {
    assert.deepEqual(await transcreverComOrcamento(deps(t).d, { bytes, mime: "audio/ogg" }, alvo), { ok: false, causa: "GRANDE_DEMAIS" });
  }
  assert.equal(pedidos.length, antes);
});

test("A1 adaptador: prazo estourado aborta a chamada (TIMEOUT, uso desconhecido)", async () => {
  const buscar: Buscador = (_url, init) => new Promise((_ok, falha) => { init.signal?.addEventListener("abort", () => falha(new Error("abortado"))); });
  const t = criarTranscritorOpenAI({ OPENAI_API_KEY: CHAVE, AI_TRANSCRIPTION_MODEL: "whisper-1" }, buscar);
  const { d, registro } = deps(t, { prazoMs: 20 });
  assert.deepEqual(await transcreverComOrcamento(d, audio, alvo), { ok: false, causa: "FALHA_PROVEDOR" });
  assert.deepEqual([registro.usos[0].erro, registro.usos[0].tokensEntrada, [...registro.reservas.values()][0].estado], ["TIMEOUT", null, "USO_DESCONHECIDO"]);
});

test("A1 auxiliares: extensão pelo tipo da Meta e validação do texto", () => {
  assert.equal(extensaoDoAudio("audio/ogg; codecs=opus"), "ogg");
  assert.equal(extensaoDoAudio("AUDIO/MPEG"), "mp3");
  assert.equal(extensaoDoAudio("audio/amr"), null);
  assert.equal(extensaoDoAudio(null), null);
  assert.equal(extensaoDoAudio("constructor"), null);
  assert.equal(textoTranscritoValido("  oi  "), "oi");
  assert.equal(textoTranscritoValido(""), null);
  assert.equal(textoTranscritoValido("a\u0000b"), null);
  assert.equal(textoTranscritoValido("x".repeat(4000))?.length, 4000);
});

test('A1 fechamento: transcricaoDisponivel (sem rede) exige transcritor disponível, modelo e porMinuto do par', async () => {
  const m = await import('./transcricao.ts');
  const { tabelaDoAmbiente } = await import('./precos.ts');
  const semRede = (async () => { throw new Error('rede proibida'); }) as never;
  const precos = (pares: Record<string, unknown>) => tabelaDoAmbiente({ AI_PRICING_JSON: JSON.stringify({ moeda: 'USD', modelos: pares }) } as never);
  const env = { OPENAI_API_KEY: 'sk-' + 'x'.repeat(30) } as never;
  const t = m.criarTranscritorDoAmbiente(env, semRede);
  assert.ok(t);
  const comMinuto = precos({ 'OPENAI:gpt-transcribe': { porMinuto: 0.0045 } });
  assert.ok(comMinuto, 'tabela válida');
  assert.equal(m.transcricaoDisponivel(t, comMinuto), true);
  for (const variavel of ["AI_TRANSCRIPTION_PROVIDER", "AI_TRANSCRIPTION_MODEL"]) {
    for (const valor of ["", "   "]) {
      assert.equal(m.transcricaoDisponivel(m.criarTranscritorDoAmbiente({ OPENAI_API_KEY: CHAVE, [variavel]: valor }, semRede), comMinuto), false, variavel);
    }
  }
  assert.equal(m.transcricaoDisponivel(t, null), false, 'sem tabela de preços');
  assert.equal(m.transcricaoDisponivel(t, precos({ 'OPENAI:whisper-1': { porMinuto: 0.006 } })), false, 'porMinuto de outro modelo não serve');
  assert.equal(m.transcricaoDisponivel(t, precos({ 'OPENAI:gpt-transcribe': { entrada: 1, saida: 1 } })), false, 'sem porMinuto');
  assert.equal(m.transcricaoDisponivel(null, comMinuto), false, 'sem transcritor (provedor sem adaptador, sem chave, modelo inválido)');
  assert.equal(m.transcricaoDisponivel(m.criarTranscritorDoAmbiente({ ...env as object, AI_TRANSCRIPTION_PROVIDER: 'DEEPSEEK' } as never, semRede), comMinuto), false);
  assert.equal(m.transcricaoDisponivel(m.criarTranscritorOpenAI({} as never, semRede), comMinuto), false, 'transcritor sem chave');
});

test("A1 uso: falha de reconciliação recusa o texto e mantém a reserva sem repetir a chamada", async () => {
  const fake = criarTranscritorFake(() => ({ texto: "quero uma festa", segundos: null, modelo: "transcricao-fake" }));
  const alertas: string[] = [];
  const { d, registro } = deps(fake, { alertar: (a) => alertas.push(a.codigo) });
  let reconciliacoes = 0;
  registro.reconciliar = async () => { reconciliacoes++; throw new Error("falha sintética"); };
  assert.deepEqual(await transcreverComOrcamento(d, audio, alvo), { ok: false, causa: "USO_NAO_REGISTRADO" });
  assert.equal(fake.chamadas.length, 1);
  assert.equal(reconciliacoes, 1);
  assert.deepEqual([...registro.reservas.values()].map((r) => r.estado), ["ABERTA"]);
  assert.deepEqual(registro.usos, []);
  assert.deepEqual(alertas, ["USO_NAO_REGISTRADO"]);
});

test("A1 direito: revogação após a reserva libera o custo e não chama o provedor", async () => {
  const fake = criarTranscritorFake(() => { throw new Error("chamada indevida"); });
  const { d, registro } = deps(fake);
  d.autorizarEnvio = async () => {
    assert.equal(registro.reservas.size, 1);
    return false;
  };
  assert.deepEqual(await transcreverComOrcamento(d, audio, alvo), { ok: false, causa: "SEM_AUTORIZACAO" });
  assert.equal(fake.chamadas.length, 0);
  assert.deepEqual([...registro.reservas.values()].map((r) => r.estado), ["LIBERADA"]);
});
