import assert from 'node:assert/strict';
import test from 'node:test';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from '../admin/teste-componente.ts';

/**
 * Painel do desenvolvedor: com termo, POST de consulta; sem termo, o GET de hoje. A chave em memória comanda o efeito e o
 * "carregando"; o descarte de resposta invertida é o cleanup `vivo`. Tudo com dados sintéticos.
 */
type Pendente = { rota: string; corpo?: Record<string, unknown>; liberar(r: unknown): void };
type Lista = { itens: unknown[]; total: number; porPagina: number; contagem: Record<string, number> };
const lista = (nome: string, total = 60): Lista => ({
    total, porPagina: 25, contagem: {},
    itens: [{
        id: nome, nome, codigo: 'c', status: 'ATIVA', situacao: 'ATIVA', situacaoRotulo: 'Ativa', implantacao: null, implantacaoRotulo: null, responsavelNome: null, email: null, membrosAtivos: 0, convitesPendentes: 0,
        criadoEm: null, comercial: {}, nomeEmpresarial: null, responsavel: null, telefone: null, statusRotulo: 'Aberta', atualizadaEm: null,
    }],
});
const ok = (l: Lista) => ({ ok: true, data: l });

const TELAS = [
    { arquivo: 'components/desenvolvedor/Empresas.tsx', rota: '/api/desenvolvedor/empresas', filtro: 'situacao', padrao: 'TODAS', outro: /^Ativas/, valorOutro: 'ATIVA' },
    { arquivo: 'components/desenvolvedor/Interessadas.tsx', rota: '/api/desenvolvedor/interessadas', filtro: 'status', padrao: 'ABERTAS', outro: /^Descartadas/, valorOutro: 'DESCARTADA' },
];

function montar(arquivo: string) {
    const pendentes: Pendente[] = [];
    const pedir = (rota: string, corpo?: Record<string, unknown>) => new Promise((liberar) => { pendentes.push({ rota, corpo, liberar }); });
    const tela = carregarComponente(arquivo, {
        'next/link': { default: () => null },
        'next/navigation': { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push() {} }) },
        '@/components/admin/admin.module.css': cssFalso, '@/components/admin/workspace.module.css': cssFalso, './desenvolvedor.module.css': cssFalso,
        './cliente': { chamar: (u: string) => pedir(u), consultar: (u: string, c: Record<string, unknown>) => pedir(u, c), formatarData: () => '—', formatarTelefone: () => '—' },
        './ComercialEmpresa': { rotuloComercial: () => '—' },
        './InteressadaForm': { default: () => null, camposVazios: {}, corpoInteressada: () => ({}) },
    });
    const render = () => tela.render();
    const ciclo = async () => { render(); tela.efeitos(); await tique(); await tique(); return render(); };
    const buscar = async (termo: string) => {
        (elementos(render()).find((e) => e.type === 'input')!.props.onChange as (e: unknown) => void)({ target: { value: termo } });
        (elementos(render()).find((e) => e.type === 'form')!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
        return ciclo();
    };
    const clicar = async (rotulo: string | RegExp) => { (achar(render(), 'button', rotulo).props.onClick as () => void)(); return ciclo(); };
    const responder = async (p: Pendente, l: Lista) => { p.liberar(ok(l)); await tique(); return ciclo(); };
    const ocupado = () => elementos(render()).find((e) => e.props['aria-busy'] !== undefined)?.props['aria-busy'];
    return { pendentes, render, ciclo, buscar, clicar, responder, ocupado };
}

for (const t of TELAS) {
    test(`${t.rota}: sem termo vai o GET de hoje; com termo, POST com os mesmos primitivos e nada na URL`, async () => {
        const m = montar(t.arquivo);
        await m.ciclo();
        assert.deepEqual(m.pendentes.map((p) => [p.rota, p.corpo]), [[`${t.rota}?${t.filtro}=${t.padrao}&pagina=1`, undefined]]);
        await m.responder(m.pendentes[0], lista('Inicial'));
        await m.buscar('  Maria  ');
        const p = m.pendentes.at(-1)!;
        assert.equal(p.rota, `${t.rota}/consulta`);
        assert.deepEqual(p.corpo, { [t.filtro]: t.padrao, pagina: 1, busca: 'Maria' });
        assert.ok(m.pendentes.every((x) => !x.rota.includes('Maria') && !x.rota.includes('busca')), 'o termo nunca vai em URL');
    });

    test(`${t.rota}: A→B→A pede de novo; a resposta atrasada de B é descartada e o carregando acompanha a chave`, async () => {
        const m = montar(t.arquivo);
        await m.ciclo();
        await m.responder(m.pendentes[0], lista('Inicial'));
        await m.buscar('Ana');
        const a = m.pendentes.at(-1)!;
        await m.responder(a, lista('Resultado Ana'));
        assert.equal(m.ocupado(), false);
        await m.buscar('Bruno');
        const b = m.pendentes.at(-1)!;
        assert.equal(m.ocupado(), true, 'B carrega');
        assert.match(texto(m.render()), /Resultado Ana/, 'a tela pode conservar dados enquanto carrega');
        const antes = m.pendentes.length;
        await m.buscar('Ana');
        assert.equal(m.pendentes.length, antes + 1, 'voltar a A refaz o pedido');
        const a2 = m.pendentes.at(-1)!;
        assert.equal(m.ocupado(), false, 'como hoje: a chave de A já tinha carregado, e a tela conserva esses dados enquanto refaz');
        await m.responder(b, lista('Atrasada Bruno'));
        assert.doesNotMatch(texto(m.render()), /Atrasada Bruno/);
        await m.responder(a2, lista('Segunda Ana'));
        assert.match(texto(m.render()), /Segunda Ana/);
        assert.equal(m.ocupado(), false);
    });

    test(`${t.rota}: busca→limpar→busca pede de novo e limpar volta ao GET`, async () => {
        const m = montar(t.arquivo);
        await m.ciclo();
        await m.responder(m.pendentes[0], lista('Inicial'));
        await m.buscar('Ana');
        await m.responder(m.pendentes.at(-1)!, lista('Resultado Ana'));
        await m.clicar('Limpar');
        assert.equal(m.pendentes.at(-1)!.rota, `${t.rota}?${t.filtro}=${t.padrao}&pagina=1`);
        await m.responder(m.pendentes.at(-1)!, lista('Sem busca'));
        await m.buscar('Ana');
        assert.equal(m.pendentes.at(-1)!.rota, `${t.rota}/consulta`);
        assert.deepEqual(m.pendentes.at(-1)!.corpo, { [t.filtro]: t.padrao, pagina: 1, busca: 'Ana' });
    });

    test(`${t.rota}: filtro trocado com página pendente descarta a página e pede a primeira do filtro novo`, async () => {
        const m = montar(t.arquivo);
        await m.ciclo();
        await m.responder(m.pendentes[0], lista('Inicial'));
        await m.buscar('Ana');
        await m.responder(m.pendentes.at(-1)!, lista('Página 1'));
        await m.clicar('Próxima');
        const pagina2 = m.pendentes.at(-1)!;
        assert.deepEqual(pagina2.corpo, { [t.filtro]: t.padrao, pagina: 2, busca: 'Ana' });
        await m.clicar(t.outro);
        const filtro = m.pendentes.at(-1)!;
        assert.deepEqual(filtro.corpo, { [t.filtro]: t.valorOutro, pagina: 1, busca: 'Ana' });
        await m.responder(filtro, lista('Filtro novo'));
        await m.responder(pagina2, lista('Página 2 atrasada'));
        assert.doesNotMatch(texto(m.render()), /Página 2 atrasada/);
        assert.match(texto(m.render()), /Filtro novo/);
        assert.equal(m.ocupado(), false);
    });

    test(`${t.rota}: erro do servidor aparece e encerra o carregando`, async () => {
        const m = montar(t.arquivo);
        await m.ciclo();
        await m.responder(m.pendentes[0], lista('Inicial'));
        await m.buscar('Ana');
        m.pendentes.at(-1)!.liberar({ ok: false, erro: 'Dados inválidos.', codigo: 'DADOS_INVALIDOS', detalhes: null, status: 400 });
        await tique(); await m.ciclo();
        assert.match(texto(achar(m.render(), 'p', 'Dados inválidos.')), /Dados inválidos\./);
        assert.equal(m.ocupado(), false);
    });
}
