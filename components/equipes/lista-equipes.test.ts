import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { achar, carregarComponente, cssFalso, elementos, talvez, texto, tique } from '../admin/teste-componente.ts';
import { DIAS_MAXIMO } from '../../lib/equipe/lista-festas.ts';

// M02-F1c.5: a página Equipes avisa quando há festas depois do período mostrado (componente real, hooks isolados).

type Depois = { festas: number; proxima: string } | null;
const FESTA = { festaId: 'f1', data: '2027-01-05', horaInicio: '15:00', horaFim: '19:00', estabelecimento: null, salao: null, pacote: 'Completa', convidados: 80, nome: 'Lia',
  situacao: 'COMPLETA', rotulo: 'Equipe completa', cobertura: null, aRever: false, sugestao: null };

function montar(depois: Depois | undefined, festas: object[] = []) {
  const pedidos: string[] = [];
  const t = carregarComponente('components/equipes/ListaEquipes.tsx', {
    'next/link': { __esModule: true, default: () => null },
    '@/lib/http/admin-fetch': { adminFetch: async (url: string) => {
      pedidos.push(url);
      const q = new URL(url, 'http://localhost').searchParams;
      return Response.json({ ok: true, data: { periodo: { de: q.get('de') ?? '2026-12-22', ate: q.get('ate') ?? '2027-02-20', ajustado: false }, limitada: false, festas,
        ...(depois === undefined ? {} : { depois }) } });
    } },
    '@/lib/festas/ux': { erroHumano: () => '' }, '@/components/festas/festa.module.css': cssFalso, './equipes.module.css': cssFalso,
  });
  const carregar = async () => { t.render(); t.efeitos(); for (let i = 0; i < 4; i++) await tique(); return t.render(); };
  return { t, pedidos, carregar };
}
const caixa = (arvore: unknown) => elementos(arvore).find((e) => e.props['data-festas-depois'] === '');
const frase = (arvore: unknown) => texto(elementos(caixa(arvore)).find((e) => e.type === 'p'));

test('lista vazia: diz quantas festas há depois e o botão põe a data da próxima no Até, mantendo o De da tela', async () => {
  const { t, pedidos, carregar } = montar({ festas: 3, proxima: '2027-03-06' });
  let tela = await carregar();
  assert.ok(talvez(tela, 'p', 'Nenhuma festa neste período.'));
  assert.equal(frase(tela), 'Há 3 festas depois de 20/02/2027. A próxima é em 06/03/2027.');
  const botao = achar(caixa(tela), 'button', 'Mostrar até 06/03/2027');
  assert.equal(botao.props.type, 'button');
  assert.equal(botao.props.className, undefined, 'botão comum da página, sem destaque');
  // O botão some durante a recarga: o foco vai para os filtros (região focável só por código).
  const filtros = elementos(tela).find((e) => e.props['aria-label'] === 'Filtros')!;
  assert.equal(filtros.props.tabIndex, -1);
  let focos = 0;
  (filtros.props.ref as { current: unknown }).current = { focus: () => { focos += 1; } };
  (botao.props.onClick as () => void)();
  assert.equal(focos, 1);
  tela = await carregar();
  assert.deepEqual(pedidos, ['/api/admin/equipe/festas', '/api/admin/equipe/festas?de=2026-12-22&ate=2027-03-06']);
  assert.deepEqual(elementos(tela).filter((e) => e.props.type === 'date').map((e) => e.props.value), ['2026-12-22', '2027-03-06']);
  t.desmontar();
});

test('com festas na lista: aviso abaixo dela; singular correto', async () => {
  const tela = await montar({ festas: 1, proxima: '2027-03-06' }, [FESTA]).carregar();
  assert.equal(frase(tela), 'Há 1 festa depois de 20/02/2027, em 06/03/2027.');
  const todos = elementos(tela);
  assert.ok(todos.findIndex((e) => e.props['data-lista-equipes'] === '') < todos.findIndex((e) => e.props['data-festas-depois'] === ''));
});

test('nada aparece sem festas depois, nem com resposta sem o campo', async () => {
  for (const depois of [null, undefined]) assert.equal(caixa(await montar(depois, [FESTA]).carregar()), undefined);
});

test('teto de 180 dias a partir do De: no limite há botão; além dele, o texto pede para mudar as datas', async () => {
  const { t } = montar(null);
  assert.equal(t.modulo.TETO_DIAS, DIAS_MAXIMO, 'mesmo teto do servidor');
  const aviso = t.modulo.avisoDepois as (p: object, d: Depois, so: boolean) => { texto: string; ate: string | null };
  const periodo = { de: '2026-12-22', ate: '2027-02-20' };
  assert.equal(aviso(periodo, { festas: 2, proxima: '2027-06-20' }, false).ate, '2027-06-20', '180 dias depois do De');
  assert.equal(aviso(periodo, { festas: 2, proxima: '2027-06-21' }, false).ate, null, '181 dias');
  const tela = await montar({ festas: 2, proxima: '2027-12-04' }).carregar();
  assert.equal(frase(tela), 'Há 2 festas depois de 20/02/2027. A próxima é em 04/12/2027. Para ver essa festa, mude o De e o Até para perto dela: a lista mostra até 180 dias por vez.');
  assert.equal(elementos(caixa(tela)).some((e) => e.type === 'button'), false);
});

test('com o filtro ligado, o texto diz que a conta é de todas as festas e não promete pendência', async () => {
  const { t, carregar } = montar({ festas: 3, proxima: '2027-03-06' });
  const marcar = elementos(await carregar()).find((e) => e.props.type === 'checkbox')!;
  (marcar.props.onChange as (e: object) => void)({ target: { checked: true } });
  t.render();
  assert.equal(frase(await carregar()), 'Há 3 festas depois de 20/02/2027. A próxima é em 06/03/2027. Esta conta inclui todas as festas, não só as do filtro.');
});

test('estilo do aviso: quebra em tela estreita e não usa o laranja de alerta', () => {
  const css = readFileSync('components/equipes/equipes.module.css', 'utf8');
  const regra = /\.depois\{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(regra, /flex-wrap:wrap/);
  assert.doesNotMatch(regra, /#FF7A3D|#ba6600|#945000/i);
});

test('sem a chave do aplicativo a página Equipes não fala dele; com a chave, fala', async () => {
  const { t, carregar } = montar(null, [FESTA]);
  assert.doesNotMatch(texto(await carregar()), /aplicativo/i);
  assert.match(texto(t.render('default', { comAplicativo: true })), /acesso de cada pessoa ao aplicativo/);
});
