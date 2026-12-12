import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { acaoModeloEmUsoSchema } from "./rota-schemas.ts";

/**
 * Corpo do POST de app/api/admin/configuracoes/modelo-contrato (corrigir o modelo em uso / deixar de usar), sem servidor:
 * só as duas ações, estritas, com o id da versão que a tela mostrou.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const ID = "6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d";

test("corpo do POST: corrigir e desativar com modeloId (empresaId opcional)", () => {
  for (const acao of ["corrigir", "desativar"] as const) {
    assert.deepEqual(acaoModeloEmUsoSchema.parse({ acao, modeloId: ID }), { acao, modeloId: ID });
    assert.equal(acaoModeloEmUsoSchema.parse({ acao, modeloId: ID, empresaId: ID }).empresaId, ID);
    assert.equal(acaoModeloEmUsoSchema.parse({ acao, modeloId: ID, empresaId: null }).empresaId, null);
  }
});

test("corpo do POST: ação desconhecida, campo extra e tipos errados são recusados", () => {
  const recusados: unknown[] = [
    {},
    { modeloId: ID },
    { acao: "apagar", modeloId: ID },
    { acao: "publicar", modeloId: ID },
    { acao: "CORRIGIR", modeloId: ID },
    { acao: "corrigir" },
    { acao: "desativar" },
    { acao: "corrigir", modeloId: ID, versao: 2 },
    { acao: "desativar", modeloId: ID, conteudo: {} },
    { acao: "desativar", modeloId: ID, situacao: "SUBSTITUIDO" },
    { acao: "corrigir", modeloId: "nao-e-uuid" },
    { acao: "corrigir", modeloId: 12 },
    { acao: "desativar", modeloId: null },
    { acao: 1, modeloId: ID },
    { acao: "corrigir", modeloId: ID, empresaId: "outra" },
    { acao: "desativar", modeloId: ID, empresaId: 5 },
    null,
    "corrigir",
    [{ acao: "corrigir", modeloId: ID }],
  ];
  for (const corpo of recusados) assert.equal(acaoModeloEmUsoSchema.safeParse(corpo).success, false, JSON.stringify(corpo));
});

test("rota: POST valida o corpo pelo schema estrito, dentro do tenant da sessão, e chama os serviços (sem IA nem PDF)", () => {
  const rota = readFileSync(resolve(root, "app/api/admin/configuracoes/modelo-contrato/route.ts"), "utf8");
  assert.match(rota, /export const POST = rota\("[^"]+", async function POST\(request: NextRequest\)/);
  assert.match(rota, /acaoModeloEmUsoSchema\.parse\(await request\.json\(\)\)/);
  assert.match(rota, /withTenantTransaction\(sessao, pedido\.empresaId \?\? null/);
  assert.match(rota, /corrigirModeloEmUso\(tx, tenant,/);
  assert.match(rota, /desativarModeloContrato\(tx, tenant,/);
  assert.doesNotMatch(rota, /inteligencia|lerContratoComIa|gerarPdf/i);
});
