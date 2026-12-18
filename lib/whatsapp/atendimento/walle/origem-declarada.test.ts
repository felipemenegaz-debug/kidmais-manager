import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretarEscolha, lerMenu, montarMenu, textoMenu } from './origem-declarada.ts';
import { carregarModulo } from '../../../acessos/teste-carregador.ts';
import type { DbExecutor } from '../../../db/contracts.ts';
import type { Mensagem } from '../service.ts';

const canais = ['GOOGLE', 'INSTAGRAM', 'FACEBOOK', 'OUTRO', 'INDICACAO', 'P_INTERNO'];
const menu = montarMenu(['GOOGLE', 'GOOGLE', 'P_INTERNO'], canais);

test('acolhimento guarda só a referência à resposta e revalida o cartão após o pedido', async () => {
  let comprovada = false;
  const cartao = 'novo';
  const atribuicoes: unknown[] = [], pendencias: unknown[] = [];
  const entrada = { id: 'entrada', versao_conversa: 4, texto: 'TikTok', empresa_id: 'buffet', ambiente: 'staging', conversa_id: 'conversa' } as Mensagem;
  const conversa = { id: entrada.conversa_id, empresa_id: entrada.empresa_id, ambiente: entrada.ambiente, contato: 'sintetico', ultima_entrada_em: '2026-12-17' };
  const tx = { query: async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM whatsapp_atendimento_origens')) return { rows: comprovada ? [{}] : [] };
    if (sql.includes('FROM marketing_contatos')) return { rows: [{ id: cartao }] };
    if (sql.includes('UPDATE whatsapp_atendimento_conversas')) { pendencias.push(params); return { rows: [] }; }
    if (sql.includes('SELECT * FROM whatsapp_atendimento_mensagens')) return { rows: [entrada] };
    if (sql.includes("fonte->'origemDeclarada'")) return { rows: [{ id: 'pergunta', menu: { ...menu, antecipada: true, outro: true } }] };
    throw new Error('Consulta inesperada: ' + sql);
  } } as unknown as DbExecutor;
  const registro = carregarModulo('lib/whatsapp/atendimento/walle/registro-origem.ts', {
    'atendimento/origem-chegada': { emSavepoint: async (_: unknown, fn: () => Promise<void>) => fn(),
      temOrigens: async () => true, marketingDisponivel: async () => true },
    'marketing/origens': { lerOrigens: async () => [{ codigo: 'OUTRO', ativa: true }] },
    'marketing/atribuicao': { registrarSeAusente: async (_: unknown, empresa: string, dados: unknown) => atribuicoes.push([empresa, dados]) },
    'walle/origem-declarada': { interpretarEscolha, lerMenu },
  }) as typeof import('./registro-origem.ts');
  const resposta = await registro.respostaDeOrigem(tx, entrada, 'TikTok');
  assert.ok(resposta);
  assert.equal(await registro.registrarResposta(tx, conversa, entrada, { ...resposta, escolha: 'especificar' }), true);
  assert.deepEqual(pendencias, []);
  await registro.registrarResposta(tx, conversa, entrada, resposta);
  assert.deepEqual(pendencias, [['conversa', 'buffet', 'staging', 'entrada', true]]);
  assert.deepEqual(atribuicoes, []);
  comprovada = true;
  await registro.concluirDeclaracao(tx, conversa, entrada.id, cartao);
  comprovada = false;
  await registro.concluirDeclaracao(tx, conversa, entrada.id, 'outra-oportunidade');
  assert.deepEqual(atribuicoes, []);
  await registro.concluirDeclaracao(tx, conversa, entrada.id, cartao);
  assert.deepEqual(atribuicoes, [['buffet', { alvoTipo: 'CONTATO', alvoId: 'novo', canalAtendimento: 'WHATSAPP',
    metodo: 'INFORMADO', origemCodigo: 'OUTRO', detalhe: 'TikTok' }]]);
});

test('exibe uma opção por canal ativo, sem nomes internos ou canais desativados', () => {
  assert.deepEqual(menu.opcoes, ['GOOGLE', 'INDICACAO', 'OUTRO']);
  assert.doesNotMatch(textoMenu(menu), /P_INTERNO|Instagram|Facebook/);
  assert.deepEqual(montarMenu([], canais).opcoes, ['INSTAGRAM', 'GOOGLE', 'FACEBOOK', 'INDICACAO', 'OUTRO']);
  assert.deepEqual(montarMenu(['INSTAGRAM'], ['GOOGLE']).opcoes, ['GOOGLE']);
  assert.equal(lerMenu({ opcoes: ['GOOGLE', 'GOOGLE'] }), null);
  assert.equal(lerMenu({ opcoes: ['P_INTERNO'] }), null);
  assert.equal(lerMenu({ opcoes: ['GOOGLE'], outro: true }), null);
  assert.equal(lerMenu({ ...menu, antecipada: 'sim' }), null);
  assert.equal(lerMenu({ ...menu, antecipada: true, outro: true })?.antecipada, true);
});

test('respeita a ordem que a pessoa recebeu, o nome, a recusa e o texto de Outro', () => {
  for (const s of ['a', 'A.', 'Google', 'Pelo Google!']) assert.deepEqual(interpretarEscolha(menu, s), { codigo: 'GOOGLE' });
  assert.deepEqual(interpretarEscolha(menu, 'indicacao'), { codigo: 'INDICACAO' });
  assert.equal(interpretarEscolha(menu, 'Prefiro não informar'), 'pular');
  assert.deepEqual(interpretarEscolha(menu, 'Outro: Google'), { codigo: 'GOOGLE' });
  assert.equal(interpretarEscolha(menu, 'C'), 'especificar');
  assert.equal(interpretarEscolha(menu, 'Outro'), 'especificar');
  assert.equal(interpretarEscolha(menu, 'Instagram'), null);
  assert.equal(interpretarEscolha(menu, 'rádio local'), null);
  const radio = { codigo: 'OUTRO', detalhe: 'rádio local' };
  assert.deepEqual(interpretarEscolha(menu, 'Outro: rádio local'), radio);
  assert.deepEqual(interpretarEscolha({ ...menu, outro: true }, 'rádio local'), radio);
});

test('data, convidados, preço, comandos e dados sensíveis não são uma declaração de origem', () => {
  for (const s of ['1', '50', '12/07', 'sim', 'outra data', 'Google, quanto custa?', 'PARAR', 'Quero falar com atendente',
    'me liga depois', 'pacotes', 'quanto custa?', 'quanto custa', 'à tarde', 'Tem disponibilidade', 'cinquenta pessoas', 'https://exemplo.com', 'contato@exemplo.com', 'Outro: 12345678900']) {
    assert.equal(interpretarEscolha(menu, s), null, s);
    assert.equal(interpretarEscolha({ ...menu, outro: true }, s), null, s);
  }
});

test('Outro não absorve dados pessoais, reclamação ou orçamento, mesmo com o prefixo', () => {
  for (const texto of ['quinze de julho', 'seremos oitenta', 'me cobraram em dobro', 'meu filho se chama João da Silva',
    'minha filha é Ana', 'amiga Julia', 'Rádio da cidade mas quero reclamar', 'na escola do Pedro']) {
    assert.equal(interpretarEscolha(menu, 'Outro: ' + texto), null, texto);
    assert.equal(interpretarEscolha({ ...menu, outro: true }, texto), null, texto);
  }
  for (const texto of ['TikTok', 'Vi um panfleto na escola', 'Grupo de mães do WhatsApp'])
    assert.deepEqual(interpretarEscolha({ ...menu, outro: true }, texto), { codigo: 'OUTRO', detalhe: texto });
});

// Produção, 17/12/2026: a família copiou o formato do menu ("C)") e a escolha foi ignorada.
test('aceita a letra escrita como no menu: com parêntese, traço, "letra" ou seguida do nome da mesma opção', () => {
  for (const s of ['B)', 'b)', '(B)', 'B -', 'B: ', 'Letra B', 'opção b', 'B) Indicação', 'b - indicação', '(B) Por indicação.', 'B Indicação', 'B por indicação', 'B —', 'B — Indicação'])
    assert.deepEqual(interpretarEscolha(menu, s), { codigo: 'INDICACAO' }, s);
  assert.deepEqual(interpretarEscolha(menu, 'A) Google'), { codigo: 'GOOGLE' });
  assert.equal(interpretarEscolha(menu, 'C)'), 'especificar');
  // Letra e nome de opções diferentes, letra fora do menu ou palavra que só começa com a letra: ambíguo, nada é gravado.
  for (const s of ['B) Google', 'A - Indicação', 'D)', '(E)', 'a festa', 'a) festa dia 12', 'Bom dia', 'b)50 convidados', 'C) rádio', 'B Google', 'A indicação', 'B — Google'])
    assert.equal(interpretarEscolha(menu, s), null, s);
  // Depois de pedir para especificar Outro, as letras deixam de valer (como antes).
  assert.equal(interpretarEscolha({ ...menu, outro: true }, 'B)'), null);
  // r1 do Astra: letra fora do menu seguida de um nome não vira detalhe livre de Outro.
  for (const s of ['E indicação', 'B Indicação', 'a) Google', 'Outro: E indicação']) assert.equal(interpretarEscolha({ ...menu, outro: true }, s), null, s);
  // r2 do Astra: com o prefixo "Outro:" a letra com nome também não vira detalhe livre.
  assert.equal(interpretarEscolha(menu, 'Outro: E indicação'), null);
  assert.deepEqual(interpretarEscolha(menu, 'Outro — rádio local'), { codigo: 'OUTRO', detalhe: 'rádio local' });
  assert.deepEqual(interpretarEscolha({ ...menu, outro: true }, 'Outro: rádio local'), { codigo: 'OUTRO', detalhe: 'rádio local' });
  assert.deepEqual(interpretarEscolha(menu, 'Outro: Google'), { codigo: 'GOOGLE' });
  assert.deepEqual(interpretarEscolha({ ...menu, outro: true }, 'rádio local'), { codigo: 'OUTRO', detalhe: 'rádio local' });
});

test('a resposta "(B)" chega à interpretação mesmo começando por parêntese', async () => {
  const entrada = { id: 'e', versao_conversa: 2, texto: '(B)', empresa_id: 'buffet', ambiente: 'staging', conversa_id: 'c', criada_em: '2026-12-17' } as unknown as Mensagem;
  const tx = { query: async () => ({ rows: [{ id: 'pergunta', menu }] }) } as unknown as DbExecutor;
  const registro = carregarModulo('lib/whatsapp/atendimento/walle/registro-origem.ts', {
    'atendimento/origem-chegada': { emSavepoint: async () => undefined, temOrigens: async () => true, marketingDisponivel: async () => true },
    'marketing/origens': { lerOrigens: async () => [] },
    'marketing/atribuicao': { registrarSeAusente: async () => undefined },
    'walle/origem-declarada': { interpretarEscolha, lerMenu },
  }) as typeof import('./registro-origem.ts');
  assert.deepEqual((await registro.respostaDeOrigem(tx, entrada, '(B)'))?.escolha, { codigo: 'INDICACAO' });
  assert.equal(await registro.respostaDeOrigem(tx, entrada, '50'), null);
});
