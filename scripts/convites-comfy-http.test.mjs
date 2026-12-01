// Executar explicitamente contra a festa sintética: COMFY_HTTP_TEST=true node --test ...
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const ativo = process.env.COMFY_HTTP_TEST === 'true';
test('HTTP local: origem, idempotência concorrente, payload alterado, sem geração de GPU', { skip: !ativo }, async () => {
  const origin = 'http://127.0.0.1:3070';
  const auth = await (await fetch(`${origin}/api/admin/autenticacao`)).json();
  assert.equal(auth.data.contexto.empresaAtual.nome, 'Laboratório local');
  const headers = { Origin: origin, 'Content-Type': 'application/json', 'x-csrf-token': auth.data.csrf, 'x-kidmais-sessao': auth.data.sessaoId };
  const url = `${origin}/api/admin/convites?festaId=00000000-0000-4000-8000-000000000001`;
  const post = async cmd => { const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(cmd) }); return { status: r.status, ...await r.json() }; };
  assert.equal((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal((await fetch(`${origin}/api/admin/convites?festaId=${randomUUID()}`)).status, 404);
  const cmd = { acao: 'gerar', chave: randomUUID(), prompt: 'convite tema jardim', tipo: 'video', referencias: [] };
  const [a, b] = await Promise.all([post(cmd), post(cmd)]);
  assert.equal(a.status, 400); assert.equal(b.status, 400); assert.match(a.erro, /Vídeo generativo/);
  assert.equal((await post({ ...cmd, tipo: 'moldura' })).status, 400);
  assert.equal((await post({ acao: 'trabalho', jobId: cmd.chave })).status, 400);
  const repetido = await post(cmd); assert.equal(repetido.status, 400);
  assert.equal((await post({ ...cmd, prompt: 'convite tema espaço' })).status, 400);
  assert.equal((await post({ acao: 'cancelar', jobId: cmd.chave })).status, 400);
  assert.equal((await post({ ...cmd, chave: '../fora' })).status, 400);
  // Jobs concluídos recuperados do disco devolvem resultado, nunca nova geração.
  const estado = (await (await fetch(url)).json()).data;
  const concluido = estado.trabalhosLocais.find(j => j.estado === 'CONCLUIDO' && estado.artes.some(a => a.id === j.id));
  if (concluido) {
    const manifesto = JSON.parse(await readFile(`.local-convites-qa/comfy-editor/${concluido.id}.json`, 'utf8'));
    const comandoReplay = { acao: 'gerar', chave: concluido.id, referencias: [], ...JSON.parse(manifesto.assinatura) };
    const replays = await Promise.all([post(comandoReplay), post(comandoReplay)]);
    for (const replay of replays) { assert.equal(replay.status, 200); assert.equal(replay.data.jobId, concluido.id); }
    assert.equal((await post({ ...comandoReplay, prompt: 'convite tema espaço' })).status, 400);
    assert.equal((await post({ acao: 'trabalho', jobId: concluido.id })).data.estado, 'CONCLUIDO');
    assert.equal((await (await fetch(url)).json()).data.artes.length, estado.artes.length);
  }
  // Conflito simultâneo do rascunho: somente um salva a revisão original.
  const salvar = { acao: 'salvar', revisao: estado.revisao, conteudo: estado.conteudo };
  const salvos = await Promise.all([post(salvar), post(salvar)]);
  assert.deepEqual(salvos.map(r => r.status).sort(), [200, 400]);
  // Somente fixture descartável criada pelo script local, nunca uma imagem do usuário.
  const fixture = '00000000-0000-4000-8000-0000abcd9994';
  const atual = (await (await fetch(url)).json()).data;
  if (atual.artes.some(a => a.id === fixture)) {
    assert.equal((await post({ acao: 'excluir_arte', arteId: '../fora', revisao: atual.revisao })).status, 400);
    assert.equal((await post({ acao: 'excluir_arte', arteId: fixture, revisao: atual.revisao - 1 })).status, 400);
    assert.equal((await post({ acao: 'excluir_arte', arteId: fixture, revisao: atual.revisao })).status, 200);
    assert(!(await (await fetch(url)).json()).data.artes.some(a => a.id === fixture));
    assert.equal((await fetch(`${origin}/laboratorio/arte/${fixture}`)).status, 404);
    assert((await readFile(`.local-convites-qa/comfy-editor/${fixture}/final.webp`)).length > 0);
    assert(JSON.parse(await readFile(`.local-convites-qa/comfy-editor/${fixture}.json`, 'utf8')).excluidaEm);
    assert.equal((await post({ acao: 'gerar', chave: fixture, prompt: 'fixture de exclusão local', tipo: 'imagem', seed: 42, referencias: [] })).status, 400);
    assert.equal((await post({ acao: 'gerar', chave: fixture.toUpperCase(), prompt: 'fixture de exclusão local', tipo: 'imagem', seed: 42, referencias: [] })).status, 400);
    assert.equal((await post({ acao: 'excluir_arte', arteId: fixture, revisao: atual.revisao + 1 })).status, 400);
  }
  const excluida = JSON.parse(await readFile(`.local-convites-qa/comfy-editor/${fixture}.json`, 'utf8').catch(() => 'null'));
  if (excluida?.excluidaEm) {
    assert(!(await (await fetch(url)).json()).data.artes.some(a => a.id === fixture));
    assert.equal((await post({ acao: 'gerar', chave: fixture.toUpperCase(), referencias: [], ...JSON.parse(excluida.assinatura) })).status, 400);
  }
});
