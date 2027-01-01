import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { achar, carregarComponente, cssFalso, elementos, moduloReal, talvez, texto, tique, type Elemento } from '../admin/teste-componente.ts';
import * as motorReal from '../../lib/porta/motor.ts';
import * as textos from '../../lib/porta/textos.ts';
import * as listaPorta from '../../lib/convites/lista-porta.ts';
import { REGRA_SUGERIDA, contar, type Regra } from '../../lib/porta/domain.ts';
import * as dominio from '../../lib/porta/domain.ts';
import type { DadosDaPorta, Estado } from '../../lib/porta/motor.ts';
import type { Chegada } from '../../lib/porta/fila.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AGORA = Date.parse('2027-01-16T18:12:00Z');
const css = { './porta.module.css': cssFalso, '@/lib/porta/textos': textos, '@/lib/porta/domain': dominio };
type Clique = { onClick: () => void };
const clicar = (e: Elemento) => (e.props as unknown as Clique).onClick();

function dadosDe(parte: Partial<DadosDaPorta> = {}, regra: Partial<Regra> = {}): DadosDaPorta {
  return { festaId: id(1), agora: new Date(AGORA).toISOString(), festa: { nome: 'Festa da Lia', data: '2027-01-16', inicio: '15:00', fim: '19:00', salao: 'Salão Jardim' },
    porta: { situacao: 'ABERTA', abre: '2027-01-16T16:00:00Z', fecha: '2027-01-17T01:00:00Z' }, pode: { marcar: true, definirRegra: false }, temConvite: true,
    regra: { situacao: 'CONFIRMADA', regra: { ...REGRA_SUGERIDA, ...regra }, revisao: 1 }, idadeTravada: false, contagem: contar([], REGRA_SUGERIDA, 3),
    itens: [{ chave: `f:${id(10)}`, nome: 'Família Castro', situacao: 'CONFIRMADA', adultos: 1, criancas: 2 }, { chave: `g:${'a'.repeat(32)}`, nome: 'Rosa Prado', situacao: 'CONFIRMADA', adultos: 1, criancas: 0 },
      { chave: `f:${id(11)}`, nome: 'Família Farias', situacao: 'SEM_RESPOSTA', adultos: 1, criancas: 1 }, { chave: `f:${id(12)}`, nome: 'Família Lopes', situacao: 'NAO_VAI', adultos: 0, criancas: 0 }],
    chegadas: [], repetidas: [], ...parte };
}
const estadoDe = (parte: Partial<Estado> = {}): Estado => ({ dados: null, erro: null, rede: 'ok', lidoEm: AGORA, desvio: 0, fila: [], espera: null, semGuarda: false, deOutraPessoa: 0, soNaMemoria: new Map(), ...parte });
const visaoDe = (dados: DadosDaPorta, estado = estadoDe({ dados })) => motorReal.montarVisao(estado, dados, id(99), AGORA);
const chegada = (parte: Partial<DadosDaPorta['chegadas'][number]>): DadosDaPorta['chegadas'][number] => ({ id: id(50), tipo: 'FAMILIA', chave: `f:${id(10)}`, nome: null, adultos: 1, criancas: 2, criancasGratis: 1, babas: 0, aniversariantes: 0, aparelho: id(99), marcadoEm: new Date(AGORA - 60_000).toISOString(), desfeita: null, ...parte });

const painelReal = () => carregarComponente('components/porta/PainelChegada.tsx', css);
function painel(alvo: Record<string, unknown>, dados = dadosDe()) {
  const c = painelReal(), m = c.modulo as unknown as typeof import('./PainelChegada.tsx'), marcadas: Chegada[] = [], visao = visaoDe(dados);
  const props = { alvo, dados, visao, inicial: m.quantosAoAbrir(alvo as never, dados, visao), impedimento: '', titulo: null, aoMarcar: (x: Chegada) => marcadas.push(x), aoFechar() {} };
  const ver = () => c.render('default', props);
  const passos = () => elementos(ver()).filter(e => e.type === m.Passo) as unknown as Array<{ props: { id: string; rotulo: string; ajuda?: string; valor: number; maximo?: number; aoMudar(v: number): void } }>;
  return { ver, passos, marcadas, mudar: (qual: string, v: number) => passos().find(p => p.props.id === qual)!.props.aoMudar(v), botao: () => texto(elementos(ver()).find(e => e.props.type === 'submit')),
    enviar: () => (achar(ver(), 'form').props.onSubmit as (e: object) => void)({ preventDefault() {} }) };
}

test('família: abre com quem falta e marca com dois toques; a criança que não paga é um terceiro toque', () => {
  const p = painel({ tipo: 'FAMILIA', chave: `f:${id(10)}` });
  assert.deepEqual(p.passos().map(x => [x.props.rotulo, x.props.valor]), [['Adultos', 1], ['Crianças', 2], ['Dessas, quantas não pagam?', 0]]);
  assert.equal(p.passos()[2].props.ajuda, 'Até 5 anos e 11 meses');
  assert.equal(p.botao(), 'Marcar 3 chegadas (3 pagam)');
  p.mudar('q-gratis', 1); assert.equal(p.botao(), 'Marcar 3 chegadas (2 pagam)'); p.enviar();
  assert.deepEqual(p.marcadas, [{ acao: 'marcar', tipo: 'FAMILIA', familiaId: id(10), adultos: 1, criancas: 2, criancasGratis: 1, babas: 0, criancaGratisMeses: 71 }]);
  p.mudar('q-criancas', 0); p.mudar('q-criancas', 2);
  assert.equal(p.passos()[2].props.valor, 0, 'a parte que não paga cai junto com as crianças');
  // Sem lugar no limite, a criança marcada como "não paga" entra como pagante no placar, e o botão diz o mesmo.
  const cheio = painel({ tipo: 'FAMILIA', chave: `f:${id(10)}` }, dadosDe({}, { limiteTipo: 'FIXO', limiteFixo: 0 })); cheio.mudar('q-gratis', 2); assert.equal(cheio.botao(), 'Marcar 3 chegadas (3 pagam)');
});

test('família: quem já chegou sai da conta do que falta; quem disse que não vem abre zerada; link geral envia o código', () => {
  const parcial = painel({ tipo: 'FAMILIA', chave: `f:${id(10)}` }, dadosDe({ chegadas: [chegada({ criancas: 1, criancasGratis: 0 })] }));
  assert.deepEqual(parcial.passos().map(x => x.props.valor).slice(0, 2), [0, 1]);
  const nao = painel({ tipo: 'FAMILIA', chave: `f:${id(12)}` });
  assert.match(texto(nao.ver()), /Respondeu que não vem/); assert.equal(nao.botao(), 'Marcar chegada'); nao.enviar(); assert.equal(nao.marcadas.length, 0, 'zero pessoas não envia');
  const geral = painel({ tipo: 'FAMILIA', chave: `g:${'a'.repeat(32)}` }); geral.enviar();
  assert.deepEqual([geral.marcadas[0].acao, (geral.marcadas[0] as { codigo?: string }).codigo], ['marcar', 'a'.repeat(32)]);
});

test('regra manda nas perguntas: toda criança paga não pergunta; babá que não paga pergunta e desconta', () => {
  const toda = painel({ tipo: 'FAMILIA', chave: `f:${id(10)}` }, dadosDe({}, { criancaGratisMeses: null }));
  assert.equal(toda.passos().length, 2); toda.enviar(); assert.deepEqual([(toda.marcadas[0] as { criancaGratisMeses: unknown }).criancaGratisMeses, (toda.marcadas[0] as { criancasGratis: number }).criancasGratis], [null, 0]);
  const baba = painel({ tipo: 'FAMILIA', chave: `f:${id(10)}` }, dadosDe({}, { babaPaga: false }));
  baba.mudar('q-babas', 1); assert.equal(baba.botao(), 'Marcar 3 chegadas (2 pagam)');
});

test('sem convite: um adulto e o nome buscado; uma letra só não envia; aniversariante, pais e irmãos têm passos próprios', () => {
  const s = painel({ tipo: 'SEM_CONVITE', nome: 'Rosa' }); s.enviar();
  assert.deepEqual([s.marcadas[0].tipo, (s.marcadas[0] as { nome: string }).nome, s.marcadas[0].adultos], ['SEM_CONVITE', 'Rosa', 1]);
  assert.match(texto(s.ver()), /Não escreva nome de criança/);
  const curto = painel({ tipo: 'SEM_CONVITE', nome: 'R' }); curto.enviar(); assert.equal(curto.marcadas.length, 0);
  const casa = painel({ tipo: 'CASA' });
  assert.deepEqual(casa.passos().map(x => [x.props.rotulo, x.props.valor]), [['Aniversariante', 1], ['Pais e outros adultos', 0], ['Irmãos', 0]]);
  casa.enviar(); assert.deepEqual(casa.marcadas, [{ acao: 'marcar', tipo: 'CASA', adultos: 0, criancas: 0, aniversariantes: 1 }]);
});

test('passo: no limite o botão continua no foco e não muda o número', () => {
  const c = painelReal(), valores: number[] = [];
  const ver = (valor: number) => c.render('Passo', { id: 'x', rotulo: 'Adultos', valor, maximo: 2, aoMudar: (v: number) => valores.push(v) });
  const menos = achar(ver(0), 'button', 'Diminuir: Adultos'); assert.deepEqual([menos.props['aria-disabled'], menos.props.disabled], [true, undefined]); clicar(menos);
  clicar(achar(ver(2), 'button', 'Aumentar: Adultos')); assert.deepEqual(valores, []);
  clicar(achar(ver(1), 'button', 'Aumentar: Adultos')); assert.deepEqual(valores, [2]);
});

test('marcas: desfazer na hora é um toque; fora dela pede um dos três motivos; desfeita mostra o motivo', () => {
  const c = painelReal(), m = c.modulo as unknown as typeof import('./PainelChegada.tsx'), feitos: unknown[] = [];
  const dados = dadosDe({ chegadas: [chegada({}), chegada({ id: id(51), desfeita: { em: '', motivo: 'FAMILIA_ERRADA' } })] });
  const ver = (motivo: boolean, pode = true) => c.render('Marcas', { marcas: visaoDe(dados).marcas, podeDesfazer: pode, precisaDeMotivo: () => motivo, aoDesfazer: (x: { id: string }, y: unknown) => feitos.push([x.id, y]) });
  assert.match(texto(ver(false)), /1 adulto e 2 crianças.*15:11, este aparelho, 1 não paga.*Desfeito: família errada/);
  assert.equal(elementos(ver(false, false)).filter(e => e.type === 'button').length, 0);
  const botao = () => elementos(ver(true)).find(e => /^Desfazer/.test(String(e.props['aria-label'])))!;
  clicar(elementos(ver(false)).find(e => /^Desfazer/.test(String(e.props['aria-label'])))!); assert.deepEqual(feitos, [[id(50), null]]);
  clicar(botao()); const motivos = elementos(ver(true)).find(e => e.type === m.Motivos)!;
  assert.deepEqual(elementos(c.render('Motivos', { nome: 'x', aoEscolher() {} })).filter(e => e.type === 'button').map(e => texto(e)), ['Contei errado', 'Família errada', 'Marcação repetida']);
  (motivos.props.aoEscolher as (x: string) => void)('CONTEI_ERRADO'); assert.deepEqual(feitos[1], [id(50), 'CONTEI_ERRADO']);
});

// ---- Tela da porta ----
function tela(parte: Partial<Estado> = {}, dados = dadosDe()) {
  const chamadas: unknown[][] = [], anota = (nome: string) => (...a: unknown[]) => { chamadas.push([nome, ...a]); return id(70); };
  const estado = estadoDe({ dados, ...parte });
  const motor = { aparelho: id(99), estado: () => estado, assinar: () => () => undefined, atualizar: anota('atualizar'), marcar: anota('marcar'), corrigir: anota('corrigir'), desfazer: anota('desfazer'), descartar: anota('descartar'), precisaDeMotivo: () => false, confirmarRegra: async () => ({ ok: true, erro: '' }) };
  const Link = function Link() { return null; }, painelMod = painelReal().modulo, Formulario = function Formulario() { return null; };
  const c = carregarComponente('components/porta/PortaFesta.tsx', { ...css, 'next/link': { default: Link }, '@/components/admin/tela-inteira': { useTelaInteira() {} }, '@/lib/convites/lista-porta': listaPorta, '@/lib/http/retorno-login': { loginDestaPagina: () => '/admin/login?voltar=x' },
    '@/components/JanelaConfirmacao': { dialogo: { confirmar: async (...a: unknown[]) => { chamadas.push(['confirmar', ...a]); return false; } } }, './pedidos': {}, '@/lib/porta/motor': motorReal, './FormularioRegra': { default: Formulario, regraCompleta: () => true }, './PainelChegada': painelMod });
  const m = c.modulo as unknown as typeof import('./PortaFesta.tsx');
  const g = globalThis as unknown as Record<string, unknown>; g.document ??= { activeElement: null, getElementById: () => null, addEventListener() {}, removeEventListener() {} };
  g.window ??= { setTimeout: () => 0, setInterval: () => 0, addEventListener() {}, removeEventListener() {} };
  const relogio = Date.now; Date.now = () => AGORA; const ver = () => { try { Date.now = () => AGORA; return c.render('Porta', { festaId: id(1), motor }); } finally { Date.now = relogio; } };
  Date.now = relogio;
  /** Texto da tela com os blocos desta página abertos. */
  const abrirBlocos = (no: unknown): string => elementos(no).filter(e => typeof e.type === 'function' && e.type !== Link && [m.Placar, m.Lista, m.Atencao].includes(e.type as never)).map(e => texto((e.type as (p: object) => unknown)(e.props))).join(' | ') + texto(no);
  return { ver, m, c, chamadas, painelMod, Link, tudo: () => abrirBlocos(ver()) };
}

test('porta: contagem, lista e "Tudo enviado"; nenhum valor em dinheiro na tela', () => {
  const t = tela(); const s = t.tudo();
  assert.match(s, /0 de 3 pagantes/); assert.match(s, /3famílias faltam/); assert.match(s, /Festa da Lia.*Sábado, 16\/01, 15h às 19h, Salão Jardim/);
  assert.doesNotMatch(s, /R\$|preço|valor/i);
  for (const f of ['PortaFesta.tsx', 'PainelChegada.tsx', 'FormularioRegra.tsx', 'QuemNaoPaga.tsx']) assert.doesNotMatch(readFileSync(`components/porta/${f}`, 'utf8'), /R\$|centavos|currency/i, f);
});

test('passou do contratado: aviso claro e a marcação continua aberta', () => {
  const dados = dadosDe({ chegadas: [chegada({ adultos: 5, criancas: 0, criancasGratis: 0 })] }), t = tela({}, dados);
  assert.match(t.tudo(), /5 de 3 pagantes.*2 pagantes a mais que o contratado\. Continue recebendo e avise a Gestão/);
  assert.equal(t.m.impedimentoDe(dados, visaoDe(dados)), '');
});

test('sem internet: diz de quando é o total dos outros e quantas faltam enviar; sessão vencida leva de volta à porta', () => {
  const comando: Chegada = { acao: 'marcar', tipo: 'CASA', adultos: 1, criancas: 0, aniversariantes: 1 };
  const fila = [{ id: id(60), aparelho: id(99), em: AGORA, comando, situacao: 'ESPERA' as const, tentada: false, erro: null, versao: 0 }];
  const t = tela({ rede: 'sem-internet', fila });
  const rede = elementos(t.ver()).find(e => typeof e.type === 'function' && (e.type as { name: string }).name === 'Rede')!;
  assert.equal(texto((rede.type as (p: object) => unknown)(rede.props)), 'Sem internet: 1 a enviar');
  assert.match(t.tudo(), /Pode continuar marcando\. O total dos outros aparelhos é o das 15:12\. Não feche esta página/);
  const s = tela({ rede: 'sessao', fila, dados: null, erro: { codigo: null, texto: 'Sua entrada venceu.' } }); assert.equal(achar(s.ver(), 'a', 'Entrar de novo').props.href, '/admin/login?voltar=x');
  assert.match(texto(s.ver()), /1 marcação ainda não foi enviada e continua guardada neste aparelho/);
  assert.match(texto(tela({ dados: null, fila, semGuarda: true, soNaMemoria: new Map([[id(60), null]]), rede: 'sessao', erro: { codigo: null, texto: 'x' } }).ver()), /1 marcação ainda não foi concluída e este navegador não guardou\. Anote/);
  const d = tela({ dados: null, fila, erro: { codigo: 'PORTA_DESLIGADA', texto: 'Desligada.' } }).ver();
  assert.equal(achar(d, 'a', 'Abrir a lista da porta').props.href, `/admin/festas/${id(1)}/porta`); assert.equal(talvez(d, 'input', ''), undefined);
  assert.match(tela({ deOutraPessoa: 2, semGuarda: true }).tudo(), /não guarda as marcações.*2 marcações feitas neste aparelho com outro login/);
});

test('impedimentos: sem permissão, antes, depois, sem data e regra pendente, cada um com a saída', () => {
  const { m } = tela(), diz = (parte: Partial<DadosDaPorta>) => { const d = dadosDe(parte); return m.impedimentoDe(d, visaoDe(d)); };
  assert.match(diz({ pode: { marcar: false, definirRegra: false } }), /só permite ver/);
  assert.equal(diz({ porta: { situacao: 'ANTES', abre: '2027-01-16T20:00:00Z', fecha: '2027-01-17T01:00:00Z' } }), 'A porta abre em 16/01, às 17:00.');
  assert.match(diz({ porta: { situacao: 'ENCERRADA', abre: '2027-01-15T20:00:00Z', fecha: '2027-01-15T21:00:00Z' } }), /já fechou/);
  assert.match(diz({ porta: { situacao: 'SEM_DATA', abre: null, fecha: null } }), /sem data/);
  const pendente = { ...dadosDe().regra, situacao: 'PENDENTE' as const };
  assert.match(diz({ regra: pendente }), /A Gestão precisa confirmar/); assert.match(diz({ regra: pendente, pode: { marcar: true, definirRegra: true } }), /Confirme quem não paga/);
  assert.equal(talvez(tela({}, dadosDe({ regra: pendente })).ver(), 'button', 'Conferir quem não paga'), undefined);
  assert.ok(talvez(tela({}, dadosDe({ regra: pendente, pode: { marcar: true, definirRegra: true } })).ver(), 'button', 'Conferir quem não paga'));
});

test('lista: filtros, busca sem acento e a saída "sem convite" com o nome buscado', () => {
  const { m, c } = tela(), dados = dadosDe({ chegadas: [chegada({ criancas: 1, criancasGratis: 0 })] }), abertos: unknown[] = [];
  const ver = (filtro: string, busca = '') => c.render('Lista', { dados, visao: visaoDe(dados), busca, filtro, aberta: null, aoAbrir: (a: unknown) => abertos.push(a) });
  assert.ok(m.Lista);
  const nomes = (no: unknown) => elementos(no).filter(e => e.type === 'strong').map(e => texto(e));
  assert.deepEqual(nomes(ver('FALTAM')), ['Aniversariante, pais e irmãos', 'Rosa Prado', 'Família Farias']);
  assert.deepEqual(nomes(ver('JA')), ['Família Castro']); assert.match(texto(ver('JA')), /2 de 3/);
  assert.equal(nomes(ver('TODAS')).length, 5); assert.deepEqual(nomes(ver('FALTAM', 'familia cas')), ['Família Castro'], 'a busca ignora o filtro');
  clicar(achar(ver('FALTAM', ' Zélia '), 'button', 'Marcar como sem convite')); assert.deepEqual(abertos, [{ tipo: 'SEM_CONVITE', nome: 'Zélia' }]);
});

test('repetida em dois aparelhos: avisa na linha, no filtro e no painel, e some ao desfazer mesmo sem enviar', () => {
  const farias = `f:${id(11)}`, dela = { chave: farias, adultos: 1, criancas: 1, criancasGratis: 0 };
  const dados = dadosDe({ chegadas: [chegada({ ...dela }), chegada({ ...dela, id: id(51), aparelho: id(98) })] });
  const { c } = tela(), linhas = (d: DadosDaPorta, e = estadoDe({ dados: d })) => c.render('Lista', { dados: d, visao: visaoDe(d, e), busca: '', filtro: 'JA', aberta: null, aoAbrir() {} });
  const selo = (no: unknown) => elementos(no).filter(e => e.type === 'span' && /chegaram/.test(texto(e)) && !elementos(e).some(x => x.type === 'strong')).map(e => String(e.props.className)).join();
  assert.match(texto(linhas(dados)), /Marcada em dois aparelhos\. Confira\..*4 chegaram/); assert.match(selo(linhas(dados)), /atencao/);
  const t = tela({}, dados); assert.match(texto(t.ver()), /Já chegaram 1 a conferir/); assert.doesNotMatch(texto(t.ver()), /Faltam chegar 1 a conferir/);
  assert.match(texto(painel({ tipo: 'FAMILIA', chave: farias }, dados).ver()), /marcada em dois aparelhos/);
  const uma = dadosDe({ chegadas: [chegada({ ...dela })] });
  assert.doesNotMatch(texto(linhas(uma)), /dois aparelhos/); assert.doesNotMatch(selo(linhas(uma)), /atencao/); assert.doesNotMatch(texto(tela({}, uma).ver()), /a conferir/);
  const item = { aparelho: id(99), em: AGORA, tentada: false, situacao: 'ESPERA' as const, erro: null, versao: 0 };
  const desfez = estadoDe({ dados, fila: [{ ...item, id: id(71), comando: { acao: 'desfazer', chegadaId: id(51), motivo: null } }] });
  assert.equal(visaoDe(dados, desfez).repetidas.size, 0, 'desfeita aqui, ainda sem enviar');
  const outra = dadosDe({ chegadas: [chegada({ ...dela, aparelho: id(98) })] });
  const marcou = estadoDe({ dados: outra, fila: [{ ...item, id: id(72), comando: { acao: 'marcar', tipo: 'FAMILIA', familiaId: id(11), adultos: 1, criancas: 1, criancasGratis: 0, babas: 0, criancaGratisMeses: 71 } }] });
  assert.deepEqual([...visaoDe(outra, marcou).repetidas], [farias], 'marcada aqui, ainda sem enviar');
  assert.equal(motorReal.montarVisao({ ...marcou, dados: uma }, uma, id(97), AGORA).repetidas.size, 0, 'identificador recriado: as duas são do mesmo aparelho');
  const lida = estadoDe({ dados: uma, fila: [{ ...item, id: id(50), situacao: 'ENVIADA', comando: marcou.fila[0].comando }] });
  assert.equal(visaoDe(uma, lida).repetidas.size, 0, 'enviada e já lida conta uma vez');
  const geral = `g:${'a'.repeat(32)}`, link = { tipo: 'LINK_GERAL' as const, chave: geral, adultos: 1, criancas: 0, criancasGratis: 0 };
  assert.deepEqual([...visaoDe(dadosDe({ chegadas: [chegada({ ...link }), chegada({ ...link, id: id(51), aparelho: id(98) })] })).repetidas], [geral], 'link geral');
});

test('atenção: recusada explica e sai com um toque; idade reabre; motivo escolhe', () => {
  const { c } = tela(), chamadas: unknown[] = [];
  const base = { aparelho: id(99), em: AGORA, tentada: true }, familia: Chegada = { acao: 'marcar', tipo: 'FAMILIA', familiaId: id(10), adultos: 1, criancas: 1, criancasGratis: 0, babas: 0, criancaGratisMeses: 71 };
  const itens = [{ ...base, id: id(61), comando: familia, situacao: 'RECUSADA', erro: 'A porta fechou.' }, { ...base, id: id(62), comando: familia, situacao: 'IDADE', erro: '' }, { ...base, id: id(63), comando: { acao: 'desfazer', chegadaId: id(50), motivo: null }, situacao: 'MOTIVO', erro: '' }];
  const no = c.render('Atencao', { itens, dados: dadosDe({ chegadas: [chegada({})] }), aoCorrigir: (i: { id: string }) => chamadas.push(['corrigir', i.id]), aoMotivo: (...a: unknown[]) => chamadas.push(a), aoTirar: (i: string) => chamadas.push(['tirar', i]) });
  assert.match(texto(no), /Família Castro, 1 adulto e 1 criança\. Não entrou na conta\. A porta fechou\./);
  clicar(achar(no, 'button', 'Tirar da lista: Família Castro')); clicar(achar(no, 'button', 'Conferir as crianças'));
  (elementos(no).find(e => typeof e.type === 'function')!.props.aoEscolher as (m: string) => void)('CONTEI_ERRADO');
  assert.deepEqual(chamadas, [['tirar', id(61)], ['corrigir', id(62)], [id(50), 'CONTEI_ERRADO']]);
});

// ---- Quem não paga ----
function config(respostas: Array<{ status?: number; corpo: unknown }>) {
  const pedidos: Array<Record<string, unknown> | null> = [];
  const c = carregarComponente('components/porta/QuemNaoPaga.tsx', { ...css, '@/components/admin/VoltarConfiguracoes': { VoltarConfiguracoes: function V() { return null; } }, './FormularioRegra': moduloReal('components/porta/FormularioRegra.tsx', css),
    '@/lib/http/admin-fetch': { adminFetch: async (_u: string, i: RequestInit) => { pedidos.push(i.body ? JSON.parse(String(i.body)) : null); const r = respostas.shift()!; return { ok: (r.status ?? 200) < 400, json: async () => r.corpo }; } } });
  const ver = () => c.render('default');
  return { pedidos, ver, abrir: async () => { ver(); c.efeitos(); await tique(); await tique(); return ver(); }, form: () => elementos(ver()).find(e => typeof e.type === 'function' && 'aoMudar' in e.props)! };
}
const ok = (parte: object = {}) => ({ corpo: { ok: true, data: { regra: REGRA_SUGERIDA, revisao: 0, salva: false, podeEditar: true, ...parte } } });

test('Configurações: mostra a sugestão, salva com a revisão vista e avisa; número fixo vazio não salva', async () => {
  const t = config([ok(), ok({ regra: { ...REGRA_SUGERIDA, limiteTipo: 'FIXO', limiteFixo: 12 }, revisao: 1, salva: true })]);
  assert.match(texto(await t.abrir()), /sugestão\. Ela só vale depois que você salvar/);
  const mudar = (r: Regra) => (t.form().props.aoMudar as (r: Regra) => void)(r);
  mudar({ ...REGRA_SUGERIDA, limiteTipo: 'FIXO', limiteFixo: null }); assert.equal(achar(t.ver(), 'button', 'Salvar regra').props.disabled, true);
  mudar({ ...REGRA_SUGERIDA, limiteTipo: 'FIXO', limiteFixo: 12 }); clicar(achar(t.ver(), 'button', 'Salvar regra')); await tique(); await tique();
  assert.deepEqual(t.pedidos[1], { ...REGRA_SUGERIDA, limiteTipo: 'FIXO', limiteFixo: 12, revisao: 0 });
  assert.match(texto(t.ver()), /Regra salva\./); assert.doesNotMatch(texto(t.ver()), /sugestão/);
});

test('Configurações: Equipe só vê; erro do servidor aparece e a escolha continua na tela', async () => {
  const equipe = config([ok({ podeEditar: false, salva: true })]); const no = await equipe.abrir();
  assert.equal(talvez(no, 'button', 'Salvar regra'), undefined); assert.equal(equipe.form().props.bloqueado, true);
  const t = config([ok(), { status: 409, corpo: { ok: false, erro: 'Outra pessoa mudou a regra.' } }]); await t.abrir();
  (t.form().props.aoMudar as (r: Regra) => void)({ ...REGRA_SUGERIDA, babaPaga: false }); clicar(achar(t.ver(), 'button', 'Salvar regra')); await tique(); await tique();
  assert.match(texto(t.ver()), /Outra pessoa mudou a regra/); assert.equal((t.form().props.regra as Regra).babaPaga, false);
});

test('formulário: idade travada explica; toda criança paga esconde o limite; idade fora da lista continua escolhida', () => {
  const c = carregarComponente('components/porta/FormularioRegra.tsx', css), mudancas: Regra[] = [];
  const ver = (regra: Partial<Regra>, extra = {}) => c.render('default', { regra: { ...REGRA_SUGERIDA, ...regra }, aoMudar: (r: Regra) => mudancas.push(r), ...extra });
  const campos = (no: unknown) => elementos(no).filter(e => e.type === 'select');
  const travada = ver({}, { idadeTravada: true }); assert.equal(campos(travada)[0].props.disabled, true); assert.match(texto(travada), /já há crianças marcadas/);
  assert.equal(campos(ver({ criancaGratisMeses: null })).length, 4); assert.equal(campos(ver({})).length, 5);
  assert.match(texto(ver({ criancaGratisMeses: 95 })), /7 anos e 11 meses/);
  (campos(ver({}))[1].props.onChange as (e: object) => void)({ target: { value: 'FIXO' } }); assert.deepEqual([mudancas[0].limiteTipo, mudancas[0].limiteFixo], ['FIXO', 15]);
  (campos(ver({ limiteTipo: 'FIXO', limiteFixo: 15 }))[1].props.onChange as (e: object) => void)({ target: { value: 'SEM_LIMITE' } }); assert.equal(mudancas[1].limiteFixo, null);
});

test('chave desligada: a lista de hoje, o atalho antigo, sem cartão e sem página de configuração', () => {
  const pagina = readFileSync('app/admin/festas/[festaId]/porta/page.tsx', 'utf8');
  assert.match(pagina, /if \(!portaLigada\(\) \|\| .*=== 'lista'\) return <ListaPorta key=\{festaId\} festaId=\{festaId\} \/>;/);
  assert.match(readFileSync('components/festas/FestaConsole.tsx', 'utf8'), /\(convitesEnabled\|\|portaEnabled\)&&!leitura&&<Link .*\{portaEnabled\?'Porta da festa':'Lista da porta'\}/);
  assert.match(readFileSync('app/admin/configuracoes/page.tsx', 'utf8'), /<HubConfiguracoes porta=\{portaLigada\(\)\} \/>/);
  assert.match(readFileSync('app/admin/configuracoes/porta/page.tsx', 'utf8'), /if \(!portaLigada\(\)\) notFound\(\);/);
});

test('sair da porta: com marcação que o navegador não guardou, avisa que ela se perde, com ou sem internet', async () => {
  const comando: Chegada = { acao: 'marcar', tipo: 'CASA', adultos: 1, criancas: 0, aniversariantes: 1 };
  const item = (n: number, situacao: 'ESPERA' | 'IDADE' | 'RECUSADA') => ({ id: id(n), aparelho: id(99), em: AGORA, comando, situacao, tentada: false, erro: null, versao: 0 });
  const sair = (parte: Partial<Estado>) => {
    const t = tela(parte), link = elementos(t.ver()).find(e => e.type === t.Link && /Sair da porta/.test(texto(e)))!; let segurou = false;
    (link.props.onClick as unknown as (e: object) => void)({ preventDefault() { segurou = true; }, currentTarget: { href: 'x' } });
    return [segurou, String(t.chamadas.find(c => c[0] === 'confirmar')?.[2] ?? '')] as const;
  };
  assert.deepEqual(sair({}), [false, '']);
  assert.deepEqual(sair({ semGuarda: true, fila: [item(60, 'ESPERA')] }), [false, ''], 'a falha foi em outra marcação, já enviada');
  for (const rede of ['ok', 'sem-internet'] as const) {
    const [segurou, aviso] = sair({ rede, semGuarda: true, fila: [item(60, 'ESPERA'), item(61, 'IDADE'), item(62, 'RECUSADA')], soNaMemoria: new Map([[id(60), null], [id(61), null], [id(62), null]]) });
    assert.equal(segurou, true); assert.match(aviso, /^2 marcações ainda não foram concluídas e este navegador não guardou\. Se você sair agora, elas se perdem/); assert.doesNotMatch(aviso, /continua guardado/);
  }
  assert.match(sair({ rede: 'sem-internet', fila: [item(60, 'ESPERA')] })[1], /continua guardado neste aparelho/);
});
