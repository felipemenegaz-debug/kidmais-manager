import test from "node:test";
import assert from "node:assert/strict";
import { somarDias } from "../financeiro/calculos.ts";
import { anteciparDiaUtil, chaveDaMensagem, montarLista, type Familia, type FestaProxima, type ParcelaAberta } from "./regras.ts";
import type { ListaLembretes } from "./servico.ts";
import { MOTIVOS, acaoDaLinha, avisoDaDecisao, textoDaMensagem } from "./textos.ts";

/** Regras aprovadas em 29/12/2026. 2027-01-04 é segunda-feira; 10/01 é domingo. */
const HOJE = "2027-01-04";
const familia = (n: number, extra: Partial<Familia> = {}): Familia => ({ clienteId: `c${n}`, nome: `Família${n} Exemplo`, telefone: `55119000000${n}`, bloqueio: null, ...extra });
const parcela = (id: string, vencimento: string, extra: Partial<ParcelaAberta> = {}): ParcelaAberta => ({ parcelaId: id, contratoId: "k1", festaId: "f1", clienteId: "c1",
  numero: 2, total: 6, saldoCentavos: 85000, vencimento, dataFesta: "2027-06-05", bloqueio: null, ...extra });
const festa = (id: string, data: string, extra: Partial<FestaProxima> = {}): FestaProxima => ({ festaId: id, contratoId: "k1", clienteId: "c1", data, inicio: "14:00", fim: "18:00",
  convidados: 60, bloqueio: null, ...extra });
const lista = (e: Partial<Parameters<typeof montarLista>[0]>) => montarLista({ inicio: HOJE, familias: [familia(1), familia(2)], parcelas: [], festas: [], ...e });
const resumo = (l: { tipo: string; envio: string }[]) => l.map((x) => `${x.tipo} ${x.envio}`);

test("parcela: 3 dias antes e no dia; repetir dá o mesmo resultado", () => {
  const e = { parcelas: [parcela("p1", "2027-01-14")] };
  const r = lista(e);
  assert.deepEqual(resumo(r.livres), ["PARCELA_ANTES 2027-01-11", "PARCELA_NO_DIA 2027-01-14"]);
  assert.deepEqual(lista(e), r);
  assert.equal(new Set(r.livres.map((l) => l.chave)).size, 2);
});

test("fim de semana antecipa para sexta, nunca adia", () => {
  assert.equal(anteciparDiaUtil("2027-01-10"), "2027-01-08");
  assert.equal(anteciparDiaUtil("2027-01-09"), "2027-01-08");
  assert.equal(anteciparDiaUtil("2027-01-11"), "2027-01-11");
  const r = lista({ parcelas: [parcela("p1", "2027-01-10")] });
  assert.deepEqual(resumo(r.livres), ["PARCELA_ANTES 2027-01-07", "PARCELA_NO_DIA 2027-01-08"]);
  assert.equal(r.livres[1].previsto, "2027-01-10");
});

test("nada do passado entra, inclusive o que foi antecipado para antes de hoje", () => {
  assert.deepEqual(resumo(lista({ parcelas: [parcela("p1", "2027-01-05")] }).livres), ["PARCELA_NO_DIA 2027-01-05"]);
  assert.deepEqual(lista({ parcelas: [parcela("p1", "2027-01-03")] }).livres, []);
  assert.deepEqual(resumo(lista({ festas: [festa("f1", "2027-01-11")] }).livres), ["FESTA_SEGUNDA 2027-01-06"]);
});

test("janela de 30 dias pela data do envio", () => {
  const r = lista({ parcelas: [parcela("p1", "2027-02-04"), parcela("p2", "2027-03-01", { clienteId: "c2" })] });
  assert.deepEqual(resumo(r.livres), ["PARCELA_ANTES 2027-02-01"], "vencimento em 04/02 fica fora, mas o aviso de 01/02 entra");
  assert.equal(r.fim, "2027-02-02", "30 datas, contando a primeira");
  // 02/02 é a 30ª data; 03/02, a 31ª.
  assert.deepEqual(resumo(lista({ parcelas: [parcela("p1", "2027-02-02")] }).livres), ["PARCELA_ANTES 2027-01-29", "PARCELA_NO_DIA 2027-02-02"]);
  assert.deepEqual(resumo(lista({ parcelas: [parcela("p1", "2027-02-03")] }).livres), ["PARCELA_ANTES 2027-01-29"]);
});

test("mesmo vencimento na mesma família vira uma mensagem com a soma; a impedida não segura a outra", () => {
  const r = lista({ parcelas: [parcela("p1", "2027-01-14"), parcela("p2", "2027-01-14", { numero: 1, total: 3, saldoCentavos: 15000 }), parcela("p3", "2027-01-14", { bloqueio: "PIX_PRONTO" })] });
  assert.equal(r.livres.length, 2);
  assert.deepEqual(r.livres[0].parcelas.map((p) => p.parcelaId), ["p1", "p2"]);
  assert.match(textoDaMensagem(r.livres[0], "Buffet X"), /das parcelas 2 de 6 e 1 de 3 da sua festa de 05\/06\/2027 no Buffet X: R\$\s1\.000,00, com vencimento em 14\/01\/2027/);
  assert.deepEqual(r.impedidas.map((l) => [l.motivo, l.parcelas[0].parcelaId]), [["PIX_PRONTO", "p3"]], "uma linha por parcela");
});

test("impedimento da parcela vem antes do da família; sem telefone e PARAR não entram", () => {
  const f = [familia(1, { bloqueio: "PEDIU_PARA_PARAR" }), familia(2, { telefone: null })];
  const r = lista({ familias: f, parcelas: [parcela("p1", "2027-01-14", { bloqueio: "PIX_CONFERIR" }), parcela("p2", "2027-01-15"), parcela("p3", "2027-01-14", { clienteId: "c2" })] });
  assert.deepEqual(r.livres, []);
  assert.deepEqual(new Set(r.impedidas.map((l) => `${l.parcelas[0].parcelaId} ${l.motivo}`)), new Set(["p1 PIX_CONFERIR", "p2 PEDIU_PARA_PARAR", "p3 SEM_TELEFONE"]));
});

test("sem saldo some; contrato cancelado aparece com o motivo", () => {
  const r = lista({ parcelas: [parcela("p1", "2027-01-14", { saldoCentavos: 0 }), parcela("p2", "2027-01-14", { bloqueio: "CONTRATO_CANCELADO" })] });
  assert.deepEqual(r.livres, []);
  assert.deepEqual(r.impedidas.map((l) => l.motivo), ["CONTRATO_CANCELADO"]);
});

test("festa: 10 e 5 dias antes; dado faltando impede", () => {
  const r = lista({ festas: [festa("f1", "2027-01-23"), festa("f2", "2027-01-23", { clienteId: "c2", convidados: null })] });
  assert.deepEqual(resumo(r.livres), ["FESTA 2027-01-13", "FESTA_SEGUNDA 2027-01-18"]);
  assert.deepEqual(r.impedidas.map((l) => l.motivo), ["FESTA_INCOMPLETA"]);
  assert.equal(textoDaMensagem(r.livres[0], "Buffet X"), "Olá, Família1! Sua festa no Buffet X está marcada para 23/01/2027, das 14:00 às 18:00, para 60 convidados. Está tudo certo?");
});

test("uma por dia: a parcela do dia tem preferência e a confirmação passa para o próximo dia útil", () => {
  const r = lista({ parcelas: [parcela("p1", "2027-01-15")], festas: [festa("f1", "2027-01-25")] });
  // 25/01 menos 10 = 15/01 (sexta): colide com o vencimento; vai para a segunda.
  assert.ok(resumo(r.livres).includes("PARCELA_NO_DIA 2027-01-15"));
  const c = r.livres.find((l) => l.tipo === "FESTA")!;
  assert.deepEqual([c.envio, c.previsto], ["2027-01-18", "2027-01-15"]);
  // Abrir a lista no dia remarcado não a faz sumir (Astra r1), nem muda o resto do que já estava planejado.
  const depois = lista({ inicio: "2027-01-18", parcelas: [parcela("p1", "2027-01-15")], festas: [festa("f1", "2027-01-25")] });
  assert.deepEqual(resumo(depois.livres), resumo(r.livres).filter((x) => x.split(" ")[1] >= "2027-01-18"));
  assert.ok(resumo(depois.livres).includes("FESTA 2027-01-18"));
});

test("antecipada pelo fim de semana que perde a vaga de sexta não vai para segunda (Astra r1)", () => {
  const r = lista({ parcelas: [parcela("p1", "2027-01-08")], festas: [festa("f1", "2027-01-19")] });
  assert.ok(resumo(r.livres).includes("PARCELA_NO_DIA 2027-01-08"));
  assert.ok(!r.livres.some((l) => l.tipo === "FESTA"));
  assert.deepEqual(r.impedidas.map((l) => [l.tipo, l.motivo]), [["FESTA", "LIMITE_DE_MENSAGENS"]]);
  assert.equal(r.livres.find((l) => l.tipo === "FESTA_SEGUNDA")!.temPrimeiro, false);
});

test("avançar o dia mantém o plano: o limite de 7 dias não recomeça do zero", () => {
  const parcelas = ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"].map((v, i) => parcela(`p${i}`, v));
  const base = resumo(lista({ parcelas }).livres);
  for (const inicio of ["2027-01-08", "2027-01-11", "2027-01-12", "2027-01-13"]) {
    assert.deepEqual(resumo(lista({ inicio, parcelas }).livres), base.filter((x) => x.split(" ")[1] >= inicio), inicio);
  }
});

test("consulta diária por meses: nunca libera 4 em 7 dias e o plano não muda (Astra r2)", () => {
  // Mesmo telefone, parcela toda segunda e quinta desde 04/01, abertas o tempo todo.
  const parcelas = Array.from({ length: 24 }, (_, i) => parcela(`p${i}`, somarDias("2027-01-04", Math.floor(i / 2) * 7 + (i % 2) * 3)));
  const plano = resumo(lista({ inicio: "2027-01-01", parcelas }).livres);
  const enviados: string[] = [];
  for (let dia = "2027-01-01"; dia <= "2027-03-20"; dia = somarDias(dia, 1)) {
    const livres = resumo(lista({ inicio: dia, parcelas }).livres);
    if (dia <= "2027-01-30") assert.deepEqual(livres.filter((x) => x.split(" ")[1] <= "2027-01-30"), plano.filter((x) => x.split(" ")[1] >= dia), dia);
    enviados.push(...livres.filter((x) => x.split(" ")[1] === dia).map(() => dia));
  }
  assert.ok(enviados.length > 20);
  for (const d of enviados) assert.ok(enviados.filter((x) => x <= d && x > somarDias(d, -7)).length <= 3, d);
});

test("histórico longo do mesmo telefone não pesa: dobrar os anos não quadruplica o trabalho (Astra r3)", () => {
  // Conta as comparações de data em vez de medir o relógio, que varia com a máquina.
  const comparacoes = (semanas: number) => {
    const inicio = "2027-01-04";
    const parcelas = Array.from({ length: semanas * 2 }, (_, i) => parcela(`p${i}`, somarDias(inicio, (Math.floor(i / 2) - semanas) * 7 + (i % 2) * 3)));
    const original = Array.prototype.filter;
    let n = 0;
    Array.prototype.filter = function (this: unknown[], ...a: Parameters<typeof original>) { if (typeof this[0] === "string") n += this.length; return original.apply(this, a); } as typeof original;
    try { lista({ inicio, parcelas }); } finally { Array.prototype.filter = original; }
    return n;
  };
  const um = comparacoes(150), dois = comparacoes(300);
  assert.ok(um > 0);
  assert.ok(dois < um * 2.5, `${um} -> ${dois}`);
});

test("segundo pedido só com o primeiro na lista", () => {
  const seg = (data: string) => lista({ festas: [festa("f1", data)] }).livres.find((l) => l.tipo === "FESTA_SEGUNDA")!.temPrimeiro;
  assert.equal(seg("2027-01-22"), true);
  assert.equal(seg("2027-01-12"), false, "o primeiro cairia antes de hoje");
});

test("limite por telefone: nunca mais de 1 por dia nem de 3 em 7 dias, e quem não cabe fica com o motivo", () => {
  const vencimentos = ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"];
  const mesmoNumero = [familia(1), familia(2, { telefone: familia(1).telefone })];
  const r = lista({ familias: mesmoNumero, parcelas: vencimentos.map((v, i) => parcela(`p${i}`, v, { clienteId: i % 2 ? "c2" : "c1" })) });
  const dias = r.livres.map((l) => l.envio);
  assert.equal(new Set(dias).size, dias.length);
  for (const d of dias) assert.ok(dias.filter((x) => x <= d && Date.parse(d) - Date.parse(x) < 7 * 86_400_000).length <= 3, d);
  assert.ok(r.impedidas.some((l) => l.motivo === "LIMITE_DE_MENSAGENS"));
  for (const l of r.livres) if (l.vencimento) assert.ok(l.envio <= l.vencimento, "nunca depois do vencimento");
});

test("todo motivo tem texto e nenhum texto fala em chave Pix ou link", () => {
  for (const m of Object.values(MOTIVOS)) assert.ok(m.titulo && m.acao);
  const r = lista({ parcelas: [parcela("p1", "2027-01-14")] });
  assert.doesNotMatch(textoDaMensagem(r.livres[0], "Buffet X"), /http|chave|copia e cola/i);
});

/** Pausas avulsas valendo; o id é a própria chave. */
const pausadas = (...chaves: string[]) => new Map(chaves.map((k) => [k, `id:${k}`]));

test("pausar uma mensagem tira só ela, sem mudar o dia das outras; a família inteira tira todas", () => {
  const e = { parcelas: [parcela("p1", "2027-01-14"), parcela("p2", "2027-01-14", { numero: 3 })], festas: [festa("f1", "2027-01-24")] };
  const antes = lista(e);
  const alvo = antes.livres.find((l) => l.tipo === "PARCELA_ANTES")!;
  const mensagens = pausadas(...alvo.chaves);
  const uma = lista({ ...e, pausas: { familias: new Map(), mensagens } });
  assert.deepEqual(uma.livres.map((l) => [l.chave, l.envio]), antes.livres.filter((l) => l !== alvo).map((l) => [l.chave, l.envio]));
  assert.deepEqual(uma.impedidas.map((l) => [l.chave, l.motivo, l.envio, l.parcelas.length]), [[alvo.chave, "PAUSADO_MENSAGEM", alvo.envio, 2]], "o grupo pausado continua junto");
  const todas = lista({ ...e, familias: [familia(1)], pausas: { familias: new Map([["c1", "pf"]]), mensagens } });
  assert.deepEqual(todas.livres, []);
  assert.deepEqual(todas.impedidas.map((l) => [l.chave, l.motivo]), antes.livres.map((l) => [l.chave, "PAUSADO_FAMILIA"]), "cada mensagem pausada aparece");
});

test("pausa vale para aquele vencimento e perde para um impedimento de verdade", () => {
  const pausas = { familias: new Map<string, string>(), mensagens: pausadas(chaveDaMensagem("PARCELA_NO_DIA", "p1", "2027-01-14")) };
  assert.deepEqual(resumo(lista({ parcelas: [parcela("p1", "2027-01-14")], pausas }).livres), ["PARCELA_ANTES 2027-01-11"]);
  assert.deepEqual(resumo(lista({ parcelas: [parcela("p1", "2027-01-15")], pausas }).livres), ["PARCELA_ANTES 2027-01-12", "PARCELA_NO_DIA 2027-01-15"], "venceu em outro dia: é outra mensagem");
  const presa = lista({ parcelas: [parcela("p1", "2027-01-14", { bloqueio: "PIX_PRONTO" })], pausas: { ...pausas, familias: new Map([["c1", "pf"]]) } });
  assert.deepEqual(presa.impedidas.map((l) => l.motivo), ["PIX_PRONTO"]);
});

test("parcela nova no mesmo dia não entra na mensagem pausada; primeira confirmação pausada não conta como enviada", () => {
  const pausas = { familias: new Map<string, string>(), mensagens: pausadas(chaveDaMensagem("PARCELA_ANTES", "p1", "2027-01-14"), chaveDaMensagem("FESTA", "f9", "2027-01-25")) };
  const r = lista({ parcelas: [parcela("p1", "2027-01-14"), parcela("p2", "2027-01-14")], festas: [festa("f9", "2027-01-25", { clienteId: "c2" })], pausas });
  assert.deepEqual(r.livres.filter((l) => l.tipo === "PARCELA_ANTES").map((l) => l.parcelas.map((p) => p.parcelaId)), [["p2"]]);
  assert.deepEqual(r.livres.filter((l) => l.festa).map((l) => [l.tipo, l.temPrimeiro]), [["FESTA_SEGUNDA", false]]);
});

test("pausar a parcela que faltava não junta dias nem adianta a mensagem de ninguém", () => {
  // p1 já pausada quando p2 entrou no mesmo vencimento; f1 disputa o mesmo telefone na mesma semana.
  const e = { parcelas: [parcela("p1", "2027-01-14"), parcela("p2", "2027-01-14"), parcela("p3", "2027-01-15")], festas: [festa("f1", "2027-01-24")] };
  const k = (p: string) => chaveDaMensagem("PARCELA_ANTES", p, "2027-01-14");
  const dias = (r: ReturnType<typeof lista>) => [...r.livres, ...r.impedidas].flatMap((l) => l.chaves.map((c) => `${c} ${l.envio}`)).sort();
  const livre = lista(e), uma = lista({ ...e, pausas: { familias: new Map(), mensagens: pausadas(k("p1")) } });
  const duas = lista({ ...e, pausas: { familias: new Map(), mensagens: pausadas(k("p1"), k("p2")) } });
  assert.deepEqual(dias(uma), dias(livre));
  assert.deepEqual(dias(duas), dias(livre));
  assert.deepEqual(uma.livres.find((l) => l.chaves.includes(k("p2")))!.chaves, [k("p2")], "a livre só diz o que ela junta");
  const linha = duas.impedidas.find((l) => l.motivo === "PAUSADO_MENSAGEM")!;
  assert.deepEqual([linha.chaves, linha.pausas], [[k("p1"), k("p2")], [`id:${k("p1")}`, `id:${k("p2")}`]]);
});

test("quem passou do limite continua com esse motivo quando a família é pausada", () => {
  // O mesmo telefone em duas famílias: c2 não cabe no dia do vencimento.
  const e = { familias: [familia(1), familia(2, { telefone: familia(1).telefone })], parcelas: [parcela("p1", "2027-01-14"), parcela("p2", "2027-01-14", { clienteId: "c2" })] };
  const antes = lista(e), limite = antes.impedidas.filter((l) => l.motivo === "LIMITE_DE_MENSAGENS");
  assert.ok(limite.length > 0);
  const dona = limite[0].clienteId;
  const depois = lista({ ...e, pausas: { familias: new Map([[dona, "pf"]]), mensagens: new Map() } });
  assert.deepEqual(depois.impedidas.filter((l) => l.motivo === "LIMITE_DE_MENSAGENS"), limite);
  const pausada = depois.impedidas.filter((l) => l.motivo === "PAUSADO_FAMILIA");
  assert.ok(pausada.length > 0 && pausada.every((l) => l.pausas.join() === "pf"));
});

test("aviso da decisão: diz como a lista ficou, parcela por parcela, mesmo no pedido repetido", () => {
  const dados = { parcelas: [parcela("p1", "2027-01-14"), parcela("p2", "2027-01-14", { numero: 3 })], festas: [festa("f1", "2027-01-20")] };
  const tela = (chaves: string[] = [], daFamilia = false, extra: Partial<Parameters<typeof montarLista>[0]> = {}) => {
    const r = lista({ ...dados, ...extra, pausas: { familias: new Map(daFamilia ? [["c1", "x"]] : []), mensagens: new Map(chaves.map((k) => [k, "x"])) } });
    return { livres: r.livres, impedidas: r.impedidas } as unknown as ListaLembretes;
  };
  const livre = tela(), l = livre.livres.find((x) => x.chaves.length === 2)!, total = livre.livres.length, vazia = { ...livre, livres: [], impedidas: [] };
  assert.ok(total > 1);
  const mensagem = { acao: "pausar" as const, operacao: "o", alcance: "MENSAGEM" as const, chaves: l.chaves };
  const familiaToda = { acao: "pausar" as const, operacao: "o", alcance: "FAMILIA" as const, clienteId: "c1" };
  const pausada = tela(l.chaves), todas = tela([], true);
  const linhaM = pausada.impedidas[0], linhaF = todas.impedidas[0], voltar = { acao: "voltar" as const, pausas: ["x"] };
  // O grupo se dividiu: uma parcela pausada e a outra livre.
  const dividida = { ...livre, livres: [{ ...l, chaves: [l.chaves[1]] }], impedidas: [{ ...linhaM, chaves: [l.chaves[0]] }] } as ListaLembretes;
  // Parte pausada e parte presa pelo Pix; parte livre e parte fora da lista.
  const comPix = { ...livre, livres: [], impedidas: [{ ...linhaM, chaves: [l.chaves[0]] }, { ...linhaM, motivo: "PIX_CONFERIR", chaves: [l.chaves[1]] }] } as ListaLembretes;
  const soUma = { ...livre, livres: [{ ...l, chaves: [l.chaves[0]] }], impedidas: [] } as ListaLembretes;
  const desfeita = `Nada foi pausado, porque alguém já desfez essa pausa. ${l.familia} continua em Para lembrar.`;
  const partes = `A mensagem de ${l.familia} mudou. Confira as parcelas dela em Para lembrar e em Não lembrar agora.`;
  const sumiu = `Esta mensagem de ${l.familia} não aparece mais na lista.`;

  assert.equal(avisoDaDecisao(mensagem, l, pausada), `1 mensagem pausada para ${l.familia}.`);
  assert.equal(avisoDaDecisao(mensagem, l, livre), desfeita);
  for (const parcial of [dividida, comPix, soUma]) for (const [p, x] of [[mensagem, l], [voltar, linhaM]] as const) assert.equal(avisoDaDecisao(p, x, parcial), partes);
  assert.equal(avisoDaDecisao(mensagem, l, vazia), sumiu);

  assert.equal(avisoDaDecisao(familiaToda, l, todas), `${total} mensagens pausadas para ${l.familia}.`);
  const comNova = tela([], true, { parcelas: [...dados.parcelas, parcela("p3", "2027-01-28")] });
  assert.ok(comNova.impedidas.length > total);
  assert.equal(avisoDaDecisao(familiaToda, l, comNova), `${comNova.impedidas.length} mensagens pausadas para ${l.familia}.`, "conta a que entrou com a janela aberta");
  assert.equal(avisoDaDecisao(familiaToda, l, livre), desfeita);
  assert.equal(avisoDaDecisao(familiaToda, l, pausada), desfeita, "só uma mensagem pausada não é a família pausada");
  assert.equal(avisoDaDecisao(familiaToda, l, vazia), `${l.familia} não tem mais mensagens na lista.`);

  assert.equal(avisoDaDecisao(voltar, linhaM, livre), `A mensagem de ${l.familia} voltou para a lista.`);
  assert.equal(avisoDaDecisao(voltar, linhaM, pausada), `Ainda há uma pausa para ${l.familia}. Veja em Não lembrar agora.`);
  assert.equal(avisoDaDecisao(voltar, linhaM, vazia), sumiu);
  assert.equal(avisoDaDecisao(voltar, linhaF, livre), `${l.familia} voltou para a lista.`);
  assert.equal(avisoDaDecisao(voltar, linhaF, pausada), `${l.familia} voltou para a lista, mas ainda há mensagem pausada. Veja em Não lembrar agora.`);
  assert.equal(avisoDaDecisao(voltar, linhaF, todas), `Ainda há uma pausa para ${l.familia}. Veja em Não lembrar agora.`);
  const outroMotivo = tela([], false, { familias: [familia(1, { bloqueio: "PEDIU_PARA_PARAR" }), familia(2)] });
  for (const linha of [linhaM, linhaF]) assert.equal(avisoDaDecisao(voltar, linha, outroMotivo), `A pausa de ${l.familia} acabou, mas ainda há outro motivo para não lembrar.`);

  const liberar = { acao: "liberar" as const, parcelaId: "p1", fatos: [] };
  assert.equal(avisoDaDecisao(liberar, l, livre), `Lembrete de ${l.familia} liberado. Ele está em Para lembrar.`);
  assert.equal(avisoDaDecisao(liberar, l, outroMotivo), `Liberado, mas ainda há outro motivo para não lembrar ${l.familia}. Veja em Não lembrar agora.`);
  assert.equal(avisoDaDecisao(liberar, l, vazia), `Esta parcela de ${l.familia} não aparece mais na lista.`, "quitada depois de liberar");
});

test("conferido sem baixa: só aponta o botão quando ele existe; com outro sinal de pagamento, manda conferir", () => {
  const l = lista({ parcelas: [parcela("p1", "2027-01-14", { bloqueio: "PIX_CONFERIDO_SEM_BAIXA" })] }).impedidas[0];
  const linha = (liberar: boolean) => ({ ...l, texto: null, liberar: liberar ? { parcelaId: "p1", fatos: [] } : null });
  assert.match(acaoDaLinha(linha(true), true), /libere o lembrete/);
  assert.match(acaoDaLinha(linha(false), true), /Confira em Contas a receber antes de cobrar/);
  assert.doesNotMatch(acaoDaLinha(linha(false), true), /fale com a família|libere/);
  assert.equal(acaoDaLinha(linha(false), false), MOTIVOS.PIX_CONFERIDO_SEM_BAIXA.acao, "sem a tabela, o texto de antes");
});
