import test from "node:test";
import assert from "node:assert/strict";
import { carregarModulo } from "../../acessos/teste-carregador.ts";
import { gerarPdfDocumentoContrato, renderizarContratoOficial, renderizarDocumentoContrato } from "../documento/index.ts";
import type { ContratoSnapshotV1 } from "../repositories";
import type { CondicaoPagamento } from "../../comercial/condicao-pagamento";
import { partesDaTabela, valorFinalContrato } from "./snapshot-core.ts";

/** 177: o contrato gerado pelo montador REAL usa a conta que a condição gravou. Completa, 50 pagantes, dia de semana. */
const { montarSnapshotContratoV1 } = carregarModulo("lib/contratos/services/contrato.service.ts", { "lib/db/postgres": {} }) as {
  montarSnapshotContratoV1: (input: unknown) => ContratoSnapshotV1;
};
const condicao = (extra: Partial<CondicaoPagamento> = {}): CondicaoPagamento => ({ schemaVersao: 1, forma: "PIX_AVISTA", descontoPercentual: 10, pretendida: null, aprovada: null, revisaoStatus: "DISPENSADA", ...extra });
const endereco = { cep: "70800000", logradouro: "SQN 000", numero: "10", complemento: null, bairro: "Asa Norte", cidade: "Brasília", uf: "DF" };
function contrato(condicaoPagamento: CondicaoPagamento, extra: Record<string, unknown> = {}) {
  const fechamento = { id: "f", status: "AGUARDANDO_CONTRATO", origemFechamento: "CLIENTE", dataEvento: "2027-04-20", horarioInicio: "18:00:00", horarioFim: "22:00:00", convidados: 50, convidadosFaturados: 50,
    idadeAniversarianteEvento: 6, temaFesta: "Ciência", buffetStatus: "PENDENTE", categoriaHorario: "PADRAO", categoriaPrecoAplicada: "PADRAO", formaPagamentoPretendida: condicaoPagamento.forma, condicaoPagamento,
    valorPacoteBase: 9190, descontoPercentual: 15, valorDescontoPacote: 1378.5, valorPacoteAplicado: 7811.5, valorAdicionais: 0, valorTabela: 7811.5, valorNegociado: null, valorAprovado: null, ...extra };
  const cliente = { id: "c", tipoPessoa: "PF", nomeCompleto: "João da Silva", cpf: "12345678909", cnpj: null, telefone: "61999999999", whatsapp: "61999999999", email: "joao@example.com", ...endereco };
  return montarSnapshotContratoV1({ fechamento, cliente, aniversariante: { id: "a", nome: "Maria", dataNascimento: "2020-05-10", temaPadrao: null }, responsavelAdicional: null, adicionais: [],
    referencias: { pacoteId: "p", pacoteCodigo: "COMPLETA", pacoteNome: "Festa Completa", pacoteDuracaoMinutos: 240, tabelaPrecoId: "t", tabelaPrecoCodigo: "2026", tabelaPrecoNome: "Tabela 2026" } });
}
const limpo = (s: string) => s.replace(/\u00a0/g, " ");
const resumo = (snapshot: ContratoSnapshotV1) => limpo(renderizarDocumentoContrato({ snapshot, numeroVersao: 1, snapshotHash: "a".repeat(64) }).linhas.map((l) => l.texto).join("\n"));
const clausula2 = (snapshot: ContratoSnapshotV1) => limpo(renderizarContratoOficial({ snapshot, numeroVersao: 1, snapshotHash: "a".repeat(64) })!.clausulas[1].texto);

test("contrato novo com a soma: R$ 6.892,50 no snapshot, na cláusula do valor e no resumo, com a conta explicada", () => {
  const s = contrato(condicao({ somaDescontoDia: true }));
  assert.equal(s.comercial.valorFinalContrato, 6892.5);
  assert.equal(s.comercial.valorDescontoFormaPagamento, 919);
  assert.equal(s.comercial.baseDescontoFormaPagamento, 9190);
  assert.match(clausula2(s), /R\$ 6\.892,50/);
  const texto = resumo(s);
  assert.match(texto, /Valor final desta contratação: R\$ 6\.892,50/);
  assert.match(texto, /Desconto da forma de pagamento: 10% do valor cheio de R\$ 9\.190,00, somado ao desconto do pacote \(R\$ 919,00\)/);
  assert.ok(gerarPdfDocumentoContrato(renderizarDocumentoContrato({ snapshot: s, numeroVersao: 1, snapshotHash: "a".repeat(64) })).length > 0);
});

test("fechamento antigo (sem a marca) gera o contrato de sempre: R$ 7.030,35, mesmo texto e nenhum campo novo", () => {
  const s = contrato(condicao());
  assert.equal(s.comercial.valorFinalContrato, 7030.35);
  assert.equal("baseDescontoFormaPagamento" in s.comercial, false, "o hash do snapshot antigo não muda");
  assert.match(clausula2(s), /R\$ 7\.030,35/);
  assert.match(resumo(s), /Desconto da forma de pagamento: 10% \(R\$ 781,15\)/);
});

test("valor aprovado diferente da tabela: o Pix incide sobre o combinado, mesmo com a marca", () => {
  const s = contrato(condicao({ somaDescontoDia: true }), { valorNegociado: 7000, valorAprovado: 7000 });
  assert.equal(s.comercial.valorFinalContrato, 6300);
  assert.equal("baseDescontoFormaPagamento" in s.comercial, false);
  assert.match(resumo(s), /Desconto da forma de pagamento: 10% \(R\$ 700,00\)/);
});

test("condição que soma sem a conta de tabela é erro, nunca um valor diferente em silêncio", () => {
  assert.throws(() => valorFinalContrato({ valorAprovado: null, valorTabela: 7811.5, condicaoPagamento: condicao({ somaDescontoDia: true }) }), /exige a conta de tabela/);
  assert.equal(partesDaTabela({}, condicao()), null);
});
