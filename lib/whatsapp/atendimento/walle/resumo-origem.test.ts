import test from "node:test";
import assert from "node:assert/strict";
import type { DbExecutor } from "../../../db/contracts.ts";
import { resumoDaConversa } from "./resumo.ts";

/**
 * Wall-e A1 r3 (Astra r2, achado 5): o resumo da conversa leva à tela a origem AUDIO_NAO_TRANSCRITO da passagem gravada,
 * e só esse valor conhecido; qualquer outro valor de `origem` no JSON gravado não passa adiante.
 */
const passagemBase = { motivo: "SEM_RESPOSTA_AUTOMATICA", motivos: ["SEM_RESPOSTA_AUTOMATICA"], em: "2026-11-30T12:00:00.000Z", coletado: {}, enviados: [], pendentes: [], ultimaMensagem: "" };
const comPassagem = (passagem: unknown): DbExecutor => ({
  query: async (sql: string) => {
    assert.match(sql, /FROM whatsapp_atendimento_conversas/, "só a leitura da conversa (contexto vazio)");
    return { rows: [{ contexto: {}, passagem }], rowCount: 1 };
  },
}) as unknown as DbExecutor;

test("Wall-e A1 r3: resumo da conversa leva só a origem conhecida da passagem", async () => {
  const audio = await resumoDaConversa(comPassagem({ ...passagemBase, origem: "AUDIO_NAO_TRANSCRITO" }), "e1", "staging", "c1");
  assert.equal(audio?.passagem?.origem, "AUDIO_NAO_TRANSCRITO", "origem de áudio chega à tela");

  const sem = await resumoDaConversa(comPassagem(passagemBase), "e1", "staging", "c1");
  assert.ok(sem?.passagem, "passagem sem origem continua no resumo");
  assert.equal(Object.hasOwn(sem.passagem, "origem"), false, "sem origem gravada, nenhuma origem no resumo");

  const estranha = await resumoDaConversa(comPassagem({ ...passagemBase, origem: "<script>outra</script>" }), "e1", "staging", "c1");
  assert.ok(estranha?.passagem, "passagem com origem desconhecida continua no resumo");
  assert.equal(Object.hasOwn(estranha.passagem, "origem"), false, "origem desconhecida não passa adiante");
});
