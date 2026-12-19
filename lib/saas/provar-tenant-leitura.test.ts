import assert from "node:assert/strict";
import test from "node:test";
import { carregarModulo, executorFalso } from "../acessos/teste-carregador.ts";
import { comContexto } from "../log/contexto.ts";
import type { exigirCapacidadeMarketing } from "../marketing/capacidades.ts";
import type { atualizarFollowup, lerFila } from "../oportunidades/gestao-followup.ts";
import type { exigirGestaoNaLeitura, exigirGestaoNoTenant, revalidarTenant, TenantComprovado, TenantLido, withTenantTransaction } from "./provar-tenant.ts";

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
  executarNoTenantLeituraConferida: (tx: unknown, aceita: unknown, relida: unknown, e: string | null, w: (tx: unknown, t: { empresaComprovada: string }) => Promise<string>) => Promise<string>;
  exigirGestaoNaLeitura: (t: unknown, mensagem: string) => void;
  exigirGestaoNoTenant: (t: unknown, mensagem: string) => void;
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

/* ---- Leituras do painel sem trava (18/12/2026): a sessão relida na transação é comparada com a que a guarda aceitou ---- */
const ACEITA = { usuario_id: U, papel: "X", id: "s1", empresa_ativa_id: A };
const DUAS: Mb[] = [{ id: "m1", empresa_id: A, papel: "ADMINISTRATIVO" }, { id: "m2", empresa_id: B, papel: "ADMINISTRATIVO" }];
const SEM_063 = { usuario_id: U, papel: "X", id: "s1" };
const conferidas: Array<[string, object, object | null, Parameters<typeof banco>[0], string]> = [
  ["a mesma sessão lê a empresa dela", ACEITA, { ...ACEITA }, { sessaoEmpresa: A, memberships: DUAS }, `ok ${A}`],
  // A relida é coerente com o banco: só a comparação com a guarda impede a leitura da empresa B, sem a situação comercial conferida.
  ["empresa trocada entre a guarda e a transação", ACEITA, { ...ACEITA, empresa_ativa_id: B }, { sessaoEmpresa: B, memberships: DUAS }, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["seleção desfeita entre a guarda e a transação", ACEITA, { ...ACEITA, empresa_ativa_id: null }, { sessaoEmpresa: null }, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["outra sessão do mesmo usuário", ACEITA, { ...ACEITA, id: "s2" }, { sessaoEmpresa: A, memberships: DUAS }, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["outro usuário", ACEITA, { ...ACEITA, usuario_id: B }, { sessaoEmpresa: A, memberships: DUAS }, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["sessão que deixou de valer", ACEITA, null, { sessaoEmpresa: A, memberships: DUAS }, "ERRO TENANT_NAO_COMPROVADO 403"],
  ["sem a 063 (campo ausente nas duas) a regra antiga continua", SEM_063, { ...SEM_063 }, {}, `ok ${A}`],
  ["sem a 063 e duas empresas sem escolha", SEM_063, { ...SEM_063 }, { memberships: DUAS }, "ERRO TENANT_NAO_COMPROVADO 403"],
];
for (const [nome, aceita, relida, b, esperado] of conferidas) {
  test(`leitura conferida com a guarda: ${nome}`, async () => {
    const tx = banco(b);
    let obtido: string;
    try { obtido = await m.executarNoTenantLeituraConferida(tx, aceita, relida, null, async (_tx, t) => `ok ${t.empresaComprovada}`); }
    catch (e) { obtido = `ERRO ${(e as PacoteAdminError).code} ${(e as PacoteAdminError).httpStatus}`; }
    assert.equal(obtido, esperado);
    assert.deepEqual(travas(tx), []);
  });
}

/* ---- withTenantLeitura: a situação comercial conferida de novo é a da empresa COMPROVADA ---- */
/** A situação comercial vem do módulo real; só a empresa A tem assinatura, vencida há muito tempo (nível BLOQUEADO). */
async function lerComPaywall(relida: object, memberships: Mb[], pedida: string | null, sessaoEmpresa?: string) {
  const tx = banco({ memberships, sessaoEmpresa });
  const consultarBase = tx.query.bind(tx);
  const comerciais: unknown[] = [];
  tx.query = (sql: string, params: unknown[] = []) => {
    if (/clock_timestamp\(\) AT TIME ZONE 'UTC'/.test(sql)) return Promise.resolve({ rows: [{ agora: "2026-12-19T12:00:00.000Z" }], rowCount: 1 });
    if (/to_regclass/.test(sql)) return Promise.resolve({ rows: [{ ok: true, instalado: true }], rowCount: 1 });
    if (/FROM empresa_assinaturas WHERE empresa_id/.test(sql)) {
      comerciais.push(params[0]);
      return Promise.resolve({ rows: params[0] !== A ? [] : [{ situacao: "TESTE", ciclo: null, teste_inicio: "2025-01-01T00:00:00.000Z", teste_fim: "2025-01-15T00:00:00.000Z", periodo_atual_fim: null, em_atraso_desde: null, encerrada_em: null, versao: 1 }], rowCount: 0 });
    }
    return consultarBase(sql, params);
  };
  const { withTenantLeitura } = carregarModulo("lib/autenticacao/leitura-do-tenant.ts", {
    "lib/db/postgres": { withTransacaoLeitura: (work: (t: unknown) => unknown) => work(tx), withTransaction: () => { throw new Error("sem banco"); } },
    "lib/comercial/pacotes-admin": { PacoteAdminError },
    "lib/autenticacao/service": { consultarSessao: async () => relida },
  }) as { withTenantLeitura: (aceita: unknown, token: string, e: string | null, w: (tx: unknown, t: { empresaComprovada: string }) => Promise<string>) => Promise<string> };
  let trabalhou = false;
  try {
    const lido = await withTenantLeitura({ ...relida }, "token", pedida, async (_tx, t) => { trabalhou = true; return `ok ${t.empresaComprovada}`; });
    return { lido, trabalhou, comerciais };
  } catch (e) { const x = e as PacoteAdminError; return { lido: `ERRO ${x.code} ${x.httpStatus}`, trabalhou, comerciais }; }
}
const BLOQUEADA = "ERRO ASSINATURA_NECESSARIA 402";
const comPaywall: Array<[string, object, Mb[], string | null, string | undefined, string, unknown[]]> = [
  // Com duas empresas e sem o campo da 063, só a empresa comprovada diz de quem é a situação comercial: pela sessão não se sabe.
  ["sem a 063, duas empresas, a bloqueada pedida", SEM_063, DUAS, A, undefined, BLOQUEADA, [A]],
  ["sem a 063, duas empresas, a liberada pedida", SEM_063, DUAS, B, undefined, `ok ${B}`, [B]],
  ["sem escolha, só a bloqueada", { ...SEM_063, empresa_ativa_id: null }, DUAS.slice(0, 1), null, undefined, BLOQUEADA, [A]],
  ["com escolha, a guarda já conferiu: não repete", ACEITA, DUAS, null, A, `ok ${A}`, []],
];
for (const [nome, relida, memberships, pedida, sessaoEmpresa, esperado, empresasConferidas] of comPaywall) {
  test(`situação comercial na leitura: ${nome}`, async () => {
    const r = await lerComPaywall(relida, memberships, pedida, sessaoEmpresa);
    assert.deepEqual(r, { lido: esperado, trabalhou: esperado !== BLOQUEADA, comerciais: empresasConferidas });
  });
}

test("leitura conferida: erro de SQL engolido pelo trabalho derruba a leitura; recusa de domínio sem erro de SQL não", async () => {
  const abortada = Object.assign(new Error("current transaction is aborted"), { code: "25P02" });
  const ler = async (falha: "SQL" | "dominio") => {
    const tx = banco({ sessaoEmpresa: A });
    const consultarBase = tx.query.bind(tx);
    let falhou = false;
    tx.query = async (sql: string, params?: unknown[]) => {
      if (falhou) throw abortada;
      if (sql === "SELECT quebra") { falhou = true; throw new Error("erro do banco"); }
      return consultarBase(sql, params);
    };
    return m.executarNoTenantLeituraConferida(tx, ACEITA, ACEITA, null, async () => {
      await (falha === "SQL" ? tx.query("SELECT quebra") : Promise.reject(new Error("sem configuração"))).catch(() => undefined);
      return "parcial";
    });
  };
  await assert.rejects(ler("SQL"), abortada);
  assert.equal(await ler("dominio"), "parcial");
});

test("leitura conferida anota a empresa comprovada no contexto do log, antes do trabalho; recusa não anota", async () => {
  const contexto = () => ({ req: "r", rota: "/api/admin/x", metodo: "GET" }) as { req: string; rota: string; metodo: string; empresa?: string };
  const aceito = contexto();
  await comContexto(aceito, () => m.executarNoTenantLeituraConferida(banco({ sessaoEmpresa: A }), ACEITA, ACEITA, null, async () => { assert.equal(aceito.empresa, A); return "ok"; }));
  const recusado = contexto();
  await assert.rejects(comContexto(recusado, () => m.executarNoTenantLeituraConferida(banco({ sessaoEmpresa: B }), ACEITA, { ...ACEITA, empresa_ativa_id: B }, null, async () => "ok")));
  assert.equal(recusado.empresa, undefined);
});

test("Gestão na leitura: mesmo código, status e mensagem da checagem travada", () => {
  for (const papelAtual of ["ADMINISTRATIVO", "VISITANTE", ""]) {
    const erros = [m.exigirGestaoNaLeitura, m.exigirGestaoNoTenant].map((exigir) => {
      try { exigir({ papelAtual }, "Só a Gestão."); return null; }
      catch (e) { const x = e as PacoteAdminError; return [x.code, x.httpStatus, x.message]; }
    });
    assert.deepEqual(erros, [["PAPEL_NAO_AUTORIZADO", 403, "Só a Gestão."], ["PAPEL_NAO_AUTORIZADO", 403, "Só a Gestão."]]);
  }
  m.exigirGestaoNaLeitura({ papelAtual: "REPRESENTANTE_AUTORIZADO" }, "Só a Gestão.");
});

test("tipos: TenantLido não entra em nenhuma função que grava ou que exige a prova travada; os leitores aceitam as duas", () => {
  // Só o compilador executa este corpo (`tsc --noEmit`): se uma função que grava passar a aceitar a leitura, o @ts-expect-error vira erro.
  type Grava = Parameters<typeof atualizarFollowup>[1];
  type Gestao = Parameters<typeof exigirGestaoNoTenant>[0];
  type Revalida = Parameters<typeof revalidarTenant>[1];
  type TrabalhoTravado = Parameters<typeof withTenantTransaction>[2];
  const provar = (lido: TenantLido, travado: TenantComprovado) => {
    // @ts-expect-error gravação do acompanhamento exige a prova travada
    const grava: Grava = lido;
    // @ts-expect-error autoridade de Gestão para gravar exige a prova travada
    const gestao: Gestao = lido;
    // @ts-expect-error revalidação antes do commit é só da prova travada
    const revalida: Revalida = lido;
    // @ts-expect-error trabalho escrito para a leitura não roda na transação travada
    const trabalho: TrabalhoTravado = async (_tx: unknown, t: TenantLido) => t.empresaComprovada;
    // @ts-expect-error a checagem de Gestão da leitura não serve à prova travada
    const gestaoLeitura: Parameters<typeof exigirGestaoNaLeitura>[0] = travado;
    const leitores: [Parameters<typeof lerFila>[1], Parameters<typeof lerFila>[1], Parameters<typeof exigirCapacidadeMarketing>[1]] = [lido, travado, lido];
    return [grava, gestao, revalida, trabalho, gestaoLeitura, leitores];
  };
  assert.equal(typeof provar, "function");
});
