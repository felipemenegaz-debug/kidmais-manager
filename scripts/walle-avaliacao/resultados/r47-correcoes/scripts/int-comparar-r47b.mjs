// Integração r47: compara o comportamento do código integrado com a r47 (f3c78bb), sem rede nem modelo:
// (a) todos os holdouts em regras (com a página pública nos h41+); (b) as leituras de IA GRAVADAS (h44 mv0mgkwp,
// h45 mv0oj7ad e h47 mv1egh8a — esta lida direto do resultado real). Decisão, motivos, texto e anexos, mensagem a mensagem.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
const W = 'C:/Users/Glass/.codex/worktrees/0997/';
const RAIZES = { r47: W + 'kidmais-candidata-r47/', int: W + 'kidmais-integracao-walle-r47b/' };
const u = (p) => pathToFileURL(p).href;
globalThis.fetch = async () => { throw new Error('rede proibida'); };
async function carregar(raiz) {
  const D = raiz + 'scripts/walle-avaliacao/';
  register(u(D + 'alias-hooks.mjs'), u(D + 'alias-hooks.mjs'));
  const fx = await import(u(D + 'fixture.mjs'));
  const sim = await import(u(D + 'simulacao.mjs'));
  const grav = await import(u(D + 'interpretacoes-gravadas.mjs'));
  const imp = (rel) => import(u(raiz + rel));
  const [ent, res, core, ctx, worker, modelo] = await Promise.all([imp('lib/whatsapp/atendimento/walle/entendimento.ts'), imp('lib/whatsapp/atendimento/walle/resolver.ts'), imp('lib/whatsapp/atendimento/core.ts'), imp('lib/whatsapp/atendimento/walle/contexto.ts'), imp('lib/whatsapp/atendimento/worker.ts'), imp('app/api/admin/inteligencia/whatsapp/modelo.ts')]);
  const m = { entenderPorRegras: ent.entenderPorRegras, revalidarEntendimento: ent.revalidarEntendimento, juntarSinais: ent.juntarSinais, resolverWallE: res.resolverWallE, comandoDireto: core.comandoDireto, pausaPedidaNaRecepcao: core.pausaPedidaNaRecepcao ?? null, lerContexto: ctx.lerContexto, mensagemAindaValida: worker.mensagemAindaValida, sinaisJev: modelo.sinaisJev, registroDoBloqueio: ent.registroDoBloqueio ?? null };
  return { D, fx, sim, grav, m };
}
const resumo = (l) => JSON.stringify([l.decisao, l.motivos, l.saidas.map((s) => [s.texto, s.anexo])]);
const saida = [];
const total = { mensagens: 0, diferentes: 0 };
const ctxs = {};
for (const [nome, raiz] of Object.entries(RAIZES)) ctxs[nome] = await carregar(raiz);
const corpora = readdirSync(RAIZES.r47 + 'scripts/walle-avaliacao/').filter((f) => /^corpus-holdout.*\.json$/.test(f)).sort();
const revisados = JSON.parse(readFileSync(RAIZES.r47 + 'scripts/walle-avaliacao/rotulos-revisados.json', 'utf8'));
async function rodar(c, arq, entender, comLink) {
  const corpus = JSON.parse(readFileSync(c.D + arq, 'utf8'));
  const linhas = [];
  for (const seq of c.sim.sequenciasDoCorpus(corpus.itens)) linhas.push(...await c.sim.simularSequencia(c.m, seq, { catalogos: c.fx.CATALOGOS, config: c.fx.CONFIG, fontes: comLink ? c.fx.FONTES_COM_LINK : c.fx.FONTES, agora: c.fx.AGORA, entender: entender(c, corpus), rotulos: revisados[arq] ?? {} }));
  return linhas;
}
function comparar(rotulo, a, b) {
  const porId = Object.fromEntries(b.map((l) => [l.id, l]));
  let dif = 0;
  for (const l of a) { total.mensagens++; if (resumo(l) !== resumo(porId[l.id])) { dif++; total.diferentes++; saida.push(`  ${rotulo} ${l.id}: r47 ${l.decisao} [${l.motivos}] | integração ${porId[l.id].decisao} [${porId[l.id].motivos}]`); } }
  saida.push(`${rotulo}: ${a.length} mensagens, ${dif} diferentes`);
}
// (a) regras
const regras = () => (c) => (t, ctx) => c.m.entenderPorRegras(t, c.fx.CATALOGOS, ctx);
for (const arq of corpora) {
  const link = /holdout-4[1-9]/.test(arq);
  comparar(`regras ${arq}`, await rodar(ctxs.r47, arq, regras(), link), await rodar(ctxs.int, arq, regras(), link));
}
// (b) leituras gravadas da IA real
const h47real = JSON.parse(readFileSync(RAIZES.r47 + 'scripts/walle-avaliacao/resultados/v4/candr47-link-f3c78bb-holdout47-ia.json', 'utf8'));
const gravH47 = { linhas: Object.fromEntries(h47real.linhas.map((l) => [l.id, { intencoes: l.intencoes, entidades: l.entidades ?? null, chamouModelo: !!(l.modelo && l.modelo.some((x) => x.sucesso)), decisao: l.decisao, motivos: l.motivos ?? [] }])) };
for (const [arq, fonte] of [['corpus-holdout-44-20261008.json', 'arquivo'], ['corpus-holdout-45-20261009.json', 'arquivo'], ['corpus-holdout-47-20261009.json', 'h47']]) {
  const entender = (c, corpus) => {
    const gravado = fonte === 'h47' ? gravH47 : c.grav.lerGravadas().corpora[arq];
    const porTexto = new Map(corpus.itens.map((i) => [i.texto, i.id]));
    return (texto, contexto) => { const id = porTexto.get(texto); const g = id ? gravado.linhas[id] : null; if (!g || !g.chamouModelo) return c.m.entenderPorRegras(texto, c.fx.CATALOGOS, contexto); return c.m.revalidarEntendimento(c.grav.saidaGravada(texto, g, null), texto, c.fx.CATALOGOS, contexto); };
  };
  comparar(`IA gravada ${arq}`, await rodar(ctxs.r47, arq, entender, true), await rodar(ctxs.int, arq, entender, true));
}
saida.push(`TOTAL: ${total.mensagens} mensagens comparadas, ${total.diferentes} diferentes`);
writeFileSync(process.argv[2], saida.join('\n') + '\n');
console.log(saida.filter((s) => /diferentes|TOTAL/.test(s) && !/ 0 diferentes/.test(s)).join('\n') || 'nenhuma diferença');
console.log(saida.at(-1));
