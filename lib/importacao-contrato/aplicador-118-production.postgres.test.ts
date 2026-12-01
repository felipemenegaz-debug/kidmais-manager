import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import type { DbExecutor } from "../db/contracts.ts";
import { conectarDescartavel } from "../comercial/postgres-descartavel.ts";
import { cenario, executor, id } from "../../scripts/integracao-importados-test-support.ts";
import { concluirCota, cotaInstalada, reservarCota, resumoCota, type Posse } from "./cota.ts";

/**
 * 09/11/2026 — APLICADOR REAL da 118 em PRODUÇÃO (scripts/migration-118-production.cjs) no PostgreSQL descartável, nos dois
 * esquemas de production em que a 118 pode entrar: "118-prd-hoje" (base registrada: até a 088 com 099 e 105) e
 * "118-prd-pos-r34" (depois da promoção do plano r34: 089–097, 099, 100 e 105). Nenhum dos dois tem 102–104 nem 106–117.
 *
 * A consulta de IDENTIDADE de produção roda DE VERDADE no cluster: papel trocado, sessão membro do papel, superusuário (da
 * sessão e do papel) e dono de empresas e de ia_documentos vêm do catálogo. Só banco, TLS, versão do TLS e rede privada
 * são substituídos (o cluster é local, sem TLS). O Render entra com uma credencial que faz `SET role` para o dono; aqui:
 * `SET SESSION AUTHORIZATION <credencial>` (não superusuário) e `SET ROLE <dono>`. Casos:
 *   0. modelo certo: 099 e 105 presentes; 093 conforme o modelo; 112, 116, 117 e 118 ausentes; cota não instalada;
 *   1. recusas pela identidade REAL, sem nada mudar (impressão do schema e linhas das 2 tabelas iguais): sessão
 *      superusuário; papel efetivo que não é dono de ia_documentos (nem de empresas);
 *   2. conferência pela credencial → PRONTA_PARA_APLICAR (precheck PASS); aplicação → APLICADA_POSTCHECK_PASS, tabelas da
 *      118 com o dono da aplicação, linhas das 2 tabelas intactas; depois, JA_APLICADA_POSTCHECK_PASS;
 *   3. cota sobre a 118 em produção, sem plano confirmado (mede sem recusar): reserva → consumo (1), mesmo arquivo = JA_CONTADO.
 */
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const exigir = createRequire(import.meta.url);
type Resultado = { resultado: string; motivo?: string; mensagem?: string; falha?: { etapa: string; mensagem: string }; commitadas?: string[];
  checks?: Record<string, string>; conexao?: Record<string, unknown> };
type Aplicador = { SQL_IDENTIDADE: string; conferir(o: unknown): Promise<Resultado>; executar(o: unknown): Promise<Resultado> };
const prd = exigir(join(raiz, "scripts/migration-118-production.cjs")) as Aplicador;
const { PRESERVADAS } = exigir(join(raiz, "scripts/migration-118-comum.cjs")) as { PRESERVADAS: string[] };
/** Só o que o cluster local não tem: o nome do banco de produção, TLS ativo com versão e servidor em rede privada. */
const REDE = { db: "kidmais_production", tls: true, tls_versao: "TLSv1.3", servidor_privado: true };
const sufixo = randomUUID().slice(0, 8);
const CREDENCIAL = `kidmais_teste_118p_cred_${sufixo}`, DONO = `kidmais_teste_118p_dono_${sufixo}`, ALHEIO = `kidmais_teste_118p_alheio_${sufixo}`;
// Configuração FICTÍCIA: só satisfaz a trava de alvo; a URL nunca é usada (o cliente abaixo a ignora). O usuário da URL é a
// CREDENCIAL: a identidade exige que a sessão seja a credencial do web (parecer r1, P2).
const ENV_PRD = { RENDER: "true", RENDER_SERVICE_ID: "srv-dak77m2d0e5s73b8rkkg", KIDMAIS_DEPLOY_ENV: "production", DATABASE_SSL: "true",
  DATABASE_SSL_REJECT_UNAUTHORIZED: "false", DATABASE_URL: `postgresql://${CREDENCIAL}:senha-ficticia-teste@dpg-dak750gae00c73fudmg0-a:5432/kidmais_production`,
  // Parecer r2 (P2): sem certificado verificado, só com a exceção registrada (o cluster local não tem TLS; o handshake real
  // está em scripts/migration-118-production-tls.test.cjs).
  KIDMAIS_118_TLS_EXCECAO: "D-118-TLS 2026-11-20 Felipe aceita servidor sem certificado verificado" };
const OBJETOS_118 = `SELECT (SELECT count(*) FROM unnest(ARRAY['ia_importacao_cotas','ia_importacao_usos','ia_importacao_usos_vivo_uk','ia_importacao_usos_periodo_idx']) x
    WHERE to_regclass('public.' || x) IS NOT NULL)::int + (SELECT count(*) FROM unnest(ARRAY['kidmais_118_janela_migracao(timestamptz,timestamptz)',
    'kidmais_118_periodo_mensal(timestamptz)','kidmais_118_guarda()']) f WHERE to_regprocedure('public.' || f) IS NOT NULL)::int AS n`;

/** Conexão do aplicador: `sessao` = SET SESSION AUTHORIZATION (credencial do Render); `papel` = SET ROLE (o dono). */
function clienteProducao(cfg: { sessao?: string; papel?: string; identidades?: Record<string, unknown>[] } = {}) {
  return class {
    c: Client | null = null;
    on() {}
    async connect() {
      this.c = await conectarDescartavel({ travar: false });
      this.c.on("error", () => undefined);
      if (cfg.sessao) await this.c.query(`SET SESSION AUTHORIZATION ${cfg.sessao}`);
      if (cfg.papel) await this.c.query(`SET ROLE ${cfg.papel}`);
    }
    async query(q: string, p?: unknown[]) {
      if (q === prd.SQL_IDENTIDADE) {
        const r = await this.c!.query(q, p);
        const linha = { ...r.rows[0], ...REDE };
        cfg.identidades?.push(linha);
        return { ...r, rows: [linha] };
      }
      return this.c!.query(q, p);
    }
    async end() { if (this.c) await this.c.end(); }
  };
}

async function emTx<T>(c: Client, corpo: (db: DbExecutor) => Promise<T>): Promise<T> {
  await c.query("BEGIN");
  try { const r = await corpo(executor(c)); await c.query("COMMIT"); return r; }
  catch (e) { await c.query("ROLLBACK"); throw e; }
}

test("aplicador 118 de produção real nos esquemas de production (hoje e depois da r34): identidade e papel reais, recusas sem efeito, aplicação com o dono da aplicação e cota", { timeout: 600_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  const dirs: string[] = [];
  const novoDir = () => { const d = mkdtempSync(join(tmpdir(), "aplicador-118p-")); dirs.push(d); return d; };
  const BACKUP = "PITR 2026-11-20T03:00Z teste";
  const conferir = (o: { sessao?: string; papel?: string; identidades?: Record<string, unknown>[] }) => prd.conferir({ env: ENV_PRD, raiz, Client: clienteProducao(o) });
  const executar = (o: { sessao?: string; papel?: string }) => prd.executar({ env: ENV_PRD, backup: BACKUP, agora: Date.UTC(2026, 10, 20, 3, 30), dir: novoDir(), raiz, disco: () => {}, Client: clienteProducao(o) });
  const impressao = async () => (await c.query<{ h: string }>(`SELECT md5(concat_ws('|',
      (SELECT string_agg(concat_ws(':', cl.relname, cl.relkind, pg_get_userbyid(cl.relowner)), ',' ORDER BY cl.relname)
         FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace WHERE n.nspname = 'public'),
      (SELECT string_agg(concat_ws(':', conname, pg_get_constraintdef(k.oid)), ',' ORDER BY conname, k.oid)
         FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace WHERE n.nspname = 'public'),
      (SELECT string_agg(indexdef, ',' ORDER BY indexname) FROM pg_indexes WHERE schemaname = 'public'),
      (SELECT string_agg(concat_ws(':', tg.tgrelid::regclass::text, pg_get_triggerdef(tg.oid), tgenabled), ',' ORDER BY tg.tgrelid::regclass::text, tgname) FROM pg_trigger tg WHERE NOT tgisinternal),
      (SELECT string_agg(concat_ws(':', p.proname, pg_get_function_identity_arguments(p.oid), md5(p.prosrc), pg_get_userbyid(p.proowner), p.proacl::text, p.prosecdef, p.proconfig::text), ','
         ORDER BY p.proname, pg_get_function_identity_arguments(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'),
      (SELECT string_agg(concat_ws(':', cl.relname, cl.relacl::text, cl.relrowsecurity, cl.relforcerowsecurity), ',' ORDER BY cl.relname)
         FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace WHERE n.nspname = 'public'),
      (SELECT string_agg(concat_ws(':', cl.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)), ','
         ORDER BY cl.relname, a.attnum) FROM pg_attribute a JOIN pg_class cl ON cl.oid = a.attrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum WHERE n.nspname = 'public' AND a.attnum > 0 AND NOT a.attisdropped),
      (SELECT concat_ws(':', nspacl::text, pg_get_userbyid(nspowner)) FROM pg_namespace WHERE nspname = 'public'),
      (SELECT string_agg(concat_ws(':', polname, polrelid::regclass::text, polcmd, polpermissive,
         (SELECT string_agg(CASE WHEN r = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(r) END, '+' ORDER BY 1) FROM unnest(polroles) r),
         coalesce(pg_get_expr(polqual, polrelid), '-'), coalesce(pg_get_expr(polwithcheck, polrelid), '-')), ',' ORDER BY polrelid::regclass::text, polname) FROM pg_policy))) AS h`)).rows[0].h;
  // Parecer r1 (P3): além do catálogo acima, ACLs (tabelas, funções, esquema), colunas (tipo, nulidade, padrão), definições
  // completas de gatilhos e políticas entram na impressão.
  const dados = async () => (await c.query<{ h: string }>(`SELECT md5(concat_ws('|', ${PRESERVADAS.map((tb) =>
      `(SELECT string_agg(md5(x::text) || ':' || x.xmin::text, ',' ORDER BY md5(x::text)) FROM (SELECT tb.*, tb.xmin FROM public.${tb} tb) x)`).join(", ")})) AS h`)).rows[0].h;
  const instalada = async () => (await c.query<{ n: number }>(OBJETOS_118)).rows[0].n;
  const admin = (await c.query<{ u: string }>("SELECT current_user AS u")).rows[0].u;
  try {
    // 0. Modelo: um dos dois esquemas de production.
    const m = (await c.query<{ m093: boolean; m099: boolean; m105: boolean; m112: boolean; m116: boolean; m117: boolean }>(`SELECT
        to_regclass('public.agenda_saloes') IS NOT NULL AS m093,
        to_regprocedure('public.convite_validar_vinculo(uuid,uuid)') IS NOT NULL OR EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'convite_validar_vinculo') AS m099,
        to_regclass('public.mcp_oauth_clientes') IS NOT NULL AND to_regclass('public.mcp_auditoria') IS NOT NULL AS m105,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'clientes' AND column_name = 'cnpj') AS m112,
        to_regclass('public.ia_credito_franquias_ciclo') IS NOT NULL AS m116,
        to_regclass('public.whatsapp_atendimento_rodizio') IS NOT NULL AS m117`)).rows[0];
    assert.deepEqual({ m099: m.m099, m105: m.m105, m112: m.m112, m116: m.m116, m117: m.m117 }, { m099: true, m105: true, m112: false, m116: false, m117: false }, JSON.stringify(m));
    t.diagnostic(`modelo: ${JSON.stringify(m)} (${(await c.query<{ d: string }>("SELECT current_database() AS d")).rows[0].d})`);
    assert.equal(await instalada(), 0, "modelo sem a 118");
    assert.equal(await cotaInstalada(executor(c)), false, "sem a 118 a importação com a L2 recusa (COTA_INDISPONIVEL)");

    // Dados reais nas 2 tabelas travadas e papéis como no Render: credencial (não superusuário) → SET ROLE dono.
    const cen = await cenario(c);
    const E = cen.empresa;
    const docs: { doc: string; sha: string }[] = [];
    for (let i = 0; i < 2; i++) {
      const doc = await id(c, `INSERT INTO ia_documentos (empresa_id, tipo, status, enviado_por) VALUES ($1::uuid, 'CONTRATO_HISTORICO', 'RECEBIDO', $2::uuid) RETURNING id`, [E, cen.usuario]);
      const pdf = Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n%%EOF\n`);
      const sha = (await c.query<{ sha: string }>(`INSERT INTO ia_documento_originais (documento_id, empresa_id, versao, nome_original, content_type, tamanho_bytes, sha256, conteudo, enviado_por)
         VALUES ($1::uuid, $2::uuid, 1, 'contrato.pdf', 'application/pdf', $3, encode(sha256($4), 'hex'), $4, $5::uuid) RETURNING sha256 AS sha`, [doc, E, pdf.length, pdf, cen.usuario])).rows[0].sha;
      docs.push({ doc, sha });
    }
    for (const papel of [CREDENCIAL, DONO, ALHEIO]) await c.query(`CREATE ROLE ${papel} NOLOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB`);
    await c.query(`GRANT ${DONO} TO ${CREDENCIAL}`); await c.query(`GRANT ${ALHEIO} TO ${CREDENCIAL}`);
    await c.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${DONO}, ${ALHEIO}`);
    await c.query(`ALTER TABLE public.empresas OWNER TO ${DONO}`); await c.query(`ALTER TABLE public.ia_documentos OWNER TO ${DONO}`);
    // O ALHEIO tem todos os privilégios de que a 118 precisa, mas não é o dono: só a regra de produção o recusa.
    await c.query(`GRANT SELECT, REFERENCES ON public.empresas, public.ia_documentos TO ${ALHEIO}`);
    // Como em production, o papel do web lê o resto do esquema (a cota lê o plano em empresa_assinaturas/assinatura_contratacoes).
    await c.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${DONO}`);
    const linhas = await dados();
    let antes = await impressao();

    // 1. Recusas pela identidade real: nada muda.
    const recusa = async (o: { sessao?: string; papel?: string }, motivo: RegExp, base = antes) => {
      const r = await conferir(o);
      assert.equal(r.resultado, "FALHA", JSON.stringify(r)); assert.match(r.mensagem!, motivo);
      const e = await executar(o);
      assert.equal(e.resultado, "FALHA", JSON.stringify(e)); assert.match(e.falha!.mensagem, motivo); assert.deepEqual(e.commitadas ?? [], []);
      assert.equal(await impressao(), base, "nada mudou: " + motivo.source); assert.equal(await dados(), linhas);
      assert.equal(await instalada(), 0);
    };
    await recusa({ papel: DONO }, /IDENTIDADE_RECUSADA SUPERUSUARIO_RECUSADO/);
    await recusa({}, /IDENTIDADE_RECUSADA SUPERUSUARIO_RECUSADO/);
    await recusa({ sessao: CREDENCIAL, papel: ALHEIO }, /IDENTIDADE_RECUSADA PAPEL_NAO_E_DONO_DA_APLICACAO/);
    // Parecer r1 (P2): sessão que cumpre membro/dono/sem superusuário, mas não é a credencial do web (usuário da DATABASE_URL).
    await recusa({ sessao: DONO, papel: DONO }, /IDENTIDADE_RECUSADA SESSAO_NAO_E_A_CREDENCIAL_DO_WEB/);
    await c.query(`ALTER TABLE public.ia_documentos OWNER TO ${ALHEIO}`);
    try { await recusa({ sessao: CREDENCIAL, papel: DONO }, /IDENTIDADE_RECUSADA PAPEL_NAO_E_DONO_DA_APLICACAO/, await impressao()); }
    finally { await c.query(`ALTER TABLE public.ia_documentos OWNER TO ${DONO}`); }
    // A troca de dono de ida e volta reescreve a ACL de ia_documentos (a impressão a inclui): confere o dono e toma nova base.
    assert.equal((await c.query<{ d: string }>("SELECT pg_get_userbyid(relowner) AS d FROM pg_class WHERE oid = to_regclass('public.ia_documentos')")).rows[0].d, DONO, "posse restaurada");
    antes = await impressao();

    // 2. Conferência e aplicação pela credencial com o dono.
    const ids: Record<string, unknown>[] = [];
    const conf = await conferir({ sessao: CREDENCIAL, papel: DONO, identidades: ids });
    assert.equal(conf.resultado, "PRONTA_PARA_APLICAR", JSON.stringify(conf));
    assert.equal(conf.conexao?.tlsVerificacao, ENV_PRD.KIDMAIS_118_TLS_EXCECAO, "exceção TLS registrada na conferência"); assert.deepEqual(conf.checks, { "precheck 118": "PASS" });
    assert.deepEqual({ ...ids[0], db: undefined, tls: undefined, tls_versao: undefined, servidor_privado: undefined },
      { db: undefined, tls: undefined, tls_versao: undefined, servidor_privado: undefined, papel_trocado: true, sessao_membro: true,
        papel_superusuario: false, sessao_superusuario: false, dono_empresas: true, dono_documentos: true, sessao_md5: ids[0].sessao_md5,
        dono_cotas: null, dono_usos: null, executa_periodo: null, executa_janela: null }, "identidade lida do catálogo");
    assert.equal(await impressao(), antes); assert.equal(await dados(), linhas);
    const ap = await executar({ sessao: CREDENCIAL, papel: DONO });
    assert.equal(ap.resultado, "APLICADA_POSTCHECK_PASS", JSON.stringify(ap)); assert.deepEqual(ap.commitadas, ["118"]);
    assert.equal(await instalada(), 7);
    const donos = (await c.query<{ d: string }>(`SELECT string_agg(DISTINCT pg_get_userbyid(relowner), ',') AS d FROM pg_class
       WHERE oid IN (to_regclass('public.ia_importacao_cotas'), to_regclass('public.ia_importacao_usos'))`)).rows[0].d;
    assert.equal(donos, DONO, "tabelas da 118 com o dono da aplicação (não o superusuário)");
    assert.equal(await dados(), linhas, "nenhuma linha de empresas ou de ia_documentos reescrita");
    const ja = await conferir({ sessao: CREDENCIAL, papel: DONO });
    assert.equal(ja.resultado, "JA_APLICADA_POSTCHECK_PASS", JSON.stringify(ja));

    // 2b. 118 presente que o papel do web não consegue usar (parecer r1, P2): FALHA na conferência e na aplicação, sem efeito.
    const semUso = async (preparar: string[], desfazer: string[], motivo: RegExp) => {
      for (const q of preparar) await c.query(q);
      try {
        const base = await impressao(), lin = await dados();
        const r = await conferir({ sessao: CREDENCIAL, papel: DONO });
        assert.equal(r.resultado, "FALHA", JSON.stringify(r)); assert.match(r.mensagem!, motivo);
        const e = await executar({ sessao: CREDENCIAL, papel: DONO });
        assert.equal(e.resultado, "FALHA", JSON.stringify(e)); assert.match(e.falha!.mensagem, motivo); assert.deepEqual(e.commitadas ?? [], []);
        assert.equal(await impressao(), base, "nada mudou: " + motivo.source); assert.equal(await dados(), lin);
      } finally { for (const q of desfazer) await c.query(q); }
    };
    await semUso([`ALTER TABLE public.ia_importacao_usos OWNER TO ${ALHEIO}`, `GRANT SELECT ON public.ia_importacao_usos TO ${DONO}`],
      [`REVOKE SELECT ON public.ia_importacao_usos FROM ${DONO}`, `ALTER TABLE public.ia_importacao_usos OWNER TO ${DONO}`], /IDENTIDADE_RECUSADA WEB_SEM_ESCRITA_NA_118 dono_usos/);
    await semUso([`ALTER TABLE public.ia_importacao_cotas OWNER TO ${ALHEIO}`, `GRANT SELECT ON public.ia_importacao_cotas TO ${DONO}`],
      [`REVOKE SELECT ON public.ia_importacao_cotas FROM ${DONO}`, `ALTER TABLE public.ia_importacao_cotas OWNER TO ${DONO}`], /IDENTIDADE_RECUSADA WEB_SEM_ESCRITA_NA_118 dono_cotas/);
    await semUso([`ALTER FUNCTION public.kidmais_118_periodo_mensal(timestamptz) OWNER TO ${ALHEIO}`, "REVOKE EXECUTE ON FUNCTION public.kidmais_118_periodo_mensal(timestamptz) FROM PUBLIC"],
      ["GRANT EXECUTE ON FUNCTION public.kidmais_118_periodo_mensal(timestamptz) TO PUBLIC", `ALTER FUNCTION public.kidmais_118_periodo_mensal(timestamptz) OWNER TO ${DONO}`],
      /IDENTIDADE_RECUSADA WEB_SEM_ESCRITA_NA_118 executa_periodo/);
    const ids2: Record<string, unknown>[] = [];
    assert.equal((await conferir({ sessao: CREDENCIAL, papel: DONO, identidades: ids2 })).resultado, "JA_APLICADA_POSTCHECK_PASS", "posse e EXECUTE restaurados");
    assert.deepEqual([ids2[0].dono_cotas, ids2[0].dono_usos, ids2[0].executa_periodo, ids2[0].executa_janela], [true, true, true, true]);

    // 3. Cota em produção sem plano confirmado: mede sem recusar. Pela conexão do WEB (credencial → SET ROLE dono, não
    // superusuário), não pela administrativa (parecer r1, P2): reserva, consumo e leitura com o papel efetivo ensaiado.
    const w = await conectarDescartavel({ travar: false });
    w.on("error", () => undefined);
    try {
      await w.query(`SET SESSION AUTHORIZATION ${CREDENCIAL}`); await w.query(`SET ROLE ${DONO}`);
      const quem = (await w.query<{ s: string; u: string; su: boolean }>("SELECT session_user AS s, current_user AS u, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS su")).rows[0];
      assert.deepEqual({ ...quem }, { s: CREDENCIAL, u: DONO, su: false });
      assert.equal(await cotaInstalada(executor(w)), true);
      const r1 = await emTx(w, (db) => reservarCota(db, { empresaId: E, documentoId: docs[0].doc, sha256: docs[0].sha }));
      assert.equal(r1.tipo, "RESERVADA", JSON.stringify(r1));
      await emTx(w, (db) => concluirCota(db, { empresaId: E, posse: (r1 as { posse: Posse }).posse, comDados: true }));
      assert.equal((await emTx(w, (db) => reservarCota(db, { empresaId: E, documentoId: docs[0].doc, sha256: docs[0].sha }))).tipo, "JA_CONTADO");
      const resumo = await emTx(w, (db) => resumoCota(db, E));
      assert.equal(resumo.plano, null); assert.equal(resumo.franquia.usados, 1, JSON.stringify(resumo));
    } finally {
      await w.query("RESET ROLE").catch(() => undefined); await w.query("RESET SESSION AUTHORIZATION").catch(() => undefined); await w.end();
    }

    // 4. Sensibilidade da impressão às políticas (parecer r2, P3): cada campo (expressão USING, papéis, comando, WITH CHECK e
    // permissiva/restritiva) muda o hash; nenhum estado da sequência repete um anterior.
    const tp = `public.kidmais_teste_118p_pol_${sufixo}`;
    await c.query(`CREATE TABLE ${tp} (x int)`);
    try {
      await c.query(`CREATE POLICY p ON ${tp} AS PERMISSIVE FOR SELECT TO PUBLIC USING (true)`);
      const vistos = new Set([await impressao()]);
      const mudar = async (campo: string, sql: string) => {
        await c.query(sql);
        const h = await impressao();
        assert.ok(!vistos.has(h), "impressão insensível a " + campo);
        vistos.add(h);
      };
      await mudar("polqual", `ALTER POLICY p ON ${tp} USING (x > 0)`);
      await mudar("polroles", `ALTER POLICY p ON ${tp} TO ${DONO}`);
      await mudar("polcmd", `DROP POLICY p ON ${tp}; CREATE POLICY p ON ${tp} AS PERMISSIVE FOR UPDATE TO ${DONO} USING (x > 0)`);
      await mudar("polwithcheck", `ALTER POLICY p ON ${tp} WITH CHECK (x < 10)`);
      await mudar("polpermissive", `DROP POLICY p ON ${tp}; CREATE POLICY p ON ${tp} AS RESTRICTIVE FOR UPDATE TO ${DONO} USING (x > 0) WITH CHECK (x < 10)`);
      assert.equal(vistos.size, 6);
    } finally { await c.query(`DROP TABLE IF EXISTS ${tp}`); }
    assert.equal(await dados(), linhas, "a cota não escreve em empresas nem em ia_documentos");
  } finally {
    await c.query("RESET ROLE").catch(() => undefined);
    for (const papel of [CREDENCIAL, DONO, ALHEIO]) {
      const existe = (await c.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_roles WHERE rolname = $1", [papel])).rows[0].n;
      if (existe) { await c.query(`REASSIGN OWNED BY ${papel} TO "${admin.replace(/"/g, '""')}"`); await c.query(`DROP OWNED BY ${papel}`); await c.query(`DROP ROLE ${papel}`); }
    }
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
    await c.end();
  }
});
