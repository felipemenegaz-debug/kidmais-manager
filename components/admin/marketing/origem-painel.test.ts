import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarComponente, cssFalso, elementos, texto } from '../teste-componente.ts';
import * as origemAnuncio from '../../../lib/marketing/origem-anuncio.ts';

// 24/11/2026: contato registrado sem origem nasce "desconhecida (sem evidência)". No painel do CONTATO, informar a primeira
// origem de verdade é "Informar origem", sem pedir motivo à equipe (o histórico recebe um motivo fixo, exigido pelo domínio).
// Cliente e negociação seguem como antes: com origem vigente, qualquer troca é "Corrigir origem" com motivo.
const VIGENTE_ID = '77777777-7777-4777-8777-777777777777';
const ALVO = '44444444-4444-4444-8444-444444444444';

function painel(alvoTipo: string, metodo: string, registradoPorNome: string | null = null, comHistorico = false) {
  const enviados: Array<Record<string, unknown>> = [];
  const dados = {
    vigente: { id: VIGENTE_ID, origemCodigo: metodo === 'DESCONHECIDO' ? 'DESCONHECIDA' : 'GOOGLE', metodo, canalAtendimento: 'TELEFONE', campanhaId: null, campanhaNome: null, detalhe: null,
      registradoEm: '2026-11-24T10:00:00Z', registradoPorNome, vigente: true },
    historico: [] as unknown[], origens: [{ codigo: 'INDICACAO', rotulo: 'Indicação', ativa: true, ordem: 1, personalizada: false }], campanhas: [],
  };
  if (comHistorico) dados.historico = [dados.vigente, { ...dados.vigente, id: 'h2', vigente: false, registradoPorNome: 'Bia' }];
  const h = carregarComponente('components/admin/marketing/OrigemPainel.tsx', {
    '@/lib/marketing/apresentacao': { dataHoraBr: (v: string) => v }, '@/lib/marketing/origem-anuncio': origemAnuncio,
    './comum': { useMarketing: () => ({ dados, falha: null, carregando: false, recarregar: () => undefined }), enviarMarketing: async (_u: string, corpo: Record<string, unknown>) => { enviados.push(corpo); return {}; } },
    './marketing.module.css': cssFalso, './atribuicao-alterada': { avisarAtribuicaoAlterada: () => undefined },
  });
  const props = { alvoTipo, alvoId: ALVO };
  const render = () => h.render('default', props);
  const botao = (rotulo: string) => elementos(render()).find((e) => e.type === 'button' && texto(e) === rotulo);
  return { render, botao, enviados };
}

test('CONTATO sem evidência: "Informar origem", sem campo de motivo; envia correção com motivo fixo', async () => {
  const p = painel('CONTATO', 'DESCONHECIDO');
  assert.equal(p.botao('Corrigir origem'), undefined);
  (p.botao('Informar origem')!.props.onClick as () => void)();
  assert.doesNotMatch(texto(p.render()), /Motivo da correção/);
  const origem = elementos(p.render()).find((e) => e.type === 'select' && e.props.required)!;
  (origem.props.onChange as (e: unknown) => void)({ target: { value: 'INDICACAO' } });
  const form = elementos(p.render()).find((e) => e.type === 'form')!;
  await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
  assert.equal(p.enviados.length, 1);
  assert.equal(p.enviados[0].alvoTipo, 'CONTATO');
  assert.equal(p.enviados[0].origemCodigo, 'INDICACAO');
  assert.equal(p.enviados[0].corrigeId, VIGENTE_ID);
  assert.ok(String(p.enviados[0].motivo).trim().length >= 3, 'o domínio exige motivo na troca');
});

for (const [alvoTipo, metodo] of [['CONTATO', 'INFORMADO'], ['CLIENTE', 'DESCONHECIDO'], ['FECHAMENTO', 'DESCONHECIDO']] as const) {
  test(`${alvoTipo} com origem ${metodo}: continua "Corrigir origem" com motivo obrigatório`, () => {
    const p = painel(alvoTipo, metodo);
    assert.equal(p.botao('Informar origem'), undefined);
    (p.botao('Corrigir origem')!.props.onClick as () => void)();
    const motivo = elementos(p.render()).find((e) => e.type === 'label' && /Motivo da correção/.test(texto(e)));
    assert.ok(motivo);
    assert.equal(elementos(motivo).find((e) => e.type === 'input')!.props.required, true);
  });
}

// r2 (P3 do Astra r1): INFORMADO não afirma "pela equipe" (o Wall-e também informa, pela referência do site); o
// responsável aparece só quando o registro tem um, no vigente e no histórico.
test('INFORMADO: rótulo "informada", sem "pela equipe"; responsável só quando o registro tem', async () => {
  const { ROTULO_METODO } = await import('../../../lib/marketing/origens.ts');
  assert.equal(ROTULO_METODO.INFORMADO, 'Informado');
  const sem = texto(painel('CONTATO', 'INFORMADO').render());
  assert.match(sem, /informada · 2026-11-24T10:00:00Z/);
  assert.doesNotMatch(sem, /pela equipe/);
  const com = texto(painel('CONTATO', 'INFORMADO', 'Ana Souza', true).render());
  assert.match(com, /informada · 2026-11-24T10:00:00Z · Ana Souza/);
  assert.match(com, /informada, 2026-11-24T10:00:00Z · Bia/);
  assert.doesNotMatch(com, /pela equipe/);
});

// Subfatia 3a (12/12/2026): negociação sem origem própria, de cliente que já tem outra festa contratada, mostra a sugestão
// "Já era cliente" com um clique. Nada é gravado sem o clique; com origem, só leitura, opção desativada ou sem outra festa
// a sugestão não aparece; no cliente e no contato também não.
function painelRecorrente(opcoes: { alvoTipo?: string; vigente?: boolean; somenteLeitura?: boolean; ativa?: boolean; outras?: number | null; conflito?: boolean; erroGenerico?: boolean } = {}) {
  const enviados: Array<Record<string, unknown>> = [];
  const recargas = { n: 0 };
  const avisos = { n: 0 };
  const salvos = { n: 0 };
  const conflitos = { n: 0 };
  const dados = {
    vigente: opcoes.vigente ? { id: VIGENTE_ID, origemCodigo: 'GOOGLE', metodo: 'INFORMADO', canalAtendimento: null, campanhaId: null, campanhaNome: null, detalhe: null,
      registradoEm: '2026-12-12T10:00:00Z', registradoPorNome: null, vigente: true } : null,
    historico: [] as unknown[], somenteLeitura: opcoes.somenteLeitura ?? false, campanhas: [],
    origens: [{ codigo: 'CLIENTE_RECORRENTE', rotulo: 'Já era cliente', ativa: opcoes.ativa ?? true, ordem: 1, personalizada: false }],
    outrasFestasDoCliente: opcoes.outras === undefined ? 1 : opcoes.outras,
  };
  const h = carregarComponente('components/admin/marketing/OrigemPainel.tsx', {
    '@/lib/marketing/apresentacao': { dataHoraBr: (v: string) => v }, '@/lib/marketing/origem-anuncio': origemAnuncio,
    './comum': { useMarketing: () => ({ dados, falha: null, carregando: false, recarregar: () => { recargas.n += 1; } }), enviarMarketing: async (_u: string, corpo: Record<string, unknown>) => {
      enviados.push(corpo);
      if (opcoes.erroGenerico) throw new Error('Sem conexão com o servidor.');
      if (opcoes.conflito) throw Object.assign(new Error('Este registro já tem origem. Use “Corrigir” para trocar, com motivo.'), { codigo: 'MARKETING_ORIGEM_JA_REGISTRADA' });
      return {};
    } },
    './marketing.module.css': cssFalso, './atribuicao-alterada': { avisarAtribuicaoAlterada: () => { avisos.n += 1; } },
  });
  const props = { alvoTipo: opcoes.alvoTipo ?? 'FECHAMENTO', alvoId: ALVO, aoSalvar: () => { salvos.n += 1; }, aoConflito: () => { conflitos.n += 1; } };
  const render = () => h.render('default', props);
  const botao = () => elementos(render()).find((e) => e.type === 'button' && /^Registrar “/.test(texto(e)));
  return { render, botao, enviados, recargas, avisos, salvos, conflitos };
}

test('3a: negociação sem origem de cliente com outra festa: sugestão e clique grava CLIENTE_RECORRENTE', async () => {
  const p = painelRecorrente();
  assert.match(texto(p.render()), /já tem outra festa contratada neste buffet/);
  assert.equal(p.enviados.length, 0, 'nada é gravado sem o clique');
  await (p.botao()!.props.onClick as () => Promise<void>)();
  assert.equal(p.botao(), undefined, 'Fable r2 P3: a sugestão some logo depois do clique (sem segundo POST)');
  assert.deepEqual(p.enviados, [{ alvoTipo: 'FECHAMENTO', alvoId: ALVO, origemCodigo: 'CLIENTE_RECORRENTE', canalAtendimento: null, campanhaId: null, detalhe: null }]);
  assert.match(texto(painelRecorrente({ outras: 3 }).render()), /já tem 3 outras festas contratadas/);
});

for (const [caso, opcoes] of [
  ['com origem registrada', { vigente: true }], ['só leitura', { somenteLeitura: true }], ['opção desativada', { ativa: false }],
  ['sem outra festa', { outras: 0 }], ['contagem ausente', { outras: null }], ['no cliente', { alvoTipo: 'CLIENTE' }], ['no contato', { alvoTipo: 'CONTATO' }],
] as const) {
  test(`3a: sem sugestão ${caso}`, () => {
    const p = painelRecorrente(opcoes);
    assert.equal(p.botao(), undefined);
    assert.doesNotMatch(texto(p.render()), /outra(s)? festa/);
  });
}

// P3 do Astra r4 (12/12/2026): outra sessão registrou a origem antes. O 409 recarrega o painel e tira a sugestão, sem
// repetir o conflito a cada clique; o formulário "Informar origem" faz o mesmo.
test('3a: origem já registrada por outra pessoa: recarrega, tira a sugestão e avisa, sem repetir o conflito', async () => {
  const p = painelRecorrente({ conflito: true });
  await (p.botao()!.props.onClick as () => Promise<void>)();
  assert.equal(p.recargas.n, 1, 'o painel recarrega para mostrar a origem vigente');
  assert.equal(p.avisos.n, 1, 'Fable r1 P3: as listas da mesma página (fila, conversão, resumo) também recarregam');
  assert.equal(p.conflitos.n, 1, 'Fable P3 (ajustes): quem mostra o painel anuncia o conflito na própria região de aviso');
  assert.equal(p.salvos.n, 0, 'conflito não é "Origem salva."');
  assert.equal(p.botao(), undefined, 'a sugestão some (sem novo POST)');
  const tela = texto(p.render());
  assert.match(tela, /Outra pessoa acabou de registrar a origem/);
  assert.doesNotMatch(tela, /Este registro já tem origem/, 'o erro técnico não aparece');
});

test('3a: formulário "Informar origem" com origem já registrada por outra pessoa: fecha, recarrega e avisa', async () => {
  const p = painelRecorrente({ conflito: true, outras: 0 });
  const informar = elementos(p.render()).find((e) => e.type === 'button' && texto(e) === 'Informar origem')!;
  (informar.props.onClick as () => void)();
  const origem = elementos(p.render()).find((e) => e.type === 'select' && e.props.required)!;
  (origem.props.onChange as (e: unknown) => void)({ target: { value: 'CLIENTE_RECORRENTE' } });
  const form = elementos(p.render()).find((e) => e.type === 'form')!;
  await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
  assert.equal(p.recargas.n, 1);
  assert.equal(p.avisos.n, 1, 'as listas da mesma página também recarregam');
  assert.equal(p.conflitos.n, 1);
  assert.equal(p.salvos.n, 0);
  assert.equal(elementos(p.render()).find((e) => e.type === 'form'), undefined, 'o formulário fecha');
  assert.match(texto(p.render()), /Outra pessoa acabou de registrar a origem/);
});

// Fable P3 (ajustes, 12/12/2026): casos contrários. Gravação certa salva e avisa a página, sem conflito; erro comum mostra
// a mensagem no painel, sem recarregar, sem avisar a página e sem anunciar conflito.
test('3a: sugestão gravada com sucesso: chama aoSalvar e avisa a página, sem conflito', async () => {
  const p = painelRecorrente();
  await (p.botao()!.props.onClick as () => Promise<void>)();
  assert.deepEqual([p.salvos.n, p.avisos.n, p.recargas.n, p.conflitos.n], [1, 1, 1, 0]);
  assert.doesNotMatch(texto(p.render()), /Outra pessoa acabou de registrar a origem/);
});

test('3a: erro comum ao registrar a sugestão: mensagem no painel, sem recarga, sem aviso e sem conflito', async () => {
  const p = painelRecorrente({ erroGenerico: true });
  await (p.botao()!.props.onClick as () => Promise<void>)();
  assert.deepEqual([p.salvos.n, p.avisos.n, p.recargas.n, p.conflitos.n], [0, 0, 0, 0]);
  const tela = texto(p.render());
  assert.match(tela, /Sem conexão com o servidor\./);
  assert.doesNotMatch(tela, /Outra pessoa acabou de registrar a origem/);
  assert.ok(p.botao(), 'a sugestão continua para tentar de novo');
});

test('3a: erro comum no formulário "Informar origem": mensagem no formulário aberto, sem recarga, sem aviso e sem conflito', async () => {
  const p = painelRecorrente({ erroGenerico: true, outras: 0 });
  (elementos(p.render()).find((e) => e.type === 'button' && texto(e) === 'Informar origem')!.props.onClick as () => void)();
  const origem = elementos(p.render()).find((e) => e.type === 'select' && e.props.required)!;
  (origem.props.onChange as (e: unknown) => void)({ target: { value: 'CLIENTE_RECORRENTE' } });
  const form = elementos(p.render()).find((e) => e.type === 'form')!;
  await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
  assert.deepEqual([p.salvos.n, p.avisos.n, p.recargas.n, p.conflitos.n], [0, 0, 0, 0]);
  assert.ok(elementos(p.render()).find((e) => e.type === 'form'), 'o formulário continua aberto');
  assert.match(texto(p.render()), /Sem conexão com o servidor\./);
});
