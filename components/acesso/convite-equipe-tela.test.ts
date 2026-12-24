import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { carregarComponente, cssFalso, elementos, texto, tique } from '../admin/teste-componente.ts';
import * as mensagem from '../../lib/equipe/convites-mensagem.ts';

/**
 * Página pública do convite da equipe (M02-F2, r2): nada é pedido ao servidor ao abrir (os detalhes só saem no POST
 * "ver", feito pelo botão), aceitar e recusar levam os termos vistos, a compensação vazia aparece como "sem compensação",
 * a região viva é fixa e o convite que já não vale mostra a mensagem do servidor.
 */
type Resposta = { ok: true; data: unknown } | { ok: false; erro: string; status: number };
const ABERTA = {
  situacao: 'ABERTA', buffet: 'Buffet Sintético', nome: 'Ana', funcao: 'Monitor', tarefas: 'Recreação', inicio: '2027-06-05T15:00', fim: '2027-06-05T19:00',
  local: { estabelecimento: 'Unidade Centro', salao: 'Salão Azul' }, valorCentavos: 18000, compensacaoCentavos: null, prazo: '2027-06-04T12:00', termos: 'a'.repeat(64),
};

function montar(respostas: Resposta[]) {
  const chamadas: Array<Record<string, unknown>> = [];
  const t = carregarComponente('app/acesso/equipe/page.tsx', {
    'next/link': { default: 'a' },
    '@/components/admin/admin.module.css': cssFalso,
    '@/lib/equipe/convites-mensagem': mensagem,
    '@/components/acesso/token': {
      useTokenDoFragmento: () => 'T'.repeat(43),
      postarPublico: async (_url: string, corpo: Record<string, unknown>) => { chamadas.push(corpo); return respostas.shift()!; },
    },
  });
  return { t, chamadas, render: () => t.render('default') };
}
const botao = (arvore: unknown, rotulo: string) => elementos(arvore).find(e => e.type === 'button' && texto(e) === rotulo);
const viva = (arvore: unknown) => elementos(arvore).find(e => e.props['aria-live'] === 'polite')!;

test('abrir a página não chama o servidor; "Ver convite" faz o POST ver e mostra os detalhes', async () => {
  const m = montar([{ ok: true, data: ABERTA }]);
  let a = m.render(); m.t.efeitos(); await tique();
  a = m.render(); m.t.efeitos(); await tique();
  assert.equal(m.chamadas.length, 0, 'nenhum POST antes da ação explícita');
  assert.match(texto(a), /Você recebeu um convite para trabalhar em uma festa/);
  assert.doesNotMatch(texto(a), /Buffet Sintético|Monitor|180/, 'sem detalhes antes de "Ver convite"');
  assert.ok(viva(a), 'região viva presente desde a entrada');
  const aviso = elementos(a).find(e => e.props.href === '/privacidade#profissionais');
  assert.equal(aviso && texto(aviso), 'Veja como cuidamos dos seus dados', 'D-EF-8: o aviso de privacidade aparece antes de ver o convite');

  await (botao(a, 'Ver convite')!.props.onClick as () => Promise<void>)();
  assert.deepEqual(m.chamadas, [{ acao: 'ver', segredo: 'T'.repeat(43) }]);
  a = m.render();
  assert.match(texto(a), /Buffet Sintético/);
  assert.match(texto(a), /Unidade Centro · Salão Azul/, 'separador " · " entre unidade e salão');
  assert.doesNotMatch(texto(a), / — /);
  assert.match(texto(a), /sem compensação/, 'compensação vazia = "sem compensação"');
  assert.doesNotMatch(texto(a), /R\$ 0|sem compensação combinada/);
  const titulo = elementos(a).find(e => e.type === 'h3' && texto(e) === 'Detalhes do convite');
  assert.ok(titulo && titulo.props.tabIndex === -1 && titulo.props.ref, 'título dos detalhes recebe o foco');
  assert.equal(texto(viva(a)), 'Detalhes do convite abertos.');
  assert.equal(elementos(a).filter(e => e.props['aria-live']).length, 1, 'uma região viva só, fixa');
});

test('aceitar leva os termos vistos; convite que já não vale mostra a mensagem do servidor na região viva', async () => {
  const m = montar([
    { ok: true, data: ABERTA },
    { ok: true, data: { situacao: 'INDISPONIVEL', mensagem: 'Esta vaga já foi preenchida.' } },
  ]);
  m.render(); m.t.efeitos(); await tique();
  await (botao(m.render(), 'Ver convite')!.props.onClick as () => Promise<void>)();
  await (botao(m.render(), 'Aceitar')!.props.onClick as () => Promise<void>)();
  assert.deepEqual(m.chamadas[1], { acao: 'aceitar', segredo: 'T'.repeat(43), termos: 'a'.repeat(64) });
  const a = m.render();
  assert.match(texto(a), /Esta vaga já foi preenchida\./);
  assert.equal(texto(viva(a)), 'Esta vaga já foi preenchida.');
  assert.doesNotMatch(texto(a), /Ana|Monitor/, 'detalhes saem da tela');
});

test('recusar pede confirmação e então envia com os termos; resposta RECUSADA', async () => {
  const m = montar([{ ok: true, data: ABERTA }, { ok: true, data: { situacao: 'RECUSADA' } }]);
  m.render(); m.t.efeitos(); await tique();
  await (botao(m.render(), 'Ver convite')!.props.onClick as () => Promise<void>)();
  (botao(m.render(), 'Recusar')!.props.onClick as () => void)();
  assert.equal(m.chamadas.length, 1, 'tocar em Recusar só pede confirmação');
  await (botao(m.render(), 'Sim, recusar')!.props.onClick as () => Promise<void>)();
  assert.deepEqual(m.chamadas[1], { acao: 'recusar', segredo: 'T'.repeat(43), termos: 'a'.repeat(64) });
  assert.match(texto(m.render()), /Convite recusado/);
});

test('título da aba sem travessão (Fable r1 P3)', () => {
  const layout = readFileSync(path.join(process.cwd(), 'app/acesso/equipe/layout.tsx'), 'utf8');
  assert.match(layout, /title: 'Convite de trabalho · iA\.Fest'/);
  assert.doesNotMatch(layout, /\u2014/);
});

test('r3 (Fable P3): valor com centavos, rótulo (dt) menor que a resposta (dd) e a pergunta da recusa na própria linha', async () => {
  const m = montar([{ ok: true, data: { ...ABERTA, valorCentavos: 18050, compensacaoCentavos: 5000 } }]);
  m.render(); m.t.efeitos(); await tique();
  await (botao(m.render(), 'Ver convite')!.props.onClick as () => Promise<void>)();
  let a = m.render();
  assert.match(texto(a), /R\$\s180,50/, 'valor com centavos');
  assert.match(texto(a), /R\$\s50,00/, 'compensação com centavos');
  const dts = elementos(a).filter(e => e.type === 'dt'), dds = elementos(a).filter(e => e.type === 'dd');
  assert.ok(dts.length >= 5 && dts.length === dds.length);
  for (const e of dts) assert.ok(Number((e.props.style as { opacity?: number })?.opacity) < 1, 'dt mais leve: ' + texto(e));
  for (const e of dds) assert.equal((e.props.style as { fontWeight?: number })?.fontWeight, 600, 'dd em destaque: ' + texto(e));
  (botao(a, 'Recusar')!.props.onClick as () => void)();
  a = m.render();
  const p = elementos(a).filter(e => e.type === 'p');
  const pergunta = p.findIndex(e => texto(e) === 'Recusar este convite?');
  assert.ok(pergunta >= 0, 'a pergunta é um parágrafo só dela');
  const linhaBotoes = p[pergunta + 1];
  assert.ok(elementos(linhaBotoes).some(e => e.type === 'button' && texto(e) === 'Sim, recusar'), 'botões no parágrafo seguinte');
  assert.doesNotMatch(texto(linhaBotoes), /Recusar este convite\?/);
});
