/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { carregarModulo, executorFalso } from '../acessos/teste-carregador.ts';
import type { DbExecutor } from '../db/contracts';
import {
    aplicarPromocao, lerRegrasPagamento, percentualDaForma, regraConferidaNaCriacao, regraNaCondicao, regraNaRevisao,
    REGRAS_LEGADAS, REGRAS_NEUTRAS, RegrasPagamentoMudaramError, type PromocaoPagamento,
} from './regras-pagamento.ts';
import { calcularTotalPagamento, descontoPagamento, rotuloCartao } from '../../components/fechamento/calculos.ts';

/**
 * Promoções de pagamento (migration 153, Felipe 07/12/2026). Prova sem banco: substituição (não soma), cartão com
 * desconto, nome gravado na condição, 409 quando a promoção começa ou termina com o cliente na tela, revisão que mantém
 * a promoção, validação do admin e Gestão no servidor. Banco de verdade: promocoes-pagamento-153.postgres.test.ts.
 */
const m = carregarModulo('lib/comercial/promocoes-pagamento-admin.ts', { 'lib/db/postgres': { withTransaction() { throw new Error('sem banco'); } } }) as any;
const ler = (f: string) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const codigo = (f: string) => ler(f).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const EMPRESA = 'aaaaaaaa-0000-4000-8000-00000000000a';
const ID = 'bbbbbbbb-0000-4000-8000-00000000000b';
const BLACK: PromocaoPagamento = { id: ID, nome: 'Black Friday', inicio: '2026-11-27', fim: '2026-11-30', pixAvistaPercentual: 15, pixParceladoPercentual: 0, cartaoPercentual: 5 };
const NORMAIS = { pixAvistaPercentual: 10, pixParceladoPercentual: 3, cartaoRotulo: 'Cielo', descontoDiaUtil: true };
const codigoDe = async (f: () => unknown) => { try { await f(); } catch (e: any) { return { code: e.code, status: e.httpStatus ?? e.status, msg: e.message }; } return null; };

function banco(promocao: Record<string, unknown> | null, { com153 = true, linha077 = true } = {}) {
    return executorFalso([
        [/to_regclass\('public\.empresa_regras_pagamento'\)/, () => [{ ok: true }]],
        [/to_regclass\('public\.empresa_promocoes_pagamento'\)/, () => [{ ok: com153 }]],
        [/FROM public\.empresa_regras_pagamento WHERE empresa_id = \$1::uuid/, () => linha077 ? [{ pix_avista_percentual: 10, pix_parcelado_percentual: 3, cartao_rotulo: 'Cielo', desconto_dia_util: true }] : []],
        [/FROM public\.empresa_promocoes_pagamento\s+WHERE empresa_id = \$1::uuid AND ativa AND \(now\(\) AT TIME ZONE 'America\/Sao_Paulo'\)::date BETWEEN inicio AND fim/,
            (p) => promocao && p[0] === EMPRESA ? [promocao] : []],
    ]) as unknown as DbExecutor & { executados: Array<{ sql: string; params: unknown[] }> };
}
const LINHA_BLACK = { id: ID, nome: 'Black Friday', inicio: '2026-11-27', fim: '2026-11-30', pix_avista_percentual: 15, pix_parcelado_percentual: 0, cartao_percentual: 5 };

test('aplicarPromocao substitui os três percentuais (não soma), inclusive para baixo; rótulo e selo ficam', () => {
    const r = aplicarPromocao(NORMAIS, BLACK);
    assert.deepEqual(r, { ...NORMAIS, pixAvistaPercentual: 15, pixParceladoPercentual: 0, cartaoPercentual: 5, promocao: { id: ID, nome: 'Black Friday', inicio: '2026-11-27', fim: '2026-11-30' } });
    assert.equal(percentualDaForma(r, 'PIX_AVISTA'), 15, '15, não 10 + 15');
    assert.equal(percentualDaForma(r, 'PIX_PARCELADO'), 0, 'para baixo: a promoção zera o parcelado');
    assert.equal(percentualDaForma(r, 'CARTAO_CIELO'), 5);
    assert.equal(aplicarPromocao(NORMAIS, null), NORMAIS, 'sem promoção: o mesmo objeto');
    assert.equal(percentualDaForma(NORMAIS, 'CARTAO_CIELO'), 0, 'sem promoção o cartão segue 0%');
    assert.equal(percentualDaForma(REGRAS_LEGADAS, 'CARTAO_CIELO'), 0);
});

test('lerRegrasPagamento: promoção vigente pelo dia de São Paulo; sem a 153 ou sem promoção, igual ao de hoje', async () => {
    const com = banco(LINHA_BLACK);
    assert.deepEqual(await lerRegrasPagamento(com, EMPRESA), aplicarPromocao(NORMAIS, BLACK));
    assert.ok(com.executados.some((e) => /now\(\) AT TIME ZONE 'America\/Sao_Paulo'/.test(e.sql)), 'a data vem do banco, no fuso de São Paulo');
    assert.deepEqual(await lerRegrasPagamento(banco(null), EMPRESA), NORMAIS);
    assert.deepEqual(await lerRegrasPagamento(banco(LINHA_BLACK, { com153: false }), EMPRESA), NORMAIS, 'sem a 153: nada muda');
    // Empresa sem linha na 077: a promoção vale sobre as neutras.
    assert.deepEqual(await lerRegrasPagamento(banco(LINHA_BLACK, { linha077: false }), EMPRESA), aplicarPromocao(REGRAS_NEUTRAS, BLACK));
    // Sem a 077: legado (null) e a promoção nem é consultada.
    const sem077 = executorFalso([[/to_regclass\('public\.empresa_regras_pagamento'\)/, () => [{ ok: false }]]]) as unknown as DbExecutor & { executados: any[] };
    assert.equal(await lerRegrasPagamento(sem077, EMPRESA), null);
    assert.ok(!sem077.executados.some((e: any) => /empresa_promocoes_pagamento/.test(e.sql)));
});

test('condição nova grava o percentual e o nome da promoção; sem promoção, só o percentual (igual a antes)', async () => {
    assert.deepEqual(await regraNaCondicao(banco(LINHA_BLACK), EMPRESA, 'PIX_AVISTA'), { descontoPercentual: 15, promocao: { id: ID, nome: 'Black Friday' } });
    assert.deepEqual(await regraNaCondicao(banco(LINHA_BLACK), EMPRESA, 'CARTAO_CIELO'), { descontoPercentual: 5, promocao: { id: ID, nome: 'Black Friday' } });
    assert.deepEqual(await regraNaCondicao(banco(null), EMPRESA, 'PIX_AVISTA'), { descontoPercentual: 10 });
    assert.deepEqual(await regraConferidaNaCriacao(banco(LINHA_BLACK), EMPRESA, 'PIX_AVISTA', 15), { descontoPercentual: 15, promocao: { id: ID, nome: 'Black Friday' } });
});

test('409: cliente viu 10% e a promoção diz 15% (começou com ele na tela); viu 15% e ela terminou', async () => {
    await assert.rejects(regraConferidaNaCriacao(banco(LINHA_BLACK), EMPRESA, 'PIX_AVISTA', 10), (e: any) => {
        assert.ok(e instanceof RegrasPagamentoMudaramError);
        assert.equal(e.vigente, 15);
        assert.equal(e.regras.promocao?.nome, 'Black Friday', 'as regras devolvidas já trazem a promoção');
        return true;
    });
    await assert.rejects(regraConferidaNaCriacao(banco(null), EMPRESA, 'PIX_AVISTA', 15), (e: any) => e instanceof RegrasPagamentoMudaramError && e.vigente === 10);
    await assert.rejects(regraConferidaNaCriacao(banco(LINHA_BLACK), EMPRESA, 'CARTAO_CIELO', 0), (e: any) => e.vigente === 5);
});

test('revisão: mesma forma mantém percentual e promoção depois que ela termina; forma nova usa a regra vigente', async () => {
    const gravada = { forma: 'PIX_AVISTA', descontoPercentual: 15, promocao: { id: ID, nome: 'Black Friday' } };
    assert.deepEqual(await regraNaRevisao(banco(null), EMPRESA, 'PIX_AVISTA', gravada), { descontoPercentual: 15, promocao: { id: ID, nome: 'Black Friday' } });
    assert.deepEqual(await regraNaRevisao(banco(null), EMPRESA, 'CARTAO_CIELO', gravada), { descontoPercentual: 0 }, 'forma nova sem promoção vigente');
    assert.deepEqual(await regraNaRevisao(banco(LINHA_BLACK), EMPRESA, 'CARTAO_CIELO', { forma: 'PIX_AVISTA', descontoPercentual: 10 }),
        { descontoPercentual: 5, promocao: { id: ID, nome: 'Black Friday' } });
    assert.deepEqual(await regraNaRevisao(banco(null), EMPRESA, 'PIX_AVISTA', { forma: 'PIX_AVISTA', descontoPercentual: 10 }), { descontoPercentual: 10 }, 'sem promoção: igual a antes');
});

test('tela do cliente: card do cartão com desconto e rótulo na promoção; sem ela, cartão cheio com o rótulo de hoje', () => {
    const promo = aplicarPromocao(NORMAIS, BLACK);
    assert.equal(descontoPagamento('cartao_cielo', promo), 0.05);
    assert.equal(calcularTotalPagamento(5000, 'cartao_cielo', promo).total, 4750);
    assert.equal(calcularTotalPagamento(5000, 'pix_avista', promo).total, 4250, '15% e não 25%');
    assert.equal(rotuloCartao(promo), 'Cielo · 5% de desconto');
    assert.equal(descontoPagamento('cartao_cielo', NORMAIS), 0);
    assert.equal(calcularTotalPagamento(5000, 'cartao_cielo', NORMAIS).total, 5000);
    assert.equal(rotuloCartao(NORMAIS), 'Cielo');
    assert.equal(descontoPagamento('', promo), 0);
    const wizard = ler('components/fechamento/FechamentoWizard.tsx');
    assert.match(wizard, /pagamento\.cartaoPercentual \?\? 0/, 'o cartão envia o percentual que o cliente viu');
    assert.match(wizard, /\{pagamento\.promocao && \(\s*<p className=\{styles\.promoBadge\} role="status">\s*<strong>\{pagamento\.promocao\.nome\}<\/strong>/);
    assert.match(wizard, /calcularTotalPagamento\(valorInformado, ?"cartao_cielo", ?pagamento\)\.total/);
});

test('admin: validação fechada (nome, datas, 0 a 50%, pelo menos um desconto, até 366 dias); id de fora do formato = 404', async () => {
    assert.equal(m.TETO_PROMOCAO_PERCENTUAL, 50);
    assert.equal(m.MAX_DIAS_PROMOCAO, 366);
    const ok = { acao: 'criar', nome: '  Black   Friday ', inicio: '2026-11-27', fim: '2026-11-30', pixAvistaPercentual: 15, pixParceladoPercentual: 0, cartaoPercentual: '5' };
    assert.deepEqual(m.validarPedidoPromocao(ok), { acao: 'criar', nome: 'Black Friday', inicio: '2026-11-27', fim: '2026-11-30', pixAvistaPercentual: 15, pixParceladoPercentual: 0, cartaoPercentual: 5 });
    const casos: Array<[Record<string, unknown>, string]> = [
        [{ ...ok, empresaId: EMPRESA }, 'DADOS_INVALIDOS'],
        [{ ...ok, acao: 'apagar' }, 'DADOS_INVALIDOS'],
        [{ ...ok, id: ID }, 'DADOS_INVALIDOS'],
        [{ ...ok, nome: 'BF' }, 'NOME_INVALIDO'],
        [{ ...ok, nome: 'x'.repeat(81) }, 'NOME_INVALIDO'],
        // Astra r1 P3: conta pontos de código, como o char_length do CHECK ("🎉A" tem 2, não 3).
        [{ ...ok, nome: '🎉A' }, 'NOME_INVALIDO'],
        [{ ...ok, nome: '🎉'.repeat(81) }, 'NOME_INVALIDO'],
        // Astra r2 P3: controle (U+0000 o PostgreSQL recusa em text) é 400, não erro de servidor.
        [{ ...ok, nome: 'AB\u0000C' }, 'NOME_INVALIDO'],
        [{ ...ok, nome: 'Black\u0007Friday' }, 'NOME_INVALIDO'],
        [{ ...ok, inicio: '2026-02-30' }, 'DATA_INVALIDA'],
        [{ ...ok, fim: '2026-11-26' }, 'PERIODO_INVALIDO'],
        [{ ...ok, fim: '2027-11-28' }, 'PERIODO_INVALIDO'],
        [{ ...ok, pixAvistaPercentual: 51 }, 'DESCONTO_ACIMA_DO_TETO'],
        [{ ...ok, cartaoPercentual: 2.5 }, 'DESCONTO_INVALIDO'],
        [{ ...ok, pixParceladoPercentual: -1 }, 'DESCONTO_INVALIDO'],
        [{ ...ok, pixAvistaPercentual: 0, cartaoPercentual: 0 }, 'DESCONTO_INVALIDO'],
        [{ acao: 'desativar', id: 'nao-uuid', versao: 'v' }, 'PROMOCAO_NAO_ENCONTRADA'],
        [{ acao: 'desativar', id: ID, versao: '' }, 'DADOS_INVALIDOS'],
        [{ acao: 'desativar', id: ID, versao: 'v', nome: 'x' }, 'DADOS_INVALIDOS'],
    ];
    for (const [pedido, esperado] of casos) assert.equal((await codigoDe(() => m.validarPedidoPromocao(pedido)))?.code, esperado, JSON.stringify(pedido));
    assert.equal(m.validarPedidoPromocao({ ...ok, fim: '2027-11-27' }).fim, '2027-11-27', '366 dias cabem');
    assert.equal(m.tamanhoDoNome('🎉A'), 2);
    assert.equal(m.validarPedidoPromocao({ ...ok, nome: '🎉'.repeat(80) }).nome, '🎉'.repeat(80), '80 emojis cabem');
    // A tela conta igual ao servidor e o campo HTML não corta antes (maxLength conta unidades UTF-16).
    const tela = codigo('components/admin/PromocoesPagamento.tsx');
    // Comparação literal (Astra r2 P3: a regex anterior tinha `||` sem escape e casava qualquer texto).
    assert.ok(tela.includes('if ([...nome].length < 3 || [...nome].length > 80) erros.nome ='), 'a tela valida o nome por pontos de código');
    assert.ok(tela.includes("{ type: 'text', maxLength: 160 }"), 'o campo HTML não corta antes de 80 pontos de código');
    assert.equal((await codigoDe(() => m.validarPedidoPromocao({ acao: 'desativar', id: 'nao-uuid', versao: 'v' })))?.status, 404);
    assert.deepEqual(m.validarPedidoPromocao({ acao: 'desativar', id: ID.toUpperCase(), versao: 'v' }), { acao: 'desativar', id: ID, versao: 'v' });
});

test('admin: situação pela data de hoje; Gestão no servidor (equipe 403, sem tocar o banco)', async () => {
    assert.equal(m.situacaoDa({ ativa: true, inicio: '2026-11-27', fim: '2026-11-30' }, '2026-11-26'), 'AGENDADA');
    assert.equal(m.situacaoDa({ ativa: true, inicio: '2026-11-27', fim: '2026-11-30' }, '2026-11-27'), 'VIGENTE');
    assert.equal(m.situacaoDa({ ativa: true, inicio: '2026-11-27', fim: '2026-11-30' }, '2026-11-30'), 'VIGENTE');
    assert.equal(m.situacaoDa({ ativa: true, inicio: '2026-11-27', fim: '2026-11-30' }, '2026-12-01'), 'ENCERRADA');
    assert.equal(m.situacaoDa({ ativa: false, inicio: '2026-11-27', fim: '2026-11-30' }, '2026-11-28'), 'DESATIVADA');
    const tx = executorFalso([]) as unknown as DbExecutor & { executados: any[] };
    const EQUIPE = { empresaComprovada: EMPRESA, membershipId: 'm', usuarioId: 'u', papelAtual: 'ADMINISTRATIVO' };
    assert.equal((await codigoDe(() => m.lerPromocoesAdmin(tx, EQUIPE)))?.status, 403);
    assert.equal((await codigoDe(() => m.salvarPromocaoAdmin(tx, EQUIPE, { acao: 'desativar', id: ID, versao: 'v' }, { requestId: null })))?.status, 403);
    assert.equal(tx.executados.length, 0);
});

test('limites do que o admin toca: só a tabela da 153 da empresa da sessão; sem DELETE; trava igual à do gatilho', () => {
    const servico = codigo('lib/comercial/promocoes-pagamento-admin.ts');
    const escritas = [...servico.matchAll(/(INSERT INTO|UPDATE|DELETE FROM)\s+([\w.]+)/g)].map((x) => `${x[1]} ${x[2]}`);
    assert.deepEqual([...new Set(escritas)].sort(), ['INSERT INTO public.empresa_promocoes_pagamento', 'UPDATE public.empresa_promocoes_pagamento']);
    assert.match(servico, /const empresaId = tenant\.empresaComprovada;/);
    assert.equal((servico.match(/WHERE id = \$1::uuid AND empresa_id = \$2::uuid/g) ?? []).length, 3, 'SELECT FOR UPDATE e os dois UPDATE presos à empresa');
    const migration = ler('database/migrations/20261207_153_promocoes_pagamento.sql');
    assert.match(servico, /hashtextextended\('promocoes-pagamento:' \|\| \$1::text, 0\)/);
    assert.match(migration, /hashtextextended\('promocoes-pagamento:' \|\| NEW\.empresa_id::text, 0\)/);
    const rota = codigo('app/api/admin/configuracoes/descontos/promocoes/route.ts');
    assert.match(rota, /withTenantTransaction\(sessao, null/);
    assert.match(rota, /Object\.hasOwn\(bruto, "empresaId"\)/);
    assert.match(rota, /exigirApiAdminCrmDisponivel\(request\)/);
    const tela = codigo('components/admin/PromocoesPagamento.tsx');
    assert.match(tela, /export const TETO_PROMOCAO = 50;/);
    assert.match(tela, /export const MAX_DIAS = 366;/);
    assert.match(tela, /<b>substitui<\/b> o desconto normal/);
    assert.match(tela, /Vale a data em que o cliente fecha, não a data da festa\./);
    assert.doesNotMatch(tela, /empresaId/);
    const pai = codigo('components/admin/DescontosPagamentoConfiguracao.tsx');
    assert.ok(pai.includes('secaoPromo={<PromocoesPagamento numero={5} aoMudar={recarregar} />}'), 'a seção 5 recarrega o "valendo hoje" ao mudar (Fable r2)');
    assert.equal(codigo('components/admin/PromocoesPagamento.tsx').split('aoMudar?.();').length - 1, 2, 'salvar e desativar avisam a tela de cima');
    assert.match(codigo('components/admin/RevisaoComercial.tsx'), /condicao\?\.promocao \? ` \(promoção \$\{condicao\.promocao\.nome\}\)`/);
});
