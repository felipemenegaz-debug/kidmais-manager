import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import * as contagem from '../../lib/enderecos/contagem.ts';
import * as roteamento from '../../lib/enderecos/roteamento.ts';
import * as hosts from '../../lib/marketing/dominios/hosts.ts';
import * as contratoUrl from './contrato-url.ts';
import { pareceListaDeContratos } from './contrato-url.ts';
import * as moldura from '../../lib/pagina-embutida/moldura.ts';
import * as origens from '../../lib/pagina-embutida/origens.ts';
import * as caminhoEquipe from '../../lib/equipe/caminho-desligado.ts';

/**
 * Sonda do proxy real com o `NextRequest` do Next: o link antigo da lista de contratos nunca leva o termo a outro host,
 * em nenhum salto, nem pelo caminho codificado ou com barras a mais. Cada salto é seguido como o navegador faria.
 */
const exigir = createRequire(import.meta.url);
const servidor = exigir('next/server');
const { NextRequest } = servidor;

/** Banco falso da página embutida: o que a consulta das origens devolve (ou lança) em cada teste. */
const bancoFalso: { existe: boolean; origens: Record<string, string[]>; falha: boolean; consultas: number } = { existe: true, origens: {}, falha: false, consultas: 0 };
const dbFalso = {
  conexaoDescartavelDoPoolDasOrigens: async () => {
    if (bancoFalso.falha) throw new Error('banco fora');
    return {
      liberar: () => undefined,
      descartar: () => undefined,
      query: async (sql: string, valores?: unknown[]) => {
        if (!/^SELECT/.test(sql.trim())) return { rows: [], rowCount: 0 };
        bancoFalso.consultas++;
        if (sql.includes('to_regclass')) return { rows: [{ existe: bancoFalso.existe }], rowCount: 1 };
        const lista = bancoFalso.origens[String(valores?.[0])] ?? [];
        return { rows: lista.map((origem) => ({ origem })), rowCount: lista.length };
      },
    };
  },
};

function carregarProxy(): (pedido: unknown) => Promise<Response> {
  const fonte = ts.transpileModule(readFileSync('proxy.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const deps: Record<string, unknown> = {
    'next/server': servidor,
    './lib/enderecos/contagem': contagem,
    './lib/enderecos/roteamento': roteamento,
    './lib/marketing/dominios/hosts': hosts,
    './components/admin/contrato-url': contratoUrl,
    './lib/pagina-embutida/moldura': moldura,
    './lib/pagina-embutida/origens': origens,
    './lib/db/postgres': dbFalso,
    './lib/equipe/caminho-desligado': caminhoEquipe,
  };
  const modulo = { exports: {} as Record<string, unknown> };
  new Function('require', 'module', 'exports', fonte)((nome: string) => {
    if (!(nome in deps)) throw new Error(`dependência inesperada do proxy: ${nome}`);
    return deps[nome];
  }, modulo, modulo.exports);
  return modulo.exports.proxy as (pedido: unknown) => Promise<Response>;
}
const proxy = carregarProxy();

const A = 'https://manager.kidmaisfestas.com';
const N = 'https://iafest.demerzellabs.com.br';
const base = { ENDERECOS_ORIGEM_ANTIGA: A, ENDERECOS_ORIGEM_NOVA: N };
const MODOS: Array<[string, Record<string, string>, string]> = [
  ['ATIVA', { ...base, ENDERECOS_MODO: 'ATIVA', ADMIN_AUTH_ORIGIN: N }, A],
  ['PREPARACAO', { ...base, ENDERECOS_MODO: 'PREPARACAO', ADMIN_AUTH_ORIGIN: A }, N],
  ['REVERSAO', { ...base, ENDERECOS_MODO: 'REVERSAO', ADMIN_AUTH_ORIGIN: A }, N],
  ['sem modo', { ADMIN_AUTH_ORIGIN: A }, A],
];
const CHAVES = ['ENDERECOS_MODO', 'ENDERECOS_ORIGEM_ANTIGA', 'ENDERECOS_ORIGEM_NOVA', 'ADMIN_AUTH_ORIGIN', 'MARKETING_DOMINIOS_PERSONALIZADOS', 'KIDMAIS_DEPLOY_ENV', 'EQUIPE_ENABLED'];

async function comAmbiente<T>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const antes = Object.fromEntries(CHAVES.map((k) => [k, process.env[k]]));
  for (const k of CHAVES) delete process.env[k];
  Object.assign(process.env, env);
  try { return await fn(); } finally {
    for (const k of CHAVES) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

type Salto = { url: string; status: number; location: string | null; cache: string | null };
/** Segue os redirecionamentos do proxy, como o navegador, até a resposta que entrega a aplicação (ou 5 saltos). */
async function seguir(inicio: string, metodo = 'GET'): Promise<Salto[]> {
  const saltos: Salto[] = [];
  let url = inicio;
  for (let i = 0; i < 5; i++) {
    const alvo = new URL(url);
    const resposta = await proxy(new NextRequest(url, { method: metodo, headers: { host: alvo.host } }));
    const location = resposta.headers.get('location');
    saltos.push({ url, status: resposta.status, location, cache: resposta.headers.get('cache-control') });
    if (!location || resposta.status < 300 || resposta.status >= 400) return saltos;
    url = new URL(location, url).toString();
  }
  throw new Error(`mais de 5 saltos a partir de ${inicio}`);
}

const TERMO = 'segundo';
const VARIANTES = [
  '/admin/contratos', '/admin/%63ontratos', '/admin/%2563ontratos', '/admin/%252563ontratos',
  '/admin//contratos', '//admin/contratos', '/ADMIN/Contratos', '/admin/contratos/', '/admin/contratos//',
  '/admin/%2e/contratos', '/admin/x/%2e%2e/contratos', '/admin%2fcontratos', '/admin%5ccontratos', '/admin/contratos%2f',
  '/%61dmin/contratos', '/admin/contrato%73', '/admin/c%6Fntratos', '/admin/%zz/../contratos',
];

test('pareceListaDeContratos reconhece as variantes que o Next resolve para a lista, e só elas', () => {
  for (const v of VARIANTES) assert.equal(pareceListaDeContratos(v), true, v);
  for (const v of ['/admin/contratos/importar', '/admin/contratosx', '/admin/clientes', '/admin', '/admin/ajuda/contratos', '/api/admin/contratos/lista'])
    assert.equal(pareceListaDeContratos(v), false, v);
});

for (const [nome, env, origem] of MODOS) {
  for (const metodo of ['GET', 'HEAD']) {
    test(`proxy, ${nome}, ${metodo}: o termo do link antigo nunca chega a outro host, em nenhuma variante do caminho`, async () => {
      await comAmbiente(env, async () => {
        for (const caminho of VARIANTES) {
          const inicio = `${origem}${caminho}?filtro=todas&busca=${TERMO}&b%75sca=outro&contratoId=x`;
          const saltos = await seguir(inicio, metodo);
          const ctx = `${caminho}: ${JSON.stringify(saltos)}`;
          for (const s of saltos) {
            if (!s.location) continue;
            const destino = new URL(s.location, s.url);
            if (destino.origin !== new URL(s.url).origin) {
              assert.equal(destino.searchParams.has('busca'), false, `busca num Location para outro host: ${ctx}`);
              assert.ok(!s.location.includes(TERMO) && !s.location.includes('outro'), `termo num Location para outro host: ${ctx}`);
            }
          }
          // O primeiro salto tira o termo na mesma origem, sem cache, e mantém o resto da URL.
          const primeiro = saltos[0];
          assert.equal(primeiro.status, 307, `primeiro salto não é o 307 da limpeza: ${ctx}`);
          const limpo = new URL(primeiro.location!, primeiro.url);
          assert.equal(limpo.origin, new URL(inicio).origin, `primeiro salto sai da origem: ${ctx}`);
          assert.equal(limpo.pathname, '/admin/contratos', `primeiro salto fora do caminho canônico: ${ctx}`);
          assert.equal(limpo.search, '?filtro=todas&contratoId=x', `primeiro salto perde o resto da URL: ${ctx}`);
          assert.equal(primeiro.cache, 'no-store', `primeiro salto sem no-store: ${ctx}`);
          // Nenhum salto depois do primeiro volta a ter o termo, em host nenhum.
          for (const s of saltos.slice(1)) assert.ok(!s.url.includes(TERMO) && !(s.location ?? '').includes(TERMO), ctx);
          assert.equal(saltos.at(-1)!.location, null, `termina entregando a aplicação: ${ctx}`);
        }
      });
    });
  }
}

test('proxy: sem o termo, a lista segue a troca de host de sempre (nenhum salto a mais)', async () => {
  await comAmbiente(MODOS[0][1], async () => {
    const saltos = await seguir(`${A}/admin/contratos?filtro=todas`);
    assert.equal(saltos.length, 2);
    assert.equal(saltos[0].location, `${N}/admin/contratos?filtro=todas`);
  });
});

// Página embutida (E1): a CSP frame-ancestors de /e/<código>/... vem da lista do próprio buffet; o aviso à página só sai daqui.
const AVISO = `x-middleware-request-${moldura.CABECALHO_MOLDURA}`;
async function pedir(url: string, cabecalhos: Record<string, string> = {}) {
  const alvo = new URL(url);
  return proxy(new NextRequest(url, { headers: { host: alvo.host, ...cabecalhos } }));
}
function prepararBanco(estado: Partial<typeof bancoFalso>) {
  Object.assign(bancoFalso, { existe: true, origens: {}, falha: false, consultas: 0 }, estado);
  origens.limparCacheDasOrigens();
}

test('proxy, página embutida: cada buffet só libera as próprias origens; sem lista, ninguém embute', async () => {
  prepararBanco({ origens: { 'buffet-a': ['https://www.buffet-a.com.br', 'https://datas.buffet-a.com.br'], 'buffet-b': [] } });
  await comAmbiente(MODOS[3][1], async () => {
    for (const pagina of ['disponibilidade', 'saloes', 'orcamento']) {
      const a = await pedir(`${A}/e/buffet-a/${pagina}?convidados=40`);
      assert.equal(a.headers.get('content-security-policy'), 'frame-ancestors https://www.buffet-a.com.br https://datas.buffet-a.com.br', pagina);
      assert.equal(a.headers.get(AVISO), '1', pagina);
      const b = await pedir(`${A}/e/buffet-b/${pagina}`);
      assert.equal(b.headers.get('content-security-policy'), "frame-ancestors 'none'", pagina);
      assert.ok(!(b.headers.get('content-security-policy') ?? '').includes('buffet-a'), 'nada de outro buffet');
    }
    // Cache curto: a mesma página não volta ao banco a cada clique.
    const antes = bancoFalso.consultas;
    await pedir(`${A}/e/buffet-a/saloes`);
    assert.equal(bancoFalso.consultas, antes);
  });
});

test('proxy, página embutida: falha fechada (banco fora, 155 ausente, código inválido, valor estranho no banco)', async () => {
  await comAmbiente(MODOS[3][1], async () => {
    prepararBanco({ falha: true, origens: { 'buffet-a': ['https://www.buffet-a.com.br'] } });
    assert.equal((await pedir(`${A}/e/buffet-a/disponibilidade`)).headers.get('content-security-policy'), "frame-ancestors 'none'");
    prepararBanco({ existe: false, origens: { 'buffet-a': ['https://www.buffet-a.com.br'] } });
    assert.equal((await pedir(`${A}/e/buffet-a/disponibilidade`)).headers.get('content-security-policy'), "frame-ancestors 'none'");
    prepararBanco({ origens: { 'buffet-a': ['https://ok.com.br', "* 'unsafe-inline'", 'http://site.com.br', 'https://x.com.br; script-src *'] } });
    assert.equal((await pedir(`${A}/e/buffet-a/disponibilidade`)).headers.get('content-security-policy'), 'frame-ancestors https://ok.com.br');
    for (const caminho of ['/e', '/e/', '/e/Buffet-A/disponibilidade', '/e/%20/x', '/e/ab/x', '/e/buffet-a%2Fx/disponibilidade',
      // O matcher de cabeçalhos do Next ignora maiúsculas (tira o X-Frame-Options de /E/...): estas variantes também levam 'none'.
      '/E', '/E/buffet-a/saloes', '/E/BUFFET-A/disponibilidade', '/%65/buffet-a/saloes']) {
      const r = await pedir(`${A}${caminho}`);
      assert.equal(r.headers.get('content-security-policy'), "frame-ancestors 'none'", caminho);
    }
  });
});

test('proxy, página embutida: o aviso do cliente nunca passa; fora de /e o proxy não põe CSP', async () => {
  prepararBanco({ origens: { 'buffet-a': ['https://www.buffet-a.com.br'] } });
  await comAmbiente(MODOS[3][1], async () => {
    for (const caminho of ['/b/buffet-a/disponibilidade', '/admin', '/api/publico/saloes']) {
      const r = await pedir(`${A}${caminho}`, { [moldura.CABECALHO_MOLDURA]: '1' });
      assert.equal(r.headers.get(AVISO), null, caminho);
      assert.ok((r.headers.get('x-middleware-override-headers') ?? '').length > 0, `${caminho}: cabeçalhos refeitos sem o aviso`);
      assert.equal(r.headers.get('content-security-policy'), null, caminho);
    }
    // 6b-1: o pedido comum agora é refeito só para levar o id da requisição; nenhum outro cabeçalho muda.
    const semAviso = await pedir(`${A}/b/buffet-a/disponibilidade`, { 'x-teste': 'a' });
    const refeitos = (semAviso.headers.get('x-middleware-override-headers') ?? '').split(',').sort();
    assert.deepEqual(refeitos, ['host', 'x-kidmais-requisicao', 'x-teste'], 'pedido comum: só o id da requisição a mais');
    assert.equal(semAviso.headers.get('x-middleware-request-x-teste'), 'a');
    assert.equal(semAviso.headers.get(AVISO), null);
  });
});

// Observabilidade 6b-1: id da requisição num cabeçalho de PEDIDO, sempre gerado pelo proxy; o do cliente nunca passa.
const ID_REQUISICAO = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INTERNOS_DO_NEXT = /^x-middleware-/;
function semCabecalhoDeIdNaResposta(r: Response, rotulo: string) {
  for (const [nome, valor] of r.headers) {
    if (INTERNOS_DO_NEXT.test(nome)) continue;
    assert.notEqual(nome, 'x-kidmais-requisicao', `${rotulo}: id nunca vai na resposta`);
    assert.ok(!ID_REQUISICAO.test(valor) && !valor.includes('cliente-forjado'), `${rotulo}: ${nome} não leva id`);
  }
}

test('proxy, id da requisição (6b-1): gerado aqui, o do cliente é descartado, em toda saída que entrega o pedido; nada na resposta', async () => {
  prepararBanco({ origens: { 'buffet-a': ['https://www.buffet-a.com.br'] } });
  const forjado = { 'x-kidmais-requisicao': '11111111-1111-4111-8111-111111111111' };
  const lixo = { 'x-kidmais-requisicao': 'cliente-forjado' };
  await comAmbiente({ ADMIN_AUTH_ORIGIN: A, MARKETING_DOMINIOS_PERSONALIZADOS: 'true' }, async () => {
    const vistos = new Set<string>();
    // Passar (painel, API, página embutida) e reescrita (domínio personalizado).
    for (const url of [`${A}/admin`, `${A}/api/publico/saloes`, `${A}/e/buffet-a/saloes`, 'https://www.buffet-a.com.br/']) {
      for (const cabecalhos of [{}, forjado, lixo]) {
        const r = await pedir(url, cabecalhos);
        const id = r.headers.get('x-middleware-request-x-kidmais-requisicao') ?? '';
        assert.match(id, ID_REQUISICAO, `${url}: id no formato exato`);
        assert.notEqual(id, forjado['x-kidmais-requisicao'], `${url}: o id do cliente nunca passa`);
        assert.ok(!vistos.has(id), 'um id por pedido');
        vistos.add(id);
        assert.ok((r.headers.get('x-middleware-override-headers') ?? '').split(',').includes('x-kidmais-requisicao'));
        semCabecalhoDeIdNaResposta(r, url);
      }
    }
  });
  // Saídas que não entregam o pedido (307 de limpeza e de troca de host, 503 neutra): nenhum id em lugar nenhum.
  await comAmbiente(MODOS[0][1], async () => {
    for (const url of [`${A}/admin/contratos?busca=Maria`, `${A}/admin`]) {
      const r = await pedir(url, forjado);
      assert.equal(r.status, 307, url);
      assert.equal(r.headers.get('x-middleware-request-x-kidmais-requisicao'), null, url);
      semCabecalhoDeIdNaResposta(r, url);
    }
  });
  await comAmbiente({ ...base, ENDERECOS_MODO: 'MODO_QUE_NAO_EXISTE', ADMIN_AUTH_ORIGIN: A }, async () => {
    const r = await pedir(`${N}/admin`, forjado);
    assert.equal(r.status, 503);
    semCabecalhoDeIdNaResposta(r, 'neutra');
  });
});

test('proxy, página embutida: o 307 da troca de host também leva a política', async () => {
  prepararBanco({ origens: { 'buffet-a': ['https://www.buffet-a.com.br'] } });
  await comAmbiente(MODOS[0][1], async () => {
    const r = await pedir(`${A}/e/buffet-a/disponibilidade`);
    assert.equal(r.status, 307);
    assert.equal(r.headers.get('location'), `${N}/e/buffet-a/disponibilidade`);
    assert.equal(r.headers.get('content-security-policy'), 'frame-ancestors https://www.buffet-a.com.br');
    assert.equal(r.headers.get(AVISO), null, 'o redirecionamento não monta página');
  });
});

test('proxy, página embutida (Astra r6): o mesmo /e em dois hosts — só o da plataforma leva a lista e o aviso', async () => {
  prepararBanco({ origens: { 'buffet-a': ['https://www.buffet-a.com.br'] } });
  await comAmbiente({ ADMIN_AUTH_ORIGIN: A, MARKETING_DOMINIOS_PERSONALIZADOS: 'true' }, async () => {
    const plataforma = await pedir(`${A}/e/buffet-a/saloes`);
    assert.equal(plataforma.headers.get('content-security-policy'), 'frame-ancestors https://www.buffet-a.com.br');
    assert.equal(plataforma.headers.get(AVISO), '1');
    assert.equal(plataforma.headers.get('x-middleware-rewrite'), null);
    const antes = bancoFalso.consultas;
    const personalizado = await pedir('https://www.buffet-a.com.br/e/buffet-a/saloes');
    assert.match(personalizado.headers.get('x-middleware-rewrite') ?? '', /\/sd\/www\.buffet-a\.com\.br\//, 'reescrito para a página do domínio');
    assert.equal(personalizado.headers.get('content-security-policy'), "frame-ancestors 'none'");
    assert.equal(personalizado.headers.get(AVISO), null, 'a página reescrita nunca recebe o aviso');
    assert.equal(bancoFalso.consultas, antes, 'nem consulta a lista');
  });
});

test('proxy, página embutida (Astra r6): o HTML "Endereço em ajuste" (503) nunca leva a lista nem consulta o banco', async () => {
  prepararBanco({ origens: { 'buffet-a': ['https://www.buffet-a.com.br'] } });
  await comAmbiente({ ...base, ENDERECOS_MODO: 'MODO_QUE_NAO_EXISTE', ADMIN_AUTH_ORIGIN: A }, async () => {
    const r = await pedir(`${N}/e/buffet-a/disponibilidade`);
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('content-security-policy'), "frame-ancestors 'none'");
    assert.equal(r.headers.get(AVISO), null);
    assert.equal(bancoFalso.consultas, 0);
  });
});

// M02-F1 C9: com EQUIPE_ENABLED desligada, as rotas da equipe vão para um caminho privado (a 404 de rota inexistente).
test('proxy, equipe desligada: rotas da equipe reescritas para o caminho inexistente; ligada ou fora da equipe, nada muda', async () => {
  prepararBanco({});
  const rotas = [`${A}/api/admin/equipe/prestadores`, `${A}/api/admin/festas/1b0c2c55-0000-4000-8000-000000000001/equipe`];
  await comAmbiente({ ADMIN_AUTH_ORIGIN: A }, async () => {
    for (const url of rotas) {
      const r = await pedir(url);
      assert.match(r.headers.get('x-middleware-rewrite') ?? '', /\/_kidmais\/rota-inexistente$/, url);
    }
    assert.equal((await pedir(`${A}/api/admin/festas/1b0c2c55-0000-4000-8000-000000000001`)).headers.get('x-middleware-rewrite'), null, 'outra rota da festa segue');
    assert.equal((await pedir(`${A}/admin/festas/1b0c2c55-0000-4000-8000-000000000001`)).headers.get('x-middleware-rewrite'), null, 'a tela da festa segue');
  });
  await comAmbiente({ ADMIN_AUTH_ORIGIN: A, EQUIPE_ENABLED: 'true' }, async () => {
    for (const url of rotas) assert.equal((await pedir(url)).headers.get('x-middleware-rewrite'), null, url);
  });
  assert.equal(caminhoEquipe.equipeDesligadaNoCaminho('/api/admin/equipeX', {}), false, 'prefixo parecido não é a equipe');
  assert.equal(caminhoEquipe.equipeDesligadaNoCaminho('/api/admin/festas/x/equipe/extra', {}), true);
  assert.equal(caminhoEquipe.equipeDesligadaNoCaminho('/api/admin/festas/x/equipe/convites', {}), true, 'M02-F2: convites do painel');
  assert.equal(caminhoEquipe.equipeDesligadaNoCaminho('/api/acesso/equipe', {}), true, 'M02-F2: resposta pública do convite');
  assert.equal(caminhoEquipe.equipeDesligadaNoCaminho('/api/acesso/equipe', { EQUIPE_ENABLED: 'true' }), false);
  assert.equal(caminhoEquipe.equipeDesligadaNoCaminho('/acesso/equipe', {}), false, 'a página pública segue genérica');
});

// QA r2 (P3-e): a reescrita do C9 sai pelos mesmos passos da rota inexistente (endereço, X-Robots-Tag de staging, moldura e
// contagem). Compara TODOS os cabeçalhos da resposta do proxy, menos os dois que são por natureza diferentes e nunca chegam
// ao navegador: o destino interno da reescrita (x-middleware-rewrite × x-middleware-next, consumidos pelo Next) e o id da
// requisição (gerado a cada pedido, cabeçalho de PEDIDO).
test('proxy, equipe desligada: mesmos cabeçalhos da rota inexistente (local, staging e modos de endereço)', async () => {
  prepararBanco({});
  const F = '1b0c2c55-0000-4000-8000-000000000001';
  const pedirMetodo = (url: string, method: string) => proxy(new NextRequest(url, { method, headers: { host: new URL(url).host } }));
  const cabecalhos = (r: Response) => {
    const o: Record<string, string> = {};
    r.headers.forEach((v, k) => { if (!['x-middleware-rewrite', 'x-middleware-next', 'x-middleware-request-x-kidmais-requisicao'].includes(k)) o[k] = v; });
    return o;
  };
  const ambientes: Array<[string, Record<string, string>, string]> = [
    ['local', { ADMIN_AUTH_ORIGIN: A }, A],
    ['staging', { ADMIN_AUTH_ORIGIN: A, KIDMAIS_DEPLOY_ENV: 'staging' }, A],
    ...MODOS.map(([nome, env, origem]): [string, Record<string, string>, string] => ['modo ' + nome, env, origem]),
    ...MODOS.map(([nome, env, origem]): [string, Record<string, string>, string] => ['staging modo ' + nome, { ...env, KIDMAIS_DEPLOY_ENV: 'staging' }, origem]),
  ];
  for (const [nome, env, origem] of ambientes) {
    await comAmbiente(env, async () => {
      for (const [equipe, inexistente] of [[`/api/admin/festas/${F}/equipe`, `/api/admin/festas/${F}/nao-existe`], ['/api/admin/equipe/prestadores', '/api/admin/nao-existe/prestadores']]) {
        for (const metodo of ['GET', 'POST']) {
          const d = await pedirMetodo(origem + equipe, metodo), x = await pedirMetodo(origem + inexistente, metodo);
          assert.equal(d.status, x.status, `${nome} ${metodo} ${equipe}: status`);
          assert.deepEqual(cabecalhos(d), cabecalhos(x), `${nome} ${metodo} ${equipe}: cabeçalhos`);
          if (d.status === 200) assert.match(d.headers.get('x-middleware-rewrite') ?? '', /\/_kidmais\/rota-inexistente$/, `${nome} ${metodo} ${equipe}: reescrita`);
        }
      }
      if (env.KIDMAIS_DEPLOY_ENV === 'staging') assert.equal((await pedir(`${origem}/api/admin/festas/${F}/equipe`)).headers.get('x-robots-tag'), 'noindex, nofollow', `${nome}: staging não indexa`);
    });
  }
});
