import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 162 (atribuição de anúncios) — ciclo no PostgreSQL DESCARTÁVEL recriado do modelo 160: precheck, up e postcheck passam;
 * repetidos recusam sem alterar nada; down sem confirmação, com o registro ocupado ou com dados recusa; o down confirmado
 * volta ao catálogo da 160 byte a byte e o up seguinte reproduz o da 162. O postcheck recusa a 162 alterada.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (f: string) => readFileSync(`database/${f}`, "utf8");
const UP = ler("migrations/20261215_162_atribuicao_anuncios.sql"), DOWN = ler("rollback/20261215_162_atribuicao_anuncios_down.sql");
const PRE = ler("checks/20261215_162_precheck.sql"), POS = ler("checks/20261215_162_postcheck.sql");
const CONFIRMA = "SET kidmais.rollback_162 = 'remover-atribuicao-anuncios-vazia';";
const P = "public.marketing_whatsapp_protocolos", O = "public.whatsapp_atendimento_origens";
const corpo = (sql: string) => sql.replace(/^BEGIN[^;]*;/m, "").replace(/^COMMIT;/m, "");
let a: Client, b: Client;
test.before(async () => { if (!opt()) return; a = await conectarDescartavel(); b = await conectarDescartavel({ travar: false }); });
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    colunas: await q(`SELECT concat_ws(':', table_name, column_name, data_type, is_nullable, column_default) AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`),
    restricoes: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    gatilhos: await q(`SELECT pg_get_triggerdef(oid) || tgenabled::text AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
  };
}
async function recusa(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("162: ciclo completo e recusas sem efeito", { skip: !opt(), timeout: 300_000 }, async () => {
  const da160 = await catalogo();
  await recusa(POS, /162: tabela ausente/, "postcheck antes da 162");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  const da162 = await catalogo();
  await recusa(PRE, /162 já presente/, "precheck repetido");
  await recusa(UP, /162 já aplicada/, "up repetido");
  await recusa(DOWN, /confirme com SET kidmais.rollback_162/, "down sem confirmação");
  await b.query("SELECT pg_advisory_lock(hashtext('kidmais-migration'), hashtext('production:162'))");
  try { await recusa(CONFIRMA + DOWN, /registro de migrations está usando a 162/, "registro ocupado"); }
  finally { await b.query("SELECT pg_advisory_unlock(hashtext('kidmais-migration'), hashtext('production:162'))"); }
  assert.deepEqual(await catalogo(), da162);
  await a.query(CONFIRMA + DOWN);
  assert.deepEqual(await catalogo(), da160, "down volta ao catálogo da 160");
  await a.query(PRE); await a.query(UP); await a.query(POS);
  assert.deepEqual(await catalogo(), da162, "up de novo reproduz a 162");
});

test("162: precheck recusa a base fora do esperado; postcheck recusa a 162 alterada", { skip: !opt(), timeout: 300_000 }, async () => {
  const casos: Array<[string, string, string, RegExp]> = [
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.marketing_atribuicoes DROP CONSTRAINT marketing_atrib_capturada_tem_campanha", /fora do formato da 085/],
    [PRE, CONFIRMA + corpo(DOWN), "ALTER TABLE public.whatsapp_atendimento_mensagens RENAME COLUMN externa_id TO x", /coluna whatsapp_atendimento_mensagens.externa_id ausente/],
    [POS, "", `ALTER TABLE ${O} ALTER COLUMN recebida_em DROP NOT NULL`, /colunas de whatsapp_atendimento_origens divergentes/],
    [POS, "", `ALTER TABLE ${O} DROP CONSTRAINT kidmais162_origens_mensagem_uk`, /restrições de whatsapp_atendimento_origens divergentes/],
    [POS, "", `ALTER TABLE ${P} DROP CONSTRAINT kidmais162_protocolos_prazo_check`, /restrições de marketing_whatsapp_protocolos divergentes/],
    [POS, "", `ALTER TABLE ${P} ALTER COLUMN identificadores DROP DEFAULT`, /colunas de marketing_whatsapp_protocolos divergentes/],
    [POS, "", "DROP INDEX public.kidmais162_origens_empresa_idx", /índices de whatsapp_atendimento_origens divergentes/],
    [POS, "", "DROP INDEX public.kidmais162_protocolos_expira_idx", /índices de marketing_whatsapp_protocolos divergentes/],
    [POS, "", `CREATE TRIGGER x BEFORE UPDATE ON ${P} FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()`, /gatilho inesperado/],
    [POS, "", "ALTER TABLE public.marketing_atribuicoes DROP CONSTRAINT marketing_atrib_capturada_tem_campanha, ADD CONSTRAINT marketing_atrib_capturada_tem_campanha CHECK (metodo IS NOT NULL)", /fora do formato da 162/],
  ];
  for (const [check, preparo, mutacao, re] of casos) {
    await a.query("BEGIN");
    try {
      if (preparo) await a.query(preparo);
      await a.query(mutacao);
      await assert.rejects(a.query(check), (e) => re.test((e as Error).message), mutacao);
    } finally { await a.query("ROLLBACK"); }
  }
  await a.query(POS);
});

test("162: CAPTURADO sem campanha só para anúncio da Meta ou Google no WhatsApp; com dado gravado o down recusa", { skip: !opt(), timeout: 300_000 }, async () => {
  const empresa = (await a.query<{ id: string }>("SELECT id FROM empresas LIMIT 1")).rows[0]?.id;
  assert.ok(empresa, "modelo com a empresa semeada");
  const gravar = async (origem: string, canal: string | null, metodo = "CAPTURADO") => {
    const k = (await a.query<{ id: string }>(`INSERT INTO marketing_contatos (empresa_id, canal_atendimento, nome, telefone, chave_idempotencia, vinculo_cliente)
      VALUES ($1, 'WHATSAPP', 'Família sintética', '5561900001620', replace(gen_random_uuid()::text, '-', ''), 'SEM_CLIENTE') RETURNING id`, [empresa])).rows[0].id;
    return a.query(`INSERT INTO marketing_atribuicoes (empresa_id, alvo_tipo, alvo_id, contato_id, origem_codigo, canal_atendimento, metodo) VALUES ($1, 'CONTATO', $2, $2, $3, $4, $5)`, [empresa, k, origem, canal, metodo]);
  };
  for (const [origem, canal] of [["INSTAGRAM", "WHATSAPP"], ["META_ANUNCIO", "TELEFONE"], ["META_ANUNCIO", null], ["GOOGLE", "FORMULARIO_SITE"]] as const) {
    await a.query("BEGIN");
    try { await assert.rejects(gravar(origem, canal), /marketing_atrib_capturada_tem_campanha/, `${origem}/${canal}`); } finally { await a.query("ROLLBACK"); }
  }
  // HERDADO (contrato, cliente): o código anterior também não conhece META_ANUNCIO.
  for (const [origem, metodo] of [["META_ANUNCIO", "CAPTURADO"], ["GOOGLE", "CAPTURADO"], ["META_ANUNCIO", "HERDADO"]] as const) {
    await a.query("BEGIN");
    try {
      await gravar(origem, "WHATSAPP", metodo);
      await assert.rejects(a.query(CONFIRMA + corpo(DOWN)), /há origem capturada sem campanha ou anúncio da Meta no histórico/, `${origem}/${metodo}`);
    } finally { await a.query("ROLLBACK"); }
  }
});
