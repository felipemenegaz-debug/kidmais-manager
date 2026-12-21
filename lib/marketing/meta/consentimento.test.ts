import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import type { ReactElement } from 'react';
import { carregarModulo } from '../../acessos/teste-carregador.ts';
import type { DbExecutor } from '../../db/contracts.ts';
import { ativacaoMetaPublica, registrarLeadPublico, urlDoPedidoPublico } from './lead-publico.ts';
import { sha256Hex } from './normalizacao.ts';

const EMPRESA = '22222222-2222-4222-8222-222222222222';
const PEDIDO = '33333333-3333-4333-8333-333333333333';

test('fechamento e orçamento montam o wizard com a mesma empresa e ativação', async () => {
  const dubles = {
    'app/b/[empresa]/empresa-publica': {
      codigoDaEmpresaLegada: async () => null,
      exigirEmpresaPublica: async () => ({ id: EMPRESA, codigo: 'buffet-a' }),
      logoDoAssistente: async () => null,
    },
    'lib/db/postgres': {},
    'lib/marketing/meta/lead-publico': {
      ativacaoMetaPublica: async (_tx: unknown, empresaId: string) => {
        assert.equal(empresaId, EMPRESA);
        return 2;
      },
    },
    'components/fechamento/FechamentoWizard': 'FechamentoWizard',
    'components/fechamento/MarcaPublica': { MarcaPublicaProvider: 'MarcaPublicaProvider' },
  };
  for (const rota of ['fechamento', 'orcamento']) {
    const pagina = carregarModulo(`app/b/[empresa]/${rota}/page.tsx`, dubles).default as
      (props: { params: Promise<{ empresa: string }>; searchParams: Promise<Record<string, string>> }) =>
        Promise<ReactElement<{ children: ReactElement<{ empresaIdMeta: string; ativacaoMeta: number }> }>>;
    const tela = await pagina({ params: Promise.resolve({ empresa: 'buffet-a' }), searchParams: Promise.resolve({}) });
    const wizard = tela.props.children;
    assert.equal(wizard.type, 'FechamentoWizard');
    assert.equal(wizard.props.empresaIdMeta, EMPRESA);
    assert.equal(wizard.props.ativacaoMeta, 2);
  }
});

test('Lead público sem consentimento nem abre transação', async () => {
  const lead = await registrarLeadPublico(async () => assert.fail('transação sem aceite'),
    EMPRESA, PEDIDO, undefined, {}, 'https://iafest.com.br', 'fb.1.1764633600000.clique');
  assert.equal(lead, null);
});

test('observabilidade 6b-2e-2: falha do Lead sai pelo logger (evento sem chaves), sem detalhe do erro; log injetado segue igual', async () => {
  const falhar = async () => { throw new Error('conexão caiu: cliente@exemplo.test 12345678901'); };
  const avisos: string[] = [];
  const aviso = console.warn;
  console.warn = (...partes: unknown[]) => { avisos.push(partes.map(String).join(' ')); };
  try {
    assert.equal(await registrarLeadPublico(falhar, EMPRESA, PEDIDO, 2, {}, 'https://iafest.com.br'), null);
  } finally {
    console.warn = aviso;
  }
  assert.deepEqual(avisos, ['[meta] lead do pedido público não registrado {}']);
  // Quem injeta `log` continua recebendo a mesma mensagem de antes, uma vez, e o retorno não muda.
  const injetado: string[] = [];
  assert.equal(await registrarLeadPublico(falhar, EMPRESA, PEDIDO, 2, {}, 'https://iafest.com.br', undefined, (m) => injetado.push(m)), null);
  assert.deepEqual(injetado, ['[meta] Lead do pedido público não registrado.']);
});

test('URL do Lead usa a origem configurada e o código da empresa comprovada', async () => {
  assert.equal(urlDoPedidoPublico('https://iafest.com.br/x?email=x#a', 'outro-buffet'), 'https://iafest.com.br/b/outro-buffet/fechamento');
  assert.equal(urlDoPedidoPublico('https://iafest.com.br', '../outra-empresa'), null);
  assert.equal(urlDoPedidoPublico('https://iafest.com.br', null), null);
  assert.equal(urlDoPedidoPublico('invalida', 'outro-buffet'), null);

  let gravacoes = 0;
  const hashes = { em: [sha256Hex('cliente@exemplo.test')] };
  const tx = { async query(sql: string, valores: unknown[]) {
    if (sql.includes('to_regclass')) return { rows: [{ ok: true }] };
    if (sql.includes('FROM public.empresas')) {
      assert.deepEqual(valores, [EMPRESA]);
      return { rows: [{ codigo: 'outro-buffet' }] };
    }
    if (sql.includes('INSERT INTO meta_capi_eventos')) {
      assert.deepEqual(valores, [EMPRESA, PEDIDO, 'lead-' + PEDIDO, 'https://iafest.com.br/b/outro-buffet/fechamento', 2, hashes, null]);
      gravacoes++;
    }
    return { rows: [], rowCount: 1 };
  } } as unknown as DbExecutor;
  const lead = await registrarLeadPublico((fn) => fn(tx), EMPRESA, PEDIDO, 2, hashes, 'https://iafest.com.br');
  assert.equal(lead, 'lead-' + PEDIDO);
  assert.equal(gravacoes, 1);
});

test('aviso só recebe ativação de uma integração ligada e com escopo comprovado', async () => {
  const consultas: string[] = [];
  let ligado = true;
  const tx = { async query(sql: string, valores: unknown[]) {
    consultas.push(sql);
    assert.deepEqual(valores, [EMPRESA]);
    if (sql.includes('set_config')) return { rows: [] };
    assert.match(sql, /WHERE empresa_id=\$1 AND ligado/);
    return { rows: ligado ? [{ ativacao: 2 }] : [] };
  } } as unknown as DbExecutor;
  assert.equal(await ativacaoMetaPublica((fn) => fn(tx), EMPRESA), 2);
  assert.match(consultas[0], /set_config/);
  ligado = false;
  assert.equal(await ativacaoMetaPublica((fn) => fn(tx), EMPRESA), undefined);
});

test('aceite opcional do formulário dispara Lead somente depois da resposta', () => {
  const wizard = readFileSync('components/fechamento/FechamentoWizard.tsx', 'utf8');
  assert.match(wizard, /useState<number>\(\)/);
  assert.match(wizard, /e\.target\.checked \? ativacaoMeta : undefined/);
  assert.match(wizard, /ativacaoMeta !== undefined && consentimentoMeta === ativacaoMeta\s+\? \{ consentimentoMeta, fbc: fbcDoNavegador\(empresaIdMeta\) \} : \{\}/);
  const entrada = wizard.slice(wizard.indexOf('const params = new URLSearchParams(window.location.search);'));
  assert.match(entrada, /setOrigemInterna\(interna\);\s*if \(!interna && empresaIdMeta\) capturarCliqueNoNavegador\(empresaIdMeta, params\);[^]*?navegar\.replace/);
  assert.match(wizard, /Aceito que os dados deste pedido sejam enviados à Meta \(Facebook e Instagram\) para medir os anúncios/);
  // 04/12/2026: a caixa fica dentro do cartão da última etapa (Pagamento), desmarcada e opcional, com o Aviso de privacidade.
  const ultimaEtapa = wizard.slice(wizard.indexOf('{etapa === 8 && ('), wizard.indexOf('<ResumoErros id="fechamento-publico-erros"'));
  assert.match(ultimaEtapa, /<label className=\{styles\.metaOptIn\} data-aceite-meta="">[\s\S]*?<\/label>\s*\)\}\s*<\/section>/);
  assert.match(ultimaEtapa, /Opcional\. O e-mail e o telefone vão codificados, nunca em texto aberto\. Se não marcar, seu pedido segue igual\./);
  assert.match(ultimaEtapa, /href="\/privacidade#tratamento-de-dados"/);
  assert.match(ultimaEtapa, /Se você chegou por um anúncio, vai também o código do clique no anúncio\./);
  const rota = readFileSync('app/api/fechamentos/route.ts', 'utf8');
  assert.match(rota, /if \(consentimentoMeta !== undefined\) \{[\s\S]*?const hashesContato = hashesDoContato\([\s\S]*?after\(\(\) => registrarLeadPublico\(withTransaction, empresaId, fechamento\.id, consentimentoMeta, hashesContato, origem, fbc\)\)/);
  assert.doesNotMatch(rota, /headers\.get\("(cookie|referer|host|x-forwarded-host)"\)|metaEventId/);
});

test('páginas públicas não importam o pixel nem carregam o SDK ou seus eventos', () => {
  for (const pasta of ['app', 'components/fechamento', 'components/disponibilidade']) {
    for (const arquivo of readdirSync(pasta, { recursive: true, encoding: 'utf8' }).filter((nome) => /\.(tsx|ts)$/.test(nome) && !nome.endsWith('.test.ts'))) {
      const fonte = readFileSync(pasta + '/' + arquivo, 'utf8');
      assert.doesNotMatch(fonte, /connect\.facebook\.net|\bfbq\b|PixelMeta|pixel-publico|eventoMeta|InitiateCheckout|ViewContent/, arquivo);
    }
  }
  assert.equal(existsSync('components/marketing/meta/PixelMeta.tsx'), false);
  assert.equal(existsSync('components/marketing/meta/PixelMeta.module.css'), false);
});
