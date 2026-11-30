import test from 'node:test';
import assert from 'node:assert/strict';
import { conectarDescartavel, encerrarDescartavel } from '../comercial/postgres-descartavel.ts';
import { cliente, comercial, contratoAssinado, executor, fechamento } from '../marketing/harness-postgres.ts';
import { cenario, representante } from '../../scripts/integracao-importados-test-support.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import { reverterCreditoSemBaixa } from '../pre-reserva/destinacao.ts';
import { sinaisPreReservaPrevistos } from './sinais-pre-reserva.ts';
import { fluxoCaixa } from './servico.ts';

// Sinal conferido aparece como previsto no Fluxo de caixa até virar baixa PRE_RESERVA no plano; a devolver nunca aparece.
test('sinal da pré-reserva no Fluxo de caixa: previsto por situação, fuso, empresa e baixa no plano', async () => {
  const db = await conectarDescartavel();
  const tx = executor(db);
  await db.query('BEGIN');
  try {
    const montar = async (nome: string) => {
      const c = await cenario(db, 0);
      const gestor = await representante(db, c);
      await travarConfiguracaoAgenda(tx, c.empresa, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
      return { empresa: c.empresa, gestor: gestor.usuarioId, base: await comercial(db, c.empresa), nome };
    };
    const a = await montar('A');
    const b = await montar('B');
    let dia = 10;
    let seq = 0;
    const sinal = async (e: typeof a, titular: string, confirmadoEm: string, opcoes: { garantido?: boolean; contrato?: 'sem-baixa' | 'com-baixa' } = {}) => {
      const data = `2028-08-${String(dia++).padStart(2, '0')}`;
      const clienteId = await cliente(db, e.empresa, titular, null);
      const pedido = await fechamento(db, e.empresa, e.base, clienteId, { data, status: 'AGUARDANDO_CONTRATO' });
      await db.query(`INSERT INTO pre_reserva_aceites(empresa_id,fechamento_id,cliente_id,inicio_evento,fim_evento,
        preco_aceito_centavos,sinal_centavos,recebedor,chave_pix,termos_versao,termos_aceitos)
        VALUES($1,$2,$3,($4::date + time '18:00') AT TIME ZONE 'UTC',($4::date + time '21:00') AT TIME ZONE 'UTC',25000,10000,'Teste','pix@example.test','1','Teste')`,
        [e.empresa, pedido, clienteId, data]);
      const ref = `E${String(12345678202611200000n + BigInt(++seq))}Ab123456789`;
      const garantido = opcoes.garantido ?? true;
      let contrato: string | null = null;
      let pagamento: string | null = null;
      if (opcoes.contrato) {
        const ct = await contratoAssinado(db, pedido, 450, null);
        contrato = ct.contrato;
        pagamento = ct.pagamento;
        if (opcoes.contrato === 'com-baixa') await baixar(ct.pagamento, contrato, confirmadoEm);
      }
      await db.query(`INSERT INTO pre_reserva_recebimentos(empresa_id,fechamento_id,end_to_end_id,valor_centavos,confirmado_por,confirmado_em,
          sinal_garantido_centavos,garantia_ate,motivo_sem_garantia,encerramento,encerrado_em,contrato_id)
        VALUES($1,$2,$3,10000,$4,$5::timestamptz,$6,$7,$8,$9,$10,$11)`,
        [e.empresa, pedido, ref, e.gestor, confirmadoEm, garantido ? 10000 : null,
          // Garantia vigente: um dia depois do Pix ou de agora, o que vier depois.
          garantido ? new Date(Math.max(Date.parse(confirmadoEm), Date.now()) + 86_400_000).toISOString() : null, garantido ? null : 'VALOR_DIVERGENTE',
          contrato ? 'FORMALIZACAO' : null, contrato ? new Date(Math.max(Date.parse(confirmadoEm), Date.now() - 60_000)).toISOString() : null, contrato]);
      return { ref, contrato, pagamento };
    };
    const baixar = (pagamento: string, contrato: string, instante: string) => db.query(`INSERT INTO pagamento_recebimentos (pagamento_id, status, meio_pagamento, valor_bruto, recebido_em, confirmado_em, chave_idempotencia, metadata_provedor)
      VALUES ($1::uuid, 'CONFIRMADO', 'PIX', 100, $2::timestamptz, $2::timestamptz, $3, '{"origem":"PRE_RESERVA","endToEndId":"sintetico"}'::jsonb)`, [pagamento, instante, `PRE_RESERVA:${contrato}`]);

    // 02:30Z = 23:30 do dia anterior em São Paulo: a borda do período segue a data local do Pix.
    await sinal(a, 'Ana Garantia', '2026-11-10T02:30:00Z');
    const bia = await sinal(a, 'Bia Crédito', '2026-11-12T15:00:00Z', { contrato: 'sem-baixa' });
    await sinal(a, 'Caio Baixado', '2026-11-13T15:00:00Z', { contrato: 'com-baixa' });
    await sinal(a, 'Duda Devolver', '2026-11-14T15:00:00Z', { garantido: false });
    await sinal(a, 'Eva Outubro', '2026-11-01T02:30:00Z');
    await sinal(a, 'Fábio Fim', '2026-12-01T02:30:00Z');
    await sinal(b, 'Gil Outra Empresa', '2026-11-15T15:00:00Z');
    // Pix exatamente à meia-noite UTC = 21h de 30/11 em Brasília. A baixa grava o mesmo instante em recebido_em, e a regra
    // da data manual (meia-noite UTC) não vale para ela: previsto e realizado ficam em 30/11.
    const hugo = await sinal(a, 'Hugo Meia-noite', '2026-12-01T00:00:00Z', { contrato: 'sem-baixa' });
    // Crédito de setembro (fora dos períodos consultados): recebe adiante uma baixa manual com a chave inteira do contrato.
    const ivo = await sinal(a, 'Ivo Chave Manual', '2026-09-15T15:00:00Z', { contrato: 'sem-baixa' });
    // Abertura conhecida: o saldo final só pode andar pelo realizado.
    await db.query(`INSERT INTO financeiro_aberturas (empresa_id, versao, data_base, saldo, justificativa, conjunto_hash, chave_idempotencia, criado_por)
      VALUES ($1::uuid, 1, '2026-11-01', 500, 'Abertura sintética', repeat('0', 64), 'sinal-caixa-abertura', $2::uuid)`, [a.empresa, a.gestor]);

    const situacoes = (await db.query(`SELECT s.dinheiro, count(*)::int AS n FROM pre_reserva_situacoes s WHERE s.empresa_id = $1 GROUP BY 1 ORDER BY 1`, [a.empresa])).rows;
    assert.deepEqual(situacoes, [{ dinheiro: 'A_DEVOLVER', n: 1 }, { dinheiro: 'CREDITO_CONTRATO', n: 4 }, { dinheiro: 'EM_GARANTIA', n: 3 }]);

    const linhas = await sinaisPreReservaPrevistos(tx, a.empresa, '2026-11-01', '2026-11-30');
    assert.deepEqual(linhas, [
      { data: '2026-11-09', descricao: 'Sinal da pré-reserva — Ana Garantia (aguardando contrato)', entrada: 10000, saida: 0, tipo: 'previsto' },
      { data: '2026-11-12', descricao: 'Sinal da pré-reserva — Bia Crédito (crédito no contrato)', entrada: 10000, saida: 0, tipo: 'previsto' },
      { data: '2026-11-30', descricao: 'Sinal da pré-reserva — Hugo Meia-noite (crédito no contrato)', entrada: 10000, saida: 0, tipo: 'previsto' },
      { data: '2026-11-30', descricao: 'Sinal da pré-reserva — Fábio Fim (aguardando contrato)', entrada: 10000, saida: 0, tipo: 'previsto' },
    ]);
    assert.equal((await sinaisPreReservaPrevistos(tx, b.empresa, '2026-11-01', '2026-11-30')).length, 1);
    assert.deepEqual((await sinaisPreReservaPrevistos(tx, a.empresa, '2026-10-01', '2026-10-31')).map((l) => l.descricao),
      ['Sinal da pré-reserva — Eva Outubro (aguardando contrato)']);

    const caixa = await fluxoCaixa(tx, a.empresa, '2026-11-01', '2026-11-30', '2026-11-29');
    const sinais = caixa.linhas.filter((l) => l.descricao.startsWith('Sinal da pré-reserva'));
    assert.deepEqual(sinais.map((l) => [l.descricao, l.tipo, l.saldo]), linhas.map((l) => [l.descricao, 'previsto', null]));
    // O sinal que já virou baixa no plano está no realizado (100,00) e é o único dinheiro que soma: saldo = abertura + realizado.
    assert.equal(caixa.entradasCentavos, 10000);
    assert.equal(caixa.linhas.filter((l) => l.tipo === 'realizado').reduce((s, l) => s + l.entrada, 0), 10000);
    assert.deepEqual([caixa.saldoInicialCentavos, caixa.saldoFinalCentavos], [50000, 60000]);
    assert.ok(caixa.linhas.filter((l) => l.tipo === 'previsto').every((l) => l.saldo === null));

    // Meia-noite UTC antes e depois da baixa: sempre 30/11, nunca dezembro. A baixa manual com chave parecida fica em 01/12.
    const dezembro = () => fluxoCaixa(tx, a.empresa, '2026-12-01', '2026-12-31', '2026-11-29');
    const antes = await dezembro();
    assert.equal(antes.linhas.some((l) => l.descricao.includes('Hugo')), false);
    assert.equal(antes.entradasCentavos, 0);
    await baixar(hugo.pagamento!, hugo.contrato!, '2026-12-01T00:00:00Z');
    // Baixas manuais antigas, com chave enviada pelo cliente: uma só com o prefixo, outra com a chave inteira do próprio
    // contrato. Sem a origem PRE_RESERVA gravada pelo serviço, continuam data manual (01/12).
    const manual = (pagamento: string, chave: string) => db.query(`INSERT INTO pagamento_recebimentos (pagamento_id, status, meio_pagamento, valor_bruto, recebido_em, confirmado_em, chave_idempotencia, metadata_provedor)
      VALUES ($1::uuid, 'CONFIRMADO', 'PIX', 100, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', $2, '{"forma":"PIX"}'::jsonb)`, [pagamento, chave]);
    await manual(bia.pagamento!, 'PRE_RESERVA:manual-42');
    await manual(ivo.pagamento!, `PRE_RESERVA:${ivo.contrato}`);
    // A baixa manual de Ivo não é a baixa do sinal: o crédito continua previsto em setembro.
    assert.deepEqual((await sinaisPreReservaPrevistos(tx, a.empresa, '2026-09-01', '2026-09-30')).map((l) => [l.data, l.descricao]),
      [['2026-09-15', 'Sinal da pré-reserva — Ivo Chave Manual (crédito no contrato)']]);
    const novembro = await fluxoCaixa(tx, a.empresa, '2026-11-01', '2026-11-30', '2026-11-29');
    assert.equal(novembro.linhas.some((l) => l.descricao.startsWith('Sinal da pré-reserva — Hugo')), false);
    assert.deepEqual(novembro.linhas.filter((l) => l.tipo === 'realizado').map((l) => [l.data, l.entrada]), [['2026-11-13', 10000], ['2026-11-30', 10000]]);
    assert.deepEqual([novembro.entradasCentavos, novembro.saldoInicialCentavos, novembro.saldoFinalCentavos], [20000, 50000, 70000]);
    const depois = await dezembro();
    assert.deepEqual(depois.linhas.filter((l) => l.tipo === 'realizado').map((l) => [l.data, l.entrada]), [['2026-12-01', 10000], ['2026-12-01', 10000]]);
    assert.deepEqual([depois.entradasCentavos, depois.saldoInicialCentavos, depois.saldoFinalCentavos], [20000, 70000, 90000]);
    assert.equal(depois.linhas.some((l) => l.descricao.includes('Hugo')), false);

    // Crédito de Bia (sem baixa do sinal no plano) revertido pelo cancelamento da Festa, assumido e devolvido: some do
    // previsto e o realizado não muda em nenhuma etapa.
    const realizadoNovembro = async () => {
      const caixa = await fluxoCaixa(tx, a.empresa, '2026-11-01', '2026-11-30', '2026-11-29');
      return {
        bia: caixa.linhas.filter((l) => l.descricao.includes('Bia')).length,
        realizado: caixa.linhas.filter((l) => l.tipo === 'realizado').map((l) => [l.data, l.entrada]),
        saldos: [caixa.entradasCentavos, caixa.saldoInicialCentavos, caixa.saldoFinalCentavos],
      };
    };
    const esperado = { bia: 0, realizado: [['2026-11-13', 10000], ['2026-11-30', 10000]], saldos: [20000, 50000, 70000] };
    const situacaoBia = async () => (await db.query(`SELECT s.dinheiro FROM pre_reserva_situacoes s JOIN pre_reserva_recebimentos r USING (empresa_id, end_to_end_id)
      WHERE r.contrato_id = $1`, [bia.contrato])).rows[0].dinheiro;
    await db.query(`UPDATE contratos SET status = 'CANCELADO', cancelado_em = clock_timestamp() - interval '30 seconds' WHERE id = $1`, [bia.contrato]);
    await reverterCreditoSemBaixa(tx, a.empresa, bia.contrato!, a.gestor);
    assert.equal(await situacaoBia(), 'A_DEVOLVER');
    assert.deepEqual(await realizadoNovembro(), esperado);
    await db.query(`UPDATE pre_reserva_recebimentos SET devolucao_assumida_por = $2, devolucao_assumida_em = clock_timestamp() - interval '20 seconds' WHERE contrato_id = $1`, [bia.contrato, a.gestor]);
    assert.equal(await situacaoBia(), 'EM_DEVOLUCAO');
    assert.deepEqual(await realizadoNovembro(), esperado);
    await db.query(`UPDATE pre_reserva_recebimentos SET devolvido_em = clock_timestamp() - interval '10 seconds', devolvido_por = $2, referencia_devolucao = 'Devolução sintética' WHERE contrato_id = $1`, [bia.contrato, a.gestor]);
    assert.equal(await situacaoBia(), 'DEVOLVIDO');
    assert.deepEqual(await realizadoNovembro(), esperado);
  } finally {
    await db.query('ROLLBACK');
    await encerrarDescartavel(db);
  }
});
