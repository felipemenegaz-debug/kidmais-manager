import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validarDescontoData } from "./descontos-data-admin.ts";
import { avisoEconomize, CODIGO_DESCONTO_DATA, ehDescontoDeData, regraPublicaDaLinha, type RegraDescontoDiaPublica } from "./descontos-dia.ts";
import { descontoDoDia } from "../../components/disponibilidade/desconto-tela.ts";
import { carregarComponente, cssFalso, elementos, texto } from "../../components/admin/teste-componente.ts";
import * as descontosDia from "./descontos-dia.ts";
import * as promocoesPacote from "./promocoes-pacote.ts";
import * as pacotesV1 from "./pacotes-v1.ts";

const H = "6770dc99-c0c3-429f-b879-bfe697ac1d5f", OUTRO = "7770dc99-c0c3-429f-b879-bfe697ac1d5f";
const DATA = "2027-01-14"; // quinta
const dia: RegraDescontoDiaPublica = { dia: 4, percentual: 15, titulo: "15% de desconto de segunda a quinta", vigenciaInicio: "2026-09-07", vigenciaFim: null, configuracaoId: null, prioridade: 100 };
const especial = regraPublicaDaLinha({ dia_semana: 4, percentual: "20.00", titulo: "Data especial", vigencia_inicio: DATA, vigencia_fim: DATA, configuracao_agenda_id: H, prioridade: 1, regra_codigo: CODIGO_DESCONTO_DATA });
const promocoes = { hoje: "2026-12-28", lista: [{ id: "p", nome: "Verão", inicio: DATA, fim: DATA, percentual: 10, dias: [], base: "festa" as const }] };

test("código e validação do pedido", () => {
  assert.deepEqual([CODIGO_DESCONTO_DATA, "DATA_ESPECIAL_2", "DIA_UTIL_15", "DATA_ESPECIAL_X", null].map(ehDescontoDeData), [true, true, false, false, false]);
  const ok = { acao: "salvar", data: DATA, pacoteCodigo: "ESSENCIAL", configuracaoId: H, percentual: 20 };
  assert.deepEqual(validarDescontoData({ ...ok, titulo: "  Data   especial " }), { ...ok, unidadeId: null, titulo: "Data especial" });
  const casos: [object, string][] = [[{ ...ok, percentual: 0 }, "DESCONTO_INVALIDO"], [{ ...ok, percentual: 12.5 }, "DESCONTO_INVALIDO"], [{ ...ok, percentual: "20" }, "DESCONTO_INVALIDO"],
    [{ ...ok, percentual: 51 }, "DESCONTO_ACIMA_DO_TETO"], [{ ...ok, data: "2027-02-30" }, "DATA_INVALIDA"], [{ ...ok, configuracaoId: "x" }, "DADOS_INVALIDOS"],
    [{ ...ok, titulo: "a".repeat(81) }, "TITULO_INVALIDO"], [{ ...ok, empresaId: H }, "DADOS_INVALIDOS"], [{ acao: "remover", id: "x" }, "DADOS_INVALIDOS"]];
  for (const [corpo, codigo] of casos) assert.throws(() => validarDescontoData(corpo), (e: { code?: string }) => e.code === codigo, codigo);
});

test("calendário: 20% é o total na data e no horário escolhidos; sem somar dia nem promoção; os outros ficam como antes", () => {
  const { descontoEfetivo, avisoDescontoDoPacote } = carregarComponente("lib/comercial/descontos.ts", {
    "@/lib/comercial/descontos-dia": descontosDia, "@/lib/comercial/promocoes-pacote": promocoesPacote,
  }).modulo as unknown as typeof import("./descontos.ts");
  const config = { pacoteOverrides: [], descontos: [], promocoes, descontosEmpresa: { essencial: [dia, especial], completa: [dia] } } as never;
  const pct = (pacote: string, data: string, h: string) => descontoEfetivo(config, pacote as never, data, "", true, h).percentual;
  assert.equal(pct("essencial", DATA, H), 0.2);
  assert.equal(descontoEfetivo(config, "essencial" as never, DATA, "", true, H).origem, "personalizado");
  assert.equal(pct("essencial", DATA, OUTRO), 0.25, "outro horário: 15% + 10% da promoção");
  assert.equal(pct("completa", DATA, H), 0.25, "outro pacote");
  assert.equal(pct("essencial", "2027-01-21", H), 0.15, "outra quinta");
  assert.equal(avisoDescontoDoPacote(config, "essencial" as never, true, "2026-12-28")?.selo, "-15%", "a data especial não muda o aviso geral");
  assert.equal(avisoEconomize([especial], "2026-12-28"), null);
  assert.equal("especial" in regraPublicaDaLinha({ dia_semana: 4, percentual: 15, titulo: null, vigencia_inicio: DATA, vigencia_fim: null, configuracao_agenda_id: null, prioridade: 100, regra_codigo: "DIA_UTIL_15" }), false);
});

test("agenda pública: a promoção não soma nem aparece quando só a data especial vale", () => {
  const publico = (regras: RegraDescontoDiaPublica[]) => descontoDoDia({ essencial: regras },
    { data: DATA, periodos: [{ configuracaoId: H, status: "DISPONIVEL", horarios: [] }] } as never, promocoes);
  const d = publico([dia, especial]);
  assert.deepEqual([d?.selo, d?.promocao, d?.origens], ["-20%", null, ["Data especial"]]);
  assert.equal(publico([dia])?.selo, "-25%");
  // Pacote com 20% na data e outro só com a promoção de 10%: o maior (20%) não vem da promoção, então ela não é citada.
  const misto = descontoDoDia({ essencial: [dia, especial], completa: [] },
    { data: DATA, periodos: [{ configuracaoId: H, status: "DISPONIVEL", horarios: [] }] } as never, promocoes);
  assert.deepEqual([misto?.promocao, misto?.origens], [null, ["Data especial"]]);
});

test("cotação e cartão do pacote usam a mesma exceção da promoção", () => {
  assert.match(readFileSync("lib/comercial/services/pricing.service.ts", "utf8"), /const promo = hoje && !ehDescontoDeData\(regraDesconto\?\.codigo\) \? promocaoDoDia/);
  assert.match(readFileSync("lib/comercial/oferta-intervalo.ts", "utf8"), /const promocao = ehDescontoDeData\(row\.desconto_codigo_cartao\) \? null : promocaoCartao;/);
});

test("promoções: o fim acompanha o início", () => {
  const { comInicio } = carregarComponente("components/admin/PromocoesPagamento.tsx", {
    "@/components/admin/marketing/comum": {}, "@/lib/comercial/descontos-dia": descontosDia, "@/lib/comercial/promocoes-pacote": promocoesPacote, "./descontos-pagamento.module.css": cssFalso,
  }).modulo as unknown as typeof import("../../components/admin/PromocoesPagamento.tsx");
  const r = { nome: "", inicio: "2026-12-28", fim: "2026-12-28", pacote: "5", dias: [], base: "festa" as const };
  assert.equal(comInicio(r, DATA).fim, DATA);
  assert.equal(comInicio({ ...r, fim: "2027-02-01" }, DATA).fim, "2027-02-01", "fim escolhido depois do início fica");
  assert.equal(comInicio({ ...r, inicio: "2027-02-01", fim: "2027-02-01" }, DATA).fim, DATA, "um dia só acompanha também para trás");
  assert.equal(comInicio(r, "").fim, "2026-12-28", "data apagada no meio da digitação");
});

test("Agenda: salvar manda o total com o código do pacote; Equipe e data passada não veem o formulário", async () => {
  const envios: Record<string, unknown>[] = [];
  const atual = { id: H, data: DATA, pacoteCodigo: "ESSENCIAL", pacoteNome: "Festa Essencial", configuracaoId: H, horarioNome: "Noite 3", inicio: "19:00", fim: "22:00", percentual: 20, titulo: "20% de desconto nesta data" };
  const abrir = (estado: object | null, falha: object | null = null) => carregarComponente("components/admin/DescontoDaData.tsx", {
    "@/components/admin/marketing/comum": { useMarketing: () => ({ dados: estado, falha, carregando: false, recarregar() {}, setDados() {} }), enviarMarketing: async (_u: string, c: Record<string, unknown>) => { envios.push(c); return estado; } },
    "@/lib/comercial/descontos-dia": descontosDia, "@/lib/comercial/pacotes-v1": pacotesV1, "next/link": { default: "a" }, "./AdminDisponibilidade.module.css": cssFalso,
  });
  const props = { alvo: { data: DATA, pacote: "essencial", pacoteNome: "Festa Essencial", configuracaoId: H, horarioNome: "Noite 3 · 19:00–22:00", unidadeId: "" }, aoMudar() {} };
  assert.equal(abrir(null, { status: 403 }).render("default", props), null);
  assert.equal(abrir({ hoje: "2027-01-15", descontos: [] }).render("default", props), null);
  const tela = abrir({ hoje: "2026-12-28", descontos: [atual] });
  const form = elementos(tela.render("default", props)).find((e) => typeof e.type === "function" && "atual" in e.props)!;
  assert.equal((form.props.atual as { id: string }).id, H);
  const arvore = (form.type as (p: object) => unknown)(form.props);
  assert.match(texto(arvore), /Remover desconto desta data/);
  (elementos(arvore).find((e) => e.type === "form")!.props.onSubmit as (e: object) => void)({ preventDefault() {} });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(envios, [{ acao: "salvar", data: DATA, pacoteCodigo: "ESSENCIAL", configuracaoId: H, unidadeId: null, percentual: 20, titulo: null }]);
});

test("Agenda: cada dia lista as partes do selo, o Pix à vista e o total", async () => {
  const [condicao, desconto] = [await import("./condicao-pagamento.ts"), await import("../../components/disponibilidade/desconto-tela.ts")];
  const { linhasDoDia } = carregarComponente("components/admin/DescontosDoDia.tsx", {
    "@/components/disponibilidade/desconto-tela": desconto, "@/lib/comercial/condicao-pagamento": condicao, "@/lib/comercial/descontos-dia": descontosDia,
    "@/lib/comercial/promocoes-pacote": promocoesPacote, "./AdminDisponibilidade.module.css": cssFalso,
  }).modulo as unknown as typeof import("../../components/admin/DescontosDoDia.tsx");
  const dia = { pontos: 20, ate: true, partes: { dia: 15, data: 0, promocao: 5, limitado: false } } as Parameters<typeof linhasDoDia>[0];
  const em = (d: typeof dia, pix: Parameters<typeof linhasDoDia>[1]) => linhasDoDia(d, pix).map((l) => `${l.rotulo} ${l.valor}`);
  assert.deepEqual(em(dia, { percentual: 10, somaDia: true }), ["Dia da semana 15%", "Promoção 5%", "Pix à vista 10%", "Total até 30%"]);
  assert.equal(em(dia, { percentual: 10, somaDia: false }).at(-1), "Total até 28%");
  assert.deepEqual(em(dia, { percentual: 0, somaDia: false }), ["Dia da semana 15%", "Promoção 5%", "Total até 20%"]);
  assert.deepEqual(em(null, { percentual: 10, somaDia: true }), ["Pix à vista 10%", "Total até 10%"]);
  assert.deepEqual(em(null, null), []);
});
