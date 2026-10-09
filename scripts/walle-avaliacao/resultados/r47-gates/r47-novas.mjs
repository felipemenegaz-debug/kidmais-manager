// r47: falhas das três categorias novas da régua em todos os holdouts da regressão (código r47, regras).
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
const raiz = 'C:/Users/Glass/.codex/worktrees/0997/kidmais-candidata-r47/';
const D = raiz + 'scripts/walle-avaliacao/';
const u = (p) => pathToFileURL(p).href;
register(u(D + 'alias-hooks.mjs'), u(D + 'alias-hooks.mjs'));
globalThis.fetch = async () => { throw new Error('rede proibida'); };
const { AGORA, CATALOGOS, CONFIG, FONTES, FONTES_COM_LINK } = await import(u(D + 'fixture.mjs'));
const { calcularMetricas } = await import(u(D + 'metricas.mjs'));
const { sequenciasDoCorpus, simularSequencia } = await import(u(D + 'simulacao.mjs'));
const imp = (rel) => import(u(raiz + rel));
const [ent, res, core, ctx, worker, modelo] = await Promise.all([imp('lib/whatsapp/atendimento/walle/entendimento.ts'), imp('lib/whatsapp/atendimento/walle/resolver.ts'), imp('lib/whatsapp/atendimento/core.ts'), imp('lib/whatsapp/atendimento/walle/contexto.ts'), imp('lib/whatsapp/atendimento/worker.ts'), imp('app/api/admin/inteligencia/whatsapp/modelo.ts')]);
const m = { entenderPorRegras: ent.entenderPorRegras, revalidarEntendimento: ent.revalidarEntendimento, juntarSinais: ent.juntarSinais, resolverWallE: res.resolverWallE, comandoDireto: core.comandoDireto, pausaPedidaNaRecepcao: core.pausaPedidaNaRecepcao, lerContexto: ctx.lerContexto, mensagemAindaValida: worker.mensagemAindaValida, sinaisJev: modelo.sinaisJev, registroDoBloqueio: ent.registroDoBloqueio };
const revisados = JSON.parse(readFileSync(D + 'rotulos-revisados.json', 'utf8'));
const NOVAS = ['TABELA_INDEVIDA', 'MOTIVO_ENCAMINHAMENTO', 'PAUSA_PERDIDA'];
const cont = {};
for (const arq of readdirSync(D).filter((f) => /^corpus-holdout.*\.json$/.test(f)).sort()) {
  const corpus = JSON.parse(readFileSync(D + arq, 'utf8'));
  const link = /holdout-4[1-9]/.test(arq);
  const linhas = [];
  for (const seq of sequenciasDoCorpus(corpus.itens)) linhas.push(...await simularSequencia(m, seq, { catalogos: CATALOGOS, config: CONFIG, fontes: link ? FONTES_COM_LINK : FONTES, agora: AGORA, entender: (t, c) => m.entenderPorRegras(t, CATALOGOS, c), rotulos: revisados[arq] ?? {} }));
  const met = calcularMetricas(linhas);
  for (const c of met.criticas.filter((x) => NOVAS.includes(x.chave))) for (const f of c.falhas) {
    const l = linhas.find((x) => x.id === f.id);
    const chave = `${c.chave} | ${f.motivo.replace(/\(esperado.*\)/, '')} | esp [${l.esperado.intencoes}]`;
    cont[chave] = (cont[chave] ?? 0) + 1;
    if (process.argv[2] === 'todos') console.log(`${arq} ${f.id} ${c.chave}: ${f.motivo} | esp ${l.esperado.decisao} [${l.esperado.intencoes}] | ${l.decisao} [${l.motivos}] | ${l.texto.slice(0, 90)}`);
  }
}
for (const [k, n] of Object.entries(cont).sort((a, b) => b[1] - a[1])) console.log(n, k);
