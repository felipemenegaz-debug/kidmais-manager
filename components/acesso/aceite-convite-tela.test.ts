import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarComponente, cssFalso, elementos, texto, tique } from '../admin/teste-componente.ts';

/**
 * Tela do convite da Gestão (149, Astra r2 P1): a marcação da caixa vale só para o selo do que estava na tela. Depois
 * de um 409 o formulário antigo sai da tela durante a recarga (nada pode ser marcado sobre ele) e o conteúdo novo
 * chega com a caixa desmarcada e o botão desligado.
 */
type Resposta = { ok: true; data: unknown } | { ok: false; erro: string; status: number };
const aceite = (selo: string, razaoSocial: string) => ({
    situacao: 'PENDENTE', empresa: 'Buffet Sintético', email: 'r***@example.invalid', nivel: 'Gestão', contaExistente: true,
    aceiteEmpresa: { razaoSocial, documento: { rotulo: 'CNPJ', texto: '11.222.333/0001-81' }, bloqueio: null, selo, termos: { versao: 't1' }, privacidade: { versao: 'p1' } },
});

function montar(respostas: Resposta[]) {
    const chamadas: Array<{ acao: string; dados: Record<string, unknown> }> = [];
    const t = carregarComponente('app/acesso/convite/page.tsx', {
        'next/link': { default: (p: { children?: unknown }) => p.children },
        '@/components/admin/admin.module.css': cssFalso,
        '@/components/acesso/token': {
            useTokenDoFragmento: () => 'T'.repeat(43),
            postarPublico: async (_url: string, corpo: { acao: string; dados: Record<string, unknown> }) => { chamadas.push(corpo); return respostas.shift()!; },
        },
    });
    const render = () => t.render('default');
    return { t, render, chamadas };
}
const caixa = (arvore: unknown) => elementos(arvore).find((e) => e.type === 'input' && e.props.type === 'checkbox');
const senha = (arvore: unknown) => elementos(arvore).find((e) => e.type === 'input' && e.props.type === 'password')!;
const botao = (arvore: unknown) => elementos(arvore).find((e) => e.type === 'button')!;
const form = (arvore: unknown) => elementos(arvore).find((e) => e.type === 'form');

test('409 depois de marcar: o formulário antigo some na recarga e o conteúdo novo chega desmarcado', async () => {
    const m = montar([
        { ok: true, data: aceite('selo-1', 'Buffet Antigo Ltda') },
        { ok: false, erro: 'Os dados da empresa ou os textos legais mudaram desde que você abriu o convite.', status: 409 },
        { ok: true, data: aceite('selo-2', 'Buffet Novo Ltda') },
    ]);
    m.render(); m.t.efeitos(); await tique();
    let a = m.render();
    (senha(a).props.onChange as (e: unknown) => void)({ target: { value: 'senha-sintetica' } });
    (caixa(m.render())!.props.onChange as (e: unknown) => void)({ target: { checked: true } });
    a = m.render();
    assert.equal(caixa(a)!.props.checked, true);
    assert.equal(botao(a).props.disabled, false);
    await (form(a)!.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
    assert.equal(m.chamadas[1].dados.seloAceite, 'selo-1');
    assert.equal(m.chamadas[1].dados.aceiteEmpresa, true);

    // Durante a recarga não há formulário nem caixa: só o aviso.
    a = m.render();
    assert.equal(form(a), undefined);
    assert.equal(caixa(a), undefined);
    assert.match(texto(a), /mudaram desde que você abriu/);

    m.t.efeitos(); await tique();
    a = m.render();
    assert.match(texto(a), /Buffet Novo Ltda/);
    assert.equal(caixa(a)!.props.checked, false, 'conteúdo novo chega desmarcado');
    assert.equal(botao(a).props.disabled, true);
    assert.match(texto(a), /mudaram desde que você abriu/, 'o aviso continua visível');
});

test('exigência surgiu depois de abrir a tela (Astra r3): o 409 sem caixa na tela recarrega e mostra a caixa desmarcada', async () => {
    const semExigencia = { situacao: 'PENDENTE', empresa: 'Buffet Sintético', email: 'r***@example.invalid', nivel: 'Gestão', contaExistente: true };
    const m = montar([
        { ok: true, data: semExigencia },
        { ok: false, erro: 'As condições deste convite mudaram desde que você abriu a página. Recarregue a página e confira as informações.', status: 409 },
        { ok: true, data: aceite('selo-3', 'Buffet Sintético Ltda') },
    ]);
    m.render(); m.t.efeitos(); await tique();
    let a = m.render();
    assert.equal(caixa(a), undefined, 'tela aberta sem exigência');
    (senha(a).props.onChange as (e: unknown) => void)({ target: { value: 'senha-sintetica' } });
    a = m.render();
    await (form(a)!.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
    assert.equal(m.chamadas[1].dados.seloAceite, undefined);

    a = m.render();
    assert.equal(form(a), undefined, 'durante a recarga não há formulário');
    assert.match(texto(a), /Recarregue a página/);

    m.t.efeitos(); await tique();
    a = m.render();
    assert.equal(m.chamadas.length, 3, 'recarregou a consulta');
    assert.equal(caixa(a)!.props.checked, false, 'a caixa agora aparece, desmarcada');
    assert.equal(botao(a).props.disabled, true);
});
