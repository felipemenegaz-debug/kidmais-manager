import test from "node:test";
import assert from "node:assert/strict";
import { ZodError } from "zod";
import { carregarModulo } from "../acessos/teste-carregador.ts";

/**
 * Rota pública do convite da equipe (M02-F2, r5, P3 do Astra): executada de verdade com dublês dos serviços, sem busca
 * por texto. Toda resposta do POST (ver, aceitar, recusar, erro de dados ou regra) sai com Cache-Control: no-store, pelo
 * helper json de lib/equipe/http.ts, que roda real aqui.
 */
class FestaError extends Error { status: number; constructor(m: string, status: number) { super(m); this.status = status; } }
class EquipeAvisos extends Error { avisos: unknown[]; constructor(avisos: unknown[]) { super("avisos"); this.avisos = avisos; } }

function rota(resposta: (corpo: unknown) => Promise<unknown>) {
  const pedidos: unknown[] = [];
  const dubles = {
    "http/admin-crm-api": { verificarOrigem: () => undefined, tokenAdmin: () => null },
    "http/limite-publico": { limitarPublico: async () => null },
    "acessos/http": { lerJson: async (r: { corpo: unknown }) => r.corpo },
    "equipe/service": { equipeLigada: () => true, FestaError, EquipeAvisos },
    "equipe/convites-publico": { responderConvitePublico: async (c: unknown) => { pedidos.push(c); return resposta(c); } },
    "log/rota": { rota: (_n: string, f: unknown) => f },
    "http/erros-do-servidor": { registrarFalhaDeServico: () => undefined },
    "log/registro": { registrar: () => undefined },
  };
  const m = carregarModulo("app/api/acesso/equipe/route.ts", dubles, new Map()) as { POST: (r: unknown) => Promise<Response> };
  return { POST: (corpo: unknown) => m.POST({ corpo, headers: new Headers() }), pedidos };
}

test("r5: POST da rota pública responde sempre com no-store (ver com dados, aceite, recusa, dados inválidos, regra)", async () => {
  const casos: Array<[string, (c: unknown) => Promise<unknown>, number]> = [
    ["ver com os detalhes", async () => ({ situacao: "ABERTA", buffet: "Buffet Sintético", valorCentavos: 18000 }), 200],
    ["aceitar", async () => ({ situacao: "ACEITA" }), 200],
    ["recusar", async () => ({ situacao: "RECUSADA" }), 200],
    ["dados inválidos", async () => { throw new ZodError([]); }, 400],
    ["regra do serviço", async () => { throw new FestaError("Convite encerrado.", 409); }, 409],
  ];
  for (const [nome, resposta, status] of casos) {
    const r = rota(resposta);
    const res = await r.POST({ acao: "ver", segredo: "x".repeat(43) });
    assert.equal(res.status, status, nome);
    assert.equal(res.headers.get("cache-control"), "no-store", `${nome}: no-store`);
    assert.equal(r.pedidos.length, 1, `${nome}: o serviço foi chamado`);
  }
});
