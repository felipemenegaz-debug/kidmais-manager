import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarComponente, cssFalso, elementos, texto, tique } from '../teste-componente.ts';
import { linkNegociacao } from '../../../lib/marketing/acoes-ui.ts';

const api = '/api/admin/marketing/contatos';
const arquivo = 'components/admin/marketing/TriagemContatos.tsx';
const contato = {
  id: 'a', nome: 'Pedido A', status: 'NOVO', clienteId: null, anonimizado: false, fechamentoId: null,
  triagem: { referencia: { id: 'a', versao: '42', esperada: 'acao', versaoAcao: '7', promessa: 'promessa' }, retorno: '2026-12-28' },
};
const selecao = (value: string) => ({ target: { value } });

test('remoção oferece Spam em lote de novos e guarda compromisso. Duplicado exige a escolha explícita do original', async () => {
  const leituras: Array<string | null> = [];
  const h = carregarComponente(arquivo, {
    '@/lib/marketing/apresentacao': { dataHoraBr: (s: string) => s },
    './comum': { EstadoCarga: () => null, useMarketing: (url: string | null) => {
      leituras.push(url);
      const dados = url?.includes('originalDe=') ? { originais: [{ id: 'b', nome: 'Original B', recebidoEm: '2026-12-18' }] } : null;
      return { dados, falha: null, carregando: false };
    } },
    './atribuicao-alterada': {}, './marketing.module.css': cssFalso,
  });
  const gravacoes: unknown[] = [];
  const controle = { executar: async (...args: unknown[]) => { gravacoes.push(args); return true; } };
  let fechou = false;
  const render = (contatos: object[]) => h.render('RemoverContatos', { contatos, controle, aoFechar: () => { fechou = true; } });
  const opcoes = (arvore: unknown) => elementos(arvore).filter(e => e.type === 'option').map(e => e.props.value);
  const segundo = { ...contato, id: 'b', triagem: { referencia: { id: 'b', versao: '2', esperada: null } } };
  assert.ok(opcoes(render([contato, segundo])).includes('SPAM'));
  assert.ok(!opcoes(render([contato, segundo])).includes('DUPLICADO'));
  const atendimento = render([contato, { ...segundo, status: 'EM_ATENDIMENTO' }]);
  assert.ok(!opcoes(atendimento).includes('SPAM'));
  assert.ok(opcoes(atendimento).includes('FORNECEDOR'));
  assert.match(texto(atendimento), /Há retorno ou ação pendente/);

  const campo = (i: number) => elementos(render([contato])).filter(e => e.type === 'select')[i].props.onChange as (e: object) => void;
  const confirmar = () => elementos(render([contato])).find(e => e.props.type === 'submit')!;
  campo(0)(selecao('DUPLICADO'));
  assert.equal(confirmar().props.disabled, true);
  assert.ok(leituras.includes(api + '?originalDe=a'));
  campo(1)(selecao('b'));
  assert.equal(confirmar().props.disabled, false);
  const form = elementos(render([contato])).find(e => e.type === 'form')!;
  (form.props.onSubmit as (event: object) => void)({ preventDefault() {} });
  await tique();
  assert.deepEqual(gravacoes, [[{ operacao: 'duplicado', original: 'b' }, [contato.triagem.referencia]]]);
  assert.equal(fechou, true);
});

test('Iniciar proposta só prepara o cadastro após a confirmação sob demanda', async () => {
  const gravacoes: unknown[] = [];
  const navegacoes: string[] = [];
  const h = carregarComponente('components/admin/marketing/PropostaPedido.tsx', {
    'next/navigation': { useRouter: () => ({ push: (url: string) => navegacoes.push(url) }) },
    '@/lib/marketing/acoes-ui': { linkNegociacao },
    './TriagemContatos': { API_CONTATOS: api, contatoEmAberto: () => true },
    './comum': { useMarketing: () => ({}), EstadoCarga: () => null,
      enviarMarketing: async (_url: string, cmd: unknown) => { gravacoes.push(cmd); return { clienteId: 'cliente' }; } },
    './marketing.module.css': cssFalso,
  });
  const render = () => h.render('default', { contato });
  const botao = (rotulo: string) => elementos(render()).find(e => e.type === 'button' && texto(e) === rotulo);
  assert.equal(botao('Continuar para proposta'), undefined);
  (botao('Iniciar proposta')!.props.onClick as () => void)();
  assert.match(texto(render()), /cadastro existente poderá ser vinculado ou um cliente será criado/);
  assert.deepEqual(gravacoes, []);
  (botao('Continuar para proposta')!.props.onClick as () => void)();
  await tique();
  assert.deepEqual(gravacoes, [{ acao: 'preparar-negociacao', id: 'a' }]);
  assert.equal(navegacoes[0], '/admin/clientes/cliente/fechamento?');
});

test('Resultados abre o rascunho sob demanda e permite Remover mesmo sem responsável', () => {
  const h = carregarComponente('components/admin/marketing/FilaComercial.tsx', {
    'next/link': { default: 'a' }, './OrigemPainel': { default: () => null }, './PropostaPedido': { default: () => null },
    './TriagemContatos': {}, './marketing.module.css': cssFalso, './comum': {}, './atribuicao-alterada': {},
    '@/lib/marketing/apresentacao': { dataBr: (s: string) => s },
  });
  let remocoes = 0;
  const item = { id: 'a', tipo: 'CONTATO', nome: 'Pedido', rascunho: 'Olá', responsavelId: null, conversa: 'cv' };
  const props = { item, dados: { editar: true, responsaveis: [] }, compacto: true, aoRemover: () => { remocoes++; } };
  const render = () => elementos(h.render('Cartao', props));
  const botao = (rotulo: string) => render().find(e => e.type === 'button' && texto(e) === rotulo)!;
  assert.equal(render().some(e => e.type === 'textarea'), false);
  assert.ok(render().some(e => e.props.href === '/admin/atendimento?conversa=cv' && texto(e) === 'Responder'));
  assert.equal(Boolean(botao('Remover').props.disabled), false);
  (botao('Remover').props.onClick as () => void)();
  assert.equal(remocoes, 1);
  (botao('Revisar retorno').props.onClick as () => void)();
  assert.ok(render().some(e => e.type === 'textarea' && e.props.value === 'Olá'));
  assert.equal(botao('Salvar revisão').props.disabled, true);
});
