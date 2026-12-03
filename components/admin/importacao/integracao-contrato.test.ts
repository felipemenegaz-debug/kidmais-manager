import { cadastroBase } from '../../../lib/contratos/integracao-importados/fixtures.ts';
import * as cadastro from '../../../lib/clientes/cadastro-contratual.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as form from './integracao-form.ts';
import { achar, carregarComponente, cssFalso, elementos, texto, tique, type Elemento } from '../teste-componente.ts';
import * as errosFormulario from '../../../lib/ui/erros-formulario.ts';

/** Mecanismo compartilhado de erros de formulário (N1/N2), real, com CSS falso. */
const ErrosFormulario = carregarComponente('components/ui/ErrosFormulario.tsx', { '@/lib/ui/erros-formulario': errosFormulario, './erros-formulario.module.css': cssFalso }).modulo;

const IMP = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const opcoes = {
  disponivel: true, hoje: '2026-10-02', integracao: null,
  cliente: { id: 'c1', nome: 'Ana Souza', ativo: true, cadastro: cadastroBase() },
  documento: { pacote: 'Festa Completa 2019', aniversariante: 'Lia', tema: 'Fundo do mar' },
  sugestao: { evento: { data: '2026-11-14', horarioInicio: '14:00', horarioFim: '18:00', convidados: 80 }, valorContratadoCentavos: 850000, condicaoDocumento: 'Entrada de 30% e saldo à vista', parcelasPrevistas: [{ valorCentavos: 255000, vencimento: '2026-08-01' }, { valorCentavos: 595000, vencimento: '2026-11-14' }] },
  estabelecimentos: [{ id: 'u1', nome: 'Unidade Centro' }],
  pacotes: [{ id: 'p1', codigo: 'COMPLETA', nome: 'Festa Completa', duracaoMinutos: 240, ativo: true }],
  formas: ['PIX'], declaracao: 'Conferi o documento original assinado em papel.',
};
const resumo = {
  contrato: { cliente: 'Ana Souza', pacoteDocumento: 'Festa Completa 2019', pacoteReferencia: 'Festa Completa (COMPLETA)', unidade: 'Unidade Centro', valorContratadoCentavos: 850000, conferencia: 'Contrato assinado em papel.' },
  festa: { data: '2026-11-14', horarioInicio: '14:00', horarioFim: '18:00', convidados: 80, aniversariante: 'Lia', tema: 'Fundo do mar', aniversarianteCadastro: 'NOVO' },
  agenda: { ocupa: true, descricao: 'Ocupa a agenda em 14/11/2026, das 14:00 às 18:00 (Unidade Centro).' },
  financeiro: { situacao: 'PARCIALMENTE_PAGO', contratadoCentavos: 850000, recebidoCentavos: 255000, saldoCentavos: 595000, parcelas: [], recebimentos: [{ numero: 1, valorCentavos: 255000, data: '2026-08-03', forma: 'PIX' }], aReceber: [{ numero: 2, valorCentavos: 595000, vencimento: '2026-11-14', situacao: 'A_RECEBER', recebidaEm: null, forma: null }] },
  campos: [],
};

type Vinculo = { fechamentoId: string; contratoId: string | null; status: string; data?: string; alcance?: string; horario: string; comPagamento: boolean; importado: boolean; sinais: string[] };
function montar(confirmarResposta: () => Promise<unknown>, opcoesTeste: { reautenticacao?: unknown; vinculos?: Vinculo[]; integracao?: unknown; onIntegrado?(r: unknown): void; rascunho?: Record<string, unknown>; onOcupado?(v: boolean): void;
  /** S-E restante: salões por unidade nas opções e o resumo devolvido pela simulação. */
  saloes?: unknown; resumo?: unknown } = {}) {
  const resumoSim = opcoesTeste.resumo ?? resumo;
  const chamadas: Array<{ fn: string; args: unknown[] }> = [];
  const Link = 'a';
  const tela = carregarComponente('components/admin/importacao/IntegracaoContrato.tsx', {
    'next/link': { default: Link },
    '../CamposCadastroContratual': { default: 'fieldset' },
    '@/lib/clientes/cadastro-contratual': cadastro,
    '@/lib/http/admin-fetch': {
      adminFetch: async () => new Response(),
      // A reautenticação com renovação anunciada (a mesma do Perfil da empresa): sem ela a troca de sessão descarta a página.
      reautenticarSessao: async (...args: unknown[]) => { chamadas.push({ fn: 'reautenticar', args }); return opcoesTeste.reautenticacao ?? { ok: true }; },
    },
    './integracao-form': form,
    './importacao.module.css': cssFalso, './integracao.module.css': cssFalso,
    '@/components/ui/ErrosFormulario': ErrosFormulario, '@/lib/ui/erros-formulario': errosFormulario,
    './cliente-integracao': {
      lerOpcoes: async () => ({ ok: true, dados: { ...structuredClone(opcoes), ...(opcoesTeste.integracao ? { integracao: opcoesTeste.integracao } : {}), ...(opcoesTeste.saloes ? { saloes: opcoesTeste.saloes } : {}) } }),
      lerOpcoesRascunho: async () => { chamadas.push({ fn: 'lerOpcoesRascunho', args: [] }); return { ok: true, dados: opcoesTeste.rascunho }; },
      simularRascunho: async (...args: unknown[]) => { chamadas.push({ fn: 'simularRascunho', args }); return { ok: true, dados: { integrada: false, pronto: true, bloqueios: [], avisos: [], resumo: resumoSim, resumoHash: 'b'.repeat(64), planoHash: 'd'.repeat(64), possiveisVinculos: [] } }; },
      confirmarRascunho: async (...args: unknown[]) => { chamadas.push({ fn: 'confirmarRascunho', args }); return confirmarResposta(); },
      novaChave: () => '88888888-8888-4888-8888-888888888888',
      simular: async (...args: unknown[]) => { chamadas.push({ fn: 'simular', args }); const d = args[2] as { conferenciaDeclarada: boolean; outroContratoConfirmado: boolean; motivoOutroContrato: string };
        const vinculos = opcoesTeste.vinculos ?? [];
        const decidido = !vinculos.length || (d.outroContratoConfirmado && d.motivoOutroContrato.length >= 5);
        return { ok: true, dados: { integrada: false, pronto: decidido, bloqueios: decidido ? [] : ['Há uma contratação parecida nesta empresa neste dia.'], avisos: d.conferenciaDeclarada ? [] : ['Para confirmar, declare a conferência do documento original.'], resumo: resumoSim, resumoHash: d.conferenciaDeclarada ? 'b'.repeat(64) : 'a'.repeat(64), possiveisVinculos: vinculos } }; },
      confirmar: async (...args: unknown[]) => { chamadas.push({ fn: 'confirmar', args }); return confirmarResposta(); },      simularFinanceiro: async () => { throw Error('não usado'); },
      conferirFinanceiro: async () => { throw Error('não usado'); },
    },
  });
  const renderOriginal = tela.render;
  tela.render = (componente = 'default', props = {}) => renderOriginal(componente, { ...props, onIntegrado: opcoesTeste.onIntegrado, onOcupado: opcoesTeste.onOcupado, ...(opcoesTeste.rascunho ? { versaoRascunho: 7 } : {}) });
  return { tela, chamadas };
}

const evento = (value: unknown, checked?: boolean) => ({ target: { value, checked } });
/** Expande os subcomponentes puros do módulo (sem hooks), que o harness deixa como elementos. */
const SUBCOMPONENTES = new Set(['Erros', 'ResumoPagamentos', 'Concluida', 'ResumoErros', 'AvisoGlobal', 'MensagemCampo']);
function expandir(no: unknown): unknown {
  if (Array.isArray(no)) return no.map(expandir);
  if (!no || typeof no !== 'object') return no;
  const e = no as Elemento;
  if (typeof e.type === 'function' && SUBCOMPONENTES.has((e.type as { name: string }).name)) return expandir((e.type as (p: unknown) => unknown)(e.props));
  return { ...e, props: { ...e.props, children: expandir(e.props?.children) } };
}
const radio = (arvore: unknown, rotulo: RegExp) => {
  const label = elementos(arvore).find((e) => e.type === 'label' && rotulo.test(texto(e)))!;
  return elementos(label.props.children).find((e) => e.type === 'input') as Elemento;
};
async function carregar(tela: ReturnType<typeof montar>['tela']) {
  tela.render('default', { importacaoId: IMP }); tela.efeitos(); await tique();
  return tela.render('default', { importacaoId: IMP });
}
const ver = (tela: ReturnType<typeof montar>['tela']) => expandir(tela.render('default', { importacaoId: IMP }));

test('festa e agenda: situação começa em branco; cancelado não vira festa e não avança', async () => {
  const { tela } = montar(async () => ({ ok: true, dados: {} }));
  let a = await carregar(tela);
  assert.equal(radio(a, /Vigente/).props.checked, false);
  // N1/N2: com a situação em branco o clique não avança; a situação fica marcada (aria-invalid) com a mensagem abaixo.
  (achar(a, 'button', 'Continuar para pagamentos').props.onClick as () => void)();
  a = ver(tela);
  const grupo = elementos(a).find((e) => e.props.id === 'int-situacaoContrato')!;
  assert.equal(grupo.props['aria-invalid'], true);
  assert.equal(grupo.props['aria-describedby'], 'int-situacaoContrato-erro');
  assert.equal(texto(elementos(a).find((e) => e.props.id === 'int-situacaoContrato-erro')), 'Informe a situação do contrato.');
  assert.ok(elementos(a).some((e) => e.props.id === 'int-erros-festa' && e.props.role === 'alert'));
  assert.match(texto(a), /Festa e agenda/);
  (radio(a, /Cancelado/).props.onChange as (e: unknown) => void)(evento('on'));
  a = ver(tela);
  assert.match(texto(a), /Contrato cancelado ou não confirmado não vira festa e não ocupa agenda/);
  assert.equal(achar(a, 'button', 'Continuar para pagamentos').props.disabled, true);
});

test('fluxo completo: pagamentos conferidos, revisão do servidor, declaração obrigatória e sucesso só após a resposta', async () => {
  let liberar!: (v: unknown) => void;
  const integrados: unknown[] = [];
  const { tela, chamadas } = montar(() => new Promise((r) => { liberar = r; }), { onIntegrado: r => integrados.push(r) });
  let a = await carregar(tela);
  const r = (rot: RegExp) => radio(tela.render('default', { importacaoId: IMP }), rot);
  (r(/Vigente/).props.onChange as (e: unknown) => void)(evento('on'));
  a = ver(tela);
  const pacote = elementos(a).find((e) => e.type === 'select' && elementos(e.props.children).some((o) => o.props?.value === 'p1'))!;
  (pacote.props.onChange as (e: unknown) => void)(evento('p1'));
  a = ver(tela);
  (achar(a, 'button', 'Continuar para pagamentos').props.onClick as () => void)();
  a = ver(tela);
  assert.match(texto(a), /não comprova que algo foi pago/);
  (r(/Parte foi paga/).props.onChange as (e: unknown) => void)(evento('on'));
  a = ver(tela);
  (achar(a, 'input', 'Parcela 1 foi recebida').props.onChange as (e: unknown) => void)(evento('on', true));
  a = ver(tela);
  (achar(a, 'input', 'Data em que a parcela 1 foi recebida').props.onChange as (e: unknown) => void)(evento('2026-08-03'));
  a = ver(tela);
  (achar(a, 'select', 'Forma da parcela 1').props.onChange as (e: unknown) => void)(evento('PIX'));
  a = ver(tela);
  (achar(a, 'button', 'Revisar e confirmar').props.onClick as () => void)();
  await tique();
  a = ver(tela);
  assert.match(texto(a), /Revisão final/);
  assert.match(texto(a), /Ocupa a agenda em 14\/11\/2026/);
  assert.match(texto(a), /Parcela 1: R\$ 2\.550,00 em 03\/08\/2026 · Pix/);
  assert.match(texto(a), /Parcela 2: R\$ 5\.950,00, vence 14\/11\/2026/);
  const decisoes = chamadas.find((c) => c.fn === 'simular')!.args[2] as Record<string, unknown>;
  assert.deepEqual(Object.keys(decisoes).sort(), ['aniversariante', 'cadastro', 'conferenciaDeclarada', 'estabelecimentoId', 'evento', 'financeiro', 'formaPagamento', 'motivoOutroContrato', 'motivos', 'outroContratoConfirmado', 'pacoteReferenciaId', 'situacaoContrato', 'valorContratadoCentavos']);
  assert.equal(achar(a, 'button', 'Confirmar integração').props.disabled, true, 'sem declaração não confirma');
  const declaracao = elementos(a).find((e) => e.type === 'label' && /Conferi o documento original/.test(texto(e)))!;
  (elementos(declaracao.props.children).find((e) => e.type === 'input')!.props.onChange as (e: unknown) => void)(evento('on', true));
  await tique();
  a = ver(tela);
  assert.equal(achar(a, 'button', 'Confirmar integração').props.disabled, true, 'sem senha não confirma (autenticação recente)');
  (achar(a, 'input', 'Senha para confirmar').props.onChange as (e: unknown) => void)(evento('senha-do-operador'));
  a = ver(tela);
  (achar(a, 'button', 'Confirmar integração').props.onClick as () => void)();
  await tique(); await tique();
  a = ver(tela);
  assert.doesNotMatch(texto(a), /Contrato integrado ao sistema/, 'nada de sucesso antes da resposta');
  assert.equal(integrados.length, 0, 'não navega antes da confirmação do servidor');
  // A senha vai só para a reautenticação nativa, antes da confirmação, e não fica na tela.
  const ordem = chamadas.map((c) => c.fn).filter((fn) => fn !== 'simular');
  assert.deepEqual(ordem, ['reautenticar', 'confirmar']);
  assert.equal(chamadas.find((c) => c.fn === 'reautenticar')!.args[0], 'senha-do-operador');
  assert.ok(!JSON.stringify(chamadas.find((c) => c.fn === 'confirmar')!.args).includes('senha-do-operador'));
  assert.equal(achar(a, 'input', 'Senha para confirmar').props.value, '');
  const conf = chamadas.find((c) => c.fn === 'confirmar')!;
  assert.deepEqual([conf.args[3], conf.args[4]], ['b'.repeat(64), '88888888-8888-4888-8888-888888888888']);
  liberar({ ok: true, dados: { reutilizado: false, contratoId: 'k1', festaId: 'f1', agendaOcupada: true, financeiro: { situacao: 'PARCIALMENTE_PAGO', pendente: false, recebidoCentavos: 255000, saldoCentavos: 595000 } } });
  await tique(); await tique();
  a = ver(tela);
  assert.match(texto(a), /Contrato integrado ao sistema/);
  assert.match(texto(a), /Festa criada e agenda ocupada/);
  assert.equal(integrados.length, 1);
  assert.equal((integrados[0] as { contratoId: string }).contratoId, 'k1', 'o pai recebe o contrato canônico para sair da projeção pendente');
  assert.match(texto(a), /R\$ 2\.550,00 recebidos e R\$ 5\.950,00 a receber/);
  assert(elementos(a).some((e) => e.type === 'a' && e.props.href === '/admin/contratos?contratoId=k1'));
});

test('resumo desatualizado ou conflito: mostra o motivo, recalcula e não anuncia sucesso', async () => {
  const { tela, chamadas } = montar(async () => ({ ok: false, mensagem: 'O horário ficou indisponível na agenda durante a confirmação. Nada foi gravado.', codigo: 'CONFLITO_AGENDA', detalhes: null }));
  let a = await carregar(tela);
  const r = (rot: RegExp) => radio(tela.render('default', { importacaoId: IMP }), rot);
  (r(/Vigente/).props.onChange as (e: unknown) => void)(evento('on'));
  a = ver(tela);
  (elementos(a).find((e) => e.type === 'select' && elementos(e.props.children).some((o) => o.props?.value === 'p1'))!.props.onChange as (e: unknown) => void)(evento('p1'));
  (achar(tela.render('default', { importacaoId: IMP }), 'button', 'Continuar para pagamentos').props.onClick as () => void)();
  (r(/Ainda não conferi/).props.onChange as (e: unknown) => void)(evento('on'));
  (achar(tela.render('default', { importacaoId: IMP }), 'button', 'Revisar e confirmar').props.onClick as () => void)();
  await tique();
  a = ver(tela);
  const declaracao = elementos(a).find((e) => e.type === 'label' && /Conferi o documento original/.test(texto(e)))!;
  (elementos(declaracao.props.children).find((e) => e.type === 'input')!.props.onChange as (e: unknown) => void)(evento('on', true));
  await tique();
  (achar(tela.render('default', { importacaoId: IMP }), 'input', 'Senha para confirmar').props.onChange as (e: unknown) => void)(evento('senha'));
  (achar(tela.render('default', { importacaoId: IMP }), 'button', 'Confirmar integração').props.onClick as () => void)();
  await tique(); await tique(); await tique();
  a = ver(tela);
  assert.match(texto(a), /O horário ficou indisponível na agenda/);
  assert.doesNotMatch(texto(a), /Contrato integrado ao sistema/);
  assert.ok(chamadas.filter((c) => c.fn === 'simular').length >= 3, 'recalcula o resumo depois da recusa');
  const ultimo = chamadas.filter((c) => c.fn === 'simular').at(-1)!.args[2] as { financeiro: unknown };
  assert.deepEqual(ultimo.financeiro, { situacao: 'NAO_CONFERIDO' });
});

/** Leva a tela até a revisão final (pagamentos não conferidos) e devolve a árvore. */
async function ateRevisao(tela: ReturnType<typeof montar>['tela']) {
  await carregar(tela);
  const r = (rot: RegExp) => radio(tela.render('default', { importacaoId: IMP }), rot);
  (r(/Vigente/).props.onChange as (e: unknown) => void)(evento('on'));
  (elementos(ver(tela)).find((e) => e.type === 'select' && elementos(e.props.children).some((o) => o.props?.value === 'p1'))!.props.onChange as (e: unknown) => void)(evento('p1'));
  (achar(tela.render('default', { importacaoId: IMP }), 'button', 'Continuar para pagamentos').props.onClick as () => void)();
  (r(/Ainda não conferi/).props.onChange as (e: unknown) => void)(evento('on'));
  (achar(tela.render('default', { importacaoId: IMP }), 'button', 'Revisar e confirmar').props.onClick as () => void)();
  await tique();
  const a = ver(tela);
  const declaracao = elementos(a).find((e) => e.type === 'label' && /Conferi o documento original/.test(texto(e)))!;
  (elementos(declaracao.props.children).find((e) => e.type === 'input')!.props.onChange as (e: unknown) => void)(evento('on', true));
  await tique();
  return ver(tela);
}

test('autenticação recente: senha recusada não confirma nada e mostra o motivo', async () => {
  const { tela, chamadas } = montar(async () => ({ ok: true, dados: {} }), { reautenticacao: { ok: false, erro: 'Senha inválida.', senhaIncorreta: true } });
  let a = await ateRevisao(tela);
  (achar(a, 'input', 'Senha para confirmar').props.onChange as (e: unknown) => void)(evento('errada'));
  (achar(ver(tela), 'button', 'Confirmar integração').props.onClick as () => void)();
  await tique(); await tique();
  a = ver(tela);
  assert.match(texto(a), /Senha inválida\./);
  assert.ok(!chamadas.some((c) => c.fn === 'confirmar'), 'sem reautenticação não há confirmação');
  assert.doesNotMatch(texto(a), /Contrato integrado ao sistema/);
});

test('possível duplicidade: mostra os sinais; "é outro contrato" exige motivo e vai ao servidor na decisão', async () => {
  const vinculos = [{ fechamentoId: 'f9', contratoId: 'k9', status: 'ASSINADO', horario: '14:00–18:00', comPagamento: true, importado: true, sinais: ['MESMO_ANIVERSARIANTE', 'MESMO_VALOR'] }];
  const { tela, chamadas } = montar(async () => ({ ok: true, dados: {} }), { vinculos });
  let a = await ateRevisao(tela);
  assert.match(texto(a), /Possível duplicidade/);
  assert.match(texto(a), /contrato importado · com pagamentos — mesmo aniversariante, mesmo valor/);
  (achar(a, 'input', 'Senha para confirmar').props.onChange as (e: unknown) => void)(evento('senha'));
  a = ver(tela);
  assert.equal(achar(a, 'button', 'Confirmar integração').props.disabled, true, 'sem decisão o servidor não libera');
  (achar(a, 'input', 'É outro contrato').props.onChange as (e: unknown) => void)(evento('on', true));
  a = ver(tela);
  assert.equal(achar(a, 'button', 'Registrar decisão').props.disabled, true, 'motivo obrigatório');
  (achar(a, 'input', 'Motivo: é outro contrato').props.onChange as (e: unknown) => void)(evento('Festa da irmã gêmea'));
  a = ver(tela);
  (achar(a, 'button', 'Registrar decisão').props.onClick as () => void)();
  await tique();
  a = ver(tela);
  const ultima = chamadas.filter((c) => c.fn === 'simular').at(-1)!.args[2] as { outroContratoConfirmado: boolean; motivoOutroContrato: string };
  assert.deepEqual([ultima.outroContratoConfirmado, ultima.motivoOutroContrato], [true, 'Festa da irmã gêmea']);
  assert.equal(achar(a, 'button', 'Confirmar integração').props.disabled, false);
});

test('possível duplicidade em OUTRA data: mostra a data do candidato e os sinais de data; a decisão continua explícita', async () => {
  const vinculos = [{ fechamentoId: 'f8', contratoId: 'k8', status: 'ASSINADO', data: '2026-11-21', alcance: 'OUTRA_DATA', horario: '14:00–18:00', comPagamento: false, importado: true, sinais: ['MESMO_CONTATO', 'MESMO_ANIVERSARIANTE', 'DATA_PROXIMA'] }];
  const { tela } = montar(async () => ({ ok: true, dados: {} }), { vinculos });
  const a = await ateRevisao(tela);
  assert.match(texto(a), /nesta empresa neste dia ou em outra data/);
  assert.match(texto(a), /21\/11\/2026, 14:00–18:00 · assinado · contrato importado — mesmo CPF ou telefone em outro cadastro, mesmo aniversariante, data próxima/);
  (achar(a, 'input', 'Senha para confirmar').props.onChange as (e: unknown) => void)(evento('senha'));
  assert.equal(achar(ver(tela), 'button', 'Confirmar integração').props.disabled, true, 'sem decisão o servidor não libera');
});

test('exceção histórica: parcela que vence depois da festa só segue com a confirmação explícita, por parcela', async () => {
  const { tela, chamadas } = montar(async () => ({ ok: true, dados: {} }));
  await carregar(tela);
  const r = (rot: RegExp) => radio(tela.render('default', { importacaoId: IMP }), rot);
  (r(/Vigente/).props.onChange as (e: unknown) => void)(evento('on'));
  (elementos(ver(tela)).find((e) => e.type === 'select' && elementos(e.props.children).some((o) => o.props?.value === 'p1'))!.props.onChange as (e: unknown) => void)(evento('p1'));
  (achar(tela.render('default', { importacaoId: IMP }), 'button', 'Continuar para pagamentos').props.onClick as () => void)();
  (r(/Nada foi pago/).props.onChange as (e: unknown) => void)(evento('on'));
  let a = ver(tela);
  assert.ok(!elementos(a).some((e) => e.type === 'input' && /vence depois da festa/.test(String(e.props['aria-label']))), 'sem parcela pós-festa, sem exceção');
  (achar(a, 'input', 'Vencimento da parcela 2').props.onChange as (e: unknown) => void)(evento('2026-12-15'));
  a = ver(tela);
  const excecao = achar(a, 'input', 'Parcela 2 vence depois da festa conforme o contrato original');
  assert.equal(excecao.props.checked, false);
  (achar(a, 'button', 'Revisar e confirmar').props.onClick as () => void)();
  await tique();
  const semConfirmar = chamadas.filter((c) => c.fn === 'simular').at(-1)!.args[2] as { financeiro: { parcelas: Array<Record<string, unknown>> } };
  assert.equal('aposFestaConfirmada' in semConfirmar.financeiro.parcelas[1], false, 'não confirma por padrão');
  (achar(tela.render('default', { importacaoId: IMP }), 'button', 'Voltar e corrigir').props.onClick as () => void)();
  (achar(ver(tela), 'input', 'Parcela 2 vence depois da festa conforme o contrato original').props.onChange as (e: unknown) => void)(evento('on', true));
  (achar(tela.render('default', { importacaoId: IMP }), 'button', 'Revisar e confirmar').props.onClick as () => void)();
  await tique();
  const confirmada = chamadas.filter((c) => c.fn === 'simular').at(-1)!.args[2] as { financeiro: { parcelas: Array<Record<string, unknown>> } };
  assert.deepEqual([confirmada.financeiro.parcelas[0].aposFestaConfirmada, confirmada.financeiro.parcelas[1].aposFestaConfirmada, confirmada.financeiro.parcelas[1].vencimento],
    [undefined, true, '2026-12-15'], 'só a parcela pós-festa, com o vencimento informado (nada ajustado)');
});

test('contrato já integrado: o caminho financeiro correto aparece; "Conferir pagamentos" só na versão conferida', async () => {
  const integracao = (caminhoFinanceiro: string, financeiroPendente: boolean) => ({ contratoId: 'k1', financeiroPendente, caminhoFinanceiro, valorContratadoCentavos: 850000 });
  const casos: Array<[string, boolean, RegExp, boolean]> = [
    ['CONFERIR_HISTORICO', true, /ainda não foram conferidos/, true],
    ['CONCLUIDO', false, /Os pagamentos estão no Financeiro do contrato/, false],
    ['PLANO_NA_VERSAO_VIGENTE', true, /revisado depois da integração/, false],
    ['AGUARDAR_REVISAO', true, /revisão do contrato em andamento/, false],
  ];
  for (const [caminho, pendente, esperado, conferir] of casos) {
    const { tela } = montar(async () => ({ ok: true, dados: {} }), { integracao: integracao(caminho, pendente) });
    const a = expandir(await carregar(tela));
    assert.match(texto(a), esperado, caminho);
    assert.equal(elementos(a).some((e) => e.type === 'button' && /Conferir pagamentos/.test(texto(e))), conferir, caminho);
    const financeiro = elementos(a).some((e) => e.type === 'a' && e.props.href === '/admin/contratos?contratoId=k1#financeiro');
    assert.equal(financeiro, caminho === 'CONCLUIDO' || caminho === 'PLANO_NA_VERSAO_VIGENTE', caminho);
  }
});

test('rascunho com dois PIX completos: vai à revisão sem cadastrar e confirma uma única vez após autenticar', async () => {
  let liberar!: (v: unknown) => void;
  const ocupada: boolean[] = [];
  const rascunho = structuredClone(opcoes) as Record<string, unknown>;
  rascunho.estabelecimentos = [];
  rascunho.sugestao = { ...opcoes.sugestao, parcelasPrevistas: [], recebimentosDocumento: { pendencias: [], recebimentos: [
    { valorCentavos: 425000, data: '2026-08-01', forma: 'PIX', pagina: 1, trecho: 'Recebido R$ 4.250,00 em 01/08/2026 via PIX' },
    { valorCentavos: 425000, data: '2026-09-01', forma: 'PIX', pagina: 1, trecho: 'Recebido R$ 4.250,00 em 01/09/2026 via PIX' },
  ] } };
  const { tela, chamadas } = montar(() => new Promise(r => { liberar = r; }), { rascunho, onOcupado: v => ocupada.push(v) });
  let a = await carregar(tela);
  assert.deepEqual(chamadas.map(c => c.fn), ['lerOpcoesRascunho'], 'carregar não confirma nem cadastra');
  (radio(a, /Vigente/).props.onChange as (e: unknown) => void)(evento('on'));
  a = ver(tela);
  const pacote = elementos(a).find(e => e.type === 'select' && elementos(e.props.children).some(o => o.props?.value === 'p1'))!;
  (pacote.props.onChange as (e: unknown) => void)(evento('p1'));
  a = ver(tela);
  (achar(a, 'button', 'Revisar e concluir').props.onClick as () => void)();
  await tique(); a = ver(tela);
  const d = chamadas.find(c => c.fn === 'simularRascunho')!.args[3] as { financeiro: { situacao: string; parcelas: Array<{ valorCentavos: number; recebimento: { data: string; forma: string } }> } };
  assert.equal(d.financeiro.situacao, 'PAGO');
  assert.deepEqual(d.financeiro.parcelas.map(p => [p.valorCentavos, p.recebimento.data, p.recebimento.forma]), [[425000,'2026-08-01','PIX'],[425000,'2026-09-01','PIX']]);
  assert.equal(chamadas.some(c => c.fn === 'confirmarRascunho'), false);
  const label = elementos(a).find(e => e.type === 'label' && /Conferi o documento original/.test(texto(e)))!;
  (elementos(label.props.children).find(e => e.type === 'input')!.props.onChange as (e: unknown) => void)(evento('on',true));
  await tique(); a=ver(tela);
  (achar(a,'input','Senha para confirmar').props.onChange as (e: unknown)=>void)(evento('senha-sintetica'));
  a=ver(tela); (achar(a,'button','Confirmar integração').props.onClick as ()=>void)();
  await tique(); await tique();
  assert.deepEqual(ocupada,[true]);
  assert.deepEqual(chamadas.filter(c => /reautenticar|confirmar/.test(c.fn)).map(c=>c.fn),['reautenticar','confirmarRascunho']);
  liberar({ok:true,dados:{contratoId:'k1',reutilizado:false}});
  await tique(); await tique(); assert.deepEqual(ocupada,[true,false]);
});

// ---------------------------------------------------------------------------------------------------------------------
// S-E restante: importação V3 (salão) e ponte da recusa do Human Gate (P2-5).
// ---------------------------------------------------------------------------------------------------------------------
const SALOES = [{ estabelecimentoId: 'u1', porSalao: true, saloes: [{ id: 's-a', nome: 'Salão A', ordem: 1 }, { id: 's-b', nome: 'Salão B', ordem: 2 }] }];
const resumoComSalao = { ...resumo, agenda: { ocupa: true, descricao: 'Ocupa a agenda em 14/11/2026, das 14:00 às 18:00 (Unidade Centro), no Salão B.', salao: { id: 's-b', nome: 'Salão B' } } };

/** Festa → (salão) → pagamentos não conferidos → revisão com a declaração marcada. */
async function ateRevisaoComSalao(tela: ReturnType<typeof montar>['tela'], botaoFesta: string, salao: string | null) {
  await carregar(tela);
  const r = (rot: RegExp) => radio(tela.render('default', { importacaoId: IMP }), rot);
  (r(/Vigente/).props.onChange as (e: unknown) => void)(evento('on'));
  (elementos(ver(tela)).find((e) => e.type === 'select' && elementos(e.props.children).some((o) => o.props?.value === 'p1'))!.props.onChange as (e: unknown) => void)(evento('p1'));
  if (salao) (achar(ver(tela), 'select', 'Salão da festa').props.onChange as (e: unknown) => void)(evento(salao));
  (achar(ver(tela), 'button', botaoFesta).props.onClick as () => void)();
  await tique();
  if (/pagamentos/.test(botaoFesta)) {
    (r(/Ainda não conferi/).props.onChange as (e: unknown) => void)(evento('on'));
    (achar(ver(tela), 'button', 'Revisar e confirmar').props.onClick as () => void)();
    await tique();
  }
  const declaracao = elementos(ver(tela)).find((e) => e.type === 'label' && /Conferi o documento original/.test(texto(e)))!;
  (elementos(declaracao.props.children).find((e) => e.type === 'input')!.props.onChange as (e: unknown) => void)(evento('on', true));
  await tique();
  return ver(tela);
}

const linhaSalao = (a: unknown) => elementos(a).find((e) => e.type === 'div' && e.props?.['data-salao']);

test('V3: unidade por salão pede o salão (sem escolha automática) e a revisão mostra "Salão" antes do clique, com o hash do resumo que tem o salão', async () => {
  const { tela, chamadas } = montar(async () => ({ ok: true, dados: { reutilizado: false, contratoId: 'k1' } }), { saloes: SALOES, resumo: resumoComSalao });
  await carregar(tela);
  (radio(tela.render('default', { importacaoId: IMP }), /Vigente/).props.onChange as (e: unknown) => void)(evento('on'));
  (elementos(ver(tela)).find((e) => e.type === 'select' && elementos(e.props.children).some((o) => o.props?.value === 'p1'))!.props.onChange as (e: unknown) => void)(evento('p1'));
  const a = ver(tela);
  assert.equal(achar(a, 'select', 'Salão da festa').props.value, '', 'nada escolhido automaticamente (D1)');
  (achar(a, 'button', 'Continuar para pagamentos').props.onClick as () => void)();
  assert.match(texto(ver(tela)), /Escolha o salão da festa\./);
  const b = await ateRevisaoComSalao(tela, 'Continuar para pagamentos', 's-b');
  const linha = linhaSalao(b)!;
  assert.ok(linha, 'a revisão que o operador vê mostra o salão');
  assert.equal(texto(linha), 'SalãoSalão B');
  const enviada = chamadas.filter((c) => c.fn === 'simular').at(-1)!.args[2] as { salaoId?: string };
  assert.equal(enviada.salaoId, 's-b');
  (achar(b, 'input', 'Senha para confirmar').props.onChange as (e: unknown) => void)(evento('senha'));
  (achar(ver(tela), 'button', 'Confirmar integração').props.onClick as () => void)();
  await tique(); await tique();
  const conf = chamadas.find((c) => c.fn === 'confirmar')!;
  assert.equal((conf.args[2] as { salaoId?: string }).salaoId, 's-b');
  assert.equal(conf.args[3], 'b'.repeat(64), 'confirma o hash do resumo exibido (que contém o salão)');
});

test('V3 no Human Gate (rascunho): a mesma revisão mostra "Salão" antes de confirmar e o hash enviado é o do resumo com o salão', async () => {
  const rascunho = { ...structuredClone(opcoes), saloes: SALOES } as Record<string, unknown>;
  const { tela, chamadas } = montar(async () => ({ ok: true, dados: { reutilizado: false, contratoId: 'k1' } }), { rascunho, resumo: resumoComSalao });
  const a = await ateRevisaoComSalao(tela, 'Continuar para pagamentos', 's-b');
  assert.equal(texto(linhaSalao(a)!), 'SalãoSalão B');
  assert.equal(chamadas.some((c) => c.fn === 'confirmarRascunho'), false, 'nada confirmado só por exibir');
  (achar(a, 'input', 'Senha para confirmar').props.onChange as (e: unknown) => void)(evento('senha'));
  (achar(ver(tela), 'button', 'Confirmar integração').props.onClick as () => void)();
  await tique(); await tique();
  const conf = chamadas.find((c) => c.fn === 'confirmarRascunho')!;
  assert.equal((conf.args[3] as { salaoId?: string }).salaoId, 's-b');
  assert.equal(conf.args[4], 'b'.repeat(64));
});

test('aniversariante ambíguo: nenhum cadastro vem escolhido; a escolha refaz a revisão e vai ao servidor', async () => {
  const A = 'abababab-abab-4bab-8bab-abababababab', B = 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
  const { tela, chamadas } = montar(async () => ({ ok: true, dados: {} }), { resumo: { ...resumo, festa: { ...resumo.festa, aniversarianteCadastro: 'EXISTENTE', aniversarianteOpcoes: [{ id: A, nome: 'Lia' }, { id: B, nome: 'Lía' }] } } });
  const a = await ateRevisao(tela);
  assert.match(texto(a), /Escolha abaixo o cadastro do aniversariante/);
  const seletor = achar(a, 'select', 'Cadastro do aniversariante');
  assert.equal(seletor.props.value, '', 'nada vem marcado');
  const antes = chamadas.filter((c) => c.fn === 'simular').length;
  assert.equal(Object.hasOwn(chamadas.filter((c) => c.fn === 'simular').at(-1)!.args[2] as object, 'aniversarianteId'), false, 'sem escolha, o payload não muda');
  (seletor.props.onChange as (e: unknown) => void)(evento(B));
  await tique();
  const simulacoes = chamadas.filter((c) => c.fn === 'simular');
  assert.equal(simulacoes.length, antes + 1);
  assert.equal((simulacoes.at(-1)!.args[2] as { aniversarianteId?: string }).aniversarianteId, B);
});

test('aniversariante único: a revisão mostra qual cadastro será usado, sem seletor', async () => {
  const { tela } = montar(async () => ({ ok: true, dados: {} }), { resumo: { ...resumo, festa: { ...resumo.festa, aniversarianteCadastro: 'EXISTENTE', aniversarianteCadastroId: 'abababab-abab-4bab-8bab-abababababab', aniversarianteCadastroNome: 'Lía' } } });
  const a = await ateRevisao(tela);
  assert.match(texto(a), /vinculado ao cadastro existente: Lía/);
  assert.equal(elementos(a).some((e) => e.type === 'select' && e.props?.['aria-label'] === 'Cadastro do aniversariante'), false);
});

test('V1: sem unidade por salão, nem seletor nem linha "Salão"', async () => {
  const { tela } = montar(async () => ({ ok: true, dados: {} }));
  const a = await ateRevisao(tela);
  assert.equal(elementos(a).some((e) => e.type === 'select' && e.props?.['aria-label'] === 'Salão da festa'), false);
  assert.equal(linhaSalao(a), undefined);
});

test('SALAO_INDISPONIVEL na confirmação: mostra o motivo e re-simula (como os demais 409 do domínio)', async () => {
  const { tela, chamadas } = montar(async () => ({ ok: false, mensagem: 'O salão escolhido não está mais disponível para esta festa. Confira e escolha de novo. Nada foi gravado.', codigo: 'SALAO_INDISPONIVEL', detalhes: null }));
  const a = await ateRevisao(tela);
  const antes = chamadas.filter((c) => c.fn === 'simular').length;
  (achar(a, 'input', 'Senha para confirmar').props.onChange as (e: unknown) => void)(evento('senha'));
  (achar(ver(tela), 'button', 'Confirmar integração').props.onClick as () => void)();
  await tique(); await tique(); await tique();
  assert.match(texto(ver(tela)), /O salão escolhido não está mais disponível/);
  assert.ok(chamadas.filter((c) => c.fn === 'simular').length > antes, 're-simula');
});

test('RESULTADO_INCERTO: não re-simula nem repete; confirmar fica desabilitado e a lista de Contratos é oferecida', async () => {
  let confirmacoes = 0;
  const { tela, chamadas } = montar(async () => { confirmacoes++; return { ok: false, mensagem: 'Não foi possível saber se a confirmação terminou. Confira o contrato na lista de Contratos antes de tentar de novo.', codigo: 'RESULTADO_INCERTO', detalhes: null }; });
  const a = await ateRevisao(tela);
  const antes = chamadas.filter((c) => c.fn === 'simular').length;
  (achar(a, 'input', 'Senha para confirmar').props.onChange as (e: unknown) => void)(evento('senha'));
  (achar(ver(tela), 'button', 'Confirmar integração').props.onClick as () => void)();
  await tique(); await tique(); await tique();
  let b = ver(tela);
  assert.match(texto(b), /Não foi possível saber se a confirmação terminou/);
  assert.equal(chamadas.filter((c) => c.fn === 'simular').length, antes, 'sem nova simulação automática');
  assert.equal(confirmacoes, 1);
  assert(elementos(b).some((e) => e.type === 'a' && e.props.href === '/admin/contratos'));
  (achar(b, 'input', 'Senha para confirmar').props.onChange as (e: unknown) => void)(evento('senha'));
  b = ver(tela);
  assert.equal(achar(b, 'button', 'Confirmar integração').props.disabled, true, 'não repete a operação possivelmente concluída');
  (achar(b, 'button', 'Já conferi: revisar de novo').props.onClick as () => void)();
  await tique();
  assert.equal(chamadas.filter((c) => c.fn === 'simular').length, antes + 1, 'só o operador pede a nova revisão');
});

// ---------------------------------------------------------------------------------------------------------------------
// U2r passo 5, critério 30: a empresa entra no regime de várias unidades com a tela aberta. A simulação nova (marca
// emRegime) com as opções antigas recarrega as opções pelo mesmo carregador, preserva o que foi digitado, limpa unidade
// e salão, volta à festa e não habilita a confirmação. Nas duas ordens e com zero, uma e duas secundárias.
// ---------------------------------------------------------------------------------------------------------------------
const PRINCIPAL_ID = 'u1';
const LEGADAS = [{ id: PRINCIPAL_ID, nome: 'Sede Principal' }, { id: 'u2', nome: 'Unidade Lago' }];
const SECUNDARIAS: Record<0 | 1 | 2, Array<{ id: string; nome: string }>> = { 0: [], 1: [{ id: 'u2', nome: 'Unidade Lago' }], 2: [{ id: 'u2', nome: 'Unidade Lago' }, { id: 'u3', nome: 'Unidade Rio' }] };
const SALOES_LEGADOS = [{ estabelecimentoId: PRINCIPAL_ID, porSalao: true, saloes: [{ id: 's-p', nome: 'Salão da Sede', ordem: 1 }] }];
const SALOES_REGIME = [{ estabelecimentoId: null, porSalao: true, saloes: [{ id: 's-p', nome: 'Salão da Sede', ordem: 1 }] }];
type EstadoRegime = { regime: boolean; secundarias: 0 | 1 | 2; rascunho?: boolean; confirmar?: () => Promise<unknown>;
  /** Releitura das opções sob controle do teste (pendente ou com falha); sem ela, a resposta do servidor sintético. */
  ler?: () => Promise<unknown> | undefined;
  /** Simulação sob controle do teste (respostas adiadas, resolvidas fora de ordem). */
  sim?: () => Promise<unknown> | undefined;
  /** Reautenticação sob controle do teste (pendente enquanto a tela muda). */
  auth?: () => Promise<unknown> | undefined };

/**
 * Tela com um servidor sintético que entra no regime quando `estado.regime` vira verdadeiro: opções e simulação passam a
 * vir na forma do regime (marca, nome da principal, só as secundárias, escopo nulo de salões).
 */
function montarRegime(estado: EstadoRegime) {
  const chamadas: Array<{ fn: string; args: unknown[] }> = [];
  const passos: string[] = [];
  const base = () => estado.rascunho ? { ...structuredClone(opcoes), sugestao: { ...structuredClone(opcoes.sugestao), parcelasPrevistas: [] } } : structuredClone(opcoes);
  const dadosOpcoes = () => estado.regime
    ? { ...base(), estabelecimentos: structuredClone(SECUNDARIAS[estado.secundarias]), emRegime: true, principalNome: 'Sede Principal', saloes: structuredClone(SALOES_REGIME) }
    : { ...base(), estabelecimentos: structuredClone(LEGADAS), saloes: structuredClone(SALOES_LEGADOS) };
  const simulacao = () => ({ ok: true, dados: { integrada: false, pronto: true, bloqueios: [], avisos: [], resumo, resumoHash: (estado.regime ? 'e' : 'b').repeat(64),
    planoHash: 'd'.repeat(64), possiveisVinculos: [], ...(estado.regime ? { emRegime: true } : {}) } });
  const confirmacao = () => (estado.confirmar ?? (async () => ({ ok: true, dados: {} })))();
  const tela = carregarComponente('components/admin/importacao/IntegracaoContrato.tsx', {
    'next/link': { default: 'a' },
    '../CamposCadastroContratual': { default: 'fieldset' },
    '@/lib/clientes/cadastro-contratual': cadastro,
    '@/lib/http/admin-fetch': { adminFetch: async () => new Response(), reautenticarSessao: async (...args: unknown[]) => { chamadas.push({ fn: 'reautenticar', args }); return (await estado.auth?.()) ?? { ok: true }; } },
    './integracao-form': form,
    './importacao.module.css': cssFalso, './integracao.module.css': cssFalso,
    '@/components/ui/ErrosFormulario': ErrosFormulario, '@/lib/ui/erros-formulario': errosFormulario,
    './cliente-integracao': {
      lerOpcoes: async () => { chamadas.push({ fn: 'lerOpcoes', args: [] }); return (await estado.ler?.()) ?? { ok: true, dados: dadosOpcoes() }; },
      lerOpcoesRascunho: async () => { chamadas.push({ fn: 'lerOpcoesRascunho', args: [] }); return (await estado.ler?.()) ?? { ok: true, dados: dadosOpcoes() }; },
      simular: async (...args: unknown[]) => { chamadas.push({ fn: 'simular', args }); return (await estado.sim?.()) ?? simulacao(); },
      simularRascunho: async (...args: unknown[]) => { chamadas.push({ fn: 'simularRascunho', args }); return (await estado.sim?.()) ?? simulacao(); },
      confirmar: async (...args: unknown[]) => { chamadas.push({ fn: 'confirmar', args }); return confirmacao(); },
      confirmarRascunho: async (...args: unknown[]) => { chamadas.push({ fn: 'confirmarRascunho', args }); return confirmacao(); },
      novaChave: () => '88888888-8888-4888-8888-888888888888',
      simularFinanceiro: async () => { throw Error('não usado'); }, conferirFinanceiro: async () => { throw Error('não usado'); },
    },
  });
  const renderOriginal = tela.render;
  tela.render = (componente = 'default', props = {}) => renderOriginal(componente, { ...props, onPasso: (p: string) => passos.push(p), ...(estado.rascunho ? { versaoRascunho: 7 } : {}) });
  return { tela, chamadas, passos };
}
const seletorUnidade = (a: unknown) => elementos(a).find((e) => e.type === 'select' && e.props.id === 'int-estabelecimentoId');
const valoresDe = (sel: Elemento | undefined) => elementos(sel?.props.children).filter((e) => e.type === 'option').map((e) => e.props.value);
const seletorPacote = (a: unknown) => elementos(a).find((e) => e.type === 'select' && elementos(e.props.children).some((o) => o.props?.value === 'p1'))!;
const seletorSalao = (a: unknown) => elementos(a).find((e) => e.type === 'select' && e.props['aria-label'] === 'Salão da festa');
const mudar = (el: Elemento | undefined, valor: unknown, marcado?: boolean) => (el!.props.onChange as (e: unknown) => void)(evento(valor, marcado));
const clicar = (a: unknown, rotulo: string) => (achar(a, 'button', rotulo).props.onClick as () => void)();

/** Festa preenchida com as opções legadas: Vigente, pacote, a principal pelo id (legado) e o salão dela. */
async function festaLegada(tela: ReturnType<typeof montarRegime>['tela']) {
  await carregar(tela);
  mudar(radio(ver(tela), /Vigente/), 'on');
  mudar(seletorPacote(ver(tela)), 'p1');
  mudar(seletorUnidade(ver(tela)), PRINCIPAL_ID);
  mudar(seletorSalao(ver(tela)), 's-p');
  assert.equal(seletorSalao(ver(tela))!.props.value, 's-p');
}
/** O que a tela mostra depois da recarga para o regime (critério 30). */
function conferirRecarga(a: unknown, passos: string[], secundarias: 0 | 1 | 2, caso: string) {
  assert.equal(passos.at(-1), 'festa', `${caso}: volta à festa`);
  assert.match(texto(a), /A empresa passou a usar várias unidades\. Escolha de novo a unidade da festa\./, caso);
  const sel = seletorUnidade(a);
  assert.ok(sel, `${caso}: o seletor aparece mesmo com zero secundárias (a principal é opção)`);
  assert.equal(sel!.props.value, '', `${caso}: unidade limpa`);
  assert.deepEqual(valoresDe(sel), ['', form.PRINCIPAL, ...SECUNDARIAS[secundarias].map((u) => u.id)], `${caso}: opções novas, a principal primeiro e pelo sentinela`);
  assert.equal(texto(elementos(sel!.props.children).find((e) => e.props?.value === form.PRINCIPAL)), 'Sede Principal');
  assert.equal(seletorSalao(a), undefined, `${caso}: salão limpo (sem unidade escolhida não há seletor de salão)`);
  assert.equal(radio(a, /Vigente/).props.checked, true, `${caso}: situação preservada`);
  assert.equal(seletorPacote(a).props.value, 'p1', `${caso}: pacote preservado`);
  assert.equal(elementos(a).some((e) => e.type === 'button' && /Confirmar integração/.test(texto(e))), false, `${caso}: nenhuma confirmação disponível`);
}

for (const secundarias of [0, 1, 2] as const) {
  test(`U2r p5 critério 30, ordem 1 (${secundarias} secundária(s)): entrada no regime entre a carga das opções e a 1ª simulação`, async () => {
    const estado: EstadoRegime = { regime: false, secundarias };
    const { tela, chamadas, passos } = montarRegime(estado);
    await festaLegada(tela);
    clicar(ver(tela), 'Continuar para pagamentos');
    mudar(radio(ver(tela), /Ainda não conferi/), 'on');
    estado.regime = true; // a empresa entra no regime aqui
    clicar(ver(tela), 'Revisar e confirmar');
    await tique(); await tique();
    const a = ver(tela);
    assert.deepEqual(chamadas.map((c) => c.fn), ['lerOpcoes', 'simular', 'lerOpcoes'], 'recarrega pelo mesmo carregador; nada confirmado');
    assert.equal((chamadas[1].args[2] as { estabelecimentoId: string | null }).estabelecimentoId, PRINCIPAL_ID, 'a simulação recusada levava o id legado');
    conferirRecarga(a, passos, secundarias, 'ordem 1');
    // Sem escolha não avança (item 5); com a principal escolhida a simulação leva null, o salão dela e os pagamentos preservados.
    clicar(a, 'Continuar para pagamentos');
    assert.match(texto(ver(tela)), /Escolha a unidade\./);
    assert.equal(passos.at(-1), 'festa');
    mudar(seletorUnidade(ver(tela)), form.PRINCIPAL);
    clicar(ver(tela), 'Continuar para pagamentos');
    assert.match(texto(ver(tela)), /Escolha o salão da festa\./, 'principal POR_SALAO pede o salão de novo');
    mudar(seletorSalao(ver(tela)), 's-p');
    clicar(ver(tela), 'Continuar para pagamentos');
    clicar(ver(tela), 'Revisar e confirmar');
    await tique(); await tique();
    const d = chamadas.at(-1)!.args[2] as { estabelecimentoId: string | null; salaoId?: string; financeiro: unknown };
    assert.deepEqual([chamadas.at(-1)!.fn, d.estabelecimentoId, d.salaoId, d.financeiro], ['simular', null, 's-p', { situacao: 'NAO_CONFERIDO' }]);
    assert.match(texto(ver(tela)), /Revisão final/);
    assert.equal(chamadas.filter((c) => c.fn === 'lerOpcoes').length, 2, 'simulação no regime com opções do regime: sem nova recarga');
  });

  test(`U2r p5 critério 30, ordem 2 (${secundarias} secundária(s)): entrada no regime depois de uma simulação (recusa → nova simulação)`, async () => {
    const estado: EstadoRegime = { regime: false, secundarias };
    estado.confirmar = async () => { estado.regime = true; return { ok: false, mensagem: 'Os dados mudaram desde a revisão.', codigo: 'RESUMO_DESATUALIZADO', detalhes: null }; };
    const { tela, chamadas, passos } = montarRegime(estado);
    await festaLegada(tela);
    clicar(ver(tela), 'Continuar para pagamentos');
    mudar(radio(ver(tela), /Ainda não conferi/), 'on');
    clicar(ver(tela), 'Revisar e confirmar');
    await tique();
    const declaracao = elementos(ver(tela)).find((e) => e.type === 'label' && /Conferi o documento original/.test(texto(e)))!;
    mudar(elementos(declaracao.props.children).find((e) => e.type === 'input'), 'on', true);
    await tique();
    mudar(achar(ver(tela), 'input', 'Senha para confirmar'), 'senha');
    clicar(ver(tela), 'Confirmar integração');
    for (let i = 0; i < 6; i++) await tique();
    const a = ver(tela);
    // A 2ª simulação é a da declaração marcada (comportamento existente); a da recusa é a que traz a marca do regime.
    assert.deepEqual(chamadas.map((c) => c.fn), ['lerOpcoes', 'simular', 'simular', 'reautenticar', 'confirmar', 'simular', 'lerOpcoes'], 'uma confirmação recusada; a nova simulação recarrega as opções');
    conferirRecarga(a, passos, secundarias, 'ordem 2');
    assert.equal(chamadas.filter((c) => c.fn === 'confirmar').length, 1, 'nada é confirmado de novo sozinho');
  });
}

test('U2r p5 critério 30 no Human Gate (rascunho): a recarga usa lerOpcoesRascunho, nunca a entrada comum', async () => {
  const estado: EstadoRegime = { regime: false, secundarias: 1, rascunho: true };
  const { tela, chamadas, passos } = montarRegime(estado);
  await festaLegada(tela);
  estado.regime = true;
  clicar(ver(tela), 'Revisar e concluir');
  await tique(); await tique();
  assert.deepEqual(chamadas.map((c) => c.fn), ['lerOpcoesRascunho', 'simularRascunho', 'lerOpcoesRascunho']);
  conferirRecarga(ver(tela), passos, 1, 'rascunho');
});

test('U2r p5: opções e simulação na mesma forma (as duas no regime, ou as duas fora) não recarregam', async () => {
  for (const regime of [true, false]) {
    const { tela, chamadas } = montarRegime({ regime, secundarias: 1 });
    await carregar(tela);
    const sel = seletorUnidade(ver(tela));
    assert.deepEqual(valoresDe(sel), regime ? ['', form.PRINCIPAL, 'u2'] : ['', PRINCIPAL_ID, 'u2']);
    assert.equal(sel!.props.value, '', 'sem pré-seleção com mais de uma opção');
    mudar(radio(ver(tela), /Vigente/), 'on');
    mudar(seletorPacote(ver(tela)), 'p1');
    mudar(seletorUnidade(ver(tela)), 'u2');
    clicar(ver(tela), 'Continuar para pagamentos');
    mudar(radio(ver(tela), /Ainda não conferi/), 'on');
    clicar(ver(tela), 'Revisar e confirmar');
    await tique(); await tique();
    assert.deepEqual(chamadas.map((c) => c.fn), ['lerOpcoes', 'simular'], `regime=${regime}`);
    assert.match(texto(ver(tela)), /Revisão final/);
  }
});

// Astra r1 do código (P3): a 2ª ordem no Human Gate. Recusa da confirmação → simularRascunho → lerOpcoesRascunho.
test('U2r p5 critério 30, ordem 2 no Human Gate (rascunho): recusa → simularRascunho → lerOpcoesRascunho, sem nova confirmação', async () => {
  const estado: EstadoRegime = { regime: false, secundarias: 1, rascunho: true };
  estado.confirmar = async () => { estado.regime = true; return { ok: false, mensagem: 'Os dados mudaram desde a revisão.', codigo: 'RESUMO_DESATUALIZADO', detalhes: null }; };
  const { tela, chamadas, passos } = montarRegime(estado);
  await festaLegada(tela);
  clicar(ver(tela), 'Revisar e concluir');
  await tique();
  const declaracao = elementos(ver(tela)).find((e) => e.type === 'label' && /Conferi o documento original/.test(texto(e)))!;
  mudar(elementos(declaracao.props.children).find((e) => e.type === 'input'), 'on', true);
  await tique();
  mudar(achar(ver(tela), 'input', 'Senha para confirmar'), 'senha');
  clicar(ver(tela), 'Confirmar integração');
  for (let i = 0; i < 6; i++) await tique();
  assert.deepEqual(chamadas.map((c) => c.fn), ['lerOpcoesRascunho', 'simularRascunho', 'simularRascunho', 'reautenticar', 'confirmarRascunho', 'simularRascunho', 'lerOpcoesRascunho'],
    'recusa, nova simulação pelo rascunho e releitura pelo carregador do rascunho; nunca a entrada comum');
  const conf = chamadas.find((c) => c.fn === 'confirmarRascunho')!;
  assert.equal(conf.args[4], 'b'.repeat(64), 'enviou o hash do resumo exibido (fora do regime)');
  assert.equal((conf.args[3] as { estabelecimentoId: string | null }).estabelecimentoId, PRINCIPAL_ID, 'a confirmação recusada levava o id legado');
  conferirRecarga(ver(tela), passos, 1, 'rascunho ordem 2');
  assert.equal(chamadas.filter((c) => c.fn === 'confirmarRascunho').length, 1, 'nada é confirmado de novo sozinho');
});

// Astra r1 do código (P2): edição feita enquanto a releitura está pendente não é sobrescrita pelo formulário antigo.
test('U2r p5 critério 30: pagamento editado com a releitura pendente é preservado; só unidade e salão são limpos', async () => {
  const estado: EstadoRegime = { regime: false, secundarias: 1 };
  const { tela, chamadas, passos } = montarRegime(estado);
  await festaLegada(tela);
  clicar(ver(tela), 'Continuar para pagamentos');
  mudar(radio(ver(tela), /Ainda não conferi/), 'on');
  let liberar!: (v: unknown) => void;
  estado.regime = true;
  estado.ler = () => new Promise((r) => { liberar = r; });
  clicar(ver(tela), 'Revisar e confirmar');
  await tique(); await tique();
  assert.deepEqual(chamadas.map((c) => c.fn), ['lerOpcoes', 'simular', 'lerOpcoes'], 'a releitura começou e está pendente');
  let a = ver(tela);
  assert.match(texto(a), /Atualizando as unidades/);
  // Pendente: o operador volta e altera um pagamento.
  clicar(a, 'Voltar e corrigir');
  assert.equal(passos.at(-1), 'pagamentos');
  assert.equal(achar(ver(tela), 'button', 'Revisar e confirmar').props.disabled, true, 'sem simular com opções invalidadas');
  mudar(radio(ver(tela), /Parte foi paga/), 'on');
  if (!elementos(ver(tela)).some((e) => e.type === 'input' && e.props['aria-label'] === 'Valor da parcela 1')) clicar(ver(tela), 'Adicionar parcela');
  mudar(achar(ver(tela), 'input', 'Valor da parcela 1'), '1.234,56');
  clicar(ver(tela), 'Voltar');
  a = ver(tela);
  assert.equal(seletorUnidade(a), undefined, 'opções legadas invalidadas: sem seletor de unidade');
  assert.equal(seletorSalao(a), undefined, 'nem de salão');
  assert.equal(achar(a, 'button', 'Continuar para pagamentos').props.disabled, true, 'avanço bloqueado');
  estado.ler = undefined;
  liberar({ ok: true, dados: { ...structuredClone(opcoes), estabelecimentos: structuredClone(SECUNDARIAS[1]), emRegime: true, principalNome: 'Sede Principal', saloes: structuredClone(SALOES_REGIME) } });
  await tique(); await tique();
  a = ver(tela);
  conferirRecarga(a, passos, 1, 'releitura pendente');
  mudar(seletorUnidade(a), form.PRINCIPAL);
  mudar(seletorSalao(ver(tela)), 's-p');
  clicar(ver(tela), 'Continuar para pagamentos');
  a = ver(tela);
  assert.equal(radio(a, /Parte foi paga/).props.checked, true, 'situação dos pagamentos editada durante a espera foi preservada');
  assert.equal(achar(a, 'input', 'Valor da parcela 1').props.value, '1.234,56', 'valor editado durante a espera foi preservado');
});

// Astra r1 do código (P2): falha da releitura não devolve as opções legadas; o avanço fica bloqueado até a nova tentativa.
for (const rascunho of [false, true]) {
  test(`U2r p5 critério 30: falha da releitura bloqueia o avanço e oferece nova tentativa (${rascunho ? 'rascunho' : 'tela comum'})`, async () => {
    const estado: EstadoRegime = { regime: false, secundarias: 2, rascunho };
    const { tela, chamadas, passos } = montarRegime(estado);
    const ler = rascunho ? 'lerOpcoesRascunho' : 'lerOpcoes', sim = rascunho ? 'simularRascunho' : 'simular';
    const botaoFesta = rascunho ? 'Revisar e concluir' : 'Continuar para pagamentos';
    await festaLegada(tela);
    if (!rascunho) { clicar(ver(tela), botaoFesta); mudar(radio(ver(tela), /Ainda não conferi/), 'on'); }
    estado.regime = true;
    estado.ler = async () => ({ ok: false, mensagem: 'Falha sintética ao ler as opções.' });
    clicar(ver(tela), rascunho ? botaoFesta : 'Revisar e confirmar');
    await tique(); await tique();
    assert.deepEqual(chamadas.map((c) => c.fn), [ler, sim, ler]);
    const a = ver(tela);
    assert.equal(passos.at(-1), 'festa');
    assert.match(texto(a), /Falha sintética ao ler as opções\./);
    assert.equal(seletorUnidade(a), undefined, 'opções legadas invalidadas: sem seletor de unidade');
    assert.equal(seletorSalao(a), undefined, 'salão limpo e sem seletor');
    assert.equal(radio(a, /Vigente/).props.checked, true, 'situação preservada');
    assert.equal(seletorPacote(a).props.value, 'p1', 'pacote preservado');
    assert.equal(achar(a, 'button', botaoFesta).props.disabled, true, 'avanço bloqueado');
    clicar(a, botaoFesta);
    await tique();
    assert.deepEqual(chamadas.map((c) => c.fn), [ler, sim, ler], 'nem o clique forçado avança ou simula');
    assert.equal(passos.at(-1), 'festa');
    // Nova tentativa da própria carga, agora com sucesso.
    estado.ler = undefined;
    clicar(a, 'Carregar as unidades de novo');
    await tique(); await tique();
    assert.deepEqual(chamadas.map((c) => c.fn), [ler, sim, ler, ler], 'a nova tentativa usa o mesmo carregador');
    conferirRecarga(ver(tela), passos, 2, 'nova tentativa');
    mudar(seletorUnidade(ver(tela)), form.PRINCIPAL);
    mudar(seletorSalao(ver(tela)), 's-p');
    clicar(ver(tela), botaoFesta);
    if (!rascunho) clicar(ver(tela), 'Revisar e confirmar');
    await tique(); await tique();
    const d = chamadas.at(-1)!;
    assert.equal(d.fn, sim);
    assert.equal((d.args[rascunho ? 3 : 2] as { estabelecimentoId: string | null }).estabelecimentoId, null, 'a principal vai como null');
    assert.match(texto(ver(tela)), /Revisão final/);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Astra r2 do código (P2): respostas de simulação fora de ordem e releitura repetida. Só a resposta mais recente aplica
// efeitos; a releitura supera as simulações pendentes; a confirmação fica bloqueada enquanto a releitura existir.
// ---------------------------------------------------------------------------------------------------------------------
function adiado() { let resolver!: (v: unknown) => void; const promessa = new Promise<unknown>((r) => { resolver = r; }); return { promessa, resolver }; }
const simulacaoCom = (regime: boolean, hash: string) => ({ ok: true, dados: { integrada: false, pronto: true, bloqueios: [], avisos: [], resumo, resumoHash: hash.repeat(64),
  planoHash: 'd'.repeat(64), possiveisVinculos: [], ...(regime ? { emRegime: true } : {}) } });
const opcoesDoRegime = (secundarias: 0 | 1 | 2, rascunho = false) => ({ ok: true, dados: { ...structuredClone(opcoes),
  ...(rascunho ? { sugestao: { ...structuredClone(opcoes.sugestao), parcelasPrevistas: [] } } : {}),
  estabelecimentos: structuredClone(SECUNDARIAS[secundarias]), emRegime: true, principalNome: 'Sede Principal', saloes: structuredClone(SALOES_REGIME) } });
/** Até a revisão legada, pela entrada comum ou pelo rascunho. */
async function revisaoLegada(tela: ReturnType<typeof montarRegime>['tela'], rascunho: boolean) {
  await festaLegada(tela);
  if (rascunho) clicar(ver(tela), 'Revisar e concluir');
  else { clicar(ver(tela), 'Continuar para pagamentos'); mudar(radio(ver(tela), /Ainda não conferi/), 'on'); clicar(ver(tela), 'Revisar e confirmar'); }
  await tique(); await tique();
  assert.match(texto(ver(tela)), /Revisão final/);
}
const declaracaoDa = (tela: ReturnType<typeof montarRegime>['tela']) => elementos(elementos(ver(tela)).find((e) => e.type === 'label' && /Conferi o documento original/.test(texto(e)))!.props.children).find((e) => e.type === 'input');
/** Revisão reinstalada ou confirmação possível: campo de senha presente ou botão de confirmar habilitado. */
const temConfirmacao = (a: unknown) => elementos(a).some((e) => (e.type === 'button' && /Confirmar integração/.test(texto(e)) && !e.props.disabled) || (e.type === 'input' && e.props['aria-label'] === 'Senha para confirmar'));

for (const rascunho of [false, true]) for (const depois of [false, true]) {
  test(`U2r p5 critério 30 (Astra r2): simulação legada atrasada não reinstala a revisão; releitura ${depois ? 'já concluída' : 'pendente'} (${rascunho ? 'rascunho' : 'tela comum'})`, async () => {
    const estado: EstadoRegime = { regime: false, secundarias: 1, rascunho };
    const { tela, chamadas, passos } = montarRegime(estado);
    const sim = rascunho ? 'simularRascunho' : 'simular', ler = rascunho ? 'lerOpcoesRascunho' : 'lerOpcoes', conf = rascunho ? 'confirmarRascunho' : 'confirmar';
    await revisaoLegada(tela, rascunho);
    const A = adiado(), B = adiado(), L = adiado();
    const fila = [A, B];
    estado.sim = () => fila.shift()?.promessa;
    mudar(declaracaoDa(tela), 'on', true); // simulação A: legada, com a declaração marcada, pendente
    await tique();
    clicar(ver(tela), 'Voltar e corrigir');
    estado.regime = true;
    estado.ler = () => L.promessa;
    clicar(ver(tela), 'Revisar e confirmar'); // simulação B: já no regime, pendente
    await tique();
    assert.deepEqual(chamadas.map((c) => c.fn), [ler, sim, sim, sim], 'A e B pendentes');
    B.resolver(simulacaoCom(true, 'e')); // a mais nova responde primeiro e inicia a releitura
    await tique(); await tique();
    assert.equal(chamadas.at(-1)!.fn, ler, 'releitura iniciada');
    if (depois) { L.resolver(opcoesDoRegime(1, rascunho)); await tique(); await tique(); }
    A.resolver(simulacaoCom(false, 'b')); // a antiga chega por último
    await tique(); await tique();
    const a = ver(tela);
    assert.equal(temConfirmacao(a), false, 'a revisão legada não é reinstalada: sem senha nem confirmar');
    assert.equal(chamadas.some((c) => c.fn === conf || c.fn === 'reautenticar'), false, 'nada confirmado');
    if (!depois) {
      assert.match(texto(a), /Atualizando as unidades/);
      L.resolver(opcoesDoRegime(1, rascunho)); await tique(); await tique();
    }
    conferirRecarga(ver(tela), passos, 1, `ordem inversa ${depois ? 'depois' : 'durante'}`);
    assert.deepEqual(chamadas.map((c) => c.fn), [ler, sim, sim, sim, ler], 'só a releitura; nenhuma chamada a mais');
  });
}

test('U2r p5 (Astra r2): duas simulações legadas em ordem inversa: a mais nova vence e é a confirmada', async () => {
  const estado: EstadoRegime = { regime: false, secundarias: 1 };
  const { tela, chamadas } = montarRegime(estado);
  await revisaoLegada(tela, false);
  const A = adiado(), B = adiado();
  const fila = [A, B];
  estado.sim = () => fila.shift()?.promessa;
  mudar(declaracaoDa(tela), 'on', true);
  await tique();
  clicar(ver(tela), 'Voltar e corrigir');
  clicar(ver(tela), 'Revisar e confirmar');
  await tique();
  B.resolver(simulacaoCom(false, 'c')); await tique(); await tique();
  A.resolver(simulacaoCom(false, 'f')); await tique(); await tique();
  mudar(achar(ver(tela), 'input', 'Senha para confirmar'), 'senha');
  clicar(ver(tela), 'Confirmar integração');
  await tique(); await tique();
  assert.equal(chamadas.filter((c) => c.fn === 'confirmar').length, 1);
  assert.equal(chamadas.find((c) => c.fn === 'confirmar')!.args[3], 'c'.repeat(64), 'confirma o hash da simulação mais nova');
  assert.equal(chamadas.filter((c) => c.fn === 'lerOpcoes').length, 1, 'sem regime, nenhuma releitura');
});

test('U2r p5 (Astra r2): releitura pedida duas vezes: a resposta de opções antiga não sobrescreve a nova', async () => {
  const estado: EstadoRegime = { regime: false, secundarias: 1 };
  const { tela, passos } = montarRegime(estado);
  await festaLegada(tela);
  clicar(ver(tela), 'Continuar para pagamentos');
  mudar(radio(ver(tela), /Ainda não conferi/), 'on');
  estado.regime = true;
  estado.ler = async () => ({ ok: false, mensagem: 'Falha sintética ao ler as opções.' });
  clicar(ver(tela), 'Revisar e confirmar');
  await tique(); await tique();
  const L1 = adiado(), L2 = adiado();
  const filaL = [L1, L2];
  estado.ler = () => filaL.shift()?.promessa;
  const nova = achar(ver(tela), 'button', 'Carregar as unidades de novo').props.onClick as () => void;
  nova(); nova(); // clique duplo: duas releituras pendentes
  await tique();
  L2.resolver(opcoesDoRegime(2)); await tique(); await tique();
  L1.resolver(opcoesDoRegime(1)); await tique(); await tique();
  conferirRecarga(ver(tela), passos, 2, 'duas releituras');
});

for (const rascunho of [false, true]) {
  test(`U2r p5 (Astra r2): confirmação bloqueada durante a releitura, mesmo pelo handler de um render anterior (${rascunho ? 'rascunho' : 'tela comum'})`, async () => {
    const estado: EstadoRegime = { regime: false, secundarias: 1, rascunho };
    const { tela, chamadas, passos } = montarRegime(estado);
    await revisaoLegada(tela, rascunho);
    mudar(declaracaoDa(tela), 'on', true);
    await tique();
    mudar(achar(ver(tela), 'input', 'Senha para confirmar'), 'senha');
    const confirmarAntigo = achar(ver(tela), 'button', 'Confirmar integração').props.onClick as () => void;
    estado.regime = true;
    const L = adiado();
    estado.ler = () => L.promessa;
    mudar(declaracaoDa(tela), 'on', false); // nova simulação, já no regime: releitura pendente
    await tique(); await tique();
    assert.match(texto(ver(tela)), /Atualizando as unidades/);
    confirmarAntigo();
    await tique(); await tique();
    assert.equal(chamadas.some((c) => /reautenticar|confirmar/.test(c.fn)), false, 'o handler antigo não autentica nem confirma durante a releitura');
    L.resolver(opcoesDoRegime(1, rascunho)); await tique(); await tique();
    conferirRecarga(ver(tela), passos, 1, 'handler antigo');
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Astra r3 do código (P2): a confirmação reconfere a geração da revisão depois de cada await. Uma revisão superada
// durante a reautenticação (ou durante o envio) não envia decisão nem simula de novo com o formulário capturado.
// ---------------------------------------------------------------------------------------------------------------------
/** Revisão legada com a declaração marcada e a senha informada, pronta para confirmar. */
async function prontaParaConfirmar(tela: ReturnType<typeof montarRegime>['tela'], rascunho: boolean) {
  await revisaoLegada(tela, rascunho);
  mudar(declaracaoDa(tela), 'on', true);
  await tique(); await tique();
  mudar(achar(ver(tela), 'input', 'Senha para confirmar'), 'senha');
  assert.equal(achar(ver(tela), 'button', 'Confirmar integração').props.disabled, false, 'confirmação habilitada antes do clique');
}

for (const rascunho of [false, true]) for (const releituraConcluida of [false, true]) {
  test(`U2r p5 critério 30 (Astra r3): regime detectado com a reautenticação pendente não envia a decisão; releitura ${releituraConcluida ? 'já concluída' : 'pendente'} (${rascunho ? 'rascunho' : 'tela comum'})`, async () => {
    const estado: EstadoRegime = { regime: false, secundarias: 1, rascunho };
    const { tela, chamadas, passos } = montarRegime(estado);
    const sim = rascunho ? 'simularRascunho' : 'simular', ler = rascunho ? 'lerOpcoesRascunho' : 'lerOpcoes', conf = rascunho ? 'confirmarRascunho' : 'confirmar';
    await prontaParaConfirmar(tela, rascunho);
    const Auth = adiado(), L = adiado();
    estado.auth = () => Auth.promessa;
    clicar(ver(tela), 'Confirmar integração');
    await tique();
    assert.deepEqual(chamadas.map((c) => c.fn), [ler, sim, sim, 'reautenticar'], 'autenticação pendente');
    estado.regime = true;
    estado.ler = () => L.promessa;
    mudar(declaracaoDa(tela), 'on', false); // o checkbox continua ativo: nova simulação, que detecta o regime
    await tique(); await tique();
    assert.equal(chamadas.at(-1)!.fn, ler, 'releitura iniciada');
    if (releituraConcluida) { L.resolver(opcoesDoRegime(1, rascunho)); await tique(); await tique(); }
    Auth.resolver({ ok: true }); // a autenticação conclui depois
    await tique(); await tique();
    assert.equal(chamadas.some((c) => c.fn === conf), false, `${conf} nunca é chamado com a revisão superada`);
    if (!releituraConcluida) { L.resolver(opcoesDoRegime(1, rascunho)); await tique(); await tique(); }
    conferirRecarga(ver(tela), passos, 1, `reautenticação pendente, releitura ${releituraConcluida ? 'concluída' : 'pendente'}`);
    assert.doesNotMatch(texto(ver(tela)), /A revisão mudou enquanto a senha era conferida/, 'a mensagem da releitura prevalece');
    assert.deepEqual(chamadas.map((c) => c.fn), [ler, sim, sim, 'reautenticar', sim, ler], 'nenhum envio, nenhuma chamada a mais');
  });

  test(`U2r p5 (Astra r3): revisão refeita com o MESMO hash durante a reautenticação não é enviada; a nova confirmação funciona (${rascunho ? 'rascunho' : 'tela comum'})`, async () => {
    const estado: EstadoRegime = { regime: false, secundarias: 1, rascunho };
    const { tela, chamadas } = montarRegime(estado);
    const sim = rascunho ? 'simularRascunho' : 'simular', ler = rascunho ? 'lerOpcoesRascunho' : 'lerOpcoes', conf = rascunho ? 'confirmarRascunho' : 'confirmar';
    await prontaParaConfirmar(tela, rascunho);
    const Auth = adiado();
    estado.auth = () => Auth.promessa;
    clicar(ver(tela), 'Confirmar integração');
    await tique();
    mudar(declaracaoDa(tela), 'on', false); await tique(); await tique(); // revisão refeita, mesmo hash 'b'
    mudar(declaracaoDa(tela), 'on', true); await tique(); await tique();  // e de novo, ainda o mesmo hash
    Auth.resolver({ ok: true });
    await tique(); await tique();
    assert.equal(chamadas.some((c) => c.fn === conf), false, 'a decisão capturada antes da mudança não é enviada');
    assert.match(texto(ver(tela)), /A revisão mudou enquanto a senha era conferida\. Confira a revisão e confirme de novo\./);
    // Nova confirmação, agora sobre a revisão vigente.
    estado.auth = undefined;
    mudar(achar(ver(tela), 'input', 'Senha para confirmar'), 'senha');
    clicar(ver(tela), 'Confirmar integração');
    await tique(); await tique();
    assert.deepEqual(chamadas.map((c) => c.fn), [ler, sim, sim, 'reautenticar', sim, sim, 'reautenticar', conf]);
    assert.equal(chamadas.at(-1)!.args[rascunho ? 4 : 3], 'b'.repeat(64), 'confirma o hash da revisão vigente');
  });

  test(`U2r p5 (Astra r3): recusa de uma revisão superada durante o envio não simula de novo com o formulário capturado (${rascunho ? 'rascunho' : 'tela comum'})`, async () => {
    const estado: EstadoRegime = { regime: false, secundarias: 1, rascunho };
    const { tela, chamadas } = montarRegime(estado);
    const sim = rascunho ? 'simularRascunho' : 'simular', ler = rascunho ? 'lerOpcoesRascunho' : 'lerOpcoes', conf = rascunho ? 'confirmarRascunho' : 'confirmar';
    await prontaParaConfirmar(tela, rascunho);
    const C = adiado();
    estado.confirmar = () => C.promessa as Promise<unknown>;
    clicar(ver(tela), 'Confirmar integração');
    await tique(); await tique();
    assert.equal(chamadas.at(-1)!.fn, conf, 'envio pendente');
    mudar(declaracaoDa(tela), 'on', false); await tique(); await tique(); // revisão superada durante o envio
    C.resolver({ ok: false, codigo: 'RESUMO_DESATUALIZADO', mensagem: 'Resumo desatualizado sintético.', detalhes: { bloqueios: ['Bloqueio da revisão antiga.'] } });
    await tique(); await tique();
    assert.deepEqual(chamadas.map((c) => c.fn), [ler, sim, sim, 'reautenticar', conf, sim], 'nenhuma simulação com o formulário capturado');
    const a = ver(tela);
    assert.match(texto(a), /Resumo desatualizado sintético\./, 'o motivo da recusa continua visível');
    assert.doesNotMatch(texto(a), /Bloqueio da revisão antiga\./, 'os bloqueios da revisão superada não substituem os da vigente');
    assert.equal(declaracaoDa(tela)!.props.checked, false, 'o formulário vigente é mantido');
  });
}
