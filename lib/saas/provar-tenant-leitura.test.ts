import assert from "node:assert/strict";
import test from "node:test";
import { carregarModulo, executorFalso } from "../acessos/teste-carregador.ts";
import type { TenantComprovado, TenantLido } from "./provar-tenant.ts";

/**
 * Prova de tenant SÓ PARA LEITURA (prévia do fechamento): nenhuma trava, e as mesmas recusas da prova com trava.
 * As duas provas rodam sobre o mesmo banco falso para comparar o resultado caso a caso.
 */
class PacoteAdminError extends Error {
  code: string;
  httpStatus: number;
  constructor(code: string, message: string, httpStatus: number) { super(message); this.code = code; this.httpStatus = httpStatus; }
}
const m = carregarModulo("lib/saas/provar-tenant.ts", {
  "lib/db/postgres": { withTransaction: () => { throw new Error("sem banco"); } },
  "lib/comercial/pacotes-admin": { PacoteAdminError },
}) as {
  provarTenant: (tx: unknown, s: unknown, e?: string | null) => Promise<{ empresaComprovada: string; papelAtual: string; membershipId: string }>;
  provarTenantParaLeitura: (tx: unknown, s: unknown, e?: string | null) => Promise<{ empresaComprovada: string; papelAtual: string; membershipId: string }>;
  executarNoTenantLeitura: (tx: unknown, s: unknown, e: string | null, w: (tx: unknown, t: { empresaComprovada: string }) => Promise<string>) => Promise<string>;
};

const U = "00000000-0000-4000-8000-000000000001";
const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b1";
type Mb = { id: string; empresa_id: string; papel: string; status?: string; empresaStatus?: string };
function banco(o: { ativo?: boolean; memberships?: Mb[]; sessaoEmpresa?: string | null | "REVOGADA" } = {}) {
  const linhas = o.memberships ?? [{ id: "m1", empresa_id: A, papel: "ADMINISTRATIVO" }];
  // Revisão F2 r2 (P3): o dublê só filtra pelo status que o SQL RECEBIDO pede. Sem `m.status = 'ATIVA'` ou sem
  // `e.status = 'ATIVA'` no SQL real, as linhas suspensas voltam e os casos de suspensão ficam vermelhos.
  let sql = "";
  const pede = (predicado: RegExp) => predicado.test(sql);
  const linhasDoSql = () => linhas.filter((l) => (!pede(/\bm\.status\s*=\s*'ATIVA'/) || (l.status ?? "ATIVA") === "ATIVA")
    && (!pede(/\be\.status\s*=\s*'ATIVA'/) || (l.empresaStatus ?? "ATIVA") === "ATIVA"));
  const executor = executorFalso([
    [/SELECT ativo/, () => [{ ativo: o.ativo ?? true }]],
    [/FROM sessoes_administrativas/, () => o.sessaoEmpresa === "REVOGADA" ? [] : [{ empresa_ativa_id: o.sessaoEmpresa ?? null }]],
    [/SELECT DISTINCT m\.empresa_id/, () => [...new Set(linhas.map((l) => l.empresa_id))].sort().map((id) => ({ id }))],
    [/FROM memberships m\s+JOIN empresas/, () => linhasDoSql().map(({ id, empresa_id, papel }) => ({ id, empresa_id, papel }))],
  ]);
  const consultar = executor.query.bind(executor);
  executor.query = (texto: string, params?: unknown[]) => { sql = texto; return consultar(texto, params); };
  return executor;
}
const travas = (tx: { executados: Array<{ sql: string }> }) => tx.executados.filter((e) => /FOR\s+(UPDATE|SHARE|NO KEY|KEY SHARE)/i.test(e.sql));
async function resultado(prova: typeof m.provarTenant, tx: unknown, sessao: unknown, pedida?: string | null) {
  try { const t = await prova(tx, sessao, pedida); return `${t.empresaComprovada}|${t.papelAtual}|${t.membershipId}`; }
  catch (e) { return `ERRO ${(e as PacoteAdminError).code} ${(e as PacoteAdminError).httpStatus}`; }
}

const casos: Array<[string, Parameters<typeof banco>[0], unknown, string | null, string]> = [
  ["uma membership, sem pedido", {}, { usuario_id: U, papel: "X" }, null, `${A}|ADMINISTRATIVO|m1`],
  ["papel é o DESTA membership", { memberships: [{ id: "m1", empresa_id: A, papel: "REPRESENTANTE_AUTORIZADO" }, { id: "m2", empresa_id: B, papel: "VISITANTE" }] }, { usuario_id: U, papel: "ADMINISTRATIVO" }, B, `${B}|VISITANTE|m2`],
  ["usuário inativo", { ativo: false }, { usuario_id: U, papel: "X" }, null, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["sem membership", { memberships: [] }, { usuario_id: U, papel: "X" }, null, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["membership suspensa", { memberships: [{ id: "m1", empresa_id: A, papel: "ADMINISTRATIVO", status: "SUSPENSA" }] }, { usuario_id: U, papel: "X" }, null, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["empresa suspensa", { memberships: [{ id: "m1", empresa_id: A, papel: "ADMINISTRATIVO", empresaStatus: "SUSPENSA" }] }, { usuario_id: U, papel: "X" }, null, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["outra empresa pedida (tenant errado)", {}, { usuario_id: U, papel: "X" }, B, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["duas empresas sem escolha", { memberships: [{ id: "m1", empresa_id: A, papel: "ADMINISTRATIVO" }, { id: "m2", empresa_id: B, papel: "ADMINISTRATIVO" }] }, { usuario_id: U, papel: "X" }, null, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["sessão selecionou A; página antiga pede B", { sessaoEmpresa: A, memberships: [{ id: "m1", empresa_id: A, papel: "ADMINISTRATIVO" }, { id: "m2", empresa_id: B, papel: "ADMINISTRATIVO" }] }, { usuario_id: U, papel: "X", id: "s1", empresa_ativa_id: A }, B, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["sessão trocou de empresa depois da autenticação", { sessaoEmpresa: B, memberships: [{ id: "m1", empresa_id: A, papel: "ADMINISTRATIVO" }, { id: "m2", empresa_id: B, papel: "ADMINISTRATIVO" }] }, { usuario_id: U, papel: "X", id: "s1", empresa_ativa_id: A }, null, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["sessão revogada", { sessaoEmpresa: "REVOGADA" }, { usuario_id: U, papel: "X", id: "s1", empresa_ativa_id: A }, null, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["sessão sem seleção pedindo empresa com duas memberships", { memberships: [{ id: "m1", empresa_id: A, papel: "ADMINISTRATIVO" }, { id: "m2", empresa_id: B, papel: "ADMINISTRATIVO" }] }, { usuario_id: U, papel: "X", id: "s1", empresa_ativa_id: null }, A, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["sessão selecionou B", { sessaoEmpresa: B, memberships: [{ id: "m1", empresa_id: A, papel: "ADMINISTRATIVO" }, { id: "m2", empresa_id: B, papel: "REPRESENTANTE_AUTORIZADO" }] }, { usuario_id: U, papel: "X", id: "s1", empresa_ativa_id: B }, B, `${B}|REPRESENTANTE_AUTORIZADO|m2`],
];

for (const [nome, b, sessao, pedida, esperado] of casos) {
  test(`prova de leitura = prova com trava, sem nenhuma trava: ${nome}`, async () => {
    const leitura = banco(b);
    const comTrava = banco(b);
    assert.equal(await resultado(m.provarTenantParaLeitura, leitura, sessao, pedida), esperado);
    assert.equal(await resultado(m.provarTenant, comTrava, sessao, pedida), esperado);
    assert.deepEqual(travas(leitura), [], "a prova de leitura não pode travar nada");
    if (!/usuário inativo/.test(nome)) assert.ok(travas(comTrava).length > 0, "controle: a prova da criação trava");
  });
}

test("tipos: a prova de leitura não passa onde se exige a travada (e vice-versa); a checagem de papel aceita as duas", () => {
  // Verificado pelo `tsc --noEmit` (o arquivo está no include): se a marca sumir, o @ts-expect-error vira erro de compilação.
  const exigeTravada = (t: TenantComprovado) => t.empresaComprovada;
  const exigeLida = (t: TenantLido) => t.empresaComprovada;
  const papel = (t: Pick<TenantComprovado | TenantLido, "papelAtual">) => t.papelAtual;
  const lido = { empresaComprovada: A, membershipId: "m1", usuarioId: U, papelAtual: "ADMINISTRATIVO" } as unknown as TenantLido;
  const travado: TenantComprovado = { empresaComprovada: A, membershipId: "m1", usuarioId: U, papelAtual: "ADMINISTRATIVO" };
  // @ts-expect-error TenantLido não é TenantComprovado
  exigeTravada(lido);
  // @ts-expect-error TenantComprovado não é TenantLido
  exigeLida(travado);
  assert.equal(papel(lido), papel(travado));
});

test("executarNoTenantLeitura entrega o tenant ao trabalho e não revalida com trava", async () => {
  const tx = banco();
  assert.equal(await m.executarNoTenantLeitura(tx, { usuario_id: U, papel: "X" }, null, async (_tx, t) => `ok ${t.empresaComprovada}`), `ok ${A}`);
  assert.deepEqual(travas(tx), []);
  assert.equal(tx.executados.filter((e) => /FROM empresas WHERE id/.test(e.sql)).length, 0);
});
