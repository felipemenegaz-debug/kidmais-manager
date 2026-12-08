import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Client } from 'pg';
import { Client as ClienteMcp, InMemoryTransport } from '@modelcontextprotocol/client';
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from '../../comercial/postgres-descartavel.ts';
import { cenario, dia, representante, validarAgora } from '../../../scripts/integracao-importados-test-support.ts';
import { idSalaoFixture } from '../../../scripts/guarda-salao-fixture-test-support.ts';
import { carregarComBanco, executor } from '../../marketing/harness-postgres.ts';
import { travarConfiguracaoAgenda } from '../../agenda/trava-configuracao.ts';
import { consultarDisponibilidadePeriodo } from '../../disponibilidade/services/availability.service.ts';
import type { DisponibilidadeDataPublica } from '../../disponibilidade/services/models.ts';
import type { DbExecutor } from '../../db/contracts.ts';
import { ENV_OK, deps as depsDeTeste, mundo } from './apoio-mcp.test.ts';
import { dtoDatasLivres, type DependenciasFerramentasMcp, type PrincipalMcp } from './ferramentas.ts';
import { fabricaServidor } from './servidor.ts';

/**
 * U2r passo 7a (LOCAL 02/12/2026): datas livres do MCP no regime de várias unidades (139). Seções 23 e 24 do plano
 * (u2r-plano-tecnico.md), 23.4 itens 3 e 4 e critérios 32 e 33. Modelo descartável 131 (tem a 062, não tem a 139); a
 * suíte instala 133, 138, 139 e 140 dentro de uma transação desfeita, com as FKs ativas (validarAgora confere as
 * diferidas). Fixture da 6.2: A no regime (principal P e B; guarda kidmais_139_guarda desligada só no INSERT, religada e
 * conferida com tgenabled = 'O'); nomes da empresa, da principal, de B, do turno e do salão DIFERENTES entre si e com
 * telefone e marcação; C fora do regime com duas unidades elegíveis, D com uma e E com nenhuma.
 *  - A pela composição real (app/api/mcp/dependencias.ts) e pelo cliente oficial do MCP (listar e chamar): PRINCIPAL, as
 *    datas e os horários da principal (data bloqueada só em B continua livre; data com a principal ocupada não é livre,
 *    com B livre), capacidade por salão só em B ⇒ capacidadeConferida=false e o texto novo, nenhum nome em content,
 *    structuredContent ou erro; estado relido por id depois de cada chamada.
 *  - Critério 32: em A, as idas reais da dependência nova são as MESMAS (texto e ordem) da cópia fixa de 575a0b26.
 *  - Critério 33: tools/list publica o significado de PRINCIPAL e AGENDA_NAO_CONFIGURADA para a unidade consultada.
 *  - A com horário só em B (sem turnos globais aplicáveis e sem modo livre) ⇒ AGENDA_NAO_CONFIGURADA com a mensagem da principal.
 *  - 23.4 item 4: inércia contra as cópias fixas de 575a0b26 (dependencias.ts e ferramentas.ts, blob conferido) sem a
 *    139 e, com ela, fora do regime com zero, uma e várias elegíveis: respostas, erros e idas reais iguais.
 */
const ler = (f: string) => readFileSync(f, 'utf8');
const BASE = [
  'database/checks/20261123_133_precheck.sql', 'database/migrations/20261123_133_ocupacoes_por_empresa.sql', 'database/checks/20261123_133_postcheck.sql',
  'database/checks/20261130_138_precheck.sql', 'database/migrations/20261130_138_unidades_liberacao.sql', 'database/checks/20261130_138_postcheck.sql',
  'database/checks/20261130_139_precheck.sql', 'database/migrations/20261130_139_unidades_regime.sql', 'database/checks/20261130_139_postcheck.sql',
  'database/checks/20261130_140_precheck.sql', 'database/migrations/20261130_140_unidades_composicao.sql', 'database/checks/20261130_140_postcheck.sql',
].map(ler);
const ARQUIVO_FIXTURE = 'lib/integracoes/mcp/regime-unidades-u2r-p7a.postgres.test.ts';
const ANTERIOR = {
  dependencias: 'app/api/mcp/dependencias-anterior-575a0b26.ts.txt',
  ferramentas: 'lib/integracoes/mcp/ferramentas-anterior-575a0b26.ts.txt',
};
const BLOBS: Record<string, string> = {
  [ANTERIOR.dependencias]: '55d30b07859f6a77c26f21bf6ee78cada18965c6', // git rev-parse 575a0b26:app/api/mcp/dependencias.ts
  [ANTERIOR.ferramentas]: 'f72c31d302ed89194b326eadb6dc970c4daaed2d', // git rev-parse 575a0b26:lib/integracoes/mcp/ferramentas.ts
};
const HABILITAR = `INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova U2r p7a')`;
/** Nomes cadastrados com telefone e marcação; todos diferentes entre si. Nenhum pode sair pelo MCP. */
const NOMES = {
  empresa: 'Buffet <b>Alegria</b> fone (61) 99111-0001',
  principal: 'Sede <i>Matriz</i> tel 61 98222-0002',
  b: 'Unidade <script>Lago</script> 61 97333-0003',
  turnoPrincipal: 'Manha <u>Matriz</u> 61 96444-0004',
  turnoB: 'Tarde <em>Lago</em> 61 95555-0005',
  salao: 'Salao <s>Azul</s> 61 94666-0006',
};
/** O que não pode aparecer: cada nome inteiro e os pedaços distintivos (palavra, marcação e telefone). */
const PROIBIDOS = [
  ...Object.values(NOMES), 'Alegria', 'Matriz', 'Lago', 'Azul', '<b>', '<i>', '<script>', '<u>', '<em>', '<s>',
  '99111', '98222', '97333', '96444', '95555', '94666', 'Empresa 061', 'Unidade 1', 'Unidade 2',
];
const MSG_AGENDA_LEGADA = 'A agenda desta empresa ainda não tem horários configurados no iA.Fest, então não é possível dizer quais datas estão livres. Isso não é ausência de festas nem falta de permissão; não pede nova conexão.';
const MSG_AGENDA_PRINCIPAL = 'A unidade principal desta empresa ainda não tem horários configurados que se apliquem a ela no iA.Fest, então não é possível dizer quais datas estão livres. Isso não é ausência de festas nem falta de permissão; não pede nova conexão.';
const CAPACIDADE_PRINCIPAL = (n: number) => ` A capacidade para ${n} convidados não foi conferida na unidade consultada (sem capacidade por salão configurada nela): só a ocupação.`;
const CAPACIDADE_LEGADA = (n: number) => ` A empresa não tem capacidade por salão configurada: ${n} convidados não foram conferidos, só a ocupação.`;
const AGORA = new Date();
const ENV = (empresas: string[]) => ({ ...ENV_OK, MCP_TENANT_ALLOWLIST: empresas.join(',') });

type Ferramentas = typeof import('./ferramentas.ts');
type Disponibilidade = DependenciasFerramentasMcp['disponibilidade'];
type Versao = { disponibilidade: Disponibilidade; f: Ferramentas; antigo: boolean };

/** Blob do git sobre o texto em LF (o mesmo hash com core.autocrlf ligado ou não). */
function blob(arquivo: string) {
  const conteudo = Buffer.from(readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
  return createHash('sha1').update(`blob ${conteudo.length}\0`).update(conteudo).digest('hex');
}
/**
 * Composição real do canal (dependencias.ts) com o banco da suíte: o transporte é dublado só para capturar as
 * dependências das ferramentas; `disponibilidade` é a de produção. A antiga vem das cópias fixas de 575a0b26.
 */
function carregarVersao(a: Client, antigo: boolean): Versao {
  if (antigo) for (const [arquivo, esperado] of Object.entries(BLOBS)) assert.equal(blob(arquivo), esperado, `cópia fixa alterada: ${arquivo}`);
  const capturar = { criarTransporteMcp: (d: { ferramentas: DependenciasFerramentasMcp }) => d };
  const mod = carregarComBanco(antigo ? ANTERIOR.dependencias : 'app/api/mcp/dependencias.ts', a, () => null, { 'integracoes/mcp/servidor': capturar }, new Map()) as
    { transporteMcp(): { ferramentas: DependenciasFerramentasMcp } };
  const f = carregarComBanco(antigo ? ANTERIOR.ferramentas : 'lib/integracoes/mcp/ferramentas.ts', a, () => null, {}, new Map()) as Ferramentas;
  return { disponibilidade: mod.transporteMcp().ferramentas.disponibilidade, f, antigo };
}

async function instalarBase(a: Client) {
  await a.query('SET CONSTRAINTS ALL IMMEDIATE');
  await a.query('SET CONSTRAINTS ALL DEFERRED');
  for (const sql of BASE) await a.query(semTransacaoExplicita(sql));
}
/** Seção 6.2, item 1: guarda desligada só no INSERT, religada e conferida; ela volta a recusar escrita. */
async function entrarNoRegime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query('ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda');
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2r p7a')`,
    [empresa, principal, b, ator]);
  await a.query('ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda');
  assert.equal((await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0].tgenabled, 'O', 'guarda da 139 religada');
  await a.query('SAVEPOINT guarda');
  await assert.rejects(a.query('DELETE FROM empresa_unidades_regime WHERE empresa_id = $1::uuid', [empresa]), /139: regime de unidades fechado/);
  await a.query('ROLLBACK TO SAVEPOINT guarda');
  assert.equal((await a.query('SELECT public.kidmais139_em_regime($1::uuid) AS r', [empresa])).rows[0].r, true);
}
async function comTransacao(corpo: (a: Client) => Promise<void>) {
  const a = await conectarDescartavel();
  try {
    await a.query('BEGIN');
    await corpo(a);
  } finally {
    await a.query('ROLLBACK').catch(() => undefined);
    await encerrarDescartavel(a);
  }
}
function contado(a: Client) {
  const sql: string[] = [];
  const base = executor(a);
  const tx: DbExecutor = { query(texto, valores) { sql.push(texto); return base.query(texto, valores); } };
  return { tx, sql };
}

/** Empresa com `n` unidades; `elegiveis` delas habilitadas (agendáveis). Nomes opcionais para a empresa e as unidades. */
async function empresa(a: Client, n: number, elegiveis = n, nomes: { empresa?: string; unidades?: string[] } = {}) {
  const c = await cenario(a, n);
  const gestor = await representante(a, c);
  if (nomes.empresa) await a.query('UPDATE empresas SET nome = $2 WHERE id = $1::uuid', [c.empresa, nomes.empresa]);
  for (const [i, nome] of (nomes.unidades ?? []).entries()) await a.query('UPDATE estabelecimentos SET nome = $2 WHERE id = $1::uuid', [c.unidades[i], nome]);
  for (const u of c.unidades.slice(0, elegiveis)) await a.query(HABILITAR, [c.empresa, u, gestor.usuarioId]);
  return { ...c, gestor };
}
async function turno(a: Client, empresaId: string, unidade: string | null, nome: string, inicio: string, fim: string) {
  const r = await a.query(`INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, tolerancia_inicio_minutos, passo_inicio_minutos,
      ordem_exibicao, empresa_id, estabelecimento_id, capacidade) VALUES ($1, $2, $3, $4, 0, 30, 1, $5::uuid, $6::uuid, 1) RETURNING id::text AS id`,
  [`P7A_${Math.random().toString(36).slice(2, 10).toUpperCase()}`, nome, inicio, fim, empresaId, unidade]);
  return r.rows[0].id as string;
}
async function bloquear(a: Client, empresaId: string, unidade: string | null, data: string) {
  await a.query(`INSERT INTO bloqueios_agenda (empresa_id, estabelecimento_id, data, dia_inteiro, motivo, ativo) VALUES ($1::uuid, $2::uuid, $3::date, true, 'Prova U2r p7a', true)`,
    [empresaId, unidade, data]);
}
/** Festa CONFIRMADA na unidade nula (a principal no regime), no turno informado; gatilhos diferidos disparados já. */
async function ocupar(a: Client, c: { empresa: string; pacote: string }, data: string, configuracao: string, inicio: string, fim: string) {
  await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: 'COMPARTILHADA', linha: 'JA_TRAVADA' });
  const f = await idSalaoFixture(a, ARQUIVO_FIXTURE, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
        categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, status, salao_id)
      SELECT $1::date, $5::time, $6::time, $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100,
             'ATENDIMENTO_KIDMAIS', NULL, 'AGUARDANDO_CONTRATO', NULL FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid RETURNING fechamentos.id`,
  [data, configuracao, c.empresa, c.pacote, inicio, fim]);
  await a.query(`UPDATE fechamentos SET status = 'CONFIRMADO' WHERE id = $1::uuid`, [f]);
  await validarAgora(a);
  return f;
}

/** Retrato por id do estado das empresas (e dos turnos globais): cada linha pela chave `tabela:id`. */
async function retrato(a: Client, empresas: string[]) {
  const linhas = new Map<string, string>();
  const temRegime = (await a.query(`SELECT to_regclass('public.empresa_unidades_regime') IS NOT NULL AS ok`)).rows[0].ok as boolean;
  const consultas: Array<[string, string]> = [
    ['empresa', 'SELECT t.* FROM empresas t WHERE t.id = ANY($1::uuid[])'],
    ['unidade', 'SELECT t.* FROM estabelecimentos t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['habilitacao', 'SELECT t.* FROM agenda_062_unidades_habilitacao t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['turno', 'SELECT t.* FROM configuracao_agenda t WHERE t.empresa_id = ANY($1::uuid[]) OR t.empresa_id IS NULL'],
    ['bloqueio', 'SELECT t.* FROM bloqueios_agenda t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['fechamento', 'SELECT t.* FROM fechamentos t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['escopo', 'SELECT t.* FROM agenda_escopo_config t WHERE t.empresa_id = ANY($1::uuid[])'],
    ['salao', 'SELECT t.* FROM agenda_saloes t WHERE t.empresa_id = ANY($1::uuid[])'],
    ...(temRegime ? [['regime', 'SELECT t.empresa_id AS id, t.* FROM empresa_unidades_regime t WHERE t.empresa_id = ANY($1::uuid[])'] as [string, string]] : []),
  ];
  for (const [prefixo, sql] of consultas) {
    const r = await a.query(`SELECT coalesce(to_jsonb(x)->>'id', md5(to_jsonb(x)::text)) AS k, to_jsonb(x)::text AS v FROM (${sql}) x`, [empresas]);
    for (const l of r.rows) linhas.set(`${prefixo}:${l.k}`, l.v);
  }
  return linhas;
}
function conferir(antes: Map<string, string>, depois: Map<string, string>, caso: string, novas: string[] = []) {
  for (const [k, v] of antes) {
    assert.ok(depois.has(k), `${caso}: ${k} apagado`);
    assert.equal(depois.get(k), v, `${caso}: ${k} mudou`);
  }
  const criadas = [...depois.keys()].filter((k) => !antes.has(k)).map((k) => k.slice(0, k.indexOf(':') + 1)).sort();
  assert.deepEqual(criadas, [...novas].sort(), `${caso}: linhas novas`);
  return depois;
}

const principalDe = (empresaId: string): PrincipalMcp => ({
  concessaoId: 'c-p7a', usuarioId: 'u-p7a', empresaId, clientId: 'https://chatgpt.com/oauth/client.json', escopos: ['agenda:read'], papel: 'ADMINISTRATIVO',
});
/** Dependências do canal: tenant e concessão simulados (sem SQL); a disponibilidade é a da composição carregada, no executor contado. */
function depsCom(disponibilidade: Disponibilidade, tx: DbExecutor, empresas: string[]): DependenciasFerramentasMcp {
  return depsDeTeste(mundo(), ENV(empresas), [], {
    agora: () => AGORA,
    withTenantTransaction: (async (sessao, empresaId, work) => work(tx, { empresaComprovada: empresaId, membershipId: `m-${empresaId}`, usuarioId: sessao.usuario_id, papelAtual: sessao.papel })) as DependenciasFerramentasMcp['withTenantTransaction'],
    disponibilidade,
  });
}
type Args = { inicio: string; fim: string; convidados?: number };
/** Uma chamada da ferramenta pela versão dada, dentro de um savepoint desfeito; devolve a saída (ou o erro) e as idas reais. */
async function executar(a: Client, v: Versao, empresaId: string, args: Args, empresas: string[]) {
  await a.query('SAVEPOINT p7a');
  const { tx, sql } = contado(a);
  let saida: unknown;
  try {
    saida = { ok: await v.f.executarFerramentaMcp('kidmais_consultar_datas_livres', args, principalDe(empresaId), depsCom(v.disponibilidade, tx, empresas)) };
  } catch (e) {
    const x = e as { constructor: { name: string }; codigo?: string; resultado?: string; message?: string };
    saida = { erro: { classe: x.constructor.name, codigo: x.codigo, resultado: x.resultado, mensagem: x.message } };
  }
  await a.query('ROLLBACK TO SAVEPOINT p7a');
  await a.query('RELEASE SAVEPOINT p7a');
  // F4b: só a frase da fonte mudou (a cópia fixa de 575a0b26 dizia "reservas confirmadas"); r7 (Astra P3): a troca vale só
  // para a referência, e a saída atual é comparada sem transformar; r8 (Astra P3): só na observação, sem tocar os demais
  // campos nem os erros.
  const s = JSON.parse(JSON.stringify(saida)) as { ok?: Saida; erro?: { classe: string; codigo?: string; resultado?: string; mensagem?: string } };
  if (v.antigo && s.ok && typeof s.ok.observacao === 'string')
    s.ok = { ...s.ok, observacao: s.ok.observacao.split('(reservas confirmadas e bloqueios)').join('(festas, horários reservados e bloqueios)') };
  return { saida: s, sql };
}
type Saida = ReturnType<Ferramentas['dtoDatasLivres']>;

/** Cliente OFICIAL do MCP (SDK) ligado ao servidor real do canal em memória: lista as ferramentas e chama datas_livres. */
async function peloCliente(ferramentas: DependenciasFerramentasMcp, empresaId: string, args: Args, empresas: string[]) {
  const p = principalDe(empresaId);
  const servidor = fabricaServidor({ oauth: { env: ENV(empresas) } as never, ferramentas, limitador: {} as never })(
    { authInfo: { token: 't-p7a', clientId: p.clientId, scopes: [...p.escopos], extra: { principal: p } } });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  const cliente = new ClienteMcp({ name: 'prova-u2r-p7a', version: '1.0.0' });
  await cliente.connect(ladoCliente);
  try {
    const { tools } = await cliente.listTools();
    const r = await cliente.callTool({ name: 'kidmais_consultar_datas_livres', arguments: args }) as
      { isError?: boolean; content: Array<{ type: string; text?: string }>; structuredContent?: Record<string, unknown> };
    return { tools, r };
  } finally {
    await cliente.close();
    await servidor.close();
  }
}
function semNomes(caso: string, ...textos: string[]) {
  for (const t of textos) for (const proibido of PROIBIDOS) assert.ok(!t.includes(proibido), `${caso}: "${proibido}" apareceu na saída do MCP`);
}
/** Datas e horários exatos: por dia, livre/motivo e cada período (início-fim, livre e primeiro e último inícios livres). */
const datas = (dias: Saida['dias']) => dias.map((d) => ({
  data: d.data, livre: d.livre, motivo: d.motivo,
  periodos: d.periodos.map((p) => `${p.inicioPadrao}-${p.fimPadrao} ${p.livre ? `livre ${p.horariosLivres} ${p.primeiroInicioLivre}..${p.ultimoInicioLivre}` : 'ocupado'}`),
}));
/** Fonte bruta de uma unidade (sem o MCP), projetada do mesmo jeito: mostra o que B tem para comparar com a principal. */
async function brutoDaUnidade(a: Client, escopo: { empresaId: string; estabelecimentoId: string | null }, inicio: string, fim: string, convidados?: number) {
  const dias = await consultarDisponibilidadePeriodo(inicio, fim, executor(a), undefined, escopo, { duracaoMinutos: null, convidados: convidados ?? null, incluirCombinados: true }) as DisponibilidadeDataPublica[];
  return { dias, dto: dtoDatasLivres(dias, inicio, fim, convidados ?? null, { hoje: '2000-01-01', hora: '00:00' }, 'EMPRESA') };
}

test('U2r passo 7a: datas livres do MCP no regime de várias unidades', { timeout: 600_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== 'kidmais_pacotes_v1_descartavel') {
    t.skip('PostgreSQL descartável sem opt-in');
    return;
  }
  const [X, Y, Z] = [dia(40), dia(41), dia(42)];

  await t.test('23.4 item 3 e critérios 32 e 33: A no regime pela composição real e pelo cliente oficial', async () => {
    await comTransacao(async (a) => {
      await instalarBase(a);
      const novo = carregarVersao(a, false);
      const antigo = carregarVersao(a, true);
      const A = await empresa(a, 2, 2, { empresa: NOMES.empresa, unidades: [NOMES.principal, NOMES.b] });
      const [P, B] = A.unidades;
      const C = await empresa(a, 2);
      const D = await empresa(a, 1);
      const E = await empresa(a, 1, 0);
      const empresas = [A.empresa, C.empresa, D.empresa, E.empresa];
      // Turnos distinguíveis: a principal (nível empresa, unidade nula) das 10 às 14; B (nível unidade) das 15 às 19.
      const turnoP = await turno(a, A.empresa, null, NOMES.turnoPrincipal, '10:00', '14:00');
      await turno(a, A.empresa, B, NOMES.turnoB, '15:00', '19:00');
      await entrarNoRegime(a, A.empresa, P, B, A.gestor.usuarioId);
      // X: bloqueio só de B (no regime não alcança a principal). Y: a principal ocupada (festa confirmada na unidade nula).
      await bloquear(a, A.empresa, B, X);
      await ocupar(a, A, Y, turnoP, '10:00', '14:00');
      await validarAgora(a);
      assert.deepEqual((await a.query('SELECT public.kidmais139_em_regime($1::uuid) AS a, public.kidmais139_em_regime($2::uuid) AS c, public.kidmais139_em_regime($3::uuid) AS d, public.kidmais139_em_regime($4::uuid) AS e',
        empresas)).rows[0], { a: true, c: false, d: false, e: false });
      assert.deepEqual((await a.query('SELECT estabelecimento_id FROM fechamentos WHERE empresa_id = $1::uuid', [A.empresa])).rows, [{ estabelecimento_id: null }], 'a ocupação é da principal (unidade nula)');

      let foto = await retrato(a, empresas);
      const depois = async (caso: string, novas: string[] = []) => { foto = conferir(foto, await retrato(a, empresas), caso, novas); };

      // B pela fonte (sem o MCP): X bloqueada, Y livre, Z livre, no turno de B.
      const brutoB = await brutoDaUnidade(a, { empresaId: A.empresa, estabelecimentoId: B }, X, Z);
      await depois('fonte de B');
      assert.deepEqual(datas(brutoB.dto.dias), [
        { data: X, livre: false, motivo: 'OCUPADO', periodos: ['15:00-19:00 ocupado'] },
        { data: Y, livre: true, motivo: 'OK', periodos: ['15:00-19:00 livre 1 15:00..15:00'] },
        { data: Z, livre: true, motivo: 'OK', periodos: ['15:00-19:00 livre 1 15:00..15:00'] },
      ], 'B: bloqueada em X, livre em Y e Z');
      const DATAS_PRINCIPAL = [
        { data: X, livre: true, motivo: 'OK', periodos: ['10:00-14:00 livre 1 10:00..10:00'] },
        { data: Y, livre: false, motivo: 'OCUPADO', periodos: ['10:00-14:00 ocupado'] },
        { data: Z, livre: true, motivo: 'OK', periodos: ['10:00-14:00 livre 1 10:00..10:00'] },
      ];

      // ---- Pelo cliente oficial: listar e chamar, sem convidados. ----
      const { tx: txCliente, sql: sqlCliente } = contado(a);
      const { tools, r } = await peloCliente(depsCom(novo.disponibilidade, txCliente, empresas), A.empresa, { inicio: X, fim: Z }, empresas);
      await depois('cliente oficial, A sem convidados');
      assert.notEqual(r.isError, true, JSON.stringify(r.content));
      // Astra r1 P3: content INTEIRO (um único bloco de texto) e sem nomes em nenhum bloco.
      assert.equal(r.content.length, 1, 'um único bloco em content');
      assert.equal(r.content[0]?.type, 'text');
      const texto = r.content[0]?.text ?? '';
      semNomes('cliente oficial, A', JSON.stringify(r.content), JSON.stringify(r.structuredContent));
      assert.deepEqual(JSON.parse(texto), r.structuredContent, 'JSON de content igual a structuredContent');
      const s = r.structuredContent as unknown as Saida;
      assert.equal(s.escopo, 'PRINCIPAL');
      assert.deepEqual(datas(s.dias), DATAS_PRINCIPAL, 'datas e horários da principal: X livre (bloqueio só de B), Y ocupada (B livre)');
      assert.equal(s.observacao, `Fonte: disponibilidade calculada pelo iA.Fest (festas, horários reservados e bloqueios), da unidade principal, de ${X} a ${Z} (fuso America/Sao_Paulo). Sem número de convidados: o motivo é só OK (há horário livre) ou OCUPADO. É uma consulta: não reserva nem segura a data.`);
      // Critério 33: a descrição publicada por tools/list.
      const ferramenta = tools.find((x) => x.name === 'kidmais_consultar_datas_livres');
      assert.ok(ferramenta?.description, 'datas_livres listada com descrição');
      assert.ok(ferramenta.description.length < 1024, `descrição com ${ferramenta.description.length} caracteres`);
      assert.ok(ferramenta.description.includes('PRINCIPAL (a unidade principal, em empresa com várias unidades)'), 'tools/list: significado de PRINCIPAL');
      assert.ok(ferramenta.description.includes('Erro AGENDA_NAO_CONFIGURADA (INDISPONIVEL) significa que faltam horários configurados no iA.Fest para a unidade consultada (a empresa ou a unidade principal)'),
        'tools/list: AGENDA_NAO_CONFIGURADA cobre a unidade consultada');
      const enumEscopo = (ferramenta.outputSchema as { properties?: { escopo?: { enum?: string[] } } } | undefined)?.properties?.escopo?.enum;
      assert.deepEqual(enumEscopo, ['EMPRESA', 'UNIDADE_UNICA', 'PRINCIPAL']);
      semNomes('tools/list', JSON.stringify(tools));

      // ---- Critério 32: as mesmas idas reais (texto e ordem) que a dependência de 575a0b26, para a mesma consulta. ----
      const nA = await executar(a, novo, A.empresa, { inicio: X, fim: Z }, empresas);
      await depois('composição nova, A');
      const vA = await executar(a, antigo, A.empresa, { inicio: X, fim: Z }, empresas);
      await depois('composição de 575a0b26, A');
      assert.deepEqual(nA.sql, vA.sql, 'critério 32: nenhuma ida nova no regime (mesmas consultas, mesma ordem)');
      assert.deepEqual(sqlCliente, nA.sql, 'o cliente oficial passa pela mesma leitura');
      assert.equal(vA.saida.ok?.escopo, 'EMPRESA', 'a versão anterior chamava o regime de EMPRESA');
      assert.deepEqual(nA.saida.ok?.dias, vA.saida.ok?.dias, 'as mesmas datas: só o rótulo e o texto do alcance mudam');
      assert.deepEqual(nA.saida.ok, s, 'composição direta = resposta do cliente oficial');

      // ---- Capacidade por salão só em B, consulta com convidados. ----
      await a.query(`INSERT INTO agenda_escopo_config (empresa_id, estabelecimento_id, modo, capacidade_tipo, limite_festas_dia, intervalo_minimo_minutos, configurado_por)
        VALUES ($1::uuid, $2::uuid, 'FIXO', 'POR_SALAO', NULL, 0, $3::uuid)`, [A.empresa, B, A.usuario]);
      await a.query(`INSERT INTO agenda_saloes (empresa_id, estabelecimento_id, nome, ordem, capacidade_convidados) VALUES ($1::uuid, $2::uuid, $3, 1, 50)`, [A.empresa, B, NOMES.salao]);
      await validarAgora(a);
      foto = conferir(foto, await retrato(a, empresas), 'capacidade por salão em B (fixture)', ['escopo:', 'salao:']);
      const brutoBConv = await brutoDaUnidade(a, { empresaId: A.empresa, estabelecimentoId: B }, X, Z, 80);
      await depois('fonte de B com convidados');
      assert.ok(brutoBConv.dias.some((d) => d.motivoDia !== undefined), 'B tem capacidade por salão: a fonte de B confere os convidados');
      const { tx: txCap, sql: sqlCap } = contado(a);
      const cap = await peloCliente(depsCom(novo.disponibilidade, txCap, empresas), A.empresa, { inicio: X, fim: Z, convidados: 80 }, empresas);
      await depois('cliente oficial, A com 80 convidados');
      assert.notEqual(cap.r.isError, true, JSON.stringify(cap.r.content));
      assert.equal(cap.r.content.length, 1, 'um único bloco em content');
      assert.equal(cap.r.content[0]?.type, 'text');
      const textoCap = cap.r.content[0]?.text ?? '';
      semNomes('cliente oficial, A com convidados', JSON.stringify(cap.r.content), JSON.stringify(cap.r.structuredContent));
      assert.deepEqual(JSON.parse(textoCap), cap.r.structuredContent);
      const sc = cap.r.structuredContent as unknown as Saida;
      assert.equal(sc.escopo, 'PRINCIPAL');
      assert.equal(sc.capacidadeConferida, false, 'a principal não tem capacidade por salão');
      assert.equal(sc.convidados, 80);
      assert.ok(sc.observacao.includes(CAPACIDADE_PRINCIPAL(80)), sc.observacao);
      assert.ok(!sc.observacao.includes(CAPACIDADE_LEGADA(80)) && !sc.observacao.includes('A empresa não tem capacidade'), sc.observacao);
      assert.deepEqual(datas(sc.dias), DATAS_PRINCIPAL, 'com convidados, as mesmas datas da principal');
      const nCap = await executar(a, novo, A.empresa, { inicio: X, fim: Z, convidados: 80 }, empresas);
      await depois('composição nova, A com convidados');
      const vCap = await executar(a, antigo, A.empresa, { inicio: X, fim: Z, convidados: 80 }, empresas);
      await depois('composição de 575a0b26, A com convidados');
      assert.deepEqual(nCap.sql, vCap.sql, 'critério 32 com convidados');
      assert.deepEqual(sqlCap, nCap.sql);
      assert.ok(vCap.saida.ok?.observacao.includes(CAPACIDADE_LEGADA(80)), 'a anterior dizia que a empresa não tem capacidade');
      t.diagnostic(`p7a A: ${nA.sql.length} idas sem convidados e ${nCap.sql.length} com convidados, iguais às de 575a0b26`);

      // Controles da mesma transação: C (várias) EMPRESA, D (uma) UNIDADE_UNICA, E (zero) EMPRESA; nenhum PRINCIPAL.
      for (const [nome, c, esperado] of [['C', C, 'EMPRESA'], ['D', D, 'UNIDADE_UNICA'], ['E', E, 'EMPRESA']] as const) {
        const { tx, sql } = contado(a);
        const ctl = await peloCliente(depsCom(novo.disponibilidade, tx, empresas), c.empresa, { inicio: X, fim: Z, convidados: 80 }, empresas);
        await depois(`cliente oficial, ${nome}`);
        assert.notEqual(ctl.r.isError, true, JSON.stringify(ctl.r.content));
        assert.equal(ctl.r.content.length, 1, `${nome}: um único bloco em content`);
        assert.deepEqual(JSON.parse(ctl.r.content[0]?.text ?? ''), ctl.r.structuredContent, `${nome}: JSON de content igual a structuredContent`);
        semNomes(`cliente oficial, ${nome}`, JSON.stringify(ctl.r.content), JSON.stringify(ctl.r.structuredContent));
        const sCtl = ctl.r.structuredContent as unknown as Saida;
        assert.equal(sCtl.escopo, esperado, `${nome}: ${esperado}`);
        assert.ok(sCtl.observacao.includes(CAPACIDADE_LEGADA(80)) && !sCtl.observacao.includes('unidade principal'), `${nome}: ${sCtl.observacao}`);
        const vCtl = await executar(a, antigo, c.empresa, { inicio: X, fim: Z, convidados: 80 }, empresas);
        await depois(`composição de 575a0b26, ${nome}`);
        assert.deepEqual(sCtl, vCtl.saida.ok, `${nome}: igual a 575a0b26`);
        assert.deepEqual(sql, vCtl.sql, `${nome}: as mesmas idas`);
      }
    });
  });

  await t.test('23.2 item 2: A com horário só em B, sem turno global aplicável e sem modo livre ⇒ AGENDA_NAO_CONFIGURADA da principal', async () => {
    await comTransacao(async (a) => {
      await instalarBase(a);
      const novo = carregarVersao(a, false);
      const antigo = carregarVersao(a, true);
      const A = await empresa(a, 2, 2, { empresa: NOMES.empresa, unidades: [NOMES.principal, NOMES.b] });
      const [P, B] = A.unidades;
      await turno(a, A.empresa, B, NOMES.turnoB, '15:00', '19:00');
      await a.query('UPDATE configuracao_agenda SET ativo = false WHERE empresa_id IS NULL');
      await entrarNoRegime(a, A.empresa, P, B, A.gestor.usuarioId);
      await validarAgora(a);
      assert.equal((await a.query('SELECT count(*)::int AS n FROM configuracao_agenda WHERE ativo AND (empresa_id IS NULL OR (empresa_id = $1::uuid AND estabelecimento_id IS NULL))', [A.empresa])).rows[0].n, 0,
        'nenhum turno global nem da empresa aplicável à principal');
      assert.equal((await a.query("SELECT count(*)::int AS n FROM agenda_escopo_config WHERE empresa_id = $1::uuid AND modo = 'LIVRE'", [A.empresa])).rows[0].n, 0, 'sem modo livre');
      const empresas = [A.empresa];
      let foto = await retrato(a, empresas);
      const depois = async (caso: string) => { foto = conferir(foto, await retrato(a, empresas), caso); };
      const brutoB = await brutoDaUnidade(a, { empresaId: A.empresa, estabelecimentoId: B }, X, X);
      await depois('fonte de B');
      assert.deepEqual(datas(brutoB.dto.dias), [{ data: X, livre: true, motivo: 'OK', periodos: ['15:00-19:00 livre 1 15:00..15:00'] }], 'B tem horário');

      const { tx, sql } = contado(a);
      const { r } = await peloCliente(depsCom(novo.disponibilidade, tx, empresas), A.empresa, { inicio: X, fim: Z }, empresas);
      await depois('cliente oficial, agenda da principal não configurada');
      assert.equal(r.isError, true);
      assert.equal(r.structuredContent, undefined);
      // Astra r1 P3: o array content INTEIRO é o único bloco esperado; nenhum nome em nenhum bloco.
      semNomes('erro pelo cliente oficial', JSON.stringify(r.content));
      assert.deepEqual(r.content, [{ type: 'text', text: `AGENDA_NAO_CONFIGURADA: ${MSG_AGENDA_PRINCIPAL}` }]);
      const n = await executar(a, novo, A.empresa, { inicio: X, fim: Z }, empresas);
      await depois('composição nova, erro');
      const v = await executar(a, antigo, A.empresa, { inicio: X, fim: Z }, empresas);
      await depois('composição de 575a0b26, erro');
      assert.deepEqual(n.saida.erro, { classe: 'ErroCanalMcp', codigo: 'AGENDA_NAO_CONFIGURADA', resultado: 'INDISPONIVEL', mensagem: MSG_AGENDA_PRINCIPAL });
      assert.deepEqual(v.saida.erro, { classe: 'ErroCanalMcp', codigo: 'AGENDA_NAO_CONFIGURADA', resultado: 'INDISPONIVEL', mensagem: MSG_AGENDA_LEGADA });
      assert.deepEqual(n.sql, v.sql, 'critério 32 no erro: as mesmas idas');
      assert.deepEqual(sql, n.sql);
    });
  });

  for (const cenarioInercia of ['sem a 139', 'com a 139, fora do regime'] as const) {
    await t.test(`23.4 item 4: inércia contra 575a0b26 ${cenarioInercia} (zero, uma e várias elegíveis)`, async () => {
      await comTransacao(async (a) => {
        if (cenarioInercia !== 'sem a 139') await instalarBase(a);
        assert.equal((await a.query(`SELECT to_regprocedure('public.kidmais139_em_regime(uuid)') IS NOT NULL AS ok`)).rows[0].ok, cenarioInercia !== 'sem a 139');
        const novo = carregarVersao(a, false);
        const antigo = carregarVersao(a, true);
        const C = await empresa(a, 2, 2, { empresa: NOMES.empresa, unidades: [NOMES.principal, NOMES.b] });
        const D = await empresa(a, 1);
        const E = await empresa(a, 2, 0);
        const empresas = [C.empresa, D.empresa, E.empresa];
        await turno(a, C.empresa, null, NOMES.turnoPrincipal, '10:00', '14:00');
        await turno(a, D.empresa, null, 'Turno D', '11:00', '15:00');
        await bloquear(a, C.empresa, C.unidades[1], X);
        await bloquear(a, D.empresa, null, Y);
        await validarAgora(a);
        let foto = await retrato(a, empresas);
        const casos: Array<[string, string, Args]> = [];
        for (const [nome, c] of [['C', C], ['D', D], ['E', E]] as const) {
          casos.push([`${nome} sem convidados`, c.empresa, { inicio: X, fim: Z }], [`${nome} com convidados`, c.empresa, { inicio: X, fim: Z, convidados: 80 }],
            [`${nome} período longo`, c.empresa, { inicio: dia(1), fim: dia(60), convidados: 5000 }]);
        }
        const esperado: Record<string, string> = { [C.empresa]: 'EMPRESA', [D.empresa]: 'UNIDADE_UNICA', [E.empresa]: 'EMPRESA' };
        let idas = 0;
        const comparar = async (rotulo: string, empresaId: string, args: Args) => {
          const v = await executar(a, antigo, empresaId, args, empresas);
          const n = await executar(a, novo, empresaId, args, empresas);
          foto = conferir(foto, await retrato(a, empresas), `${cenarioInercia}, ${rotulo}`);
          assert.deepEqual(n.saida, v.saida, `${cenarioInercia}, ${rotulo}: resposta ou erro igual`);
          assert.deepEqual(n.sql, v.sql, `${cenarioInercia}, ${rotulo}: as mesmas idas reais (${v.sql.length} × ${n.sql.length})`);
          idas += n.sql.length;
          return n.saida;
        };
        for (const [rotulo, empresaId, args] of casos) {
          const saida = await comparar(rotulo, empresaId, args);
          assert.equal(saida.ok?.escopo, esperado[empresaId], `${cenarioInercia}, ${rotulo}: alcance`);
        }
        // Erro fora do regime: sem turno global, E (nenhum turno próprio) ⇒ a mensagem de hoje, byte a byte.
        await a.query('SAVEPOINT globais');
        await a.query('UPDATE configuracao_agenda SET ativo = false WHERE empresa_id IS NULL');
        foto = await retrato(a, empresas);
        for (const [rotulo, empresaId] of [['E sem turnos', E.empresa], ['C com turno próprio', C.empresa], ['D com turno próprio', D.empresa]] as const) {
          const saida = await comparar(`${rotulo} (globais desligados)`, empresaId, { inicio: X, fim: Z });
          if (empresaId === E.empresa) assert.deepEqual(saida.erro, { classe: 'ErroCanalMcp', codigo: 'AGENDA_NAO_CONFIGURADA', resultado: 'INDISPONIVEL', mensagem: MSG_AGENDA_LEGADA });
          else assert.equal(saida.ok?.escopo, esperado[empresaId]);
        }
        // Astra r1 P2: o ERRO também com uma (D) e várias (C) elegíveis. Sem os turnos próprios de C e D (e sem os
        // globais), as três empresas ficam sem horário: mesma mensagem LEGADA, mesmo resultado e as mesmas idas da base.
        const desligados = await a.query('UPDATE configuracao_agenda SET ativo = false WHERE ativo AND empresa_id = ANY($1::uuid[])', [[C.empresa, D.empresa]]);
        assert.equal(desligados.rowCount, 2, 'os turnos próprios de C e D desligados');
        assert.equal((await a.query('SELECT count(*)::int AS n FROM configuracao_agenda WHERE ativo AND (empresa_id IS NULL OR empresa_id = ANY($1::uuid[]))', [empresas])).rows[0].n, 0,
          'nenhum turno ativo aplicável a C, D ou E');
        assert.equal((await a.query("SELECT count(*)::int AS n FROM agenda_escopo_config WHERE empresa_id = ANY($1::uuid[]) AND modo = 'LIVRE'", [empresas])).rows[0].n, 0, 'sem modo livre');
        foto = await retrato(a, empresas);
        let erros = 0;
        for (const [nome, c] of [['C (várias elegíveis)', C], ['D (uma elegível)', D], ['E (nenhuma elegível)', E]] as const) {
          for (const args of [{ inicio: X, fim: Z }, { inicio: X, fim: Z, convidados: 80 }] as Args[]) {
            const saida = await comparar(`${nome} sem turno nenhum${args.convidados ? ', com convidados' : ''}`, c.empresa, args);
            assert.equal(saida.ok, undefined, `${nome}: erro, não sucesso`);
            assert.deepEqual(saida.erro, { classe: 'ErroCanalMcp', codigo: 'AGENDA_NAO_CONFIGURADA', resultado: 'INDISPONIVEL', mensagem: MSG_AGENDA_LEGADA }, `${nome}: mensagem legada`);
            erros++;
          }
        }
        await a.query('ROLLBACK TO SAVEPOINT globais');
        t.diagnostic(`inércia ${cenarioInercia}: ${casos.length + 3 + erros} casos (${erros} de erro com as três empresas), ${idas} idas iguais às de 575a0b26`);
      });
    });
  }
});
