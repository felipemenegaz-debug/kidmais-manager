import assert from "node:assert/strict";
import test from "node:test";

import { conferenciaRecente, VALIDADE_CONFERENCIA_MS } from "./conferencia-recente.ts";
import { avaliarProntidao } from "./status.ts";

/** Conferência que só termina quando o teste manda; `pendentes` fica na ordem das chamadas. */
function montar() {
  const relogio = { ms: 1_000 };
  const pendentes: Array<{ passar: () => void; falhar: (erro: unknown) => void }> = [];
  const conferir = conferenciaRecente(
    () => new Promise<void>((passar, falhar) => { pendentes.push({ passar, falhar }); }),
    () => relogio.ms,
  );
  /** Chamada que faz a conferência e passa na hora. */
  const conferirComSucesso = async () => {
    const antes = pendentes.length;
    const chamada = conferir();
    assert.equal(pendentes.length, antes + 1, "a conferência foi refeita");
    pendentes[antes].passar();
    await chamada;
  };
  /** Chamada atendida pelo sucesso guardado. */
  const usarGuardado = async () => {
    const antes = pendentes.length;
    const chamada = conferir();
    assert.equal(pendentes.length, antes, "a conferência não foi refeita");
    await chamada;
  };
  return { relogio, pendentes, conferir, conferirComSucesso, usarGuardado };
}

test("validade é de 5 minutos", () => {
  assert.equal(VALIDADE_CONFERENCIA_MS, 300_000);
});

test("sucesso vale até o último instante do prazo e vence na borda exata", async () => {
  const { relogio, conferirComSucesso, usarGuardado } = montar();
  await conferirComSucesso();
  await usarGuardado();
  relogio.ms = 1_000 + VALIDADE_CONFERENCIA_MS - 1;
  await usarGuardado();
  relogio.ms = 1_000 + VALIDADE_CONFERENCIA_MS;
  await conferirComSucesso();
  // Usar o guardado não renova; a conferência refeita, sim.
  relogio.ms += VALIDADE_CONFERENCIA_MS - 1;
  await usarGuardado();
  relogio.ms += 1;
  await conferirComSucesso();
});

test("falha é repassada igual e não fica guardada", async () => {
  const { pendentes, conferir, conferirComSucesso, usarGuardado } = montar();
  for (let i = 0; i < 2; i++) {
    const erro = new Error(`falha ${i}`);
    const chamada = conferir();
    assert.equal(pendentes.length, i + 1, "cada chamada confere de novo depois da falha");
    pendentes[i].falhar(erro);
    await assert.rejects(chamada, (e) => e === erro);
  }
  await conferirComSucesso();
  await usarGuardado();
});

test("falha ao renovar recusa; o sucesso vencido não volta a valer", async () => {
  const { relogio, pendentes, conferir, conferirComSucesso } = montar();
  await conferirComSucesso();
  relogio.ms += VALIDADE_CONFERENCIA_MS;
  const erro = new Error("estrutura alterada");
  const chamada = conferir();
  assert.equal(pendentes.length, 2, "vencido, confere de novo");
  pendentes[1].falhar(erro);
  await assert.rejects(chamada, (e) => e === erro);
  await conferirComSucesso();
});

test("prazo conta do início da conferência, não do fim", async () => {
  const { relogio, pendentes, conferir, conferirComSucesso, usarGuardado } = montar();
  const chamada = conferir();
  relogio.ms += 20_000;
  pendentes[0].passar();
  await chamada;
  relogio.ms = 1_000 + VALIDADE_CONFERENCIA_MS - 1;
  await usarGuardado();
  relogio.ms += 1;
  await conferirComSucesso();
});

test("simultâneas são independentes: a travada não prende a outra nem o sucesso dela", async () => {
  const { pendentes, conferir, usarGuardado } = montar();
  const travada = conferir();
  const outra = conferir();
  assert.equal(pendentes.length, 2, "cada chamada faz a própria conferência");
  pendentes[1].passar();
  await outra;
  await usarGuardado();
  const erro = new Error("consulta cancelada");
  pendentes[0].falhar(erro);
  await assert.rejects(travada, (e) => e === erro);
});

test("sucesso antigo que termina depois não encurta nem estica o prazo do mais novo", async () => {
  const { relogio, pendentes, conferir, conferirComSucesso, usarGuardado } = montar();
  const antiga = conferir();
  relogio.ms = 61_000;
  const nova = conferir();
  assert.equal(pendentes.length, 2, "cada chamada faz a própria conferência");
  pendentes[1].passar();
  await nova;
  relogio.ms = 100_000;
  pendentes[0].passar();
  await antiga;
  relogio.ms = 61_000 + VALIDADE_CONFERENCIA_MS - 1;
  await usarGuardado();
  relogio.ms += 1;
  await conferirComSucesso();
});

test("sucesso que demorou mais que o prazo já nasce vencido", async () => {
  const { relogio, pendentes, conferir, conferirComSucesso } = montar();
  const chamada = conferir();
  relogio.ms += VALIDADE_CONFERENCIA_MS;
  pendentes[0].passar();
  await chamada;
  await conferirComSucesso();
});

test("banco caído deixa indisponível mesmo com sucesso guardado", async () => {
  let conferencias = 0;
  let bancoDePe = true;
  const validarFesta = conferenciaRecente(async () => { conferencias++; }, () => 0);
  const avaliar = () => avaliarProntidao({
    verificarDatabase: async () => {
      if (!bancoDePe) throw new Error("conexão recusada");
      return true;
    },
    validarFesta,
    validarOtp: () => ({ provider: "whatsapp_cloud", status: "ready" }),
  });

  assert.equal((await avaliar()).disponivel, true);
  bancoDePe = false;
  const caido = await avaliar();
  assert.equal(caido.disponivel, false, "a rota responde 503");
  assert.deepEqual(caido.componentes.database, { status: "failed", codigo: "DATABASE_CONNECTION_FAILED" });
  assert.deepEqual(caido.componentes.festa, { status: "failed", codigo: "FESTA_DATABASE_UNAVAILABLE" });
  bancoDePe = true;
  assert.equal((await avaliar()).disponivel, true);
  assert.equal(conferencias, 1);
});
