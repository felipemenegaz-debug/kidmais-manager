import assert from 'node:assert/strict';
import test from 'node:test';
import { chaveDoLimite, marcarAvisoLimite, mensagemAvisoLimite, nivelCruzado } from './aviso-limite.ts';
import { lerSinalSilencio, paradaSoPeloLimiteDe, silencioDoWallE, voltaNaVirada, type CausaSilencio, type ContextoSilencio, type SinalSilencio } from './silencio.ts';
import { periodoDeSilencio } from './silencio-celular.ts';
import { diaFalado, mesDoInstante, preverMes, viradaDoMes } from './uso-mes.ts';
import { MOTIVOS_PASSAGEM } from './walle/tipos.ts';

// F2 do Wall-e no Essencial (29/12/2026): previsão, motivo do silêncio e e-mail do limite. Funções puras, sem rede.
const em = (dia: string, hora = '12:00') => new Date(`${dia}T${hora}:00-03:00`);

test('previsão: ritmo do mês em São Paulo; sem base não inventa', () => {
  const uso = (usadas: number, mes = '2027-03') => ({ mes, usadas, limite: 1000 });
  assert.deepEqual(preverMes(uso(812), em('2027-03-24')), { tipo: 'ACABA', dia: '2027-03-29' });
  assert.deepEqual(preverMes(uso(300), em('2027-03-16')), { tipo: 'CABE', total: 600 });
  assert.equal(preverMes(uso(300), em('2027-03-03')), null, 'menos de 3 dias');
  assert.equal(preverMes(uso(29), em('2027-03-20')), null, 'pouco uso');
  assert.equal(preverMes(uso(1000), em('2027-03-20')), null, 'já atingido');
  assert.equal(preverMes(uso(300, '2027-02'), em('2027-03-20')), null, 'mês virou depois da leitura');
  assert.equal(viradaDoMes('2026-12'), '2027-01-01');
  assert.equal(viradaDoMes('2027-09'), '2027-10-01');
  assert.equal(diaFalado('2027-04-01'), '1º de abril');
  assert.equal(diaFalado('2027-03-28'), '28 de março');
  assert.equal(mesDoInstante('2027-04-01T02:30:00Z'), '2027-03', 'ainda é março em São Paulo');
});

const ctx = (extra: Partial<ContextoSilencio> = {}): ContextoSilencio => ({ ligado: true, uso: { mes: '2027-03', limite: 1000, estado: 'NORMAL' }, audioNoPlano: true, agora: em('2027-03-20'), ...extra });
const sinal = (extra: Partial<SinalSilencio> = {}): SinalSilencio => ({ motivos: [], origem: null, limite: null, causa: null, pausaPedida: false, respostaVencida: false, ...extra });
const c = (estado: string, silencio: SinalSilencio | null = sinal(), nao_contatar = false) => ({ estado, nao_contatar, silencio });
const frase = (r: ReturnType<typeof silencioDoWallE>) => r ? `${r.motivo} ${r.detalhe}` : null;

test('silêncio: toda conversa parada tem motivo; a que o Wall-e atende e a encerrada não têm', () => {
  assert.equal(silencioDoWallE(c('IA'), ctx()), null);
  assert.equal(silencioDoWallE(c('ENCERRADA'), ctx()), null);
  for (const m of MOTIVOS_PASSAGEM) {
    const r = silencioDoWallE(c('AGUARDANDO_HUMANO', sinal({ motivos: [m] })), ctx());
    assert.ok(r?.motivo && r.detalhe, m);
    assert.doesNotMatch(frase(r)!, /undefined|null|[A-Z]{2,}_/, m);
  }
  assert.match(frase(silencioDoWallE(c('AGUARDANDO_HUMANO'), ctx()))!, /passou esta conversa para a equipe/, 'sem código: texto genérico');
  assert.match(frase(silencioDoWallE(c('AGUARDANDO_HUMANO', null), ctx()))!, /passou esta conversa/, 'dado antigo sem o campo');
  assert.match(frase(silencioDoWallE(c('HUMANO', sinal({ motivos: ['NEGOCIACAO'] })), ctx()))!, /A equipe assumiu/);
  assert.match(frase(silencioDoWallE(c('IA', sinal(), true), ctx()))!, /pediu para não receber mensagens/);
  assert.match(frase(silencioDoWallE(c('HUMANO', sinal({ pausaPedida: true })), ctx()))!, /Pediu uma pausa/);
  assert.match(frase(silencioDoWallE(c('IA'), ctx({ ligado: false })))!, /está desligado/);
});

test('silêncio: limite do mês, do dia, áudio e origem', () => {
  const atingido = { mes: '2027-03', limite: 1000, estado: 'ATINGIDO' as const };
  assert.equal(frase(silencioDoWallE(c('IA'), ctx({ uso: atingido }))), 'Limite de 1.000 mensagens do mês atingido. O Wall-e volta em 1º de abril.');
  const parada = (limite: SinalSilencio['limite']) => c('AGUARDANDO_HUMANO', sinal({ motivos: ['LIMITE_MENSAL'], limite }));
  const marco = parada({ causa: 'MES_ATINGIDO', total: 1000, mes: '2027-03' }), abril = (estado: 'NORMAL' | 'ATINGIDO') => ({ agora: em('2027-04-02'), uso: { ...atingido, mes: '2027-04', estado } });
  assert.match(frase(silencioDoWallE(marco, ctx({ uso: atingido })))!, /^Limite de 1\.000 mensagens do mês atingido\. Nada foi enviado à família\. O Wall-e volta em 1º de abril, quando a família escrever de novo\.$/);
  assert.equal(frase(silencioDoWallE(marco, ctx(abril('NORMAL')))), 'Parou pelo limite de mensagens de março. O Wall-e já voltou. Ele responde aqui quando a família escrever de novo.');
  assert.match(frase(silencioDoWallE(marco, ctx(abril('ATINGIDO'))))!, /de março\. O limite deste mês também acabou\. O Wall-e volta em 1º de maio/, 'mês novo também esgotado');
  assert.match(frase(silencioDoWallE(marco, ctx({ ...abril('NORMAL'), ligado: false })))!, /de março\. O Wall-e está desligado agora/);
  for (const r of [silencioDoWallE(marco, ctx({ ...abril('NORMAL'), uso: null })), silencioDoWallE(parada(null), ctx(abril('NORMAL'))), silencioDoWallE(parada({ causa: 'SEM_CONTAGEM', total: null, mes: null }), ctx())])
    assert.doesNotMatch(frase(r)!, /já voltou|volta em|atingido/, 'sem certeza não anuncia volta nem pausa da empresa');
  assert.match(frase(silencioDoWallE(parada({ causa: 'SEM_VAGA', total: 1000, mes: '2027-03' }), ctx()))!, /não cabia nas mensagens que restavam no mês\. O Wall-e volta em 1º de abril, quando a família escrever de novo\. Para voltar antes, devolva a conversa/);
  const diario = (total: number | null) => frase(silencioDoWallE(c('AGUARDANDO_HUMANO', sinal({ motivos: ['LIMITE_DIARIO'], limite: total ? { causa: 'DIARIO', total, mes: null } : null })), ctx()))!;
  assert.match(diario(20), /limite de 20 respostas automáticas em 24 horas/);
  assert.match(diario(null), /limite de respostas automáticas em 24 horas/, 'passagem antiga não inventa o número');
  const sem = (origem: SinalSilencio['origem']) => c('AGUARDANDO_HUMANO', sinal({ motivos: ['SEM_RESPOSTA_AUTOMATICA'], origem }));
  assert.match(frase(silencioDoWallE(sem('AUDIO_NAO_TRANSCRITO'), ctx({ audioNoPlano: false })))!, /No seu plano, o Wall-e lê só texto/);
  for (const audioNoPlano of [true, null]) assert.doesNotMatch(frase(silencioDoWallE(sem('AUDIO_NAO_TRANSCRITO'), ctx({ audioNoPlano })))!, /No seu plano/, 'só culpa o plano quando é o plano');
  assert.match(frase(silencioDoWallE(sem('ENTRADA_VENCIDA'), ctx()))!, /demorou a chegar/);
  assert.match(frase(silencioDoWallE(sem('AUTOMACAO_DESLIGADA'), ctx()))!, /estava desligado/);
  assert.match(frase(silencioDoWallE(sem(null), ctx()))!, /demorou a chegar ou o Wall-e estava desligado/, 'passagem antiga, sem origem');
});

test('silêncio: causa gravada na entrada da fila e leitura que só aceita códigos conhecidos', () => {
  const causas: CausaSilencio[] = ['DESLIGADO_AO_CHEGAR', 'SEM_TEXTO', 'JA_COM_A_EQUIPE', 'SEM_RESPOSTA_CADASTRADA', 'DADO_SENSIVEL', 'SEM_INTERPRETACAO', 'FALHA_AO_RESPONDER', 'RESPOSTA_REVOGADA', 'ARQUIVO_INDISPONIVEL', 'ENVIO_FALHOU', 'ENVIO_INCERTO', 'SEM_CONTAGEM'];
  for (const causa of causas) assert.doesNotMatch(frase(silencioDoWallE(c('AGUARDANDO_HUMANO', sinal({ causa })), ctx()))!, /passou esta conversa|undefined/, causa);
  assert.match(frase(silencioDoWallE(c('IA', sinal({ respostaVencida: true })), ctx()))!, /prazo acabou antes de o Wall-e enviar a resposta completa/);
  assert.match(frase(silencioDoWallE(c('IA', sinal({ respostaVencida: true })), ctx({ ligado: false })))!, /desligado/);
  assert.match(frase(silencioDoWallE(c('AGUARDANDO_HUMANO', sinal({ causa: 'ENVIO_INCERTO', motivos: ['NEGOCIACAO'] })), ctx()))!, /desconto/, 'o motivo da passagem vale antes');
  const ler = (x: object) => lerSinalSilencio({ motivos: null, origem: null, limite: null, causa: null, pausa: null, vencida: null, ...x });
  assert.deepEqual(ler({ motivos: ['X', 'LIMITE_MENSAL'], limite: { causa: 'SEM_VAGA', total: 1000, mes: '2027-03', texto: 'família' }, causa: 'toString' }), { motivos: ['LIMITE_MENSAL'], origem: null, limite: { causa: 'SEM_VAGA', total: 1000, mes: '2027-03' }, causa: null, pausaPedida: false, respostaVencida: false });
  assert.equal(ler({ motivos: ['NEGOCIACAO'], limite: { causa: 'DIARIO', total: 9 }, origem: 'ENTRADA_VENCIDA' }).limite, null, 'dado de uma passagem anterior não vale');
  assert.equal(ler({ motivos: ['NEGOCIACAO'], origem: 'ENTRADA_VENCIDA' }).origem, null);
});

test('marca do e-mail: usa o mês e o total da própria reserva; falha dela não sai do SAVEPOINT', async () => {
  const sqls: { sql: string; v: unknown[] }[] = [];
  const tx = (falha = false) => ({ query: async (sql: string, v: unknown[] = []) => { sqls.push({ sql, v }); if (falha && /^UPDATE/.test(sql)) throw Object.assign(new Error('tempo'), { code: '57014' }); return { rows: [] }; } }) as never;
  await marcarAvisoLimite(tx(), 'c', { mes: '2027-03', usadas: 800 }, 1, async () => true, em('2027-04-01', '00:00'));
  assert.deepEqual(sqls.map(x => x.sql.split(/\s/)[0]), ['SAVEPOINT', 'UPDATE', 'RELEASE'], 'o consumo não é relido');
  assert.equal(JSON.parse(sqls[1].v[2] as string).mes, '2027-03', 'cruzou em março, mesmo com o relógio já em abril');
  sqls.length = 0;
  await marcarAvisoLimite(tx(true), 'c', { mes: '2027-03', usadas: 1000 }, 1, async () => true);
  assert.equal(sqls.at(-1)?.sql, 'ROLLBACK TO SAVEPOINT aviso_limite');
  sqls.length = 0;
  await marcarAvisoLimite(tx(), 'c', { mes: '2027-03', usadas: 801 }, 1, async () => true); await marcarAvisoLimite(tx(), 'c', null, 1, async () => true);
  assert.equal(sqls.length, 0, 'sem cruzar, nada no banco');
});

test('e-mail do limite: um nível por cruzamento, texto estável e sem dado da família', () => {
  assert.equal(nivelCruzado(799, 800, 1000), 'AVISO');
  assert.equal(nivelCruzado(800, 801, 1000), null);
  assert.equal(nivelCruzado(999, 1000, 1000), 'LIMITE');
  assert.equal(nivelCruzado(1000, 1001, 1000), null);
  assert.equal(nivelCruzado(0, 3, 3), 'LIMITE', 'os dois de uma vez: só o de 100%');
  const marca = { nivel: 'AVISO' as const, mes: '2027-03', limite: 1000, aviso: 800, acaba: '2027-03-28' };
  const m = (x: Parameters<typeof mensagemAvisoLimite>[0]['marca']) => mensagemAvisoLimite({ para: 'a@example.test', empresaNome: 'Buffet <A> & B', marca: x, link: 'https://painel.exemplo.test/admin/atendimento/resultado', idempotencia: 'k' });
  assert.match(m(marca).texto, /chegou a 800 das 1\.000 mensagens de março[\s\S]*acabam por volta de 28 de março[\s\S]*1º de abril/);
  assert.doesNotMatch(m({ ...marca, acaba: null }).texto, /ritmo/);
  const limite = m({ ...marca, nivel: 'LIMITE' });
  assert.match(limite.texto, /pausado até 1º de abril[\s\S]*Pelo painel, a Meta pode cobrar/);
  assert.match(limite.html, /Buffet &lt;A&gt; &amp; B/);
  assert.deepEqual(m(marca), m(marca));
  const chave = chaveDoLimite('11111111-1111-1111-1111-111111111111', 'staging', marca, 'a@example.test');
  assert.match(chave, /^[A-Za-z0-9_:/-]{1,200}$/);
  assert.doesNotMatch(chave, /example/);
});

test('silêncio: a equipe respondeu pelo celular (F3)', () => {
  const celular = periodoDeSilencio('2027-03-10T18:30:00-03:00', 7, em('2027-03-12'))!;
  assert.equal(celular.ate, '2027-03-17T21:30:00.000Z');
  assert.equal(periodoDeSilencio('2027-03-10T18:30:00-03:00', 7, em('2027-03-17', '18:30')), null, 'no instante do fim já acabou');
  assert.equal(periodoDeSilencio(null, 7, em('2027-03-12')), null);
  const r = silencioDoWallE(c('IA', sinal({ celular })), ctx({ agora: em('2027-03-12') }));
  assert.equal(frase(r), 'A equipe respondeu pelo celular em 10/03. O Wall-e volta em 17/03, às 18:30, se a equipe não escrever de novo pelo celular.');
  assert.equal(r?.tipo, 'CELULAR');
  assert.equal(silencioDoWallE(c('IA', sinal({ celular })), ctx({ agora: em('2027-03-18') })), null, 'tela aberta depois do prazo');
  assert.match(frase(silencioDoWallE(c('IA', sinal({ celular })), ctx({ agora: em('2027-03-12'), ligado: false })))!, /desligado/);
  assert.match(frase(silencioDoWallE(c('HUMANO', sinal({ celular })), ctx({ agora: em('2027-03-12') })))!, /A equipe assumiu/);
});

test('limite do mês com resposta pelo celular ou outro motivo: a tela não promete a volta errada (r1)', () => {
  const l = { causa: 'MES_ATINGIDO' as const, total: 1000, mes: '2027-03' }, celular = periodoDeSilencio('2027-03-30T18:30:00-03:00', 7, em('2027-04-02'))!;
  const ver = (extra: Partial<SinalSilencio>, x: Partial<ContextoSilencio>) => frase(silencioDoWallE(c('AGUARDANDO_HUMANO', sinal({ motivos: ['LIMITE_MENSAL'], limite: l, ...extra })), ctx(x)))!;
  const abril = { agora: em('2027-04-02'), uso: { mes: '2027-04', limite: 1000, estado: 'NORMAL' as const } };
  assert.match(ver({ celular }, abril), /de março\. A equipe também respondeu pelo celular em 30\/03\. O Wall-e volta em 06\/04, às 18:30, quando a família escrever de novo\. Para voltar antes/);
  assert.doesNotMatch(ver({ celular }, abril), /já voltou/);
  assert.match(ver({ celular }, { agora: em('2027-04-07'), uso: abril.uso }), /já voltou/, 'silêncio acabou');
  const marco = { agora: em('2027-03-31'), uso: { mes: '2027-03', limite: 1000, estado: 'ATINGIDO' as const } };
  assert.match(ver({ celular }, marco), /volta em 06\/04/, 'o silêncio acaba depois da virada');
  assert.match(ver({ celular: periodoDeSilencio('2027-03-10T10:00:00-03:00', 1, em('2027-03-10'))! }, { ...marco, agora: em('2027-03-10', '11:00') }), /volta em 1º de abril/, 'a virada é depois do silêncio');
  for (const x of [abril, marco]) assert.match(ver({ motivos: ['LIMITE_MENSAL', 'NEGOCIACAO'] }, x), /só volta a esta conversa se você devolver/);
});

test('virada: só volta quem parou apenas pelo limite de um mês anterior (F3)', () => {
  const l = { causa: 'MES_ATINGIDO', total: 1000, mes: '2027-03' };
  assert.equal(paradaSoPeloLimiteDe(['LIMITE_MENSAL'], l, '2027-04'), true);
  assert.equal(paradaSoPeloLimiteDe(['LIMITE_MENSAL'], { ...l, causa: 'SEM_VAGA' }, '2027-04'), true);
  assert.equal(paradaSoPeloLimiteDe(['LIMITE_MENSAL'], l, '2027-03'), false);
  // Escrita às 23h59 de 31/03 e entregue em abril não traz o Wall-e; a de 00h01 traz (São Paulo).
  assert.equal(voltaNaVirada(['LIMITE_MENSAL'], l, '2027-04', '2027-04-01T02:59:00Z'), false);
  assert.equal(voltaNaVirada(['LIMITE_MENSAL'], l, '2027-04', '2027-04-01T03:01:00Z'), true);
  assert.equal(voltaNaVirada(['LIMITE_MENSAL', 'NEGOCIACAO'], l, '2027-04', '2027-04-01T03:01:00Z'), false);
  assert.equal(paradaSoPeloLimiteDe(['LIMITE_MENSAL', 'NEGOCIACAO'], l, '2027-04'), false);
  assert.equal(paradaSoPeloLimiteDe(['LIMITE_DIARIO'], { causa: 'DIARIO', total: 20, mes: null }, '2027-04'), false);
  for (const x of [null, { causa: 'SEM_CONTAGEM', total: null, mes: null }]) assert.equal(paradaSoPeloLimiteDe(['LIMITE_MENSAL'], x, '2027-04'), false);
});
