/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { carregarModulo, executorFalso } from '../acessos/teste-carregador.ts';
import type { DbExecutor } from '../db/contracts';
import {
    lerRegrasPagamento, percentualDaForma, regraConferidaNaCriacao, regraNaCondicao, regraNaRevisao, REGRAS_LEGADAS, RegrasPagamentoMudaramError,
} from './regras-pagamento.ts';
import { calcularTotalPagamento, descontoPagamento, rotuloCartao } from '../../components/fechamento/calculos.ts';

/**
 * Promoções (fase 2, migration 154, modelo A de Felipe em 07/12/2026). Prova sem banco: a promoção não mexe mais nos
 * percentuais de pagamento (a substituição da 153 saiu), a revisão mantém o que a fase 1 gravou, validação do admin e Gestão
 * no servidor. Regra de pacote: promocoes-pacote.test.ts. Banco de verdade: promocoes-pacote-154.postgres.test.ts.
 */
const m = carregarModulo('lib/comercial/promocoes-pagamento-admin.ts', { 'lib/db/postgres': { withTransaction() { throw new Error('sem banco'); } } }) as any;
const ler = (f: string) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const codigo = (f: string) => ler(f).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const EMPRESA = 'aaaaaaaa-0000-4000-8000-00000000000a';
const ID = 'bbbbbbbb-0000-4000-8000-00000000000b';
const NORMAIS = { pixAvistaPercentual: 10, pixParceladoPercentual: 3, cartaoRotulo: 'Cielo', descontoDiaUtil: true };
const codigoDe = async (f: () => unknown) => { try { await f(); } catch (e: any) { return { code: e.code, status: e.httpStatus ?? e.status, msg: e.message }; } return null; };

function banco() {
    return executorFalso([
        [/to_regclass\('public\.empresa_regras_pagamento'\)/, () => [{ ok: true }]],
        [/FROM public\.empresa_regras_pagamento r WHERE empresa_id = \$1::uuid/, () => [{ pix_avista_percentual: 10, pix_parcelado_percentual: 3, cartao_rotulo: 'Cielo', desconto_dia_util: true }]],
    ]) as unknown as DbExecutor & { executados: Array<{ sql: string; params: unknown[] }> };
}

test('fase 2: regras de pagamento sem promoção (nem consultam a tabela); cartão sem desconto', async () => {
    const tx = banco();
    assert.deepEqual(await lerRegrasPagamento(tx, EMPRESA), NORMAIS);
    assert.ok(!tx.executados.some((e) => /empresa_promocoes_pagamento/.test(e.sql)), 'a promoção não entra mais no pagamento');
    assert.deepEqual(await regraNaCondicao(banco(), EMPRESA, 'PIX_AVISTA'), { descontoPercentual: 10 });
    assert.deepEqual(await regraNaCondicao(banco(), EMPRESA, 'CARTAO_CIELO'), { descontoPercentual: 0 });
    assert.deepEqual(await regraConferidaNaCriacao(banco(), EMPRESA, 'PIX_AVISTA', 10), { descontoPercentual: 10 });
    await assert.rejects(regraConferidaNaCriacao(banco(), EMPRESA, 'PIX_AVISTA', 15), (e: any) => e instanceof RegrasPagamentoMudaramError && e.vigente === 10);
    assert.equal(percentualDaForma(REGRAS_LEGADAS, 'CARTAO_CIELO'), 0);
    const fonte = codigo('lib/comercial/regras-pagamento.ts');
    assert.doesNotMatch(fonte, /aplicarPromocao|promocaoVigente|empresa_promocoes_pagamento/);
});

test('revisão: condição da fase 1 mantém percentual e promoção gravados; forma nova usa a regra normal', async () => {
    const gravada = { forma: 'PIX_AVISTA', descontoPercentual: 15, promocao: { id: ID, nome: 'Black Friday' } };
    assert.deepEqual(await regraNaRevisao(banco(), EMPRESA, 'PIX_AVISTA', gravada), { descontoPercentual: 15, promocao: { id: ID, nome: 'Black Friday' } });
    assert.deepEqual(await regraNaRevisao(banco(), EMPRESA, 'CARTAO_CIELO', gravada), { descontoPercentual: 0 });
    assert.deepEqual(await regraNaRevisao(banco(), EMPRESA, 'PIX_PARCELADO', gravada), { descontoPercentual: 3 });
});

test('tela do cliente: cartão cheio com o rótulo de hoje; o percentual do cartão gravado na fase 1 ainda é lido', () => {
    assert.equal(descontoPagamento('cartao_cielo', NORMAIS), 0);
    assert.equal(calcularTotalPagamento(5000, 'cartao_cielo', NORMAIS).total, 5000);
    assert.equal(calcularTotalPagamento(5000, 'pix_avista', NORMAIS).total, 4500);
    assert.equal(rotuloCartao(NORMAIS), 'Cielo');
    assert.equal(descontoPagamento('cartao_cielo', { ...NORMAIS, cartaoPercentual: 5 }), 0.05);
});

test('admin: validação fechada (nome, datas, 1 a 50% no pacote, dias, base, até 366 dias); id de fora do formato = 404', async () => {
    assert.equal(m.TETO_PROMOCAO_PERCENTUAL, 50);
    assert.equal(m.MAX_DIAS_PROMOCAO, 366);
    const ok = { acao: 'criar', nome: '  Black   Friday ', inicio: '2026-11-27', fim: '2026-11-30', pacotePercentual: '10', diasSemana: [6, 4, 5], base: 'festa' };
    assert.deepEqual(m.validarPedidoPromocao(ok), { acao: 'criar', nome: 'Black Friday', inicio: '2026-11-27', fim: '2026-11-30', pacotePercentual: 10, diasSemana: [4, 5, 6], base: 'festa' });
    assert.deepEqual(m.validarPedidoPromocao({ ...ok, diasSemana: [1, 2, 3, 4, 5, 6, 7] }).diasSemana, [], 'sete dias = todos');
    assert.deepEqual(m.validarPedidoPromocao({ ...ok, diasSemana: undefined }).diasSemana, [], 'sem dias = todos');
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
        [{ ...ok, pacotePercentual: 51 }, 'DESCONTO_ACIMA_DO_TETO'],
        [{ ...ok, pacotePercentual: 2.5 }, 'DESCONTO_INVALIDO'],
        [{ ...ok, pacotePercentual: 0 }, 'DESCONTO_INVALIDO'],
        [{ ...ok, pacotePercentual: undefined }, 'DESCONTO_INVALIDO'],
        [{ ...ok, pixAvistaPercentual: 15 }, 'DADOS_INVALIDOS'],
        [{ ...ok, diasSemana: [0] }, 'DIAS_INVALIDOS'],
        [{ ...ok, diasSemana: [8] }, 'DIAS_INVALIDOS'],
        [{ ...ok, diasSemana: ['1'] }, 'DIAS_INVALIDOS'],
        [{ ...ok, diasSemana: '1,2' }, 'DIAS_INVALIDOS'],
        [{ ...ok, base: 'pagamento' }, 'BASE_INVALIDA'],
        [{ ...ok, base: undefined }, 'BASE_INVALIDA'],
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

test('limites do que o admin toca: só a tabela das promoções da empresa da sessão; sem DELETE; trava igual à do gatilho da 154', () => {
    const servico = codigo('lib/comercial/promocoes-pagamento-admin.ts');
    const escritas = [...servico.matchAll(/(INSERT INTO|UPDATE|DELETE FROM)\s+([\w.]+)/g)].map((x) => `${x[1]} ${x[2]}`);
    assert.deepEqual([...new Set(escritas)].sort(), ['INSERT INTO public.empresa_promocoes_pagamento', 'UPDATE public.empresa_promocoes_pagamento']);
    assert.match(servico, /const empresaId = tenant\.empresaComprovada;/);
    assert.equal((servico.match(/WHERE id = \$1::uuid AND empresa_id = \$2::uuid/g) ?? []).length, 3, 'SELECT FOR UPDATE e os dois UPDATE presos à empresa');
    const migration = ler('database/migrations/20261208_154_promocoes_pacote.sql');
    assert.match(servico, /VALUES \(\$1::uuid, \$2, \$3::date, \$4::date, 0, 0, 0, \$5, \$6::smallint\[\], \$7\)/, 'linha nova: Pix e cartão em 0');
    assert.match(servico, /"kidmais154_sem_sobreposicao"/);
    assert.match(servico, /base = \$5[\s\S]*dias_semana && \$6::smallint\[\]/, 'mesma regra de cruzamento do gatilho');
    assert.match(servico, /hashtextextended\('promocoes-pagamento:' \|\| \$1::text, 0\)/);
    assert.match(migration, /hashtextextended\('promocoes-pagamento:' \|\| NEW\.empresa_id::text, 0\)/);
    const rota = codigo('app/api/admin/configuracoes/descontos/promocoes/route.ts');
    assert.match(rota, /withTenantTransaction\(sessao, null/);
    assert.match(rota, /Object\.hasOwn\(bruto, "empresaId"\)/);
    assert.match(rota, /exigirApiAdminCrmDisponivel\(request\)/);
    const tela = codigo('components/admin/PromocoesPagamento.tsx');
    assert.match(tela, /export const TETO_PROMOCAO = 50;/);
    assert.match(tela, /export const MAX_DIAS = 366;/);
    assert.match(tela, /<b>soma<\/b> com o desconto do dia da semana/);
    assert.match(tela, /Modelo antigo: sem efeito/);
    assert.doesNotMatch(tela, /empresaId/);
    const pai = codigo('components/admin/DescontosPagamentoConfiguracao.tsx');
    assert.ok(pai.includes('secaoPromo={<PromocoesPagamento numero={5} aoMudar={recarregar} />}'), 'a seção 5 recarrega o "valendo hoje" ao mudar (Fable r2)');
    assert.equal(codigo('components/admin/PromocoesPagamento.tsx').split('aoMudar?.();').length - 1, 2, 'salvar e desativar avisam a tela de cima');
    assert.match(codigo('components/admin/RevisaoComercial.tsx'), /condicao\?\.promocao \? ` \(promoção \$\{condicao\.promocao\.nome\}\)`/);
});
