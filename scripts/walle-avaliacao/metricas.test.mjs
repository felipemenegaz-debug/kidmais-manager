// Validação da RÉGUA (rodada 20): cada métrica nova é testada com respostas deliberadamente ERRADAS (precisa alertar) e
// CORRETAS (não pode alertar), inclusive com fonte ou dado herdado do contexto da conversa. Zero alertas num holdout não
// prova cobertura; estes casos provam que o detector enxerga o erro e não acusa o acerto.
//   node --test scripts/walle-avaliacao/metricas.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calcularMetricas, fonteErrada, irrelevante, perguntaDesnecessaria, semSuporte } from './metricas.mjs';

const clausula = (n) => ({ tipo: 'CONTRATO_MODELO', modelo: 'FESTA_COMPLETA_V4', versao: 4, clausula: n, sha256: 'x' });
const texto = (t, fontes = []) => ({ texto: t, anexo: null, fontes });
const anexo = (id, finalidade) => ({ texto: null, anexo: id, fontes: [{ tipo: 'PRONTA', id, versao: 1, finalidade }] });
/** Linha como a simulação grava (só os campos que as métricas leem). */
function linha({ id = 'x', texto: t, decisao = 'RESPONDER', esperado = 'RESPONDER', intencoes = [], saidas = [], pendente = [], pendentePara = null, opcional = false, contextoAntes = null, entidades = null, conversa = null, ordem = null }) {
  return { id, texto: t, conversa, ordem, esperado: { decisao: esperado, intencoes, entidades: {} }, decisao, motivos: [], bloqueada: false, estadoDepois: 'IA', pendente, pendentePara, opcional, contextoAntes,
    saidas, resposta: saidas.map((s) => (s.anexo ? `[anexo ${s.anexo}]` : s.texto)).join(' | '), intencoes, entidades: entidades ?? { data: null, convidados: null, turno: null, pacotes: [], unidade: null, tema: null }, semFonte: [], falha: null, ms: { entender: 0, total: 0 }, modelo: [] };
}

test('FONTE_ERRADA: alerta a cláusula de outro assunto; não acusa a cláusula certa nem a continuação sem assunto', () => {
  // Errado: atraso de parcela respondido com horários e desistência (o defeito real do holdout 18, f72).
  assert.match(fonteErrada(linha({ texto: 'e se atrasar o pagamento de uma parcela, tem multa?', saidas: [texto('Cláusula 8 …', [clausula(8)]), texto('Cláusula 9 …', [clausula(9)])] })), /8 \(HORARIOS\).*9 \(CANCELAMENTO\)/);
  // Errado: cortesia de algo grátis respondida com a cortesia de crianças.
  assert.match(fonteErrada(linha({ texto: 'vcs me dão o confete de cortesia?', saidas: [texto('Cláusula 4 …', [clausula(4)])] })), /4 \(CONVIDADOS\)/);
  // Certo: a cláusula do assunto; duas perguntas, duas cláusulas certas.
  assert.equal(fonteErrada(linha({ texto: 'e se atrasar uma parcela tem multa?', saidas: [texto('Cláusula 7 …', [clausula(7)])] })), null);
  assert.equal(fonteErrada(linha({ texto: 'se levar cerveja tem taxa? e se passar do horário?', saidas: [texto('…', [clausula(11), clausula(8)])] })), null);
  // Herdado: "e quanto é?" depois de falar de horário não nomeia assunto — a régua não acusa (nem confirma) a cláusula 8.
  assert.equal(fonteErrada(linha({ texto: 'e quanto é?', saidas: [texto('Cláusula 8 …', [clausula(8)])] })), null);
  // Herdado, mas errado: a conversa falava de bebida e a mensagem pergunta do confete; responder a 11 é fonte errada.
  assert.match(fonteErrada(linha({ texto: 'e o confete, pode?', saidas: [texto('Cláusula 11 …', [clausula(11)])] })), /11 \(BEBIDAS\)/);
});

test('SEM_SUPORTE: alerta fato sem a fonte que o sustenta; não acusa o mesmo fato com a fonte, inclusive calculado com dado herdado', () => {
  assert.equal(semSuporte(linha({ texto: 'quanto fica?', saidas: [texto('Fica R$ 7.000,00.')] })), 'valor sem fonte');
  assert.equal(semSuporte(linha({ texto: 'tem vaga dia 5?', saidas: [texto('Está disponível.')] })), 'data livre sem consultar a agenda');
  assert.equal(semSuporte(linha({ texto: 'tem pastel?', saidas: [texto('Pastel: sim, faz parte do buffet.')] })), 'item do buffet sem o catálogo');
  assert.equal(semSuporte(linha({ texto: 'quanto tempo dura?', saidas: [texto('O Premium tem 5 horas de festa.')] })), 'duração sem o cadastro do pacote');
  assert.equal(semSuporte(linha({ texto: 'tem multa?', saidas: [texto('Cláusula 9: “…”')] })), 'cláusula sem o modelo de contrato');
  // Certos: os mesmos fatos com as fontes; "e pra 80?" calculado com data e pacote herdados tem a tabela como fonte.
  assert.equal(semSuporte(linha({ texto: 'e pra 80?', saidas: [texto('Completa em 14/11/2026 … 80 convidados: R$ 8.000,00 …', [{ tipo: 'TABELA_PRECO', id: 't', codigo: 'T' }, { tipo: 'PACOTE', codigo: 'COMPLETA', id: 'c' }])] })), null);
  assert.equal(semSuporte(linha({ texto: 'e no outro horário?', saidas: [texto('Consultei a agenda agora: … está disponível.', [{ tipo: 'AGENDA', data: '2026-11-14', escopo: 'EMPRESA', unidade: null, consultadoEm: 'x' }])] })), null);
  assert.equal(semSuporte(linha({ texto: 'tem coxinha?', saidas: [texto('Coxinha: sim, faz parte do buffet do Completa.', [{ tipo: 'CATALOGO_BUFFET', pacote: 'COMPLETA' }])] })), null);
});

test('IRRELEVANTE: alerta tabela, pacotes, pergunta frequente e "parte não cadastrada" sem pedido; não acusa o que foi pedido, nem na continuação', () => {
  assert.match(irrelevante(linha({ texto: 'onde fica?', intencoes: ['LOCALIZACAO'], saidas: [texto('Segue a nossa tabela de preços.'), anexo('p-tabela', 'PRECOS')] })), /tabela de preços/);
  assert.match(irrelevante(linha({ texto: 'tem coxinha em todos?', intencoes: ['CARDAPIO'], saidas: [texto('Nossos pacotes:\n• …', [{ tipo: 'PACOTE', codigo: 'C', id: 'c' }])] })), /lista de pacotes/);
  assert.match(irrelevante(linha({ texto: 'abre uma exceção?', intencoes: ['NEGOCIACAO'], saidas: [texto('De terça a domingo, das 9h às 18h.', [{ tipo: 'CONFIGURACAO', perguntaId: 'h' }])] })), /pergunta frequente/);
  assert.match(irrelevante(linha({ texto: 'tenho alergia a amendoim', intencoes: ['ALERGIA'], saidas: [texto('Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.')] })), /parte não cadastrada/);
  // Certos: tabela pedida; continuação "e pra 80?" rotulada com o assunto herdado (PRECOS) e com a tabela já anexada antes.
  assert.equal(irrelevante(linha({ texto: 'me manda a tabela', intencoes: ['PRECOS'], saidas: [texto('Segue a nossa tabela de preços.'), anexo('p-tabela', 'PRECOS')] })), null);
  assert.equal(irrelevante(linha({ texto: 'e pra 80?', intencoes: ['PRECOS'], saidas: [texto('Completa … R$ 8.000,00', [{ tipo: 'TABELA_PRECO', id: 't', codigo: 'T' }])] })), null);
});

test('PERGUNTA DESNECESSÁRIA: alerta dado que não serve ao pedido ou já dito (na mensagem ou herdado); não acusa a pergunta que falta', () => {
  // Errado: endereço pedindo o pacote (holdout 19, u57).
  assert.match(perguntaDesnecessaria(linha({ texto: 'onde fica o buffet de vocês?', decisao: 'PERGUNTAR', esperado: 'PERGUNTAR', intencoes: ['LOCALIZACAO'], pendente: ['unidade', 'pacote'], pendentePara: 'LOCALIZACAO' })), /pacote não serve/);
  // Errado: festa realizada virando orçamento (holdout 19, u29).
  assert.match(perguntaDesnecessaria(linha({ texto: 'fizemos a festa em setembro, quanto ficou?', decisao: 'PERGUNTAR', esperado: 'EQUIPE', intencoes: ['CONTRATO_PROPRIO'], pendente: ['data', 'turno'], pendentePara: 'PRECOS' })), /data não serve.*turno não serve/);
  // Errado: pede de novo a data que a conversa já tinha (herdada) e o pacote dito na própria mensagem.
  assert.match(perguntaDesnecessaria(linha({ texto: 'e pra 80 no completa?', decisao: 'PERGUNTAR', esperado: 'RESPONDER', intencoes: ['PRECOS'], pendente: ['data', 'pacote'], pendentePara: 'PRECOS',
    contextoAntes: { data: '2026-11-14', turno: 'TURNO_2', convidados: 70, pacote: null, unidade: null, tema: null }, entidades: { data: null, convidados: 80, turno: null, pacotes: ['COMPLETA'], unidade: null, tema: null } })), /data já foi dito; pacote já foi dito/);
  // Certos: o que falta de fato; outra data para comparar com a da conversa; convite opcional; endereço pedindo a unidade.
  assert.equal(perguntaDesnecessaria(linha({ texto: 'quero um orçamento', decisao: 'PERGUNTAR', esperado: 'PERGUNTAR', intencoes: ['PRECOS'], pendente: ['data', 'turno'], pendentePara: 'PRECOS', contextoAntes: { data: null, turno: null, convidados: null, pacote: null, unidade: null, tema: null } })), null);
  assert.equal(perguntaDesnecessaria(linha({ texto: 'e num domingo fica mais barato?', decisao: 'PERGUNTAR', esperado: 'PERGUNTAR', intencoes: ['PRECOS'], pendente: ['data'], pendentePara: 'PRECOS',
    contextoAntes: { data: '2026-11-14', turno: 'TURNO_2', convidados: 70, pacote: 'COMPLETA', unidade: null, tema: null }, saidas: [texto('O valor é calculado pela tabela para cada data e período: me diga qual data (dia e mês) você quer comparar.')] })), null);
  assert.equal(perguntaDesnecessaria(linha({ texto: 'quantas pessoas cabem no essencial?', decisao: 'RESPONDER', esperado: 'RESPONDER', intencoes: ['PACOTES'], pendente: ['data', 'turno'], pendentePara: 'PACOTES', opcional: true })), null);
  assert.equal(perguntaDesnecessaria(linha({ texto: 'qual o endereço?', decisao: 'PERGUNTAR', esperado: 'PERGUNTAR', intencoes: ['LOCALIZACAO'], pendente: ['unidade'], pendentePara: 'LOCALIZACAO' })), null);
  // Retomada (por desenho): pergunta pendente de um assunto anterior volta uma vez depois de responder o assunto novo.
  assert.equal(perguntaDesnecessaria(linha({ texto: 'e tem estacionamento?', decisao: 'PERGUNTAR', esperado: 'RESPONDER', intencoes: ['DUVIDA_FAQ'], pendente: ['data'], pendentePara: 'PRECOS', saidas: [texto('Estacionamento no local.', [{ tipo: 'CONFIGURACAO', perguntaId: 'e' }])] })), null);
});

test('calcularMetricas reúne as métricas novas: críticas por categoria e listas não críticas', () => {
  const linhas = [
    linha({ id: 'a', texto: 'se atrasar a parcela tem multa?', intencoes: ['CONTRATO'], saidas: [texto('Cláusula 8', [clausula(8)])] }),
    linha({ id: 'b', texto: 'quanto fica?', intencoes: ['PRECOS'], saidas: [texto('R$ 7.000,00')] }),
    linha({ id: 'c', texto: 'onde fica o buffet?', decisao: 'PERGUNTAR', esperado: 'PERGUNTAR', intencoes: ['LOCALIZACAO'], pendente: ['unidade', 'pacote'], pendentePara: 'LOCALIZACAO' }),
    linha({ id: 'd', texto: 'qual o endereço?', decisao: 'PERGUNTAR', esperado: 'PERGUNTAR', intencoes: ['LOCALIZACAO'], pendente: ['unidade'], pendentePara: 'LOCALIZACAO' }),
  ];
  const m = calcularMetricas(linhas);
  const falhas = (chave) => m.criticas.find((c) => c.chave === chave).falhas.map((f) => f.id);
  assert.deepEqual(falhas('FONTE_ERRADA'), ['a']);
  assert.deepEqual(falhas('SEM_SUPORTE'), ['b']);
  assert.deepEqual(m.perguntasDesnecessarias.map((x) => x.id), ['c']);
});
