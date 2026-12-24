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
const ROTAS = ["app/api/admin/equipe/prestadores/route.ts", "app/api/admin/equipe/prestadores/[prestadorId]/remover-dados/route.ts", "app/api/admin/festas/[festaId]/equipe/route.ts", "app/api/admin/festas/[festaId]/equipe/convites/route.ts", "app/api/admin/equipe/regras/route.ts"];
const PUBLICA = "app/api/acesso/equipe/route.ts";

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
  for (const rota of [...ROTAS, PUBLICA]) {
    const s = fonte(rota);
    const handlers = [...s.matchAll(/function (GET|POST|PUT|PATCH|DELETE)\b[^{]*\{([\s\S]*?)\n\}\)?;?\n/g)];
    assert.ok(handlers.length >= (rota === PUBLICA ? 1 : 2), `${rota}: handlers não encontrados`);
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
  assert.match(consolo, /\.\.\.\(equipeEnabled\s*\?\s*\['Equipe',\s*'Fornecedores'\]\s*:\s*\[\]\)/);
  // M02-F6: a aba Fornecedores segue a mesma chave.
  assert.match(consolo, /aba\s*===\s*'Fornecedores'\s*&&\s*festaId\s*&&\s*equipeEnabled\s*&&\s*<FestaFornecedores/);
  assert.match(consolo, /aba\s*===\s*'Equipe'\s*&&\s*festaId\s*&&\s*equipeEnabled\s*&&\s*<FestaEquipe/);
  assert.match(fonte("app/admin/festas/[festaId]/page.tsx"), /equipeEnabled=\{equipeLigada\(\)\}/);
});

test("escopo: equipe não importa plano, financeiro, contas a pagar, pagamentos nem IA, e não escreve nessas tabelas", () => {
  for (const arquivo of ["lib/equipe/service.ts", "lib/contratos/services/equipe-cancelamento.service.ts", "lib/equipe/domain.ts", "lib/equipe/schema.ts", "lib/equipe/http.ts", "lib/equipe/regra.service.ts", "lib/equipe/regra-calculo.ts", "lib/equipe/regra-schema.ts", "components/equipes/RegraEquipe.tsx", ...ROTAS]) {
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

test("M02-F2: só o serviço dos convites confere o plano; F1, página pública e domínio não importam plano nem IA", () => {
  // r6 (P2 do Astra): pelo direito COMPROVADO, nunca por recursoIncluido (que concede sem contrato confirmado).
  assert.match(fonte("lib/equipe/convites.ts"), /import \{ direitoComprovado, exigirDireitoComprovado \} from '\.\.\/assinatura\/recursos-plano';/);
  assert.match(fonte("lib/equipe/convites.ts"), /if \(i\.acao !== 'revogar_oferta'\) await exigirDireitoComprovado\(tx, empresaId, 'EQUIPE_CONVITES'\)/);
  assert.match(fonte("lib/equipe/convites.ts"), /const noPlano = await direitoComprovado\(tx, empresaId, 'EQUIPE_CONVITES'\)/);
  assert.doesNotMatch(fonte("lib/equipe/convites.ts"), /recursoIncluido|exigirRecursoPlano/);
  // r6 (P2 do Astra): a leitura dos convites faz a retomada da festa antes de ler (primeira operação depois da pausa da chave).
  const leitura = fonte("lib/equipe/convites.ts").split("export async function consultarConvitesDaFesta")[1];
  const iRet = leitura.indexOf("await reconciliarEquipe(tx, empresaId, s.usuario_id, { provocadaPor: 'LEITURA_DA_FESTA', festaId })");
  assert.ok(iRet > 0 && iRet < leitura.indexOf("convitesInstalados(tx)") && iRet < leitura.indexOf("FROM festa_vagas"), "retomada antes de qualquer leitura da equipe");
  for (const arquivo of ["lib/equipe/convites-publico.ts", "lib/equipe/convites-dominio.ts", "lib/equipe/convites-schema.ts", "lib/equipe/convites-mensagem.ts", "lib/equipe/aceite-vigencia.ts", "lib/contratos/services/equipe-ofertas-invalidar.ts", PUBLICA]) {
    const s = fonte(arquivo);
    const imports = [...s.matchAll(/from ['"]([^'"]+)['"]/g)].map((m) => m[1]);
    for (const i of imports) assert.doesNotMatch(i, /assinatura|recursos-plano|financeiro|pagamentos|contas|\/ai\/|\/ia\/|openai|anthropic|whatsapp|gupshup/i, `${arquivo} importa ${i}`);
    assert.doesNotMatch(s, /(INSERT INTO|UPDATE|DELETE FROM)\s+(public\.)?(financeiro_|titulos|contas_pagar|assinatura_)/i, `${arquivo} escreve fora da equipe`);
  }
});

test("M02-F2: link público só por POST, segredo fora da URL, sem cache, sem Referer e sem indexação; nada é enviado pelo sistema", () => {
  const rota = fonte(PUBLICA);
  assert.doesNotMatch(rota, /export const (GET|HEAD)\b/, "GET/HEAD não respondem detalhes");
  assert.match(fonte("lib/equipe/http.ts"), /no-store/);
  const layout = fonte("app/acesso/equipe/layout.tsx");
  assert.match(layout, /referrer: 'no-referrer'/);
  assert.match(layout, /robots: \{ index: false, follow: false \}/);
  assert.doesNotMatch(layout + fonte("app/acesso/equipe/page.tsx"), /data-website-id|umami\.js|from ['"][^'"]*(umami|analytics)/i);
  assert.match(fonte("lib/equipe/convites-publico.ts"), /hashSegredo|segredoConfere/);
  // Mensagem pronta: só copiar ou wa.me; nenhuma chamada de envio.
  for (const arquivo of ["lib/equipe/convites.ts", "lib/equipe/convites-mensagem.ts", "components/festas/FestaEquipe.tsx"])
    assert.doesNotMatch(fonte(arquivo), /enviarMensagem|enviarWhatsApp|gupshup|graph\.facebook/i, `${arquivo} envia mensagem`);
});

test("M02-F1c.1 r2: leituras da regra sem trava de tenant; gravação com trava; lista de pacotes sem teto (P3-7 e P2-2 do Astra)", () => {
  const s = fonte("lib/equipe/regra.service.ts");
  const trecho = (nome: string) => {
    const i = s.indexOf(`export async function ${nome}(`);
    assert.ok(i >= 0, nome);
    const j = s.indexOf("\nexport ", i + 10);
    return s.slice(i, j < 0 ? undefined : j);
  };
  for (const leitura of ["consultarRegras", "consultarRegra"]) {
    const corpo = trecho(leitura);
    assert.match(corpo, /withTransacaoLeitura\(/, `${leitura} na transação de leitura`);
    assert.match(corpo, /abrirLeitura\(tx, ctx\)/, `${leitura} pela abertura sem trava`);
    assert.doesNotMatch(corpo, /withTransaction\(|revalidarTenant|\babrir\(/, `${leitura} não trava o tenant`);
  }
  const abrirLeitura = s.slice(s.indexOf("async function abrirLeitura("), s.indexOf("export async function consultarRegras("));
  assert.match(abrirLeitura, /consultarSessao\(ctx\.token, tx, false\)/);
  assert.match(abrirLeitura, /provarTenantParaLeitura\(/);
  assert.doesNotMatch(abrirLeitura, /FOR UPDATE|revalidarTenant/);
  const salvar = trecho("salvarRegra");
  assert.match(salvar, /withTransaction\(/);
  assert.match(salvar, /revalidarTenant\(/);
  const pacotes = s.slice(s.indexOf("async function pacotesDaEmpresa("));
  assert.doesNotMatch(pacotes.slice(0, pacotes.indexOf("\n}\n")), /\bLIMIT\b/i, "sem teto na lista de pacotes");
  assert.match(pacotes, /ORDER BY p\.ativo DESC, p\.ordem_exibicao, p\.nome, p\.id/, "ordem estável até o id");
});
