/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Job diário dos avisos por e-mail da assinatura (087): enfileira os avisos por tempo (fim do teste, pagamento pendente,
 * somente leitura, suspensão próxima, suspensão) e envia os pendentes (inclusive os de pagamento confirmado e
 * cancelamento gravados pela sincronização). Não consulta o Asaas. Não agenda nada no Render.
 *
 *   node scripts/assinatura-avisos.cjs            simulação (padrão): transações READ ONLY, nada gravado nem enviado
 *   node scripts/assinatura-avisos.cjs --aplicar  grava e envia — NESTA ENTREGA só com banco local isolado,
 *                                                 EMAIL_PROVIDER=arquivo e ASSINATURA_AVISOS_EMAIL=ligado
 *   Saída: 0 ciclo sem pendência humana; 2 aviso INCERTO, envio falho ou erro; 1 configuração recusada/interrupção.
 *
 * Alvo SEMPRE explícito, mesmas regras da reconciliação (scripts/assinatura-reconciliar.cjs → validarAlvo):
 * KIDMAIS_RECONCILIAR_DATABASE_URL + KIDMAIS_RECONCILIAR_ALVO; nunca DATABASE_URL nem .env.local; kidmais_manager e
 * bancos de produção recusados para --aplicar. Executar em qualquer banco exige autorização explícita de Felipe
 * (docs/OPERACAO_AGENTES.md). Ver docs/AVISOS_ASSINATURA_EMAIL_20261020.md.
 */
const { validarAlvo, argumentos } = require('./assinatura-reconciliar.cjs');

function configuracaoExecucao(env, argv) {
    const { aplicar } = argumentos(argv);
    const alvo = validarAlvo(env);
    if (aplicar && (alvo.producao || !alvo.local || env.EMAIL_PROVIDER !== 'arquivo'))
        throw new Error('Aplicação desta entrega exige banco local isolado e e-mail em arquivo.');
    if (aplicar && env.ASSINATURA_AVISOS_EMAIL?.trim().toLowerCase() !== 'ligado')
        throw new Error('Avisos desligados: defina ASSINATURA_AVISOS_EMAIL=ligado para aplicar.');
    return { aplicar, alvo };
}

/** Saída 2 quando o relatório pede atenção humana; 1 sem a 087. */
function codigoDeSaida(relatorio, exigeAtencao) {
    if (!relatorio.instalado) return 1;
    return exigeAtencao(relatorio) ? 2 : 0;
}

async function main() {
    const { aplicar, alvo } = configuracaoExecucao(process.env, process.argv.slice(2));
    const { executarAvisos, exigeAtencao } = await import('../lib/assinatura/avisos-envio.ts');
    const { repositorioAvisos } = await import('../lib/assinatura/avisos-repositorio.ts');
    const { prazosDeAcesso } = await import('../lib/assinatura/configuracao.ts');
    const { criarEnviarEmail, situacaoEmail, origemPublica } = await import('../lib/acessos/email.ts');
    if (aplicar && !situacaoEmail(process.env).configurado) throw new Error('E-mail em arquivo não configurado.');
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: alvo.connectionString, max: 2, ssl: alvo.local ? false : { rejectUnauthorized: true },
        connectionTimeoutMillis: 10000, application_name: 'kidmais-assinatura-avisos' });
    pool.on('error', () => undefined);
    const transacao = async (f) => {
        const tx = await pool.connect();
        try {
            await tx.query(aplicar ? 'BEGIN' : 'BEGIN READ ONLY');
            await tx.query("SET LOCAL statement_timeout = '30s'");
            await tx.query("SET LOCAL lock_timeout = '5s'");
            const r = await f(tx); await tx.query('COMMIT'); return r;
        } catch (e) { await tx.query('ROLLBACK'); throw e; }
        finally { tx.release(); }
    };
    try {
        const db = await pool.query('SELECT current_database() AS db');
        if (db.rows[0].db !== alvo.database) throw new Error('Banco conectado diverge do alvo confirmado.');
        const deps = { repositorio: repositorioAvisos(transacao), prazos: prazosDeAcesso(process.env), origem: origemPublica(), simular: !aplicar,
            enviar: aplicar ? criarEnviarEmail(process.env) : async () => { throw new Error('Envio proibido na simulação.'); } };
        const relatorio = await executarAvisos(deps);
        console.log(JSON.stringify({ modo: aplicar ? 'APLICAR_LOCAL_EMAIL_ARQUIVO' : 'SIMULACAO_SEM_ESCRITA', banco: alvo.database, ...relatorio }, null, 2));
        if (!relatorio.instalado) console.error('Banco sem a 087 (assinatura_avisos): nada a fazer.');
        process.exitCode = codigoDeSaida(relatorio, exigeAtencao);
    } finally { await pool.end(); }
}
if (require.main === module) main().catch(() => { console.error('Avisos da assinatura interrompidos. Verifique configuração, autorização e alvo; nenhum dado sensível é registrado.'); process.exitCode = 1; });
module.exports = { configuracaoExecucao, codigoDeSaida };
