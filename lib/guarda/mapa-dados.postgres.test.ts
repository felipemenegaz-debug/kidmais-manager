import test from "node:test";
import assert from "node:assert/strict";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { conferirMapa, TIPOS_CONFERIDOS } from "./mapa-dados.ts";

/**
 * Guarda fase 3 (20/11/2026), PostgreSQL DESCARTÁVEL nos modelos 160 e 161 (inventário inteiro de migrations, menos a 098 como
 * os demais modelos). Teste de guarda do mapa dos dados pessoais: toda coluna de texto, binária, JSON ou de endereço IP
 * do schema public precisa estar classificada em lib/guarda/mapa-dados.ts, e o mapa não pode citar coluna que não existe.
 * Coluna nova sem classificação faz a suíte FALHAR, para que a anonimização (fase 4) não deixe dado pessoal para trás.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";

test("mapa dos dados pessoais cobre exatamente as colunas de texto/bytea/JSON/inet do schema", { skip: !opt() }, async () => {
  const c = await conectarDescartavel();
  try {
    const r = await c.query<{ tabela: string; coluna: string }>(
      `SELECT c.table_name AS tabela, c.column_name AS coluna
         FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
          AND (c.data_type = ANY($1::text[]) OR (c.data_type = 'ARRAY' AND c.udt_name = ANY($2::text[])))
        ORDER BY 1, 2`, [TIPOS_CONFERIDOS.escalares, TIPOS_CONFERIDOS.vetores]);
    assert.ok(r.rows.length > 100, `inventário lido: ${r.rows.length} colunas`);
    const { faltam, sobram } = conferirMapa(r.rows);
    // Sem a 161 no banco, o mapa já cita as duas tabelas dela: essas colunas, e só elas, sobram.
    const com161 = (await c.query("SELECT to_regclass('public.cliente_links_area') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da161 = ["area_familia_link_eventos.motivo", "area_familia_link_eventos.tipo", "cliente_links_area.motivo_revogacao", "cliente_links_area.token_hash"];
    assert.deepEqual({ faltam, sobram: sobram.sort() }, { faltam: [], sobram: com161 ? [] : da161 },
      `colunas fora do mapa (classifique em lib/guarda/mapa-dados.ts): ${JSON.stringify(faltam)}; citadas sem existir: ${JSON.stringify(sobram)}`);
  } finally { await encerrarDescartavel(c); }
});
