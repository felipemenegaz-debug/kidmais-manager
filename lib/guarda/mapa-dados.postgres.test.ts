import test from "node:test";
import assert from "node:assert/strict";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { conferirMapa, TIPOS_CONFERIDOS } from "./mapa-dados.ts";

/**
 * Guarda fase 3 (20/11/2026), PostgreSQL DESCARTÁVEL nos modelos 160, 161 e 162 (inventário inteiro de migrations, menos a 098 como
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
    // Sem a 161 ou a 162 no banco, o mapa já cita as tabelas delas: essas colunas, e só elas, sobram.
    const com161 = (await c.query("SELECT to_regclass('public.cliente_links_area') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da161 = ["area_familia_link_eventos.motivo", "area_familia_link_eventos.tipo", "cliente_links_area.motivo_revogacao", "cliente_links_area.token_hash"];
    const com162 = (await c.query("SELECT to_regclass('public.whatsapp_atendimento_origens') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da162 = ["marketing_whatsapp_protocolos.ambiente", "marketing_whatsapp_protocolos.identificadores", "marketing_whatsapp_protocolos.numero_destino",
      "marketing_whatsapp_protocolos.token_hash", "whatsapp_atendimento_origens.ambiente", "whatsapp_atendimento_origens.anuncio_id",
      "whatsapp_atendimento_origens.ctwa_clid", "whatsapp_atendimento_origens.identificadores", "whatsapp_atendimento_origens.tipo"];
    const com173 = (await c.query("SELECT to_regclass('public.whatsapp_revisoes_nome') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da173 = ["ambiente", "app_id", "decisao", "motivo", "nome", "numero", "waba_id"].map(c => "whatsapp_revisoes_nome." + c);
    // Sem a 166 (baixa automática do Pix das parcelas), as colunas de texto dela sobram.
    const com166 = (await c.query("SELECT to_regclass('public.empresa_pix_provedor') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da166 = ["empresa_pix_provedor.ambiente", "empresa_pix_provedor.conta_id", "empresa_pix_provedor.credencial_cifrada",
      "empresa_pix_provedor.credencial_iv", "empresa_pix_provedor.credencial_tag", "empresa_pix_provedor.estado", "empresa_pix_provedor.provedor",
      "empresa_pix_provedor.webhook_codigo_hash", "empresa_pix_provedor.webhook_externo_id", "empresa_pix_provedor.webhook_token_hash",
      "parcela_cobrancas_pix.copia_e_cola", "parcela_cobrancas_pix.estado", "parcela_cobrancas_pix.id_externo", "parcela_cobrancas_pix.motivo_cancelamento",
      "pix_a_conferir.estado", "pix_a_conferir.evidencias", "pix_a_conferir.resolucao", "pix_a_conferir.sugestao_pagamento_id", "pix_a_conferir.tipo",
      "pix_cobranca_vistos.tipo", "pix_cobranca_vistos.valor", "pix_provedor_eventos.estado", "pix_provedor_eventos.evento_id",
      "pix_provedor_eventos.pagamento_externo_id", "pix_provedor_eventos.provedor", "pix_provedor_eventos.tipo", "pix_provedor_rotas.codigo_hash"];
    const esperadas = [...(com166 ? [] : da166), ...(com161 ? [] : da161), ...(com162 ? [] : da162), ...(com173 ? [] : da173)].sort();
    assert.deepEqual({ faltam, sobram: sobram.sort() }, { faltam: [], sobram: esperadas },
      `colunas fora do mapa (classifique em lib/guarda/mapa-dados.ts): ${JSON.stringify(faltam)}; citadas sem existir: ${JSON.stringify(sobram)}`);
  } finally { await encerrarDescartavel(c); }
});
