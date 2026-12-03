import assert from 'node:assert/strict';
import test from 'node:test';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from './teste-componente.ts';
import { readFileSync } from 'node:fs';
import * as unidadesMotivo from '../../lib/assinatura/unidades-motivo.ts';

/**
 * U1 (138): "Meu plano" só ganha a linha "Unidades: X de Y" quando a consulta devolve `unidades`. Sem a chave, sem a 138 ou
 * com a tabela vazia (unidades ausente ou null) a tela é idêntica à da BASE 1dca63c6, para a Gestão e para a Equipe: a
 * referência assinatura-1dca63c6.referencia.json foi gerada renderizando, com este mesmo harness, o componente de
 * `git show 1dca63c6:components/admin/Assinatura.tsx` (cópia temporária, já apagada). Filhos null/undefined/booleanos
 * não aparecem na tela (o React não os desenha) e saem da comparação.
 * Forma canônica (01/12/2026): o elemento React muda de forma conforme NODE_ENV (desenvolvimento tem `_owner`/`_store`;
 * produção tem `ref` e não tem os dois). O build do Render roda os testes com NODE_ENV=production e este teste falhou lá.
 * Todo objeto com `type` e `props` vira só `{ type, key, props }` (key nula quando ausente), nos dois lados da comparação.
 * Ficha da plataforma: CartaoUnidades nos três casos (indisponível, sem liberação, liberada acima do plano).
 */
const serial = (arvore: unknown) => JSON.stringify(arvore, (k, v) => typeof v === 'function' ? `fn:${v.name}`
    : k === 'children' && Array.isArray(v) ? v.filter((x) => x !== null && x !== undefined && typeof x !== 'boolean')
    : v !== null && typeof v === 'object' && !Array.isArray(v) && 'type' in v && 'props' in v
        ? { type: (v as { type: unknown }).type, key: (v as { key?: unknown }).key ?? null, props: (v as { props: unknown }).props }
    : v);
const REFERENCIA_1DCA63C6 = JSON.parse(readFileSync('components/admin/assinatura-1dca63c6.referencia.json', 'utf8')) as Record<'gestao' | 'equipe', unknown>;

function dadosBase(gestao: boolean) {
    return {
        instalado: true, cobrado: true, gestao, agora: '2026-11-30T12:00:00.000Z',
        acesso: { nivel: 'COMPLETO', motivo: 'ASSINATURA', ate: null },
        assinatura: { situacao: 'ATIVA', ciclo: 'MENSAL', testeInicio: '2026-10-01T12:00:00Z', testeFim: '2026-10-15T12:00:00Z', periodoAtualFim: '2026-12-15T12:00:00Z', emAtrasoDesde: null, encerradaEm: null },
        excecoes: [], precos: null, cobranca: { disponivel: false, vinculada: false, provedorSituacao: null, sincronizadoEm: null },
        renovacao: null, ofertas: null, contratacao: null, fundador: null, vagas: null,
    };
}
async function telaAssinatura(dados: Record<string, unknown>) {
    const t = carregarComponente('components/admin/Assinatura.tsx', {
        'next/link': { default: (p: { children?: unknown }) => p.children },
        '@/lib/suporte/rota': { ROTA_AJUDA: '/ajuda' },
        '@/components/admin/admin.module.css': cssFalso, '@/components/admin/workspace.module.css': cssFalso,
        '@/lib/http/admin-fetch': { adminFetch: async () => ({ ok: true, json: async () => ({ ok: true, data: dados }) }) },
        './AvisoComercial': { dataCurta: (s: string) => s, diasAte: () => 1 },
        './ExportacaoDados': { default: function ExportacaoDados() { return null; }, ExportacaoEmpresasSuspensas: function ExportacaoEmpresasSuspensas() { return null; } },
    });
    t.render(); t.efeitos(); await tique(); await tique();
    return t.render();
}

test('Meu plano: sem unidades, unidades null (sem 138, tabela vazia, indisponível) → igual à base 1dca63c6, Gestão e Equipe', async () => {
    for (const [perfil, gestao] of [['gestao', true], ['equipe', false]] as const) {
        const base = serial(REFERENCIA_1DCA63C6[perfil]);
        assert.equal(serial(await telaAssinatura(dadosBase(gestao))), base, `${perfil}: sem a chave unidades`);
        assert.equal(serial(await telaAssinatura({ ...dadosBase(gestao), unidades: null })), base, `${perfil}: unidades null`);
        assert.doesNotMatch(base, /data-unidades/);
    }
    // A referência preserva os cartões e as ações de cada perfil: Gestão tem Exportar dados; Equipe não.
    const g = JSON.stringify(REFERENCIA_1DCA63C6.gestao); const e = JSON.stringify(REFERENCIA_1DCA63C6.equipe);
    assert.match(g, /t-exportar/); assert.match(g, /fn:ExportacaoDados/);
    assert.doesNotMatch(e, /t-exportar/); assert.doesNotMatch(e, /fn:ExportacaoDados"/);
});

test('Meu plano: com unidades mostra só "Unidades: uso de autorizadas"', async () => {
    for (const gestao of [true, false]) {
        const arvore = await telaAssinatura({ ...dadosBase(gestao), unidades: { uso: 1, autorizadas: 3, podeCriar: true, permiteCriar: true } });
        const linhas = elementos(arvore).filter((e) => e.props['data-unidades'] !== undefined);
        assert.equal(linhas.length, 1);
        assert.equal(texto(linhas[0]), 'Unidades: 1 de 3');
    }
});

type Pedido = Record<string, unknown>;
function ficha(unidades?: Record<string, unknown>) {
    const chamadas: Array<{ url: string; metodo?: string; corpo?: unknown }> = [];
    const dados = {
        empresa: { id: '00000000-0000-4000-8000-0000000000e1', codigo: 'buffet-x', nome: 'Buffet X', status: 'ATIVA', situacao: 'ATIVA', situacaoRotulo: 'Ativa',
            criadoEm: '2026-11-01', atualizadoEm: '2026-11-01', implantacaoRotulo: null, cadastro: null },
        membros: [], convites: [], atividade: [], implantacao: null, envioEmail: { configurado: true, motivo: null }, comercial: null, representacao: null, whatsapp: null, usoDisponivel: false,
        ...(unidades ? { unidades } : {}),
    };
    const nulo = () => null;
    const t = carregarComponente('components/desenvolvedor/EmpresaFicha.tsx', {
        'next/link': { default: (p: { children?: unknown }) => p.children },
        '@/components/admin/admin.module.css': cssFalso, '@/components/admin/workspace.module.css': cssFalso, './desenvolvedor.module.css': cssFalso,
        './cliente': {
            chamar: async (url: string, metodo?: string, corpo?: unknown) => { chamadas.push({ url, metodo, corpo }); return metodo === 'POST' ? { ok: false, status: 409, erro: 'A liberação mudou' } : { ok: true, data: dados }; },
            formatarData: (s: string) => s, formatarDocumento: (s: string) => s ?? '—', formatarTelefone: (s: string) => s ?? '—', rotuloAcao: (s: string) => s, textoAceite: () => 'sem aceite registrado',
        },
        './Reautenticacao': { useReautenticacao: () => ({ executar: async (op: () => Promise<unknown>, depois: (r: unknown) => Promise<void>) => depois(await op()), dialogo: null }) },
        './ComercialEmpresa': { default: nulo }, './RepresentacaoEmpresa': { default: nulo }, './SincronizarCobranca': { default: nulo }, './PendenciasCobranca': { default: nulo },
        './Empresas': { tomSituacao: () => 'ok' }, './PainelResumo': { rotuloResultado: (s: string) => s }, '@/lib/assinatura/unidades-motivo': unidadesMotivo,
    });
    const carregar = async () => { t.render('default', { id: dados.empresa.id }); t.efeitos(); await tique(); await tique(); return t.render('default', { id: dados.empresa.id }); };
    return { t, chamadas, carregar, cartao: (props: Record<string, unknown>) => t.render('CartaoUnidades', props) };
}
const BASE = { estado: 'CONTRATO', situacaoGravada: 'ATIVA', plano: 'premium', limitePlano: 3, uso: 1, acimaDoPlano: false, permiteCriar: false, liberacao: null };

test('CartaoUnidades limite do plano: Premium mostra 3; sem limite fora da isenção não leva "(isenta)"; só a ISENTA leva "(isenta)"', () => {
    const limite = (unidades: Record<string, unknown>) => {
        const valores = elementos(ficha().cartao({ unidades, ocupado: false, enviar: () => undefined })).filter((e) => e.type === 'dd').map((e) => texto(e));
        return valores[1];
    };
    assert.equal(limite(BASE), '3');
    assert.equal(limite({ ...BASE, limitePlano: null }), 'Sem limite');
    assert.equal(limite({ ...BASE, estado: 'ISENTA', plano: null, limitePlano: null }), 'Sem limite (isenta)');
    assert.equal(limite({ ...BASE, plano: 'essencial', limitePlano: 1 }), '1');
});

test('ficha: sem unidades no retorno (chave desligada ou sem 138) não há cartão; com unidades há', async () => {
    const CartaoUnidades = ficha().t.modulo.CartaoUnidades;
    const sem = await ficha().carregar();
    assert.equal(elementos(sem).some((e) => e.type === CartaoUnidades), false);
    const f = ficha(BASE);
    const com = await f.carregar();
    assert.equal(elementos(com).filter((e) => e.type === f.t.modulo.CartaoUnidades).length, 1);
});

test('CartaoUnidades INDISPONIVEL: só o aviso, sem botão', () => {
    const arvore = ficha().cartao({ unidades: { estado: 'INDISPONIVEL' }, ocupado: false, enviar: () => undefined });
    assert.equal(elementos(arvore).some((e) => e.props['data-unidades-indisponivel'] !== undefined), true);
    assert.equal(elementos(arvore).some((e) => e.type === 'button'), false);
});

test('CartaoUnidades sem liberação: Liberar… com sugestão 2 e revisão 0; sem Revogar; envia o pedido aparado', () => {
    const f = ficha();
    const pedidos: Pedido[] = [];
    const props = { unidades: BASE, ocupado: false, enviar: (p: Pedido) => pedidos.push(p) };
    let arvore = f.cartao(props);
    assert.equal(elementos(arvore).some((e) => e.props['data-unidades-revogar'] !== undefined), false);
    assert.equal(elementos(arvore).some((e) => e.props['data-unidades-acima'] !== undefined), false);
    const liberar = elementos(arvore).find((e) => e.props['data-unidades-liberar'] !== undefined)!;
    assert.equal(texto(liberar), 'Liberar…');
    (liberar.props.onClick as () => void)();
    arvore = f.cartao(props);
    const numero = elementos(arvore).find((e) => e.type === 'input' && e.props.type === 'number')!;
    assert.equal(numero.props.value, '2');
    const confirmar = achar(arvore, 'button', 'Confirmar liberação');
    assert.equal(confirmar.props.disabled, true, 'sem motivo não confirma');
    const motivo = elementos(arvore).find((e) => e.type === 'input' && e.props['data-unidades-motivo'] !== undefined)!;
    (motivo.props.onChange as (ev: unknown) => void)({ target: { value: '  abc  ' } });
    assert.equal(achar(f.cartao(props), 'button', 'Confirmar liberação').props.disabled, true, 'motivo aparado com 3 pontos não confirma');
    (elementos(f.cartao(props)).find((e) => e.type === 'input' && e.props['data-unidades-motivo'] !== undefined)!.props.onChange as (ev: unknown) => void)({ target: { value: '  duas casas  ' } });
    arvore = f.cartao(props);
    assert.equal(achar(arvore, 'button', 'Confirmar liberação').props.disabled, false);
    (elementos(arvore).find((e) => e.type === 'form')!.props.onSubmit as (ev: unknown) => void)({ preventDefault: () => undefined });
    assert.deepEqual(pedidos, [{ operacao: 'conceder', revisao: 0, motivo: 'duas casas', unidades: 2 }]);
});

test('CartaoUnidades motivo: sem maxLength UTF-16; 250 emojis chegam intactos, 251 impedem; tab e espaço Unicode nas pontas são aparados', () => {
    const f = ficha();
    const pedidos: Pedido[] = [];
    const props = { unidades: BASE, ocupado: false, enviar: (p: Pedido) => pedidos.push(p) };
    (elementos(f.cartao(props)).find((e) => e.props['data-unidades-liberar'] !== undefined)!.props.onClick as () => void)();
    const campo = () => elementos(f.cartao(props)).find((e) => e.type === 'input' && e.props['data-unidades-motivo'] !== undefined)!;
    assert.equal(campo().props.maxLength, undefined, 'maxLength mediria UTF-16 e cortaria emojis');
    const digitar = (v: string) => (campo().props.onChange as (ev: unknown) => void)({ target: { value: v } });
    const confirmar = () => achar(f.cartao(props), 'button', 'Confirmar liberação');
    const contador = () => texto(elementos(f.cartao(props)).find((e) => e.props['data-unidades-contador'] !== undefined));
    const e250 = '🎉'.repeat(250);
    digitar(e250 + '🎉');
    assert.equal(confirmar().props.disabled, true, '251 pontos de código não confirmam');
    assert.equal(contador(), '251 de 250 caracteres');
    digitar('\t　' + e250 + ' \n');
    assert.equal(confirmar().props.disabled, false);
    assert.equal(contador(), '250 de 250 caracteres');
    (elementos(f.cartao(props)).find((e) => e.type === 'form')!.props.onSubmit as (ev: unknown) => void)({ preventDefault: () => undefined });
    assert.equal(pedidos.length, 1);
    assert.equal(pedidos[0].motivo, e250, 'os 250 emojis chegam intactos e sem as bordas');
    digitar('\t\ta\t\t');
    assert.equal(confirmar().props.disabled, true, 'tabs nas pontas não contam');
});

test('CartaoUnidades liberada e acima do plano: selo, Alterar… e Revogar… com a revisão exibida', () => {
    const f = ficha();
    const pedidos: Pedido[] = [];
    const unidades = { ...BASE, plano: 'essencial', limitePlano: 1, uso: 3, acimaDoPlano: true, liberacao: { podeCriar: true, unidades: 3, revisao: 7, atualizadoEm: '2026-11-30' } };
    const props = { unidades, ocupado: false, enviar: (p: Pedido) => pedidos.push(p) };
    let arvore = f.cartao(props);
    assert.equal(elementos(arvore).filter((e) => e.props['data-unidades-acima'] !== undefined).length, 1);
    assert.equal(texto(elementos(arvore).find((e) => e.props['data-unidades-liberar'] !== undefined)), 'Alterar…');
    (elementos(arvore).find((e) => e.props['data-unidades-revogar'] !== undefined)!.props.onClick as () => void)();
    arvore = f.cartao(props);
    assert.equal(elementos(arvore).some((e) => e.type === 'input' && e.props.type === 'number'), false, 'revogar não pede número');
    (elementos(arvore).find((e) => e.type === 'input' && e.props['data-unidades-motivo'] !== undefined)!.props.onChange as (ev: unknown) => void)({ target: { value: 'fechou a casa' } });
    arvore = f.cartao(props);
    (elementos(arvore).find((e) => e.type === 'form')!.props.onSubmit as (ev: unknown) => void)({ preventDefault: () => undefined });
    assert.deepEqual(pedidos, [{ operacao: 'revogar', revisao: 7, motivo: 'fechou a casa' }]);
});

test('[r3 P2] ficha atualizada entre abrir e enviar: o formulário guarda a revisão, fica desatualizado e não envia a revisão nova com valores antigos', () => {
    for (const operacao of ['conceder', 'revogar'] as const) {
        const f = ficha();
        const pedidos: Pedido[] = [];
        const enviar = (p: Pedido) => pedidos.push(p);
        const liberada = (revisao: number, n: number) => ({ ...BASE, permiteCriar: true, liberacao: { podeCriar: true, unidades: n, revisao, atualizadoEm: '2026-11-30' } });
        const acao = operacao === 'conceder' ? 'data-unidades-liberar' : 'data-unidades-revogar';
        const rotulo = operacao === 'conceder' ? 'Confirmar liberação' : 'Confirmar revogação';
        // Abre com a revisão 4 e digita o motivo.
        (elementos(f.cartao({ unidades: liberada(4, 3), ocupado: false, enviar })).find((e) => e.props[acao] !== undefined)!.props.onClick as () => void)();
        (elementos(f.cartao({ unidades: liberada(4, 3), ocupado: false, enviar })).find((e) => e.props['data-unidades-motivo'] !== undefined)!.props.onChange as (ev: unknown) => void)({ target: { value: 'motivo digitado antes' } });
        assert.equal(achar(f.cartao({ unidades: liberada(4, 3), ocupado: false, enviar }), 'button', rotulo).props.disabled, false);
        // Outra ação recarrega a ficha: revisão 5 (5 unidades). O formulário continua aberto com os valores digitados.
        const nova = { unidades: liberada(5, 5), ocupado: false, enviar };
        let arvore = f.cartao(nova);
        const aviso = elementos(arvore).find((e) => e.props['data-unidades-desatualizado'] !== undefined);
        assert.ok(aviso, `${operacao}: aviso de formulário desatualizado`);
        assert.match(texto(aviso), /revisão 4 → 5/);
        assert.equal(achar(arvore, 'button', rotulo).props.disabled, true, `${operacao}: confirmar bloqueado`);
        // Mesmo forçando o envio (Enter no campo), nada sai.
        (elementos(arvore).find((e) => e.type === 'form')!.props.onSubmit as (ev: unknown) => void)({ preventDefault: () => undefined });
        assert.equal(pedidos.length, 0, `${operacao}: nenhum pedido com a revisão nova e os valores antigos`);
        // O operador confere: a revisão do formulário passa a ser a atual e o envio leva a 5.
        (elementos(arvore).find((e) => e.props['data-unidades-conferir'] !== undefined)!.props.onClick as () => void)();
        arvore = f.cartao(nova);
        assert.equal(elementos(arvore).some((e) => e.props['data-unidades-desatualizado'] !== undefined), false);
        assert.equal(achar(arvore, 'button', rotulo).props.disabled, false);
        (elementos(arvore).find((e) => e.type === 'form')!.props.onSubmit as (ev: unknown) => void)({ preventDefault: () => undefined });
        assert.equal(pedidos.length, 1);
        assert.equal(pedidos[0].revisao, 5);
        assert.equal(pedidos[0].motivo, 'motivo digitado antes');
    }
    // Sem recarga no meio, o pedido leva a revisão guardada na abertura (a mesma exibida).
    const f = ficha();
    const pedidos: Pedido[] = [];
    const props = { unidades: { ...BASE, liberacao: { podeCriar: true, unidades: 2, revisao: 9, atualizadoEm: '2026-11-30' } }, ocupado: false, enviar: (p: Pedido) => pedidos.push(p) };
    (elementos(f.cartao(props)).find((e) => e.props['data-unidades-liberar'] !== undefined)!.props.onClick as () => void)();
    (elementos(f.cartao(props)).find((e) => e.props['data-unidades-motivo'] !== undefined)!.props.onChange as (ev: unknown) => void)({ target: { value: 'sem recarga' } });
    (elementos(f.cartao(props)).find((e) => e.type === 'form')!.props.onSubmit as (ev: unknown) => void)({ preventDefault: () => undefined });
    assert.deepEqual(pedidos, [{ operacao: 'conceder', revisao: 9, motivo: 'sem recarga', unidades: 2 }]);
});

test('[r3 P3] ficha: "Liberação gravada" (pode_criar) separada de "Pode criar outra agora" (permiteCriar do resolvedor)', () => {
    const ler = (unidades: Record<string, unknown>) => {
        const arvore = ficha().cartao({ unidades, ocupado: false, enviar: () => undefined });
        const campo = (a: string) => texto(elementos(arvore).find((e) => e.props[a] !== undefined));
        return [campo('data-unidades-gravada'), campo('data-unidades-permite-criar')];
    };
    const lib = (podeCriar: boolean) => ({ podeCriar, unidades: 2, revisao: 3, atualizadoEm: '2026-11-30' });
    // Teste vencido com concessão anterior ativa: gravada, mas não pode criar agora.
    assert.deepEqual(ler({ ...BASE, estado: 'TESTE_VENCIDO', liberacao: lib(true), permiteCriar: false }), ['Liberada', 'Não']);
    // Todas as autorizadas em uso: gravada, mas não pode criar outra.
    assert.deepEqual(ler({ ...BASE, uso: 2, liberacao: lib(true), permiteCriar: false }), ['Liberada', 'Não']);
    assert.deepEqual(ler({ ...BASE, uso: 1, liberacao: lib(true), permiteCriar: true }), ['Liberada', 'Sim']);
    assert.deepEqual(ler({ ...BASE, liberacao: lib(false), permiteCriar: false }), ['Revogada', 'Não']);
    assert.deepEqual(ler({ ...BASE, liberacao: null, permiteCriar: true }), ['Sem liberação', 'Sim']);
});

test('ficha: enviar pelo cartão faz POST acao unidades e recarrega a ficha depois do 409', async () => {
    const f = ficha(BASE);
    const arvore = await f.carregar();
    const cartao = elementos(arvore).find((e) => e.type === f.t.modulo.CartaoUnidades)!;
    const retornos: unknown[] = [];
    const getsAntes = f.chamadas.filter((c) => c.metodo !== 'POST').length;
    (cartao.props.enviar as (p: Pedido, r: (x: unknown) => void) => void)({ operacao: 'conceder', revisao: 0, motivo: 'duas casas', unidades: 2 }, (r) => retornos.push(r));
    await tique(); await tique(); await tique();
    const post = f.chamadas.find((c) => c.metodo === 'POST')!;
    assert.deepEqual(post.corpo, { acao: 'unidades', dados: { operacao: 'conceder', revisao: 0, motivo: 'duas casas', unidades: 2 } });
    assert.deepEqual(retornos, [{ tipo: 'erro', texto: 'A liberação mudou' }]);
    assert.ok(f.chamadas.filter((c) => c.metodo !== 'POST').length > getsAntes, 'recarregou depois do 409');
});
