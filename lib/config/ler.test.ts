import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FLAGS, type LeituraFlag, type NomeFlagLigavel, type NomeFlagModo } from "./flags.ts";
import { flagLigada, modoDaFlag, normalizar } from "./ler.ts";

/**
 * Leitor único (lib/config/ler.ts): tabela por forma de leitura com os valores que a fatia 3b-2 exige — ausente, "",
 * o valor que liga, com espaços antes/depois, outra caixa, "false", "0" e lixo. Cada linha diz o que o código de hoje
 * do dono devolve; o leitor precisa devolver o mesmo.
 */

const ESPERADO = Symbol("ausente");
type Caso = string | typeof ESPERADO;
const CASOS: readonly Caso[] = [ESPERADO, "", "true", " true", "true ", " true ", "TRUE", "True", "false", "0", "1", "on", " on", "ON", "ligado", "lixo", "desligada", "DESLIGADA", " desativada "];
const ambiente = (nome: string, c: Caso) => (c === ESPERADO ? {} : { [nome]: c });
const rotulo = (c: Caso) => (c === ESPERADO ? "ausente" : JSON.stringify(c));

/** Referência escrita à mão: como cada forma de dono lia antes da migração. */
const REFERENCIA: Record<string, (v: string | undefined) => boolean> = {
  "true exato": (v) => v === "true",
  "true com trim": (v) => v?.trim() === "true",
  "true trim minúsculas": (v) => v?.trim().toLowerCase() === "true",
  "on exato": (v) => v === "on",
  "1 exato": (v) => v === "1",
  "invertida false": (v) => v !== "false",
  "invertida desligada trim minúsculas": (v) => v?.trim().toLowerCase() !== "desligada",
  "invertida desativada trim minúsculas": (v) => v?.trim().toLowerCase() !== "desativada",
};
const EXEMPLO: Record<string, NomeFlagLigavel> = {
  "true exato": "INTELIGENCIA_ENABLED",
  "true com trim": "CREDITOS_COMPRA_ATIVA",
  "true trim minúsculas": "CADASTRO_PUBLICO_ATIVO",
  "on exato": "IMPORTACAO_RETENCAO_EMBUTIDA",
  "1 exato": "CONVITE_LOGO_AUTO",
  "invertida false": "ENDERECOS_CONTAGEM",
  "invertida desligada trim minúsculas": "CONSULTA_CEP_EXTERNA",
  "invertida desativada trim minúsculas": "USUARIOS_CRIACAO_DIRETA",
};

for (const [forma, nome] of Object.entries(EXEMPLO)) {
  test(`flagLigada: ${forma} (${nome}) devolve o mesmo que a leitura antiga em todos os valores`, () => {
    for (const c of CASOS) {
      const env = ambiente(nome, c);
      assert.equal(flagLigada(nome, env), REFERENCIA[forma](env[nome]), `${nome}=${rotulo(c)}`);
    }
  });
}

test("flagLigada: tabela explícita do \"true\" exato (sem trim, diferencia maiúsculas)", () => {
  const n = "MCP_ENABLED";
  const linhas: [Caso, boolean][] = [[ESPERADO, false], ["", false], ["true", true], [" true", false], ["true ", false], ["TRUE", false], ["True", false], ["false", false], ["0", false], ["lixo", false]];
  for (const [c, ligada] of linhas) assert.equal(flagLigada(n, ambiente(n, c)), ligada, rotulo(c));
});

test("flagLigada: tabela explícita do \"true\" com trim", () => {
  const n = "FINANCEIRO_ABERTURA_ATIVA";
  const linhas: [Caso, boolean][] = [[ESPERADO, false], ["", false], ["true", true], [" true", true], ["true ", true], ["TRUE", false], ["false", false], ["0", false], ["lixo", false]];
  for (const [c, ligada] of linhas) assert.equal(flagLigada(n, ambiente(n, c)), ligada, rotulo(c));
});

test("flagLigada: tabela explícita do \"on\" exato e da invertida", () => {
  const on = "META_CAPI_EMBUTIDO";
  const linhasOn: [Caso, boolean][] = [[ESPERADO, false], ["", false], ["on", true], [" on", false], ["on ", false], ["ON", false], ["true", false], ["false", false], ["0", false], ["lixo", false]];
  for (const [c, ligada] of linhasOn) assert.equal(flagLigada(on, ambiente(on, c)), ligada, rotulo(c));
  const inv = "DATABASE_SSL_REJECT_UNAUTHORIZED";
  const linhasInv: [Caso, boolean][] = [[ESPERADO, true], ["", true], ["false", false], [" false", true], ["false ", true], ["FALSE", true], ["true", true], ["0", true], ["lixo", true]];
  for (const [c, ligada] of linhasInv) assert.equal(flagLigada(inv, ambiente(inv, c)), ligada, rotulo(c));
});

test("modoDaFlag: modo com padrão (META_CAPI_ENVIO, WALLE_ENTENDIMENTO) devolve valor ou padrão, sem trim", () => {
  const meta: NomeFlagModo = "META_CAPI_ENVIO";
  const linhas: [Caso, string][] = [[ESPERADO, "simulado"], ["", "simulado"], ["real", "real"], [" real", "simulado"], ["real ", "simulado"], ["REAL", "simulado"], ["false", "simulado"], ["0", "simulado"], ["lixo", "simulado"]];
  for (const [c, modo] of linhas) assert.equal(modoDaFlag(meta, ambiente(meta, c)), modo, rotulo(c));
  const walle: NomeFlagModo = "WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO";
  assert.equal(modoDaFlag(walle, {}), "regras");
  assert.equal(modoDaFlag(walle, { [walle]: "modelo" }), "modelo");
  assert.equal(modoDaFlag(walle, { [walle]: "Modelo" }), "regras");
});

test("sem cache: cada chamada lê o ambiente de novo; padrão é process.env", () => {
  const env: Record<string, string | undefined> = {};
  assert.equal(flagLigada("MCP_ENABLED", env), false);
  env.MCP_ENABLED = "true";
  assert.equal(flagLigada("MCP_ENABLED", env), true);
  delete env.MCP_ENABLED;
  assert.equal(flagLigada("MCP_ENABLED", env), false);
  assert.equal(flagLigada("MCP_ENABLED"), process.env.MCP_ENABLED === "true");
});

test("normalizar: trim e caixa só quando a leitura pede; ausente continua ausente", () => {
  assert.equal(normalizar(undefined, true, "minusculas"), undefined);
  assert.equal(normalizar(" A ", false, "exata"), " A ");
  assert.equal(normalizar(" A ", true, "minusculas"), "a");
  assert.equal(normalizar(" a ", true, "maiusculas"), "A");
});

test("tipos: nome fora do registro, de modo em flagLigada ou propria não compilam", () => {
  // @ts-expect-error nome que não existe no registro
  assert.throws(() => flagLigada("NAO_EXISTE_ENABLED", {}), /sem ficha/);
  // @ts-expect-error flag de modo não é liga/desliga
  assert.throws(() => flagLigada("META_CAPI_ENVIO", {}), /não é flag liga\/desliga/);
  // @ts-expect-error flag propria não passa pelo leitor único
  assert.throws(() => flagLigada("IMPORTACAO_COTA_DISPENSADA", {}), /não é flag liga\/desliga/);
  // @ts-expect-error liga com outro valor = erro continua no dono
  assert.throws(() => flagLigada("GUPSHUP_OTP_ENABLED", {}), /não é flag liga\/desliga/);
  // @ts-expect-error flag liga não é modo
  assert.throws(() => modoDaFlag("MCP_ENABLED", {}), /não é flag de modo/);
});

test("registro: leitura coerente (liga/invertida com valor, modo com valores e padrão reconhecido)", () => {
  const formas = new Map<string, number>();
  for (const f of FLAGS) {
    const l: LeituraFlag = f.leitura;
    formas.set(l.forma, (formas.get(l.forma) ?? 0) + 1);
    // Sem grafia de desligado só a comparação com texto fixo (convenção "exato"): ausente ou outro valor não liga.
    if (l.forma === "liga") assert.ok(l.valor && l.valor !== l.desligado && (l.desligado || f.convencao.includes("exato")), f.nome);
    if (l.forma === "invertida") assert.ok(l.desliga && l.ligado && l.desliga !== l.ligado, f.nome);
    if (l.forma === "modo") assert.ok(l.valores.length > 0, f.nome);
    if (l.forma === "propria") assert.ok(l.motivo.trim(), f.nome);
  }
  assert.equal([...formas.values()].reduce((a, b) => a + b, 0), FLAGS.length);
});

test("lib/config não importa nenhum outro módulo de lib/ (só arquivos da própria pasta)", () => {
  const pasta = import.meta.dirname;
  for (const arquivo of readdirSync(pasta).filter((a) => /\.ts$/.test(a) && !a.includes(".test."))) {
    const caminho = `lib/config/${arquivo}`;
    const codigo = readFileSync(join(pasta, arquivo), "utf8");
    const especificadores = [...codigo.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
    for (const espec of especificadores) assert.match(espec, /^\.\/[^/]+$/, `${caminho} importa ${espec}: lib/config só importa da própria pasta`);
  }
});
