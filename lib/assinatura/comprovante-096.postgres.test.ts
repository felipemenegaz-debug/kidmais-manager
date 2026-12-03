import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Client } from 'pg';
import { conectarDescartavel, encerrarDescartavel } from '../comercial/postgres-descartavel.ts';
import { iniciarTeste } from './servico.ts';
import { prepararOferta, type PedidoOferta } from './ofertas.ts';
import { arquivarVersoesVigentes, enviarCopiaComprovante, lerComprovante, sinteseContratacao, versaoArquivada } from './comprovante.ts';
import { linhasComprovante } from './comprovante-texto.ts';
import { DOCUMENTOS, IDENTIFICACAO_KIDMAIS, hashDocumento, textoCanonico } from '../cadastro/documentos-legais.ts';
import { VERSOES_PUBLICADAS } from '../cadastro/documentos-legais-historico.ts';

/**
 * 096 — comprovante da contratação e arquivo das versões dos documentos legais (grupo B do parecer de apoio, 22/10/2026),
 * no PostgreSQL DESCARTÁVEL sobre o modelo 089. E-mail FALSO; documentos SINTÉTICOS com DV calculado:
 *   1. sem a 096: a contratação segue como antes, sem comprovante (código antes da migration);
 *   2. 096: precheck, aplicação, postcheck, reaplicação recusada, rollback vazio e reaplicação;
 *   3. arquivo das versões: idempotente, SHA-256 conferido pelo banco, imutável, mesma versão com outro texto recusada;
 *   4. oferta nova grava o comprovante na mesma transação (contratante mascarado, condições, versões); retomada não duplica;
 *      comprovante imutável; síntese e leitura;
 *   5. cópia por e-mail: chave desligada não envia; enviada uma vez; falha registrada sem apagar; registro único;
 *   6. rollback recusado com comprovante registrado;
 *   7. revisão 00cecac: versões confirmadas na síntese (aba antiga recusada), catálogo histórico recuperável, prestadora
 *      gravada no comprovante (não relida do código) e postcheck que confere a definição das restrições.
 */
const ler = (f: string) => readFileSync(f, 'utf8');
const SQL = {
    pre: ler('database/checks/20261022_096_precheck.sql'), up: ler('database/migrations/20261022_096_comprovante_contratacao.sql'),
    post: ler('database/checks/20261022_096_postcheck.sql'), down: ler('database/rollback/20261022_096_comprovante_contratacao_down.sql'),
};
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === 'kidmais_pacotes_v1_descartavel';
const ENV = { ASSINATURA_PLANOS_ATIVOS: 'true', ASAAS_AMBIENTE: 'sandbox' };
const PEDIDO: PedidoOferta = { plano: 'essencial', ciclo: 'MENSAL', valorEsperadoCentavos: 11820, versao: '2026-10-20' };

let client: Client;
let usuario = '';
let seq = 0;
const q = (texto: string, params: unknown[] = []) => client.query(texto, params);
async function emTx<T>(acao: () => Promise<T>): Promise<T> {
    await client.query('BEGIN');
    try { const r = await acao(); await client.query('COMMIT'); return r; }
    catch (error) { await client.query('ROLLBACK'); throw error; }
}
const withTransaction = <T>(t: (tx: never) => Promise<T>) => emTx(() => t(client as never));
async function erro(p: Promise<unknown>) { try { await p; return 'OK'; } catch (e) { return (e as { code?: string }).code ?? (e as Error).message; } }
function cnpj(n: number) {
    const base = `7${String(n).padStart(7, '0')}0001`;
    const dv = (b: string) => { let s = 0, p = 2; for (let i = b.length - 1; i >= 0; i--) { s += (b.charCodeAt(i) - 48) * p; p = p === 9 ? 2 : p + 1; } const r = s % 11; return r <= 1 ? 0 : 11 - r; };
    const d1 = dv(base); return base + d1 + dv(base + d1);
}
async function empresaEmTeste() {
    const n = ++seq;
    const empresaId = (await q("INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Buffet Comprovante', 'PROVISIONAMENTO') RETURNING id", [`cv${n}${randomBytes(3).toString('hex')}`])).rows[0].id as string;
    await q("UPDATE empresas SET status = 'ATIVA' WHERE id = $1", [empresaId]);
    await q(`INSERT INTO plataforma_empresas_cadastro (empresa_id, nome_empresarial, documento_fiscal, responsavel_nome, email, criado_por, atualizado_por)
        VALUES ($1, 'Festas Comprovante Ltda', $2, 'Responsável', $3, $4, $4)`, [empresaId, cnpj(n), `cv${n}@example.test`, usuario]);
    await emTx(() => iniciarTeste(client as never, { empresaId, documento: cnpj(n) }));
    return { empresaId, documento: cnpj(n) };
}
/** Versões e hashes que a síntese apresenta (os vigentes). */
const docsVigentes = () => Object.fromEntries(Object.values(DOCUMENTOS).map((d) => [d.documento, { versao: d.versao, hash: hashDocumento(d) }]));
const ofertaCom = (empresaId: string, documentos: unknown) => emTx(() => prepararOferta(client as never, empresaId, usuario, { ...PEDIDO, documentos }, ENV));
const oferta = (empresaId: string) => ofertaCom(empresaId, docsVigentes());
const contar = async (sql: string, p: unknown[] = []) => Number((await q(sql, p)).rows[0].n);

test.before(async () => {
    if (!opt()) return;
    client = await conectarDescartavel();
    usuario = (await q("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Gestão Comprovante', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id",
        [`cv${randomBytes(3).toString('hex')}@example.test`, `scrypt$v=1$N=131072$r=8$p=1$${'A'.repeat(22)}==$${'B'.repeat(86)}==`])).rows[0].id;
});
test.after(async () => { if (client) await encerrarDescartavel(client); });

let antes = '';
test('1. sem a 096: a contratação segue como antes, sem comprovante', { skip: !opt() }, async () => {
    assert.equal((await q("SELECT to_regclass('public.assinatura_comprovantes') IS NULL AS ok")).rows[0].ok, true);
    const { empresaId } = await empresaEmTeste();
    const o = await oferta(empresaId);
    assert.equal(o.estado, 'EM_ABERTO');
    antes = empresaId;
});

test('2. 096: precheck, aplicação, postcheck, reaplicação recusada, rollback vazio e reaplicação', { skip: !opt() }, async () => {
    await q(SQL.pre); await q(SQL.up); await q(SQL.post);
    await assert.rejects(q(SQL.up), /096 já aplicada/); await q('ROLLBACK').catch(() => undefined);
    await assert.rejects(q(SQL.pre), /aplicação anterior ou parcial/);
    await q(SQL.down);
    assert.equal((await q("SELECT to_regclass('public.assinatura_comprovantes') IS NULL AS ok")).rows[0].ok, true);
    await q(SQL.pre); await q(SQL.up); await q(SQL.post);
    // Oferta anterior à 096 continua sem comprovante (nada retroativo).
    assert.equal(await contar('SELECT count(*)::int AS n FROM assinatura_comprovantes WHERE empresa_id = $1', [antes]), 0);
});

test('3. arquivo das versões: idempotente, SHA-256 conferido pelo banco, imutável; mesma versão com outro texto recusada', { skip: !opt() }, async () => {
    const v1 = await emTx(() => arquivarVersoesVigentes(client as never));
    const v2 = await emTx(() => arquivarVersoesVigentes(client as never));
    assert.deepEqual(v1, v2);
    assert.deepEqual(v1, docsVigentes());
    assert.equal(await contar('SELECT count(*)::int AS n FROM documentos_legais_versoes'), 3 + VERSOES_PUBLICADAS.length, 'vigentes + publicadas do catálogo');
    for (const d of Object.values(DOCUMENTOS)) {
        const a = await emTx(() => versaoArquivada(client as never, d.documento, d.versao));
        assert.equal(a?.conteudo, textoCanonico(d)); assert.equal(a?.hash, hashDocumento(d));
        assert.equal(createHash('sha256').update(a!.conteudo, 'utf8').digest('hex'), a!.hash);
    }
    await assert.rejects(q("INSERT INTO documentos_legais_versoes (documento, versao, hash, conteudo) VALUES ('TERMOS_USO', '2026-01-01', $1, 'texto')", ['0'.repeat(64)]),
        /documentos_legais_versoes_conteudo_hash_check/);
    await assert.rejects(q("UPDATE documentos_legais_versoes SET conteudo = conteudo WHERE documento = 'DPA'"), /imutável/);
    await assert.rejects(q("DELETE FROM documentos_legais_versoes WHERE documento = 'DPA'"), /não é apagado/);
    // Texto mudou sem nova versão: o arquivo recusa (a versão aceita precisa corresponder ao texto guardado).
    const original = DOCUMENTOS.DPA.secoes;
    DOCUMENTOS.DPA.secoes = [...original, { titulo: 'Sintético', paragrafos: ['mudança sem nova versão'] }];
    try { assert.match(await erro(emTx(() => arquivarVersoesVigentes(client as never))), /já foi arquivada com outro texto/); }
    finally { DOCUMENTOS.DPA.secoes = original; }
});

let empresaB = '';
let ofertaB = '';
test('4. oferta nova grava o comprovante na mesma transação; retomada não duplica; imutável; síntese e leitura', { skip: !opt() }, async () => {
    const { empresaId, documento } = await empresaEmTeste();
    const o = await oferta(empresaId);
    const c = await emTx(() => lerComprovante(client as never, empresaId));
    assert.ok(c);
    assert.equal(c.contratacaoId, o.id);
    assert.deepEqual(c.contratante, { tipo: 'PJ', nome: 'Festas Comprovante Ltda', nomeComercial: 'Buffet Comprovante', documento: `${'*'.repeat(10)}${documento.slice(-4)}` });
    assert.ok(!JSON.stringify(c).includes(documento), 'documento completo não vai para o comprovante');
    assert.deepEqual([c.condicoes.plano, c.condicoes.ciclo, c.condicoes.valorFinalCentavos, c.condicoes.fundador], ['ESSENCIAL', 'MENSAL', 11820, { reservada: true, pagueAte: null }]);
    assert.deepEqual(c.documentos.map((d) => [d.documento, d.versao]).sort(), [['DPA', DOCUMENTOS.DPA.versao], ['PRIVACIDADE', DOCUMENTOS.PRIVACIDADE.versao], ['TERMOS_USO', DOCUMENTOS.TERMOS_USO.versao]]);
    const texto = linhasComprovante(c).join('\n');
    assert.match(texto, /Recebemos sua confirmação em .+ \(horário de Brasília\)/);
    assert.match(texto, new RegExp(`impressão digital ${hashDocumento(DOCUMENTOS.TERMOS_USO)}`));
    // Retomada da mesma oferta: nenhum comprovante novo.
    const de_novo = await oferta(empresaId);
    assert.equal(de_novo.id, o.id);
    assert.equal(await contar('SELECT count(*)::int AS n FROM assinatura_comprovantes WHERE empresa_id = $1', [empresaId]), 1);
    // Imutável: condições, contratante e versões não mudam; sem DELETE.
    await assert.rejects(q("UPDATE assinatura_comprovantes SET condicoes = '{}' WHERE contratacao_id = $1", [o.id]), /comprovante é imutável/);
    await assert.rejects(q('DELETE FROM assinatura_comprovantes WHERE contratacao_id = $1', [o.id]), /não é apagado/);
    await assert.rejects(q(`INSERT INTO assinatura_comprovantes (contratacao_id, empresa_id, usuario_id, contratante, condicoes, termos_versao, privacidade_versao, dpa_versao)
        VALUES ($1, $2, $3, '{}', '{}', '1999-01-01', '1999-01-01', '1999-01-01')`, [o.id, empresaId, usuario]), /versões do comprovante não arquivadas|duplicate key/);
    const s = await emTx(() => sinteseContratacao(client as never, empresaId));
    assert.equal(s.comprovante?.contratacaoId, o.id);
    // A identidade deixou de ser marcador com os textos legais R-5 (b4997343): a fornecedora é a Demerzel Labs (decisão de Felipe, 02/12/2026).
    assert.equal(s.fornecedora, IDENTIFICACAO_KIDMAIS, 'identidade da Kidmais: Demerzel Labs desde os textos legais R-5');
    assert.deepEqual(s.documentos.map((d) => d.documento).sort(), ['DPA', 'PRIVACIDADE', 'TERMOS_USO']);
    assert.equal((await q('SELECT prestadora FROM assinatura_comprovantes WHERE contratacao_id = $1', [o.id])).rows[0].prestadora, IDENTIFICACAO_KIDMAIS, 'snapshot da prestadora');
    empresaB = empresaId; ofertaB = o.id;
});

/** O3 (opção A, 24/10/2026): com as vagas em confirmação, a contratação pelo preço regular grava comprovante SEM condição Fundador. */
test('4b. vagas Fundador em confirmação: oferta pelo preço regular grava comprovante sem Fundador (valor, desconto 0, texto); vagas de teste liberadas ao fim', { skip: !opt() }, async () => {
    const ocupadas = async () => contar("SELECT count(*)::int AS n FROM assinatura_fundadores WHERE estado <> 'LIBERADA'");
    const cheias: string[] = [];
    while (await ocupadas() < 20) { const { empresaId } = await empresaEmTeste(); await oferta(empresaId); cheias.push(empresaId); }
    try {
        const { empresaId } = await empresaEmTeste();
        assert.equal(await erro(oferta(empresaId)), 'OFERTA_ALTERADA', 'Fundador esperado com as vagas em confirmação: reconfirmar');
        assert.equal(await contar('SELECT count(*)::int AS n FROM assinatura_comprovantes WHERE empresa_id = $1', [empresaId]), 0, 'recusa não grava comprovante');
        const o = await emTx(() => prepararOferta(client as never, empresaId, usuario, { ...PEDIDO, valorEsperadoCentavos: 19700, documentos: docsVigentes() }, ENV));
        assert.deepEqual([o.valor_final_centavos, o.desconto_percentual, o.fundador_id], [19700, 0, null]);
        const c = await emTx(() => lerComprovante(client as never, empresaId));
        assert.ok(c);
        assert.deepEqual([c.condicoes.valorFinalCentavos, c.condicoes.valorRegularCentavos, c.condicoes.descontoPercentual, c.condicoes.fundador], [19700, 19700, 0, null]);
        const texto = linhasComprovante(c).join('\n');
        assert.doesNotMatch(texto, /Fundador/, 'comprovante regular não cita a condição Fundador');
        assert.equal(await ocupadas(), 20, 'nenhuma 21ª concessão');
    } finally {
        // Devolve as vagas para os testes seguintes (contratação cancelada antes, como exige a guarda 074a).
        await emTx(async () => {
            await q("UPDATE assinatura_contratacoes SET estado = 'CANCELADA', cancelada_em = clock_timestamp(), motivo_cancelamento = 'Fixture sintética O3' WHERE empresa_id = ANY($1::uuid[]) AND estado = 'EM_ABERTO'", [cheias]);
            await q("UPDATE assinatura_fundadores SET estado = 'LIBERADA', liberada_em = clock_timestamp(), evidencia_liberacao = 'Fixture sintética O3: sem cobrança' WHERE empresa_id = ANY($1::uuid[]) AND estado = 'RESERVADA'", [cheias]);
        });
    }
});

test('5. cópia por e-mail: chave desligada não envia; enviada uma vez; falha registrada sem apagar; registro único', { skip: !opt() }, async () => {
    const enviados: { para: string; assunto: string; texto: string; idempotencia?: string }[] = [];
    const ok = { withTransaction, enviarEmail: async (m: { para: string; assunto: string; texto: string; idempotencia?: string }) => { enviados.push(m); return { provedor: 'arquivo' as const, idExterno: null }; } };
    const entrada = { empresaId: empresaB, contratacaoId: ofertaB, usuarioId: usuario };
    assert.equal(await enviarCopiaComprovante(ok as never, entrada, {}), 'DESLIGADO');
    assert.equal(enviados.length, 0);
    assert.equal(await enviarCopiaComprovante(ok as never, entrada, { ASSINATURA_COMPROVANTE_EMAIL: 'true' }), 'ENVIADO');
    assert.equal(enviados.length, 1);
    assert.match(enviados[0].texto, /Recebemos sua confirmação/); assert.equal(enviados[0].idempotencia, `comprovante:${ofertaB}`);
    assert.equal(await enviarCopiaComprovante(ok as never, entrada, { ASSINATURA_COMPROVANTE_EMAIL: 'true' }), 'NADA_A_FAZER');
    assert.equal(enviados.length, 1, 'uma cópia só');
    // Falha: registrada, comprovante intacto e disponível.
    const { empresaId } = await empresaEmTeste();
    const o = await oferta(empresaId);
    const falho = { withTransaction, enviarEmail: async () => { throw new Error('provedor de e-mail fora'); } };
    assert.equal(await enviarCopiaComprovante(falho as never, { empresaId, contratacaoId: o.id, usuarioId: usuario }, { ASSINATURA_COMPROVANTE_EMAIL: 'true' }), 'FALHOU');
    const c = await emTx(() => lerComprovante(client as never, empresaId));
    assert.ok(c?.emailFalhouEm && !c.emailEnviadoEm);
    await assert.rejects(q('UPDATE assinatura_comprovantes SET email_enviado_em = now() WHERE contratacao_id = $1', [o.id]), /só o envio da cópia por e-mail é registrado, uma vez/);
});

test('7. revisão 00cecac: versões confirmadas (aba antiga recusada), catálogo histórico, prestadora gravada, postcheck pela definição', { skip: !opt() }, async () => {
    // P2-B1: sem documentos ou com versão/hash diferente do vigente → recusa, nenhuma oferta nem comprovante.
    const { empresaId } = await empresaEmTeste();
    const antiga = { ...docsVigentes(), TERMOS_USO: { versao: '2026-10-20-minuta', hash: VERSOES_PUBLICADAS.find((v) => v.documento === 'TERMOS_USO' && v.versao === '2026-10-20-minuta')!.hash } };
    const adulterada = { ...docsVigentes(), DPA: { versao: DOCUMENTOS.DPA.versao, hash: '0'.repeat(64) } };
    for (const docs of [undefined, null, {}, antiga, adulterada])
        assert.equal(await erro(ofertaCom(empresaId, docs)), 'DOCUMENTOS_ATUALIZADOS', JSON.stringify(docs)?.slice(0, 60));
    assert.equal(await contar('SELECT count(*)::int AS n FROM assinatura_contratacoes WHERE empresa_id = $1', [empresaId]), 0, 'nenhuma oferta');
    const o = await oferta(empresaId);
    // Retomada da oferta já aceita não exige reconfirmar nem cria comprovante novo.
    assert.equal((await ofertaCom(empresaId, undefined)).id, o.id);
    assert.equal(await contar('SELECT count(*)::int AS n FROM assinatura_comprovantes WHERE empresa_id = $1', [empresaId]), 1);
    const c = await emTx(() => lerComprovante(client as never, empresaId));
    assert.match(linhasComprovante(c!).join('\n'), /Termos de uso \(aceito\).+Aviso de privacidade \(ciência\)|Aviso de privacidade \(ciência\)/s);
    // P2-B2: aceite antigo (hash de uma versão publicada) tem o texto recuperável e conferido pelo banco.
    for (const v of VERSOES_PUBLICADAS) {
        const a = await emTx(() => versaoArquivada(client as never, v.documento, v.versao));
        assert.equal(a?.hash, v.hash, `${v.documento} ${v.versao}`); assert.equal(a?.conteudo, v.conteudo);
    }
    // P2-B3: a leitura usa a prestadora GRAVADA (simula identidade antiga sem gatilhos, em transação desfeita).
    await q('BEGIN');
    try {
        await q("SET LOCAL session_replication_role = replica");
        await q("UPDATE assinatura_comprovantes SET prestadora = 'Prestadora Antiga Sintética Ltda, CNPJ 00.000.000/0001-91' WHERE contratacao_id = $1", [o.id]);
        const lida = await lerComprovante(client as never, empresaId);
        assert.equal(lida?.fornecedora, 'Prestadora Antiga Sintética Ltda, CNPJ 00.000.000/0001-91');
        assert.notEqual(lida?.fornecedora, IDENTIFICACAO_KIDMAIS);
    } finally { await q('ROLLBACK'); }
    // P3-B1/P3-R1: CHECK do hash enfraquecido com o mesmo nome (CHECK (true), "… OR true", outra coluna) → postcheck recusa;
    // o DDL original recriado (controle positivo) passa.
    const trocar = async (definicao: string) => {
        await q('ALTER TABLE documentos_legais_versoes DROP CONSTRAINT documentos_legais_versoes_conteudo_hash_check');
        await q(`ALTER TABLE documentos_legais_versoes ADD CONSTRAINT documentos_legais_versoes_conteudo_hash_check CHECK (${definicao}) NOT VALID`);
        await q('ALTER TABLE documentos_legais_versoes VALIDATE CONSTRAINT documentos_legais_versoes_conteudo_hash_check');
    };
    for (const fraca of ['true', "(encode(sha256(convert_to(conteudo, 'UTF8')), 'hex') = hash) OR true", "encode(sha256(convert_to(versao, 'UTF8')), 'hex') <> hash OR true"]) {
        await q('BEGIN');
        try { await trocar(fraca); await assert.rejects(q(SQL.post), /definição divergente/, fraca); }
        finally { await q('ROLLBACK'); }
    }
    await q('BEGIN');
    try { await trocar("encode(sha256(convert_to(conteudo, 'UTF8')), 'hex') = hash"); await q(SQL.post); }
    finally { await q('ROLLBACK'); }
    await q(SQL.post);
    // Diagnóstico de lacunas (revisão 9b84bd9): aceite com hash do catálogo não aparece; hash desconhecido aparece agrupado,
    // sem identificar a pessoa. A consulta é somente leitura.
    const conhecido = VERSOES_PUBLICADAS.find((v) => v.documento === 'TERMOS_USO' && v.versao === '2026-10-20-minuta')!;
    await q(`INSERT INTO aceites_documentos_legais (usuario_id, documento, versao, hash_conteudo, origem) VALUES
        ($1, 'TERMOS_USO', $2, $3, 'CADASTRO'), ($1, 'PRIVACIDADE', '2026-09-01-minuta', $4, 'CADASTRO'), ($1, 'PRIVACIDADE', '2026-09-01-minuta', $4, 'CADASTRO')`,
        [usuario, conhecido.versao, conhecido.hash, 'f'.repeat(64)]);
    const saida = await q(readFileSync('database/checks/diagnostico_lacunas_aceites.sql', 'utf8')) as unknown as { rows: Record<string, unknown>[] }[];
    const lacunas = saida.find((r) => Array.isArray(r.rows) && r.rows.length && 'ocorrencias' in r.rows[0])?.rows ?? [];
    assert.deepEqual(lacunas, [{ origem: 'ACEITE', documento: 'PRIVACIDADE', versao: '2026-09-01-minuta', hash: 'f'.repeat(64), ocorrencias: 2 }]);
});

test('6. rollback da 096 recusado com comprovante registrado; estado parcial recusado', { skip: !opt() }, async () => {
    await assert.rejects(q(SQL.down), /rollback recusado: já há versão arquivada ou comprovante/);
    await q('ROLLBACK').catch(() => undefined);
    await q('BEGIN');
    try {
        await q('DROP TRIGGER assinatura_comprovantes_096_guarda ON assinatura_comprovantes');
        await assert.rejects(q(SQL.down.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '')), /migration ausente ou parcial/);
    } finally { await q('ROLLBACK'); }
    await q(SQL.post);
});
