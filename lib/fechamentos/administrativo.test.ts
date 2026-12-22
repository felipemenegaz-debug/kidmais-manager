/* eslint-disable @typescript-eslint/no-explicit-any */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const req = createRequire(import.meta.url);
const empresaA = 'aaaaaaaa-0000-4000-8000-00000000000a';
const empresaB = 'bbbbbbbb-0000-4000-8000-00000000000b';
const clienteId = '11111111-1111-4111-8111-111111111111';
const aniversarianteId = '22222222-2222-4222-8222-222222222222';
const responsavelId = '33333333-3333-4333-8333-333333333333';
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const token = 'x'.repeat(43), csrf = 'c'.repeat(43);
const origin = 'https://admin.example.invalid';
/** Início da transação de leitura (igual a INICIO_TRANSACAO_LEITURA de lib/db/postgres.ts; conferido no teste de lib/db). */
const INICIO_LEITURA = 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY';
const payload = { pacote: 'pocket', dataFesta: '2027-06-15', horarioBase: 'almoco', ajusteHorario: '0',
    horarioInicio: '11:00', horarioFim: '15:00', statusDisponibilidade: 'disponivel', convidadosPagantes: 20,
    buffetDefinicao: 'depois', valorCombinado: '10000,00', formaPagamento: 'pix_avista',
    aniversarianteId, idadeAniversariante: '', adicionaisSelecionados: [] };

/** Harness da fotografia append-only (Pacotes V1, Marco 1). Não altera a regra do produto. */
function responderFotografia(sql: string) {
    const compact = sql.replace(/\s+/g, ' ').trim();
    if (compact.startsWith('INSERT INTO fechamento_pacote_snapshots'))
        return { rows: [{ id: 'snapshot-unitario' }], rowCount: 1 };
    if (compact.startsWith('SELECT a.id, a.codigo, a.nome') && compact.includes('FROM pacote_adicionais'))
        return { rows: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', codigo: 'PENNE', nome: 'Penne' }], rowCount: 1 };
    if (compact.startsWith('SELECT c.id, c.codigo, c.nome') && compact.includes('FROM pacote_buffet_categorias'))
        return { rows: [{ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', codigo: 'SALGADOS', nome: 'Salgados', modo_itens: 'TODOS_ATIVOS', escolhas_min: 1, escolhas_max: 4 }], rowCount: 1 };
    if (compact.startsWith('INSERT INTO fechamento_pacote_composicao'))
        return { rows: [], rowCount: 1 };
    if (compact.includes('to_regclass'))
        return { rows: [{ especificos: false, fotografia: false }], rowCount: 1 };
    if (compact.startsWith('UPDATE fechamentos') && compact.includes('pacote_snapshot_vigente_id'))
        return { rows: [], rowCount: 1 };
    return null;
}

/** Loader fechado: postgres e repositórios são fixtures em memória; nenhuma conexão real. */
function ambiente() {
    const state = {
        tenant: empresaA as string, tenantRecusado: false, papelNaEmpresa: 'REPRESENTANTE_AUTORIZADO' as string,
        cliente: { id: clienteId, empresaId: empresaA, status: 'ATIVO', nomeCompleto: 'Cliente fictício unitário', cpf: '52998224725',
            telefone: '11900000000', whatsapp: null, email: 'unitario@example.invalid', cep: '00000000',
            logradouro: 'Rua Fictícia', numero: '1', bairro: 'Teste', cidade: 'Teste', uf: 'SP' } as any,
        aniversariante: { id: aniversarianteId, clienteId, nome: 'Aniversariante fictício', ativo: true },
        responsavel: { id: responsavelId, clienteId, nome: 'Responsável fictício', ativo: true },
        sessao: { id: 'sessao', usuario_id: 'usuario-unitario', papel: 'ADMINISTRATIVO', csrf_hash: hash(csrf),
            revogada: false, ativo: true, expirada: false, ociosa: false, senhaAlterada: false },
        pacote: { id: 'pacote', codigo: 'POCKET', nome: 'Pocket', convidadosMinimos: 20, convidadosMaximos: 150, ativo: true, empresaId: empresaA } as any,
        consultasPacote: [] as Array<{ empresaId: unknown; codigo: unknown }>, pacotesExtras: [] as any[],
        // Dona da agenda pública (sete ids V1 e regras da Kidmais); por padrão a empresa A, como nos cenários existentes.
        dona: empresaA as string | null,
        indisponivel: false, pricingError: false, auditError: false, pricingInput: null as any, pricingChamadas: 0,
        // F2: tabela do cálculo dublado (reais) e desconto do dia; padrão = 10.000,00 sem desconto, como antes.
        valorBase: 10000, descontoPercentual: 0,
        // Revisão F2: qual prova de tenant rodou; erro de agenda escolhido; capacidade do único salão livre e convidados vistos.
        provas: [] as string[], erroHorario: null as null | [string, number], salaoLivreComporta: null as number | null, convidadosVistos: [] as unknown[],
        // Revisão F2 r2: transação de leitura aberta (READ ONLY), escritas recusadas nela e escrita tentada pela prova dublada.
        somenteLeitura: false, recusasLeitura: [] as string[], escreverNaLeitura: false,
        fechamentos: [] as any[], adicionais: [] as any[], aprovacoes: [] as any[], historico: [] as any[], auditoria: [] as any[], sql: [] as string[],
    };
    const tx = { query: async (sql: string, params: unknown[] = []) => {
        state.sql.push(sql);
        // Revisão F2 r2: dentro da transação READ ONLY o banco recusa escrita e trava (25006); o dublê faz o mesmo e registra.
        if (state.somenteLeitura && /^\s*(INSERT|UPDATE|DELETE)\b|\bFOR\s+(UPDATE|SHARE|NO KEY UPDATE|KEY SHARE)\b/i.test(sql)) {
            state.recusasLeitura.push(sql);
            throw Object.assign(Error('cannot execute ' + sql.trim().split(/\s+/)[0] + ' in a read-only transaction'), { code: '25006' });
        }
        // F2b: 077 (regras de pagamento por empresa) só quando o teste liga state.regras; senão ausente (percentual legado).
        // Depois da proteção READ ONLY (Astra r2, P3): a leitura das regras passa pela mesma recusa de escrita e trava.
        if (sql.includes("to_regclass('public.empresa_regras_pagamento')")) return { rows: [{ ok: Boolean((state as any).regras) }] };
        if (sql.includes('FROM public.empresa_regras_pagamento')) return { rows: params[0] === empresaA && (state as any).regras ? [(state as any).regras] : [] };
        if (sql.includes('FROM sessoes_administrativas s JOIN usuarios_administrativos')) {
            // Modela os predicados do SELECT real, sem substituir consultarSessao.
            for (const predicate of ['s.revogado_em IS NULL', 'u.ativo', 's.expira_em>clock_timestamp()', "interval '30 minutes'", 's.autenticado_em>=u.senha_alterada_em']) assert(sql.includes(predicate));
            const s = state.sessao;
            return { rows: params[0] === hash(token) && !s.revogada && s.ativo && !s.expirada && !s.ociosa && !s.senhaAlterada ? [s] : [] };
        }
        if (sql.startsWith('UPDATE sessoes_administrativas') || /^SELECT id FROM (clientes|aniversariantes|responsaveis_adicionais) WHERE/.test(sql)) return { rows: [] };
        // E4 (paywall na guarda): empresa efetiva da sessão, relógio e 067 ausente = sem cobrança, como hoje.
        if (sql.includes('FROM memberships m JOIN empresas e ON e.id = m.empresa_id') && sql.includes('LIMIT 2')) return { rows: state.tenantRecusado ? [] : [{ id: state.tenant }] };
        if (sql.includes('to_char(clock_timestamp() AT TIME ZONE')) return { rows: [{ agora: '2026-10-07T12:00:00.000Z' }] };
        if (sql.includes("to_regclass('public.empresa_assinaturas')")) return { rows: [{ ok: false }] };
        // empresaDonaDaConfigLegada: sem AGENDA_PUBLICA_EMPRESA_ID, a empresa de código kidmais.
        if (sql === "SELECT id FROM empresas WHERE codigo = 'kidmais'") return { rows: state.dona ? [{ id: state.dona }] : [] };
        if (sql === "SELECT id FROM empresas WHERE status <> 'DESATIVADA' LIMIT 2") return { rows: [{ id: empresaA }, { id: empresaB }] };
        if (sql === 'SELECT id FROM empresas WHERE id = $1::uuid') return { rows: [] };
        // Rev. 3: entrada trava a configuração da agenda da empresa comprovada (compartilhada; a linha já vem do tenant).
        if (sql.startsWith("SELECT pg_advisory_xact_lock_shared(hashtextextended('kidmais:agenda-config:'") || sql.startsWith("SELECT set_config('kidmais.agenda_config_empresa'")) {
            assert.equal(params[0], state.tenant); return { rows: [] };
        }
        if (sql.includes('pg_locks')) return { rows: [{ ok: true, empresa: params[0] ?? state.tenant }] };
        if (sql.includes('FROM pacotes') && sql.includes('WHERE empresa_id = $1::uuid')) {
            // Mesmos predicados do SELECT real: empresa comprovada, código, vigente, ativo e não arquivado.
            for (const predicate of ['codigo = $2', 'AND vigente', 'AND ativo', 'arquivado_em IS NULL']) assert(sql.includes(predicate));
            state.consultasPacote.push({ empresaId: params[0], codigo: params[1] });
            const linhas = [state.pacote, ...state.pacotesExtras].filter((x: any) => x.empresaId === params[0] && x.codigo === params[1] && x.ativo && x.vigente !== false && !x.arquivadoEm);
            return { rows: linhas.map((x: any) => ({ id: x.id, codigo: x.codigo, nome: x.nome, descricao: null, convidados_minimos: x.convidadosMinimos, convidados_maximos: x.convidadosMaximos, duracao_minutos: 240, ordem_exibicao: 1, ativo: x.ativo, empresa_id: x.empresaId })) };
        }
        if (/^(SAVEPOINT|RELEASE SAVEPOINT) marketing_conversao_automatica$/.test(sql)) return { rows: [], rowCount: null };
        const fotografia = responderFotografia(sql);
        if (fotografia) return fotografia;
        // F3a-1: intenção já usada (auditoria FECHAMENTO_CRIADO do cliente) e o estado ATUAL do fechamento devolvido.
        if (sql.includes("FROM auditoria WHERE cliente_id=$1 AND acao='FECHAMENTO_CRIADO' AND dados_depois->>'chaveIntencao'=$2")) {
            return { rows: state.auditoria.filter((v: any) => v.clienteId === params[0] && v.acao === 'FECHAMENTO_CRIADO' && v.dadosDepois?.chaveIntencao === params[1])
                .map((v: any) => ({ entidade_id: v.entidadeId, usuario_id: v.usuarioId, resumo: v.dadosDepois.resumoPedido ?? null })) };
        }
        if (sql === 'SELECT status FROM fechamentos WHERE id=$1 AND empresa_id=$2::uuid AND cliente_id=$3') {
            return { rows: state.fechamentos.filter((f: any) => f.id === params[0] && params[1] === state.tenant && f.clienteId === params[2]).map((f: any) => ({ status: f.status })) };
        }
        throw Error('SQL não permitido no mock: ' + sql);
    } };
    const transacao = async (fn: any) => {
        const nomes = ['fechamentos', 'adicionais', 'aprovacoes', 'historico', 'auditoria'] as const;
        const antes = nomes.map(k => structuredClone(state[k]));
        try { return await fn(tx); } catch (e) { nomes.forEach((k, i) => { state[k] = antes[i]; }); throw e; }
    };
    const mocks: Record<string, any> = {};
    const cache: Record<string, any> = {};
    function nomeArquivo(input: string) {
        const base = resolve(input);
        return [base, base + '.ts', base + '.tsx', base + '/index.ts'].find(p => existsSync(p) && /\.(ts|tsx|css)$/.test(p)) ?? base;
    }
    function mock(path: string, value: any) { mocks[nomeArquivo(path)] = value; }
    function load(path: string): any {
        const file = nomeArquivo(path);
        if (file in mocks) return mocks[file];
        if (file in cache) return cache[file];
        if (file.includes('/identidade/') || file.includes('\\identidade\\')) throw Error('OTP nunca deve ser carregado pelo fluxo administrativo');
        if (file.endsWith('.css')) return {};
        const exports = {}; cache[file] = exports;
        const source = readFileSync(file, 'utf8');
        const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
        new Function('require', 'exports', 'window', 'fetch', 'requestAnimationFrame', code)((n: string) => n in mocks ? mocks[n] : n.startsWith('@/') ? load(n.slice(2)) : n.startsWith('.') ? load(resolve(dirname(file), n)) : n === 'pg' ? (() => { throw Error('Conexão proibida'); })() : req(n), exports, mocks.__window, mocks.__fetch, (fn: () => void) => fn());
        return exports;
    }
    // withTransacaoLeitura: registra o início (o mesmo comando do real, conferido em lib/db/transacao-leitura.test.ts) e liga
    // a recusa de escrita do dublê.
    const transacaoLeitura = async (fn: any) => {
        state.sql.push(INICIO_LEITURA); state.somenteLeitura = true;
        try { const r = await fn(tx); state.sql.push('COMMIT'); return r; } catch (e) { state.sql.push('ROLLBACK'); throw e; } finally { state.somenteLeitura = false; }
    };
    mock('lib/db/postgres', { db: () => tx, withTransaction: transacao, withTransacaoLeitura: transacaoLeitura });
    // Prova de tenant real tem teste próprio; aqui só entrega a empresa comprovada da sessão.
    const provaDublada = (nome: string) => async (executor: any, sessao: any, _pedida: any, work: any) => {
        assert.equal(executor, tx); state.provas.push(nome);
        // Mesmo erro que provarTenant lança (classe real carregada pelo harness).
        if (state.tenantRecusado) { const { PacoteAdminError } = load('lib/comercial/pacotes-admin'); throw new PacoteAdminError('TENANT_NAO_COMPROVADO', 'A sessão administrativa não comprova a empresa autorizada.', 403); }
        // Revisão F2 r2: um callback que tentasse gravar dentro da transação da prévia.
        if (state.escreverNaLeitura) await executor.query('UPDATE empresas SET nome = nome WHERE id = $1::uuid', [state.tenant]);
        return work(executor, { empresaComprovada: state.tenant, membershipId: 'membership', usuarioId: sessao.usuario_id, papelAtual: state.papelNaEmpresa });
    };
    mock('lib/saas/provar-tenant', { executarNoTenant: provaDublada('COM_TRAVA'), executarNoTenantLeitura: provaDublada('LEITURA') });
    mock('lib/clientes/repositories', {
        buscarClienteCanonicoPorId: async () => state.cliente,
        buscarClientePorId: async () => state.cliente,
        listarAniversariantesDoCliente: async () => [state.aniversariante], listarResponsaveisDoCliente: async () => [state.responsavel],
        registrarEventoHistorico: async (v: any, executor: any) => { assert.equal(executor, tx); state.historico.push(v); },
        registrarAuditoria: async (v: any, executor: any) => { assert.equal(executor, tx); if (state.auditError) throw Error('Auditoria indisponível'); state.auditoria.push(v); },
    });
    mock('lib/clientes/repositories/auditoria.repository', {});
    mock('lib/clientes/services', load('lib/clientes/services/errors'));
    // Repositório REAL de pacotes (busca da empresa comprovada) sobre a tabela fictícia; o catálogo público segue recusado.
    const repositorioPacotes = load('lib/comercial/repositories/comercial.repository.ts');
    mock('lib/comercial/repositories', { buscarPacoteAtivoPorCodigo: repositorioPacotes.buscarPacoteAtivoPorCodigo, buscarPacoteVigenteDaEmpresaPorCodigo: repositorioPacotes.buscarPacoteVigenteDaEmpresaPorCodigo });
    // Agenda por empresa/unidade (062): o escopo é resolvido na mesma transação, pela empresa comprovada.
    mock('lib/disponibilidade/escopo', { escopoDaEmpresa: async (executor: any, empresaId: string, unidade?: string | null) => {
        assert.equal(executor, tx); assert.equal(empresaId, state.tenant);
        return { empresaId, estabelecimentoId: unidade ?? null };
    } });
    const { AvailabilityServiceError } = load('lib/disponibilidade/services/errors');
    mock('lib/disponibilidade/services', { revalidarHorarioSelecionado: async (i: any, executor: any) => {
        assert.equal(executor, tx); state.convidadosVistos.push(i.convidados);
        if (state.erroHorario) throw new AvailabilityServiceError(state.erroHorario[0], 'Erro de agenda dublado: ' + state.erroHorario[0], state.erroHorario[1]);
        // Capacidade por salão (S-C): o único salão livre comporta N; o real recusa assim quando recebe os convidados.
        if (state.salaoLivreComporta !== null && typeof i.convidados === 'number' && i.convidados > state.salaoLivreComporta)
            throw new AvailabilityServiceError('SEM_SALAO_PARA_CONVIDADOS', 'Nenhum salão livre neste horário comporta ' + i.convidados + ' convidados. Escolha outra data ou fale com o buffet.', 409);
        if (state.indisponivel) throw new AvailabilityServiceError('HORARIO_NAO_DISPONIVEL', 'Este horário não está mais disponível. Escolha uma nova data ou horário para continuar.', 409);
        return { candidato: { inicio: i.inicio, fim: i.fim }, periodo: { configuracaoId: 'agenda-confiavel' } };
    } });
    mock('lib/comercial/services', { calcularResumoComercial: async (input: any) => {
        state.pricingInput = input; state.pricingChamadas++;
        if (state.pricingError) throw Error('PACOTE_INDISPONIVEL');
        const desconto = Math.round(state.valorBase * 100 * state.descontoPercentual / 100) / 100, aplicado = Math.round((state.valorBase - desconto) * 100) / 100;
        return { valorTotalTabela: aplicado, valorTabelaPacoteBase: state.valorBase, valorDescontoPacote: desconto, valorTabelaPacoteAplicado: aplicado, valorAdicionais: 0,
            pacote: { pacote: state.pacote, tabelaPreco: { id: 'tabela' }, precoRegra: { id: 'preco' }, desconto: { regraId: state.descontoPercentual ? 'regra-dia' : null, percentual: state.descontoPercentual, titulo: state.descontoPercentual ? 'Desconto do dia' : null, valor: desconto }, convidadosInformados: 20, convidadosFaturados: 20 }, adicionais: { itens: [] } };
    } });
    mock('lib/fechamentos/repositories', {
        criarFechamento: async (i: any, executor: any) => { assert.equal(executor, tx); const f = { ...i, id: '77777777-7777-4777-8777-777777777777' }; state.fechamentos.push(f); return f; },
        criarFechamentoAdicional: async (i: any) => { state.adicionais.push(i); return i; },
        criarAprovacaoNegociacao: async (i: any) => { state.aprovacoes.push(i); return i; },
    });
    const politica = load('lib/http/admin-origin');
    mock('lib/http/admin-origin.ts', { ...politica, ambientePoliticaAdminAtual: () => ({ ADMIN_AUTH_ORIGIN: origin, NODE_ENV: 'production' }) });
    const route = load('app/api/admin/clientes/[id]/fechamentos/route.ts');
    const rotaPrevia = load('app/api/admin/clientes/[id]/fechamentos/previa/route.ts');
    const { NextRequest } = req('next/server');
    const chamar = async (body: any = payload, options: any = {}) => {
        const method = options.method ?? 'POST';
        const headers = { origin, 'Content-Type': 'application/json', 'x-csrf-token': csrf,
            cookie: `__Host-kidmais_admin=${options.token ?? token}`, ...options.headers };
        const request = new NextRequest(origin + '/api/admin/clientes/' + clienteId + '/fechamentos' + (options.previa ? '/previa' : ''), { method, headers, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) });
        return (options.previa ? rotaPrevia : route)[method](request, { params: Promise.resolve({ id: options.id ?? clienteId }) });
    };
    return { state, chamar, load, mock, external: (name: string, value: any) => { mocks[name] = value; } };
}

test('GET e POST reais: cliente existente, núcleo comercial, origem/ator do servidor, histórico e zero OTP', async () => {
    const a = ambiente();
    assert.equal((await a.chamar(null, { method: 'GET' })).status, 200);
    assert.equal((await a.chamar({ ...payload, responsavelAdicionalId: responsavelId })).status, 201);
    const f = a.state.fechamentos[0];
    assert.equal(f.clienteId, clienteId); assert.equal(f.aniversarianteId, aniversarianteId);
    assert.equal(f.origemFechamento, 'ATENDIMENTO_KIDMAIS'); assert.equal(f.iniciadoPorUsuarioId, 'usuario-unitario');
    assert.equal(f.usuarioResponsavelId, 'usuario-unitario'); assert.equal(f.valorTabela, 10000);
    assert.equal(f.status, 'AGUARDANDO_CONTRATO');
    assert.equal(a.state.historico[0].tipoEvento, 'FECHAMENTO_CRIADO');
    assert.equal(a.state.auditoria[0].atorTipo, 'USUARIO'); assert(a.state.auditoria[0].requestId);
    const sql = a.state.sql.map(s => s.replace(/\s+/g, ' ').trim());
    const fotografia = /^(INSERT INTO fechamento_pacote_snapshots|INSERT INTO fechamento_pacote_composicao|UPDATE fechamentos SET pacote_snapshot_vigente_id )/;
    assert(sql.filter(s => /^(INSERT|DELETE|UPDATE)/.test(s)).every(s => s.startsWith('UPDATE sessoes_administrativas') || fotografia.test(s)));
    assert(sql.some(s => s.startsWith('INSERT INTO fechamento_pacote_snapshots')));
    assert(sql.some(s => s.startsWith('INSERT INTO fechamento_pacote_composicao') && s.includes("'INCLUSO'")));
    assert(sql.some(s => s.startsWith('INSERT INTO fechamento_pacote_composicao') && s.includes("'BUFFET'")));
    assert(sql.some(s => s.startsWith('UPDATE fechamentos') && s.includes('pacote_snapshot_vigente_id IS NULL')));
});

// F3a-1: chave da intenção (idempotência da criação pela auditoria FECHAMENTO_CRIADO).
const CHAVE = '5f0c2b7e-1d4a-4c3b-9e8f-0a1b2c3d4e5f';
test('F3a-1 serviço: mesma chave e mesmo pedido ⇒ 201 e depois 200 reutilizado com o status ATUAL; um fechamento só', async () => {
    const a = ambiente();
    const r1 = await a.chamar({ ...payload, totalTabelaVistoCentavos: 1000000, chaveIntencao: CHAVE });
    assert.equal(r1.status, 201); const c1 = await r1.json(); assert.equal(c1.data.reutilizado, undefined);
    assert.equal(a.state.auditoria[0].dadosDepois.chaveIntencao, CHAVE); assert.match(a.state.auditoria[0].dadosDepois.resumoPedido, /^[0-9a-f]{64}$/);
    a.state.fechamentos[0].status = 'AGUARDANDO_ASSINATURA'; // andou depois da criação
    // Repetição com a chave em maiúsculas e outro total visto (o total visto não entra no resumo do pedido).
    const r2 = await a.chamar({ ...payload, totalTabelaVistoCentavos: 999, chaveIntencao: CHAVE.toUpperCase() });
    assert.equal(r2.status, 200); const c2 = await r2.json();
    assert.deepEqual(c2.data, { fechamentoId: '77777777-7777-4777-8777-777777777777', status: 'AGUARDANDO_ASSINATURA', clienteId, reutilizado: true });
    assert.equal(a.state.fechamentos.length, 1); assert.equal(a.state.auditoria.length, 1); assert.equal(a.state.historico.length, 1);
});
test('F3a-1 serviço: mesma chave com outro pedido ou outro autor ⇒ 409 INTENCAO_JA_USADA e nada gravado', async () => {
    const a = ambiente();
    assert.equal((await a.chamar({ ...payload, totalTabelaVistoCentavos: 1000000, chaveIntencao: CHAVE })).status, 201);
    const outro = await a.chamar({ ...payload, valorCombinado: '9000', totalTabelaVistoCentavos: 1000000, chaveIntencao: CHAVE });
    assert.equal(outro.status, 409); const corpo = await outro.json();
    assert.equal(corpo.codigo, 'INTENCAO_JA_USADA'); assert.equal(corpo.erro, 'Esta confirmação já foi usada em outro pedido.');
    a.state.sessao.usuario_id = 'outro-usuario';
    const autor = await a.chamar({ ...payload, totalTabelaVistoCentavos: 1000000, chaveIntencao: CHAVE });
    assert.equal(autor.status, 409); assert.equal((await autor.json()).codigo, 'INTENCAO_JA_USADA');
    assert.equal(a.state.fechamentos.length, 1); assert.equal(a.state.auditoria.length, 1);
});
test('F3a-1 r2 serviço: cadastro ficou incompleto depois de criar ⇒ a repetição com a chave devolve o criado; sem chave, 409 CADASTRO_INCOMPLETO', async () => {
    const a = ambiente();
    assert.equal((await a.chamar({ ...payload, totalTabelaVistoCentavos: 1000000, chaveIntencao: CHAVE })).status, 201);
    a.state.cliente.email = null; // removido no CRM depois da criação
    const r2 = await a.chamar({ ...payload, totalTabelaVistoCentavos: 1000000, chaveIntencao: CHAVE });
    assert.equal(r2.status, 200); assert.equal((await r2.json()).data.reutilizado, true);
    const semChave = await a.chamar({ ...payload, totalTabelaVistoCentavos: 1000000 });
    assert.equal(semChave.status, 409); assert.equal((await semChave.json()).codigo, 'CADASTRO_INCOMPLETO');
    assert.equal(a.state.fechamentos.length, 1); assert.equal(a.state.auditoria.length, 1);
});
test('F3a-1 serviço: sem chave, nada muda (dois pedidos iguais criam dois); chave inválida é 400', async () => {
    const a = ambiente();
    assert.equal((await a.chamar({ ...payload, totalTabelaVistoCentavos: 1000000 })).status, 201);
    assert.equal((await a.chamar({ ...payload, totalTabelaVistoCentavos: 1000000 })).status, 201);
    assert.equal(a.state.fechamentos.length, 2);
    assert.equal(a.state.auditoria.every((x: any) => !('chaveIntencao' in x.dadosDepois)), true);
    assert.equal((await a.chamar({ ...payload, totalTabelaVistoCentavos: 1000000, chaveIntencao: 'nao-e-uuid' })).status, 400);
    assert.equal(a.state.fechamentos.length, 2);
});

test('extras unitários: SKUs próprios e quantidades chegam intactos ao cálculo administrativo', async () => {
    const a = ambiente();
    assert.equal((await a.chamar({ ...payload, adicionaisSelecionados: ['bombom', 'lembrancinha-copo', 'lembrancinha-bola'],
        adicionaisQuantidades: { bombom: 3, 'lembrancinha-copo': 2, 'lembrancinha-bola': 1 } })).status, 201);
    assert.deepEqual(a.state.pricingInput.adicionais, [
        { codigo: 'BOMBOM', quantidade: 3 }, { codigo: 'LEMBRANCINHA_COPO', quantidade: 2 }, { codigo: 'LEMBRANCINHA_BOLA', quantidade: 1 },
    ]);
});
for (const quantidade of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    test(`quantidade extra inválida ${quantidade}: rejeita antes de criar fechamento`, async () => {
        const a = ambiente();
        assert.equal((await a.chamar({ ...payload, adicionaisSelecionados: ['bombom'], adicionaisQuantidades: { bombom: quantidade } })).status, 400);
        assert.equal(a.state.fechamentos.length, 0); assert.equal(a.state.pricingInput, null);
        assert.equal(a.load('lib/fechamentos/comercial-input').traduzirAdicionais(['bombom'], { bombom: quantidade }).ok, false);
    });
}
test('extra opcional: não selecionado não cobra; uma unidade não exige lote mínimo', () => {
    const traduzir = ambiente().load('lib/fechamentos/comercial-input').traduzirAdicionais;
    assert.deepEqual(traduzir([], { bombom: 4 }).itens, []);
    assert.deepEqual(traduzir(['bombom']).itens, [{ codigo: 'BOMBOM', quantidade: 1 }]);
    assert.equal(traduzir(['lembrancinha-personalizada']).ok, false);
    assert.equal(traduzir(['lembrancinha-premium']).ok, false);
});
for (const [caso, options] of [['ausente', { token: '' }], ['malformada', { token: 'invalida' }], ['desconhecida', { token: 'y'.repeat(43) }]] as const) {
    test(`sessão ${caso}: HTTP 401 sem gravação`, async () => { const a = ambiente(); assert.equal((await a.chamar(payload, options)).status, 401); assert.equal(a.state.fechamentos.length, 0); });
}
for (const campo of ['revogada', 'expirada', 'ociosa', 'senhaAlterada', 'ativo'] as const) {
    test(`sessão ${campo}: rejeitada pelo serviço real`, async () => { const a = ambiente(); a.state.sessao[campo] = campo !== 'ativo'; assert.equal((await a.chamar()).status, 401); assert.equal(a.state.fechamentos.length, 0); });
}
test('papel NESTA empresa (membership) decide; o papel global da identidade não autoriza nem recusa', async () => { // @pr:UX
    const a = ambiente(); a.state.papelNaEmpresa = 'VISITANTE'; assert.equal((await a.chamar()).status, 403); // @pr:UX
    assert.equal(a.state.fechamentos.length, 0); // @pr:UX
    a.state.papelNaEmpresa = 'ADMINISTRATIVO'; a.state.sessao.papel = 'VISITANTE'; assert.equal((await a.chamar()).status, 201); // @pr:UX
}); // @pr:UX
for (const headers of [{ origin: 'https://outro.example.invalid' }, { 'x-csrf-token': '' }, { 'x-csrf-token': 'forjado' }]) {
    test(`origem/CSRF inválido ${JSON.stringify(headers)}`, async () => { const a = ambiente(); assert.equal((await a.chamar(payload, { headers })).status, 403); assert.equal(a.state.fechamentos.length, 0); });
}
test('cliente inexistente/inativo/incompleto e CPF inválido', async () => {
    for (const patch of [null, { status: 'INATIVO' }, { email: '' }, { cpf: '00000000000' }]) {
        const a = ambiente(); a.state.cliente = patch === null ? null : { ...a.state.cliente, ...patch };
        assert((await a.chamar()).status >= 400); assert.equal(a.state.fechamentos.length, 0);
    }
});
test('mesclado é apresentado no GET e exige confirmar o canônico em outra URL no POST', async () => {
    const a = ambiente(); a.state.cliente.id = '44444444-4444-4444-8444-444444444444';
    const get = await (await a.chamar(null, { method: 'GET' })).json(); assert.equal(get.data.redirecionadoDe, clienteId);
    assert.equal((await a.chamar()).status, 409); assert.equal(a.state.fechamentos.length, 0);
});
test('aniversariante/responsável de outro cliente ou inativo é recusado', async () => {
    for (const alvo of ['aniversariante', 'responsavel'] as const) for (const campo of ['clienteId', 'ativo']) {
        const a = ambiente(); Object.assign(a.state[alvo], { [campo]: campo === 'ativo' ? false : 'outro-cliente' });
        assert.equal((await a.chamar({ ...payload, responsavelAdicionalId: responsavelId })).status, 409); assert.equal(a.state.fechamentos.length, 0);
    }
});
for (const campo of ['clienteId', 'cpf', 'nomeCliente', 'email', 'logradouro', 'origemFechamento', 'usuarioResponsavelId', 'iniciadoPorUsuarioId', 'admin', 'valorAprovado', 'condicaoAprovada']) {
    test(`payload não pode forjar ${campo}`, async () => { const a = ambiente(); assert.equal((await a.chamar({ ...payload, [campo]: 'forjado' })).status, 400); assert.equal(a.state.fechamentos.length, 0); });
}
test('pacote/horário/convidados/valor/buffet/pagamento/adicionais inválidos não persistem', async () => {
    for (const patch of [{ pacote: 'fora' }, { convidadosPagantes: 151 }, { convidadosPagantes: 19 }, { pacote: 'compacta', convidadosPagantes: 41 }, { valorCombinado: '1,001' }, { valorCombinado: '0' }, { buffetDefinicao: 'inventado' }, { formaPagamento: 'inventada' }, { adicionaisSelecionados: ['inventado'] }, { adicionaisSelecionados: ['mesa-cafe-p', 'mesa-cafe-g'] }, { condicaoPixPretendida: { entrada: '100' } }]) {
        const a = ambiente(); assert((await a.chamar({ ...payload, ...patch })).status >= 400, JSON.stringify(patch)); assert.equal(a.state.fechamentos.length, 0);
    }
    for (const campo of ['indisponivel', 'pricingError'] as const) {
        const a = ambiente(); a.state[campo] = true; assert((await a.chamar()).status >= 400); assert.equal(a.state.fechamentos.length, 0);
    }
});
test('negociação e PIX mantêm aprovação pendente; buffet definido preserva escolhas', async () => {
    const a = ambiente();
    assert.equal((await a.chamar({ ...payload, valorCombinado: '9000', formaPagamento: 'pix_parcelado', condicaoPixPretendida: { entrada: 1000 }, buffetDefinicao: 'agora', buffetBolo: 'Escolha fictícia' })).status, 201);
    assert.equal(a.state.fechamentos[0].status, 'AGUARDANDO_APROVACAO'); assert.equal(a.state.aprovacoes.length, 1);
    assert.equal(a.state.fechamentos[0].buffetStatus, 'DEFINIDO'); assert.equal(a.state.fechamentos[0].buffetBolo, 'Escolha fictícia');
});
test('POST relê cadastro e sessão depois do GET', async () => {
    const a = ambiente(); assert.equal((await a.chamar(null, { method: 'GET' })).status, 200);
    a.state.cliente.status = 'INATIVO'; assert.equal((await a.chamar()).status, 409);
    a.state.cliente.status = 'ATIVO'; a.state.sessao.expirada = true; assert.equal((await a.chamar()).status, 401);
    assert.equal(a.state.fechamentos.length, 0);
});
test('falha de auditoria faz rollback de fechamento, revisão e histórico', async () => {
    const a = ambiente(); a.state.auditError = true;
    assert.equal((await a.chamar({ ...payload, valorCombinado: '9000' })).status, 500);
    for (const k of ['fechamentos', 'adicionais', 'aprovacoes', 'historico', 'auditoria'] as const) assert.equal(a.state[k].length, 0);
});
test('guard pública permanece e rota pública não oferece identidade administrativa', () => {
    const wizard = readFileSync('components/fechamento/FechamentoWizard.tsx', 'utf8');
    assert.match(wizard, /if \(etapa === 6\) \{\s*if \(origemInterna\) \{\s*setErro\([\s\S]*?return false;/);
    const route = readFileSync('app/api/fechamentos/route.ts', 'utf8');
    assert.match(route, /identidadeTipo: z.enum\(\["NOVO_CLIENTE", "CLIENTE_EXISTENTE"\]\)/);
    assert.match(route, /!dados.data.provaIdentidade/); assert.doesNotMatch(route, /criarFechamentoAdministrativo|exigirApiAdmin/);
});

test('POST público continua recusando cliente existente sem prova mesmo com parâmetros administrativos', async () => {
    const a = ambiente(); let criacoes = 0;
    a.mock('lib/fechamentos/services', { criarFechamentoPublicoComIdentidade: async () => { criacoes++; }, isFechamentoServiceError: () => false });
    a.mock('lib/identidade/services', { isIdentityServiceError: () => false });
    const route = a.load('app/api/fechamentos/route.ts');
    const { NextRequest } = req('next/server');
    const body = { ...payload, identidadeTipo: 'CLIENTE_EXISTENTE', nomeCliente: 'Cliente fictício', cpf: '52998224725',
        email: 'unitario@example.invalid', telefone: '11900000000', cep: '00000000', logradouro: 'Rua Fictícia', numero: '1', bairro: 'Teste', cidade: 'Teste', uf: 'SP', nomeAniversariante: 'Fictício',
        admin: true, contexto: 'ADMIN', origem: 'ATENDIMENTO_KIDMAIS', clienteId };
    const res = await route.POST(new NextRequest(origin + '/api/fechamentos?contexto=ADMIN', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    assert.equal(res.status, 401); assert.equal((await res.json()).codigo, 'IDENTIDADE_OBRIGATORIA'); assert.equal(criacoes, 0);
});

test('POST público usa pacote e unidade do servidor e ignora empresa/unidade forjadas', async () => {
    for (const pacoteDeOutraEmpresa of [false, true]) {
        const a = ambiente(); let recebido: any = null;
        if (pacoteDeOutraEmpresa) a.state.pacote.empresaId = empresaB;
        a.mock('lib/comercial/catalogo-publico', { escopoCatalogoPublico: async () => ({ empresaId: empresaA, estabelecimentoId: 'unidade-publica' }) });
        a.mock('lib/disponibilidade/services', {
            revalidarHorarioSelecionado: async (i: any, _tx: any, escopo: any) => {
                assert.deepEqual(escopo, { empresaId: empresaA, estabelecimentoId: 'unidade-publica' });
                return { candidato: { inicio: i.inicio, fim: i.fim }, periodo: { configuracaoId: 'agenda-confiavel' } };
            }, isAvailabilityServiceError: () => false,
        });
        a.mock('lib/identidade/services', { isIdentityServiceError: () => false });
        a.mock('lib/fechamentos/services', {
            criarFechamentoPublicoComIdentidade: async (input: any) => {
                recebido = input;
                return { fechamento: { id: 'fechamento-publico', status: 'RASCUNHO' },
                    cliente: { novo: true, camposFaltantesParaContrato: [] }, aniversariante: { novo: true },
                    resumoComercial: { pacote: { pacote: a.state.pacote, tabelaPreco: {} }, adicionais: { itens: [] } } };
            }, isFechamentoServiceError: () => false,
        });
        const route = a.load('app/api/fechamentos/route.ts');
        const { NextRequest } = req('next/server');
        const body = { ...payload, identidadeTipo: 'NOVO_CLIENTE', nomeCliente: 'Cliente fictício', cpf: '52998224725',
            email: 'unitario@example.invalid', cep: '00000000', logradouro: 'Rua Fictícia', numero: '1', bairro: 'Teste', cidade: 'Teste', uf: 'SP', nomeAniversariante: 'Fictício',
            empresaId: empresaB, estabelecimentoId: 'unidade-forjada' };
        const res = await route.POST(new NextRequest(origin + '/api/fechamentos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
        assert.equal(res.status, pacoteDeOutraEmpresa ? 404 : 201);
        if (pacoteDeOutraEmpresa) assert.equal(recebido, null);
        else {
            assert.equal(recebido.pacoteId, a.state.pacote.id);
            assert.equal(recebido.estabelecimentoId, 'unidade-publica');
            assert.equal(recebido.configuracaoAgendaId, 'agenda-confiavel');
        }
        assert.deepEqual(a.state.consultasPacote, [{ empresaId: empresaA, codigo: 'POCKET' }]);
    }
});

const CONTRATO_GERADO = '44444444-4444-4444-8444-444444444444';
const URL_CONTRATO = '/admin/contratos?contratoId=' + CONTRATO_GERADO + '&pdf=auto';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Executa os handlers reais do formulário com hooks e HTTP em memória. */
async function formulario(opcoes: { rascunho?: string } = {}) {
    const a = ambiente(), states: any[] = [], refs: any[] = [], deps: any[] = [], effects: any[] = [], redirects: string[] = [];
    const pedidosPrevia: any[] = [], pedidosCriacao: any[] = [], controlePrevia: { falhar: boolean; segurar: Promise<void> | null; semPagamento?: boolean } = { falhar: false, segurar: null };
    // Revisão F2: rota da preparação do Kidmais (IA) dublada; cada envio/situação responde pela fila do teste.
    const preparacoes = { pedidos: [] as any[], respostas: [] as Array<(corpo: any) => Response | Promise<Response>> };
    // F3a-1: geração do contrato logo depois de criar (padrão: gerado); a criação pode perder a resposta depois de gravar.
    const contratos = { pedidos: [] as any[], respostas: [] as Array<(corpo: any) => Response | Promise<Response>> };
    // naoEnviar: a confirmação prévia da sessão falha, e o adminFetch real lança `enviado: false` (nada chega ao servidor).
    // recusar: respostas da criação devolvidas SEM chamar o serviço (recusa antes da busca da chave, ex.: 403 de CSRF).
    const controleCriacao = { perderResposta: 0, naoEnviar: 0, recusar: [] as Array<() => Response> };
    a.external('next/navigation', { useRouter: () => ({ replace: (url: string) => redirects.push(url) }) });
    let si = 0, ri = 0, ei = 0;
    a.external('react', {
        useState: (initial: any) => { const i = si++; if (!(i in states)) states[i] = initial; return [states[i], (value: any) => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; },
        useRef: (initial: any) => { const i = ri++; return refs[i] ??= { current: initial }; },
        useCallback: (fn: any) => fn,
        // Marca pública (CalendarioDisponibilidade): sem provedor, o contexto devolve o valor padrão.
        createContext: (padrao: any) => ({ padrao, Provider: () => null }),
        useContext: (contexto: any) => contexto.padrao,
        useMemo: (fn: any) => fn(),
        useEffect: (fn: any, values: any[]) => { const i = ei++; if (!deps[i] || values.some((v, j) => v !== deps[i][j])) { deps[i] = values; effects.push(fn); } },
    });
    a.external('__window', { location: { assign: (url: string) => redirects.push(url) } });
    a.external('__fetch', async (url: string, init: any = {}) => {
        if (url === '/api/admin/autenticacao' && controleCriacao.naoEnviar > 0) { controleCriacao.naoEnviar--; return Response.json({ ok: false, erro: 'fora' }, { status: 503 }); }
        if (url === '/api/admin/autenticacao') return Response.json({ ok: true, data: { sessaoId: a.state.sessao.id, usuarioId: a.state.sessao.expirada ? null : 'usuario-unitario', csrf, contexto: { empresaAtual: { id: empresaA } } } });
        // Admin lê a agenda da empresa comprovada (062); a API pública (sem tenant) não é usada pelo wizard.
        assert(!url.startsWith('/api/disponibilidade'), 'wizard admin não usa a disponibilidade pública');
        if (url.startsWith('/api/admin/disponibilidade?')) return Response.json({ dias: [{ periodos: [{ codigo: 'TURNO_1', horarios: [{ inicio: '11:00', fim: '15:00', ajusteMinutos: 0, status: 'DISPONIVEL' }] }, { codigo: 'TURNO_2', configuracaoId: 'cfg-noite', nome: 'Noite', horarios: [{ inicio: '17:30', fim: '21:30', ajusteMinutos: 30, status: 'DISPONIVEL' }] }] }], unidades: [] });
        // Admin lê adicionais pela rota com Tenant Context; a pública (fechada desde a PR-A) não é usada.
        if (url.startsWith('/api/admin/fechamentos/adicionais?')) return Response.json({ adicionais: [] });
        if (url === '/api/admin/inteligencia/preparacoes') {
            const corpo = JSON.parse(init.body); preparacoes.pedidos.push(corpo);
            if (corpo.acao === 'abrir') return Response.json({ ok: true, data: { disponivel: true, referencia: { operacaoId: opcoes.rascunho, versao: 1, payloadHash: 'a'.repeat(64) }, expiraEm: '', pendencias: [],
                campos: { pacote: payload.pacote, convidadosPagantes: payload.convidadosPagantes, aniversarianteId, idadeAniversariante: null, temaFesta: null, dataFesta: payload.dataFesta, horarioBase: 'almoco', horarioDesejado: null } } });
            const resposta = preparacoes.respostas.shift(); assert(resposta, 'resposta da preparação não programada: ' + corpo.acao);
            return resposta(corpo);
        }
        assert(!url.startsWith('/api/fechamentos/adicionais'), 'wizard admin não usa a rota pública de adicionais');
        if (url === '/api/admin/contratos') {
            const corpo = JSON.parse(init.body); contratos.pedidos.push(corpo);
            const resposta = contratos.respostas.shift();
            return resposta ? resposta(corpo) : Response.json({ ok: true, data: { reutilizado: false, versao: { contratoId: CONTRATO_GERADO } } }, { status: 201 });
        }
        // F2: a revisão pede a prévia (só leitura) antes de deixar confirmar; o teste pode atrasar ou derrubar a resposta.
        const previa = url === `/api/admin/clientes/${clienteId}/fechamentos/previa`;
        if (!previa) assert.equal(url, `/api/admin/clientes/${clienteId}/fechamentos`);
        if (previa) { pedidosPrevia.push(JSON.parse(init.body)); if (controlePrevia.falhar) return Response.json({ ok: false, erro: 'Falha simulada.' }, { status: 500 }); if (controlePrevia.segurar) await controlePrevia.segurar; }
        else if (init.method === 'POST') { pedidosCriacao.push(JSON.parse(init.body)); const recusa = controleCriacao.recusar.shift(); if (recusa) return recusa(); }
        const resposta = await a.chamar(init.body ? JSON.parse(init.body) : null, { method: init.method ?? 'GET', headers: Object.fromEntries(new Headers(init.headers)), previa });
        if (previa && controlePrevia.semPagamento && resposta.ok) { const b = await resposta.json(); delete b.data.pagamento; return Response.json(b, { status: resposta.status }); }
        if (!previa && init.method === 'POST' && controleCriacao.perderResposta > 0) { controleCriacao.perderResposta--; throw new TypeError('resposta perdida depois de gravar'); }
        return resposta;
    });
    const Component = a.load('components/admin/FechamentoAdminWizard.tsx').default;
    function render() { si = ri = ei = 0; const tree = Component({ clienteId, rascunho: opcoes.rascunho });while (effects.length) effects.shift()(); return tree; }
    function nodes(root: any): any[] { return !root || typeof root !== 'object' ? [] : Array.isArray(root) ? root.flatMap(nodes) : [root, ...nodes(root.props?.children)]; }
    // Os componentes do mecanismo de erros de formulário (N1/N2) são puros: expandidos para o texto chegar ao teste.
    const PUROS = new Set(['AvisoGlobal', 'ResumoErros', 'MensagemCampo']);
    function text(root: any): string { return root === null || root === undefined ? '' : Array.isArray(root) ? root.map(text).join(' ') : typeof root === 'object' ? (typeof root.type === 'function' && PUROS.has(root.type.name) ? text(root.type(root.props)) : text(root.props?.children)) : String(root); }
    function field(label: string, value: string) {
        const l = nodes(render()).find(n => n.type === 'label' && text(n).startsWith(label)); assert(l, label);
        const input = nodes(l).find(n => ['select', 'input', 'textarea'].includes(n.type));
        input.props.onChange({ target: { value } });
    }
    render(); await new Promise(resolve => setImmediate(resolve));
    async function preencher() {
        const calendar = nodes(render()).find(n => n.type?.name === 'CalendarioDisponibilidade'); assert(calendar);
        calendar.props.onSelecionar(payload.dataFesta);
        await new Promise(resolve => setImmediate(resolve));
        render(); await new Promise(resolve => setImmediate(resolve));
        assert(nodes(render()).some(n => n.type === 'option' && n.props.value === '11:00'), 'Horário 11:00 não carregou');
        field('Horário disponível', '11:00'); field('Aniversariante', aniversarianteId); field('Valor comercial proposto', '10000,00');
        await new Promise(resolve => setImmediate(resolve));
    }
    async function submit() { await nodes(render()).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }); }
    /** Espera a prévia da revisão sair de "Calculando o valor…" (resposta do servidor em memória). */
    async function aguardarPrevia() { for (let i = 0; i < 50 && /Calculando o valor/.test(text(render())); i++) await new Promise(resolve => setImmediate(resolve)); }
    return { ...a, render, text, nodes, field, preencher, submit, aguardarPrevia, redirects, pedidosPrevia, pedidosCriacao, controlePrevia, preparacoes, contratos, controleCriacao };
}

test('fechamento pelo perfil: período Noite consulta os horários do TURNO_2, não só os do almoço', async () => {
    const a = await formulario();
    const temOpcao = (valor: string) => a.nodes(a.render()).some((n: any) => n.type === 'option' && n.props.value === valor);
    const escolherData = async () => {
        a.nodes(a.render()).find((n: any) => n.type?.name === 'CalendarioDisponibilidade').props.onSelecionar(payload.dataFesta);
        await new Promise(resolve => setImmediate(resolve)); a.render(); await new Promise(resolve => setImmediate(resolve));
    };
    await escolherData();
    assert(temOpcao('11:00')); assert(!temOpcao('17:30'));
    // Staging: o período vem dos horários configurados da empresa (select "Horário da festa"), não de almoço/noite fixo.
    assert(temOpcao('cfg-noite'), 'período da noite não oferecido');
    a.field('Horário da festa', 'cfg-noite');
    await new Promise(resolve => setImmediate(resolve)); a.render(); await new Promise(resolve => setImmediate(resolve));
    assert(temOpcao('17:30'), 'horário da noite não carregou'); assert(!temOpcao('11:00'));
});

test('CRM → formulário administrativo → conclusão com GET/POST e núcleo reais, sem OTP', async () => {
    const profile = readFileSync('components/clientes/ClienteProfile.tsx', 'utf8');
    assert.match(profile, /href=\{`\/admin\/clientes\/\$\{clienteId\}\/fechamento`\}/);
    const a = await formulario(); await a.preencher(); await a.submit(); await a.aguardarPrevia();
    assert.match(a.text(a.render()), /Revise antes de criar/);
    assert.equal(a.state.fechamentos.length, 0, 'A conferência não cria o fechamento.');
    // F3a-1: sem aprovação (tabela = combinado), o botão diz que gera o contrato.
    assert.equal(a.text(a.nodes(a.render()).find((n: any) => n.type === 'button' && n.props.type === 'submit')), 'Confirmar e gerar contrato');
    await a.submit();
    assert.equal(a.state.fechamentos.length, 1); assert.equal(a.state.fechamentos[0].clienteId, clienteId);
    // Criou com a chave da intenção (só na auditoria) e gerou o contrato na sequência; a tela vai para o contrato.
    assert.match(a.pedidosCriacao[0].chaveIntencao, UUID_V4);
    const criado = a.state.auditoria.find((x: any) => x.acao === 'FECHAMENTO_CRIADO');
    assert.equal(criado.dadosDepois.chaveIntencao, a.pedidosCriacao[0].chaveIntencao); assert.match(criado.dadosDepois.resumoPedido, /^[0-9a-f]{64}$/);
    assert.deepEqual(a.contratos.pedidos, [{ fechamentoId: '77777777-7777-4777-8777-777777777777' }]);
    assert.deepEqual(a.redirects, [URL_CONTRATO]); assert.match(a.text(a.render()), /Fechamento criado[\s\S]*Abrindo o contrato/);
});
test('sessão expirada durante preenchimento redireciona ao login sem POST de criação', async () => {
    const a = await formulario(); await a.preencher(); await a.submit(); await a.aguardarPrevia(); a.state.sessao.expirada = true; await a.submit();
    assert.deepEqual(a.redirects, ['/admin/login']); assert.equal(a.state.fechamentos.length, 0);
    assert.match(a.text(a.render()), /Faça login para continuar/);
});

// PR-B1: contexto administrativo de fechamento escopado pelo tenant comprovado.
for (const [caso, empresaCliente] of [['de outra empresa', empresaB], ['legado sem empresa', null]] as const) {
    test(`cliente ${caso}: GET e POST respondem como inexistente, sem gravação`, async () => {
        const a = ambiente(); a.state.cliente.empresaId = empresaCliente;
        const get = await a.chamar(null, { method: 'GET' });
        assert.equal(get.status, 404);
        const corpo = JSON.stringify(await get.json());
        assert(!corpo.includes(a.state.cliente.nomeCompleto) && !corpo.includes(a.state.cliente.cpf));
        assert.equal((await a.chamar()).status, 404);
        assert.equal(a.state.fechamentos.length, 0); assert.equal(a.state.auditoria.length, 0);
    });
}
test('tenant não comprovado: nada é lido nem gravado', async () => {
    const a = ambiente(); a.state.tenantRecusado = true;
    for (const r of [await a.chamar(null, { method: 'GET' }), await a.chamar()]) {
        assert.equal(r.status, 403); assert.equal((await r.json()).codigo, 'TENANT_NAO_COMPROVADO');
    }
    assert.equal(a.state.fechamentos.length, 0); assert.equal(a.state.pricingInput, null); assert.equal(a.state.auditoria.length, 0);
});
test('cliente A com pacote só na empresa B: a busca da empresa comprovada não o encontra; nada é associado', async () => {
    const a = ambiente(); a.state.pacote.empresaId = empresaB;
    const r = await a.chamar();
    assert.equal(r.status, 404); assert.equal((await r.json()).erro, 'Pacote não disponível.');
    assert.deepEqual(a.state.consultasPacote, [{ empresaId: empresaA, codigo: 'POCKET' }]);
    assert.equal(a.state.fechamentos.length, 0); assert.equal(a.state.pricingInput, null);
});
test('pacote legado sem empresa: fora da busca da empresa comprovada; nada é associado', async () => {
    const a = ambiente(); a.state.pacote.empresaId = null;
    assert.equal((await a.chamar()).status, 404); assert.equal(a.state.fechamentos.length, 0);
});
test('busca de pacote pela empresa comprovada: vigente, ativo, não arquivado e sem ambiguidade; catálogo público segue recusado', async () => {
    const ok = ambiente();
    assert.equal((await ok.chamar()).status, 201);
    assert.deepEqual(ok.state.consultasPacote, [{ empresaId: empresaA, codigo: 'POCKET' }]);
    assert.equal(ok.state.pricingInput.pacoteId, 'pacote');
    const ajustes: Array<(s: any) => void> = [
        (s) => { s.pacote.ativo = false; }, (s) => { s.pacote.vigente = false; }, (s) => { s.pacote.arquivadoEm = '2026-01-01'; },
        (s) => { s.pacotesExtras.push({ ...s.pacote, id: 'pacote-duplicado' }); },
    ];
    for (const ajuste of ajustes) {
        const a = ambiente(); ajuste(a.state);
        assert.equal((await a.chamar()).status, 404); assert.equal(a.state.fechamentos.length, 0);
    }
    const repositorio = ok.load('lib/comercial/repositories/comercial.repository.ts');
    await assert.rejects(repositorio.buscarPacoteAtivoPorCodigo('POCKET'), (e: any) => e.code === 'CATALOGO_PUBLICO_INDETERMINADO');
    await assert.rejects(repositorio.buscarPacoteVigenteDaEmpresaPorCodigo('', 'POCKET', { query: async () => { throw Error('não deveria consultar'); } }), (e: any) => e.code === 'CATALOGO_PUBLICO_INDETERMINADO');
});
test('fase 1c + F1: empresa comum usa o código do pacote dela (P_…), sem as regras da Kidmais; a dona tem os sete e os extras dela', async () => {
    const LIVRE = 'P_9F2C4E1A7B3D4C5E8F6A0B1C2D3E4F5A';
    const comum = ambiente();
    comum.state.dona = empresaB;
    comum.state.pacote = { ...comum.state.pacote, codigo: LIVRE, nome: 'Festa Jardim', convidadosMinimos: 10, convidadosMaximos: 60 };
    assert.equal((await comum.chamar({ ...payload, pacote: LIVRE, convidadosPagantes: 12 })).status, 201);
    assert.deepEqual(comum.state.consultasPacote, [{ empresaId: empresaA, codigo: LIVRE }], 'buscado na empresa comprovada, pelo código');
    assert.equal(comum.state.pricingInput.pacoteId, 'pacote');
    const acima = ambiente(); acima.state.dona = empresaB;
    acima.state.pacote = { ...acima.state.pacote, codigo: LIVRE, nome: 'Festa Jardim', convidadosMinimos: 10, convidadosMaximos: 60 };
    const recusa = await acima.chamar({ ...payload, pacote: LIVRE, convidadosPagantes: 61 });
    assert.notEqual(recusa.status, 201);
    assert.match(JSON.stringify(await recusa.json()), /Festa Jardim atende até 60/, 'limite do pacote da empresa, redação neutra');
    assert.equal(acima.state.fechamentos.length, 0);
    // Fora da dona, pizza_party_scienza não é "sob consulta" da Kidmais: vira PIZZA_PARTY e é buscado na empresa (404 sem ele).
    const pizza = ambiente(); pizza.state.dona = empresaB;
    assert.equal((await pizza.chamar({ ...payload, pacote: 'pizza_party_scienza' })).status, 404);
    assert.deepEqual(pizza.state.consultasPacote, [{ empresaId: empresaA, codigo: 'PIZZA_PARTY' }]);
    // Dona (F1, 09/12/2026): o código livre é um extra dela, buscado na própria empresa (404 se ela não o tem); o código de
    // um V1 continua fora (vai pelo id V1, com as regras da Kidmais); o Pizza Party segue sob consulta, sem consultar pacote.
    // O mesmo código existe ativo em outra empresa: a busca é só na empresa da sessão, então continua 404.
    const dona = ambiente();
    dona.state.pacotesExtras.push({ ...dona.state.pacote, id: 'pacote-de-outra-empresa', empresaId: empresaB, codigo: LIVRE });
    assert.equal((await dona.chamar({ ...payload, pacote: LIVRE })).status, 404);
    assert.deepEqual(dona.state.consultasPacote, [{ empresaId: empresaA, codigo: LIVRE }]);
    const codigoV1 = ambiente();
    const fora = await codigoV1.chamar({ ...payload, pacote: 'POCKET' });
    assert.equal(fora.status, 409);
    assert.match(JSON.stringify(await fora.json()), /PACOTE_FORA_ESCOPO_V1/);
    assert.deepEqual(codigoV1.state.consultasPacote, []);
    const pizzaDona = ambiente();
    assert.equal((await pizzaDona.chamar({ ...payload, pacote: 'pizza_party_scienza' })).status, 409);
    assert.deepEqual(pizzaDona.state.consultasPacote, []);
    assert.equal(dona.state.fechamentos.length + codigoV1.state.fechamentos.length + pizzaDona.state.fechamentos.length, 0);
    // Extra da dona cadastrado: fecha pelos limites do cadastro dele, não pelas regras V1 da Kidmais.
    const extra = ambiente();
    extra.state.pacote = { ...extra.state.pacote, codigo: LIVRE, nome: 'Aluguel do Salão', convidadosMinimos: 20, convidadosMaximos: 150 };
    assert.equal((await extra.chamar({ ...payload, pacote: LIVRE, convidadosPagantes: 20 })).status, 201);
    assert.deepEqual(extra.state.consultasPacote, [{ empresaId: empresaA, codigo: LIVRE }]);
    const abaixo = ambiente();
    abaixo.state.pacote = { ...abaixo.state.pacote, codigo: LIVRE, nome: 'Aluguel do Salão', convidadosMinimos: 20, convidadosMaximos: 150 };
    const recusaExtra = await abaixo.chamar({ ...payload, pacote: LIVRE, convidadosPagantes: 19 });
    assert.notEqual(recusaExtra.status, 201);
    assert.match(JSON.stringify(await recusaExtra.json()), /Aluguel do Salão possui mínimo de 20 pagantes/);
    assert.equal(abaixo.state.fechamentos.length, 0);
});
test('adicional novo do banco usa o próprio código; id antigo segue mapeado; escolhas acompanham o item', () => {
    const traduzir = ambiente().load('lib/fechamentos/comercial-input').traduzirAdicionais;
    assert.deepEqual(traduzir(['CATEGORIA_SALGADOS'], { CATEGORIA_SALGADOS: 2 }, { CATEGORIA_SALGADOS: ['i1', 'i2', 'i1'] }).itens,
        [{ codigo: 'CATEGORIA_SALGADOS', quantidade: 2, escolhas: ['i1', 'i2'] }]);
    assert.deepEqual(traduzir(['mesa-cafe-p']).itens, [{ codigo: 'MESA_CAFE', quantidade: 1 }]);
    assert.equal(traduzir(['codigo minúsculo; drop']).ok, false);
    const id = ambiente().load('lib/fechamentos/comercial-input').idDoAdicionalNaTela;
    assert.equal(id('MESA_CAFE'), 'mesa-cafe-p');
    assert.equal(id('COXINHA_AB12CD34'), 'COXINHA_AB12CD34');
});

// F2: prévia da revisão (só leitura) e total de tabela visto na criação.
const previa = async (a: any, body: any = payload) => { const r = await a.chamar(body, { previa: true }); return { status: r.status, corpo: await r.json() }; };
// A única escrita tolerada é a da autenticação (lib/http/admin-crm-api.ts), com o texto exato; qualquer outra conta.
const ESCRITA_DA_AUTENTICACAO = 'UPDATE sessoes_administrativas SET ultima_atividade_em=clock_timestamp() WHERE id=$1 AND revogado_em IS NULL';
const escritas = (a: any) => a.state.sql.map((s: string) => s.replace(/\s+/g, ' ').trim()).filter((s: string) => /^(INSERT|DELETE|UPDATE)/.test(s) && s !== ESCRITA_DA_AUTENTICACAO);
const nadaGravado = (a: any) => { for (const k of ['fechamentos', 'adicionais', 'aprovacoes', 'historico', 'auditoria']) assert.equal(a.state[k].length, 0, k); assert.deepEqual(escritas(a), []); };

test('F2 prévia e criação: mesmo cálculo, mesmo total de tabela; a prévia não grava nada', async () => {
    const a = ambiente(); a.state.valorBase = 6490; a.state.descontoPercentual = 10;
    const p = await previa(a, { ...payload, valorCombinado: '5841,00' });
    assert.equal(p.status, 200);
    assert.deepEqual(p.corpo.data.conta, { valorBaseCentavos: 649000, descontoCentavos: 64900, descontoPercentual: 10, descontoTitulo: 'Desconto do dia',
        adicionais: [], adicionaisCentavos: 0, totalTabelaCentavos: 584100, convidadosFaturados: 20, minimoFaturavelAplicado: false });
    assert.equal(p.corpo.data.horario.situacao, 'LIVRE'); assert.equal(p.corpo.data.valorPropostoCentavos, 584100); assert.equal(p.corpo.data.diferencaCentavos, 0);
    assert.equal(p.corpo.data.revisaoComercial, 'DISPENSADA'); assert.deepEqual(p.corpo.data.motivosRevisao, []);
    nadaGravado(a);
    const entradaPrevia = a.state.pricingInput;
    const c = await a.chamar({ ...payload, valorCombinado: '5841,00', totalTabelaVistoCentavos: 584100 });
    assert.equal(c.status, 201);
    assert.deepEqual(a.state.pricingInput, entradaPrevia, 'mesma entrada do cálculo');
    assert.equal(a.state.fechamentos[0].valorTabela, 5841); assert.equal(a.state.fechamentos[0].descontoPercentual, 10);
    assert.equal(a.state.fechamentos[0].status, 'AGUARDANDO_CONTRATO'); assert.equal(a.state.fechamentos[0].valorNegociado, null);
});
test('F2 negociação legítima: total visto confere e o valor combinado menor vai para aprovação', async () => {
    const a = ambiente(); a.state.valorBase = 6490; a.state.descontoPercentual = 10;
    const p = await previa(a, { ...payload, valorCombinado: '5500' });
    assert.equal(p.corpo.data.revisaoComercial, 'EXIGIDA'); assert.deepEqual(p.corpo.data.motivosRevisao, ['NEGOCIACAO']); assert.equal(p.corpo.data.diferencaCentavos, -34100);
    assert.equal((await a.chamar({ ...payload, valorCombinado: '5500', totalTabelaVistoCentavos: 584100 })).status, 201);
    const f = a.state.fechamentos[0];
    assert.equal(f.status, 'AGUARDANDO_APROVACAO'); assert.equal(f.valorNegociado, 5500); assert.equal(f.valorTabela, 5841); assert.equal(a.state.aprovacoes.length, 1);
});
test('F2 total de tabela mudou entre prévia e criação: 409 com os valores novos e nada gravado', async () => {
    const a = ambiente(); a.state.valorBase = 6490; a.state.descontoPercentual = 10;
    assert.equal((await previa(a)).corpo.data.conta.totalTabelaCentavos, 584100);
    a.state.descontoPercentual = 0;
    const r = await a.chamar({ ...payload, totalTabelaVistoCentavos: 584100 });
    assert.equal(r.status, 409);
    const corpo = await r.json();
    assert.equal(corpo.codigo, 'TOTAL_TABELA_MUDOU'); assert.equal(corpo.detalhes.antesCentavos, 584100);
    assert.equal(corpo.detalhes.conta.totalTabelaCentavos, 649000); assert.equal(corpo.detalhes.conta.descontoCentavos, 0);
    nadaGravado(a);
});
test('F2 adulterar o total visto não muda o valor gravado nem dispensa a aprovação', async () => {
    // Total visto = valor combinado (tentando fazer a negociação parecer tabela): recusado, nada gravado.
    const a = ambiente(); a.state.valorBase = 6490; a.state.descontoPercentual = 10;
    const r = await a.chamar({ ...payload, valorCombinado: '5000', totalTabelaVistoCentavos: 500000 });
    assert.equal(r.status, 409); assert.equal((await r.json()).codigo, 'TOTAL_TABELA_MUDOU'); nadaGravado(a);
    // Total visto correto com valor combinado diferente: a revisão continua exigida e o valor de tabela é o do servidor.
    assert.equal((await a.chamar({ ...payload, valorCombinado: '5000', totalTabelaVistoCentavos: 584100 })).status, 201);
    assert.equal(a.state.fechamentos[0].status, 'AGUARDANDO_APROVACAO'); assert.equal(a.state.fechamentos[0].valorTabela, 5841); assert.equal(a.state.fechamentos[0].valorNegociado, 5000);
    // Formato inválido não chega ao cálculo.
    for (const visto of [0, -1, 1.5, '584100', 1e13]) {
        const b = ambiente(); assert.equal((await b.chamar({ ...payload, totalTabelaVistoCentavos: visto })).status, 400, String(visto)); nadaGravado(b);
    }
});
test('F2 PIX parcelado com valor de tabela: prévia EXIGIDA por PIX_PARCELADO, criação aguarda aprovação', async () => {
    const a = ambiente();
    const corpo = { ...payload, formaPagamento: 'pix_parcelado', condicaoPixPretendida: { entrada: 1000 } };
    const p = await previa(a, corpo);
    assert.equal(p.corpo.data.revisaoComercial, 'EXIGIDA'); assert.deepEqual(p.corpo.data.motivosRevisao, ['PIX_PARCELADO']); assert.equal(p.corpo.data.diferencaCentavos, 0);
    assert.equal((await a.chamar({ ...corpo, totalTabelaVistoCentavos: p.corpo.data.conta.totalTabelaCentavos })).status, 201);
    assert.equal(a.state.fechamentos[0].status, 'AGUARDANDO_APROVACAO'); assert.equal(a.state.fechamentos[0].valorNegociado, null);
});
test('F2 prévia isolada por empresa: cliente de outra empresa, tenant não comprovado, papel, CSRF e sessão', async () => {
    const outra = ambiente(); outra.state.cliente.empresaId = empresaB;
    const r = await previa(outra); assert.equal(r.status, 404); assert(!JSON.stringify(r.corpo).includes(outra.state.cliente.nomeCompleto));
    assert.equal(outra.state.pricingChamadas, 0); nadaGravado(outra);
    const semTenant = ambiente(); semTenant.state.tenantRecusado = true;
    const t = await previa(semTenant); assert.equal(t.status, 403); assert.equal(t.corpo.codigo, 'TENANT_NAO_COMPROVADO'); assert.equal(semTenant.state.pricingChamadas, 0);
    const visitante = ambiente(); visitante.state.papelNaEmpresa = 'VISITANTE'; assert.equal((await previa(visitante)).status, 403); assert.equal(visitante.state.pricingChamadas, 0);
    for (const headers of [{ origin: 'https://outro.example.invalid' }, { 'x-csrf-token': 'forjado' }]) {
        const c = ambiente(); assert.equal((await c.chamar(payload, { previa: true, headers })).status, 403); assert.equal(c.state.pricingChamadas, 0);
    }
    const semSessao = ambiente(); assert.equal((await semSessao.chamar(payload, { previa: true, token: 'y'.repeat(43) })).status, 401); assert.equal(semSessao.state.pricingChamadas, 0);
});
test('F2 prévia com horário ocupado: OCUPADO, sem conta e sem cálculo', async () => {
    const a = ambiente(); a.state.indisponivel = true;
    const p = await previa(a);
    assert.equal(p.status, 200); assert.equal(p.corpo.data.horario.situacao, 'OCUPADO'); assert.match(p.corpo.data.horario.mensagem, /não está mais disponível/);
    assert.equal(p.corpo.data.conta, null); assert.equal(p.corpo.data.revisaoComercial, null); assert.equal(a.state.pricingChamadas, 0); nadaGravado(a);
});
test('F2 preço pela data da festa, não pelo relógio: virada do dia entre prévia e criação não muda o total', async (t) => {
    const a = ambiente(); a.state.valorBase = 6490; a.state.descontoPercentual = 10;
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-06-14T02:59:59.000Z') }); // domingo 23:59:59 em Brasília
    const p = await previa(a);
    assert.equal(a.state.pricingInput.data, payload.dataFesta);
    t.mock.timers.tick(2000); // já é segunda-feira
    assert.equal((await a.chamar({ ...payload, valorCombinado: '5841', totalTabelaVistoCentavos: p.corpo.data.conta.totalTabelaCentavos })).status, 201);
    assert.equal(a.state.pricingInput.data, payload.dataFesta);
    t.mock.timers.reset();
    // O cálculo real escolhe tabela e desconto do dia da semana pela data informada ($n::date), nunca pelo relógio do banco ou do Node.
    const repo = readFileSync('lib/comercial/repositories/comercial.repository.ts', 'utf8'), pricing = readFileSync('lib/comercial/services/pricing.service.ts', 'utf8');
    assert.match(repo, /dia_semana = EXTRACT\(ISODOW FROM \$2::date\)::smallint/);
    for (const fonte of [repo, pricing]) assert.doesNotMatch(fonte, /CURRENT_DATE|now\(\)|clock_timestamp|Date\.now|new Date\(\)/);
});

/** Wizard até a revisão, com a prévia já respondida (ou presa/falhando, conforme controlePrevia). */
async function revisao(ajustar?: (a: any) => void, esperar = true, opcoes: { rascunho?: string } = {}) {
    const a = await formulario(opcoes); ajustar?.(a); await a.preencher(); await a.submit(); if (esperar) await a.aguardarPrevia(); return a;
}
const botaoConfirmar = (a: any) => a.nodes(a.render()).find((n: any) => n.type === 'button' && n.props.type === 'submit');
test('F2 tela: enquanto calcula, confirmar não cria nada', async () => {
    let soltar!: () => void;
    const a = await revisao(x => { x.controlePrevia.segurar = new Promise<void>(r => { soltar = r; }); }, false);
    assert.match(a.text(a.render()), /Calculando o valor/);
    assert.equal(botaoConfirmar(a).props.disabled, true);
    await a.submit(); assert.equal(a.pedidosCriacao.length, 0); assert.equal(a.state.fechamentos.length, 0);
    soltar(); await a.aguardarPrevia(); assert.match(a.text(a.render()), /Total de tabela/); assert.notEqual(botaoConfirmar(a).props.disabled, true);
});
test('F2 tela: erro na prévia não deixa confirmar; "Tentar de novo" recupera', async () => {
    const a = await revisao(x => { x.controlePrevia.falhar = true; });
    const texto = a.text(a.render());
    assert.match(texto, /Não foi possível calcular o valor\.\s+Falha simulada\./); assert.match(texto, /o fechamento não pode ser criado/);
    assert.equal(botaoConfirmar(a).props.disabled, true);
    await a.submit(); assert.equal(a.pedidosCriacao.length, 0); assert.equal(a.state.fechamentos.length, 0);
    a.controlePrevia.falhar = false;
    await a.nodes(a.render()).find((n: any) => n.type === 'button' && /Tentar de novo/.test(a.text(n))).props.onClick();
    await a.aguardarPrevia(); assert.match(a.text(a.render()), /Total de tabela/);
    await a.submit(); assert.equal(a.state.fechamentos.length, 1);
});
test('F2 tela: valor igual à tabela mostra a conta e cria com o total visto', async () => {
    const a = await revisao();
    const texto = a.text(a.render());
    assert.match(texto, /Valor do pacote/); assert.match(texto, /Total de tabela/); assert.match(texto, /10\.000,00/);
    assert.doesNotMatch(texto, /Valor combinado R\$/); assert.doesNotMatch(texto, /vai para aprovação\./);
    await a.submit();
    assert.equal(a.pedidosCriacao.at(-1).totalTabelaVistoCentavos, 1000000); assert.equal(a.state.fechamentos[0].status, 'AGUARDANDO_CONTRATO');
});
test('F2 tela: valor combinado diferente mostra a diferença e o aviso de aprovação', async () => {
    const a = await revisao(x => { x.state.valorBase = 11000; x.state.descontoPercentual = 10; }); // tabela 9.900,00; combinado 10.000,00
    const texto = a.text(a.render());
    assert.match(texto, /Desconto de\s+10\s*%/); assert.match(texto, /Desconto do dia/); assert.match(texto, /9\.900,00/);
    assert.match(texto, /Valor combinado/); assert.match(texto, /\+\s+R\$\s100,00\s+em relação à tabela/);
    assert.match(texto, /O valor combinado é diferente da tabela: o fechamento vai para aprovação\./);
    assert.equal(a.text(botaoConfirmar(a)), 'Confirmar e pedir aprovação');
    await a.submit(); assert.equal(a.state.fechamentos[0].status, 'AGUARDANDO_APROVACAO'); assert.equal(a.state.fechamentos[0].valorTabela, 9900);
    // F3a-1: com aprovação exigida, só cria (uma chamada); nenhum contrato e nenhuma navegação.
    assert.equal(a.pedidosCriacao.length, 1); assert.deepEqual(a.contratos.pedidos, []); assert.deepEqual(a.redirects, []);
    const fim = a.text(a.render());
    assert.match(fim, /Fechamento criado\. Aguardando aprovação\./); assert.match(fim, /Motivo: o valor combinado é diferente da tabela\./);
    assert(a.nodes(a.render()).some((n: any) => n.props?.href === '/admin/fechamentos/77777777-7777-4777-8777-777777777777/revisao' && /Abrir a revisão do fechamento/.test(a.text(n))));
});
test('F2 tela: "O valor mudou" mostra antes × agora, não cria e confirma de novo com o total novo', async () => {
    const a = await revisao(x => { x.state.valorBase = 11000; x.state.descontoPercentual = 10; });
    a.state.descontoPercentual = 0; // a tabela passa a 11.000,00 depois da conferência
    await a.submit(); await a.aguardarPrevia();
    assert.equal(a.state.fechamentos.length, 0);
    const texto = a.text(a.render());
    assert.match(texto, /O valor mudou/); assert.match(texto, /Antes[\s\S]*9\.900,00[\s\S]*Agora[\s\S]*11\.000,00/); assert.match(texto, /Nada foi criado/);
    assert.equal(a.pedidosCriacao.at(-1).totalTabelaVistoCentavos, 990000);
    await a.submit();
    assert.equal(a.state.fechamentos.length, 1); assert.equal(a.pedidosCriacao.at(-1).totalTabelaVistoCentavos, 1100000); assert.equal(a.state.fechamentos[0].valorTabela, 11000);
});

// Revisão F2 (coordenador): prova só de leitura, convidados na agenda, códigos de agenda, pedido exato, preço da preparação, reconciliação.
test('F2 revisão P1: a prévia usa a prova de tenant SÓ PARA LEITURA; a criação continua com a prova travada', async () => {
    const a = ambiente();
    assert.equal((await previa(a)).status, 200); assert.deepEqual(a.state.provas, ['LEITURA']);
    assert.equal((await a.chamar({ ...payload, totalTabelaVistoCentavos: 1000000 })).status, 201); assert.deepEqual(a.state.provas, ['LEITURA', 'COM_TRAVA']);
    // Mesmas recusas pela prova de leitura: outra empresa (cliente), tenant não comprovado e papel sem permissão.
    const outra = ambiente(); outra.state.cliente.empresaId = empresaB; assert.equal((await previa(outra)).status, 404); assert.deepEqual(outra.state.provas, ['LEITURA']);
    const semTenant = ambiente(); semTenant.state.tenantRecusado = true; assert.equal((await previa(semTenant)).corpo.codigo, 'TENANT_NAO_COMPROVADO'); assert.deepEqual(semTenant.state.provas, ['LEITURA']);
    const visitante = ambiente(); visitante.state.papelNaEmpresa = 'VISITANTE'; assert.equal((await previa(visitante)).status, 403); assert.equal(visitante.state.pricingChamadas, 0);
    // Nenhuma trava na transação da prévia (a prova real sem trava tem teste próprio em lib/saas/provar-tenant-leitura.test.ts).
    const so = ambiente(); await previa(so); assert.deepEqual(so.state.sql.filter((s: string) => /FOR\s+(UPDATE|SHARE)|pg_advisory/i.test(s)), []);
});
const SESSAO_SQL = 'FROM sessoes_administrativas s JOIN usuarios_administrativos';
test('F2 revisão r2 P1: a prévia abre REPEATABLE READ READ ONLY ANTES de consultar a sessão; a criação continua em transação normal', async () => {
    const a = ambiente();
    assert.equal((await previa(a)).status, 200);
    const sql = a.state.sql; const inicio = sql.indexOf(INICIO_LEITURA);
    assert.equal(sql.filter((s: string) => s === INICIO_LEITURA).length, 1); assert.ok(inicio >= 0);
    // O primeiro comando dentro da transação é a consulta da sessão: autorização e dados no mesmo instantâneo.
    assert.ok(sql[inicio + 1].includes(SESSAO_SQL), 'sessão consultada dentro da transação de leitura'); assert.equal(sql.at(-1), 'COMMIT');
    assert.deepEqual(a.state.recusasLeitura, []);
    // A autenticação da rota (fora da transação de leitura) continua a única escrita.
    assert.deepEqual(sql.slice(0, inicio).filter((s: string) => /^\s*UPDATE/.test(s)).map((s: string) => s.replace(/\s+/g, ' ').trim()), [ESCRITA_DA_AUTENTICACAO]);
    const antes = sql.length;
    assert.equal((await a.chamar({ ...payload, totalTabelaVistoCentavos: 1000000 })).status, 201);
    assert.equal(sql.slice(antes).filter((s: string) => s === INICIO_LEITURA).length, 0, 'a criação não usa a transação de leitura');
});
test('F2 revisão r2 P1: escrita tentada dentro da transação da prévia é recusada (25006) e nada é gravado', async () => {
    const a = ambiente(); a.state.escreverNaLeitura = true;
    const p = await previa(a);
    assert.equal(p.status, 500); assert.equal(p.corpo.ok, false);
    assert.deepEqual(a.state.recusasLeitura, ['UPDATE empresas SET nome = nome WHERE id = $1::uuid']); assert.equal(a.state.sql.at(-1), 'ROLLBACK');
    assert.equal(a.state.pricingChamadas, 0);
    for (const k of ['fechamentos', 'adicionais', 'aprovacoes', 'historico', 'auditoria']) assert.equal(a.state[k as 'fechamentos'].length, 0, k);
});
test('F2 revisão P2: convidados chegam à agenda; único salão livre comporta 30 e o pedido tem 50 ⇒ prévia ocupada e criação 409', async () => {
    const a = ambiente(); a.state.salaoLivreComporta = 30;
    const p = await previa(a, { ...payload, convidadosPagantes: 50 });
    assert.equal(p.status, 200); assert.equal(p.corpo.data.horario.situacao, 'OCUPADO'); assert.match(p.corpo.data.horario.mensagem, /comporta 50 convidados/);
    assert.equal(p.corpo.data.conta, null); assert.equal(a.state.pricingChamadas, 0);
    const c = await a.chamar({ ...payload, convidadosPagantes: 50, totalTabelaVistoCentavos: 1000000 });
    assert.equal(c.status, 409); assert.equal((await c.json()).codigo, 'SEM_SALAO_PARA_CONVIDADOS'); nadaGravado(a);
    assert.deepEqual(a.state.convidadosVistos, [50, 50]);
    // 30 convidados cabem: prévia livre e criação normal, com os convidados na mesma revalidação.
    const b = ambiente(); b.state.salaoLivreComporta = 30;
    assert.equal((await previa(b, { ...payload, convidadosPagantes: 30 })).corpo.data.horario.situacao, 'LIVRE');
    assert.equal((await b.chamar({ ...payload, convidadosPagantes: 30, totalTabelaVistoCentavos: 1000000 })).status, 201);
    assert.deepEqual(b.state.convidadosVistos, [30, 30]);
});
test('F2 revisão P2: só indisponibilidade de horário vira OCUPADO; agenda sem configuração e pacote inválido são erro', async () => {
    for (const [codigo, status] of [['HORARIO_NAO_DISPONIVEL', 409], ['SEM_SALAO_PARA_CONVIDADOS', 409]] as const) {
        const a = ambiente(); a.state.erroHorario = [codigo, status];
        const p = await previa(a); assert.equal(p.status, 200, codigo); assert.equal(p.corpo.data.horario.situacao, 'OCUPADO', codigo); nadaGravado(a);
    }
    for (const [codigo, status] of [['AGENDA_NAO_CONFIGURADA', 503], ['PACOTE_DURACAO_INVALIDA', 409], ['TURNO_NAO_CONFIGURADO', 409]] as const) {
        const a = ambiente(); a.state.erroHorario = [codigo, status];
        const p = await previa(a); assert.equal(p.status, status, codigo); assert.equal(p.corpo.codigo, codigo); assert.equal(p.corpo.data, undefined, codigo);
        assert.equal(a.state.pricingChamadas, 0); nadaGravado(a);
    }
});
const botao = (a: any, re: RegExp) => a.nodes(a.render()).find((n: any) => n.type === 'button' && re.test(a.text(n)));
test('F2 tela revisão P2: agenda sem configuração aparece como erro com "Tentar de novo", não como horário ocupado', async () => {
    const a = await revisao(x => { x.state.erroHorario = ['AGENDA_NAO_CONFIGURADA', 503]; });
    const texto = a.text(a.render());
    assert.match(texto, /Não foi possível calcular o valor\./); assert.match(texto, /Erro de agenda dublado: AGENDA_NAO_CONFIGURADA/); assert.doesNotMatch(texto, /Horário ocupado/);
    assert.equal(botaoConfirmar(a).props.disabled, true);
    a.state.erroHorario = null; await botao(a, /Tentar de novo/).props.onClick(); await a.aguardarPrevia();
    assert.match(a.text(a.render()), /Total de tabela/);
});
test('F2 tela revisão P2: formulário muda depois da prévia ⇒ não confirma com a conta antiga; recalcula e envia o pedido calculado', async () => {
    const a = await revisao();
    assert.equal(a.pedidosPrevia.length, 1);
    let soltar!: () => void; a.controlePrevia.segurar = new Promise<void>(r => { soltar = r; });
    a.field('Valor comercial proposto', '9000,00'); a.state.valorBase = 11000;
    await a.submit();
    assert.equal(a.pedidosCriacao.length, 0, 'não envia com a prévia de outro pedido'); assert.equal(a.state.fechamentos.length, 0);
    assert.match(a.text(a.render()), /Calculando o valor/); assert.equal(botaoConfirmar(a).props.disabled, true);
    for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(a.pedidosPrevia.at(-1).valorCombinado, '9000,00');
    soltar(); await a.aguardarPrevia();
    assert.match(a.text(a.render()), /11\.000,00/);
    await a.submit();
    assert.equal(a.pedidosCriacao.length, 1);
    const { totalTabelaVistoCentavos, chaveIntencao, descontoFormaPagamentoExibido, somaDescontoDiaExibida, valorFinalExibidoCentavos, ...enviado } = a.pedidosCriacao[0];
    assert.equal(totalTabelaVistoCentavos, 1100000); assert.deepEqual(enviado, a.pedidosPrevia.at(-1), 'envia exatamente o pedido calculado');
    assert.equal(valorFinalExibidoCentavos, 810000, 'o valor do contrato mostrado vai junto');
    assert.equal(somaDescontoDiaExibida, false, '177: a tela diz qual conta mostrou, para o servidor recusar se a opção mudou');
    assert.equal(descontoFormaPagamentoExibido, 10, 'F2b: o percentual da forma que a revisão mostrou (legado, sem a 077)');
    assert.match(chaveIntencao, UUID_V4);
    assert.equal(a.state.fechamentos[0].valorTabela, 11000); assert.equal(a.state.fechamentos[0].valorNegociado, 9000);
});
test('F2 tela revisão P2: mudar o formulário na revisão recalcula sozinho, sem esperar o clique em confirmar', async () => {
    const a = await revisao();
    a.field('Valor comercial proposto', '9000,00'); a.state.valorBase = 11000;
    a.render(); await a.aguardarPrevia();
    assert.equal(a.pedidosPrevia.length, 2, 'a prévia vencida foi pedida de novo'); assert.equal(a.pedidosPrevia.at(-1).valorCombinado, '9000,00');
    assert.match(a.text(a.render()), /11\.000,00/); assert.equal(a.pedidosCriacao.length, 0);
});
const OPERACAO = '00000000-0000-4000-8000-00000000c0de';
const recusaPreco = () => Response.json({ ok: false, codigo: 'PREPARACAO_PRECO_ALTERADO', erro: 'O valor de tabela mudou desde a preparação. Confira o valor e envie sem a preparação, ou peça uma nova ao Copiloto.' }, { status: 409 });
test('F2 tela revisão r2 P2: PREPARACAO_PRECO_ALTERADO explica a recusa SEM "antes" (o preço da preparação não chega à tela) e mantém a escolha', async () => {
    // O preço já tinha mudado ANTES de abrir a revisão (a prévia já mostra 11.000,00): um "antes" vindo da prévia diria 11.000 → 11.000.
    const a = await revisao(x => { x.state.valorBase = 11000; }, true, { rascunho: OPERACAO });
    assert.match(a.text(a.render()), /Preparado pelo Copiloto/); assert.match(a.text(a.render()), /11\.000,00/);
    a.preparacoes.respostas.push(recusaPreco);
    await a.submit(); await a.aguardarPrevia();
    assert.equal(a.preparacoes.pedidos.at(-1).acao, 'concluir'); assert.equal(a.preparacoes.pedidos.at(-1).formulario.totalTabelaVistoCentavos, 1100000);
    assert.equal(a.pedidosPrevia.length, 2, 'a conta foi recalculada');
    const texto = a.text(a.render());
    assert.match(texto, /O valor mudou desde que este atendimento foi preparado\. Confira a conta abaixo antes de decidir\./);
    assert.doesNotMatch(texto, /Antes:/, 'sem "antes" desconhecido'); assert.match(texto, /Total de tabela[\s\S]*11\.000,00/);
    assert.match(texto, /valor de tabela mudou desde a preparação/);
    // A escolha continua do operador: ainda com a preparação, e o botão explícito para enviar sem ela.
    assert.match(texto, /Preparado pelo Copiloto/); assert(botao(a, /Enviar sem a preparação/));
    a.preparacoes.respostas.push(recusaPreco);
    await a.submit(); await a.aguardarPrevia();
    assert.equal(a.preparacoes.pedidos.at(-1).acao, 'concluir', 'não troca de modo sozinho');
    botao(a, /Enviar sem a preparação/).props.onClick();
    a.preparacoes.respostas.push(() => Response.json({ ok: true, data: { fechamentoId: '88888888-8888-4888-8888-888888888888', status: 'AGUARDANDO_CONTRATO' } }, { status: 201 }));
    await a.submit();
    const ultimo = a.preparacoes.pedidos.at(-1);
    assert.equal(ultimo.acao, 'concluir_sem_preparacao'); assert.equal(ultimo.formulario.totalTabelaVistoCentavos, 1100000);
    // F3a-1: a preparação não leva chave (a operação já é a âncora); criado pronto para contrato ⇒ contrato gerado.
    assert.equal(ultimo.formulario.chaveIntencao, undefined);
    assert.deepEqual(a.contratos.pedidos, [{ fechamentoId: '88888888-8888-4888-8888-888888888888' }]); assert.deepEqual(a.redirects, [URL_CONTRATO]);
    assert.match(a.text(a.render()), /Fechamento criado[\s\S]*Abrindo o contrato/);
});
test('F2 tela revisão r2 P3: "Agora: calculando…" só durante a requisição; prévia falhou ou horário ocupado ⇒ "valor indisponível"', async () => {
    for (const [nome, depois] of [
        ['prévia falhou', (a: any) => { a.state.erroHorario = ['AGENDA_NAO_CONFIGURADA', 503]; }],
        ['horário ocupado', (a: any) => { a.state.erroHorario = ['HORARIO_NAO_DISPONIVEL', 409]; }],
    ] as const) {
        const a = await revisao(x => { x.state.valorBase = 11000; x.state.descontoPercentual = 10; });
        a.state.descontoPercentual = 0; // TOTAL_TABELA_MUDOU na criação (9.900,00 visto)
        let soltar!: () => void; a.controlePrevia.segurar = new Promise<void>(r => { soltar = r; });
        await a.submit();
        for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
        assert.match(a.text(a.render()), /Antes:\s*R\$\s9\.900,00\s*·\s*Agora:\s*calculando…/, nome + ': em curso');
        depois(a); soltar(); await a.aguardarPrevia();
        const texto = a.text(a.render());
        assert.match(texto, /Agora:\s*valor indisponível/, nome); assert.doesNotMatch(texto, /calculando…/, nome);
        assert.equal(a.state.fechamentos.length, 0, nome);
    }
});
test('F2 tela revisão P2: resultado incerto depois de "Enviar sem a preparação" mostra "Verificar de novo" e bloqueia novo envio', async () => {
    const a = await revisao(undefined, true, { rascunho: OPERACAO });
    a.preparacoes.respostas.push(recusaPreco);
    await a.submit(); await a.aguardarPrevia();
    botao(a, /Enviar sem a preparação/).props.onClick();
    // Envio sem a preparação: resposta perdida e reconciliação fora do ar ⇒ INCERTO.
    a.preparacoes.respostas.push(() => { throw new Error('resposta perdida'); }, () => Response.json({ ok: false, erro: 'fora' }, { status: 503 }));
    await a.submit();
    assert.equal(a.preparacoes.pedidos.at(-2).acao, 'concluir_sem_preparacao'); assert.equal(a.preparacoes.pedidos.at(-1).acao, 'situacao');
    assert.match(a.text(a.render()), /Não foi possível confirmar se o Fechamento foi criado/);
    assert(botao(a, /Verificar de novo/), 'reconciliação visível também sem a preparação');
    assert.equal(botaoConfirmar(a).props.disabled, true);
    const antes = a.preparacoes.pedidos.length; await a.submit(); assert.equal(a.preparacoes.pedidos.length, antes, 'incerto não envia de novo');
    a.preparacoes.respostas.push(() => Response.json({ ok: true, data: { estado: 'CONSUMIDA', resultado: { fechamentoId: '88888888-8888-4888-8888-888888888888', status: 'AGUARDANDO_CONTRATO' } } }));
    botao(a, /Verificar de novo/).props.onClick(); for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(a.preparacoes.pedidos.at(-1).acao, 'situacao');
    // Reconciliado como criado: segue para o contrato, uma vez só.
    assert.deepEqual(a.contratos.pedidos, [{ fechamentoId: '88888888-8888-4888-8888-888888888888' }]); assert.deepEqual(a.redirects, [URL_CONTRATO]);
    assert.match(a.text(a.render()), /Fechamento criado[\s\S]*Abrindo o contrato/);
});

// F3a-1: recuperação na tela (criação sem resposta, contrato recusado, valor mudou, estado inesperado).
const esperar = async () => { for (let i = 0; i < 30; i++) await new Promise(resolve => setImmediate(resolve)); };
test('F3a-1 tela: criação sem resposta trava o formulário; "Tentar de novo" reenvia o MESMO pedido e a MESMA chave e não cria outro', async () => {
    const a = await revisao();
    a.controleCriacao.perderResposta = 1;
    await a.submit();
    assert.equal(a.state.fechamentos.length, 1, 'o servidor gravou'); assert.deepEqual(a.contratos.pedidos, []);
    assert.match(a.text(a.render()), /Não foi possível confirmar a criação do fechamento\./);
    assert.equal(botaoConfirmar(a).props.disabled, true); assert.equal(botao(a, /Voltar e corrigir/).props.disabled, true);
    await a.submit(); assert.equal(a.pedidosCriacao.length, 1, 'confirmar de novo não envia');
    await botao(a, /^Tentar de novo$/).props.onClick(); await esperar();
    assert.equal(a.pedidosCriacao.length, 2); assert.deepEqual(a.pedidosCriacao[1], a.pedidosCriacao[0], 'mesmo pedido, mesma chave');
    assert.equal(a.state.fechamentos.length, 1, 'reutilizado: nenhum fechamento a mais');
    assert.equal(a.state.auditoria.filter((x: any) => x.acao === 'FECHAMENTO_CRIADO').length, 1);
    assert.deepEqual(a.contratos.pedidos, [{ fechamentoId: '77777777-7777-4777-8777-777777777777' }]); assert.deepEqual(a.redirects, [URL_CONTRATO]);
});
test('F3a-1 r2 tela: resposta perdida, repetição que NÃO sai (NAO_ENVIADO) mantém a trava; a nova tentativa leva a chave original', async () => {
    const a = await revisao();
    a.controleCriacao.perderResposta = 1;
    await a.submit();
    assert.equal(a.state.fechamentos.length, 1, 'o servidor gravou'); assert.equal(a.pedidosCriacao.length, 1);
    a.controleCriacao.naoEnviar = 1;
    await botao(a, /^Tentar de novo$/).props.onClick(); await esperar();
    assert.equal(a.pedidosCriacao.length, 1, 'a repetição não saiu');
    assert.match(a.text(a.render()), /Nada foi enviado/);
    // Continua travado: nada de editar (outro pedido teria outra chave) nem de confirmar; só "Tentar de novo".
    assert.equal(botao(a, /Voltar e corrigir/).props.disabled, true); assert.equal(botaoConfirmar(a).props.disabled, true);
    await a.submit(); assert.equal(a.pedidosCriacao.length, 1, 'confirmar não envia');
    await botao(a, /^Tentar de novo$/).props.onClick(); await esperar();
    assert.equal(a.pedidosCriacao.length, 2); assert.deepEqual(a.pedidosCriacao[1], a.pedidosCriacao[0], 'mesmo pedido, chave original');
    assert.equal(a.state.fechamentos.length, 1, 'reutilizado: nenhum fechamento a mais');
    assert.deepEqual(a.contratos.pedidos, [{ fechamentoId: '77777777-7777-4777-8777-777777777777' }]); assert.deepEqual(a.redirects, [URL_CONTRATO]);
});
test('F3a-1 r3 tela: com criação incerta, uma repetição recusada (403) NÃO destrava; a nova tentativa com a chave original devolve o fechamento', async () => {
    const a = await revisao();
    a.controleCriacao.perderResposta = 1;
    await a.submit();
    assert.equal(a.state.fechamentos.length, 1, 'o servidor gravou');
    // Orientação fixa junto do aviso: conferir em Contratos (aba Para gerar) antes de começar outro.
    const aviso = a.text(a.render());
    assert.match(aviso, /Se não der para confirmar, confira em\s+Contratos\s*, na aba Para gerar, se o fechamento foi criado antes de começar outro\./);
    assert(a.nodes(a.render()).some((n: any) => n.props?.href === '/admin/contratos' && a.text(n) === 'Contratos'));
    // A repetição é recusada antes da busca da chave (403 de CSRF/papel): só esclarece a repetição.
    a.controleCriacao.recusar.push(() => Response.json({ ok: false, codigo: 'CSRF_INVALIDO', erro: 'Confirmação de segurança inválida. Atualize a página.' }, { status: 403 }));
    await botao(a, /^Tentar de novo$/).props.onClick(); await esperar();
    assert.equal(a.pedidosCriacao.length, 2);
    assert.match(a.text(a.render()), /Confirmação de segurança inválida\. Atualize a página\./);
    assert.equal(botao(a, /Voltar e corrigir/).props.disabled, true, 'continua travado'); assert.equal(botaoConfirmar(a).props.disabled, true);
    assert(botao(a, /^Tentar de novo$/), '"Tentar de novo" continua');
    await botao(a, /^Tentar de novo$/).props.onClick(); await esperar();
    assert.equal(a.pedidosCriacao.length, 3); assert.deepEqual(a.pedidosCriacao[2], a.pedidosCriacao[0], 'mesmo corpo, chave original');
    assert.equal(a.state.fechamentos.length, 1);
    assert.deepEqual(a.contratos.pedidos, [{ fechamentoId: '77777777-7777-4777-8777-777777777777' }]); assert.deepEqual(a.redirects, [URL_CONTRATO]);
});
test('F3a-1 r3 tela: resposta consumida da preparação com id vazio ⇒ incerto, "Verificar de novo", nenhuma chamada de contrato', async () => {
    const a = await revisao(undefined, true, { rascunho: OPERACAO });
    a.preparacoes.respostas.push(() => { throw new Error('resposta perdida'); },
        () => Response.json({ ok: true, data: { estado: 'CONSUMIDA', resultado: { fechamentoId: '', status: 'AGUARDANDO_CONTRATO' } } }));
    await a.submit(); await esperar();
    assert.equal(a.preparacoes.pedidos.at(-1).acao, 'situacao');
    assert.deepEqual(a.contratos.pedidos, []); assert.deepEqual(a.redirects, []);
    assert(botao(a, /Verificar de novo/), 'reconciliação disponível');
    assert.match(a.text(a.render()), /Não foi possível confirmar se o Fechamento foi criado/);
    assert.equal(botaoConfirmar(a).props.disabled, true);
    // A própria reconciliação também valida: id vazio de novo continua incerto; id válido segue para o contrato.
    a.preparacoes.respostas.push(() => Response.json({ ok: true, data: { estado: 'CONSUMIDA', resultado: { fechamentoId: '', status: 'AGUARDANDO_CONTRATO' } } }));
    await botao(a, /Verificar de novo/).props.onClick(); await esperar();
    assert.deepEqual(a.contratos.pedidos, []); assert(botao(a, /Verificar de novo/));
    // r4: o critério é o da tela de contratos; versão/variante fora dele (passaria num regex frouxo) continua incerto.
    a.preparacoes.respostas.push(() => Response.json({ ok: true, data: { estado: 'CONSUMIDA', resultado: { fechamentoId: '12345678-1234-ffff-ffff-123456789abc', status: 'AGUARDANDO_CONTRATO' } } }));
    await botao(a, /Verificar de novo/).props.onClick(); await esperar();
    assert.deepEqual(a.contratos.pedidos, []); assert(botao(a, /Verificar de novo/), 'id fora do critério: continua em "Verificar de novo"');
    a.preparacoes.respostas.push(() => Response.json({ ok: true, data: { estado: 'CONSUMIDA', resultado: { fechamentoId: '88888888-8888-4888-8888-888888888888', status: 'AGUARDANDO_CONTRATO' } } }));
    await botao(a, /Verificar de novo/).props.onClick(); await esperar();
    assert.deepEqual(a.contratos.pedidos, [{ fechamentoId: '88888888-8888-4888-8888-888888888888' }]); assert.deepEqual(a.redirects, [URL_CONTRATO]);
});
test('F3a-1 r3 tela: geração com 201 {ok:true} sem contrato ⇒ falhou, sem navegar; "Tentar gerar de novo" continua', async () => {
    const a = await revisao();
    a.contratos.respostas.push(() => Response.json({ ok: true }, { status: 201 }));
    await a.submit(); await esperar();
    assert.deepEqual(a.redirects, []);
    assert.match(a.text(a.render()), /Fechamento criado\. O contrato não foi gerado: Não foi possível gerar o contrato agora\./);
    // r4: contratoId fora do critério da tela de contratos (iria para a lista): também falhou, sem navegar.
    a.contratos.respostas.push(() => Response.json({ ok: true, data: { versao: { contratoId: '12345678-1234-ffff-ffff-123456789abc' } } }, { status: 201 }));
    await botao(a, /Tentar gerar de novo/).props.onClick(); await esperar();
    assert.deepEqual(a.redirects, []); assert(botao(a, /Tentar gerar de novo/), 'id fora do critério: "Tentar gerar de novo" mantido');
    await botao(a, /Tentar gerar de novo/).props.onClick(); await esperar();
    assert.equal(a.pedidosCriacao.length, 1); assert.deepEqual(a.redirects, [URL_CONTRATO]);
});
test('F3a-1 r2 tela: "Verificar de novo" depois de "Voltar e corrigir" mostra o motivo do pedido ENVIADO', async () => {
    // Tabela 11.000,00 × combinado 10.000,00 ⇒ o pedido enviado exige aprovação por NEGOCIACAO.
    const a = await revisao(x => { x.state.valorBase = 11000; }, true, { rascunho: OPERACAO });
    a.preparacoes.respostas.push(() => { throw new Error('resposta perdida'); }, () => Response.json({ ok: false, erro: 'fora' }, { status: 503 }));
    await a.submit();
    assert.equal(a.preparacoes.pedidos.at(-2).acao, 'concluir'); assert(botao(a, /Verificar de novo/));
    // Volta à edição durante o incerto: a prévia do pedido enviado some e o formulário muda.
    botao(a, /Voltar e corrigir/).props.onClick(); a.field('Valor comercial proposto', '11000,00'); a.render();
    a.preparacoes.respostas.push(() => Response.json({ ok: true, data: { estado: 'CONSUMIDA', resultado: { fechamentoId: '88888888-8888-4888-8888-888888888888', status: 'AGUARDANDO_APROVACAO' } } }));
    await botao(a, /Verificar de novo/).props.onClick(); await esperar();
    assert.equal(a.preparacoes.pedidos.at(-1).acao, 'situacao');
    assert.match(a.text(a.render()), /Motivo: o valor combinado é diferente da tabela\./);
    assert.deepEqual(a.contratos.pedidos, []);
});
test('F3a-1 tela: contrato recusado mostra o motivo do servidor; "Tentar gerar de novo" não recria o fechamento', async () => {
    const a = await revisao();
    a.contratos.respostas.push(() => Response.json({ ok: false, codigo: 'MODELO_INDISPONIVEL', erro: 'Configure o modelo de contrato da empresa.' }, { status: 409 }));
    await a.submit();
    assert.match(a.text(a.render()), /Fechamento criado\. O contrato não foi gerado: Configure o modelo de contrato da empresa\./);
    assert.deepEqual(a.redirects, []);
    assert(a.nodes(a.render()).some((n: any) => n.props?.href === '/admin/fechamentos/77777777-7777-4777-8777-777777777777/revisao' && /Abrir a revisão do fechamento/.test(a.text(n))));
    await botao(a, /Tentar gerar de novo/).props.onClick(); await esperar();
    assert.equal(a.pedidosCriacao.length, 1, 'não recria'); assert.equal(a.state.fechamentos.length, 1);
    assert.deepEqual(a.contratos.pedidos, [{ fechamentoId: '77777777-7777-4777-8777-777777777777' }, { fechamentoId: '77777777-7777-4777-8777-777777777777' }]);
    assert.deepEqual(a.redirects, [URL_CONTRATO]);
});
test('F3a-1 tela: "O valor mudou" na criação não gera contrato; confirmar de novo usa a mesma chave (mesmo pedido)', async () => {
    const a = await revisao(x => { x.state.valorBase = 11000; x.state.descontoPercentual = 10; });
    a.state.descontoPercentual = 0;
    await a.submit(); await a.aguardarPrevia();
    assert.equal(a.state.fechamentos.length, 0); assert.deepEqual(a.contratos.pedidos, []); assert.equal(a.pedidosCriacao.length, 1);
    assert.match(a.text(a.render()), /O valor mudou/);
    await a.submit();
    assert.equal(a.pedidosCriacao.length, 2); assert.equal(a.pedidosCriacao[1].chaveIntencao, a.pedidosCriacao[0].chaveIntencao);
    assert.equal(a.state.fechamentos.length, 1);
});
test('F3a-1 tela: estado inesperado depois de criar fica na tela de criado, sem gerar contrato', async () => {
    const a = await revisao(undefined, true, { rascunho: OPERACAO });
    a.preparacoes.respostas.push(() => Response.json({ ok: true, data: { fechamentoId: '88888888-8888-4888-8888-888888888888', status: 'CONTRATO_ASSINADO' } }, { status: 201 }));
    await a.submit();
    assert.deepEqual(a.contratos.pedidos, []); assert.deepEqual(a.redirects, []);
    assert.match(a.text(a.render()), /Fechamento criado[\s\S]*88888888-8888-4888-8888-888888888888/);
});

// F2b: desconto da forma de pagamento na prévia e conferência do percentual visto na criação.
const REGRAS_5 = { pix_avista_percentual: 5, pix_parcelado_percentual: 3, cartao_rotulo: 'Cartão', desconto_dia_util: false };
test('F2b prévia: desconto da forma e valor do contrato pela regra da empresa (077), pelo legado sem a 077 e no cartão', async () => {
    const a = ambiente(); a.state.valorBase = 3800; a.state.descontoPercentual = 0; (a.state as any).regras = REGRAS_5;
    const p = await previa(a, { ...payload, valorCombinado: '3800,00' });
    assert.equal(p.status, 200);
    assert.deepEqual(p.corpo.data.pagamento, { descontoPercentual: 5, descontoCentavos: 19000, valorContratoCentavos: 361000 });
    nadaGravado(a);
    const legado = ambiente(); legado.state.valorBase = 3800; legado.state.descontoPercentual = 0;
    assert.deepEqual((await previa(legado, { ...payload, valorCombinado: '3800,00' })).corpo.data.pagamento, { descontoPercentual: 10, descontoCentavos: 38000, valorContratoCentavos: 342000 });
    const cartao = ambiente(); cartao.state.valorBase = 3800; cartao.state.descontoPercentual = 0; (cartao.state as any).regras = REGRAS_5;
    assert.deepEqual((await previa(cartao, { ...payload, valorCombinado: '3800,00', formaPagamento: 'cartao_cielo' })).corpo.data.pagamento, { descontoPercentual: 0, descontoCentavos: 0, valorContratoCentavos: 380000 });
});
test('F2b prévia: com valor combinado, o desconto da forma sai do combinado (antes do desconto)', async () => {
    const a = ambiente(); a.state.valorBase = 3800; a.state.descontoPercentual = 0; (a.state as any).regras = REGRAS_5;
    const p = await previa(a, { ...payload, valorCombinado: '3500,00' });
    assert.equal(p.corpo.data.revisaoComercial, 'EXIGIDA');
    assert.deepEqual(p.corpo.data.pagamento, { descontoPercentual: 5, descontoCentavos: 17500, valorContratoCentavos: 332500 });
});
test('F2b criação: percentual visto igual ⇒ 201; diferente ⇒ 409 REGRAS_PAGAMENTO_MUDARAM e nada gravado; ausente ⇒ sem conferência', async () => {
    const base = (regras: any) => { const a = ambiente(); a.state.valorBase = 3800; a.state.descontoPercentual = 0; (a.state as any).regras = regras; return a; };
    const corpo = { ...payload, valorCombinado: '3800,00', totalTabelaVistoCentavos: 380000 };
    assert.equal((await base(REGRAS_5).chamar({ ...corpo, descontoFormaPagamentoExibido: 5 })).status, 201);
    const errado = base(REGRAS_5); const r = await errado.chamar({ ...corpo, descontoFormaPagamentoExibido: 10 });
    assert.equal(r.status, 409); const c = await r.json(); assert.equal(c.codigo, 'REGRAS_PAGAMENTO_MUDARAM');
    assert.equal(errado.state.fechamentos.length, 0); assert.equal(errado.state.auditoria.length, 0);
    assert.equal((await base(REGRAS_5).chamar(corpo)).status, 201);
    assert.equal((await base(undefined).chamar({ ...corpo, descontoFormaPagamentoExibido: 10 })).status, 201, 'sem a 077 vale o legado');
    for (const ruim of [-1, 101, 2.5, '5']) assert.equal((await base(REGRAS_5).chamar({ ...corpo, descontoFormaPagamentoExibido: ruim })).status, 400, String(ruim));
});
test('F2b criação: repetir com a mesma chave depois de a regra mudar devolve o fechamento já criado (o percentual visto fica fora do resumo)', async () => {
    const a = ambiente(); a.state.valorBase = 3800; a.state.descontoPercentual = 0; (a.state as any).regras = REGRAS_5;
    const corpo = { ...payload, valorCombinado: '3800,00', totalTabelaVistoCentavos: 380000, chaveIntencao: CHAVE };
    assert.equal((await a.chamar({ ...corpo, descontoFormaPagamentoExibido: 5 })).status, 201);
    (a.state as any).regras = { ...REGRAS_5, pix_avista_percentual: 8 };
    const r2 = await a.chamar({ ...corpo, descontoFormaPagamentoExibido: 5 });
    assert.equal(r2.status, 200); const d2 = (await r2.json()).data; assert.equal(d2.reutilizado, true);
    // Astra r1 (P3): com o percentual NOVO e a mesma chave, também reutiliza: o percentual visto não entra no resumo do pedido.
    const r3 = await a.chamar({ ...corpo, descontoFormaPagamentoExibido: 8 });
    assert.equal(r3.status, 200); const d3 = (await r3.json()).data; assert.equal(d3.reutilizado, true); assert.equal(d3.fechamentoId, d2.fechamentoId);
    assert.equal(a.state.fechamentos.length, 1); assert.equal(a.state.auditoria.length, 1);
});
test('F2b tela: mostra o desconto da forma e o valor do contrato; desconto mudou ⇒ aviso, nada criado, confirma de novo com o novo', async () => {
    const a = await revisao(x => { x.state.regras = REGRAS_5; }); // tabela e combinado 10.000,00; PIX à vista 5%
    const texto = a.text(a.render());
    assert.match(texto, /Desconto\s+PIX à vista\s+5\s*%\s*−\s*R\$\s500,00/); assert.match(texto, /Valor do contrato\s*R\$\s9\.500,00/);
    (a.state as any).regras = { ...REGRAS_5, pix_avista_percentual: 8 }; // a regra muda depois da revisão
    await a.submit(); await a.aguardarPrevia();
    assert.equal(a.state.fechamentos.length, 0); assert.equal(a.pedidosCriacao.at(-1).descontoFormaPagamentoExibido, 5);
    const depois = a.text(a.render());
    assert.match(depois, /O desconto desta forma de pagamento mudou\. Confira o novo valor e confirme de novo\./); assert.match(depois, /Valor do contrato\s*R\$\s9\.200,00/);
    await a.submit();
    assert.equal(a.state.fechamentos.length, 1); assert.equal(a.pedidosCriacao.at(-1).descontoFormaPagamentoExibido, 8);
});
test('F2b tela: cartão sem desconto não mostra a linha do desconto; aprovação exigida avisa "se aprovado como está"', async () => {
    const c = await revisao(x => { x.state.regras = REGRAS_5; x.field('Forma de pagamento', 'cartao_cielo'); });
    const t = c.text(c.render()); assert.doesNotMatch(t, /Desconto Cartão/); assert.match(t, /Valor do contrato\s*R\$\s10\.000,00/);
    const n = await revisao(x => { x.state.regras = REGRAS_5; x.state.valorBase = 11000; });
    assert.match(n.text(n.render()), /Valor do contrato \(se aprovado como está\)\s*R\$\s9\.500,00/);
});
test('F2b tela (Astra r1): prévia LIVRE sem o valor do contrato não deixa confirmar; "Tentar de novo" recupera', async () => {
    const a = await revisao(x => { x.controlePrevia.semPagamento = true; });
    const texto = a.text(a.render());
    assert.match(texto, /Não foi possível calcular o valor\.\s+O valor do contrato não veio completo\./); assert.doesNotMatch(texto, /Valor do contrato\s*R\$/);
    assert.equal(botaoConfirmar(a).props.disabled, true);
    await a.submit(); assert.equal(a.pedidosCriacao.length, 0); assert.equal(a.state.fechamentos.length, 0);
    a.controlePrevia.semPagamento = false;
    await botao(a, /Tentar de novo/).props.onClick(); await a.aguardarPrevia();
    assert.match(a.text(a.render()), /Valor do contrato\s*R\$\s9\.000,00/);
    await a.submit(); assert.equal(a.state.fechamentos.length, 1); assert.equal(a.pedidosCriacao.at(-1).descontoFormaPagamentoExibido, 10);
});

// 177: Pix à vista somado ao desconto do dia. Completa com 50 pagantes em dia de semana: 9.190,00 − 15% = 7.811,50 de tabela.
const REGRAS_SOMA = { pix_avista_percentual: 10, pix_parcelado_percentual: 3, cartao_rotulo: 'Cielo', desconto_dia_util: true, soma_dia: true };
// O preenchimento padrão propõe 10.000,00: o combinado vira o valor de tabela antes de abrir a revisão.
async function revisaoCompleta(regras: unknown) {
    const a = await formulario({}); a.state.valorBase = 9190; a.state.descontoPercentual = 15; (a.state as any).regras = regras;
    await a.preencher(); a.field('Valor comercial proposto', '7811,50'); await a.submit(); await a.aguardarPrevia(); return a;
}
test('177 tela do atendimento: revisão mostra R$ 6.892,50 com a conta explicada, e o fechamento grava a marca', async () => {
    const a = await revisaoCompleta(REGRAS_SOMA);
    const texto = a.text(a.render()).replace(/\s+/g, ' ');
    assert.match(texto, /PIX à vista 10% do valor cheio de R\$ 9\.190,00, somado ao desconto do pacote ?− ?R\$ 919,00/);
    assert.match(texto, /Valor do contrato ?R\$ 6\.892,50/);
    await a.submit();
    assert.equal(a.pedidosCriacao[0].somaDescontoDiaExibida, true); assert.equal(a.pedidosCriacao[0].valorFinalExibidoCentavos, 689250);
    assert.equal(a.state.fechamentos.length, 1);
    assert.equal(a.state.fechamentos[0].valorTabela, 7811.5, 'a tabela gravada continua com o desconto do dia');
    assert.equal(a.state.fechamentos[0].condicaoPagamento.descontoPercentual, 10);
    assert.equal(a.state.fechamentos[0].condicaoPagamento.somaDescontoDia, true);
});
test('177 tela do atendimento: desligada = R$ 7.030,35 sem marca; ligar depois da revisão não cria com o valor antigo', async () => {
    const a = await revisaoCompleta({ ...REGRAS_SOMA, soma_dia: false });
    assert.match(a.text(a.render()).replace(/\s+/g, ' '), /Valor do contrato ?R\$ 7\.030,35/);
    (a.state as any).regras = REGRAS_SOMA;
    await a.submit(); await a.aguardarPrevia();
    assert.equal(a.state.fechamentos.length, 0, 'mesmo 10%, outra conta: nada criado');
    const depois = a.text(a.render()).replace(/\s+/g, ' ');
    assert.match(depois, /O desconto desta forma de pagamento mudou/); assert.match(depois, /Valor do contrato ?R\$ 6\.892,50/);
    await a.submit();
    assert.equal(a.state.fechamentos.length, 1); assert.equal(a.state.fechamentos[0].condicaoPagamento.somaDescontoDia, true);
    const semMarca = await revisaoCompleta({ ...REGRAS_SOMA, soma_dia: false }); await semMarca.submit();
    assert.equal('somaDescontoDia' in semMarca.state.fechamentos[0].condicaoPagamento, false);
});
test('177 criação (Astra r2): página antiga ou pedido só com a opção nunca gravam conta diferente da mostrada', async () => {
    const base = (soma: boolean) => { const a = ambiente(); a.state.valorBase = 1000; a.state.descontoPercentual = 45; (a.state as any).regras = { ...REGRAS_SOMA, soma_dia: soma }; return a; };
    const corpo = { ...payload, valorCombinado: '550,00', totalTabelaVistoCentavos: 55000 };
    // Mostrou 495,00 (sem o campo); com a soma e o teto de 50% o contrato seria 500,00.
    for (const [soma, extra] of [[true, { descontoFormaPagamentoExibido: 10 }], [false, { somaDescontoDiaExibida: true }], [true, { somaDescontoDiaExibida: false }]] as const) {
        const a = base(soma); const r = await a.chamar({ ...corpo, ...extra });
        assert.equal(r.status, 409); assert.equal((await r.json()).codigo, 'REGRAS_PAGAMENTO_MUDARAM');
        assert.equal(a.state.fechamentos.length, 0); assert.equal(a.state.auditoria.length, 0);
    }
    const ok = base(true); assert.equal((await ok.chamar({ ...corpo, descontoFormaPagamentoExibido: 10, somaDescontoDiaExibida: true })).status, 201);
    assert.equal(ok.state.fechamentos[0].condicaoPagamento.somaDescontoDia, true);
});
test('177 criação (Astra, recorte): Pix de 100% já gravado mostra R$ 0,00 e a contratação continua entrando', async () => {
    const a = ambiente(); a.state.valorBase = 1000; (a.state as any).regras = { ...REGRAS_SOMA, pix_avista_percentual: 100, soma_dia: false };
    const corpo = { ...payload, valorCombinado: '1000,00', totalTabelaVistoCentavos: 100000, descontoFormaPagamentoExibido: 100, somaDescontoDiaExibida: false };
    const outro = await a.chamar({ ...corpo, valorFinalExibidoCentavos: 1 });
    assert.equal(outro.status, 409); assert.equal(a.state.fechamentos.length, 0, 'o valor mostrado continua conferido');
    assert.equal((await a.chamar({ ...corpo, valorFinalExibidoCentavos: 0 })).status, 201);
    assert.equal(a.state.fechamentos.length, 1);
});
test('177 criação (Astra r3): composição do preço muda e mantém o total de tabela — nada é gravado, a tela recalcula e só cria com o valor novo', async () => {
    const a = await formulario({}); a.state.valorBase = 1000; a.state.descontoPercentual = 15; (a.state as any).regras = REGRAS_SOMA;
    await a.preencher(); a.field('Valor comercial proposto', '850,00'); await a.submit(); await a.aguardarPrevia();
    assert.match(a.text(a.render()).replace(/\s+/g, ' '), /Valor do contrato ?R\$ 750,00/);
    a.state.valorBase = 850; a.state.descontoPercentual = 0; // mesmos 850,00 de tabela; o Pix agora dá 765,00
    await a.submit(); await a.aguardarPrevia();
    assert.equal(a.state.fechamentos.length, 0); assert.equal(a.pedidosCriacao[0].valorFinalExibidoCentavos, 75000);
    const depois = a.text(a.render()).replace(/\s+/g, ' ');
    assert.match(depois, /O desconto desta forma de pagamento mudou/); assert.match(depois, /Valor do contrato ?R\$ 765,00/);
    await a.submit(); assert.equal(a.state.fechamentos.length, 1);
});
test('177 criação (Astra r4): com Pix de 0%, a opção trocada depois da prévia dá 409 e nada é gravado; conferida de novo, cria', async () => {
    const a = await formulario({}); a.state.valorBase = 1000; a.state.descontoPercentual = 15; (a.state as any).regras = { ...REGRAS_SOMA, pix_avista_percentual: 0, soma_dia: false };
    await a.preencher(); a.field('Valor comercial proposto', '850,00'); await a.submit(); await a.aguardarPrevia();
    (a.state as any).regras = { ...REGRAS_SOMA, pix_avista_percentual: 0 };
    await a.submit(); await a.aguardarPrevia();
    assert.equal(a.state.fechamentos.length, 0); assert.equal(a.pedidosCriacao[0].somaDescontoDiaExibida, false);
    assert.match(a.text(a.render()).replace(/\s+/g, ' '), /O desconto desta forma de pagamento mudou/);
    await a.submit(); assert.equal(a.state.fechamentos.length, 1); assert.equal(a.pedidosCriacao[1].somaDescontoDiaExibida, true);
    assert.equal('somaDescontoDia' in a.state.fechamentos[0].condicaoPagamento, false);
});
