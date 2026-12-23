import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarComponente, cssFalso, elementos, texto, tique } from './teste-componente.ts';
import * as textos from './pix-a-confirmar-texto.ts';
import * as calculos from '../../lib/financeiro/calculos.ts';

const ID = '79710e37-5f3a-40d5-abdb-1079b19ba22e', OUTRO = '1d3cd5b8-f5d8-447c-8f0e-11670c25b400';
const linha = (extra: Record<string, unknown> = {}) => ({ linhaId: 'l1', tipo: 'PRONTO', numeroParcela: 2, totalParcelas: 3, valorCentavos: 68600, evidencias: [], cobrancaEstado: 'PAGA', sugestao: { valorCentavos: 68600, taxaCentavos: 0, pagoEm: '2026-12-22' }, ...extra });
const lista = (linhas: unknown[]) => async () => Response.json({ ok: true, data: { linhas, proximo: null, disponivel: true } });
const Link = (p: { children?: unknown }) => p.children;

function montar(adminFetch: (u: string) => Promise<Response>) {
  const pedidos: string[] = [];
  const tela = carregarComponente('components/admin/AvisoPixContrato.tsx', {
    'next/link': { default: Link }, '@/lib/http/admin-fetch': { adminFetch: (u: string) => { pedidos.push(u); return adminFetch(u); } },
    '@/lib/financeiro/calculos': calculos, './pix-a-confirmar-texto': textos, './financeiro.module.css': cssFalso,
  });
  const render = (contratoId = ID) => tela.render('default', { contratoId });
  const abrir = async (contratoId = ID) => { render(contratoId); tela.efeitos(); for (let i = 0; i < 6; i++) await tique(); return render(contratoId); };
  return { pedidos, render, abrir, efeitos: () => tela.efeitos() };
}

test('aviso do Pix: pede só as linhas deste contrato; sem linha ou sem contrato, não aparece', async () => {
  const t = montar(lista([]));
  assert.equal(texto(await t.abrir()), '');
  assert.deepEqual(t.pedidos, [`/api/admin/financeiro/pix-a-confirmar?limite=100&contrato=${ID}`]);
  const vazio = montar(lista([linha()]));
  assert.equal(texto(await vazio.abrir('')), '');
  assert.deepEqual(vazio.pedidos, []);
});

test('aviso do Pix: pronto diz que falta confirmar; a conferir usa a frase da lista; os dois levam a Contas a receber', async () => {
  const pronto = texto(await montar(lista([linha()])).abrir());
  assert.match(pronto, /para confirmar/); assert.match(pronto, /Parcela 2 de 3 · R\$\s686,00/); assert.match(pronto, /falta confirmar o recebimento/);
  const conferir = linha({ tipo: 'CONFERIR', sugestao: null });
  const arvore = await montar(lista([linha({ linhaId: 'l2' }), conferir])).abrir();
  assert.match(texto(arvore), /Há Pix deste contrato para conferir/);
  assert.ok(texto(arvore).includes(textos.motivoParaConferir([], 'PAGA')));
  assert.equal(elementos(arvore).find((e) => e.type === Link)?.props.href, '/admin/financeiro/contas-receber');
});

test('aviso do Pix: falha avisa que não verificou; recusa de sessão, assinatura ou permissão fica calada; a resposta de um contrato não aparece em outro', async () => {
  for (const falha of [async () => { throw new Error('rede'); }, async () => new Response('<html>', { status: 502 }),
    async () => Response.json({ ok: false }, { status: 409 }), async () => Response.json({ ok: false })])
    assert.match(texto(await montar(falha).abrir()), /Não foi possível verificar/);
  for (const status of [401, 402, 403])
    assert.equal(texto(await montar(async () => Response.json({ ok: false }, { status })).abrir()), '');
  const t = montar(lista([linha()]));
  assert.notEqual(texto(await t.abrir(ID)), '');
  assert.equal(texto(t.render(OUTRO)), '');
});

test('aviso do Pix: pronto sem sugestão conta como a conferir; valor pago vem da sugestão; resposta atrasada do contrato anterior é descartada', async () => {
  assert.match(texto(await montar(lista([linha({ sugestao: null })])).abrir()), /para conferir/);
  assert.match(texto(await montar(lista([linha({ sugestao: { valorCentavos: 70000, taxaCentavos: 0, pagoEm: '2026-12-22' } })])).abrir()), /R\$\s700,00/);
  let soltar = (r: Response) => { void r; };
  const lenta = new Promise<Response>((ok) => { soltar = ok; });
  const t = montar((u) => (u.includes(ID) ? lenta : lista([])()));
  t.render(ID); t.efeitos(); t.render(OUTRO); t.efeitos();
  soltar(await lista([linha()])());
  for (let i = 0; i < 6; i++) await tique();
  assert.equal(texto(t.render(OUTRO)), '');
  assert.equal(t.pedidos.length, 2);
});
