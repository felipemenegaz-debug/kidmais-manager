import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { conectarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { carregarAtendimento, cod } from "./harness-postgres.ts";
import type { DbExecutor } from "../../db/contracts.ts";

/**
 * 144 (LOCAL 29/11/2026, Wall-e A1 — áudio vira texto): três colunas nulas em whatsapp_atendimento_mensagens
 * (entrada_midia_tipo, entrada_midia_id, texto_origem), seis restrições e o gatilho que apaga o id da mídia fora de
 * PENDENTE. Pré, migration e pós no PostgreSQL descartável (postgres-descartavel, modelo "131", opt-in); reaplicação
 * recusada; linhas existentes intactas e sem backfill; restrições; gatilho; o down exige a confirmação, recusa com
 * tentativa ativa no registro, remove só o que a 144 criou e permite reaplicar. Dados sintéticos.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const [PRE, MIG, POS] = ["database/checks/20261129_144_precheck.sql", "database/migrations/20261129_144_whatsapp_audio_transcrito.sql", "database/checks/20261129_144_postcheck.sql"].map(ler);
const DOWN = ler("database/rollback/20261129_144_whatsapp_audio_transcrito_down.sql");

test("144: áudio transcrito — aplicar, reaplicar, restrições, gatilho do id fora da fila e down", { timeout: 120_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel();
  const q = (sql: string, v: unknown[] = []) => c.query(sql, v);
  const tx = c as unknown as DbExecutor;
  const falha = async (sql: string, v: unknown[], padrao: RegExp, rotulo: string) => {
    await assert.rejects(c.query(sql, v), (e: { message?: string }) => padrao.test(String(e.message)), rotulo);
    await c.query("ROLLBACK").catch(() => undefined);
  };
  try {
    const A = (await q(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet sintético 144', 'PROVISIONAMENTO') RETURNING id::text`, [cod("m144")])).rows[0].id as string;
    await q(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [A]);
    // Serviço REAL pelo harness (sem importar o pool da aplicação): a mesma detecção da 144 que a recepção e a tela usam.
    const { tem144 } = carregarAtendimento(A).servico;
    const conversa = (await q(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, ultima_entrada_em) VALUES ($1, 'staging', '5561900013701', clock_timestamp()) RETURNING id::text`, [A])).rows[0].id as string;
    const mensagem = async (direcao: string, texto: string | null, estado: string) => (await q(`INSERT INTO whatsapp_atendimento_mensagens (conversa_id, empresa_id, ambiente, externa_id, direcao, texto, estado, versao_conversa)
      VALUES ($1, $2, 'staging', $3, $4, $5, $6, 1) RETURNING id::text`, [conversa, A, direcao === "ENTRADA" ? cod("ext-") : null, direcao, texto, estado])).rows[0].id as string;
    const antiga = await mensagem("ENTRADA", "mensagem antiga", "PROCESSADA");
    assert.equal(await tem144(tx), false, "antes da 144");

    await q(PRE);
    await q(MIG);
    await q(POS);
    assert.equal(await tem144(tx), true);
    const funcao = MIG.match(/CREATE FUNCTION kidmais_144_midia_so_pendente\(\)[\s\S]+?\$f\$;/)?.[0];
    assert.ok(funcao);
    await q(funcao.replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION").replace(":= NULL", ":= NEW.entrada_midia_id"));
    await falha(POS, [], /144: forma divergente/, "postcheck recusa a função que preserva o id fora da fila");
    await q(funcao.replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION"));
    await q(POS);
    assert.deepEqual((await q("SELECT texto, estado, entrada_midia_tipo, entrada_midia_id, texto_origem FROM whatsapp_atendimento_mensagens WHERE id = $1", [antiga])).rows,
      [{ texto: "mensagem antiga", estado: "PROCESSADA", entrada_midia_tipo: null, entrada_midia_id: null, texto_origem: null }], "linha existente intacta, sem backfill");
    await falha(PRE, [], /144 já presente/, "precheck recusa a reaplicação");
    await falha(MIG, [], /144: já presente/, "a migration recusa a reaplicação");
    await q(POS);

    // Restrições.
    const pendente = await mensagem("ENTRADA", null, "PENDENTE");
    await falha("UPDATE whatsapp_atendimento_mensagens SET entrada_midia_tipo = 'VIDEO' WHERE id = $1", [pendente], /kidmais_144_entrada_midia_tipo/, "tipo fora da lista");
    await falha("UPDATE whatsapp_atendimento_mensagens SET entrada_midia_id = 'x' WHERE id = $1", [pendente], /kidmais_144_midia_id_exige_tipo/, "id sem tipo");
    await falha("UPDATE whatsapp_atendimento_mensagens SET entrada_midia_tipo = 'AUDIO', entrada_midia_id = '' WHERE id = $1", [pendente], /kidmais_144_entrada_midia_id/, "id vazio");
    await falha("UPDATE whatsapp_atendimento_mensagens SET entrada_midia_tipo = 'AUDIO', entrada_midia_id = repeat('a', 513) WHERE id = $1", [pendente], /kidmais_144_entrada_midia_id/, "id acima de 512");
    await falha("UPDATE whatsapp_atendimento_mensagens SET texto_origem = 'TRANSCRICAO_AUDIO' WHERE id = $1", [pendente], /kidmais_144_origem_exige_texto/, "origem sem texto");
    await falha("UPDATE whatsapp_atendimento_mensagens SET texto = 'oi', texto_origem = 'OUTRA' WHERE id = $1", [pendente], /kidmais_144_texto_origem/, "origem fora da lista");
    const saida = await mensagem("SAIDA", "resposta", "PENDENTE");
    await falha("UPDATE whatsapp_atendimento_mensagens SET entrada_midia_tipo = 'AUDIO' WHERE id = $1", [saida], /kidmais_144_midia_so_entrada/, "mídia em SAIDA");
    await falha("UPDATE whatsapp_atendimento_mensagens SET texto_origem = 'TRANSCRICAO_AUDIO' WHERE id = $1", [saida], /kidmais_144_midia_so_entrada/, "origem em SAIDA");

    // Gatilho: o id só vive em PENDENTE.
    await q("UPDATE whatsapp_atendimento_mensagens SET entrada_midia_tipo = 'AUDIO', entrada_midia_id = repeat('m', 512) WHERE id = $1", [pendente]);
    assert.equal((await q("SELECT length(entrada_midia_id) AS n FROM whatsapp_atendimento_mensagens WHERE id = $1", [pendente])).rows[0].n, 512, "PENDENTE guarda o id (512 caracteres)");
    const r = (await q("UPDATE whatsapp_atendimento_mensagens SET estado = 'PROCESSANDO' WHERE id = $1 RETURNING entrada_midia_tipo, entrada_midia_id", [pendente])).rows[0];
    assert.deepEqual(r, { entrada_midia_tipo: "AUDIO", entrada_midia_id: null }, "saiu da fila: o id some no mesmo UPDATE, o tipo fica");
    await q("UPDATE whatsapp_atendimento_mensagens SET estado = 'PENDENTE', entrada_midia_id = 'volta' WHERE id = $1", [pendente]);
    assert.equal((await q("SELECT entrada_midia_id FROM whatsapp_atendimento_mensagens WHERE id = $1", [pendente])).rows[0].entrada_midia_id, "volta");
    for (const estado of ["CANCELADA", "PROCESSADA", "FALHOU"]) {
      await q("UPDATE whatsapp_atendimento_mensagens SET estado = 'PENDENTE', entrada_midia_id = 'x' WHERE id = $1", [pendente]);
      await q("UPDATE whatsapp_atendimento_mensagens SET estado = $2 WHERE id = $1", [pendente, estado]);
      assert.equal((await q("SELECT entrada_midia_id FROM whatsapp_atendimento_mensagens WHERE id = $1", [pendente])).rows[0].entrada_midia_id, null, `id apagado em ${estado}`);
    }
    const jaProcessada = (await q(`INSERT INTO whatsapp_atendimento_mensagens (conversa_id, empresa_id, ambiente, externa_id, direcao, texto, estado, versao_conversa, entrada_midia_tipo, entrada_midia_id)
      VALUES ($1, $2, 'staging', $3, 'ENTRADA', NULL, 'PROCESSADA', 1, 'AUDIO', 'midia-x') RETURNING entrada_midia_id, entrada_midia_tipo`, [conversa, A, cod("ext-")])).rows[0];
    assert.deepEqual(jaProcessada, { entrada_midia_id: null, entrada_midia_tipo: "AUDIO" }, "entrada que já nasce fora da fila não guarda o id");
    await q("UPDATE whatsapp_atendimento_mensagens SET texto = 'texto transcrito', texto_origem = 'TRANSCRICAO_AUDIO' WHERE id = $1", [pendente]);

    // Down: confirmação; recusa com tentativa ativa no registro (quando a tabela existe); remove só o que a 144 criou.
    await falha(DOWN, [], /confirme com SET kidmais.rollback_144/, "down sem confirmação");
    assert.equal(await tem144(tx), true, "down recusado não mexe");
    const registro = (await q("SELECT to_regclass('public.operacao_migration_tentativas') IS NOT NULL AS ok")).rows[0].ok as boolean;
    t.diagnostic(`registro de migrations no modelo: ${registro ? "presente" : "ausente"}`);
    await q("SET kidmais.rollback_144 = 'descartar-marca-audio'");
    // Wall-e A1 r3 (Astra r2, P2): nota de voz sem texto ainda na fila (PENDENTE ou PROCESSANDO) faz o down recusar, mesmo
    // confirmado; um texto posterior na mesma conversa não muda isso. Encaminhada (PROCESSADA), o down passa.
    const nota = (await q(`INSERT INTO whatsapp_atendimento_mensagens (conversa_id, empresa_id, ambiente, externa_id, direcao, texto, estado, versao_conversa, entrada_midia_tipo, entrada_midia_id)
      VALUES ($1, $2, 'staging', $3, 'ENTRADA', NULL, 'PENDENTE', 1, 'AUDIO', 'midia-nota') RETURNING id::text`, [conversa, A, cod("ext-")])).rows[0].id as string;
    const textoPosterior = await mensagem("ENTRADA", "texto depois da nota", "PENDENTE");
    await falha(DOWN, [], /há entrada\(s\) de áudio sem texto em PENDENTE ou PROCESSANDO/, "down recusa com nota PENDENTE");
    assert.equal(await tem144(tx), true, "recusado: colunas intactas");
    assert.equal((await q("SELECT entrada_midia_id FROM whatsapp_atendimento_mensagens WHERE id = $1", [nota])).rows[0].entrada_midia_id, "midia-nota", "recusado: a nota guarda o id");
    await q("UPDATE whatsapp_atendimento_mensagens SET estado = 'PROCESSANDO' WHERE id = $1", [nota]);
    await falha(DOWN, [], /há entrada\(s\) de áudio sem texto em PENDENTE ou PROCESSANDO/, "down recusa com nota PROCESSANDO");
    assert.equal(await tem144(tx), true, "recusado: colunas intactas (PROCESSANDO)");
    await q("UPDATE whatsapp_atendimento_mensagens SET estado = 'PROCESSADA' WHERE id = ANY($1::uuid[])", [[nota, textoPosterior]]);
    await q(DOWN);
    await q("RESET kidmais.rollback_144");
    assert.equal(await tem144(tx), false, "down remove as colunas");
    assert.equal((await q("SELECT count(*)::int n FROM pg_constraint WHERE conname LIKE 'kidmais\\_144\\_%'")).rows[0].n, 0, "e as restrições");
    assert.equal((await q("SELECT count(*)::int n FROM pg_trigger WHERE tgname LIKE 'kidmais\\_144\\_%'")).rows[0].n, 0, "e o gatilho");
    assert.equal((await q("SELECT to_regprocedure('public.kidmais_144_midia_so_pendente()') IS NULL AS ok")).rows[0].ok, true, "e a função");
    assert.equal((await q("SELECT texto FROM whatsapp_atendimento_mensagens WHERE id = $1", [pendente])).rows[0].texto, "texto transcrito", "o texto transcrito fica como texto comum");
    await falha(POS, [], /função kidmais_144_midia_so_pendente\(\) ausente/, "postcheck acusa a ausência");
    await q(PRE);
    await q(MIG);
    await q(POS);
    assert.equal(await tem144(tx), true, "reaplicada depois do down");
  } finally {
    await c.end();
  }
});
