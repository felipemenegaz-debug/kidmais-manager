import { test } from "node:test";
import assert from "node:assert/strict";
import { avisoDescontoAgenda, descontoDoDia, descontoDoPacote, pacoteNoPix, pixAvistaDoJson, promocoesNaLegenda, seloDoCliente } from "./desconto-tela.ts";
import { calcularCondicaoComercial, descontoTotalComPix } from "../../lib/comercial/condicao-pagamento.ts";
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

// 28/12/2026: a Agenda do buffet mostra o mesmo selo do cliente e separa de onde vem cada parte.
const marina = (percentual: number): PromocoesPublicas => ({ hoje: "2026-12-28", lista: [{ id: "m", nome: "Negociação Marina", inicio: "2027-01-14", fim: "2027-01-14", percentual, dias: [], base: "festa" }] });

test("partes: dia da semana e promoção somam o selo, mesmo com pacotes sem regra", () => {
  const r = descontoDoDia({ pocket: [], essencial: kidmais }, dia("2027-01-14", [{}]), marina(5));
  assert.equal(r?.selo, "até 20%");
  assert.deepEqual(r?.partes, { dia: 15, data: 0, promocao: 5, limitado: false });
  assert.deepEqual(descontoDoPacote([], "2027-01-14", "cfg0", marina(5).lista[0]!).partes, { dia: 0, data: 0, promocao: 5, limitado: false });
});

test("partes: desconto da data vale sozinho; o teto corta a promoção", () => {
  const especial = [...kidmais, regra(4, 20, { especial: true, configuracaoId: "cfg0", vigenciaInicio: "2027-01-14", vigenciaFim: "2027-01-14", prioridade: 1 })];
  const r = descontoDoDia({ essencial: especial }, dia("2027-01-14", [{}]), marina(5));
  assert.equal(r?.selo, "-20%");
  assert.deepEqual(r?.partes, { dia: 0, data: 20, promocao: 0, limitado: false });
  const empate = descontoDoDia({ completa: kidmais, essencial: especial }, dia("2027-01-14", [{}]), marina(5));
  assert.deepEqual(empate?.partes, { dia: 0, data: 20, promocao: 0, limitado: false }, "no empate, vale mostrar o da data");
  assert.deepEqual(descontoDoPacote(kidmais, "2027-01-14", "cfg0", marina(45).lista[0]!).partes, { dia: 15, data: 0, promocao: 35, limitado: true });
});

test("total com Pix à vista: a mesma conta do valor cobrado, somando ou em cascata", () => {
  for (const pacote of [0, 15, 20, 45, 60]) for (const pix of [0, 5, 10]) for (const soma of [false, true]) {
    const desconto = pacote * 100;
    const v = calcularCondicaoComercial(10000 - desconto, "PIX_AVISTA", pix, soma ? { valorPacoteBase: 10000, valorDescontoPacote: desconto, valorAdicionais: 0 } : null);
    assert.equal(descontoTotalComPix(pacote, pix, soma), Math.round(10000 - v.valorFinalContrato) / 100, `${pacote}+${pix} soma=${soma}`);
  }
  assert.equal(descontoTotalComPix(20, 10, true), 30);
  assert.equal(descontoTotalComPix(20, 10, false), 28);
  assert.equal(descontoTotalComPix(11.7, 5, false), 16.12, "meio centésimo não se perde em ponto flutuante");
});

// 29/12/2026 (Felipe): o selo do cliente conta o Pix à vista: 15% + 10% = até 25% na semana, até 10% no fim de semana.
const pixSoma = { percentual: 10, somaDia: true };

test("selo do cliente soma o Pix à vista ao desconto do dia", () => {
  const terca = descontoDoDia({ a: kidmais, b: [] }, dia("2026-11-24", [{}]));
  assert.equal(seloDoCliente(terca, true, pixSoma)?.selo, "até 25%");
  assert.equal(seloDoCliente(terca, true, pixSoma)?.titulo, "Até 25% de desconto no pacote nesta data, à vista no Pix");
  // Mesmo com todos os pacotes iguais, depende da forma de pagamento: continua "até".
  assert.equal(seloDoCliente(descontoDoDia({ a: kidmais }, dia("2026-11-24", [{}])), true, pixSoma)?.selo, "até 25%");
  // Sem a opção de somar, o Pix incide sobre o valor já com desconto.
  assert.equal(seloDoCliente(terca, true, { percentual: 10, somaDia: false })?.selo, "até 23,5%");
});

test("fim de semana sem desconto do dia mostra só o Pix; dia sem venda e buffet sem Pix não ganham selo", () => {
  const sabado = descontoDoDia({ a: kidmais }, dia("2026-11-28", [{}]));
  assert.equal(sabado, null);
  assert.equal(seloDoCliente(sabado, true, pixSoma)?.selo, "até 10%");
  assert.equal(seloDoCliente(sabado, false, pixSoma), null);
  assert.equal(seloDoCliente(sabado, true, null), null);
  assert.equal(seloDoCliente(descontoDoDia({ a: kidmais }, dia("2026-11-24", [{}])), true, null)?.selo, "-15%");
});

test("a promoção continua marcada no dia com o Pix", () => {
  const s = seloDoCliente(descontoDoDia({ a: kidmais }, dia("2026-12-08", [{}]), natal), true, pixSoma);
  assert.equal(s?.selo, "até 35%");
  assert.equal(s?.promocao?.nome, "Natal Kids");
});

test("cartão: valor à vista no Pix é o que a etapa de pagamento cobra", () => {
  assert.deepEqual(pacoteNoPix({ base: 9190, liquido: 7811.5, percentual: 15 }, pixSoma), { valor: 6892.5, pontos: 25 });
  assert.deepEqual(pacoteNoPix({ base: 9190, liquido: 9190, percentual: 0 }, pixSoma), { valor: 8271, pontos: 10 });
  assert.deepEqual(pacoteNoPix({ base: 9190, liquido: 7811.5, percentual: 15 }, { percentual: 10, somaDia: false }), { valor: 7030.35, pontos: 23.5 });
  assert.equal(pacoteNoPix({ base: 9190, liquido: 7811.5, percentual: 15 }, null), null);
});

test("faixa explica o Pix e a resposta da API é validada", () => {
  assert.equal(avisoDescontoAgenda({ a: kidmais }, "2026-11-20", null, pixSoma), "Economize 15% escolhendo de segunda a quinta. Pague à vista no Pix e ganhe mais 10%.");
  assert.equal(avisoDescontoAgenda({}, "2026-11-20", null, pixSoma), "Pague à vista no Pix e ganhe 10% de desconto.");
  assert.equal(avisoDescontoAgenda({ a: kidmais }, "2026-11-20"), "Economize 15% escolhendo de segunda a quinta.");
  assert.deepEqual(pixAvistaDoJson({ percentual: 10, somaDia: true }), pixSoma);
  for (const ruim of [undefined, null, "10", [], { percentual: 0, somaDia: true }, { percentual: 101, somaDia: true }, { percentual: 10.5, somaDia: true },
    { percentual: "10", somaDia: true }, { percentual: 10 }, { percentual: 10, somaDia: "true" }]) assert.equal(pixAvistaDoJson(ruim), null);
});

test("selo com o Pix usa o melhor pacote do dia, também quando o teto da soma corta o que já tinha desconto", () => {
  const terca = descontoDoDia({ a: kidmais, b: [] }, dia("2026-11-24", [{}]));
  assert.deepEqual([terca?.pontos, terca?.minimo], [15, 0]);
  // Sem desconto do dia: 60%; com 15% do dia, o teto deixa em 50%. O selo mostra o melhor.
  assert.equal(seloDoCliente(terca, true, { percentual: 60, somaDia: true })?.selo, "até 60%");
  assert.equal(seloDoCliente(descontoDoDia({ a: kidmais }, dia("2026-11-24", [{}])), true, { percentual: 60, somaDia: true })?.selo, "até 50%");
});

test("faixa não promete o Pix inteiro quando o teto corta e explica a cascata", () => {
  // 45% ganha só 5 pontos e 50% não ganha nada: a faixa não promete aumento, aponta o selo, que mostra o total.
  for (const percentual of [45, 50]) {
    const alto = kidmais.map((r) => ({ ...r, percentual }));
    assert.equal(avisoDescontoAgenda({ a: alto }, "2026-11-20", null, pixSoma), `Economize ${percentual}% escolhendo de segunda a quinta. Veja no selo de cada data o desconto à vista no Pix.`);
    assert.equal(seloDoCliente(descontoDoDia({ a: alto }, dia("2026-11-24", [{}])), true, pixSoma)?.selo, "até 50%");
  }
  // No limite exato (40% + 10%) o Pix entra inteiro.
  assert.equal(avisoDescontoAgenda({ a: kidmais.map((r) => ({ ...r, percentual: 40 })) }, "2026-11-20", null, pixSoma), "Economize 40% escolhendo de segunda a quinta. Pague à vista no Pix e ganhe mais 10%.");
  assert.equal(avisoDescontoAgenda({ a: kidmais }, "2026-11-20", null, { percentual: 10, somaDia: false }),
    "Economize 15% escolhendo de segunda a quinta. Pague à vista no Pix e ganhe mais 10% sobre o valor já com desconto.");
  assert.equal(avisoDescontoAgenda({}, "2026-11-20", null, { percentual: 60, somaDia: true }), "Pague à vista no Pix e ganhe 60% de desconto.");
});
