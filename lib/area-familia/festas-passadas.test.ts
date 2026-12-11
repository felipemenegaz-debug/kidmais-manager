import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { abasVisiveis } from "./formato.ts";
import { carregarModulo } from "../acessos/teste-carregador.ts";
import type * as Passadas from "./festas-passadas.ts";

// Festas passadas (subfatia 2), partes sem banco. As regras com banco estão em festas-passadas.postgres.test.ts.
const vazio = {};
const { festaPedida, SQL_FIM_DA_CONSULTA } = carregarModulo("lib/area-familia/festas-passadas.ts", {
  "contratos/repositories/contrato.repository": vazio,
  "area-familia/acesso": { SQL_FECHAMENTO_AREA: "(fechamento)" },
  "area-familia/varias-festas": { SQL_FESTAS_DO_CADASTRO: "SELECT 1" },
}) as unknown as typeof Passadas;

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

test("id da festa pedida: só um UUID, normalizado em minúsculas; o resto é ignorado", () => {
  assert.equal(festaPedida(ID), ID);
  assert.equal(festaPedida(ID.toUpperCase()), ID);
  for (const v of [undefined, null, "", "abc", `${ID} `, ` ${ID}`, `${ID}x`, [ID], [ID, ID], 42, { id: ID }, `${ID};DROP`]) {
    assert.equal(festaPedida(v), null, `recusa ${JSON.stringify(v)}`);
  }
});

test("prazo da consulta: fim do dia data_evento + 5 anos, em São Paulo", () => {
  assert.match(SQL_FIM_DA_CONSULTA, /fe\.data_evento \+ interval '5 years'\)::date \+ 1/);
  assert.match(SQL_FIM_DA_CONSULTA, /AT TIME ZONE 'America\/Sao_Paulo'/);
});

test("abas da festa passada: Festa, Pagamentos e Documentos, para qualquer papel e com ou sem a 125", () => {
  for (const papel of ["CONTRATANTE", "SEGUNDO_RESPONSAVEL"] as const) {
    for (const disponivel of [true, false]) {
      assert.deepEqual(abasVisiveis({ papel, acoes: { disponivel }, consulta: { festaId: ID } }).map((a) => a.id), ["festa", "pagamentos", "documentos"]);
    }
  }
  assert.deepEqual(abasVisiveis({ papel: "CONTRATANTE", acoes: { disponivel: true } }).map((a) => a.id), ["inicio", "festa", "pagamentos", "pendencias", "documentos", "pessoas"], "sem consulta, nada muda");
});

test("página: festa passada lida pela sessão revalidada, na mesma transação, protegida por ponto de salvamento", () => {
  const s = readFileSync("app/b/[empresa]/minha-festa/page.tsx", "utf8");
  const ordem = ["lerSessao(tx, empresa, token)", "atual.sessaoId !== primeira.sessaoId", 'SAVEPOINT lista_passadas', "listarFestasPassadas(tx, atual)",
    "alvoDaFestaPassada(tx, atual, pedida)", "ROLLBACK TO SAVEPOINT lista_passadas", "SAVEPOINT leitura_passada", "lerMinhaFesta(tx, atual, hojeBrasilia(), passada)",
    "ROLLBACK TO SAVEPOINT leitura_passada", "dados ??= await lerMinhaFesta(tx, atual, hojeBrasilia(), null)"];
  let ultimo = -1;
  for (const marco of ordem) {
    const i = s.indexOf(marco);
    assert.ok(i > ultimo, `page.tsx: ${marco} fora de ordem ou ausente`);
    ultimo = i;
  }
  assert.ok(!/alvoDaFestaPassada\((db\(\)|tx, primeira)/.test(s) && !/listarFestasPassadas\((db\(\)|tx, primeira)/.test(s), "nunca pela sessão de fora");
  assert.ok(!s.includes("cookies()).set") && !s.includes("trocarFesta"), "ler uma festa passada não troca cookie nem sessão");
});

test("rota de documento: `festa` obrigatória e estrita, conferida pela sessão revalidada; recusa é o mesmo 404", () => {
  const s = readFileSync("app/b/[empresa]/minha-festa/api/documento/route.ts", "utf8");
  assert.match(s, /const festa = z\.string\(\)\.uuid\(\);/);
  assert.ok(!s.includes("festaPedida === undefined"), "sem festa não há atalho para a festa do cookie");
  const daSessao = s.indexOf("if (festaPedida.toLowerCase() === atual.festaId) return adquirirDocumentoFamilia(tx, atual,");
  assert.ok(daSessao > s.indexOf("atual.sessaoId !== sessao.sessaoId") && daSessao < s.indexOf("alvoDaFestaPassada(tx, atual, festaPedida)"),
    "a festa da sessão só quando é a pedida, depois da revalidação; outra festa só como passada");
  assert.equal((s.match(/\.strict\(\)/g) ?? []).length, 3, "os três pedidos continuam estritos");
  assert.ok(s.indexOf("alvoDaFestaPassada(tx, atual, festaPedida)") > s.indexOf("atual.sessaoId !== sessao.sessaoId"), "conferida depois da revalidação");
  assert.match(s, /if \(!passada\) return \{ ok: false as const, motivo: "NAO_ENCONTRADO" as const \};/);
  assert.ok(s.indexOf("limitarLeituraDaSessao(") < s.indexOf("alvoDaFestaPassada("), "o limite continua pela raiz, antes da leitura");
  const repetido = s.indexOf("new Set(request.nextUrl.searchParams.keys()).size !== [...request.nextUrl.searchParams.keys()].length) return naoEncontrada();");
  assert.ok(repetido > 0 && repetido < s.indexOf("pedido.safeParse("), "parâmetro repetido (?festa=a&festa=b) é recusado antes de validar");
});

test("Pix e ações continuam presos à festa da sessão: não recebem festa", () => {
  for (const rota of ["app/b/[empresa]/minha-festa/api/pix/route.ts", "app/b/[empresa]/minha-festa/api/acao/route.ts"]) {
    const s = readFileSync(rota, "utf8");
    assert.ok(!s.includes("festas-passadas") && !s.includes("alvoDaFestaPassada"), `${rota}: sem festa passada`);
  }
});

test("tela: festa passada só para consulta, sem contagem, sem Início, com volta e documentos da mesma festa", () => {
  const s = readFileSync("components/area-familia/AreaFamilia.tsx", "utf8");
  const tem = (x: string, msg?: string) => assert.ok(s.includes(x), msg ?? x);
  tem("Festa de {dataCurta(festa.data)}, só para consulta");
  tem("Voltar para a festa atual");
  tem("Festas anteriores");
  tem("festa && !consulta ? <strong className={styles.contagem}>", "sem contagem na consulta");
  tem('useState<Aba>(consulta ? "festa" : "inicio")', "abre na aba Festa");
  tem("href={`${base}?festa=${encodeURIComponent(f.id)}`}", "festa anterior por GET, sem trocar cookie");
  tem("&festa=${encodeURIComponent(dados.festaId)}", "documento pede sempre a festa exibida");
  tem("festas.length + passadas.length > 1", "lista com mais de uma festa no total");
});

test("tela: festa passada marcada no herói, faixa sem região viva, cardápio sem promessa, volta por link e links travados na troca", () => {
  const s = readFileSync("components/area-familia/AreaFamilia.tsx", "utf8");
  assert.match(s, /consulta \? "Você está vendo uma festa anterior" : "Esta é a área da sua festa"/);
  assert.match(s, /<p className=\{styles\.consulta\} data-testid="festa-consulta">/, "faixa sem role=status");
  assert.match(s, /dados\.consulta \? "Cardápio não registrado\." : "O buffet ainda vai combinar o cardápio com você\."/);
  assert.match(s, /f\.atual && consulta \? \(\s*<a key=\{f\.id\} className=\{styles\.aba\} href=\{base\}>/, "em consulta, a festa da sessão é link");
  assert.ok(!s.includes("window.location.assign(base)"), "sem botão que navega");
  assert.match(s, /onClick=\{\(e\) => \{ if \(trocando !== null\) e\.preventDefault\(\); \}\}/, "links travados durante a troca");
});
