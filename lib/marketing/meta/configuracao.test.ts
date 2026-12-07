import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo } from '../../acessos/teste-carregador.ts';
import type { DbExecutor } from '../../db/contracts.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PIXEL = '123456789012';

class ErroApi extends Error {
  readonly code: string;
  readonly httpStatus: number;
  constructor(code: string, mensagem: string, httpStatus: number) {
    super(mensagem);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

test('POST de aba antiga recusa outra empresa mesmo quando as duas configurações estão na versão zero', async () => {
  let empresaAtiva = A;
  let gravacoes = 0;
  const tx = { async query(sql: string, params: unknown[]) {
    if (sql.includes('to_regclass')) return { rows: [{ ok: true }] };
    if (sql.includes('INSERT INTO meta_capi_configuracoes')) {
      assert.equal(params[0], B);
      gravacoes++;
      return { rows: [{ versao: 1 }] };
    }
    return { rows: [] };
  } } as unknown as DbExecutor;

  const rota = carregarModulo('app/api/admin/configuracoes/meta/route.ts', {
    'lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({}) },
    'lib/http/api-response': {
      jsonNoStore: (body: unknown) => Response.json(body),
      apiErrorResponse: (erro: ErroApi) => Response.json({ codigo: erro.code }, { status: erro.httpStatus }),
    },
    'lib/saas/provar-tenant': {
      exigirGestaoNoTenant: () => {},
      withTenantTransaction: async (_sessao: unknown, _empresa: unknown, fn: (conexao: DbExecutor, tenant: unknown) => unknown) =>
        fn(tx, { empresaComprovada: empresaAtiva, usuarioId: A }),
    },
    'lib/comercial/pacotes-admin': { PacoteAdminError: ErroApi },
    'lib/perfil/reautenticacao': { exigirReautenticacaoPerfil: () => {} },
    'lib/clientes/repositories/auditoria.repository': { registrarAuditoria: async () => {} },
    'lib/marketing/meta/fila': { painelMeta: async () => null },
  }) as { GET: (req: Request) => Promise<Response>; POST: (req: Request) => Promise<Response> };

  const url = 'http://admin.falso/api/admin/configuracoes/meta';
  const get = async () => (await (await rota.GET(new Request(url))).json()).data;
  const post = (empresaId: string, versao: number) => rota.POST(new Request(url, {
    method: 'POST', body: JSON.stringify({ empresaId, versao, pixelId: '123456789012', codigoTeste: null, ligado: false }),
  }));

  const abaA = await get();
  assert.equal(abaA.empresaId, A);
  empresaAtiva = B;
  const abaB = await get();
  assert.equal(abaB.empresaId, B);
  assert.equal(abaA.versao, 0);
  assert.equal(abaB.versao, abaA.versao);
  const conflito = await post(abaA.empresaId, abaA.versao);
  assert.equal(conflito.status, 409);
  assert.deepEqual(await conflito.json(), { codigo: 'META_EMPRESA' });
  assert.equal(gravacoes, 0);
  const salvo = await post(abaB.empresaId, abaB.versao);
  assert.equal(salvo.status, 200);
  assert.equal((await salvo.json()).data.empresaId, B);
  assert.equal(gravacoes, 1);
});

test('configuração ligada exige um desligamento salvo antes de trocar o destino ou a credencial', async () => {
  const tokenSalvo = new Date('2026-12-02T09:00:00-03:00');
  const inicio = new Date('2026-12-02T12:30:00Z');
  const religadoEm = new Date('2026-12-03T09:30:00-03:00');
  const linha = { ligado: true, pixel_id: PIXEL, token_salvo_em: tokenSalvo, ligado_em: inicio,
    codigo_teste: null, ativacao: 1, versao: 1 } as { ligado: boolean; pixel_id: string; token_salvo_em: Date;
      ligado_em: Date | null; codigo_teste: string | null; ativacao: number; versao: number };
  const tx = { async query(sql: string, valores: unknown[]) {
    if (sql.includes('to_regclass')) return { rows: [{ ok: true }] };
    if (sql.includes('UPDATE meta_capi_configuracoes')) {
      assert.ok(sql.includes('ligado_em = CASE WHEN NOT $10 THEN NULL WHEN ligado THEN ligado_em ELSE clock_timestamp() END'));
      assert.ok(sql.includes('ativacao = CASE WHEN $10 AND NOT ligado THEN ativacao + 1 ELSE ativacao END'));
      assert.ok(sql.includes('WHERE empresa_id = $1 AND versao = $2'));
      assert.equal(valores[1], linha.versao);
      const ligar = valores[9] === true;
      if (ligar && !linha.ligado) linha.ativacao++;
      linha.ligado_em = ligar ? (linha.ligado ? linha.ligado_em : religadoEm) : null;
      linha.ligado = ligar;
      linha.pixel_id = String(valores[2]);
      linha.versao++;
      return { rows: [{ versao: linha.versao }] };
    }
    if (sql.includes('SELECT pixel_id')) {
      assert.doesNotMatch(sql, /(?:token_salvo_em|ligado_em)::text|token_cifrado/);
      return { rows: [{ ...linha }] };
    }
    return { rows: [] };
  } } as unknown as DbExecutor;
  const config = carregarModulo('lib/marketing/meta/configuracao.ts', {
    'lib/saas/provar-tenant': { exigirGestaoNoTenant: () => {} },
    'lib/comercial/pacotes-admin': { PacoteAdminError: ErroApi },
    'lib/perfil/reautenticacao': { exigirReautenticacaoPerfil: () => {} },
    'lib/clientes/repositories/auditoria.repository': { registrarAuditoria: async () => {} },
  }) as typeof import('./configuracao.ts');
  const tenant = { empresaComprovada: A, usuarioId: B } as Parameters<typeof config.salvarConfiguracaoMeta>[1];
  const sessao = {} as Parameters<typeof config.salvarConfiguracaoMeta>[2];
  const salvar = (mudancas: object) => config.salvarConfiguracaoMeta(tx, tenant, sessao,
    { empresaId: A, versao: linha.versao, pixelId: linha.pixel_id, codigoTeste: null, ligado: linha.ligado, ...mudancas }, {});

  for (const mudancas of [{ pixelId: '999999' }, { token: 'token-sintetico' }, { ligado: false, token: null }]) {
    await assert.rejects(salvar(mudancas), { code: 'META_DESLIGUE_PARA_ALTERAR', httpStatus: 409 });
  }
  assert.equal(linha.versao, 1);
  const mantida = await salvar({ codigoTeste: 'TEST01' });
  assert.equal(mantida.tokenSalvoEm, '2026-12-02T12:00:00.000Z');
  assert.equal(mantida.ligadoEm, '2026-12-02T12:30:00.000Z');
  assert.equal(linha.ativacao, 1);
  assert.equal((await salvar({ ligado: false })).ligadoEm, null);
  const religada = await salvar({ ligado: true, pixelId: '999999' });
  assert.equal(religada.ligadoEm, '2026-12-03T12:30:00.000Z');
  assert.equal(linha.ativacao, 2);
});

test('campo errado devolve a mensagem do próprio campo, sem tocar no banco (05/12: e-mail no código de teste)', async () => {
  let consultas = 0;
  const tx = { async query() { consultas++; return { rows: [] }; } } as unknown as DbExecutor;
  const config = carregarModulo('lib/marketing/meta/configuracao.ts', {
    'lib/saas/provar-tenant': { exigirGestaoNoTenant: () => {} },
    'lib/comercial/pacotes-admin': { PacoteAdminError: ErroApi },
    'lib/perfil/reautenticacao': { exigirReautenticacaoPerfil: () => {} },
    'lib/clientes/repositories/auditoria.repository': { registrarAuditoria: async () => {} },
  }) as typeof import('./configuracao.ts');
  const { MENSAGEM_CODIGO_TESTE, MENSAGEM_PIXEL_ID } = await import('./campos.ts');
  const tenant = { empresaComprovada: A, usuarioId: B } as Parameters<typeof config.salvarConfiguracaoMeta>[1];
  const sessao = {} as Parameters<typeof config.salvarConfiguracaoMeta>[2];
  const salvar = (mudancas: object) => config.salvarConfiguracaoMeta(tx, tenant, sessao,
    { empresaId: A, versao: 0, pixelId: PIXEL, codigoTeste: null, ligado: false, ...mudancas }, {});

  await assert.rejects(salvar({ codigoTeste: 'gestao@exemplo.test' }), { code: 'META_DADOS_INVALIDOS', httpStatus: 400, message: MENSAGEM_CODIGO_TESTE });
  await assert.rejects(salvar({ pixelId: 'abc' }), { code: 'META_DADOS_INVALIDOS', httpStatus: 400, message: MENSAGEM_PIXEL_ID });
  // Campos que a pessoa não digita continuam com a mensagem genérica.
  await assert.rejects(salvar({ versao: -1 }), { code: 'META_DADOS_INVALIDOS', httpStatus: 400, message: 'Dados inválidos.' });
  await assert.rejects(salvar({ codigoTeste: 12345 }), { code: 'META_DADOS_INVALIDOS', httpStatus: 400, message: 'Dados inválidos.' });
  await assert.rejects(salvar({ extra: 1 }), { code: 'META_DADOS_INVALIDOS', httpStatus: 400, message: 'Dados inválidos.' });
  assert.equal(consultas, 0);
});
