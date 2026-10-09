// r46: quais trechos de DUVIDA do modelo sobrevivem à revalidação em aa72 (h45), no código de argv[2].
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
const W = 'C:/Users/Glass/.codex/worktrees/0997/';
const raiz = W + (process.argv[2] ?? 'kidmais-candidata-r46') + '/';
const D = raiz + 'scripts/walle-avaliacao/';
const u = (p) => pathToFileURL(p).href;
register(u(D + 'alias-hooks.mjs'), u(D + 'alias-hooks.mjs'));
const { CATALOGOS } = await import(u(D + 'fixture.mjs'));
const ent = await import(u(raiz + 'lib/whatsapp/atendimento/walle/entendimento.ts'));
const T = 'na vdd agora ela quer Stitch 😅 dá pra decorar até a entrada do salão? vcs fazem?';
const ctx = { tema: 'Moana', assuntos: ['DECORACAO'] };
const r = ent.entenderPorRegras(T, CATALOGOS, ctx);
console.log('regras', r.intencoes.map((i) => i.tipo), 'tema', r.entidades.tema, 'semFonte', r.semFonte);
const sm = (ints) => ({ intencoes: ints.map(([tipo, trecho]) => ({ tipo, trecho, perguntaId: null, tema: null })), data: null, turno: null, convidados: null, pacotes: [], unidade: null, tema: 'Stitch', reenviar: false, alergia: false });
for (const t of ['dá pra decorar até a entrada do salão?', 'dá pra decorar até a entrada do salão? vcs fazem?', 'vcs fazem?', 'decorar até a entrada do salão', T]) {
  const e = ent.revalidarEntendimento(sm([['DECORACAO', 'agora ela quer Stitch'], ['DUVIDA', t]]), T, CATALOGOS, ctx);
  console.log(JSON.stringify(t), '→', e.intencoes.map((i) => i.tipo + (i.perguntaId ? '#' + i.perguntaId : '')), 'tema', e.entidades.tema, 'semFonte', e.semFonte);
}
