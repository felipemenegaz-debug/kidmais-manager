import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { carregarModulo } from '../../acessos/teste-carregador.ts';
import type { DbExecutor } from '../../db/contracts.ts';

const arquivo = 'lib/pagamentos/services/confirmacao-venda-gatilho.ts';
const empresaId = '11111111-1111-4111-8111-111111111111';
const fechamentoId = '22222222-2222-4222-8222-222222222222';
const usuarioId = '33333333-3333-4333-8333-333333333333';
const contexto = {
  usuarioId, requestId: '44444444-4444-4444-8444-444444444444', ip: '192.0.2.1', userAgent: 'Agente sintético',
};
const principal = 'kidmais_venda_gatilho';
const diferidas = principal + '_diferidas';
const auditoria = principal + '_auditoria';

function cenario(falha?: 'empresa' | 'core' | 'diferidas', falhaAuditoria = false) {
  const erro = Object.assign(new Error('detalhe privado da exceção'), { code: '23514', detail: 'cpf sintético 11122233344' });
  const sqls: string[] = [];
  const escritas = ['operação principal'];
  const pontos: { nome: string; escritas: number }[] = [];
  let abortada = false;
  let recebida: unknown;
  const avisos: unknown[] = [];
  const auditorias: unknown[] = [];
  const tx: DbExecutor = { async query<Row extends object>(sql: string) {
    sqls.push(sql);
    const rollback = sql.startsWith('ROLLBACK TO SAVEPOINT ');
    const release = sql.startsWith('RELEASE SAVEPOINT ');
    if (rollback || release) {
      if (!rollback) assert.equal(abortada, false);
      const nome = sql.split(' ').at(-1);
      const i = pontos.findIndex(p => p.nome === nome);
      assert.ok(i >= 0, sql);
      if (rollback) {
        escritas.length = pontos[i].escritas;
        abortada = false;
      }
      pontos.splice(i + Number(rollback));
    } else {
      assert.equal(abortada, false, sql);
      if (sql.startsWith('SAVEPOINT ')) pontos.push({ nome: sql.split(' ')[1], escritas: escritas.length });
      if (sql === 'escrita da conferência') escritas.push('venda');
      if (sql === 'escrita da auditoria') escritas.push('auditoria');
      if ((sql === 'consulta da empresa' && falha === 'empresa')
        || (sql === 'SET CONSTRAINTS ALL IMMEDIATE' && falha === 'diferidas')
        || (sql === 'escrita da conferência' && falha === 'core')
        || (sql === 'escrita da auditoria' && falhaAuditoria)) {
        abortada = true;
        throw erro;
      }
    }
    return { rows: [] as Row[], rowCount: 0 };
  } };
  const mod = carregarModulo(arquivo, {
    'agenda/trava-configuracao': { async empresaDoFechamento(ex: DbExecutor, id: string) {
      assert.equal(ex, tx);
      assert.equal(id, fechamentoId);
      await ex.query('consulta da empresa');
      return empresaId;
    } },
    'pagamentos/services/pagamento.service': { async verificarEConcluirVenda(ex: DbExecutor, alvo: unknown, opcoes: unknown) {
      assert.equal(ex, tx);
      recebida = { alvo, opcoes };
      await ex.query('escrita da conferência');
    } },
    'clientes/repositories/auditoria.repository': { async registrarAuditoria(dados: unknown, ex: DbExecutor) {
      assert.equal(ex, tx);
      auditorias.push(dados);
      await ex.query('escrita da auditoria');
    } },
    'log/registro': { registrar: (...args: unknown[]) => avisos.push(args) },
  }) as typeof import('./confirmacao-venda-gatilho.ts');
  return {
    sqls, escritas, pontos, auditorias, avisos,
    verificar: mod.verificarVendaDoGatilho.bind(null, tx),
    recebida: () => recebida,
  };
}

test('gatilho preserva a operação principal e a confirmação bem-sucedida, com contexto de auditoria', async () => {
  const c = cenario();
  await c.verificar({ empresaId, fechamentoId, gatilho: 'ASSINATURA_PAPEL_CLIENTE' }, contexto);
  assert.deepEqual(c.recebida(), {
    alvo: { empresaId, fechamentoId },
    opcoes: { configuracaoJaTravada: true, requestId: contexto.requestId, auditoria: { origem: 'CONTRATO_ADMIN', ...contexto } },
  });
  assert.deepEqual(c.sqls, [
    'SAVEPOINT ' + principal, 'escrita da conferência',
    'SAVEPOINT ' + diferidas, 'SET CONSTRAINTS ALL IMMEDIATE', 'ROLLBACK TO SAVEPOINT ' + diferidas, 'RELEASE SAVEPOINT ' + diferidas,
    'RELEASE SAVEPOINT ' + principal,
  ]);
  assert.deepEqual(c.escritas, ['operação principal', 'venda']);
  assert.deepEqual(c.pontos, []);
  assert.deepEqual(c.auditorias, []);
});

for (const falha of ['empresa', 'core', 'diferidas'] as const) {
  test('falha na ' + falha + ' desfaz só a verificação e registra o código seguro', async () => {
    const c = cenario(falha);
    await c.verificar({ fechamentoId, gatilho: 'ALTERACAO_FINANCEIRA' }, contexto);
    assert.deepEqual(c.escritas, ['operação principal', 'auditoria']);
    assert.deepEqual(c.pontos, []);
    assert.deepEqual(c.auditorias, [{
      origem: 'ALTERACAO_FINANCEIRA', ...contexto, atorTipo: 'USUARIO',
      acao: 'VERIFICACAO_VENDA_FALHOU', entidadeTipo: 'FECHAMENTO', entidadeId: fechamentoId,
      dadosDepois: { empresaId: falha === 'empresa' ? null : empresaId, gatilho: 'ALTERACAO_FINANCEIRA', motivo: 'SQLSTATE_23514' },
    }]);
    assert.ok(c.sqls.indexOf('ROLLBACK TO SAVEPOINT ' + principal) < c.sqls.indexOf('SAVEPOINT ' + auditoria));
  });
}

test('falha da auditoria não desfaz a assinatura; o log guarda apenas o gatilho e o código', async () => {
  const c = cenario('core', true);
  await c.verificar({ empresaId, fechamentoId, gatilho: 'ASSINATURA_OTP' }, { requestId: contexto.requestId });
  assert.deepEqual(c.escritas, ['operação principal']);
  assert.deepEqual(c.pontos, []);
  assert.deepEqual(c.auditorias, [{
    atorTipo: 'SISTEMA', usuarioId: null, origem: 'CONTRATO_PUBLICO', requestId: contexto.requestId, ip: null, userAgent: null,
    acao: 'VERIFICACAO_VENDA_FALHOU', entidadeTipo: 'FECHAMENTO', entidadeId: fechamentoId,
    dadosDepois: { empresaId, gatilho: 'ASSINATURA_OTP', motivo: 'SQLSTATE_23514' },
  }]);
  assert.deepEqual(c.avisos, [['[Venda]', 'falha da verificação automática sem auditoria', { gatilho: 'ASSINATURA_OTP', motivo: 'SQLSTATE_23514' }]]);
});

test('só os quatro gatilhos chamam o helper, com o contexto já autenticado quando há usuário', () => {
  const pontos = [
    ['lib/contratos/services/contrato-publico.service.ts', 'ASSINATURA_OTP', false],
    ['lib/contratos/services/assinatura-papel-cliente.service.ts', 'ASSINATURA_PAPEL_CLIENTE', true],
    ['lib/pagamentos/services/alteracao-financeira.service.ts', 'ALTERACAO_FINANCEIRA', true],
    ['lib/pagamentos/services/cronograma.service.ts', 'CRONOGRAMA_REPROGRAMADO', true],
  ] as const;
  for (const [caminho, gatilho, temUsuario] of pontos) {
    const texto = readFileSync(caminho, 'utf8');
    const chamadas = [...texto.matchAll(/await verificarVendaDoGatilho\(tx, \{[^\n]+gatilho: '([^']+)' \}, \{([^}]+)\}\);/g)];
    assert.equal(chamadas.length, 1, caminho);
    assert.equal(chamadas[0][1], gatilho);
    assert.equal(chamadas[0][2].includes('usuarioId: s.usuario_id'), temUsuario);
    assert.match(chamadas[0][2], /requestId: context\.requestId, ip: context\.ip, userAgent: context\.userAgent/);
    assert.doesNotMatch(chamadas[0][2], /\btoken\b/);
    assert.doesNotMatch(texto, /\bverificarEConcluirVenda\b/);
  }
  assert.doesNotMatch(readFileSync('lib/pagamentos/services/pagamento.service.ts', 'utf8'), /confirmacao-venda-gatilho|verificarVendaDoGatilho/);
});
