import assert from 'node:assert/strict';
import test from 'node:test';
import { achar, carregarComponente, cssFalso, tique } from '../admin/teste-componente.ts';

/** A URL da aba do cliente só leva a aba: o resto de uma query antiga não passa adiante. Dados sintéticos. */
const DETALHE = {
    cliente: { id: 'c1', whatsapp: '', telefone: '', email: null }, redirecionadoDeClienteMesclado: null, aniversariantes: [], responsaveis: [],
    cadastro: { completoParaContrato: true, camposFaltantes: [] },
};

function montar(query: string) {
    const trocas: string[] = [];
    const nulo = { default: () => null };
    const tela = carregarComponente('components/clientes/ClienteProfile.tsx', {
        'next/link': { default: 'a' },
        'next/navigation': { useRouter: () => ({ replace: (u: string) => trocas.push(u) }), useSearchParams: () => new URLSearchParams(query) },
        '@/lib/clientes/api-client': { obterClienteApi: async () => DETALHE, atualizarAniversarianteApi() {}, cadastrarAniversarianteApi() {} },
        '@/lib/clientes/utils': { calcularIdade: () => 0, documentoExibicaoCliente: () => ({ rotulo: 'CPF', valor: '' }), formatData: () => '', formatTelefone: () => '', nomeExibicaoCliente: () => '' },
        './ContratosImportadosDoCliente': nulo, './ClienteLixeira': nulo, '@/components/festas/Contratacoes': nulo,
        '@/components/admin/marketing/OrigemPainel': nulo, '@/components/layout/KidmaisBrand': nulo, './Clientes.module.css': cssFalso,
    });
    return { trocas, render: () => tela.render('default', { clienteId: 'c1' }), efeitos: () => tela.efeitos() };
}

async function abrirAba(query: string, rotulo: RegExp) {
    const m = montar(query);
    m.render(); m.efeitos(); await tique(); await tique(); await tique();
    m.render(); m.efeitos(); await tique();
    (achar(m.render(), 'button', rotulo).props.onClick as () => void)();
    return m.trocas;
}

test('aba nova: só tab, sem o resto da query', async () => {
    assert.deepEqual(await abrirAba('nome=MARIA_SINTETICA&busca=MARIA_SINTETICA&tab=eventos', /Respons/), ['/clientes/c1?tab=responsaveis']);
});

test('aba resumo: URL sem query, mesmo com query antiga', async () => {
    assert.deepEqual(await abrirAba('nome=MARIA_SINTETICA&tab=eventos', /Resumo/), ['/clientes/c1']);
});
