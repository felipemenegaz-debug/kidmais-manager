import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { carregarModulo } from "../../lib/acessos/teste-carregador.ts";
import type { DisponibilidadeDataPublica, PeriodoDisponibilidadePublica } from "../../lib/disponibilidade/services/models.ts";
import { PACOTES_FECHAMENTO_V1 } from "../fechamento/data.ts";
import { idDaTelaDoCodigo, pacotesExibidos, type FatosPacote } from "../fechamento/pacotes-tela.ts";
import {
  ajustesDoInicio, botaoDoInicio, buscaDaAgenda, diaComInicioPublico, escolhaDaUrl, horariosComPreco, inicioEscolhido, inicioPublico, iniciosDoPacote, juntarFatos, lotesDeHorarios,
  pacotesDaData, pacotesVisiveis, proximaDataDoPacote,
} from "./pacotes-da-data.ts";

const hora = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));

function periodo(codigo: string, nome: string, inicio: string, ajustes: number[], vendaveis: string[] | null, ocupados: number[] = []): PeriodoDisponibilidadePublica {
  const base = minutos(inicio);
  return {
    configuracaoId: `cfg-${codigo}`, codigo, nome, horarioInicioPadrao: inicio, horarioFimPadrao: hora(base + 240), status: "DISPONIVEL",
    horarios: ajustes.map((a) => ({
      inicio: hora(base + a), fim: hora(base + a + 240), ajusteMinutos: codigo === "HORARIO_LIVRE" ? base + a : a,
      status: ocupados.includes(a) ? "INDISPONIVEL" as const : "DISPONIVEL" as const, ...(vendaveis ? { pacotesVendaveis: vendaveis } : {}),
    })),
  };
}
const preco = (base: number, percentual = 0, faturados = 60) => ({ base, percentual, liquido: base * (1 - percentual / 100), faturados });

/** Quinta, 60 convidados, como na agenda real com a Noite 2 corrigida: o Essencial não é vendido na Noite (17:00). */
const quinta = (): DisponibilidadeDataPublica => ({ data: "2027-01-21", periodos: [
  periodo("TURNO_1", "Primeiro horário", "11:00", [-30, 0, 30], ["COMPACTA", "COMPLETA", "ESSENCIAL", "PREMIUM", "P_ALUGUEL"]),
  periodo("TURNO_2", "Noite", "17:00", [-30, 0, 30], ["COMPACTA", "COMPLETA", "PREMIUM", "P_ALUGUEL"]),
  periodo("HORARIO_3", "Noite 2", "18:00", [-90, -60, -30, 0, 30, 60, 90], ["COMPLETA", "ESSENCIAL", "P_ALUGUEL"]),
  periodo("HORARIO_4", "Noite 3", "19:00", [-90, -60, -30, 0, 30], ["COMPLETA"]),
] });
const todos = (p: ReturnType<typeof preco> | null) => Object.fromEntries(["TURNO_1", "TURNO_2", "HORARIO_3", "HORARIO_4"].map((c) => [`cfg-${c}`, p]));
const fato = (nome: string, p: ReturnType<typeof preco>, extra: Partial<FatosPacote[string]> = {}): FatosPacote[string] => ({
  nome, descricao: `Sobre ${nome}`, duracaoMinutos: null, convidadosMinimos: null, convidadosMaximos: null, precoMinimo: String(p.base), precosPorHorario: todos(p), ...extra,
});
const fatos = (): FatosPacote => ({
  MINI_FESTA: fato("Mini Festa", preco(10200)),
  COMPACTA: fato("Festa Compacta", preco(7870)),
  ESSENCIAL: fato("Festa Essencial", preco(9190, 15)),
  COMPLETA: fato("Festa Completa", preco(9990, 15)),
  PREMIUM: fato("Festa Premium", preco(11190, 15)),
  PIZZA_PARTY: fato("Pizza Party", preco(1)),
  P_ALUGUEL: fato("Aluguel do espaço", preco(4490)),
});
const montar = (d: DisponibilidadeDataPublica, f: FatosPacote, mais: Partial<Parameters<typeof pacotesDaData>[0]> = {}) => {
  const kidmais = mais.kidmais ?? true;
  return pacotesDaData({ exibidos: pacotesExibidos(kidmais, PACOTES_FECHAMENTO_V1, f)!, fatos: f, dia: d, porData: { [d.data]: d }, kidmais, convidados: 60, hoje: "2026-12-28", ...mais });
};

test("critério de aceite: na quinta o Essencial aparece às 11:00 e às 18:00, com preço, e nunca às 17:00", () => {
  const d = diaComInicioPublico(quinta());
  const { atendem } = montar(d, fatos());
  const essencial = atendem.find((p) => p.codigo === "ESSENCIAL")!;
  assert.deepEqual(essencial.inicios.map((i) => [i.inicio, i.codigoPeriodo, i.preco.liquido]), [["11:00", "TURNO_1", 7811.5], ["18:00", "HORARIO_3", 7811.5]]);
  const alcancaveis = essencial.inicios.flatMap((i) => [i, ...ajustesDoInicio(d, "ESSENCIAL", i, essencial.inicios)]).map((i) => i.inicio);
  assert.equal(alcancaveis.includes("17:00"), false, "D-AG-2: a Noite 2 não chega mais ao horário da Noite");
  // Todo início oferecido está à venda, naquele horário configurado, para aquele pacote.
  for (const p of atendem) for (const i of p.inicios.flatMap((x) => [x, ...ajustesDoInicio(d, p.codigo, x, p.inicios)])) {
    const h = quinta().periodos.find((x) => x.configuracaoId === i.configuracaoId)!.horarios.find((x) => x.inicio === i.inicio && x.fim === i.fim)!;
    assert.equal(h.status, "DISPONIVEL");
    assert.ok(h.pacotesVendaveis!.includes(p.codigo), `${p.codigo} ${i.inicio}`);
  }
});

test("inícios: um por horário, sem repetir; padrão ocupado usa o mais perto; o mesmo início fica com o menor ajuste e depois com o menor preço", () => {
  const completa = iniciosDoPacote(diaComInicioPublico(quinta()), "COMPLETA", todos(preco(9990)));
  assert.deepEqual(completa.map((i) => i.inicio), ["11:00", "17:00", "18:00", "19:00"]);
  const ocupado: DisponibilidadeDataPublica = { data: "2027-01-21", periodos: [
    periodo("TURNO_2", "Noite", "17:00", [-30, 0, 30], ["COMPLETA"], [0, -30]), periodo("HORARIO_3", "Noite 2", "17:30", [-30, 0, 30], ["COMPLETA"]) ] };
  assert.deepEqual(iniciosDoPacote(ocupado, "COMPLETA", todos(preco(1))).map((i) => [i.inicio, i.codigoPeriodo]), [["17:30", "HORARIO_3"]]);
  const empate: DisponibilidadeDataPublica = { data: "2027-01-21", periodos: [periodo("TURNO_2", "Noite", "17:00", [0], ["COMPLETA"]), periodo("HORARIO_3", "Noite 2", "17:00", [0], ["COMPLETA"])] };
  assert.equal(iniciosDoPacote(empate, "COMPLETA", { "cfg-TURNO_2": preco(900), "cfg-HORARIO_3": preco(800) })[0]!.codigoPeriodo, "HORARIO_3");
});

test("sem preço publicado o início não é oferecido (a cotação o recusaria); sem nenhum, o pacote sai da lista com a próxima data", () => {
  const d = diaComInicioPublico(quinta());
  const semNoite2 = { ...todos(preco(9190)), "cfg-HORARIO_3": null };
  assert.deepEqual(iniciosDoPacote(d, "ESSENCIAL", semNoite2).map((i) => i.inicio), ["11:00"]);
  assert.deepEqual(iniciosDoPacote(d, "ESSENCIAL", undefined), []);
  const sexta = { ...quinta(), data: "2027-01-22", periodos: [periodo("TURNO_1", "Primeiro horário", "11:00", [0], ["MINI_FESTA"])] };
  const passada = { ...sexta, data: "2026-12-20" };
  const { naoAtendem } = montar(d, fatos(), { porData: { [d.data]: d, [sexta.data]: sexta, [passada.data]: passada } });
  const mini = naoAtendem.find((p) => p.codigo === "MINI_FESTA")!;
  assert.deepEqual([mini.motivo, mini.proximaData], ["Não atende nesta data", "2027-01-22"]);
  assert.equal(proximaDataDoPacote({ [passada.data]: passada }, "MINI_FESTA", d.data, "2026-12-28"), null, "nunca uma data que já passou");
  const pizza = naoAtendem.find((p) => p.codigo === "PIZZA_PARTY")!;
  assert.deepEqual([pizza.motivo, pizza.sobConsulta, pizza.proximaData], ["Sob consulta", true, null]);
});

test("acima do limite do pacote: diz até quantos atende, sem sugerir data", () => {
  const f = fatos();
  f.MINI_FESTA = { ...f.MINI_FESTA!, convidadosMaximos: 50 };
  const d = diaComInicioPublico(quinta());
  const mini = montar(d, f).naoAtendem.find((p) => p.codigo === "MINI_FESTA")!;
  assert.deepEqual([mini.motivo, mini.proximaData], ["Atende até 50 convidados", null]);
});

test("ordem: na Kidmais, a mais escolhida, as demais pelo preço e os extras no fim; no buffet, a ordem dele", () => {
  const d = diaComInicioPublico(quinta());
  assert.deepEqual(montar(d, fatos()).atendem.map((p) => p.codigo), ["COMPLETA", "ESSENCIAL", "COMPACTA", "PREMIUM", "P_ALUGUEL"]);
  assert.deepEqual(montar(d, fatos(), { kidmais: false }).atendem.map((p) => p.codigo), ["COMPACTA", "ESSENCIAL", "COMPLETA", "PREMIUM", "P_ALUGUEL"]);
  const { atendem } = montar(d, fatos());
  assert.equal(pacotesVisiveis(atendem, false).length, 4);
  assert.deepEqual(pacotesVisiveis(atendem, false, "P_ALUGUEL").map((p) => p.codigo).at(-1), "P_ALUGUEL", "o escolhido não some atrás de Ver mais");
  assert.equal(pacotesVisiveis(atendem, true).length, 5);
  // Pacote do catálogo fixo que o servidor não devolveu (Pocket) não aparece em lugar nenhum.
  const tudo = montar(d, fatos());
  assert.equal([...tudo.atendem, ...tudo.naoAtendem].some((p) => p.codigo === "POCKET"), false);
});

/** Production em 30/12/2026: só dois horários; a Noite começa às 17:00 e aceita início de 16:30 a 19:00. */
const doisHorarios = (vendaveis: string[] | null = ["COMPLETA", "ESSENCIAL"], ocupados: number[] = []): DisponibilidadeDataPublica => ({ data: "2027-01-28", periodos: [
  periodo("TURNO_1", "Primeiro horário", "11:00", [-30, 0, 30], ["COMPLETA", "ESSENCIAL"]),
  periodo("TURNO_2", "Noite", "17:00", [-30, 0, 30, 60, 90, 120], vendaveis, ocupados),
] });

test("margem do cadastro: a Noite até as 19:00 oferece 17:00, 18:00 e 19:00, e cada início tem um botão só", () => {
  const d = diaComInicioPublico(doisHorarios());
  assert.deepEqual(d, doisHorarios(), "sem sobreposição, nada é cortado");
  const pacote = montar(d, fatos()).atendem.find((p) => p.codigo === "ESSENCIAL")!;
  assert.deepEqual(pacote.inicios.map((i) => i.inicio), ["11:00", "17:00", "18:00", "19:00"]);
  const ajustes = pacote.inicios.map((i) => ajustesDoInicio(d, "ESSENCIAL", i, pacote.inicios).map((x) => x.inicio));
  assert.deepEqual(ajustes, [["10:30", "11:00", "11:30"], ["16:30", "17:00", "17:30"], ["18:00", "18:30"], []]);
  for (const inicio of ["10:30", "11:00", "11:30", "16:30", "17:00", "17:30", "18:00", "18:30", "19:00"]) assert.equal(inicioEscolhido(d, pacote, { inicio })?.inicio, inicio);
  assert.equal(botaoDoInicio(pacote.inicios, inicioEscolhido(d, pacote, { inicio: "18:30" })!)?.inicio, "18:00");
  assert.equal(inicioEscolhido(d, pacote, { inicio: "19:30" }), null);
});

test("margem do cadastro com inícios ocupados: todo início à venda segue alcançável", () => {
  for (const [ocupados, botoes] of [[[60], ["17:00", "18:30"]], [[0], ["16:30", "17:30", "18:30"]], [[-30, 0, 30], ["18:00", "19:00"]], [[60, 90, 120], ["17:00"]]] as [number[], string[]][]) {
    const d = diaComInicioPublico(doisHorarios(["COMPLETA"], ocupados));
    const pacote = montar(d, fatos()).atendem.find((p) => p.codigo === "COMPLETA")!;
    assert.deepEqual(pacote.inicios.filter((i) => i.codigoPeriodo === "TURNO_2").map((i) => i.inicio), botoes, String(ocupados));
    for (const h of d.periodos[1]!.horarios) assert.equal(inicioEscolhido(d, pacote, { inicio: h.inicio })?.inicio ?? null, h.status === "DISPONIVEL" ? h.inicio : null, h.inicio);
  }
});

test("D-AG-2: início longe do padrão pertence ao horário mais perto, mesmo ocupado ou sem vender o pacote; horário livre não tem limite", () => {
  const { periodos } = quinta();
  const publicos = (n: number, lista = periodos) => lista[n]!.horarios.filter((h) => inicioPublico(lista, lista[n]!, h)).map((h) => h.inicio);
  assert.deepEqual(periodos.map((_, n) => publicos(n)), [["10:30", "11:00", "11:30"], ["16:30", "17:00", "17:30"], ["17:30", "18:00", "18:30"], ["18:30", "19:00", "19:30"]]);
  const noite = (ajustes: number[], ocupados: number[] = []) => [periodo("TURNO_2", "Noite", "17:00", ajustes, ["COMPLETA"], ocupados), periodos[2]!];
  assert.equal(publicos(1, noite([0], [0])).includes("17:00"), false, "Noite ocupada continua dona das 17:00");
  assert.equal(publicos(1, noite([])).includes("17:00"), false, "o padrão vale mesmo fora da lista");
  assert.deepEqual(publicos(1, noite([0])), ["16:30", "17:30", "18:00", "18:30", "19:00", "19:30"], "o que a Noite não alcança fica com a Noite 2");
  // Mesma distância: nenhum é mais perto, e os dois oferecem.
  const empate = [periodo("TURNO_2", "Noite", "17:00", [0, 60], ["COMPLETA"]), periodo("HORARIO_4", "Noite 3", "19:00", [-60, 0], ["COMPLETA"])];
  assert.deepEqual([publicos(0, empate), publicos(1, empate)], [["17:00", "18:00"], ["18:00", "19:00"]]);
  const livre = periodo("HORARIO_LIVRE", "Horário livre", "10:00", [300], ["COMPLETA"]);
  assert.equal(inicioPublico([livre, periodos[0]!], livre, livre.horarios[0]!), true);
  // A Noite (17:00) é dona das 16:30: a Noite 2 só com esse início livre deixa de contar.
  const so90: DisponibilidadeDataPublica = { data: "2027-01-21", periodos: [periodo("HORARIO_3", "Noite 2", "18:00", [-90, -30, 0, 30], ["COMPLETA"], [-30, 0, 30]), periodo("TURNO_2", "Noite", "17:00", [-30, 0], [], [-30, 0])] };
  const limitado = diaComInicioPublico(so90);
  assert.equal(limitado.periodos[0]!.status, "INDISPONIVEL");
  assert.deepEqual(horariosComPreco(limitado), []);
  const bloqueado = { ...so90, periodos: [{ ...so90.periodos[0]!, status: "INDISPONIVEL" as const, motivoComercial: "x" }] };
  assert.equal(diaComInicioPublico(bloqueado).periodos[0]!.status, "INDISPONIVEL", "bloqueio do servidor nunca é desfeito");
});

test("troca de início: só no mesmo horário e sem repetir outro botão; a escolha vale enquanto a data a oferece", () => {
  const d = diaComInicioPublico(quinta());
  const essencial = montar(d, fatos()).atendem.find((p) => p.codigo === "ESSENCIAL")!;
  const [manha, noite] = essencial.inicios;
  assert.deepEqual(ajustesDoInicio(d, "ESSENCIAL", noite!, essencial.inicios).map((i) => i.inicio), ["17:30", "18:00", "18:30"]);
  assert.deepEqual(ajustesDoInicio(d, "ESSENCIAL", noite!, [...essencial.inicios, { ...manha!, inicio: "18:30" }]).map((i) => i.inicio), ["17:30", "18:00"]);
  assert.equal(inicioEscolhido(d, essencial, { inicio: "18:30" })?.ajusteMinutos, 30, "volta do orçamento sem o horário configurado");
  assert.equal(inicioEscolhido(d, essencial, { inicio: "18:30", configuracaoId: "cfg-TURNO_1" }), null);
  assert.equal(inicioEscolhido(d, essencial, { inicio: "17:00" }), null);
  assert.equal(inicioEscolhido(d, undefined, { inicio: "18:00" }), null);
});

test("horário livre: todos os inícios, na agenda da duração do pacote", () => {
  const livre = (inicios: number[]): DisponibilidadeDataPublica => ({ data: "2027-01-21", periodos: [periodo("HORARIO_LIVRE", "Horário livre", "10:00", inicios, ["P_CURTO", "P_LONGO"])] });
  const f: FatosPacote = {
    P_CURTO: fato("Curto", preco(1000), { duracaoMinutos: 180, precosPorHorario: { "cfg-HORARIO_LIVRE": preco(1000) } }),
    P_LONGO: fato("Longo", preco(2000), { duracaoMinutos: 300, precosPorHorario: { "cfg-HORARIO_LIVRE": preco(2000) } }),
  };
  const { atendem } = montar(livre([0, 30, 60]), f, { kidmais: false, diaDoPacote: (c) => (c === "P_LONGO" ? livre([0]) : livre([0, 30, 60, 90])) });
  assert.deepEqual(atendem.map((p) => [p.codigo, p.livre, p.inicios.map((i) => i.inicio)]), [["P_CURTO", true, ["10:00", "10:30", "11:00", "11:30"]], ["P_LONGO", true, ["10:00"]]]);
  assert.deepEqual(ajustesDoInicio(livre([0, 30]), "P_CURTO", atendem[0]!.inicios[0]!, atendem[0]!.inicios), []);
});

test("endereço: ida e volta da escolha; data passada, impossível ou código estranho não valem", () => {
  const busca = buscaDaAgenda({ convidados: 60, data: "2027-01-21", pacote: "ESSENCIAL", inicio: "18:00" });
  assert.deepEqual(escolhaDaUrl(busca, "2026-12-28"), { data: "2027-01-21", pacote: "ESSENCIAL", inicio: "18:00" });
  assert.equal(buscaDaAgenda({ convidados: 60 }), "?convidados=60");
  assert.equal(buscaDaAgenda({ convidados: 0, data: "2027-01-21" }), "");
  for (const ruim of ["2026-12-27", "2027-02-30", "2027-13-01", "2099-01-01", "abc", ""]) assert.equal(escolhaDaUrl(`?data=${ruim}`, "2026-12-28"), null, ruim);
  assert.deepEqual(escolhaDaUrl("?data=2027-01-21&pacote=<b>&inicio=18:00", "2026-12-28"), { data: "2027-01-21", pacote: "", inicio: "" });
  assert.deepEqual(["ESSENCIAL", "MINI_FESTA", "P_ALUGUEL", "PIZZA_PARTY", "essencial", null].map((c) => idDaTelaDoCodigo(true, c)), ["essencial", "mini", "P_ALUGUEL", "", "", ""]);
  assert.deepEqual(["POCKET", "P_X", "x y"].map((c) => idDaTelaDoCodigo(false, c)), ["POCKET", "P_X", ""]);
});

test("dia com 13 horários: a consulta vai em lotes de até 12 e nenhum preço se perde", () => {
  const ids = Array.from({ length: 13 }, (_, n) => `cfg-${n}`);
  const lotes = lotesDeHorarios(ids);
  assert.deepEqual(lotes.map((l) => l.length), [12, 1]);
  assert.deepEqual(lotes.flat(), ids);
  assert.deepEqual(lotesDeHorarios([]), []);
  const juntos = juntarFatos(lotes.map((l) => [{ codigo: "P_A", ...fato("A", preco(1)), precosPorHorario: Object.fromEntries(l.map((c) => [c, preco(10)])) }]));
  assert.deepEqual(Object.keys(juntos.P_A!.precosPorHorario!), ids);
  assert.equal(juntos.P_A!.nome, "A");
  // O mesmo teto da rota (que responde 400 acima dele).
  assert.match(readFileSync("app/api/fechamentos/pacotes/route.ts", "utf8"), /MAX_HORARIOS_COM_PRECO = 12;/);
});

test("tela: preço, desconto, inícios e resumo, sem nome interno de horário nem Parcial", () => {
  const estilos = new Proxy({}, { get: (_alvo, nome) => (nome === "__esModule" ? false : String(nome)) });
  const Tela = carregarModulo("components/disponibilidade/PacotesDaData.tsx", { "components/disponibilidade/DisponibilidadePublica.module.css": estilos }, new Map()).default as ComponentType<Record<string, unknown>>;
  const d = diaComInicioPublico(quinta());
  const nada = () => undefined;
  const html = (mais: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(Tela, { dia: d, opcoes: { fatos: fatos(), porDuracao: {} }, porData: { [d.data]: d }, kidmais: true, convidados: 60, hoje: "2026-12-28",
    escolha: null, onEscolher: nada, onIrParaData: nada, formatarData: (x: string) => x, contato: "https://wa.me/55", indo: false, comSaloes: false, onContinuar: nada, ...mais })).replaceAll("\u00a0", " ");
  const semEscolha = html();
  assert.match(semEscolha, /aria-label="Festa Essencial, início às 18:00, R\$ 7\.811,50"/);
  assert.match(semEscolha, /R\$ 9\.190,00/);
  assert.match(semEscolha, /desconto do dia de 15%/);
  assert.match(semEscolha, /Ver mais 1 pacote/);
  assert.match(semEscolha, /<button[^>]*disabled=""[^>]*>Continuar para extras →/);
  assert.doesNotMatch(semEscolha, /Noite|Primeiro horário|Parcial/i);
  assert.doesNotMatch(semEscolha, /À vista no Pix/, "sem o Pix da empresa, nada muda");
  assert.match(html({ pix: { percentual: 10, somaDia: true } }), /À vista no Pix: <strong>R\$ 6\.892,50<\/strong> \(25% de desconto\)/);
  const escolhido = html({ escolha: { pacote: "ESSENCIAL", inicio: "18:30" } });
  assert.match(escolhido, /Festa Essencial · R\$ 7\.811,50<\/strong><span>18:30 às 22:30/);
  assert.match(escolhido, /aria-pressed="true" aria-label="Festa Essencial, início às 18:30/, "o botão mostra a hora que vale");
  assert.doesNotMatch(escolhido, /<button[^>]*disabled=""[^>]*>Continuar/);
  const minimo = fatos();
  minimo.COMPLETA = fato("Festa Completa", preco(9990, 0, 80));
  assert.match(html({ opcoes: { fatos: minimo, porDuracao: {} } }), /Cobrança mínima de 80 convidados/);
  const semPreco = Object.fromEntries(Object.entries(fatos()).map(([c, p]) => [c, { ...p, precosPorHorario: todos(null) }]));
  assert.match(html({ opcoes: { fatos: semPreco, porDuracao: {} } }), /Nenhum pacote com preço publicado nesta data/);
});

test("o pacote atravessa os salões e o orçamento abre nos extras pelas mesmas conferências do Continuar", () => {
  const agenda = readFileSync("components/disponibilidade/DisponibilidadePublica.tsx", "utf8");
  assert.match(agenda, /ajuste: String\(inicio\.ajusteMinutos\),\s*pacote,/);
  assert.match(agenda, /map\(diaComInicioPublico\)/);
  assert.match(readFileSync("components/saloes/ConhecaSaloes.tsx", "utf8"), /"convidados", "pacote"\] as const/);
  const orcamento = readFileSync("components/fechamento/FechamentoWizard.tsx", "utf8");
  assert.match(orcamento, /else if \(!falhaPacotes\) await continuar\(\);\s*setAbrindoNosExtras\(false\);/);
  assert.match(orcamento, /interna \|\| inicioPublico\(periodos, periodo, encontrado\)/);
});
