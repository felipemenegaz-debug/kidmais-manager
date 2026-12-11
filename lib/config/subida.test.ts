import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FLAGS } from "./flags.ts";
import { flagLigada } from "./ler.ts";
import { conferirFlagsNaSubida, linhasDaConferencia } from "./subida.ts";

/** Conferência das flags na subida: função pura e linhas de log (nome e motivo, nunca o valor). */

const nomesFora = (env: Record<string, string>) => conferirFlagsNaSubida(env).foraDaConvencao.map((f) => f.nome);

test("ambiente vazio: nada conferido, uma linha dizendo isso", () => {
  const c = conferirFlagsNaSubida({});
  assert.deepEqual(c, { conferidas: 0, foraDaConvencao: [] });
  assert.deepEqual(linhasDaConferencia(c), ["[flags] nenhuma flag definida para conferir"]);
});

test("valores da convenção passam (liga, desligado, invertida, modo, padrão, trim e caixa do dono)", () => {
  const env = {
    MCP_ENABLED: "true", CONVITES_ENABLED: "false", META_CAPI_EMBUTIDO: "off", CONVITE_LOGO_AUTO: "0",
    FINANCEIRO_ABERTURA_ATIVA: " true ", CADASTRO_PUBLICO_ATIVO: " TRUE ", ENDERECOS_CONTAGEM: "false",
    CONSULTA_CEP_EXTERNA: "Desligada", META_CAPI_ENVIO: "simulado", ENDERECOS_MODO: " ATIVA", EMAIL_PROVIDER: "Resend",
    IDENTIDADE_OTP_EMAIL_RESERVA: "", AREA_FAMILIA_ENABLED: "",
  };
  const c = conferirFlagsNaSubida(env);
  assert.deepEqual(c.foraDaConvencao, []);
  assert.equal(c.conferidas, Object.keys(env).length);
  assert.deepEqual(linhasDaConferencia(c), [`[flags] ${Object.keys(env).length} flag(s) definida(s) conferida(s); todas na convenção`]);
});

test("fora da convenção: caixa, espaços sem trim, lixo, vazio que o dono trata como inválido", () => {
  assert.deepEqual(nomesFora({ MCP_ENABLED: "True" }), ["MCP_ENABLED"]);
  assert.deepEqual(nomesFora({ MCP_ENABLED: " true" }), ["MCP_ENABLED"]);
  assert.deepEqual(nomesFora({ META_CAPI_EMBUTIDO: "true" }), ["META_CAPI_EMBUTIDO"]);
  assert.deepEqual(nomesFora({ ENDERECOS_MODO: "ativa" }), ["ENDERECOS_MODO"]);
  assert.deepEqual(nomesFora({ WHATSAPP_ATENDIMENTO_CANAL_ENVIO: "" }), ["WHATSAPP_ATENDIMENTO_CANAL_ENVIO"]);
  assert.deepEqual(nomesFora({ MARKETING_TRANSPORTE: " " }), ["MARKETING_TRANSPORTE"]);
  assert.deepEqual(nomesFora({ ENDERECOS_CONTAGEM: "desligada" }), ["ENDERECOS_CONTAGEM"]);
});

test("\"True\" numa flag de \"true\" exato: a conferência avisa e flagLigada continua desligada, como o código antigo", () => {
  const env = { INTELIGENCIA_ENABLED: "True" };
  const c = conferirFlagsNaSubida(env);
  assert.deepEqual(c.foraDaConvencao.map((f) => f.nome), ["INTELIGENCIA_ENABLED"]);
  assert.match(c.foraDaConvencao[0].motivo, /aceita "true", "false", sem trim, diferenciando maiúsculas\); fica DESLIGADA/);
  assert.equal(flagLigada("INTELIGENCIA_ENABLED", env), env.INTELIGENCIA_ENABLED === "true");
  assert.equal(flagLigada("INTELIGENCIA_ENABLED", env), false);
});

test("flags propria ficam fora; variável que não é flag também", () => {
  const c = conferirFlagsNaSubida({ IMPORTACAO_COTA_DISPENSADA: "qualquer", WHATSAPP_ATENDIMENTO_RECEPTOR: "x", DATABASE_URL: "postgres://x" });
  assert.deepEqual(c, { conferidas: 0, foraDaConvencao: [] });
  // Só fica propria a que compara com outra variável ou com uma expressão (texto fixo é liga).
  const proprias = FLAGS.filter((f) => f.leitura.forma === "propria").map((f) => f.nome);
  assert.deepEqual(proprias, ["IMPORTACAO_COTA_DISPENSADA", "WHATSAPP_ATENDIMENTO_RECEPTOR", "WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO"]);
});

test("texto fixo do dono: grafia errada de KIDMAIS_STAGING_OTP_DISABLED e ORIGEM_CLIENTE_BORDA é acusada, sem o valor", () => {
  const certas = conferirFlagsNaSubida({ KIDMAIS_STAGING_OTP_DISABLED: "SIM", ORIGEM_CLIENTE_BORDA: "render-cloudflare-sobrescreve" });
  assert.deepEqual(certas, { conferidas: 2, foraDaConvencao: [] });
  const erradas = conferirFlagsNaSubida({ KIDMAIS_STAGING_OTP_DISABLED: "Sim", ORIGEM_CLIENTE_BORDA: " render-cloudflare-sobrescreve" });
  assert.deepEqual(erradas.foraDaConvencao.map((f) => f.nome), ["KIDMAIS_STAGING_OTP_DISABLED", "ORIGEM_CLIENTE_BORDA"]);
  const linhas = linhasDaConferencia(erradas).join("\n");
  assert.match(linhas, /KIDMAIS_STAGING_OTP_DISABLED: valor fora da convenção \(aceita "SIM", sem trim, diferenciando maiúsculas\)/);
  assert.match(linhas, /ORIGEM_CLIENTE_BORDA: valor fora da convenção \(aceita "render-cloudflare-sobrescreve", sem trim/);
  assert.ok(!linhas.includes("Sim\"") && !linhas.includes(" render-cloudflare-sobrescreve\""), "o valor digitado não aparece");
  // Outras grafias do mesmo erro: espaço no fim, minúsculas.
  assert.equal(conferirFlagsNaSubida({ KIDMAIS_STAGING_OTP_DISABLED: "SIM " }).foraDaConvencao.length, 1);
  assert.equal(conferirFlagsNaSubida({ ORIGEM_CLIENTE_BORDA: "Render-Cloudflare-Sobrescreve" }).foraDaConvencao.length, 1);
});

test("IDENTIDADE_OTP_PROVIDER vazio ou só espaços é acusado (o dono lança erro); ausente fica fora", () => {
  for (const vazio of ["", "   "]) {
    const c = conferirFlagsNaSubida({ IDENTIDADE_OTP_PROVIDER: vazio });
    assert.deepEqual(c.foraDaConvencao, [{ nome: "IDENTIDADE_OTP_PROVIDER", motivo: "valor vazio, que o dono trata como inválido (não como ausente)" }]);
  }
  assert.deepEqual(conferirFlagsNaSubida({}), { conferidas: 0, foraDaConvencao: [] });
  assert.deepEqual(conferirFlagsNaSubida({ IDENTIDADE_OTP_PROVIDER: " WhatsApp_Cloud " }).foraDaConvencao, []);
  // EMAIL_PROVIDER vazio dá "desativado", como ausente: não é acusado.
  assert.deepEqual(conferirFlagsNaSubida({ EMAIL_PROVIDER: "" }).foraDaConvencao, []);
});

test("a linha de log traz nome e motivo, nunca o valor", () => {
  const segredo = "sk-proj-SEGREDO-123";
  const env: Record<string, string> = {};
  for (const f of FLAGS) env[f.nome] = segredo;
  const c = conferirFlagsNaSubida(env);
  const linhas = linhasDaConferencia(c);
  assert.equal(linhas.length, FLAGS.filter((f) => f.leitura.forma !== "propria").length);
  for (const linha of linhas) {
    assert.ok(!linha.includes(segredo) && !linha.includes("SEGREDO"), linha);
    assert.match(linha, /^\[flags\] [A-Z][A-Z0-9_]*: valor fora da convenção \(aceita /);
  }
});

test("instrumentation.ts chama a conferência protegida por try/catch e só com console.warn/info", () => {
  const codigo = readFileSync(join(import.meta.dirname, "..", "..", "instrumentation.ts"), "utf8");
  const trecho = codigo.slice(codigo.indexOf("try {"), codigo.indexOf("} catch {") + 200);
  assert.match(trecho, /import\('\.\/lib\/config\/subida'\)/);
  assert.match(trecho, /conferirFlagsNaSubida\(process\.env\)/);
  assert.match(trecho, /\} catch \{\n\s+console\.warn\('\[flags\] conferência das flags na subida falhou; a subida continua\.'\);/);
  assert.doesNotMatch(trecho, /throw|process\.exit/);
});
