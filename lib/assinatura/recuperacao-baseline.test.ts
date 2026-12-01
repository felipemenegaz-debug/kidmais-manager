import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { compararComBase, hashComparavel, indicadoresDoCaso, prefixoDoSchema, PREFIXOS, selarBase, validarBase, type ItemBase, type LinhaDeBase } from './recuperacao-baseline.ts';
import type { PropostaDoCaso } from './recuperacao-casos.ts';
import { hashProposta, FORMATO_PROPOSTA, hashCanonico } from './recuperacao-hash.ts';

/** B-14 (§3.5): prefixos admitidos, base selada e nunca recriada, agravamento. Sem banco. */
test('prefixos: cada passo da promoção é reconhecido; parcial, fora de ordem ou desconhecida fica fora da lista', () => {
    assert.equal(PREFIXOS.length, 12);
    assert.equal(prefixoDoSchema([])?.nome, 'P0a');
    assert.equal(prefixoDoSchema(['074a', '088'])?.nome, 'P0a', 'até 088 é o production atual');
    assert.equal(prefixoDoSchema(['088', '089'])?.nome, 'P1', 'P0b e P1: mesma impressão digital');
    assert.equal(prefixoDoSchema(['089', '092', '093', '099'])?.nome, 'P4');
    assert.equal(prefixoDoSchema(['089', '092', '093', '099', '090', '094', '095', '096', '097', '100', '091'])?.nome, 'P11');
    assert.equal(prefixoDoSchema(['089', '093']), null, 'pulou a 092');
    assert.equal(prefixoDoSchema(['089', '091']), null, '091 só no fim (D-OP-4)');
    assert.equal(prefixoDoSchema(['089', '098']), null, '098 pausada: fora da lista');
});

const item = (extra: Partial<ItemBase> = {}): ItemBase => ({ identidade: 'i1', tipo: 'EMPRESA', empresa: 'e1', classe: 'PROPOSTA', estado: 'ATIVA', motivo: null,
    hashProposta: 'h1', hashComparavel: 'c1', indicadores: { cobrancas_problematicas: 1 }, limites: { periodo_atual_fim: '2026-11-20T03:00:00.000Z' }, ...extra });
const base = (itens: ItemBase[], prefixo = 'P4', instante = '2026-10-27T10:00:00.000Z'): LinhaDeBase => {
    const p = prefixoDoSchema(PREFIXOS.find((x) => x.nome === prefixo)!.migrations)!;
    return { formato: 1, schema: { prefixo, impressao: p.impressao }, instante, itens };
};

test('validarBase: ausente, sha divergente, prefixo atual que não contém a base → BASELINE_INVALIDA código 2', () => {
    const { base: b, sha } = selarBase(base([item()]));
    const P4 = PREFIXOS[4].migrations, P6 = PREFIXOS[6].migrations, P3 = PREFIXOS[3].migrations;
    assert.equal(validarBase(b, sha, P4).valida, true);
    assert.equal(validarBase(b, sha, P6).valida, true, 'conferência em prefixo que contém o da base');
    for (const [v, detalhe] of [[validarBase(null, sha, P4), 'BASE_AUSENTE'], [validarBase(b, sha.replace(/^./, '0'), P4), 'SHA_DIVERGENTE'],
        [validarBase(b, sha, P3), 'PREFIXO_ATUAL_NAO_CONTEM_A_BASE'], [validarBase(b, sha, ['089', '093']), 'PREFIXO_ATUAL_FORA_DA_LISTA'],
        [validarBase({ ...b, itens: [item({ classe: 'NOVA' as never })] }, selarBase({ ...b, itens: [item({ classe: 'NOVA' as never })] }).sha, P4), 'CLASSE_DESCONHECIDA']] as const)
        assert.deepEqual(v, { valida: false, motivo: 'BASELINE_INVALIDA', detalhe, codigo: 2 });
    assert.equal(selarBase(base([item({ identidade: 'b' }), item({ identidade: 'a' })])).sha, selarBase(base([item({ identidade: 'a' }), item({ identidade: 'b' })])).sha, 'ordem dos itens não muda o sha');
});

test('o simples passar do tempo não muda o item; limite cruzado entre base e conferência agrava', () => {
    const b = base([item()]);
    assert.deepEqual(compararComBase(b, base([item()], 'P4', '2026-11-01T00:00:00.000Z')).agravados, []);
    assert.deepEqual(compararComBase(b, base([item()], 'P4', '2026-11-21T00:00:00.000Z')).agravados, [{ identidade: 'i1', motivos: ['LIMITE_CRUZADO'] }]);
});

test('agravamentos: classe, estado, indicador, hash; o motivo não faz parte da identidade', () => {
    const b = base([item()]);
    const atual = base([item({ classe: 'CORRELACIONADA_NAO_COMPROVADA', estado: 'EM_ATRASO', motivo: 'OUTRO', hashProposta: 'h2', hashComparavel: 'c2', indicadores: { cobrancas_problematicas: 2 } })]);
    assert.deepEqual(compararComBase(b, atual).agravados, [{ identidade: 'i1', motivos: ['CLASSE_PIOR', 'ESTADO_PIOR', 'HASH_DIFERENTE', 'INDICADOR_AUMENTOU'] }]);
    assert.deepEqual(compararComBase(b, base([item({ classe: 'RECONCILIADA', estado: 'ATIVA', motivo: 'OUTRO', indicadores: {} })])).agravados, [], 'melhora não agrava');
    assert.deepEqual(compararComBase(base([item({ estado: 'X' })]), base([item({ estado: 'Y' })])).agravados[0].motivos, ['ESTADO_PIOR'], 'estado sem ordem conhecida: fecha em falha');
});

test('item novo da mesma empresa agrava; créditos novos desde um prefixo posterior ficam sem comparação; resolvidos à parte', () => {
    const b = base([item(), item({ identidade: 'i9', empresa: 'e9' })], 'P6');
    const r = compararComBase(b, base([item(), item({ identidade: 'i2' }), item({ identidade: 'c1', tipo: 'PEDIDO', empresa: 'e1' }), item({ identidade: 'n1', empresa: 'e7' })], 'P7'));
    assert.deepEqual(r, { agravados: [{ identidade: 'i2', motivos: ['ITEM_NOVO_DA_EMPRESA'] }], novosSemComparacao: ['c1'], novos: ['n1'], resolvidos: ['i9'] });
});

test('indicadores e prazos do caso: instante absoluto do limite; período local além do calculado em segundos', () => {
    const r = indicadoresDoCaso({
        empresa_assinaturas: [{ situacao: 'ATIVA', ciclo: 'MENSAL', periodo_atual_fim: '2026-12-20T03:00:00+00:00' }],
        ia_credito_cobrancas: [{ pedido_id: 'p1', situacao_provedor: 'RECEIVED', estornado_centavos: 100, disputa: 'NENHUMA' }, { pedido_id: 'p2', situacao_provedor: 'CONFIRMED', estornado_centavos: 0, disputa: 'NENHUMA' }],
        ia_credito_lotes: [{ chave_origem: 'COMPRA:p1', vence_em: '2027-01-21T03:00:00+00:00', disponivel: 10 }],
    }, [{ metodo: 'listarCobrancasDaAssinatura', args: [], resultado: [{ id: 'a', status: 'RECEIVED', dueDate: '2026-10-20', deleted: false }, { id: 'b', status: 'OVERDUE', dueDate: '2026-11-20', deleted: false }] }]);
    assert.deepEqual(r, {
        indicadores: { cobrancas_problematicas: 1, estorno_disputa_devolucao: 1, periodo_local_menos_calculado_s: 30 * 86400, creditos_pagos_sem_lote: 1 },
        limites: { periodo_atual_fim: '2026-12-20T03:00:00.000Z', [`lote:${createHash('sha256').update('undefined:COMPRA:p1').digest('hex').slice(0, 32)}`]: '2027-01-21T03:00:00.000Z' },
    });
});

test('P2-4: sincronização só de observação muda o hash estrito, mas não o comparável; mudança comercial muda os dois', () => {
    const EMP = 'e';
    const caso = (sinc: string, situacao = 'ATIVA'): PropostaDoCaso => {
        const antes = { empresa_assinaturas: [{ empresa_id: EMP, situacao, sincronizado_em: sinc, atualizado_em: sinc, versao: sinc === 't0' ? 7 : 8, provedor_situacao: 'ACTIVE' }] };
        const proposta = { formato: FORMATO_PROPOSTA, caso: 'c', precondicoes: { local: hashCanonico(antes), remoto: [] },
            efeitos: [{ tabela: 'empresa_assinaturas', chave: EMP, operacao: 'UPDATE' as const, colunas: { sincronizado_em: { antes: sinc, depois: { $gerado: 'instante' as const } } } }] };
        return { caso: { tipo: 'EMPRESA', id: EMP, empresaId: EMP }, identidade: 'i', falha: null, proposta, hash: hashProposta(proposta), semEfeito: true, resultado: null, antes };
    };
    const e0 = caso('t0'), web = caso('t9');
    assert.notEqual(e0.hash, web.hash, 'o hash estrito da aplicação continua sensível');
    assert.equal(hashComparavel(e0), hashComparavel(web));
    assert.notEqual(hashComparavel(e0), hashComparavel(caso('t9', 'EM_ATRASO')));
});

test('P2-5: cada lote com saldo tem o próprio limite; o segundo vencimento cruzado agrava mesmo com o primeiro já vencido', () => {
    const lotes = { ia_credito_lotes: [
        { recurso: 'WALLE', chave_origem: 'COMPRA:a', vence_em: '2026-10-01T03:00:00+00:00', disponivel: 5 },
        { recurso: 'WALLE', chave_origem: 'COMPRA:b', vence_em: '2026-10-28T03:00:00+00:00', disponivel: 5 },
        { recurso: 'WALLE', chave_origem: 'COMPRA:c', vence_em: '2026-10-28T03:00:00+00:00', disponivel: 0, consumido: 5 } ] };
    const { limites } = indicadoresDoCaso(lotes);
    assert.equal(Object.keys(limites).length, 2, 'lote sem saldo não conta');
    const it = item({ limites });
    const r = compararComBase(base([it], 'P7', '2026-10-27T10:00:00.000Z'), base([it], 'P7', '2026-10-29T10:00:00.000Z'));
    assert.deepEqual(r.agravados, [{ identidade: 'i1', motivos: ['LIMITE_CRUZADO'] }]);
});
