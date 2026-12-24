import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { empresa } from "../marketing/harness-postgres.ts";

/**
 * 171 (aplicativo do freelancer, M02-F5a) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 170: precheck, up e postcheck
 * passam; repetidos recusam sem alterar nada; down sem confirmação, com o registro ocupado, com dado gravado ou com tentativa ativa
 * recusa; o down confirmado volta EXATAMENTE ao catálogo da 170 e o up seguinte reproduz o da 171. Só entram objetos das cinco
 * tabelas novas; nenhuma linha existente muda; as travas fortes ficam nas tabelas novas e, pelas FKs, SHARE ROW EXCLUSIVE em
 * prestadores e usuarios_administrativos. As regras do banco (idade, responsável, prazo do link, ativações, cadeia de empresa)
 * são a rede de baixo do código. O postcheck recusa a 171 alterada.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261222_171_equipe_app_freelancer.sql"), DOWN = ler("rollback/20261222_171_equipe_app_freelancer_down.sql");
const PRE = ler("checks/20261222_171_precheck.sql"), POS = ler("checks/20261222_171_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_171 = 'remover-app-freelancer-vazio';";
const NOVAS = ["equipe_app_eventos", "equipe_app_links", "equipe_app_sessoes", "equipe_pessoa_vinculos", "equipe_pessoas"];
const corpo = (sql: string) => sql.replace(/^BEGIN[^;]*;/m, "").replace(/^COMMIT;/m, "");
let a: Client, b: Client;
test.before(async () => { if (!opt()) return; a = await conectarDescartavel(); b = await conectarDescartavel({ travar: false }); });
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

async function catalogo(c: Client = a) {
  const q = async (sql: string) => (await c.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    colunas: await q(`SELECT concat_ws(':', table_name, column_name, data_type, is_nullable, column_default) AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`),
    restricoes: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    funcoes: await q("SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) AS x FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' ORDER BY 1"),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
  };
}
async function linhas() {
  const r: Record<string, string> = {};
  for (const t of ["empresas", "prestadores", "usuarios_administrativos", "festa_designacoes", "festa_equipe_eventos"]) {
    r[t] = (await a.query<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public.${t} t`)).rows[0].h;
  }
  return r;
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}
const diferenca = (x: string[], y: string[]) => x.filter((v) => !y.includes(v));
const daNova = (linha: string) => NOVAS.some((t) => linha.startsWith(`${t}:`) || linha.startsWith(`${t}.`) || linha.includes(` ON public.${t} `));

test("171: ciclo completo, só objetos das tabelas novas, recusas sem efeito; down volta à 170 exata", { skip: !opt(), timeout: 300_000 }, async () => {
  const da170 = await catalogo();
  const antes = await linhas();
  await recusa(POS, /171: tabela ausente/, "postcheck antes da 171");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da171 = await catalogo();
  assert.deepEqual(await linhas(), antes, "a 171 não altera linhas existentes");
  assert.deepEqual(da171.funcoes, da170.funcoes, "nenhuma função");
  assert.deepEqual(da171.gatilhos, da170.gatilhos, "nenhum gatilho");
  for (const k of ["colunas", "restricoes", "indices"] as const) {
    assert.deepEqual(diferenca(da170[k], da171[k]), [], `${k}: nada sai`);
    const entrou = diferenca(da171[k], da170[k]);
    assert.ok(entrou.length > 0, `${k}: entra algo`);
    assert.deepEqual(entrou.filter((x) => !daNova(x)), [], `${k}: só das tabelas novas`);
  }
  assert.ok(da171.restricoes.every((x) => !daNova(x) || x.endsWith(":true")), "restrições novas validadas");
  // O postcheck não depende do estilo de data, intervalo e fuso de quem roda.
  await a.query("SET \"DateStyle\" = 'German, DMY'; SET \"IntervalStyle\" = 'iso_8601'; SET \"TimeZone\" = 'Asia/Tokyo'");
  await a.query(POS);
  await a.query("RESET \"DateStyle\"; RESET \"IntervalStyle\"; RESET \"TimeZone\"");
  await recusa(PRE, /171 já presente ou divergente/, "precheck repetido");
  await recusa(UP, /171 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_171/, "down sem confirmação");
  for (const chave of ["production:171", "staging:171"]) {
    await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext($1))", [chave]);
    try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 171/, `registro ocupado (${chave})`); }
    finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext($1))", [chave]); }
  }
  assert.deepEqual(await catalogo(), da171);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da170, "down volta ao catálogo da 170");
  await recusa(CONFIRMA + DOWN, /171 rollback: a 171 não está aplicada/, "down repetido");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da171, "up de novo reproduz a 171");
});

test("171: trava forte só a das FKs (SHARE ROW EXCLUSIVE em prestadores e usuarios_administrativos)", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query(CONFIRMA + DOWN);
  const pidA = Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0].p);
  const travas: Record<string, string[]> = {};
  try {
    await a.query("BEGIN");
    await a.query(corpo(UP));
    const r = await b.query<{ t: string; m: string }>(`SELECT c.relname AS t, l.mode AS m FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE l.pid = $1 AND l.granted AND c.relkind IN ('r', 'p') AND c.relnamespace = 'public'::regnamespace ORDER BY 1, 2`, [pidA]);
    for (const x of r.rows) (travas[x.t] ??= []).push(x.m);
  } finally {
    await a.query("ROLLBACK");
  }
  const forte = (t: string) => (travas[t] ?? []).filter((m) => m !== "AccessShareLock" && m !== "RowShareLock" && m !== "RowExclusiveLock");
  // As tabelas criadas na própria transação não aparecem em pg_locks (ninguém mais as enxerga até o COMMIT).
  const comForte = Object.keys(travas).filter((t) => forte(t).length).sort();
  assert.deepEqual(comForte, ["prestadores", "usuarios_administrativos"], JSON.stringify(travas));
  for (const t of ["prestadores", "usuarios_administrativos"]) assert.deepEqual(forte(t), ["ShareRowExclusiveLock"], JSON.stringify(travas));
  await a.query(PRE); await a.query(UP); await a.query(POS);
});

test("171: postcheck recusa a 171 alterada; precheck e up recusam base sem a 167", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.prestadores RENAME TO prestadores_x", /171 requer a 167/],
    [UP, CONFIRMA + corpo(DOWN), "ALTER TABLE public.prestadores RENAME TO prestadores_x", /171 exige a 167/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.prestadores DROP CONSTRAINT kidmais167_prestadores_empresa_uk CASCADE", /chave \(empresa_id, id\) de prestadores/],
    [PRE, CONFIRMA + corpo(DOWN), "CREATE INDEX kidmais171_sobra_idx ON public.prestadores (id)", /171 já presente ou divergente/],
    [POS, "", "ALTER TABLE public.equipe_app_links DROP CONSTRAINT kidmais171_links_prazo_check", /restrições de equipe_app_links divergentes/],
    [POS, "", "ALTER TABLE public.equipe_pessoas ADD COLUMN extra text", /colunas de equipe_pessoas divergentes/],
    [POS, "", "DROP INDEX public.kidmais171_vinculos_pessoa_ativa_uk", /índices de equipe_pessoa_vinculos divergentes/],
    [POS, "", "CREATE FUNCTION public.kidmais171_extra() RETURNS int LANGUAGE sql AS 'SELECT 1'", /objeto kidmais171_\* inesperado/],
    [POS, "", "CREATE FUNCTION public.f171() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER t171 BEFORE INSERT ON public.equipe_app_eventos FOR EACH ROW EXECUTE FUNCTION public.f171()", /gatilho inesperado/],
  ];
  for (const [check, preparo, mutacao, re] of casos) {
    await a.query("BEGIN");
    try {
      if (preparo) await a.query(preparo);
      await a.query(mutacao);
      await assert.rejects(a.query(check === UP ? corpo(UP) : check), (e) => re.test((e as Error).message), mutacao);
    } finally { await a.query("ROLLBACK"); }
  }
  await a.query(POS);
});

/** Cenário sintético: empresa, profissional, link vivo. Tudo dentro da transação do chamador. */
async function cenario(nome: string) {
  const usuario = (await a.query<{ id: string }>("SELECT id FROM usuarios_administrativos LIMIT 1")).rows[0]?.id;
  assert.ok(usuario, "modelo com o usuário semeado");
  const A = await empresa(a, nome);
  const p = (await a.query<{ id: string }>("INSERT INTO prestadores (empresa_id, tipo, nome, telefone, criado_por) VALUES ($1, 'PESSOA', 'Pessoa sintética 171', '61900001710', $2) RETURNING id", [A, usuario])).rows[0].id;
  const link = (await a.query<{ id: string }>(`INSERT INTO equipe_app_links (empresa_id, prestador_id, token_hash, emitido_por, emitido_em, expira_em)
    VALUES ($1, $2, repeat('a', 64), $3, now(), now() + interval '72 hours') RETURNING id`, [A, p, usuario])).rows[0].id;
  return { usuario, A, p, link };
}
const PESSOA = `INSERT INTO equipe_pessoas (cpf, nome, email, telefone, nascimento, responsavel_nome, responsavel_telefone, responsavel_autorizou_em,
  privacidade_versao, termos_versao, aceite_em) VALUES ($1, 'Pessoa Sintética', 'pessoa@exemplo.test', '61900001711', $2, $3, $4, $5, 'p-2026-12', 't-2026-12', now()) RETURNING id`;
async function emSavepoint(fn: () => Promise<unknown>, re: RegExp, rotulo: string) {
  await a.query("SAVEPOINT s");
  await assert.rejects(fn(), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK TO SAVEPOINT s");
}

test("171: regras do banco — idade e responsável, prazo e ativações do link, um link vivo, cadeia de empresa", { skip: !opt(), timeout: 300_000 }, async () => {
  await a.query("BEGIN");
  try {
    const { usuario, A, p, link } = await cenario("Buffet 171 sintético");
    const hoje = (await a.query<{ d: string }>("SELECT to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS d")).rows[0].d;
    const anos = (n: number) => (Number(hoje.slice(0, 4)) - n) + hoje.slice(4);
    const umDiaDepois = (d: string) => new Date(Date.parse(d + "T12:00:00Z") + 86_400_000).toISOString().slice(0, 10);
    await emSavepoint(() => a.query(PESSOA, ["00000000001", umDiaDepois(anos(16)), "Responsável", "61900001712", new Date()]), /kidmais171_pessoas_idade_check/, "menor de 16 recusado");
    await emSavepoint(() => a.query(PESSOA, ["00000000001", anos(16), null, null, null]), /kidmais171_pessoas_responsavel_check/, "16 sem responsável recusado");
    await emSavepoint(() => a.query(PESSOA, ["00000000001", anos(17), "Responsável", null, new Date()]), /kidmais171_pessoas_responsavel_check/, "responsável incompleto recusado");
    await emSavepoint(() => a.query(PESSOA, ["123", anos(30), null, null, null]), /kidmais171_pessoas_cpf_check/, "CPF fora do formato");
    const menor = (await a.query<{ id: string }>(PESSOA, ["00000000002", anos(16), "Responsável", "61900001712", new Date()])).rows[0].id;
    assert.ok(menor, "16 anos com responsável entra");
    const pessoa = (await a.query<{ id: string }>(PESSOA, ["00000000003", anos(18), null, null, null])).rows[0].id;
    await emSavepoint(() => a.query(PESSOA, ["00000000003", anos(30), null, null, null]), /kidmais171_pessoas_cpf_uk/, "CPF único");

    await emSavepoint(() => a.query(`INSERT INTO equipe_app_links (empresa_id, prestador_id, token_hash, emitido_por, emitido_em, expira_em)
      VALUES ($1, $2, repeat('b', 64), $3, now(), now() + interval '73 hours')`, [A, p, usuario]), /kidmais171_links_prazo_check/, "prazo diferente de 72 h");
    await emSavepoint(() => a.query(`INSERT INTO equipe_app_links (empresa_id, prestador_id, token_hash, emitido_por, emitido_em, expira_em)
      VALUES ($1, $2, repeat('b', 64), $3, now(), now() + interval '72 hours')`, [A, p, usuario]), /kidmais171_links_vivo_uk/, "dois links vivos do mesmo profissional");
    await emSavepoint(() => a.query("UPDATE equipe_app_links SET ativacoes = 3, ultima_ativacao_em = now() WHERE id = $1", [link]), /kidmais171_links_ativacoes_check/, "terceira ativação");
    await emSavepoint(() => a.query("UPDATE equipe_app_links SET encerrado_em = now() WHERE id = $1", [link]), /kidmais171_links_fim_check/, "encerrar sem motivo");
    await a.query("UPDATE equipe_app_links SET ativacoes = 1, ultima_ativacao_em = now() WHERE id = $1", [link]);

    // Outra empresa não usa o link nem o profissional desta (FK composta).
    const B = await empresa(a, "Buffet 171 sintético B");
    await emSavepoint(() => a.query("INSERT INTO equipe_pessoa_vinculos (empresa_id, prestador_id, pessoa_id, link_id) VALUES ($1, $2, $3, $4)", [B, p, pessoa, link]),
      /kidmais171_vinculos_prestador_fk|kidmais171_vinculos_link_fk/, "vínculo com profissional de outra empresa");
    await a.query("INSERT INTO equipe_pessoa_vinculos (empresa_id, prestador_id, pessoa_id, link_id) VALUES ($1, $2, $3, $4)", [A, p, pessoa, link]);
    await emSavepoint(() => a.query("INSERT INTO equipe_pessoa_vinculos (empresa_id, prestador_id, pessoa_id, link_id) VALUES ($1, $2, $3, $4)", [A, p, menor, link]),
      /kidmais171_vinculos_cadastro_ativo_uk/, "segundo vínculo ativo do mesmo cadastro");

    await emSavepoint(() => a.query(`INSERT INTO equipe_app_sessoes (pessoa_id, empresa_id, link_id, token_hash, expira_em) VALUES ($1, $2, $3, repeat('c', 64), now() + interval '31 days')`,
      [pessoa, A, link]), /kidmais171_sessoes_prazo_check/, "sessão acima de 30 dias");
    await emSavepoint(() => a.query(`INSERT INTO equipe_app_sessoes (pessoa_id, empresa_id, link_id, token_hash, expira_em) VALUES ($1, $2, $3, repeat('c', 64), now() + interval '30 days')`,
      [pessoa, B, link]), /kidmais171_sessoes_link_fk/, "sessão com link de outra empresa");
    await a.query(`INSERT INTO equipe_app_sessoes (pessoa_id, empresa_id, link_id, token_hash, expira_em) VALUES ($1, $2, $3, repeat('c', 64), now() + interval '30 days')`, [pessoa, A, link]);

    await emSavepoint(() => a.query("INSERT INTO equipe_app_eventos (empresa_id, link_id, tipo, origem) VALUES ($1, $2, 'LINK_ATIVADO', 'POSSE_DO_LINK')", [A, link]),
      /kidmais171_eventos_cadeia_check/, "evento com link sem profissional");
    await emSavepoint(() => a.query("INSERT INTO equipe_app_eventos (empresa_id, prestador_id, tipo, origem) VALUES ($1, $2, 'LINK_EMITIDO', 'PAINEL')", [A, p]),
      /kidmais171_eventos_origem_check/, "evento do painel sem usuário");
    await emSavepoint(() => a.query("INSERT INTO equipe_app_eventos (pessoa_id, tipo, origem, dados) VALUES ($1, 'DADOS_ATUALIZADOS', 'SESSAO_APP', '[]')", [pessoa]),
      /kidmais171_eventos_dados_check/, "dados fora de objeto");
    await a.query("INSERT INTO equipe_app_eventos (empresa_id, prestador_id, tipo, origem, usuario_id) VALUES ($1, $2, 'LINK_EMITIDO', 'PAINEL', $3)", [A, p, usuario]);

    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há dados do aplicativo do freelancer gravados/, "down com dados");
  } finally { await a.query("ROLLBACK"); }
  await a.query("BEGIN");
  try {
    await a.query(`INSERT INTO operacao_migration_tentativas (tentativa, ambiente, migration, backup, situacao)
      VALUES (gen_random_uuid(), 'staging', '171', 'backup-sintetico-171', 'FALHA')`);
    await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /tentativa ativa no registro/, "down com tentativa ativa");
  } finally { await a.query("ROLLBACK"); }
  await a.query(POS);
});
