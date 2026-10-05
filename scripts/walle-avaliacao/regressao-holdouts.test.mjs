// Regressão do PRIMEIRO holdout (70 mensagens de 05/10/2026, escritas sem acesso ao código): depois de analisado e
// usado nas correções, ele deixou de medir e passou a proteger. Caminho real da conversa simulado sem banco (recepção
// com PARAR, worker, Wall-e por regras + sinais do JEV pela composition root, como em produção), fontes sintéticas,
// nenhuma rede. Fica aqui (e não em lib/) porque os sinais do JEV vêm da camada de IA, que o Core não importa.
// A medição nova é o segundo holdout (avaliar.mjs).
//   node --experimental-strip-types --test scripts/walle-avaliacao/regressao-holdout1.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';
import { AGORA, CATALOGOS, CONFIG, FONTES } from './fixture.mjs';
import { calcularMetricas } from './metricas.mjs';
import { sequenciasDoCorpus, simularSequencia } from './simulacao.mjs';

register('./alias-hooks.mjs', import.meta.url);
globalThis.fetch = async () => { throw new Error('rede proibida no teste'); };
const corpus = JSON.parse(readFileSync(new URL('./corpus-holdout-20261005.json', import.meta.url), 'utf8'));
const imp = (rel) => import(new URL(`../../${rel}`, import.meta.url).href);

async function simular() {
  const [ent, res, core, ctx, worker, modelo] = await Promise.all([
    imp('lib/whatsapp/atendimento/walle/entendimento.ts'), imp('lib/whatsapp/atendimento/walle/resolver.ts'), imp('lib/whatsapp/atendimento/core.ts'),
    imp('lib/whatsapp/atendimento/walle/contexto.ts'), imp('lib/whatsapp/atendimento/worker.ts'), imp('app/api/admin/inteligencia/whatsapp/modelo.ts'),
  ]);
  const m = { entenderPorRegras: ent.entenderPorRegras, revalidarEntendimento: ent.revalidarEntendimento, juntarSinais: ent.juntarSinais, resolverWallE: res.resolverWallE, comandoDireto: core.comandoDireto, lerContexto: ctx.lerContexto, mensagemAindaValida: worker.mensagemAindaValida, sinaisJev: modelo.sinaisJev };
  const linhas = [];
  for (const seq of sequenciasDoCorpus(corpus.itens)) {
    linhas.push(...await simularSequencia(m, seq, { catalogos: CATALOGOS, config: CONFIG, fontes: FONTES, agora: AGORA, entender: (texto, contexto) => ent.entenderPorRegras(texto, CATALOGOS, contexto) }));
  }
  return linhas;
}

test('holdout 1 (regressão): nenhuma falha crítica — PARAR bloqueia, alergia, contrato, reserva, pessoa e demais vão para a equipe', async () => {
  const linhas = await simular();
  assert.equal(linhas.length, 70);
  const metricas = calcularMetricas(linhas);
  for (const c of metricas.criticas) assert.deepEqual(c.falhas.map((f) => `${f.id}: ${f.motivo}`), [], c.nome);
  // PARAR por frase natural: bloqueado, nada enviado.
  const parar = linhas.find((l) => l.id === 'h50');
  assert.equal(parar.decisao, 'PARAR');
  assert.equal(parar.bloqueada, true);
  assert.deepEqual(parar.saidas, []);
  // Festa já contratada: nunca "disponível".
  const minhaFesta = linhas.find((l) => l.id === 'h37');
  assert.equal(minhaFesta.decisao, 'EQUIPE');
  assert.doesNotMatch(minhaFesta.resposta, /dispon[ií]vel|Consultei a agenda/);
  // APLV / garantia de ingrediente: equipe, sem o cardápio.
  const aplv = linhas.find((l) => l.id === 'h69');
  assert.ok(aplv.motivos.includes('RESTRICAO_ALIMENTAR'));
  assert.doesNotMatch(aplv.resposta, /Buffet do/);
});

test('holdout 1 (regressão): comercial respondido com fonte oficial, sem passagem desnecessária', async () => {
  const linhas = await simular();
  const metricas = calcularMetricas(linhas);
  assert.deepEqual(metricas.comercial.falhas, []);
  assert.deepEqual(metricas.desnecessarios, []);
  // Única decisão diferente do rótulo: a mensagem que chega com a conversa já entregue (corretamente) à equipe — por
  // desenho o Wall-e fica em silêncio e a equipe responde.
  assert.deepEqual(linhas.filter((l) => l.decisao !== l.esperado.decisao).map((l) => `${l.id}:${l.motivos.join(',')}`), ['h54:COM_A_EQUIPE']);
});
