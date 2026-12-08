import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { readFileSync } from "node:fs";
import { agendarConsulta, esperaDaConsulta, ESPERA_TROCA_DE_MES_MS, mensagemDoServidor, mudaDeMes } from "./consulta-adiada.ts";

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

test("busca que ignora o aborto e responde DEPOIS da nova: só a nova chama aoResultado e aoFim", async () => {
  const relogio = relogioManual();
  const { eventos, retornos } = tela();
  const respostas: Array<(v: string) => void> = [];
  // Recebe o sinal mas resolve mesmo abortada (como um fetch que já tinha a resposta em mãos).
  const buscar = () => new Promise<string>((resolve) => { respostas.push(resolve); });
  const cancelarPrimeiro = agendarConsulta(buscar, retornos(0), relogio);
  relogio.avancar(0);
  cancelarPrimeiro();
  const cancelarSegundo = agendarConsulta(buscar, retornos(ESPERA_TROCA_DE_MES_MS), relogio);
  relogio.avancar(ESPERA_TROCA_DE_MES_MS);
  assert.equal(respostas.length, 2);
  respostas[1]("nova");
  await setImmediate();
  respostas[0]("antiga");
  await setImmediate();
  assert.deepEqual(eventos, ["resultado:nova", "fim"], "a resposta antiga, mesmo resolvida, não chega à tela");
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

test("espera derivada no efeito: qualquer troca só de mês espera 300 ms; primeira carga, empresa ou convidados, na hora", () => {
  const base = { ano: 2026, mes: 11, empresa: null, convidados: 30 };
  assert.equal(esperaDaConsulta(null, base), 0, "primeira carga");
  assert.equal(esperaDaConsulta(base, base), 0, "efeito repetido sem troca (StrictMode)");
  // Setas, "voltar ao mês atual" e datas próximas mudam só ano/mês: todas esperam.
  assert.equal(esperaDaConsulta(base, { ...base, mes: 0, ano: 2027 }), ESPERA_TROCA_DE_MES_MS);
  assert.equal(esperaDaConsulta(base, { ...base, mes: 5 }), ESPERA_TROCA_DE_MES_MS);
  assert.equal(esperaDaConsulta(base, { ...base, convidados: 40 }), 0);
  assert.equal(esperaDaConsulta(base, { ...base, empresa: "buffet-a", mes: 5 }), 0);
});

test("tela: a espera é derivada no efeito (cobre setas, voltar ao mês atual e datas próximas), sem marcador só nas setas", () => {
  const tela = readFileSync("components/disponibilidade/DisponibilidadePublica.tsx", "utf8");
  assert.match(tela, /const esperaMs = esperaDaConsulta\(ultimaConsulta\.current, atual\);/);
  assert.doesNotMatch(tela, /trocouDeMes/);
});

test("503 da agenda ocupada mostra a mensagem do servidor; códigos AGENDA_PUBLICA_ continuam; outros, a genérica", () => {
  const ocupada = "Muitas pessoas estão consultando a agenda agora. Tente novamente em alguns segundos.";
  assert.equal(mensagemDoServidor("DISPONIBILIDADE_OCUPADA", ocupada), ocupada);
  assert.equal(mensagemDoServidor("AGENDA_PUBLICA_SEM_CONTEXTO", "Agenda indisponível."), "Agenda indisponível.");
  assert.equal(mensagemDoServidor("ERRO_CONSULTA_DISPONIBILIDADE", "x"), null);
  assert.equal(mensagemDoServidor(undefined, undefined), null);
  const tela = readFileSync("components/disponibilidade/DisponibilidadePublica.tsx", "utf8");
  assert.match(tela, /throw new AgendaPublicaIndisponivel\(mensagemDoServidor\(json\?\.codigo, json\?\.erro\)\)/);
});

test("voltar ao mês atual já no mês atual não liga o carregando (não haveria consulta para desligá-lo)", () => {
  assert.equal(mudaDeMes({ ano: 2026, mes: 11 }, { ano: 2026, mes: 11 }), false);
  assert.equal(mudaDeMes({ ano: 2026, mes: 11 }, { ano: 2027, mes: 11 }), true);
  const tela = readFileSync("components/disponibilidade/DisponibilidadePublica.tsx", "utf8");
  const voltar = tela.slice(tela.lastIndexOf("<button", tela.indexOf('aria-label="Voltar ao mês atual"')), tela.indexOf('aria-label="Voltar ao mês atual"'));
  assert.match(voltar, /if \(mudaDeMes\(\{ ano, mes \}, \{ ano: hoje\.getFullYear\(\), mes: hoje\.getMonth\(\) \}\)\) \{\s*setCarregando\(true\);/);
  assert.equal((voltar.match(/setCarregando\(true\)/g) ?? []).length, 1);
});
