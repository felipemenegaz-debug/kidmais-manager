import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from '../admin/teste-componente.ts';

/** Seletor de festa: o nome da criança vai no corpo, com espera de digitação e limpeza `ativo` para resposta atrasada. */
const ROTA = '/api/admin/convites/biblioteca/festas';
type Pendente = { corpo: { busca?: string }; liberar(r: Response): void };

function montar(t: TestContext) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const pendentes: Pendente[] = [];
    const tela = carregarComponente('components/convites/FestaParaConvite.tsx', {
        'next/link': { default: () => null },
        './biblioteca.module.css': cssFalso,
        '@/lib/http/admin-fetch': { consultaAdmin: (u: string, corpo: Pendente['corpo']) => { assert.equal(u, ROTA); return new Promise<Response>((liberar) => { pendentes.push({ corpo, liberar }); }); } },
    });
    const render = () => tela.render('default', { onEscolher() {} });
    const ciclo = async () => { render(); tela.efeitos(); await tique(); await tique(); return render(); };
    const passar = async () => { t.mock.timers.tick(250); await tique(); await tique(); return ciclo(); };
    const digitar = async (termo: string) => { (elementos(render()).find((e) => e.type === 'input')!.props.onChange as (e: unknown) => void)({ target: { value: termo } }); return ciclo(); };
    return { pendentes, render, ciclo, passar, digitar };
}
const festa = (nome: string) => ({ id: nome, nome, data: '2027-04-20', conviteId: null });
const lista = (...nomes: string[]) => Response.json({ ok: true, data: nomes.map(festa) });

test('abre com busca vazia no corpo, sem URL com termo; a digitação espera 250 ms', async (t) => {
    const m = montar(t);
    await m.ciclo();
    assert.equal(m.pendentes.length, 0, 'ainda na espera');
    await m.passar();
    assert.deepEqual(m.pendentes[0].corpo, { busca: '' });
    m.pendentes[0].liberar(lista('Helena'));
    await tique(); await m.ciclo();
    assert.match(texto(m.render()), /Helena/);
    await m.digitar('Mar');
    assert.equal(m.pendentes.length, 1);
    await m.digitar('Maria');
    await m.passar();
    assert.equal(m.pendentes.length, 2, 'só o último termo sai');
    assert.deepEqual(m.pendentes[1].corpo, { busca: 'Maria' });
});

test('limpeza `ativo`: a resposta de um termo antigo não pisa na do termo atual', async (t) => {
    const m = montar(t);
    await m.ciclo(); await m.passar();
    m.pendentes[0].liberar(lista()); await tique(); await m.ciclo();
    await m.digitar('Ana'); await m.passar();
    const ana = m.pendentes.at(-1)!;
    await m.digitar('Bruno'); await m.passar();
    const bruno = m.pendentes.at(-1)!;
    assert.deepEqual([ana.corpo, bruno.corpo], [{ busca: 'Ana' }, { busca: 'Bruno' }]);
    bruno.liberar(lista('Festa de Bruno')); await tique(); await m.ciclo();
    ana.liberar(lista('Festa de Ana')); await tique(); await m.ciclo();
    assert.match(texto(m.render()), /Festa de Bruno/);
    assert.doesNotMatch(texto(m.render()), /Festa de Ana/);
});

test('erro do servidor aparece com a mensagem dele, sem o termo', async (t) => {
    const m = montar(t);
    await m.ciclo(); await m.passar();
    m.pendentes[0].liberar(Response.json({ ok: false, erro: 'Atualize a página para buscar.' }, { status: 410 }));
    await tique(); await m.ciclo();
    assert.match(texto(achar(m.render(), 'p', 'Atualize a página para buscar.')), /Atualize a página/);
});

test('uma falha de contexto chega como erro, e a tela sai do carregando', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const tela = carregarComponente('components/convites/FestaParaConvite.tsx', {
        'next/link': { default: () => null }, './biblioteca.module.css': cssFalso,
        '@/lib/http/admin-fetch': { consultaAdmin: async () => { throw new Error('A empresa ou a sessão mudou. Atualizando a página.'); } },
    });
    const render = () => tela.render('default', { onEscolher() {} });
    render(); tela.efeitos(); t.mock.timers.tick(250); await tique(); await tique();
    const r = render();
    assert.match(texto(r), /A empresa ou a sessão mudou/);
    assert.doesNotMatch(texto(r), /Buscando festas/);
});
