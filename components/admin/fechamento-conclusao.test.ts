import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ENDPOINT_CONTRATOS, MENSAGEM_NAO_CONFIRMADO, concluirFechamento, continuarDepoisDeCriar, criarChaveiro, criarFechamento, etapaDepoisDeCriar,
    gerarContrato, rotuloConfirmar, textoFalhaContrato, textoMotivos,
} from './fechamento-conclusao.ts';

const ENDPOINT = '/api/admin/clientes/c1/fechamentos';
const CONTRATO = '00000000-0000-4000-8000-0000000000c1';
const F1 = '00000000-0000-4000-8000-0000000000f1';
/** r4: formato de UUID com versão/variante fora do aceito pela tela de contratos (`pedidoDaUrl`). */
const FROUXO = '12345678-1234-ffff-ffff-123456789abc';
type Resposta = { ok: boolean; status: number; json(): Promise<unknown> };
const json = (status: number, corpo: unknown): Resposta => ({ ok: status >= 200 && status < 300, status, json: async () => corpo });
const semCorpo = (status: number): Resposta => ({ ok: status >= 200 && status < 300, status, json: async () => { throw new SyntaxError('corpo vazio'); } });

/** Buscador falso: registra cada chamada (url + corpo) e responde pela fila; sem resposta programada, falha o teste. */
function buscador(...fila: Array<Resposta | Error | ((corpo: unknown) => Resposta)>) {
    const chamadas: Array<{ url: string; corpo: unknown }> = [];
    const buscar = async (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }) => {
        assert.equal(init.method, 'POST'); assert.equal(init.headers['Content-Type'], 'application/json');
        const corpo = JSON.parse(init.body); chamadas.push({ url, corpo });
        const r = fila.shift(); assert(r, 'resposta não programada para ' + url);
        if (r instanceof Error) throw r;
        return typeof r === 'function' ? r(corpo) : r;
    };
    return { buscar, chamadas };
}
const criado = (status: string) => json(201, { ok: true, data: { fechamentoId: F1, status, clienteId: 'c1' } });
const gerado = () => json(201, { ok: true, data: { reutilizado: false, versao: { contratoId: CONTRATO } } });
const ativo = () => true;
const CORPO = { pacote: 'POCKET', chaveIntencao: '11111111-1111-4111-8111-111111111111' };

test('revisão dispensada (AGUARDANDO_CONTRATO): cria e gera o contrato; duas chamadas e a URL do contrato', async () => {
    const b = buscador(criado('AGUARDANDO_CONTRATO'), gerado());
    const vistos: string[] = [];
    const r = await concluirFechamento(b.buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo, aoGerar: f => vistos.push(f.fechamentoId) });
    assert.deepEqual(r, { tipo: 'CONTRATO', fechamento: { fechamentoId: F1, status: 'AGUARDANDO_CONTRATO' }, url: '/admin/contratos?contratoId=' + CONTRATO + '&pdf=auto' });
    assert.deepEqual(b.chamadas, [{ url: ENDPOINT, corpo: CORPO }, { url: ENDPOINT_CONTRATOS, corpo: { fechamentoId: F1 } }]);
    assert.deepEqual(vistos, [F1]);
});
test('revisão exigida (AGUARDANDO_APROVACAO): só cria; nenhuma geração', async () => {
    const b = buscador(criado('AGUARDANDO_APROVACAO'));
    const r = await concluirFechamento(b.buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo });
    assert.equal(r.tipo, 'APROVACAO'); assert.equal(b.chamadas.length, 1);
});
test('estado inesperado depois de criar: fica em CRIADO, sem gerar', async () => {
    for (const status of ['CONTRATO_ASSINADO', 'CANCELADO', 'STATUS_FUTURO']) {
        const b = buscador(criado(status));
        const r = await concluirFechamento(b.buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo });
        assert.equal(r.tipo, 'CRIADO', status); assert.equal(b.chamadas.length, 1, status);
    }
    assert.equal(etapaDepoisDeCriar('AGUARDANDO_CONTRATO'), 'GERAR'); assert.equal(etapaDepoisDeCriar('AGUARDANDO_APROVACAO'), 'APROVACAO');
});
test('falha de rede na criação ⇒ NAO_CONFIRMADO; repetir com o MESMO corpo (mesma chave) reaproveita o criado (200) e gera uma vez', async () => {
    const b = buscador(new TypeError('Failed to fetch'),
        json(200, { ok: true, data: { fechamentoId: F1, status: 'AGUARDANDO_CONTRATO', clienteId: 'c1', reutilizado: true } }), gerado());
    const r1 = await concluirFechamento(b.buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo });
    assert.deepEqual(r1, { tipo: 'NAO_CONFIRMADO', erro: MENSAGEM_NAO_CONFIRMADO }); assert.equal(b.chamadas.length, 1);
    const r2 = await concluirFechamento(b.buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo });
    assert.equal(r2.tipo, 'CONTRATO');
    assert.deepEqual(b.chamadas.map(c => c.corpo), [CORPO, CORPO, { fechamentoId: F1 }]);
});
test('5xx, corpo ilegível ou sucesso sem dados válidos ⇒ NAO_CONFIRMADO (pode ter sido criado), nunca recusa definitiva', async () => {
    for (const r of [json(500, { ok: false, erro: 'Erro interno.' }), semCorpo(502), semCorpo(201), json(201, { ok: true, data: { status: 'X' } }), json(200, { ok: true })]) {
        const b = buscador(r);
        assert.equal((await criarFechamento(b.buscar, ENDPOINT, CORPO)).tipo, 'NAO_CONFIRMADO', String(r.status));
    }
});
test('r2: criação confirmada exige id UUID e status não vazio; senão NAO_CONFIRMADO e nenhuma chamada de contrato', async () => {
    for (const data of [{ fechamentoId: '', status: 'AGUARDANDO_CONTRATO' }, { fechamentoId: 'f1', status: 'AGUARDANDO_CONTRATO' }, { fechamentoId: FROUXO, status: 'AGUARDANDO_CONTRATO' },
        { fechamentoId: F1, status: '' }, { fechamentoId: F1, status: '   ' }, { fechamentoId: F1 }]) {
        const b = buscador(json(201, { ok: true, data }), gerado());
        const r = await concluirFechamento(b.buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo });
        assert.deepEqual(r, { tipo: 'NAO_CONFIRMADO', erro: MENSAGEM_NAO_CONFIRMADO }, JSON.stringify(data));
        assert.deepEqual(b.chamadas.map(c => c.url), [ENDPOINT], 'nenhuma geração: ' + JSON.stringify(data));
    }
});
test('r2: 5xx é incerto mesmo com TOTAL_TABELA_MUDOU; 4xx sem erro válido da API ⇒ NAO_CONFIRMADO', async () => {
    const incerto = { tipo: 'NAO_CONFIRMADO', erro: MENSAGEM_NAO_CONFIRMADO };
    for (const r of [json(500, { ok: false, codigo: 'TOTAL_TABELA_MUDOU', erro: 'O valor mudou.' }), json(503, { ok: false, codigo: 'INTENCAO_JA_USADA', erro: 'x' }),
        json(400, {}), json(409, {}), semCorpo(409),
        json(409, { ok: false, codigo: 'CADASTRO_INCOMPLETO' }), json(409, { ok: false, erro: '  ' }), json(400, { ok: true, erro: 'x' }),
        // r3: TOTAL_TABELA_MUDOU só com o envelope de erro válido (ok=false e mensagem).
        json(409, { codigo: 'TOTAL_TABELA_MUDOU' }), json(409, { ok: true, codigo: 'TOTAL_TABELA_MUDOU', erro: 'O valor mudou.' }),
        json(409, { ok: false, codigo: 'TOTAL_TABELA_MUDOU' }), json(409, { ok: false, codigo: 'TOTAL_TABELA_MUDOU', erro: '' })]) {
        assert.deepEqual(await criarFechamento(buscador(r).buscar, ENDPOINT, CORPO), incerto, r.status + ' ' + JSON.stringify(r));
    }
});
test('nada enviado (adminFetch com enviado: false) ⇒ NAO_ENVIADO com a mensagem; 401 ⇒ SESSAO; recusa 4xx ⇒ RECUSADO com o motivo do servidor', async () => {
    const naoSaiu = Object.assign(new Error('Faça login para continuar.'), { enviado: false });
    assert.deepEqual(await criarFechamento(buscador(naoSaiu).buscar, ENDPOINT, CORPO), { tipo: 'NAO_ENVIADO', erro: 'Faça login para continuar.' });
    assert.deepEqual(await criarFechamento(buscador(json(401, { ok: false })).buscar, ENDPOINT, CORPO), { tipo: 'SESSAO' });
    assert.deepEqual(await criarFechamento(buscador(json(409, { ok: false, codigo: 'INTENCAO_JA_USADA', erro: 'Esta confirmação já foi usada em outro pedido.' })).buscar, ENDPOINT, CORPO),
        { tipo: 'RECUSADO', erro: 'Esta confirmação já foi usada em outro pedido.', codigo: 'INTENCAO_JA_USADA' });
});
test('"O valor mudou" (409 TOTAL_TABELA_MUDOU): nenhuma chamada a mais', async () => {
    const b = buscador(json(409, { ok: false, codigo: 'TOTAL_TABELA_MUDOU', erro: 'O valor mudou.' }));
    const r = await concluirFechamento(b.buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo });
    assert.deepEqual(r, { tipo: 'VALOR_MUDOU' }); assert.equal(b.chamadas.length, 1);
});
test('F2b: "O desconto mudou" (409 REGRAS_PAGAMENTO_MUDARAM) ⇒ DESCONTO_MUDOU, nenhuma chamada a mais; 5xx com o mesmo código segue incerto', async () => {
    const b = buscador(json(409, { ok: false, codigo: 'REGRAS_PAGAMENTO_MUDARAM', erro: 'O desconto mudou.' }));
    const r = await concluirFechamento(b.buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo });
    assert.deepEqual(r, { tipo: 'DESCONTO_MUDOU' }); assert.equal(b.chamadas.length, 1);
    const c = buscador(json(500, { ok: false, codigo: 'REGRAS_PAGAMENTO_MUDARAM', erro: 'x' }));
    assert.equal((await concluirFechamento(c.buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo })).tipo, 'NAO_CONFIRMADO');
});
test('contrato recusado: motivo do servidor; tentar de novo gera sem recriar o fechamento', async () => {
    const b = buscador(criado('AGUARDANDO_CONTRATO'), json(409, { ok: false, erro: 'Configure o modelo de contrato da empresa.' }), gerado());
    const r1 = await concluirFechamento(b.buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo });
    assert.equal(r1.tipo, 'CONTRATO_FALHOU');
    assert.equal(r1.tipo === 'CONTRATO_FALHOU' && textoFalhaContrato(r1.erro), 'Fechamento criado. O contrato não foi gerado: Configure o modelo de contrato da empresa.');
    const r2 = await continuarDepoisDeCriar(b.buscar, { fechamentoId: F1, status: 'AGUARDANDO_CONTRATO' }, { ativo });
    assert.equal(r2.tipo, 'CONTRATO');
    assert.deepEqual(b.chamadas.map(c => c.url), [ENDPOINT, ENDPOINT_CONTRATOS, ENDPOINT_CONTRATOS], 'a criação foi chamada uma vez só');
});
test('geração: rede caída ou corpo sem erro ⇒ mensagem padrão; 401 ⇒ SESSAO_NO_CONTRATO; sem ok=true e contratoId UUID ⇒ FALHOU (r3)', async () => {
    assert.deepEqual(await gerarContrato(buscador(new TypeError('')).buscar, F1), { tipo: 'FALHOU', erro: 'Não foi possível gerar o contrato agora.' });
    assert.deepEqual(await gerarContrato(buscador(semCorpo(500)).buscar, F1), { tipo: 'FALHOU', erro: 'Não foi possível gerar o contrato agora.' });
    // r3: GERADO só com ok=true e contratoId UUID; sem ele, FALHOU com a mensagem padrão (fechamento mantido, repetível).
    const falhou = { tipo: 'FALHOU', erro: 'Não foi possível gerar o contrato agora.' };
    for (const corpo of [{ ok: true }, { ok: true, data: {} }, { ok: true, data: { versao: { contratoId: 'x' } } }, { ok: true, data: { versao: { contratoId: '' } } },
        { ok: true, data: { versao: { contratoId: FROUXO } } }, { ok: 'sim', data: { versao: { contratoId: CONTRATO } } }]) {
        assert.deepEqual(await gerarContrato(buscador(json(201, corpo)).buscar, F1), falhou, JSON.stringify(corpo));
    }
    assert.deepEqual(await gerarContrato(buscador(json(201, { ok: true, data: { versao: { contratoId: CONTRATO } } })).buscar, F1), { tipo: 'GERADO', url: '/admin/contratos?contratoId=' + CONTRATO + '&pdf=auto' });
    const r = await concluirFechamento(buscador(criado('AGUARDANDO_CONTRATO'), json(401, { ok: false })).buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo });
    assert.equal(r.tipo, 'SESSAO_NO_CONTRATO');
});
test('tela saiu antes de gerar (ativo false) ⇒ INTERROMPIDO, sem pedir o contrato', async () => {
    const b = buscador(criado('AGUARDANDO_CONTRATO'));
    const r = await concluirFechamento(b.buscar, { endpoint: ENDPOINT, corpo: CORPO, ativo: () => false });
    assert.deepEqual(r, { tipo: 'INTERROMPIDO' }); assert.equal(b.chamadas.length, 1);
});
test('chaveiro: mesma chave para o mesmo pedido; pedido diferente ⇒ chave nova; voltar ao anterior ⇒ outra chave', () => {
    let n = 0; const c = criarChaveiro(() => 'k' + ++n);
    assert.equal(c.para('{"a":1}'), 'k1'); assert.equal(c.para('{"a":1}'), 'k1');
    assert.equal(c.para('{"a":2}'), 'k2'); assert.equal(c.para('{"a":1}'), 'k3');
});
test('textos: rótulo do botão pela prévia e motivo da aprovação', () => {
    assert.equal(rotuloConfirmar('DISPENSADA'), 'Confirmar e gerar contrato');
    assert.equal(rotuloConfirmar('EXIGIDA'), 'Confirmar e pedir aprovação');
    assert.equal(rotuloConfirmar(null), 'Confirmar e criar fechamento');
    assert.equal(textoMotivos(['NEGOCIACAO']), 'Motivo: o valor combinado é diferente da tabela.');
    assert.equal(textoMotivos(['NEGOCIACAO', 'PIX_PARCELADO']), 'Motivo: o valor combinado é diferente da tabela e o PIX parcelado precisa de aprovação.');
    assert.equal(textoMotivos([]), ''); assert.equal(textoMotivos(['OUTRO']), '');
    assert.equal(textoFalhaContrato('Sem modelo...  '), 'Fechamento criado. O contrato não foi gerado: Sem modelo.');
});
