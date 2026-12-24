import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";

/**
 * 151 (fechamento negociado por link, Etapa 1: só dados) no PostgreSQL DESCARTÁVEL recriado do modelo 151
 * (lib/comercial/postgres-descartavel.ts; nunca o banco real). Dados sintéticos, cada cenário numa transação desfeita
 * (o de concorrência confirma rascunhos e os apaga no fim).
 *  1. fechamentos: CHECK do vínculo (nulos, TABELA com proposta, legado sem empresa), origem ⇔ base, FK composta (versão de
 *     outra proposta, com o gatilho desligado), índice único parcial e a origem PROPOSTA_NEGOCIADA;
 *  2. vínculo (R2-15, R2-19, R3-10): só a versão vigente publicada (rascunho e publicada substituída recusados), base e
 *     proposta imutáveis, TABELA não vira NEGOCIADA, troca de versão só para a vigente da mesma proposta CONCLUIDA; os
 *     caminhos positivos passam também pelos gatilhos adiados (SET CONSTRAINTS ALL IMMEDIATE);
 *  2b. estado final (adiado): proposta CONCLUIDA ⇔ um fechamento negociado na vigente; conclusão sem fechamento, fechamento
 *     sem conclusão, troca unilateral da vigente, DELETE e cancelamento; divergência só dentro da transação; COMMIT real;
 *  3. unidade da versão (R4-2): publicar exige a unidade decidida; nulo explícito; unidade de outra empresa; leitura do
 *     valor original; na revisão pós-conclusão a unidade não muda (R3-9: A→B, A→nulo, nulo→A; A→A aceita);
 *  3b. fotografia: a base é a do fechamento (TABELA/TABELA e NEGOCIADA/NEGOCIADA aceitas; cruzamentos recusados; sem fechamento
 *     visível, recusada); a reposição concorrente do fechamento com o mesmo id (duas conexões, pausa por advisory lock depois
 *     dos BEFORE) não confirma junto com a fotografia;
 *  4. imutabilidade: versão publicada e seus filhos recusam UPDATE/DELETE/INSERT; filho sem versão visível (duas conexões);
 *     TRUNCATE de cada tabela pela sua própria guarda; proposta concluída só troca a vigente; cancelada é terminal;
 *  5. versão vigente: de outra proposta (gatilho e, sem ele, a FK composta) e não publicada;
 *  6. catálogo e tabela do adicional: FKs compostas recusam trocar a tabela da versão com adicional, inserir adicional de
 *     outra tabela, mudar a tabela da linha de preço (adicional e pacote) ou o pacote dela, excluir linhas e recategorizar o
 *     item de buffet; NaN recusado nos três valores; troca concorrente em REPEATABLE READ (duas conexões) falha;
 *  7. search_path: tabelas temporárias homônimas não substituem as reais nos gatilhos;
 *  8. isolamento: pacote, adicional, categoria de buffet, autoria e proposta de outra empresa recusados (no fechamento, só
 *     a empresa diverge);
 *  9. postcheck: FK e CHECK enfraquecidos com o mesmo nome, tipo e estado validado falham; gatilho com WHEN novo (mesmo nome,
 *     eventos, função e estado), DEFAULT trocado de unidade_definida e PK removida de propostas_fechamento também;
 * 10. ciclo: postcheck, precheck e up repetidos recusam; a 061 divergente para antes do DROP; o down recusa com proposta e
 *     sem confirmação; down → precheck → up → postcheck reproduz o catálogo.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const ler = (arquivo: string) => readFileSync(arquivo, "utf8");
const UP = ler("database/migrations/20261205_151_fechamento_negociado.sql");
const PRE = ler("database/checks/20261205_151_precheck.sql");
const POS = ler("database/checks/20261205_151_postcheck.sql");
const DOWN = ler("database/rollback/20261205_151_fechamento_negociado_down.sql");
const hex = () => randomBytes(32).toString("hex");
const cod = (p: string) => `${p}${randomBytes(4).toString("hex")}`;

let a: Client;
test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  await a.query(POS);
});
test.after(async () => { if (a) await encerrarDescartavel(a); });

type Consulta = { query: Client["query"] };
const id = async (sql: string, v: unknown[], c: Consulta = a) => (await c.query<{ id: string }>(sql, v)).rows[0].id;
type Esperado = { code: string | string[]; constraint?: string; msg?: RegExp };
type Erro = { code?: string; constraint?: string; message?: string };
/** Recusa dentro da transação do cenário (SAVEPOINT): confere código, restrição e/ou mensagem. */
async function recusa(sql: string, v: unknown[], esperado: Esperado, rotulo: string) {
  await a.query("SAVEPOINT prova");
  const erro = await a.query(sql, v).then(() => null, (e: unknown) => e as Erro);
  await a.query("ROLLBACK TO SAVEPOINT prova");
  conferirErro(erro, esperado, rotulo);
}
function conferirErro(erro: Erro | null, esperado: Esperado, rotulo: string) {
  assert.ok(erro, `${rotulo}: passou`);
  const codigos = Array.isArray(esperado.code) ? esperado.code : [esperado.code];
  assert.ok(codigos.includes(erro.code ?? ""), `${rotulo}: ${erro.code} ${erro.message}`);
  if (esperado.constraint) assert.equal(erro.constraint, esperado.constraint, `${rotulo}: ${erro.message}`);
  if (esperado.msg) assert.match(erro.message ?? "", esperado.msg, rotulo);
}
async function cenario(corpo: () => Promise<void>) {
  await a.query("BEGIN");
  try { await corpo(); } finally { await a.query("ROLLBACK"); }
}
/**
 * Estado que chegaria ao COMMIT: SET CONSTRAINTS ALL IMMEDIATE dispara agora os gatilhos adiados pendentes (151, 014, 019,
 * 053...). Dentro de um SAVEPOINT desfeito ao fim, então o modo e os eventos voltam a ficar pendentes e o cenário continua.
 */
async function fim(): Promise<Erro | null> {
  await a.query("SAVEPOINT fim");
  const erro = await a.query("SET CONSTRAINTS ALL IMMEDIATE").then(() => null, (e: unknown) => e as Erro);
  await a.query("ROLLBACK TO SAVEPOINT fim");
  return erro;
}
async function fimAceita(rotulo: string) {
  const erro = await fim();
  assert.equal(erro, null, `${rotulo}: ${erro?.code} ${erro?.message}`);
}
async function fimRecusa(msg: RegExp, rotulo: string) {
  conferirErro(await fim(), { code: "23514", msg }, rotulo);
}
const SEM_CONCLUSAO = /fechamento negociado sem a proposta CONCLUIDA/;
const SEM_FECHAMENTO = /proposta CONCLUIDA sem exatamente um fechamento negociado na versão vigente/;
/** Executa `corpo` com gatilhos desligados, dentro de um SAVEPOINT desfeito ao fim. */
async function semGatilhos(desligar: [tabela: string, gatilho: string][], corpo: () => Promise<void>) {
  await a.query("SAVEPOINT sem_gatilho");
  try {
    // ALTER TABLE recusa (55006) tabela com eventos adiados pendentes; dispara-os antes (estado do cenário coerente).
    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    for (const [t, g] of desligar) await a.query(`ALTER TABLE ${t} DISABLE TRIGGER ${g}`);
    await corpo();
  } finally {
    await a.query("ROLLBACK TO SAVEPOINT sem_gatilho");
  }
}

/** Empresa sintética com catálogo mínimo: pacote, duas tabelas com preço, adicional com preço nas duas, buffet e unidade. */
async function empresa(rotulo: string, c: Consulta = a) {
  const e = await id(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, $2, 'PROVISIONAMENTO') RETURNING id`, [cod("e151"), `Empresa 151 ${rotulo}`], c);
  await c.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [e]);
  await c.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:' || $1::text, 0))", [e]);
  const usuario = await id(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Operador 151', $2, 'ADMINISTRATIVO', true) RETURNING id`,
    [`${cod("u151")}@example.test`, `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`], c);
  const m = await id(`INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'ADMINISTRATIVO') RETURNING id`, [e, usuario], c);
  await c.query(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [m]);
  const pacote = await id(`INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, $2, 'Festa 151', 1, true, true) RETURNING id`, [e, cod("P151").toUpperCase()], c);
  const tabela = await id(`INSERT INTO tabelas_preco (codigo, nome, vigencia_inicio, ativa, empresa_id) VALUES ($1, 'Tabela 151', '2020-01-01', false, $2::uuid) RETURNING id`, [cod("t151"), e], c);
  const tabela2 = await id(`INSERT INTO tabelas_preco (codigo, nome, vigencia_inicio, ativa, empresa_id) VALUES ($1, 'Tabela 151 b', '2020-01-01', false, $2::uuid) RETURNING id`, [cod("t151"), e], c);
  const preco = await id(`INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 1, 'FIXO', 100, 'PADRAO') RETURNING id`, [tabela, pacote], c);
  const preco2 = await id(`INSERT INTO precos_pacote (tabela_preco_id, pacote_id, convidados_min, tipo_calculo, valor, categoria_horario) VALUES ($1::uuid, $2::uuid, 1, 'FIXO', 120, 'PADRAO') RETURNING id`, [tabela2, pacote], c);
  const catCodigo = cod("ac151");
  const catAdicional = await id(`INSERT INTO adicional_categorias (codigo, nome) VALUES ($1, 'Categoria 151') RETURNING id`, [catCodigo], c);
  const adicional = await id(`INSERT INTO adicionais (empresa_id, codigo, nome, categoria, categoria_id, unidade_cobranca, ordem_exibicao) VALUES ($1::uuid, $2, 'Adicional 151', $3, $4::uuid, 'PACOTE', 1) RETURNING id`,
    [e, cod("A151").toUpperCase(), catCodigo, catAdicional], c);
  const precoAdicional = await id(`INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor) VALUES ($1::uuid, $2::uuid, 1, NULL, 25) RETURNING id`, [tabela, adicional], c);
  const precoAdicional2 = await id(`INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor) VALUES ($1::uuid, $2::uuid, 1, NULL, 30) RETURNING id`, [tabela2, adicional], c);
  // Segundo adicional, com preço SÓ na tabela 2 (P3-1: o INSERT de adicional de outra tabela não esbarra na unicidade).
  const adicionalSo2 = await id(`INSERT INTO adicionais (empresa_id, codigo, nome, categoria, categoria_id, unidade_cobranca, ordem_exibicao) VALUES ($1::uuid, $2, 'Adicional 151 b', $3, $4::uuid, 'PACOTE', 2) RETURNING id`,
    [e, cod("A151").toUpperCase(), catCodigo, catAdicional], c);
  const precoAdicionalSo2 = await id(`INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor) VALUES ($1::uuid, $2::uuid, 1, NULL, 40) RETURNING id`, [tabela2, adicionalSo2], c);
  const categoria = await id(`INSERT INTO buffet_categorias (empresa_id, codigo, nome) VALUES ($1::uuid, $2, 'Salgados 151') RETURNING id`, [e, cod("bc151")], c);
  const categoria2 = await id(`INSERT INTO buffet_categorias (empresa_id, codigo, nome) VALUES ($1::uuid, $2, 'Doces 151') RETURNING id`, [e, cod("bc151")], c);
  const item = await id(`INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, $2::uuid, $3, 'Coxinha 151') RETURNING id`, [e, categoria, cod("bi151")], c);
  const agenda = await id(`INSERT INTO configuracao_agenda (codigo, nome, horario_inicio_padrao, horario_fim_padrao, ordem_exibicao) VALUES ($1, 'Agenda 151', '10:00', '22:00', 99) RETURNING id`, [cod("AG151").toUpperCase()], c);
  const cliente = await id(`INSERT INTO clientes (nome_completo, empresa_id) VALUES ('Cliente 151', $1::uuid) RETURNING id`, [e], c);
  const unidade = await id(`INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, 'Unidade 151', 'SUSPENSO') RETURNING id`, [e, cod("u-151-")], c);
  const unidade2 = await id(`INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, 'Unidade 151 b', 'SUSPENSO') RETURNING id`, [e, cod("u-151-")], c);
  return { e, usuario, pacote, tabela, tabela2, preco, preco2, adicional, precoAdicional, precoAdicional2, adicionalSo2, precoAdicionalSo2, categoria, categoria2, item, agenda, cliente, unidade, unidade2 };
}
type Empresa = Awaited<ReturnType<typeof empresa>>;

/** Versão com a unidade decidida como nula explícita (unidade_definida = true); o caso "não decidida" usa INSERIR_VERSAO_SEM_UNIDADE. */
const INSERIR_VERSAO = `INSERT INTO proposta_fechamento_versoes (empresa_id, proposta_id, numero, preparado_por, pacote_id, tabela_preco_id, preco_pacote_id, valida_ate, unidade_definida)
  VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::uuid, $6::uuid, $7::uuid, now() + interval '7 days', true) RETURNING id`;
const INSERIR_VERSAO_SEM_UNIDADE = INSERIR_VERSAO.replace(", unidade_definida)", ")").replace(", true) RETURNING", ") RETURNING");
const INSERIR_ADICIONAL = `INSERT INTO proposta_fechamento_versao_adicionais (empresa_id, proposta_id, versao_id, tabela_preco_id, adicional_id, preco_adicional_id, nome_aplicado, unidade_cobranca_aplicada, quantidade, valor_unitario_aplicado, valor_total)
  VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, 'Adicional 151', 'PACOTE', $7::numeric, $8::numeric, $9::numeric)`;
const adicionalDe = (f: Empresa, p: string, v: string, valores: [string, string, string] = ["1", "25", "25"], tabela = f.tabela, preco = f.precoAdicional) =>
  [f.e, p, v, tabela, f.adicional, preco, ...valores];
const INSERIR_BUFFET = `INSERT INTO proposta_fechamento_versao_buffet (empresa_id, proposta_id, versao_id, chave, categoria_id, item_id, categoria_nome_publicado, item_nome_publicado, ordem)
  VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6::uuid, 'Salgados', 'Coxinha', 1)`;
const PUBLICAR = `UPDATE proposta_fechamento_versoes SET publicada = true, conteudo_hash = $2, publicado_por = preparado_por, publicado_em = now(),
  chave_publicacao = $3, resumo_entradas = $4 WHERE id = $1::uuid`;
const publicar = (v: string, c: Consulta = a) => c.query(PUBLICAR, [v, hex(), hex(), hex()]);
const VIGENTE = `UPDATE propostas_fechamento SET versao_vigente_id = $2::uuid WHERE id = $1::uuid`;
const CONCLUIR = `UPDATE propostas_fechamento SET situacao = 'CONCLUIDA', chave_conclusao = $2, resumo_conclusao = $2, concluida_em = now() WHERE id = $1::uuid`;

/** Proposta com a versão 1 (pacote, adicional e buffet), publicada e emitida quando `emitir`. */
async function proposta(f: Empresa, emitir = true, c: Consulta = a) {
  const p = await id(`INSERT INTO propostas_fechamento (empresa_id, nome_referencia, criado_por) VALUES ($1::uuid, 'Festa da Ana', $2::uuid) RETURNING id`, [f.e, f.usuario], c);
  const v = await id(INSERIR_VERSAO, [f.e, p, 1, f.usuario, f.pacote, f.tabela, f.preco], c);
  await c.query(INSERIR_ADICIONAL, adicionalDe(f, p, v));
  await c.query(INSERIR_BUFFET, [f.e, p, v, "op-1", f.categoria, f.item]);
  if (emitir) {
    await publicar(v, c);
    await c.query(`UPDATE propostas_fechamento SET situacao = 'EMITIDA', versao_vigente_id = $2::uuid, token_hash = $3, token_emitido_em = now() WHERE id = $1::uuid`, [p, v, hex()]);
  }
  return { p, v };
}
/** Nova versão publicada da proposta, já vigente. */
async function novaVigente(f: Empresa, p: string, numero: number) {
  const v = await id(INSERIR_VERSAO, [f.e, p, numero, f.usuario, f.pacote, f.tabela, f.preco]);
  await publicar(v);
  await a.query(VIGENTE, [p, v]);
  return v;
}

const INSERIR_FECHAMENTO = `INSERT INTO fechamentos (empresa_id, data_evento, horario_inicio, horario_fim, configuracao_agenda_id, pacote_id, tabela_preco_id,
  preco_pacote_id, categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado,
  valor_tabela, origem_fechamento, cliente_id, status, base_preco, proposta_id, proposta_versao_id)
  VALUES ($1::uuid, $2::date, '14:00', '18:00', $3::uuid, $4::uuid, $5::uuid, $6::uuid, 'PADRAO', 'PADRAO', 20, 20, 100, 90, 100, $7, $8::uuid,
  'RASCUNHO', $9, $10::uuid, $11::uuid) RETURNING id`;
/** O mesmo, já em AGUARDANDO_CONTRATO (estado em que a revisão pós-conclusão troca a versão, R3-10). */
const INSERIR_FECHAMENTO_AGUARDANDO = INSERIR_FECHAMENTO.replace("'RASCUNHO', $9", "'AGUARDANDO_CONTRATO', $9");
/** O INSERT de hoje, sem as colunas novas: o código atual continua funcionando com a 151. */
const INSERIR_FECHAMENTO_LEGADO = INSERIR_FECHAMENTO.replace(", base_preco, proposta_id, proposta_versao_id)", ")").replace(", $9, $10::uuid, $11::uuid)", ")");
let diaSeq = 0;
const fechamento = (f: Empresa, base: string, propostaId: string | null, versaoId: string | null, origem = "PROPOSTA_NEGOCIADA", empresaId: string | null = f.e) =>
  [empresaId, `2031-0${1 + (diaSeq % 9)}-${String(1 + (diaSeq++ % 28)).padStart(2, "0")}`, f.agenda, f.pacote, f.tabela, f.preco, origem, f.cliente, base, propostaId, versaoId];
const VIGENTE_PUBLICADA = { code: "23514", msg: /versão vigente publicada da proposta/ };

test("151 fechamentos: CHECK do vínculo, origem ⇔ base, FK composta, uma conclusão por proposta e a origem PROPOSTA_NEGOCIADA", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const f = await empresa("A");
    const p1 = await proposta(f);
    const p2 = await proposta(f);
    // Cruzamento: proposta 1 com a versão da proposta 2 (mesma empresa): o gatilho recusa; sem ele, a FK composta.
    // Primeiro, porque ALTER TABLE ... DISABLE TRIGGER não roda com eventos adiados pendentes de fechamentos gravados.
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", p1.p, p2.v), VIGENTE_PUBLICADA, "versão de outra proposta (gatilho)");
    await semGatilhos([["fechamentos", "kidmais151_fechamento_vinculo_ins"]], async () => {
      await recusa(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", p1.p, p2.v), { code: "23503", constraint: "kidmais151_fechamento_versao_fk" }, "versão de outra proposta (FK)");
    });
    // Fechamento de tabela continua igual: padrão TABELA, sem proposta.
    const tabela = await id(INSERIR_FECHAMENTO_LEGADO, fechamento(f, "", null, null, "ATENDIMENTO_KIDMAIS").slice(0, 8));
    assert.deepEqual((await a.query(`SELECT base_preco, proposta_id, proposta_versao_id FROM fechamentos WHERE id = $1::uuid`, [tabela])).rows, [{ base_preco: "TABELA", proposta_id: null, proposta_versao_id: null }]);
    // Nulos: NEGOCIADA sem proposta ou sem versão; TABELA com proposta.
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", null, null), { code: "23514", constraint: "kidmais151_fechamento_base_vinculo" }, "NEGOCIADA sem vínculo");
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", p1.p, null), { code: "23514", constraint: "kidmais151_fechamento_base_vinculo" }, "NEGOCIADA sem versão");
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "TABELA", p1.p, p1.v, "ATENDIMENTO_KIDMAIS"), { code: "23514", constraint: "kidmais151_fechamento_base_vinculo" }, "TABELA com proposta");
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "OUTRA", null, null, "ATENDIMENTO_KIDMAIS"), { code: "23514", constraint: "kidmais151_fechamento_base_preco" }, "base desconhecida");
    // Origem ⇔ base nos dois sentidos.
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "TABELA", null, null, "PROPOSTA_NEGOCIADA"), { code: "23514", constraint: "kidmais151_fechamento_origem_base" }, "origem negociada com base TABELA");
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", p2.p, p2.v, "CLIENTE"), { code: "23514", constraint: "kidmais151_fechamento_origem_base" }, "base NEGOCIADA com origem CLIENTE");
    // Legado sem empresa: com os gatilhos desligados (réplica) a FK composta MATCH SIMPLE seria dispensada; o CHECK recusa.
    await a.query("SAVEPOINT legado");
    await a.query("SET LOCAL session_replication_role = replica");
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", p1.p, p1.v, "PROPOSTA_NEGOCIADA", null), { code: "23514", constraint: "kidmais151_fechamento_base_vinculo" }, "legado sem empresa");
    await a.query("ROLLBACK TO SAVEPOINT legado");
    // Conclusão válida; a segunda da mesma proposta cai no índice único parcial.
    const negociado = await id(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", p1.p, p1.v));
    assert.deepEqual((await a.query(`SELECT base_preco, origem_fechamento FROM fechamentos WHERE id = $1::uuid`, [negociado])).rows, [{ base_preco: "NEGOCIADA", origem_fechamento: "PROPOSTA_NEGOCIADA" }]);
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", p1.p, p1.v), { code: "23505", constraint: "kidmais151_fechamentos_proposta_uk" }, "segunda conclusão");
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", p2.p, p2.v, "CLIENTE_X"), { code: "23514", constraint: "fechamentos_origem_check" }, "origem desconhecida");
    // A fotografia ganha base_preco com padrão TABELA e CHECK.
    assert.equal((await a.query(`SELECT column_default FROM information_schema.columns WHERE table_name = 'fechamento_pacote_snapshots' AND column_name = 'base_preco'`)).rows[0].column_default, "'TABELA'::text");
  });
});

test("151 vínculo: só a vigente publicada; base e proposta imutáveis; troca só para a vigente da mesma proposta concluída", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const f = await empresa("V");
    const { p, v: v1 } = await proposta(f);
    // Rascunho da proposta certa: recusado.
    const rascunho = await id(INSERIR_VERSAO, [f.e, p, 2, f.usuario, f.pacote, f.tabela, f.preco]);
    await recusa(INSERIR_FECHAMENTO_AGUARDANDO, fechamento(f, "NEGOCIADA", p, rascunho), VIGENTE_PUBLICADA, "versão não publicada");
    // Publicada e depois substituída (v1 deixa de ser a vigente): recusada.
    await publicar(rascunho);
    await a.query(VIGENTE, [p, rascunho]);
    const v2 = rascunho;
    await recusa(INSERIR_FECHAMENTO_AGUARDANDO, fechamento(f, "NEGOCIADA", p, v1), VIGENTE_PUBLICADA, "publicada já substituída");
    // Ordem da conclusão (R2-15): proposta FOR UPDATE → INSERT do fechamento → proposta CONCLUIDA.
    await a.query(`SELECT 1 FROM propostas_fechamento WHERE id = $1::uuid FOR UPDATE`, [p]);
    const fid = await id(INSERIR_FECHAMENTO_AGUARDANDO, fechamento(f, "NEGOCIADA", p, v2));
    await a.query(CONCLUIR, [p, hex()]);
    // P3-2: o caminho positivo passa também pelos gatilhos adiados (151, 014, 019, 053) como passaria no COMMIT.
    await fimAceita("conclusão positiva");
    // Fechamento negociado nasce só de proposta EMITIDA: uma CONCLUIDA não gera outro (nem com o índice único desligado).
    // A conclusão sem fechamento deixaria a transação incoerente no COMMIT: fica num SAVEPOINT desfeito.
    const outra = await proposta(f);
    await a.query("SAVEPOINT outra");
    await a.query(CONCLUIR, [outra.p, hex()]);
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", outra.p, outra.v), { code: "23514", msg: /nasce de proposta EMITIDA/ }, "proposta já concluída");
    await a.query("ROLLBACK TO SAVEPOINT outra");
    // Desvincular, trocar a proposta ou a base: recusado.
    const imutavel = { code: "23514", msg: /base de preço e proposta do fechamento são imutáveis/ };
    await recusa(`UPDATE fechamentos SET base_preco = 'TABELA', proposta_id = NULL, proposta_versao_id = NULL, origem_fechamento = 'ATENDIMENTO_KIDMAIS' WHERE id = $1::uuid`, [fid], imutavel, "desvincular");
    await recusa(`UPDATE fechamentos SET proposta_id = $2::uuid, proposta_versao_id = $3::uuid WHERE id = $1::uuid`, [fid, outra.p, outra.v], imutavel, "trocar de proposta");
    await recusa(`UPDATE fechamentos SET proposta_versao_id = NULL WHERE id = $1::uuid`, [fid], { code: "23514", constraint: "kidmais151_fechamento_base_vinculo" }, "zerar só a versão");
    // TABELA nunca vira NEGOCIADA por UPDATE.
    const tabela = await id(INSERIR_FECHAMENTO, fechamento(f, "TABELA", null, null, "ATENDIMENTO_KIDMAIS"));
    const livre = await proposta(f);
    await recusa(`UPDATE fechamentos SET base_preco = 'NEGOCIADA', origem_fechamento = 'PROPOSTA_NEGOCIADA', proposta_id = $2::uuid, proposta_versao_id = $3::uuid WHERE id = $1::uuid`,
      [tabela, livre.p, livre.v], imutavel, "TABELA vira NEGOCIADA");
    // Troca de versão: a antiga (v1) e uma publicada que não é a vigente são recusadas.
    await recusa(`UPDATE fechamentos SET proposta_versao_id = $2::uuid WHERE id = $1::uuid`, [fid, v1], VIGENTE_PUBLICADA, "voltar para a versão substituída");
    const v3 = await id(INSERIR_VERSAO, [f.e, p, 3, f.usuario, f.pacote, f.tabela, f.preco]);
    await publicar(v3);
    await recusa(`UPDATE fechamentos SET proposta_versao_id = $2::uuid WHERE id = $1::uuid`, [fid, v3], VIGENTE_PUBLICADA, "publicada que ainda não é a vigente");
    // Revisão pós-conclusão (R2-19): a mesma transação publica, troca a vigente da proposta CONCLUIDA e move o fechamento.
    await a.query(VIGENTE, [p, v3]);
    await a.query(`UPDATE fechamentos SET proposta_versao_id = $2::uuid WHERE id = $1::uuid`, [fid, v3]);
    // P3-2: logo depois de mover o fechamento, os gatilhos adiados (014 revisão, 019, 151 estado final) aceitam o par.
    await fimAceita("revisão pós-conclusão");
    assert.deepEqual((await a.query(`SELECT f.proposta_versao_id = p.versao_vigente_id AS ok, p.situacao FROM fechamentos f JOIN propostas_fechamento p ON p.id = f.proposta_id WHERE f.id = $1::uuid`, [fid])).rows,
      [{ ok: true, situacao: "CONCLUIDA" }]);
    // R3-10: fora de AGUARDANDO_CONTRATO a versão não troca.
    const v4 = await novaVigente(f, p, 4);
    await a.query(`UPDATE fechamentos SET status = 'CANCELADO' WHERE id = $1::uuid`, [fid]).then(
      () => recusa(`UPDATE fechamentos SET proposta_versao_id = $2::uuid WHERE id = $1::uuid`, [fid, v4], { code: "23514", msg: /AGUARDANDO_CONTRATO/ }, "troca com fechamento fora de AGUARDANDO_CONTRATO"),
      () => assert.fail("não consegui levar o fechamento a CANCELADO para provar R3-10"));
    // Um UPDATE comum de fechamento TABELA não passa pelo gatilho (WHEN/colunas): sem custo nem efeito.
    await a.query(`UPDATE fechamentos SET observacoes_equipe = 'nota' WHERE id = $1::uuid`, [tabela]);
  });
});

test("151 estado final (adiado): proposta CONCLUIDA ⇔ um fechamento negociado na vigente, nos dois lados do vínculo", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const f = await empresa("Z");
    const passo = async (nome: string, corpo: () => Promise<void>) => {
      await a.query(`SAVEPOINT ${nome}`);
      try { await corpo(); } finally { await a.query(`ROLLBACK TO SAVEPOINT ${nome}`); }
    };
    // O INSERT do fechamento grava o marco da oportunidade (122), que o prende por FK RESTRICT: sai antes, só neste teste.
    const apagarFechamento = async (fid: string) => {
      await a.query(`DELETE FROM oportunidades_marcos WHERE fechamento_id = $1::uuid`, [fid]);
      await a.query(`DELETE FROM fechamentos WHERE id = $1::uuid`, [fid]);
    };
    const { p, v } = await proposta(f);
    await fimAceita("proposta emitida sem fechamento");
    // Fechamento inserido sem concluir a proposta: a divergência vale no meio da transação, não no fim.
    await passo("sem_concluir", async () => {
      await id(INSERIR_FECHAMENTO_AGUARDANDO, fechamento(f, "NEGOCIADA", p, v));
      await fimRecusa(SEM_CONCLUSAO, "fechamento inserido sem concluir a proposta");
    });
    // Desfeito na mesma transação (DELETE com a proposta ainda EMITIDA): fecha.
    await passo("desfeito", async () => {
      const fid = await id(INSERIR_FECHAMENTO_AGUARDANDO, fechamento(f, "NEGOCIADA", p, v));
      await apagarFechamento(fid);
      await fimAceita("fechamento inserido e apagado com a proposta EMITIDA");
    });
    // Conclusão sem fechamento.
    await passo("sem_fechamento", async () => {
      await a.query(CONCLUIR, [p, hex()]);
      await fimRecusa(SEM_FECHAMENTO, "conclusão sem fechamento");
    });
    // Conclusão completa (trava da proposta → INSERT do fechamento → CONCLUIDA).
    await a.query(`SELECT 1 FROM propostas_fechamento WHERE id = $1::uuid FOR UPDATE`, [p]);
    const fid = await id(INSERIR_FECHAMENTO_AGUARDANDO, fechamento(f, "NEGOCIADA", p, v));
    await a.query(CONCLUIR, [p, hex()]);
    await fimAceita("conclusão completa");
    // Troca unilateral da vigente (o fechamento fica na antiga): recusada no fim; movendo o fechamento junto, fecha.
    await passo("unilateral", async () => {
      const v2 = await novaVigente(f, p, 2);
      await fimRecusa(SEM_FECHAMENTO, "troca unilateral da vigente");
      await a.query(`UPDATE fechamentos SET proposta_versao_id = $2::uuid WHERE id = $1::uuid`, [fid, v2]);
      await fimAceita("vigente e fechamento trocados juntos");
    });
    // DELETE do fechamento negociado de proposta concluída: CONCLUIDA não volta atrás, então nunca fecha.
    await passo("apagar", async () => {
      await apagarFechamento(fid);
      await fimRecusa(SEM_FECHAMENTO, "DELETE do fechamento de proposta concluída");
    });
    await fimAceita("estado final do cenário");
  });
});

test("151 estado final no COMMIT real: fechamento sem conclusão e conclusão sem fechamento não confirmam", { skip: !opt(), timeout: 120_000 }, async () => {
  const casos: [string, (f: Empresa, p: string, v: string) => Promise<unknown>, RegExp][] = [
    ["fechamento sem conclusão", (f, p, v) => id(INSERIR_FECHAMENTO_AGUARDANDO, fechamento(f, "NEGOCIADA", p, v)), SEM_CONCLUSAO],
    ["conclusão sem fechamento", (_f, p) => a.query(CONCLUIR, [p, hex()]), SEM_FECHAMENTO],
  ];
  for (const [rotulo, corpo, msg] of casos) {
    await a.query("BEGIN");
    let erro: Erro | null;
    let propostaId = "";
    try {
      const f = await empresa("Y");
      const { p, v } = await proposta(f);
      propostaId = p;
      await corpo(f, p, v);
    } finally {
      erro = await a.query("COMMIT").then(() => null, (e: unknown) => e as Erro);
    }
    conferirErro(erro, { code: "23514", msg }, `COMMIT: ${rotulo}`);
    assert.equal((await a.query(`SELECT 1 FROM propostas_fechamento WHERE id = $1::uuid`, [propostaId])).rowCount, 0, `${rotulo}: nada confirmado`);
  }
});

test("151 revisão pós-conclusão não troca a unidade: A→B, A→nulo e nulo→A recusados; A→A aceita", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const f = await empresa("W");
    const versao = async (p: string, numero: number, unidade: string | null) => {
      const v = await id(INSERIR_VERSAO, [f.e, p, numero, f.usuario, f.pacote, f.tabela, f.preco]);
      if (unidade) await a.query(`UPDATE proposta_fechamento_versoes SET estabelecimento_id = $2::uuid WHERE id = $1::uuid`, [v, unidade]);
      await publicar(v);
      return v;
    };
    const concluida = async (unidade: string | null) => {
      const p = await id(`INSERT INTO propostas_fechamento (empresa_id, nome_referencia, criado_por) VALUES ($1::uuid, 'Festa da Eva', $2::uuid) RETURNING id`, [f.e, f.usuario]);
      const v = await versao(p, 1, unidade);
      await a.query(`UPDATE propostas_fechamento SET situacao = 'EMITIDA', versao_vigente_id = $2::uuid, token_hash = $3, token_emitido_em = now() WHERE id = $1::uuid`, [p, v, hex()]);
      await a.query(`SELECT 1 FROM propostas_fechamento WHERE id = $1::uuid FOR UPDATE`, [p]);
      const fid = await id(INSERIR_FECHAMENTO_AGUARDANDO, fechamento(f, "NEGOCIADA", p, v));
      await a.query(CONCLUIR, [p, hex()]);
      return { p, fid };
    };
    const naoTroca = { code: "23514", msg: /revisão de proposta CONCLUIDA não troca a unidade/ };
    for (const [de, para, rotulo] of [[f.unidade, f.unidade2, "A→B"], [f.unidade, null, "A→nulo"], [null, f.unidade, "nulo→A"]] as [string | null, string | null, string][]) {
      const c = await concluida(de);
      const v2 = await versao(c.p, 2, para);
      await recusa(VIGENTE, [c.p, v2], naoTroca, rotulo);
    }
    // Revisão que mantém a unidade: vigente e fechamento trocados juntos, aceita também no estado final.
    const c = await concluida(f.unidade);
    const v2 = await versao(c.p, 2, f.unidade);
    await a.query(VIGENTE, [c.p, v2]);
    await a.query(`UPDATE fechamentos SET proposta_versao_id = $2::uuid WHERE id = $1::uuid`, [c.fid, v2]);
    await fimAceita("revisão A→A");
    assert.deepEqual((await a.query(`SELECT v.estabelecimento_id FROM propostas_fechamento p JOIN proposta_fechamento_versoes v ON v.id = p.versao_vigente_id WHERE p.id = $1::uuid`, [c.p])).rows,
      [{ estabelecimento_id: f.unidade }]);
  });
});

const INSERIR_FOTOGRAFIA = `INSERT INTO fechamento_pacote_snapshots (
  fechamento_id, sequencia, pacote_id, codigo_aplicado, nome_aplicado, tabela_preco_id, tabela_codigo_aplicado,
  tabela_nome_aplicado, preco_pacote_id, tipo_calculo, convidados_min_faixa, categoria_preco_linha, valor_linha,
  categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, desconto_percentual,
  valor_pacote_base, valor_desconto_pacote, valor_pacote_aplicado, valor_adicionais, valor_tabela, base_preco
) VALUES ($1::uuid, 1, $2::uuid, 'P151', 'Pacote 151', $3::uuid, 'T151', 'Tabela 151', $4::uuid, 'FIXO', 1, 'PADRAO', 100,
  'PADRAO', 'PADRAO', 20, 20, 0, 100, 10, 90, 0, 100, $5) RETURNING id`;
/** O INSERT da fotografia de hoje, sem base_preco (padrão TABELA). */
const INSERIR_FOTOGRAFIA_PADRAO = INSERIR_FOTOGRAFIA.replace(", base_preco\n)", "\n)").replace(", $5) RETURNING", ") RETURNING");

test("151 fotografia: a base é a do fechamento (TABELA/TABELA e NEGOCIADA/NEGOCIADA aceitas; cruzamentos recusados)", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const f = await empresa("K");
    const { p, v } = await proposta(f);
    const tabela = await id(INSERIR_FECHAMENTO_LEGADO, fechamento(f, "", null, null, "ATENDIMENTO_KIDMAIS").slice(0, 8));
    const negociado = await id(INSERIR_FECHAMENTO_AGUARDANDO, fechamento(f, "NEGOCIADA", p, v));
    const foto = (fechamentoId: string) => [fechamentoId, f.pacote, f.tabela, f.preco];
    const cruzada = { code: "23514", msg: /^151: fotografia com base_preco (TABELA|NEGOCIADA) de fechamento (NEGOCIADA|TABELA)$/ };
    await recusa(INSERIR_FOTOGRAFIA_PADRAO, foto(negociado), cruzada, "fechamento NEGOCIADA com fotografia sem base (padrão TABELA)");
    await recusa(INSERIR_FOTOGRAFIA, [...foto(negociado), "TABELA"], cruzada, "fechamento NEGOCIADA com fotografia TABELA");
    await recusa(INSERIR_FOTOGRAFIA, [...foto(tabela), "NEGOCIADA"], cruzada, "fechamento TABELA com fotografia NEGOCIADA");
    // Fechamento inexistente: a guarda da 053 (anterior na ordem dos gatilhos) já recusa; a da 151 fica de reserva para a linha
    // que some entre as duas leituras (FOR KEY SHARE sem linha).
    await recusa(INSERIR_FOTOGRAFIA_PADRAO, foto("00000000-0000-4000-8000-000000000151"), { code: "23503", msg: /^(053: fechamento inexistente\.|151: fotografia sem fechamento visível)$/ },
      "fotografia de fechamento inexistente");
    const fotoTabela = await id(INSERIR_FOTOGRAFIA_PADRAO, foto(tabela));
    const fotoNegociada = await id(INSERIR_FOTOGRAFIA, [...foto(negociado), "NEGOCIADA"]);
    assert.deepEqual((await a.query(`SELECT base_preco FROM fechamento_pacote_snapshots WHERE id = ANY($1::uuid[]) ORDER BY base_preco DESC`, [[fotoTabela, fotoNegociada]])).rows,
      [{ base_preco: "TABELA" }, { base_preco: "NEGOCIADA" }]);
  });
});

/** O INSERT do fechamento negociado com o id escolhido (reposição do mesmo id, P2-1 da r3). */
const INSERIR_FECHAMENTO_COM_ID = INSERIR_FECHAMENTO_AGUARDANDO.replace("INSERT INTO fechamentos (empresa_id,", "INSERT INTO fechamentos (id, empresa_id,")
  .replace("VALUES ($1::uuid, $2::date", "VALUES ($12::uuid, $1::uuid, $2::date");

test("151 fotografia concorrente: apagar o fechamento TABELA e repor um NEGOCIADA com o mesmo id não confirma junto com a fotografia", { skip: !opt(), timeout: 120_000 }, async () => {
  const b = await conectarDescartavel({ travar: false });
  const c = await conectarDescartavel({ travar: false });
  let alvo: { f: Empresa; p: string; v: string; fid: string } | undefined;
  try {
    await a.query("BEGIN");
    const f = await empresa("C");
    const { p, v } = await proposta(f);
    const fid = await id(INSERIR_FECHAMENTO_LEGADO, fechamento(f, "", null, null, "ATENDIMENTO_KIDMAIS").slice(0, 8));
    await a.query("COMMIT");
    alvo = { f, p, v, fid };
    for (const k of [b, c]) await k.query("SET statement_timeout = '20s'");
    // B segura a chave 151; A (conexão b) insere a fotografia omitindo base_preco e pausa no RETURNING, depois dos BEFORE e
    // antes da FK da 029.
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(151)");
    await c.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:' || $1::text, 0))", [f.e]);
    const pidA = (await b.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    await b.query("BEGIN");
    const fotoA = b.query(INSERIR_FOTOGRAFIA_PADRAO.replace("RETURNING id", "RETURNING id, pg_advisory_xact_lock(151)"), [fid, f.pacote, f.tabela, f.preco])
      .then(async () => { await b.query("COMMIT"); return null; }, async (e: unknown) => { await b.query("ROLLBACK"); return e as Erro; });
    for (let i = 0; ; i++) {
      const r = await a.query(`SELECT 1 FROM pg_locks WHERE pid = $1 AND locktype = 'advisory' AND NOT granted`, [pidA]);
      if (r.rowCount) break;
      assert.ok(i < 200, "A não chegou à pausa");
      await new Promise((r) => setTimeout(r, 25));
    }
    // B: sai o marco (122), sai o fechamento TABELA, entra um NEGOCIADA com o mesmo id e pacote, conclui a proposta e confirma.
    const repor = async () => {
      await c.query(`DELETE FROM oportunidades_marcos WHERE fechamento_id = $1::uuid`, [fid]);
      await c.query(`DELETE FROM fechamentos WHERE id = $1::uuid`, [fid]);
      await c.query(`SELECT 1 FROM propostas_fechamento WHERE id = $1::uuid FOR UPDATE`, [p]);
      await c.query(INSERIR_FECHAMENTO_COM_ID, [...fechamento(f, "NEGOCIADA", p, v), fid]);
      await c.query(CONCLUIR, [p, hex()]);
      await c.query("COMMIT");
    };
    const erroB = await repor().then(() => null, async (e: unknown) => { await c.query("ROLLBACK"); return e as Erro; });
    const erroA = await fotoA;
    assert.ok(erroA || erroB, "as duas operações incompatíveis confirmaram juntas");
    // Quem perde, perde pela trava (deadlock entre a chave 151 e a linha do fechamento), não por outro motivo.
    for (const e of [erroA, erroB]) if (e) assert.equal(e.code, "40P01", `${e.code} ${e.message}`);
    const estado = await a.query(`SELECT f.base_preco AS fechamento, s.base_preco AS fotografia FROM fechamentos f
      LEFT JOIN fechamento_pacote_snapshots s ON s.fechamento_id = f.id WHERE f.id = $1::uuid`, [fid]);
    assert.deepEqual(estado.rows, erroA ? [{ fechamento: "NEGOCIADA", fotografia: null }] : [{ fechamento: "TABELA", fotografia: "TABELA" }]);
  } finally {
    await b.end();
    await c.end();
    if (alvo) {
      // Dados confirmados: publicada, fotografia e concluída são imutáveis; a limpeza do cenário vai sem gatilhos.
      await a.query("BEGIN");
      await a.query("SET LOCAL session_replication_role = replica");
      await a.query(`DELETE FROM fechamento_pacote_snapshots WHERE fechamento_id = $1::uuid`, [alvo.fid]);
      await a.query(`DELETE FROM oportunidades_marcos WHERE fechamento_id = $1::uuid`, [alvo.fid]);
      await a.query(`DELETE FROM fechamentos WHERE id = $1::uuid`, [alvo.fid]);
      await a.query(`DELETE FROM proposta_fechamento_versao_adicionais WHERE proposta_id = $1::uuid`, [alvo.p]);
      await a.query(`DELETE FROM proposta_fechamento_versao_buffet WHERE proposta_id = $1::uuid`, [alvo.p]);
      // Sem gatilhos, as FKs não são conferidas: a proposta sai antes das versões (sem passar pelos CHECKs de situação).
      await a.query(`DELETE FROM propostas_fechamento WHERE id = $1::uuid`, [alvo.p]);
      await a.query(`DELETE FROM proposta_fechamento_versoes WHERE proposta_id = $1::uuid`, [alvo.p]);
      await a.query("COMMIT");
    }
  }
});

test("151 unidade da versão: publicar exige a unidade decidida, aceita nulo explícito e guarda o valor oferecido", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const f = await empresa("U");
    const g = await empresa("U2");
    const p = await id(`INSERT INTO propostas_fechamento (empresa_id, nome_referencia, criado_por) VALUES ($1::uuid, 'Festa da Bia', $2::uuid) RETURNING id`, [f.e, f.usuario]);
    // Omitida (unidade_definida = false): não publica.
    const omitida = await id(INSERIR_VERSAO_SEM_UNIDADE, [f.e, p, 1, f.usuario, f.pacote, f.tabela, f.preco]);
    await recusa(PUBLICAR, [omitida, hex(), hex(), hex()], { code: "23514", constraint: "kidmais151_versao_publicacao" }, "publicar sem decidir a unidade");
    await recusa(`UPDATE proposta_fechamento_versoes SET estabelecimento_id = $2::uuid WHERE id = $1::uuid`, [omitida, f.unidade], { code: "23514", constraint: "kidmais151_versao_unidade" }, "unidade sem a decisão");
    await recusa(`UPDATE proposta_fechamento_versoes SET estabelecimento_id = $2::uuid, unidade_definida = true WHERE id = $1::uuid`, [omitida, g.unidade],
      { code: "23503", constraint: "kidmais151_versao_estabelecimento_fk" }, "unidade de outra empresa");
    // Nulo explícito publica.
    await a.query(`UPDATE proposta_fechamento_versoes SET unidade_definida = true WHERE id = $1::uuid`, [omitida]);
    await publicar(omitida);
    assert.deepEqual((await a.query(`SELECT estabelecimento_id, unidade_definida FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [omitida])).rows, [{ estabelecimento_id: null, unidade_definida: true }]);
    // Com unidade: publica, vira vigente e fica congelada; a proposta não guarda unidade (não há o que mudar depois).
    const comUnidade = await id(INSERIR_VERSAO, [f.e, p, 2, f.usuario, f.pacote, f.tabela, f.preco]);
    await a.query(`UPDATE proposta_fechamento_versoes SET estabelecimento_id = $2::uuid WHERE id = $1::uuid`, [comUnidade, f.unidade]);
    await publicar(comUnidade);
    await a.query(`UPDATE propostas_fechamento SET situacao = 'EMITIDA', versao_vigente_id = $2::uuid, token_hash = $3, token_emitido_em = now() WHERE id = $1::uuid`, [p, comUnidade, hex()]);
    await recusa(`UPDATE proposta_fechamento_versoes SET estabelecimento_id = $2::uuid WHERE id = $1::uuid`, [comUnidade, f.unidade2], { code: "23514", msg: /versão publicada é imutável/ }, "trocar a unidade publicada");
    await recusa(`UPDATE proposta_fechamento_versoes SET estabelecimento_id = NULL WHERE id = $1::uuid`, [comUnidade], { code: "23514", msg: /versão publicada é imutável/ }, "anular a unidade publicada");
    assert.equal((await a.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'propostas_fechamento' AND column_name = 'estabelecimento_id'`)).rowCount, 0, "a proposta não tem unidade própria");
    assert.deepEqual((await a.query(`SELECT v.estabelecimento_id, v.unidade_definida FROM propostas_fechamento p JOIN proposta_fechamento_versoes v ON v.id = p.versao_vigente_id WHERE p.id = $1::uuid`, [p])).rows,
      [{ estabelecimento_id: f.unidade, unidade_definida: true }], "leitura do valor oferecido pela vigente");
  });
});

test("151 imutabilidade: versão publicada e filhos; filho sem versão visível; TRUNCATE por tabela; concluída e cancelada", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const f = await empresa("B");
    const { p, v } = await proposta(f);
    const publicada = { code: "23514", msg: /versão publicada é imutável/ };
    await recusa(`UPDATE proposta_fechamento_versoes SET motivo_interno = 'troca depois de publicar' WHERE id = $1::uuid`, [v], publicada, "UPDATE da versão publicada");
    await recusa(`UPDATE proposta_fechamento_versoes SET publicada = false, conteudo_hash = NULL WHERE id = $1::uuid`, [v], publicada, "despublicar");
    await recusa(`DELETE FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [v], { code: "23514", msg: /não pode ser apagada/ }, "DELETE da versão publicada");
    const filho = { code: "23514", msg: /de versão publicada é imutável/ };
    await recusa(`UPDATE proposta_fechamento_versao_adicionais SET valor_total = 0 WHERE versao_id = $1::uuid`, [v], filho, "UPDATE do adicional");
    await recusa(`DELETE FROM proposta_fechamento_versao_adicionais WHERE versao_id = $1::uuid`, [v], filho, "DELETE do adicional");
    await recusa(`UPDATE proposta_fechamento_versao_buffet SET item_nome_publicado = 'Outro' WHERE versao_id = $1::uuid`, [v], filho, "UPDATE do buffet");
    await recusa(`DELETE FROM proposta_fechamento_versao_buffet WHERE versao_id = $1::uuid`, [v], filho, "DELETE do buffet");
    await recusa(INSERIR_BUFFET, [f.e, p, v, "op-2", f.categoria2, f.item], filho, "INSERT de buffet na publicada");
    // Versão inexistente para a guarda: NOT FOUND recusa antes da FK.
    await recusa(INSERIR_BUFFET, [f.e, p, "00000000-0000-4000-8000-000000000151", "op-3", f.categoria2, f.item], { code: "23503", msg: /sem versão visível/ }, "filho de versão inexistente");
    // TRUNCATE: cada tabela pela própria guarda (as outras três desligadas no SAVEPOINT) e com o nome dela na mensagem.
    const guardas: [string, string][] = [["propostas_fechamento", "kidmais151_proposta_sem_truncate"], ["proposta_fechamento_versoes", "kidmais151_versao_sem_truncate"],
      ["proposta_fechamento_versao_adicionais", "kidmais151_adicional_sem_truncate"], ["proposta_fechamento_versao_buffet", "kidmais151_buffet_sem_truncate"]];
    for (const [t] of guardas) {
      await semGatilhos(guardas.filter(([o]) => o !== t), async () => {
        await recusa(`TRUNCATE ${t} CASCADE`, [], { code: "23514", msg: new RegExp(`^151: ${t} é histórico e não aceita TRUNCATE$`) }, `TRUNCATE ${t}`);
      });
    }
    // Rascunho continua editável (versão e filhos), e a proposta só nasce em rascunho.
    const rascunho = await proposta(f, false);
    await a.query(`UPDATE proposta_fechamento_versoes SET motivo_interno = 'ajuste no rascunho' WHERE id = $1::uuid`, [rascunho.v]);
    await a.query(`DELETE FROM proposta_fechamento_versao_buffet WHERE versao_id = $1::uuid`, [rascunho.v]);
    await recusa(`INSERT INTO propostas_fechamento (empresa_id, nome_referencia, criado_por, situacao, versao_vigente_id, token_hash, token_emitido_em) VALUES ($1::uuid, 'X', $2::uuid, 'EMITIDA', $3::uuid, $4, now())`,
      [f.e, f.usuario, v, hex()], { code: "23514", msg: /nasce em rascunho/ }, "proposta nascendo emitida");
    await recusa(`DELETE FROM propostas_fechamento WHERE id = $1::uuid`, [p], { code: "23514", msg: /só proposta em rascunho/ }, "apagar emitida");
    // Conclusão não troca o link nem a vigente; concluída só troca a vigente; cancelada é terminal.
    await recusa(`UPDATE propostas_fechamento SET situacao = 'CONCLUIDA', chave_conclusao = $2, resumo_conclusao = $2, concluida_em = now(), token_hash = $3 WHERE id = $1::uuid`,
      [p, hex(), hex()], { code: "23514", msg: /não troca a versão vigente nem o link/ }, "concluir trocando o link");
    await a.query(CONCLUIR, [p, hex()]);
    const soVigente = { code: "23514", msg: /CONCLUIDA só troca a versão vigente/ };
    await recusa(`UPDATE propostas_fechamento SET situacao = 'CANCELADA', cancelado_em = now() WHERE id = $1::uuid`, [p], soVigente, "cancelar concluída");
    await recusa(`UPDATE propostas_fechamento SET nome_referencia = 'Outro nome' WHERE id = $1::uuid`, [p], soVigente, "editar concluída");
    await recusa(`UPDATE propostas_fechamento SET token_hash = $2 WHERE id = $1::uuid`, [p, hex()], soVigente, "trocar o link da concluída");
    await recusa(`UPDATE propostas_fechamento SET situacao = 'EMITIDA' WHERE id = $1::uuid`, [rascunho.p], { code: "23514", constraint: "kidmais151_proposta_situacao_vinculos" }, "emitir sem vigente nem link");
    await a.query(`UPDATE propostas_fechamento SET situacao = 'CANCELADA', cancelado_em = now() WHERE id = $1::uuid`, [rascunho.p]);
    await recusa(`UPDATE propostas_fechamento SET nome_referencia = 'Outro nome' WHERE id = $1::uuid`, [rascunho.p], { code: "23514", msg: /CANCELADA é terminal/ }, "editar cancelada");
  });
});

test("151 filho cuja versão ainda não está visível para a guarda é recusado (duas conexões)", { skip: !opt(), timeout: 120_000 }, async () => {
  const b = await conectarDescartavel({ travar: false });
  try {
    await a.query("BEGIN");
    const f = await empresa("H");
    const p = await id(`INSERT INTO propostas_fechamento (empresa_id, nome_referencia, criado_por) VALUES ($1::uuid, 'Festa da Cris', $2::uuid) RETURNING id`, [f.e, f.usuario]);
    await a.query("COMMIT");
    // A conexão A cria a versão já publicada sem confirmar; a B insere um buffet nela antes do COMMIT de A.
    await a.query("BEGIN");
    const v = await id(`INSERT INTO proposta_fechamento_versoes (empresa_id, proposta_id, numero, preparado_por, pacote_id, tabela_preco_id, preco_pacote_id, valida_ate,
      unidade_definida, publicada, conteudo_hash, publicado_por, publicado_em, chave_publicacao, resumo_entradas)
      VALUES ($1::uuid, $2::uuid, 1, $3::uuid, $4::uuid, $5::uuid, $6::uuid, now() + interval '7 days', true, true, $7, $3::uuid, now(), $8, $9) RETURNING id`,
    [f.e, p, f.usuario, f.pacote, f.tabela, f.preco, hex(), hex(), hex()]);
    await b.query("SET statement_timeout = '10s'");
    const erro = await b.query(INSERIR_BUFFET, [f.e, p, v, "op-1", f.categoria, f.item]).then(() => null, (e: unknown) => e as Erro);
    await a.query("ROLLBACK");
    conferirErro(erro, { code: "23503", msg: /proposta_fechamento_versao_buffet sem versão visível/ }, "buffet de versão invisível");
    await a.query("BEGIN");
    await a.query(`DELETE FROM propostas_fechamento WHERE id = $1::uuid`, [p]);
    await a.query("COMMIT");
  } finally {
    await b.end();
  }
});

test("151 versão vigente: de outra proposta (gatilho e FK composta) e não publicada são recusadas", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const f = await empresa("C");
    const p1 = await proposta(f);
    const p2 = await proposta(f);
    const naoPublicada = await id(INSERIR_VERSAO, [f.e, p1.p, 2, f.usuario, f.pacote, f.tabela, f.preco]);
    const msg = { code: "23514", msg: /versão publicada desta proposta/ };
    await recusa(VIGENTE, [p1.p, p2.v], msg, "vigente de outra proposta");
    await recusa(VIGENTE, [p1.p, naoPublicada], msg, "vigente não publicada");
    // Defesa em profundidade: sem o gatilho, a FK composta (empresa, proposta, versão) ainda recusa a versão de outra proposta.
    await semGatilhos([["propostas_fechamento", "kidmais151_proposta_guarda"]], async () => {
      await recusa(VIGENTE, [p1.p, p2.v], { code: "23503", constraint: "kidmais151_proposta_vigente_fk" }, "FK da vigente");
    });
    // Versão-base também fica na mesma proposta.
    await recusa(`INSERT INTO proposta_fechamento_versoes (empresa_id, proposta_id, numero, preparado_por, versao_base_id) VALUES ($1::uuid, $2::uuid, 3, $3::uuid, $4::uuid)`,
      [f.e, p1.p, f.usuario, p2.v], { code: "23503", constraint: "kidmais151_versao_base_fk" }, "versão-base de outra proposta");
    // Troca válida: nova versão publicada da mesma proposta.
    await a.query(`UPDATE proposta_fechamento_versoes SET versao_base_id = $2::uuid WHERE id = $1::uuid`, [naoPublicada, p1.v]);
    await publicar(naoPublicada);
    await a.query(VIGENTE, [p1.p, naoPublicada]);
  });
});

test("151 catálogo e tabela do adicional: FKs compostas, linhas referenciadas e NaN", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const f = await empresa("D");
    const { p, v } = await proposta(f, false); // mesmo rascunho já prende as linhas
    await recusa(`DELETE FROM precos_pacote WHERE id = $1::uuid`, [f.preco], { code: "23503", constraint: "kidmais151_versao_preco_fk" }, "excluir preço do pacote");
    await recusa(`DELETE FROM precos_adicional WHERE id = $1::uuid`, [f.precoAdicional], { code: "23503", constraint: "kidmais151_adicional_preco_fk" }, "excluir preço do adicional");
    const tabela3 = await id(`INSERT INTO tabelas_preco (codigo, nome, vigencia_inicio, ativa, empresa_id) VALUES ($1, 'Tabela 151 c', '2020-01-01', false, $2::uuid) RETURNING id`, [cod("t151"), f.e]);
    await recusa(`UPDATE precos_adicional SET tabela_preco_id = $2::uuid WHERE id = $1::uuid`, [f.precoAdicional, tabela3], { code: "23503", constraint: "kidmais151_adicional_preco_fk" }, "mudar a tabela da linha de preço");
    // P2-1: o trio do pacote (preço, pacote, tabela) também é relacional: mover a linha de preço para outra tabela (sem faixa
    // conflitante, não publicada) ou para outro pacote da empresa deixa a versão incoerente e a FK do trio recusa.
    await recusa(`UPDATE precos_pacote SET tabela_preco_id = $2::uuid WHERE id = $1::uuid`, [f.preco, tabela3], { code: "23503", constraint: "kidmais151_versao_preco_fk" }, "mudar a tabela da linha de preço do pacote");
    const pacote2 = await id(`INSERT INTO pacotes (empresa_id, codigo, nome, ordem_exibicao, ativo, vigente) VALUES ($1::uuid, $2, 'Festa 151 b', 2, true, true) RETURNING id`, [f.e, cod("P151").toUpperCase()]);
    await recusa(`UPDATE precos_pacote SET pacote_id = $2::uuid WHERE id = $1::uuid`, [f.preco, pacote2], { code: "23503", constraint: "kidmais151_versao_preco_fk" }, "mudar o pacote da linha de preço");
    await recusa(`DELETE FROM buffet_itens WHERE id = $1::uuid`, [f.item], { code: "23503", constraint: "kidmais151_buffet_item_fk" }, "excluir item de buffet");
    await recusa(`UPDATE buffet_itens SET categoria_id = $2::uuid WHERE id = $1::uuid`, [f.item, f.categoria2], { code: "23503", constraint: "kidmais151_buffet_item_fk" }, "recategorizar item");
    // A categoria já era protegida pela RESTRICT do item (021); a FK da versão é a segunda trava. Qual das duas recusa primeiro
    // depende da ordem dos gatilhos de FK, que o PostgreSQL dispara pelo NOME ("RI_ConstraintTrigger_a_<oid>", comparado como
    // texto): com o contador de OIDs do cluster passando de 99999 para 100000, a da 151 vem antes da 021. Vale qualquer uma
    // das duas, cada uma com a própria restrição.
    await a.query("SAVEPOINT prova");
    const erroCategoria = await a.query(`DELETE FROM buffet_categorias WHERE id = $1::uuid`, [f.categoria]).then(() => null, (e: unknown) => e as Erro);
    await a.query("ROLLBACK TO SAVEPOINT prova");
    assert.ok(erroCategoria, "excluir categoria de buffet: passou");
    assert.ok((erroCategoria.code === "23001" && erroCategoria.constraint === "buffet_itens_categoria_id_fkey")
      || (erroCategoria.code === "23503" && erroCategoria.constraint === "kidmais151_buffet_categoria_fk"),
      `excluir categoria de buffet: ${erroCategoria.code} ${erroCategoria.constraint} ${erroCategoria.message}`);
    // Trocar a tabela da versão com adicional gravado: a FK (versao_id, tabela_preco_id) recusa, com ou sem publicar junto.
    const trocar = `UPDATE proposta_fechamento_versoes SET tabela_preco_id = $2::uuid, preco_pacote_id = $3::uuid WHERE id = $1::uuid`;
    await recusa(trocar, [v, f.tabela2, f.preco2], { code: "23503", constraint: "kidmais151_adicional_versao_tabela_fk" }, "trocar a tabela da versão");
    // Adicional com a tabela errada (P3-1): outro adicional, com preço válido só na tabela 2 (linha coerente, sem colidir com a
    // unicidade de (versao_id, adicional_id)): só a FK (versao_id, tabela_preco_id) para a versão recusa.
    await recusa(INSERIR_ADICIONAL.replace("'Adicional 151'", "'Outro'"), [f.e, p, v, f.tabela2, f.adicionalSo2, f.precoAdicionalSo2, "1", "40", "40"],
      { code: "23503", constraint: "kidmais151_adicional_versao_tabela_fk" }, "adicional de outra tabela");
    // NaN em cada valor, separadamente, cai na restrição do próprio campo.
    await a.query(`DELETE FROM proposta_fechamento_versao_adicionais WHERE versao_id = $1::uuid`, [v]);
    for (const [valores, restricao] of [[["NaN", "25", "25"], "kidmais151_adicional_quantidade"], [["1", "NaN", "25"], "kidmais151_adicional_valor_unitario"],
      [["1", "25", "NaN"], "kidmais151_adicional_valor_total"]] as [[string, string, string], string][]) {
      await recusa(INSERIR_ADICIONAL, adicionalDe(f, p, v, valores), { code: "23514", constraint: restricao }, `NaN em ${restricao}`);
    }
    // Sem adicional, a troca de tabela é livre no rascunho; o adicional segue a tabela nova.
    await a.query(trocar, [v, f.tabela2, f.preco2]);
    await a.query(INSERIR_ADICIONAL, adicionalDe(f, p, v, ["1", "30", "30"], f.tabela2, f.precoAdicional2));
    // Desativar e renomear item de buffet continuam livres (valem os nomes publicados).
    await a.query(`UPDATE buffet_itens SET nome = 'Coxinha nova', ativo = false WHERE id = $1::uuid`, [f.item]);
  });
});

test("151 troca de tabela concorrente em REPEATABLE READ não esconde o adicional confirmado por outra conexão", { skip: !opt(), timeout: 120_000 }, async () => {
  const b = await conectarDescartavel({ travar: false });
  let f: Empresa | undefined;
  let rascunho: { p: string; v: string } | undefined;
  try {
    await a.query("BEGIN");
    f = await empresa("R");
    const p = await id(`INSERT INTO propostas_fechamento (empresa_id, nome_referencia, criado_por) VALUES ($1::uuid, 'Festa da Duda', $2::uuid) RETURNING id`, [f.e, f.usuario]);
    const v = await id(INSERIR_VERSAO, [f.e, p, 1, f.usuario, f.pacote, f.tabela, f.preco]);
    rascunho = { p, v };
    await a.query("COMMIT");
    // A: snapshot tirado antes do adicional existir.
    await a.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    assert.equal((await a.query(`SELECT count(*)::int AS n FROM proposta_fechamento_versao_adicionais WHERE versao_id = $1::uuid`, [v])).rows[0].n, 0);
    // B: grava e confirma um adicional da tabela 1.
    await b.query("SET statement_timeout = '10s'");
    await b.query("BEGIN");
    await b.query(INSERIR_ADICIONAL, adicionalDe(f, p, v));
    await b.query("COMMIT");
    // A: troca a tabela e publica no mesmo UPDATE, sem enxergar o adicional: falha por incoerência ou por serialização.
    const erro = await a.query(`UPDATE proposta_fechamento_versoes SET tabela_preco_id = $2::uuid, preco_pacote_id = $3::uuid, publicada = true, conteudo_hash = $4,
      publicado_por = preparado_por, publicado_em = now(), chave_publicacao = $5, resumo_entradas = $6 WHERE id = $1::uuid`, [v, f.tabela2, f.preco2, hex(), hex(), hex()])
      .then(() => null, (e: unknown) => e as Erro);
    await a.query("ROLLBACK");
    conferirErro(erro, { code: ["23503", "40001"] }, "troca concorrente de tabela");
    if (erro?.code === "23503") assert.equal(erro.constraint, "kidmais151_adicional_versao_tabela_fk");
    assert.deepEqual((await a.query(`SELECT publicada, tabela_preco_id FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [v])).rows, [{ publicada: false, tabela_preco_id: f.tabela }]);
  } finally {
    await b.end();
    if (rascunho) {
      await a.query("BEGIN");
      await a.query(`DELETE FROM proposta_fechamento_versao_adicionais WHERE versao_id = $1::uuid`, [rascunho.v]);
      await a.query(`DELETE FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [rascunho.v]);
      await a.query(`DELETE FROM propostas_fechamento WHERE id = $1::uuid`, [rascunho.p]);
      await a.query("COMMIT");
    }
  }
});

test("151 search_path: tabelas temporárias homônimas não substituem as reais nos gatilhos", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const f = await empresa("T");
    const { p, v } = await proposta(f);
    const rascunho = await id(INSERIR_VERSAO, [f.e, p, 2, f.usuario, f.pacote, f.tabela, f.preco]);
    await a.query("SAVEPOINT temporarias");
    // As temporárias dizem o contrário das reais: versão publicada como rascunho, proposta com o rascunho como vigente,
    // categoria de buffet da empresa certa para um id de outra.
    await a.query(`CREATE TEMP TABLE proposta_fechamento_versoes AS SELECT id, empresa_id, proposta_id, false AS publicada FROM public.proposta_fechamento_versoes WHERE id = ANY($1::uuid[])`, [[v, rascunho]]);
    await a.query(`UPDATE pg_temp.proposta_fechamento_versoes SET publicada = true WHERE id = $1::uuid`, [rascunho]);
    await a.query(`CREATE TEMP TABLE propostas_fechamento AS SELECT id, empresa_id, 'EMITIDA'::varchar(20) AS situacao, $2::uuid AS versao_vigente_id FROM public.propostas_fechamento WHERE id = $1::uuid`, [p, rascunho]);
    try {
      await recusa(INSERIR_BUFFET.replace("INSERT INTO proposta_fechamento_versao_buffet", "INSERT INTO public.proposta_fechamento_versao_buffet"), [f.e, p, v, "op-9", f.categoria2, f.item],
        { code: "23514", msg: /de versão publicada é imutável/ }, "filho de versão publicada com temporária dizendo rascunho");
      await recusa(INSERIR_FECHAMENTO.replace("INSERT INTO fechamentos", "INSERT INTO public.fechamentos"), fechamento(f, "NEGOCIADA", p, rascunho), VIGENTE_PUBLICADA,
        "fechamento com temporária dizendo que o rascunho é o vigente");
      await recusa(`UPDATE public.propostas_fechamento SET versao_vigente_id = $2::uuid WHERE id = $1::uuid`, [p, rascunho], { code: "23514", msg: /versão publicada desta proposta/ },
        "vigente não publicada com temporária dizendo publicada");
    } finally {
      await a.query("ROLLBACK TO SAVEPOINT temporarias");
    }
    // Os sete corpos fixam search_path = pg_catalog, pg_temp.
    assert.deepEqual((await a.query(`SELECT DISTINCT array_to_string(proconfig, ';') AS c FROM pg_proc WHERE proname LIKE 'kidmais151\\_%'`)).rows, [{ c: "search_path=pg_catalog, pg_temp" }]);
  });
});

test("151 isolamento: pacote, adicional, buffet, autoria e proposta de outra empresa são recusados", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const f = await empresa("E");
    const g = await empresa("F");
    const { p, v } = await proposta(f, false);
    await recusa(INSERIR_VERSAO, [f.e, p, 2, f.usuario, g.pacote, g.tabela, g.preco], { code: "23514", msg: /outra empresa|empresa/ }, "pacote de outra empresa");
    await recusa(INSERIR_ADICIONAL, [f.e, p, v, f.tabela, g.adicional, g.precoAdicional, "1", "25", "25"], { code: "23514" }, "adicional de outra empresa");
    await recusa(INSERIR_BUFFET, [f.e, p, v, "op-x", g.categoria, g.item], { code: "23514", msg: /categoria de outra empresa/ }, "buffet de outra empresa");
    await recusa(INSERIR_VERSAO, [f.e, p, 3, g.usuario, f.pacote, f.tabela, f.preco], { code: "23503", constraint: "kidmais151_versao_preparado_por_fk" }, "autoria sem vínculo na empresa");
    await recusa(`INSERT INTO propostas_fechamento (empresa_id, nome_referencia, criado_por) VALUES ($1::uuid, 'X', $2::uuid)`, [f.e, g.usuario],
      { code: "23503", constraint: "kidmais151_proposta_criado_por_fk" }, "proposta criada por usuário de outra empresa");
    const pg = await proposta(g); // emitida: o par proposta/versão de B é coerente; só a empresa diverge
    await recusa(INSERIR_VERSAO, [f.e, pg.p, 9, f.usuario, f.pacote, f.tabela, f.preco], { code: "23503", constraint: "kidmais151_versao_proposta_fk" }, "versão da A na proposta da B");
    await recusa(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", pg.p, pg.v), { code: "23503", msg: /proposta do fechamento não encontrada na empresa/ }, "fechamento da A com o par da B (gatilho)");
    await semGatilhos([["fechamentos", "kidmais151_fechamento_vinculo_ins"]], async () => {
      await recusa(INSERIR_FECHAMENTO, fechamento(f, "NEGOCIADA", pg.p, pg.v), { code: "23503", constraint: "kidmais151_fechamento_versao_fk" }, "fechamento da A com o par da B (FK)");
    });
  });
});

test("151 postcheck: FK e CHECK enfraquecidos com o mesmo nome, tipo e estado validado falham", { skip: !opt(), timeout: 120_000 }, async () => {
  await cenario(async () => {
    const deriva = async (alter: string, nome: string) => {
      await a.query("SAVEPOINT deriva");
      try {
        await a.query(alter);
        const r = await a.query(`SELECT contype::text AS t, convalidated AS ok FROM pg_constraint WHERE conname = $1`, [nome]);
        assert.equal(r.rowCount, 1, `${nome}: continua existindo`);
        assert.equal(r.rows[0].ok, true, `${nome}: continua validada`);
        await recusa(POS, [], { code: "P0001", msg: new RegExp(`restrição divergente: ${nome}$`) }, `postcheck com ${nome} enfraquecida`);
      } finally {
        await a.query("ROLLBACK TO SAVEPOINT deriva");
      }
    };
    await deriva(`ALTER TABLE proposta_fechamento_versao_buffet DROP CONSTRAINT kidmais151_buffet_item_fk,
      ADD CONSTRAINT kidmais151_buffet_item_fk FOREIGN KEY (item_id) REFERENCES buffet_itens(id)`, "kidmais151_buffet_item_fk");
    await deriva(`ALTER TABLE fechamentos DROP CONSTRAINT kidmais151_fechamento_base_vinculo,
      ADD CONSTRAINT kidmais151_fechamento_base_vinculo CHECK (base_preco IN ('TABELA', 'NEGOCIADA'))`, "kidmais151_fechamento_base_vinculo");
    await deriva(`ALTER TABLE proposta_fechamento_versoes DROP CONSTRAINT kidmais151_versao_publicacao,
      ADD CONSTRAINT kidmais151_versao_publicacao CHECK (publicada OR NOT publicada)`, "kidmais151_versao_publicacao");
    await deriva(`ALTER TABLE fechamentos DROP CONSTRAINT kidmais151_fechamento_versao_fk,
      ADD CONSTRAINT kidmais151_fechamento_versao_fk FOREIGN KEY (empresa_id, proposta_id, proposta_versao_id) REFERENCES proposta_fechamento_versoes(empresa_id, proposta_id, id) ON DELETE CASCADE`,
    "kidmais151_fechamento_versao_fk");
    // P2-3: gatilho recriado só com WHEN (false): mesmo nome, eventos, nível, função e estado habilitado.
    await a.query("SAVEPOINT deriva");
    try {
      const assinatura = `SELECT tgtype, tgenabled::text AS e, tgfoid::regproc::text AS f FROM pg_trigger WHERE tgname = 'kidmais151_versao_guarda'`;
      const antes = (await a.query(assinatura)).rows;
      await a.query(`DROP TRIGGER kidmais151_versao_guarda ON proposta_fechamento_versoes`);
      await a.query(`CREATE TRIGGER kidmais151_versao_guarda BEFORE INSERT OR UPDATE OR DELETE ON proposta_fechamento_versoes FOR EACH ROW WHEN (false)
        EXECUTE FUNCTION kidmais151_versao_guardar()`);
      assert.deepEqual((await a.query(assinatura)).rows, antes, "nome, eventos, função e estado iguais");
      await recusa(POS, [], { code: "P0001", msg: /gatilho divergente: kidmais151_versao_guarda$/ }, "postcheck com WHEN (false) na guarda da versão");
    } finally {
      await a.query("ROLLBACK TO SAVEPOINT deriva");
    }
    // P2-4: só o DEFAULT de unidade_definida trocado (publicar sem decidir a unidade).
    await a.query("SAVEPOINT deriva");
    try {
      await a.query(`ALTER TABLE proposta_fechamento_versoes ALTER COLUMN unidade_definida SET DEFAULT true`);
      await recusa(POS, [], { code: "P0001", msg: /^151: colunas divergentes: .*unidade_definida:boolean:true:true/ }, "postcheck com DEFAULT true em unidade_definida");
    } finally {
      await a.query("ROLLBACK TO SAVEPOINT deriva");
    }
    // P2-2 da r3: a PK de nome automático (fora do prefixo kidmais151_) removida.
    await a.query("SAVEPOINT deriva");
    try {
      await a.query(`ALTER TABLE propostas_fechamento DROP CONSTRAINT propostas_fechamento_pkey`);
      await recusa(POS, [], { code: "P0001", msg: /^151: chave primária divergente: propostas_fechamento$/ }, "postcheck sem a PK de propostas_fechamento");
    } finally {
      await a.query("ROLLBACK TO SAVEPOINT deriva");
    }
    await a.query(POS); // íntegro de novo
  });
});

async function catalogo() {
  const q = async (sql: string) => (await a.query<{ x: string }>(sql)).rows.map((r) => r.x);
  return {
    colunas: await q(`SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') AS x FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1`),
    constraints: await q(`SELECT conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated AS x FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`),
    indices: await q(`SELECT indexdef AS x FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    gatilhos: await q(`SELECT tgrelid::regclass::text || '.' || tgname || ':' || tgtype || ':' || tgenabled::text || ':' || pg_get_triggerdef(oid) AS x FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`),
    funcoes: await q(`SELECT proname || ':' || md5(prosrc) AS x FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1`),
  };
}
async function recusaScript(sql: string, re: RegExp, rotulo: string) {
  await assert.rejects(a.query(sql), (e) => re.test((e as Error).message), rotulo);
  await a.query("ROLLBACK");
}

test("151 ciclo: repetições recusadas; 061 divergente para antes do DROP; down só vazio e confirmado; reaplicação reproduz o catálogo", { skip: !opt(), timeout: 300_000 }, async () => {
  const antes = await catalogo();
  await recusaScript(PRE, /151 requer a 061/, "precheck depois da 151");
  // O up repetido para no primeiro pré-requisito (a origem já tem PROPOSTA_NEGOCIADA), antes de qualquer DDL.
  await recusaScript(UP, /^151: exige a 061/, "up repetido");
  assert.deepEqual(await catalogo(), antes, "recusas não mudam nada");

  // Sem confirmação o down recusa; com uma proposta (mesmo rascunho) também.
  await a.query("RESET kidmais.rollback_151");
  await recusaScript(DOWN, /confirme com SET kidmais.rollback_151/, "down sem confirmação");
  await a.query("BEGIN");
  const f = await empresa("G");
  const { p, v } = await proposta(f, false);
  await a.query("COMMIT");
  await a.query("SET kidmais.rollback_151 = 'remover-propostas-vazias'");
  try {
    await recusaScript(DOWN, /151 rollback/, "down com proposta");
  } finally {
    await a.query("BEGIN");
    await a.query(`DELETE FROM proposta_fechamento_versao_adicionais WHERE versao_id = $1::uuid`, [v]);
    await a.query(`DELETE FROM proposta_fechamento_versao_buffet WHERE versao_id = $1::uuid`, [v]);
    await a.query(`DELETE FROM proposta_fechamento_versoes WHERE id = $1::uuid`, [v]);
    await a.query(`DELETE FROM propostas_fechamento WHERE id = $1::uuid`, [p]);
    await a.query("COMMIT");
  }
  try {
    await a.query(DOWN);
  } finally {
    await a.query("RESET kidmais.rollback_151");
  }
  const semA151 = await catalogo();
  assert.equal(semA151.colunas.some((c) => c.startsWith("fechamentos.base_preco") || c.startsWith("propostas_fechamento.")), false, "down tirou colunas e tabelas");
  assert.equal(semA151.indices.some((c) => c.includes("kidmais151_")), false, "down tirou os índices, inclusive os de precos_adicional e precos_pacote");
  const origem061 = semA151.constraints.filter((c) => c.startsWith("fechamentos.fechamentos_origem_check:"));
  assert.deepEqual(origem061, ["fechamentos.fechamentos_origem_check:CHECK (((origem_fechamento)::text = ANY ((ARRAY['CLIENTE'::character varying, "
    + "'ATENDIMENTO_KIDMAIS'::character varying, 'IMPORTACAO_HISTORICA'::character varying])::text[]))):true"], "origem volta exatamente à 061");

  // 061 divergente (quarta origem legítima, ainda sem linhas): precheck e up param antes do DROP; nada muda.
  await a.query(`ALTER TABLE fechamentos DROP CONSTRAINT fechamentos_origem_check,
    ADD CONSTRAINT fechamentos_origem_check CHECK (origem_fechamento IN ('CLIENTE', 'ATENDIMENTO_KIDMAIS', 'IMPORTACAO_HISTORICA', 'OUTRA_ORIGEM'))`);
  try {
    const divergente = await catalogo();
    await recusaScript(PRE, /151 requer a 061/, "precheck com 061 divergente");
    await recusaScript(UP, /^151: exige a 061/, "up com 061 divergente");
    assert.deepEqual(await catalogo(), divergente, "a 061 divergente fica como estava");
  } finally {
    await a.query(`ALTER TABLE fechamentos DROP CONSTRAINT fechamentos_origem_check,
      ADD CONSTRAINT fechamentos_origem_check CHECK (origem_fechamento IN ('CLIENTE', 'ATENDIMENTO_KIDMAIS', 'IMPORTACAO_HISTORICA'))`);
  }
  assert.deepEqual(await catalogo(), semA151, "061 restaurada");
  await a.query(PRE);
  await a.query(UP);
  await a.query(POS);
  assert.deepEqual(await catalogo(), antes, "reaplicação reproduz o catálogo");
});
