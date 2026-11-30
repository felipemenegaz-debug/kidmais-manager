import assert from "node:assert/strict";
import test from "node:test";
import type { ConfiguracaoAgendaRecord } from "../disponibilidade/repositories/models.ts";
import { gerarHorariosCandidatos } from "../disponibilidade/services/horario.utils.ts";
import { AJUSTE_INICIO_OPCOES_LADO, depoisEfetivo, normalizarAjuste, textoAjusteInicio } from "./ajuste-inicio.ts";
import { ajusteInicioAGravar, exigirIdaSoComSaloes, type AgendaEscopo, type AjusteGravado, type AjusteInformado, type SalvarAgenda } from "./configuracao-unidade.ts";
import { AVISO_IDA_SO_SALOES } from "./saloes-liberacao.ts";
import { versaoAgenda, type LinhaHorarioProjecao, type ProjecaoVersao } from "./versao-agenda.ts";

// H-2a (30/11/2026, plano "Agenda ajuste do inicio H-2" §5 e §7): minutos diferentes antes e depois, sem tela nova.

const turno = (inicio: string, fim: string, antes: number, depois?: number, passo = 30): ConfiguracaoAgendaRecord => ({
  id: "T", codigo: "TURNO_1", nome: "Tarde", horarioInicioPadrao: inicio, horarioFimPadrao: fim,
  toleranciaInicioMinutos: antes, toleranciaInicioDepoisMinutos: depois, passoInicioMinutos: passo, ordemExibicao: 1, ativo: true,
});
const ajustes = (c: ConfiguracaoAgendaRecord) => gerarHorariosCandidatos(c).map((x) => x.ajusteMinutos);
const inicios = (c: ConfiguracaoAgendaRecord) => gerarHorariosCandidatos(c).map((x) => `${x.inicio}-${x.fim}:${x.ajusteMinutos}`);

test("H-2: candidatos de −antes a +depois", () => {
  assert.deepEqual(ajustes(turno("15:00:00", "19:00:00", 60, 0)), [-60, -30, 0], "60/0");
  assert.deepEqual(ajustes(turno("15:00:00", "19:00:00", 0, 60)), [0, 30, 60], "0/60");
  assert.deepEqual(ajustes(turno("15:00:00", "19:00:00", 60, 30)), [-60, -30, 0, 30], "60/30");
  assert.deepEqual(ajustes(turno("15:00:00", "19:00:00", 30, 30)), [-30, 0, 30], "30/30");
  assert.deepEqual(ajustes(turno("15:00:00", "19:00:00", 0, 0)), [0], "0/0");
  assert.deepEqual(ajustes(turno("15:00:00", "19:00:00", 45, 45, 15)), [-45, -30, -15, 0, 15, 30, 45], "legado 45/45 passo 15");
  // Sem o "depois" no registro (memória, regras antigas): igual ao antes, como na H-1.
  assert.deepEqual(ajustes(turno("15:00:00", "19:00:00", 30)), [-30, 0, 30], "depois ausente = antes");
  // Duração sempre a do horário.
  assert.deepEqual(inicios(turno("14:00:00", "15:00:00", 0, 60)), ["14:00-15:00:0", "14:30-15:30:30", "15:00-16:00:60"]);
});

test("H-2: corte no limite do dia dos dois lados", () => {
  // 22:00–23:00 com 0/60: 23:00 terminaria 24:00 (fora); 22:30 termina 23:30 (cabe).
  assert.deepEqual(inicios(turno("22:00:00", "23:00:00", 0, 60)), ["22:00-23:00:0", "22:30-23:30:30"]);
  // 00:30–04:30 com 60/0: 23:30 do dia anterior não existe.
  assert.deepEqual(inicios(turno("00:30:00", "04:30:00", 60, 0)), ["00:00-04:00:-30", "00:30-04:30:0"]);
});

test("H-2: textos dos quatro casos", () => {
  assert.deepEqual([...AJUSTE_INICIO_OPCOES_LADO], [0, 30, 60, 90, 120, 150, 180]);
  assert.match(textoAjusteInicio(60, 0), /^As famílias poderão escolher começar até 60 minutos antes do horário original, quando a agenda do dia permitir\.$/);
  assert.match(textoAjusteInicio(0, 60), /^As famílias poderão escolher começar até 60 minutos depois do horário original, quando a agenda do dia permitir\.$/);
  assert.equal(textoAjusteInicio(60, 60), textoAjusteInicio(60), "iguais = texto da H-1");
  assert.match(textoAjusteInicio(60, 30), /^As famílias poderão escolher começar até 60 minutos antes ou até 30 minutos depois do horário original, quando a agenda do dia permitir\.$/);
  assert.equal(textoAjusteInicio(0, 0), textoAjusteInicio(0));
  for (const [a, d] of [[60, 0], [0, 60], [60, 30], [45, 45]]) assert.doesNotMatch(textoAjusteInicio(a!, d!), /de \d+ em \d+/);
});

test("H-2: forma canônica e depois efetivo", () => {
  assert.deepEqual(normalizarAjuste({ antes: 30, depois: 30 }), { antes: 30, depois: null });
  assert.deepEqual(normalizarAjuste({ antes: 0, depois: 60 }), { antes: 0, depois: 60 });
  assert.deepEqual(normalizarAjuste({ antes: 60, depois: null }), { antes: 60, depois: null });
  assert.equal(depoisEfetivo(60, null), 60);
  assert.equal(depoisEfetivo(60, undefined), 60);
  assert.equal(depoisEfetivo(60, 0), 0);
});

const g = (antes: number, depois: number | null, passo = 30): AjusteGravado => ({ antes, depois, passo });
const par = (antes: number, depois: number): AjusteInformado => ({ ajusteInicioAntesMinutos: antes, ajusteInicioDepoisMinutos: depois });
const gravar = (i: AjusteInformado, atual: AjusteGravado | null, disponivel = true) => ajusteInicioAGravar(i, atual, "Tarde", disponivel);

test("H-2: o que gravar — formato inválido", () => {
  assert.throws(() => gravar({ ajusteInicioAntesMinutos: 60 }, g(60, null)), /antes e depois do horário Tarde/, "60/NULL recebe só o antes");
  assert.throws(() => gravar({ ajusteInicioDepoisMinutos: 60 }, g(60, null)), /antes e depois do horário Tarde/, "só o depois");
  assert.throws(() => gravar({ ajusteInicioMinutos: 60, ...par(60, 60) }, g(60, null)), /de uma forma só/, "legado junto com o par");
  try { gravar({ ajusteInicioAntesMinutos: 60 }, null); } catch (e) { assert.equal((e as { code?: string }).code, "DADOS_INVALIDOS"); }
});

test("H-2: o que gravar — nada mantém os três; horário novo nasce 0/NULL/30; herdado copia os três", () => {
  assert.deepEqual(gravar({}, null), g(0, null));
  assert.deepEqual(gravar({}, g(0, 60)), g(0, 60));
  assert.deepEqual(gravar({}, g(45, null, 15)), g(45, null, 15));
});

test("H-2: o que gravar — legado", () => {
  // Igual ao antes com depois diferente gravado: mantém (a tela da H-1 não apaga o "depois").
  assert.deepEqual(gravar({ ajusteInicioMinutos: 0 }, g(0, 60)), g(0, 60));
  assert.deepEqual(gravar({ ajusteInicioMinutos: 60 }, g(60, 0)), g(60, 0));
  // Diferente: simétrico com NULL explícito.
  assert.deepEqual(gravar({ ajusteInicioMinutos: 30 }, g(0, 60)), g(30, null));
  assert.deepEqual(gravar({ ajusteInicioMinutos: 0 }, g(60, 0)), g(0, null));
  // 45/15 intacto.
  assert.deepEqual(gravar({ ajusteInicioMinutos: 45 }, g(45, null, 15)), g(45, null, 15));
  // §11.5: mudar para fora do passo 30 é recusado antes do SQL.
  assert.throws(() => gravar({ ajusteInicioMinutos: 45 }, g(60, null)), /precisa ser de 30 em 30/);
});

test("H-2: o que gravar — par", () => {
  // Igual ao efetivo: mantém os três (inclusive o NULL e o passo legado).
  assert.deepEqual(gravar(par(60, 60), g(60, null)), g(60, null));
  assert.deepEqual(gravar(par(45, 45), g(45, null, 15)), g(45, null, 15));
  assert.deepEqual(gravar(par(0, 60), g(0, 60)), g(0, 60));
  // Mudança: passo 30 e forma canônica.
  assert.deepEqual(gravar(par(0, 60), g(30, null)), g(0, 60));
  assert.deepEqual(gravar(par(60, 0), null), g(60, 0));
  assert.deepEqual(gravar(par(60, 60), g(0, 60)), g(60, null), "simétrico grava NULL");
  assert.deepEqual(gravar(par(60, 30), g(45, null, 15)), g(60, 30), "45/15 trocando os dois lados");
  // Os dois 0: desligado, passo mantido.
  assert.deepEqual(gravar(par(0, 0), g(45, null, 15)), g(0, null, 15));
  assert.deepEqual(gravar(par(0, 0), g(0, 60)), g(0, null));
  // D-H2-3: 45/15 mudando só um lado (o outro continua 45) é recusado.
  assert.throws(() => gravar(par(45, 60), g(45, null, 15)), /de 30 em 30 minutos, antes e depois/);
  assert.throws(() => gravar(par(0, 45), g(45, null, 15)), /de 30 em 30 minutos, antes e depois/);
  assert.throws(() => gravar(par(15, 30), null), /de 30 em 30/);
});

test("H-2: sem a 143, assimetria é AJUSTE_DEPOIS_INDISPONIVEL; simétrico continua aceito", () => {
  assert.throws(() => gravar(par(0, 60), g(30, null), false), (e: Error & { code?: string }) => e.code === "AJUSTE_DEPOIS_INDISPONIVEL");
  assert.throws(() => gravar(par(60, 0), null, false), (e: Error & { code?: string }) => e.code === "AJUSTE_DEPOIS_INDISPONIVEL");
  assert.deepEqual(gravar(par(60, 60), g(30, null), false), g(60, null));
  assert.deepEqual(gravar(par(0, 0), g(30, null), false), g(0, null));
  assert.deepEqual(gravar({ ajusteInicioMinutos: 90 }, g(30, null), false), g(90, null));
});

test("H-2: ida a mais de um salão recusa mudança do antes ou do depois pelo par", () => {
  const antes = {
    escopo: { estabelecimentoId: null, nome: "Unidade", configurado: true },
    config: { modo: "FIXO", capacidadeTipo: "POR_HORARIO", limiteFestasDia: 4, intervaloMinimoMinutos: 60, configuradoPor: null, configuradoEm: "2026-10-31" },
    saloes: [{ id: "s1", nome: "Salão 1", capacidadeConvidados: 80 }],
    combinados: [],
    horarios: [
      { id: "h1", codigo: "TURNO_1", nome: "Manhã", inicio: "10:00", fim: "14:00", dias: [6, 7], capacidade: 1, desativadoAPartirDe: null, saloes: [], ajusteInicioMinutos: 0, ajusteInicioAntesMinutos: 0, ajusteInicioDepoisMinutos: 60, herdado: false, festasFuturas: { quantidade: 0, proxima: null, ultima: null } },
    ],
    versaoAgenda: "v", maisDeUmSalaoLiberado: true, ajusteDepoisDisponivel: true,
  } as AgendaEscopo;
  const ida = (ajuste: AjusteInformado): SalvarAgenda => ({
    estabelecimentoId: null, modo: "FIXO", capacidadeTipo: "POR_SALAO", limiteFestasDia: 4, intervaloMinimoMinutos: 60,
    saloes: [{ id: "s1", nome: "Salão 1", capacidadeConvidados: 80 }, { nome: "Salão 2", capacidadeConvidados: 60 }],
    horarios: [{ id: "h1", nome: "Manhã", inicio: "10:00", fim: "14:00", dias: [6, 7], capacidade: 2, saloes: ["Salão 1", "Salão 2"], ...ajuste }],
    versaoEsperada: "v",
  });
  assert.doesNotThrow(() => exigirIdaSoComSaloes(ida({}), antes), "ausente");
  assert.doesNotThrow(() => exigirIdaSoComSaloes(ida(par(0, 60)), antes), "par igual");
  assert.doesNotThrow(() => exigirIdaSoComSaloes(ida({ ajusteInicioMinutos: 0 }), antes), "legado igual ao antes");
  for (const p of [par(0, 30), par(30, 60), par(0, 0)]) {
    assert.throws(() => exigirIdaSoComSaloes(ida(p), antes), (e: Error) => e.message === AVISO_IDA_SO_SALOES, JSON.stringify(p));
  }
});

const linha = (id: string, extra: Partial<LinhaHorarioProjecao> = {}): LinhaHorarioProjecao => ({
  id, codigo: "TURNO_1", nome: "Tarde", inicio: "15:00:00.000000", fim: "19:00:00.000000", dias_semana: null, capacidade: 1,
  ordem_exibicao: 1, ativo: true, horario_livre: false, desativado_a_partir_de: null, tolerancia_inicio_minutos: 60, passo_inicio_minutos: 30,
  tolerancia_inicio_depois_minutos: null, ...extra,
});
const projecao = (proprio: boolean, h: LinhaHorarioProjecao): ProjecaoVersao => ({
  empresaId: "33333333-3333-4333-8333-333333333333", estabelecimentoId: null, v098: false,
  config: { modo: "FIXO", capacidade_tipo: "POR_HORARIO", limite_festas_dia: null, intervalo_minimo_minutos: 60 },
  saloes: [], proprios: proprio ? [h] : [], nivel: proprio ? "PROPRIO" : "GLOBAL", herdados: proprio ? [] : [h], vinculos: [],
});

test("H-2: versão — NULL igual à referência anterior; 60/NULL, 60/0 e 0/60 diferentes entre si (próprio e herdado)", () => {
  const H = "22222222-2222-4222-8222-222222222222";
  for (const proprio of [true, false]) {
    // Referência de antes da 143: a mesma linha sem o campo (como o código da H-1 montava a tupla).
    const { tolerancia_inicio_depois_minutos: _d, ...semCampo } = linha(H);
    void _d;
    const referencia = versaoAgenda(projecao(proprio, semCampo as LinhaHorarioProjecao));
    const nulo = versaoAgenda(projecao(proprio, linha(H)));
    assert.equal(nulo, referencia, "depois NULL não muda a versão");
    const v600 = versaoAgenda(projecao(proprio, linha(H, { tolerancia_inicio_depois_minutos: 0 })));
    const v060 = versaoAgenda(projecao(proprio, linha(H, { tolerancia_inicio_minutos: 0, tolerancia_inicio_depois_minutos: 60 })));
    assert.equal(new Set([nulo, v600, v060]).size, 3, `próprio=${proprio}`);
    assert.throws(() => versaoAgenda(projecao(proprio, linha(H, { tolerancia_inicio_depois_minutos: "60" as unknown as number }))), /depois não é inteiro/);
  }
});
