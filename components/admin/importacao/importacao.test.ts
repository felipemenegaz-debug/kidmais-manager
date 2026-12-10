import test from 'node:test';
import assert from 'node:assert/strict';
import { demoContractExtraction } from '../../../lib/importacao-contrato/demo-extracao.ts';
import * as revisao from '../../../lib/importacao-contrato/revisao.ts';

const pdf = { nome: 'contrato-2025.pdf', tipo: 'application/pdf', tamanhoBytes: 820_000 };
const fluxo = revisao.criarFluxoImportacao(demoContractExtraction);

function ateRevisao() {
  let estado = fluxo(revisao.FLUXO_INICIAL, { tipo: 'selecionar', arquivo: pdf });
  for (let i = 0; i < revisao.ETAPAS_ANALISE.length; i++) estado = fluxo(estado, { tipo: 'avancar' });
  assert.equal(estado.etapa, 'revisao');
  return estado;
}

test('upload: aceita PDF/JPG/PNG e recusa outros formatos, vazio e acima do limite', () => {
  for (const arquivo of [pdf, { nome: 'foto.JPG', tipo: 'image/jpeg', tamanhoBytes: 1 }, { nome: 'scan.png', tipo: 'image/png', tamanhoBytes: 10 }, { nome: 'sem-tipo.pdf', tipo: '', tamanhoBytes: 10 }]) {
    assert.deepEqual(revisao.validarArquivo(arquivo), { ok: true }, arquivo.nome);
  }
  assert.deepEqual(revisao.validarArquivo({ nome: 'contrato.docx', tipo: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', tamanhoBytes: 10 }), { ok: false, mensagem: 'Envie o contrato em PDF, JPG ou PNG.' });
  assert.deepEqual(revisao.validarArquivo({ nome: 'x.exe', tipo: '', tamanhoBytes: 10 }), { ok: false, mensagem: 'Envie o contrato em PDF, JPG ou PNG.' });
  assert.equal(revisao.validarArquivo({ ...pdf, tamanhoBytes: 0 }).ok, false);
  assert.equal(revisao.validarArquivo({ ...pdf, tamanhoBytes: revisao.TAMANHO_MAXIMO_BYTES + 1 }).ok, false);
  const recusado = fluxo(revisao.FLUXO_INICIAL, { tipo: 'selecionar', arquivo: { nome: 'a.txt', tipo: 'text/plain', tamanhoBytes: 3 } });
  assert.deepEqual(recusado, { etapa: 'upload', erro: 'Envie o contrato em PDF, JPG ou PNG.' });
});

test('estados: análise em quatro etapas, cancelamento e revisão', () => {
  let estado = fluxo(revisao.FLUXO_INICIAL, { tipo: 'selecionar', arquivo: pdf });
  assert.deepEqual(estado, { etapa: 'analisando', arquivo: pdf, passo: 0 });
  assert.deepEqual(revisao.ETAPAS_ANALISE, ['Simulando leitura do contrato', 'Simulando identificação do cliente', 'Simulando análise das condições', 'Preparando demonstração da revisão']);
  for (const etapa of revisao.ETAPAS_ANALISE) assert.match(etapa, /^(Simulando|Preparando demonstração)/, 'nenhuma etapa afirma processamento real');
  estado = fluxo(estado, { tipo: 'avancar' });
  assert.equal(estado.etapa === 'analisando' && estado.passo, 1);
  assert.deepEqual(fluxo(estado, { tipo: 'cancelar' }), revisao.FLUXO_INICIAL);
  const emRevisao = ateRevisao();
  assert.equal(emRevisao.etapa === 'revisao' && emRevisao.extracao.fonte, 'DEMONSTRACAO');
});

test('revisão: seções, três estados sem percentual e contrato histórico preservado', () => {
  const extracao = demoContractExtraction(pdf);
  assert.equal(extracao.fonte, 'DEMONSTRACAO');
  assert.deepEqual(extracao.secoes.map((s) => s.titulo), ['Contratante', 'Evento', 'Pacote', 'Buffet', 'Valores', 'Pagamentos previstos', 'Observações']);
  const contagem = revisao.contagemEstados(extracao);
  assert.ok(contagem.ENCONTRADO > 0 && contagem.PRECISA_REVISAO > 0 && contagem.NAO_ENCONTRADO > 0);
  const serializado = JSON.stringify(extracao);
  assert.doesNotMatch(serializado, /%|confian|score|probabil/i);
  const pagamentos = extracao.secoes.find((s) => s.id === 'pagamentos')!;
  assert.match(pagamentos.nota ?? '', /previsto não é pagamento recebido/);
  assert.equal(pagamentos.campos.find((c) => c.id === 'pagamentos.realizados')?.estado, 'NAO_ENCONTRADO');
  assert.match(extracao.secoes.find((s) => s.id === 'valores')!.nota ?? '', /Não são recalculados/);
  assert.match(extracao.secoes.find((s) => s.id === 'pacote')!.nota ?? '', /Não é substituído pelo pacote atual/);
  assert.deepEqual(revisao.resumoConfirmacao(extracao), [
    { rotulo: 'Cliente', valor: 'Mariana Souza Lima' },
    { rotulo: 'Data', valor: '21/11/2026' },
    { rotulo: 'Pacote', valor: 'Festa Completa — tabela 2025' },
    { rotulo: 'Convidados', valor: '80' },
    { rotulo: 'Valor contratado', valor: 'R$ 8.900,00' },
    { rotulo: 'Condição de pagamento', valor: 'Entrada + 3 parcelas via PIX' },
  ]);
});

test('Human Gate: bloqueado até revisar cada campo e termina só em estado visual', () => {
  let estado: revisao.FluxoImportacao = ateRevisao();
  assert.equal(fluxo(estado, { tipo: 'abrirConfirmacao' }), estado, 'não abre com pendências');
  assert.equal(fluxo(estado, { tipo: 'marcarPronto' }), estado, 'não pula a confirmação');
  assert.equal(fluxo(estado, { tipo: 'alternarRevisado', campoId: 'contratante.nome' }), estado, 'campo encontrado não é “revisável”');
  if (estado.etapa !== 'revisao') throw Error('etapa');
  const revisaveis = revisao.pendencias(estado.extracao, []).revisar.map((c) => c.id);
  assert.deepEqual(revisaveis, ['evento.idade', 'pacote.nome', 'buffet.restricoes']);
  for (const campoId of revisaveis) estado = fluxo(estado, { tipo: 'alternarRevisado', campoId });
  estado = fluxo(estado, { tipo: 'abrirConfirmacao' });
  assert.equal(estado.etapa === 'revisao' && estado.confirmando, true);
  assert.equal(fluxo(estado, { tipo: 'alternarRevisado', campoId: 'evento.idade' }), estado, 'modal aberto congela a revisão');
  estado = fluxo(estado, { tipo: 'marcarPronto' });
  assert.equal(estado.etapa, 'pronto');
  assert.deepEqual(fluxo(estado, { tipo: 'recomecar' }), revisao.FLUXO_INICIAL);
});
