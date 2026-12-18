import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { flagLigada } from "../config/ler.ts";

/**
 * Fiação da equipe da festa (M02-F1), lida pela fonte: flag desligada por padrão nas rotas e na tela, nenhum vínculo com
 * plano, financeiro, contas a pagar ou IA, e o cancelamento da contratação encerrando a equipe no mesmo tx.
 */
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fonte = (p: string) => readFileSync(resolve(raiz, p), "utf8");
const ROTAS = ["app/api/admin/equipe/prestadores/route.ts", "app/api/admin/festas/[festaId]/equipe/route.ts"];

test("EQUIPE_ENABLED: desligada sem a variável; só \"true\" liga", () => {
  assert.equal(flagLigada("EQUIPE_ENABLED", {}), false);
  assert.equal(flagLigada("EQUIPE_ENABLED", { EQUIPE_ENABLED: "false" }), false);
  assert.equal(flagLigada("EQUIPE_ENABLED", { EQUIPE_ENABLED: "true" }), true);
  assert.match(fonte("lib/equipe/service.ts"), /export function equipeLigada\(env: Ambiente = process\.env\) \{ return flagLigada\('EQUIPE_ENABLED', env\); \}/);
});

test("rotas: cada handler confere a flag antes de tudo e, desligada, responde como rota inexistente (C9)", () => {
  const http = fonte("lib/equipe/http.ts");
  assert.match(http, /import \{ notFound \} from 'next\/navigation';/);
  assert.match(http, /export function desligada\(\): never \{ notFound\(\); \}/);
  assert.doesNotMatch(http, /EQUIPE_DESLIGADA/, 'nenhum código que revele a função');
  const proxy = fonte("proxy.ts");
  // QA r2 (P3-e): a reescrita fica na saída "passar" e passa por comIndexacao/comMoldura/comContagem como a rota inexistente
  // (cabeçalhos comparados em components/admin/contrato-proxy.test.ts).
  assert.match(proxy, /const passar = equipeDesligadaNoCaminho\(request\.nextUrl\.pathname, process\.env\)\s*\? NextResponse\.rewrite\(new URL\(DESTINO_INEXISTENTE, request\.url\)/);
  assert.match(proxy, /return comContagem\(comMoldura\(comIndexacao\(passar\), politica\), request, host, "passar"\);/);
  for (const rota of ROTAS) {
    const s = fonte(rota);
    const handlers = [...s.matchAll(/function (GET|POST|PUT|PATCH|DELETE)\b[^{]*\{([\s\S]*?)\n\}\)?;?\n/g)];
    assert.ok(handlers.length >= 2, `${rota}: handlers não encontrados`);
    for (const [, metodo, corpo] of handlers) {
      const linhas = corpo.split("\n").map((l) => l.trim()).filter(Boolean);
      assert.ok(linhas.some((l) => l === "if (!equipeLigada()) return desligada();"), `${rota} ${metodo} sem a flag`);
      const iFlag = corpo.indexOf("equipeLigada()");
      for (const depois of ["exigirApiAdminCrmDisponivel", "comandar", "consultar"]) {
        const j = corpo.indexOf(depois);
        if (j >= 0) assert.ok(iFlag < j, `${rota} ${metodo}: flag depois de ${depois}`);
      }
    }
  }
});

test("tela: a aba Equipe só existe com a flag ligada", () => {
  const consolo = fonte("components/festas/FestaConsole.tsx");
  assert.match(consolo, /equipeEnabled\s*=\s*false/);
  assert.match(consolo, /\.\.\.\(equipeEnabled\s*\?\s*\['Equipe'\]\s*:\s*\[\]\)/);
  assert.match(consolo, /aba\s*===\s*'Equipe'\s*&&\s*festaId\s*&&\s*equipeEnabled\s*&&\s*<FestaEquipe/);
  assert.match(fonte("app/admin/festas/[festaId]/page.tsx"), /equipeEnabled=\{equipeLigada\(\)\}/);
});

test("escopo: equipe não importa plano, financeiro, contas a pagar, pagamentos nem IA, e não escreve nessas tabelas", () => {
  for (const arquivo of ["lib/equipe/service.ts", "lib/contratos/services/equipe-cancelamento.service.ts", "lib/equipe/domain.ts", "lib/equipe/schema.ts", "lib/equipe/http.ts", ...ROTAS]) {
    const s = fonte(arquivo);
    const imports = [...s.matchAll(/from ['"]([^'"]+)['"]/g)].map((m) => m[1]);
    for (const i of imports) assert.doesNotMatch(i, /assinatura|recursos-plano|financeiro|pagamentos|contas|\/ai\/|\/ia\/|openai|anthropic/i, `${arquivo} importa ${i}`);
    assert.doesNotMatch(s, /(INSERT INTO|UPDATE|DELETE FROM)\s+(public\.)?(financeiro_|titulos|contas_pagar|assinatura_)/i, `${arquivo} escreve fora da equipe`);
  }
});

test("cancelamento da contratação encerra a equipe no mesmo tx, depois do estorno de crédito", () => {
  const s = fonte("lib/contratos/services/cancelamento.service.ts");
  assert.match(s, /import \{encerrarEquipeDoContrato\} from '\.\/equipe-cancelamento\.service';/);
  const i = s.indexOf("await encerrarEquipeDoContrato(tx, autoridade.empresaId, id, s.usuario_id, motivo);");
  assert.ok(i > 0 && s.indexOf("reverterCreditoSemBaixa") < i, "encerrarEquipeDoContrato com o tx do cancelamento, depois do estorno");
});
