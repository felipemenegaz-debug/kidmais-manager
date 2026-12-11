import assert from "node:assert/strict";
import test from "node:test";
import type { DbExecutor } from "../db/contracts.ts";
import { MAX_LOTES_POR_CICLO, eliminarDocumento, processarRetencao, razaoDoPulo, type AlvoEliminacao, type Transacao } from "./eliminacao.ts";
import { ESPERA_CONTINUACAO_MS, ESPERA_MS, PRIMEIRA_ESPERA_MS, cicloRetencao, iniciarRetencao, retencaoLigada } from "./retencao-embutida.ts";

const erro157 = (message: string, code = "P0001") => Object.assign(new Error(message), { code });
const ALVO: AlvoEliminacao = { empresaId: "e1", documentoId: "d1", motivo: "RETENCAO_NAO_CONCLUIDA", escopo: "TUDO" };

/** Transação falsa: cada chamada da 157 consome a próxima resposta (id, null ou erro). */
type LinhaCandidato = { empresa_id: string; documento_id: string; concluida: boolean; atividade?: string };

function transacaoFalsa(respostas: Array<string | null | Error>, opcoes: { disponivel?: boolean; candidatos?: LinhaCandidato[]; recentes?: string[]; paginar?: boolean } = {}) {
  const chamadas: unknown[][] = [];
  const sqls: string[] = [];
  /** Revalidação da retenção, na ordem: [documento, "trava-doc" | "trava-imp" | "atividade:<dias>" | "funcao"]. */
  const passos: string[] = [];
  /** Parâmetros de cada leitura de candidatos: [dias, limite, atividade depois, documento depois]. */
  const lotes: unknown[][] = [];
  const tx = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("FOR UPDATE")) { passos.push(`${params[0]}:${sql.includes("ia_importacoes") ? "trava-imp" : "trava-doc"}`); return { rows: [] }; }
      if (sql.includes("AS recente")) { passos.push(`${params[0]}:atividade:${params[2]}`); return { rows: [{ recente: (opcoes.recentes ?? []).includes(String(params[0])) }] }; }
      // Candidatos primeiro: o SQL deles também cita to_regprocedure (condição da 158).
      if (sql.includes("kidmais_157_concluida")) {
        sqls.push(sql);
        lotes.push(params);
        if (!opcoes.paginar) return { rows: opcoes.candidatos ?? [] };
        // Como o banco: ordem (atividade, documento), depois da posição $3/$4, até $2 linhas.
        const [, limite, atividade, documento] = params as [number, number, string | null, string | null];
        const chave = (l: LinhaCandidato) => `${l.atividade}|${l.documento_id}`;
        const rows = [...(opcoes.candidatos ?? [])].sort((x, y) => chave(x).localeCompare(chave(y)))
          .filter((l) => atividade === null || chave(l) > `${atividade}|${documento}`).slice(0, limite);
        return { rows };
      }
      if (sql.includes("to_regprocedure")) return { rows: [{ ok: opcoes.disponivel ?? true }] };
      if (sql.includes("kidmais_157_eliminar_documento")) {
        chamadas.push(params);
        passos.push(`${params[1]}:funcao`);
        const r = respostas.shift();
        if (r instanceof Error) throw r;
        return { rows: [{ id: r ?? null }] };
      }
      throw new Error("SQL inesperado");
    },
  } as unknown as DbExecutor;
  const transacao: Transacao = (trabalho) => trabalho(tx);
  return { transacao, chamadas, sqls, passos, lotes };
}

test("razão do pulo: só P0001/P0002 da lista fechada; o resto não é pulo", () => {
  assert.equal(razaoDoPulo(erro157("Eliminação divergente em ia_extracoes (157).")), "CORRIDA");
  assert.equal(razaoDoPulo(erro157("ia_importacoes é somente inserção.")), "CORRIDA");
  assert.equal(razaoDoPulo(erro157("Leitura em andamento: documento ainda não pode ser eliminado (157).")), "LEITURA_EM_ANDAMENTO");
  assert.equal(razaoDoPulo(erro157("Importação em revisão: a retenção ainda não pode eliminar este documento (157).")), "REVISAO_EM_USO");
  assert.equal(razaoDoPulo(erro157("Importação concluída: o original fica com o contrato; só a pedido (157).")), "CONCLUIDA_NO_MEIO");
  assert.equal(razaoDoPulo(erro157("Retenção da leitura vale só para importação concluída (157).")), "CONCLUIDA_NO_MEIO");
  assert.equal(razaoDoPulo(erro157("Documento não encontrado nesta empresa (157).", "P0002")), "NAO_ENCONTRADO");
  assert.equal(razaoDoPulo(erro157("Leitura em andamento", "23505")), null, "outro SQLSTATE");
  assert.equal(razaoDoPulo(erro157("algo novo")), null);
  assert.equal(razaoDoPulo(null), null);
});

test("eliminar: corrida repete uma vez; na segunda, pula; recusa de estado pula; erro desconhecido sobe", async () => {
  const corrida = erro157("Eliminação divergente em ia_importacoes (157).");
  let f = transacaoFalsa([corrida, "elim-1"]);
  assert.deepEqual(await eliminarDocumento(f.transacao, ALVO), { tipo: "ELIMINADO", eliminacaoId: "elim-1" });
  assert.equal(f.chamadas.length, 2);
  f = transacaoFalsa([corrida, corrida]);
  assert.deepEqual(await eliminarDocumento(f.transacao, ALVO), { tipo: "PULADO", razao: "CORRIDA" });
  assert.equal(f.chamadas.length, 2, "só uma repetição");
  f = transacaoFalsa([erro157("Leitura em andamento: documento ainda não pode ser eliminado (157).")]);
  assert.deepEqual(await eliminarDocumento(f.transacao, ALVO), { tipo: "PULADO", razao: "LEITURA_EM_ANDAMENTO" });
  f = transacaoFalsa([null]);
  assert.deepEqual(await eliminarDocumento(f.transacao, ALVO), { tipo: "SEM_MUDANCA" });
  f = transacaoFalsa([erro157("falha qualquer", "XX000")]);
  await assert.rejects(eliminarDocumento(f.transacao, ALVO), /falha qualquer/);
});

test("eliminar: parâmetros na ordem da função, com protocolo do pedido", async () => {
  const f = transacaoFalsa(["elim-2"]);
  await eliminarDocumento(f.transacao, { ...ALVO, motivo: "PEDIDO" }, { pedidoRef: "PED-1", solicitadoPor: "u1" });
  assert.deepEqual(f.chamadas[0], ["e1", "d1", "PEDIDO", "TUDO", "PED-1", "u1"]);
});

test("ciclo: sem a 157 devolve null sem chamar nada; com candidatos conta cada resultado e falha não para o ciclo", async () => {
  assert.equal(await processarRetencao({ transacao: transacaoFalsa([], { disponivel: false }).transacao }), null);
  const f = transacaoFalsa(["elim-1", null, erro157("Importação em revisão: x"), erro157("boom", "XX000")], {
    candidatos: [
      { empresa_id: "e1", documento_id: "d1", concluida: false },
      { empresa_id: "e1", documento_id: "d2", concluida: true },
      { empresa_id: "e2", documento_id: "d3", concluida: false },
      { empresa_id: "e2", documento_id: "d4", concluida: false },
    ],
  });
  assert.deepEqual(await processarRetencao({ transacao: f.transacao }), { candidatos: 4, eliminados: 1, semMudanca: 1, pulados: 1, falhas: 1, codigosFalha: ["XX000"] });
  assert.deepEqual(f.chamadas.map((c) => c.slice(1, 4)), [
    ["d1", "RETENCAO_NAO_CONCLUIDA", "TUDO"], ["d2", "RETENCAO_LEITURA_CONCLUIDA", "LEITURA"],
    ["d3", "RETENCAO_NAO_CONCLUIDA", "TUDO"], ["d4", "RETENCAO_NAO_CONCLUIDA", "TUDO"],
  ]);
});

test("rotina embutida: desligada por padrão; ligada agenda 10 min e depois 24 h, com unref", async () => {
  assert.equal(retencaoLigada({}), false);
  assert.equal(retencaoLigada({ IMPORTACAO_RETENCAO_EMBUTIDA: "true" }), false);
  assert.equal(retencaoLigada({ IMPORTACAO_RETENCAO_EMBUTIDA: "on" }), true);
  const agendados: Array<{ fn: () => void; ms: number; unref: boolean }> = [];
  const logs: string[] = [];
  let ciclos = 0;
  const deps = {
    processar: async () => { ciclos++; return { candidatos: 0, eliminados: 0, semMudanca: 0, pulados: 0, falhas: 0, codigosFalha: [] }; },
    agendar: (fn: () => void, ms: number) => { const a = { fn, ms, unref: false }; agendados.push(a); return { unref: () => { a.unref = true; } }; },
    log: (m: string) => logs.push(m),
  };
  assert.equal(iniciarRetencao({}, deps), false);
  assert.equal(agendados.length, 0);
  assert.equal(iniciarRetencao({ IMPORTACAO_RETENCAO_EMBUTIDA: "on" }, deps), true);
  assert.deepEqual(agendados.map((a) => [a.ms, a.unref]), [[PRIMEIRA_ESPERA_MS, true]]);
  agendados[0].fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(ciclos, 1);
  assert.deepEqual(agendados.map((a) => a.ms), [PRIMEIRA_ESPERA_MS, ESPERA_MS], "o próximo só depois do ciclo");
});

test("ciclo da rotina: sem 157, contagens e erro sem vazar texto", async () => {
  const logs: string[] = [];
  const log = (m: string) => logs.push(m);
  assert.deepEqual(await cicloRetencao({ processar: async () => null, log }), { ok: true, continuar: null });
  assert.deepEqual(await cicloRetencao({ processar: async () => ({ candidatos: 3, eliminados: 2, semMudanca: 0, pulados: 1, falhas: 0, codigosFalha: [] }), log }), { ok: true, continuar: null });
  assert.deepEqual(await cicloRetencao({ processar: async () => ({ candidatos: 2, eliminados: 0, semMudanca: 0, pulados: 0, falhas: 2, codigosFalha: ["42501"] }), log }), { ok: true, continuar: null });
  assert.deepEqual(await cicloRetencao({ processar: async () => { throw new Error("senha=segredo cliente Fulano"); }, log }), { ok: false, continuar: null });
  assert.deepEqual(logs, [
    "[importação] Retenção sem a 157 no banco; nada eliminado.",
    "[importação] Retenção: 2 eliminado(s), 0 sem mudança, 1 pulado(s), 0 falha(s).",
    "[importação] Retenção: 0 eliminado(s), 0 sem mudança, 0 pulado(s), 2 falha(s) (SQLSTATE 42501).",
    "[importação] Ciclo da retenção falhou.",
  ]);
});

test("candidatos: com a 158 no banco, a concluída que guarda a leitura revisada (fora a substituicao) também entra", async () => {
  const { transacao, sqls } = transacaoFalsa([], { candidatos: [] });
  await processarRetencao({ transacao });
  const sql = sqls[0].replace(/\s+/g, " ");
  assert.ok(sql.includes("(SELECT to_regprocedure('public.kidmais_158_dados_eliminados(jsonb)') IS NOT NULL)"));
  assert.ok(sql.includes("i.eliminado_em IS NULL AND (i.dados - 'substituicao') <> '{}'::jsonb"));
});

test("r4 P2: retenção revalida a atividade sob trava, na transação da escrita; recente pula sem chamar a função; pedido não", async () => {
  let f = transacaoFalsa(["elim-1"], { recentes: ["d1"] });
  assert.deepEqual(await eliminarDocumento(f.transacao, ALVO), { tipo: "PULADO", razao: "ATIVIDADE_RECENTE" });
  assert.equal(f.chamadas.length, 0, "vínculo/atividade nova entre a escolha e a escrita: nada é eliminado");
  assert.deepEqual(f.passos, ["d1:trava-doc", "d1:trava-imp", "d1:atividade:30"]);
  f = transacaoFalsa(["elim-2"]);
  assert.deepEqual(await eliminarDocumento(f.transacao, { ...ALVO, motivo: "RETENCAO_LEITURA_CONCLUIDA", escopo: "LEITURA" }, {}, { dias: 45 }), { tipo: "ELIMINADO", eliminacaoId: "elim-2" });
  assert.deepEqual(f.passos, ["d1:trava-doc", "d1:trava-imp", "d1:atividade:45", "d1:funcao"], "trava e recálculo antes da função");
  f = transacaoFalsa(["elim-3"], { recentes: ["d1"] });
  assert.deepEqual(await eliminarDocumento(f.transacao, { ...ALVO, motivo: "PEDIDO" }, { pedidoRef: "PED-1" }), { tipo: "ELIMINADO", eliminacaoId: "elim-3" });
  assert.deepEqual(f.passos, ["d1:funcao"], "o pedido elimina na hora");
  f = transacaoFalsa(["elim-4", "elim-5"], { recentes: ["d2"], candidatos: [
    { empresa_id: "e1", documento_id: "d1", concluida: false }, { empresa_id: "e1", documento_id: "d2", concluida: true }] });
  assert.deepEqual(await processarRetencao({ transacao: f.transacao, dias: 31 }), { candidatos: 2, eliminados: 1, semMudanca: 0, pulados: 1, falhas: 0, codigosFalha: [] });
  assert.ok(f.passos.includes("d1:atividade:31") && f.passos.includes("d2:atividade:31"), "o ciclo usa a mesma janela da escolha");
});

test("P2 do recorte A4: com mais de 200 vencidos, o ciclo lê o lote seguinte depois do último lido, sem repetir o pulado", async () => {
  const atividade = (n: number) => `2026-10-01 00:00:${String(Math.floor(n / 10)).padStart(2, "0")}.${String(n % 10).padStart(6, "0")}+00`;
  const candidatos = Array.from({ length: 450 }, (_, n) => ({
    empresa_id: "e1", documento_id: `d${String(n).padStart(3, "0")}`, concluida: n % 2 === 1, atividade: atividade(n),
  }));
  // O 1º pula (revisão em uso) e o 2º falha: nenhum dos dois volta no mesmo ciclo.
  const respostas: Array<string | null | Error> = [erro157("Importação em revisão: x"), erro157("boom", "XX000"), ...Array.from({ length: 448 }, (_, n) => `elim-${n}`)];
  const f = transacaoFalsa(respostas, { candidatos, paginar: true });
  assert.deepEqual(await processarRetencao({ transacao: f.transacao }),
    { candidatos: 450, eliminados: 448, semMudanca: 0, pulados: 1, falhas: 1, codigosFalha: ["XX000"] });
  assert.equal(f.chamadas.length, 450, "cada documento uma vez");
  assert.equal(new Set(f.chamadas.map((c) => c[1])).size, 450);
  assert.deepEqual(f.lotes.map((p) => p.slice(1)), [
    [200, null, null],
    [200, atividade(199), "d199"],
    [200, atividade(399), "d399"],
  ], "3 lotes: 200 + 200 + 50, cada um depois do último lido");
  assert.ok(f.sqls[0].replace(/\s+/g, " ").includes("(c.atividade, c.documento_id) > ($3::timestamptz, $4::uuid)"));
  assert.ok(f.sqls[0].includes("ORDER BY c.atividade, c.documento_id"), "a paginação segue a mesma ordem");
});

test("P2 do recorte A4: o ciclo para no teto de lotes e num lote incompleto", async () => {
  const candidatos = Array.from({ length: 30 }, (_, n) => ({ empresa_id: "e1", documento_id: `d${String(n).padStart(2, "0")}`, concluida: false, atividade: `2026-10-01 00:00:${String(n).padStart(2, "0")}+00` }));
  let f = transacaoFalsa(Array.from({ length: 30 }, () => null), { candidatos, paginar: true });
  assert.deepEqual(await processarRetencao({ transacao: f.transacao, limite: 10, maxLotes: 2 }),
    { candidatos: 20, eliminados: 0, semMudanca: 20, pulados: 0, falhas: 0, codigosFalha: [], continuar: { atividade: candidatos[19].atividade, documentoId: "d19" } });
  assert.equal(f.lotes.length, 2, "teto: o resto fica para a continuação");
  f = transacaoFalsa(Array.from({ length: 30 }, () => null), { candidatos, paginar: true });
  assert.equal((await processarRetencao({ transacao: f.transacao, limite: 10 }))?.candidatos, 30);
  assert.equal(f.lotes.length, 4, "lote cheio pede o seguinte; o 4º vem vazio e encerra");
});

test("r1 P3: teto de lotes não passa de MAX_LOTES_POR_CICLO; limite 0 encerra sem erro", async () => {
  const candidatos = Array.from({ length: 60 }, (_, n) => ({ empresa_id: "e1", documento_id: `d${String(n).padStart(2, "0")}`, concluida: false, atividade: `2026-10-01 00:00:${String(n).padStart(2, "0")}+00` }));
  let f = transacaoFalsa(Array.from({ length: 60 }, () => null), { candidatos, paginar: true });
  assert.equal((await processarRetencao({ transacao: f.transacao, limite: 1, maxLotes: MAX_LOTES_POR_CICLO + 1 }))?.candidatos, MAX_LOTES_POR_CICLO);
  assert.equal(f.lotes.length, MAX_LOTES_POR_CICLO);
  f = transacaoFalsa([], { candidatos, paginar: true });
  assert.deepEqual(await processarRetencao({ transacao: f.transacao, limite: 0 }), { candidatos: 0, eliminados: 0, semMudanca: 0, pulados: 0, falhas: 0, codigosFalha: [] });
  assert.equal(f.lotes.length, 1);
});

test("r2 P2 do recorte A4: no teto com falhas persistentes no começo, a continuação retoma de onde parou e chega ao fim", async () => {
  const candidatos = Array.from({ length: 30 }, (_, n) => ({ empresa_id: "e1", documento_id: `d${String(n).padStart(2, "0")}`, concluida: false, atividade: `2026-10-01 00:00:${String(n).padStart(2, "0")}+00` }));
  const falhas = Array.from({ length: 20 }, () => erro157("boom", "XX000"));
  const f = transacaoFalsa([...falhas, ...Array.from({ length: 10 }, (_, n) => `elim-${n}`)], { candidatos, paginar: true });
  const r1 = await processarRetencao({ transacao: f.transacao, limite: 10, maxLotes: 2 });
  assert.deepEqual(r1, { candidatos: 20, eliminados: 0, semMudanca: 0, pulados: 0, falhas: 20, codigosFalha: ["XX000"], continuar: { atividade: candidatos[19].atividade, documentoId: "d19" } });
  const r2 = await processarRetencao({ transacao: f.transacao, limite: 10, maxLotes: 2, inicio: r1?.continuar });
  assert.deepEqual(r2, { candidatos: 10, eliminados: 10, semMudanca: 0, pulados: 0, falhas: 0, codigosFalha: [] }, "chegou ao fim antes do teto: sem continuar");
  assert.deepEqual(f.lotes.map((p) => p.slice(1)), [[10, null, null], [10, candidatos[9].atividade, "d09"], [10, candidatos[19].atividade, "d19"], [10, candidatos[29].atividade, "d29"]], "o 4º lote vem vazio e encerra");
  assert.deepEqual(f.chamadas.slice(20).map((c) => c[1]), candidatos.slice(20).map((c) => c.documento_id), "d20..d29 eliminados mesmo com d00..d19 falhando");
});

test("r2 P2 do recorte A4: a rotina agenda a continuação em 15 min a partir da posição e volta ao diário do começo no fim", async () => {
  const agendados: Array<{ fn: () => void; ms: number }> = [];
  const inicios: unknown[] = [];
  const pos = { atividade: "2026-10-01 00:00:19+00", documentoId: "d19" };
  const respostas = [
    { candidatos: 20, eliminados: 0, semMudanca: 0, pulados: 0, falhas: 20, codigosFalha: ["XX000"], continuar: pos },
    { candidatos: 10, eliminados: 10, semMudanca: 0, pulados: 0, falhas: 0, codigosFalha: [] },
  ];
  const logs: string[] = [];
  iniciarRetencao({ IMPORTACAO_RETENCAO_EMBUTIDA: "on" }, {
    processar: async (inicio) => { inicios.push(inicio); return respostas.shift() ?? null; },
    agendar: (fn, ms) => { agendados.push({ fn, ms }); return {}; },
    log: (m) => logs.push(m),
  });
  const rodar = async (i: number) => { agendados[i].fn(); for (let k = 0; k < 3; k++) await new Promise((r) => setImmediate(r)); };
  await rodar(0);
  await rodar(1);
  assert.deepEqual(inicios, [null, pos], "a continuação começa depois da posição devolvida");
  assert.deepEqual(agendados.map((a) => a.ms), [PRIMEIRA_ESPERA_MS, ESPERA_CONTINUACAO_MS, ESPERA_MS]);
  assert.ok(logs.includes("[importação] Retenção chegou ao teto do ciclo; continua em 15 minutos de onde parou."));
  await rodar(2);
  assert.deepEqual(inicios, [null, pos, null], "o diário recomeça do início e retenta o que falhou");
});

test("r1 P3 da correção: teto 0 com início preenchido não devolve o próprio início em continuar", async () => {
  const f = transacaoFalsa([], { candidatos: [], paginar: true });
  const r = await processarRetencao({ transacao: f.transacao, limite: 10, maxLotes: 0, inicio: { atividade: "2026-10-01 00:00:00+00", documentoId: "d00" } });
  assert.deepEqual(r, { candidatos: 0, eliminados: 0, semMudanca: 0, pulados: 0, falhas: 0, codigosFalha: [] });
  assert.equal(f.lotes.length, 0);
});
