import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { agendarConsulta, ESPERA_TROCA_DE_MES_MS } from "./consulta-adiada.ts";

/** Relógio manual: as esperas só disparam quando o teste avança o tempo. */
function relogioManual() {
  let agora = 0;
  let proximoId = 0;
  const pendentes = new Map<number, { quando: number; fn: () => void }>();
  return {
    setTimeout(fn: () => void, ms: number) {
      proximoId += 1;
      pendentes.set(proximoId, { quando: agora + ms, fn });
      return proximoId;
    },
    clearTimeout(id: unknown) {
      pendentes.delete(id as number);
    },
    avancar(ms: number) {
      agora += ms;
      for (const [id, item] of [...pendentes]) {
        if (item.quando <= agora) {
          pendentes.delete(id);
          item.fn();
        }
      }
    },
  };
}

/** Busca falsa: cada pedido fica pendente até o teste responder; o aborto rejeita como o fetch. */
function buscaFalsa() {
  const pedidos: Array<{ mes: number; signal: AbortSignal; responder(v: string): void }> = [];
  const buscar = (mes: number) => (signal: AbortSignal) => new Promise<string>((resolve, reject) => {
    pedidos.push({ mes, signal, responder: resolve });
    signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  });
  return { pedidos, buscar };
}

function tela() {
  const eventos: string[] = [];
  return {
    eventos,
    retornos: (esperaMs: number) => ({
      esperaMs,
      aoResultado: (v: string) => eventos.push(`resultado:${v}`),
      aoErro: (f: unknown) => eventos.push(`erro:${String(f)}`),
      aoFim: () => eventos.push("fim"),
    }),
  };
}

test("troca rápida de mês: só o último mês é consultado depois da espera", async () => {
  const relogio = relogioManual();
  const { pedidos, buscar } = buscaFalsa();
  const { eventos, retornos } = tela();
  let cancelar = agendarConsulta(buscar(1), retornos(ESPERA_TROCA_DE_MES_MS), relogio);
  relogio.avancar(100);
  cancelar();
  cancelar = agendarConsulta(buscar(2), retornos(ESPERA_TROCA_DE_MES_MS), relogio);
  relogio.avancar(299);
  assert.equal(pedidos.length, 0, "antes dos 300 ms nada sai");
  relogio.avancar(1);
  assert.deepEqual(pedidos.map((p) => p.mes), [2]);
  pedidos[0].responder("mes2");
  await setImmediate();
  assert.deepEqual(eventos, ["resultado:mes2", "fim"]);
  cancelar();
});

test("pedido em andamento é abortado; a resposta dele não atualiza nem encerra o carregando do novo", async () => {
  const relogio = relogioManual();
  const { pedidos, buscar } = buscaFalsa();
  const { eventos, retornos } = tela();
  // Primeira carga: sem espera.
  const cancelarPrimeiro = agendarConsulta(buscar(1), retornos(0), relogio);
  relogio.avancar(0);
  assert.equal(pedidos.length, 1);
  cancelarPrimeiro();
  assert.equal(pedidos[0].signal.aborted, true, "o fetch anterior recebe o aborto");
  const cancelarSegundo = agendarConsulta(buscar(2), retornos(ESPERA_TROCA_DE_MES_MS), relogio);
  await setImmediate();
  assert.deepEqual(eventos, [], "aborto não vira erro nem tira o carregando");
  pedidos[0].responder("atrasada");
  relogio.avancar(ESPERA_TROCA_DE_MES_MS);
  pedidos[1].responder("mes2");
  await setImmediate();
  assert.deepEqual(eventos, ["resultado:mes2", "fim"]);
  cancelarSegundo();
});

test("erro real do último pedido aparece normalmente", async () => {
  const relogio = relogioManual();
  const { eventos, retornos } = tela();
  agendarConsulta(async () => { throw new Error("falhou"); }, retornos(0), relogio);
  relogio.avancar(0);
  await setImmediate();
  assert.deepEqual(eventos, ["erro:Error: falhou", "fim"]);
});
