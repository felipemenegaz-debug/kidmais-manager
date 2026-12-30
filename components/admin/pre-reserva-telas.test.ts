import assert from 'node:assert/strict';
import test from 'node:test';
import * as preReserva from '../../lib/pre-reserva/apresentacao-admin.ts';
import * as politicaPreReserva from '../../lib/pre-reserva/politica.ts';
import * as agenda from '../../lib/agenda/disponibilidade.ts';
import * as periodos from '../fechamento/periodos.ts';
import { LISTA_CONTRATOS, pedidoDaUrl, urlDoContrato } from './contrato-url.ts';
import { readFileSync } from 'node:fs';
import { achar, carregarComponente, cssFalso, elementos, moduloReal, texto, tique } from './teste-componente.ts';
import { carregarModulo, executorFalso } from '../../lib/acessos/teste-carregador.ts';

const pedido = '11111111-1111-4111-8111-111111111111';
const pix = 'E12345678202611201234Ab123456789';
function MotivoPerda() { return null; }
const deps = {
  '@/lib/pre-reserva/apresentacao-admin': preReserva,
  '@/lib/pre-reserva/politica': politicaPreReserva,
  '@/lib/contratos/documento/formatters': { formatarMoeda: (valor: number) => `R$ ${valor.toFixed(2)}` },
  '@/components/admin/AdminPrimaryButton': { AdminPrimaryButton: 'button' },
  '@/components/admin/workspace.module.css': cssFalso,
  './RevisaoComercial.module.css': cssFalso,
  './oportunidades/MotivoPerda': { MotivoPerda },
  // Comprovantes da família (145): busca própria; sem ela o bloco some e a confirmação segue igual.
  './ComprovantesDoSinal': { ComprovantesDoSinal: () => null },
};

/** Janela "Cancelar fechamento" real (antes "Recusar pedido"), com o mesmo adminFetch da tela. */
const cancelarFechamento = (http: { adminFetch: unknown }) => moduloReal('components/admin/CancelarFechamento.tsx', {
  '@/lib/http/admin-fetch': http, './oportunidades/MotivoPerda': { MotivoPerda }, './CancelarFechamento.module.css': cssFalso,
});

function clicar(arvore: unknown, rotulo: string) {
  return (achar(arvore, 'button', rotulo).props.onClick as () => void)();
}

function digitar(arvore: unknown, rotulo: RegExp, value: string, tipo = 'input') {
  const input = achar(achar(arvore, 'label', rotulo), tipo);
  (input.props.onChange as (evento: { target: { value: string } }) => void)({ target: { value } });
}

test('configuração explica os dois pré-requisitos e salva com reautenticação e versão', async () => {
  const config = { habilitada: false, sinalCentavos: 10000, versao: 3, orcamentoOnline: false, recebedorPix: false };
  const chamadas: unknown[] = [];
  const tela = carregarComponente('components/admin/PreReservaConfiguracao.tsx', {
    ...deps,
    '@/lib/http/admin-fetch': {
      reautenticarSessao: async (senha: string) => { chamadas.push(senha); return { ok: true }; },
      adminFetch: async (_: string, init: RequestInit) => {
        if (!init.body) return Response.json({ ok: true, data: config });
        chamadas.push(JSON.parse(String(init.body)));
        return Response.json({ erro: 'Atualize a configuração antes de salvar.' }, { status: 409 });
      },
    },
  });
  tela.render('PreReservaConfiguracao');
  tela.efeitos();
  await tique();
  const estado = tela.render('PreReservaConfiguracao');
  assert.match(texto(estado), /orçamento online.*recebedor Pix/);
  assert.equal(achar(achar(estado, 'label', /Piloto ligado/), 'input').props.disabled, true);
  // 05/12/2026: o Edge punha o e-mail salvo no campo de texto antes da senha. A isca de usuário fica logo antes
  // da senha, escondida e fora do Tab; não é controlada e não entra no corpo enviado (conferido abaixo).
  const ordem = elementos(achar(estado, 'form'));
  const isca = ordem.findIndex((e) => e.props.autoComplete === 'username');
  assert.ok(isca >= 0);
  assert.equal(ordem.filter((e) => e.props.autoComplete === 'username').length, 1);
  assert.match(texto(ordem[isca + 1]), /^Sua senha para salvar/);
  assert.deepEqual([ordem[isca].props.tabIndex, ordem[isca].props['aria-hidden'], ordem[isca].props.className, ordem[isca].props.onChange],
    [-1, 'true', 'srOnly', undefined]);
  digitar(estado, /Sua senha/, 'senha sintética');
  await (achar(tela.render('PreReservaConfiguracao'), 'form').props.onSubmit as (e: object) => Promise<void>)({ preventDefault() {} });
  assert.deepEqual(chamadas, ['senha sintética', { habilitada: false, sinalCentavos: 10000, versao: 3 }]);
  assert.match(texto(tela.render('PreReservaConfiguracao')), /Atualize a configuração/);
});

test('revisão extrai o código de comprovante multilinha e envia apenas o código', async () => {
  const dados: preReserva.RevisaoPreReserva = {
    sequencia: 1, sinalCentavos: 10000, aceitoEm: '2026-11-21T12:00Z',
    inicio: '2026-12-21T19:00Z', fim: '2026-12-21T22:00Z', unidade: 'Unidade', salao: 'Salão',
    recebedor: 'Buffet', garantiaAte: null, garantia: null, destinos: [],
  };
  const envios: unknown[] = [];
  const tela = carregarComponente('components/admin/RevisaoPreReserva.tsx', {
    ...deps,
    '@/lib/http/admin-fetch': { adminFetch: async (_: string, init: RequestInit) => {
      envios.push(JSON.parse(String(init.body)));
      return Response.json({ data: {} });
    } },
  });
  const render = () => tela.render('RevisaoPreReserva', { dados, fechamentoId: pedido, atualizar: async () => dados });
  const campo = () => achar(achar(render(), 'label', 'Código do Pix (EndToEndId)'), 'textarea');
  const enviar = () => (achar(render(), 'form').props.onSubmit as (e: object) => void)({ preventDefault() {} });
  assert.equal(campo().props.rows, 2);
  assert.equal(campo().props.required, true);
  const dica = achar(render(), 'small', /Pode colar o texto do comprovante/);
  assert.equal(campo().props['aria-describedby'], dica.props.id);
  digitar(render(), /Valor recebido/, '100,00');

  assert.equal(campo().props.value, '');
  const invalid = new Event('invalid', { cancelable: true });
  (campo().props.onInvalid as (e: Event) => void)(invalid);
  assert.equal(invalid.defaultPrevented, true);
  const mensagemAusente = 'Não achei o código do Pix. Ele começa com E e tem 32 caracteres.';
  const comErro = render();
  const erro = achar(comErro, 'p', mensagemAusente);
  const ordemComErro = elementos(comErro);
  assert.ok(ordemComErro.indexOf(erro) > ordemComErro.indexOf(achar(comErro, 'button', 'Confirmar sinal')));
  assert.equal(erro.props.role, 'alert');
  assert.equal(campo().props['aria-invalid'], true);
  assert.equal(campo().props['aria-describedby'], `${dica.props.id} ${erro.props.id}`);
  assert.equal(envios.length, 0);

  digitar(render(), /Código do Pix/, 'Comprovante Pix\nSem identificador', 'textarea');
  enviar();
  const erroNoEnvio = achar(render(), 'p', mensagemAusente);
  assert.equal(campo().props['aria-invalid'], true);
  assert.equal(campo().props['aria-describedby'], `${dica.props.id} ${erroNoEnvio.props.id}`);
  assert.equal(envios.length, 0);

  digitar(render(), /Código do Pix/, `Comprovante Pix\nID da transação\n${pix}\nValor: R$ 100,00`, 'textarea');
  (campo().props.onBlur as () => void)();
  const comCodigo = render();
  const codigoEncontrado = achar(comCodigo, 'p', `Código encontrado: ${pix}`);
  const ordemComCodigo = elementos(comCodigo);
  assert.ok(ordemComCodigo.indexOf(codigoEncontrado) > ordemComCodigo.indexOf(achar(comCodigo, 'button', 'Confirmar sinal')));
  assert.equal(codigoEncontrado.props.role, 'status');
  assert.equal(campo().props['aria-describedby'], `${dica.props.id} ${codigoEncontrado.props.id}`);
  assert.equal(campo().props['aria-invalid'], false);
  assert.equal(envios.length, 0);
  enviar();
  await tique();
  assert.deepEqual(envios, [{ aceiteSequencia: 1, referencia: pix, valorCentavos: 10000, acao: 'CONFIRMAR' }]);
});

test('revisão recarrega no 409 e pede uma ação separada para confirmar o Pix divergente', async () => {
  const dados: preReserva.RevisaoPreReserva = {
    sequencia: 1, sinalCentavos: 10000, aceitoEm: '2026-11-21T12:00Z',
    inicio: '2026-12-21T19:00Z', fim: '2026-12-21T22:00Z', unidade: 'Unidade', salao: 'Salão',
    recebedor: 'Buffet', garantiaAte: null, garantia: null, destinos: [],
  };
  const envios: Array<{ acao: string }> = [];
  const tela = carregarComponente('components/admin/RevisaoPreReserva.tsx', {
    ...deps,
    '@/lib/http/admin-fetch': { adminFetch: async (_: string, init: RequestInit) => {
      envios.push(JSON.parse(String(init.body)));
      return envios.length === 1
        ? Response.json({ codigo: 'PIX_VALOR_DIVERGENTE', erro: 'Confira o crédito no extrato.' }, { status: 409 })
        : Response.json({ ok: true, data: { motivo: 'VALOR_DIVERGENTE' } });
    } },
  });
  let leituras = 0;
  const render = () => tela.render('RevisaoPreReserva', { dados, fechamentoId: pedido, atualizar: async () => { leituras++; return dados; } });
  digitar(render(), /Valor recebido/, '99,00');
  digitar(render(), /Código do Pix/, pix, 'textarea');
  const segundoPasso = 'Conferi o crédito no extrato. Registrar para devolução';
  assert.ok(!elementos(render()).some((e) => texto(e) === segundoPasso));
  (achar(render(), 'form').props.onSubmit as (e: object) => void)({ preventDefault() {} });
  await tique();
  assert.equal(leituras, 1);
  assert.match(texto(render()), /Confira o crédito no extrato/);
  clicar(render(), segundoPasso);
  await tique();
  assert.equal(leituras, 2);
  assert.deepEqual(envios.map((e) => e.acao), ['CONFIRMAR', 'REGISTRAR_DIVERGENTE_A_DEVOLVER']);
  assert.match(texto(render()), /Recebimento Pix identificado. Valor recebido diferente do sinal/);

  dados.destinos = ['DEVOLVIDO'];
  digitar(render(), /Valor recebido/, '99,00');
  digitar(render(), /Código do Pix/, pix, 'textarea');
  (achar(render(), 'form').props.onSubmit as (e: object) => void)({ preventDefault() {} });
  await tique();
  assert.equal(leituras, 3);
  assert.deepEqual(envios[2], envios[0]);
  assert.match(texto(render()), /Devolvido.*Recebimento Pix identificado. Valor recebido diferente do sinal/);
  assert.doesNotMatch(texto(render()), /Pix registrado para devolução/);
});

test('revisão mantém o pedido recusado quando a leitura da confirmação chega depois', async () => {
  const fechamento = {
    id: pedido, status: 'AGUARDANDO_CONTRATO', dataEvento: '2026-12-21',
    horarioInicio: '16:00', horarioFim: '19:00', valorTabela: 1000, valorNegociado: null,
  };
  const aceite: preReserva.RevisaoPreReserva = {
    sequencia: 1, sinalCentavos: 10000, aceitoEm: '2026-11-21T12:00Z',
    inicio: '2026-12-21T19:00Z', fim: '2026-12-21T22:00Z', unidade: 'Unidade', salao: 'Salão',
    recebedor: 'Buffet', garantiaAte: null, garantia: null, destinos: [],
  };
  const inicial = { fechamento, aprovacoes: [], recusa: 'SEM_CONTRATO', preReserva: aceite };
  const garantiaAte = '2026-11-23T12:00Z';
  const leituraAtrasada = Promise.withResolvers<Response>();
  let leituras = 0;
  const cancelamentos: Array<{ url: string; corpo: unknown }> = [];
  const http = { async adminFetch(url: string, init: RequestInit) {
    if (url.endsWith('/confirmar-sinal') && init.method === 'POST') return Response.json({ data: { garantiaAte } });
    if (url.endsWith('/recusar') && init.method === 'POST') {
      cancelamentos.push({ url, corpo: JSON.parse(String(init.body)) });
      return Response.json({ ok: true });
    }
    assert.equal(url, `/api/admin/fechamentos/${pedido}/revisao`);
    assert.equal(init.method, undefined);
    leituras++;
    if (leituras === 1) return Response.json({ data: inicial });
    if (leituras === 2) return leituraAtrasada.promise;
    assert.equal(leituras, 3);
    return Response.json({ data: {
      fechamento: { ...fechamento, status: 'RECUSADO' }, aprovacoes: [],
      preReserva: { ...aceite, garantiaAte, garantia: 'RECUSA', destinos: ['A_DEVOLVER'] },
    } });
  } };
  const sinal = carregarComponente('components/admin/RevisaoPreReserva.tsx', { ...deps, '@/lib/http/admin-fetch': http });
  const RevisaoPreReserva = sinal.modulo.RevisaoPreReserva;
  const tela = carregarComponente('components/admin/RevisaoComercial.tsx', {
    ...deps,
    '@/lib/http/admin-fetch': http,
    '@/lib/comercial/condicao-pagamento': {},
    '@/lib/contratos/documento/formatters': {
      ...deps['@/lib/contratos/documento/formatters'],
      formatarFormaPagamento: () => 'Pix', formatarCondicaoPix: () => 'À vista',
    },
    './contrato-url': { LISTA_CONTRATOS, urlDoContrato },
    './RevisaoPreReserva': { RevisaoPreReserva },
    './CancelarFechamento': cancelarFechamento(http),
  });
  const render = () => tela.render('default', { fechamentoId: pedido });
  const renderSinal = (revisao: unknown) => sinal.render('RevisaoPreReserva', achar(revisao, RevisaoPreReserva).props);
  render();
  tela.efeitos();
  await tique();
  assert.doesNotMatch(texto(renderSinal(render())), /não está mais aguardando contrato/);
  digitar(renderSinal(render()), /Valor recebido/, '100,00');
  digitar(renderSinal(render()), /Código do Pix/, pix, 'textarea');
  const submeter = (form: ReturnType<typeof achar>) =>
    (form.props.onSubmit as (e: object) => void)({ preventDefault() {} });
  submeter(achar(renderSinal(render()), 'form'));
  await tique();
  assert.equal(leituras, 2);

  // 05/12/2026: "Recusar pedido" virou "Cancelar fechamento" (mesma rota, mesmo diálogo de motivo).
  const janela = achar(render(), 'dialog');
  assert.match(texto(janela), /^Cancelar fechamento\?O cancelamento é definitivo\. O fechamento sairá da fila de contratações\./);
  assert.match(texto(janela), /Se um contrato entrar em preparação antes da confirmação, ele também poderá ser cancelado\./);
  assert.doesNotMatch(texto(render()), /Recusar pedido|Confirmar recusa|A recusa é definitiva/);
  (achar(render(), 'button', 'Cancelar fechamento').props.onClick as (e: object) => void)({ currentTarget: null });
  // Motivo em opções de escolha única (23/11/2026): a janela entrega o componente com o valor e o callback.
  (achar(achar(render(), 'dialog'), MotivoPerda).props.aoMudar as (m: string) => void)('Outro');
  assert.equal(achar(achar(render(), 'dialog'), 'button', 'Confirmar cancelamento').props.disabled, true, '"Outro" exige explicação');
  const observacao = achar(achar(render(), 'dialog'), 'textarea');
  (observacao.props.onChange as (e: object) => void)({ target: { value: ' Recusa de teste ' } });
  assert.equal(achar(achar(render(), 'dialog'), 'button', 'Confirmar cancelamento').props.disabled, false);
  const formulario = achar(achar(render(), 'dialog'), 'form');
  submeter(formulario);
  // Duplo envio: o segundo submit antes da resposta não chama a rota de novo.
  submeter(formulario);
  await tique();
  assert.deepEqual(cancelamentos, [{ url: `/api/admin/fechamentos/${pedido}/recusar`, corpo: { motivo: 'Outro', observacao: 'Recusa de teste' } }]);
  assert.equal(leituras, 3);
  assert.match(texto(render()), /Fechamento cancelado\./);
  assert.match(texto(render()), /Estado: RECUSADO/);

  leituraAtrasada.resolve(Response.json({ data: {
    ...inicial, preReserva: { ...aceite, garantiaAte, garantia: 'ATIVA', destinos: ['EM_GARANTIA'] },
  } }));
  await tique();
  const estado = render();
  assert.match(texto(estado), /Estado: RECUSADO/);
  assert.doesNotMatch(texto(estado), /Cancelar fechamento/);
  assert.doesNotMatch(texto(renderSinal(estado)), /Pré-reserva garantida até/);
  // Pedido recusado: o formulário continua (a família pode pagar depois), com o aviso de devolução.
  assert.match(texto(renderSinal(estado)), /não está mais aguardando contrato.*fila de devolução, sem garantir o horário/);
  assert.ok(achar(renderSinal(estado), 'form'));
});

for (const status of [403, 409, 503, 500]) {
  test(`revisão: cancelar fechamento com HTTP ${status} mostra a mensagem do servidor e ${status === 500 ? 'não relê' : 'relê a revisão'}`, async () => {
    const fechamento = {
      id: pedido, status: 'AGUARDANDO_CONTRATO', dataEvento: '2026-12-21',
      horarioInicio: '16:00', horarioFim: '19:00', valorTabela: 1000, valorNegociado: null,
    };
    let leituras = 0, envios = 0;
    const http = { async adminFetch(url: string, init: RequestInit = {}) {
      if (url.endsWith('/recusar') && init.method === 'POST') { envios++; return Response.json({ erro: `Recusa do servidor ${status}.` }, { status }); }
      if (!url.endsWith('/revisao')) return Response.json({ erro: 'sem contrato' }, { status: 404 });
      leituras++;
      return Response.json({ data: { fechamento, aprovacoes: [], recusa: 'COM_PREPARACAO' } });
    } };
    const tela = carregarComponente('components/admin/RevisaoComercial.tsx', {
      ...deps,
      '@/lib/http/admin-fetch': http,
      '@/lib/comercial/condicao-pagamento': {},
      '@/lib/contratos/documento/formatters': { ...deps['@/lib/contratos/documento/formatters'], formatarFormaPagamento: () => 'Pix', formatarCondicaoPix: () => 'À vista' },
      './contrato-url': { LISTA_CONTRATOS, urlDoContrato },
      './RevisaoPreReserva': { RevisaoPreReserva: () => null },
      './CancelarFechamento': cancelarFechamento(http),
    });
    const render = () => tela.render('default', { fechamentoId: pedido });
    render();
    tela.efeitos();
    await tique();
    const leiturasAntes = leituras;
    assert.match(texto(achar(render(), 'dialog')), /O contrato em preparação será cancelado junto com o fechamento\./);
    (achar(render(), 'button', 'Cancelar fechamento').props.onClick as (e: object) => void)({ currentTarget: null });
    (achar(achar(render(), 'dialog'), MotivoPerda).props.aoMudar as (m: string) => void)('Preço');
    (achar(achar(render(), 'dialog'), 'form').props.onSubmit as (e: object) => void)({ preventDefault() {} });
    await tique();
    assert.equal(envios, 1);
    assert.equal(leituras - leiturasAntes, status === 500 ? 0 : 1);
    assert.equal(texto(achar(render(), 'p', `Recusa do servidor ${status}.`)), `Recusa do servidor ${status}.`);
    assert.equal(achar(render(), 'p', `Recusa do servidor ${status}.`).props.role, 'alert');
    assert.doesNotMatch(texto(render()), /Fechamento cancelado/);
    assert.equal(achar(render(), 'button', 'Cancelar fechamento').props.disabled, false, 'libera a tela depois da resposta');
  });
}

test('revisão: o "Recusar" da condição comercial continua com o nome próprio', () => {
  const fonte = readFileSync('components/admin/RevisaoComercial.tsx', 'utf8');
  assert.match(fonte, /onClick=\{\(\) => decidir\("RECUSAR"\)\}>Recusar<\/button>/);
  assert.doesNotMatch(fonte, /Recusar pedido|Confirmar recusa|Pedido recusado/);
});

const pedidoCanonico = 'abcdef12-abcd-4def-8abc-abcdef123456';
for (const { idNaUrl, cenario, recusaInicial } of [
  { idNaUrl: pedidoCanonico, cenario: 'contrato já em preparação', recusaInicial: 'COM_PREPARACAO' },
  { idNaUrl: pedidoCanonico.toUpperCase(), cenario: 'UUID em maiúsculas e mesmo Pix reenviado', recusaInicial: 'COM_PREPARACAO' },
  { idNaUrl: pedidoCanonico, cenario: 'contrato entra em preparação durante a confirmação', recusaInicial: 'SEM_CONTRATO' },
]) {
  test(`revisão exibe o aceite e os atalhos que chegam após a confirmação do sinal (${cenario})`, async () => {
    const aceite: preReserva.RevisaoPreReserva = {
      sequencia: 1, sinalCentavos: 10000, aceitoEm: '2026-11-21T12:00Z',
      inicio: '2026-12-21T19:00Z', fim: '2026-12-21T22:00Z', unidade: 'Unidade', salao: 'Salão',
      recebedor: 'Buffet', garantiaAte: null, garantia: null, destinos: [],
    };
    const garantiaAte = '2026-11-23T12:00Z';
    const contratoId = '22222222-2222-4222-8222-222222222222';
    const consulta = Promise.withResolvers<Response>();
    let leituras = 0;
    let consultas = 0;
    const envios: Array<{ url: string; corpo: unknown }> = [];
    const http = { async adminFetch(url: string, init: RequestInit) {
      if (url === `/api/admin/contratos?fechamentoId=${idNaUrl}`) {
        consultas++;
        return consulta.promise;
      }
      if (url.endsWith('/confirmar-sinal')) {
        assert.equal(init.method, 'POST');
        envios.push({ url, corpo: JSON.parse(String(init.body)) });
        if (url !== `/api/admin/fechamentos/${pedidoCanonico}/confirmar-sinal`) {
          return Response.json({ codigo: 'PIX_JA_LANCADO', erro: 'Pix já lançado em outro pedido.' }, { status: 409 });
        }
        return Response.json({ data: { garantiaAte } });
      }
      assert.equal(url, `/api/admin/fechamentos/${idNaUrl}/revisao`);
      leituras++;
      return Response.json({ data: {
        fechamento: {
          id: pedidoCanonico, status: 'AGUARDANDO_CONTRATO', dataEvento: '2026-12-21',
          horarioInicio: '16:00', horarioFim: '19:00', valorTabela: 1000, valorNegociado: null,
        },
        aprovacoes: [], recusa: leituras === 1 ? recusaInicial : 'COM_PREPARACAO',
        preReserva: leituras === 1 ? aceite : { ...aceite, garantiaAte, garantia: 'ATIVA', destinos: ['EM_GARANTIA'] },
      } });
    } };
    const sinal = carregarComponente('components/admin/RevisaoPreReserva.tsx', { ...deps, '@/lib/http/admin-fetch': http });
    const { RevisaoPreReserva } = sinal.modulo;
    const tela = carregarComponente('components/admin/RevisaoComercial.tsx', {
      ...deps,
      '@/lib/http/admin-fetch': http,
      '@/lib/comercial/condicao-pagamento': {},
      '@/lib/contratos/documento/formatters': {
        ...deps['@/lib/contratos/documento/formatters'], formatarFormaPagamento: () => 'Pix',
        formatarCondicaoPix: () => 'À vista',
      },
      './contrato-url': { pedidoDaUrl, LISTA_CONTRATOS, urlDoContrato },
      './RevisaoPreReserva': { RevisaoPreReserva },
      './CancelarFechamento': cancelarFechamento(http),
    });
    const render = () => tela.render('default', { fechamentoId: idNaUrl });
    const renderSinal = () => sinal.render('RevisaoPreReserva', achar(render(), RevisaoPreReserva).props);
    render();
    tela.efeitos();
    await tique();
    assert.equal(consultas, recusaInicial === 'SEM_CONTRATO' ? 0 : 1);
    assert.match(texto(renderSinal()), /Aceito em/);
    async function confirmarMesmoPix() {
      digitar(renderSinal(), /Valor recebido/, '100,00');
      digitar(renderSinal(), /Código do Pix/, pix, 'textarea');
      (achar(renderSinal(), 'form').props.onSubmit as (e: object) => void)({ preventDefault() {} });
      await tique();
    }
    await confirmarMesmoPix();
    assert.equal(leituras, 2);
    assert.match(texto(renderSinal()), /Pré-reserva garantida até/);
    assert.doesNotMatch(texto(render()), /Abrir contrato para assinar/);

    consulta.resolve(Response.json({ data: { versao: { contratoId } } }));
    await tique();
    const estado = render();
    assert.equal(consultas, 1);
    assert.equal(achar(estado, 'a', 'Abrir contrato para assinar').props.href, `/admin/contratos?contratoId=${contratoId}`);
    assert.equal(achar(estado, 'a', 'Abrir Resumo da Contratação').props.href, `/api/admin/contratos/resumo?fechamentoId=${idNaUrl}`);

    if (idNaUrl !== pedidoCanonico) {
      await confirmarMesmoPix();
      assert.equal(leituras, 3);
      assert.equal(consultas, 1);
      assert.equal(envios.length, 2);
      assert.equal(envios[0].url, `/api/admin/fechamentos/${pedidoCanonico}/confirmar-sinal`);
      assert.deepEqual(envios[1], envios[0]);
      assert.match(texto(renderSinal()), /Sinal registrado/);
      assert.doesNotMatch(texto(renderSinal()), /Pix já lançado em outro pedido/);
    }
  });
}

test('fila só permite baixa após assunção e recarrega no conflito; histórico mostra os dois autores', async () => {
  const movimento = {
    fechamento_id: pedido, end_to_end_id: pix, motivo: 'VALOR_DIVERGENTE', valor_centavos: '9900',
    situacao: 'A_DEVOLVER', responsavel_nome: null,
  };
  let leituras = 0;
  const tela = carregarComponente('app/admin/financeiro/devolucoes-pre-reserva/page.tsx', {
    ...deps,
    '@/lib/http/admin-fetch': { adminFetch: async (url: string, init: RequestInit) => {
      if (init.method === 'POST') {
        assert.ok(url.endsWith('/assumir'));
        return Response.json({ erro: 'Outra pessoa assumiu este Pix.' }, { status: 409 });
      }
      if (url.endsWith('?historico=1')) return Response.json({ data: [
        { ...movimento, situacao: 'DEVOLVIDO', responsavel_nome: 'Gestora A', devolvido_por_nome: 'Gestor B' },
      ] });
      leituras++;
      return Response.json({ data: leituras === 1 ? [movimento] : [
        { ...movimento, situacao: 'EM_DEVOLUCAO', responsavel_nome: 'Gestora A' },
      ] });
    } },
  });
  tela.render();
  tela.efeitos();
  await tique();
  assert.doesNotMatch(texto(tela.render()), /Dar baixa/);
  clicar(tela.render(), 'Assumir');
  await tique();
  assert.equal(leituras, 2);
  assert.match(texto(tela.render()), /Outra pessoa assumiu este Pix/);
  clicar(tela.render(), 'Dar baixa');
  assert.match(texto(tela.render()), /Valor integral.*Data da saída.*Hora da saída.*Conferi a saída no extrato/);
  clicar(tela.render(), 'Histórico');
  tela.render();
  tela.efeitos();
  await tique();
  assert.match(texto(tela.render()), /Assumiu Gestora A.*Baixou Gestor B/);
  assert.doesNotMatch(texto(tela.render()), /Dar baixa/);
});

function carregarAgenda(adminFetch: (url: string, init: RequestInit) => Promise<Response>) {
  return carregarComponente('components/admin/AdminDisponibilidade.tsx', {
    ...deps,
    './SaloesDoDia': { SaloesDoDia: () => null },
    // Fechamento negociado (etapa 3): testado em components/admin/fechamentos-negociados/telas.test.ts.
    './fechamentos-negociados/PropostasDaData': { usePropostasDaData: () => null, blocoPropostasDaData: () => null, enderecoNovoNegociado: () => '' },
    // Etapa A (motivo da indisponibilidade): leitura própria, testada em lib/agenda/ocupantes-do-dia*.test.ts.
    './CausasDaIndisponibilidade': { CausasDetalhadas: () => null, resumoDasCausas: () => '', useCausasDoDia: () => () => null },
    './DescontoDaData': { default: () => null },
    './DescontosDoDia': { DescontosDoDia: () => null, linhasDoDia: () => [] },
    '@/components/disponibilidade/desconto-tela': { descontoDoDia: () => null, seloDoCliente: () => null, pixAvistaDoJson: () => null },
    './AdminDisponibilidade.module.css': cssFalso,
    '@/components/fechamento/data': { PACOTES: [] },
    '@/components/fechamento/periodos': periodos,
    '@/lib/agenda/disponibilidade': agenda,
    '@/lib/comercial/descontos-dia': {},
    '@/lib/comercial/promocoes-pacote': { campoPromocoes: () => ({}) },
    '@/lib/http/admin-fetch': { adminFetch },
  });
}

function abrirPrimeiroDia(arvore: unknown) {
  abrirDia(arvore, '-01');
}

function abrirDia(arvore: unknown, sufixo: string) {
  const dia = elementos(arvore).find((e) => e.type === 'button' && String((e as { key?: string }).key).endsWith(sufixo));
  assert.ok(dia);
  (dia.props.onClick as () => void)();
}

/**
 * Etapa A r1 (Astra P3-2): a Agenda com o CausasDaIndisponibilidade real e o adminFetch controlado. O mês tem os dias 01
 * e 02 indisponíveis no turno (16:00 padrão e 16:30 alternativa); a rota das causas responde pelo `causas` do teste.
 */
function carregarAgendaComCausas(causas: (url: URL) => Promise<Response>) {
  const adminFetch = async (url: string) => {
    const u = new URL(url, 'http://localhost');
    if (u.pathname === '/api/admin/agenda/ocupantes-do-dia') return causas(u);
    const inicio = u.searchParams.get('inicio')!;
    const horarios = [
      { ajusteMinutos: 0, inicio: '16:00', fim: '20:00', status: 'INDISPONIVEL' },
      { ajusteMinutos: 30, inicio: '16:30', fim: '20:30', status: 'INDISPONIVEL' },
    ];
    return Response.json({ dias: [inicio, inicio.replace(/-01$/, '-02')].map((data) => ({
      data, periodos: [{ configuracaoId: 'turno', codigo: 'TURNO_1', horarios }],
    })) });
  };
  return carregarComponente('components/admin/AdminDisponibilidade.tsx', {
    ...deps,
    './SaloesDoDia': { SaloesDoDia: () => null },
    // Fechamento negociado (etapa 3): testado em components/admin/fechamentos-negociados/telas.test.ts.
    './fechamentos-negociados/PropostasDaData': { usePropostasDaData: () => null, blocoPropostasDaData: () => null, enderecoNovoNegociado: () => '' },
    './CausasDaIndisponibilidade': moduloReal('components/admin/CausasDaIndisponibilidade.tsx', {
      '@/lib/http/admin-fetch': { adminFetch },
      '@/lib/pre-reserva/apresentacao-admin': preReserva,
    }),
    './DescontoDaData': { default: () => null },
    './DescontosDoDia': { DescontosDoDia: () => null, linhasDoDia: () => [] },
    '@/components/disponibilidade/desconto-tela': { descontoDoDia: () => null, seloDoCliente: () => null, pixAvistaDoJson: () => null },
    './AdminDisponibilidade.module.css': cssFalso,
    '@/components/fechamento/data': { PACOTES: [] },
    '@/components/fechamento/periodos': periodos,
    '@/lib/agenda/disponibilidade': agenda,
    '@/lib/comercial/descontos-dia': {},
    '@/lib/comercial/promocoes-pacote': { campoPromocoes: () => ({}) },
    '@/lib/http/admin-fetch': { adminFetch },
  });
}

const festaDe = (aniversariante: string, inicio: string, fim: string) => ({
  tipo: 'FESTA', origem: 'CONFIRMADA', regra: 'SOBREPOSICAO', inicio, fim, salao: 'Salão Azul', aviso: null,
  contratante: 'Ana Souza', aniversariante, idade: 6, tema: 'Fundo do mar', pacote: 'Completa', convidados: 80,
  link: `/admin/festas/${pedido}`, garantidaAte: null,
});

const respostaCausas = (aniversariante: string) => Response.json({ ok: true, data: { suportado: true, periodos: [{
  configuracaoId: 'turno', horarios: [
    { inicio: '16:00', fim: '20:00', ajusteMinutos: 0, causas: [festaDe(aniversariante, '16:00', '20:00')] },
    { inicio: '16:30', fim: '20:30', ajusteMinutos: 30, causas: [festaDe(aniversariante, '16:00', '20:00'), { tipo: 'OCUPADO', texto: 'Horário ocupado' }] },
  ] }] } });

function leituraDasCausas(arvore: unknown) {
  const card = elementos(arvore).find((e) => String(e.props.className ?? '').includes('physicalStatus'));
  assert.ok(card);
  const detalhe = elementos(card).find((e) => typeof e.type === 'function' && (e.type as { name?: string }).name === 'CausasDetalhadas');
  const alternativa = elementos(arvore).filter((e) => e.type === 'b' && /Indisponível/.test(texto(e))).map(texto);
  return { detalhe: detalhe ? texto((detalhe.type as (p: object) => unknown)(detalhe.props)) : null, alternativa };
}

async function selecionarDia(tela: ReturnType<typeof carregarComponente>, sufixo: string) {
  abrirDia(tela.render(), sufixo);
  tela.render();
  tela.efeitos();
}

test('agenda mostra a causa real: detalhe no card e resumo na alternativa (Etapa A)', async () => {
  const pedidas: string[] = [];
  const tela = carregarAgendaComCausas(async (u) => { pedidas.push(u.searchParams.get('data')!); return respostaCausas('Bia'); });
  tela.render();
  tela.efeitos();
  await tique();
  await selecionarDia(tela, '-01');
  await tique();
  const { detalhe, alternativa } = leituraDasCausas(tela.render());
  assert.equal(pedidas.length, 1);
  assert.match(pedidas[0], /-01$/);
  assert.match(detalhe ?? '', /Festa 16:00–20:00 · Salão Azul \(no mesmo horário\)/);
  assert.match(detalhe ?? '', /Contratante: Ana Souza · Aniversariante: Bia \(6 anos\)/);
  assert.match(detalhe ?? '', /Tema: Fundo do mar · Pacote: Completa · Convidados: 80/);
  assert.deepEqual(alternativa, [
    '× Indisponível: Festa de Bia 16:00–20:00 (no mesmo horário)',
    '× Indisponível: Festa de Bia 16:00–20:00 (no mesmo horário); Horário ocupado',
  ]);
});

test('agenda: troca de data com respostas em ordem inversa mostra só as causas do dia aberto', async () => {
  const pendentes = new Map<string, (r: Response) => void>();
  const tela = carregarAgendaComCausas((u) => new Promise((resolver) => { pendentes.set(u.searchParams.get('data')!.slice(-2), resolver); }));
  tela.render();
  tela.efeitos();
  await tique();
  await selecionarDia(tela, '-01');
  await selecionarDia(tela, '-02');
  assert.deepEqual([...pendentes.keys()], ['01', '02']);
  pendentes.get('02')!(respostaCausas('Dia Dois'));
  await tique();
  assert.match(leituraDasCausas(tela.render()).detalhe ?? '', /Aniversariante: Dia Dois/);
  // A resposta do dia 01 chega depois: não substitui a do dia aberto.
  pendentes.get('01')!(respostaCausas('Dia Um'));
  await tique();
  const depois = leituraDasCausas(tela.render());
  assert.match(depois.detalhe ?? '', /Aniversariante: Dia Dois/);
  assert.doesNotMatch(JSON.stringify(depois), /Dia Um/);
});

for (const [caso, resposta] of [
  ['erro da rota', () => Response.json({ ok: false }, { status: 500 })],
  ['suportado=false', () => Response.json({ ok: true, data: { suportado: false, periodos: [] } })],
] as const) {
  test(`agenda sem causas (${caso}): só "× Indisponível", sem detalhe`, async () => {
    const tela = carregarAgendaComCausas(async () => resposta());
    tela.render();
    tela.efeitos();
    await tique();
    await selecionarDia(tela, '-01');
    await tique();
    const { detalhe, alternativa } = leituraDasCausas(tela.render());
    assert.equal(detalhe, null);
    assert.deepEqual(alternativa, ['× Indisponível', '× Indisponível']);
  });
}

test('agenda marca somente ocupações projetadas e atualiza o dia aberto', async () => {
  let leituras = 0;
  const tela = carregarAgenda(async (url) => {
    const q = new URL(url, 'http://localhost').searchParams;
    assert.equal(q.get('preReservas'), '1');
    const data = q.get('inicio')!;
    const ocupacao = { data, inicio: '16:00', fim: '20:00', garantiaAte: `${data}T21:00Z`, salao: 'Salão A' };
    return Response.json({ preReservas: ++leituras === 1
      ? [{ ...ocupacao, fechamentoId: pedido }, { ...ocupacao, fechamentoId: null, inicio: '11:00' }]
      : [] });
  });
  tela.render();
  tela.efeitos();
  await tique();
  abrirPrimeiroDia(tela.render());
  const selecionado = tela.render();
  const rotulo = /Pré-reserva garantida até .*18:00/;
  assert.equal(achar(selecionado, 'a', rotulo).props.href, `/admin/fechamentos/${pedido}/revisao`);
  assert.equal(elementos(selecionado).filter((e) => e.type === 'b' && rotulo.test(texto(e))).length, 2);
  await clicar(selecionado, '↻');
  assert.doesNotMatch(texto(tela.render()), /Pré-reserva garantida/);
});

for (const statusAntigo of [200, 500]) {
  test(`agenda preserva garantias do mês visível quando a atualização antiga termina depois (HTTP ${statusAntigo})`, async () => {
    const consultas: Array<{ data: string; resolver: (r: Response) => void }> = [];
    const tela = carregarAgenda((url) => new Promise((resolver) => {
      const data = new URL(url, 'http://localhost').searchParams.get('inicio')!;
      consultas.push({ data, resolver });
    }));
    tela.render();
    tela.efeitos();
    consultas[0].resolver(Response.json({}));
    await tique();

    const antiga = clicar(tela.render(), '↻');
    clicar(tela.render(), '→');
    tela.render();
    tela.efeitos();
    const [mesA, mesB] = consultas.slice(1);
    assert.notEqual(mesA.data, mesB.data);
    mesB.resolver(Response.json({ preReservas: [{
      data: mesB.data, inicio: '16:00', fim: '20:00', garantiaAte: `${mesB.data}T21:00Z`, fechamentoId: pedido, salao: 'Salão B',
    }] }));
    await tique();
    abrirPrimeiroDia(tela.render());
    const rotulo = /Pré-reserva garantida até .*18:00/;
    assert.ok(achar(tela.render(), 'a', rotulo));

    mesA.resolver(Response.json({ preReservas: [] }, { status: statusAntigo }));
    await antiga;
    const estado = tela.render();
    assert.equal(achar(estado, 'a', rotulo).props.href, `/admin/fechamentos/${pedido}/revisao`);
    assert.equal(achar(estado, 'button', '↻').props.disabled, false);
    assert.doesNotMatch(texto(estado), /Não foi possível carregar a disponibilidade/);
  });
}

test('agenda relê o mês A quando o bloqueio termina após navegar de A para B e voltar', async () => {
  const gravacao = Promise.withResolvers<Response>();
  const consultas: string[] = [];
  const envios: unknown[] = [];
  let bloqueado = false;
  const tela = carregarAgenda(async (url, init) => {
    if (init.method === 'POST') {
      envios.push(JSON.parse(String(init.body)));
      return gravacao.promise;
    }
    const data = new URL(url, 'http://localhost').searchParams.get('inicio')!;
    consultas.push(data);
    return Response.json({ dias: [{ data, periodos: [{
      configuracaoId: 'turno', codigo: 'TURNO_1',
      horarios: [{ ajusteMinutos: 0, inicio: '16:00', fim: '20:00', status: bloqueado ? 'INDISPONIVEL' : 'DISPONIVEL' }],
    }] }] });
  });
  async function aplicarConsulta() {
    tela.render();
    tela.efeitos();
    await tique();
  }
  function disponibilidade() {
    return texto(elementos(tela.render()).find((elemento) => elemento.props.className?.toString().includes('physicalStatus')));
  }

  await aplicarConsulta();
  abrirPrimeiroDia(tela.render());
  clicar(tela.render(), '⊘ Bloquear esta data');
  digitar(tela.render(), /Motivo obrigatório/, 'Manutenção');
  clicar(tela.render(), 'Criar bloqueio físico');
  assert.deepEqual(envios, [{
    tipo: 'criar_bloqueio', data: consultas[0], escopo: 'horario', configuracaoId: 'turno', motivo: 'Manutenção',
  }]);

  clicar(tela.render(), '→');
  await aplicarConsulta();
  clicar(tela.render(), '←');
  await aplicarConsulta();
  const [mesA, mesB] = consultas;
  assert.notEqual(mesA, mesB);
  assert.deepEqual(consultas, [mesA, mesB, mesA]);
  abrirPrimeiroDia(tela.render());
  assert.match(disponibilidade(), /Disponibilidade físicaDisponível/);

  bloqueado = true;
  gravacao.resolve(Response.json({ ok: true }));
  await tique();
  assert.deepEqual(consultas, [mesA, mesB, mesA, mesA]);
  assert.match(disponibilidade(), /Disponibilidade físicaIndisponível/);
  assert.match(texto(tela.render()), /Alteração salva/);
});

test('GET da agenda inclui link comercial para Equipe da empresa comprovada', async () => {
  const empresaId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const data = '2026-11-21';
  const ocupacao = { data, inicio: '16:00', fim: '20:00', garantiaAte: `${data}T21:00Z`, salao: 'Salão A', fechamentoId: pedido };
  // Etapa A r2 (Astra P1), pela empresa desde 05/12/2026 (decisão de Felipe): a lista
  // identificada sai quando a ocupação e o fechamento são da empresa comprovada, com ou
  // sem unidade e dentro ou fora do regime; a linha traz a empresa para a prova (a unidade só entra no filtro de conflito por recurso),
  // e elas não vão no JSON. Linha de outra empresa ou sem empresa não sai (defesa além do SQL).
  const linha = { ...ocupacao, empresaId, estabelecimentoId: null };
  const carregar = (regime: boolean, linhas: object[] = [linha]) => {
    const tx = executorFalso([
      [/to_regprocedure/, () => [{ instalada: true }]],
      [/FROM kidmais094_ocupacoes/, () => linhas],
    ]);
    const inertes = Object.fromEntries([
      'agenda/trava-configuracao', 'comercial/pacotes-v1', 'comercial/repositories',
      'fechamentos/rota-publica', 'comercial/cotacao-publica', 'comercial/descontos-dia',
      'disponibilidade/bloqueios-legados', 'disponibilidade/config-legada-armazem', 'enderecos/roteamento',
      // A regra de pertencimento (lib/agenda/ocupantes-do-dia) vem real; o banco chega só por import transitivo.
      'db/postgres',
    ].map((id) => [`lib/${id}`, {}]));
    const { GET } = carregarModulo('app/api/admin/disponibilidade/route.ts', {
      ...inertes,
      'next/server': { NextResponse: { json: Response.json } },
      'lib/http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({ papel: 'ADMINISTRATIVO' }) },
      'lib/http/api-response': { apiErrorResponse: (erro: unknown) => { throw erro; } },
      'lib/saas/provar-tenant': {
        withTenantTransaction: (_: unknown, __: unknown, consultar: (db: typeof tx, tenant: object) => unknown) =>
          consultar(tx, { empresaComprovada: empresaId, papelAtual: 'ADMINISTRATIVO' }),
      },
      'lib/disponibilidade/escopo': {
        escopoDaEmpresa: (_: unknown, empresa: string) => ({ empresaId: empresa, estabelecimentoId: null }),
        agendaPorEscopoInstalada: async () => false,
        escopoEUnidadesDaEmpresa: async (_: unknown, empresa: string) => ({
          escopo: { empresaId: empresa, estabelecimentoId: null }, porEscopo: false, unidades: [],
          emRegime: regime, principalId: regime ? 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' : null,
        }),
      },
      'lib/disponibilidade/services': {
        duracaoAceita: () => null, duracaoDoPacoteDaEmpresa: async () => 240, consultarDisponibilidadeData: async () => ({}),
      },
      // Sem a 133 (Agenda lenta F6), como em staging e production hoje: a projeção segue na 094.
      'lib/disponibilidade/repositories': {
        listarTodosBloqueiosAtivos: async () => [],
        ocupacoesPorEmpresaInstaladas: async () => false,
        fonteOcupacoesDoRecurso: (v133: boolean) => (v133 ? 'kidmais133_ocupacoes_escopo($1::date,$2::date,$3::uuid,$4::uuid) o' : 'kidmais094_ocupacoes($1::date,$2::date) o'),
      },
      'lib/disponibilidade/config-legada': { ehDonaDaConfigLegada: async () => false },
      'lib/comercial/disponibilidade-pacote-publica': { pacotesDaAgendaDaEmpresa: async () => null },
      'lib/comercial/descontos-dia-publico': { descontosPublicosDaEmpresa: async () => null },
    }) as { GET: (r: { nextUrl: URL }) => Promise<Response> };
    return { GET, tx };
  };
  const url = new URL(`http://localhost/api/admin/disponibilidade?data=${data}&preReservas=1`);

  const noRegime = carregar(true);
  const resposta = await noRegime.GET({ nextUrl: url });
  assert.equal(resposta.status, 200);
  assert.deepEqual((await resposta.json()).preReservas, [ocupacao]);
  const projecao = noRegime.tx.executados.find(({ sql }) => /FROM kidmais094_ocupacoes/.test(sql));
  assert.ok(projecao);
  assert.match(projecao.sql, /o\.fechamento_id AS "fechamentoId"/);
  assert.match(projecao.sql, /o\.empresa_id=\$3/);
  assert.match(projecao.sql, /JOIN fechamentos f ON \(f\.empresa_id,f\.id\)=\(o\.empresa_id,o\.fechamento_id\)/);
  assert.doesNotMatch(projecao.sql, /f\.estabelecimento_id/, 'a unidade do fechamento não entra mais na prova');
  assert.deepEqual(projecao.params, [data, data, empresaId, null]);

  // Fora do regime, vista sem unidade (empresa sem unidade agendável): a empresa basta.
  const foraDoRegime = carregar(false);
  const tambem = await foraDoRegime.GET({ nextUrl: url });
  assert.equal(tambem.status, 200);
  assert.deepEqual((await tambem.json()).preReservas, [ocupacao]);

  // Linha de outra empresa ou sem empresa (se o SQL deixasse passar): fora da lista, sem id.
  const alheias = carregar(false, [
    { ...linha, empresaId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', fechamentoId: 'f-alheio' },
    { ...linha, empresaId: null, fechamentoId: 'f-sem-empresa' },
  ]);
  const corpo = await (await alheias.GET({ nextUrl: url })).json();
  assert.deepEqual(corpo.preReservas, []);
  assert.ok(!/f-alheio|f-sem-empresa/.test(JSON.stringify(corpo)));
});
