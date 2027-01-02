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
    // Sem a 167 (equipe da festa), as quatro tabelas dela sobram.
    const com167 = (await c.query("SELECT to_regclass('public.prestadores') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da167 = ["festa_designacoes.motivo_fim", "festa_equipe_eventos.dados", "festa_equipe_eventos.payload_hash", "festa_equipe_eventos.tipo",
      "festa_equipe_eventos.valores", "festa_vagas.encerrada_motivo", "festa_vagas.funcao", "festa_vagas.tarefas", "prestadores.funcoes",
      "prestadores.nome", "prestadores.telefone", "prestadores.tipo"];
    // Sem a 168 (convites da equipe), as quatro tabelas dela sobram.
    const com168 = (await c.query("SELECT to_regclass('public.festa_vaga_ofertas') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da168 = ["festa_equipe_convite_eventos.dados", "festa_equipe_convite_eventos.origem", "festa_equipe_convite_eventos.payload_hash",
      "festa_equipe_convite_eventos.tipo", "festa_equipe_convite_eventos.valores", "festa_vaga_aceites.origem", "festa_vaga_aceites.termos",
      "festa_vaga_aceites.termos_hash", "festa_vaga_ofertas.conflitos_autorizados", "festa_vaga_ofertas.estado", "festa_vaga_ofertas.motivo_fim", "festa_vaga_ofertas.termos",
      "festa_vaga_ofertas.termos_hash", "festa_vaga_ofertas.token_hash", "festa_vaga_reservas.termos_hash"];
    // Sem a 169 (regra de equipe por pacote), as colunas de texto dela sobram.
    const com169 = (await c.query("SELECT to_regclass('public.equipe_regra_funcoes') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da169 = ["equipe_regra_funcoes.chave", "equipe_regra_funcoes.rotulo"];
    // Sem a 166 (baixa automática do Pix; entra no modelo 170 pela ordem de chegada), as colunas de texto dela sobram.
    const com166 = (await c.query("SELECT to_regclass('public.empresa_pix_provedor') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da166 = ["empresa_pix_provedor.ambiente", "empresa_pix_provedor.conta_id", "empresa_pix_provedor.credencial_cifrada",
      "empresa_pix_provedor.credencial_iv", "empresa_pix_provedor.credencial_tag", "empresa_pix_provedor.estado", "empresa_pix_provedor.provedor",
      "empresa_pix_provedor.webhook_codigo_hash", "empresa_pix_provedor.webhook_externo_id", "empresa_pix_provedor.webhook_token_hash",
      "parcela_cobrancas_pix.copia_e_cola", "parcela_cobrancas_pix.estado", "parcela_cobrancas_pix.id_externo", "parcela_cobrancas_pix.motivo_cancelamento",
      "pix_a_conferir.estado", "pix_a_conferir.evidencias", "pix_a_conferir.resolucao", "pix_a_conferir.sugestao_pagamento_id", "pix_a_conferir.tipo",
      "pix_cobranca_vistos.tipo", "pix_cobranca_vistos.valor", "pix_provedor_eventos.estado", "pix_provedor_eventos.evento_id",
      "pix_provedor_eventos.pagamento_externo_id", "pix_provedor_eventos.provedor", "pix_provedor_eventos.tipo", "pix_provedor_rotas.codigo_hash"];
    // Sem a 172 (fornecedores da festa), as três tabelas dela sobram.
    const com172 = (await c.query("SELECT to_regclass('public.fornecedores') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da172 = ["festa_fornecimentos.item", "festa_fornecimentos.observacao", "festa_fornecimentos.situacao", "fornecedor_eventos.dados",
      "fornecedor_eventos.payload_hash", "fornecedor_eventos.tipo", "fornecedor_eventos.valores", "fornecedores.email", "fornecedores.nome",
      "fornecedores.observacoes", "fornecedores.servicos", "fornecedores.telefone"];
    // Sem a 171 (aplicativo do freelancer), as colunas de texto dela sobram.
    const com171 = (await c.query("SELECT to_regclass('public.equipe_pessoas') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da171 = ["equipe_app_eventos.dados", "equipe_app_eventos.origem", "equipe_app_eventos.tipo", "equipe_app_links.motivo_fim",
      "equipe_app_links.token_hash", "equipe_app_sessoes.motivo_fim", "equipe_app_sessoes.token_hash", "equipe_pessoa_vinculos.motivo_fim",
      "equipe_pessoas.cpf", "equipe_pessoas.email", "equipe_pessoas.nome", "equipe_pessoas.privacidade_versao", "equipe_pessoas.responsavel_nome",
      "equipe_pessoas.responsavel_telefone", "equipe_pessoas.telefone", "equipe_pessoas.termos_versao"];
    const com173 = (await c.query("SELECT to_regclass('public.whatsapp_revisoes_nome') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da173 = ["ambiente", "app_id", "decisao", "motivo", "nome", "numero", "waba_id"].map(c => "whatsapp_revisoes_nome." + c);
    // Sem a 178 (cadastro pelo aplicativo), as três tabelas dela sobram.
    const com178 = (await c.query("SELECT to_regclass('public.equipe_cadastro_pedidos') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da178 = ["equipe_cadastro_codigos.codigo", ...["estado", "funcoes", "nome", "privacidade_versao", "telefone"].map((k) => `equipe_cadastro_pedidos.${k}`),
      ...["bairro", "cep", "cidade", "complemento", "logradouro", "numero", "uf"].map((k) => `equipe_pessoa_enderecos.${k}`)];
    // Sem a 180 (histórico e nota), as duas tabelas com texto dela sobram.
    const com180 = (await c.query("SELECT to_regclass('public.equipe_escala_fatos') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da180 = [...["contestacao", "lado", "observacao", "resposta", "tipo"].map((k) => `equipe_escala_fatos.${k}`), ...["acao", "lado", "texto", "tipo"].map((k) => `equipe_escala_fato_eventos.${k}`)];
    // Sem a 186 (orçamento com opções), o nome da opção sobra.
    const com186 = (await c.query("SELECT to_regclass('public.proposta_fechamento_opcoes') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da186 = ["proposta_fechamento_opcoes.nome"];
    // Sem a 187 (porta da festa), as três tabelas com texto dela sobram.
    const com187 = (await c.query("SELECT to_regclass('public.festa_chegadas') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da187 = [...["motivo", "nome", "pedido_hash", "resposta_codigo", "tipo"].map((k) => `festa_chegadas.${k}`), "festa_porta_regras.limite_tipo", "festa_porta_regras.origem", "porta_regras_empresa.limite_tipo"];
    // Sem a 188 (pausas dos lembretes), a tabela com texto dela sobra.
    const com188 = (await c.query("SELECT to_regclass('public.lembrete_pausas') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da188 = ["lembrete_pausas.alcance", "lembrete_pausas.tipo"];
    // Sem a 189 (visitas), as três tabelas com texto dela sobram.
    const com189 = (await c.query("SELECT to_regclass('public.visitas') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da189 = ["visita_configuracoes.codigo_convite", "visita_configuracoes.recado", "visita_configuracoes.tipo", "visita_links.token_hash", ...["chave_hash", "encerrada_por", "nova_por", "origem", "pedido_hash", "recado", "resultado", "situacao", "tipo"].map((k) => `visitas.${k}`)];
    const com190 = (await c.query("SELECT to_regclass('public.festa_conferencias') IS NOT NULL AS ok")).rows[0].ok as boolean;
    const da190 = ["cancelada_motivo", "contagem", "decisao", "motivo", "pedido_hash"].map((k) => `festa_conferencias.${k}`);
    const esperadas = [...(com190 ? [] : da190), ...(com189 ? [] : da189), ...(com188 ? [] : da188), ...(com187 ? [] : da187), ...(com186 ? [] : da186), ...(com180 ? [] : da180), ...(com178 ? [] : da178), ...(com161 ? [] : da161), ...(com162 ? [] : da162), ...(com166 ? [] : da166), ...(com167 ? [] : da167), ...(com168 ? [] : da168), ...(com169 ? [] : da169), ...(com171 ? [] : da171), ...(com172 ? [] : da172), ...(com173 ? [] : da173)].sort();
    assert.deepEqual({ faltam, sobram: sobram.sort() }, { faltam: [], sobram: esperadas },
      `colunas fora do mapa (classifique em lib/guarda/mapa-dados.ts): ${JSON.stringify(faltam)}; citadas sem existir: ${JSON.stringify(sobram)}`);
  } finally { await encerrarDescartavel(c); }
});
