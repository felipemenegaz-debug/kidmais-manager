import assert from 'node:assert/strict';
import test from 'node:test';
import type { DbExecutor } from '../db/contracts';
import { conferirCheckoutLegado, confirmarOfertaPaga, consultarOfertas, dataDoPagamento, novosPlanosLigados, prepararOferta, validarPedidoOferta, type Oferta } from './ofertas.ts';
import { pagamentoDaOferta } from './pagamento-oferta.ts';
import { valorComercial } from './planos-comerciais.ts';
import { valorDoProvedor, type AssinaturaProvedor, type CobrancaProvedor, type ClienteAsaas } from './asaas.ts';
import { iniciarAssinatura, type DepsCobranca } from './cobranca.ts';
import type { SessaoAdmin } from '../autenticacao/service.ts';
import { sincronizarEmpresa } from './sincronizacao.ts';

const E = '11111111-1111-4111-8111-111111111111', U = '22222222-2222-4222-8222-222222222222';
const env = { ASSINATURA_PLANOS_ATIVOS: 'true', ASAAS_AMBIENTE: 'sandbox' };
const pedido = { plano: 'essencial', ciclo: 'MENSAL', valorEsperadoCentavos: 11820, versao: '2026-10-20' } as const;
const oferta: Oferta = { id: 'contrato', empresa_id: E, plano: 'ESSENCIAL', ciclo: 'MENSAL', valor_regular_centavos: 19700,
    valor_final_centavos: 11820, fundador_id: 'vaga', estado: 'EM_ABERTO', catalogo_versao: pedido.versao };
const sub: AssinaturaProvedor = { id: 'sub_1', customer: 'cus_1', externalReference: E, cycle: 'MONTHLY', status: 'ACTIVE', deleted: false, valorCentavos: 11820 };
const pago: CobrancaProvedor = { id: 'pay_1', status: 'RECEIVED', dueDate: '2026-10-09', paymentDate: '2026-10-09', deleted: false,
    invoiceUrl: null, valorCentavos: 11820, assinaturaId: 'sub_1', clienteId: 'cus_1' };

/** Memória sintética: não interpreta SQL nem substitui homologação de locks/triggers PostgreSQL. */
class Banco implements DbExecutor {
    instalado = true;
    isenta = false;
    linha = { plano: 'UNICO', ciclo: 'MENSAL', documento_teste: '00000000000191', provedor_assinatura_id: null as string | null,
        provedor_cliente_id: null as string | null, situacao: 'TESTE', nome: 'Buffet sintético', hoje: '2026-10-09',
        periodo_atual_fim: null as string | null, em_atraso_desde: null, cancelada_em: null, encerrada_em: null };
    ocupadas = 0;
    confirmadas = 0;
    propria: { id: string; estado: string; vigente: boolean; beneficio_fim: string | null } | null = null;
    contrato: Oferta | null = null;
    /** Resultado de sqlConcessaoInterrompida (assinatura encerrada ou contratação posterior): decidido pelo SQL, não aqui. */
    interrompida = false;
    sql: string[] = [];
    eventos: { id: string; assinatura_provedor_id: string | null; evento_id: string; concluido: boolean }[] = [];
    async query<Row extends object>(sql: string, args: readonly unknown[] = []) {
        if (sql === 'SELECT current_database() AS banco') return { rows: [{ banco: 'kidmais_teste_local' }] as never[], rowCount: 1 };
        this.sql.push(sql);
        let rows: object[] = [];
        if (sql.includes('AS concessao_interrompida')) rows = this.propria ? [{ concessao_interrompida: this.interrompida }] : [];
        else if (sql.includes('AS instalado074')) rows = [{ instalado074: this.instalado }];
        else if (sql.includes('AS instalado090')) rows = [{ instalado090: false }];
        else if (sql.startsWith('SELECT to_regclass')) rows = [{ ok: sql.includes('cobranca_eventos') }];
        else if (sql.startsWith('SELECT to_char((clock_timestamp())')) rows = [{ agora: '2026-10-09T12:00:00.000Z' }];
        else if (sql.includes('AS isenta')) rows = [{ isenta: this.isenta }];
        else if (sql.startsWith('INSERT INTO cobranca_eventos')) {
            const ev = { id: `ev_${this.eventos.length}`, assinatura_provedor_id: args[2] as string | null, evento_id: args[0] as string, concluido: false };
            this.eventos.push(ev); rows = [ev];
        } else if (sql.startsWith('SELECT id, evento_id, assinatura_provedor_id FROM cobranca_eventos')) rows = this.eventos.filter(e => !e.concluido);
        // Marcadores de exclusão abertos (assinaturasComRemocaoIncerta, #147): este banco falso não tem nenhum.
        else if (sql.startsWith('SELECT id, assinatura_provedor_id FROM cobranca_eventos')) rows = [];
        else if (sql.startsWith('UPDATE cobranca_eventos')) {
            const ids = Array.isArray(args[1]) ? args[1] : [args[0]];
            for (const e of this.eventos) if (ids.includes(e.id)) e.concluido = true;
        } else if (sql.startsWith('INSERT INTO auditoria')) rows = [];
        else if (sql.startsWith('UPDATE empresa_assinaturas SET situacao')) {
            // Guarda IS DISTINCT FROM do B-14: grava (rowCount 1) só quando algum valor calculado difere.
            const difere = this.linha.situacao !== args[1] || this.linha.periodo_atual_fim !== args[3] || (args[8] !== undefined && this.linha.plano !== args[8]);
            if (difere) {
                this.linha.situacao = args[1] as string; this.linha.periodo_atual_fim = args[3] as string;
                if (args[8]) this.linha.plano = args[8] as string;
                rows = [{}];
            }
        } else if (sql.startsWith('UPDATE empresa_assinaturas SET provedor_situacao')) rows = [];
        else if (sql.startsWith("UPDATE empresa_assinaturas SET provedor = 'ASAAS'")) {
            this.linha.provedor_cliente_id = args[1] as string;
            this.linha.provedor_assinatura_id = args[2] as string;
        }
        else if (sql.startsWith('SELECT id FROM empresas') || sql.includes('pg_advisory_xact_lock')) rows = [];
        else if (sql.includes('EXISTS (SELECT 1 FROM assinatura_contratacoes')) rows = [{ ...this.linha, aberta: this.contrato?.estado === 'EM_ABERTO' }];
        else if (sql.includes('FROM empresa_assinaturas')) rows = [this.linha];
        else if (sql.includes('count(*) FILTER')) rows = [{ ocupadas: this.ocupadas, confirmadas: this.confirmadas }];
        else if (sql.startsWith('SELECT') && sql.includes('FROM assinatura_fundadores')) rows = this.propria ? [{ ...this.propria }] : [];
        else if (sql.includes('INSERT INTO assinatura_fundadores')) {
            this.propria = { id: 'vaga', estado: 'RESERVADA', vigente: true, beneficio_fim: null };
            this.ocupadas++; rows = [this.propria];
        } else if (sql.includes('INSERT INTO assinatura_contratacoes')) {
            this.contrato = { ...oferta, empresa_id: args[0] as string, plano: args[2] as Oferta['plano'], ciclo: args[3] as Oferta['ciclo'],
                valor_regular_centavos: args[5] as number, valor_final_centavos: args[7] as number, fundador_id: args[8] as string | null };
            rows = [this.contrato];
        } else if (sql.startsWith('UPDATE assinatura_fundadores')) {
            this.propria!.estado = 'CONFIRMADA'; this.propria!.beneficio_fim = '2027-10-09T12:00:00.000Z';
        } else if (sql.startsWith('UPDATE assinatura_contratacoes')) {
            // Devolver cópias na leitura reproduz o snapshot recebido pelo repository.
            this.contrato = { ...this.contrato!, estado: 'CONFIRMADA', pagamento_confirmacao_id: args[2] as string };
        } else if (sql.includes('FROM assinatura_contratacoes')) rows = this.contrato ? [{ ...this.contrato }] : [];
        // Pendência da franquia (F1): sem a 116 neste banco simulado, o SAVEPOINT abre e fecha sem gravar nada.
        else if (/^(RELEASE |ROLLBACK TO )?SAVEPOINT kidmais_pendencia_franquia$/.test(sql)) rows = [];
        else if (sql.includes("to_regclass('public.ia_credito_franquias_ciclo')")) rows = [{ ok: false }];
        else throw new Error(`SQL não modelado no teste: ${sql}`);
        return { rows: rows as Row[], rowCount: rows.length };
    }
}

test('novos planos só em sandbox explícito; pedido não aceita preço/catálogo/plano adulterado', () => {
    assert.equal(novosPlanosLigados(env), true);
    for (const e of [{}, { ...env, ASAAS_AMBIENTE: 'production' }, { ...env, ASSINATURA_PLANOS_ATIVOS: 'false' }]) assert.equal(novosPlanosLigados(e), false);
    // Produção: só pareada com o serviço de produção; sandbox nunca no serviço de produção.
    assert.equal(novosPlanosLigados({ ...env, ASAAS_AMBIENTE: 'producao', KIDMAIS_DEPLOY_ENV: 'production' }), true);
    assert.equal(novosPlanosLigados({ ...env, ASAAS_AMBIENTE: 'producao' }), false);
    assert.equal(novosPlanosLigados({ ...env, KIDMAIS_DEPLOY_ENV: 'production' }), false);
    for (const p of [null, {}, { ...pedido, plano: '__proto__' }, { ...pedido, ciclo: 'WEEKLY' }, { ...pedido, valorEsperadoCentavos: 1.1 }, { ...pedido, versao: 'velha' }])
        assert.throws(() => validarPedidoOferta(p));
    assert.deepEqual(validarPedidoOferta(pedido), pedido);
});

test('reserva automática e retomada idempotente mantêm uma vaga e um snapshot', async () => {
    const db = new Banco();
    const primeira = await prepararOferta(db, E, U, pedido);
    assert.equal(primeira.valor_final_centavos, 11820);
    assert.equal(primeira.valor_regular_centavos, 19700);
    assert.deepEqual(await prepararOferta(db, E, U, pedido), primeira);
    assert.equal(db.sql.filter(s => s.includes('INSERT INTO assinatura_fundadores')).length, 1);
    assert.equal(db.sql.filter(s => s.includes('INSERT INTO assinatura_contratacoes')).length, 1);
    await assert.rejects(prepararOferta(db, E, U, { ...pedido, plano: 'premium' }), /em andamento/);
});

test('vigésima vaga disponível; 20 reservas em confirmação NÃO travam (O3, opção A): Fundador esperado reconfirma, preço cheio passa sem vaga; 20 confirmadas idem', async () => {
    const db = new Banco(); db.ocupadas = 19; db.confirmadas = 19;
    assert.equal((await prepararOferta(db, E, U, pedido)).fundador_id, 'vaga');
    const emConfirmacao = new Banco(); emConfirmacao.ocupadas = 20; emConfirmacao.confirmadas = 19;
    await assert.rejects(prepararOferta(emConfirmacao, E, U, pedido), /condições disponíveis mudaram/);
    const regular = await prepararOferta(emConfirmacao, E, U, { ...pedido, valorEsperadoCentavos: 19700 });
    assert.deepEqual([regular.fundador_id, regular.valor_final_centavos], [null, 19700]);
    const cheio = new Banco(); cheio.ocupadas = 20; cheio.confirmadas = 20;
    await assert.rejects(prepararOferta(cheio, E, U, pedido), /condições disponíveis mudaram/);
    const normal = await prepararOferta(cheio, E, U, { ...pedido, valorEsperadoCentavos: 19700 });
    assert.equal(normal.fundador_id, null);
    assert.equal(normal.valor_final_centavos, 19700);
});

test('sem schema, isenta, empresa legada vinculada e plano ativo não criam oferta', async () => {
    for (const configurar of [
        (b: Banco) => { b.instalado = false; }, (b: Banco) => { b.isenta = true; },
        (b: Banco) => { b.linha.provedor_assinatura_id = 'legado'; }, (b: Banco) => { b.linha.plano = 'PREMIUM'; },
    ]) {
        const db = new Banco(); configurar(db);
        await assert.rejects(prepararOferta(db, E, U, pedido));
        assert.equal(db.sql.some(s => s.startsWith('INSERT')), false);
    }
});

test('endpoint legado não contorna escolha de plano, oferta pendente nem ciclo contratado', async () => {
    const db = new Banco();
    await assert.rejects(conferirCheckoutLegado(db, E, 'MENSAL', env));
    assert.equal(await conferirCheckoutLegado(db, E, 'MENSAL', {}), false);
    db.contrato = oferta;
    await assert.rejects(conferirCheckoutLegado(db, E, 'MENSAL', {}));
    db.contrato = null; db.linha.plano = 'ESSENCIAL'; db.linha.provedor_assinatura_id = 'sub_1';
    assert.equal(await conferirCheckoutLegado(db, E, 'MENSAL', {}), true);
    await assert.rejects(conferirCheckoutLegado(db, E, 'ANUAL', {}));
    db.linha.plano = 'UNICO';
    assert.equal(await conferirCheckoutLegado(db, E, 'MENSAL', env), false, 'legado vinculado preservado');
});

test('checkout exige Gestão antes de reservar vaga ou chamar o provedor', async () => {
    const db = new Banco();
    const deps: DepsCobranca = {
        env, provedor: () => ({} as NonNullable<ReturnType<DepsCobranca['provedor']>>),
        withTenantTransaction: async (_s, _e, f) => f(db, { empresaComprovada: E, membershipId: 'm', usuarioId: U, papelAtual: 'ADMINISTRATIVO' }),
        withTransaction: async f => f(db), travarContratacao: async (_e, f) => f(),
    };
    await assert.rejects(iniciarAssinatura({ usuario_id: U } as SessaoAdmin, null, pedido, { requestId: 'r' }, deps), /Somente a Gestão/);
    assert.equal(db.sql.length, 0);
});

test('pagamento requer identificação exata, ciclo, valor, status e data válidos', () => {
    assert.equal(pagamentoDaOferta(oferta, sub, [pago], 'cus_1')?.id, pago.id);
    for (const alt of [{ valorCentavos: 1 }, { valorCentavos: undefined }, { clienteId: 'outra' }, { assinaturaId: 'outra' },
        { status: 'PENDING' }, { status: 'REFUNDED' }, { status: 'RECEIVED_IN_CASH' }, { deleted: true }, { dueDate: '2026-02-30' }])
        assert.equal(pagamentoDaOferta(oferta, sub, [{ ...pago, ...alt }], 'cus_1'), null);
    for (const alt of [{ customer: 'outra' }, { externalReference: 'outra' }, { externalReference: null }, { cycle: 'YEARLY' }])
        assert.equal(pagamentoDaOferta(oferta, { ...sub, ...alt }, [pago], 'cus_1'), null);
    assert.equal(pagamentoDaOferta(oferta, sub, [pago], null), null);
});

test('pagamento posterior divergente não pode ampliar acesso por um pagamento anterior válido', () => {
    const depois = { ...pago, id: 'pay_2', dueDate: '2026-11-09', valorCentavos: 1 };
    for (const lista of [[pago, depois], [depois, pago]]) assert.equal(pagamentoDaOferta(oferta, sub, lista, 'cus_1'), null);
    assert.equal(pagamentoDaOferta(oferta, sub, [pago, { ...depois, status: 'RECEIVED_IN_CASH' }], 'cus_1'), null);
});

// Renovação é sempre de contratação já confirmada; a primeira parcela (em aberto) tem teste próprio abaixo (Astra r1).
const confirmada: Oferta = { ...oferta, estado: 'CONFIRMADA', pagamento_confirmacao_id: 'pay_original' };

test('renovação mensal após 12 meses do Fundador exige 20% de desconto (01/12/2026); pagar atrasado não prolonga os 40%', () => {
    const fim = '2027-10-09T12:00:00.000Z';
    const depois = { ...pago, dueDate: '2027-10-09' };
    assert.equal(pagamentoDaOferta(confirmada, sub, [depois], 'cus_1', fim), null);
    assert.ok(pagamentoDaOferta(confirmada, sub, [{ ...depois, valorCentavos: 15760 }], 'cus_1', fim));
    assert.equal(pagamentoDaOferta(confirmada, sub, [{ ...depois, valorCentavos: 19700 }], 'cus_1', fim), null, 'cheio não é o valor do Fundador no 13º mês');
    assert.ok(pagamentoDaOferta(confirmada, sub, [{ ...pago, dueDate: '2027-09-09', paymentDate: '2027-10-10' }], 'cus_1', fim));
});

test('recontratação depois de interrupção (01/12/2026): depois dos 12 meses espera o cheio, nunca os 20%', () => {
    const fim = '2027-10-09T12:00:00.000Z';
    const depois = { ...pago, dueDate: '2027-10-09' };
    assert.ok(pagamentoDaOferta(confirmada, sub, [{ ...depois, valorCentavos: 19700 }], 'cus_1', fim, true));
    assert.equal(pagamentoDaOferta(confirmada, sub, [{ ...depois, valorCentavos: 15760 }], 'cus_1', fim, true), null);
    assert.ok(pagamentoDaOferta(confirmada, sub, [pago], 'cus_1', fim, true), 'antes do fim, os 40% seguem valendo');
    const semFundador: Oferta = { ...confirmada, fundador_id: null, valor_final_centavos: 19700 };
    assert.ok(pagamentoDaOferta(semFundador, sub, [{ ...depois, valorCentavos: 19700 }], 'cus_1', fim, true), 'sem Fundador o sinal não muda nada');
});

test('Astra r1 (P1): renovação reagendada segue cobrando os 40% até a primeira_data_regular vigente', () => {
    const fim = '2027-10-09T12:00:00.000Z', reagendada = '2027-11-09';
    const antes = { ...pago, dueDate: '2027-10-09' }, em = { ...pago, dueDate: reagendada };
    assert.ok(pagamentoDaOferta(confirmada, sub, [antes], 'cus_1', fim, false, reagendada), 'vencimento depois do fim, antes da data reagendada: 40%');
    assert.equal(pagamentoDaOferta(confirmada, sub, [{ ...antes, valorCentavos: 15760 }], 'cus_1', fim, false, reagendada), null);
    assert.ok(pagamentoDaOferta(confirmada, sub, [{ ...em, valorCentavos: 15760 }], 'cus_1', fim, false, reagendada), 'na data reagendada: 20%');
    assert.equal(pagamentoDaOferta(confirmada, sub, [em], 'cus_1', fim, false, reagendada), null);
    assert.ok(pagamentoDaOferta(confirmada, sub, [{ ...em, valorCentavos: 19700 }], 'cus_1', fim, true, reagendada), 'recontratada: cheio na data reagendada');
});

test('Astra r1 (P2): primeira parcela em aberto vale o preço aceito, mesmo vencendo no último dia dos 12 meses', () => {
    const fim = '2027-10-09T12:00:00.000Z';
    const ultimoDia = { ...pago, dueDate: '2027-10-09' };
    assert.ok(pagamentoDaOferta(oferta, sub, [ultimoDia], 'cus_1', fim, true), 'recontratação aceita antes do instante do fim');
    assert.equal(pagamentoDaOferta(oferta, sub, [{ ...ultimoDia, valorCentavos: 19700 }], 'cus_1', fim, true), null);
    assert.ok(pagamentoDaOferta(oferta, sub, [ultimoDia], 'cus_1', fim, false, '2027-10-09'));
    // Astra r2 (P1): a MESMA parcela, reprocessada depois da confirmação, sem registro de renovação, continua aceita.
    const confirmadaPorEla: Oferta = { ...oferta, estado: 'CONFIRMADA', pagamento_confirmacao_id: ultimoDia.id };
    assert.ok(pagamentoDaOferta(confirmadaPorEla, sub, [ultimoDia], 'cus_1', fim, true));
    assert.equal(pagamentoDaOferta(confirmadaPorEla, sub, [{ ...ultimoDia, valorCentavos: 19700 }], 'cus_1', fim, true), null);
    assert.equal(pagamentoDaOferta(confirmadaPorEla, sub, [{ ...ultimoDia, id: 'pay_seguinte' }], 'cus_1', fim, true), null, 'outra parcela no mesmo vencimento já é regular');
});

test('segundo pagamento anual do Fundador é o de continuidade (20%) mesmo se primeiro pagamento foi confirmado atrasado', () => {
    const anual: Oferta = { ...oferta, ciclo: 'ANUAL', estado: 'CONFIRMADA', pagamento_confirmacao_id: pago.id, valor_final_centavos: 118200, valor_regular_centavos: 197000 };
    const a = { ...sub, cycle: 'YEARLY' };
    const p = { ...pago, id: 'renovacao', dueDate: '2027-10-09', valorCentavos: 118200 };
    assert.equal(pagamentoDaOferta(anual, a, [p], 'cus_1', '2027-10-20T12:00:00.000Z'), null);
    assert.ok(pagamentoDaOferta(anual, a, [{ ...p, valorCentavos: 157600 }], 'cus_1', '2027-10-20T12:00:00.000Z'));
    assert.equal(pagamentoDaOferta(anual, a, [{ ...p, valorCentavos: 197000 }], 'cus_1', '2027-10-20T12:00:00.000Z'), null);
    // Sem Fundador, o anual renova pelo valor cheio (regra anterior preservada).
    const semFundador: Oferta = { ...anual, fundador_id: null, valor_final_centavos: 197000 };
    assert.ok(pagamentoDaOferta(semFundador, a, [{ ...p, valorCentavos: 197000 }], 'cus_1'));
    assert.equal(pagamentoDaOferta(semFundador, a, [{ ...p, valorCentavos: 157600 }], 'cus_1'), null);
});

test('confirmar oferta persiste vaga e contrato uma vez; reentrega não atualiza histórico', async () => {
    const db = new Banco(); await prepararOferta(db, E, U, pedido);
    assert.deepEqual(await confirmarOfertaPaga(db, E, sub, [pago], 'cus_1'), { id: 'contrato', plano: 'ESSENCIAL' });
    const escritas = db.sql.filter(s => s.startsWith('UPDATE')).length;
    assert.equal(await confirmarOfertaPaga(db, E, sub, [pago], 'cus_1'), null);
    assert.equal(db.sql.filter(s => s.startsWith('UPDATE')).length, escritas);
    assert.equal(db.propria?.estado, 'CONFIRMADA');
});

test('pagamento errado não confirma; confirmação de outra empresa não é aceita', async () => {
    const db = new Banco(); await prepararOferta(db, E, U, pedido);
    await assert.rejects(confirmarOfertaPaga(db, E, { ...sub, externalReference: 'outra' }, [pago], 'cus_1'), /não corresponde/);
    assert.equal(db.contrato?.estado, 'EM_ABERTO');
    assert.equal(db.propria?.estado, 'RESERVADA');
    assert.equal(db.sql.some(s => s.startsWith('UPDATE')), false);
});

test('consulta não oferece plano novo à empresa isenta ou contrato já ativo', async () => {
    const db = new Banco(); db.isenta = true;
    assert.equal((await consultarOfertas(db, E, env))?.habilitado, false);
    db.isenta = false; db.linha.plano = 'PREMIUM';
    assert.equal((await consultarOfertas(db, E, env))?.habilitado, false);
});

test('conversão do provedor exige centavos exatos e não aceita strings ou valores não finitos', () => {
    assert.equal(valorDoProvedor(118.2), 11820);
    for (const valor of ['118.20', 1.001, NaN, Infinity, -1, 0, null]) assert.equal(valorDoProvedor(valor), null);
});

function checkoutSintetico(db: Banco) {
    let criada: AssinaturaProvedor | null = null;
    let criacoes = 0;
    let valorFatura = 11820;
    const provedor: ClienteAsaas = {
        buscarClientePorReferencia: async () => ({ id: 'cus_1', externalReference: E, cpfCnpj: '00000000000191' }),
        criarCliente: async () => { throw new Error('Cliente já existe no mock.'); },
        obterAssinatura: async () => criada,
        listarAssinaturasPorReferencia: async () => criada ? [criada] : [],
        criarAssinatura: async input => {
            assert.equal(input.valorCentavos, 11820);
            assert.ok(db.eventos.some(e => e.evento_id.startsWith('kidmais:criacao:')), 'intenção durável precede POST');
            criacoes++; criada = { ...sub }; return criada;
        },
        listarCobrancasDaAssinatura: async () => [{ ...pago, status: 'PENDING', valorCentavos: valorFatura, invoiceUrl: 'https://sandbox.asaas.com/i/pay_1' }],
        removerAssinatura: async () => { throw new Error('Não deve remover nesta operação.'); },
    };
    const deps: DepsCobranca = { env, provedor: () => provedor,
        withTenantTransaction: async (_s, _e, f) => f(db, { empresaComprovada: E, membershipId: 'm', usuarioId: U, papelAtual: 'REPRESENTANTE_AUTORIZADO' }),
        withTransaction: async f => f(db), travarContratacao: async (_e, f) => f() };
    return { deps, criacoes: () => criacoes, adulterar: () => { valorFatura = 1; } };
}

test('checkout novo cria pelo snapshot, retoma sem duplicar e não libera acesso antes de pagar', async () => {
    const db = new Banco(); const f = checkoutSintetico(db);
    const iniciar = () => iniciarAssinatura({ usuario_id: U } as SessaoAdmin, null, pedido, { requestId: 'r' }, f.deps);
    const primeiro = await iniciar();
    assert.equal(primeiro.urlPagamento, 'https://sandbox.asaas.com/i/pay_1');
    assert.equal(primeiro.reaproveitada, false);
    const segundo = await iniciar();
    assert.equal(segundo.reaproveitada, true);
    assert.equal(f.criacoes(), 1);
    assert.equal(db.linha.situacao, 'TESTE');
    assert.equal(db.linha.plano, 'UNICO');
    assert.equal(db.contrato?.estado, 'EM_ABERTO');
    assert.equal(db.propria?.estado, 'RESERVADA');
});

test('fatura divergente não é apresentada; retry reencontra assinatura sem emitir outra', async () => {
    const db = new Banco(); const f = checkoutSintetico(db); f.adulterar();
    const iniciar = () => iniciarAssinatura({ usuario_id: U } as SessaoAdmin, null, pedido, { requestId: 'r' }, f.deps);
    await assert.rejects(iniciar(), /cobrança não corresponde/);
    await assert.rejects(iniciar(), /cobrança não corresponde/);
    assert.equal(f.criacoes(), 1);
    assert.equal(db.linha.provedor_assinatura_id, null);
    assert.equal(db.linha.situacao, 'TESTE');
});

test('sincronização vincula o plano pago; reentrega não consome vaga nem confirma contrato de novo', async () => {
    const db = new Banco(); const f = checkoutSintetico(db);
    await iniciarAssinatura({ usuario_id: U } as SessaoAdmin, null, pedido, { requestId: 'r' }, f.deps);
    const provider = f.deps.provedor()!;
    provider.listarCobrancasDaAssinatura = async () => [pago];
    await sincronizarEmpresa(db, E, { provedor: provider }, { tipo: 'RECONCILIACAO' });
    assert.equal(db.linha.plano, 'ESSENCIAL');
    assert.equal(db.linha.situacao, 'ATIVA');
    assert.equal(db.contrato?.estado, 'CONFIRMADA');
    const gravacoes = db.sql.filter(s => s.startsWith('UPDATE assinatura_')).length;
    await sincronizarEmpresa(db, E, { provedor: provider }, { tipo: 'RECONCILIACAO' });
    assert.equal(db.sql.filter(s => s.startsWith('UPDATE assinatura_')).length, gravacoes);
    const periodo = db.linha.periodo_atual_fim;
    provider.listarCobrancasDaAssinatura = async () => [pago, { ...pago, id: 'cash', status: 'RECEIVED_IN_CASH', dueDate: '2026-11-09' }];
    await assert.rejects(sincronizarEmpresa(db, E, { provedor: provider }, { tipo: 'RECONCILIACAO' }), /não corresponde/);
    assert.equal(db.linha.periodo_atual_fim, periodo);
});

test('plano confirmado retoma cobrança sem preços legados; encerrado nunca recria pelo preço antigo', async () => {
    const db = new Banco(); const f = checkoutSintetico(db);
    const s = { usuario_id: U } as SessaoAdmin;
    await iniciarAssinatura(s, null, pedido, { requestId: 'r' }, f.deps);
    await confirmarOfertaPaga(db, E, sub, [pago], 'cus_1'); db.linha.plano = 'ESSENCIAL';
    const r = await iniciarAssinatura(s, null, { ciclo: 'MENSAL' }, { requestId: 'r' }, f.deps);
    assert.equal(r.reaproveitada, true);
    f.deps.provedor()!.obterAssinatura = async () => null;
    await assert.rejects(iniciarAssinatura(s, null, { ciclo: 'MENSAL' }, { requestId: 'r' }, f.deps), /recontratação/);
    assert.equal(f.criacoes(), 1);
});

test('D3: data do pagamento é a mais antiga informada pelo provedor (boleto: dia pago); sem data, null (nunca o relógio)', () => {
    assert.equal(dataDoPagamento({ paymentDate: '2026-11-11', confirmedDate: null, clientPaymentDate: '2026-11-08' }), '2026-11-08');
    assert.equal(dataDoPagamento({ paymentDate: '2026-11-09', confirmedDate: '2026-11-07' }), '2026-11-07');
    assert.equal(dataDoPagamento({ paymentDate: '2026-11-09' }), '2026-11-09');
    assert.equal(dataDoPagamento({ paymentDate: null, confirmedDate: null, clientPaymentDate: null }), null);
    assert.equal(dataDoPagamento({ paymentDate: '11/09/2026', clientPaymentDate: 'x' }), null, 'formato inválido não conta');
});

test('Astra r1 (P1): recontratação com os 40% vigentes — anual pelo preço do plano, sem Fundador; mensal mantém a concessão', async () => {
    const db = new Banco();
    db.propria = { id: 'conc', estado: 'CONFIRMADA', vigente: true, beneficio_fim: '2027-10-09T12:00:00.000Z' };
    const c = await consultarOfertas(db, E, env);
    const essencial = c!.planos.find(p => p.id === 'essencial')!;
    assert.deepEqual([c?.fundador, c?.fundadorRecontratacao], [true, true]);
    assert.equal(c?.concessaoInterrompida, true, 'Astra r2: tela apresenta a concessão como histórica');
    assert.equal((await consultarOfertas(new Banco(), E, env))?.concessaoInterrompida, false, 'campanha nova não é interrupção');
    assert.equal(essencial.anual, essencial.anualRegular, 'tela mostra o anual pelo preço do plano');
    assert.notEqual(essencial.mensal, essencial.mensalRegular, 'mensal segue com os 40%');
    await assert.rejects(prepararOferta(db, E, U, { ...pedido, ciclo: 'ANUAL', valorEsperadoCentavos: valorComercial('essencial', 'anual', true) }),
        'anual com 40% recusado: o valor mudou');
    const anual = await prepararOferta(db, E, U, { ...pedido, ciclo: 'ANUAL', valorEsperadoCentavos: essencial.anualRegular });
    assert.deepEqual([anual.fundador_id, anual.valor_final_centavos], [null, essencial.anualRegular]);
    const comAnualAberta = await consultarOfertas(db, E, env);
    assert.equal(comAnualAberta!.planos.find(p => p.id === 'essencial')!.anual, essencial.anualRegular, 'anual em aberto não volta a anunciar 40%');
    const mensal = new Banco();
    mensal.propria = { ...db.propria, estado: 'CONFIRMADA' };
    const m = await prepararOferta(mensal, E, U, { ...pedido, valorEsperadoCentavos: essencial.mensal });
    assert.deepEqual([m.fundador_id, m.valor_final_centavos], ['conc', essencial.mensal]);
});

test('Astra r3 (P2): assinatura encerrada sem recontratação marca a concessão como histórica mesmo sem campanha ou novos planos', async () => {
    const db = new Banco();
    db.propria = { id: 'conc', estado: 'CONFIRMADA', vigente: true, beneficio_fim: '2027-10-09T12:00:00.000Z' };
    db.linha = { ...db.linha, plano: 'ESSENCIAL', provedor_assinatura_id: 'sub_1', situacao: 'ENCERRADA' };
    db.interrompida = true;
    const sem = await consultarOfertas(db, E, {} as typeof env);
    assert.equal(sem?.habilitado, false, 'novos planos desligados: situacaoFundador nem é consultada');
    assert.equal(sem?.concessaoInterrompida, true);
    const consulta = db.sql.find(s => s.includes('AS concessao_interrompida'))!;
    assert.match(consulta, /encerrada\.situacao = 'ENCERRADA' AND encerrada\.encerrada_em > f\.confirmada_em/);
    assert.doesNotMatch(consulta, /clock_timestamp|CANCELADA_FIM_PERIODO/);
    db.interrompida = false;
    assert.equal((await consultarOfertas(db, E, {} as typeof env))?.concessaoInterrompida, false, 'assinatura mantida: não é histórica');
});

/** P2-R1 (revisão de 31c5704d): com oferta pendente, a consulta devolve a condição PERSISTIDA dela, não a disponibilidade atual. */
test('oferta pendente: regular continua regular quando uma vaga é liberada; Fundador aceito continua Fundador com as vagas em confirmação', async () => {
    const regular = new Banco(); regular.ocupadas = 20; regular.confirmadas = 19;
    const r = await prepararOferta(regular, E, U, { ...pedido, valorEsperadoCentavos: 19700 });
    assert.deepEqual([r.fundador_id, r.valor_final_centavos], [null, 19700]);
    regular.ocupadas = 19; // outra reserva liberada: uma oferta NOVA teria Fundador
    const c = await consultarOfertas(regular, E, env);
    assert.deepEqual([c?.fundador, c?.aguardandoVaga, c?.pendente?.valorCentavos], [false, false, 19700], 'tela não anuncia Fundador para oferta regular');
    assert.deepEqual(await prepararOferta(regular, E, U, { ...pedido, valorEsperadoCentavos: 19700 }), r, 'retomada mantém o preço regular, sem concessão');
    const fundador = new Banco(); fundador.ocupadas = 19; fundador.confirmadas = 0;
    const f = await prepararOferta(fundador, E, U, pedido);
    assert.equal(f.fundador_id, 'vaga');
    fundador.ocupadas = 20; fundador.confirmadas = 19; // lote cheio em confirmação: uma oferta NOVA seria regular
    const cf = await consultarOfertas(fundador, E, env);
    assert.deepEqual([cf?.fundador, cf?.aguardandoVaga, cf?.pendente?.valorCentavos], [true, false, 11820], 'Fundador aceito segue anunciado');
});
