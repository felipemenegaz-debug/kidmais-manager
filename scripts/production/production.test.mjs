import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import * as database from './check-database-target.mjs';
import * as envCheck from './check-env.mjs';
import * as migrations from './check-migrations.mjs';
import * as smoke from './smoke-test.mjs';
import { aggregate, gates, handoffReports } from './go-no-go.mjs';
import fs from 'node:fs';
function fixture() {
  return { NODE_ENV: 'production', NODE_VERSION: '22.23.2', KIDMAIS_DEPLOY_ENV: 'production', DATABASE_URL: 'postgresql://synthetic:FAKE_PASSWORD@database.example/kidmais_production', DATABASE_POOL_MAX: '10', DATABASE_CONNECTION_TIMEOUT_MS: '5000', DATABASE_IDLE_TIMEOUT_MS: '30000', DATABASE_SSL: 'true', DATABASE_SSL_REJECT_UNAUTHORIZED: 'true', CONTRATO_ACEITE_DEV_ENABLED: 'false', ADMIN_AUTH_ORIGIN: 'https://admin.example', ADMIN_AUTH_SECRET: 'SYNTHETIC_ADMIN_VALUE_'.repeat(3), IDENTIDADE_OTP_PEPPER: 'SYNTHETIC_PEPPER_VALUE', WHATSAPP_CREDENTIAL_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), WHATSAPP_CREDENTIAL_KEY_VERSION: '1', META_APP_SECRET: 'SYNTHETIC_META_SECRET', WHATSAPP_CLOUD_ACCESS_TOKEN: 'SYNTHETIC_TOKEN' };
}
function internalFixture() {
  return { ...fixture(), DATABASE_URL: 'postgresql://synthetic:FAKE_PASSWORD@dpg-' + 'a'.repeat(20) + '-a/kidmais_production', DATABASE_SSL_REJECT_UNAUTHORIZED: 'false' };
}
function run(file, env, args = ['--json']) {
  return spawnSync(process.execPath, [path.join(import.meta.dirname, file + '.mjs'), ...args], { encoding: 'utf8', env: { ...env, SystemRoot: process.env.SystemRoot, PATH: process.env.PATH } });
}
const ready = { ok: true, status: 'ready', components: { database: 'ready', festa: 'ready', otp: 'ready' } };
for (const suffix of ['db.example/kidmais_staging', 'db.example/kidmais-staging', 'db.example/kidmais_manager', 'localhost/kidmais_production', '127.0.0.1/kidmais_production', '127.2.3.4/kidmais_production', '[::1]/kidmais_production', 'localhost./kidmais_production']) {
  test('production refuses ' + suffix, async () => {
    const env = { ...fixture(), DATABASE_URL: 'postgresql://synthetic:FAKE_PASSWORD@' + suffix };
    assert.ok((await database.check(env, { connect: true })).blockers.length);
    assert.equal(run('check-database-target', env).status, 1);
  });
}
test('staging refuses production and protected local database', () => {
  for (const name of ['kidmais_production', 'kidmais-production', 'kidmais_manager']) assert.ok(database.target({ ...fixture(), KIDMAIS_DEPLOY_ENV: 'staging', DATABASE_URL: 'postgres://synthetic:FAKE@db.example/' + name }).blockers.length);
});
test('malformed URLs and connection overrides fail safely', () => {
  for (const value of ['FAKE_TOKEN', 'http://user:pass@db.example/db', 'postgres://user:pass@db.example/%ZZ', fixture().DATABASE_URL + '?host=localhost', fixture().DATABASE_URL + '#FAKE_TOKEN']) {
    const r = run('check-database-target', { ...fixture(), DATABASE_URL: value });
    assert.equal(r.status, 1); assert.equal(JSON.parse(r.stdout).ok, false); assert.ok(!r.stdout.includes(value));
  }
});
test('required environment and production policies', () => {
  assert.deepEqual(envCheck.check(fixture()).blockers, []);
  for (const key of Object.keys(fixture()).filter(x => !['META_APP_SECRET', 'WHATSAPP_CLOUD_ACCESS_TOKEN'].includes(x))) {
    const env = fixture(); delete env[key]; assert.equal(envCheck.check(env).status, 'UNKNOWN', key);
  }
  for (const change of [{ KIDMAIS_STAGING_OTP_DISABLED: 'SIM' }, { DATABASE_SSL: 'false' }, { CONTRATO_ACEITE_DEV_ENABLED: 'true' }, { WHATSAPP_CREDENTIAL_ENCRYPTION_KEY: 'invalid' }]) assert.ok(envCheck.check({ ...fixture(), ...change }).blockers.length);
  // FESTA_ENABLED foi removida em 10/12/2026 e ainda pode estar definida no Render: presente ou ausente, não pesa.
  for (const valor of ['true', 'false', '']) assert.deepEqual(envCheck.check({ ...fixture(), FESTA_ENABLED: valor }), envCheck.check(fixture()), valor);
});
test('all CLI JSON and text outputs exclude synthetic secrets', () => {
  const env = fixture();
  for (const file of ['check-env', 'check-database-target', 'check-migrations', 'smoke-test', 'go-no-go']) {
    for (const args of [[], ['--json']]) {
      const r = run(file, env, args);
      assert.equal(r.stderr, '');
      if (args.length) assert.equal(JSON.parse(r.stdout).schemaVersion, 2);
      for (const key of ['DATABASE_URL', 'ADMIN_AUTH_SECRET', 'IDENTIDADE_OTP_PEPPER', 'WHATSAPP_CREDENTIAL_ENCRYPTION_KEY', 'META_APP_SECRET', 'WHATSAPP_CLOUD_ACCESS_TOKEN']) assert.ok(!r.stdout.includes(env[key]), file + ':' + key);
      assert.ok(!r.stdout.includes('FAKE_PASSWORD'));
    }
  }
});
test('unknown/duplicate arguments fail with JSON and no echoed argument', () => {
  for (const args of [['--json', '--token=SYNTHETIC_TOKEN'], ['--json', '--json'], ['--json', '--connect=false']]) {
    const r = run('check-database-target', fixture(), args); assert.equal(r.status, 1); assert.equal(JSON.parse(r.stdout).ok, false); assert.ok(!r.stdout.includes('SYNTHETIC_TOKEN'));
  }
});
test('staging degraded requires explicit disabled OTP', () => {
  const env = { ...fixture(), KIDMAIS_DEPLOY_ENV: 'staging', IDENTIDADE_OTP_PROVIDER: 'disabled', KIDMAIS_STAGING_OTP_DISABLED: 'SIM', DATABASE_URL: 'postgres://synthetic:FAKE@db.example/kidmais_staging' };
  const body = { ...ready, status: 'degraded', components: { ...ready.components, otp: 'unavailable' } };
  assert.deepEqual(envCheck.check(env).blockers, []);
  assert.deepEqual(smoke.evaluate(env, 200, body).blockers, []);
  delete env.KIDMAIS_STAGING_OTP_DISABLED;
  assert.ok(smoke.evaluate(env, 200, body).blockers.length);
});

test('staging Gupshup disabled by default or explicit gates accepts coherent degraded health', () => {
  const env = { ...fixture(), KIDMAIS_DEPLOY_ENV: 'staging', IDENTIDADE_OTP_PROVIDER: 'gupshup' };
  const body = { ...ready, status: 'degraded', components: { ...ready.components, otp: 'unavailable' }, otp: { provider: 'gupshup', configured: true, enabled: false, reason: 'staging_disabled' } };
  for (const gates of [{}, { GUPSHUP_OTP_ENABLED: 'false' }, { GUPSHUP_OTP_ENABLED: 'true', KIDMAIS_STAGING_OTP_DISABLED: 'SIM' }]) {
    const result = smoke.evaluate({ ...env, ...gates }, 200, body);
    assert.deepEqual(result.blockers, []);
    assert.ok(result.pending.includes('STAGING_OTP_DISABLED_EXPECTED'));
    assert.ok(result.pending.includes('HEALTH_DOES_NOT_PROVE_WHATSAPP_DELIVERY'));
    assert.equal(result.evidence[0].otpReady, false);
  }
});

test('staging Gupshup degraded requires blocked configuration and matching health metadata', () => {
  const env = { ...fixture(), KIDMAIS_DEPLOY_ENV: 'staging', IDENTIDADE_OTP_PROVIDER: 'gupshup', GUPSHUP_OTP_ENABLED: 'false' };
  const body = { ...ready, status: 'degraded', components: { ...ready.components, otp: 'unavailable' }, otp: { provider: 'gupshup', configured: true, enabled: false, reason: 'staging_disabled' } };
  for (const otp of [undefined, {}, { ...body.otp, provider: 'disabled' }, { ...body.otp, configured: false }, { ...body.otp, enabled: true }, { ...body.otp, reason: 'provider_failed' }]) {
    const result = smoke.evaluate(env, 200, { ...body, otp });
    assert.ok(result.blockers.includes('STAGING_DEGRADED_NOT_AUTHORIZED'));
    assert.ok(!result.pending.includes('STAGING_OTP_DISABLED_EXPECTED'));
  }
  for (const gates of [{ GUPSHUP_OTP_ENABLED: 'true' }, { GUPSHUP_OTP_ENABLED: '' }, { GUPSHUP_OTP_ENABLED: 'FALSE', KIDMAIS_STAGING_OTP_DISABLED: 'SIM' }]) {
    assert.ok(smoke.evaluate({ ...env, ...gates }, 200, body).blockers.includes('STAGING_DEGRADED_NOT_AUTHORIZED'));
  }
  const production = smoke.evaluate({ ...env, KIDMAIS_DEPLOY_ENV: 'production' }, 200, body);
  assert.ok(!production.pending.includes('STAGING_OTP_DISABLED_EXPECTED'));
  assert.ok(production.pending.includes('OTP_UNAVAILABLE'));
  assert.ok(smoke.evaluate(env, 503, body).blockers.includes('HEALTH_HTTP_NOT_200'));
});
test('database/festa failures and actual 503 block', () => {
  for (const name of ['database', 'festa']) assert.ok(smoke.evaluate(fixture(), 200, { ...ready, components: { ...ready.components, [name]: 'unavailable' } }).blockers.length);
  assert.ok(smoke.evaluate(fixture(), 503, { ok: false, status: 'unavailable' }).blockers.includes('HEALTH_HTTP_NOT_200'));
});
test('smoke mocked transport: GET, redirect refusal, invalid JSON, oversized body', async () => {
  const opts = { 'base-url': 'https://admin.example' };
  const r = await smoke.check(fixture(), opts, async (url, options) => { assert.equal(url.pathname, '/api/health'); assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error'); return new Response(JSON.stringify(ready)); });
  assert.deepEqual(r.blockers, []);
  for (const content of ['SYNTHETIC_TOKEN', 'x'.repeat(65537)]) assert.equal((await smoke.check(fixture(), opts, async () => new Response(content))).status, 'UNKNOWN');
  for (const url of ['http://admin.example', 'https://user:FAKE@admin.example', 'https://admin.example/?token=FAKE']) assert.equal((await smoke.check(fixture(), { 'base-url': url }, () => { throw new Error('must not fetch'); })).status, 'FAIL_VERIFIED');
});
test('inventory excludes rollback and never claims applied state', async () => {
  const r = await migrations.check({}); assert.deepEqual(r.blockers, []); assert.equal(r.evidence[0].appliedState, 'unknown'); assert.equal(r.evidence[0].latest, '20261231_190_festa_conferencias.sql'); assert.ok(!r.evidence[0].migrations.some(x => x.includes('999') || x.endsWith('_down.sql')));
  assert.deepEqual(r.evidence[0].migrations.filter(x => Number.parseInt(x.split('_')[1], 10) > 19), [
    '20260923_021_catalogo_configuravel_estrutura.sql', '20260923_022_catalogo_itens_iniciais.sql',
    '20260923_023_adicionais_por_pacote.sql', '20260923_024_taxa_rolha_versionada.sql', '20260923_025_extras_unitarios_pizza.sql',
    '20260925_026_perfil_empresa_estrutura.sql',
    '20260925_027_perfil_empresa_cadastro.sql',
    '20260925_028_perfil_empresa_revisao_aplicacao.sql',
    '20260926_029_fechamento_pacote_snapshot.sql',
    '20260926_030_preco_utilizado.sql',
    '20260926_031_empresas_comercial.sql',
    '20260926_032_pacote_revisao.sql',
    '20260926_033_tabela_preco_publicacao.sql',
    '20260926_034_integridade_tenant_comercial.sql',
    '20260926_035_publicacao_tabela_invariantes.sql',
    '20260926_036_empresa_pai_imutavel.sql',
    '20260926_037_publicacao_concorrencia.sql',
    '20260926_038_integridade_tenant_atomica.sql',
    '20260926_039_publicacao_serial_completa.sql',
    '20260926_040_integridade_sem_excecao_nominal.sql',
    '20260926_041_revisao_mesmo_tenant.sql',
    '20260926_042_reativacao_faixa_publicada.sql',
    '20260926_043_estrutura_tenant.sql',
    '20260926_044_ciclo_empresa.sql',
    '20260926_045_ciclo_membership.sql',
    '20260926_046_kidmais_legado_controlado.sql',
    '20260926_047_escopo_comercial_tabela.sql',
    '20260927_048_supersessao_tabela_publicada.sql',
    '20260927_049_publicacao_insert_e_trava.sql',
    '20260927_050_item_sem_categoria.sql',
    '20260927_051_snapshot_item_especifico.sql',
    '20260927_052_financeiro_gerencial.sql',
    '20260928_053_integridade_tenant_fechamento.sql',
    '20260928_054_empresa_id_clientes_fechamentos.sql',
    '20260928_055a_inteligencia_uso.sql',
    '20260928_055b_inteligencia_operacoes.sql',
    '20260928_055c_inteligencia_documentos.sql',
    '20260928_055d_inteligencia_importacoes.sql',
    '20260929_056_membership_papel_festa_tenant.sql',
    '20260929_057_assinatura_contrato_empresa.sql',
    '20260929_058_inteligencia_skills.sql',
    '20261001_059_operacional_parametros_consumo.sql',
    '20261001_060_whatsapp_atendimento.sql',
    '20261002_061_contratos_importados_integracao.sql',
    '20261002_062_agenda_empresa_unidade.sql',
    '20261004_063_painel_desenvolvedor.sql',
    '20261004_065_whatsapp_nome_perfil.sql',
    '20261006_064_reimportacao_apos_cancelamento.sql',
    '20261006_066_pix_recebimento_empresa.sql',
    '20261006_067_modelo_comercial_empresa.sql',
    '20261007_068_cobranca_assinatura.sql',
    '20261007_069_cadastro_publico.sql',
    '20261007_070_adicionais_do_buffet.sql',
    '20261007_071_importacoes_comerciais.sql',
    '20261007_072_modelos_contrato_empresa.sql',
    '20261008_073_convites.sql',
    '20261009_074_convite_familias.sql',
    '20261009_074a_planos_comerciais.sql',
    '20261009_075_renovacao_fundador.sql',
    '20261010_076_cpf_por_empresa.sql',
    '20261010_077_regras_pagamento_empresa.sql',
    '20261010_078_catalogo_buffet_por_empresa.sql',
    '20261011_079_convite_recuperacao_manual.sql',
    '20261011_080_whatsapp_mensagens_prontas.sql',
    '20261011_081_whatsapp_prontas_midia.sql',
    '20261011_082_wall_e_atendimento.sql',
    '20261016_083_whatsapp_conexao_empresa.sql',
    '20261018_084_convite_geracao_pendencias.sql',
    '20261018_085_marketing_base.sql',
    '20261018_086_marketing_automacoes.sql',
    '20261019_087_assinatura_avisos.sql',
    '20261021_088_convite_ia_autorizacoes.sql',
    '20261021_089_assinatura_encerramentos.sql',
    '20261022_090_campanha_fundador.sql',
    '20261022_091_documento_fiscal_contratante.sql',
    '20261022_092_precos_por_quantidade.sql',
    '20261022_093_agenda_configuracao_unidade.sql',
    '20261022_094_agenda_capacidade.sql',
    '20261022_095_ia_creditos.sql',
    '20261022_096_comprovante_contratacao.sql',
    '20261023_097_assinatura_arrependimentos.sql',
    '20261023_098_saloes_combinados.sql',
    '20261024_099_convites_avulsos.sql',
    '20261025_100_agenda_um_salao.sql',
    '20261025_102_saloes_apresentacao.sql',
    '20261025_103_adicionais_servicos.sql',
    '20261027_104_revisao_hash_salao.sql',
    '20261027_105_mcp_assinaturas.sql',
    '20261027_106_salao_preferido.sql',
    '20261028_107_reparo_deriva_agenda.sql',
    '20261028_108_saloes_combinados.sql',
    '20261029_109_renovacao_substituta.sql',
    '20261030_110_satisfacao_pesquisa.sql',
    '20261031_111_satisfacao_links_auditoria.sql',
    '20261031_114_trava_configuracao_gatilhos.sql',
    '20261101_112_clientes_pessoa_juridica.sql',
    '20261103_115_fechamentos_empresa_data.sql',
    '20261103_116_franquias_ciclo.sql',
    '20261104_117_atendimento_multiempresa.sql',
    '20261104_118_importacao_cotas.sql',
    '20261109_120_financeiro_movimentos.sql',
    '20261109_121_financeiro_abertura.sql',
    '20261114_122_oportunidades.sql',
    '20261114_123_area_familia.sql',
    '20261115_124_assinatura_papel_cliente.sql',
    '20261115_125_area_familia_acoes.sql',
    '20261118_126_mcp_escopo_clientes.sql',
    '20261119_127_marketing_saidas_contato.sql',
    '20261120_128_dados_fora_do_disco.sql',
    '20261120_130_pre_reserva_manual.sql',
    '20261120_131_pre_reserva_agenda.sql',
    '20261121_129_registro_migrations.sql',
    '20261123_132_walle_oportunidades.sql',
    '20261123_133_ocupacoes_por_empresa.sql',
    '20261123_134_empresas_uso.sql',
    '20261123_135_whatsapp_consumo_mensal.sql',
    '20261124_136_campanha_destino_externo.sql',
    '20261129_144_whatsapp_audio_transcrito.sql',
    '20261130_138_unidades_liberacao.sql',
    '20261130_139_unidades_regime.sql',
    '20261130_140_unidades_composicao.sql',
    '20261130_143_ajuste_inicio_depois.sql',
    '20261201_145_pre_reserva_comprovantes.sql',
    '20261202_147_meta_capi.sql', '20261202_148_mcp_followup.sql', '20261203_149_aceite_convite_gestao.sql',
    '20261203_150_bloqueio_so_principal.sql',
    '20261205_151_fechamento_negociado.sql',
    '20261206_152_meta_capi_fbc.sql',
    '20261207_146_reserva_ao_liberar.sql',
    '20261207_153_promocoes_pagamento.sql',
    '20261208_154_promocoes_pacote.sql',
    '20261208_155_pagina_embutida_origens.sql',
    '20261208_156_area_familia_varias_festas.sql',
    '20261210_157_importacao_eliminacao.sql',
    '20261210_158_importacao_concluida_eliminacao.sql',
    '20261212_159_triagem_oportunidades.sql',
    '20261213_160_lembrete_aniversario.sql',
    '20261214_161_area_familia_link_cliente.sql',
    '20261215_162_atribuicao_anuncios.sql',
    '20261216_163_ocupa_por_festa.sql',
    '20261216_164_contrato_com_assinaturas.sql',
    '20261216_165_ordem_juncoes_formalizacao.sql',
    '20261216_166_pix_parcela_provedor.sql',
    '20261217_167_equipe_festa.sql',
    '20261218_168_equipe_convites.sql',
    '20261219_169_equipe_regras.sql',
    '20261221_170_equipe_sugestao_aplicada.sql',
    '20261221_172_fornecedores_festa.sql',
    '20261222_171_equipe_app_freelancer.sql',
    '20261222_173_whatsapp_nome.sql',
    '20261222_175_equipe_chamada.sql',
    '20261222_176_prazo_quitacao_pix.sql',
    '20261222_177_pix_soma_dia.sql',
    '20261222_178_equipe_cadastro_app.sql',
    '20261222_180_equipe_historico_nota.sql',
    '20261223_181_equipe_convite_pela_conta.sql',
    '20261224_182_equipe_vaga_minuto_exato.sql',
    '20261224_183_equipe_app_excluir_conta.sql',
    '20261225_185_equipe_limpeza_sem_autor.sql',
    '20261229_186_proposta_opcoes.sql',
    '20261229_187_porta_festa.sql', '20261230_188_lembretes_pausas.sql',
    '20261230_189_visitas.sql',
    '20261231_190_festa_conferencias.sql',
  ]);
  assert.deepEqual(r.evidence[0].deliberatelyAbsent, [{ id: '020', reason: 'FOUNDATION_SAAS_SEPARATE_BRANCH_NOT_REQUIRED_BY_CATALOG' }]);
  // 055a–d são reconhecidas, mas o inventário nunca afirma aplicação e marca a autorização explícita.
    '20261222_175_equipe_chamada.sql',
  assert.deepEqual(r.evidence[0].requiresExplicitAuthorization, ['20260928_055a_inteligencia_uso.sql', '20260928_055b_inteligencia_operacoes.sql', '20260928_055c_inteligencia_documentos.sql', '20260928_055d_inteligencia_importacoes.sql', '20260929_056_membership_papel_festa_tenant.sql', '20260929_057_assinatura_contrato_empresa.sql', '20260929_058_inteligencia_skills.sql', '20261001_059_operacional_parametros_consumo.sql', '20261001_060_whatsapp_atendimento.sql', '20261002_061_contratos_importados_integracao.sql', '20261002_062_agenda_empresa_unidade.sql', '20261004_063_painel_desenvolvedor.sql', '20261004_065_whatsapp_nome_perfil.sql', '20261006_064_reimportacao_apos_cancelamento.sql', '20261006_066_pix_recebimento_empresa.sql', '20261006_067_modelo_comercial_empresa.sql', '20261007_068_cobranca_assinatura.sql', '20261007_069_cadastro_publico.sql', '20261007_070_adicionais_do_buffet.sql', '20261007_071_importacoes_comerciais.sql', '20261007_072_modelos_contrato_empresa.sql', '20261008_073_convites.sql', '20261009_074_convite_familias.sql', '20261009_074a_planos_comerciais.sql', '20261009_075_renovacao_fundador.sql', '20261010_076_cpf_por_empresa.sql', '20261010_077_regras_pagamento_empresa.sql', '20261010_078_catalogo_buffet_por_empresa.sql', '20261011_079_convite_recuperacao_manual.sql', '20261011_080_whatsapp_mensagens_prontas.sql', '20261011_081_whatsapp_prontas_midia.sql', '20261011_082_wall_e_atendimento.sql', '20261016_083_whatsapp_conexao_empresa.sql', '20261018_084_convite_geracao_pendencias.sql', '20261018_085_marketing_base.sql', '20261018_086_marketing_automacoes.sql', '20261019_087_assinatura_avisos.sql', '20261021_088_convite_ia_autorizacoes.sql', '20261021_089_assinatura_encerramentos.sql', '20261022_090_campanha_fundador.sql', '20261022_091_documento_fiscal_contratante.sql', '20261022_092_precos_por_quantidade.sql', '20261022_093_agenda_configuracao_unidade.sql', '20261022_094_agenda_capacidade.sql', '20261022_095_ia_creditos.sql', '20261022_096_comprovante_contratacao.sql', '20261023_097_assinatura_arrependimentos.sql', '20261023_098_saloes_combinados.sql', '20261024_099_convites_avulsos.sql', '20261025_100_agenda_um_salao.sql', '20261025_102_saloes_apresentacao.sql', '20261025_103_adicionais_servicos.sql', '20261027_104_revisao_hash_salao.sql', '20261027_105_mcp_assinaturas.sql', '20261027_106_salao_preferido.sql', '20261028_107_reparo_deriva_agenda.sql', '20261028_108_saloes_combinados.sql', '20261029_109_renovacao_substituta.sql', '20261030_110_satisfacao_pesquisa.sql', '20261031_111_satisfacao_links_auditoria.sql', '20261031_114_trava_configuracao_gatilhos.sql', '20261101_112_clientes_pessoa_juridica.sql', '20261103_115_fechamentos_empresa_data.sql', '20261103_116_franquias_ciclo.sql', '20261104_117_atendimento_multiempresa.sql', '20261104_118_importacao_cotas.sql', '20261109_120_financeiro_movimentos.sql', '20261109_121_financeiro_abertura.sql', '20261114_122_oportunidades.sql', '20261114_123_area_familia.sql', '20261115_124_assinatura_papel_cliente.sql', '20261115_125_area_familia_acoes.sql', '20261118_126_mcp_escopo_clientes.sql', '20261119_127_marketing_saidas_contato.sql', '20261120_128_dados_fora_do_disco.sql', '20261120_130_pre_reserva_manual.sql', '20261120_131_pre_reserva_agenda.sql', '20261121_129_registro_migrations.sql', '20261123_132_walle_oportunidades.sql', '20261123_133_ocupacoes_por_empresa.sql', '20261123_134_empresas_uso.sql', '20261123_135_whatsapp_consumo_mensal.sql', '20261124_136_campanha_destino_externo.sql', '20261129_144_whatsapp_audio_transcrito.sql', '20261130_138_unidades_liberacao.sql', '20261130_139_unidades_regime.sql', '20261130_140_unidades_composicao.sql', '20261130_143_ajuste_inicio_depois.sql', '20261201_145_pre_reserva_comprovantes.sql', '20261202_147_meta_capi.sql', '20261202_148_mcp_followup.sql', '20261203_149_aceite_convite_gestao.sql', '20261203_150_bloqueio_so_principal.sql', '20261205_151_fechamento_negociado.sql', '20261206_152_meta_capi_fbc.sql', '20261207_146_reserva_ao_liberar.sql', '20261207_153_promocoes_pagamento.sql', '20261208_154_promocoes_pacote.sql', '20261208_155_pagina_embutida_origens.sql', '20261208_156_area_familia_varias_festas.sql', '20261210_157_importacao_eliminacao.sql', '20261210_158_importacao_concluida_eliminacao.sql', '20261212_159_triagem_oportunidades.sql', '20261213_160_lembrete_aniversario.sql', '20261214_161_area_familia_link_cliente.sql', '20261215_162_atribuicao_anuncios.sql', '20261216_163_ocupa_por_festa.sql', '20261216_164_contrato_com_assinaturas.sql', '20261216_165_ordem_juncoes_formalizacao.sql', '20261216_166_pix_parcela_provedor.sql', '20261217_167_equipe_festa.sql', '20261218_168_equipe_convites.sql', '20261219_169_equipe_regras.sql', '20261221_170_equipe_sugestao_aplicada.sql', '20261221_172_fornecedores_festa.sql', '20261222_171_equipe_app_freelancer.sql', '20261222_173_whatsapp_nome.sql', '20261222_175_equipe_chamada.sql', '20261222_176_prazo_quitacao_pix.sql', '20261222_177_pix_soma_dia.sql', '20261222_178_equipe_cadastro_app.sql', '20261222_180_equipe_historico_nota.sql', '20261223_181_equipe_convite_pela_conta.sql', '20261224_182_equipe_vaga_minuto_exato.sql', '20261224_183_equipe_app_excluir_conta.sql', '20261225_185_equipe_limpeza_sem_autor.sql', '20261229_186_proposta_opcoes.sql', '20261229_187_porta_festa.sql', '20261230_188_lembretes_pausas.sql', '20261230_189_visitas.sql', '20261231_190_festa_conferencias.sql']);
  assert.ok(r.pending.includes('055A_D_NOT_APPLIED_REQUIRE_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('147_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('152_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('153_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('146_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('154_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('156_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('056_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('057_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('058_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('059_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('060_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('061_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('062_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('063_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('064_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('065_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('066_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('067_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('068_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('069_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('070_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('071_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('072_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  assert.ok(r.pending.includes('073_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
  // 076–079: aplicação em staging só registrada em evidências datadas; para produção seguem pendentes de autorização
  // explícita. 080–082 (atendimento) nunca aplicadas em banco remoto segundo os registros desta linha.
  for (const id of ['074', '074A', '075', '076', '077', '078', '080', '081', '082', '083', '084', '085', '086', '087', '088', '089', '090', '091', '095', '096', '097']) assert.ok(r.pending.includes(id + '_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'), id);
  // 124 (achado do Astra): a migration nova aparece no inventário, na autorização explícita E nas pendências operacionais.
  const no124 = (lista) => lista.some((x) => x.split('_')[1] === '124');
  assert.ok(no124(r.evidence[0].migrations) && no124(r.evidence[0].requiresExplicitAuthorization), '124 no inventário e na autorização');
  assert.ok(r.pending.includes('124_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'), '124 nas pendências');
  assert.ok(r.pending.includes('079_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));
});

const root = path.resolve(import.meta.dirname, '../..');
test('D4: the inventory mirrors database/migrations exactly (only the 999 down excluded); every rollback stays out', () => {
  const dir = path.join(root, 'database/migrations');
  const repo = fs.readdirSync(dir).filter(x => x !== '20260907_999_crm_core_down.sql').sort();
  assert.deepEqual([...migrations.approvedFiles].sort(), repo, 'every legitimate up migration is recognized; nothing extra is approved');
  assert.ok(!migrations.approvedFiles.some(x => x.endsWith('_down.sql')), 'no *_down.sql is an up migration');
  // Phased rollbacks (148: _down_1_restricoes, _down_2_validar, _down_3_troca, _down_desistir) do not end in _down.sql.
  assert.ok(!migrations.approvedFiles.some(x => /_down(_[a-z0-9_]+)?\.sql$/.test(x)), 'no phased *_down_*.sql is an up migration');
  const fases148 = fs.readdirSync(path.join(root, 'database/rollback')).filter(x => x.startsWith('20261202_148_')).sort();
  assert.deepEqual(fases148, ['20261202_148_mcp_followup_down_1_restricoes.sql', '20261202_148_mcp_followup_down_2_validar.sql',
    '20261202_148_mcp_followup_down_3_troca.sql', '20261202_148_mcp_followup_down_desistir.sql']);
  for (const down of fs.readdirSync(path.join(root, 'database/rollback'))) {
    const r = migrations.inspectInventory([...repo, down], () => true);
    assert.ok(r.blockers.includes('MIGRATION_BASELINE_REVIEW_REQUIRED'), `${down}: a rollback placed with the migrations blocks`);
  }
  for (const unknown of ['20260928_055e_inteligencia_extra.sql', '20260928_055_inteligencia.sql', '20260929_056_future.sql', '20260929_057_future.sql', '20260930_058_future.sql', '20260928_055a_inteligencia_uso_down.sql']) {
    assert.ok(migrations.inspectInventory([...repo, unknown], () => true).blockers.includes('MIGRATION_BASELINE_REVIEW_REQUIRED'), unknown);
  }
  for (const file of repo) {
    const r = migrations.inspectInventory(repo.filter(x => x !== file), () => true);
    const id = file.split('_')[1];
    const esperado = id === '006a' ? 'MIGRATION_006A_MISSING' : 'MIGRATION_SEQUENCE_INVALID_' + (/^\d+$/.test(id) ? String(Number(id)) : id.replace(/^0+/, ''));
    assert.ok(r.blockers.includes(esperado), `${file}: missing blocks with a readable id`);
  }
});

test('D4: each migration requires its reviewed check files (inline-guarded 049–051 need none; 052/054/055a–d use their real names)', () => {
  const repo = migrations.approvedFiles;
  const expected = {
    '20261009_074_convite_familias.sql': ['20261009_074_precheck.sql', '20261009_074_postcheck.sql'],
    '20261009_074a_planos_comerciais.sql': ['20261009_074a_precheck.sql', '20261009_074a_postcheck.sql'],
    '20261009_075_renovacao_fundador.sql': ['20261009_075_precheck.sql', '20261009_075_postcheck.sql'],
    '20261010_076_cpf_por_empresa.sql': ['20261010_076_precheck.sql', '20261010_076_postcheck.sql'],
    '20261010_077_regras_pagamento_empresa.sql': ['20261010_077_precheck.sql', '20261010_077_postcheck.sql'],
    '20261010_078_catalogo_buffet_por_empresa.sql': ['20261010_078_precheck.sql', '20261010_078_postcheck.sql'],
    '20260927_049_publicacao_insert_e_trava.sql': [], '20260927_050_item_sem_categoria.sql': [], '20260927_051_snapshot_item_especifico.sql': [],
    '20260927_052_financeiro_gerencial.sql': ['20260927_052_financeiro_precheck.sql', '20260927_052_financeiro_postcheck.sql'],
    '20260928_053_integridade_tenant_fechamento.sql': ['20260928_053_precheck.sql', '20260928_053_postcheck.sql'],
    '20260928_054_empresa_id_clientes_fechamentos.sql': ['20260928_054_precheck.sql', '20260928_054_backfill_imediato.sql', '20260928_054_postcheck.sql'],
    '20260928_055a_inteligencia_uso.sql': ['20260928_055a_postcheck.sql'], '20260928_055d_inteligencia_importacoes.sql': ['20260928_055d_postcheck.sql'],
    '20260929_056_membership_papel_festa_tenant.sql': ['20260929_056_precheck.sql', '20260929_056_postcheck.sql'],
    '20260929_057_assinatura_contrato_empresa.sql': ['20260929_057_precheck.sql', '20260929_057_postcheck.sql'],
    '20260929_058_inteligencia_skills.sql': ['20260929_058_postcheck.sql'],
    '20261001_059_operacional_parametros_consumo.sql': ['20261001_059_postcheck.sql'],
    '20261001_060_whatsapp_atendimento.sql': ['20261001_060_postcheck.sql'],
    '20261002_061_contratos_importados_integracao.sql': ['20261002_061_precheck.sql', '20261002_061_postcheck.sql'],
    '20261002_062_agenda_empresa_unidade.sql': ['20261002_062_precheck.sql', '20261002_062_postcheck.sql'],
    '20261004_063_painel_desenvolvedor.sql': ['20261004_063_precheck.sql', '20261004_063_postcheck.sql'],
    '20261006_064_reimportacao_apos_cancelamento.sql': ['20261006_064_precheck.sql', '20261006_064_postcheck.sql'],
    '20261006_066_pix_recebimento_empresa.sql': ['20261006_066_precheck.sql', '20261006_066_postcheck.sql'],
    '20261006_067_modelo_comercial_empresa.sql': ['20261006_067_precheck.sql', '20261006_067_postcheck.sql'],
    '20261007_068_cobranca_assinatura.sql': ['20261007_068_precheck.sql', '20261007_068_postcheck.sql'],
    '20261007_069_cadastro_publico.sql': ['20261007_069_precheck.sql', '20261007_069_postcheck.sql'],
    '20261007_070_adicionais_do_buffet.sql': ['20261007_070_precheck.sql', '20261007_070_postcheck.sql'],
    '20261007_071_importacoes_comerciais.sql': ['20261007_071_precheck.sql', '20261007_071_postcheck.sql'],
    '20261007_072_modelos_contrato_empresa.sql': ['20261007_072_precheck.sql', '20261007_072_postcheck.sql'],
    '20261008_073_convites.sql': ['20261008_073_precheck.sql', '20261008_073_postcheck.sql'],
    '20261009_074_convite_familias.sql': ['20261009_074_precheck.sql', '20261009_074_postcheck.sql'],
    '20261011_079_convite_recuperacao_manual.sql': ['20261011_079_precheck.sql', '20261011_079_postcheck.sql'],
    '20261018_084_convite_geracao_pendencias.sql': ['20261018_084_precheck.sql', '20261018_084_postcheck.sql'],
    '20260925_026_perfil_empresa_estrutura.sql': ['20260925_026_precheck.sql', '20260925_026_postcheck.sql'],
  };
  for (const [file, checks] of Object.entries(expected)) assert.deepEqual(migrations.requiredChecks(file), checks, file);
  for (const file of repo) {
    for (const check of migrations.requiredChecks(file)) {
      assert.ok(fs.existsSync(path.join(root, 'database/checks', check)), `${check} exists`);
      const r = migrations.inspectInventory(repo, name => name !== check);
      assert.deepEqual(r.blockers, ['CHECK_FILE_MISSING_' + check.slice(9, -4)], check);
    }
  }
});

test('V1 inventory rejects missing or duplicate approved migrations, including the legacy baseline', async () => {
  const files = (await migrations.check({})).evidence[0].migrations;
  assert.deepEqual(migrations.inspectInventory([...files, '20260907_999_crm_core_down.sql'], () => true).blockers, []);
  for (const file of files) {
    for (const entries of [files.filter(x => x !== file), [...files, file]]) {
      const r = migrations.inspectInventory(entries, () => true);
      assert.equal(r.status, 'FAIL_VERIFIED', file);
      assert.equal(r.evidence[0].appliedState, 'unknown');
    }
  }
});

test('V1 inventory refuses Foundation 020, later versions, variants and unrecognized files', async () => {
  const files = (await migrations.check({})).evidence[0].migrations;
  for (const unexpected of [
    '20260923_020_foundation.sql', '20260923_026_future.sql', '20260923_999_unexpected.sql',
    '20260923_021a_patch.sql', '20260923_019a_patch.sql', '20260924_025_extras_unitarios_pizza.sql',
    '20260923_025_renamed.sql', '20260923_026_future_down.sql', 'unexpected.sql', 'manual.SQL', 'nested-directory',
  ]) {
    const r = migrations.inspectInventory([...files, unexpected], () => true);
    assert.ok(r.blockers.includes('MIGRATION_BASELINE_REVIEW_REQUIRED'), unexpected);
    assert.equal(r.evidence[0].status, 'FAIL_VERIFIED');
  }
  const renamed = files.map(x => x.includes('_025_') ? '20260923_025_renamed.sql' : x);
  assert.ok(migrations.inspectInventory(renamed, () => true).blockers.includes('MIGRATION_SEQUENCE_INVALID_25'));
});

test('V1 catalog requires each precheck and postcheck without accessing a database', async () => {
  const files = (await migrations.check({})).evidence[0].migrations;
  for (let id = 21; id <= 25; id++) {
    for (const kind of ['precheck', 'postcheck']) {
      const missing = `20260923_0${id}_${kind}.sql`;
      const r = migrations.inspectInventory(files, name => name !== missing);
      assert.deepEqual(r.blockers, [`CHECK_FILE_MISSING_0${id}_${kind}`]);
      assert.equal(r.evidence[0].appliedState, 'unknown');
    }
  }
});
test('aggregator fails closed, distinguishes partial/commercial and stale reports', async () => {
  const binding = { environment: 'production', commit: 'synthetic-commit', origin: 'https://admin.example', database: 'kidmais_production' };
  const record = { ...binding, schemaVersion: 1, verifiedAt: new Date().toISOString(), ...Object.fromEntries(gates.map(x => [x, true])) };
  const results = [envCheck.check(fixture()), database.target(fixture()), await migrations.check({}), smoke.evaluate(fixture(), 200, ready)];
  assert.equal(aggregate(results, undefined, binding).decision, 'NO-GO');
  assert.equal(aggregate(results, record, binding).decision, 'GO-PARCIAL');
  assert.equal(aggregate(results, { ...record, whatsappDelivery: true }, binding).decision, 'GO');
  for (const change of [{ environment: 'staging' }, { migrationsThrough019: false }, { credentialRotation: false }, { verifiedAt: '2000-01-01T00:00:00Z' }, { commit: 'wrong' }]) assert.equal(aggregate(results, { ...record, ...change }, binding).decision, 'NO-GO');
});
test('missing local values are UNKNOWN and do not claim remote misconfiguration', async () => {
  for (const name of ['check-env', 'check-database-target']) {
    const output = run(name, {});
    const r = JSON.parse(output.stdout);
    assert.equal(output.status, 1);
    assert.equal(r.status, 'UNKNOWN');
    assert.deepEqual(r.blockers, []);
    assert.ok(r.unknown.includes('LOCAL:DATABASE_URL_NOT_AVAILABLE'));
    assert.equal(r.evidence[0].remoteState, 'not-verified');
  }
  const env = fixture(); delete env.DATABASE_URL;
  assert.equal((await database.check(env, { connect: true })).status, 'UNKNOWN');
  assert.equal(envCheck.check(env).status, 'UNKNOWN');
  const r = JSON.parse(run('go-no-go', {}).stdout);
  assert.equal(r.decision, 'NO-GO');
  assert.equal(r.status, 'UNKNOWN');
  assert.deepEqual(r.blockers, []);
  assert.ok(r.unknown.includes('smoke:OPERATIONAL:HEALTH_NOT_VERIFIED_NO_URL'));
});
test('proven staging target is FAIL_VERIFIED in local scope', () => {
  const env = { ...fixture(), DATABASE_URL: 'postgres://synthetic:FAKE@db.example/kidmais_staging' };
  const r = database.target(env);
  assert.equal(r.status, 'FAIL_VERIFIED');
  assert.ok(r.blockers.includes('LOCAL:DATABASE_TARGET_FORBIDDEN'));
  assert.equal(r.evidence[0].remoteState, 'not-verified');
  const combined = JSON.parse(run('go-no-go', env).stdout);
  assert.equal(combined.status, 'FAIL_VERIFIED');
  assert.equal(combined.decision, 'NO-GO');
});
test('handoff report is explicit, narrowly validated and never direct evidence', () => {
  const markdown = fs.readFileSync(path.join(import.meta.dirname, '../../docs/HANDOFF_V1_PRODUCAO.md'), 'utf8');
  const reports = handoffReports(markdown);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].status, 'PASS_REPORTED');
  assert.equal(reports[0].scope, 'OPERATIONAL');
  assert.equal(reports[0].directlyVerified, false);
  for (const invalid of ['', markdown + markdown, markdown.replace('"oldCredentialRevoked": true', '"oldCredentialRevoked": false'), markdown.replace('"sessionUser": "kidmais_production_app_v2"', '"sessionUser": "SYNTHETIC_SECRET"')]) assert.deepEqual(handoffReports(invalid), []);
  const output = JSON.parse(run('go-no-go', {}).stdout);
  assert.equal(output.reported[0].status, 'PASS_REPORTED');
  assert.equal(output.reported[0].directlyVerified, false);
  assert.equal(output.decision, 'NO-GO');
  assert.ok(output.unknown.some(x => x.endsWith('credentialRotation')));
  const withExtra = markdown.replace('"schemaVersion": 1,', '"secret": "SYNTHETIC_HIDDEN_VALUE", "schemaVersion": 1,');
  assert.ok(!JSON.stringify(handoffReports(withExtra)).includes('SYNTHETIC_HIDDEN_VALUE'));
});
test('reports cannot override unknowns, failures or omitted direct checks', async () => {
  const binding = { environment: 'production', commit: 'synthetic', origin: 'https://admin.example', database: 'kidmais_production' };
  const record = { ...binding, schemaVersion: 1, verifiedAt: new Date().toISOString(), ...Object.fromEntries(gates.map(x => [x, true])), whatsappDelivery: true };
  const results = [envCheck.check({}), database.target({}), await migrations.check({}), smoke.evaluate(fixture(), 200, ready)];
  const r = aggregate(results, record, binding);
  assert.equal(r.decision, 'NO-GO');
  assert.deepEqual(r.blockers, []);
  assert.ok(r.reported.every(x => x.status === 'PASS_REPORTED' && x.directlyVerified === false));
  assert.equal(aggregate([smoke.evaluate(fixture(), 200, ready)], record, binding).decision, 'NO-GO');
});
test('optional connection uses read-only session and fixed SELECTs through fake pg', async () => {
  const queries = []; let ended = false;
  class FakeClient {
    constructor(config) { assert.ok(config.options.includes('default_transaction_read_only=on')); assert.equal(config.ssl.rejectUnauthorized, true); }
    on() {}
    async connect() {}
    async query(sql) { queries.push(sql); return { rows: sql.includes('current_database()') ? [{ database: 'kidmais_production' }] : [{ count: 63 }] }; }
    async end() { ended = true; }
  }
  assert.deepEqual((await database.check(fixture(), { connect: true }, async () => ({ Client: FakeClient }))).blockers, []);
  assert.equal(queries.length, 2); assert.ok(queries.every(x => x.startsWith('SELECT '))); assert.equal(ended, true);
});

test('ES module imports do not execute the CLI', () => {
  const urls = ['check-env', 'check-database-target', 'check-migrations', 'smoke-test', 'go-no-go'].map(name => new URL('./' + name + '.mjs', import.meta.url).href);
  const output = spawnSync(process.execPath, ['--input-type=module', '--eval', `await Promise.all(${JSON.stringify(urls)}.map(url => import(url)));`], { encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH } });
  assert.equal(output.status, 0);
  assert.equal(output.stdout, '');
  assert.equal(output.stderr, '');
});

test('default checks and refused targets never load pg or fetch', async () => {
  let pgLoads = 0; let requests = 0;
  const loadPg = async () => { pgLoads++; throw new Error('Unexpected pg load'); };
  const fetcher = async () => { requests++; throw new Error('Unexpected request'); };
  assert.equal((await database.check(fixture(), {}, loadPg)).status, 'PASS');
  assert.equal((await database.check({}, { connect: true }, loadPg)).status, 'UNKNOWN');
  const forbidden = { ...fixture(), DATABASE_URL: 'postgres://synthetic:FAKE@db.example/kidmais_staging' };
  assert.equal((await database.check(forbidden, { connect: true }, loadPg)).status, 'FAIL_VERIFIED');
  await assert.rejects(database.readDatabase({ ...fixture(), DATABASE_SSL: 'false' }, 'SELECT 1', loadPg), /TLS_REQUIRED/);
  assert.equal((await smoke.check(fixture(), {}, fetcher)).status, 'UNKNOWN');
  assert.equal(pgLoads, 0);
  assert.equal(requests, 0);
});

test('production internal Render TLS accepts self-signed certificate without claiming remote verification', () => {
  const env = internalFixture();
  const target = database.target(env);
  assert.equal(target.connectionType, 'RENDER_INTERNAL');
  assert.equal(target.status, 'PASS');
  const checked = envCheck.check(env);
  assert.equal(checked.status, 'PASS');
  assert.ok(!checked.blockers.some(x => x.includes('PRODUCTION_TLS_REQUIRED')));
  assert.ok(checked.evidence.some(x => x.validation === 'tls-policy' && x.remoteState === 'not-verified'));
  const output = run('check-env', env);
  assert.equal(output.status, 0);
  assert.equal(JSON.parse(output.stdout).status, 'PASS');
  const aggregate = JSON.parse(run('go-no-go', env).stdout);
  assert.equal(aggregate.blockers.length, 0);
  assert.equal(aggregate.decision, 'NO-GO'); // The TLS exception supplies no missing operational evidence.
});

test('production TLS cannot be disabled, including on an internal endpoint', async () => {
  let loaded = false;
  for (const env of [fixture(), internalFixture()]) {
    env.DATABASE_SSL = 'false';
    const checked = envCheck.check(env);
    assert.equal(checked.status, 'FAIL_VERIFIED');
    assert.ok(checked.blockers.includes('LOCAL:PRODUCTION_TLS_REQUIRED'));
    await assert.rejects(database.readDatabase(env, 'SELECT 1', async () => { loaded = true; }), /TLS_REQUIRED/);
  }
  assert.equal(loaded, false);
});

test('external and unrecognized endpoints never get the internal TLS exception', async () => {
  const internal = 'dpg-' + 'a'.repeat(20) + '-a';
  for (const host of ['database.example', internal + '.oregon-postgres.render.com', internal + '.attacker.example', internal + '.', 'prefix-' + internal, 'dpg-short-a', 'unknownhost']) {
    const env = { ...internalFixture(), DATABASE_URL: 'postgres://synthetic:FAKE_PASSWORD@' + host + '/kidmais_production' };
    const checked = envCheck.check(env);
    assert.ok(['FAIL_VERIFIED', 'UNKNOWN'].includes(checked.status));
    let loaded = false;
    await assert.rejects(database.readDatabase(env, 'SELECT 1', async () => { loaded = true; }), /TLS_REQUIRED/);
    assert.equal(loaded, false);
  }
  const missing = internalFixture(); delete missing.DATABASE_URL;
  assert.equal(database.target(missing).connectionType, 'UNKNOWN');
  const checked = envCheck.check(missing);
  assert.equal(checked.status, 'UNKNOWN');
  assert.ok(checked.unknown.includes('LOCAL:TLS_INTERNAL_DESTINATION_NOT_VERIFIED'));
  for (const name of ['kidmais_manager', 'kidmais_staging']) {
    const forbidden = { ...internalFixture(), DATABASE_URL: internalFixture().DATABASE_URL.replace('kidmais_production', name) };
    assert.equal(envCheck.check(forbidden).status, 'FAIL_VERIFIED');
    assert.equal(database.allowsInternalTls(forbidden, database.target(forbidden)), false);
  }
});

test('optional internal connection keeps TLS and read-only protections through fake pg', async () => {
  let loaded = 0; let ended = false;
  const queries = [];
  class FakeClient {
    constructor(config) {
      assert.deepEqual(config.ssl, { rejectUnauthorized: false });
      assert.ok(config.options.includes('default_transaction_read_only=on'));
      assert.ok(config.options.includes('statement_timeout=5000'));
    }
    on() {}
    async connect() {}
    async query(sql) { queries.push(sql); return { rows: sql.includes('current_database()') ? [{ database: 'kidmais_production' }] : [{ count: 0 }] }; }
    async end() { ended = true; }
  }
  const loadPg = async () => { loaded++; return { Client: FakeClient }; };
  assert.equal((await database.check(internalFixture(), {}, loadPg)).status, 'PASS');
  assert.equal(loaded, 0);
  assert.equal((await database.check(internalFixture(), { connect: true }, loadPg)).status, 'PASS');
  assert.equal(loaded, 1);
  assert.equal(queries.length, 2);
  assert.ok(queries.every(sql => sql.startsWith('SELECT ')));
  assert.equal(ended, true);
});

test('TLS classification never exposes URL, hostname or secrets in text or JSON', () => {
  for (const env of [internalFixture(), { ...fixture(), DATABASE_SSL_REJECT_UNAUTHORIZED: 'false' }]) {
    for (const script of ['check-env', 'check-database-target', 'go-no-go']) {
      for (const args of [[], ['--json']]) {
        const output = run(script, env, args);
        assert.equal(output.stderr, '');
        if (args.length) assert.equal(JSON.parse(output.stdout).schemaVersion, 2);
        for (const secret of [env.DATABASE_URL, new URL(env.DATABASE_URL).hostname, 'FAKE_PASSWORD', env.ADMIN_AUTH_SECRET, env.IDENTIDADE_OTP_PEPPER, env.WHATSAPP_CREDENTIAL_ENCRYPTION_KEY, env.META_APP_SECRET, env.WHATSAPP_CLOUD_ACCESS_TOKEN]) assert.ok(!output.stdout.includes(secret));
      }
    }
  }
});
