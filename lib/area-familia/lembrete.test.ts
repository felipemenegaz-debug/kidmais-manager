import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { corpoAcaoFamilia, MENSAGENS_ACAO } from "./acoes-http.ts";

// Fidelidade 3b (160): partes sem banco do lembrete de aniversário. As regras com banco estão em lembrete.postgres.test.ts.

const UUID = "7b0f7d3e-3c55-4f6e-9d5e-2a9f1b8c4d21";
const aceita = (x: unknown) => corpoAcaoFamilia.safeParse(x).success;

test("3b: corpo das duas ações — estrito, ids uuid e versão do Aviso no formato do manifesto", () => {
  assert.ok(aceita({ acao: "AUTORIZAR_LEMBRETE", festa: UUID, aniversariante: UUID, avisoVersao: "2026-12-13-privacidade" }));
  assert.ok(!aceita({ acao: "AUTORIZAR_LEMBRETE", festa: UUID, aniversariante: UUID }), "sem a versão do Aviso");
  assert.ok(!aceita({ acao: "AUTORIZAR_LEMBRETE", festa: UUID, aniversariante: "1", avisoVersao: "2026-12-13-privacidade" }), "criança sem uuid");
  for (const versao of ["2026-12-13", "13-12-2026-privacidade", "2026-12-13-Privacidade", "2026-12-13-" + "a".repeat(31), "2026-12-13-privacidade "]) {
    assert.ok(!aceita({ acao: "AUTORIZAR_LEMBRETE", festa: UUID, aniversariante: UUID, avisoVersao: versao }), versao);
  }
  assert.ok(!aceita({ acao: "AUTORIZAR_LEMBRETE", festa: UUID, aniversariante: UUID, avisoVersao: "2026-12-13-privacidade", cliente: UUID }), "campo a mais (cliente e empresa vêm da sessão)");
  assert.ok(!aceita({ acao: "AUTORIZAR_LEMBRETE", festa: UUID, aniversariante: UUID, avisoVersao: "2026-12-13-privacidade", autorizadaEm: "2026-12-13" }), "a hora vem do banco");
  assert.ok(aceita({ acao: "DESLIGAR_LEMBRETE", festa: UUID, autorizacao: UUID }));
  assert.ok(!aceita({ acao: "DESLIGAR_LEMBRETE", festa: UUID }), "sem a autorização");
  assert.ok(!aceita({ acao: "DESLIGAR_LEMBRETE", festa: UUID, autorizacao: UUID, motivo: "EQUIPE_A_PEDIDO" }), "a família não escolhe o motivo");
  assert.ok(!aceita({ acao: "DESLIGAR_LEMBRETE", autorizacao: UUID }), "sem a festa exibida");
});

test("3b: mensagens das recusas do lembrete — 409, texto para a família, sem prometer envio", () => {
  for (const motivo of ["SEM_DATA_NASCIMENTO", "LEMBRETE_JA_AUTORIZADO", "LEMBRETE_AUSENTE", "CRIANCA_DIFERENTE", "NAO_DISPONIVEL_PJ", "AVISO_ATUALIZADO"] as const) {
    const [msg, status] = MENSAGENS_ACAO[motivo];
    assert.equal(status, 409, motivo);
    assert.doesNotMatch(msg, /enviar(emos)?|mandar(emos)?|garant/i, motivo);
  }
  assert.match(MENSAGENS_ACAO.AVISO_ATUALIZADO[0], /versão nova/);
});

test("3b: só a área da família, a ficha do cliente, a guarda e o inventário citam a tabela das autorizações", () => {
  const arquivos = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n").filter((f) => /\.(ts|tsx|cjs|mjs|js|sql|json)$/.test(f));
  const citam = arquivos.filter((f) => { try { return readFileSync(f, "utf8").includes("aniversario_lembrete_autorizacoes"); } catch { return false; } });
  const permitido = (f: string) =>
    f.startsWith("lib/area-familia/lembrete") || f === "lib/area-familia/migration-160.postgres.test.ts"
    || /^database\/(migrations|rollback|checks)\/20261213_160_/.test(f)
    // A 161 só confere que a 160 está aplicada (to_regclass); não lê a tabela.
    || /^database\/(migrations|checks)\/20261214_161_/.test(f) || f === "lib/area-familia/migration-161.postgres.test.ts"
    || ["lib/guarda/mapa-dados.ts", "lib/exportacao/entidades.ts", "scripts/migration-generico-production.cjs",
      "scripts/migration-generico-production.test.cjs", "scripts/promocao-production-ordem.cjs"].includes(f);
  assert.deepEqual(citam.filter((f) => !permitido(f)), [], "leitura da tabela fora dos lugares do plano");
  assert.ok(citam.includes("lib/area-familia/lembrete.ts") && citam.includes("lib/area-familia/lembrete-painel.ts"));
  // A ficha lê só pela rota do painel, que usa lembrete-painel.ts.
  assert.doesNotMatch(readFileSync("components/clientes/LembretesDoCliente.tsx", "utf8"), /aniversario_lembrete/);
});

test("3b: rota do painel — G-4 antes de tudo, tenant comprovado, corpo estrito e respostas fixas", () => {
  const src = readFileSync("app/api/admin/clientes/[id]/lembretes/route.ts", "utf8");
  const post = src.slice(src.indexOf("export const POST"));
  let ultimo = -1;
  for (const marca of ["exigirApiAdminCrmDisponivel(request)", "corpo.safeParse", "withTenantTransaction(sessao,", "registrarPedidoParar(tx, tenant.empresaComprovada, id.data, pedido.data.autorizacao, contextoCrmDaRequest(request))"]) {
    const i = post.indexOf(marca);
    assert.ok(i > ultimo, `POST: ${marca} fora de ordem`);
    ultimo = i;
  }
  assert.match(src, /z\.object\(\{ autorizacao: z\.string\(\)\.uuid\(\) \}\)\.strict\(\)/);
  // Astra r3: o GET é leitura sem travas (G-4, sessão conferida no instantâneo da transação de leitura, tenant sem FOR UPDATE).
  const get = src.slice(src.indexOf("export const GET"), src.indexOf("export const POST"));
  const guarda = get.indexOf("exigirApiAdminCrmDisponivel(request)");
  assert.ok(guarda >= 0 && guarda < get.indexOf("lerLembretesDaFicha(tokenAdmin(request),"), "GET: G-4 presente e antes da leitura");
  assert.doesNotMatch(get, /withTenantTransaction/);
  const painelSrc = readFileSync("lib/area-familia/lembrete-painel.ts", "utf8");
  const ficha = painelSrc.slice(painelSrc.indexOf("export async function lerLembretesDaFicha("), painelSrc.indexOf("export async function lerLembretesDoCliente("));
  ultimo = -1;
  for (const marca of ["withTransacaoLeitura(", "consultarSessao(token, tx)", "executarNoTenantLeitura(tx, sessao, empresaSolicitada,", "anotarEmpresa(tenant.empresaComprovada)", "lerLembretesDoCliente(t, tenant.empresaComprovada, clienteId)"]) {
    const i = ficha.indexOf(marca);
    assert.ok(i >= 0 && i > ultimo, `ficha: ${marca} fora de ordem`);
    ultimo = i;
  }
  assert.doesNotMatch(painelSrc, /n < 64/, "ficha sem teto de vínculos");
  assert.doesNotMatch(src, /console\./);
  // O pedido e a auditoria ficam na mesma transação (falha da auditoria desfaz o encerramento).
  const painel = readFileSync("lib/area-familia/lembrete-painel.ts", "utf8");
  const corpo = painel.slice(painel.indexOf("export async function registrarPedidoParar("));
  assert.ok(corpo.indexOf("FOR UPDATE OF l") < corpo.indexOf("motivo_encerramento = 'EQUIPE_A_PEDIDO'"));
  assert.match(corpo, /\}, tx\);\s*return "OK";/);
});

test("3b: tela da família — caixa nunca marcada por padrão, texto sem promessa e link do Aviso vigente", () => {
  const src = readFileSync("components/area-familia/AreaFamilia.tsx", "utf8");
  const bloco = src.slice(src.indexOf("function Lembrete("), src.indexOf("function Festa("));
  assert.match(bloco, /<input type="checkbox" checked=\{autorizado\}/, "marcada só com autorização aberta vinda do servidor");
  assert.doesNotMatch(bloco, /defaultChecked|checked=\{true\}/);
  assert.match(bloco, /role="alert"/);
  assert.match(bloco, /role="status" aria-live="polite"/);
  assert.match(bloco, /dialogo\.confirmar\("Desligar lembrete"/, "desligar pede confirmação");
  assert.match(bloco, /avisoVersao: lembrete\.avisoVersao/, "a versão mostrada vai no pedido");
  assert.match(bloco, /if \(!r\.ok\) \{ setErro\(r\.erro\); aoMudar\(\); return; \}/, "recusa mostra o texto e relê (AVISO_ATUALIZADO traz o link novo)");
  assert.match(bloco, /href="\/privacidade#guarda-clientes"[^>]*>Aviso de privacidade \(versão de [^<]*<span className=\{styles\.srOnly\}> \(abre em nova aba\)<\/span><\/a>/, "âncora da seção do lembrete e aviso de nova aba (Fable r1)");
  assert.match(bloco, /disabled=\{ocupado \|\| esperando === autorizado\}/, "sem segundo toque com o estado velho até a página trazer o novo (Fable r1)");
  assert.doesNotMatch(bloco, /vamos enviar|enviaremos|garant|desconto|brinde/i, "sem promessa");
  // O bloco só aparece quando o servidor manda (null para o segundo responsável, sem data, criança diferente, PJ ou sem a 160).
  assert.match(src, /\{acoes\.lembrete \? <Lembrete /);
});

test("3b: ficha do cliente — histórico com um texto por motivo e aviso de que nada é enviado", () => {
  const src = readFileSync("components/clientes/LembretesDoCliente.tsx", "utf8");
  for (const motivo of ["FAMILIA", "EQUIPE_A_PEDIDO", "VINCULO_ROMPIDO", "DATA_APAGADA"]) assert.match(src, new RegExp(`${motivo}: '[a-zà-ú ]{8,}'`), motivo);
  assert.match(src, /o sistema não envia lembretes/);
  assert.match(src, /Registrar que a família pediu para parar\?/, "pedir para parar exige confirmação");
  assert.match(src, /dados\.lembretes\.length === 0\) && !aviso\) return null/, "sem a 160 ou sem autorização, o cartão não aparece");
});
