/* eslint-disable @typescript-eslint/no-require-imports -- Rotina CommonJS do Render Shell com hook TypeScript restrito ao processo. */
/**
 * Plano financeiro dos contratos LEGADOS (D-FA-4, 07/12/2026): contratos já assinados, sem plano, de UMA empresa por
 * execução. Nunca roda no startup nem no deploy e não depende de PLANO_FINANCEIRO_AUTOMATICO_ENABLED.
 *
 *   node scripts/plano-financeiro-legado.cjs --empresa <uuid>                                       listagem (somente leitura)
 *   node scripts/plano-financeiro-legado.cjs --empresa <uuid> --aplicar --autorizacao "<registro>"   cria os planos listados
 *   Saída: 0 listagem feita / todos os PROPOSTO criados; 3 algum PROPOSTO não foi criado, algum item falhou ou a auditoria
 *          de uma recusa não foi gravada (motivo na saída); 2 falha; 1 configuração inválida. A saída não traz o texto de --autorizacao: correlação pelo requestId.
 *
 * Regras: mesma derivação (lib/pagamentos/services/plano-automatico.ts) e mesma criação da assinatura
 * (criarPlanoFinanceiroAutomatico → criarPagamentoAutomaticoNaTransacao), com data de referência = dia da execução em
 * Brasília. Fora: contrato histórico importado (IMPORTACAO_HISTORICA ou contrato_importacoes), contrato com pagamento em
 * qualquer versão, fechamento fora de CONTRATO_ASSINADO e festa já passada (motivo FESTA_PASSADA na listagem).
 * Aplicação: uma transação por contrato, na ordem empresa (FOR KEY SHARE) → configuração da agenda → fechamento →
 * contrato → versão; COMMIT se o plano foi criado ou se a recusa foi registrada na auditoria (RECUSA da listagem).
 * A avaliação é refeita sob as travas (listagem velha não grava).
 * Saída sem dado pessoal: ids, forma, valores em centavos, datas e motivo. Mesmas regras de alvo da reconciliação
 * (validarAlvo: KIDMAIS_RECONCILIAR_DATABASE_URL + KIDMAIS_RECONCILIAR_ALVO; nunca o banco kidmais_manager).
 */
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { validarAlvo, opcoesConexao } = require('./assinatura-reconciliar.cjs');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** UUID canônico (minúsculas, como o PostgreSQL devolve em ::text): o mesmo valor na listagem, nas travas e na comparação. */
function empresaCanonica(valor) {
  const texto = typeof valor === 'string' ? valor.trim().toLowerCase() : '';
  if (!UUID.test(texto)) throw new Error('Informe --empresa <uuid>.');
  return texto;
}

/** Registro da autorização sem espaços nas pontas, com conteúdo alfanumérico; o valor validado é o que vai à auditoria. */
function autorizacaoValida(valor) {
  const texto = typeof valor === 'string' ? valor.trim() : '';
  // Começa por letra ou número: depois de aparar, uma opção (" --aplicar ") nunca vale como registro.
  if (!/^[A-Za-z0-9][A-Za-z0-9:._/ -]{5,119}$/.test(texto)) {
    throw new Error('--aplicar exige --autorizacao "<registro da autorização>".');
  }
  return texto;
}

function argumentos(argv) {
  const r = { empresa: null, aplicar: false, autorizacao: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--empresa') r.empresa = argv[++i] ?? null;
    else if (a === '--aplicar') r.aplicar = true;
    else if (a === '--autorizacao') {
      // O valor é o próximo termo: ausente ou outra opção ("--aplicar") não vale como registro da autorização.
      const valor = argv[++i];
      if (typeof valor !== 'string' || valor.trim().startsWith('-')) throw new Error('--aplicar exige --autorizacao "<registro da autorização>".');
      r.autorizacao = valor;
    }
    // Mensagem fixa: o termo recebido pode ser parte de um nome (ex.: --autorizacao sem aspas) e não vai para a saída.
    else throw new Error('Argumento inválido. Use --empresa <uuid> [--aplicar --autorizacao "<registro>"].');
  }
  r.empresa = empresaCanonica(r.empresa);
  if (!r.aplicar && r.autorizacao !== null) throw new Error('--autorizacao só vale com --aplicar.');
  if (r.aplicar) r.autorizacao = autorizacaoValida(r.autorizacao);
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

/**
 * Linha da listagem: só ids, forma, centavos, datas e motivo (nenhum nome, documento ou contato).
 * PROPOSTO: o plano será criado. RECUSA: contrato no escopo cuja derivação recusa (ex.: PIX parcelado sem duas datas
 * mensais, D-FA-2); com --aplicar a recusa é reavaliada sob as travas e registrada na auditoria. FORA: fora do escopo
 * (importado, com plano, outro status) ou festa passada (D-FA-4); nunca grava nada.
 */
function linhaDaAvaliacao(candidato, avaliacao) {
  const base = { fechamentoId: candidato.fechamento_id, contratoId: candidato.contrato_id };
  if (!avaliacao.elegivel) return { ...base, situacao: 'FORA', motivo: avaliacao.motivo };
  const dados = { ...base, forma: typeof avaliacao.forma === 'string' ? avaliacao.forma : null, totalCentavos: avaliacao.totalCentavos, dataFesta: avaliacao.dataFesta };
  if (!avaliacao.derivacao.ok) {
    if (avaliacao.derivacao.motivo === 'FESTA_ANTES_DA_REFERENCIA') return { ...dados, situacao: 'FORA', motivo: 'FESTA_PASSADA', detalhe: avaliacao.derivacao.mensagem };
    return { ...dados, situacao: 'RECUSA', motivo: avaliacao.derivacao.motivo, detalhe: avaliacao.derivacao.mensagem };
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
    // Festa passada fica FORA antes de derivar (D-FA-4), a mesma regra da reavaliação sob as travas (gatilho ROTINA_LEGADO).
    linhas.push(linhaDaAvaliacao(candidato, await servicos.plano.avaliarPlanoAutomatico(client, candidato.fechamento_id, dataReferencia, { festaPassadaForaDoEscopo: true })));
  }
  return linhas;
}

const motivoDoErro = (error) => ((error && typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code)) ? error.code : 'ERRO');

/**
 * Aplicação (só com --aplicar --autorizacao): uma transação por contrato PROPOSTO ou RECUSA da listagem, na ordem
 * empresa (FOR KEY SHARE) → configuração da agenda → fechamento → contrato → versão corrente (FOR UPDATE, a mesma ordem
 * de criarPagamentoComTravas). Só então a avaliação e a derivação são refeitas, sobre a versão travada, e a criação confere
 * que o pagamento nasceu nela. COMMIT quando o plano foi criado ou quando o serviço desfez o plano e gravou só a recusa na
 * auditoria (a mesma recusa não se repete em reexecuções); ROLLBACK nos demais casos.
 */
async function aplicar(client, servicos, args, dataReferencia, listagem, requestId) {
  const resultados = [];
  for (const item of listagem.filter((l) => l.situacao === 'PROPOSTO' || l.situacao === 'RECUSA')) {
    const base = { fechamentoId: item.fechamentoId, contratoId: item.contratoId, situacaoListada: item.situacao };
    // Uma transação por contrato: falha de um não desfaz os outros.
    await client.query('BEGIN');
    try {
      await servicos.trava.travarConfiguracaoAgenda(client, args.empresa, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
      const empresaDoFechamento = await servicos.trava.empresaDoFechamento(client, item.fechamentoId);
      if (empresaDoFechamento !== args.empresa) throw Object.assign(new Error('Fechamento fora da empresa informada.'), { code: 'EMPRESA_DIVERGENTE' });
      const { versaoId } = await servicos.plano.travarFechamentoContratoVersao(client, item.fechamentoId);
      if (!versaoId) throw Object.assign(new Error('Versão corrente ausente.'), { code: 'VERSAO_AUSENTE' });
      const r = await servicos.plano.criarPlanoFinanceiroAutomatico(client, {
        fechamentoId: item.fechamentoId, dataReferencia, gatilho: 'ROTINA_LEGADO', autorizacao: args.autorizacao, versaoId,
      }, { requestId });
      await client.query(r.criado || r.auditada ? 'COMMIT' : 'ROLLBACK');
      resultados.push(r.criado
        ? { ...base, criado: true, pagamentoId: r.pagamentoId, regra: r.regra }
        : { ...base, criado: false, motivo: r.motivo, recusaRegistrada: r.auditada, ...(r.auditoria === 'FALHOU' ? { falhaAuditoria: true } : {}) });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      resultados.push({ ...base, criado: false, motivo: motivoDoErro(error), erro: true });
    }
  }
  return resultados;
}

/**
 * 0: todo PROPOSTO foi criado e nenhum item falhou (RECUSA registrada agora ou já registrada antes é o resultado esperado);
 * 3: o contrário, inclusive recusa cuja auditoria não pôde ser gravada (falhaAuditoria).
 */
function codigoDeSaida(resultados) {
  return resultados.some((r) => r.erro || r.falhaAuditoria || (r.situacaoListada === 'PROPOSTO' && !r.criado)) ? 3 : 0;
}

/** Relatório da aplicação: sem o texto livre de --autorizacao; o requestId correlaciona com a auditoria. */
function relatorioAplicado(args, dataReferencia, requestId, listagem, resultados) {
  return { modo: 'APLICADO', empresa: args.empresa, dataReferencia, requestId, listagem, resultados };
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
    if (!args.aplicar) {
      const conta = (situacao) => listagem.filter((l) => l.situacao === situacao).length;
      console.log(JSON.stringify({ modo: 'LISTAGEM', empresa: args.empresa, dataReferencia, propostos: conta('PROPOSTO'), recusas: conta('RECUSA'), fora: conta('FORA'), contratos: listagem }, null, 2));
      process.exitCode = 0;
      return;
    }

    const requestId = randomUUID();
    const resultados = await aplicar(client, servicos, args, dataReferencia, listagem, requestId);
    console.log(JSON.stringify(relatorioAplicado(args, dataReferencia, requestId, listagem, resultados), null, 2));
    process.exitCode = codigoDeSaida(resultados);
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

module.exports = { argumentos, aplicar, carregarServicos, codigoDeSaida, linhaDaAvaliacao, listar, relatorioAplicado, SQL_CANDIDATOS };
