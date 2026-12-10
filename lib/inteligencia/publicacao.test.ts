import assert from "node:assert/strict";
import test from "node:test";
import { estadoImportacaoParaPublicacao, estadoTranscricaoParaPublicacao, estadoWhatsappIaParaPublicacao, ORIGEM_OFICIAL_OPENAI } from "./publicacao.ts";
import { criarTranscritorDoAmbiente, criarTranscritorOpenAI } from "./modelos/transcricao.ts";

const ORCAMENTO = JSON.stringify({ moeda: "USD", porEmpresa: { custoMensal: 30 }, porCapacidade: { whatsapp_atendimento: { tokensDiario: 200000, tokensMensal: 4000000 } } });
const BOM = { AI_PROVIDER_PRIMARY: "OPENAI", AI_BUDGET_JSON: ORCAMENTO };

test("D-OF-1: OpenAI como único provedor do atendimento e os dois tetos configurados", () => {
  assert.deepEqual(estadoWhatsappIaParaPublicacao(BOM), { provedorOpenAi: true, tetoEmpresa: true, tetoCapacidade: true });
  assert.equal(estadoWhatsappIaParaPublicacao({ ...BOM, AI_PROVIDER_ECONOMY: "OPENAI" }).provedorOpenAi, true);
});

test("D-OF-1: outro provedor possível no atendimento reprova o provedor", () => {
  assert.equal(estadoWhatsappIaParaPublicacao({ ...BOM, AI_PROVIDER_PRIMARY: undefined }).provedorOpenAi, false, "sem provedor");
  assert.equal(estadoWhatsappIaParaPublicacao({ ...BOM, AI_PROVIDER_ECONOMY: "DEEPSEEK" }).provedorOpenAi, false, "econômico DeepSeek (Wall-e e FAQ são ECONOMY)");
  assert.equal(estadoWhatsappIaParaPublicacao({ ...BOM, AI_FALLBACK_ENABLED: "true" }).provedorOpenAi, false, "fallback inclui o DeepSeek");
  assert.equal(estadoWhatsappIaParaPublicacao({ ...BOM, AI_PROVIDER_ECONOMY: "OPENAI", AI_PROVIDER_PRIMARY: "DEEPSEEK", AI_WORKLOAD_TIERS: JSON.stringify({ FAQ: "STANDARD" }) }).provedorOpenAi, false, "FAQ fora do ECONOMY vai ao primário");
});

test("D-OF-1: orçamento ausente, inválido ou sem algum dos tetos reprova o teto correspondente", () => {
  assert.deepEqual(estadoWhatsappIaParaPublicacao({ ...BOM, AI_BUDGET_JSON: undefined }), { provedorOpenAi: true, tetoEmpresa: false, tetoCapacidade: false });
  assert.deepEqual(estadoWhatsappIaParaPublicacao({ ...BOM, AI_BUDGET_JSON: "{" }), { provedorOpenAi: true, tetoEmpresa: false, tetoCapacidade: false });
  const semCapacidade = JSON.stringify({ porEmpresa: { tokensMensal: 1000 }, porCapacidade: { extrair_documento: { tokensDiario: 10 } } });
  assert.deepEqual(estadoWhatsappIaParaPublicacao({ ...BOM, AI_BUDGET_JSON: semCapacidade }), { provedorOpenAi: true, tetoEmpresa: true, tetoCapacidade: false });
  const semEmpresa = JSON.stringify({ porEmpresa: {}, porCapacidade: { whatsapp_atendimento: { custoMensal: 10 } } });
  assert.deepEqual(estadoWhatsappIaParaPublicacao({ ...BOM, AI_BUDGET_JSON: semEmpresa }), { provedorOpenAi: true, tetoEmpresa: false, tetoCapacidade: true });
  // Astra r3 (P2-3): os Termos prometem teto MENSAL; limite só diário (ou mensal zero) não conta, em nenhum dos dois escopos.
  const soDiario = JSON.stringify({ porEmpresa: { custoDiario: 1, tokensDiario: 1000 }, porCapacidade: { whatsapp_atendimento: { custoDiario: 5, tokensDiario: 200000 } } });
  assert.deepEqual(estadoWhatsappIaParaPublicacao({ ...BOM, AI_BUDGET_JSON: soDiario }), { provedorOpenAi: true, tetoEmpresa: false, tetoCapacidade: false });
  const mensalZero = JSON.stringify({ porEmpresa: { custoDiario: 1, custoMensal: 0 }, porCapacidade: { whatsapp_atendimento: { tokensDiario: 10, tokensMensal: 0 } } });
  assert.deepEqual(estadoWhatsappIaParaPublicacao({ ...BOM, AI_BUDGET_JSON: mensalZero }), { provedorOpenAi: true, tetoEmpresa: false, tetoCapacidade: false });
  const mensalSoEmpresa = JSON.stringify({ porEmpresa: { tokensMensal: 1000 }, porCapacidade: { whatsapp_atendimento: { custoDiario: 5 } } });
  assert.deepEqual(estadoWhatsappIaParaPublicacao({ ...BOM, AI_BUDGET_JSON: mensalSoEmpresa }), { provedorOpenAi: true, tetoEmpresa: true, tetoCapacidade: false });
});

test("D-OF-2: o AI_BUDGET_JSON aprovado por Felipe em 15/11 passa nos dois tetos", () => {
  const D_OF_2 = JSON.stringify({ moeda: "USD", porEmpresa: { tokensDiario: 2000000, tokensMensal: 30000000, custoDiario: 0.6, custoMensal: 6 }, porCapacidade: { whatsapp_atendimento: { custoDiario: 5, custoMensal: 60 } } });
  assert.deepEqual(estadoWhatsappIaParaPublicacao({ AI_PROVIDER_PRIMARY: "OPENAI", AI_BUDGET_JSON: D_OF_2 }), { provedorOpenAi: true, tetoEmpresa: true, tetoCapacidade: true });
});

test("textos 2026-12-02: transcrição pela OpenAI (padrão sem a variável) passa; outro provedor reprova", () => {
  for (const v of [undefined, "OPENAI", "openai", " OpenAI "])
    assert.equal(estadoTranscricaoParaPublicacao({ AI_TRANSCRIPTION_PROVIDER: v }).provedorOpenAi, true, JSON.stringify(v));
  for (const v of ["FAKE", "DEEPSEEK", "GEMINI", "", "  ", "OPENAI2"])
    assert.equal(estadoTranscricaoParaPublicacao({ AI_TRANSCRIPTION_PROVIDER: v }).provedorOpenAi, false, JSON.stringify(v));
});

test("textos 2026-12-02: a conferência usa o mesmo nome de provedor que o transcritor do runtime", () => {
  const usados: string[] = [];
  const adaptadores = { OPENAI: () => { usados.push("OPENAI"); return null; }, OUTRO: () => { usados.push("OUTRO"); return null; } } as unknown as Parameters<typeof criarTranscritorDoAmbiente>[2];
  for (const v of [undefined, " openai ", "outro", "Outro", ""]) {
    usados.length = 0;
    criarTranscritorDoAmbiente({ AI_TRANSCRIPTION_PROVIDER: v }, (() => { throw new Error("sem rede"); }) as never, adaptadores);
    assert.equal(usados[0] === "OPENAI", estadoTranscricaoParaPublicacao({ AI_TRANSCRIPTION_PROVIDER: v }).provedorOpenAi, JSON.stringify(v));
  }
});

// r2 (Astra r1, P1): o adaptador OPENAI envia o áudio para a base de AI_OPENAI_BASE_URL (qualquer origem HTTPS no runtime).
const ORIGENS_APROVADAS = [undefined, "", "   ", "https://api.openai.com/v1", "https://api.openai.com/v1/", " https://api.openai.com/v1 ", "https://API.OpenAI.com/v1", "https://api.openai.com:443/v1"];
const ORIGENS_REPROVADAS = ["https://proxy.exemplo.test/v1", "https://api.openai.com.exemplo.test/v1", "https://exemplo.test/https://api.openai.com/v1",
  "https://api.openai.com:8443/v1", "https://api.openai.com./v1", "https://usuario:senha@api.openai.com/v1", "https://api.openai.com@exemplo.test/v1",
  "http://api.openai.com/v1", "nao-e-url", "https://[::1]/v1"];

test("textos 2026-12-02 r2: a transcrição só aprova a origem oficial da API da OpenAI", () => {
  assert.equal(ORIGEM_OFICIAL_OPENAI, "https://api.openai.com");
  for (const b of ORIGENS_APROVADAS)
    assert.deepEqual(estadoTranscricaoParaPublicacao({ AI_OPENAI_BASE_URL: b }), { provedorOpenAi: true, origemOficial: true }, JSON.stringify(b));
  for (const b of ORIGENS_REPROVADAS)
    assert.deepEqual(estadoTranscricaoParaPublicacao({ AI_OPENAI_BASE_URL: b }), { provedorOpenAi: true, origemOficial: false }, JSON.stringify(b));
  // As duas condições são independentes: outro provedor na origem oficial continua reprovando pelo provedor.
  assert.deepEqual(estadoTranscricaoParaPublicacao({ AI_TRANSCRIPTION_PROVIDER: "DEEPSEEK" }), { provedorOpenAi: false, origemOficial: true });
});

test("textos 2026-12-02 r2: a origem conferida é a mesma para onde o transcritor do runtime envia o áudio", async () => {
  const OGG = new Uint8Array([1, 2, 3]);
  for (const b of [...ORIGENS_APROVADAS, ...ORIGENS_REPROVADAS]) {
    const destinos: string[] = [];
    const buscar = (async (url: string) => { destinos.push(String(url)); return new Response(JSON.stringify({ text: "oi" }), { status: 200 }); }) as never;
    const t = criarTranscritorOpenAI({ OPENAI_API_KEY: "chave-falsa-de-teste-0123456789", AI_OPENAI_BASE_URL: b }, buscar);
    const conferida = estadoTranscricaoParaPublicacao({ AI_OPENAI_BASE_URL: b }).origemOficial;
    if (!t.disponivel()) { assert.equal(conferida, false, `sem base válida o runtime não envia e a conferência não aprova: ${JSON.stringify(b)}`); continue; }
    await t.transcrever({ bytes: OGG, mime: "audio/ogg" }, "gpt-4o-mini-transcribe", new AbortController().signal);
    assert.equal(destinos.length, 1);
    const u = new URL(destinos[0]);
    assert.equal(u.origin === ORIGEM_OFICIAL_OPENAI && !u.username && !u.password, conferida, JSON.stringify(b));
  }
});

test("textos 2026-12-10 (A3): estado da importação de contratos para a conferência", () => {
  const LIGADA = { INTELIGENCIA_ENABLED: "true", AI_CONTRACT_IMPORT_ENABLED: "true", AI_DOCUMENT_EXTERNAL_PROVIDER_ALLOWED: "true", AI_PROVIDER_PRIMARY: "OPENAI" };
  assert.deepEqual(estadoImportacaoParaPublicacao(LIGADA), { ligada: true, envioExterno: true, provedorOpenAi: true, origemOficial: true });
  assert.equal(estadoImportacaoParaPublicacao({ ...LIGADA, INTELIGENCIA_ENABLED: undefined }).ligada, false, "sem a chave-mestra");
  assert.equal(estadoImportacaoParaPublicacao({ ...LIGADA, AI_CONTRACT_IMPORT_ENABLED: "1" }).ligada, false, "só liga com true");
  assert.equal(estadoImportacaoParaPublicacao({ ...LIGADA, AI_DOCUMENT_EXTERNAL_PROVIDER_ALLOWED: undefined }).envioExterno, false);
  assert.equal(estadoImportacaoParaPublicacao({ ...LIGADA, AI_PROVIDER_PRIMARY: "DEEPSEEK" }).provedorOpenAi, false, "outro provedor");
  assert.equal(estadoImportacaoParaPublicacao({ ...LIGADA, AI_PROVIDER_PRIMARY: undefined }).provedorOpenAi, false, "sem provedor");
  assert.equal(estadoImportacaoParaPublicacao({ ...LIGADA, AI_PROVIDER_ECONOMY: "DEEPSEEK", AI_WORKLOAD_TIERS: JSON.stringify({ EXTRACAO_CONTRATO: "ECONOMY" }) }).provedorOpenAi, false, "workload movido para o econômico DeepSeek");
  assert.equal(estadoImportacaoParaPublicacao({ ...LIGADA, AI_FALLBACK_ENABLED: "true" }).provedorOpenAi, true, "a leitura de contrato nunca troca de provedor");
  assert.equal(estadoImportacaoParaPublicacao({ ...LIGADA, AI_OPENAI_BASE_URL: "https://proxy.exemplo.com/v1" }).origemOficial, false, "outra origem");
  assert.equal(estadoImportacaoParaPublicacao({ ...LIGADA, AI_OPENAI_BASE_URL: `${ORIGEM_OFICIAL_OPENAI}/v1` }).origemOficial, true);
});
