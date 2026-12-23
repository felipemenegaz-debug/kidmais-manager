import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarComponente, cssFalso, elementos, texto, tique } from '../admin/teste-componente.ts';

// M02-F5b, melhorias de 23/12/2026: pedido de quem tem cadastro inativo oferece reativar e aprovar no mesmo cadastro.
const pedido = (cadastros: unknown[]) => ({ disponivel: true, codigo: null, usamOAplicativo: [], pedidos: [{ id: 'p1', nome: 'Marina Teste', telefone: '61900000000', funcoes: ['Monitor'], menorDeIdade: false, cadastros }] });
async function montar(cadastros: unknown[]) {
  const corpos: unknown[] = [];
  const c = carregarComponente('components/equipes/PedidosDeCadastro.tsx', {
    'qrcode-generator': {}, '@/lib/http/admin-fetch': { adminFetch: async (_u: string, i: { body?: string }) => { if (i.body) corpos.push(JSON.parse(i.body)); return { ok: true, status: 200, json: async () => ({ ok: true, data: pedido(cadastros) }) }; } },
    '@/lib/equipe-app/codigo': { linkDeCadastro: () => '', telefoneBr: (t: string) => t }, '@/lib/equipe-app/textos': { linkDoApp: () => '', mensagemDoApp: () => '' },
    '@/lib/equipe/convites-mensagem': { linkWhatsApp: () => '' }, '@/lib/festas/ux': { erroHumano: (x: string) => x }, '@/components/festas/festa.module.css': cssFalso, './profissionais.module.css': cssFalso });
  const props = { aoMudar() {}, aoLer() {} };
  c.render('default', props); c.efeitos(); for (let k = 0; k < 4; k += 1) await tique();
  const botoes = elementos(c.render('default', props)).filter(n => n.type === 'button');
  return { corpos, botoes, nomes: botoes.map(texto) };
}

test('cadastro inativo: Reativar e aprovar vem primeiro e manda o cadastro com reativar', async () => {
  const m = await montar([{ id: 'c1', nome: 'Marina', ativo: false }]);
  assert.deepEqual(m.nomes.slice(0, 3), ['Reativar Marina e aprovar', 'Aprovar como novo', 'Recusar']);
  assert.equal(m.botoes[0].props.className, 'destaque');
  (m.botoes[0].props.onClick as () => void)(); await tique();
  assert.deepEqual(m.corpos, [{ acao: 'aprovar', pedidoId: 'p1', cadastroId: 'c1', reativar: true }]);
});

test('com um ativo e um inativo, o ativo é o destaque; sem cadastro, só aprovar', async () => {
  const m = await montar([{ id: 'c2', nome: 'Ana', ativo: true }, { id: 'c1', nome: 'Marina', ativo: false }]);
  assert.deepEqual(m.nomes.slice(0, 3), ['Aprovar em Ana', 'Reativar Marina e aprovar', 'Aprovar como novo']);
  assert.deepEqual(m.botoes.slice(0, 2).map(b => b.props.className), ['destaque', 'leve']);
  const dois = await montar([{ id: 'c1', nome: 'Marina', ativo: false }, { id: 'c3', nome: 'Mari', ativo: false }]);
  assert.deepEqual(dois.botoes.slice(0, 2).map(b => b.props.className), ['destaque', 'leve'], 'um destaque só');
  assert.deepEqual((await montar([])).nomes.slice(0, 2), ['Aprovar e gerar link', 'Recusar']);
});
