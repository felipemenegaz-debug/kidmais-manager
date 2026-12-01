import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("Pacotes é uma área nova e o PDF continua Tabela de pacotes", () => {
  const pacotes = readFileSync("components/admin/PacotesAdmin.tsx", "utf8");
  const configuracoes = readFileSync("app/admin/configuracoes/page.tsx", "utf8");
  const pdf = readFileSync("components/admin/TabelaPacotesPdf.tsx", "utf8");
  assert.match(pacotes, /Criar pacote/);
  assert.match(pacotes, /Cancelar/);
  assert.match(pacotes, /Duração da festa/);
  assert.match(pacotes, /duracaoMinutos/);
  assert.match(pacotes, /Criação administrativa/);
  assert.equal(pacotes.includes('Duração em minutos'), false);
  assert.equal(pacotes.includes('htmlFor="codigo"'), false);
  assert.match(pacotes, /\{atual && <label htmlFor="motivo">/);
  assert.match(pacotes, /Arquivar/);
  assert.equal(pacotes.includes(">Excluir<"), false);
  assert.match(configuracoes, /Tabela de pacotes e preços/);
  assert.match(configuracoes, /href="\/admin\/configuracoes\/pacotes"/);
  assert.match(pdf, /Tabela de pacotes/);
});
