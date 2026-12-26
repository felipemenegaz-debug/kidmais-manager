import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import type { DbExecutor } from "../db/contracts.ts";
import { cod, empresa, executor, porTransacao, SENHA_FALSA } from "../marketing/harness-postgres.ts";

/**
 * Limpeza por prazo dos profissionais (D-EF-8) pela ROTINA REAL no PostgreSQL DESCARTÁVEL, com dados commitados e 100% sintéticos.
 * Modelo 185: conta, apaga e confere os limites dos prazos com um minuto de folga de cada lado (o relógio é o do banco). Modelo 183 (sem
 * a 185): conta igual e, no modo apagar, não faz nada. Festas e escalas são gravadas direto (replica): as guardas da formalização não
 * são o objeto aqui, e o serviço não aceita datas de anos atrás.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const exigirCjs = createRequire(import.meta.url);
const extensoes = exigirCjs.extensions as unknown as Record<string, (m: { _compile(code: string, filename: string): void }, filename: string) => void>;
extensoes[".ts"] = (m, filename) => {
  const saida = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: filename,
  }).outputText.replace(/require\("@\/([^"\n]+)"\)/g, (_t, caminho: string) => `require(${JSON.stringify(resolve(raiz, caminho))})`);
  m._compile(saida, filename);
};
type R = Record<string, unknown>;
type Transacao = <T>(fn: (tx: DbExecutor) => Promise<T>) => Promise<T>;
type Resumo = { modo: string; analisados: number; decisoes: Record<string, number>; empresas: number; falhas: number; codigosFalha: string[]; continuar: string | null };
type Limpeza = { processarLimpeza(d: { modo: "contar" | "apagar"; transacao: Transacao; leitura: Transacao; inicio?: string | null; lote?: number; maxLotes?: number }): Promise<Resumo | null>; limpezaInstalada(tx: DbExecutor): Promise<boolean> };
const hex = () => createHash("sha256").update(randomUUID()).digest("hex");
/** Um lado e outro do limite: `dentro` ainda está no prazo por um minuto; `fora` passou dele por um minuto. */
const ANO = { dentro: "12 months -2 minutes", fora: "12 months 1 minute" }, CINCO = { dentro: "5 years -2 minutes", fora: "5 years 1 minute" };

test("limpeza por prazo: limites dos prazos, recusas, só contar, empresas separadas, corrida e repetição", { skip: !opt(), timeout: 600_000 }, async (t) => {
  const c1 = await conectarDescartavel(), c2 = await conectarDescartavel({ travar: false }), c3 = await conectarDescartavel({ travar: false });
  try {
    const { processarLimpeza, limpezaInstalada } = exigirCjs(resolve(raiz, "lib/equipe/limpeza-prazo.ts")) as Limpeza;
    const leitura: Transacao = async (fn) => {
      await c1.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      try { const r = await fn(executor(c1)); await c1.query("COMMIT"); return r; } catch (e) { await c1.query("ROLLBACK"); throw e; }
    };
    const rodar = (modo: "contar" | "apagar", d: { inicio?: string | null; lote?: number; maxLotes?: number } = {}) => processarLimpeza({ modo, transacao: porTransacao(c1), leitura, ...d });
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const id = async (sql: string, v: unknown[]) => (await um(sql, v)).id as string;

    // ---------------------------------------------------------------- fixtures
    const dono = await id("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Gestão Sintética', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id", [`${cod("u")}@limpeza.test`, SENHA_FALSA]);
    const [A, B] = await porTransacao(c3)(async () => [await empresa(c3, "Buffet Limpeza A " + cod("a")), await empresa(c3, "Buffet Limpeza B " + cod("b"))]);
    await c3.query("SET session_replication_role = replica");
    const pessoa = (e: string, nome: string, ha = "2 years", extra: { ativo?: boolean; tipo?: string } = {}) => id(`INSERT INTO prestadores (empresa_id, tipo, nome, telefone, funcoes, valor_padrao_centavos, ativo, criado_por, criado_em)
      VALUES ($1, $5, $2, '61988887777', '{Monitor}', 15000, $4, $6, clock_timestamp() - $3::interval) RETURNING id`, [e, nome, ha, extra.ativo ?? true, extra.tipo ?? "PESSOA", dono]);
    /** Festa com uma vaga que terminou (ou termina) `ha` atrás; negativo = futuro. A data da festa no contrato é a do turno. */
    async function vaga(e: string, ha: string, status = "ASSINADO") {
      const { fim, data } = await um(`SELECT date_trunc('minute', clock_timestamp() - $1::interval) AS fim, to_char((clock_timestamp() - $1::interval) AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS data`, [ha]);
      const contrato = await id(`INSERT INTO contratos (fechamento_id, status, assinado_em, versao_atual, cancelado_em) VALUES ($1, $2::text, now(), 1, CASE WHEN $2::text = 'CANCELADO' THEN now() - interval '6 years' END) RETURNING id`, [randomUUID(), status]);
      const versao = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
        VALUES ($1, 1, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id`, [contrato, JSON.stringify({ evento: { data, horarioInicio: "", horarioFim: "" } }), hex(), hex()]);
      await c3.query("INSERT INTO contrato_fluxos (contrato_id, versao_vigente_id) VALUES ($1, $2)", [contrato, versao]);
      const festa = await id("INSERT INTO festas (contrato_id, versao_contratual_criacao_id, chave_criacao, payload_hash, criado_por) VALUES ($1, $2, $3, $4, $5) RETURNING id", [contrato, versao, randomUUID(), hex(), dono]);
      const v = await id(`INSERT INTO festa_vagas (empresa_id, festa_id, funcao, inicio, fim, ref_versao_id, ref_data, criado_por) VALUES ($1, $2, 'Monitor', $3::timestamptz - interval '4 hours', $3, $4, $5, $6) RETURNING id`, [e, festa, fim, versao, data, dono]);
      return { e, festa, vaga: v, fim: fim as Date };
    }
    type V = Awaited<ReturnType<typeof vaga>>;
    /** Escala direta `entrou` atrás. Com `saiuAntes`, a pessoa saiu antes do turno: foi convidada, mas não trabalhou. */
    const escalar = (p: string, v: V, entrou: string, saiuAntes = false) => id(`INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, valor_centavos, inicio_vigencia, fim_vigencia, motivo_fim, criada_por, encerrada_por)
      VALUES ($1, $2, $3, 15000, clock_timestamp() - $4::interval, CASE WHEN $5::boolean THEN clock_timestamp() - $4::interval END, CASE WHEN $5::boolean THEN 'Troca' END, $6::uuid, CASE WHEN $5::boolean THEN $6::uuid END) RETURNING id`, [v.e, v.vaga, p, entrou, saiuAntes, dono]);
    const trabalhou = async (p: string, e: string, ha: string) => { const v = await vaga(e, ha); await escalar(p, v, "7 years"); return v; };
    const reservar = (p: string, v: V) => id("INSERT INTO festa_vaga_reservas (empresa_id, festa_id, vaga_id, prestador_id, ordem, criado_por) VALUES ($1, $2, $3, $4, 1, $5) RETURNING id", [v.e, v.festa, v.vaga, p, dono]);
    const ofertar = async (p: string, v: V, o: { criada: string; link?: string; estado?: string; compensacao?: number; semReserva?: boolean }) => {
      const estado = o.estado ?? "RECUSADA", aberta = estado === "ABERTA" || estado === "ESPERA";
      const reserva = await reservar(p, v);
      if (!aberta || o.semReserva) await c3.query("UPDATE festa_vaga_reservas SET removida_em = clock_timestamp(), removida_por = $2 WHERE id = $1", [reserva, dono]);
      return id(`INSERT INTO festa_vaga_ofertas (empresa_id, festa_id, vaga_id, reserva_id, prestador_id, vaga_revisao, termos, termos_hash, compensacao_centavos, prazo, token_hash, link_emitido_em, estado, encerrada_em, motivo_fim, criado_por, criado_em, chamada_id)
        SELECT $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 1, '{}'::jsonb, $6, $7::bigint, x.em + interval '2 days', $8, clock_timestamp() - $9::interval, $10::text, CASE WHEN $10::text = 'ABERTA' THEN NULL ELSE x.em END, CASE WHEN $10::text IN ('ABERTA', 'ESPERA', 'ACEITA') THEN NULL ELSE 'Recusado' END, $11::uuid, x.em,
          CASE WHEN $10::text = 'ESPERA' THEN gen_random_uuid() END FROM (SELECT clock_timestamp() - $12::interval AS em) x RETURNING id`,
      [v.e, v.festa, v.vaga, reserva, p, hex(), o.compensacao ?? null, hex(), o.link ?? o.criada, estado, dono, o.criada]);
    };
    /** Dispensada antes da festa com compensação combinada: não trabalhou, mas há pagamento a comprovar. */
    const compensar = async (p: string, e: string, ha: string) => {
      const v = await vaga(e, ha), d = await escalar(p, v, "7 years", true), o = await ofertar(p, v, { criada: "7 years", estado: "ACEITA", compensacao: 5000 });
      await c3.query("INSERT INTO festa_vaga_aceites (empresa_id, festa_id, vaga_id, oferta_id, prestador_id, designacao_id, termos, termos_hash, compensacao_centavos, aceito_em) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, 5000, clock_timestamp() - interval '6 years')",
        [e, v.festa, v.vaga, o, p, d, JSON.stringify({ fim: v.fim.toISOString() }), hex()]);
    };
    const link = (p: string, e: string, ha: string) => id("INSERT INTO equipe_app_links (empresa_id, prestador_id, token_hash, emitido_por, emitido_em, expira_em) SELECT $1::uuid, $2::uuid, $3, $4::uuid, x.em, x.em + interval '72 hours' FROM (SELECT clock_timestamp() - $5::interval AS em) x RETURNING id", [e, p, hex(), dono, ha]);
    const evento = (p: string, e: string, tipo: string, dados: R, valores: R | null = null) => c3.query("INSERT INTO festa_equipe_eventos (empresa_id, prestador_id, tipo, dados, valores, usuario_id) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)", [e, p, tipo, JSON.stringify(dados), valores && JSON.stringify(valores), dono]);

    // Cada pessoa com o que a rotina deve responder. `null`: nem é analisada (já terminada).
    const esperado = new Map<string, string | null>(), nomeDe = new Map<string, string>(), empresaDe = new Map<string, string>();
    const caso = async (nome: string, decisao: string | null, monta: (p: string) => Promise<unknown> = async () => {}, o: { e?: string; ha?: string; tipo?: string; ativo?: boolean } = {}) => {
      const e = o.e ?? A, p = await pessoa(e, `${nome} Sintética`, o.ha, o);
      await evento(p, e, "PRESTADOR_CRIADO", { nome: `${nome} Sintética`, funcoes: ["Monitor"] }, { padraoNovo: 15000 });
      await monta(p); esperado.set(p, decisao); nomeDe.set(p, `${nome} Sintética`); empresaDe.set(p, e);
      return p;
    };
    // 12 meses: do cadastro, da escala direta, da oferta, do link reenviado e do link do aplicativo.
    await caso("Cadastro Quase", "NO_PRAZO", undefined, { ha: ANO.dentro });
    const vencida = await caso("Cadastro Vencido", "NUNCA_TRABALHOU", undefined, { ha: ANO.fora });
    await caso("Escala Quase", "NO_PRAZO", async (p) => { await escalar(p, await vaga(A, "11 months"), ANO.dentro, true); });
    await caso("Escala Vencida", "NUNCA_TRABALHOU", async (p) => { await escalar(p, await vaga(A, "11 months"), ANO.fora, true); });
    await caso("Oferta Quase", "NO_PRAZO", async (p) => { await ofertar(p, await vaga(A, "11 months"), { criada: ANO.dentro }); });
    await caso("Oferta Vencida", "NUNCA_TRABALHOU", async (p) => { await ofertar(p, await vaga(A, "11 months"), { criada: ANO.fora }); });
    await caso("Convite Retroativo", "NUNCA_TRABALHOU", async (p) => { await ofertar(p, await vaga(A, "11 months"), { criada: ANO.fora }); }, { ha: "2 months" });
    await caso("Reenvio Quase", "NO_PRAZO", async (p) => { await ofertar(p, await vaga(A, "11 months"), { criada: "13 months", link: ANO.dentro }); });
    await caso("Link Quase", "NO_PRAZO", async (p) => { await link(p, A, ANO.dentro); });
    const comLink = await caso("Link Vencido", "NUNCA_TRABALHOU", async (p) => { await link(p, A, ANO.fora); });
    // 5 anos: da última festa trabalhada (a mais nova manda) e da festa com compensação combinada.
    await caso("Trabalho Quase", "NO_PRAZO", async (p) => { await trabalhou(p, A, "6 years"); await trabalhou(p, A, CINCO.dentro); }, { ha: "8 years" });
    const antiga = await caso("Trabalho Vencido", "TRABALHOU", async (p) => { await trabalhou(p, A, "6 years"); await trabalhou(p, A, CINCO.fora); }, { ha: "8 years" });
    // O prazo de quem trabalhou não depende da idade do cadastro: festa antiga registrada num cadastro novo também vence.
    await caso("Retroativa Vencida", "TRABALHOU", async (p) => { await trabalhou(p, A, "6 years"); }, { ha: "2 months" });
    await caso("Compensada Quase", "NO_PRAZO", async (p) => { await compensar(p, A, CINCO.dentro); }, { ha: "8 years" });
    await caso("Compensada Vencida", "TRABALHOU", async (p) => { await compensar(p, A, CINCO.fora); }, { ha: "8 years" });
    // Prazo vencido, mas ainda em uso: escala futura, reserva, convite, espera e aplicativo.
    await caso("Escalada Antiga", "ESCALADO", async (p) => { await trabalhou(p, A, "6 years"); await escalar(p, await vaga(A, "-20 days"), "1 day"); }, { ha: "8 years" });
    await caso("Escalada Cedo", "ESCALADO", async (p) => { await escalar(p, await vaga(A, "-20 days"), "14 months"); });
    await caso("Escala Cancelada", "NUNCA_TRABALHOU", async (p) => { await escalar(p, await vaga(A, "-20 days", "CANCELADO"), "14 months"); });
    await caso("Reserva Futura", "CONVITE_ABERTO", async (p) => { await reservar(p, await vaga(A, "-20 days")); });
    let reservaPassada = "";
    const comReserva = await caso("Reserva Passada", "NUNCA_TRABALHOU", async (p) => { reservaPassada = await reservar(p, await vaga(A, "30 days")); });
    await caso("Convite Aberto", "CONVITE_ABERTO", async (p) => { await trabalhou(p, A, "6 years"); await ofertar(p, await vaga(A, "-20 days"), { criada: "1 hour", estado: "ABERTA", semReserva: true }); }, { ha: "8 years" });
    await caso("Espera Aberta", "CONVITE_ABERTO", async (p) => { await trabalhou(p, A, "6 years"); await ofertar(p, await vaga(A, "-20 days"), { criada: "1 hour", estado: "ESPERA", semReserva: true }); }, { ha: "8 years" });
    await caso("Espera Vencida", "TRABALHOU", async (p) => { await trabalhou(p, A, "6 years"); await ofertar(p, await vaga(A, "-20 days"), { criada: "3 days", estado: "ESPERA", semReserva: true }); }, { ha: "8 years" });
    await caso("Link Aberto", "NO_APLICATIVO", async (p) => { await trabalhou(p, A, "6 years"); await link(p, A, "1 hour"); }, { ha: "8 years" });
    await caso("Usa Aplicativo", "NO_APLICATIVO", async (p) => { await c3.query("INSERT INTO equipe_pessoa_vinculos (empresa_id, prestador_id, pessoa_id, link_id, criado_em) VALUES ($1, $2, $3, $4, clock_timestamp() - interval '20 months')", [A, p, randomUUID(), await link(p, A, "20 months")]); });
    // Convidada há pouco, sem convite aberto, com a última festa há mais de 5 anos: vale o prazo de quem trabalhou.
    await caso("Voltou Recusou", "TRABALHOU", async (p) => { await trabalhou(p, A, "6 years"); await ofertar(p, await vaga(A, "-20 days"), { criada: "10 days" }); }, { ha: "8 years" });
    // Já removida a pedido: o nome que ficou para o pagamento sai com os 5 anos. Quem já terminou nem é analisada.
    const marca = (p: string) => evento(p, A, "PRESTADOR_ATUALIZADO", { remocao: { nomeFicaAte: "2020-01-01" } });
    await caso("Pedido Quase", "NO_PRAZO", async (p) => { await trabalhou(p, A, CINCO.dentro); await marca(p); }, { ha: "8 years", ativo: false });
    const pedido = await caso("Pedido Vencido", "TRABALHOU", async (p) => { await trabalhou(p, A, CINCO.fora); await marca(p); }, { ha: "8 years", ativo: false });
    const pronta = await caso("Pronta", null, async (p) => { await marca(p); await c3.query("UPDATE prestadores SET nome = 'Profissional removido' WHERE id = $1", [p]); }, { ativo: false });
    // Desativada pela Gestão não é removida: continua valendo o prazo. Fornecedor cadastrado como profissional segue a mesma regra.
    await caso("Inativa Vencida", "NUNCA_TRABALHOU", undefined, { ativo: false });
    await caso("Empresa Vencida", "NUNCA_TRABALHOU", undefined, { tipo: "FORNECEDOR" });
    // Outra empresa: mesmo nome da vencida da A, no prazo; e uma vencida própria.
    const xara = await caso("Cadastro Vencido", "NO_PRAZO", async (p) => { await escalar(p, await vaga(B, "11 months"), "2 months", true); }, { e: B });
    await caso("Vencida Outra", "NUNCA_TRABALHOU", undefined, { e: B });
    // O nome da vencida também está no evento de outra pessoa (quem entrou no lugar dela).
    await evento(xara, B, "PRESTADOR_ATUALIZADO", { antes: { nome: "Cadastro Vencido Sintética" } });
    await c3.query("SET session_replication_role = origin");

    const total = (d: string) => [...esperado.values()].filter((x) => x === d).length;
    const decisoes = () => Object.fromEntries(["NO_PRAZO", "ESCALADO", "CONVITE_ABERTO", "NO_APLICATIVO", "NUNCA_TRABALHOU", "TRABALHOU"].map((d) => [d, total(d)]));
    const TABELAS = ["prestadores", "festa_vagas", "festa_designacoes", "festa_equipe_eventos", "festa_vaga_reservas", "festa_vaga_ofertas", "festa_vaga_aceites", "festa_equipe_convite_eventos", "equipe_app_links", "equipe_app_eventos", "equipe_pessoa_vinculos"];
    const retrato = async () => Object.fromEntries(await Promise.all(TABELAS.map(async (x) => [x, (await um(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM ${x} t`)).h])));
    const cadastro = (p: string) => um("SELECT nome, telefone, funcoes, valor_padrao_centavos AS valor, ativo FROM prestadores WHERE id = $1", [p]);
    const modelo = process.env.KIDMAIS_POSTGRES_MODELO;
    assert.ok(modelo === "183" || modelo === "185", `modelo pedido: ${modelo}`);
    const instalada = await leitura(limpezaInstalada);
    assert.equal(instalada, modelo === "185", "o banco é o do modelo pedido");

    await t.test("só contar: os números certos e nada escrito", async () => {
      const antes = await retrato();
      const r = (await rodar("contar"))!;
      assert.deepEqual(r.decisoes, decisoes());
      assert.deepEqual([r.analisados, r.empresas, r.falhas, r.continuar], [[...esperado.values()].filter((x) => x !== null).length, 2, 0, null]);
      assert.deepEqual(await retrato(), antes, "contar não escreve");
      // Em pedaços: para no teto, diz de onde continuar e a soma é a mesma.
      let inicio: string | null = null, soma = 0, voltas = 0;
      do { const p: Resumo = (await rodar("contar", { inicio, lote: 3, maxLotes: 2 }))!; soma += p.analisados; inicio = p.continuar; voltas++; } while (inicio);
      assert.equal(soma, r.analisados); assert.ok(voltas > 2);
    });

    if (!instalada) {
      await t.test("sem a 185: apagar não faz nada", async () => {
        const antes = await retrato();
        assert.equal(await rodar("apagar"), null);
        assert.deepEqual(await retrato(), antes);
      });
      return;
    }

    await t.test("185 com o CHECK trocado ou não validado: apagar não faz nada", async () => {
      const def = (await um("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'kidmais185_eventos_autor_check'")).d as string, antes = await retrato();
      const trocar = (novo: string) => c3.query(`ALTER TABLE festa_equipe_eventos DROP CONSTRAINT kidmais185_eventos_autor_check, ADD CONSTRAINT kidmais185_eventos_autor_check ${novo}`);
      for (const ruim of ["CHECK (tipo <> '')", `${def} NOT VALID`]) {
        await trocar(ruim);
        try { assert.equal(await rodar("apagar"), null, ruim); assert.deepEqual(await retrato(), antes); } finally { await trocar(def); }
      }
      assert.equal(await leitura(limpezaInstalada), true);
      // A definição não depende de como a conexão escreve os identificadores.
      await c1.query("SET quote_all_identifiers = on");
      try {
        assert.equal(await leitura(limpezaInstalada), true);
        await trocar("CHECK (tipo <> '')");
        try { assert.equal(await leitura(limpezaInstalada), false); } finally { await trocar(def); }
      } finally { await c1.query("RESET quote_all_identifiers"); }
      // Trocado depois da conferência do ciclo e antes da pessoa: a transação dela confere de novo e não muda nada.
      const trocada: Transacao = async (fn) => { await trocar("CHECK (tipo <> '')"); return porTransacao(c1)(fn); };
      const anterior = (await um("SELECT max(id::text) AS i FROM prestadores WHERE id < $1::uuid", [antiga])).i as string | null;
      try {
        const r = (await processarLimpeza({ modo: "apagar", transacao: trocada, leitura, inicio: anterior, lote: 1, maxLotes: 1 }))!;
        assert.deepEqual([r.analisados, r.decisoes.TRABALHOU, r.falhas, r.codigosFalha], [1, 0, 1, ["MIGRATION_AUSENTE"]]);
        assert.deepEqual(await retrato(), antes);
      } finally { await trocar(def); }
    });

    const so = async (p: string, transacao = porTransacao(c1)) => { // só esta pessoa: começa logo antes dela
      const anterior = (await um("SELECT max(id::text) AS i FROM prestadores WHERE id < $1::uuid", [p])).i as string | null;
      return processarLimpeza({ modo: "apagar", transacao, leitura, inicio: anterior, lote: 1, maxLotes: 1 });
    };
    const pid1 = Number((await c1.query("SELECT pg_backend_pid() AS p")).rows[0].p);
    const esperando = async () => { for (let i = 0; i < 400; i++) { if ((await um("SELECT cardinality(pg_blocking_pids($1)) > 0 AS b", [pid1])).b) return; await new Promise((f) => setTimeout(f, 10)); } throw new Error("a rotina não esperou"); };

    await t.test("corrida: quem é escalada enquanto a rotina esperava fica", async () => {
      const corrida = vencida;
      await c3.query("SET session_replication_role = replica");
      const v = await vaga(A, "-15 days"), alheia = await escalar(corrida, await vaga(A, "20 months"), "21 months", true);
      await c3.query("SET session_replication_role = origin");
      const vagaDela = (await um("SELECT vaga_id AS v FROM festa_designacoes WHERE id = $1", [alheia])).v;
      // O painel escala a pessoa com a vaga antiga dela presa: a rotina já tinha decidido apagar, espera e decide de novo.
      await c2.query("BEGIN"); await c2.query("SELECT 1 FROM festa_vagas WHERE id = $1 FOR UPDATE", [vagaDela]);
      const rotina = so(corrida); await esperando();
      await c2.query("INSERT INTO festa_designacoes (empresa_id, vaga_id, prestador_id, criada_por) VALUES ($1, $2, $3, $4)", [A, v.vaga, corrida, dono]);
      await c2.query("COMMIT");
      // Escala nova também é convite novo: volta para o prazo.
      const r = (await rotina)!;
      assert.deepEqual([r.analisados, r.decisoes.NO_PRAZO, r.falhas], [1, 1, 0]);
      assert.equal((await cadastro(corrida)).nome, "Cadastro Vencido Sintética");
      await c2.query("DELETE FROM festa_designacoes WHERE vaga_id = $1", [v.vaga]);
    });

    await t.test("apagar: sai quem venceu, nas duas empresas; o resto não muda; repetir não faz nada", async () => {
      const linha = (p: string) => um("SELECT p::text AS t FROM prestadores p WHERE id = $1", [p]);
      const ficam = [...esperado].filter(([, d]) => d !== "TRABALHOU" && d !== "NUNCA_TRABALHOU").map(([p]) => p), saem = [...esperado.keys()].filter((p) => !ficam.includes(p));
      const antes = await Promise.all(ficam.map(linha));
      const escalas = (await um("SELECT md5(string_agg(id::text || prestador_id || coalesce(valor_centavos, -1) || inicio_vigencia || coalesce(fim_vigencia::text, '-'), '|' ORDER BY id)) AS h FROM festa_designacoes")).h;
      // Um cadastro preso por mais que a espera de 5 s: conta como falha, pelo código, não muda e não impede os outros. A rodada seguinte tira.
      await c2.query("BEGIN"); await c2.query("SELECT 1 FROM prestadores WHERE id = $1 FOR UPDATE", [comLink]);
      const r = (await rodar("apagar"))!;
      await c2.query("ROLLBACK");
      assert.deepEqual([r.decisoes, r.falhas, r.codigosFalha, r.empresas], [{ ...decisoes(), NUNCA_TRABALHOU: total("NUNCA_TRABALHOU") - 1 }, 1, ["55P03"], 2]);
      assert.equal((await cadastro(comLink)).nome, "Link Vencido Sintética");
      const segunda = (await rodar("apagar"))!;
      assert.deepEqual([segunda.decisoes.NUNCA_TRABALHOU, segunda.decisoes.TRABALHOU, segunda.falhas], [1, 0, 0]);
      for (const p of saem) assert.deepEqual(await cadastro(p), { nome: "Profissional removido", telefone: null, funcoes: [], valor: null, ativo: false }, nomeDe.get(p));
      assert.deepEqual(await Promise.all(ficam.map(linha)), antes, "quem fica não muda em nada");
      // Nenhum nome de quem saiu nos históricos da empresa dela; a xará da outra empresa continua com o dela.
      for (const p of saem) assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_eventos WHERE empresa_id = $1 AND dados::text LIKE '%' || $2 || '%'", [empresaDe.get(p), nomeDe.get(p)])).n), 0, nomeDe.get(p));
      assert.equal(Number((await um("SELECT count(*) AS n FROM festa_equipe_eventos WHERE empresa_id = $1 AND dados::text LIKE '%Cadastro Vencido%'", [B])).n), 2);
      assert.equal((await cadastro(xara)).nome, "Cadastro Vencido Sintética");
      assert.equal((await um("SELECT md5(string_agg(id::text || prestador_id || coalesce(valor_centavos, -1) || inicio_vigencia || coalesce(fim_vigencia::text, '-'), '|' ORDER BY id)) AS h FROM festa_designacoes")).h, escalas, "escalas e valores continuam");
      // Um evento por pessoa, sem autor, com a origem e a regra; o único tipo de evento sem autor.
      const eventos = (await c3.query("SELECT prestador_id AS p, tipo, empresa_id AS e, dados->'remocao' AS r FROM festa_equipe_eventos WHERE usuario_id IS NULL")).rows;
      assert.deepEqual(eventos.map((x) => x.p).sort(), [...saem].sort());
      for (const x of eventos) assert.deepEqual([x.tipo, x.e, x.r], ["PRESTADOR_ATUALIZADO", empresaDe.get(x.p), { nomeFicaAte: null, origem: "PRAZO", regra: esperado.get(x.p) }]);
      // Link nunca usado: encerrado pelo sistema. Reserva de festa terminada: fica na lista, sem o nome.
      assert.deepEqual(await um("SELECT motivo_fim AS m, encerrado_por AS por FROM equipe_app_links WHERE prestador_id = $1", [comLink]), { m: "PROFISSIONAL_INATIVADO", por: null });
      assert.deepEqual(await um("SELECT origem AS o, usuario_id AS u FROM equipe_app_eventos WHERE prestador_id = $1 AND tipo = 'LINK_ENCERRADO'", [comLink]), { o: "SISTEMA", u: null });
      assert.equal((await um("SELECT removida_em AS r FROM festa_vaga_reservas WHERE id = $1", [reservaPassada])).r, null); assert.ok(saem.includes(comReserva));
      assert.ok(saem.includes(pedido) && saem.includes(antiga) && !saem.includes(pronta));

      const depois = await retrato(), outra = (await rodar("apagar"))!;
      assert.deepEqual([outra.decisoes.NUNCA_TRABALHOU, outra.decisoes.TRABALHOU, outra.falhas, outra.analisados], [0, 0, 0, r.analisados - saem.length]);
      assert.deepEqual(await retrato(), depois, "sem ninguém vencido, a rodada não escreve nada");
    });

    const semGuardas = async <T,>(fn: () => Promise<T>) => { await c3.query("SET session_replication_role = replica"); try { return await fn(); } finally { await c3.query("SET session_replication_role = origin"); } };
    await t.test("corrida: a remarcação publicada enquanto a rotina decide protege a reserva, sem convite nenhum", async () => {
      const { p, contrato, nova } = await semGuardas(async () => {
        const p = await pessoa(A, "Remarcada Sintética"), v = await vaga(A, "30 days"); await reservar(p, v);
        const contrato = (await um("SELECT contrato_id AS c FROM festas WHERE id = $1", [v.festa])).c as string;
        const data = (await um("SELECT to_char(now() + interval '40 days', 'YYYY-MM-DD') AS d")).d;
        const nova = await id(`INSERT INTO contrato_versoes (contrato_id, numero_versao, status, snapshot, snapshot_hash, assinado_em, documento_template_versao, documento_pdf_hash, aceite_metodo)
          VALUES ($1, 2, 'ASSINADA', $2::jsonb, $3, now(), 1, $4, 'OTP') RETURNING id`, [contrato, JSON.stringify({ evento: { data, horarioInicio: "", horarioFim: "" } }), hex(), hex()]);
        return { p, contrato, nova };
      });
      // Quem publica prende o fluxo do contrato (fluxo-publico.ts): a rotina, que já tinha decidido apagar, espera e decide pela versão nova.
      const antiga = (await um("SELECT versao_vigente_id AS v FROM contrato_fluxos WHERE contrato_id = $1", [contrato])).v;
      await c2.query("BEGIN"); await c2.query("SET LOCAL session_replication_role = replica"); await c2.query("SELECT 1 FROM contrato_fluxos WHERE contrato_id = $1 FOR UPDATE", [contrato]);
      const rotina = so(p); await esperando();
      await c2.query("UPDATE contrato_fluxos SET versao_vigente_id = $2 WHERE contrato_id = $1", [contrato, nova]);
      await c2.query("COMMIT");
      const r = (await rotina)!;
      assert.deepEqual([r.analisados, r.decisoes.CONVITE_ABERTO, r.falhas], [1, 1, 0]);
      assert.equal((await cadastro(p)).nome, "Remarcada Sintética");
      await semGuardas(() => c3.query("UPDATE contrato_fluxos SET versao_vigente_id = $2 WHERE contrato_id = $1", [contrato, antiga]));
      assert.equal((await so(p))!.decisoes.NUNCA_TRABALHOU, 1, "sem a remarcação, sai");
    });

    await t.test("corrida: convite em outra vaga enquanto a rotina esperava pelo cadastro recomeça, sem travar fora de ordem", async () => {
      const { p, v } = await semGuardas(async () => { const p = await pessoa(A, "Convidada Sintética", "8 years"); await trabalhou(p, A, "6 years"); return { p, v: await vaga(A, "1 day") }; });
      let vezes = 0;
      const contada: Transacao = (fn) => { vezes++; return porTransacao(c1)(fn); };
      await c2.query("BEGIN"); await c2.query("SELECT 1 FROM prestadores WHERE id = $1 FOR SHARE", [p]);
      const rotina = so(p, contada); await esperando();
      const oferta = await semGuardas(() => ofertar(p, v, { criada: "1 hour", estado: "ABERTA" }));
      // Outra pessoa segura a vaga nova: se a rotina a pedisse já com o cadastro preso, esperaria com ele na mão.
      await c3.query("BEGIN"); await c3.query("SELECT 1 FROM festa_vagas WHERE id = $1 FOR UPDATE", [v.vaga]);
      await c2.query("COMMIT");
      for (let i = 0; vezes < 2 && i < 400; i++) await new Promise((f) => setTimeout(f, 10));
      await esperando();
      await c2.query("BEGIN"); await c2.query("SELECT 1 FROM prestadores WHERE id = $1 FOR UPDATE NOWAIT", [p]); await c2.query("COMMIT");
      await c3.query("COMMIT");
      const r = (await rotina)!;
      assert.deepEqual([vezes, r.decisoes.TRABALHOU, r.falhas], [2, 1, 0]);
      assert.equal((await um("SELECT estado AS e FROM festa_vaga_ofertas WHERE id = $1", [oferta])).e, "REVOGADA");
      assert.equal((await cadastro(p)).nome, "Profissional removido");
    });
  } finally {
    for (const c of [c1, c2, c3]) await encerrarDescartavel(c);
  }
});
