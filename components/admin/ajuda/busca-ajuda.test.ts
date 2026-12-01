import assert from 'node:assert/strict';
import test from 'node:test';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from '../teste-componente.ts';

/** Busca da central de ajuda: termo só em memória, POST de consulta, nada na URL. O `?q=` antigo sai no servidor (lib/suporte/central.test.ts). */
const ARTIGOS = [{ id: 'contratos', titulo: 'Contratos', href: '/admin/ajuda/contratos' }];
const RESULTADO = { href: '/admin/ajuda/contratos#secao-0', titulo: 'Contratos', secao: 'Enviar', trecho: 'Como enviar.' };
type Pendente = { corpo: { q: string }; liberar(r: Response): void; falhar(e: Error): void };

function montar(url = 'http://local.test/admin/ajuda') {
    const pendentes: Pendente[] = [], substituicoes: Array<[unknown, string]> = [];
    const estado = { __NA: true };
    const janela = { location: { href: url }, history: { state: estado, replaceState: (s: unknown, _t: string, u: string) => { substituicoes.push([s, u]); janela.location.href = `http://local.test${u}`; } } };
    (globalThis as unknown as { window: unknown }).window = janela;
    const tela = carregarComponente('components/admin/ajuda/BuscaAjuda.tsx', {
        'next/link': { default: 'a' }, '@/components/admin/workspace.module.css': cssFalso, '@/components/admin/ajuda/ajuda.module.css': cssFalso,
        '@/lib/http/admin-fetch': { consultaAdmin: (u: string, corpo: Pendente['corpo']) => { assert.equal(u, '/api/ajuda/busca'); return new Promise<Response>((liberar, falhar) => { pendentes.push({ corpo, liberar, falhar }); }); } },
    });
    const render = () => tela.render('default', { artigos: ARTIGOS, limite: 120 });
    const ciclo = async () => { render(); tela.efeitos(); await tique(); await tique(); return render(); };
    const buscar = async (termo: string) => {
        (elementos(render()).find((e) => e.type === 'input')!.props.onChange as (e: unknown) => void)({ target: { value: termo } });
        (elementos(render()).find((e) => e.type === 'form')!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
        return ciclo();
    };
    return { pendentes, substituicoes, estado, janela, render, ciclo, buscar };
}
const ok = (data: unknown) => Response.json({ ok: true, data });

test('começa na lista; o formulário não tem método GET nem nome de campo que iria à URL', async () => {
    const m = montar();
    const r = await m.ciclo();
    assert.ok(elementos(r).some((e) => e.props['data-lista'] !== undefined));
    assert.equal(m.pendentes.length, 0);
    const form = elementos(r).find((e) => e.type === 'form')!;
    assert.equal(form.props.method, undefined); assert.equal(form.props.action, undefined);
    assert.equal(elementos(r).find((e) => e.type === 'input')!.props.name, undefined);
    assert.deepEqual(m.substituicoes, [], 'não mexe no histórico');
});

test('resultado, nenhum resultado e limpar', async () => {
    const m = montar();
    await m.ciclo();
    await m.buscar('  enviar contrato  ');
    assert.deepEqual(m.pendentes[0].corpo, { q: 'enviar contrato' });
    assert.match(texto(m.render()), /Buscando/);
    m.pendentes[0].liberar(ok([RESULTADO]));
    await tique(); await m.ciclo();
    assert.ok(elementos(m.render()).some((e) => e.props.href === RESULTADO.href));
    await m.buscar('xilofone');
    m.pendentes[1].liberar(ok([]));
    await tique(); await m.ciclo();
    assert.match(texto(m.render()), /Nenhum artigo encontrado para “xilofone”/);
    (achar(m.render(), 'button', 'Limpar').props.onClick as () => void)();
    const r = await m.ciclo();
    assert.ok(elementos(r).some((e) => e.props['data-lista'] !== undefined));
    assert.equal(elementos(r).find((e) => e.type === 'input')!.props.value, '');
});

test('termo vazio volta à lista sem pedido; o termo é cortado no limite', async () => {
    const m = montar();
    await m.ciclo();
    await m.buscar('   ');
    assert.equal(m.pendentes.length, 0);
    assert.ok(elementos(m.render()).some((e) => e.props['data-lista'] !== undefined));
    await m.buscar('a'.repeat(200));
    assert.equal(m.pendentes[0].corpo.q.length, 120);
});

test('erro do servidor, recusa de contexto e respostas invertidas', async () => {
    const m = montar();
    await m.ciclo();
    await m.buscar('um');
    m.pendentes[0].liberar(Response.json({ ok: false, erro: 'Consulta grande demais.' }, { status: 413 }));
    await tique(); await m.ciclo();
    assert.match(texto(m.render()), /Consulta grande demais\./);
    await m.buscar('dois');
    m.pendentes[1].falhar(new Error('A empresa ou a sessão mudou. Atualizando a página.'));
    await tique(); await m.ciclo();
    assert.match(texto(m.render()), /A empresa ou a sessão mudou/);
    await m.buscar('A');
    await m.buscar('B');
    const [a, b] = m.pendentes.slice(-2);
    b.liberar(ok([{ ...RESULTADO, titulo: 'De B' }]));
    await tique(); await m.ciclo();
    a.liberar(ok([{ ...RESULTADO, titulo: 'De A' }]));
    await tique(); await m.ciclo();
    assert.match(texto(m.render()), /De B/);
    assert.doesNotMatch(texto(m.render()), /De A/);
});

test('a URL não entra no componente: com ?q= na barra não lê, não busca, não mostra e não mexe no histórico', async () => {
    const m = montar('http://local.test/admin/ajuda?q=MARIA_SINTETICA&x=1#topo');
    await m.ciclo();
    assert.deepEqual(m.substituicoes, []);
    assert.equal(m.pendentes.length, 0, 'a página não busca o termo da URL');
    assert.doesNotMatch(texto(m.render()), /MARIA_SINTETICA/);
    assert.equal(elementos(m.render()).find((e) => e.type === 'input')!.props.value, '');
    await m.buscar('contrato');
    assert.deepEqual(m.substituicoes, []);
    assert.deepEqual(m.pendentes[0].corpo, { q: 'contrato' });
});
