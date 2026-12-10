import { test } from "node:test";
import assert from "node:assert/strict";
import { avisoDescontoAgenda, descontoDoDia, promocoesNaLegenda } from "./desconto-tela.ts";
import type { PromocoesPublicas } from "../../lib/comercial/promocoes-pacote.ts";
import type { RegraDescontoDiaPublica } from "../../lib/comercial/descontos-dia.ts";
import type { DisponibilidadeDataPublica } from "../../lib/disponibilidade/services/models.ts";

const regra = (dia: number, percentual: number, extra: Partial<RegraDescontoDiaPublica> = {}): RegraDescontoDiaPublica => ({
  dia, percentual, titulo: `${percentual}% de desconto de segunda a quinta`, vigenciaInicio: "2026-01-01", vigenciaFim: null, configuracaoId: null, prioridade: 100, ...extra,
});
const kidmais = [1, 2, 3, 4].map((d) => regra(d, 15));

function dia(data: string, periodos: { status?: string; configuracaoId?: string | null; motivoComercial?: string | null; horarios?: { status?: string; pacotesVendaveis?: string[] }[] }[]): DisponibilidadeDataPublica {
  return {
    data,
    periodos: periodos.map((p, i) => ({ codigo: `P${i}`, status: p.status ?? "DISPONIVEL", configuracaoId: p.configuracaoId ?? `cfg${i}`, motivoComercial: p.motivoComercial ?? null,
      horarios: (p.horarios ?? []).map((h) => ({ status: h.status ?? "DISPONIVEL", ...(h.pacotesVendaveis ? { pacotesVendaveis: h.pacotesVendaveis } : {}) })) })),
  } as unknown as DisponibilidadeDataPublica;
}

// 2026-11-24 é terça; 2026-11-28 é sábado.
test("dia útil com o mesmo percentual em todos os pacotes mostra -15%", () => {
  const r = descontoDoDia({ a: kidmais, b: kidmais }, dia("2026-11-24", [{}, {}]));
  assert.equal(r?.selo, "-15%");
  assert.equal(r?.ate, false);
  assert.equal(r?.titulo, "15% de desconto no pacote nesta data");
  assert.equal(r?.regra, "15% de desconto de segunda a quinta");
});

test("sábado sem regra não mostra desconto", () => {
  assert.equal(descontoDoDia({ a: kidmais }, dia("2026-11-28", [{}])), null);
});

test("pacote sem desconto no dia vira 'até'", () => {
  const r = descontoDoDia({ a: kidmais, b: [] }, dia("2026-11-24", [{}]));
  assert.equal(r?.selo, "até 15%");
  assert.equal(r?.ate, true);
  assert.equal(r?.titulo, "Até 15% de desconto no pacote nesta data");
});

test("regra de um só horário conta apenas quando esse período está livre", () => {
  const soNoite = [regra(2, 20, { configuracaoId: "noite" })];
  assert.equal(descontoDoDia({ a: soNoite }, dia("2026-11-24", [{ configuracaoId: "tarde" }])), null);
  assert.equal(descontoDoDia({ a: soNoite }, dia("2026-11-24", [{ configuracaoId: "noite", status: "OCUPADO" }])), null);
  assert.equal(descontoDoDia({ a: soNoite }, dia("2026-11-24", [{ configuracaoId: "noite" }]))?.selo, "-20%");
  assert.equal(descontoDoDia({ a: soNoite }, dia("2026-11-24", [{ configuracaoId: "noite" }, { configuracaoId: "tarde" }]))?.selo, "até 20%");
});

test("período com bloqueio comercial não conta", () => {
  assert.equal(descontoDoDia({ a: kidmais }, dia("2026-11-24", [{ motivoComercial: "MINIMO" }])), null);
});

test("sem regras, sem dia ou sem período livre não mostra nada", () => {
  assert.equal(descontoDoDia(undefined, dia("2026-11-24", [{}])), null);
  assert.equal(descontoDoDia({}, dia("2026-11-24", [{}])), null);
  assert.equal(descontoDoDia({ a: kidmais }, undefined), null);
  assert.equal(descontoDoDia({ a: kidmais }, dia("2026-11-24", [])), null);
});

test("percentual acima de 100 é limitado", () => {
  assert.equal(descontoDoDia({ a: [regra(2, 150)] }, dia("2026-11-24", [{}]))?.selo, "-100%");
});

test("faixa da agenda junta as regras de todos os pacotes", () => {
  assert.equal(avisoDescontoAgenda({ a: kidmais, b: kidmais }, "2026-11-23"), "Economize 15% escolhendo de segunda a quinta.");
  assert.equal(avisoDescontoAgenda(undefined, "2026-11-23"), null);
  assert.equal(avisoDescontoAgenda({ a: [] }, "2026-11-23"), null);
  assert.equal(avisoDescontoAgenda({ a: [regra(2, 15, { vigenciaFim: "2026-11-01" })] }, "2026-11-23"), null);
});

// Fase 2 (154): promoção de pacote somada ao desconto do dia. 2026-12-08 é terça; 2026-12-11 é sexta.
const natal: PromocoesPublicas = {
  hoje: "2026-12-07",
  lista: [{ id: "n", nome: "Natal Kids", inicio: "2026-12-01", fim: "2026-12-31", percentual: 10, dias: [], base: "festa" }],
};

test("promoção soma ao dia (15% + 10% = 25%) e aparece como origem própria", () => {
  const r = descontoDoDia({ a: kidmais }, dia("2026-12-08", [{}]), natal);
  assert.equal(r?.selo, "-25%");
  assert.equal(r?.titulo, "25% de desconto no pacote nesta data");
  assert.equal(r?.promocao?.nome, "Natal Kids");
  assert.deepEqual(r?.origens, ["15% de desconto de segunda a quinta", "Natal Kids: 10% para festas de 01/12 a 31/12"]);
  assert.deepEqual(promocoesNaLegenda([r, null]), ["Natal Kids"]);
});

test("promoção sozinha (sexta sem regra do dia, ou empresa sem regras) e fora do período", () => {
  const sexta = descontoDoDia({ a: kidmais }, dia("2026-12-11", [{}]), natal);
  assert.equal(sexta?.selo, "-10%");
  assert.deepEqual(sexta?.origens, ["Natal Kids: 10% para festas de 01/12 a 31/12"]);
  assert.equal(descontoDoDia({}, dia("2026-12-11", [{}]), natal)?.selo, "-10%");
  assert.equal(descontoDoDia(null, dia("2026-12-11", [{}]), natal)?.selo, "-10%");
  assert.equal(descontoDoDia({ a: kidmais }, dia("2027-01-08", [{}]), natal), null, "sexta fora do período: nada");
  assert.equal(descontoDoDia(null, dia("2026-12-11", [{ status: "OCUPADO" }]), natal), null, "sem período livre: nada");
});

test("promoção com dias da semana só vale nesses dias; teto de 50% na soma", () => {
  const soSexta: PromocoesPublicas = { ...natal, lista: [{ ...natal.lista[0]!, dias: [5] }] };
  assert.equal(descontoDoDia({ a: kidmais }, dia("2026-12-08", [{}]), soSexta)?.selo, "-15%");
  assert.equal(descontoDoDia({ a: kidmais }, dia("2026-12-11", [{}]), soSexta)?.selo, "-10%");
  const grande: PromocoesPublicas = { ...natal, lista: [{ ...natal.lista[0]!, percentual: 45 }] };
  assert.equal(descontoDoDia({ a: kidmais }, dia("2026-12-08", [{}]), grande)?.selo, "-50%");
});

test("faixa: frase do dia e da promoção juntas; só a promoção também aparece", () => {
  assert.match(avisoDescontoAgenda({ a: kidmais }, "2026-12-07", natal) ?? "", /segunda a quinta.*Promoção Natal Kids: 10% para festas de 01\/12 a 31\/12\./);
  assert.equal(avisoDescontoAgenda(null, "2026-12-07", natal), "Promoção Natal Kids: 10% para festas de 01/12 a 31/12.");
  assert.equal(avisoDescontoAgenda(null, "2026-12-07", null), null);
  // Fable r1 P3: no máximo 2 promoções na faixa; o resto vira "e mais N".
  const varias = (n: number): PromocoesPublicas => ({ ...natal, lista: Array.from({ length: n }, (_, i) => ({ ...natal.lista[0]!, nome: `Promo ${i + 1}` })) });
  assert.equal((avisoDescontoAgenda(null, "2026-12-07", varias(3))?.match(/Promoção /g) ?? []).length, 2);
  assert.match(avisoDescontoAgenda(null, "2026-12-07", varias(3)) ?? "", /E mais 1 promoção\.$/);
  assert.match(avisoDescontoAgenda(null, "2026-12-07", varias(5)) ?? "", /E mais 3 promoções\.$/);
  assert.doesNotMatch(avisoDescontoAgenda(null, "2026-12-07", varias(2)) ?? "", /E mais/);
});

// P3-1 da F2 (10/12/2026): só os pacotes que o período vende contam no selo.
test("pacote sem desconto que o horário vende vira 'até'; o que ele não vende não conta", () => {
  // Dona: V1 pelo id da tela, extra pelo código. Aluguel (P_X) sem regra.
  const mapa = { essencial: kidmais, completa: kidmais, P_X: [] };
  const comAluguel = dia("2026-11-24", [{ horarios: [{ pacotesVendaveis: ["ESSENCIAL", "COMPLETA", "P_X"] }] }]);
  assert.equal(descontoDoDia(mapa, comAluguel)?.selo, "até 15%");
  const semAluguel = dia("2026-11-24", [{ horarios: [{ pacotesVendaveis: ["ESSENCIAL", "COMPLETA"] }] }]);
  assert.equal(descontoDoDia(mapa, semAluguel)?.selo, "-15%");
  // Horário ocupado não entra na união dos vendáveis.
  const ocupado = dia("2026-11-24", [{ horarios: [{ pacotesVendaveis: ["COMPLETA"] }, { status: "INDISPONIVEL", pacotesVendaveis: ["P_X"] }] }]);
  assert.equal(descontoDoDia(mapa, ocupado)?.selo, "-15%");
  // Só o Aluguel vendável: nenhum desconto.
  assert.equal(descontoDoDia(mapa, dia("2026-11-24", [{ horarios: [{ pacotesVendaveis: ["P_X"] }] }])), null);
  // Nenhuma chave vendável (mapa e oferta divergentes): conta tudo.
  assert.equal(descontoDoDia(mapa, dia("2026-11-24", [{ horarios: [{ pacotesVendaveis: ["OUTRO"] }] }]))?.selo, "até 15%");
  // Sem a marca da oferta: todos os pacotes do mapa contam, como antes.
  assert.equal(descontoDoDia(mapa, dia("2026-11-24", [{ horarios: [{}] }]))?.selo, "até 15%");
});

test("Kidmais: Pocket sem regra só vira 'até' quando o horário o vende; promoção soma só nos vendáveis", () => {
  const mapa = { pocket: [], completa: kidmais };
  const comPocket = dia("2026-12-08", [{ horarios: [{ pacotesVendaveis: ["POCKET", "COMPLETA"] }] }]);
  const soCompleta = dia("2026-12-08", [{ horarios: [{ pacotesVendaveis: ["COMPLETA"] }] }]);
  assert.equal(descontoDoDia(mapa, comPocket)?.selo, "até 15%");
  assert.equal(descontoDoDia(mapa, soCompleta)?.selo, "-15%");
  assert.equal(descontoDoDia(mapa, comPocket, natal)?.selo, "até 25%");
  assert.equal(descontoDoDia(mapa, soCompleta, natal)?.selo, "-25%");
});
