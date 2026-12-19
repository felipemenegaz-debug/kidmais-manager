import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { iniciarSondagemVisitas } from '../../components/admin/sondagem-visitas.ts';
import { carregarModulo } from '../acessos/teste-carregador.ts';
import { itensNavegacao, VISITAS_MARKETING } from '../admin/navegacao.ts';
import { COTA_EMPRESA, CORPO_MAX, JANELA_COTA_MS, TIMEOUT_MS, criarLeitorUmami } from './funil-publico-umami.ts';
import type { RespostaFunilPublico } from './funil-publico.ts';
import { configuracaoPainelVisitas, montarPainelVisitas, resolverPeriodoVisitas, type RespostaVisitas } from './visitas-publico.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const ENV = {
  UMAMI_API_URL: 'https://api.umami.is/v1',
  UMAMI_API_KEY: 'chave-sintetica',
  UMAMI_FUNIL_WEBSITE_ID: '11111111-2222-4333-8444-555555555555',
  UMAMI_PAINEL_MEDICAO_DESDE: '2026-12-04',
};
const CFG = configuracaoPainelVisitas(ENV)!;
const PERIODO = { de: '2026-12-04', ate: '2026-12-05' };
const QS = '?de=2026-12-04&ate=2026-12-05';
const TAGS = new Map([['buffet-a', 8], ['buffet-b', 41], ['_global', 5]]);

function respostaUmami(url: URL) {
  const n = TAGS.get(url.searchParams.get('tag') ?? '') ?? 0;
  if (url.pathname.endsWith('/event-data/values')) return Response.json([]);
  if (url.pathname.endsWith('/stats')) {
    return Response.json({ pageviews: n * 3, visitors: n, visits: n * 2, bounces: n, totaltime: n * 60 });
  }
  if (url.pathname.endsWith('/pageviews')) {
    const x = new Date(Number(url.searchParams.get('startAt'))).toISOString().slice(0, 10) + ' 00:00:00';
    return Response.json({ pageviews: [{ x, y: n * 3 }], sessions: [{ x, y: n * 2 }] });
  }
  switch (url.searchParams.get('type')) {
    case 'path': return Response.json([{ x: '/buffet', y: n }, { x: '/orcamento', y: 4 }, { x: '/outra', y: 2 }]);
    case 'referrer': return Response.json([{ x: '', y: 9 }, ...Array.from({ length: 7 }, (_, i) => ({ x: 'https://origem' + i + '.test/caminho', y: 7 - i }))]);
    case 'device': return Response.json([{ x: 'mobile', y: n }, { x: 'desktop', y: 4 }, { x: 'tablet', y: 2 }]);
    case 'city': return Response.json([{ x: 'Recife', y: n }, { x: 'Olinda', y: 4 }, { x: 'Paulista', y: 1 }]);
    default: throw new Error('Endpoint inesperado');
  }
}

function leitorFalso(responder: (url: URL, init?: RequestInit) => Response | Promise<Response> = respostaUmami) {
  const chamadas: { url: URL; init?: RequestInit }[] = [];
  const falhas: string[] = [];
  let agora = 0;
  const leitor = criarLeitorUmami({
    agora: () => agora, agoraMonotono: () => agora, registrar: (codigo) => falhas.push(codigo),
    fetch: async (entrada, init) => {
      const url = new URL(String(entrada));
      chamadas.push({ url, init });
      return responder(url, init);
    },
  });
  return { leitor, chamadas, falhas, avancar: (ms: number) => { agora += ms; } };
}

function carregarRota(leitor: ReturnType<typeof criarLeitorUmami>, empresa: string, papel = 'REPRESENTANTE_AUTORIZADO', log: string[] = [], rotaNome = 'visitas', erroConsulta?: Error) {
  const tx = { async query(sql: string, params: string[]) {
    log.push(sql);
    if (erroConsulta) throw erroConsulta;
    if (/FROM empresas WHERE id/.test(sql)) {
      assert.deepEqual(params, [empresa]);
      return { rows: [{ codigo: empresa === A ? 'buffet-a' : 'buffet-b', status: 'ATIVA' }] };
    }
    return { rows: [] };
  } };
  const naTransacao = async (work: (t: unknown, tenant: unknown) => unknown) => {
    log.push('BEGIN');
    try { return await work(tx, { empresaComprovada: empresa, membershipId: 'm', papelAtual: papel }); }
    finally { log.push('COMMIT'); }
  };
  const rota = carregarModulo(`app/api/admin/marketing/${rotaNome}/route.ts`, {
    'lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({ empresa_ativa_id: empresa }), tokenAdmin: () => 'token-sintetico' },
    'db/postgres': { db: () => tx },
    // "visitas" lê sem travas, com a sessão da guarda e o token da requisição; as demais seguem na transação travada.
    'saas/provar-tenant': { withTenantTransaction: async (_s: unknown, _e: unknown, work: (t: unknown, tenant: unknown) => unknown) => {
      assert.notEqual(rotaNome, 'visitas', 'visitas não trava a empresa');
      return naTransacao(work);
    } },
    'autenticacao/leitura-do-tenant': { withTenantLeitura: async (s: { empresa_ativa_id: string }, token: string, e: unknown, work: (t: unknown, tenant: unknown) => unknown) => {
      assert.deepEqual([rotaNome, s.empresa_ativa_id, token, e], ['visitas', empresa, 'token-sintetico', null]);
      return naTransacao(work);
    } },
    'assinatura/recursos-plano': { exigirRecursoPlano: async (_tx: unknown, id: string, recurso: string) => {
      assert.equal(id, empresa);
      assert.equal(recurso, 'MARKETING');
    } },
    'clientes/services': { isClienteServiceError: () => false },
    'lib/marketing/funil-publico-umami': { leitorUmamiDoProcesso: () => leitor },
  }) as Record<'GET' | 'HEAD', (request: unknown) => Promise<Response>>;
  return (method: 'GET' | 'HEAD', qs = QS, headers = new Headers()) =>
    rota[method]({ method, nextUrl: new URL(`http://painel.test/api/admin/marketing/${rotaNome}` + qs), headers });
}

async function comEnv(alteracoes: Record<string, string | undefined>, work: () => Promise<void>) {
  const chaves = [...Object.keys(ENV), 'UMAMI_FUNIL_MEDICAO_DESDE', 'RENDER', 'RENDER_SERVICE_ID', 'KIDMAIS_DEPLOY_ENV',
    'AGENDA_PUBLICA_EMPRESA_ID', 'AGENDA_PUBLICA_EMPRESA_CODIGO'];
  const antes = chaves.map((chave) => [chave, process.env[chave]] as const);
  const valores: Record<string, string | undefined> = { ...ENV, ...alteracoes };
  try {
    for (const chave of chaves) {
      const valor = valores[chave];
      if (valor === undefined) delete process.env[chave];
      else process.env[chave] = valor;
    }
    await work();
  } finally {
    for (const [chave, valor] of antes) {
      if (valor === undefined) delete process.env[chave];
      else process.env[chave] = valor;
    }
  }
}

function ligado(dados: RespostaVisitas) {
  assert.ok(dados.ligado);
  return dados;
}

test('rota só lê a tag da sessão, mesmo com empresa, tag e cabeçalhos forjados', async () => {
  const log: string[] = [];
  const { leitor, chamadas } = leitorFalso((url) => {
    assert.equal(log.at(-1), 'COMMIT');
    return respostaUmami(url);
  });
  await comEnv({}, async () => {
    const consulta = QS + '&empresa=' + B + '&tag=buffet-b';
    const headers = new Headers({ 'x-empresa': B, 'x-empresa-id': B, 'x-umami-tag': 'buffet-b', tag: 'buffet-b' });
    const rotaA = carregarRota(leitor, A, undefined, log);
    assert.equal((await rotaA('HEAD')).status, 204);
    assert.equal(chamadas.length, 0);
    const respA = await rotaA('GET', consulta, headers);
    assert.equal(respA.status, 200);
    const a = ligado((await respA.json()).data);
    assert.equal(a.blocos.resumo.dados?.atual.visitantes, 8);
    assert.equal(a.blocos.porDia.dados?.[0].visitas, 16);
    assert.equal(a.blocos.paginas.dados?.[0].total, 8);
    assert.equal(chamadas.length, 6);
    assert.ok(chamadas.every(({ url }) => url.searchParams.get('tag') === 'buffet-a'));
    const serie = chamadas.find(({ url }) => url.pathname.endsWith('/pageviews'));
    assert.equal(serie?.url.searchParams.get('unit'), 'day');
    assert.equal(serie?.url.searchParams.get('timezone'), 'America/Sao_Paulo');
    assert.equal(new Headers(serie?.init?.headers).get('x-umami-api-key'), ENV.UMAMI_API_KEY);

    const respB = await carregarRota(leitor, B, undefined, log)('GET', QS + '&tag=buffet-a');
    const b = ligado((await respB.json()).data);
    assert.equal(b.blocos.resumo.dados?.atual.visitantes, 41);
    assert.ok(chamadas.slice(6).every(({ url }) => url.searchParams.get('tag') === 'buffet-b'));
    for (const proibido of [...Object.values(ENV).slice(0, 3), 'buffet-a', 'buffet-b', '_global']) {
      assert.ok(!JSON.stringify([a, b]).includes(proibido));
    }
    const negado = carregarRota(leitor, B, 'ADMINISTRATIVO');
    assert.equal((await negado('GET')).status, 403);
    assert.equal((await negado('HEAD')).status, 403);
    assert.equal(chamadas.length, 12);
  });
});

test('empresa legada soma as duas tags e completa os blocos após renovar a cota', async () => {
  const { leitor, chamadas, avancar } = leitorFalso();
  await comEnv({ AGENDA_PUBLICA_EMPRESA_ID: A, AGENDA_PUBLICA_EMPRESA_CODIGO: 'buffet-a' }, async () => {
    const rota = carregarRota(leitor, A);
    const parcial = ligado((await (await rota('GET')).json()).data);
    assert.deepEqual(parcial.blocos.resumo.dados?.atual, { visitantes: 13, visitas: 26, rejeicao: 0.5, tempoMedio: 30 });
    assert.deepEqual(parcial.blocos.porDia.dados, [{ data: '2026-12-04', visitas: 26 }, { data: '2026-12-05', visitas: 0 }]);
    assert.deepEqual(parcial.blocos.cidades.dados, [
      { rotulo: 'Recife', total: 13 }, { rotulo: 'Olinda', total: 8 }, { rotulo: 'Outras', total: 2 },
    ]);
    assert.equal(parcial.blocos.aparelhos.dados, null);
    assert.equal(parcial.aguardaCota, true);
    assert.equal(chamadas.length, COTA_EMPRESA);
    assert.deepEqual(chamadas.filter(({ url }) => url.pathname.endsWith('/stats')).map(({ url }) => url.searchParams.get('tag')), ['buffet-a', '_global']);
    avancar(JANELA_COTA_MS);
    const completo = ligado((await (await rota('GET')).json()).data);
    assert.deepEqual(completo.blocos.aparelhos.dados, [
      { rotulo: 'Celular', total: 13 }, { rotulo: 'Computador', total: 8 }, { rotulo: 'Tablet', total: 4 },
    ]);
    assert.equal(chamadas.length, 12);
    assert.equal(completo.aguardaCota, undefined);
  });
});

for (const legada of [false, true]) {
  test(`primeira abertura completa painel e funil sem clique (empresa ${legada ? 'legada' : 'comum'})`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { leitor, chamadas, avancar } = leitorFalso((url) => url.pathname.endsWith('/event-data/values')
      ? Response.json([{ value: 'buffet-a', total: 8 }, { value: '_global', total: 5 }])
      : respostaUmami(url));
    const envLegada = legada ? { AGENDA_PUBLICA_EMPRESA_ID: A, AGENDA_PUBLICA_EMPRESA_CODIGO: 'buffet-a' } : {};
    await comEnv({ ...envLegada, UMAMI_FUNIL_MEDICAO_DESDE: '2026-12-01' }, async () => {
      const rotaPainel = carregarRota(leitor, A);
      const rotaFunil = carregarRota(leitor, A, undefined, [], 'funil-publico');
      const semCobertura = await (await rotaPainel('GET', '?de=2026-12-01&ate=2026-12-03')).json();
      assert.equal(chamadas.length, 0);
      const consulta = '?de=2026-12-01&ate=2026-12-05';
      let painel = ligado((await (await rotaPainel('GET', consulta)).json()).data);
      let funil: Extract<RespostaFunilPublico, { ligado: true }> | null = null;
      let consultaFunil: string | undefined;
      const efeitos: React.EffectCallback[] = [];
      const pendentes: Promise<void>[] = [];
      const { default: MarketingVisitas } = carregarModulo('components/admin/marketing/MarketingVisitas.tsx', {
        react: { ...React, useEffect: (efeito: React.EffectCallback) => efeitos.push(efeito) },
        'marketing.module.css': {},
        'visitas.module.css': {},
        comum: {
          CabecalhoMarketing: () => null,
          EstadoCarga: () => null,
          useMarketing(url: string) {
            if (url.includes('/funil-publico')) {
              consultaFunil = new URL(url, 'http://painel.test').search;
              const qs = consultaFunil;
              return { dados: funil, recarregar: () => {
                pendentes.push(rotaFunil('GET', qs).then(async (resp) => { funil = (await resp.json()).data; }));
              } };
            }
            return { dados: painel, dadosDe: url, recarregar: () => {
              pendentes.push(rotaPainel('GET', consulta).then(async (resp) => { painel = ligado((await resp.json()).data); }));
            } };
          },
        },
      }) as { default: React.ComponentType<{ avisoDesligado: string }> };
      const renderizar = () => renderToStaticMarkup(React.createElement(MarketingVisitas, { avisoDesligado: 'Desligado' }));
      const parcial = painel;
      painel = semCobertura.data;
      renderizar();
      assert.equal(consultaFunil, undefined, 'sem cobertura, a tela não monta o funil');
      painel = parcial;
      renderizar();
      assert.equal(consultaFunil, QS, 'o funil usa o início efetivamente medido pelo painel');
      const primeiraResposta = (await (await rotaFunil('GET', consultaFunil)).json()).data as Extract<RespostaFunilPublico, { ligado: true }>;
      funil = primeiraResposta;
      assert.equal(primeiraResposta.etapas.filter(({ site }) => site === null).length, legada ? 5 : 1);
      assert.equal(chamadas.length, COTA_EMPRESA);
      assert.equal(painel.aguardaCota, legada ? true : undefined);

      efeitos.length = 0;
      renderizar();
      const limpezas = efeitos.map((efeito) => efeito());
      t.mock.timers.tick(JANELA_COTA_MS - 1);
      assert.equal(pendentes.length, 0);
      avancar(JANELA_COTA_MS);
      t.mock.timers.tick(1);
      assert.equal(pendentes.length, legada ? 2 : 1);
      await Promise.all(pendentes);
      limpezas.forEach((limpar) => limpar?.());
      assert.ok(Object.values(painel.blocos).every(({ dados, aviso }) => dados !== null && aviso === null));
      assert.equal(painel.aguardaCota, undefined);
      assert.deepEqual(funil.etapas.map(({ site }) => site), Array(5).fill(legada ? 13 : 8));
      assert.equal(chamadas.length, legada ? 17 : 11, 'só as leituras que faltavam gastaram cota');
      assert.match(renderizar(), /Funil das páginas públicas/);
    });
  });
}

test('falha HTTP da rota do funil mostra aviso e travessão em Visitas e mantém Resultados como antes', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { leitor, chamadas } = leitorFalso();
  await comEnv({ UMAMI_FUNIL_MEDICAO_DESDE: '2026-12-01' }, async () => {
    const resposta = await carregarRota(leitor, A, undefined, [], 'funil-publico', new Error('Falha simulada no banco'))('GET');
    const corpo = await resposta.json();
    assert.equal(resposta.status, 500);
    assert.equal(corpo.ok, false);
    assert.equal(chamadas.length, 0);
    const { default: Funil } = carregarModulo('components/admin/marketing/FunilPaginasPublicas.tsx', {
      'marketing.module.css': { cartao: 'cartao', aviso: 'aviso' },
      comum: { useMarketing(url: string) {
        assert.equal(url, '/api/admin/marketing/funil-publico' + QS);
        return {
          dados: null, carregando: false, recarregar: () => {},
          falha: { mensagem: corpo.erro, codigo: corpo.codigo, status: resposta.status },
        };
      } },
    }) as { default: React.ComponentType<{ de: string; ate: string; comUnidade: boolean; noPainelVisitas?: boolean }> };
    const props = { ...PERIODO, comUnidade: false };
    const visitas = renderToStaticMarkup(React.createElement(Funil, { ...props, noPainelVisitas: true }));
    assert.match(visitas, /data-testid="funil-paginas-publicas"/);
    assert.match(visitas, /<p>—<\/p>/);
    assert.match(visitas, /class="aviso">O funil das páginas públicas está indisponível no momento\./);
    assert.equal(renderToStaticMarkup(React.createElement(Funil, props)), '');
  });
});

test('painel ligado com medição do funil desligada preserva o cartão em Visitas', async () => {
  const { leitor, chamadas } = leitorFalso();
  await comEnv({ UMAMI_FUNIL_MEDICAO_DESDE: undefined }, async () => {
    const painel = ligado((await (await carregarRota(leitor, A)('GET')).json()).data);
    assert.ok(painel.blocos.porDia.dados);
    const totalChamadas = chamadas.length;
    const resposta = await carregarRota(leitor, A, undefined, [], 'funil-publico')('GET');
    const corpo = await resposta.json();
    assert.equal(resposta.status, 200);
    assert.deepEqual(corpo.data, { ligado: false });
    assert.equal(chamadas.length, totalChamadas);

    const { default: Funil } = carregarModulo('components/admin/marketing/FunilPaginasPublicas.tsx', {
      'marketing.module.css': { cartao: 'cartao', aviso: 'aviso' },
      comum: { useMarketing: () => ({ dados: corpo.data, carregando: false, falha: null, recarregar: () => {} }) },
    }) as { default: React.ComponentType<{ de: string; ate: string; comUnidade: boolean; noPainelVisitas?: boolean }> };
    const props = { ...PERIODO, comUnidade: false };
    const visitas = renderToStaticMarkup(React.createElement(Funil, { ...props, noPainelVisitas: true }));
    assert.match(visitas, /data-testid="funil-paginas-publicas"/);
    assert.match(visitas, /<p>—<\/p>/);
    assert.match(visitas, /class="aviso">A medição do funil das páginas públicas está desligada\./);
    assert.equal(renderToStaticMarkup(React.createElement(Funil, props)), '');
  });
});

test('mescla todas as páginas das duas tags antes de decidir quais cidades entram em Outras', async () => {
  const { leitor, chamadas, avancar } = leitorFalso((url) => {
    if (url.searchParams.get('type') !== 'city') return respostaUmami(url);
    if (url.searchParams.get('tag') === 'buffet-a') return Response.json([{ x: 'Recife', y: 2 }]);
    assert.equal(url.searchParams.get('limit'), '100');
    return url.searchParams.get('offset') === '0'
      ? Response.json(Array.from({ length: 100 }, (_, i) => ({ x: 'Cidade ' + i, y: 3 })))
      : Response.json([{ x: 'Recife', y: 3 }, { x: 'Olinda', y: 1 }]);
  });
  const consultar = async () => ligado(await montarPainelVisitas(CFG, A, ['buffet-a', '_global'], PERIODO, leitor));
  const parcial = await consultar();
  assert.equal(parcial.blocos.cidades.dados, null);
  assert.equal(parcial.aguardaCota, true);
  assert.equal(chamadas.length, COTA_EMPRESA);
  avancar(JANELA_COTA_MS);
  const completo = await consultar();
  assert.deepEqual(completo.blocos.cidades.dados, [{ rotulo: 'Recife', total: 5 }, { rotulo: 'Outras', total: 301 }]);
  assert.equal(completo.aguardaCota, undefined);
  assert.deepEqual(chamadas.filter(({ url }) => url.searchParams.get('type') === 'city')
    .map(({ url }) => [url.searchParams.get('tag'), url.searchParams.get('offset')]), [
    ['buffet-a', '0'], ['_global', '0'], ['_global', '100'],
  ]);
});

test('origens ficam indisponíveis se o offset for ignorado ou o total de bytes exceder o teto', async () => {
  for (const bytes of [false, true]) {
    const { leitor, chamadas, falhas } = leitorFalso((url) => {
      if (url.searchParams.get('type') !== 'referrer') return respostaUmami(url);
      const prefixo = bytes ? 'a'.repeat(5_100) + url.searchParams.get('offset') : '';
      return Response.json(Array.from({ length: 100 }, (_, i) => ({ x: prefixo + 'origem' + i, y: 1 })));
    });
    const dados = ligado(await montarPainelVisitas(CFG, A, ['buffet-a'], PERIODO, leitor));
    assert.equal(dados.blocos.origens.dados, null);
    assert.ok(dados.blocos.origens.aviso);
    assert.equal(dados.aguardaCota, undefined);
    assert.ok(dados.blocos.cidades.dados);
    assert.equal(chamadas.length, 7);
    assert.deepEqual(falhas, [bytes ? 'UMAMI_CORPO_GRANDE' : 'UMAMI_FORMATO']);
  }
});

test('paginação de cidades respeita 5 s no total e preserva os outros blocos', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const demoraPagina = 1_850;
  const { leitor, chamadas, falhas, avancar } = leitorFalso((url, init) => {
    if (url.searchParams.get('type') !== 'city') return respostaUmami(url);
    const offset = Number(url.searchParams.get('offset'));
    const linhas = Array.from({ length: offset < 200 ? 100 : 1 }, (_, i) => ({ x: 'Cidade ' + (offset + i), y: 5 }));
    return new Promise((resolver, rejeitar) => {
      const timer = setTimeout(() => resolver(Response.json(linhas)), demoraPagina);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        rejeitar(new Error('abortado'));
      }, { once: true });
    });
  });

  let concluiu = false;
  const consulta = montarPainelVisitas(CFG, A, ['buffet-a'], PERIODO, leitor)
    .then((dados) => { concluiu = true; return ligado(dados); });
  async function passarTempo(ms: number) {
    avancar(ms);
    t.mock.timers.tick(ms);
    await new Promise<void>((resolver) => setImmediate(resolver));
  }
  await passarTempo(demoraPagina);
  await passarTempo(demoraPagina);
  const cidades = chamadas.filter(({ url }) => url.searchParams.get('type') === 'city');
  assert.deepEqual(cidades.map(({ url }) => url.searchParams.get('offset')), ['0', '100', '200']);
  await passarTempo(TIMEOUT_MS - 2 * demoraPagina - 1);
  assert.equal(concluiu, false);
  await passarTempo(1);
  assert.equal(cidades.at(-1)?.init?.signal?.aborted, true);
  assert.equal(concluiu, true);
  const painel = await consulta;
  const { cidades: blocoCidades, ...outros } = painel.blocos;
  assert.equal(blocoCidades.dados, null);
  assert.ok(blocoCidades.aviso);
  assert.ok(Object.values(outros).every(({ dados, aviso }) => dados !== null && aviso === null));
  assert.deepEqual(falhas, ['UMAMI_TIMEOUT']);
});

test('2.000 cidades completam a leitura após a página vazia e a renovação da cota', async () => {
  const { leitor, chamadas, avancar } = leitorFalso((url) => {
    const offset = Number(url.searchParams.get('offset'));
    const quantidade = Math.min(100, 2_000 - offset);
    return Response.json(Array.from({ length: quantidade }, (_, i) => ({ x: 'Cidade ' + (offset + i), y: 5 })));
  });
  const consultar = () => leitor.lerMetrica(CFG, A, 'buffet-a', 1, 2, 'city');
  for (const janela of [1, 2]) {
    assert.deepEqual(await consultar(), { ok: false, codigo: 'UMAMI_COTA' });
    assert.equal(chamadas.length, janela * COTA_EMPRESA);
    avancar(JANELA_COTA_MS);
  }
  const leitura = await consultar();
  assert.ok(leitura.ok);
  assert.deepEqual(leitura.dados, Array.from({ length: 2_000 }, (_, i) => ({ value: 'Cidade ' + i, total: 5 })));
  assert.deepEqual(chamadas.map(({ url }) => Number(url.searchParams.get('offset'))),
    Array.from({ length: 21 }, (_, i) => i * 100));
});

test('sobreposição invalida as páginas e a consulta se recupera após expirar a falha', async () => {
  let ordenacaoEstavel = false;
  const { leitor, chamadas, avancar } = leitorFalso((url) => {
    const offset = url.searchParams.get('offset');
    if (offset === '0') {
      const inicio = ordenacaoEstavel ? 100 : 0;
      return Response.json(Array.from({ length: 100 }, (_, i) => ({ x: 'Cidade ' + (inicio + i), y: 5 })));
    }
    assert.equal(offset, '100');
    return Response.json([ordenacaoEstavel ? { x: 'Cidade 0', y: 6 } : { x: 'Cidade 99', y: 5 }]);
  });
  const consultar = () => leitor.lerMetrica(CFG, A, 'buffet-a', 1, 2, 'city');
  assert.deepEqual(await consultar(), { ok: false, codigo: 'UMAMI_FORMATO' });
  ordenacaoEstavel = true;
  avancar(59_999);
  assert.deepEqual(await consultar(), { ok: false, codigo: 'UMAMI_FORMATO' });
  assert.equal(chamadas.length, 2);
  avancar(1);
  const leitura = await consultar();
  assert.ok(leitura.ok);
  assert.equal(leitura.dados.length, 101);
  assert.deepEqual(leitura.dados[0], { value: 'Cidade 100', total: 5 });
  assert.deepEqual(leitura.dados.at(-1), { value: 'Cidade 0', total: 6 });
  assert.deepEqual(chamadas.map(({ url }) => url.searchParams.get('offset')), ['0', '100', '0', '100']);
});

test('desligado com configuração incompleta ou inválida, sem consulta de empresa nem Umami', async () => {
  for (const alteracoes of [
    { UMAMI_API_KEY: undefined }, { UMAMI_FUNIL_WEBSITE_ID: undefined }, { UMAMI_PAINEL_MEDICAO_DESDE: undefined },
    { UMAMI_PAINEL_MEDICAO_DESDE: '2026-02-30' }, { UMAMI_API_URL: 'http://localhost:3300/api', RENDER: 'true' },
  ]) {
    await comEnv(alteracoes, async () => {
      const { leitor, chamadas } = leitorFalso();
      const log: string[] = [];
      const rota = carregarRota(leitor, A, undefined, log);
      const resp = await rota('GET', '?de=invalida');
      assert.equal(resp.status, 200);
      assert.deepEqual((await resp.json()).data, { ligado: false });
      assert.equal((await rota('HEAD')).status, 404);
      assert.ok(!log.some((linha) => linha.includes('FROM empresas')));
      assert.equal(chamadas.length, 0);
    });
  }
  const permissoes = { gestaoEmpresa: true, plataforma: false, marketing: true };
  assert.ok(!itensNavegacao(permissoes).includes(VISITAS_MARKETING));
  assert.ok(itensNavegacao({ ...permissoes, marketingVisitas: true }).includes(VISITAS_MARKETING));
  assert.ok(!itensNavegacao({ ...permissoes, marketing: false, marketingVisitas: true }).includes(VISITAS_MARKETING));
});

test('períodos, corte, nomes públicos, origens limitadas e cidades com pelo menos cinco', async () => {
  for (const [dias, de] of [[7, '2026-12-25'], [30, '2026-12-02'], [90, '2026-10-03']]) {
    assert.deepEqual(resolverPeriodoVisitas(new URLSearchParams('dias=' + dias), '2026-12-31'), { de, ate: '2026-12-31' });
  }
  for (const params of ['dias=8', 'de=2026-02-30', 'de=2026-12-31&ate=2026-12-30']) {
    assert.throws(() => resolverPeriodoVisitas(new URLSearchParams(params), '2026-12-31'), { code: 'PERIODO_INVALIDO' });
  }
  const { leitor, chamadas } = leitorFalso();
  const semCobertura = ligado(await montarPainelVisitas(CFG, A, ['buffet-a'], { de: '2026-12-01', ate: '2026-12-03' }, leitor));
  assert.equal(semCobertura.desde, null);
  assert.equal(chamadas.length, 0);

  const dados = ligado(await montarPainelVisitas(CFG, A, ['buffet-a'], { ...PERIODO, de: '2026-12-01' }, leitor));
  assert.equal(dados.desde, '2026-12-04');
  assert.ok(chamadas.every(({ url }) => Number(url.searchParams.get('startAt')) === Date.parse('2026-12-04T03:00:00Z')));
  assert.equal(dados.blocos.resumo.dados?.variacao, null);
  assert.equal(dados.blocos.resumo.aviso, null);
  assert.deepEqual(dados.blocos.paginas.dados?.map(({ rotulo }) => rotulo), ['Perfil do buffet', 'Orçamento', 'Outras']);
  assert.equal(dados.blocos.origens.dados?.length, 7);
  assert.equal(dados.blocos.origens.dados?.[0].rotulo, 'Direto ou WhatsApp');
  assert.deepEqual(dados.blocos.origens.dados?.at(-1), { rotulo: 'Outras', total: 3 });
  assert.deepEqual(dados.blocos.cidades.dados, [{ rotulo: 'Recife', total: 8 }, { rotulo: 'Outras', total: 5 }]);
});

test('comparação de mesma duração, contada a partir do primeiro dia medido', async () => {
  const { leitor, chamadas } = leitorFalso((url) => {
    if (url.pathname.endsWith('/stats') && Number(url.searchParams.get('startAt')) === Date.parse('2026-12-04T03:00:00Z')) {
      return Response.json({ pageviews: 16, visitors: 5, visits: 8, bounces: 2, totaltime: 160 });
    }
    return respostaUmami(url);
  });
  const dados = ligado(await montarPainelVisitas(CFG, A, ['buffet-a'], { de: '2026-12-06', ate: '2026-12-07' }, leitor));
  assert.deepEqual(dados.blocos.resumo.dados?.variacao, { visitantes: 3, visitas: 8, rejeicao: 0.25, tempoMedio: 10 });
  const stats = chamadas.filter(({ url }) => url.pathname.endsWith('/stats'));
  assert.equal(stats.length, 2);
  const janelas = stats.map(({ url }) => Number(url.searchParams.get('endAt')) - Number(url.searchParams.get('startAt')));
  assert.deepEqual(janelas, [172_799_999, 172_799_999]);
});

test('401, 500, timeout, corpo grande e formato errado afetam apenas o bloco da chamada', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const cancelados: string[] = [];
  function erro(codigo: number) {
    const corpo = new ReadableStream({ cancel() { cancelados.push(String(codigo)); } });
    return new Response(corpo, { status: codigo });
  }
  const { leitor, falhas } = leitorFalso((url, init) => {
    if (url.pathname.endsWith('/pageviews')) return new Promise((_resolver, rejeitar) => {
      init?.signal?.addEventListener('abort', () => rejeitar(new Error('abortado')), { once: true });
    });
    switch (url.searchParams.get('type')) {
      case 'path': return erro(401);
      case 'referrer': return erro(500);
      case 'device': return new Response('á'.repeat(CORPO_MAX / 2 + 1));
      case 'city': return Response.json([{ x: 'Cidade', y: '5' }]);
      default: return respostaUmami(url);
    }
  });
  const consulta = montarPainelVisitas(CFG, A, ['buffet-a'], PERIODO, leitor);
  t.mock.timers.tick(TIMEOUT_MS);
  const dados = ligado(await consulta);
  assert.equal(dados.blocos.resumo.dados?.atual.visitantes, 8);
  for (const id of ['porDia', 'paginas', 'origens', 'aparelhos', 'cidades'] as const) {
    assert.equal(dados.blocos[id].dados, null);
    assert.ok(dados.blocos[id].aviso);
  }
  assert.deepEqual(cancelados.sort(), ['401', '500']);
  assert.deepEqual(falhas.sort(), ['UMAMI_CORPO_GRANDE', 'UMAMI_FORMATO', 'UMAMI_HTTP_401', 'UMAMI_HTTP_500', 'UMAMI_TIMEOUT']);
});

test('a mesma sondagem reexibe a aba após 204 e respeita o prazo das falhas transitórias', async (t) => {
  const agora = Date.UTC(2026, 11, 4);
  const casos = [
    { status: 429, retryAfter: '0', espera: 5_000 },
    { status: 429, retryAfter: '3', espera: 5_000 },
    { status: 429, retryAfter: new Date(agora - 1000).toUTCString(), espera: 15_000 },
    { status: 429, retryAfter: new Date(agora + 2000).toUTCString(), espera: 15_000 },
    { status: 429, retryAfter: '10', espera: 10_000 },
    { status: 408, retryAfter: new Date(agora + 7000).toUTCString(), espera: 15_000 },
    { status: 429, retryAfter: 'Friday, 04-Dec-26 00:00:07 GMT', espera: 15_000 },
    { status: 429, retryAfter: 'Fri Dec  4 00:00:07 2026', espera: 15_000 },
    { status: 429, retryAfter: '60', espera: 60_000 },
    { status: 429, retryAfter: '3600', espera: null },
    { status: 429, retryAfter: new Date(agora + 7_200_000).toUTCString(), espera: 15_000 },
    { status: 429, retryAfter: 'inválido', espera: 15_000 },
    { status: 429, retryAfter: 'Fri, 2099', espera: 15_000 },
    { status: 429, retryAfter: 'Fri, 31 Feb 2028 00:00:00 GMT', espera: 15_000 },
    { status: 429, retryAfter: 'Tuesday, 01-Jan-75 00:00:00 GMT', espera: 15_000 },
    { status: 429, retryAfter: '-3', espera: 15_000 },
    { status: 429, retryAfter: '', espera: 15_000 },
    { status: 503, retryAfter: null, espera: 15_000 },
    { status: null, retryAfter: null, espera: 15_000 },
  ];
  for (const { status, retryAfter, espera } of casos) {
    await t.test(`${status ?? 'rede'} / Retry-After ${retryAfter}`, async (t) => {
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: agora });
      let chamadas = 0;
      let marketingVisitas: boolean | undefined;
      const abaVisivel = () => itensNavegacao({ gestaoEmpresa: false, plataforma: false, marketing: true, marketingVisitas }).includes(VISITAS_MARKETING);
      const parar = iniciarSondagemVisitas(async () => {
        if (++chamadas === 2) return new Response(null, { status: 204 });
        if (status === null) throw new Error('queda de rede');
        return new Response(null, { status, headers: retryAfter === null ? {} : { 'Retry-After': retryAfter } });
      }, (disponivel) => { marketingVisitas = disponivel; });
      t.after(parar);

      await Promise.resolve();
      assert.equal(marketingVisitas, false);
      assert.equal(abaVisivel(), false);
      if (espera === null) {
        t.mock.timers.tick(7_200_001);
        await Promise.resolve();
        assert.equal(chamadas, 1);
        assert.equal(abaVisivel(), false);
        return;
      }
      t.mock.timers.tick(espera - 1);
      assert.equal(chamadas, 1);
      t.mock.timers.tick(1);
      await Promise.resolve();
      assert.equal(chamadas, 2);
      assert.equal(abaVisivel(), true);
      t.mock.timers.tick(60_000);
      assert.equal(chamadas, 2);
    });
  }
});

test('429 persistente com Retry-After zero faz três sondagens em 12 segundos', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sondar = t.mock.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '0' } }));
  const atualizar = t.mock.fn<(disponivel: boolean) => void>();
  t.after(iniciarSondagemVisitas(sondar, atualizar));

  await Promise.resolve();
  for (let segundos = 0; segundos < 12; segundos++) {
    t.mock.timers.tick(1000);
    await Promise.resolve();
  }
  assert.equal(sondar.mock.callCount(), 3);
  assert.deepEqual(atualizar.mock.calls.map(({ arguments: args }) => args), [[false], [false], [false]]);
});

test('401, 403 e 404 ocultam a aba e encerram a sondagem mesmo com Retry-After', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const status of [401, 403, 404]) {
    const sondar = t.mock.fn(async () => new Response(null, { status, headers: { 'Retry-After': '1' } }));
    const atualizar = t.mock.fn<(disponivel: boolean) => void>();
    t.after(iniciarSondagemVisitas(sondar, atualizar));
    await Promise.resolve();
    assert.deepEqual(atualizar.mock.calls.map(({ arguments: args }) => args), [[false]]);
    t.mock.timers.tick(60_000);
    assert.equal(sondar.mock.callCount(), 1);
  }
});

test('dias repetidos, fora da janela ou com fuso inválido em qualquer série invalidam apenas o bloco diário', async () => {
  const datasInvalidas = [
    '2026-12-04T00:00:00-03:00', '2026-12-03', '2026-12-07',
    '2026-12-05T00:00:00+99:99', '2026-12-05T00:00:00+03:75', '2026-12-05T00:00:00+24:00',
  ];
  for (const serie of ['pageviews', 'sessions'] as const) {
    for (const x of datasInvalidas) {
      const { leitor, falhas, avancar } = leitorFalso((url) => {
        if (!url.pathname.endsWith('/pageviews') || url.searchParams.get('tag') !== 'buffet-a') {
          return respostaUmami(url);
        }
        const diaMedido = { x: '2026-12-04 00:00:00', y: 8 };
        const corpo = { pageviews: [diaMedido], sessions: [diaMedido] };
        corpo[serie].push({ x, y: 8 });
        return Response.json(corpo);
      });
      const consultar = async () => ligado(await montarPainelVisitas(CFG, A, ['buffet-a', '_global'], PERIODO, leitor));
      await consultar();
      avancar(JANELA_COTA_MS);
      const { porDia, ...outros } = (await consultar()).blocos;
      assert.equal(porDia.dados, null, `${serie}: ${x}`);
      assert.ok(porDia.aviso);
      assert.deepEqual(falhas, ['UMAMI_FORMATO']);
      assert.ok(Object.values(outros).every(({ dados, aviso }) => dados !== null && aviso === null));
    }
  }
});

test('painel e funil compartilham a cota; cache do painel vale 15 minutos e não empresta métricas a outra empresa', async () => {
  const { leitor, chamadas, avancar } = leitorFalso();
  await leitor.lerFunil(CFG, A, ['buffet-a'], 1, 2);
  await leitor.lerFunil(CFG, A, ['buffet-a'], 3, 4);
  const semCota = ligado(await montarPainelVisitas(CFG, A, ['buffet-a'], PERIODO, leitor));
  assert.ok(Object.values(semCota.blocos).every(({ dados, aviso }) => dados === null && aviso));
  assert.equal(chamadas.length, COTA_EMPRESA);

  avancar(JANELA_COTA_MS);
  await Promise.all([
    montarPainelVisitas(CFG, A, ['buffet-a'], PERIODO, leitor),
    montarPainelVisitas(CFG, A, ['buffet-a'], PERIODO, leitor),
  ]);
  assert.equal(chamadas.length, COTA_EMPRESA + 6);
  avancar(15 * 60_000 - 1);
  await montarPainelVisitas(CFG, A, ['buffet-a'], PERIODO, leitor);
  assert.equal(chamadas.length, COTA_EMPRESA + 6);
  await leitor.lerEstatisticas(CFG, B, 'buffet-a', Date.parse('2026-12-04T03:00:00Z'), Date.parse('2026-12-06T02:59:59.999Z'));
  assert.equal(chamadas.length, COTA_EMPRESA + 7);
  avancar(1);
  await montarPainelVisitas(CFG, A, ['buffet-a'], PERIODO, leitor);
  assert.equal(chamadas.length, COTA_EMPRESA + 13);
});
