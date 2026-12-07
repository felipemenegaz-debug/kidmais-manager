import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const migration = 'database/migrations/20261202_147_meta_capi.sql';

test('precheck verifica todas as relações e funções exigidas pelo bloco inicial da 147', () => {
  const bloco = readFileSync(migration, 'utf8').split('DO $$')[1].split('END $$;')[0];
  const precheck = readFileSync('database/checks/20261202_147_precheck.sql', 'utf8');
  const predicados = /to_reg(?:class|procedure)\('[^']+'\) IS (?:NOT )?NULL/g;
  const exigencias: string[] = bloco.match(predicados) ?? [];
  const verificacoes = new Set<string>(precheck.match(predicados) ?? []);
  assert.ok(exigencias.length > 0);
  for (const relacao of ['contrato_importacoes', 'clientes']) {
    assert.ok(exigencias.includes(`to_regclass('public.${relacao}') IS NULL`), `147 sem pré-requisito: ${relacao}`);
  }
  for (const falha of exigencias) {
    const sucesso = falha.endsWith('IS NULL') ? falha.replace('IS NULL', 'IS NOT NULL') : falha.replace('IS NOT NULL', 'IS NULL');
    assert.ok(verificacoes.has(sucesso), `Precheck sem verificação: ${sucesso}`);
  }
});

test('a 147 cria índices na ordem das consultas limitadas e verifica e desfaz os índices externos à fila', () => {
  const sql = readFileSync(migration, 'utf8');
  const postcheck = readFileSync('database/checks/20261202_147_postcheck.sql', 'utf8');
  const rollback = readFileSync('database/rollback/20261202_147_meta_capi_down.sql', 'utf8');
  for (const [nome, tabela, colunas, filtro, predicado] of [
    ['kidmais147_sinais_varredura', 'pre_reserva_recebimentos', 'empresa_id, confirmado_em, end_to_end_id', 'garantia_ate IS NOT NULL', '(garantia_ate IS NOT NULL)'],
    ['kidmais147_sinais_anteriores', 'pre_reserva_recebimentos', 'empresa_id, fechamento_id, confirmado_em, end_to_end_id', 'garantia_ate IS NOT NULL', '(garantia_ate IS NOT NULL)'],
    ['kidmais147_contratos_fechamento_assinado', 'contratos', 'fechamento_id, assinado_em, id', "status = 'ASSINADO'", "((status)::text = 'ASSINADO'::text)"],
    ['kidmais147_versoes_assinadas', 'contrato_versoes', 'contrato_id, numero_versao', "status = 'ASSINADA'", "((status)::text = 'ASSINADA'::text)"],
    ['kidmais147_eventos_fila', 'meta_capi_eventos', 'empresa_id, proxima_tentativa_em, id', "estado = 'PENDENTE'"],
    ['kidmais147_configuracoes_varredura', 'meta_capi_configuracoes', 'varrido_em, empresa_id', 'ligado'],
  ]) {
    assert.ok(sql.replace(/\s+/g, ' ').includes(`CREATE INDEX ${nome} ON ${tabela} (${colunas}) WHERE ${filtro};`), nome);
    assert.ok(postcheck.includes(`to_regclass('public.${nome}')`), nome);
    if (predicado) {
      assert.ok(postcheck.includes(`('${nome}', '${tabela}', '(${colunas})', $$${predicado}$$)`), nome);
      assert.ok(rollback.match(/DROP INDEX IF EXISTS [^;]+/)?.[0].includes(nome), nome);
    }
  }
  assert.match(postcheck, /pg_get_expr\(i\.indpred, i\.indrelid\) = e\.predicado/);
  assert.match(sql, /ALTER TABLE fechamentos ADD CONSTRAINT kidmais147_fechamentos_empresa_id_uk UNIQUE \(empresa_id, id\)/);
});

test('a 147 recusa colisão de nome kidmais147_* na migration e no precheck, e o postcheck confere tabela e chaves', () => {
  const sql = readFileSync(migration, 'utf8');
  const bloco = sql.split('DO $$')[1].split('END $$;')[0];
  assert.doesNotMatch(sql, /IF NOT EXISTS/);
  const colisao = "EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND starts_with(relname, 'kidmais147_'))";
  assert.ok(bloco.includes(`IF ${colisao} THEN`), 'migration sem recusa de colisão');
  const precheck = readFileSync('database/checks/20261202_147_precheck.sql', 'utf8');
  assert.ok(precheck.includes(`NOT ${colisao} AS sem_relacoes_147`), 'precheck sem recusa de colisão');
  const postcheck = readFileSync('database/checks/20261202_147_postcheck.sql', 'utf8');
  assert.match(postcheck, /\) = 4 AS indices_externos_conferidos/);
  assert.match(postcheck, /= 'UNIQUE \(empresa_id, id\)' AS chave_fechamentos/);
});

test('postcheck confere políticas e constraints na relação pública correta', () => {
  const sql = readFileSync('database/checks/20261202_147_postcheck.sql', 'utf8');
  const politicas = sql.match(/FROM pg_policy[\s\S]+?AS politicas/)?.[0] ?? '';
  assert.match(politicas, /WHERE \(polname, polrelid\) IN/);
  for (const tabela of ['configuracoes', 'eventos', 'cursores']) {
    assert.ok(politicas.includes(`('kidmais147_${tabela}_empresa', to_regclass('public.meta_capi_${tabela}'))`), tabela);
  }
  assert.match(sql, /WHERE conname = 'kidmais147_token_completo'\s+AND conrelid = to_regclass\('public\.meta_capi_configuracoes'\)/);
  assert.match(sql, /conrelid = to_regclass\('public\.meta_capi_eventos'\)[^;]*?AS fks_compostas/);
  assert.match(sql, /conrelid = to_regclass\('public\.meta_capi_configuracoes'\) AND conname IN \('kidmais147_ligado_exige'/);
  assert.match(sql, /conrelid = to_regclass\('public\.meta_capi_eventos'\) AND conname IN \('kidmais147_posse_par'/);
  assert.match(sql, /conrelid = to_regclass\('public\.meta_capi_cursores'\) AND conname IN \('kidmais147_cursores_chaves'/);
});

test('regexes SQL da 147 respeitam o limite de repetição do PostgreSQL', () => {
  const arquivos = ['checks', 'migrations', 'rollback'].flatMap((pasta) =>
    readdirSync(`database/${pasta}`)
      .filter((nome) => /_147_.*\.sql$/.test(nome))
      .map((nome) => `database/${pasta}/${nome}`));
  assert.ok(arquivos.includes(migration));
  for (const arquivo of arquivos) {
    const sql = readFileSync(arquivo, 'utf8');
    for (const [quantificador, minimo, maximo] of sql.matchAll(/\{(\d+)(?:,(\d*))?\}/g)) {
      assert.ok(Number(minimo) <= 255 && Number(maximo ?? minimo) <= 255,
        `${arquivo}: ${quantificador} supera 255`);
    }
  }
  const sql = readFileSync(migration, 'utf8');
  assert.match(sql, /char_length\(url_origem\) <= 500/);
});

test('a 147 e a exportação dispensam identificadores do navegador; a fila só admite fbc', () => {
  for (const arquivo of [migration, 'database/checks/20261202_147_precheck.sql', 'database/checks/20261202_147_postcheck.sql',
    'database/rollback/20261202_147_meta_capi_down.sql', 'lib/exportacao/entidades.ts']) {
    assert.doesNotMatch(readFileSync(arquivo, 'utf8'), /meta_capi_sinais|\b_?(?:fbp|fbc|fbclid|client_ip_address|client_user_agent)\b/, arquivo);
  }
  for (const arquivo of ['lib/marketing/meta/fila.ts', 'lib/marketing/meta/payload.ts', 'database/migrations/20261206_152_meta_capi_fbc.sql']) {
    assert.doesNotMatch(readFileSync(arquivo, 'utf8'), /\b_?(?:fbp|fbclid|client_ip_address|client_user_agent)\b/, arquivo);
  }
  assert.match(readFileSync(migration, 'utf8'), /ativacao integer NOT NULL CONSTRAINT kidmais147_eventos_ativacao/);
});

test('a 147 guarda hashes somente para Lead e a fila fica fora da exportação', () => {
  const sql = readFileSync(migration, 'utf8');
  assert.match(sql, /hashes_lead jsonb CONSTRAINT kidmais147_hashes_lead CHECK/);
  assert.match(sql, /WHEN evento <> 'Lead' THEN hashes_lead IS NULL[\s\S]*?WHEN jsonb_typeof\(hashes_lead\) = 'object'[\s\S]*?ELSE false/);
  assert.match(sql, /hashes_lead - ARRAY\['em', 'ph', 'external_id'\] = '\{\}'::jsonb/);
  const postcheck = readFileSync('database/checks/20261202_147_postcheck.sql', 'utf8');
  assert.match(postcheck, /'kidmais147_hashes_lead'/);
  assert.match(postcheck, /attname = 'hashes_lead' AND atttypid = 'jsonb'::regtype/);
  const rollback = readFileSync('database/rollback/20261202_147_meta_capi_down.sql', 'utf8');
  assert.match(rollback, /DROP TABLE IF EXISTS meta_capi_eventos;/);
  const exportacao = readFileSync('lib/exportacao/entidades.ts', 'utf8');
  assert.doesNotMatch(exportacao, /tabela:\s*'meta_capi_eventos'/);
  assert.match(exportacao, /FORA_DO_ESCOPO[\s\S]*meta_capi_eventos:/);
});

test('cursores têm chave por empresa e evento, RLS, checks, rollback e registro no inventário de exportação', () => {
  const sql = readFileSync(migration, 'utf8');
  assert.match(sql, /CREATE TABLE meta_capi_cursores \([\s\S]*?PRIMARY KEY \(empresa_id, evento\)/);
  assert.match(sql, /revisao_fim_data timestamptz,\s+revisao_fim_id text/);
  assert.match(sql, /\(revisao_data IS NULL\) = \(revisao_fim_data IS NULL\)\s+AND \(revisao_data IS NULL\) = \(revisao_fim_id IS NULL\)/);
  assert.match(sql, /revisao_data <= revisao_fim_data AND revisao_fim_data <= ultima_data/);
  assert.match(sql, /ALTER TABLE meta_capi_cursores ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /ALTER TABLE meta_capi_cursores FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /CREATE POLICY kidmais147_cursores_empresa ON meta_capi_cursores\s+USING \(kidmais147_alcance\(empresa_id\)\) WITH CHECK \(kidmais147_alcance\(empresa_id\)\)/);
  const postcheck = readFileSync('database/checks/20261202_147_postcheck.sql', 'utf8');
  assert.match(postcheck, /to_regclass\('public.meta_capi_cursores'\) IS NOT NULL/);
  assert.match(postcheck, /'kidmais147_cursores_empresa'/);
  assert.match(postcheck, /'kidmais147_erro_credencial'/);
  assert.match(postcheck, /attname = 'revisao_fim_data' AND atttypid = 'timestamptz'::regtype/);
  assert.match(postcheck, /attname = 'revisao_fim_id' AND atttypid = 'text'::regtype/);
  const rollback = readFileSync('database/rollback/20261202_147_meta_capi_down.sql', 'utf8');
  assert.match(rollback, /DROP TABLE IF EXISTS meta_capi_cursores;\s*DROP TABLE IF EXISTS meta_capi_configuracoes;/);
  const exportacao = readFileSync('lib/exportacao/entidades.ts', 'utf8');
  assert.doesNotMatch(exportacao, /tabela:\s*'meta_capi_cursores'/);
  assert.match(exportacao, /FORA_DO_ESCOPO[\s\S]*meta_capi_cursores:/);
});
