// Para as mensagens de PAUSA dos corpora: o motivo do resumo pelo caminho do Wall-e (regras + sinais do JEV, como a porta
// faz) × pelo resumo da recepção/worker (registroDaPausa, só regras). Mostra se a correção perde RECLAMACAO em algum caso.
// Uso: node --experimental-strip-types pausas-motivos.mjs <raiz-da-worktree> <arquivo-de-saída>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const raiz = process.argv[2], saida = process.argv[3];
const u = (...p) => pathToFileURL(path.join(raiz, ...p)).href;
register(u('scripts', 'walle-avaliacao', 'alias-hooks.mjs'), u('scripts', 'walle-avaliacao', 'alias-hooks.mjs'));
globalThis.fetch = async () => { throw new Error('rede proibida'); };
const core = await import(u('lib', 'whatsapp', 'atendimento', 'core.ts'));
const ent = await import(u('lib', 'whatsapp', 'atendimento', 'walle', 'entendimento.ts'));
const modelo = await import(u('app', 'api', 'admin', 'inteligencia', 'whatsapp', 'modelo.ts'));
const fx = await import(u('scripts', 'walle-avaliacao', 'fixture.mjs'));
const dir = path.join(raiz, 'scripts', 'walle-avaliacao');
const linhas = [];
let pausas = 0, iguais = 0;
for (const arq of readdirSync(dir).filter((f) => /^corpus-.*\.json$/.test(f)).sort()) {
  for (const i of JSON.parse(readFileSync(path.join(dir, arq), 'utf8')).itens ?? []) {
    if (!core.pausaPedidaNaRecepcao(i.texto)) continue;
    pausas++;
    const e = ent.entenderPorRegras(i.texto, fx.CATALOGOS, {});
    const sinais = ent.juntarSinais(e.sinais, modelo.sinaisJev(i.texto), i.texto);
    const wallE = ent.irritacaoComMensagens(i.texto, sinais) ? 'PARAR_A_CONFIRMAR+RECLAMACAO' : 'PARAR_A_CONFIRMAR';
    const recepcao = ent.registroDaPausa(i.texto, '2026-10-10T00:00:00.000Z', {}).motivos.join('+');
    if (wallE === recepcao) iguais++;
    else linhas.push(`${arq} ${i.id}: Wall-e=${wallE} recepção=${recepcao} ${JSON.stringify(i.texto).slice(0, 140)}`);
  }
}
linhas.unshift(`pausas: ${pausas}; mesmo motivo nos dois caminhos: ${iguais}; diferentes: ${pausas - iguais}`);
writeFileSync(saida, linhas.join('\n') + '\n');
console.log(linhas.slice(0, 20).join('\n'));
