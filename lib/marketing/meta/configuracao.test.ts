import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarModulo } from '../../acessos/teste-carregador.ts';
import type { DbExecutor } from '../../db/contracts.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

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
