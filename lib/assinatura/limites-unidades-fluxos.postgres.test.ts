import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Client } from 'pg';
import { conectarDescartavel, encerrarDescartavel } from '../comercial/postgres-descartavel.ts';
import { carregarModulo } from '../acessos/teste-carregador.ts';
import { iniciarTeste } from './servico.ts';
import { consultarOfertas, prepararOferta } from './ofertas.ts';
import { lerEstadoComercial } from './estado.ts';
import { processarEvento, sincronizarEmpresa } from './sincronizacao.ts';
import { CABECALHO_TOKEN, receberWebhookAsaas, type ConsumirLimite } from './webhook-asaas.ts';
import type { AssinaturaProvedor, CobrancaProvedor } from './asaas.ts';
import { DOCUMENTOS, hashDocumento } from '../cadastro/documentos-legais.ts';

/**
 * U1 (138), prova dinâmica do plano §6 no PostgreSQL DESCARTÁVEL (modelo 131): as entradas comerciais e de acesso
 * — oferta (consultar e preparar), confirmação pelo webhook (receber + processar), reconciliação, login (sessão + prova do
 * tenant) e convite (criar + aceitar com conta nova) — rodam com um executor que REGISTRA todo SQL, nos três estados da 138
 * (ausente, aplicada e vazia, com linha de liberação para a empresa) e com a chave UNIDADES_MULTIPLAS ligada e desligada.
 * Em todos os seis: o resultado comercial é o mesmo e NENHUMA consulta cita a tabela da 138 (nem kidmais_138_*).
 * Controle positivo: "Meu plano" (consultarAssinatura), com a chave ligada e linha gravada, cita a tabela — o registro
 * enxerga a citação quando ela existe. Provedor Asaas FALSO (sem rede), e-mail dublado, identidades @exemplo.test.
 */
process.env.ADMIN_AUTH_SECRET = `segredo-sintetico-de-teste-${'u'.repeat(24)}`;
process.env.EMAIL_PROVIDER = 'desativado';

const ler = (f: string) => readFileSync(f, 'utf8');
const PRE = ler('database/checks/20261130_138_precheck.sql');
const MIG = ler('database/migrations/20261130_138_unidades_liberacao.sql');
const POS = ler('database/checks/20261130_138_postcheck.sql');
const TOKEN = 'token-webhook-sintetico-da-u1-com-32+caracteres';
const BASE = { ASSINATURA_PLANOS_ATIVOS: 'true', ASAAS_AMBIENTE: 'sandbox', ASAAS_API_KEY: '$aact_hmlg_chave_sintetica_de_teste_sem_valor', ASAAS_WEBHOOK_TOKEN: TOKEN };
const SENHA = 'senha-sintetica-u1-fluxos';
const CITA_138 = /empresa_unidades_liberacao|kidmais_138/i;

let client: Client;
let gravando = false;
const sqls: string[] = [];
const q = (texto: string, params: unknown[] = []) => client.query(texto, params);
async function emTx<T>(acao: () => Promise<T>): Promise<T> {
    await client.query('BEGIN');
    try { const r = await acao(); await client.query('COMMIT'); return r; }
    catch (error) { await client.query('ROLLBACK'); throw error; }
}
const withTransaction = <T>(t: (tx: never) => Promise<T>) => emTx(() => t(client as never));
type Fn = (...a: never[]) => Promise<never>;
type Mod = Record<string, Fn>;
const cache = new Map<string, Record<string, unknown>>();
const carregar = (f: string) => carregarModulo(f, { 'db/postgres': { db: () => client, withTransaction } }, cache) as unknown as Mod;

function cnpj(n: number) {
    const base = `6${String(n).padStart(7, '0')}0001`;
    const dv = (b: string) => { let s = 0, p = 2; for (let i = b.length - 1; i >= 0; i--) { s += (b.charCodeAt(i) - 48) * p; p = p === 9 ? 2 : p + 1; } const r = s % 11; return r <= 1 ? 0 : 11 - r; };
    const d1 = dv(base); return base + d1 + dv(base + d1);
}
const docsVigentes = () => Object.fromEntries(Object.values(DOCUMENTOS).map((d) => [d.documento, { versao: d.versao, hash: hashDocumento(d) }]));
/** Sem ids, datas nem contadores da campanha (cada configuração consome uma vaga): só o que é comercial. */
function normalizar(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(normalizar);
    if (v && typeof v === 'object')
        return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => !['vagasRestantes', 'emConfirmacao'].includes(k)).map(([k, x]) => [k, normalizar(x)]));
    if (typeof v === 'string') return v.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'U').replace(/\d{4}-\d{2}-\d{2}[T ][\d:.]+(Z|[+-]\d{2}(:\d{2})?)?/g, 'D');
    return v;
}

type Estado138 = 'ausente' | 'vazia' | 'com linha';
let seq = 0;
async function fluxos(estado: Estado138, ligada: boolean, consumirLimite: ConsumirLimite) {
    const n = ++seq;
    const env = { ...BASE, ...(ligada ? { UNIDADES_MULTIPLAS: 'true' } : {}) };
    if (ligada) process.env.UNIDADES_MULTIPLAS = 'true'; else delete process.env.UNIDADES_MULTIPLAS;
    const auth = carregar('lib/autenticacao/service.ts');
    const senha = carregar('lib/autenticacao/senha.ts') as unknown as { criarHashSenha: (s: string) => Promise<string>; conferirSenha: Fn };
    const tenant = carregar('lib/saas/provar-tenant.ts');
    const convites = carregar('lib/acessos/convites.ts');
    const registrarAuditoria = carregar('lib/clientes/repositories/auditoria.repository.ts').registrarAuditoria;
    const sufixo = `${n}${randomBytes(3).toString('hex')}`;
    const email = (p: string) => `u1f-${p}-${sufixo}@exemplo.test`;

    // Preparação (fora do registro): empresa em teste com cadastro, representante com senha real e vínculo ativo.
    const usuario = (await q("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Gestão U1', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id",
        [email('resp'), await senha.criarHashSenha(SENHA)])).rows[0].id as string;
    const empresaId = (await q("INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet Fluxos U1', 'PROVISIONAMENTO') RETURNING id", [`u1f${sufixo}`])).rows[0].id as string;
    await q("UPDATE empresas SET status = 'ATIVA' WHERE id = $1", [empresaId]);
    await q(`INSERT INTO plataforma_empresas_cadastro (empresa_id, nome_empresarial, documento_fiscal, responsavel_nome, email, criado_por, atualizado_por)
        VALUES ($1, 'Festas Fluxos U1 Ltda', $2, 'Responsável', $3, $4, $4)`, [empresaId, cnpj(n), email('cad'), usuario]);
    await emTx(() => iniciarTeste(client as never, { empresaId, documento: cnpj(n) }));
    const m = (await q("INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1, $2, 'PENDENTE', now(), 'REPRESENTANTE_AUTORIZADO') RETURNING id", [empresaId, usuario])).rows[0].id;
    await q("UPDATE memberships SET status = 'ATIVA' WHERE id = $1", [m]);
    if (estado === 'com linha')
        await q('INSERT INTO empresa_unidades_liberacao (empresa_id, pode_criar, unidades_autorizadas, revisao, atualizado_por, motivo) VALUES ($1, true, 2, 1, $2, $3)',
            [empresaId, usuario, 'Liberação sintética da prova dinâmica']);
    const hoje = (await q("SELECT to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS d")).rows[0].d as string;
    const r: Record<string, unknown> = {};

    gravando = true;
    sqls.length = 0;
    try {
        // 1. Oferta: consultar e preparar.
        r.ofertas = normalizar(await emTx(() => consultarOfertas(client as never, empresaId, env)));
        const oferta = await emTx(() => prepararOferta(client as never, empresaId, usuario, { plano: 'essencial', ciclo: 'MENSAL', valorEsperadoCentavos: 11820, versao: '2026-10-20', documentos: docsVigentes() }, env));
        r.oferta = { estado: oferta.estado, plano: oferta.plano, ciclo: oferta.ciclo, valor: oferta.valor_final_centavos, fundador: oferta.fundador_id !== null };

        // 2. Confirmação pelo webhook (token, limite por IP, gravação) + processamento como o `after` da rota.
        const sub: AssinaturaProvedor = { id: `sub_u1_${sufixo}`, customer: `cus_u1_${sufixo}`, externalReference: empresaId, cycle: 'MONTHLY', status: 'ACTIVE', deleted: false, valorCentavos: oferta.valor_final_centavos };
        const pay = { id: `pay_u1_${sufixo}`, status: 'RECEIVED', dueDate: hoje, paymentDate: hoje, deleted: false, invoiceUrl: null, valorCentavos: oferta.valor_final_centavos,
            assinaturaId: sub.id, clienteId: sub.customer, billingType: 'PIX' } as CobrancaProvedor;
        const provedor = {
            async obterAssinatura(id: string) { return id === sub.id ? { ...sub } : null; },
            async listarCobrancasDaAssinatura(id: string) { return id === sub.id ? [{ ...pay }] : []; },
            async listarAssinaturasPorReferencia(ref: string) { return ref === empresaId ? [{ ...sub }] : []; },
        };
        gravando = false;
        await q("UPDATE empresa_assinaturas SET provedor = 'ASAAS', provedor_cliente_id = $2, provedor_assinatura_id = $3 WHERE empresa_id = $1", [empresaId, sub.customer, sub.id]);
        gravando = true;
        const agendados: string[] = [];
        const corpo = { id: `evt_u1_${sufixo}`, event: 'PAYMENT_RECEIVED', dateCreated: `${hoje} 10:00:00`,
            payment: { id: pay.id, subscription: sub.id, externalReference: empresaId, value: oferta.valor_final_centavos / 100, customer: sub.customer } };
        const res = await receberWebhookAsaas(new Request('https://kidmais.example/api/integracoes/asaas/webhook', {
            method: 'POST', body: JSON.stringify(corpo), headers: { 'Content-Type': 'application/json', [CABECALHO_TOKEN]: TOKEN },
        }), { env, ip: `203.0.113.${n}`, withTransaction: (t) => emTx(() => t(client as never)), consumirLimite, agendar: (id) => { agendados.push(id); } });
        const processados = [];
        for (const id of agendados) processados.push((await emTx(() => processarEvento(client as never, id, { provedor: provedor as never }))).situacao);
        const contratacao = (await q('SELECT estado FROM assinatura_contratacoes WHERE id = $1', [oferta.id])).rows[0].estado;
        const comercial = await emTx(() => lerEstadoComercial(client as never, empresaId));
        r.webhook = { status: res.status, agendados: agendados.length, processados, contratacao, nivel: comercial.acesso.nivel, motivo: comercial.acesso.motivo };

        // 3. Reconciliação (a mesma assinatura relida do provedor: sem efeito novo).
        const rec = await emTx(() => sincronizarEmpresa(client as never, empresaId, { provedor: provedor as never }, { tipo: 'RECONCILIACAO' }));
        r.reconciliacao = normalizar(rec);

        // 4. Login: sessão nova, leitura da sessão e prova do tenant.
        const login = await (auth.loginAdmin as unknown as (e: string, s: string, rq: string, ip: string, ua: string) => Promise<{ token: string; renovacao: unknown }>)(
            email('resp'), SENHA, randomUUID(), `198.51.100.${n}`, 'teste-u1-fluxos');
        const prova = await withTransaction(async (tx) => {
            const s = await (auth.consultarSessao as unknown as (t: string, tx: unknown) => Promise<Record<string, unknown>>)(login.token, tx);
            return (tenant.provarTenant as unknown as (tx: unknown, s: unknown, e: string) => Promise<Record<string, unknown>>)(tx, s, empresaId);
        });
        r.login = { token: typeof login.token === 'string' && login.token.length > 20, renovacao: login.renovacao, prova: normalizar(prova) };

        // 5. Convite: criar (exige vaga de usuário) e aceitar com conta nova.
        const deps = { withTransaction, registrarAuditoria, criarHashSenha: senha.criarHashSenha, conferirSenha: senha.conferirSenha,
            enviarEmail: async () => ({ provedor: 'arquivo' as const, idExterno: null }), gerarToken: () => randomBytes(32).toString('base64url') };
        const convite = await withTransaction((tx) => (convites.criarConviteNaTransacao as unknown as (tx: unknown, d: unknown, i: unknown) => Promise<{ token: string }>)(
            tx, deps, { empresaId, email: email('equipe'), nomeSugerido: 'Equipe U1', papel: 'ADMINISTRATIVO', criadoPor: usuario }));
        const aceito = await (convites.aceitarConvite as unknown as (raw: unknown, c: unknown, d: unknown) => Promise<Record<string, unknown>>)(
            { token: convite.token, nome: 'Equipe U1', senha: 'senha-nova-da-equipe-u1!', confirmacao: 'senha-nova-da-equipe-u1!' },
            { requestId: randomUUID(), ip: null, userAgent: 'teste-u1-fluxos' }, deps);
        r.convite = normalizar(aceito);
    } finally {
        gravando = false;
    }
    r.vinculos = (await q("SELECT papel, status FROM memberships WHERE empresa_id = $1 ORDER BY papel", [empresaId])).rows;
    return { resultado: r, sqls: [...sqls] };
}

test('U1 §6: oferta, webhook, reconciliação, login e convite — mesmo resultado e nenhuma consulta à 138 nos três estados, chave ligada e desligada',
    { timeout: 600_000 }, async (t) => {
        if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== 'kidmais_pacotes_v1_descartavel') { t.skip('opt-in ausente: harness PostgreSQL não executado'); return; }
        const chaveAntes = process.env.UNIDADES_MULTIPLAS;
        client = await conectarDescartavel();
        const original = client.query.bind(client) as (...a: unknown[]) => unknown;
        (client as unknown as { query: unknown }).query = (...a: unknown[]) => {
            if (gravando) sqls.push(typeof a[0] === 'string' ? a[0] : String((a[0] as { text?: string })?.text ?? ''));
            return original(...a);
        };
        try {
            const consumirLimite = (carregar('lib/autenticacao/service.ts') as unknown as { consumirLimite: ConsumirLimite }).consumirLimite;
            // Vagas Fundador suficientes para as seis configurações (senão o valor mudaria por esgotamento, não pela 138).
            const vagas = (await q("SELECT count(*)::int AS n FROM assinatura_fundadores WHERE estado <> 'LIBERADA'")).rows[0].n as number;
            assert.ok(vagas + 6 <= 20, `vagas Fundador já ocupadas: ${vagas}`);

            const execucoes: Array<{ rotulo: string; resultado: Record<string, unknown>; sqls: string[] }> = [];
            const rodar = async (estado: Estado138, ligada: boolean) => {
                const x = await fluxos(estado, ligada, consumirLimite);
                execucoes.push({ rotulo: `${estado} / chave ${ligada ? 'ligada' : 'desligada'}`, ...x });
            };
            assert.equal((await q("SELECT to_regclass('public.empresa_unidades_liberacao') IS NULL AS ok")).rows[0].ok, true, 'modelo 131 sem a 138');
            await rodar('ausente', false);
            await rodar('ausente', true);
            await q(PRE); await q(MIG); await q(POS);
            await rodar('vazia', false);
            await rodar('vazia', true);
            assert.equal((await q('SELECT count(*)::int AS n FROM empresa_unidades_liberacao')).rows[0].n, 0, 'vazia de fato');
            await rodar('com linha', false);
            await rodar('com linha', true);
            assert.equal((await q('SELECT count(*)::int AS n FROM empresa_unidades_liberacao')).rows[0].n, 2, 'uma linha por empresa das configurações "com linha"');

            const [ref] = execucoes;
            assert.deepEqual(ref.resultado.oferta, { estado: 'EM_ABERTO', plano: 'ESSENCIAL', ciclo: 'MENSAL', valor: 11820, fundador: true });
            assert.deepEqual((ref.resultado.webhook as Record<string, unknown>).contratacao, 'CONFIRMADA');
            assert.deepEqual((ref.resultado.webhook as Record<string, unknown>).processados, ['PROCESSADO']);
            assert.deepEqual(ref.resultado.vinculos, [{ papel: 'ADMINISTRATIVO', status: 'ATIVA' }, { papel: 'REPRESENTANTE_AUTORIZADO', status: 'ATIVA' }]);
            for (const e of execucoes) {
                assert.deepEqual(e.resultado, ref.resultado, `${e.rotulo}: mesmo resultado comercial e de acesso`);
                const citam = e.sqls.filter((s) => CITA_138.test(s));
                assert.deepEqual(citam, [], `${e.rotulo}: nenhuma consulta cita a 138`);
                // O registro viu os fluxos de fato (tabelas de cada entrada).
                for (const tabela of ['assinatura_contratacoes', 'empresa_assinaturas', 'sessoes_administrativas', 'memberships', 'convites_acesso'])
                    assert.ok(e.sqls.some((s) => s.includes(tabela)), `${e.rotulo}: registrou ${tabela}`);
            }

            // Controle positivo: "Meu plano" com a chave ligada e linha gravada CITA a tabela (o registro enxerga quando existe).
            const empresaComLinha = (await q('SELECT empresa_id FROM empresa_unidades_liberacao ORDER BY atualizado_em DESC LIMIT 1')).rows[0].empresa_id as string;
            const consulta = carregar('lib/assinatura/consulta.ts');
            process.env.UNIDADES_MULTIPLAS = 'true';
            gravando = true; sqls.length = 0;
            const tela = await withTransaction((tx) => (consulta.consultarAssinatura as unknown as (tx: unknown, t: unknown, e: unknown) => Promise<Record<string, unknown>>)(
                tx, { empresaComprovada: empresaComLinha, papelAtual: 'REPRESENTANTE_AUTORIZADO' }, { ...BASE, UNIDADES_MULTIPLAS: 'true' }));
            gravando = false;
            assert.ok(sqls.some((s) => CITA_138.test(s)), 'Meu plano com a chave ligada consulta a 138');
            assert.ok(tela.unidades, 'e mostra as unidades');
        } finally {
            gravando = false;
            if (chaveAntes === undefined) delete process.env.UNIDADES_MULTIPLAS; else process.env.UNIDADES_MULTIPLAS = chaveAntes;
            await encerrarDescartavel(client);
        }
    });
