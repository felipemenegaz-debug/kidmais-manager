import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { DbExecutor } from "../db/contracts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { exportarPacoteCompleto, type Transacao } from "./servico.ts";
import { provarTenantParaExportacao, empresasSuspensasExportaveis } from "./guarda.ts";
import { ENTIDADES, FORA_DO_ESCOPO, SEGREDO } from "./entidades.ts";
import { lerZip } from "./zip.ts";
import type { Client } from "pg";
import { abrir, lido, cod, id, lerCsv, montarEmpresaCom, opt, RETRATO, RETRATO_102, RETRATO_108, RETRATO_109, RETRATO_110, RETRATO_111, RETRATO_143, RETRATO_146, RETRATO_146_RECORTE, RETRATO_151, RETRATO_153, RETRATO_154, RETRATO_155, RETRATO_155_RECORTE, RETRATO_157, RETRATO_162, RETRATO_164, RETRATO_167, RETRATO_168, RETRATO_169, RETRATO_172, RETRATO_176, RETRATO_177, RETRATO_180, RETRATO_175, RETRATO_186, RETRATO_187, RETRATO_188, RETRATO_189, RETRATO_190, SENHA_FALSA, sessaoDe, sha, transacaoAninhada, transacaoDo, type CriarIdentidade } from "./fixture.postgres.test-apoio.ts";

/** Identidade sintética da suíte (senha em formato válido que não autentica). */
const criarIdentidade: CriarIdentidade = (db, email, nome) =>
  id(db, `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, $2, $3, 'ADMINISTRATIVO', true) RETURNING id`, [email, nome, SENHA_FALSA]);
const montarEmpresa = (db: Client, letra: string) => montarEmpresaCom(db, letra, criarIdentidade);

test('PDF em blocos no PostgreSQL: fronteiras, tamanho e fotografia verificáveis', { timeout: 300_000 }, async (t) => {
  if (!opt()) { t.skip('opt-in ausente'); return; }
  const c = await conectarDescartavel();
  try {
    await c.query('BEGIN');
    const f = await montarEmpresa(c, 'Blocos');
    const v = (await c.query('SELECT contrato_versao_id AS id, snapshot_hash AS hash FROM contrato_documentos WHERE id = $1', [f.documento])).rows[0];
    const pdf = Buffer.alloc(2 * 1024 * 1024 + 17);
    for (let i = 0; i < pdf.length; i++) pdf[i] = i % 251;
    const doc = await id(c, `INSERT INTO contrato_documentos
      (contrato_versao_id,categoria,revisao,snapshot_hash,template_codigo,template_versao,pdf_hash,tamanho_bytes,conteudo_pdf,gerado_por_usuario_id)
      VALUES ($1,'CONTRATO',42,$2,'CONTRATO_E1',1,$3,$4,$5,$6) RETURNING id`, [v.id,v.hash,sha(pdf),pdf.length,pdf,f.gestao]);
    const { gerarPacote, BLOCO_PDF_BYTES } = await import('./pacote.ts');
    const tamanhos: number[] = [];
    const tx: DbExecutor = { async query(sql, valores) {
      const r = await c.query(sql, valores ? [...valores] : []);
      if (sql.startsWith('SELECT substring(')) {
        for (const row of r.rows) { tamanhos.push(row.b.length); assert.ok(row.b.length <= BLOCO_PDF_BYTES); }
      }
      return r;
    } };
    const p = await gerarPacote(tx, f.empresa);
    try {
      const arquivo = `arquivos/contratos/${doc}.pdf`;
      assert.deepEqual(lerZip(readFileSync(p.zipCaminho)).get(arquivo), pdf);
      assert.equal(p.manifesto.arquivos.find(a => a.caminho === arquivo)!.sha256, sha(pdf));
      assert.ok(tamanhos.filter(n => n === BLOCO_PDF_BYTES).length >= 2);
      assert.ok(tamanhos.includes(17));
    } finally { await p.limpar(); }
  } finally { await c.query('ROLLBACK'); await encerrarDescartavel(c); }
});


test('PDF em blocos no PostgreSQL: o filtro da empresa vale em cada bloco (id de outra empresa no bloco N recusa)', { timeout: 300_000 }, async (t) => {
  if (!opt()) { t.skip('opt-in ausente'); return; }
  const c = await conectarDescartavel();
  try {
    await c.query('BEGIN');
    const a = await montarEmpresa(c, 'BlocoA');
    const b = await montarEmpresa(c, 'BlocoB');
    const { gerarPacote, BLOCO_PDF_BYTES } = await import('./pacote.ts');
    // Mesmo tamanho nas duas empresas: a troca não muda o tamanho do bloco, só a empresa dona dos bytes.
    const padrao = (n: number, k: number) => { const x = Buffer.alloc(n); for (let i = 0; i < n; i++) x[i] = (i * 7 + 3) % k; return x; };
    const inserir = async (f: typeof a, pdf: Buffer) => {
      const v = (await c.query('SELECT contrato_versao_id AS id, snapshot_hash AS hash FROM contrato_documentos WHERE id = $1', [f.documento])).rows[0];
      return id(c, `INSERT INTO contrato_documentos
        (contrato_versao_id,categoria,revisao,snapshot_hash,template_codigo,template_versao,pdf_hash,tamanho_bytes,conteudo_pdf,gerado_por_usuario_id)
        VALUES ($1,'CONTRATO',43,$2,'CONTRATO_E1',1,$3,$4,$5,$6) RETURNING id`, [v.id, v.hash, sha(pdf), pdf.length, pdf, f.gestao]);
    };
    const docA = await inserir(a, padrao(BLOCO_PDF_BYTES + 99, 241));
    const docB = await inserir(b, padrao(BLOCO_PDF_BYTES + 99, 239));
    const ehBloco = (sql: string) => sql.startsWith('SELECT substring(');
    // Controle positivo: a mesma consulta de bloco SEM o filtro da empresa (o $1 só para manter os parâmetros).
    const semFiltro = (sql: string) => sql.replace(/ WHERE \(.*\) AND t\.id = \$2::uuid$/s, ' WHERE $1::uuid IS NOT NULL AND t.id = $2::uuid');
    for (const [bloco, filtro, esperado] of [
      [1, true, /bloco de PDF ausente/], [2, true, /bloco de PDF ausente/],
      [1, false, /hash divergente/], [2, false, /hash divergente/],
    ] as const) {
      let trocou = 0;
      let bytesDeB = 0;
      const tx: DbExecutor = { async query(sql, valores) {
        let v = valores ? [...valores] : [];
        let consulta = sql;
        if (ehBloco(sql)) {
          if (!filtro) { consulta = semFiltro(sql); assert.notEqual(consulta, sql, 'mutação do filtro aplicada'); }
          if (v[1] === docA && Number(v[2]) === 1 + (bloco - 1) * BLOCO_PDF_BYTES) { v = [v[0], docB, v[2], v[3]]; trocou++; }
        }
        const r = await c.query(consulta, v);
        if (ehBloco(sql) && v[1] === docB && r.rows[0]?.b) bytesDeB += r.rows[0].b.length;
        return r;
      } };
      await c.query('SAVEPOINT bloco_outra_empresa');
      await assert.rejects(gerarPacote(tx, a.empresa), esperado, `bloco ${bloco}, filtro ${filtro}`);
      await c.query('ROLLBACK TO SAVEPOINT bloco_outra_empresa');
      assert.equal(trocou, 1, `troca aplicada no bloco ${bloco}`);
      // Com o filtro, nenhum byte da empresa B atravessa; sem ele, o bloco inteiro de B chega e só o hash o barra.
      assert.equal(bytesDeB, filtro ? 0 : (bloco === 1 ? BLOCO_PDF_BYTES : 99));
    }
    // Sem troca, o mesmo arranjo exporta o PDF da A normalmente (a recusa vem da troca, não do arranjo).
    const p = await gerarPacote(c as unknown as DbExecutor, a.empresa);
    try { assert.ok(p.manifesto.arquivos.some(x => x.caminho === `arquivos/contratos/${docA}.pdf`)); assert.ok(!p.manifesto.arquivos.some(x => x.caminho.includes(docB))); }
    finally { await p.limpar(); }
  } finally { await c.query('ROLLBACK'); await encerrarDescartavel(c); }
});

/**
 * Exportação verificável no PostgreSQL descartável, modelo 095 (inventário inteiro até a 095 dos créditos de IA; inclui 092–094 da agenda/preços e a 089 da devolução). Só pelo
 * check:v1:postgres com KIDMAIS_POSTGRES_DESCARTAVEL; dados sintéticos de DUAS empresas. Prova:
 *   1. completude: toda tabela do schema está no inventário ou em FORA_DO_ESCOPO; colunas exportadas = retrato;
 *   2. pacote: ZIP legível, SHA-256 de cada arquivo = manifesto = SHA256SUMS, linhas do CSV = manifesto = contagem
 *      independente (JOINs escritos à parte), PDFs idênticos aos do banco, pasta temporária apagada por limpar();
 *   3. isolamento: nenhuma marca, id ou segredo da empresa B no pacote da A (e vice-versa);
 *   4. guarda: Equipe, outra empresa, desativada, vínculo suspenso e sessão em outra empresa recusados; suspensa
 *      exportável só pela Gestão; troca de vínculo ou de situação no meio = nada entregue, nada auditado;
 *   5. auditoria só com contagens e hashes; limites recusam o pacote inteiro.
 * Os cenários adversariais da revisão independente estão em exportacao-adversarial.postgres.test.ts.
 */
test("exportação: completude do inventário e retrato das colunas no schema 095", { timeout: 120_000 }, async (t) => {
  if (!opt()) { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  try {
    const tabelas = (await c.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).rows.map((r) => r.t);
    const noInventario = new Set(ENTIDADES.map((e) => e.tabela));
    const semDecisao = tabelas.filter((t) => !noInventario.has(t) && !Object.hasOwn(FORA_DO_ESCOPO, t));
    assert.deepEqual(semDecisao, [], "tabela nova precisa entrar no inventário ou em FORA_DO_ESCOPO com motivo");
    // Entidades de migrations posteriores ao schema do inventário (campo `migracao`) podem faltar aqui; todas as outras existem.
    for (const e of ENTIDADES) if (!e.migracao) assert.ok(tabelas.includes(e.tabela), `${e.tabela} existe no schema 095`);
    const posteriores = ENTIDADES.filter((e) => e.migracao && !tabelas.includes(e.tabela));

    // Pacote de uma empresa vazia: o manifesto traz as colunas efetivamente exportadas de cada tabela.
    await c.query("BEGIN");
    const vazia = await id(c, `INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Vazia', 'PROVISIONAMENTO') RETURNING id`, [cod()]);
    await c.query("COMMIT");
    const { gerarPacote } = await import("./pacote.ts");
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const p = await gerarPacote(c as unknown as DbExecutor, vazia);
    const pZip = readFileSync(p.zipCaminho);
    await p.limpar();
    assert.equal(lerZip(pZip).has("MANIFESTO.json"), true);
    await c.query("COMMIT");
    const colunas = Object.fromEntries(p.manifesto.arquivos.filter((a) => a.tipo === "csv").map((a) => [a.tabela as string, a.colunas as string[]]));
    for (const lista of Object.values(colunas)) for (const col of lista) assert.doesNotMatch(col.replace(/__(bytes|sha256|arquivo)$/, ""), SEGREDO, `coluna de segredo exportada: ${col}`);
    // Um retrato por schema: o do inventário (modelo 098), o com a 102/103 sem a 098 (modelo 103) e o da cadeia nova até
    // a 108 (modelo 108: 104–108 sem a 098 histórica). Nenhuma diferença é apagada para o modelo antigo passar; cada
    // estado é comparado inteiro. A escolha vem de tabelas do schema, nunca das colunas exportadas (a 107 é pré-requisito
    // da 108; um banco com a 107 e sem a 108 não é modelo registrado e falha contra o retrato 108, como deve).
    // A 109 não cria tabela: é reconhecida pela coluna substitui_id (modelo 109 = cadeia da 108 + 109).
    const tem109 = (await c.query("SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.assinatura_renovacoes') AND attname = 'substitui_id' AND NOT attisdropped")).rowCount === 1;
    // A 110 cria satisfacao_envios (modelo 110 = cadeia da 109 + 110); a 111 (PS-3) cria satisfacao_links_avaliacao e é
    // detectada ANTES da 110 (o schema 111 também tem satisfacao_envios).
    // A 143 (H-2) não cria tabela: é reconhecida pela coluna configuracao_agenda.tolerancia_inicio_depois_minutos e
    // detectada antes de todas (modelo 143 = cadeia até a 136 + 143; é o primeiro retrato com as tabelas da 112 à 136, que
    // já eram exportadas e não tinham modelo nesta suíte); sem ela, a escolha anterior fica idêntica.
    const tem143 = (await c.query("SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.configuracao_agenda') AND attname = 'tolerancia_inicio_depois_minutos' AND NOT attisdropped")).rowCount === 1;
    // A 151 cria propostas_fechamento e é detectada antes da 143 (o modelo 151 também tem a coluna da 143).
    // A 146 (F4a) cria contrato_reservas_horario e é detectada antes da 153 e da 151 (o modelo 146 vem depois da 153); sem
    // propostas_fechamento é o recorte de production (150 + 146 sem 147/148/151/152/153), com retrato próprio (f4a-r1 P2-14).
    // A 153 cria empresa_promocoes_pagamento e é detectada antes da 151 (o modelo 153 também tem as tabelas da 151).
    // A 154 não cria tabela: é reconhecida pela coluna empresa_promocoes_pagamento.pacote_percentual e detectada antes da 146 e da 153 (o modelo 154 traz a 146).
    const tem154 = (await c.query("SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.empresa_promocoes_pagamento') AND attname = 'pacote_percentual' AND NOT attisdropped")).rowCount === 1;
    // A 155 cria tabela (pagina_embutida_origens) e é detectada antes de tudo: o modelo 155 traz a 154; o recorte da 155 não.
    // A 157 cria ia_eliminacoes e as marcas de eliminação nas tabelas da importação: detectada antes da 155. Vale também nos
    // modelos 160 e 161, que não mudam coluna exportada (as tabelas delas ficam em FORA_DO_ESCOPO).
    // A 162 cria whatsapp_atendimento_origens e é detectada antes da 157 (o modelo 162 traz a 157, a 160 e a 161).
    // A 164 não cria tabela: é reconhecida pela coluna contrato_documentos.documento_origem_id e detectada antes da 162.
    const tem164 = (await c.query("SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.contrato_documentos') AND attname = 'documento_origem_id' AND NOT attisdropped")).rowCount === 1;
    // A 177 não cria tabela: é reconhecida pela coluna empresa_regras_pagamento.pix_avista_soma_dia e detectada antes das demais, menos a 176, que vem depois dela e tem tabela própria.
    const tem177 = (await c.query("SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.empresa_regras_pagamento') AND attname = 'pix_avista_soma_dia' AND NOT attisdropped")).rowCount === 1;
    // A 175 não cria tabela: é reconhecida pela coluna festa_vaga_ofertas.chamada_id e detectada antes de todas (o modelo 175 traz a 180).
    const tem175 = (await c.query("SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.festa_vaga_ofertas') AND attname = 'chamada_id' AND NOT attisdropped")).rowCount === 1;
    const retrato = tabelas.includes("lembrete_pausas") ? RETRATO_188 : tabelas.includes("festa_chegadas") ? RETRATO_187 : tem175 ? RETRATO_175 : tabelas.includes("equipe_escala_fatos") ? RETRATO_180 : tabelas.includes("empresa_pix_prazo_quitacao") ? RETRATO_176 : tem177 ? RETRATO_177 : tabelas.includes("fornecedores") ? RETRATO_172 : tabelas.includes("equipe_regras") ? RETRATO_169 : tabelas.includes("festa_vaga_ofertas") ? RETRATO_168 : tabelas.includes("prestadores") ? RETRATO_167 : tem164 ? RETRATO_164 : tabelas.includes("whatsapp_atendimento_origens") ? RETRATO_162 : tabelas.includes("ia_eliminacoes") ? RETRATO_157 : tabelas.includes("pagina_embutida_origens") ? (tabelas.includes("propostas_fechamento") ? RETRATO_155 : RETRATO_155_RECORTE) : tem154 ? RETRATO_154 : tabelas.includes("contrato_reservas_horario") ? (tabelas.includes("propostas_fechamento") ? RETRATO_146 : RETRATO_146_RECORTE) : tabelas.includes("empresa_promocoes_pagamento") ? RETRATO_153 : tabelas.includes("propostas_fechamento") ? RETRATO_151 : tem143 ? RETRATO_143 : tabelas.includes("satisfacao_links_avaliacao") ? RETRATO_111 : tabelas.includes("satisfacao_envios") ? RETRATO_110 : tem109 ? RETRATO_109 : tabelas.includes("kidmais107_reparos") ? RETRATO_108 : tabelas.includes("agenda_salao_fotos") ? RETRATO_102 : RETRATO;
    // A 186 exige só a 151 e acrescenta uma tabela: o retrato dela tem só essa tabela e soma ao das outras migrations presentes.
    const { proposta_fechamento_opcoes: opcoes186, festa_conferencias: conferencias190, ...sem186 } = colunas;
    // A 189 (visitas) também só acrescenta tabelas: retrato próprio, somado do mesmo jeito.
    const doRetrato189 = (tabela: string) => /^visitas$|^visita_/.test(tabela), tem189 = tabelas.includes("visitas");
    const base = Object.fromEntries(Object.entries(sem186).filter(([k]) => !doRetrato189(k))), da189 = Object.fromEntries(Object.entries(sem186).filter(([k]) => doRetrato189(k)));
    const da186 = opcoes186 ? { proposta_fechamento_opcoes: opcoes186 } : {};
    if (process.env.KIDMAIS_EXPORTACAO_ATUALIZAR_RETRATO === "1") {
      writeFileSync(retrato, `${JSON.stringify(base, null, 2)}\n`);
      if (tem189) writeFileSync(RETRATO_189, `${JSON.stringify(da189, null, 2)}\n`);
      if (conferencias190) writeFileSync(RETRATO_190, `${JSON.stringify({ festa_conferencias: conferencias190 }, null, 2)}\n`);
      if (opcoes186) writeFileSync(RETRATO_186, `${JSON.stringify(da186, null, 2)}\n`);
    }
    assert.equal(Boolean(opcoes186), tabelas.includes("proposta_fechamento_opcoes"), "a tabela da 186 sai na exportação quando existe");
    assert.deepEqual(colunas, { ...JSON.parse(readFileSync(retrato, "utf8")), ...(opcoes186 ? JSON.parse(readFileSync(RETRATO_186, "utf8")) : {}), ...(tem189 ? JSON.parse(readFileSync(RETRATO_189, "utf8")) : {}), ...(conferencias190 ? JSON.parse(readFileSync(RETRATO_190, "utf8")) : {}) }, "colunas exportadas mudaram: revise segredos e atualize o retrato");
    // Só as entidades de migrations posteriores à 089 ficam ausentes, com o motivo no manifesto.
    assert.deepEqual(p.manifesto.entidadesAusentes.map((a) => a.tabela), posteriores.map((e) => e.tabela));
    assert.ok(p.manifesto.entidadesAusentes.every((a) => /migration não aplicada/.test(a.motivo)));

    // Fluxo real das três fases com transações de verdade (SET TRANSACTION como primeiro comando da leitura): uma
    // empresa só com a Gestão. A fase de leitura é READ ONLY: qualquer escrita nela falharia.
    const transacao = transacaoDo(c);
    const gestao = await transacao(async () => {
      await c.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [vazia]);
      const u = await id(c, `INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Gestão Vazia', $2, 'ADMINISTRATIVO', true) RETURNING id`, [`${cod()}@example.test`, SENHA_FALSA]);
      const m = await id(c, `INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', now(), 'REPRESENTANTE_AUTORIZADO') RETURNING id`, [vazia, u]);
      await c.query(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [m]);
      return u;
    });
    const real = await lido(exportarPacoteCompleto(sessaoDe(gestao), vazia, { requestId: randomUUID() }, { transacao }));
    const { manifesto } = abrir(real);
    assert.equal(manifesto.empresa.id, vazia);
    assert.equal(manifesto.totais.linhas, 3, "empresa, usuário e vínculo");
    assert.equal(Number((await c.query(`SELECT count(*) AS n FROM auditoria WHERE acao = 'EXPORTACAO_DADOS' AND entidade_id = $1::uuid`, [vazia])).rows[0].n), 1);
    // Escrita na fase de leitura é recusada pelo próprio PostgreSQL.
    await c.query("BEGIN");
    await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    await assert.rejects(c.query(`UPDATE empresas SET nome = nome WHERE id = $1::uuid`, [vazia]), /read-only/);
    await c.query("ROLLBACK");
  } finally {
    await encerrarDescartavel(c);
  }
});

/**
 * Salões combinados no pacote (modelos 098 e 108; sem as colunas, a suíte pula): `combinado` sai como booleano do banco
 * e `membros` (uuid[]) como array JSON (to_json), lido de volta sem perda; os membros apontam para linhas do próprio CSV
 * (a composição se reconstrói só com o pacote); linhas = contagem independente; nada do combinado da outra empresa.
 */
test("exportação: salões combinados (combinado e membros uuid[]) verificáveis e isolados", { timeout: 300_000 }, async (t) => {
  if (!opt()) { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  try {
    const colunasSalao = (await c.query<{ n: string }>(`SELECT column_name AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'agenda_saloes'`)).rows.map((r) => r.n);
    if (!colunasSalao.includes("membros")) { t.skip("schema sem salões combinados (098/108 ausentes)"); return; }
    await c.query("BEGIN");
    const A = await montarEmpresa(c, "CombA"), B = await montarEmpresa(c, "CombB");
    const simples = (f: typeof A, nome: string, ativo = true) =>
      id(c, `INSERT INTO agenda_saloes (empresa_id, nome, ativo) VALUES ($1::uuid, $2, $3) RETURNING id`, [f.empresa, `${nome} ${f.marca}`, ativo]);
    const combinado = (f: typeof A, nome: string, membros: string[]) =>
      id(c, `INSERT INTO agenda_saloes (empresa_id, nome, combinado, membros) VALUES ($1::uuid, $2, true, $3::uuid[]) RETURNING id`, [f.empresa, `${nome} ${f.marca}`, [...membros].sort()]);
    const a1 = await simples(A, "Salão 1"), a2 = await simples(A, "Salão 2"), a3 = await simples(A, "Salão 3");
    const aInativo = await simples(A, "Antigo", false);
    const ab = await combinado(A, "Salões 1 e 2", [a2, a1]);
    const abc = await combinado(A, "Os três", [a3, a1, a2]);
    const b1 = await simples(B, "Salão 1"), b2 = await simples(B, "Salão 2");
    const bb = await combinado(B, "Salões juntos", [b1, b2]);

    const { gerarPacote } = await import("./pacote.ts");
    const p = await gerarPacote(c as unknown as DbExecutor, A.empresa);
    let zip: Map<string, Buffer>;
    try { zip = lerZip(readFileSync(p.zipCaminho)); } finally { await p.limpar(); }
    const caminho = "dados/agenda/agenda_saloes.csv";
    const bruto = zip.get(caminho)!;
    const entrada = p.manifesto.arquivos.find((a) => a.caminho === caminho)!;
    assert.equal(sha(bruto), entrada.sha256, "SHA-256 do CSV = manifesto");
    const csv = lerCsv(bruto.toString("utf8"));
    const [cab, ...linhas] = csv;
    assert.deepEqual(cab, entrada.colunas);
    assert.ok(cab.includes("combinado") && cab.includes("membros"), "colunas do combinado exportadas");
    const independente = Number((await c.query(`SELECT count(*) AS n FROM agenda_saloes WHERE empresa_id = $1`, [A.empresa])).rows[0].n);
    assert.equal(linhas.length, independente, "linhas × contagem independente");
    assert.equal(entrada.linhas, 6, "4 simples (1 inativo) e 2 combinados");
    const porId = new Map(linhas.map((l) => [l[cab.indexOf("id")], l]));
    const val = (sid: string, col: string) => porId.get(sid)![cab.indexOf(col)];
    // Simples: combinado false e membros NULL (célula vazia), inclusive o inativo.
    for (const s of [a1, a2, a3, aInativo]) { assert.equal(val(s, "combinado"), "false", s); assert.equal(val(s, "membros"), "", s); }
    // Combinado: membros em array JSON, na forma canônica do banco (ordem crescente), idêntica à leitura direta.
    for (const [s, esperados] of [[ab, [a1, a2]], [abc, [a1, a2, a3]]] as const) {
      assert.equal(val(s, "combinado"), "true", s);
      const lido = JSON.parse(val(s, "membros")) as string[];
      assert.deepEqual(lido, [...esperados].sort(), "membros em ordem canônica");
      const banco = (await c.query<{ m: string }>(`SELECT to_json(membros)::text AS m FROM agenda_saloes WHERE id = $1::uuid`, [s])).rows[0].m;
      assert.equal(val(s, "membros"), banco, "texto do CSV = to_json do banco");
      // A composição se reconstrói só com o pacote: cada membro é um salão simples exportado na mesma empresa.
      for (const m of lido) { assert.ok(porId.has(m), `membro ${m} no CSV`); assert.equal(val(m, "combinado"), "false"); }
      // Restauração do tipo: o texto exportado volta a uuid[] igual ao do banco (cast do array JSON).
      const volta = (await c.query<{ igual: boolean }>(`SELECT ARRAY(SELECT json_array_elements_text($1::json)::uuid) = membros AS igual FROM agenda_saloes WHERE id = $2::uuid`,
        [val(s, "membros"), s])).rows[0].igual;
      assert.equal(volta, true, "uuid[] restaurado sem perda");
    }
    // Isolamento: nem o combinado da B nem os membros dele aparecem em arquivo algum do pacote da A.
    const tudo = [...zip.values()].map((b) => b.toString("utf8")).join("\n");
    for (const x of [bb, b1, b2, B.empresa, B.marca]) assert.ok(!tudo.includes(x), `vazou da outra empresa: ${x}`);
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(c);
  }
});

/**
 * Proposta negociada (modelo 151; sem a tabela, a suíte pula): cada empresa tem proposta, versão, adicional e buffet. Nos
 * quatro CSVs do pacote de cada empresa estão os ids dela e nenhum id da outra (o filtro EMP de cada entidade).
 */
test("exportação: propostas negociadas (151) nos quatro CSVs, isoladas entre A e B", { timeout: 300_000 }, async (t) => {
  if (!opt()) { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  try {
    if ((await c.query(`SELECT to_regclass('public.propostas_fechamento') AS t`)).rows[0].t === null) { t.skip("schema sem a 151"); return; }
    await c.query("BEGIN");
    const A = await montarEmpresa(c, "PropA"), B = await montarEmpresa(c, "PropB");
    const propostaDe = async (f: typeof A) => {
      const um = async (sql: string) => (await c.query<{ id: string }>(sql, [f.empresa])).rows[0].id;
      const pacote = await um(`SELECT id FROM pacotes WHERE empresa_id = $1::uuid LIMIT 1`);
      const tabela = await um(`SELECT id FROM tabelas_preco WHERE empresa_id = $1::uuid LIMIT 1`);
      const preco = (await c.query<{ id: string }>(`SELECT id FROM precos_pacote WHERE tabela_preco_id = $1::uuid AND pacote_id = $2::uuid`, [tabela, pacote])).rows[0].id;
      const catCodigo = `ac${cod()}`;
      const catAdicional = await id(c, `INSERT INTO adicional_categorias (codigo, nome) VALUES ($1, 'Categoria') RETURNING id`, [catCodigo]);
      const adicional = await id(c, `INSERT INTO adicionais (empresa_id, codigo, nome, categoria, categoria_id, unidade_cobranca, ordem_exibicao) VALUES ($1::uuid, $2, $3, $4, $5::uuid, 'PACOTE', 1) RETURNING id`,
        [f.empresa, cod().toUpperCase(), `Adicional ${f.marca}`, catCodigo, catAdicional]);
      const precoAdicional = await id(c, `INSERT INTO precos_adicional (tabela_preco_id, adicional_id, convidados_min, convidados_max, valor) VALUES ($1::uuid, $2::uuid, 1, NULL, 25) RETURNING id`, [tabela, adicional]);
      const categoria = await id(c, `INSERT INTO buffet_categorias (empresa_id, codigo, nome) VALUES ($1::uuid, $2, 'Salgados') RETURNING id`, [f.empresa, `bc${cod()}`]);
      const item = await id(c, `INSERT INTO buffet_itens (empresa_id, categoria_id, codigo, nome) VALUES ($1::uuid, $2::uuid, $3, 'Coxinha') RETURNING id`, [f.empresa, categoria, `bi${cod()}`]);
      const p = await id(c, `INSERT INTO propostas_fechamento (empresa_id, nome_referencia, criado_por) VALUES ($1::uuid, $2, $3::uuid) RETURNING id`, [f.empresa, `Festa ${f.marca}`, f.gestao]);
      const v = await id(c, `INSERT INTO proposta_fechamento_versoes (empresa_id, proposta_id, numero, preparado_por, pacote_id, tabela_preco_id, preco_pacote_id, valida_ate, unidade_definida)
        VALUES ($1::uuid, $2::uuid, 1, $3::uuid, $4::uuid, $5::uuid, $6::uuid, now() + interval '7 days', true) RETURNING id`, [f.empresa, p, f.gestao, pacote, tabela, preco]);
      const ad = await id(c, `INSERT INTO proposta_fechamento_versao_adicionais (empresa_id, proposta_id, versao_id, tabela_preco_id, adicional_id, preco_adicional_id, nome_aplicado,
        unidade_cobranca_aplicada, quantidade, valor_unitario_aplicado, valor_total) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, 'Adicional', 'PACOTE', 1, 25, 25) RETURNING id`,
      [f.empresa, p, v, tabela, adicional, precoAdicional]);
      const bf = await id(c, `INSERT INTO proposta_fechamento_versao_buffet (empresa_id, proposta_id, versao_id, chave, categoria_id, item_id, categoria_nome_publicado, item_nome_publicado, ordem)
        VALUES ($1::uuid, $2::uuid, $3::uuid, 'op-1', $4::uuid, $5::uuid, 'Salgados', 'Coxinha', 1) RETURNING id`, [f.empresa, p, v, categoria, item]);
      return { "contratos/propostas_fechamento": p, "contratos/proposta_fechamento_versoes": v, "contratos/proposta_fechamento_versao_adicionais": ad, "contratos/proposta_fechamento_versao_buffet": bf };
    };
    const idsA = await propostaDe(A), idsB = await propostaDe(B);
    const { gerarPacote } = await import("./pacote.ts");
    for (const [eu, meus, outros] of [[A, idsA, idsB], [B, idsB, idsA]] as const) {
      const p = await gerarPacote(c as unknown as DbExecutor, eu.empresa);
      let zip: Map<string, Buffer>;
      try { zip = lerZip(readFileSync(p.zipCaminho)); } finally { await p.limpar(); }
      for (const arquivo of Object.keys(meus) as (keyof typeof meus)[]) {
        const bruto = zip.get(`dados/${arquivo}.csv`);
        assert.ok(bruto, `${arquivo}.csv no pacote de ${eu.marca}`);
        const [cab, ...linhas] = lerCsv(bruto.toString("utf8"));
        const ids = linhas.map((l) => l[cab.indexOf("id")]);
        assert.deepEqual(ids, [meus[arquivo]], `${arquivo}: só o id de ${eu.marca}`);
        assert.ok(!bruto.toString("utf8").includes(outros[arquivo]), `${arquivo}: id da outra empresa ausente`);
        assert.ok(linhas.every((l) => l[cab.indexOf("empresa_id")] === eu.empresa), `${arquivo}: empresa_id`);
        assert.ok(!cab.includes("token_hash") && !cab.includes("chave_conclusao"), `${arquivo}: sem segredo`);
      }
    }
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(c);
  }
});

/**
 * Reserva do horário (146, F4a; sem a tabela, a suíte pula) — plano 21.14.1:
 *   - empresa sem reserva: o CSV das reservas existe com 0 linhas e a tabela de controle nunca entra no pacote;
 *   - depois de reservas criadas e encerradas como na volta do web (SOLTA_DESLIGAMENTO): as linhas saem no pacote da
 *     empresa dona, com o encerramento, e nenhuma linha da outra empresa;
 *   - o inventário anterior à F4a (sem as duas linhas) deixaria as duas tabelas sem classificação, e uma tabela pública
 *     sem classificação recusa o pacote inteiro com 503: por isso a volta do web mira a F4a ou posterior.
 */
test("exportação: reservas do horário (146) no pacote da empresa dona, controle fora e inventário anterior recusado", { timeout: 300_000 }, async (t) => {
  if (!opt()) { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  try {
    if ((await c.query(`SELECT to_regclass('public.contrato_reservas_horario') AS t`)).rows[0].t === null) { t.skip("schema sem a 146"); return; }
    assert.equal(Number((await c.query(`SELECT count(*) AS n FROM contrato_reservas_controle WHERE id`)).rows[0].n), 1, "linha de controle da 146");
    await c.query("BEGIN");
    const A = await montarEmpresa(c, "ResA"), B = await montarEmpresa(c, "ResB"), V = await montarEmpresa(c, "ResVazia");
    const { gerarPacote } = await import("./pacote.ts");
    const pacoteDe = async (empresa: string) => {
      const p = await gerarPacote(c as unknown as DbExecutor, empresa);
      try { return { zip: lerZip(readFileSync(p.zipCaminho)), manifesto: p.manifesto }; } finally { await p.limpar(); }
    };
    const CSV = "dados/contratos/contrato_reservas_horario.csv";
    // Sem reserva: arquivo presente com 0 linhas; controle fora do pacote e fora das ausentes.
    const vazio = await pacoteDe(V.empresa);
    assert.ok(vazio.zip.has(CSV), "CSV das reservas no pacote mesmo vazio");
    assert.equal(lerCsv(vazio.zip.get(CSV)!.toString("utf8")).length, 1, "só o cabeçalho");
    assert.ok(!vazio.manifesto.arquivos.some((a) => a.tabela === "contrato_reservas_controle"), "controle fora do pacote");
    assert.ok(!vazio.manifesto.entidadesAusentes.some((a) => a.tabela === "contrato_reservas_horario"), "146 aplicada: não é ausente");

    // Reserva aberta e depois encerrada como o script de volta encerra (SOLTA_DESLIGAMENTO), em A e em B.
    const reservar = async (f: typeof A) => {
      const r = (await c.query<{ fechamento: string; cliente: string; contrato: string; versao: string; config: string }>(
        `SELECT f.id AS fechamento, f.cliente_id AS cliente, ct.id AS contrato, cv.id AS versao, f.configuracao_agenda_id AS config
           FROM fechamentos f JOIN contratos ct ON ct.fechamento_id = f.id JOIN contrato_versoes cv ON cv.contrato_id = ct.id
          WHERE f.empresa_id = $1::uuid ORDER BY cv.numero_versao LIMIT 1`, [f.empresa])).rows[0];
      const reserva = await id(c, `INSERT INTO contrato_reservas_horario (empresa_id, fechamento_id, cliente_id, contrato_id, contrato_versao_id, data_evento,
          horario_inicio, horario_fim, configuracao_agenda_id, reservada_em, valida_ate, autor_id)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, '2026-09-01', '14:00', '18:00', $6::uuid, clock_timestamp(), clock_timestamp() + interval '3 days', $7::uuid) RETURNING id`,
        [f.empresa, r.fechamento, r.cliente, r.contrato, r.versao, r.config, f.gestao]);
      const solta = await c.query(`UPDATE contrato_reservas_horario SET encerramento = 'SOLTA_DESLIGAMENTO', encerrada_em = clock_timestamp()
         WHERE id = $1::uuid AND encerramento IS NULL RETURNING id`, [reserva]);
      assert.equal(solta.rowCount, 1);
      return reserva;
    };
    const rA = await reservar(A), rB = await reservar(B);
    for (const [eu, minha, outra] of [[A, rA, rB], [B, rB, rA]] as const) {
      const { zip, manifesto } = await pacoteDe(eu.empresa);
      const bruto = zip.get(CSV);
      assert.ok(bruto, `CSV das reservas no pacote de ${eu.marca}`);
      const [cab, ...linhas] = lerCsv(bruto.toString("utf8"));
      assert.deepEqual(linhas.map((l) => l[cab.indexOf("id")]), [minha], `só a reserva de ${eu.marca}`);
      assert.equal(linhas[0][cab.indexOf("encerramento")], "SOLTA_DESLIGAMENTO");
      assert.equal(linhas[0][cab.indexOf("empresa_id")], eu.empresa);
      assert.ok(!bruto.toString("utf8").includes(outra), "reserva da outra empresa ausente");
      assert.ok(!manifesto.arquivos.some((a) => a.tabela === "contrato_reservas_controle"), "controle fora do pacote");
    }

    // Inventário anterior à F4a: sem as duas linhas, as duas tabelas ficariam sem classificação…
    const antigas = new Set([...ENTIDADES.map((e) => e.tabela), ...Object.keys(FORA_DO_ESCOPO)]);
    antigas.delete("contrato_reservas_horario");
    antigas.delete("contrato_reservas_controle");
    const tabelas = (await c.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows.map((r) => r.t);
    assert.deepEqual(tabelas.filter((x) => !antigas.has(x)).sort(), ["contrato_reservas_controle", "contrato_reservas_horario"]);
    // …e tabela pública sem classificação recusa o pacote inteiro com 503 (o mesmo efeito, provado com uma tabela de teste).
    await c.query("SAVEPOINT sem_classificacao");
    await c.query("CREATE TABLE public.kidmais_teste_sem_classificacao (id int)");
    await assert.rejects(gerarPacote(c as unknown as DbExecutor, A.empresa), (e: unknown) =>
      (e as { code?: string }).code === "EXPORTACAO_INVENTARIO_DESATUALIZADO" && (e as { httpStatus?: number }).httpStatus === 503);
    await c.query("ROLLBACK TO SAVEPOINT sem_classificacao");
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(c);
  }
});

/**
 * Origem da chegada no WhatsApp (modelo 162; sem a tabela, a suíte pula): cada empresa tem uma mensagem vinda de anúncio
 * da Meta e uma do site. O CSV de cada empresa traz só as duas dela, com o que o dono entende (tipo, anúncio, campanha),
 * e nenhum arquivo do pacote traz os identificadores de clique nem o protocolo temporário.
 */
test("exportação: origens de anúncio e site (162) isoladas entre A e B, sem identificadores de clique", { timeout: 300_000 }, async (t) => {
  if (!opt()) { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  try {
    if (!(await c.query(`SELECT to_regclass('public.whatsapp_atendimento_origens') IS NOT NULL AS ok`)).rows[0].ok) { t.skip("schema sem as origens (162 ausente)"); return; }
    await c.query("BEGIN");
    const cenario = async (letra: string) => {
      const f = await montarEmpresa(c, letra);
      const segredo = { ctwa: `ctwa_${randomUUID()}`, gclid: `gclid_${randomUUID()}`, protocolo: `gbraid_${randomUUID()}`, hash: sha(randomUUID()) };
      const conversa = (await c.query<{ id: string }>(`SELECT id FROM whatsapp_atendimento_conversas WHERE empresa_id = $1::uuid`, [f.empresa])).rows[0].id;
      const mensagem = (versao: number) => id(c, `INSERT INTO whatsapp_atendimento_mensagens (conversa_id, empresa_id, ambiente, direcao, estado, versao_conversa, externa_id, texto)
        VALUES ($1::uuid, $2::uuid, 'staging', 'ENTRADA', 'PROCESSADA', $3, $4, 'Oi') RETURNING id`, [conversa, f.empresa, versao, `wamid.${randomUUID()}`]);
      const campanha = await id(c, `INSERT INTO marketing_campanhas (empresa_id, codigo, nome, canal, origem_codigo, inicio, utm_source, utm_medium, criada_por, atualizada_por)
        VALUES ($1::uuid, $2, 'Campanha', 'GOOGLE', 'GOOGLE', current_date, 'google', 'cpc', $3::uuid, $3::uuid) RETURNING id`, [f.empresa, cod(), f.gestao]);
      const site = await id(c, `INSERT INTO marketing_sites (empresa_id, slug, rascunho, criado_por, atualizado_por) VALUES ($1::uuid, $2, '{}', $3::uuid, $3::uuid) RETURNING id`, [f.empresa, `site-${cod()}`, f.gestao]);
      const anuncioId = String(Date.now()) + (letra === "OrigA" ? "1" : "2");
      const doAnuncio = await mensagem(2), doSite = await mensagem(3);
      const anuncio = await id(c, `INSERT INTO whatsapp_atendimento_origens (empresa_id, ambiente, conversa_id, mensagem_id, tipo, anuncio_id, ctwa_clid, recebida_em)
        VALUES ($1::uuid, 'staging', $2::uuid, $3::uuid, 'ANUNCIO_META', $4, $5, now()) RETURNING id`, [f.empresa, conversa, doAnuncio, anuncioId, segredo.ctwa]);
      const clique = await id(c, `INSERT INTO whatsapp_atendimento_origens (empresa_id, ambiente, conversa_id, mensagem_id, tipo, campanha_id, identificadores, recebida_em)
        VALUES ($1::uuid, 'staging', $2::uuid, $3::uuid, 'SITE', $4::uuid, $5::jsonb, now()) RETURNING id`, [f.empresa, conversa, doSite, campanha, JSON.stringify({ gclid: segredo.gclid })]);
      const protocolo = await id(c, `INSERT INTO marketing_whatsapp_protocolos (empresa_id, site_id, ambiente, numero_destino, token_hash, identificadores, expira_em)
        VALUES ($1::uuid, $2::uuid, 'staging', '5511999990000', $3, $4::jsonb, now() + interval '24 hours') RETURNING id`, [f.empresa, site, segredo.hash, JSON.stringify({ gbraid: segredo.protocolo })]);
      return { ...f, conversa, campanha, anuncioId, doAnuncio, doSite, anuncio, clique, sigilosos: [...Object.values(segredo), protocolo] };
    };
    const A = await cenario("OrigA"), B = await cenario("OrigB");
    const { gerarPacote } = await import("./pacote.ts");
    for (const [dona, outra] of [[A, B], [B, A]] as const) {
      const p = await gerarPacote(c as unknown as DbExecutor, dona.empresa);
      let zip: Map<string, Buffer>;
      try { zip = lerZip(readFileSync(p.zipCaminho)); } finally { await p.limpar(); }
      const entrada = p.manifesto.arquivos.find((a) => a.tabela === "whatsapp_atendimento_origens")!;
      assert.equal(entrada.linhas, 2);
      assert.deepEqual(entrada.colunasExcluidas?.map((x) => x.coluna).sort(), ["ctwa_clid", "identificadores"], "exclusão declarada no manifesto");
      const bruto = zip.get(entrada.caminho)!;
      assert.equal(sha(bruto), entrada.sha256, "SHA-256 do CSV = manifesto");
      const [cab, ...linhas] = lerCsv(bruto.toString("utf8"));
      assert.deepEqual(cab, entrada.colunas);
      const linha = (origem: string) => { const l = linhas.find((x) => x[cab.indexOf("id")] === origem); assert.ok(l, "origem no CSV"); return Object.fromEntries(cab.map((col, n) => [col, l[n]])); };
      const recorte = ({ empresa_id, conversa_id, mensagem_id, tipo, anuncio_id, campanha_id }: Record<string, string>) => ({ empresa_id, conversa_id, mensagem_id, tipo, anuncio_id, campanha_id });
      assert.deepEqual(recorte(linha(dona.anuncio)), { empresa_id: dona.empresa, conversa_id: dona.conversa, mensagem_id: dona.doAnuncio, tipo: "ANUNCIO_META", anuncio_id: dona.anuncioId, campanha_id: "" });
      assert.deepEqual(recorte(linha(dona.clique)), { empresa_id: dona.empresa, conversa_id: dona.conversa, mensagem_id: dona.doSite, tipo: "SITE", anuncio_id: "", campanha_id: dona.campanha });
      const tudo = [...zip.values()].map((b) => b.toString("utf8")).join("\n");
      for (const x of [...dona.sigilosos, ...outra.sigilosos]) assert.ok(!tudo.includes(x), `identificador técnico no pacote: ${x}`);
      for (const x of [outra.empresa, outra.marca, outra.conversa, outra.campanha, outra.anuncioId, outra.doAnuncio, outra.doSite, outra.anuncio, outra.clique]) assert.ok(!tudo.includes(x), `vazou da outra empresa: ${x}`);
    }
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(c);
  }
});

/**
 * Contrato com a página das assinaturas (modelo 164; sem a coluna, a suíte pula): cada empresa tem o contrato aceito e o
 * arquivo único que nasce dele. O pacote traz os dois PDFs da empresa, byte a byte, e o CSV liga um ao outro.
 */
test("exportação: contrato com assinaturas (164) com PDF próprio, ligado ao original e isolado entre A e B", { timeout: 300_000 }, async (t) => {
  if (!opt()) { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  try {
    if (!(await c.query("SELECT 1 FROM pg_attribute WHERE attrelid = 'public.contrato_documentos'::regclass AND attname = 'documento_origem_id' AND NOT attisdropped")).rowCount) { t.skip("schema sem o contrato com assinaturas (164 ausente)"); return; }
    await c.query("BEGIN");
    const cenario = async (letra: string) => {
      const f = await montarEmpresa(c, letra);
      const pagina = `pagina-${randomUUID()}`;
      const pdfAssinado = Buffer.concat([f.pdf, Buffer.from(`% ${pagina}\n%%EOF\n`)]);
      const assinado = await id(c, `INSERT INTO contrato_documentos (contrato_versao_id, categoria, revisao, snapshot_hash, template_codigo, template_versao, pdf_hash, tamanho_bytes, conteudo_pdf, documento_origem_id)
        SELECT contrato_versao_id, 'CONTRATO_ASSINADO', revisao, snapshot_hash, template_codigo, template_versao, $2, $3, $4, id FROM contrato_documentos WHERE id = $1::uuid RETURNING id`,
        [f.documento, sha(pdfAssinado), pdfAssinado.length, pdfAssinado]);
      return { ...f, pagina, pdfAssinado, assinado };
    };
    const A = await cenario("AssinadoA"), B = await cenario("AssinadoB");
    const { gerarPacote } = await import("./pacote.ts");
    for (const [dona, outra] of [[A, B], [B, A]] as const) {
      const p = await gerarPacote(c as unknown as DbExecutor, dona.empresa);
      let zip: Map<string, Buffer>;
      try { zip = lerZip(readFileSync(p.zipCaminho)); } finally { await p.limpar(); }
      const [cab, ...linhas] = lerCsv(zip.get("dados/contratos/contrato_documentos.csv")!.toString("utf8"));
      const linha = (doc: string) => { const l = linhas.find((x) => x[cab.indexOf("id")] === doc); assert.ok(l, "documento no CSV"); return Object.fromEntries(cab.map((col, n) => [col, l[n]])); };
      // Contrato, comprovante e contrato com assinaturas: só o último aponta para o original.
      assert.equal(linhas.length, 3);
      assert.deepEqual(linhas.filter((l) => l[cab.indexOf("documento_origem_id")] !== "").map((l) => l[cab.indexOf("id")]), [dona.assinado]);
      for (const [doc, categoria, origem, pdf] of [[dona.documento, "CONTRATO", "", dona.pdf], [dona.assinado, "CONTRATO_ASSINADO", dona.documento, dona.pdfAssinado]] as const) {
        const l = linha(doc), caminho = `arquivos/contratos/${doc}.pdf`;
        assert.deepEqual([l.categoria, l.documento_origem_id, l.conteudo_pdf__arquivo, l.conteudo_pdf__sha256, l.conteudo_pdf__bytes], [categoria, origem, caminho, sha(pdf), String(pdf.length)]);
        assert.ok(zip.get(caminho)?.equals(pdf), `${categoria}: PDF idêntico ao gravado`);
        assert.equal(p.manifesto.arquivos.find((a) => a.caminho === caminho)?.sha256, sha(pdf), `${categoria}: SHA-256 no manifesto`);
      }
      const tudo = [...zip].map(([nome, b]) => `${nome}\n${b.toString("utf8")}`).join("\n");
      for (const x of [outra.empresa, outra.marca, outra.documento, outra.assinado, outra.pagina]) assert.ok(!tudo.includes(x), `vazou da outra empresa: ${x}`);
    }
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    await encerrarDescartavel(c);
  }
});

test("exportação: pacote verificável, contagens independentes, PDFs, isolamento A×B, sem segredos e auditoria", { timeout: 300_000 }, async (t) => {
  if (!opt()) { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  const transacao = transacaoAninhada(c);
  try {
    await c.query("BEGIN");
    const A = await montarEmpresa(c, "A"), B = await montarEmpresa(c, "B");
    const auditoriasAntes = Number((await c.query(`SELECT count(*) AS n FROM auditoria WHERE acao = 'EXPORTACAO_DADOS'`)).rows[0].n);
    const rA = await lido(exportarPacoteCompleto(sessaoDe(A.gestao), A.empresa, { requestId: randomUUID() }, { transacao }));
    const rB = await lido(exportarPacoteCompleto(sessaoDe(B.gestao), null, { requestId: randomUUID() }, { transacao }));
    assert.equal(rA.suspensa, false);

    for (const [r, eu, outra] of [[rA, A, B], [rB, B, A]] as const) {
      const { arquivos, manifesto } = abrir(r);
      assert.equal(manifesto.formato, "kidmais-exportacao");
      assert.equal(manifesto.versaoFormato, 1);
      assert.equal(manifesto.empresa.id, eu.empresa);
      // Cada arquivo do manifesto: presente, mesmo tamanho, mesmo SHA-256; CSV com as linhas declaradas.
      const listados = new Set(["MANIFESTO.json", "SHA256SUMS.txt"]);
      for (const a of manifesto.arquivos) {
        const b = arquivos.get(a.caminho);
        assert.ok(b, `${a.caminho} no ZIP`);
        listados.add(a.caminho);
        assert.equal(b.length, a.bytes, a.caminho);
        assert.equal(sha(b), a.sha256, a.caminho);
        if (a.tipo === "csv") {
          const linhas = lerCsv(b.toString("utf8"));
          assert.equal(b.subarray(0, 3).toString("hex"), "efbbbf", "BOM UTF-8");
          assert.deepEqual(linhas[0], a.colunas);
          assert.equal(linhas.length - 1, a.linhas, `${a.caminho}: linhas`);
        }
      }
      assert.deepEqual([...arquivos.keys()].sort(), [...listados].sort(), "nada no ZIP fora do manifesto");
      // SHA256SUMS.txt: formato do sha256sum, cobre tudo (inclusive o MANIFESTO) e confere.
      const somas = arquivos.get("SHA256SUMS.txt")!.toString("utf8").trim().split("\n").map((l) => l.split("  "));
      assert.equal(somas.length, manifesto.arquivos.length + 1);
      for (const [h, caminho] of somas) assert.equal(sha(arquivos.get(caminho)!), h, caminho);

      // Contagens independentes (JOINs escritos à parte do inventário).
      const linhasDe = (arquivo: string) => manifesto.arquivos.find((a) => a.entidade === arquivo)?.linhas;
      const conta = async (sql: string) => Number((await c.query(sql, [eu.empresa])).rows[0].n);
      const esperadas: Record<string, string> = {
        "clientes/clientes": `SELECT count(*) AS n FROM clientes WHERE empresa_id = $1`,
        "clientes/aniversariantes": `SELECT count(*) AS n FROM aniversariantes a JOIN clientes c ON c.id = a.cliente_id WHERE c.empresa_id = $1`,
        "clientes/responsaveis_adicionais": `SELECT count(*) AS n FROM responsaveis_adicionais r JOIN clientes c ON c.id = r.cliente_id WHERE c.empresa_id = $1`,
        "contratos/contratos": `SELECT count(*) AS n FROM contratos ct JOIN fechamentos f ON f.id = ct.fechamento_id WHERE f.empresa_id = $1`,
        "contratos/contrato_versoes": `SELECT count(*) AS n FROM contrato_versoes v JOIN contratos ct ON ct.id = v.contrato_id JOIN fechamentos f ON f.id = ct.fechamento_id WHERE f.empresa_id = $1`,
        "contratos/contrato_documentos": `SELECT count(*) AS n FROM contrato_documentos d JOIN contrato_versoes v ON v.id = d.contrato_versao_id JOIN contratos ct ON ct.id = v.contrato_id JOIN fechamentos f ON f.id = ct.fechamento_id WHERE f.empresa_id = $1`,
        "contratos/contrato_assinaturas": `SELECT count(*) AS n FROM contrato_assinaturas s JOIN contrato_versoes v ON v.id = s.contrato_versao_id JOIN contratos ct ON ct.id = v.contrato_id JOIN fechamentos f ON f.id = ct.fechamento_id WHERE f.empresa_id = $1`,
        "festas/festas": `SELECT count(*) AS n FROM festas fe JOIN contratos ct ON ct.id = fe.contrato_id JOIN fechamentos f ON f.id = ct.fechamento_id WHERE f.empresa_id = $1`,
        "festas/tarefas": `SELECT count(*) AS n FROM festa_tarefas x JOIN festas fe ON fe.id = x.festa_id JOIN contratos ct ON ct.id = fe.contrato_id JOIN fechamentos f ON f.id = ct.fechamento_id WHERE f.empresa_id = $1`,
        "financeiro/parcelas": `SELECT count(*) AS n FROM pagamento_parcelas pp JOIN pagamento_planos pl ON pl.id = pp.plano_id JOIN pagamentos p ON p.id = pl.pagamento_id JOIN contrato_versoes v ON v.id = p.contrato_versao_id JOIN contratos ct ON ct.id = v.contrato_id JOIN fechamentos f ON f.id = ct.fechamento_id WHERE f.empresa_id = $1`,
        "financeiro/contas_pagar": `SELECT count(*) AS n FROM financeiro_contas_pagar WHERE empresa_id = $1`,
        "agenda/bloqueios": `SELECT count(*) AS n FROM bloqueios_agenda WHERE empresa_id = $1`,
        "convites/convites": `SELECT count(*) AS n FROM convites WHERE empresa_id = $1`,
        "convites/familias": `SELECT count(*) AS n FROM convite_familias WHERE empresa_id = $1`,
        "convites/respostas": `SELECT count(*) AS n FROM convite_respostas r JOIN convites cn ON cn.id = r.convite_id WHERE cn.empresa_id = $1`,
        "marketing/contatos": `SELECT count(*) AS n FROM marketing_contatos WHERE empresa_id = $1`,
        "whatsapp/mensagens": `SELECT count(*) AS n FROM whatsapp_atendimento_mensagens WHERE empresa_id = $1`,
        "empresa/vinculos": `SELECT count(*) AS n FROM memberships WHERE empresa_id = $1`,
        "empresa/usuarios": `SELECT count(DISTINCT usuario_id) AS n FROM memberships WHERE empresa_id = $1`,
      };
      for (const [arquivo, sql] of Object.entries(esperadas)) {
        const n = await conta(sql);
        assert.ok(n > 0, `${arquivo}: fixture com dados`);
        assert.equal(linhasDe(arquivo), n, `${arquivo}: manifesto × contagem independente`);
      }
      assert.equal(linhasDe("clientes/clientes"), 2);
      assert.equal(linhasDe("financeiro/parcelas"), 2);

      // PDF do contrato: o arquivo do pacote é byte a byte o do banco, e o CSV aponta para ele.
      const caminhoPdf = `arquivos/contratos/${eu.documento}.pdf`;
      assert.ok(arquivos.get(caminhoPdf)?.equals(eu.pdf), "PDF idêntico");
      assert.equal(manifesto.totais.pdfs, 2, "contrato e comprovante");
      const docs = lerCsv(arquivos.get("dados/contratos/contrato_documentos.csv")!.toString("utf8"));
      const linhaDoc = docs.find((l) => l[docs[0].indexOf("id")] === eu.documento)!;
      assert.equal(linhaDoc[docs[0].indexOf("conteudo_pdf__arquivo")], caminhoPdf);
      assert.equal(linhaDoc[docs[0].indexOf("conteudo_pdf__sha256")], sha(eu.pdf));
      assert.ok(!docs[0].includes("conteudo_pdf"), "bytes do PDF não vão para o CSV");

      // Isolamento e segredos: nada da outra empresa e nenhum segredo, em nenhum arquivo.
      const tudo = [...arquivos.values()].map((b) => b.toString("utf8")).join("\n");
      assert.ok(tudo.includes(eu.marca), "a própria marca está no pacote");
      assert.ok(!tudo.includes(outra.marca), "marca da outra empresa vazou");
      assert.ok(!tudo.includes(outra.empresa), "id da outra empresa vazou");
      for (const s of [...eu.segredos, ...outra.segredos]) assert.ok(!tudo.includes(s), "segredo no pacote");
      // Nomes de coluna de segredo só aparecem no MANIFESTO, na lista de colunas excluídas (com o motivo), nunca nos dados.
      const dados = [...arquivos].filter(([k]) => k.startsWith("dados/")).map(([, b]) => b.toString("utf8")).join(" ");
      for (const nome of ["senha_hash", "publico_token", "token_prova_hash", "codigo_hash", "editor_hash", "token_hash"]) assert.ok(!dados.includes(nome), nome);
      const excluidas = manifesto.arquivos.flatMap((a) => (a.colunasExcluidas ?? []).map((x) => `${a.tabela}.${x.coluna}`));
      for (const x of ["usuarios_administrativos.senha_hash", "convites.publico_token", "validacoes_identidade_cliente.token_prova_hash", "convite_familias.token_hash"]) assert.ok(excluidas.includes(x), x);
      // Fórmula neutralizada no texto; número negativo/valor preservado; quebra de linha e ; entre aspas.
      const clientes = arquivos.get("dados/clientes/clientes.csv")!.toString("utf8");
      assert.ok(clientes.includes(`"'=HYPERLINK(""x"") ${eu.marca}"`), "fórmula neutralizada");
      assert.ok(clientes.includes("'+55 observação"), "texto iniciado por + neutralizado");
      const contas = lerCsv(arquivos.get("dados/financeiro/contas_pagar.csv")!.toString("utf8"));
      assert.equal(contas[1][contas[0].indexOf("valor")], "123.45");
    }
    // Ids disjuntos entre os pacotes (todas as colunas id).
    const ids = (r: typeof rA) => {
      const s = new Set<string>();
      for (const [caminho, b] of lerZip(r.zip)) {
        if (!caminho.endsWith(".csv")) continue;
        const l = lerCsv(b.toString("utf8"));
        const i = l[0].indexOf("id");
        if (i >= 0) for (const linha of l.slice(1)) s.add(`${caminho}:${linha[i]}`);
      }
      return s;
    };
    const idsA = ids(rA), idsB = ids(rB);
    assert.ok(idsA.size > 10);
    for (const x of idsA) assert.ok(!idsB.has(x), `id repetido entre empresas: ${x}`);

    // Auditoria: uma por exportação, só contagens e hashes.
    const aud = (await c.query<{ usuario_id: string; entidade_id: string; dados_depois: Record<string, unknown>; ip: string | null; user_agent: string | null }>(
      `SELECT usuario_id::text, entidade_id::text, dados_depois, ip::text, user_agent FROM auditoria WHERE acao = 'EXPORTACAO_DADOS' ORDER BY criado_em, id`)).rows;
    assert.equal(aud.length, auditoriasAntes + 2);
    const ultimaA = aud.find((a) => a.entidade_id === A.empresa)!;
    assert.equal(ultimaA.usuario_id, A.gestao);
    assert.equal(ultimaA.ip, null); assert.equal(ultimaA.user_agent, null);
    assert.equal(ultimaA.dados_depois.manifestoSha256, rA.manifestoSha256);
    assert.equal(ultimaA.dados_depois.zipSha256, rA.zipSha256);
    assert.deepEqual(Object.keys(ultimaA.dados_depois).sort(), ["arquivos", "bytes", "empresaId", "empresaSuspensa", "entidadesAusentes", "formato", "geradoEm", "linhas", "manifestoSha256", "pdfs", "resultado", "tipo", "versaoFormato", "zipSha256"]);
    assert.ok(!JSON.stringify(aud).includes(A.marca), "auditoria sem conteúdo");

    // Limites: o pacote inteiro é recusado (nada parcial, nada auditado).
    await assert.rejects(exportarPacoteCompleto(sessaoDe(A.gestao), A.empresa, {}, { transacao, limites: { linhasPorArquivo: 1, bytesTotal: 1e9, tempoMs: 60_000 } }), /EXPORTACAO_GRANDE_DEMAIS|limite/);
    await assert.rejects(exportarPacoteCompleto(sessaoDe(A.gestao), A.empresa, {}, { transacao, limites: { linhasPorArquivo: 1000, bytesTotal: 2000, tempoMs: 60_000 } }), /limite/);
    let tique = 0;
    await assert.rejects(exportarPacoteCompleto(sessaoDe(A.gestao), A.empresa, {}, { transacao, relogio: () => (tique += 200_000) }), /tempo limite/);
    assert.equal(Number((await c.query(`SELECT count(*) AS n FROM auditoria WHERE acao = 'EXPORTACAO_DADOS'`)).rows[0].n), auditoriasAntes + 2);
  } finally {
    await encerrarDescartavel(c);
  }
});

test("exportação: guarda — Gestão, Equipe, outra empresa, suspensa, desativada, sessão e mudanças no meio", { timeout: 300_000 }, async (t) => {
  if (!opt()) { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  const transacao = transacaoAninhada(c);
  const prova = (sessao: Parameters<typeof provarTenantParaExportacao>[1], empresa: string | null) => transacao((tx) => provarTenantParaExportacao(tx, sessao, empresa));
  const auditorias = async () => Number((await c.query(`SELECT count(*) AS n FROM auditoria WHERE acao = 'EXPORTACAO_DADOS'`)).rows[0].n);
  try {
    await c.query("BEGIN");
    const A = await montarEmpresa(c, "A"), B = await montarEmpresa(c, "B");
    // Ativa: Gestão sim; Equipe não; Gestão de B não leva A.
    assert.equal((await prova(sessaoDe(A.gestao), A.empresa)).suspensa, false);
    await assert.rejects(prova(sessaoDe(A.equipe), A.empresa), /PAPEL_NAO_AUTORIZADO|Gestão/);
    await assert.rejects(prova(sessaoDe(B.gestao), A.empresa), /não comprova/);
    await assert.rejects(prova(sessaoDe(A.gestao), "nao-e-uuid"), /não comprova/);
    // Sessão real selecionada em A: B pedida por parâmetro é recusada.
    const sessaoA = await transacao(async () => id(c, `INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em, empresa_ativa_id)
      VALUES ($1::uuid, $2, $3, now(), now(), now() + interval '8 hours', $4::uuid) RETURNING id`, [A.gestao, sha(randomUUID()), sha(randomUUID()), A.empresa]));
    const comSessao = sessaoDe(A.gestao, { id: sessaoA, empresa_ativa_id: A.empresa });
    assert.equal((await prova(comSessao, null)).empresaComprovada, A.empresa);

    // Mudança no meio (entre a leitura e a auditoria): vínculo suspenso → nada entregue, nada auditado.
    const antes = await auditorias();
    const comMudanca = (sql: string, params: unknown[]): Transacao => { let n = 0; return async (work) => { if (++n === 3) await c.query(sql, params); return transacao(work); }; };
    await assert.rejects(exportarPacoteCompleto(sessaoDe(A.gestao), A.empresa, {}, { transacao: comMudanca(`UPDATE memberships SET status = 'SUSPENSA' WHERE usuario_id = $1::uuid`, [A.gestao]) }), /não comprova/);
    assert.equal(await auditorias(), antes);
    await transacao(async () => c.query(`UPDATE memberships SET status = 'ATIVA' WHERE usuario_id = $1::uuid`, [A.gestao]));

    // Empresa ativa que é suspensa no meio: a prova final muda de natureza → recusada.
    await assert.rejects(exportarPacoteCompleto(sessaoDe(A.gestao), A.empresa, {}, { transacao: comMudanca(`UPDATE empresas SET status = 'SUSPENSA' WHERE id = $1::uuid`, [A.empresa]) }), /não comprova/);
    assert.equal(await auditorias(), antes);
    // A suspensão revogou a sessão selecionada em A (063): ela não serve mais para nada.
    await assert.rejects(prova(comSessao, A.empresa), /não comprova/);
    await assert.rejects(prova(sessaoDe(A.gestao, { id: sessaoA, empresa_ativa_id: B.empresa }), A.empresa), /não comprova/);

    // Suspensa: só com a empresa pedida explicitamente, só Gestão com vínculo ativo; o resto do sistema continua fechado.
    await assert.rejects(prova(sessaoDe(A.gestao), null), /não comprova/);
    const suspensa = await prova(sessaoDe(A.gestao), A.empresa);
    assert.equal(suspensa.suspensa, true);
    assert.equal(suspensa.empresaComprovada, A.empresa);
    await assert.rejects(prova(sessaoDe(A.equipe), A.empresa), /PAPEL_NAO_AUTORIZADO|Gestão/);
    await assert.rejects(prova(sessaoDe(B.gestao), A.empresa), /não comprova/);
    const { provarTenant } = await import("../saas/provar-tenant.ts");
    await assert.rejects(transacao((tx) => provarTenant(tx, sessaoDe(A.gestao), A.empresa)), /não comprova/, "provarTenant continua recusando a suspensa");
    assert.deepEqual(await empresasSuspensasExportaveis(c as unknown as DbExecutor, A.gestao), [{ id: A.empresa, nome: `Buffet ${A.marca}` }]);
    assert.deepEqual(await empresasSuspensasExportaveis(c as unknown as DbExecutor, A.equipe), []);
    const r = await lido(exportarPacoteCompleto(sessaoDe(A.gestao), A.empresa, {}, { transacao }));
    assert.equal(r.suspensa, true);
    const { manifesto } = abrir(r);
    assert.equal(manifesto.empresa.situacao, "SUSPENSA");
    assert.equal((await c.query(`SELECT dados_depois->>'empresaSuspensa' AS s FROM auditoria WHERE acao = 'EXPORTACAO_DADOS' ORDER BY criado_em DESC, id DESC LIMIT 1`)).rows[0].s, "true");
    // Vínculo da Gestão suspenso: recusa.
    await transacao(async () => c.query(`UPDATE memberships SET status = 'SUSPENSA' WHERE usuario_id = $1::uuid`, [A.gestao]));
    await assert.rejects(prova(sessaoDe(A.gestao), A.empresa), /não comprova/);
    await transacao(async () => c.query(`UPDATE memberships SET status = 'ATIVA' WHERE usuario_id = $1::uuid`, [A.gestao]));
    // Desativada: fim da exceção.
    await transacao(async () => c.query(`UPDATE empresas SET status = 'DESATIVADA' WHERE id = $1::uuid`, [A.empresa]));
    await assert.rejects(prova(sessaoDe(A.gestao), A.empresa), /não comprova/);
    assert.deepEqual(await empresasSuspensasExportaveis(c as unknown as DbExecutor, A.gestao), []);
    // B segue intacta e exportável.
    assert.equal((await lido(exportarPacoteCompleto(sessaoDe(B.gestao), B.empresa, {}, { transacao }))).suspensa, false);
  } finally {
    await encerrarDescartavel(c);
  }
});
