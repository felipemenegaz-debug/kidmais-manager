/* eslint-disable @typescript-eslint/no-require-imports -- Rotina CommonJS do Render Shell com hook TypeScript restrito ao processo. */
/**
 * Plano financeiro dos contratos LEGADOS (D-FA-4, 07/12/2026): contratos já assinados, sem plano, de UMA empresa por
 * execução. Nunca roda no startup nem no deploy e não depende de PLANO_FINANCEIRO_AUTOMATICO_ENABLED.
 *
 *   node scripts/plano-financeiro-legado.cjs --empresa <uuid>                                       listagem (somente leitura)
 *   node scripts/plano-financeiro-legado.cjs --empresa <uuid> --aplicar --autorizacao "<registro>"   cria os planos listados
 *   Saída: 0 listagem feita / todos os elegíveis criados; 3 algum elegível não foi criado (motivo na saída);
 *          2 falha; 1 configuração inválida.
 *
 * Regras: mesma derivação (lib/pagamentos/services/plano-automatico.ts) e mesma criação da assinatura
 * (criarPlanoFinanceiroAutomatico → criarPagamentoAutomaticoNaTransacao), com data de referência = dia da execução em
 * Brasília. Fora: contrato histórico importado (IMPORTACAO_HISTORICA ou contrato_importacoes), contrato com pagamento em
 * qualquer versão, fechamento fora de CONTRATO_ASSINADO e festa já passada (motivo FESTA_PASSADA na listagem).
 * Aplicação: uma transação por contrato, na ordem empresa (FOR KEY SHARE) → configuração da agenda → fechamento →
 * contrato → versão; COMMIT só se o plano foi criado. A avaliação é refeita sob as travas (listagem velha não grava).
 * Saída sem dado pessoal: ids, forma, valores em centavos, datas e motivo. Mesmas regras de alvo da reconciliação
 * (validarAlvo: KIDMAIS_RECONCILIAR_DATABASE_URL + KIDMAIS_RECONCILIAR_ALVO; nunca o banco kidmais_manager).
 */
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { validarAlvo, opcoesConexao } = require('./assinatura-reconciliar.cjs');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function argumentos(argv) {
  const r = { empresa: null, aplicar: false, autorizacao: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--empresa') r.empresa = argv[++i] ?? null;
    else if (a === '--aplicar') r.aplicar = true;
    else if (a === '--autorizacao') r.autorizacao = argv[++i] ?? null;
    else throw new Error(`Argumento desconhecido: ${a}`);
  }
  if (!r.empresa || !UUID.test(r.empresa)) throw new Error('Informe --empresa <uuid>.');
  if (r.aplicar && !/^[A-Za-z0-9:._/ -]{6,120}$/.test(r.autorizacao ?? '')) throw new Error('--aplicar exige --autorizacao "<registro da autorização>".');
  if (!r.aplicar && r.autorizacao) throw new Error('--autorizacao só vale com --aplicar.');
  return r;
}

/** O serviço usa imports sem extensão e o alias @/: o mesmo hook dos testes de pagamentos (typescript vem no build). */
function carregarServicos() {
  const ts = require('typescript');
  const root = resolve(__dirname, '..');
  if (!require.extensions['.ts']) {
    require.extensions['.ts'] = (module, filename) => {
      const output = ts.transpileModule(readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: filename,
      }).outputText.replace(/require\("@\/([^"\n]+)"\)/g, (_, caminho) => `require(${JSON.stringify(resolve(root, caminho))})`);
      module._compile(output, filename);
    };
  }
  return {
    plano: require('../lib/pagamentos/services/plano-automatico-assinatura.ts'),
    trava: require('../lib/agenda/trava-configuracao.ts'),
  };
}

const SQL_CANDIDATOS = `
  SELECT f.id::text AS fechamento_id, c.id::text AS contrato_id
    FROM fechamentos f
    JOIN contratos c ON c.fechamento_id = f.id
   WHERE f.empresa_id = $1::uuid
     AND c.status = 'ASSINADO'
     AND NOT EXISTS (SELECT 1 FROM pagamentos p JOIN contrato_versoes cv ON cv.id = p.contrato_versao_id WHERE cv.contrato_id = c.id)
   ORDER BY f.data_evento, f.id`;

/** Linha da listagem: só ids, forma, centavos, datas e motivo (nenhum nome, documento ou contato). */
function linhaDaAvaliacao(candidato, avaliacao) {
  const base = { fechamentoId: candidato.fechamento_id, contratoId: candidato.contrato_id };
  if (!avaliacao.elegivel) return { ...base, situacao: 'FORA', motivo: avaliacao.motivo };
  const dados = { ...base, forma: typeof avaliacao.forma === 'string' ? avaliacao.forma : null, totalCentavos: avaliacao.totalCentavos, dataFesta: avaliacao.dataFesta };
  if (!avaliacao.derivacao.ok) {
    const motivo = avaliacao.derivacao.motivo === 'FESTA_ANTES_DA_REFERENCIA' ? 'FESTA_PASSADA' : avaliacao.derivacao.motivo;
    return { ...dados, situacao: 'FORA', motivo, detalhe: avaliacao.derivacao.mensagem };
  }
  return {
    ...dados, situacao: 'PROPOSTO', regra: avaliacao.derivacao.regra,
    meio: avaliacao.derivacao.plano.meioPagamento, modalidade: avaliacao.derivacao.plano.modalidade,
    parcelas: avaliacao.derivacao.plano.parcelas.map((p) => ({ vencimento: p.vencimento, valorCentavos: Math.round(p.valor * 100), confirmaReserva: !!p.confirmaReserva })),
  };
}

async function listar(client, servicos, empresa, dataReferencia) {
  const candidatos = (await client.query(SQL_CANDIDATOS, [empresa])).rows;
  const linhas = [];
  for (const candidato of candidatos) {
    linhas.push(linhaDaAvaliacao(candidato, await servicos.plano.avaliarPlanoAutomatico(client, candidato.fechamento_id, dataReferencia)));
  }
  return linhas;
}

async function main() {
  const args = argumentos(process.argv.slice(2));
  const alvo = validarAlvo(process.env);
  const servicos = carregarServicos();
  const { Client } = require('pg');
  const client = new Client({ ...opcoesConexao(alvo, process.env), connectionTimeoutMillis: 10_000, application_name: 'kidmais-plano-financeiro-legado' });
  client.on('error', () => undefined);
  await client.connect();
  try {
    if ((await client.query('SELECT current_database() AS db')).rows[0].db !== alvo.database) throw new Error('Alvo recusado: o banco conectado não é o confirmado.');
    await client.query("SET statement_timeout = '60s'");
    await client.query("SET lock_timeout = '5s'");
    // Referência D-FA-4: o dia da execução (data civil em Brasília), fixado uma vez para toda a execução.
    const dataReferencia = servicos.plano.dataCivilBrasilia(new Date());

    // Listagem sempre em transação somente leitura (também antes de aplicar, para a saída mostrar o que foi proposto).
    await client.query('BEGIN TRANSACTION READ ONLY');
    let listagem;
    try {
      await servicos.trava.travarConfiguracaoAgenda(client, args.empresa, { modo: 'COMPARTILHADA', linha: 'SO_LEITURA' });
      listagem = await listar(client, servicos, args.empresa, dataReferencia);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    const propostos = listagem.filter((l) => l.situacao === 'PROPOSTO');
    if (!args.aplicar) {
      console.log(JSON.stringify({ modo: 'LISTAGEM', empresa: args.empresa, dataReferencia, propostos: propostos.length, fora: listagem.length - propostos.length, contratos: listagem }, null, 2));
      process.exitCode = 0;
      return;
    }

    const requestId = randomUUID();
    const resultados = [];
    for (const item of propostos) {
      // Uma transação por contrato: falha de um não desfaz os outros.
      await client.query('BEGIN');
      try {
        await servicos.trava.travarConfiguracaoAgenda(client, args.empresa, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
        const empresaDoFechamento = await servicos.trava.empresaDoFechamento(client, item.fechamentoId);
        if (empresaDoFechamento !== args.empresa) throw new Error('Fechamento fora da empresa informada.');
        const r = await servicos.plano.criarPlanoFinanceiroAutomatico(client, {
          fechamentoId: item.fechamentoId, dataReferencia, gatilho: 'ROTINA_LEGADO', autorizacao: args.autorizacao,
        }, { requestId });
        if (r.criado) {
          await client.query('COMMIT');
          resultados.push({ fechamentoId: item.fechamentoId, contratoId: item.contratoId, criado: true, pagamentoId: r.pagamentoId, regra: r.regra });
        } else {
          await client.query('ROLLBACK');
          resultados.push({ fechamentoId: item.fechamentoId, contratoId: item.contratoId, criado: false, motivo: r.motivo });
        }
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        resultados.push({ fechamentoId: item.fechamentoId, contratoId: item.contratoId, criado: false, motivo: (error && typeof error.code === 'string') ? error.code : 'ERRO' });
      }
    }
    console.log(JSON.stringify({ modo: 'APLICADO', empresa: args.empresa, dataReferencia, requestId, autorizacao: args.autorizacao, listagem, resultados }, null, 2));
    process.exitCode = resultados.every((r) => r.criado) ? 0 : 3;
  } catch (error) {
    console.error(`Rotina não concluída: ${error instanceof Error ? error.message.slice(0, 120) : 'erro'}`);
    process.exitCode = 2;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Rotina recusada: ${error instanceof Error ? error.message : 'erro'}`);
    process.exitCode = 1;
  });
}

module.exports = { argumentos, carregarServicos, linhaDaAvaliacao, SQL_CANDIDATOS };
