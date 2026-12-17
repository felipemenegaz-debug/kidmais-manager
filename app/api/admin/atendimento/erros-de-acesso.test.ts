import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server.js';
import { carregarModulo } from '../../../../lib/acessos/teste-carregador.ts';
import * as errosCliente from '../../../../lib/clientes/services/errors.ts';
import * as pacotesAdmin from '../../../../lib/comercial/pacotes-admin.ts';

/**
 * Recusa de acesso (sessão, origem, assinatura, empresa) nas mensagens prontas e no envio de arquivo sai com o status e
 * o código dela, sem linha no log; antes virava 503 ATENDIMENTO_INDISPONIVEL com linha falsa de erro (17/12/2026).
 * Rotas reais; só a sessão e o serviço são dublados. As classes de erro são as importadas aqui, para o instanceof valer.
 */
const { ClienteServiceError } = errosCliente, { PacoteAdminError } = pacotesAdmin;
type Handler = (req: NextRequest) => Promise<Response>;
let sessao: () => Promise<unknown>;
const dubles = {
  'lib/clientes/services/errors': errosCliente,
  'lib/comercial/pacotes-admin': pacotesAdmin,
  'lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: () => sessao() },
  'lib/whatsapp/atendimento/prontas-servico': {},
};
const prontas = carregarModulo('app/api/admin/atendimento/prontas/route.ts', dubles) as { GET: Handler; POST: Handler };
// Um só módulo para todos os casos: o semáforo do upload é o mesmo entre as chamadas, como no servidor.
const arquivos = carregarModulo('app/api/admin/atendimento/arquivos/route.ts', dubles) as { POST: Handler };
const METODOS: [string, string, Handler][] = [
  ['GET', 'prontas', prontas.GET], ['POST', 'prontas', prontas.POST], ['POST', 'arquivos', arquivos.POST],
];
const pedido = (metodo: string, rota: string) => new NextRequest(`https://buffet.test/api/admin/atendimento/${rota}`, { method: metodo });
const recusar = (erro: Error) => async () => { throw erro; };

const INDISPONIVEL = 'Atendimento indisponível ou acesso não autorizado. Confira a configuração do piloto.';
/** erro lançado, status, código, mensagem, começo da única linha de log (null = nenhuma linha). */
const CASOS: [Error, number, string, string, string | null][] = [
  [new ClienteServiceError('AUTENTICACAO_ADMINISTRATIVA', 'Sessão vencida.', 401), 401, 'AUTENTICACAO_ADMINISTRATIVA', 'Sessão vencida.', null],
  [new ClienteServiceError('ASSINATURA_NECESSARIA', 'Assinatura necessária.', 402), 402, 'ASSINATURA_NECESSARIA', 'Assinatura necessária.', null],
  [new ClienteServiceError('AUTENTICACAO_ADMINISTRATIVA', 'Origem recusada.', 403), 403, 'AUTENTICACAO_ADMINISTRATIVA', 'Origem recusada.', null],
  [new ClienteServiceError('AUTENTICACAO_ADMINISTRATIVA', 'A sessão mudou.', 409), 409, 'AUTENTICACAO_ADMINISTRATIVA', 'A sessão mudou.', null],
  [new PacoteAdminError('TENANT_NAO_COMPROVADO', 'Empresa não comprovada.', 403), 403, 'TENANT_NAO_COMPROVADO', 'Empresa não comprovada.', null],
  [new ClienteServiceError('PLANOS_NAO_DISPONIVEIS', 'Planos fora do ar.', 503), 503, 'PLANOS_NAO_DISPONIVEIS', 'Planos fora do ar.', '[Kidmais Atendimento API] falha de serviço (status 503)'],
  [new Error('falha inesperada'), 503, 'ATENDIMENTO_INDISPONIVEL', INDISPONIVEL, '[Atendimento WhatsApp] falha na rota do painel'],
  [new Error('ATENDIMENTO_ACESSO_NEGADO'), 403, 'ATENDIMENTO_ACESSO_NEGADO', 'Seu perfil não tem acesso a esta ação do atendimento.', null],
];

for (const [metodo, rota, handler] of METODOS) for (const [erro, status, codigo, mensagem, log] of CASOS) {
  test(`${metodo} ${rota}: ${erro.name} "${erro.message}" → ${status} ${codigo}`, async (t) => {
    const linhas: string[] = [];
    for (const nivel of ['error', 'warn', 'info', 'log'] as const) t.mock.method(console, nivel, (...a: unknown[]) => { linhas.push(a.join(' ')); });
    sessao = recusar(erro);
    const r = await handler(pedido(metodo, rota));
    assert.equal(r.status, status);
    assert.deepEqual(await r.json(), { ok: false, erro: mensagem, codigo });
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
    assert.equal(linhas.length, log ? 1 : 0, linhas.join('\n'));
    if (log) assert.ok(linhas[0].startsWith(log), linhas[0]);
  });
}

test('upload recusado devolve a vaga: com as 2 ocupadas dá 429 e, depois das recusas, volta a atender', async () => {
  const recusa = new ClienteServiceError('AUTENTICACAO_ADMINISTRATIVA', 'Sessão vencida.', 401);
  const enviar = async () => (await arquivos.POST(pedido('POST', 'arquivos'))).status;
  let soltar = () => {};
  const espera = new Promise<void>((ok) => { soltar = ok; });
  sessao = async () => { await espera; throw recusa; };
  const ocupadas = [enviar(), enviar()];
  assert.equal(await enviar(), 429);
  soltar();
  assert.deepEqual(await Promise.all(ocupadas), [401, 401]);
  sessao = recusar(recusa);
  for (let i = 0; i < 3; i++) assert.equal(await enviar(), 401);
});
