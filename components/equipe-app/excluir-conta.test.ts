import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarComponente, cssFalso, elementos, moduloReal, texto, tique } from '../admin/teste-componente.ts';

// Excluir a própria conta no Perfil: a pessoa vê o que sai e o que fica, confirma com a data de nascimento e pode pedir a remoção aos buffets.
type Resposta = { ok: true; data: unknown } | { ok: false; erro: string; status: number };
function montar(respostas: Resposta[], comResponsavel = false) {
  const pedidos: Record<string, unknown>[] = [], fim: string[] = [];
  const pecas = moduloReal('components/equipe-app/pecas.tsx', { './AppEquipe.module.css': cssFalso });
  const c = carregarComponente('components/equipe-app/ExcluirConta.tsx', {
    '@/components/acesso/token': { postarPublico: async (u: string, corpo: Record<string, unknown>) => { assert.equal(u, '/equipe-app/api/conta'); pedidos.push(corpo); return respostas.shift()!; } },
    '@/lib/equipe-app/textos': { quando: (i: string, f: string) => `${i} a ${f}` }, './AppEquipe.module.css': cssFalso, './pecas': pecas, './CampoData': { CampoData: () => null } });
  const tela = () => c.render('ExcluirConta', { hoje: '2026-12-24', comResponsavel, aoExcluir: () => fim.push('excluiu'), aoPerderAcesso: () => fim.push('sem acesso') });
  const esperar = async () => { for (let k = 0; k < 8; k += 1) await tique(); };
  const achar = (f: (e: { type: unknown; props: Record<string, unknown> }) => boolean) => elementos(tela()).find(f as never)!;
  const clicar = async (rotulo: string) => { const b = achar(e => e.type === 'button' && texto(e) === rotulo); assert.ok(b, rotulo); (b.props.onClick as () => void)(); await esperar(); };
  const nascer = (value: string) => (achar(e => e.props.id === 'excluir-nascimento').props.aoMudar as (v: string) => void)(value);
  const marcar = () => (achar(e => e.type === 'input' && e.props.type === 'checkbox').props.onChange as (x: object) => void)({ target: { checked: true } });
  const enviar = async () => { (achar(e => e.type === 'form').props.onSubmit as (x: object) => void)({ preventDefault() {} }); await esperar(); };
  return { pedidos, fim, tela, clicar, nascer, marcar, enviar, ler: () => texto(tela()), alerta: () => elementos(tela()).filter(e => e.props.role === 'alert').map(texto) };
}
const previa = (convites = 0, festas: unknown[] = [], outraFesta = false): Resposta => ({ ok: true, data: { convites, vistos: `v${convites}`, festas, outraFesta } });
const festa = { buffet: 'Buffet A', funcao: 'Monitor', inicio: '2026-12-30T15:00', fim: '2026-12-30T19:00' };

test('mostra o que sai e o que fica; envia a data, os convites vistos e o pedido de remoção', async () => {
  const m = montar([previa(2), { ok: true, data: { excluida: true } }]);
  await m.clicar('Excluir minha conta');
  assert.match(m.ler(), /Não dá para desfazer/); assert.match(m.ler(), /Seus 2 convites sem resposta são cancelados/); assert.match(m.ler(), /Fica com o buffet/); assert.doesNotMatch(m.ler(), /responsável/);
  m.nascer('1990-05-10'); m.marcar(); await m.enviar();
  assert.deepEqual(m.pedidos, [{ acao: 'previa' }, { acao: 'excluir', nascimento: '1990-05-10', vistos: 'v2', pedirRemocao: true }]);
  assert.deepEqual(m.fim, ['excluiu']);
});

test('festa marcada: mostra qual é e não oferece a exclusão', async () => {
  const m = montar([previa(0, [festa])]);
  await m.clicar('Excluir minha conta');
  assert.match(m.ler(), /Você ainda tem festa marcada/); assert.match(m.ler(), /Monitor, Buffet A/);
  assert.ok(!elementos(m.tela()).some(e => e.type === 'form')); await m.clicar('Entendi'); assert.equal(m.pedidos.length, 1);
});

test('festa com buffet que o aplicativo não mostra: impede sem dizer qual é', async () => {
  const m = montar([previa(0, [], true)]);
  await m.clicar('Excluir minha conta');
  assert.match(m.ler(), /Você tem festa marcada com um buffet que não aparece no aplicativo agora/); assert.match(m.ler(), /contato@demerzellabs/); assert.doesNotMatch(m.ler(), /desta/); assert.ok(!elementos(m.tela()).some(e => e.type === 'form' || e.type === 'ul'));
});

test('data errada fica no formulário; situação mudou lê a prévia de novo; sem sessão, avisa o aplicativo', async () => {
  const m = montar([previa(), { ok: false, status: 400, erro: 'A data não confere.' }, { ok: false, status: 409, erro: 'Algo mudou.' }, previa(1), { ok: false, status: 401, erro: 'x' }], true);
  await m.clicar('Excluir minha conta'); assert.match(m.ler(), /responsável por você/); assert.match(m.ler(), /22h e 5h continua valendo por até 2 anos/);
  m.nascer('1990-05-11'); await m.enviar(); assert.deepEqual(m.alerta(), ['A data não confere.']); assert.deepEqual(m.fim, []);
  await m.enviar(); assert.deepEqual(m.alerta(), ['Algo mudou.']); assert.match(m.ler(), /Seu convite sem resposta é cancelado/);
  await m.enviar(); assert.equal(m.pedidos.at(-1)!.vistos, 'v1'); assert.deepEqual(m.fim, ['sem acesso']);
});

test('cartão dos termos novos: fala da exclusão; o contato só é pedido a quem ainda não autorizou; sem termos novos, não aparece', () => {
  const pecas = moduloReal('components/equipe-app/pecas.tsx', { './AppEquipe.module.css': cssFalso }), nada = () => null;
  const c = carregarComponente('components/equipe-app/Telas.tsx', {
    '@/components/acesso/token': { postarPublico: nada }, '@/lib/equipe/convites-mensagem': {}, '@/lib/equipe-app/codigo': { telefoneBr: (t: string) => t }, '@/lib/equipe-app/textos': {},
    '@/lib/equipe-app/endereco-texto': { ENDERECO_VAZIO: {}, textoEndereco: nada }, './AppEquipe.module.css': cssFalso, './Entrada': { ColarLink: nada }, './CamposEndereco': { CamposEndereco: nada }, './ExcluirConta': { ExcluirConta: nada }, './pecas': pecas, './CampoData': { CampoData: () => null } });
  const ler = (pessoa: object) => texto(c.render('Perfil', { d: { hoje: '2026-12-24', pessoa: { nome: 'Ana Teste', email: 'ana@app.test', telefone: '61900000000', menorDeIdade: false, responsavel: null, parcial: false, ...pessoa }, buffets: [], aparelhos: [] }, versoes: {}, atualizar: nada, aoSair: nada, aoExcluir: nada }));
  const jaAutorizou = ler({ aceiteNovo: true, comEndereco: true, contatoAutorizado: true });
  assert.match(jaAutorizou, /como excluir a conta, o que sai e o que fica com cada buffet/); assert.doesNotMatch(jaAutorizou, /Ao aceitar, você permite/);
  assert.match(ler({ aceiteNovo: true, comEndereco: true, contatoAutorizado: false }), /Ao aceitar, você permite que a Gestão .* veja o celular e o endereço/);
  assert.doesNotMatch(ler({ comEndereco: true, contatoAutorizado: true }), /Os termos mudaram/);
  assert.match(ler({ aceiteNovo: true }), /Ao aceitar, você permite/); assert.doesNotMatch(ler({ aceiteNovo: true, parcial: true }), /Os termos mudaram/);
});
