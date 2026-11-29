import assert from 'node:assert/strict';
import * as cripto from 'node:crypto';
import { z } from 'zod';
import test from 'node:test';
import { NextRequest, NextResponse } from 'next/server.js';
import { carregarComponente } from '../../components/admin/teste-componente.ts';

// O módulo puxa serviços de identidade que não carregam fora do Next; aqui só os cookies importam.
const acesso = carregarComponente('lib/pre-reserva/acesso-pedido.ts', {
  'node:crypto': cripto,
  zod: { z },
  '../identidade/documento.ts': {},
  '../identidade/services/identity.service.ts': {},
  '../identidade/services/errors.ts': {},
  '../identidade/delivery/index.ts': {},
  '../comercial/pacotes-admin.ts': { PacoteAdminError: Error },
}).modulo as typeof import('./acesso-pedido.ts');
const empresa = '11111111-1111-4111-8111-111111111111';

test('sair apaga o mesmo cookie da entrada: nome, caminho e atributos iguais, vazio e vencido', () => {
  const entrada = acesso.cookieMeuPedido(empresa, 'token-sintetico');
  const saida = acesso.cookieSaidaMeuPedido(empresa);
  assert.equal(saida.name, acesso.nomeCookiePedido(empresa));
  assert.equal(saida.path, acesso.CAMINHO_API_MEU_PEDIDO);
  assert.deepEqual({ ...saida, value: entrada.value, maxAge: entrada.maxAge }, entrada);
  assert.equal(saida.value, '');
  assert.equal(saida.maxAge, 0);
});

test('POST /api/meu-pedido/sair passa pela guarda da rota pública e devolve o cookie vencido', async () => {
  let guardas = 0;
  const rota = carregarComponente('app/api/meu-pedido/sair/route.ts', {
    '@/lib/area-familia/http': { responderArea: (corpo: object, status = 200) => NextResponse.json(corpo, { status }) },
    '@/lib/pre-reserva/acesso-pedido': acesso,
    '@/lib/pre-reserva/http-familia': {
      rotaMeuPedido: async (_: NextRequest, executar: (c: { empresaId: string; pepper: string }) => Promise<Response>) => {
        guardas++;
        return executar({ empresaId: empresa, pepper: 'p' });
      },
    },
  }).modulo as typeof import('../../app/api/meu-pedido/sair/route.ts');
  const resposta = await rota.POST(new NextRequest('https://buffet.test/api/meu-pedido/sair', { method: 'POST' }));
  assert.equal(guardas, 1);
  assert.equal(resposta.status, 200);
  assert.deepEqual(await resposta.json(), { ok: true });
  const cookie = resposta.headers.get('set-cookie') ?? '';
  assert.match(cookie, new RegExp('^__Secure-kmpedido-' + empresa + '=;'));
  assert.match(cookie, /Path=\/api\/meu-pedido/);
  assert.match(cookie, /Max-Age=0/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
});
