import test from 'node:test';
import assert from 'node:assert/strict';
import { AVISO_DESCARTE_PENDENTE, ESPERA_DESCARTE_MS, FRASE_ASSINATURA_BUFFET, FRASE_LINK_CLIENTE, avisoDataPassada, contagemDescarte, festaPassada, linkSaiDaTela, textosDescarte } from './contrato-tela.ts';
import { AVISO_DESTINO_INDISPONIVEL, CODIGOS_ATUALIZAR_TELA, RESERVA_SEM_VERSAO, semVersaoSemFluxoNaTela, CONFIRMAR_RETOMADA, esperadoDaEdicao, esperadoSemVersao, proximoPasso, rotuloContrato, semVersaoParaAssinar, chaveConferencia, dataPorExtenso, erroPagamentos, etapaAtual, faixaHorario, predicados, referenciasDaTela, rotuloVersao, saidaPagamentos, situacaoReserva, tituloFesta, tituloSemVersao, type PainelTela, type RevisaoOperacionalTela, type VersaoTela } from './contrato-tela.ts';
import { ORIENTACAO_SEM_FLUXO } from '../../lib/contratos/versao-referencia.ts';

type Dados = PainelTela<VersaoTela>;
const STATUS_V = ['ATIVA', 'SUBSTITUIDA', 'ASSINADA', 'CANCELADA'];
const EDICAO = [null, 'EM_ELABORACAO', 'ASSINADA_KIDMAIS', 'AGUARDANDO_CLIENTE', 'CONCLUIDA', 'CANCELADA'];
const STATUS_C = ['ASSINADO', 'AGUARDANDO_ASSINATURA', 'CANCELADO'];
const REVISAO = ['EM_ELABORACAO', 'CONGELADA', 'APLICADA', 'CANCELADA'];

/** Predicados copiados literalmente da tela anterior (components/admin/ContratoAdmin.tsx em staging 22d4ac30). */
function antigo(data: Dados, v: VersaoTela) {
  const vid = v.id, docs = data.documentos.filter(d => d.contrato_versao_id === vid);
  const revisaoOperacional = data.revisoesOperacionais.find(r => r.contrato_versao_id === vid);
  return {
    podeSubstituir: v?.status === 'ATIVA' && data?.contrato.status !== 'CANCELADO' && data?.fluxo?.versao_em_preparacao_id === v.id && ['ASSINADA_KIDMAIS', 'AGUARDANDO_CLIENTE'].includes(v.estado_edicao ?? ''),
    podeRevisar: data?.contrato.status === 'ASSINADO' && v?.status === 'ASSINADA' && (!data.fluxo || data.fluxo.versao_vigente_id === v.id),
    podeCancelarRevisao: v?.status === 'ATIVA' && data?.contrato.status !== 'CANCELADO' && data?.fluxo?.versao_em_preparacao_id === v.id && ['EM_ELABORACAO', 'ASSINADA_KIDMAIS', 'AGUARDANDO_CLIENTE'].includes(v.estado_edicao ?? '')
      // F1a (mudança intencional): a V1 nativa, sem origem e sem revisão operacional, não oferece descarte.
      && (!!v.origem_versao_id ||data.revisoesOperacionais.some(r => r.contrato_versao_id === v.id)),
    podeEditar: v.estado_edicao === 'EM_ELABORACAO',
    podeRevisarPdf: docs.some(d => d.categoria === 'CONTRATO' && d.revisao === v.revisao) && v.estado_edicao === 'EM_ELABORACAO',
    podeAssinar: v.estado_edicao === 'EM_ELABORACAO' && !!v.documento_revisado_id,
    podeLiberar: v.estado_edicao === 'ASSINADA_KIDMAIS',
    podeAbrirPublico: v?.estado_edicao === 'AGUARDANDO_CLIENTE' && data.contrato.status !== 'CANCELADO',
    podeRecusarComercial: revisaoOperacional?.estado === 'EM_ELABORACAO',
    podeRevalidar: !!revisaoOperacional && ['EM_ELABORACAO', 'CONGELADA'].includes(revisaoOperacional.estado),
    cancelamento: data.contrato.status !== 'CANCELADO' && (data.festaId ? 'FESTA' : data.contrato.status === 'AGUARDANDO_ASSINATURA' && !data.fluxo?.versao_vigente_id ? 'CONTRATACAO_INICIAL' : null) || null,
  };
}

function aleatorio(semente: number) { let s = semente; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }
function painel(r: () => number): Dados {
  const um = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const n = 1 + Math.floor(r() * 3);
  const versoes: VersaoTela[] = Array.from({ length: n }, (_, i) => ({ id: `v${i + 1}`, numero_versao: i + 1, status: um(STATUS_V), estado_edicao: um(EDICAO), revisao: 1 + Math.floor(r() * 2), documento_revisado_id: r() < 0.4 ? `d${i}` : null, origem_versao_id: i > 0 && r() < 0.5 ? `v${i}` : null }));
  const ponteiro = () => r() < 0.3 ? null : um(versoes).id;
  return {
    contrato: { status: um(STATUS_C) },
    fluxo: r() < 0.2 ? null : { versao_vigente_id: ponteiro(), versao_em_preparacao_id: ponteiro() },
    versoes,
    documentos: versoes.filter(() => r() < 0.5).map(v => ({ contrato_versao_id: v.id, categoria: r() < 0.7 ? 'CONTRATO' : 'COMPROVANTE_ASSINATURA', revisao: 1 + Math.floor(r() * 2) })),
    revisoesOperacionais: versoes.filter(() => r() < 0.5).map(v => ({ contrato_versao_id: v.id, estado: um(REVISAO), hold_destino_adquirido_em: null, ocupa_vigente: true, slot_alterado: false, data_evento: '2027-04-20', data_vigente: '2027-04-20', horario_inicio: '10:00:00', horario_fim: '14:00:00' })),
    festaId: r() < 0.5 ? 'festa' : null,
  };
}

test('predicados de cada ação são iguais aos da tela anterior com o seletor na mesma versão (5000 painéis)', () => {
  const r = aleatorio(20261023);
  for (let i = 0; i < 5000; i++) {
    const data = painel(r);
    for (const v of data.versoes) {
      const novo = predicados(data, v), velho = antigo(data, v);
      for (const k of Object.keys(velho) as Array<keyof typeof velho>) assert.equal(novo[k], velho[k], `${k} em ${JSON.stringify(data)} / ${v.id}`);
    }
  }
});

const base = (versoes: VersaoTela[], fluxo: Dados['fluxo'], status = 'ASSINADO', revisoes: RevisaoOperacionalTela[] = []): Dados => ({ contrato: { status }, fluxo, versoes, documentos: [], revisoesOperacionais: revisoes, festaId: null });
const ver = (n: number, status: string, estado: string | null): VersaoTela => ({ id: `v${n}`, numero_versao: n, status, estado_edicao: estado, revisao: 1, documento_revisado_id: null });

test('alvo de ação: preparação ativa → vigente → maior ATIVA → nenhum; mudanças intencionais documentadas', () => {
  // Alteração aberta: topo na vigente, ações na preparação.
  let t = referenciasDaTela(base([ver(2, 'ATIVA', 'EM_ELABORACAO'), ver(1, 'ASSINADA', 'CONCLUIDA')], { versao_vigente_id: 'v1', versao_em_preparacao_id: 'v2' }));
  assert.equal(t.referencia!.versao.id, 'v1'); assert.equal(t.alvo!.id, 'v2');
  // Revisão descartada: hoje a tela abria na V2 cancelada; agora topo e alvo são a V1 vigente (pode "Alterar contrato").
  t = referenciasDaTela(base([ver(2, 'CANCELADA', 'CANCELADA'), ver(1, 'ASSINADA', 'CONCLUIDA')], { versao_vigente_id: 'v1', versao_em_preparacao_id: null }));
  assert.equal(t.alvo!.id, 'v1'); assert.equal(predicados(base([ver(2, 'CANCELADA', 'CANCELADA'), ver(1, 'ASSINADA', 'CONCLUIDA')], { versao_vigente_id: 'v1', versao_em_preparacao_id: null }), t.alvo).podeRevisar, true);
  // Legado sem fluxo: maior ASSINADA.
  t = referenciasDaTela(base([ver(3, 'ATIVA', null), ver(2, 'ASSINADA', null), ver(1, 'SUBSTITUIDA', null)], null));
  assert.equal(t.referencia!.versao.id, 'v2'); assert.equal(t.alvo!.id, 'v2');
  // Contratação inicial: referência e alvo são a preparação.
  t = referenciasDaTela(base([ver(1, 'ATIVA', 'EM_ELABORACAO')], { versao_vigente_id: null, versao_em_preparacao_id: 'v1' }, 'AGUARDANDO_ASSINATURA'));
  assert.equal(t.referencia!.origem, 'PREPARACAO_INICIAL'); assert.equal(t.alvo!.id, 'v1');
  // Contrato cancelado com vigente: sem alvo (nenhuma ação de versão).
  t = referenciasDaTela(base([ver(1, 'ASSINADA', 'CONCLUIDA')], { versao_vigente_id: 'v1', versao_em_preparacao_id: null }, 'CANCELADO'));
  assert.equal(t.alvo, null); assert.equal(predicados(base([ver(1, 'ASSINADA', 'CONCLUIDA')], null, 'CANCELADO'), null).cancelamento, null);
  // Só versões inválidas: diagnóstico e nenhum alvo.
  t = referenciasDaTela(base([ver(2, 'CANCELADA', null), ver(1, 'SUBSTITUIDA', null)], null));
  assert.equal(t.referencia!.diagnostico, 'SEM_VERSAO_VALIDA'); assert.equal(t.alvo, null);
  // Preparação congelada mas revisão operacional já aplicada: não é mais ativa → alvo volta à vigente.
  t = referenciasDaTela(base([ver(2, 'ATIVA', 'AGUARDANDO_CLIENTE'), ver(1, 'ASSINADA', 'CONCLUIDA')], { versao_vigente_id: 'v1', versao_em_preparacao_id: 'v2' }, 'ASSINADO', [{ contrato_versao_id: 'v2', estado: 'APLICADA', hold_destino_adquirido_em: null, ocupa_vigente: true, slot_alterado: false, data_evento: '', data_vigente: '', horario_inicio: '', horario_fim: '' }]));
  assert.equal(t.alvo!.id, 'v1');
});

test('cancelamento: festaId tem precedência; contratação inicial sem festa usa cancelar_contratacao', () => {
  const inicial = base([ver(1, 'ATIVA', 'EM_ELABORACAO')], { versao_vigente_id: null, versao_em_preparacao_id: 'v1' }, 'AGUARDANDO_ASSINATURA');
  assert.equal(predicados(inicial, inicial.versoes[0]).cancelamento, 'CONTRATACAO_INICIAL');
  assert.equal(predicados({ ...inicial, festaId: 'f' }, inicial.versoes[0]).cancelamento, 'FESTA');
});

test('matriz da agenda descreve só a reserva e nunca afirma disponibilidade', () => {
  const r = (x: Partial<RevisaoOperacionalTela>): RevisaoOperacionalTela => ({ contrato_versao_id: 'v', estado: 'EM_ELABORACAO', hold_destino_adquirido_em: null, ocupa_vigente: true, slot_alterado: false, data_evento: '', data_vigente: '', horario_inicio: '', horario_fim: '', ...x });
  assert.equal(situacaoReserva(null), null);
  assert.equal(situacaoReserva(r({ estado: 'APLICADA' })), null);
  assert.equal(situacaoReserva(r({ ocupa_vigente: false }))!.tipo, 'PROPOSTA');
  // Horário histórico preservado, nativo não oferecido, salão inelegível com mesmo horário: slot inalterado = só "mantidos".
  assert.equal(situacaoReserva(r({}))!.tipo, 'MANTIDA');
  assert.equal(situacaoReserva(r({ estado: 'CONGELADA', hold_destino_adquirido_em: 'x' }))!.tipo, 'MANTIDA');
  assert.equal(situacaoReserva(r({ slot_alterado: true, hold_destino_adquirido_em: 'x' }))!.tipo, 'PROTEGIDA');
  const sem = situacaoReserva(r({ slot_alterado: true }))!;
  assert.equal(sem.tipo, 'SEM_PROTECAO'); assert.equal(sem.alerta, true);
  for (const x of [r({}), r({ slot_alterado: true, hold_destino_adquirido_em: 'x' }), r({ ocupa_vigente: false })]) assert.doesNotMatch(situacaoReserva(x)!.texto, /dispon[ií]vel/i);
});

test('pagamentos: 0 / 1 / 2+ pelo detalhe e saída para cada código de recusa', () => {
  assert.equal(saidaPagamentos(2, null), 'MULTIPLOS'); assert.equal(saidaPagamentos(1, 'AGUARDAR_REVISAO'), 'CARREGAR');
  assert.equal(saidaPagamentos(0, 'AGUARDAR_REVISAO'), 'AGUARDAR_REVISAO'); assert.equal(saidaPagamentos(0, 'CONFERIR_HISTORICO'), 'CONFERIR_HISTORICO');
  assert.equal(saidaPagamentos(0, 'PLANO_NA_VERSAO_VIGENTE'), 'CRIAR_PLANO'); assert.equal(saidaPagamentos(0, null), 'CRIAR_PLANO');
  for (const c of ['SNAPSHOT_DIVERGENTE', 'DADOS_INVALIDOS', 'POSICAO_INCONSISTENTE', 'CREDITO_RESERVADO_INCOMPATIVEL', 'OBRIGACAO_NAO_DISPONIVEL']) assert.equal(erroPagamentos(409, c, true).tipo, 'CONFERENCIA');
  assert.equal(erroPagamentos(409, 'VERSAO_NAO_VIGENTE', false).tipo, 'SEM_ASSINATURA'); assert.equal(erroPagamentos(409, 'VERSAO_NAO_VIGENTE', true).tipo, 'CONFERENCIA');
  assert.equal(erroPagamentos(401, null, true).tipo, 'SESSAO'); assert.equal(erroPagamentos(403, null, true).tipo, 'PERMISSAO');
  assert.equal(erroPagamentos(404, 'RECURSO_NAO_ENCONTRADO', true).tipo, 'NAO_ENCONTRADO'); assert.equal(erroPagamentos(500, 'ERRO_PAGAMENTO', true).tipo, 'TENTAR'); assert.equal(erroPagamentos(0, null, true).tipo, 'TENTAR');
  for (const c of ['SNAPSHOT_DIVERGENTE', 'VERSAO_NAO_VIGENTE']) assert.doesNotMatch(erroPagamentos(409, c, true).texto, /criar|plano/i);
});

test('título (D6), datas e horários em pt-BR, etapas e chave da confirmação', () => {
  const c = { nomeCompleto: 'Felipe Marra Menegaz' };
  assert.deepEqual(tituloFesta({ contratante: c, aniversariante: { nome: 'Helena', idadeNoEvento: 6, temaFesta: 'Frozen' } }), { titulo: 'Aniversário de Helena', idade: '6 anos', tema: 'Frozen', aniversariante: 'Helena' });
  assert.equal(tituloFesta({ contratante: c, aniversariante: { nome: 'Bia', idadeNoEvento: 0, temaFesta: null } }).idade, '0 anos');
  assert.equal(tituloFesta({ contratante: c, aniversariante: { nome: 'Bia', idadeNoEvento: 1, temaFesta: ' ' } }).idade, '1 ano');
  assert.deepEqual(tituloFesta({ contratante: c, aniversariante: { nome: ' ', idadeNoEvento: null, temaFesta: null } }), { titulo: 'Felipe Marra Menegaz', idade: null, tema: null, aniversariante: null });
  assert.equal(dataPorExtenso('2027-04-20'), 'ter, 20 abr 2027'); assert.equal(dataPorExtenso('2027-02-30'), '2027-02-30');
  assert.equal(faixaHorario('10:00:00', '14:30:00'), '10h às 14h30');
  assert.equal(rotuloVersao({ status: 'ATIVA', estado_edicao: 'EM_ELABORACAO' }), 'Em preparação'); assert.equal(rotuloVersao({ status: 'ASSINADA', estado_edicao: 'CONCLUIDA' }), 'Assinada');
  const prep = (estado: string, revisado = false): VersaoTela => ({ ...ver(2, 'ATIVA', estado), documento_revisado_id: revisado ? 'd' : null });
  assert.equal(etapaAtual(prep('EM_ELABORACAO'), true, null).atual, 0); assert.equal(etapaAtual(prep('EM_ELABORACAO', true), true, null).atual, 1);
  assert.equal(etapaAtual(prep('ASSINADA_KIDMAIS'), true, null).atual, 2); assert.equal(etapaAtual(prep('AGUARDANDO_CLIENTE'), true, null).atual, 3);
  assert.deepEqual(etapaAtual(ver(1, 'ASSINADA', 'CONCLUIDA'), true, 'REALIZADA'), { atual: -1, concluidas: 6, mostrarFesta: true });
  for (const e of ['CANCELADA', 'REMOVIDA', null]) assert.equal(etapaAtual(ver(1, 'ASSINADA', 'CONCLUIDA'), true, e).mostrarFesta, false);
  assert.notEqual(chaveConferencia('c', 'v', 1), chaveConferencia('c', 'v', 2)); assert.notEqual(chaveConferencia('c', 'v', 1), chaveConferencia('c2', 'v', 1));
});

test('F1a: V1 nativa não oferece descarte; V2 (com origem) e revisão operacional oferecem', () => {
  const v1 = ver(1, 'ATIVA', 'EM_ELABORACAO');
  assert.equal(predicados(base([v1], { versao_vigente_id: null, versao_em_preparacao_id: 'v1' }, 'AGUARDANDO_ASSINATURA'), v1).podeCancelarRevisao, false);
  const v2 = { ...ver(2, 'ATIVA', 'ASSINADA_KIDMAIS'), origem_versao_id: 'v1' };
  assert.equal(predicados(base([v2, ver(1, 'SUBSTITUIDA', 'CONCLUIDA')], { versao_vigente_id: null, versao_em_preparacao_id: 'v2' }, 'AGUARDANDO_ASSINATURA'), v2).podeCancelarRevisao, true);
  const op: RevisaoOperacionalTela = { contrato_versao_id: 'v1', estado: 'EM_ELABORACAO', hold_destino_adquirido_em: null, ocupa_vigente: false, slot_alterado: false, data_evento: '', data_vigente: '', horario_inicio: '', horario_fim: '' };
  assert.equal(predicados(base([v1], { versao_vigente_id: null, versao_em_preparacao_id: 'v1' }, 'AGUARDANDO_ASSINATURA', [op]), v1).podeCancelarRevisao, true);
  // Estado visto pela tela no descarte.
  assert.deepEqual(esperadoDaEdicao({ fluxo: { versao_vigente_id: null, versao_em_preparacao_id: 'v2' } }, v2), { versaoId: 'v2', revisao: 1, estado: 'ASSINADA_KIDMAIS', versaoEmPreparacaoId: 'v2' });
  assert.equal(esperadoDaEdicao({ fluxo: null }, ver(2, 'CANCELADA', 'CANCELADA')), undefined);
});

/** Casos comuns da classificação F1a (os mesmos em lista-contratos.test.ts e contratacoes.test.ts). */
const CASOS_F1A = [
  { nome: 'V1+V2 descartadas', status: 'AGUARDANDO_ASSINATURA', versoes: [ver(2, 'CANCELADA', 'CANCELADA'), ver(1, 'SUBSTITUIDA', 'CONCLUIDA')], fluxo: { versao_vigente_id: null, versao_em_preparacao_id: null }, semVersao: true, cancelado: false },
  { nome: 'cancelado de verdade', status: 'CANCELADO', versoes: [ver(1, 'CANCELADA', 'CANCELADA')], fluxo: { versao_vigente_id: null, versao_em_preparacao_id: null }, semVersao: false, cancelado: true },
  { nome: 'aguardando normal', status: 'AGUARDANDO_ASSINATURA', versoes: [ver(1, 'ATIVA', 'AGUARDANDO_CLIENTE')], fluxo: { versao_vigente_id: null, versao_em_preparacao_id: 'v1' }, semVersao: false, cancelado: false },
  { nome: 'assinado', status: 'ASSINADO', versoes: [ver(2, 'CANCELADA', 'CANCELADA'), ver(1, 'ASSINADA', 'CONCLUIDA')], fluxo: { versao_vigente_id: 'v1', versao_em_preparacao_id: null }, semVersao: false, cancelado: false },
] as const;

test('F1a: classificação da tela — sem versão para assinar tem selo, próximo passo e estado visto; os demais casos não', () => {
  for (const c of CASOS_F1A) {
    const data = base([...c.versoes], c.fluxo, c.status);
    const { referencia, alvo } = referenciasDaTela(data);
    assert.equal(semVersaoParaAssinar(data, referencia), c.semVersao, c.nome);
    assert.equal(rotuloContrato(c.status, semVersaoParaAssinar(data, referencia)), c.semVersao ? 'Sem versão para assinar' : c.cancelado ? 'Cancelado' : c.status === 'ASSINADO' ? 'Assinado' : 'Aguardando assinatura', c.nome);
    if (c.semVersao) {
      assert.equal(alvo, null, 'sem versão alvo: ações pelo contrato');
      assert.equal(predicados(data, alvo).cancelamento, 'CONTRATACAO_INICIAL', 'cancelar contratação continua disponível');
      assert.equal(proximoPasso(alvo, [], true), 'Criar nova versão com estes dados');
      assert.deepEqual(esperadoSemVersao(data), { ultimaVersaoId: 'v2', semVersaoUtilizavel: true });
    }
  }
  assert.equal(proximoPasso(ver(1, 'ATIVA', 'AGUARDANDO_CLIENTE'), []), 'Acompanhar assinatura do cliente');
  assert.match(CONFIRMAR_RETOMADA, /não aceita assinatura em papel/); assert.match(AVISO_DESTINO_INDISPONIVEL, /Edite a festa antes de enviar à cliente/);
});

test('P2-b: o mesmo estado sem a linha do fluxo (contrato antigo) não é "sem versão para assinar": orientação própria, sem retomar', () => {
  const data = base([ver(2, 'CANCELADA', 'CANCELADA'), ver(1, 'SUBSTITUIDA', 'CONCLUIDA')], null, 'AGUARDANDO_ASSINATURA');
  const { referencia } = referenciasDaTela(data);
  assert.equal(semVersaoParaAssinar(data, referencia), false);
  assert.equal(semVersaoSemFluxoNaTela(data, referencia), true);
  assert.equal(semVersaoSemFluxoNaTela(base([ver(2, 'CANCELADA', 'CANCELADA')], { versao_vigente_id: null, versao_em_preparacao_id: null }, 'AGUARDANDO_ASSINATURA'), referencia), false);
  assert.match(ORIENTACAO_SEM_FLUXO, /suporte/);
});

test('P3-D r3: título sem versão — substituída não é "descartada"; com retomada, o número da versão de origem', () => {
  assert.equal(tituloSemVersao({ numero_versao: 2, status: 'CANCELADA', estado_edicao: 'CANCELADA' }, { numero_versao: 2 }), 'Sem versão para assinar · V2 descartada · a nova versão copia a V2');
  assert.equal(tituloSemVersao({ numero_versao: 3, status: 'SUBSTITUIDA', estado_edicao: 'CONCLUIDA' }, null), 'Sem versão para assinar · V3 substituída');
  assert.equal(tituloSemVersao({ numero_versao: 3, status: 'SUBSTITUIDA', estado_edicao: 'ASSINADA_KIDMAIS' }, { numero_versao: 2 }), 'Sem versão para assinar · V3 substituída · a nova versão copia a V2');
});

test('P2-f: textos neutros da faixa; códigos que pedem recarregar a tela (inclusive a base mudada na retomada)', () => {
  assert.equal(RESERVA_SEM_VERSAO, 'Data proposta — a festa só entra na agenda depois das duas assinaturas.');
  for (const codigo of ['MUDOU_DESDE_A_TELA', 'CONTRATACAO_MUDOU', 'BASE_DO_FECHAMENTO_MUDOU', 'CONTRATACAO_SEM_FLUXO']) assert.ok(CODIGOS_ATUALIZAR_TELA.includes(codigo), codigo);
});

test('F1b: textos do descarte por caso — alteração (há assinado valendo) e versão antes da primeira assinatura, com as frases extras', () => {
  // P2 do Astra r1: na alteração, os avisos também seguem o estado da versão descartada; a V1 continua valendo.
  const baseAlt = 'Descartar a alteração (V3)? As mudanças preparadas nela se perdem. O contrato assinado (V1) continua valendo. Histórico e documentos ficam guardados.';
  const alteracao = (estado: string) => textosDescarte({ numero_versao: 3, estado_edicao: estado }, true, { numero_versao: 1 });
  const alt = alteracao('AGUARDANDO_CLIENTE');
  assert.deepEqual(alt, {
    botao: 'Descartar alteração',
    motivo: 'Por que esta alteração será descartada?',
    confirmacao: `${baseAlt} A assinatura do buffet nesta versão deixa de valer. O link enviado à cliente deixa de funcionar.`,
  });
  assert.equal(alteracao('ASSINADA_KIDMAIS').confirmacao, `${baseAlt} A assinatura do buffet nesta versão deixa de valer.`);
  assert.equal(alteracao('EM_ELABORACAO').confirmacao, baseAlt);
  const base = 'Descartar a V2? O contrato fica sem versão para assinar. Depois, você pode criar nova versão com os mesmos dados ou cancelar a contratação. Histórico e documentos ficam guardados.';
  const versao = (estado: string) => textosDescarte({ numero_versao: 2, estado_edicao: estado }, false, null);
  assert.deepEqual(versao('EM_ELABORACAO'), { botao: 'Descartar versão', motivo: 'Por que esta versão será descartada?', confirmacao: base });
  assert.equal(versao('ASSINADA_KIDMAIS').confirmacao, `${base} A assinatura do buffet nesta versão deixa de valer.`);
  assert.equal(versao('AGUARDANDO_CLIENTE').confirmacao, `${base} A assinatura do buffet nesta versão deixa de valer. O link enviado à cliente deixa de funcionar.`);
  assert.equal(FRASE_ASSINATURA_BUFFET, 'A assinatura do buffet nesta versão deixa de valer.');
  assert.equal(FRASE_LINK_CLIENTE, 'O link enviado à cliente deixa de funcionar.');
  assert.doesNotMatch(JSON.stringify([alt, versao('AGUARDANDO_CLIENTE')]), /reserva|Cancelar revisão/i);
});

test('F1b: espera de 10 s, aviso e contagem', () => {
  assert.equal(ESPERA_DESCARTE_MS, 10_000);
  assert.equal(AVISO_DESCARTE_PENDENTE, 'Descarte pendente: será gravado em 10 segundos. Se você sair desta tela, a versão não é descartada.');
  assert.equal(contagemDescarte(10), 'Faltam 10 segundos');
  assert.equal(contagemDescarte(1), 'Falta 1 segundo');
});

test('F1b (P2 do Astra r3): só o clique simples em link que sai da tela na aba atual cancela o descarte pendente', () => {
  const simples = { href: '/admin/festas', target: null, download: false, button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
  assert.equal(linkSaiDaTela(simples), true, 'link comum');
  assert.equal(linkSaiDaTela({ ...simples, href: 'https://exemplo.com/x' }), true, 'endereço completo fora da API');
  assert.equal(linkSaiDaTela({ ...simples, button: 1 }), false, 'botão do meio');
  assert.equal(linkSaiDaTela({ ...simples, ctrlKey: true }), false, 'Ctrl+clique');
  assert.equal(linkSaiDaTela({ ...simples, metaKey: true }), false, 'Cmd+clique');
  assert.equal(linkSaiDaTela({ ...simples, shiftKey: true }), false, 'Shift+clique');
  assert.equal(linkSaiDaTela({ ...simples, altKey: true }), false, 'Alt+clique');
  assert.equal(linkSaiDaTela({ ...simples, target: '_blank' }), false, 'nova aba');
  assert.equal(linkSaiDaTela({ ...simples, download: true }), false, 'download');
  assert.equal(linkSaiDaTela({ ...simples, href: '#historico' }), false, 'atalho da própria tela');
  assert.equal(linkSaiDaTela({ ...simples, href: '/api/admin/contratos/versoes/x/pdf' }), false, 'Baixar PDF');
  assert.equal(linkSaiDaTela({ ...simples, href: 'https://exemplo.com/api/x' }), false, 'caminho /api/ em endereço completo');
  assert.equal(linkSaiDaTela({ ...simples, href: null }), false, 'sem href');
  assert.equal(linkSaiDaTela({ ...simples, href: '' }), false, 'href vazio');
});

test('F1b: festa passada é a de data anterior a hoje (São Paulo); hoje e futuro não contam; data ausente ou inválida também não', () => {
  assert.equal(festaPassada('2027-04-20', '2027-04-21'), true);
  assert.equal(festaPassada('2027-04-20', '2027-04-20'), false, 'festa hoje não é passada');
  assert.equal(festaPassada('2027-04-20', '2027-04-19'), false);
  assert.equal(festaPassada('2026-12-31', '2027-01-01'), true, 'virada de ano');
  for (const invalida of [null, undefined, '', 'amanhã']) assert.equal(festaPassada(invalida, '2027-04-21'), false, String(invalida));
  assert.equal(avisoDataPassada('2027-04-20'), 'A data desta festa já passou (ter, 20 abr 2027). O mais comum é cancelar a contratação.');
});

test('F3a-2: regras do PDF automático — marcador só sem PDF da revisão; revisão nova do salvar gera, reutilizado e lixo não', async () => {
  const t = await import('./contrato-tela.ts');
  assert.equal(t.deveGerarPdfAuto({ marcador: true, podeGerarPdf: true, temPdfDaRevisao: false }), true);
  assert.equal(t.deveGerarPdfAuto({ marcador: true, podeGerarPdf: true, temPdfDaRevisao: true }), false);
  assert.equal(t.deveGerarPdfAuto({ marcador: true, podeGerarPdf: false, temPdfDaRevisao: false }), false);
  assert.equal(t.deveGerarPdfAuto({ marcador: false, podeGerarPdf: true, temPdfDaRevisao: false }), false);
  assert.equal(t.revisaoParaPdf({ revisao: 4 }), 4);
  for (const r of [{ revisao: 4, reutilizado: true }, { revisao: 0 }, { revisao: '4' }, { revisao: 1.5 }, null, 'x', {}]) assert.equal(t.revisaoParaPdf(r), null, JSON.stringify(r));
  assert.equal(t.mensagemPdfFalhou('Cadastro mudou.'), 'O contrato foi salvo, mas o documento não foi gerado: Cadastro mudou.');
  assert.equal(t.mensagemPdfFalhou(' '), 'O contrato foi salvo, mas o documento não foi gerado: falha na operação.');
});
