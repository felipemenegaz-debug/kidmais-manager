// r45: reproduz SEM REDE o h44 com as leituras do modelo gravadas na IA real de 09/10 (r44 5da0184, página pública ligada),
// no código de uma worktree (argv[2], padrão r45). Compara decisão/motivos/intenções com a execução real e imprime o estado
// após cada mensagem das conversas pedidas (argv[3], ids separados por vírgula).
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
const W = 'C:/Users/Glass/.codex/worktrees/0997/';
const raiz = W + (process.argv[2] ?? 'kidmais-candidata-r45') + '/';
const D = raiz + 'scripts/walle-avaliacao/';
const u = (p) => pathToFileURL(p).href;
register(u(D + 'alias-hooks.mjs'), u(D + 'alias-hooks.mjs'));
globalThis.fetch = async () => { throw new Error('rede proibida'); };
const { AGORA, CATALOGOS, CONFIG, FONTES_COM_LINK } = await import(u(D + 'fixture.mjs'));
const { lerGravadas, simularGravado } = await import(u(D + 'interpretacoes-gravadas.mjs'));
const { calcularMetricas } = await import(u(D + 'metricas.mjs'));
const { sequenciasDoCorpus, simularSequencia } = await import(u(D + 'simulacao.mjs'));
const imp = (rel) => import(u(raiz + rel));
const [ent, res, core, ctx, worker, modelo] = await Promise.all([
  imp('lib/whatsapp/atendimento/walle/entendimento.ts'), imp('lib/whatsapp/atendimento/walle/resolver.ts'), imp('lib/whatsapp/atendimento/core.ts'),
  imp('lib/whatsapp/atendimento/walle/contexto.ts'), imp('lib/whatsapp/atendimento/worker.ts'), imp('app/api/admin/inteligencia/whatsapp/modelo.ts'),
]);
const m = { entenderPorRegras: ent.entenderPorRegras, revalidarEntendimento: ent.revalidarEntendimento, juntarSinais: ent.juntarSinais, resolverWallE: res.resolverWallE, comandoDireto: core.comandoDireto, lerContexto: ctx.lerContexto, mensagemAindaValida: worker.mensagemAindaValida, sinaisJev: modelo.sinaisJev, registroDoBloqueio: ent.registroDoBloqueio ?? null };
const arq = process.env.CORPUS ?? 'corpus-holdout-44-20261008.json';
const corpus = JSON.parse(readFileSync(D + arq, 'utf8'));
const gravado = lerGravadas().corpora[arq];
const revisados = JSON.parse(readFileSync(D + 'rotulos-revisados.json', 'utf8'));
const T = (id) => corpus.itens.find((i) => i.id === id).texto;
const ajustes = process.env.AJUSTES ? JSON.parse(process.env.AJUSTES) : process.env.ORDEM_REAL ? { aa60: ['PRECOS', 'CONTRATAR'].map((tipo) => ({ tipo, trecho: T('aa60'), perguntaId: null, tema: null })) } : {};
const linhas = await simularGravado(m, { corpus, gravado, ajustes, catalogos: CATALOGOS, config: CONFIG, fontes: FONTES_COM_LINK, agora: AGORA, rotulos: revisados[arq] ?? {}, sequenciasDoCorpus, simularSequencia });
const real = Object.fromEntries(JSON.parse(readFileSync(process.env.REAL ?? (W + 'kidmais-candidata-r44/scripts/walle-avaliacao/resultados/v4/candr44-link-5da0184-holdout44-ia.json'), 'utf8')).linhas.map((l) => [l.id, l]));
const met = calcularMetricas(linhas);
console.log('críticas:', met.criticas.flatMap((c) => c.falhas.map((f) => `${c.chave}:${f.id}`)).join(' ') || '—');
console.log('comerciais falhas:', met.comercial.falhas.map((f) => f.id).join(' '), `(${met.comercial.casos - met.comercial.falhas.length}/${met.comercial.casos})`);
console.log('desnecessários:', (met.desnecessarios ?? []).map((d) => d.id).join(' ') || '—');
const dif = linhas.filter((l) => real[l.id] && (l.decisao !== real[l.id].decisao || (l.motivos ?? []).join() !== (real[l.id].motivos ?? []).join() || (l.pendentePara ?? '') !== (real[l.id].pendentePara ?? '')));
console.log('diferenças com a execução real (decisão/motivos/pendentePara):', dif.length);
for (const l of dif) console.log(`  ${l.id}: real ${real[l.id].decisao} [${real[l.id].motivos}] p=${real[l.id].pendentePara} | agora ${l.decisao} [${l.motivos}] p=${l.pendentePara}`);
const quero = (process.argv[3] ?? '').split(',').filter(Boolean);
for (const id of quero) {
  const l = linhas.find((x) => x.id === id);
  console.log(`\n=== ${id} ${JSON.stringify(l.texto)}\n  intenções ${JSON.stringify(l.intencoes)} decisão ${l.decisao} [${l.motivos}] pendente ${JSON.stringify(l.pendente)} para ${l.pendentePara}\n  depois ${JSON.stringify(l.contextoDepois)}\n  resposta: ${(l.resposta ?? '').replace(/\n/g, ' ⏎ ')}`);
}
if (process.env.DUMP) {
  const { writeFileSync } = await import('node:fs');
  const out = linhas.map((l) => `### ${l.id} (${l.conversa ?? '-'}#${l.ordem ?? '-'}) ${l.texto}\nesperado ${l.esperado.decisao} [${l.esperado.intencoes}] | r45 ${l.decisao} [${l.motivos}] intenções [${l.intencoes}] pendente [${l.pendente}]/${l.pendentePara ?? '-'}${l.cuidadosAfastados ? ` afastados ${l.cuidadosAfastados.map((c) => `${c.tipo}/${c.criterio}`)}` : ''} | real r44: ${real[l.id].decisao} [${real[l.id].motivos}]\n${(l.resposta ?? '').trim() || '(sem resposta)'}\n`).join('\n');
  writeFileSync(process.env.DUMP, out);
}
