import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Client } from 'pg';
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from '../../comercial/postgres-descartavel.ts';
import { sqlPacoteExcluido } from '../../comercial/pacote-excluido.ts';
import {
  ambienteAssinatura, carregar, cenario, cpfValido, ctxIntegracao, decisoes, dia, id, importacao, PARCIAL, poolNaTransacao, representante, validarAgora,
  type Cenario, type Evento,
} from '../../../scripts/integracao-importados-test-support.ts';
import type { DbExecutor } from '../../db/contracts.ts';
import { carregarComBanco, executor } from '../../marketing/harness-postgres.ts';

/**
 * U2r passo 5 (LOCAL 02/12/2026): importação de contrato no regime de várias unidades (139). A principal é a unidade
 * nula, oferecida com o nome dela como primeira opção. Seção 19 do plano (u2r-plano-tecnico.md) e critério 31 da 20.
 * Modelo descartável 131 (tem 061/062 e a importação, não tem a 139); a suíte instala 133, 138, 139 e 140 dentro de uma
 * transação desfeita e põe a empresa no regime por fixture (guarda da 139 desligada só no INSERT e religada, tgenabled
 * conferido). Principal ("Sede Principal") e empresa ("Empresa 061") com nomes distintos; P habilitada antes do regime;
 * empresa de controle fora do regime.
 *  19.5 itens 1, 2, 3, 7 e 9 e critério 31 (API comum): opções e simulações sem efeito; recusas (P pelo id, unidade
 *  alheia, hash antigo) sem escrita; sucesso na principal e em B; repetição com a mesma chave e hash; transição do hash.
 *  19.5 item 4 (servidor): principal POR_SALAO aceita o salão do escopo nulo e recusa o de B.
 *  19.5 item 6 e critério 31 (rascunho): opções do Human Gate iguais às da entrada comum; confirmação pelo Gate do
 *  produto; repetição pelo assistente = 409 IMPORTACAO_ENCERRADA, ids, valores e contagens relidos iguais.
 *  19.5 item 8: inércia contra as cópias fixas de 0bd0ed8c (blob conferido), sem a 139 e com a empresa fora do regime.
 */
const ler = (f: string) => readFileSync(f, 'utf8');
const BASE = [
  'database/checks/20261123_133_precheck.sql', 'database/migrations/20261123_133_ocupacoes_por_empresa.sql', 'database/checks/20261123_133_postcheck.sql',
  'database/checks/20261130_138_precheck.sql', 'database/migrations/20261130_138_unidades_liberacao.sql', 'database/checks/20261130_138_postcheck.sql',
  'database/checks/20261130_139_precheck.sql', 'database/migrations/20261130_139_unidades_regime.sql', 'database/checks/20261130_139_postcheck.sql',
  'database/checks/20261130_140_precheck.sql', 'database/migrations/20261130_140_unidades_composicao.sql', 'database/checks/20261130_140_postcheck.sql',
].map(ler);
const PASTA = 'lib/contratos/integracao-importados';
const ANTERIOR = {
  servico: `${PASTA}/servico-anterior-0bd0ed8c.ts.txt`,
  modelo: `${PASTA}/modelo-anterior-0bd0ed8c.ts.txt`,
  repositorio: `${PASTA}/repositorio-anterior-0bd0ed8c.ts.txt`,
};
const BLOBS: Record<string, string> = {
  [ANTERIOR.servico]: 'bfe3e07a93a725a85eb5b63e32437799904fb3a4', // git rev-parse 0bd0ed8c:lib/contratos/integracao-importados/servico.ts
  [ANTERIOR.modelo]: '55192f7f211bf7e9d9f97e3f272720050ba2c679', // git rev-parse 0bd0ed8c:lib/contratos/integracao-importados/modelo.ts
  [ANTERIOR.repositorio]: '46ef2f5fecebb751206692c646817eb8ebdd5ff1', // git rev-parse 0bd0ed8c:lib/contratos/integracao-importados/repositorio.ts
};
const HABILITAR = `INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova U2r p5')`;
const PRINCIPAL_NOME = 'Sede Principal';
const B_NOME = 'Unidade Lago';
const NAO_ENCONTRADA = 'Unidade não encontrada nesta empresa.';
const ESCOLHA_UNIDADE = 'Escolha a unidade da festa.';
const HORA = { inicio: '14:00', fim: '18:00' };

type Servico = typeof import('./servico.ts');
type Repo = typeof import('./repositorio.ts');
type Core = Parameters<Servico['confirmarIntegracao']>[6];
type Sim = Awaited<ReturnType<Servico['simularIntegracao']>>;
type SimAberta = Extract<Sim, { integrada: false }>;

/** Blob do git sobre o texto em LF: com core.autocrlf=true o checkout no Windows vem em CRLF e o hash tem de bater igual. */
function blob(arquivo: string) {
  const conteudo = Buffer.from(readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
  return createHash('sha1').update(`blob ${conteudo.length}\0`).update(conteudo).digest('hex');
}
/** Serviço novo, ou o de 0bd0ed8c com o modelo e o repositório da mesma data (cópias fixas, blob conferido). */
function carregarServico(a: Client, antigo: boolean): { s: Servico; repo: Repo } {
  const cache = new Map();
  if (!antigo) {
    return {
      s: carregarComBanco(`${PASTA}/servico.ts`, a, () => null, {}, cache) as Servico,
      repo: carregarComBanco(`${PASTA}/repositorio.ts`, a, () => null, {}, cache) as Repo,
    };
  }
  for (const [arquivo, esperado] of Object.entries(BLOBS)) assert.equal(blob(arquivo), esperado, `cópia fixa alterada: ${arquivo}`);
  const modelo = carregarComBanco(ANTERIOR.modelo, a, () => null, {}, cache);
  const repo = carregarComBanco(ANTERIOR.repositorio, a, () => null, { 'integracao-importados/modelo': modelo }, cache);
  const extras = { 'integracao-importados/modelo': modelo, 'integracao-importados/repositorio': repo };
  return { s: carregarComBanco(ANTERIOR.servico, a, () => null, extras, cache) as Servico, repo: repo as Repo };
}
const core = () => carregar<typeof import('./composicao.ts')>(`${PASTA}/composicao.ts`).coreNativo as unknown as Core;

async function instalarBase(a: Client) {
  await a.query('SET CONSTRAINTS ALL IMMEDIATE');
  await a.query('SET CONSTRAINTS ALL DEFERRED');
  for (const sql of BASE) await a.query(semTransacaoExplicita(sql));
}
async function entrarNoRegime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query('ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda');
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2r p5')`,
    [empresa, principal, b, ator]);
  await a.query('ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda');
  assert.equal((await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0].tgenabled, 'O', 'guarda da 139 religada');
  assert.equal((await a.query('SELECT public.kidmais139_em_regime($1::uuid) AS r', [empresa])).rows[0].r, true);
}
/** Transação desfeita com o pool global na mesma conexão (BEGIN/COMMIT dos serviços viram SAVEPOINT) e o ambiente dos fluxos nativos. */
async function comTransacao(corpo: (a: Client) => Promise<void>) {
  const a = await conectarDescartavel();
  const env = { CONTRACT_IMPORT_INTEGRATION_ENABLED: process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED };
  process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED = 'true';
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try {
    await a.query('BEGIN');
    await corpo(a);
  } finally {
    await a.query('ROLLBACK').catch(() => undefined);
    restaurarAmbiente();
    restaurarPool();
    for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await encerrarDescartavel(a);
  }
}
function contado(a: Client) {
  const sql: string[] = [];
  const base = executor(a);
  const tx: DbExecutor = { query(texto, valores) { sql.push(texto); return base.query(texto, valores); } };
  return { tx, sql };
}
const erroDe = (e: unknown) => {
  const x = e as { code?: string; message?: string; httpStatus?: number; details?: { bloqueios?: string[] } };
  return { codigo: x.code, mensagem: x.message, status: x.httpStatus, bloqueios: x.details?.bloqueios };
};
async function falha(p: Promise<unknown>) {
  try { await p; } catch (e) { return erroDe(e); }
  assert.fail('a chamada deveria recusar');
}

/** Empresa com `n` unidades habilitadas pelo representante; a primeira é renomeada para a principal e a segunda para B. */
async function empresaComUnidades(a: Client, n: number) {
  const c = await cenario(a, n);
  const gestor = await representante(a, c);
  if (n >= 1) await a.query('UPDATE estabelecimentos SET nome = $2 WHERE id = $1::uuid', [c.unidades[0], PRINCIPAL_NOME]);
  if (n >= 2) await a.query('UPDATE estabelecimentos SET nome = $2 WHERE id = $1::uuid', [c.unidades[1], B_NOME]);
  for (const u of c.unidades) await a.query(HABILITAR, [c.empresa, u, gestor.usuarioId]);
  return { ...c, gestor };
}
type Empresa = Awaited<ReturnType<typeof empresaComUnidades>>;

/**
 * Retrato por id do estado de negócio das empresas: cada linha pela chave `tabela:id` (ou o conteúdo, sem id), para a
 * conferência distinguir linha AUSENTE (apagada) de linha alterada (inativada, revogada, situação nova).
 */
async function retrato(a: Client, empresas: string[]) {
  const linhas = new Map<string, string>();
  const temRegime = (await a.query(`SELECT to_regclass('public.empresa_unidades_regime') IS NOT NULL AS ok`)).rows[0].ok as boolean;
  const consultas: Array<[string, string]> = [
    ['importacao', 'SELECT t.* FROM ia_importacoes t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['cliente', 'SELECT t.* FROM clientes t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['unidade', 'SELECT t.* FROM estabelecimentos t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['habilitacao', 'SELECT t.* FROM agenda_062_unidades_habilitacao t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['salao', 'SELECT t.* FROM agenda_saloes t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['escopo', 'SELECT t.* FROM agenda_escopo_config t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['fechamento', 'SELECT t.* FROM fechamentos t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['vinculo', 'SELECT t.* FROM contrato_importacoes t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['contrato', 'SELECT t.* FROM contratos t JOIN fechamentos f ON f.id = t.fechamento_id WHERE f.empresa_id = ANY($1::uuid[])'],
    ['versao', 'SELECT t.* FROM contrato_versoes t JOIN contratos k ON k.id = t.contrato_id JOIN fechamentos f ON f.id = k.fechamento_id WHERE f.empresa_id = ANY($1::uuid[])'],
    ['edicao', 'SELECT t.* FROM contrato_edicoes t JOIN contratos k ON k.id = t.contrato_id JOIN fechamentos f ON f.id = k.fechamento_id WHERE f.empresa_id = ANY($1::uuid[])'],
    ['festa', 'SELECT t.* FROM festas t JOIN contratos k ON k.id = t.contrato_id JOIN fechamentos f ON f.id = k.fechamento_id WHERE f.empresa_id = ANY($1::uuid[])'],
    ['pagamento', `SELECT t.* FROM pagamentos t JOIN contrato_versoes v ON v.id = t.contrato_versao_id JOIN contratos k ON k.id = v.contrato_id
      JOIN fechamentos f ON f.id = k.fechamento_id WHERE f.empresa_id = ANY($1::uuid[])`],
    ['historico', 'SELECT t.* FROM eventos_historico_cliente t JOIN clientes cl ON cl.id = t.cliente_id WHERE cl.empresa_id = ANY($1::uuid[])'],
    ['aniversariante', 'SELECT t.* FROM aniversariantes t JOIN clientes cl ON cl.id = t.cliente_id WHERE cl.empresa_id = ANY($1::uuid[])'],
    ['auditoria', 'SELECT t.* FROM auditoria t WHERE $1::uuid[] IS NOT NULL'],
    ['ocupacao', `SELECT o.fechamento_id AS id, o.* FROM fechamentos f CROSS JOIN LATERAL kidmais062_ocupacoes_escopo(f.data_evento, f.data_evento) o
      WHERE f.empresa_id = ANY($1::uuid[]) AND o.fechamento_id = f.id`],
    ...(temRegime ? [['regime', 'SELECT t.empresa_id AS id, t.* FROM empresa_unidades_regime t WHERE t.empresa_id = ANY($1::uuid[])'] as [string, string]] : []),
  ];
  for (const [prefixo, sql] of consultas) {
    const r = await a.query(`SELECT coalesce(to_jsonb(x)->>'id', md5(to_jsonb(x)::text)) AS k, to_jsonb(x)::text AS v FROM (${sql}) x`, [empresas]);
    // Auditoria e histórico levam a ação/tipo na chave: a conferência das linhas novas diz QUAIS eventos foram gravados.
    for (const l of r.rows) { const v = JSON.parse(l.v) as { acao?: string; tipo_evento?: string }; const sub = prefixo === 'auditoria' ? `/${v.acao}` : prefixo === 'historico' ? `/${v.tipo_evento}` : ''; linhas.set(`${prefixo}${sub}:${l.k}`, l.v); }
  }
  return linhas;
}
/**
 * Confere o retrato depois de uma chamada: toda linha anterior continua presente (ausente falha como "apagada", nunca
 * passa por alterada) e igual, salvo as chaves em `mudam`; as novas são exatamente `novas` (prefixos de chave, com repetição).
 */
function conferir(antes: Map<string, string>, depois: Map<string, string>, caso: string, opcoes: { novas?: string[]; mudam?: string[] } = {}) {
  for (const [k, v] of antes) {
    assert.ok(depois.has(k), `${caso}: ${k} apagado`);
    if (!(opcoes.mudam ?? []).includes(k)) assert.equal(depois.get(k), v, `${caso}: ${k} mudou`);
  }
  const novas = [...depois.keys()].filter((k) => !antes.has(k)).map((k) => k.slice(0, k.indexOf(':') + 1)).sort();
  assert.deepEqual(novas, [...(opcoes.novas ?? [])].sort(), `${caso}: linhas novas`);
  return depois;
}

const ev = (dias: number): Evento => ({ data: dia(dias), ...HORA });
const aberta = (s: Sim): SimAberta => { assert.equal(s.integrada, false, 'simulação de importação ainda não integrada'); return s as SimAberta; };
/** Linhas novas de uma confirmação com sucesso (financeiro PARCIAL: duas parcelas, uma recebida). */
const NOVAS_CONFIRMACAO = ['fechamento:', 'vinculo:', 'contrato:', 'versao:', 'edicao:', 'festa:', 'ocupacao:'];
const EVENTOS = ['ANIVERSARIANTE_CRIADO', 'CONTRATO_HISTORICO_INTEGRADO', 'FESTA_CRIADA', 'PAGAMENTO_CRIADO', 'RECEBIMENTO_CONFIRMADO'];
/**
 * Todas as linhas novas de uma confirmação com sucesso, pelo fluxo nativo: um pagamento (só a parcela recebida vira linha
 * em `pagamentos`), o aniversariante e cada evento na auditoria e no histórico do cliente, pela ação.
 */
const NOVAS_SUCESSO = [...NOVAS_CONFIRMACAO, 'pagamento:', 'aniversariante:', ...EVENTOS.map((e) => `auditoria/${e}:`), ...EVENTOS.map((e) => `historico/${e}:`)];
/** Financeiro de festa passada: as duas parcelas vencem antes da festa (sem exceção histórica). */
const PASSADO = () => ({ situacao: 'PARCIALMENTE_PAGO', parcelas: [
  { valorCentavos: 150000, vencimento: dia(-60), recebimento: { data: dia(-58), forma: 'PIX' } },
  { valorCentavos: 350000, vencimento: dia(-40), recebimento: null },
] });

test('U2r passo 5: importação de contrato no regime de várias unidades', { timeout: 600_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== 'kidmais_pacotes_v1_descartavel') {
    t.skip('PostgreSQL descartável sem opt-in');
    return;
  }

  await t.test('19.5 itens 1, 2, 3, 5, 7 e 9 e critério 31 (API comum): regime pela fixture, retrato por id depois de cada chamada', async () => {
    await comTransacao(async (a) => {
      await instalarBase(a);
      const { s, repo } = carregarServico(a, false);
      const tx = executor(a);
      const E = await empresaComUnidades(a, 2);
      const [P, B] = E.unidades;
      const C = await empresaComUnidades(a, 2);
      const tenant = E.tenant as never;
      const hoje = dia(0);
      const impP = await importacao(a, E, ev(80));
      const impB = await importacao(a, E, ev(81));
      const impPassada = await importacao(a, E, ev(-30));
      const impPassadaB = await importacao(a, E, ev(-31));
      const impRecusa = await importacao(a, E, ev(82));
      const impC = await importacao(a, C, ev(83));
      const dec = (_imp: { id: string }, e: Evento, unidade: string | null) => decisoes(E as Cenario, e, e.data < hoje ? PASSADO() : PARCIAL(), unidade);
      let foto = await retrato(a, [E.empresa, C.empresa]);
      const depois = async (caso: string, opcoes?: Parameters<typeof conferir>[3]) => { foto = conferir(foto, await retrato(a, [E.empresa, C.empresa]), caso, opcoes); };
      const simular = async (imp: { id: string }, d: unknown, caso: string) => {
        const r = aberta(await s.simularIntegracao(tx, tenant, imp.id, d, hoje));
        await depois(caso);
        return r;
      };

      // ---- Antes do regime (item 7): nulo bloqueia; B e a festa passada em B dão os hashes que a entrada não pode mudar. ----
      const opcoesAntes = await s.opcoesIntegracao(tx, tenant, impP.id, hoje);
      await depois('opções antes do regime');
      assert.deepEqual(opcoesAntes.estabelecimentos, [{ id: P, nome: PRINCIPAL_NOME }, { id: B, nome: B_NOME }]);
      assert.ok(!('emRegime' in opcoesAntes) && !('principalNome' in opcoesAntes), 'fora do regime a forma legada');
      const nuloAntes = await simular(impP, dec(impP, ev(80), null), 'simular nulo antes do regime');
      assert.deepEqual(nuloAntes.bloqueios, [ESCOLHA_UNIDADE]);
      assert.equal(nuloAntes.resumo.contrato.unidade, null);
      assert.ok(!('emRegime' in nuloAntes));
      const bAntes = await simular(impB, dec(impB, ev(81), B), 'simular B antes do regime');
      assert.ok(bAntes.pronto, JSON.stringify(bAntes.bloqueios));
      const bPassadaAntes = await simular(impPassadaB, dec(impPassadaB, ev(-31), B), 'simular B passada antes do regime');
      assert.ok(bPassadaAntes.pronto, JSON.stringify(bPassadaAntes.bloqueios));
      assert.equal(bPassadaAntes.resumo.agenda.ocupa, false);
      const nuloPassadaAntes = await simular(impPassada, dec(impPassada, ev(-30), null), 'simular nulo passada antes do regime');

      await entrarNoRegime(a, E.empresa, P, B, E.gestor.usuarioId);
      await depois('entrada no regime (fixture)', { novas: ['regime:'] });

      // ---- Item 1 e 5: opções no regime = só as secundárias, a marca e o nome da principal; nada muda. ----
      const opcoes = await s.opcoesIntegracao(tx, tenant, impP.id, hoje) as Awaited<ReturnType<Servico['opcoesIntegracao']>> & { emRegime?: true; principalNome?: string };
      await depois('opções no regime');
      assert.deepEqual(opcoes.estabelecimentos, [{ id: B, nome: B_NOME }], 'a principal sai da lista pela identidade');
      assert.equal(opcoes.emRegime, true);
      assert.equal(opcoes.principalNome, PRINCIPAL_NOME);
      const opcoesC = await s.opcoesIntegracao(executor(a), C.tenant as never, impC.id, hoje);
      await depois('opções do controle');
      assert.equal(opcoesC.estabelecimentos.length, 2);
      assert.ok(!('emRegime' in opcoesC), 'controle fora do regime sem a marca');

      // ---- Item 1 e 7: simulações no regime. ----
      const nulo = await simular(impP, dec(impP, ev(80), null), 'simular nulo (principal)');
      assert.ok(nulo.pronto, JSON.stringify(nulo.bloqueios));
      assert.equal(nulo.emRegime, true);
      assert.equal(nulo.resumo.contrato.unidade, PRINCIPAL_NOME);
      assert.ok(nulo.resumo.agenda.descricao.includes(`(${PRINCIPAL_NOME})`), nulo.resumo.agenda.descricao);
      assert.notEqual(nulo.resumoHash, nuloAntes.resumoHash, 'o nulo-principal tem hash próprio: a revisão do nulo legado não serve');
      const porId = await simular(impRecusa, dec(impRecusa, ev(82), P), 'simular P pelo id');
      assert.ok(!porId.pronto && porId.bloqueios.includes(NAO_ENCONTRADA), JSON.stringify(porId.bloqueios));
      const alheia = await simular(impRecusa, dec(impRecusa, ev(82), C.unidades[0]), 'simular unidade alheia');
      assert.ok(!alheia.pronto && alheia.bloqueios.includes(NAO_ENCONTRADA), JSON.stringify(alheia.bloqueios));
      const bDepois = await simular(impB, dec(impB, ev(81), B), 'simular B no regime');
      assert.equal(bDepois.resumoHash, bAntes.resumoHash, 'B: hash igual antes e depois da entrada');
      assert.deepEqual(bDepois.resumo, bAntes.resumo);
      const bPassadaDepois = await simular(impPassadaB, dec(impPassadaB, ev(-31), B), 'simular B passada no regime');
      assert.equal(bPassadaDepois.resumoHash, bPassadaAntes.resumoHash, 'B passada: hash igual');
      const nuloPassada = await simular(impPassada, dec(impPassada, ev(-30), null), 'simular nulo passada no regime');
      assert.ok(nuloPassada.pronto, JSON.stringify(nuloPassada.bloqueios));
      assert.equal(nuloPassada.resumo.contrato.unidade, PRINCIPAL_NOME);
      assert.ok(nuloPassada.resumo.agenda.descricao.includes(`(${PRINCIPAL_NOME})`), nuloPassada.resumo.agenda.descricao);
      assert.notEqual(nuloPassada.resumoHash, nuloPassadaAntes.resumoHash, 'festa passada: o nome da principal também amarra o hash');

      // ---- Item 2: confirmações recusadas, nada gravado. ----
      const ctx = ctxIntegracao(E as Cenario);
      const confirmar = (imp: { id: string }, d: unknown, hash: string, chave = randomUUID()) =>
        s.confirmarIntegracao(tx, tenant, ctx, imp.id, { decisoes: d, resumoHash: hash, chave }, hoje, core());
      const rP = await falha(confirmar(impRecusa, dec(impRecusa, ev(82), P), porId.resumoHash));
      assert.deepEqual([rP.codigo, rP.bloqueios?.includes(NAO_ENCONTRADA)], ['INTEGRACAO_BLOQUEADA', true], JSON.stringify(rP));
      await depois('confirmar P pelo id (recusa)');
      const rAlheia = await falha(confirmar(impRecusa, dec(impRecusa, ev(82), C.unidades[0]), alheia.resumoHash));
      assert.deepEqual([rAlheia.codigo, rAlheia.bloqueios?.includes(NAO_ENCONTRADA)], ['INTEGRACAO_BLOQUEADA', true], JSON.stringify(rAlheia));
      await depois('confirmar unidade alheia (recusa)');
      const rAntigo = await falha(confirmar(impP, dec(impP, ev(80), null), nuloAntes.resumoHash));
      assert.equal(rAntigo.codigo, 'RESUMO_DESATUALIZADO', JSON.stringify(rAntigo));
      await depois('confirmar com o hash antigo do nulo (recusa)');

      const precoId = (await a.query('SELECT id::text AS id FROM precos_pacote WHERE pacote_id = $1::uuid', [E.pacote])).rows[0].id;
      const gravado = async (contratoId: string) => (await a.query(`SELECT f.estabelecimento_id::text AS unidade, f.salao_id::text AS salao, f.configuracao_agenda_id::text AS turno,
          f.preco_pacote_id::text AS preco, ci.estabelecimento_id::text AS vinculo, ci.payload_hash AS hash,
          ci.decisoes->'decisoes'->>'estabelecimentoId' AS decisao, ci.decisoes->'resumo'->'contrato'->>'unidade' AS resumo,
          v.snapshot->'evento'->'unidade' AS snapshot,
          (ci.decisoes::jsonb->'decisoes') ? 'estabelecimentoId' AS decisao_chave, jsonb_typeof(ci.decisoes::jsonb->'decisoes'->'estabelecimentoId') AS decisao_tipo,
          (v.snapshot::jsonb->'evento') ? 'unidade' AS snapshot_chave, jsonb_typeof(v.snapshot::jsonb->'evento'->'unidade') AS snapshot_tipo,
          (SELECT a2.dados_depois->>'unidade' FROM auditoria a2 WHERE a2.entidade_id = k.id AND a2.acao = 'CONTRATO_HISTORICO_INTEGRADO') AS auditoria,
          (SELECT count(*)::int FROM auditoria a2 WHERE a2.entidade_id = k.id AND a2.acao = 'CONTRATO_HISTORICO_INTEGRADO') AS auditorias,
          (SELECT json_agg(o.estabelecimento_id) FROM kidmais062_ocupacoes_escopo(f.data_evento, f.data_evento) o WHERE o.fechamento_id = f.id) AS ocupacao
        FROM contratos k JOIN fechamentos f ON f.id = k.fechamento_id JOIN contrato_importacoes ci ON ci.contrato_id = k.id
        JOIN contrato_versoes v ON v.id = ci.contrato_versao_id WHERE k.id = $1::uuid`, [contratoId])).rows;

      // ---- Item 3, 7 e critério 31: sucesso em B com o hash de ANTES do regime (primeira confirmação, mesma revisão); repetição. ----
      const chaveB = randomUUID();
      const okB = await confirmar(impB, dec(impB, ev(81), B), bAntes.resumoHash, chaveB);
      await validarAgora(a);
      assert.equal(okB.reutilizado, false);
      await depois('confirmar B com a revisão anterior ao regime', { novas: NOVAS_SUCESSO, mudam: [`importacao:${impB.id}`] });
      const turnoB = await repo.configuracaoAgenda(tx, HORA.inicio, E.empresa, B);
      assert.deepEqual(await gravado(okB.contratoId), [{
        unidade: B, salao: null, turno: turnoB, preco: precoId, vinculo: B, hash: bAntes.resumoHash,
        decisao: B, resumo: B_NOME, snapshot: { id: B, nome: B_NOME }, auditoria: B, auditorias: 1, ocupacao: [B],
        decisao_chave: true, decisao_tipo: 'string', snapshot_chave: true, snapshot_tipo: 'object',
      }]);
      const repB = await confirmar(impB, dec(impB, ev(81), B), bAntes.resumoHash, chaveB);
      assert.equal(repB.reutilizado, true);
      assert.deepEqual([repB.contratoId, repB.fechamentoId, repB.festaId], [okB.contratoId, okB.fechamentoId, okB.festaId]);
      await depois('repetir B (mesma chave e hash)');

      // ---- Item 3 e critério 31: sucesso na principal, repetição com a mesma chave e o mesmo hash. O contrato de B (mesmo
      // cliente, dia vizinho) virou possível duplicidade da principal, então a revisão é refeita (o hash antigo é recusado) e a
      // confirmação audita o descarte declarado (POSSIVEL_DUPLICIDADE_DESCARTADA). ----
      const rVelhoP = await falha(confirmar(impP, dec(impP, ev(80), null), nulo.resumoHash));
      assert.equal(rVelhoP.codigo, 'RESUMO_DESATUALIZADO', JSON.stringify(rVelhoP));
      await depois('confirmar a principal com a revisão anterior à confirmação de B (recusa)');
      const nuloAgora = await simular(impP, dec(impP, ev(80), null), 'simular nulo depois da confirmação de B');
      assert.ok(nuloAgora.pronto && nuloAgora.emRegime === true && nuloAgora.resumo.contrato.unidade === PRINCIPAL_NOME, JSON.stringify(nuloAgora.bloqueios));
      const chaveP = randomUUID();
      const okP = await confirmar(impP, dec(impP, ev(80), null), nuloAgora.resumoHash, chaveP);
      await validarAgora(a);
      assert.equal(okP.reutilizado, false);
      await depois('confirmar a principal', { novas: [...NOVAS_SUCESSO, 'auditoria/POSSIVEL_DUPLICIDADE_DESCARTADA:'], mudam: [`importacao:${impP.id}`] });
      const turnoNulo = await repo.configuracaoAgenda(tx, HORA.inicio, E.empresa, null);
      assert.deepEqual(await gravado(okP.contratoId), [{
        unidade: null, salao: null, turno: turnoNulo, preco: precoId, vinculo: null, hash: nuloAgora.resumoHash,
        decisao: null, resumo: PRINCIPAL_NOME, snapshot: null, auditoria: null, auditorias: 1, ocupacao: [null],
        // Astra r1 (P3): ->> e o cliente entregam null para chave ausente e para JSON null; a chave tem de EXISTIR com JSON null.
        decisao_chave: true, decisao_tipo: 'null', snapshot_chave: true, snapshot_tipo: 'null',
      }], 'principal: unidade nula no fechamento, no vínculo, nas decisões, no snapshot, na auditoria e na ocupação; nome no resumo');
      const repP = await confirmar(impP, dec(impP, ev(80), null), nuloAgora.resumoHash, chaveP);
      assert.equal(repP.reutilizado, true);
      assert.deepEqual([repP.contratoId, repP.fechamentoId, repP.festaId], [okP.contratoId, okP.fechamentoId, okP.festaId], 'repetição: mesmos ids');
      await depois('repetir a principal (mesma chave e hash)');

      // ---- Item 3: festa passada na principal (histórico, sem ocupar agenda). Revisão refeita depois das confirmações
      // anteriores (fluxo do produto: confirmar sempre a revisão vigente), com a unidade ainda nula-principal no resumo. ----
      const nuloPassadaAgora = await simular(impPassada, dec(impPassada, ev(-30), null), 'simular nulo passada depois das confirmações');
      assert.equal(nuloPassadaAgora.resumo.contrato.unidade, PRINCIPAL_NOME);
      const okPassada = await confirmar(impPassada, dec(impPassada, ev(-30), null), nuloPassadaAgora.resumoHash);
      await validarAgora(a);
      await depois('confirmar a principal, festa passada', { novas: NOVAS_SUCESSO.filter((k) => k !== 'ocupacao:'), mudam: [`importacao:${impPassada.id}`] });
      assert.equal(okPassada.agendaOcupada, false);
      const passada = (await gravado(okPassada.contratoId))[0];
      assert.deepEqual([passada.unidade, passada.vinculo, passada.decisao, passada.resumo, passada.ocupacao], [null, null, null, PRINCIPAL_NOME, null]);
      assert.deepEqual([passada.decisao_chave, passada.decisao_tipo, passada.snapshot_chave, passada.snapshot_tipo], [true, 'null', true, 'null'], 'passada: chaves presentes com JSON null');

    });
  });

  await t.test('19.5 item 4 (servidor): principal POR_SALAO aceita o salão do escopo nulo e recusa o de B', async () => {
    await comTransacao(async (a) => {
      await instalarBase(a);
      const { s } = carregarServico(a, false);
      const tx = executor(a);
      const E = await empresaComUnidades(a, 2);
      const [P, B] = E.unidades;
      const tenant = E.tenant as never;
      const hoje = dia(0);
      await a.query(`INSERT INTO agenda_escopo_config (empresa_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
        VALUES ($1::uuid, 'FIXO', 'POR_SALAO', NULL, 0, $2::uuid)`, [E.empresa, E.usuario]);
      await a.query(`INSERT INTO agenda_escopo_config (empresa_id, estabelecimento_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
        VALUES ($1::uuid, $2::uuid, 'FIXO', 'POR_SALAO', NULL, 0, $3::uuid)`, [E.empresa, B, E.usuario]);
      const salaoP = await id(a, `INSERT INTO agenda_saloes (empresa_id, nome, ordem, ativo) VALUES ($1::uuid, 'Salão da Sede', 1, true) RETURNING id::text AS id`, [E.empresa]);
      const salaoB = await id(a, `INSERT INTO agenda_saloes (empresa_id, estabelecimento_id, nome, ordem, ativo) VALUES ($1::uuid, $2::uuid, 'Salão do Lago', 1, true) RETURNING id::text AS id`, [E.empresa, B]);
      await entrarNoRegime(a, E.empresa, P, B, E.gestor.usuarioId);
      const imp = await importacao(a, E, ev(90));
      const d = (salao?: string) => decisoes(E as Cenario, ev(90), PARCIAL(), null, undefined, salao);
      let foto = await retrato(a, [E.empresa]);
      const depois = async (caso: string, opcoes?: Parameters<typeof conferir>[3]) => { foto = conferir(foto, await retrato(a, [E.empresa]), caso, opcoes); };

      const opcoes = await s.opcoesIntegracao(tx, tenant, imp.id, hoje);
      await depois('opções com salões no regime');
      const escopos = Object.fromEntries(opcoes.saloes.map((e) => [String(e.estabelecimentoId), e.saloes.map((x) => x.id)]));
      assert.deepEqual(escopos, { null: [salaoP], [B]: [salaoB] }, JSON.stringify(opcoes.saloes));
      const semSalao = aberta(await s.simularIntegracao(tx, tenant, imp.id, d(), hoje));
      await depois('simular principal sem salão');
      assert.ok(!semSalao.pronto && semSalao.bloqueios.includes('Escolha o salão da festa.'), JSON.stringify(semSalao.bloqueios));
      const deB = aberta(await s.simularIntegracao(tx, tenant, imp.id, d(salaoB), hoje));
      await depois('simular principal com o salão de B');
      assert.ok(!deB.pronto, JSON.stringify(deB));
      const ctx = ctxIntegracao(E as Cenario);
      const recusa = await falha(s.confirmarIntegracao(tx, tenant, ctx, imp.id, { decisoes: d(salaoB), resumoHash: deB.resumoHash, chave: randomUUID() }, hoje, core()));
      assert.equal(recusa.codigo, 'INTEGRACAO_BLOQUEADA', JSON.stringify(recusa));
      await depois('confirmar principal com o salão de B (recusa)');
      const certo = aberta(await s.simularIntegracao(tx, tenant, imp.id, d(salaoP), hoje));
      await depois('simular principal com o salão dela');
      assert.ok(certo.pronto, JSON.stringify(certo.bloqueios));
      assert.equal(certo.resumo.agenda.salao?.id, salaoP);
      assert.ok(certo.resumo.agenda.descricao.includes(`(${PRINCIPAL_NOME}), no Salão da Sede.`), certo.resumo.agenda.descricao);
      const ok = await s.confirmarIntegracao(tx, tenant, ctx, imp.id, { decisoes: d(salaoP), resumoHash: certo.resumoHash, chave: randomUUID() }, hoje, core());
      await validarAgora(a);
      await depois('confirmar principal com o salão dela', { novas: NOVAS_SUCESSO, mudam: [`importacao:${imp.id}`] });
      const f = (await a.query(`SELECT f.estabelecimento_id::text AS u, f.salao_id::text AS s, v.snapshot_schema_versao AS n FROM contratos k JOIN fechamentos f ON f.id = k.fechamento_id
        JOIN contrato_versoes v ON v.contrato_id = k.id WHERE k.id = $1::uuid`, [ok.contratoId])).rows;
      assert.deepEqual(f, [{ u: null, s: salaoP, n: 3 }]);
    });
  });

  await t.test('19.5 item 6 e critério 31 (rascunho): Human Gate do produto com a mesma representação; repetição = 409 IMPORTACAO_ENCERRADA', async () => {
    await comTransacao(async (a) => {
      await instalarBase(a);
      const { s } = carregarServico(a, false);
      const E = await empresaComUnidades(a, 2);
      const [P, B] = E.unidades;
      await entrarNoRegime(a, E.empresa, P, B, E.gestor.usuarioId);
      const hoje = dia(0);
      // Entrada comum da mesma empresa, para comparar a representação.
      const comum = await importacao(a, E, ev(100));
      const opcoesComuns = await s.opcoesIntegracao(executor(a), E.tenant as never, comum.id, hoje) as Awaited<ReturnType<Servico['opcoesIntegracao']>> & { emRegime?: true; principalNome?: string };
      const gate = await gateDoProduto(a, E, cpfValido(), ev(101));
      const op = gate.opcoes as { estabelecimentos: unknown; emRegime?: true; principalNome?: string; saloes: unknown };
      assert.deepEqual({ estabelecimentos: op.estabelecimentos, emRegime: op.emRegime, principalNome: op.principalNome, saloes: op.saloes },
        { estabelecimentos: opcoesComuns.estabelecimentos, emRegime: opcoesComuns.emRegime, principalNome: opcoesComuns.principalNome, saloes: opcoesComuns.saloes },
        'as duas entradas entregam a mesma representação');
      assert.deepEqual(op.estabelecimentos, [{ id: B, nome: B_NOME }]);
      assert.equal(op.principalNome, PRINCIPAL_NOME);
      const sim = gate.simulacao as { pronto: boolean; emRegime?: true; resumo: { contrato: { unidade: string | null } }; resumoHash: string };
      assert.ok(sim.pronto && sim.emRegime === true && sim.resumo.contrato.unidade === PRINCIPAL_NOME, JSON.stringify(sim));
      // Astra r2 (P3): contagens da empresa imediatamente antes da confirmação; o primeiro sucesso cria um único conjunto.
      const contagens = async () => (await a.query(`SELECT
          (SELECT count(*)::int FROM contrato_importacoes WHERE empresa_id = $1::uuid) AS vinculos,
          (SELECT count(*)::int FROM fechamentos WHERE empresa_id = $1::uuid) AS fechamentos,
          (SELECT count(*)::int FROM contratos k JOIN fechamentos f2 ON f2.id = k.fechamento_id WHERE f2.empresa_id = $1::uuid) AS contratos,
          (SELECT count(*)::int FROM festas fe JOIN contratos k ON k.id = fe.contrato_id JOIN fechamentos f2 ON f2.id = k.fechamento_id WHERE f2.empresa_id = $1::uuid) AS festas,
          (SELECT count(*)::int FROM clientes WHERE empresa_id = $1::uuid) AS clientes,
          (SELECT count(*)::int FROM ia_importacoes WHERE empresa_id = $1::uuid AND id = $2::uuid AND cliente_id IS NOT NULL) AS importacao_com_cliente`, [E.empresa, gate.importacaoId])).rows[0];
      const antes = await contagens();
      const conf = await gate.confirmar();
      assert.equal(conf.status, 200, JSON.stringify(conf.corpo));
      await validarAgora(a);
      const lido = async () => (await a.query(`SELECT i.status, i.versao, i.cliente_id::text AS cliente, ci.id::text AS vinculo, ci.contrato_id::text AS contrato, ci.fechamento_id::text AS fechamento,
          ci.estabelecimento_id::text AS unidade, ci.payload_hash AS hash, ci.decisoes->'decisoes'->>'estabelecimentoId' AS decisao,
          (ci.decisoes::jsonb->'decisoes') ? 'estabelecimentoId' AS decisao_chave, jsonb_typeof(ci.decisoes::jsonb->'decisoes'->'estabelecimentoId') AS decisao_tipo,
          ci.decisoes->'resumo'->'contrato'->>'unidade' AS resumo, f.estabelecimento_id::text AS fechamento_unidade, f.valor_tabela::text AS valor,
          (SELECT count(*)::int FROM contrato_importacoes WHERE empresa_id = i.empresa_id) AS vinculos,
          (SELECT count(*)::int FROM fechamentos WHERE empresa_id = i.empresa_id) AS fechamentos,
          (SELECT count(*)::int FROM clientes WHERE empresa_id = i.empresa_id) AS clientes,
          (SELECT count(*)::int FROM festas fe JOIN contratos k ON k.id = fe.contrato_id JOIN fechamentos f2 ON f2.id = k.fechamento_id WHERE f2.empresa_id = i.empresa_id) AS festas,
          (SELECT count(*)::int FROM auditoria) AS auditoria
        FROM ia_importacoes i JOIN contrato_importacoes ci ON ci.importacao_id = i.id JOIN fechamentos f ON f.id = ci.fechamento_id WHERE i.id = $1::uuid`, [gate.importacaoId])).rows;
      const primeiro = await lido();
      assert.equal(primeiro.length, 1, 'exatamente um vínculo da importação');
      const depoisDoSucesso = await contagens();
      t.diagnostic(`Gate: contagens antes ${JSON.stringify(antes)} e depois ${JSON.stringify(depoisDoSucesso)}`);
      assert.deepEqual(
        { vinculos: depoisDoSucesso.vinculos - antes.vinculos, fechamentos: depoisDoSucesso.fechamentos - antes.fechamentos, contratos: depoisDoSucesso.contratos - antes.contratos,
          festas: depoisDoSucesso.festas - antes.festas, clientes: depoisDoSucesso.clientes - antes.clientes },
        { vinculos: 1, fechamentos: 1, contratos: 1, festas: 1, clientes: 1 },
        'o primeiro sucesso cria exatamente um vínculo, um fechamento, um contrato, uma festa e o cliente novo da importação');
      assert.deepEqual([antes.importacao_com_cliente, depoisDoSucesso.importacao_com_cliente], [0, 1], 'o cliente criado é o da importação do Gate');
      assert.deepEqual([primeiro[0].vinculos, primeiro[0].fechamentos, primeiro[0].clientes, primeiro[0].festas],
        [depoisDoSucesso.vinculos, depoisDoSucesso.fechamentos, depoisDoSucesso.clientes, depoisDoSucesso.festas], 'as contagens de primeiro são as do sucesso');
      assert.deepEqual([primeiro[0].unidade, primeiro[0].fechamento_unidade, primeiro[0].decisao, primeiro[0].resumo, primeiro[0].hash],
        [null, null, null, PRINCIPAL_NOME, sim.resumoHash], 'a decisão nula e o hash do Gate chegam à confirmação');
      assert.deepEqual([primeiro[0].decisao_chave, primeiro[0].decisao_tipo], [true, 'null'], 'Gate: a chave estabelecimentoId existe nas decisões, com JSON null (não ausente)');
      // Astra r3/r4 (P3): retrato completo da empresa pelo helper `retrato` (todas as colunas de cada linha, por id:
      // importação, cliente, fechamento, vínculo, contrato, versão, edição, festa, pagamento, histórico, auditoria e
      // ocupação), capturado depois do primeiro sucesso e conferido logo depois de CADA recusa: nada muda, nada é criado.
      const fotoDoSucesso = await retrato(a, [E.empresa]);
      for (const chave of [`contrato:${primeiro[0].contrato}`, `fechamento:${primeiro[0].fechamento}`, `vinculo:${primeiro[0].vinculo}`])
        assert.ok(fotoDoSucesso.has(chave), `o retrato do sucesso contém ${chave}`);
      assert.equal([...fotoDoSucesso.keys()].filter((k) => k.startsWith('festa:')).length, 1, 'uma festa no retrato do sucesso');
      const repetir = await gate.importar({ acao: 'preparar', importacaoId: gate.importacaoId, versao: gate.versao, integracao: gate.integracao, integracaoHash: sim.resumoHash, planoHash: gate.planoHash });
      assert.equal(repetir.status, 409, JSON.stringify(repetir.corpo));
      assert.equal((repetir.corpo as { codigo?: string }).codigo, 'IMPORTACAO_ENCERRADA', JSON.stringify(repetir.corpo));
      conferir(fotoDoSucesso, await retrato(a, [E.empresa]), 'Gate, depois da recusa do preparar: todas as linhas iguais, nenhuma nova');
      assert.deepEqual(await lido(), primeiro, 'depois da recusa do preparar: a mesma leitura do primeiro resultado');
      const simRepetida = await gate.importar({ acao: 'simular-completa', importacaoId: gate.importacaoId, versao: gate.versao, integracao: gate.integracao });
      assert.equal(simRepetida.status, 409, JSON.stringify(simRepetida.corpo));
      assert.equal((simRepetida.corpo as { codigo?: string }).codigo, 'IMPORTACAO_ENCERRADA', JSON.stringify(simRepetida.corpo));
      conferir(fotoDoSucesso, await retrato(a, [E.empresa]), 'Gate, depois da recusa da simulação completa: todas as linhas iguais, nenhuma nova');
      assert.deepEqual(await lido(), primeiro, 'depois da recusa da simulação completa: a mesma leitura do primeiro resultado');
    });
  });

  for (const cenarioInercia of ['sem a 139', 'com a 139, empresa fora do regime'] as const) {
    await t.test(`19.5 item 8: inércia contra 0bd0ed8c ${cenarioInercia}`, async () => {
      await comTransacao(async (a) => {
        if (cenarioInercia !== 'sem a 139') await instalarBase(a);
        assert.equal((await a.query(`SELECT to_regprocedure('public.kidmais139_em_regime(uuid)') IS NOT NULL AS ok`)).rows[0].ok, cenarioInercia !== 'sem a 139');
        const novo = carregarServico(a, false);
        const antigo = carregarServico(a, true);
        const E = await empresaComUnidades(a, 2);
        const C = await empresaComUnidades(a, 1);
        const [P, B] = E.unidades;
        const hoje = dia(0);
        const impF = await importacao(a, E, ev(110));
        const impPassada = await importacao(a, E, ev(-40));
        const fonte = async () => {
          const i = await novo.repo.lerImportacao(executor(a), E.empresa, impF.id, false);
          return { importacao: i!, cliente: (await novo.repo.clienteDaEmpresa(executor(a), E.empresa, impF.cliente, false))!, clienteNovo: false } as never;
        };
        const ctx = ctxIntegracao(E as Cenario);
        const casos: Array<[string, (s: Servico, tx: DbExecutor) => Promise<unknown>]> = [
          ['opções', (s, tx) => s.opcoesIntegracao(tx, E.tenant as never, impF.id, hoje)],
          ['opções do rascunho', async (s, tx) => s.opcoesIntegracaoRascunho(tx, E.tenant as never, await fonte(), hoje)],
          ['opções empresa de uma unidade', async (s, tx) => s.opcoesIntegracao(tx, C.tenant as never, (await importacaoDe(C)).id, hoje)],
          ...([null, P, B, C.unidades[0]] as Array<string | null>).flatMap((u): Array<[string, (s: Servico, tx: DbExecutor) => Promise<unknown>]> => [
            [`simular ${u ?? 'nulo'}`, (s, tx) => s.simularIntegracao(tx, E.tenant as never, impF.id, decisoes(E as Cenario, ev(110), PARCIAL(), u), hoje)],
            [`simular passada ${u ?? 'nulo'}`, (s, tx) => s.simularIntegracao(tx, E.tenant as never, impPassada.id, decisoes(E as Cenario, ev(-40), PARCIAL(), u), hoje)],
            [`simular rascunho ${u ?? 'nulo'}`, async (s, tx) => s.simularIntegracao(tx, E.tenant as never, impF.id, decisoes(E as Cenario, ev(110), PARCIAL(), u), hoje, await fonte())],
          ]),
          ['confirmar B', async (s, tx) => {
            const d = decisoes(E as Cenario, ev(110), PARCIAL(), B);
            const sim = aberta(await s.simularIntegracao(executor(a), E.tenant as never, impF.id, d, hoje));
            return s.confirmarIntegracao(tx, E.tenant as never, ctx, impF.id, { decisoes: d, resumoHash: sim.resumoHash, chave: '00000000-0000-4000-8000-0000000000b5' }, hoje, core());
          }],
          ['confirmar nulo (recusa)', async (s, tx) => {
            const d = decisoes(E as Cenario, ev(110), PARCIAL(), null);
            const sim = aberta(await s.simularIntegracao(executor(a), E.tenant as never, impF.id, d, hoje));
            return s.confirmarIntegracao(tx, E.tenant as never, ctx, impF.id, { decisoes: d, resumoHash: sim.resumoHash, chave: randomUUID() }, hoje, core());
          }],
        ];
        const importacoesC = new Map<string, Awaited<ReturnType<typeof importacao>>>();
        async function importacaoDe(c: Empresa) {
          if (!importacoesC.has(c.empresa)) importacoesC.set(c.empresa, await importacao(a, c, ev(111)));
          return importacoesC.get(c.empresa)!;
        }
        await importacaoDe(C);
        /**
         * Astra r2 (P3): os DTOs de opções e de simulação são comparados integralmente (só o JSON das datas). Na confirmação,
         * os ids que o banco gera de novo a cada execução (desfeita no savepoint) viram marcadores, e só nesses campos.
         */
        const GERADOS_NA_CONFIRMACAO = new Set(['contratoId', 'fechamentoId', 'festaId', 'pagamentoId']);
        const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
        const marcadosNaConfirmacao: string[] = [];
        const normalizarConfirmacao = (x: unknown, caminho = ''): unknown => {
          if (Array.isArray(x)) return x.map((v, i) => normalizarConfirmacao(v, `${caminho}[${i}]`));
          if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => {
            if (GERADOS_NA_CONFIRMACAO.has(k) && typeof v === 'string' && UUID.test(v)) { marcadosNaConfirmacao.push(`${caminho}.${k}`); return [k, '<gerado>']; }
            if (k === 'destino' && typeof v === 'string' && /^\/admin\/contratos\?contratoId=[0-9a-f-]{36}$/.test(v)) { marcadosNaConfirmacao.push(`${caminho}.${k}`); return [k, '<destino>']; }
            return [k, normalizarConfirmacao(v, `${caminho}.${k}`)];
          }));
          return x;
        };
        const executar = async (s: Servico, nome: string, caso: (s: Servico, tx: DbExecutor) => Promise<unknown>) => {
          await a.query('SAVEPOINT inercia_p5');
          const { tx, sql } = contado(a);
          let saida: unknown;
          try { saida = { ok: await caso(s, tx) }; } catch (e) { saida = { erro: erroDe(e) }; }
          await a.query('ROLLBACK TO SAVEPOINT inercia_p5');
          const json = JSON.parse(JSON.stringify(saida ?? null)) as unknown;
          return { saida: nome.startsWith('confirmar ') ? normalizarConfirmacao(json) : json, sql };
        };
        let idas = 0;
        for (const [nome, caso] of casos) {
          const velho = await executar(antigo.s, nome, caso);
          const atual = await executar(novo.s, nome, caso);
          assert.deepEqual(atual.saida, velho.saida, `${cenarioInercia}, ${nome}: DTO, avaliação e hash iguais`);
          assert.equal(atual.sql.length, velho.sql.length, `${cenarioInercia}, ${nome}: ZERO idas a mais (${velho.sql.length} × ${atual.sql.length})`);
          const diferentes = atual.sql.map((q, i) => [q, velho.sql[i]]).filter(([q, v]) => q !== v);
          for (const [q, v] of diferentes) {
            const catalogo = /to_regclass\('public\.contrato_importacoes'\)/.test(v) && /kidmais139_em_regime\(uuid\)/.test(q);
            const unidades = /FROM (public\.)?estabelecimentos/.test(v) && /FROM public\.estabelecimentos/.test(q);
            // D-EX-1 (29/12/2026): as duas leituras de pacote deixam de fora o excluído, e nada mais nelas muda.
            const excluido = ['p', 'pacotes'].some((alias) => q.replace(` AND NOT ${sqlPacoteExcluido(alias)}`, '') === v);
            assert.ok(catalogo || unidades || excluido, `${cenarioInercia}, ${nome}: só a sondagem do catálogo, a leitura das unidades e a do pacote excluído mudam de texto:\n${v}\n×\n${q}`);
          }
          idas += atual.sql.length;
        }
        t.diagnostic(`inércia ${cenarioInercia}: ${casos.length} casos, ${idas} idas iguais às de 0bd0ed8c; marcadores só em ${[...new Set(marcadosNaConfirmacao)].join(', ')}`);
      });
    });
  }
});

/**
 * Caminho do PRODUTO pelo rascunho (como importacao-v3-desistir): envio do PDF → importação aberta e revisada →
 * opções e simulação completas (atenderImportacao) → preparar (Human Gate com preview) → confirmação do Gate
 * (atenderOperacao → acao.executar → integração pela porta da rota, portaImportacaoCom). O pool global aponta para a
 * conexão da suíte com BEGIN/COMMIT como savepoints (poolNaTransacao), dentro da transação desfeita.
 */
async function gateDoProduto(a: Client, c: Empresa, cpf: string, e: Evento) {
  const tenantTx = carregar<typeof import('../../saas/provar-tenant.ts')>('lib/saas/provar-tenant.ts');
  const docs = carregar<typeof import('../../inteligencia/documentos/upload.ts')>('lib/inteligencia/documentos/upload.ts');
  const repoDocs = carregar<typeof import('../../importacao-contrato/repositorio-documentos.ts')>('lib/importacao-contrato/repositorio-documentos.ts');
  const revisao = carregar<typeof import('../../inteligencia/importacao/revisao.ts')>('lib/inteligencia/importacao/revisao.ts');
  const acoesMod = carregar<typeof import('../../inteligencia/acoes/modulo.ts')>('lib/inteligencia/acoes/modulo.ts');
  const operacoes = carregar<typeof import('../../inteligencia/acoes/operacoes.ts')>('lib/inteligencia/acoes/operacoes.ts');
  const acaoImp = carregar<typeof import('../../inteligencia/importacao/acao.ts')>('lib/inteligencia/importacao/acao.ts');
  const { repositorioOperacoesPostgres } = carregar<typeof import('../../ia-persistencia/operacoes.ts')>('lib/ia-persistencia/operacoes.ts');
  const rota = carregar<{ portaImportacaoCom(s: { atual(): Promise<{ usuario_id: string; autenticado_em: string }>; token(): string; userAgent(): string | null }): import('../../inteligencia/importacao/acao.ts').PortaImportacao }>(
    'app/api/admin/inteligencia/importacoes/composicao.ts');
  const sessaoId = (await a.query<{ id: string }>('SELECT id::text FROM sessoes_administrativas WHERE usuario_id = $1::uuid ORDER BY autenticado_em DESC LIMIT 1', [c.usuario])).rows[0]!.id;
  const sessao = { id: sessaoId, usuario_id: c.usuario, papel: 'ADMINISTRATIVO' };
  const env = {
    INTELIGENCIA_ENABLED: 'true', AI_CONTRACT_IMPORT_ENABLED: 'true', CONTRACT_IMPORT_INTEGRATION_ENABLED: 'true',
    RENDER: 'true', RENDER_SERVICE_ID: 'srv-daif418ae00c73e8k2gg', IMPORTACAO_COTA_DISPENSADA: 'srv-daif418ae00c73e8k2gg',
  };
  const base = {
    env, autenticar: async () => sessao, withTenantTransaction: tenantTx.withTenantTransaction, agora: () => new Date(), requestId: randomUUID,
    registrar: () => undefined, relogio: () => 0,
  };
  const porta = rota.portaImportacaoCom({ atual: async () => ({ usuario_id: c.usuario, autenticado_em: new Date().toISOString() }), token: () => c.token, userAgent: () => 'u2r-p5-gate' });
  const gate = { repositorio: repositorioOperacoesPostgres, agora: () => new Date(), novoId: randomUUID, ttlConfirmacaoSegundos: 600 };
  const acao = acaoImp.criarAcaoImportacao(porta);
  const depsImp = { ...base, importacao: porta, gate, acao } as never;
  const corpo = (r: { status: number; corpo: unknown }) => { assert.equal(r.status, 200, JSON.stringify(r.corpo)); return (r.corpo as { data: Record<string, unknown> }).data; };
  const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const cpfFormatado = `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
  const linhas = [
    ['Contratante: Mariana Souza Lima', `CPF ${cpfFormatado}`, 'Telefone: (11) 98765-4321', `Data do evento: ${br(e.data)}`, `Horário: ${e.inicio} às ${e.fim}`, '50 convidados', 'Pacote: Festa Completa tabela 2019'],
    ['Valor do pacote: R$ 8.400,00', 'Adicionais: R$ 500,00', 'Valor total: R$ 8.900,00', `Entrada de R$ 2.900,00 em ${br(dia(-60))}`, `Parcela 1 de R$ 6.000,00 vencimento ${br(dia(30))}`],
  ];
  const documento = corpo(await docs.atenderDocumento({ empresaSolicitada: c.empresa, lerArquivo: async () => ({ nome: 'contrato.pdf', tipo: 'application/pdf', bytes: pdfContrato(linhas) }) },
    { ...base, documentos: { disponivel: repoDocs.documentosDisponiveis, registrarDocumento: repoDocs.registrarDocumento, registrarExtracao: repoDocs.registrarExtracao, ultimaExtracao: repoDocs.ultimaExtracao }, roteador: null } as never)) as { documentoId: string };
  const importarCru = async (pedido: object) => await revisao.atenderImportacao({ lerCorpo: async () => pedido, empresaSolicitada: c.empresa }, depsImp) as { status: number; corpo: unknown };
  const importar = async (pedido: object) => corpo(await importarCru(pedido));
  let imp = (await importar({ acao: 'abrir', documentoId: documento.documentoId })).importacao as { id: string; versao: number; extracao: { secoes: Array<{ campos: Array<{ id: string; estado: string }> }> } };
  for (const campo of imp.extracao.secoes.flatMap((s) => s.campos).filter((x) => x.estado === 'PRECISA_REVISAO')) {
    imp = (await importar({ acao: 'revisar', importacaoId: imp.id, versao: imp.versao, campoId: campo.id, confirmarDivergencia: true })).importacao as typeof imp;
  }
  const opcoes = (await importar({ acao: 'opcoes-completas', importacaoId: imp.id, versao: imp.versao })).opcoes;
  // Principal: o campo presente com null (a tela traduz o sentinela).
  const integracao = {
    situacaoContrato: 'VIGENTE', estabelecimentoId: null, pacoteReferenciaId: c.pacote, aniversariante: 'Lia',
    evento: { data: e.data, horarioInicio: e.inicio, horarioFim: e.fim, convidados: 50 }, valorContratadoCentavos: 890000, motivos: {},
    financeiro: { situacao: 'NAO_CONFERIDO' }, outroContratoConfirmado: false, motivoOutroContrato: '', conferenciaDeclarada: true,
  };
  const simulada = await importar({ acao: 'simular-completa', importacaoId: imp.id, versao: imp.versao, integracao });
  assert.ok(simulada.simulacao, `plano da importação não ficou pronto: ${JSON.stringify(simulada.plano)}`);
  const sim = simulada.simulacao as { pronto: boolean; resumoHash: string; planoHash: string };
  assert.ok(sim.pronto, JSON.stringify(simulada.simulacao));
  const preparo = await importar({ acao: 'preparar', importacaoId: imp.id, versao: imp.versao, integracao, integracaoHash: sim.resumoHash, planoHash: sim.planoHash });
  const rascunho = preparo.gate as { tipo: string; rascunho: { operacaoId: string; versao: number; payloadHash: string } };
  assert.equal(rascunho.tipo, 'preview');
  const modulo = acoesMod.criarModuloAcoes([acao], gate);
  const confirmar = async () => await operacoes.atenderOperacao({ lerCorpo: async () => ({ operacaoId: rascunho.rascunho.operacaoId, versao: rascunho.rascunho.versao, payloadHash: rascunho.rascunho.payloadHash, decisao: 'confirmar' }), empresaSolicitada: c.empresa } as never,
    { ...base, acoes: modulo } as never) as { status: number; corpo: unknown };
  return { opcoes, simulacao: simulada.simulacao, confirmar, importar: importarCru, importacaoId: imp.id, versao: imp.versao, integracao, planoHash: sim.planoHash };
}

/** PDF sintético de contrato em papel (Helvetica, sem compressão), uma linha por Tj — o formato de importacao-v3-desistir. */
function pdfContrato(paginas: string[][]) {
  const escapar = (s: string) => s.replace(/[\\()]/g, (x) => `\\${x}`);
  const objetos: string[] = [];
  const kids: number[] = [];
  paginas.forEach((linhas, i) => {
    const conteudo = linhas.map((l, k) => `BT /F1 10 Tf 1 0 0 1 50 ${750 - k * 16} Tm (${escapar(l)}) Tj ET`).join('\n');
    kids.push(4 + i * 2);
    objetos[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /Contents ${5 + i * 2} 0 R >>`;
    objetos[5 + i * 2] = `<< /Length ${Buffer.byteLength(conteudo, 'latin1')} >>\nstream\n${conteudo}\nendstream`;
  });
  objetos[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objetos[2] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} /Resources << /Font << /F1 3 0 R >> >> >>`;
  objetos[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  const corpo = objetos.map((o, n) => (o ? `${n} 0 obj\n${o}\nendobj\n` : '')).join('');
  return new Uint8Array(Buffer.from(`%PDF-1.4\n${corpo}%%EOF\n`, 'latin1'));
}
