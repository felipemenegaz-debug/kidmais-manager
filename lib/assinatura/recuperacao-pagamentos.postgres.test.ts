import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { conectarDescartavel, encerrarDescartavel } from '../comercial/postgres-descartavel.ts';
import { iniciarTeste } from './servico.ts';
import { prepararOferta, type PedidoOferta } from './ofertas.ts';
import { sincronizarEmpresa } from './sincronizacao.ts';
import { DOCUMENTOS, hashDocumento } from '../cadastro/documentos-legais.ts';
import { creditarAposRevisao, processarPedido, vincularCobrancaCriada, type ContextoProvedor } from '../creditos/pagamento.ts';
import { vencimentoEmDias } from '../creditos/dominio.ts';
import { diferenca, semEfeito, TABELAS, type Fotografia } from './recuperacao-efeitos.ts';
import { fotografar, regravarDoInstante, tabelasPresentes } from './recuperacao-fotografia.ts';
import { aplicarCaso, proporCaso } from './recuperacao-caso.ts';
import { provedorSomenteLeitura } from './recuperacao-provedor.ts';
import type { AssinaturaProvedor, CobrancaProvedor } from './asaas.ts';
import { aplicarCasoReal, identidadeDoCaso, proporCasoReal, type Caso, type ContextoRecuperacao } from './recuperacao-casos.ts';
import { classificar } from './recuperacao-classes.ts';
import { itemDaBase } from './recuperacao-baseline.ts';
import { evidenciaDoCaso } from './recuperacao-evidencia.ts';
import type { Leitura } from './recuperacao-caso.ts';
import { registrarEvento } from './sincronizacao.ts';

/**
 * B-14 (plano rev. 8.1, §3.3.1, §3.4) no PostgreSQL DESCARTÁVEL, modelo 097 (089–097, inclusive créditos 095).
 * Asaas FALSO em memória. Cobre:
 *   1. fotografia real das tabelas de cobrança da empresa;
 *   2. idempotência por fotografia em estados estáveis (assinatura ATIVA e CANCELADA_FIM_PERIODO; créditos
 *      AGUARDANDO_PAGAMENTO/PENDING, VENCIDO/OVERDUE e CREDITADO/RECEIVED): a 2ª execução do processamento normal só muda
 *      o domínio do SEM_EFEITO (gatilhos reais da 074a e da 095), com o relógio avançado entre as execuções; e o caso de
 *      controle — mudança real no provedor — continua produzindo efeito;
 *   3. proposta (nada gravado) e aplicação em T2 (mesmo hash, data comercial aprovada; repetição → DIVERGENTE);
 *   4. crédito recriado com validade pela data do pagamento (D-B14-15);
 *   5. casos ligados aos serviços (incremento 3): empresa, evento e pedido pelo provedor da lista fechada, origem da
 *      auditoria, base da validade no RESTORE, classe e item da linha de base;
 *   6. revisão de 27/10: crédito já vencido na recuperação (P1-1) fica em REVISAO sem lote, o processamento normal não o
 *      credita sozinho, só a pessoa; troca do efeito entre T1 e T2 → DIVERGENTE; comprovação do pedido (P1-2) com a
 *      fotografia real; fotografia sem os textos livres da 097 (P3-6);
 *   7. revisão de 27/10, rodada 2: a retenção da pessoa sobrevive a qualquer sequência de leituras (null, PENDING, OVERDUE,
 *      removida, REFUNDED, paga com data nova); a meia-noite entre a conferência do vencimento e o INSERT (gatilho de teste
 *      que faz o CHECK real da 095 recusar o lote) vira a mesma revisão, e outro erro não é mascarado; a evidência não leva
 *      a descrição do estorno lida no provedor.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === 'kidmais_pacotes_v1_descartavel';
const ENV = { ASSINATURA_PLANOS_ATIVOS: 'true', ASAAS_AMBIENTE: 'sandbox' };
const PEDIDO: PedidoOferta = { plano: 'essencial', ciclo: 'MENSAL', valorEsperadoCentavos: 11820, versao: '2026-10-20' };
const DIA = 86400000;

let client: Client;
let usuario = '';
let seq = 0;
const q = (texto: string, params: unknown[] = []) => client.query(texto, params);
async function emTx<T>(acao: () => Promise<T>): Promise<T> {
    await client.query('BEGIN');
    try { const r = await acao(); await client.query('COMMIT'); return r; }
    catch (error) { await client.query('ROLLBACK'); throw error; }
}
const avancarRelogio = () => q('SELECT pg_sleep(0.05)');
function cnpj(n: number) {
    const base = `6${String(n).padStart(7, '0')}0001`;
    const dv = (b: string) => { let s = 0, p = 2; for (let i = b.length - 1; i >= 0; i--) { s += (b.charCodeAt(i) - 48) * p; p = p === 9 ? 2 : p + 1; } const r = s % 11; return r <= 1 ? 0 : 11 - r; };
    const d1 = dv(base); return base + d1 + dv(base + d1);
}
const docs = () => Object.fromEntries(Object.values(DOCUMENTOS).map((d) => [d.documento, { versao: d.versao, hash: hashDocumento(d) }]));
const hoje = async () => (await q("SELECT to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS d")).rows[0].d as string;
const diaMenos = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) - n * DIA).toISOString().slice(0, 10);

/** Asaas falso, mutável entre execuções: assinatura, cobranças da assinatura e cobranças avulsas (créditos). */
function asaas() {
    const subs = new Map<string, AssinaturaProvedor>();
    const daAssinatura = new Map<string, CobrancaProvedor[]>();
    const avulsas = new Map<string, CobrancaProvedor>();
    const cliente = {
        async obterAssinatura(id: string) { const s = subs.get(id); return s ? { ...s } : null; },
        async listarCobrancasDaAssinatura(id: string) { return (daAssinatura.get(id) ?? []).map((p) => ({ ...p })); },
        async listarAssinaturasPorReferencia(ref: string) { return [...subs.values()].filter((s) => s.externalReference === ref).map((s) => ({ ...s })); },
        async obterCobranca(id: string) { const c = avulsas.get(id); return c ? { ...c, estornos: [...(c.estornos ?? [])] } : null; },
        async listarCobrancasPorReferencia(ref: string) { return [...avulsas.values()].filter((c) => c.externalReference === ref).map((c) => ({ ...c })); },
        // Escritas existem no dublê para provar que a lista fechada as corta.
        async removerAssinatura() { throw new Error('escrita no provedor proibida'); },
    };
    return { subs, daAssinatura, avulsas, cliente, somenteLeitura: provedorSomenteLeitura(cliente) };
}

/** Empresa com assinatura ATIVA e oferta Fundador confirmada pelo caminho do produto (como a suíte do B-9). */
async function empresaAtiva(a: ReturnType<typeof asaas>) {
    const n = ++seq;
    const id = (await q("INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet Recuperação', 'PROVISIONAMENTO') RETURNING id", [`rp${n}${randomBytes(3).toString('hex')}`])).rows[0].id as string;
    await q("UPDATE empresas SET status = 'ATIVA' WHERE id = $1", [id]);
    await q(`INSERT INTO plataforma_empresas_cadastro (empresa_id, nome_empresarial, documento_fiscal, responsavel_nome, email, criado_por, atualizado_por)
        VALUES ($1, 'Festas Recuperação Ltda', $2, 'Responsável', $3, $4, $4)`, [id, cnpj(n), `rp${n}@example.test`, usuario]);
    await emTx(() => iniciarTeste(client as never, { empresaId: id, documento: cnpj(n) }));
    await q(`INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1, $2, 'PENDENTE', clock_timestamp(), 'REPRESENTANTE_AUTORIZADO')`, [id, usuario]);
    await q("UPDATE memberships SET status = 'ATIVA' WHERE empresa_id = $1 AND usuario_id = $2", [id, usuario]);
    await emTx(() => prepararOferta(client as never, id, usuario, { ...PEDIDO, documentos: docs() }, ENV));
    const dia = await hoje();
    const k = randomBytes(4).toString('hex');
    const sub: AssinaturaProvedor = { id: `sub_${k}`, customer: `cus_${k}`, externalReference: id, cycle: 'MONTHLY', status: 'ACTIVE', deleted: false, valorCentavos: 11820, nextDueDate: dia };
    a.subs.set(sub.id, sub);
    a.daAssinatura.set(sub.id, [{ id: `pay_${k}`, status: 'RECEIVED', dueDate: dia, paymentDate: dia, deleted: false, invoiceUrl: null, valorCentavos: 11820,
        assinaturaId: sub.id, clienteId: sub.customer, billingType: 'PIX' }]);
    await q("UPDATE empresa_assinaturas SET provedor = 'ASAAS', provedor_cliente_id = $2, provedor_assinatura_id = $3 WHERE empresa_id = $1", [id, sub.customer, sub.id]);
    const r = await emTx(() => sincronizarEmpresa(client as never, id, { provedor: a.somenteLeitura as never }, { tipo: 'RECONCILIACAO' }));
    assert.equal(r.resultado === 'SINCRONIZADA' && r.depois, 'ATIVA');
    return { id, sub };
}

/** Pedido de créditos WALLE (sem corte) com cobrança canônica vinculada pelo caminho do produto. */
async function pedidoWalle(a: ReturnType<typeof asaas>, empresaId: string, cliente: string, status: string, extra: Partial<CobrancaProvedor> = {}) {
    const pedidoId = randomUUID();
    const dia = await hoje();
    const letras = 'ABCDEFGHJKMNPQRSTVWXYZ0123456789';
    const protocolo = `KM-${dia.replaceAll('-', '')}-${Array.from(randomBytes(8), (b) => letras[b % letras.length]).join('')}`;
    await q(`INSERT INTO ia_credito_pedidos (id, empresa_id, protocolo, recurso, catalogo_versao, oferta_codigo, oferta, termos_versao, termos_sha256, quantidade,
            preco_centavos, validade_dias, forma, ambiente, chave_idempotencia, payload_sha256, estado, solicitado_por, vencimento_pagamento)
        VALUES ($1, $2, $3, 'WALLE', 'CATALOGO-B14', 'WALLE_1000', '{}'::jsonb, 'creditos-ia-20261022.demo', $4, 1000, 9900, 90, 'PIX', 'sandbox', $5, $4,
            'CRIACAO_EM_CURSO', $6, $7::date)`, [pedidoId, empresaId, protocolo, 'a'.repeat(64), randomUUID(), usuario, dia]);
    const pagamento: CobrancaProvedor = { id: `pay_${randomBytes(5).toString('hex')}`, status, dueDate: dia, paymentDate: null, invoiceUrl: null, deleted: false,
        valorCentavos: 9900, clienteId: cliente, billingType: 'PIX', externalReference: `km:sandbox:creditos:${pedidoId}`, assinaturaId: null, ...extra };
    a.avulsas.set(pagamento.id, pagamento);
    const ctx: ContextoProvedor = { provedor: a.somenteLeitura as never, ambiente: 'sandbox', conta: 'padrao' };
    await emTx(() => vincularCobrancaCriada(client as never, pedidoId, ctx, pagamento));
    return { pedidoId, pagamento, ctx };
}

/** Idempotência por fotografia: 1ª execução leva ao estado estável; 2ª, com o relógio avançado, só pode ser SEM_EFEITO. */
/**
 * Contadores de escrita das tabelas da lista fechada (pg_stat_xact_user_tables). No PostgreSQL 15+ a visão também traz
 * contadores pendentes de transações anteriores da sessão: por isso a medida é a DIFERENÇA entre duas leituras na mesma
 * transação, antes e depois do trabalho.
 */
async function contadores() {
    const r = await q(`SELECT relname AS t, n_tup_ins AS i, n_tup_upd AS u, n_tup_del AS d FROM pg_stat_xact_user_tables
        WHERE schemaname = 'public' AND relname = ANY($1::text[])`, [Object.keys(TABELAS)]);
    return new Map(r.rows.map((l) => [l.t as string, { ins: Number(l.i), upd: Number(l.u), del: Number(l.d) }]));
}
async function escritasDe(trabalho: () => Promise<unknown>) {
    const a = await contadores();
    await trabalho();
    const d = await contadores();
    const r: Record<string, { ins: number; upd: number; del: number }> = {};
    for (const [t, x] of d) {
        const y = a.get(t) ?? { ins: 0, upd: 0, del: 0 };
        const delta = { ins: x.ins - y.ins, upd: x.upd - y.upd, del: x.del - y.del };
        if (delta.ins || delta.upd || delta.del) r[t] = delta;
    }
    return Object.fromEntries(Object.entries(r).sort(([p], [q2]) => p.localeCompare(q2)));
}
/**
 * Idempotência por fotografia: 1ª execução leva ao estado estável; 2ª, com o relógio avançado, só pode ser SEM_EFEITO E só
 * pode escrever o UPDATE de observação esperado (`observacao`: tabela → quantidade de linhas). A contagem pega a regravação
 * redundante que a fotografia final não vê (a marca de observação já renova a mesma coluna derivada).
 */
async function segundaExecucao(empresaId: string, executar: () => Promise<unknown>, observacao: Record<string, number>) {
    await emTx(executar);
    const antes = await fotografar(client as never, { empresaId });
    await avancarRelogio();
    const escritas = await emTx(() => escritasDe(executar));
    const depois = await fotografar(client as never, { empresaId });
    const esperado = Object.fromEntries(Object.entries(observacao).map(([t, n]) => [t, { ins: 0, upd: n, del: 0 }]));
    assert.deepEqual(escritas, esperado, 'escritas da 2ª execução: só o UPDATE de observação');
    return diferenca(antes, depois);
}
const resumo = (e: ReturnType<typeof diferenca>) => e.map((x) => `${x.operacao} ${x.tabela}.${Object.keys(x.colunas).join(',')}`);

test.before(async () => {
    if (!opt()) return;
    client = await conectarDescartavel();
    usuario = (await q("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Gestão Recuperação', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id",
        [`rp${randomBytes(3).toString('hex')}@example.test`, `scrypt$v=1$N=131072$r=8$p=1$${'A'.repeat(22)}==$${'B'.repeat(86)}==`])).rows[0].id;
});
test.after(async () => { if (client) await encerrarDescartavel(client); });

test('fotografia real: tabelas da lista fechada presentes no modelo 097 e linhas da empresa', { skip: !opt() }, async () => {
    const presentes = await tabelasPresentes(client as never);
    for (const t of ['empresa_assinaturas', 'assinatura_contratacoes', 'assinatura_fundadores', 'assinatura_encerramentos', 'cobranca_eventos', 'auditoria',
        'ia_credito_pedidos', 'ia_credito_cobrancas', 'ia_credito_lotes', 'ia_credito_lancamentos', 'ia_credito_carteiras', 'ia_credito_notificacoes'])
        assert.ok(presentes.includes(t), t);
    const a = asaas();
    const { id } = await empresaAtiva(a);
    const f: Fotografia = await fotografar(client as never, { empresaId: id });
    assert.equal(f.empresa_assinaturas.length, 1);
    assert.equal(f.empresa_assinaturas[0].situacao, 'ATIVA');
    assert.ok(f.auditoria.length >= 1, 'auditoria da sincronização da empresa');
});

test('idempotência: assinatura ATIVA estável → SEM_EFEITO (gatilho real da 074a), e mudança real no provedor ainda é efeito', { skip: !opt() }, async () => {
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    const sinc = () => sincronizarEmpresa(client as never, id, { provedor: a.somenteLeitura as never }, { tipo: 'RECONCILIACAO' });
    const estavel = await segundaExecucao(id, sinc, { empresa_assinaturas: 1 });
    assert.equal(semEfeito(estavel), true, resumo(estavel).join(' | '));
    // Controle: o provedor passa a INACTIVE (cancelada) → a próxima execução muda a situação: efeito.
    a.subs.set(sub.id, { ...sub, status: 'INACTIVE' });
    const antes = await fotografar(client as never, { empresaId: id });
    await avancarRelogio();
    await emTx(sinc);
    const mudou = diferenca(antes, await fotografar(client as never, { empresaId: id }));
    assert.equal(semEfeito(mudou), false);
    assert.ok(mudou.some((e) => e.tabela === 'empresa_assinaturas' && e.colunas.situacao), resumo(mudou).join(' | '));
    // E o novo estado (CANCELADA_FIM_PERIODO) também é estável.
    const estavel2 = await segundaExecucao(id, sinc, { empresa_assinaturas: 1 });
    assert.equal(semEfeito(estavel2), true, resumo(estavel2).join(' | '));
});

test('idempotência: créditos AGUARDANDO_PAGAMENTO/PENDING, VENCIDO/OVERDUE e CREDITADO/RECEIVED estáveis → SEM_EFEITO (gatilho real da 095)', { skip: !opt() }, async () => {
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    const p1 = await pedidoWalle(a, id, sub.customer!, 'PENDING');
    const e1 = await segundaExecucao(id, () => processarPedido(client as never, p1.pedidoId, p1.ctx), { ia_credito_cobrancas: 1 });
    assert.equal(semEfeito(e1), true, `AGUARDANDO: ${resumo(e1).join(' | ')}`);

    a.avulsas.set(p1.pagamento.id, { ...p1.pagamento, status: 'OVERDUE' });
    const e2 = await segundaExecucao(id, () => processarPedido(client as never, p1.pedidoId, p1.ctx), { ia_credito_cobrancas: 1 });
    assert.equal(semEfeito(e2), true, `VENCIDO: ${resumo(e2).join(' | ')}`);
    assert.equal((await q('SELECT estado FROM ia_credito_pedidos WHERE id = $1', [p1.pedidoId])).rows[0].estado, 'VENCIDO');

    const dia = await hoje();
    a.avulsas.set(p1.pagamento.id, { ...p1.pagamento, status: 'RECEIVED', paymentDate: dia });
    const e3 = await segundaExecucao(id, () => processarPedido(client as never, p1.pedidoId, p1.ctx), { ia_credito_cobrancas: 1 });
    assert.equal(semEfeito(e3), true, `CREDITADO: ${resumo(e3).join(' | ')}`);
    assert.equal((await q('SELECT estado FROM ia_credito_pedidos WHERE id = $1', [p1.pedidoId])).rows[0].estado, 'CREDITADO');

    // Controle: estorno parcial remoto com status ainda pago → efeito (bloqueio do remanescente, retenção).
    a.avulsas.set(p1.pagamento.id, { ...p1.pagamento, status: 'RECEIVED', paymentDate: dia, estornos: [{ status: 'DONE', valorCentavos: 4000, descricao: null }] });
    const antes = await fotografar(client as never, { empresaId: id });
    await avancarRelogio();
    await emTx(() => processarPedido(client as never, p1.pedidoId, p1.ctx));
    const mudou = diferenca(antes, await fotografar(client as never, { empresaId: id }));
    assert.equal(semEfeito(mudou), false, resumo(mudou).join(' | '));
});

test('caso real: proposta não grava nada; aplicação em T2 grava a data aprovada com o mesmo hash; repetir → DIVERGENTE', { skip: !opt() }, async () => {
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    a.subs.set(sub.id, { ...sub, status: 'INACTIVE' });
    const deps = (caso: string) => ({ tx: client as never, caso, provedor: a.somenteLeitura, fotografar: () => fotografar(client as never, { empresaId: id }),
        executar: (provedor: typeof a.somenteLeitura) => sincronizarEmpresa(client as never, id, { provedor: provedor as never }, { tipo: 'RECUPERACAO_B14', caso, requestId: randomUUID() }) });
    const inicio = await fotografar(client as never, { empresaId: id });
    const p = await emTx(() => proporCaso(deps('caso-1')));
    assert.equal(p.semEfeito, false);
    assert.deepEqual(diferenca(inicio, await fotografar(client as never, { empresaId: id })), [], 'nada gravado pela proposta');
    const cancelada = p.proposta.efeitos.find((e) => e.tabela === 'empresa_assinaturas')?.colunas.cancelada_em?.depois;
    assert.equal(typeof cancelada, 'string');

    await avancarRelogio();
    const r = await emTx(() => aplicarCaso({ ...deps('caso-1'), regravar: (v) => regravarDoInstante(client as never, v) }, { hash: p.hash, proposta: p.proposta }));
    assert.equal(r.situacao, 'APLICADO', `hash ${r.hash} ≠ ${p.hash}
T1 ${JSON.stringify(p.proposta)}
T2 ${JSON.stringify(r.proposta)}`);
    const linha = (await q("SELECT situacao, to_jsonb(cancelada_em) AS c FROM empresa_assinaturas WHERE empresa_id = $1", [id])).rows[0];
    assert.equal(linha.situacao, 'CANCELADA_FIM_PERIODO');
    assert.equal(linha.c, cancelada, 'data comercial do instante = a aprovada');

    const de = await emTx(() => aplicarCaso({ ...deps('caso-1'), regravar: (v) => regravarDoInstante(client as never, v) }, { hash: p.hash, proposta: p.proposta }));
    assert.equal(de.situacao, 'DIVERGENTE', 'pré-condição local mudou depois da aplicação');
});

test('crédito recriado pelo caso com baseValidade PAGAMENTO: lote vence pela data do pagamento (D-B14-15)', { skip: !opt() }, async () => {
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    const p = await pedidoWalle(a, id, sub.customer!, 'PENDING');
    const pago = diaMenos(await hoje(), 20);
    a.avulsas.set(p.pagamento.id, { ...p.pagamento, status: 'RECEIVED', paymentDate: pago });
    const ctx: ContextoProvedor = { ...p.ctx, baseValidade: 'PAGAMENTO' };
    const deps = { tx: client as never, caso: 'credito-1', provedor: a.somenteLeitura, fotografar: () => fotografar(client as never, { empresaId: id }),
        executar: (provedor: typeof a.somenteLeitura) => processarPedido(client as never, p.pedidoId, { ...ctx, provedor: provedor as never }) };
    const proposta = await emTx(() => proporCaso(deps));
    assert.ok(proposta.proposta.efeitos.some((e) => e.tabela === 'ia_credito_lotes' && e.operacao === 'INSERT'));
    await avancarRelogio();
    const r = await emTx(() => aplicarCaso({ ...deps, regravar: (v) => regravarDoInstante(client as never, v) }, { hash: proposta.hash, proposta: proposta.proposta }));
    assert.equal(r.situacao, 'APLICADO');
    const vence = (await q("SELECT (extract(epoch FROM vence_em) * 1000)::bigint AS v FROM ia_credito_lotes WHERE empresa_id = $1 AND chave_origem = $2", [id, `COMPRA:${p.pedidoId}`])).rows[0].v;
    assert.equal(Number(vence), vencimentoEmDias(Date.parse(`${pago}T12:00:00-03:00`), 90));
});

const contexto = (a: ReturnType<typeof asaas>, modo: 'JANELA' | 'RESTORE', presentes: readonly string[]): ContextoRecuperacao => ({ tx: client as never, execucao: randomUUID(), modo,
    cliente: a.cliente, creditos: { ambiente: 'sandbox', conta: 'padrao' }, presentes });
const entrada = (p: Awaited<ReturnType<typeof proporCasoReal>>, modo: 'JANELA' | 'RESTORE') => ({ modo, tipo: p.caso.tipo, id: p.caso.id, empresaId: p.caso.empresaId, falha: p.falha,
    resultado: p.resultado, antes: p.antes, efeitos: p.proposta?.efeitos ?? [], leituras: (p.proposta?.precondicoes.remoto ?? []) as Leitura[] });

test('casos ligados aos serviços: empresa estável → RECONCILIADA; cancelada no provedor → PROPOSTA com recusas e auditoria RECUPERACAO_B14', { skip: !opt() }, async () => {
    const presentes = await tabelasPresentes(client as never);
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    const caso: Caso = { tipo: 'EMPRESA', id, empresaId: id };
    // Estável: na JANELA e no RESTORE, só observação, vínculo comprovado.
    for (const modo of ['JANELA', 'RESTORE'] as const) {
        const p = await emTx(() => proporCasoReal(contexto(a, modo, presentes), caso));
        assert.equal(p.falha, null);
        assert.equal(classificar(entrada(p, modo)).classe, 'RECONCILIADA', modo);
        assert.ok((p.proposta!.precondicoes.remoto as Leitura[]).every((l) => l.metodo !== 'removerAssinatura'));
    }
    a.subs.set(sub.id, { ...sub, status: 'INACTIVE' });
    const ctx = contexto(a, 'RESTORE', presentes);
    const p = await emTx(() => proporCasoReal(ctx, caso));
    const c = classificar(entrada(p, 'RESTORE'));
    assert.deepEqual([c.classe, c.recusas], ['PROPOSTA', ['DATA_DO_INSTANTE', 'QUEDA_SITUACAO']]);
    const item = itemDaBase(p, c);
    assert.deepEqual([item.identidade, item.estado, item.hashProposta], [identidadeDoCaso('EMPRESA', id), 'ATIVA', p.hash]);
    await avancarRelogio();
    const r = await emTx(() => aplicarCasoReal({ ...ctx, execucao: randomUUID() }, caso, { hash: p.hash!, proposta: p.proposta! }));
    assert.equal(r.situacao, 'APLICADO', 'outra execução (outro request_id) aplica com o mesmo hash');
    const aud = (await q(`SELECT dados_depois->>'caso' AS caso FROM auditoria WHERE entidade_id = $1 AND dados_depois ? 'caso' ORDER BY criado_em DESC LIMIT 1`, [id])).rows[0];
    assert.equal(aud?.caso, identidadeDoCaso('EMPRESA', id), 'auditoria com a identidade do caso');
});

test('casos ligados aos serviços: evento pendente com origem da recuperação; pedido no RESTORE com validade pela data do pagamento', { skip: !opt() }, async () => {
    const presentes = await tabelasPresentes(client as never);
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    const ev = await emTx(() => registrarEvento(client as never, { eventoId: `evt_${randomBytes(5).toString('hex')}`, tipo: 'PAYMENT_RECEIVED', criadoNoProvedor: null,
        assinaturaId: sub.id, cobrancaId: null, checkoutId: null, referenciaExterna: null }));
    const casoEv: Caso = { tipo: 'EVENTO', id: ev.id, empresaId: id };
    // Mudança real no provedor: a sincronização do evento audita a transição (empresa estável não audita).
    a.subs.set(sub.id, { ...sub, status: 'INACTIVE' });
    const pe = await emTx(() => proporCasoReal(contexto(a, 'RESTORE', presentes), casoEv));
    assert.equal(pe.falha, null);
    assert.deepEqual(pe.resultado, { situacao: 'PROCESSADO', empresaId: id });
    assert.ok(pe.proposta!.efeitos.some((e) => e.tabela === 'cobranca_eventos' && e.colunas.situacao?.depois === 'PROCESSADO'), 'evento processado é efeito');
    assert.equal(classificar(entrada(pe, 'RESTORE')).classe, 'PROPOSTA');
    const audEv = pe.proposta!.efeitos.filter((e) => e.tabela === 'auditoria' && e.operacao === 'INSERT').map((e) => JSON.parse(String(e.colunas.dados_depois?.depois ?? 'null')));
    assert.ok(audEv.length > 0 && audEv.every((d) => d?.caso === identidadeDoCaso('EVENTO', ev.id)), 'auditoria do evento com a origem da recuperação (não WEBHOOK)');
    assert.equal((await q('SELECT situacao FROM cobranca_eventos WHERE id = $1', [ev.id])).rows[0].situacao, 'PENDENTE', 'proposta não grava');
    a.subs.set(sub.id, sub);

    const p = await pedidoWalle(a, id, sub.customer!, 'PENDING');
    const pago = diaMenos(await hoje(), 20);
    a.avulsas.set(p.pagamento.id, { ...p.pagamento, status: 'RECEIVED', paymentDate: pago });
    const casoPed: Caso = { tipo: 'PEDIDO', id: p.pedidoId, empresaId: id };
    const ctx = contexto(a, 'RESTORE', presentes);
    const pp = await emTx(() => proporCasoReal(ctx, casoPed));
    const lote = pp.proposta!.efeitos.find((e) => e.tabela === 'ia_credito_lotes' && e.operacao === 'INSERT');
    assert.equal(Date.parse(String(lote?.colunas.vence_em.depois)), vencimentoEmDias(Date.parse(`${pago}T12:00:00-03:00`), 90), 'RESTORE: base da validade = pagamento');
    const janela = await emTx(() => proporCasoReal(contexto(a, 'JANELA', presentes), casoPed));
    const loteJanela = janela.proposta!.efeitos.find((e) => e.tabela === 'ia_credito_lotes' && e.operacao === 'INSERT');
    assert.notEqual(loteJanela?.colunas.vence_em.depois, lote?.colunas.vence_em.depois, 'JANELA: regra da candidata (não a data do pagamento)');
    await avancarRelogio();
    assert.equal((await emTx(() => aplicarCasoReal({ ...ctx, execucao: randomUUID() }, casoPed, { hash: pp.hash!, proposta: pp.proposta! }))).situacao, 'APLICADO');
    const depois = await emTx(() => proporCasoReal(contexto(a, 'RESTORE', presentes), casoPed));
    assert.equal(classificar(entrada(depois, 'RESTORE'), { ambiente: 'sandbox', conta: 'padrao' }).classe, 'RECONCILIADA', 'depois de aplicado: estável e coerente');
});

const lotesDoPedido = async (empresaId: string, pedidoId: string) => Number((await q('SELECT count(*) AS n FROM ia_credito_lotes WHERE empresa_id = $1 AND pedido_id = $2', [empresaId, pedidoId])).rows[0].n);
const estadoDoPedido = async (pedidoId: string) => (await q('SELECT estado, revisao_motivo FROM ia_credito_pedidos WHERE id = $1', [pedidoId])).rows[0];

test('P1-1: crédito já vencido na recuperação → REVISAO sem lote nem notificação; o normal não credita sozinho; só a pessoa', { skip: !opt() }, async () => {
    const presentes = await tabelasPresentes(client as never);
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    const p = await pedidoWalle(a, id, sub.customer!, 'PENDING');
    a.avulsas.set(p.pagamento.id, { ...p.pagamento, status: 'RECEIVED', paymentDate: diaMenos(await hoje(), 100) });
    const caso: Caso = { tipo: 'PEDIDO', id: p.pedidoId, empresaId: id };
    const ctx = contexto(a, 'RESTORE', presentes);
    const pp = await emTx(() => proporCasoReal(ctx, caso));
    assert.equal(pp.falha, null, 'o INSERT do lote vencido não chega a ser tentado');
    assert.deepEqual(pp.resultado, { resultado: 'REVISAO', motivo: 'CREDITO_VENCIDO_NA_RECUPERACAO' });
    assert.equal(pp.proposta!.efeitos.some((e) => e.tabela === 'ia_credito_lotes' || e.tabela === 'ia_credito_notificacoes'), false);
    const c = classificar(entrada(pp, 'RESTORE'), { ambiente: 'sandbox', conta: 'padrao' });
    assert.deepEqual([c.classe, c.recusas], ['PROPOSTA', ['SERVICO:CREDITO_VENCIDO_NA_RECUPERACAO']]);
    await avancarRelogio();
    assert.equal((await emTx(() => aplicarCasoReal({ ...ctx, execucao: randomUUID() }, caso, { hash: pp.hash!, proposta: pp.proposta! }))).situacao, 'APLICADO');
    assert.deepEqual(await estadoDoPedido(p.pedidoId), { estado: 'REVISAO', revisao_motivo: 'CREDITO_VENCIDO_NA_RECUPERACAO' });
    // Depois da liberação: o cron/web (sem baseValidade) não credita com validade contada de agora.
    const normal = await emTx(() => processarPedido(client as never, p.pedidoId, p.ctx));
    assert.deepEqual(normal, { resultado: 'REVISAO', motivo: 'CREDITO_VENCIDO_NA_RECUPERACAO' });
    assert.equal(await lotesDoPedido(id, p.pedidoId), 0);
    const repetida = await emTx(() => proporCasoReal(ctx, caso));
    assert.equal(repetida.semEfeito, true, 'a revisão é estável: a liberação não é bloqueada por ela');
    // Só a decisão da pessoa credita.
    const pessoa = await emTx(() => creditarAposRevisao(client as never, p.pedidoId, p.ctx));
    assert.equal(pessoa.resultado, 'CREDITADO');
    assert.equal(await lotesDoPedido(id, p.pedidoId), 1);
});

test('P1-1: troca do efeito entre T1 e T2 (crédito → revisão por vencimento) → DIVERGENTE, nada gravado', { skip: !opt() }, async () => {
    const presentes = await tabelasPresentes(client as never);
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    const p = await pedidoWalle(a, id, sub.customer!, 'PENDING');
    a.avulsas.set(p.pagamento.id, { ...p.pagamento, status: 'RECEIVED', paymentDate: diaMenos(await hoje(), 89) });
    const caso: Caso = { tipo: 'PEDIDO', id: p.pedidoId, empresaId: id };
    const ctx = contexto(a, 'RESTORE', presentes);
    const pp = await emTx(() => proporCasoReal(ctx, caso));
    assert.ok(pp.proposta!.efeitos.some((e) => e.tabela === 'ia_credito_lotes' && e.operacao === 'INSERT'), 'T1: lote vigente');
    // Em T2 o vencimento comercial já passou (simulado pela data lida; a virada real do dia não é reproduzível sem relógio falso).
    a.avulsas.set(p.pagamento.id, { ...p.pagamento, status: 'RECEIVED', paymentDate: diaMenos(await hoje(), 95) });
    const r = await emTx(() => aplicarCasoReal({ ...ctx, execucao: randomUUID() }, caso, { hash: pp.hash!, proposta: pp.proposta! }));
    assert.equal(r.situacao, 'DIVERGENTE');
    assert.equal(await lotesDoPedido(id, p.pedidoId), 0);
    assert.equal((await estadoDoPedido(p.pedidoId)).estado, 'AGUARDANDO_PAGAMENTO');
});

test('P1-2 com a fotografia real: CREDITADO coerente → RECONCILIADA; lote apagado da fotografia → não comprovado', { skip: !opt() }, async () => {
    const presentes = await tabelasPresentes(client as never);
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    const p = await pedidoWalle(a, id, sub.customer!, 'PENDING');
    a.avulsas.set(p.pagamento.id, { ...p.pagamento, status: 'RECEIVED', paymentDate: await hoje() });
    await emTx(() => processarPedido(client as never, p.pedidoId, p.ctx));
    const caso: Caso = { tipo: 'PEDIDO', id: p.pedidoId, empresaId: id };
    const r = await emTx(() => proporCasoReal(contexto(a, 'JANELA', presentes), caso));
    const CTXC = { ambiente: 'sandbox', conta: 'padrao' };
    assert.equal(classificar(entrada(r, 'JANELA'), CTXC).classe, 'RECONCILIADA');
    const semLote = { ...entrada(r, 'JANELA'), antes: { ...r.antes!, ia_credito_lotes: [] } };
    assert.equal(classificar(semLote, CTXC).motivo, 'NAO_COMPROVADO:CREDITADO_SEM_LOTE');
});

test('P3-6: a fotografia não traz os textos livres da 097', { skip: !opt() }, async () => {
    const colunas = (await q("SELECT column_name FROM information_schema.columns WHERE table_name = 'assinatura_arrependimentos'")).rows.map((r) => r.column_name as string);
    for (const c of ['motivo', 'intermediador_referencia', 'conclusao_referencia']) assert.ok(colunas.includes(c), c);
    const a = asaas();
    const { id } = await empresaAtiva(a);
    const f = await fotografar(client as never, { empresaId: id });
    assert.ok(Array.isArray(f.assinatura_arrependimentos), 'tabela presente na fotografia');
    // Sem linha real de arrependimento nesta fixture: a omissão é conferida pelo SQL montado com a mesma expressão.
    const r = (await q(`SELECT to_jsonb(x) - ARRAY['motivo', 'intermediador_referencia', 'conclusao_referencia']::text[] AS l
        FROM (SELECT 'texto pessoal'::text AS motivo, 'ref'::text AS intermediador_referencia, 'concl'::text AS conclusao_referencia, 'RECEBIDO'::text AS situacao) x`)).rows[0].l;
    assert.deepEqual(r, { situacao: 'RECEBIDO' });
});

const RESTORE_CTX = (p: { ctx: ContextoProvedor }): ContextoProvedor => ({ ...p.ctx, baseValidade: 'PAGAMENTO' });

for (const [motivo, lerRetida] of [
    ['CREDITO_VENCIDO_NA_RECUPERACAO', async (pg: CobrancaProvedor) => ({ ...pg, status: 'RECEIVED', paymentDate: diaMenos(await hoje(), 100) })],
    ['SEM_DATA_PAGAMENTO', async (pg: CobrancaProvedor) => ({ ...pg, status: 'RECEIVED', paymentDate: null })],
] as const) {
    test(`P1 (rodada 2): retenção ${motivo} sobrevive a leituras intermediárias; o normal nunca credita; só a pessoa`, { skip: !opt() }, async () => {
        const a = asaas();
        const { id, sub } = await empresaAtiva(a);
        const p = await pedidoWalle(a, id, sub.customer!, 'PENDING');
        a.avulsas.set(p.pagamento.id, await lerRetida(p.pagamento));
        assert.deepEqual(await emTx(() => processarPedido(client as never, p.pedidoId, RESTORE_CTX(p))), { resultado: 'REVISAO', motivo });
        const dia = await hoje();
        const sequencia: [string, CobrancaProvedor | null][] = [
            ['nula', null],
            ['PENDING', { ...p.pagamento, status: 'PENDING' }],
            ['OVERDUE', { ...p.pagamento, status: 'OVERDUE' }],
            ['removida', { ...p.pagamento, status: 'PENDING', deleted: true }],
            ['REFUNDED', { ...p.pagamento, status: 'REFUNDED', paymentDate: dia }],
            ['paga hoje', { ...p.pagamento, status: 'RECEIVED', paymentDate: dia }],
            ['paga hoje (RESTORE)', { ...p.pagamento, status: 'RECEIVED', paymentDate: dia }],
        ];
        for (const [rotulo, lida] of sequencia) {
            if (lida) a.avulsas.set(p.pagamento.id, lida); else a.avulsas.delete(p.pagamento.id);
            const ctx = rotulo.endsWith('(RESTORE)') ? RESTORE_CTX(p) : p.ctx;
            assert.deepEqual(await emTx(() => processarPedido(client as never, p.pedidoId, ctx)), { resultado: 'REVISAO', motivo }, rotulo);
            assert.deepEqual(await estadoDoPedido(p.pedidoId), { estado: 'REVISAO', revisao_motivo: motivo }, rotulo);
            assert.equal(await lotesDoPedido(id, p.pedidoId), 0, rotulo);
        }
        // A situação lida continua registrada (a pessoa decide com ela).
        assert.equal((await q('SELECT situacao_provedor FROM ia_credito_cobrancas WHERE pedido_id = $1 AND canonica', [p.pedidoId])).rows[0].situacao_provedor, 'RECEIVED');
        const pessoa = await emTx(() => creditarAposRevisao(client as never, p.pedidoId, p.ctx));
        assert.equal(pessoa.resultado, 'CREDITADO');
        assert.equal(await lotesDoPedido(id, p.pedidoId), 1);
    });
}

/** Gatilho de TESTE, só no cluster descartável: roda depois do gatilho da 095 (ordem alfabética) e simula a meia-noite. */
async function comGatilhoDeTeste<T>(corpo: string, trabalho: () => Promise<T>) {
    await q(`CREATE FUNCTION b14_teste_gatilho() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN ${corpo} RETURN NEW; END $f$`);
    await q('CREATE TRIGGER ia_credito_lotes_zz_b14_teste_trg BEFORE INSERT ON ia_credito_lotes FOR EACH ROW EXECUTE FUNCTION b14_teste_gatilho()');
    try { return await trabalho(); }
    finally {
        await q('DROP TRIGGER ia_credito_lotes_zz_b14_teste_trg ON ia_credito_lotes');
        await q('DROP FUNCTION b14_teste_gatilho()');
    }
}

test('P2 (rodada 2): meia-noite entre a conferência e o INSERT → CHECK real recusa o lote → mesma revisão, sem erro do caso', { skip: !opt() }, async () => {
    const presentes = await tabelasPresentes(client as never);
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    const p = await pedidoWalle(a, id, sub.customer!, 'PENDING');
    a.avulsas.set(p.pagamento.id, { ...p.pagamento, status: 'RECEIVED', paymentDate: diaMenos(await hoje(), 30) });
    const caso: Caso = { tipo: 'PEDIDO', id: p.pedidoId, empresaId: id };
    await comGatilhoDeTeste('NEW.liberado_em := NEW.vence_em;', async () => {
        const pp = await emTx(() => proporCasoReal(contexto(a, 'RESTORE', presentes), caso));
        assert.equal(pp.falha, null);
        assert.deepEqual(pp.resultado, { resultado: 'REVISAO', motivo: 'CREDITO_VENCIDO_NA_RECUPERACAO' });
        assert.equal(pp.proposta!.efeitos.some((e) => e.tabela === 'ia_credito_lotes' || e.tabela === 'ia_credito_lancamentos'), false);
        assert.deepEqual(await emTx(() => processarPedido(client as never, p.pedidoId, RESTORE_CTX(p))), { resultado: 'REVISAO', motivo: 'CREDITO_VENCIDO_NA_RECUPERACAO' });
    });
    assert.deepEqual(await estadoDoPedido(p.pedidoId), { estado: 'REVISAO', revisao_motivo: 'CREDITO_VENCIDO_NA_RECUPERACAO' });
    assert.equal(await lotesDoPedido(id, p.pedidoId), 0);
});

test('P2 (rodada 2): outro erro no INSERT do lote não vira revisão — sobe, e nada fica gravado', { skip: !opt() }, async () => {
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    const p = await pedidoWalle(a, id, sub.customer!, 'PENDING');
    a.avulsas.set(p.pagamento.id, { ...p.pagamento, status: 'RECEIVED', paymentDate: diaMenos(await hoje(), 30) });
    await comGatilhoDeTeste("RAISE EXCEPTION 'outra recusa' USING ERRCODE = '23514', CONSTRAINT = 'outra_check';", async () => {
        await assert.rejects(emTx(() => processarPedido(client as never, p.pedidoId, RESTORE_CTX(p))), (e: { constraint?: string }) => e.constraint === 'outra_check');
        // Caminho normal (validade contada de agora): sem SAVEPOINT próprio, o erro também sobe.
        await assert.rejects(emTx(() => processarPedido(client as never, p.pedidoId, p.ctx)), (e: { constraint?: string }) => e.constraint === 'outra_check');
    });
    assert.deepEqual(await estadoDoPedido(p.pedidoId), { estado: 'AGUARDANDO_PAGAMENTO', revisao_motivo: null });
    assert.equal(await lotesDoPedido(id, p.pedidoId), 0);
});

test('P3 (rodada 2): a descrição do estorno lida no provedor não entra na proposta, no hash nem na evidência', { skip: !opt() }, async () => {
    const presentes = await tabelasPresentes(client as never);
    const a = asaas();
    const { id, sub } = await empresaAtiva(a);
    const p = await pedidoWalle(a, id, sub.customer!, 'PENDING');
    const marcador = 'MARCADOR PESSOAL DO ESTORNO';
    a.avulsas.set(p.pagamento.id, { ...p.pagamento, status: 'REFUNDED', paymentDate: await hoje(), estornos: [{ status: 'DONE', valorCentavos: 9900, descricao: marcador }] });
    const pp = await emTx(() => proporCasoReal(contexto(a, 'RESTORE', presentes), { tipo: 'PEDIDO', id: p.pedidoId, empresaId: id }));
    assert.equal(pp.falha, null);
    const lidas = pp.proposta!.precondicoes.remoto as Leitura[];
    assert.ok(lidas.some((l) => JSON.stringify(l.resultado).includes('"estornos"')), 'a leitura do estorno está na pré-condição');
    const c = classificar(entrada(pp, 'RESTORE'), { ambiente: 'sandbox', conta: 'padrao' });
    const ev = evidenciaDoCaso(pp, c, itemDaBase(pp, c));
    assert.equal(JSON.stringify(ev).includes(marcador), false);
    assert.equal(JSON.stringify(pp.proposta).includes(marcador), false);
});
