import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { diferencas, faixaCombinado, linhaNumeros, mesPorExtenso, organizar, selecaoInicial, seguirSemEtapa, seloAlternativa, textoAvisoSalao, motivoDaRecusa, textoSituacao, type ListaPublica, PARAMETROS_DA_VOLTA, valorDoParametro, type ParametroDaVolta } from './saloes-tela.ts';
import { candidatoDaEntrada, destinoDaRecusaDoSalao, motivoForaDoSalao, situacaoDoPreferido, parametrosDaVoltaAosSaloes } from '../fechamento/salao-preferido.ts';
import { MOTIVOS_PREFERENCIA } from '../../lib/agenda/preferencia-salao-textos.ts';
import { soAMaisRecente } from '../fechamento/convidados-trava.ts';
import type { SalaoPublico } from '../../lib/agenda/salao-publico.ts';

const salao = (id: string, nome: string, situacao: SalaoPublico['situacao'], cap: number | null, extra: Partial<SalaoPublico> = {}): SalaoPublico => ({
    id, nome, numeros: { capacidade: cap, minimo: null, sentados: null, areaM2: null }, idade: null, frase: null, destaques: [], grupos: [],
    fotos: [], mesDasFotos: null, convivencia: null, emTodosOsPacotes: [], situacao, ...extra,
});

test('S-D: recomendado primeiro; quem não serve fica à parte; com uma só opção ela vem selecionada (D3)', () => {
    const lista: ListaPublica = { saloes: [salao('a', 'A', 'livre', 200), salao('b', 'B', 'livre', 100), salao('c', 'C', 'ocupado', 90)], recomendado: { id: 'b', motivo: 'x' } };
    const o = organizar(lista);
    assert.deepEqual(o.principais.map((s) => s.id), ['b', 'a']);
    assert.deepEqual(o.indisponiveis.map((s) => s.id), ['c']);
    assert.equal(selecaoInicial(lista), null, 'duas opções: o cliente escolhe');
    assert.equal(selecaoInicial({ saloes: [salao('a', 'A', 'livre', 200), salao('c', 'C', 'nao_comporta', 50)], recomendado: { id: 'a', motivo: '' } }), 'a');
    assert.equal(selecaoInicial({ saloes: [salao('c', 'C', 'ocupado', 50)], recomendado: null }), null);
});

test('S-D: motivo de quem não serve nunca diz quem ocupa', () => {
    assert.equal(textoSituacao(salao('c', 'C', 'nao_comporta', 50), 80), 'Não comporta 80 convidados (até 50).');
    assert.equal(textoSituacao({ situacao: 'abaixo_do_minimo', numeros: { capacidade: 200, minimo: 100, sentados: null, areaM2: null } }, 80), 'Pede no mínimo 100 convidados.');
    assert.equal(textoSituacao(salao('c', 'C', 'ocupado', 50), 80), 'Já reservado neste horário.');
    assert.equal(textoSituacao(salao('c', 'C', 'livre', 50), 80), null);
});

test('S-D: números, mês das fotos e comparação só com as diferenças', () => {
    assert.equal(linhaNumeros({ numeros: { capacidade: 120, minimo: 60, sentados: 80, areaM2: 150 }, idade: { min: 3, max: 10, sugerida: true } }),
        'até 120 convidados · mínimo 60 · 80 sentados · 150 m² · 3 a 10 anos (sugerido)');
    assert.equal(mesPorExtenso('2026-09'), 'setembro de 2026');
    assert.equal(mesPorExtenso(null), null);
    const a = salao('a', 'A', 'livre', 120, { grupos: [{ grupo: 'BRINCADEIRAS', nome: 'Brincadeiras', itens: ['Pula-pula'] }], convivencia: 'Só a sua festa.' });
    const b = salao('b', 'B', 'livre', 60, { grupos: [{ grupo: 'BRINCADEIRAS', nome: 'Brincadeiras', itens: ['Pula-pula'] }], convivencia: 'Só a sua festa.' });
    assert.deepEqual(diferencas([a, b]).map((l) => l.rotulo), ['Convidados'], 'iguais em tudo menos a capacidade');
});

test('S-D: situação do preferido pela leitura pública (fetch simulado) e pacote fora do salão', async () => {
    const consulta = { data: '2026-11-14', configuracaoId: 'c', inicio: '15:00', fim: '19:00', convidados: 80 };
    const resposta = (status: number, corpo: unknown) => (async () => new Response(JSON.stringify(corpo), { status })) as unknown as typeof fetch;
    const lista = { ok: true, data: { saloes: [{ id: 's1', nome: 'Grande', situacao: 'livre' }, { id: 's2', nome: 'Pequeno', situacao: 'nao_comporta' }] } };
    assert.deepEqual(await situacaoDoPreferido('buffet', 's1', consulta, resposta(200, lista)), { tipo: 'livre', salao: { id: 's1', nome: 'Grande' } });
    assert.deepEqual(await situacaoDoPreferido('buffet', 's2', consulta, resposta(200, lista)), { tipo: 'indisponivel' });
    assert.deepEqual(await situacaoDoPreferido('buffet', 's9', consulta, resposta(200, lista)), { tipo: 'indisponivel' });
    assert.deepEqual(await situacaoDoPreferido('buffet', 's1', consulta, resposta(404, {})), { tipo: 'indisponivel' }, 'etapa despublicada');
    const fatos = { P: { nome: 'P', descricao: null, duracaoMinutos: null, convidadosMinimos: null, convidadosMaximos: null, precoMinimo: null, noSalao: false },
        G: { nome: 'G', descricao: null, duracaoMinutos: null, convidadosMinimos: null, convidadosMaximos: null, precoMinimo: null, noSalao: true } };
    assert.equal(motivoForaDoSalao(fatos, 'P', { id: 's1', nome: 'Grande' }), 'Não é oferecido no Grande.');
    assert.equal(motivoForaDoSalao(fatos, 'G', { id: 's1', nome: 'Grande' }), null);
    assert.equal(motivoForaDoSalao(fatos, 'P', null), null, 'sem preferência, nada muda');
});

test('S-D: assistente — preferência na URL, pacote fora do salão não conclui, envio com salaoPreferido, textos do contrato', () => {
    const fonte = readFileSync('components/fechamento/FechamentoWizard.tsx', 'utf8');
    assert.match(fonte, /const salaoParam = params\.get\("salao"\);/);
    assert.match(fonte, /volta\.set\("aviso", "salao"\);\s*router\.replace\(`\$\{paginaPublica\("\/saloes", empresa\)\}\?\$\{volta\.toString\(\)\}`\)/, 'salão que não serve: volta à escolha, só com os parâmetros do construtor');
    const bloco = fonte.slice(fonte.indexOf('if (etapa === 0 && salaoPreferido && form.pacote) {'), fonte.indexOf('if (etapa === 0 && pacote?.sobConsulta) {'));
    assert.match(bloco, /if \(fora\) \{ setErro\(`\$\{fora\} Escolha um pacote deste salão ou troque o salão\.`\); return false; \}/, 'pacote fora do salão não conclui');
    assert.match(fonte, /\.\.\.\(salaoPreferido \? \{ salaoPreferido: salaoPreferido\.id \} : \{\}\),/);
    assert.match(fonte, /Salão de preferência: \{salaoPreferido\.nome\} · a confirmação vem no contrato\./);
    assert.equal(fonte.includes('confirmado no contrato'), false, 'P3-1: o sucesso não afirma confirmação');
    assert.match(fonte, /Emitir o contrato não reserva o salão; a reserva acontece quando você assina\./);
    const tela = readFileSync('components/saloes/ConhecaSaloes.tsx', 'utf8');
    assert.match(tela, /if \(r\.status === 404\) \{\s*if \(seguirSemEtapa\(atuais\)\) seguir\(\);\s*else \{ setParams\(atuais\); setSemEtapa\(\(\) => seguir\); \}/, 'P2-1: com salão/aviso, não segue sozinho');
    assert.match(tela, /Continuar sem salão de preferência/);
    assert.match(tela, /Voltar e escolher outra data/);
    assert.match(tela, /p\.set\("salao", escolhido\.id\);/);
});

test('S-D (revisão P2-1): sem a etapa, só segue sozinho se nada foi escolhido nem avisado', () => {
    assert.equal(seguirSemEtapa(new URLSearchParams('data=2026-11-14&convidados=80')), true);
    assert.equal(seguirSemEtapa(new URLSearchParams('data=2026-11-14&salao=s1')), false, 'salão escolhido');
    assert.equal(seguirSemEtapa(new URLSearchParams('data=2026-11-14&aviso=salao')), false, 'aviso do fechamento');
    assert.equal(seguirSemEtapa(new URLSearchParams('salao=s1&aviso=salao')), false);
});

test('S-D (revisão P2-2): 120 → 80 com respostas invertidas — o 120 atrasado (horário e salão) é descartado', async () => {
    const seq = { current: 0 };
    let liberar120: () => void = () => {};
    const atraso120 = new Promise<void>((r) => { liberar120 = r; });
    // Mesma composição do assistente: disponibilidade e salão de preferência dentro do MESMO soAMaisRecente.
    const preferidoPara = (n: number) => (n <= 100 ? 'livre' : 'indisponivel');
    const revalidar = (n: number, esperar?: Promise<void>) => soAMaisRecente(seq, async () => {
        if (esperar) await esperar;
        return { horario: 'DISPONIVEL', preferido: preferidoPara(n) };
    });
    const r120 = revalidar(120, atraso120);
    const r80 = revalidar(80);
    const v80 = await r80;
    assert.equal(v80.vigente, true);
    assert.deepEqual(v80.vigente && v80.ok ? v80.valor : null, { horario: 'DISPONIVEL', preferido: 'livre' });
    liberar120();
    const v120 = await r120;
    assert.equal(v120.vigente, false, 'a resposta do 120 (salão indisponível) chega depois e não trava o 80');
});

test('S-D (revisão P2-2/P2-3): assistente confere o preferido DENTRO da revalidação, no fim do candidato (duração do pacote)', () => {
    const fonte = readFileSync('components/fechamento/FechamentoWizard.tsx', 'utf8');
    const inicio = fonte.indexOf('const resultado = await soAMaisRecente(revalidacaoSeq, async () => {');
    const fim = fonte.indexOf('if (!resultado.vigente) return null;', inicio);
    assert.ok(inicio > 0 && fim > inicio);
    const callback = fonte.slice(inicio, fim);
    assert.match(callback, /&duracao=\$\{fato\.duracaoMinutos\}/, 'a consulta usa a duração do pacote escolhido');
    assert.match(callback, /await situacaoDoPreferido\(empresa, salaoPreferido\.id, \{[\s\S]*inicio: c\.inicio, fim: c\.fim, convidados: convidadosInformados,/, 'preferido no fim do candidato');
    assert.equal(fonte.split('situacaoDoPreferido(').length - 1, 2, 'só a entrada e a revalidação consultam o preferido (nenhuma chamada solta fora da sequência)');
    assert.match(fonte, /if \(salaoPreferido && preferido\?\.tipo !== "livre"\) \{[\s\S]*?return false;/, 'salão que não serve: revalidação recusa');
    assert.match(fonte, /if \(valido === false\) setHorarioRecusado\(ultimaRecusa\.current \?\? mensagemHorarioRecusado\(quantidade\)\);/);
});

// E2b — salões combinados para o cliente (plano técnico E2b rev. 2.1; D-R5, D-E2b-3, R2-P2-2).
const combinado = (id: string, membros: string[], cap: number | null, preco: string | null, extra: Partial<SalaoPublico> = {}) =>
    salao(id, membros.join(' + '), 'livre', cap, { combinado: { membros }, papel: null, precoAPartirDe: preco, ...extra });

test('E2b: faixa do combinado — dois salões, capacidade e "a partir de" pelo pacote; nunca R$ 0 nem +R$', () => {
    assert.equal(faixaCombinado(combinado('ab', ['Salão 1', 'Salão 2'], 100, '4990.00')), 'Os dois salões juntos · até 100 pessoas · a partir de R$\u00a04.990,00');
    assert.equal(faixaCombinado(combinado('abc', ['Salão 1', 'Salão 2', 'Salão 3'], 150, '5000.00')), 'Os salões Salão 1 + Salão 2 + Salão 3 juntos · até 150 pessoas · a partir de R$\u00a05.000,00');
    assert.equal(faixaCombinado(combinado('ab', ['Salão 1', 'Salão 2'], null, null)), 'Os dois salões juntos · valores na escolha do pacote', 'sem preço legível');
    for (const ilegivel of ['0.00', '-10.00', 'NaN', 'abc', '']) {
        assert.match(faixaCombinado(combinado('ab', ['Salão 1', 'Salão 2'], 100, ilegivel)) ?? '', /valores na escolha do pacote$/, ilegivel);
    }
    assert.equal(faixaCombinado(salao('a', 'A', 'livre', 60)), null, 'simples: sem faixa');
    assert.equal(faixaCombinado(salao('a', 'A', 'livre', 60, { combinado: null })), null);
    for (const s of [combinado('ab', ['1', '2'], 100, '4990.00'), combinado('ab', ['1', '2'], 100, null)]) {
        assert.doesNotMatch(faixaCombinado(s) ?? '', /\+\s*R\$|R\$\s*0,00|NaN|exclusiv|só a sua/i);
    }
});

test('E2b: a alternativa nunca vem selecionada, nem sendo a única livre; o recomendado único continua', () => {
    const alt = combinado('ab', ['Salão 1', 'Salão 2'], 100, null, { papel: 'alternativa' });
    const lista: ListaPublica = { saloes: [salao('c', 'Salão 3', 'ocupado', 120), alt], recomendado: null };
    assert.equal(selecaoInicial(lista), null);
    assert.deepEqual(organizar(lista).principais.map((s) => s.id), ['ab'], 'a alternativa continua escolhível');
    assert.equal(seloAlternativa(alt), 'Alternativa: os salões Salão 1 + Salão 2 juntos, livres neste horário');
    const rec = combinado('ab', ['Salão 1', 'Salão 2'], 100, null, { papel: 'recomendado' });
    assert.equal(selecaoInicial({ saloes: [rec], recomendado: { id: 'ab', motivo: '' } }), 'ab');
    assert.equal(seloAlternativa(rec), null);
    assert.equal(seloAlternativa(salao('a', 'A', 'livre', 60)), null, 'sem papel (E2a): sem selo');
});

test('E2b (P3-R2-2): motivo da recusa sem orientar a escolha — frase do motivo ou genérica; fora da recusa, null; a tela o mostra quando a etapa sai do ar', () => {
    assert.equal(motivoDaRecusa(new URLSearchParams('aviso=salao-recusado&motivo=INELEGIVEL')), 'Um dos salões deste conjunto não está disponível agora.');
    assert.equal(motivoDaRecusa(new URLSearchParams('aviso=salao-recusado&motivo=%3Cscript%3E')), 'O salão escolhido não está mais disponível para esta data, horário e número de convidados.');
    assert.equal(motivoDaRecusa(new URLSearchParams('aviso=salao')), null);
    assert.equal(motivoDaRecusa(new URLSearchParams('')), null);
    const tela = readFileSync(new URL('./ConhecaSaloes.tsx', import.meta.url), 'utf8').replace(/\s+/g, ' ');
    assert.ok(tela.includes('const motivoSemEtapa = semEtapa && params ? motivoDaRecusa(params) : null;'), 'sem etapa, o motivo vem dos params da volta');
    assert.ok(tela.includes('{motivoSemEtapa ? <p>{motivoSemEtapa}</p> : null} <strong>A escolha de salão'), 'o aviso sem etapa mostra o motivo');
});

test('E2b: aviso da volta — "salao" (E2a) igual a antes; "salao-recusado" com a frase do motivo ou genérica', () => {
    assert.equal(textoAvisoSalao(new URLSearchParams('aviso=salao')), 'O salão escolhido não está mais disponível para a sua festa. Escolha outro salão.');
    assert.equal(textoAvisoSalao(new URLSearchParams('aviso=salao-recusado&motivo=INELEGIVEL')), 'Um dos salões deste conjunto não está disponível agora. Escolha outro salão.');
    assert.equal(textoAvisoSalao(new URLSearchParams('aviso=salao-recusado&motivo=OCUPADO_OU_LIMITE')), 'Este salão não está mais livre neste horário. Escolha outro salão.');
    const generica = 'O salão escolhido não está mais disponível para esta data, horário e número de convidados. Escolha outro salão.';
    assert.equal(textoAvisoSalao(new URLSearchParams('aviso=salao-recusado')), generica);
    assert.equal(textoAvisoSalao(new URLSearchParams('aviso=salao-recusado&motivo=SALAO_INATIVO_OU_OUTRO_ESCOPO')), generica, 'motivo de escopo nunca vira frase');
    assert.equal(textoAvisoSalao(new URLSearchParams('aviso=salao-recusado&motivo=%3Cscript%3E')), generica);
    assert.equal(textoAvisoSalao(new URLSearchParams('')), null);
    assert.equal(seguirSemEtapa(new URLSearchParams('aviso=salao-recusado')), false, 'a etapa sumiu depois da recusa: a tela pergunta');
});

test('E2b: recusa do envio volta aos salões só com voltarParaSaloes (E2b), sem o salão e com o motivo; E2a = sem volta', () => {
    // P2-C1: a URL de entrada (15–19, 80) diverge do que foi enviado (pacote de 3 h no horário livre: 15–18, 90).
    const atuais = new URLSearchParams('origem=DISPONIBILIDADE&data=2026-11-21&configuracaoId=11111111-1111-4111-8111-111111111111&ajuste=0&inicio=15:00&fim=19:00&convidados=80&salao=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&aviso=salao');
    const enviado = { data: '2026-11-21', configuracaoId: '11111111-1111-4111-8111-111111111111', ajuste: '0', inicio: '15:00', fim: '18:00', convidados: 90 };
    const volta = destinoDaRecusaDoSalao('buffet-a', atuais, enviado, { codigo: 'SALAO_INDISPONIVEL', detalhes: { voltarParaSaloes: true, motivo: 'INELEGIVEL' } });
    const url = new URL(volta!, 'http://x');
    assert.equal(url.pathname, '/b/buffet-a/saloes');
    assert.deepEqual(['data', 'configuracaoId', 'ajuste', 'inicio', 'fim', 'convidados', 'aviso', 'motivo'].map((k) => url.searchParams.get(k)),
        ['2026-11-21', '11111111-1111-4111-8111-111111111111', '0', '15:00', '18:00', '90', 'salao-recusado', 'INELEGIVEL'], 'o destino do POST, não o da URL');
    assert.equal(url.searchParams.get('origem'), 'DISPONIBILIDADE', 'demais parâmetros preservados');
    assert.equal(url.searchParams.has('salao'), false, 'nada pré-selecionado');
    // O destino enviado vence também data, horário configurado e ajuste diferentes da URL.
    const outro = new URL(destinoDaRecusaDoSalao('buffet-a', atuais, { ...enviado, data: '2026-11-22', configuracaoId: '22222222-2222-4222-8222-222222222222', ajuste: '-30', inicio: '14:30' },
        { codigo: 'SALAO_INDISPONIVEL', detalhes: { voltarParaSaloes: true } })!, 'http://x');
    assert.deepEqual(['data', 'configuracaoId', 'ajuste', 'inicio', 'fim'].map((k) => outro.searchParams.get(k)), ['2026-11-22', '22222222-2222-4222-8222-222222222222', '-30', '14:30', '18:00']);
    assert.equal(outro.searchParams.has('motivo'), false);
    assert.equal(destinoDaRecusaDoSalao('buffet-a', atuais, enviado, { codigo: 'SALAO_INDISPONIVEL' }), null, 'E2a: sem detalhes, sem volta');
    assert.equal(destinoDaRecusaDoSalao('buffet-a', atuais, enviado, { codigo: 'HORARIO_NAO_DISPONIVEL', detalhes: { voltarParaSaloes: true } }), null);
    assert.equal(destinoDaRecusaDoSalao('buffet-a', atuais, enviado, null), null);
});

test('E2b (P2-C1): entrada — horário fixo exige o fim exato; horário livre casa início/ajuste e mantém o fim enviado', () => {
    const h = (inicio: string, fim: string, ajusteMinutos = 0) => ({ inicio, fim, ajusteMinutos, status: 'DISPONIVEL' });
    const fixo = { codigo: 'TARDE', horarios: [h('15:00', '19:00'), h('14:30', '18:30', -30)] };
    assert.deepEqual(candidatoDaEntrada(fixo, { ajuste: 0, inicio: '15:00', fim: '19:00' }), h('15:00', '19:00'));
    assert.equal(candidatoDaEntrada(fixo, { ajuste: 0, inicio: '15:00', fim: '18:00' }), null, 'fixo: fim diferente = recusa, como antes');
    assert.equal(candidatoDaEntrada(fixo, { ajuste: -30, inicio: '15:00', fim: '19:00' }), null);
    const livre = { codigo: 'HORARIO_LIVRE', horarios: [h('15:00', '19:00')] };
    assert.deepEqual(candidatoDaEntrada(livre, { ajuste: 0, inicio: '15:00', fim: '18:00' }), h('15:00', '18:00'), 'livre: o fim da volta (duração do pacote)');
    assert.equal(candidatoDaEntrada(livre, { ajuste: 0, inicio: '16:00', fim: '19:00' }), null);
    assert.equal(candidatoDaEntrada(livre, { ajuste: 30, inicio: '15:00', fim: '19:00' }), null);
    assert.equal(candidatoDaEntrada(undefined, { ajuste: 0, inicio: '15:00', fim: '19:00' }), null);
});

test('E2b (P2-C1): o assistente monta a volta com o destino do POST (mesmo objeto do corpo), nunca a URL sozinha', () => {
    const fonte = readFileSync(new URL('../fechamento/FechamentoWizard.tsx', import.meta.url), 'utf8');
    const sem = fonte.replace(/\s+/g, ' ');
    assert.ok(sem.includes('destinoDaRecusaDoSalao(empresa, new URLSearchParams(window.location.search), enviado, falha)'));
    assert.ok(sem.includes('horarioInicio: enviado.inicio, horarioFim: enviado.fim,'), 'o corpo do POST usa o mesmo destino');
    assert.ok(sem.includes('candidatoDaEntrada(periodo, { ajuste: Number(ajustePreselecionado), inicio: inicioParam, fim: fimParam })'));
});

/** Contrato do construtor da volta aos salões, independente da trava do CI (§3.9). */
const UUID_A = '11111111-1111-4111-8111-111111111111';
const VALIDA = `data=2026-11-21&codigoPeriodo=TURNO_1&configuracaoId=${UUID_A}&inicio=15:00&fim=19:00&ajuste=0&periodo=noite&convidados=80&origem=DISPONIBILIDADE&salao=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&aviso=salao&motivo=INELEGIVEL`;
const PESSOAIS = ['Maria Sintetica', 'MARIA_SINTETICA', '12345678901', '123.456.789-01', '5561900000831', 'maria@exemplo.test'];

test('construtor: chave fora da lista e dado pessoal em qualquer chave não sobrevivem', () => {
    const entrada = new URLSearchParams(`${VALIDA}&nome=Maria&cpf=12345678901&telefone=5561900000831&contexto=ADMIN&email=maria@exemplo.test`);
    const p = parametrosDaVoltaAosSaloes(entrada);
    assert.deepEqual([...p.keys()].sort(), [...PARAMETROS_DA_VOLTA].sort());
    for (const k of ['nome', 'cpf', 'telefone', 'contexto', 'email']) assert.equal(p.has(k), false, k);
    for (const chave of PARAMETROS_DA_VOLTA) {
        for (const pessoal of PESSOAIS) {
            const saida = parametrosDaVoltaAosSaloes(new URLSearchParams([[chave, pessoal]]));
            assert.equal(saida.has(chave), false, `${chave}=${pessoal}`);
            assert.doesNotMatch(saida.toString(), /Maria|MARIA|12345678901|5561900000831|exemplo/);
        }
    }
});

test('construtor: formatos e faixas das fontes, um a um', () => {
    const casos: Array<[ParametroDaVolta, string[], Array<[string, string]>]> = [
        ['data', ['2026-02-30', '2026-13-01', '0000-01-01', '999-01-01', '2026-1-1', '21/11/2026', '2026-11-21T00:00'], [['2026-11-21', '2026-11-21'], ['2028-02-29', '2028-02-29']]],
        ['configuracaoId', ['c1', '123', `${UUID_A}x`, `x${UUID_A}`], [[UUID_A, UUID_A], [UUID_A.toUpperCase(), UUID_A]]],
        ['salao', ['ab', '12345678901'], [[UUID_A.toUpperCase(), UUID_A]]],
        ['inicio', ['24:00', '9:00', '15:60', '15:00:00'], [['00:00', '00:00'], ['23:59', '23:59']]],
        ['fim', ['24:00', 'x'], [['19:00', '19:00']]],
        ['ajuste', ['1440', '-1440', '12345678901', '1.5', 'x', '', '+5', '00007'], [['0', '0'], ['-0', '0'], ['007', '7'], ['-030', '-30'], ['1439', '1439'], ['-1439', '-1439']]],
        ['convidados', ['0', '151', '12345678901', '1.5', '-1', 'x'], [['1', '1'], ['150', '150'], ['007', '7']]],
        ['periodo', ['manha', 'ALMOCO', UUID_A], [['almoco', 'almoco'], ['noite', 'noite']]],
        ['origem', ['ADMIN', 'disponibilidade'], [['DISPONIBILIDADE', 'DISPONIBILIDADE'], ['ATENDIMENTO_KIDMAIS', 'ATENDIMENTO_KIDMAIS']]],
        ['codigoPeriodo', ['TURNO_3', 'TURNO_0', 'HORARIO_0', 'HORARIO_01', 'HORARIO_1000', 'MARIA_SINTETICA', 'horario_1', 'HORARIO_'], [['TURNO_1', 'TURNO_1'], ['TURNO_2', 'TURNO_2'], ['HORARIO_LIVRE', 'HORARIO_LIVRE'], ['HORARIO_3', 'HORARIO_3'], ['HORARIO_999', 'HORARIO_999']]],
        ['aviso', ['outro', 'SALAO'], [['salao', 'salao'], ['salao-recusado', 'salao-recusado']]],
        ['motivo', ['MARIA_SINTETICA', 'CPF_12345678901', 'x'], MOTIVOS_PREFERENCIA.map((m): [string, string] => [m, m])],
    ];
    for (const [chave, recusados, aceitos] of casos) {
        for (const v of recusados) assert.equal(parametrosDaVoltaAosSaloes(new URLSearchParams([[chave, v]])).get(chave), null, `${chave}=${v}`);
        for (const [v, saida] of aceitos) assert.equal(parametrosDaVoltaAosSaloes(new URLSearchParams([[chave, v]])).get(chave), saida, `${chave}=${v}`);
    }
});

test('construtor: chave repetida vale a primeira, e sai uma só, inclusive se a primeira for inválida', () => {
    const p = parametrosDaVoltaAosSaloes(new URLSearchParams('convidados=80&convidados=90&inicio=x&inicio=15:00'));
    assert.deepEqual(p.getAll('convidados'), ['80']);
    assert.deepEqual(p.getAll('inicio'), [], 'como em get: a primeira decide');
});

test('construtor: sobreposição passa pelo mesmo filtro; inválida não sobrescreve nem cria', () => {
    const atuais = new URLSearchParams('convidados=80&fim=19:00');
    assert.equal(parametrosDaVoltaAosSaloes(atuais, { convidados: '90' }).get('convidados'), '90');
    assert.equal(parametrosDaVoltaAosSaloes(atuais, { convidados: '12345678901' }).get('convidados'), '80');
    assert.equal(parametrosDaVoltaAosSaloes(atuais, { fim: 'Maria' }).get('fim'), '19:00');
    assert.equal(parametrosDaVoltaAosSaloes(new URLSearchParams(), { data: 'Maria' }).has('data'), false);
    assert.equal(atuais.toString(), 'convidados=80&fim=19%3A00', 'não altera a entrada');
});

test('construtor, propriedade: para qualquer entrada, toda chave está na lista e todo valor passa pelo validador', () => {
    const valores = ['', ' ', 'Maria', '12345678901', '0', '-0', '007', '1439', '1440', '150', '151', UUID_A, 'TURNO_1', 'HORARIO_3', 'salao', 'noite', '2026-11-21', '15:00', '24:00', 'INELEGIVEL', 'DISPONIBILIDADE', '%00', '<script>'];
    const chaves = [...PARAMETROS_DA_VOLTA, 'nome', 'cpf', 'contexto', 'q', 'busca', ''];
    let semente = 7;
    const sortear = <T,>(l: readonly T[]) => { semente = (semente * 1103515245 + 12345) % 2147483648; return l[semente % l.length]!; };
    for (let i = 0; i < 2000; i++) {
        const entrada = new URLSearchParams();
        for (let n = 0; n < 6; n++) entrada.append(sortear(chaves), sortear(valores));
        const saida = parametrosDaVoltaAosSaloes(entrada, i % 3 ? {} : { [sortear(PARAMETROS_DA_VOLTA)]: sortear(valores) });
        const vistas = new Set<string>();
        for (const [k, v] of saida) {
            assert.ok((PARAMETROS_DA_VOLTA as readonly string[]).includes(k), k);
            assert.equal(vistas.has(k), false, 'sem repetição'); vistas.add(k);
            assert.equal(valorDoParametro(k as ParametroDaVolta, v), v, `${k}=${v} é canônico`);
        }
    }
});

test('construtor: códigos que a configuração gera hoje sobrevivem; legado não reconhecido sai e configuracaoId segue', () => {
    for (const codigo of ['TURNO_1', 'TURNO_2', 'HORARIO_LIVRE', 'HORARIO_3']) assert.equal(parametrosDaVoltaAosSaloes(new URLSearchParams({ codigoPeriodo: codigo })).get('codigoPeriodo'), codigo);
    const p = parametrosDaVoltaAosSaloes(new URLSearchParams(`codigoPeriodo=FESTA_ANTIGA&configuracaoId=${UUID_A}`));
    assert.equal(p.has('codigoPeriodo'), false);
    assert.equal(p.get('configuracaoId'), UUID_A);
});

test('recusa do envio: nome na URL e motivo fora da lista ficam de fora; salão sai; destino enviado passa pelo filtro', () => {
    const atuais = new URLSearchParams(`${VALIDA}&nome=Maria`);
    const enviado = { data: '2026-11-22', configuracaoId: UUID_A, ajuste: '0', inicio: '15:00', fim: '18:00', convidados: 90 };
    const url = new URL(destinoDaRecusaDoSalao('buffet-a', atuais, enviado, { codigo: 'SALAO_INDISPONIVEL', detalhes: { voltarParaSaloes: true, motivo: 'MARIA_SINTETICA' } })!, 'http://x');
    assert.equal(url.searchParams.has('nome'), false);
    assert.equal(url.searchParams.has('salao'), false);
    assert.equal(url.searchParams.get('aviso'), 'salao-recusado');
    assert.equal(url.searchParams.has('motivo'), false, 'nem o novo inválido nem o antigo');
    assert.equal(url.searchParams.get('fim'), '18:00');
    assert.equal(url.searchParams.get('convidados'), '90');
});

test('os outros dois caminhos da volta usam o construtor, e a ida a /orcamento o mesmo validador', () => {
    const wizard = readFileSync('components/fechamento/FechamentoWizard.tsx', 'utf8');
    assert.match(wizard, /const volta = parametrosDaVoltaAosSaloes\(params\);\n\s+volta\.set\("aviso", "salao"\);/, 'salão indisponível na entrada');
    assert.match(wizard, /parametrosDaVoltaAosSaloes\(new URLSearchParams\(window\.location\.search\), \{ convidados: String\(convidados\) \}\);\n\s+p\.delete\("aviso"\);/, 'trocar salão');
    assert.doesNotMatch(readFileSync('components/fechamento/salao-preferido.ts', 'utf8'), /new URLSearchParams\(atuais\)|atuais\.toString\(\)/);
    const conheca = readFileSync('components/saloes/ConhecaSaloes.tsx', 'utf8');
    for (const fonte of ['atuais', 'params']) assert.match(conheca, new RegExp(`const p = new URLSearchParams\\(\\{ origem: "DISPONIBILIDADE" \\}\\);\\n\\s+for \\(const k of PARAMETROS\\) \\{ const v = valorDoParametro\\(k, ${fonte}\\.get\\(k\\)\\); if \\(v\\) p\\.set\\(k, v\\); \\}`), `ida a /orcamento a partir de ${fonte}`);
    assert.equal(valorDoParametro('convidados', '999'), null, 'o mesmo validador da volta');
    assert.equal(valorDoParametro('data', 'Maria'), null);
});

test('E2b: no envio recusado o assistente navega para o destino do helper e para ali', () => {
    const fonte = readFileSync('components/fechamento/FechamentoWizard.tsx', 'utf8');
    assert.match(fonte, /const volta = destinoDaRecusaDoSalao\(empresa, new URLSearchParams\(window\.location\.search\), enviado, falha\);\s*if \(volta\) \{\s*router\.replace\(volta\);\s*return;\s*\}/);
});
