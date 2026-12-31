import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Client } from 'pg';
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from '../../../comercial/postgres-descartavel.ts';
import { cenario, representante, validarAgora } from '../../../../scripts/integracao-importados-test-support.ts';
import { carregarComBanco, executor } from '../../../marketing/harness-postgres.ts';
import { carregarModulo } from '../../../acessos/teste-carregador.ts';
import * as configuracaoReal from '../configuracao.ts';
import { AVISO_TRANSCRICAO, MARCA_AVISO_TRANSCRICAO, trechoParaRegistro, type ConfiguracaoAtendimento } from '../core.ts';
import { carregarAtendimento, cod, db as dbHarness, withTransaction as txHarness } from '../harness-postgres.ts';
import type { ConteudoSaida } from '../transporte.ts';
import type { DependenciasWorker, PortaWallE } from '../worker.ts';
import type { AudioBaixado } from '../midia-meta.ts';
import { lerContexto } from './contexto.ts';
import { PASSAGEM_AO_CLIENTE, type Catalogos, type ContextoWallE, type ResultadoWallE } from './tipos.ts';

/**
 * U2r passo 7b (LOCAL 03/12/2026, decisão de Felipe): empresa no regime de várias unidades (139) não tem resposta
 * automática do Wall-e; toda mensagem recebe a frase fixa de passagem e vai à equipe. Plano u2r-plano-tecnico.md, seções
 * 30, 31.1, 31.2, 31.4 (sem V8) e 32.2. Modelo descartável 131 (tem a 062, não tem a 139).
 *  - V3: catálogo mínimo da empresa no regime (31.1), com as idas contadas (menos que hoje); fora do regime, o de hoje.
 *  - V2 no banco: no regime a porta (normal e sem efeito) não chama o modelo e não faz nenhuma ida depois do catálogo,
 *    com a empresa diferente da AGENDA_PUBLICA_EMPRESA_ID; fora do regime o modelo é chamado.
 *  - V5: inércia contra as cópias fixas de 8a222af3 (blob conferido) sem a 062, com a 062 sem a 139 e com a 139 fora do
 *    regime: catálogo, pedido ao modelo, saídas, fontes, erros e idas iguais (no 3º cenário, só a consulta das unidades
 *    troca `unidadesDaEmpresa` por `regimeEUnidades`).
 *  - V4: worker REAL com conexões próprias e COMMIT (6.2), 132 e 144 instaladas, guarda da 139 religada e conferida.
 * O executor das versões nova e antiga é o mesmo cliente, com registro de idas e falha injetada por expressão regular.
 */
const ler = (f: string) => readFileSync(f, 'utf8');
const BASE = [
  'database/checks/20261123_133_precheck.sql', 'database/migrations/20261123_133_ocupacoes_por_empresa.sql', 'database/checks/20261123_133_postcheck.sql',
  'database/checks/20261130_138_precheck.sql', 'database/migrations/20261130_138_unidades_liberacao.sql', 'database/checks/20261130_138_postcheck.sql',
  'database/checks/20261130_139_precheck.sql', 'database/migrations/20261130_139_unidades_regime.sql', 'database/checks/20261130_139_postcheck.sql',
  'database/checks/20261130_140_precheck.sql', 'database/migrations/20261130_140_unidades_composicao.sql', 'database/checks/20261130_140_postcheck.sql',
].map(ler);
const M132 = ['database/checks/20261123_132_precheck.sql', 'database/migrations/20261123_132_walle_oportunidades.sql', 'database/checks/20261123_132_postcheck.sql'].map(ler);
const M144 = ['database/checks/20261129_144_precheck.sql', 'database/migrations/20261129_144_whatsapp_audio_transcrito.sql', 'database/checks/20261129_144_postcheck.sql'].map(ler);
const W = 'lib/whatsapp/atendimento/walle/';
const ANTERIOR = {
  tipos: `${W}tipos-anterior-8a222af3.ts.txt`,
  resolver: `${W}resolver-anterior-8a222af3.ts.txt`,
  fontes: `${W}fontes-postgres-anterior-8a222af3.ts.txt`,
  porta: `${W}porta-anterior-8a222af3.ts.txt`,
};
const BLOBS: Record<string, string> = {
  [ANTERIOR.tipos]: '8a62ae211078d1485471bcecce397face5ce960a', // git rev-parse 8a222af3:lib/whatsapp/atendimento/walle/tipos.ts
  [ANTERIOR.resolver]: '02af7bfbd2cdf2a4b31459fd2cd74452b4037c84', // git rev-parse 8a222af3:lib/whatsapp/atendimento/walle/resolver.ts
  [ANTERIOR.fontes]: '45b9342934b160b62a6afc213a0d6a5e06e9c1cc', // git rev-parse 8a222af3:lib/whatsapp/atendimento/walle/fontes-postgres.ts
  [ANTERIOR.porta]: '7c74e25794791048ae8888e53f8b97ad479f3fc4', // git rev-parse 8a222af3:lib/whatsapp/atendimento/walle/porta.ts
};
const HABILITAR = `INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova U2r p7b')`;
const AGORA = '2026-12-03T15:00:00.000Z';
const HOJE = '2026-12-03';
const FECHO = 'Em breve alguém responde por aqui.';
const CONFIG: ConfiguracaoAtendimento = { ativo: true, nome: 'Buffet p7b', perguntas: [{ id: 'estacionamento', pergunta: 'Vocês têm estacionamento próprio?', resposta: 'Sim, gratuito no local.' }], limites: { respostasPor24h: 20 } };
const MENSAGENS = [
  'Quanto custa a festa pra 60 pessoas?',
  'Tem data livre dia 14/03/2027 à noite?',
  'Onde fica?',
  'Quais unidades vocês têm?',
  'Vocês têm estacionamento próprio?',
  'Oi, boa tarde!',
  'quero fechar a festa pro dia 21/03/2027',
  'Me manda a tabela e consegue um desconto?',
  'me reenvia o contrato assinado da festa do Lucas?',
  'já paguei o sinal, segue o comprovante',
  'meu filho é alérgico a leite, vocês adaptam o buffet?',
  'não quero mais receber mensagens',
];
const IDA_DE_CONTROLE = /^(SAVEPOINT |RELEASE SAVEPOINT |ROLLBACK TO SAVEPOINT |SET TRANSACTION READ ONLY)/;
const VARIAVEIS = ['WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO', 'WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO', 'WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS', 'WHATSAPP_ATENDIMENTO_AUDIO', 'AGENDA_PUBLICA_EMPRESA_ID'] as const;

/** Blob do git sobre o texto em LF (o mesmo hash com core.autocrlf ligado ou não). */
function blob(arquivo: string) {
  const conteudo = Buffer.from(readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
  return createHash('sha1').update(`blob ${conteudo.length}\0`).update(conteudo).digest('hex');
}
async function instalarBase(a: Client) {
  await a.query('SET CONSTRAINTS ALL IMMEDIATE');
  await a.query('SET CONSTRAINTS ALL DEFERRED');
  for (const sql of BASE) await a.query(semTransacaoExplicita(sql));
}
/** Seção 6.2, item 1: guarda desligada só no INSERT, religada e conferida; ela volta a recusar escrita. */
async function entrarNoRegime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query('ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda');
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2r p7b')`,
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
/** Empresa com `n` unidades; `elegiveis` delas habilitadas (agendáveis) ANTES de qualquer regime. */
async function empresa(a: Client, n: number, elegiveis = n) {
  const c = await cenario(a, n);
  const gestor = await representante(a, c);
  for (const u of c.unidades.slice(0, elegiveis)) await a.query(HABILITAR, [c.empresa, u, gestor.usuarioId]);
  const codigo = (await a.query('SELECT codigo FROM pacotes WHERE id = $1::uuid', [c.pacote])).rows[0].codigo as string;
  return { ...c, gestor, codigoPacote: codigo };
}
async function turno(a: Client, empresaId: string, unidade: string | null, nome: string, inicio: string, fim: string, capacidade: number) {
  await a.query(`INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, tolerancia_inicio_minutos, passo_inicio_minutos,
      ordem_exibicao, empresa_id, estabelecimento_id, capacidade) VALUES ($1, $2, $3, $4, 0, 30, 1, $5::uuid, $6::uuid, $7)`,
  [`P7B_${Math.random().toString(36).slice(2, 10).toUpperCase()}`, nome, inicio, fim, empresaId, unidade, capacidade]);
}

/**
 * Executor único das duas versões: encaminha ao cliente da vez, registra o texto de cada ida (quando ligado) e recusa,
 * sem ir ao banco, a ida cujo texto casa com `falhar` (erro igual nas duas versões, transação intacta).
 */
const vez: { cliente: Client | null; registro: string[] | null; falhar: RegExp | null } = { cliente: null, registro: null, falhar: null };
const textoDe = (t: unknown) => (typeof t === 'string' ? t : (t as { text: string }).text);
const conexao = {
  query(t: unknown, v?: unknown[]) {
    const s = textoDe(t);
    // Astra r2: a leitura das regras de pagamento é registrada com o parâmetro, para conferir a empresa lida.
    if (vez.registro) vez.registro.push(/empresa_regras_pagamento/.test(s) && v?.length ? `${s} -- $1=${String(v[0])}` : s);
    if (vez.falhar?.test(s)) return Promise.reject(new Error('FALHA_SIMULADA_P7B'));
    return vez.cliente!.query(t as string, v);
  },
} as unknown as Client;

type Porta = typeof import('./porta.ts');
type Fontes = typeof import('./fontes-postgres.ts');
type Versao = { porta: Porta; fontes: Fontes };
/** Porta e fontes de hoje e as cópias fixas de 8a222af3 (porta, fontes, resolvedor e tipos), no executor único. Modo modelo. */
function carregarVersoes(): { nova: Versao; antiga: Versao } {
  for (const [arquivo, esperado] of Object.entries(BLOBS)) assert.equal(blob(arquivo), esperado, `cópia fixa alterada: ${arquivo}`);
  const configModelo = { ...configuracaoReal, entendimentoSoRegras: () => false };
  const extras: Record<string, unknown> = { 'whatsapp/atendimento/configuracao': configModelo };
  const cacheNovo = new Map();
  const nova = {
    porta: carregarComBanco(`${W}porta.ts`, conexao, () => null, extras, cacheNovo) as Porta,
    fontes: carregarComBanco(`${W}fontes-postgres.ts`, conexao, () => null, extras, cacheNovo) as Fontes,
  };
  const cacheVelho = new Map();
  const velho: Record<string, unknown> = { ...extras };
  velho['walle/tipos'] = carregarComBanco(ANTERIOR.tipos, conexao, () => null, velho, cacheVelho);
  velho['walle/resolver'] = carregarComBanco(ANTERIOR.resolver, conexao, () => null, velho, cacheVelho);
  velho['walle/fontes-postgres'] = carregarComBanco(ANTERIOR.fontes, conexao, () => null, velho, cacheVelho);
  const antiga = { porta: carregarComBanco(ANTERIOR.porta, conexao, () => null, velho, cacheVelho) as Porta, fontes: velho['walle/fontes-postgres'] as Fontes };
  return { nova, antiga };
}
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
/** Catálogo pela versão dada, num savepoint desfeito: saída (ou erro) e as idas. */
async function catalogo(v: Versao, empresaId: string) {
  await vez.cliente!.query('SAVEPOINT p7b_cat');
  const sql: string[] = [];
  vez.registro = sql;
  let saida: { ok?: Catalogos; erro?: string };
  try { saida = { ok: await v.fontes.catalogosWallE(executor(conexao), empresaId, CONFIG, HOJE) }; } catch (e) { saida = { erro: (e as Error).message }; } finally { vez.registro = null; }
  await vez.cliente!.query('ROLLBACK TO SAVEPOINT p7b_cat');
  await vez.cliente!.query('RELEASE SAVEPOINT p7b_cat');
  return { saida: json(saida), sql };
}
/**
 * Uma mensagem pela porta da versão dada (modo modelo, modelo fixo que registra o pedido e falha: a porta segue pelas
 * regras), num savepoint desfeito: saída (ou erro), pedidos ao modelo, chamadas do modelo e idas.
 */
async function chamar(v: Versao, empresaId: string, texto: string, contexto: unknown, semEfeito = false) {
  const pedidos: unknown[] = [];
  let modelo = 0;
  const entender = async (_e: string, t: string, ctx: ContextoWallE, cat: Catalogos) => {
    modelo++;
    pedidos.push(json(v.porta.pedidoEntendimentoWallE(t, ctx, cat)));
    throw new Error('MODELO_FIXO_P7B');
  };
  const porta = v.porta.criarPortaWallE(entender as never, semEfeito ? { semEfeito: true } : {});
  await vez.cliente!.query('SAVEPOINT p7b');
  const sql: string[] = [];
  vez.registro = sql;
  let saida: { ok?: ResultadoWallE & { entendidoPor?: string }; erro?: string };
  try {
    saida = { ok: await porta.responder({ empresa: empresaId, ambiente: 'staging', contato: '5561900007001', texto, historico: [], contexto, config: CONFIG, hoje: HOJE, agora: AGORA }) };
  } catch (e) { saida = { erro: (e as Error).message }; } finally { vez.registro = null; }
  await vez.cliente!.query('ROLLBACK TO SAVEPOINT p7b');
  await vez.cliente!.query('RELEASE SAVEPOINT p7b');
  return { saida: json(saida), sql, pedidos, modelo };
}
/**
 * Idas da versão nova = as da antiga. `regime`: o texto da consulta que lê o regime; quando dado, a única troca aceita é
 * a consulta de unidades elegíveis de antes por ela (mesma posição). Devolve quantas posições trocaram.
 */
type PagamentoEsperado = { com077: boolean; empresa: string } | null;
/** O mesmo texto de MARCA_TURNOS_DO_DIA (fontes-postgres.ts), repetido aqui para não carregar o módulo fora do carregador. */
const MARCA_TURNOS_DO_DIA = '/* walle:turnos-do-dia */ ';
function mesmasIdas(novaBruta: string[], antigaBruta: string[], caso: string, regime: string | null, pagamento: PagamentoEsperado) {
  // O nome do savepoint do harness é um contador global (mk_sp_N): só o número muda entre as versões.
  const semContador = (l: string[]) => l.map((s) => s.replace(/\bmk_sp_\d+\b/g, 'mk_sp_N'));
  // Formas de pagamento (07/12/2026): fora do regime, a versão nova lê as regras da tela Descontos e formas de pagamento
  // (empresa_regras_pagamento) para o Wall-e responder; é a única ida acrescentada desde as cópias fixas de 8a222af3.
  // Astra r1/r2: contagem exata por caminho. Com `pagamento`, exatamente um bloco contíguo: a sondagem da 077 e, se a
  // tabela existe no banco do teste, uma leitura das colunas previstas com o empresa_id da empresa testada; sem a tabela,
  // só a sondagem. Sem `pagamento` (caminho que falha antes), nenhuma ida com a tabela.
  const normal = (s: string) => s.replace(/\s+/g, ' ').trim();
  const SONDA = "SELECT to_regclass('public.empresa_regras_pagamento') IS NOT NULL AS ok";
  const LEITURA = 'SELECT pix_avista_percentual, pix_parcelado_percentual, cartao_rotulo, desconto_dia_util, COALESCE((to_jsonb(r) ->> \'pix_avista_soma_dia\')::boolean, false) AS soma_dia FROM public.empresa_regras_pagamento r WHERE empresa_id = $1::uuid';
  const brutaNova = semContador(novaBruta);
  const comTabela = brutaNova.filter((s) => /empresa_regras_pagamento/.test(s));
  let nova = brutaNova;
  if (!pagamento) {
    assert.deepEqual(comTabela, [], `${caso}: nenhuma ida às regras de pagamento neste caminho`);
  } else {
    const iSonda = brutaNova.findIndex((s) => normal(s) === SONDA);
    assert.ok(iSonda >= 0, `${caso}: sondagem da 077`);
    const esperado = pagamento.com077 ? [SONDA, `${LEITURA} -- $1=${pagamento.empresa}`] : [SONDA];
    assert.deepEqual(brutaNova.slice(iSonda, iSonda + esperado.length).map(normal), esperado, `${caso}: bloco das regras de pagamento`);
    assert.equal(comTabela.length, esperado.length, `${caso}: ${esperado.length} ida(s) às regras de pagamento`);
    nova = [...brutaNova.slice(0, iSonda), ...brutaNova.slice(iSonda + esperado.length)];
  }
  // Turno do dia (production 11/12/2026): com data e turno do catálogo na conversa, a versão nova lê os horários do escopo
  // e os filtra pela data (fontesPostgres.turnosDoDia). As idas levam MARCA_TURNOS_DO_DIA, formam um único bloco contíguo
  // e só leem horários; fora desse bloco, tudo igual às cópias fixas.
  const doDia = nova.map((s, i) => (s.startsWith(MARCA_TURNOS_DO_DIA) ? i : -1)).filter((i) => i >= 0);
  if (doDia.length) {
    assert.deepEqual(doDia, doDia.map((_, k) => doDia[0] + k), `${caso}: idas do turno do dia num bloco só`);
    for (const i of doDia) assert.doesNotMatch(nova[i], /\b(INSERT|UPDATE|DELETE)\b/i, `${caso}: o turno do dia só lê`);
    nova = nova.filter((s) => !s.startsWith(MARCA_TURNOS_DO_DIA));
  }
  const antiga = semContador(antigaBruta);
  assert.equal(nova.length, antiga.length, `${caso}: mesmo número de idas`);
  let trocas = 0;
  for (const [i, s] of nova.entries()) {
    if (s === antiga[i]) continue;
    assert.ok(regime, `${caso}: ida ${i} diferente sem a 139 instalada`);
    assert.equal(s, regime, `${caso}: ida ${i} só pode ser a consulta do regime`);
    assert.match(antiga[i], /kidmais062_unidade_agendavel/, `${caso}: ida ${i} antiga era a das unidades elegíveis`);
    assert.doesNotMatch(antiga[i], /empresa_unidades_regime/);
    trocas++;
  }
  return trocas;
}
/**
 * Apresentação (16/12/2026): a versão nova concorda o artigo com o nome da empresa ("do Buffet p7b"; a cópia fixa diz
 * "da"). A saudação de abertura também é conferida separadamente no roteiro V5.
 */
function comArtigoNovo<T>(antiga: T): { saida: T; trocou: boolean } {
  const bruta = JSON.stringify(antiga);
  const nova = bruta.replaceAll(`Sou o Wall-e, agente inteligente da ${CONFIG.nome}.`, `Sou o Wall-e, agente inteligente do ${CONFIG.nome}.`);
  return { saida: JSON.parse(nova) as T, trocou: nova !== bruta };
}
const contextoDe = (empresa: { codigoPacote: string; unidades: string[] }) => ({
  data: '2027-02-20', turno: 'TURNO_ANTIGO', convidados: 70, pacote: empresa.codigoPacote, unidade: empresa.unidades[1] ?? empresa.unidades[0] ?? null, tema: 'Dinossauros', apresentado: true,
  assuntos: ['PRECOS'],
  enviados: [
    { prontaId: 'p-tabela', versao: 2, finalidade: 'PRECOS', em: '2026-10-01T10:00:00.000Z' },
    { prontaId: 'p-tabela', versao: 2, finalidade: 'PRECOS', em: '2026-10-02T10:00:00.000Z' },
  ],
  pendente: { campos: ['convidados'], para: 'PRECOS' },
  ultimoEntendimento: { intencoes: [{ tipo: 'PRECOS', trecho: 'quanto custa' }], entidades: { data: null, turno: null, convidados: null, pacotes: [], unidade: null, tema: null }, reenviar: false, alergia: false, origem: 'REGRAS' },
});

const INERCIA = ['sem a 062', 'com a 062 sem a 139', 'com a 139 fora do regime'] as const;

test('U2r 7b V3/V2/V5: catálogo mínimo no regime, porta sem ida depois do catálogo e inércia contra 8a222af3', { timeout: 900_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== 'kidmais_pacotes_v1_descartavel') { t.skip('opt-in ausente: harness PostgreSQL não executado'); return; }
  t.mock.timers.enable({ apis: ['Date'], now: new Date(AGORA) });
  const antes = process.env.AGENDA_PUBLICA_EMPRESA_ID;
  const { nova, antiga } = carregarVersoes();
  // A inércia do worker é provada pelo comportamento no V4 (interesse relido sob atualização concorrente e controle fora
  // do regime), não pelo texto do arquivo (Astra r1, ressalva 1).

  const medidas: Record<string, unknown> = {};
  let consultaRegime: string | null = null;
  try {
    for (const caso of INERCIA) {
      await comTransacao(async (a) => {
        vez.cliente = a;
        if (caso === 'com a 139 fora do regime') await instalarBase(a);
        const C = await empresa(a, 2, 2);
        const D = await empresa(a, 1, 1);
        await turno(a, C.empresa, null, 'Turno C', '10:00', '14:00', 2);
        await turno(a, D.empresa, D.unidades[0], 'Turno D', '15:00', '19:00', 1);
        if (caso === 'sem a 062') {
          await a.query('SAVEPOINT sem062');
          await a.query('ALTER FUNCTION public.kidmais062_ocupacoes_escopo(date,date) RENAME TO kidmais062_ocupacoes_escopo_p7b');
          assert.equal((await a.query("SELECT to_regprocedure('public.kidmais062_ocupacoes_escopo(date,date)') IS NULL AS sem")).rows[0].sem, true);
        } else {
          assert.equal((await a.query("SELECT to_regprocedure('public.kidmais062_ocupacoes_escopo(date,date)') IS NOT NULL AS com")).rows[0].com, true);
        }
        assert.equal((await a.query("SELECT to_regclass('public.empresa_unidades_regime') IS NOT NULL AS ok")).rows[0].ok, caso === 'com a 139 fora do regime', `${caso}: 139`);

        if (caso === 'com a 139 fora do regime') {
          // V3: A no regime (P e B habilitadas antes; turnos e capacidades diferentes em P, B e na empresa).
          const A = await empresa(a, 2, 2);
          const [P, B] = A.unidades;
          await turno(a, A.empresa, P, 'Manha P', '10:00', '13:00', 1);
          await turno(a, A.empresa, B, 'Tarde B', '15:00', '18:00', 3);
          await turno(a, A.empresa, null, 'Noite A', '19:00', '22:00', 2);
          await entrarNoRegime(a, A.empresa, P, B, A.gestor.usuarioId);
          await validarAgora(a);
          const n = await catalogo(nova, A.empresa);
          const o = await catalogo(antiga, A.empresa);
          assert.deepEqual(n.saida, { ok: {
            pacotes: [{ codigo: A.codigoPacote, nome: 'Festa 061' }], unidades: [], unidadesAgenda: [], turnos: [],
            perguntas: CONFIG.perguntas.map((p) => ({ id: p.id, pergunta: p.pergunta, resposta: p.resposta })), itensBuffet: [], hoje: HOJE, emRegime: true,
          } }, 'V3: catálogo mínimo do regime (31.1)');
          assert.equal(o.saida.ok!.unidades.length, 2, 'V3 controle: hoje o catálogo lista as unidades');
          assert.ok(o.saida.ok!.turnos.length > 0, 'V3 controle: hoje o catálogo lê os horários');
          assert.ok(n.sql.length < o.sql.length, `V3: menos idas que hoje (${n.sql.length} < ${o.sql.length})`);
          assert.deepEqual(n.sql.slice(0, -1), o.sql.slice(0, n.sql.length - 1), 'V3: as mesmas idas de hoje até a sondagem');
          consultaRegime = n.sql.at(-1)!;
          assert.match(consultaRegime, /empresa_unidades_regime/, 'V3: a última ida lê o regime');
          assert.match(o.sql[n.sql.length - 1], /kidmais062_unidade_agendavel/);
          for (const s of n.sql) assert.doesNotMatch(s, /buffet_itens|configuracao_agenda|agenda_capacidade|agenda_escopo/i, 'V3: nenhum horário nem item do buffet no regime');
          assert.ok(o.sql.slice(n.sql.length).some((s) => /buffet_itens/.test(s)), 'V3 controle: hoje lê os itens do buffet');
          medidas.V3 = { regime: n.sql.length, hoje: o.sql.length };

          // V2 no banco: A no regime, empresa diferente da AGENDA_PUBLICA_EMPRESA_ID (C).
          process.env.AGENDA_PUBLICA_EMPRESA_ID = C.empresa;
          const ctxA = contextoDe(A);
          let chamadasV2 = 0;
          for (const semEfeito of [false, true]) for (const texto of MENSAGENS) for (const ctx of [{}, ctxA]) {
            const r = await chamar(nova, A.empresa, texto, ctx, semEfeito);
            const caso2 = `V2 ${semEfeito ? 'sem efeito' : 'normal'} "${texto}"`;
            assert.ok(r.saida.ok, `${caso2}: ${r.saida.erro}`);
            assert.equal(r.modelo, 0, `${caso2}: modelo não chamado`);
            assert.equal(r.saida.ok!.entendidoPor, 'REGRAS', caso2);
            assert.deepEqual(r.sql.filter((s) => !IDA_DE_CONTROLE.test(s)), n.sql, `${caso2}: nenhuma ida depois do catálogo`);
            assert.equal(r.sql.filter((s) => s === 'SET TRANSACTION READ ONLY').length, semEfeito ? 1 : 0, `${caso2}: só o catálogo na transação somente leitura`);
            chamadasV2++;
          }
          // Controle fora do regime: C chama o modelo (que falha e a porta segue pelas regras) e vai além do catálogo.
          const cat = await catalogo(nova, C.empresa);
          const fora = await chamar(nova, C.empresa, MENSAGENS[0], {});
          assert.equal(fora.modelo, 1, 'V2 controle: fora do regime o modelo é chamado');
          assert.ok(fora.sql.length > cat.sql.length, 'V2 controle: fora do regime há idas depois do catálogo');
          medidas.V2 = { chamadas: chamadasV2, idasPorChamada: n.sql.length, controleIdas: fora.sql.length };
        }

        // V5: inércia contra as cópias fixas (C com duas elegíveis e D com uma).
        process.env.AGENDA_PUBLICA_EMPRESA_ID = '00000000-0000-4000-8000-0000000000aa';
        const regime = caso === 'com a 139 fora do regime' ? consultaRegime : null;
        const com077 = (await a.query("SELECT to_regclass('public.empresa_regras_pagamento') IS NOT NULL AS ok")).rows[0].ok as boolean;
        let comparacoes = 0, trocas = 0, apresentacoes = 0;
        for (const E of [C, D]) {
          const pag: PagamentoEsperado = { com077, empresa: E.empresa };
          const n = await catalogo(nova, E.empresa);
          const o = await catalogo(antiga, E.empresa);
          assert.ok(n.saida.ok, `${caso}: catálogo ${n.saida.erro}`);
          assert.equal('emRegime' in n.saida.ok!, false, `${caso}: fora do regime sem a marca`);
          // Formas de pagamento (07/12/2026): o catálogo novo ganha `pagamento` (regras da empresa); o resto é igual.
          const { pagamento: _pagamento, ...semPagamento } = n.saida.ok as Record<string, unknown>;
          assert.ok(_pagamento, `${caso}: fora do regime o catálogo traz as regras de pagamento`);
          assert.deepEqual({ ok: semPagamento }, o.saida, `${caso}: catálogo igual`);
          trocas += mesmasIdas(n.sql, o.sql, `${caso}: catálogo`, regime, pag);
          for (const semEfeito of [false, true]) for (const texto of MENSAGENS) for (const ctx of [{}, contextoDe(E)]) {
            const rn = await chamar(nova, E.empresa, texto, ctx, semEfeito);
            const ro = await chamar(antiga, E.empresa, texto, ctx, semEfeito);
            const rotulo = `${caso} ${semEfeito ? 'sem efeito' : 'normal'} "${texto}"`;
            const esperada = comArtigoNovo(ro.saida);
            if (texto === 'Oi, boa tarde!' && !Object.keys(ctx).length) {
              assert.ok(esperada.saida.ok);
              esperada.saida.ok.saidas[0].texto = `Boa tarde! Sou o Wall-e, agente inteligente do ${CONFIG.nome}. 😊 Se preferir falar com uma pessoa da equipe, é só pedir.\n\nVocê está planejando uma festa?`;
              esperada.saida.ok.contexto.aguardandoInteresse = true;
            }
            if (esperada.trocou) apresentacoes++;
            assert.deepEqual(rn.saida, esperada.saida, `${rotulo}: saídas, fontes e contexto iguais`);
            assert.deepEqual(rn.pedidos, ro.pedidos, `${rotulo}: pedido ao modelo igual`);
            assert.equal(rn.modelo, ro.modelo, `${rotulo}: chamadas do modelo iguais`);
            trocas += mesmasIdas(rn.sql, ro.sql, rotulo, regime, pag);
            comparacoes++;
          }
          // Erros: a leitura dos itens do buffet falha (antes da resposta) nas duas versões.
          vez.falhar = /buffet_itens/;
          try {
            const en = await chamar(nova, E.empresa, MENSAGENS[0], {});
            const eo = await chamar(antiga, E.empresa, MENSAGENS[0], {});
            assert.deepEqual(en.saida, { erro: 'FALHA_SIMULADA_P7B' }, `${caso}: erro propagado`);
            assert.deepEqual(en.saida, eo.saida, `${caso}: mesmo erro`);
            trocas += mesmasIdas(en.sql, eo.sql, `${caso}: erro`, regime, null);
          } finally { vez.falhar = null; }
        }
        assert.ok(apresentacoes > 0, `${caso}: a apresentação com o nome da empresa foi comparada`);
        if (regime) assert.ok(trocas > 0, `${caso}: a consulta do regime substituiu a das unidades`);
        medidas[`V5 ${caso}`] = { comparacoes, trocasDeConsulta: trocas, com077 };
        if (caso === 'sem a 062') await a.query('ROLLBACK TO SAVEPOINT sem062');
      });
    }
  } finally {
    vez.cliente = null;
    if (antes === undefined) delete process.env.AGENDA_PUBLICA_EMPRESA_ID; else process.env.AGENDA_PUBLICA_EMPRESA_ID = antes;
  }
  console.log('[p7b] medidas %s', JSON.stringify(medidas));
});

function paginaOgg(flags: number, granule: bigint, dados: number[]) {
  const bytes = new Uint8Array(28 + dados.length);
  bytes.set([79, 103, 103, 83, 0, flags]);
  const v = new DataView(bytes.buffer);
  v.setBigUint64(6, granule, true);
  v.setUint32(14, 1, true);
  bytes.set([1, dados.length, ...dados], 26);
  return bytes;
}
const AUDIO: AudioBaixado = {
  bytes: new Uint8Array([
    ...paginaOgg(2, 0n, [...Buffer.from('OpusHead'), 1, 1, 0, 0, 128, 187, 0, 0, 0, 0, 0]),
    ...paginaOgg(4, 576_000n, [0]),
  ]),
  mime: 'audio/ogg; codecs=opus',
};

test('U2r 7b V4: worker real no regime grava só a passagem, mantém o interesse relido sob a trava e o aviso do áudio', { timeout: 600_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== 'kidmais_pacotes_v1_descartavel') { t.skip('opt-in ausente: harness PostgreSQL não executado'); return; }
  const c = await conectarDescartavel();
  const q = (sql: string, v: unknown[] = []) => c.query(sql, v);
  const antes = Object.fromEntries(VARIAVEIS.map((k) => [k, process.env[k]]));
  try {
    for (const sql of M132) await q(sql);
    for (const sql of M144) await q(sql);
    // Fixture da 6.2 com COMMIT (o worker usa conexões próprias): base 133/138/139/140, A no regime e C fora.
    await q('BEGIN');
    await instalarBase(c);
    const A = await empresa(c, 2, 2);
    const C = await empresa(c, 1, 1);
    await turno(c, A.empresa, A.unidades[0], 'Manha P', '10:00', '13:00', 1);
    await turno(c, A.empresa, A.unidades[1], 'Tarde B', '15:00', '18:00', 3);
    await turno(c, C.empresa, null, 'Turno C', '10:00', '14:00', 2);
    await entrarNoRegime(c, A.empresa, A.unidades[0], A.unidades[1], A.gestor.usuarioId);
    await validarAgora(c);
    await q('COMMIT');
    assert.equal((await q("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0].tgenabled, 'O', 'guarda da 139 ligada depois do COMMIT');
    assert.equal((await q('SELECT public.kidmais139_em_regime($1::uuid) AS r', [A.empresa])).rows[0].r, true);
    assert.equal((await q('SELECT public.kidmais139_em_regime($1::uuid) AS r', [C.empresa])).rows[0].r, false);

    // Modo modelo autorizado, áudio ligado e a página pública de OUTRA empresa (nem A nem C).
    Object.assign(process.env, { WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO: 'modelo', WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO: 'R6-teste-sintetico', WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS: '5561900000000',
      WHATSAPP_ATENDIMENTO_AUDIO: 'true', AGENDA_PUBLICA_EMPRESA_ID: '00000000-0000-4000-8000-0000000000bb' });
    const sessao = (e: typeof A) => ({ usuario_id: e.gestor.usuarioId, papel: 'REPRESENTANTE_AUTORIZADO', autenticado_em: new Date().toISOString() }) as never;
    const atA = carregarAtendimento(A.empresa, 'staging');
    const atC = carregarAtendimento(C.empresa, 'staging');
    await atA.servico.salvarConfiguracao(sessao(A), { ativo: true, nome: 'Buffet A p7b', perguntas: [], limites: { respostasPor24h: 50 }, wallE: { ativo: true } });
    await atC.servico.salvarConfiguracao(sessao(C), { ativo: true, nome: 'Buffet C p7b', perguntas: [], limites: { respostasPor24h: 50 }, wallE: { ativo: true } });

    // Porta REAL (catálogo, entendimento e resolvedor de hoje) com a conexão do harness; o modelo conta e falha.
    const modelo = { n: 0 };
    const real = (carregarModulo(`${W}porta.ts`, { 'db/postgres': { db: dbHarness, withTransaction: txHarness } }) as Porta)
      .criarPortaWallE(async () => { modelo.n++; throw new Error('MODELO_FIXO_P7B'); });
    let durante: (() => Promise<void>) | null = null;
    const respostas: ResultadoWallE[] = [];
    const porta: PortaWallE = { async responder(e) { const r = await real.responder(e); respostas.push(r); if (durante) await durante(); return r; } };
    const envios: { contato: string; conteudo: ConteudoSaida }[] = [];
    const chamadas = { interpretar: 0, transcrever: 0 };
    let textoAudio = '';
    const deps = {
      interpretar: async () => { chamadas.interpretar++; return { intencao: 'OUTRO' as const, perguntaId: null, data: null, convidados: null }; },
      enviar: async (contato: string, conteudo: ConteudoSaida) => { envios.push({ contato, conteudo }); return cod('gs-'); },
      wallE: porta, direitoModelo: async () => true,
      baixarAudio: async () => AUDIO,
      direitoAudio: async () => true,
      transcrever: async () => { chamadas.transcrever++; return { ok: true, texto: textoAudio }; },
    } as unknown as DependenciasWorker;
    const rodar = async (at: typeof atA) => { for (let i = 0; i < 3; i++) await at.worker.processarLote(deps, { maxTarefas: 10 }); };
    const receber = (at: typeof atA, contato: string, texto: string) => at.servico.receberEntrada({ id: cod('wamid-'), app: 'KidmaisManager', source: contato, texto, timestamp: Date.now(), nomePerfil: null });
    const audio = (at: typeof atA, contato: string, midiaId: string) =>
      at.servico.receberEntrada({ id: cod('wamid-'), app: 'KidmaisManager', source: contato, texto: null, timestamp: Date.now(), nomePerfil: null, midia: { tipo: 'AUDIO', id: midiaId, mime: 'audio/ogg; codecs=opus' } } as never);
    const idDe = async (empresaId: string, contato: string) => (await q('SELECT id FROM whatsapp_atendimento_conversas WHERE empresa_id=$1 AND ambiente=$2 AND contato=$3', [empresaId, 'staging', contato])).rows[0].id as string;
    const porId = async (id: string) => (await q('SELECT estado, interesse, contexto, passagem, oportunidade_pendente_em::text AS marca FROM whatsapp_atendimento_conversas WHERE id=$1', [id])).rows[0] as
      { estado: string; interesse: unknown; contexto: Record<string, unknown>; passagem: Record<string, unknown> | null; marca: string | null };
    const saidas = async (id: string) => (await q(`SELECT texto, estado, fonte, midia_tipo, midia_url, midia_arquivo_id FROM whatsapp_atendimento_mensagens WHERE conversa_id=$1 AND direcao='SAIDA' ORDER BY criada_em, id`, [id])).rows as
      { texto: string; estado: string; fonte: Record<string, unknown> | null; midia_tipo: string | null; midia_url: string | null; midia_arquivo_id: string | null }[];
    const INTERESSE_ANTES = { data: '2026-01-10', convidados: 40 };
    const INTERESSE_RELIDO = { data: '2026-01-11', convidados: 41 };
    /** Conversa já com festa anterior (contexto), interesse vencido e diferente do contexto, e marca de oportunidade no futuro. */
    async function preparar(id: string, ctx: unknown) {
      const r = (await q(`UPDATE whatsapp_atendimento_conversas SET interesse=$2::jsonb, contexto=$3::jsonb, oportunidade_pendente_em=clock_timestamp() + interval '3 days'
        WHERE id=$1 RETURNING oportunidade_pendente_em::text AS marca, interesse, contexto`, [id, JSON.stringify(INTERESSE_ANTES), JSON.stringify(ctx)])).rows[0];
      assert.ok(INTERESSE_ANTES.data < HOJE, 'interesse vencido antes da rodada');
      assert.notDeepEqual(r.interesse, { data: (ctx as { data: string }).data, convidados: (ctx as { convidados: number }).convidados }, 'interesse e contexto diferentes antes da rodada');
      return r.marca as string;
    }
    const PASSAGEM = `${PASSAGEM_AO_CLIENTE.INFORMACAO_INDISPONIVEL} ${FECHO}`;
    /** Passagem e memória esperadas do regime, a partir do contexto anterior lido como a porta lê. */
    function esperado(ctx: ReturnType<typeof contextoDe>, texto: string) {
      const anterior = lerContexto(ctx);
      const contexto: Record<string, unknown> = { ...anterior, pendente: null };
      delete contexto.ultimoEntendimento;
      return {
        contexto: json(contexto),
        passagem: { motivo: 'INFORMACAO_INDISPONIVEL', motivos: ['INFORMACAO_INDISPONIVEL'],
          coletado: { data: ctx.data, turno: null, convidados: ctx.convidados, pacote: 'Festa 061', unidade: null, tema: ctx.tema },
          enviados: [{ titulo: 'PRECOS', finalidade: 'PRECOS' }], pendentes: [], ultimaMensagem: trechoParaRegistro(texto) },
      };
    }
    function conferirRegime(rotulo: string, linha: Awaited<ReturnType<typeof porId>>, ctx: ReturnType<typeof contextoDe>, texto: string, marca: string) {
      const e = esperado(ctx, texto);
      assert.equal(linha.estado, 'AGUARDANDO_HUMANO', `${rotulo}: conversa com a equipe`);
      assert.deepEqual(linha.interesse, INTERESSE_RELIDO, `${rotulo}: interesse relido sob a trava (nada recalculado)`);
      const { avisoEquipe, silencio, ...contexto } = linha.contexto as Record<string, unknown> & { avisoEquipe?: Record<string, unknown> };
      assert.deepEqual(contexto, e.contexto, `${rotulo}: memória = contexto anterior, pendente nulo e sem ultimoEntendimento`);
      // F2 do Essencial: entrou na fila com motivo na passagem; a causa fica nula.
      assert.deepEqual(silencio, { causa: null }, `${rotulo}: sem causa própria`);
      for (const k of ['data', 'turno', 'convidados', 'pacote', 'unidade', 'tema'] as const) assert.equal(contexto[k], ctx[k], `${rotulo}: campo da festa anterior ${k}`);
      assert.equal(contexto.pendente, null, `${rotulo}: pendente limpo`);
      assert.equal('ultimoEntendimento' in contexto, false, `${rotulo}: sem ultimoEntendimento`);
      assert.ok(avisoEquipe, `${rotulo}: aviso da equipe novo`);
      assert.equal(avisoEquipe!.estado, 'PENDENTE');
      assert.deepEqual(avisoEquipe!.motivos, ['INFORMACAO_INDISPONIVEL']);
      assert.deepEqual([avisoEquipe!.destinos, avisoEquipe!.feitos], [{}, []]);
      assert.equal(typeof avisoEquipe!.chave, 'string');
      const { em, ...passagem } = linha.passagem as Record<string, unknown>;
      assert.equal(typeof em, 'string');
      assert.deepEqual(passagem, e.passagem, `${rotulo}: passagem completa (coletado, enviados, pendentes, ultimaMensagem)`);
      // A ultimaMensagem da passagem é o trecho da própria mensagem (31.2), conferida acima; o resto não pode trazê-la.
      const passagemSemTrecho = Object.fromEntries(Object.entries(passagem).filter(([k]) => k !== 'ultimaMensagem'));
      const gravado = JSON.stringify([linha.interesse, linha.contexto, passagemSemTrecho]);
      assert.doesNotMatch(gravado, /\b90\b|2027-12-12|12\/12|Marina/, `${rotulo}: nada da mensagem nova na memória, no interesse ou no coletado`);
      assert.equal(linha.marca, marca, `${rotulo}: marca de oportunidade preservada, sem marca nova`);
    }

    // R1: texto com preço, data e convidados NOVOS (contradizem os antigos) na empresa do regime.
    const TEXTO = 'Quanto fica o pacote pra 90 pessoas no dia 12/12/2027 à noite? Sou a Marina';
    const r1 = '5561900017001';
    await receber(atA, r1, TEXTO);
    const id1 = await idDe(A.empresa, r1);
    const ctxA = contextoDe(A);
    const marca1 = await preparar(id1, ctxA);
    durante = async () => { await q('UPDATE whatsapp_atendimento_conversas SET interesse=$2::jsonb WHERE id=$1', [id1, JSON.stringify(INTERESSE_RELIDO)]); };
    await rodar(atA);
    durante = null;
    conferirRegime('R1', await porId(id1), ctxA, TEXTO, marca1);
    assert.deepEqual((await saidas(id1)).map((s) => [s.texto, s.fonte, s.midia_tipo, s.midia_url, s.midia_arquivo_id]), [[PASSAGEM, { tipo: 'WALLE', fontes: [] }, null, null, null]], 'R1: uma saída, só a frase fixa');
    assert.deepEqual(envios.filter((x) => x.contato === r1).map((x) => x.conteudo), [{ tipo: 'TEXTO', texto: PASSAGEM }], 'R1: entregue ao provedor só a frase fixa');
    assert.equal(respostas.at(-1)!.manterInteresse, true);
    assert.equal(modelo.n, 0, 'R1: sem chamada do modelo');

    // Controle fora do regime (C): o interesse muda (recalculado do contexto novo) e o modelo é chamado.
    const r2 = '5561900017002';
    await receber(atC, r2, TEXTO);
    const id2 = await idDe(C.empresa, r2);
    const ctxC = contextoDe(C);
    await preparar(id2, ctxC);
    await rodar(atC);
    const linhaC = await porId(id2);
    assert.notDeepEqual(linhaC.interesse, INTERESSE_ANTES, 'controle: fora do regime o interesse muda');
    assert.equal(respostas.at(-1)!.manterInteresse, undefined);
    assert.equal(modelo.n, 1, 'controle: fora do regime o modelo é chamado');

    // R3: nota de voz transcrita no regime, aviso devido (144): o aviso abre a frase fixa e a saída leva a marca.
    const TEXTO_AUDIO = 'quanto fica pra 90 pessoas no dia 12/12/2027? sou a Marina';
    textoAudio = TEXTO_AUDIO;
    const r3 = '5561900017003';
    await audio(atA, r3, 'midia-p7b-1');
    const id3 = await idDe(A.empresa, r3);
    const marca3 = await preparar(id3, ctxA);
    durante = async () => { await q('UPDATE whatsapp_atendimento_conversas SET interesse=$2::jsonb WHERE id=$1', [id3, JSON.stringify(INTERESSE_RELIDO)]); };
    await rodar(atA);
    durante = null;
    assert.equal(chamadas.transcrever, 1, 'R3: transcrito uma vez');
    assert.deepEqual((await q(`SELECT texto_origem FROM whatsapp_atendimento_mensagens WHERE conversa_id=$1 AND direcao='ENTRADA'`, [id3])).rows.map((x) => x.texto_origem), ['TRANSCRICAO_AUDIO']);
    conferirRegime('R3', await porId(id3), ctxA, TEXTO_AUDIO, marca3);
    const COM_AVISO = `${AVISO_TRANSCRICAO}\n\n${PASSAGEM}`;
    const s3 = await saidas(id3);
    assert.deepEqual(s3.map((s) => [s.texto, s.fonte, s.midia_tipo, s.midia_url, s.midia_arquivo_id]), [[COM_AVISO, { tipo: 'WALLE', fontes: [], [MARCA_AVISO_TRANSCRICAO]: true }, null, null, null]], 'R3: aviso + frase fixa, com a marca');
    assert.deepEqual(envios.filter((x) => x.contato === r3).map((x) => x.conteudo), [{ tipo: 'TEXTO', texto: COM_AVISO }], 'R3: conteúdo entregue ao provedor');
    assert.ok(['SUBMETIDA', 'ENTREGUE'].includes(s3[0].estado), `R3: saída aceita pelo provedor (${s3[0].estado})`);
    assert.equal(modelo.n, 1, 'R3: sem chamada do modelo');

    // R4: a equipe devolve a conversa ao Wall-e; nova nota de voz: aviso já dado (saída marcada aceita) ⇒ só a frase fixa.
    await q("UPDATE whatsapp_atendimento_conversas SET estado='IA', passagem=NULL, contexto=contexto-'avisoEquipe' WHERE id=$1", [id3]);
    await audio(atA, r3, 'midia-p7b-2');
    const marca4 = await preparar(id3, ctxA);
    durante = async () => { await q('UPDATE whatsapp_atendimento_conversas SET interesse=$2::jsonb WHERE id=$1', [id3, JSON.stringify(INTERESSE_RELIDO)]); };
    await rodar(atA);
    durante = null;
    assert.equal(chamadas.transcrever, 2, 'R4: transcrito uma vez');
    conferirRegime('R4', await porId(id3), ctxA, TEXTO_AUDIO, marca4);
    assert.deepEqual((await saidas(id3)).map((s) => [s.texto, s.fonte, s.midia_tipo]), [
      [COM_AVISO, { tipo: 'WALLE', fontes: [], [MARCA_AVISO_TRANSCRICAO]: true }, null],
      [PASSAGEM, { tipo: 'WALLE', fontes: [] }, null],
    ], 'R4: aviso já dado, só a frase fixa e sem a marca');
    assert.deepEqual(envios.filter((x) => x.contato === r3).map((x) => x.conteudo), [{ tipo: 'TEXTO', texto: COM_AVISO }, { tipo: 'TEXTO', texto: PASSAGEM }], 'R4: conteúdo entregue ao provedor');
    assert.equal(modelo.n, 1, 'R4: sem chamada do modelo');
    assert.equal(chamadas.interpretar, 0, 'nenhuma fase B');
    console.log('[p7b] V4 envios=%d modelo=%d transcricoes=%d', envios.length, modelo.n, chamadas.transcrever);
  } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await encerrarDescartavel(c).catch(() => undefined);
  }
});
