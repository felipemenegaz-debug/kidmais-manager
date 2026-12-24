import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { carregarComponente, cssFalso, elementos, texto, tique } from '../admin/teste-componente.ts';

// D-EF-8: a Gestão vê o que sai e o que fica antes de confirmar; repetir usa a mesma chave; prévia vencida é lida de novo.
type Resposta = { status?: number; ok?: boolean; data?: unknown; erro?: string } | 'SEM_REDE';
function montar(respostas: Resposta[]) {
  const pedidos: { metodo: string; corpo: Record<string, unknown> | null }[] = [], avisos: string[] = [];
  const c = carregarComponente('components/equipes/RemoverDados.tsx', {
    '@/lib/http/admin-fetch': { adminFetch: async (_u: string, i: { method?: string; body?: string }) => {
      pedidos.push({ metodo: i.method ?? 'GET', corpo: i.body ? JSON.parse(i.body) : null });
      const r = respostas.shift()!; if (r === 'SEM_REDE') throw new Error('rede');
      return { status: r.status ?? 200, json: async () => ({ ok: !r.erro, data: r.data, erro: r.erro }) };
    } }, '@/lib/festas/ux': { erroHumano: (x: string) => x }, './profissionais.module.css': cssFalso });
  const tela = () => c.render('default', { prestadorId: 'p1', nome: 'Ana Teste', aoRemover: (a: string) => { avisos.push(a); } });
  const clicar = async (rotulo: string) => { const b = elementos(tela()).find(e => e.type === 'button' && texto(e) === rotulo); assert.ok(b, rotulo); (b.props.onClick as () => void)(); for (let k = 0; k < 6; k += 1) await tique(); };
  return { pedidos, avisos, tela, clicar, ler: () => texto(tela()), alerta: () => elementos(tela()).filter(e => e.props.role === 'alert').map(texto) };
}
const previa = (nomeFicaAte: string | null, impede: string | null = null, revisao = 3) => ({ data: { revisao, nomeFicaAte, impede } });

test('quem nunca trabalhou: o nome sai; confirmar envia a prévia lida e a chave', async () => {
  const m = montar([previa(null), { data: {} }]);
  await m.clicar('Remover dados a pedido');
  assert.match(m.ler(), /Remover os dados de Ana Teste/); assert.match(m.ler(), /Não dá para desfazer/);
  assert.match(m.ler(), /Sai agora: o nome, o telefone/); assert.match(m.ler(), /sem o nome/);
  await m.clicar('Remover dados');
  const { chave, ...corpo } = m.pedidos[1].corpo!;
  assert.deepEqual([m.pedidos[1].metodo, corpo], ['POST', { revisao: 3, nomeFicaAte: null }]); assert.match(String(chave), /^[0-9a-f-]{36}$/);
  assert.deepEqual(m.avisos, ['Dados removidos.']);
});

test('quem trabalhou: o nome fica até a data; sem conexão, repetir usa a mesma chave', async () => {
  const m = montar([previa('2031-12-14'), 'SEM_REDE', { data: {} }]);
  await m.clicar('Remover dados a pedido');
  assert.match(m.ler(), /Sai agora: o telefone/); assert.match(m.ler(), /até 14\/12\/2031/);
  await m.clicar('Remover dados');
  assert.match(m.alerta()[0], /Não foi possível falar com o servidor/);
  await m.clicar('Remover dados');
  assert.equal(m.pedidos[1].corpo!.chave, m.pedidos[2].corpo!.chave);
  assert.match(m.avisos[0], /até 14\/12\/2031/);
});

test('impedimento: só a explicação e "Entendi"; cancelar não envia nada', async () => {
  const m = montar([previa(null, 'Esta pessoa ainda está escalada.'), previa(null)]);
  await m.clicar('Remover dados a pedido');
  assert.match(m.ler(), /ainda está escalada/); assert.doesNotMatch(m.ler(), /Sai agora/);
  await m.clicar('Entendi'); await m.clicar('Remover dados a pedido'); await m.clicar('Cancelar');
  assert.deepEqual(m.pedidos.map(p => p.metodo), ['GET', 'GET']);
});

test('situação mudou com a prévia aberta: mostra o erro e a prévia nova; confirmar de novo envia a nova', async () => {
  const m = montar([previa(null), { status: 409, erro: 'A situação desta pessoa mudou.' }, previa('2031-12-14', null, 4), { data: {} }]);
  await m.clicar('Remover dados a pedido'); await m.clicar('Remover dados');
  assert.deepEqual(m.alerta(), ['A situação desta pessoa mudou.']); assert.match(m.ler(), /até 14\/12\/2031/);
  await m.clicar('Remover dados');
  assert.deepEqual([m.pedidos[3].corpo!.revisao, m.pedidos[3].corpo!.nomeFicaAte], [4, '2031-12-14']);
  assert.notEqual(m.pedidos[1].corpo!.chave, m.pedidos[3].corpo!.chave);
});

test('na ficha, só a Gestão que opera vê o botão, e nunca em cadastro já removido', () => {
  const fonte = readFileSync('components/equipes/Profissionais.tsx', 'utf8');
  assert.ok(fonte.includes('{dados.podeOperar && dados.veValores && !p.dadosRemovidos && form !== p.id && <RemoverDados'));
  assert.ok(fonte.includes("{p.tipo === 'PESSOA' && !p.dadosRemovidos && <AcessoAplicativo"));
});
