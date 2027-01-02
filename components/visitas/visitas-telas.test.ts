import test from 'node:test';
import assert from 'node:assert/strict';
import { achar, carregarComponente, cssFalso, elementos, moduloReal, talvez, texto, tique } from '../admin/teste-componente.ts';
import * as regras from '../../lib/visitas/regras.ts';
import * as textos from './textos.ts';
import type { DadosVisitas, Visita } from './textos.ts';

const PODE = { aprovar: false, sugerir: false, recusar: false, cancelar: false, presenca: false, resultado: false, avisar: false, trocarAcao: false, manterAcao: false, perder: 'SIM' as const };
const visita = (m: Partial<Visita> = {}): Visita => ({ id: 'v1', unidadeId: null, tipo: 'VISITA', origem: 'SITE', situacao: 'AGUARDANDO', data: '2027-01-14', inicio: '14:00', fim: '14:45', pessoas: 3, festaData: '2027-03-20', festaConvidados: 60,
  novoHorario: null, seguraOAtual: true, responderAte: '2027-01-12T22:20:00.000Z', jaTemVisita: false, conflitoComFesta: false, comoFoi: false, semResposta: false, funilPendente: false, avisoPendente: false, recado: null, resultado: null,
  encerradaPor: null, recebidaPor: null, revisao: 4, alvo: { tipo: 'CONTATO', id: 'c1' }, nome: 'Marina Exemplo', telefone: '11900000000', pode: { ...PODE, aprovar: true, sugerir: true, recusar: true }, criadaEm: '2027-01-10T12:00:00.000Z', precisa: true, ...m });
const confirmada = (m: Partial<Visita> = {}) => visita({ situacao: 'CONFIRMADA', responderAte: null, precisa: false, pode: { ...PODE, sugerir: true, cancelar: true }, ...m });
const dados = (itens: Visita[], m: Partial<DadosVisitas> = {}): DadosVisitas => ({ hoje: '2027-01-11', buffet: 'Buffet Exemplo', pagina: null, endereco: '', unidades: [{ id: null, nome: '' }], itens, precisam: itens.filter((i) => i.precisa).length, podeEditar: true, gestao: true,
  usuarioId: 'u1', responsaveis: [{ id: 'u1', nome: 'Ana' }, { id: 'u2', nome: 'Beto' }], ...m });

test('textos: datas, prazo de Brasília e selos', () => {
  assert.equal(textos.quando(visita()), 'quinta, 14/01, às 14h'); assert.equal(textos.horaCurta('09:30'), '9h30');
  assert.equal(textos.prazo('2027-01-12T22:20:00.000Z'), '12/01 às 19h20'); assert.equal(textos.maisDias('2027-01-31', 1), '2027-02-01');
  const s = (m: Partial<Visita>) => textos.selo(visita(m)).texto;
  assert.deepEqual([s({}), s({ situacao: 'OUTRO_HORARIO' }), s({ situacao: 'CONFIRMADA' }), s({ situacao: 'CONFIRMADA', comoFoi: true }), s({ situacao: 'TROCA_PEDIDA' }), s({ situacao: 'NAO_MARCADA', semResposta: true }), s({ situacao: 'NAO_MARCADA' }), s({ situacao: 'CANCELADA', encerradaPor: 'FAMILIA' }), s({ situacao: 'FALTOU' })],
    ['Esperando você', 'Esperando a família', 'Confirmada', 'Como foi?', 'Quer mudar de horário', 'Venceu sem resposta', 'Não marcada', 'Cancelada pela família', 'Faltou']);
});

test('mensagens: com o link do pedido e o endereço; degustação recusada segue sem link', () => {
  const novo = { data: '2027-01-15', inicio: '10:00', fim: '10:45' }, url = 'https://exemplo.test/b/x/visita/pedido#abc', m = (v: Visita, manteve = false) => textos.mensagem(v, 'Buffet Exemplo', manteve, url, 'Rua de Exemplo, 100');
  assert.equal(m(confirmada()), `Olá, Marina! Buffet Exemplo confirma a sua visita: quinta, 14/01, às 14h.\nEndereço: Rua de Exemplo, 100.\nSe precisar mudar, use este link: ${url}`);
  assert.match(m(visita({ situacao: 'OUTRO_HORARIO', novoHorario: novo, seguraOAtual: false })), /Pode ser\?\nConfirme por aqui: https/);
  for (const situacao of ['CONFIRMADA', 'OUTRO_HORARIO', 'RECUSADA', 'CANCELADA', 'NAO_MARCADA'] as const) { const t = m(visita({ situacao, novoHorario: novo })); assert.equal(t.split(url).length, 2, situacao); assert.ok(!t.includes('responda por aqui'), situacao); }
  assert.deepEqual([visita({ situacao: 'RECUSADA' }), visita({ situacao: 'RECUSADA', tipo: 'DEGUSTACAO' }), visita({ situacao: 'CONFIRMADA', tipo: 'DEGUSTACAO' })].map(textos.levaLink), [true, false, true]);
});

test('mensagens: sem link, com o horário certo em cada situação e o recado do buffet', () => {
  const novo = { data: '2027-01-15', inicio: '10:00', fim: '10:45' }, m = (v: Visita) => textos.mensagem(v, 'Buffet Exemplo');
  assert.equal(m(confirmada()), 'Olá, Marina! Buffet Exemplo confirma a sua visita: quinta, 14/01, às 14h. Se precisar mudar, responda por aqui.');
  assert.match(m(visita({ situacao: 'OUTRO_HORARIO', novoHorario: novo, seguraOAtual: true })), /outro horário para a sua visita: sexta, 15\/01, às 10h\. Pode ser\? Até você responder, continua valendo quinta, 14\/01, às 14h\./);
  assert.ok(!m(visita({ situacao: 'OUTRO_HORARIO', novoHorario: novo, seguraOAtual: false })).includes('continua valendo'));
  assert.match(m(visita({ situacao: 'RECUSADA', recado: 'Ligue para nós.' })), /Não conseguimos receber vocês[\s\S]*\nLigue para nós\.$/);
  assert.match(m(visita({ situacao: 'CANCELADA', tipo: 'DEGUSTACAO', nome: null })), /^Olá! Precisamos cancelar a sua degustação/);
  for (const situacao of ['CONFIRMADA', 'OUTRO_HORARIO', 'RECUSADA', 'CANCELADA', 'NAO_MARCADA'] as const) assert.ok(!/http|link/i.test(m(visita({ situacao, novoHorario: novo }))), situacao);
});

test('abas: pedido primeiro, conflito depois; a visita marcada que pede algo também está em Próximas', () => {
  const pedido = visita({ id: 'pedido', data: '2027-01-20' }), conflito = confirmada({ id: 'conflito', precisa: true, conflitoComFesta: true }), foi = confirmada({ id: 'foi', data: '2027-01-08', precisa: true, comoFoi: true });
  const marcada = confirmada({ id: 'marcada' }), fim = visita({ id: 'fim', situacao: 'RECUSADA', precisa: false }), g = textos.separar([foi, conflito, marcada, fim, pedido]), ids = (l: Visita[]) => l.map((v) => v.id);
  assert.deepEqual([ids(g.voce), ids(g.proximas), ids(g.historico)], [['pedido', 'conflito', 'foi'], ['conflito', 'marcada'], ['fim']]);
});

test('funil: o cartão mostra a visita que pede algo, com o próximo passo dela; visita alheia não aparece', () => {
  const foi = confirmada({ id: 'foi', precisa: true, comoFoi: true }), marcada = confirmada({ id: 'marcada' });
  assert.equal(textos.visitaDoCartao([marcada, foi], { tipo: 'CONTATO', id: 'c1' })?.id, 'foi');
  assert.equal(textos.visitaDoCartao([marcada, foi], { tipo: 'FECHAMENTO', id: 'c1' }), null);
  assert.equal(textos.visitaDoCartao([visita({ situacao: 'RECUSADA', precisa: false })], { tipo: 'CONTATO', id: 'c1' }), null);
  assert.deepEqual([visita(), foi, visita({ situacao: 'REALIZADA', resultado: null }), marcada, confirmada({ precisa: true, avisoPendente: true })].map(textos.passoNoFunil),
    ['Responder ao pedido de visita', 'Dizer como foi a visita', 'Responder “Fechou?”', null, 'Avisar a família']);
});

test('Agenda: só o que segura horário no dia, na unidade vista, com o horário novo separado', () => {
  const novo = { data: '2027-01-14', inicio: '09:00', fim: '09:45' };
  const itens = [visita(), confirmada({ id: 'v2', unidadeId: 'u' }), visita({ id: 'v3', situacao: 'RECUSADA', seguraOAtual: false }), confirmada({ id: 'v4', data: '2027-01-13', situacao: 'TROCA_PEDIDA', novoHorario: novo })];
  assert.deepEqual(textos.visitasDoDia(itens, '2027-01-14', null, true).map((x) => [x.visita.id, x.inicio, x.novo]), [['v4', '09:00', true], ['v1', '14:00', false], ['v2', '14:00', false]]);
  assert.deepEqual(textos.visitasDoDia(itens, '2027-01-14', 'u', false).map((x) => x.visita.id), ['v2']);
  assert.deepEqual(textos.visitasDoDia(itens, '2027-01-14', null, false).map((x) => x.visita.id), ['v4', 'v1']);
});

// ---- Tela dos pedidos -------------------------------------------------------------------------------------------------------------------

const Dialogo = () => null, Nova = () => null;
const noPainel = moduloReal('components/visitas/VisitaNoPainel.tsx', { './textos': textos, './visitas.module.css': cssFalso });
function lista(lido: unknown, enviar: (url: string, c: unknown) => Promise<unknown> = async () => ({ id: 'v1' }), depois?: DadosVisitas) {
  const idas: string[] = [], releituras: number[] = [];
  const c = carregarComponente('components/visitas/VisitasBuffet.tsx', {
    'next/link': { default: 'a' }, 'next/navigation': { useRouter: () => ({ push: (u: string) => idas.push(u) }) }, '@/lib/marketing/acoes-ui': { linkNegociacao: (x: { clienteId: string }) => `/negociar/${x.clienteId}` },
    '../admin/marketing/comum': { enviarMarketing: enviar }, '../admin/PermissoesAdmin': { usePermissoesAdmin: () => null }, './DialogoVisita': { DialogoVisita: Dialogo }, './NovaVisita': { NovaVisita: Nova },
    './VisitaNoPainel': noPainel, './usar-visitas': { API_VISITAS: '/api/admin/visitas', useVisitas: () => ({ lido, reler: async () => { releituras.push(1); return depois ?? null; } }) }, './textos': textos, './visitas.module.css': cssFalso,
  });
  return { c, idas, releituras };
}
const lida = (d: DadosVisitas) => ({ dados: d, erro: '', podeTentar: false });
const rotulos = (arvore: unknown) => elementos(arvore).filter((e) => e.type === 'button').map(texto);

test('pedidos: carregando, erro com nova tentativa, sem acesso e vazio', () => {
  assert.match(texto(lista(null).c.render()), /Carregando as visitas/);
  const erro = lista({ dados: null, erro: 'Não foi possível carregar as visitas.', podeTentar: true }).c.render();
  assert.ok(achar(erro, 'button', 'Tentar de novo')); assert.ok(!talvez(erro, 'button', 'Marcar visita'));
  assert.ok(!talvez(lista({ dados: null, erro: 'Você não tem acesso', podeTentar: false }).c.render(), 'button', 'Tentar de novo'));
  assert.match(texto(lista(lida(dados([]))).c.render()), /Nada para responder agora\./);
});

test('pedidos: quem só vê o funil não recebe nenhum botão de resposta', () => {
  const { pode: _p, telefone: _t, ...semEdicao } = visita(); void _p; void _t;
  const arvore = lista(lida(dados([semEdicao as Visita], { podeEditar: false }))).c.render();
  assert.deepEqual(rotulos(arvore), ['Precisam de você1', 'Próximas0', 'Histórico0']); assert.match(texto(arvore), /Marina Exemplo/); assert.match(texto(arvore), /peça à Gestão/);
});

test('pedidos: cada situação mostra só o que o servidor permite', () => {
  const botoes = (v: Visita) => rotulos(lista(lida(dados([{ ...v, precisa: true }]))).c.render()).slice(4);
  assert.deepEqual(botoes(visita()), ['Aprovar', 'Outro horário', 'Recusar']);
  assert.deepEqual(botoes(confirmada()), ['Outro horário', 'Cancelar']);
  assert.deepEqual(botoes(confirmada({ avisoPendente: true, pode: { ...PODE, avisar: true, sugerir: true, cancelar: true } })), ['Avisar a família', 'Outro horário', 'Cancelar']);
  assert.deepEqual(botoes(confirmada({ comoFoi: true, pode: { ...PODE, presenca: true } })), ['Compareceu', 'Faltou']);
  assert.deepEqual(botoes(visita({ situacao: 'REALIZADA', pode: { ...PODE, resultado: true } })), ['Fechou?']);
  assert.deepEqual(botoes(visita({ situacao: 'TROCA_PEDIDA', novoHorario: { data: '2027-01-15', inicio: '10:00', fim: '10:45' }, pode: { ...PODE, aprovar: true, recusar: true, cancelar: true } })), ['Aceitar mudança', 'Manter horário', 'Cancelar']);
  assert.deepEqual(botoes(visita({ situacao: 'OUTRO_HORARIO', novoHorario: { data: '2027-01-15', inicio: '10:00', fim: '10:45' }, pode: { ...PODE, sugerir: true, recusar: true } })), ['A família aceitou', 'Outro horário', 'Desistir da visita']);
  assert.deepEqual(botoes(visita({ situacao: 'NAO_MARCADA', semResposta: true, pode: { ...PODE, sugerir: true, recusar: true } })), ['Oferecer horário', 'Encerrar pedido']);
  assert.deepEqual(botoes(confirmada({ funilPendente: true, pode: { ...PODE, manterAcao: true, trocarAcao: true, sugerir: true, cancelar: true } })), ['Rever próxima ação', 'Outro horário', 'Cancelar']);
});

test('pedidos: lista desatualizada não deixa responder', () => {
  const arvore = lista({ dados: dados([visita()]), erro: 'Não foi possível atualizar.', podeTentar: true }).c.render();
  assert.equal(achar(arvore, 'button', 'Aprovar: Marina Exemplo').props.disabled, true); assert.equal(achar(arvore, 'button', 'Marcar visita').props.disabled, true);
});

type Gravar = (c: Record<string, unknown>, seguir?: Visita) => void;
const abrirDialogo = (c: ReturnType<typeof lista>['c'], rotulo: string) => { (achar(c.render(), 'button', rotulo).props.onClick as () => void)(); return achar(c.render(), Dialogo); };

test('pedidos: aprovar abre o aviso à família com a visita já relida', async () => {
  const enviados: unknown[] = [], depois = confirmada({ revisao: 5, avisoPendente: true, pode: { ...PODE, avisar: true } });
  const { c } = lista(lida(dados([visita()])), async (_u, x) => { enviados.push(x); return { id: 'v1' }; }, dados([depois]));
  const d = abrirDialogo(c, 'Aprovar: Marina Exemplo'); assert.equal(d.props.tipo, 'aprovar');
  (d.props.aoGravar as Gravar)({ acao: 'aprovar', id: 'v1' }); await tique(); await tique();
  const aviso = achar(c.render(), Dialogo); assert.equal(aviso.props.tipo, 'avisar'); assert.equal((aviso.props.visita as Visita).revisao, 5); assert.equal(enviados.length, 1);
});

test('pedidos: visita que mudou fecha a janela, explica e relê; recusa de regra fica na janela', async () => {
  for (const [codigo, fecha] of [['VISITA_MUDOU', true], ['HORARIO_OCUPADO', false]] as const) {
    const { c, releituras } = lista(lida(dados([visita()])), async () => { throw Object.assign(new Error('Motivo do servidor.'), { codigo }); });
    (abrirDialogo(c, 'Aprovar: Marina Exemplo').props.aoGravar as Gravar)({ acao: 'aprovar' }); await tique(); await tique();
    const arvore = c.render(), d = elementos(arvore).find((e) => e.type === Dialogo);
    assert.equal(!d, fecha, codigo); assert.equal(fecha ? texto(arvore).includes('Motivo do servidor.') : d!.props.falha === 'Motivo do servidor.', true); assert.equal(releituras.length, 1);
  }
});

test('pedidos: "Fechou" leva à proposta, criando o cliente do contato ou abrindo a negociação', async () => {
  const urls: string[] = [];
  for (const [alvo, destino] of [[{ tipo: 'CONTATO', id: 'c1' }, '/negociar/cli'], [{ tipo: 'FECHAMENTO', id: 'f1' }, '/admin/fechamentos/f1/revisao']] as const) {
    const v = visita({ situacao: 'REALIZADA', alvo, pode: { ...PODE, resultado: true } });
    const { c, idas } = lista(lida(dados([v])), async (u) => { urls.push(u); return { id: 'v1', clienteId: 'cli' }; });
    (abrirDialogo(c, 'Fechou?: Marina Exemplo').props.aoGravar as Gravar)({ acao: 'fechou' }, v); for (let i = 0; i < 4; i++) await tique();
    assert.deepEqual(idas, [destino]);
  }
  assert.deepEqual(urls, ['/api/admin/visitas', '/api/admin/marketing/contatos', '/api/admin/visitas']);
});

// ---- Janelas ----------------------------------------------------------------------------------------------------------------------------

const Janela = 'janela', Escolher = 'escolher', Motivo = 'motivo';
type Detalhe = { id: string; revisao: number; alvo: unknown; acaoAberta: { id: string; tipo: string; data: string } | null; horariosLigados: boolean; livres: unknown[] };
const detalhado = (m: Partial<Detalhe> = {}): Detalhe => ({ id: 'v1', revisao: 4, alvo: null, acaoAberta: { id: 'a1', tipo: 'Enviar proposta', data: '2027-01-13' }, horariosLigados: true, livres: [{ data: '2027-01-15', inicio: '10:00', fim: '10:45' }], ...m });
const links: unknown[] = [], semLink = { agora: false };
function janela(tipo: string, v: Visita, detalhe: Detalhe | null = detalhado(), m: Record<string, unknown> = {}) {
  let releituras = 0; const recarregar = () => { releituras++; };
  const gravados: Array<[Record<string, unknown>, unknown]> = [], urls: unknown[] = [];
  const c = carregarComponente('components/visitas/DialogoVisita.tsx', {
    '@/lib/equipe/convites-mensagem': { linkWhatsApp: (t: string, m: string) => `${t}|${m}` }, '../admin/oportunidades/MotivoPerda': { MotivoPerda: Motivo }, './usar-visitas': { API_VISITAS: '/api/admin/visitas' },
    '../admin/marketing/comum': { enviarMarketing: async (_u: string, c: unknown) => { links.push(c); if (semLink.agora) throw new Error('fora do ar'); return { id: 'v1', token: `T${links.length}` }; },
      useMarketing: (u: unknown) => { urls.push(u); return { dados: u ? detalhe : null, falha: null, carregando: !!u && !detalhe, recarregar }; } },
    './Janela': { Janela, EscolherHorario: Escolher, chaveDoHorario: (h: { data: string; inicio: string }) => `${h.data} ${h.inicio}` }, './textos': textos, './visitas.module.css': cssFalso,
  });
  const desenhar = () => c.render('DialogoVisita', { tipo, visita: v, dados: dados([v]), gravando: false, falha: '', aoFechar() {}, aoGravar: (x: Record<string, unknown>, y: unknown) => gravados.push([x, y]), ...m });
  return { desenhar, efeitos: () => c.efeitos(), releituras: () => releituras, gravados, urls, enviar: () => (achar(desenhar(), Janela).props.aoEnviar as () => void)() };
}
const escolher = (arvore: unknown, valor: string) => {
  // Os itens de escolha são componentes do arquivo real: chegam como elementos com as props.
  const r = elementos(arvore).find((e) => e.props.valor === valor && typeof e.props.aoMudar === 'function'); assert.ok(r, valor); (r.props.aoMudar as (v: string) => void)(valor);
};

test('avisar: prepara um link novo antes de liberar a mensagem; sem o link, a mensagem segue e dá para tentar de novo', async () => {
  const pagina = 'https://exemplo.test/b/x/visita', v = confirmada(), itens = { dados: dados([v], { pagina, endereco: 'Rua de Exemplo, 100' }) }, campo = (x: unknown) => achar(x, 'textarea').props.value;
  links.length = 0; semLink.agora = true;
  const j = janela('avisar', v, null, itens); assert.equal(campo(j.desenhar()), 'Preparando a mensagem…'); assert.equal(achar(j.desenhar(), 'button', 'Copiar mensagem').props.disabled, true);
  j.efeitos(); await tique(); assert.deepEqual(links, [{ acao: 'link', id: 'v1' }]);
  const falhou = j.desenhar(); assert.match(String(campo(falhou)), /responda por aqui/); assert.match(texto(falhou), /Não foi possível criar o link/); assert.ok(!achar(falhou, 'button', 'Copiar mensagem').props.disabled);
  semLink.agora = false; (achar(falhou, 'button', 'Tentar de novo').props.onClick as () => void)(); j.desenhar(); j.efeitos(); await tique();
  assert.match(String(campo(j.desenhar())), /Endereço: Rua de Exemplo, 100\.\nSe precisar mudar, use este link: https:\/\/exemplo\.test\/b\/x\/visita\/pedido#T2$/);
  // Sem endereço público, ou degustação recusada: nenhum link é criado.
  links.length = 0; for (const [w, m] of [[v, {}], [visita({ situacao: 'RECUSADA', tipo: 'DEGUSTACAO' }), itens]] as const) { const s = janela('avisar', w, null, m); s.desenhar(); s.efeitos(); await tique(); assert.match(String(campo(s.desenhar())), /responda por aqui/); }
  assert.equal(links.length, 0);
});

test('aprovar: mostra a próxima ação que sai e manda a que a tela mostrou', () => {
  const j = janela('aprovar', visita()), arvore = j.desenhar();
  assert.equal(j.urls[0], '/api/admin/visitas?id=v1'); assert.match(texto(arvore), /“Enviar proposta em 13\/01\/2027”\. Ela dá lugar à visita/);
  j.enviar(); assert.deepEqual(j.gravados[0][0], { acao: 'aprovar', id: 'v1', revisao: 4, recebidaPor: 'u1', acaoEsperada: 'a1' });
});

test('janela aberta antes da mudança: sem a leitura, ou com outra revisão, nada é enviado', () => {
  for (const d of [null, detalhado({ revisao: 5 })]) for (const tipo of ['aprovar', 'sugerir', 'funil']) {
    const j = janela(tipo, visita(), d); j.enviar(); assert.equal(j.gravados.length, 0, tipo);
    assert.equal(elementos(j.desenhar()).find((e) => e.type === 'button' && e.props.type === 'submit')!.props.disabled, true);
  }
});

test('outro horário: oferece ou já confirma quando combinado; sem horário livre não envia', () => {
  const j = janela('sugerir', confirmada());
  (achar(j.desenhar(), Escolher).props.aoMudar as (h: string) => void)('2027-01-15 10:00'); j.enviar();
  assert.deepEqual(j.gravados[0][0], { acao: 'sugerir', id: 'v1', revisao: 4, data: '2027-01-15', inicio: '10:00', combinado: false, recebidaPor: 'u1', acaoEsperada: 'a1' });
  assert.match(texto(janela('sugerir', visita(), detalhado({ livres: [] })).desenhar()), /Nenhum horário livre agora/);
  assert.match(texto(janela('sugerir', visita(), detalhado({ livres: [], horariosLigados: false })).desenhar()), /estão desligados/);
});

test('fechou, pensando e não fechou: cada resposta manda só o que é dela', () => {
  const v = visita({ situacao: 'REALIZADA', pode: { ...PODE, resultado: true } });
  const fechou = janela('fechou', v); escolher(fechou.desenhar(), 'fechou'); assert.match(texto(fechou.desenhar()), /Salvar e montar proposta/); fechou.enviar(); assert.deepEqual(fechou.gravados[0], [{ acao: 'fechou', id: 'v1', revisao: 4 }, v]);
  const pensando = janela('fechou', v); escolher(pensando.desenhar(), 'pensando'); pensando.enviar(); assert.deepEqual(pensando.gravados[0][0], { acao: 'pensando', id: 'v1', revisao: 4, data: '2027-01-13', contato: 'WhatsApp' });
  const nao = janela('fechou', v); escolher(nao.desenhar(), 'nao-fechou'); (achar(nao.desenhar(), Motivo).props.aoMudar as (m: string) => void)('Preço'); nao.enviar(); assert.deepEqual(nao.gravados[0][0], { acao: 'nao-fechou', id: 'v1', revisao: 4, perda: { motivo: 'Preço' } });
});

test('perda que a pessoa não pode registrar aparece desativada, com o porquê', () => {
  for (const [perder, porque] of [['GESTAO', /Só a Gestão encerra/], ['CONTRATO', /contrato já foi assinado/]] as const) for (const [tipo, valor] of [['fechou', 'nao-fechou'], ['faltou', 'ENCERRAR']]) {
    const r = elementos(janela(tipo, visita({ pode: { ...PODE, perder } })).desenhar()).find((e) => e.props.valor === valor)!; assert.equal(r.props.desativada, true); assert.match(String(r.props.ajuda), porque);
  }
});

test('cartão fora do funil: a resposta vale só para a visita, sem motivo nem proposta', () => {
  const v = visita({ situacao: 'REALIZADA', pode: { ...PODE, resultado: true, perder: 'SO_VISITA' } }), nao = janela('fechou', v); escolher(nao.desenhar(), 'nao-fechou');
  assert.ok(!elementos(nao.desenhar()).some((e) => e.type === Motivo)); nao.enviar(); assert.deepEqual(nao.gravados[0], [{ acao: 'nao-fechou', id: 'v1', revisao: 4 }, undefined]);
  for (const e of elementos(nao.desenhar()).filter((x) => typeof x.props.ajuda === 'string')) assert.match(String(e.props.ajuda), /já saiu do funil/);
  const sim = janela('fechou', v); escolher(sim.desenhar(), 'fechou'); assert.doesNotMatch(texto(sim.desenhar()), /montar proposta/); sim.enviar(); assert.equal(sim.gravados[0][1], undefined);
});

test('envio recusado: a janela relê a próxima ação e os horários antes do próximo envio', () => {
  const j = janela('aprovar', visita(), detalhado(), { falha: 'A próxima ação mudou.' }); for (let i = 0; i < 2; i++) { j.desenhar(); j.efeitos(); assert.equal(j.releituras(), 1); }
  const velho = janela('sugerir', confirmada()); (achar(velho.desenhar(), Escolher).props.aoMudar as (h: string) => void)('2027-01-20 09:00'); velho.enviar(); assert.equal(velho.gravados.length, 0, 'horário que saiu da lista não é enviado');
});

test('manter horário: a mensagem diz que a mudança não foi possível', () => {
  assert.equal(textos.mensagem(confirmada(), 'Buffet Exemplo', true), 'Olá, Marina! Não conseguimos mudar o horário. A sua visita continua marcada: quinta, 14/01, às 14h. Se não puder, responda por aqui.');
});

test('marcar visita: manda o cartão conferido; repetir depois de resposta perdida usa a mesma chave', async () => {
  const gravados: Array<Record<string, unknown>> = []; let relidos = 0, cartao: unknown = null, props: Record<string, unknown> = {}; const recarregar = () => { relidos++; };
  const c = carregarComponente('components/visitas/NovaVisita.tsx', {
    '../admin/marketing/comum': { useMarketing: () => ({ dados: { lista: [{ tipo: 'VISITA', unidade: { id: null }, configuracao: { ativa: true }, livres: [{ data: '2027-01-15', inicio: '10:00', fim: '10:45' }] }] }, falha: null, recarregar }), enviarMarketing: async () => ({ cartao }) },
    './DialogoVisita': { QuemRecebe: 'quem', acaoEmTexto: () => 'Visita', responsavelInicial: () => 'u1' }, './Janela': { Janela, EscolherHorario: Escolher, chaveDoHorario: (h: { data: string; inicio: string }) => `${h.data} ${h.inicio}` },
    './usar-visitas': { API_VISITAS: '/api/admin/visitas' }, './textos': textos, './visitas.module.css': cssFalso,
  });
  const desenhar = () => c.render('NovaVisita', { dados: dados([]), gravando: false, falha: '', aoFechar() {}, aoGravar: (x: Record<string, unknown>) => gravados.push(x), ...props });
  const enviar = async () => { (achar(desenhar(), Janela).props.aoEnviar as () => void)(); await tique(); await tique(); };
  const campos = () => elementos(desenhar()).filter((e) => e.type === 'input'), digitar = (i: number, value: string) => (campos()[i].props.onChange as (e: unknown) => void)({ target: { value } });
  digitar(0, 'Família Exemplo'); digitar(1, '(11) 90000-0000'); (achar(desenhar(), Escolher).props.aoMudar as (h: string) => void)('2027-01-15 10:00');
  await enviar(); assert.equal((gravados[0].quem as { cartaoEsperado: unknown }).cartaoEsperado, null);
  props = { falha: 'Não foi possível confirmar.', incerta: true }; desenhar(); c.efeitos(); assert.equal(relidos, 0);
  cartao = { nome: 'Família Exemplo', alvo: { tipo: 'CONTATO', id: 'c9' }, acaoAberta: { id: 'a9', tipo: 'Visita', data: '2027-01-15' } };
  await enviar(); assert.equal(gravados.length, 1, 'cartão encontrado espera a confirmação'); await enviar();
  assert.equal(gravados[1].chave, gravados[0].chave); assert.equal(gravados[1].acaoEsperada, 'a9'); assert.deepEqual((gravados[1].quem as { cartaoEsperado: unknown }).cartaoEsperado, { tipo: 'CONTATO', id: 'c9' });
  digitar(0, 'Outro Nome'); await enviar(); await enviar(); assert.notEqual(gravados[2].chave, gravados[0].chave);
  props = { falha: 'Este horário já foi ocupado.' }; desenhar(); c.efeitos(); assert.equal(relidos, 1);
});

test('rever próxima ação: trocar só quando o servidor permite', () => {
  const so = janela('funil', confirmada({ pode: { ...PODE, manterAcao: true } })); assert.ok(!elementos(so.desenhar()).some((e) => e.props.valor === 'trocar'));
  const j = janela('funil', confirmada({ pode: { ...PODE, manterAcao: true, trocarAcao: true } })); escolher(j.desenhar(), 'trocar'); j.enviar();
  assert.deepEqual(j.gravados[0][0], { acao: 'funil-trocar', id: 'v1', revisao: 4, recebidaPor: 'u1', acaoEsperada: 'a1' });
});

// ---- Horários ---------------------------------------------------------------------------------------------------------------------------

const config = (m: Record<string, unknown> = {}) => ({ unidadeId: null, tipo: 'VISITA', ativa: true, duracaoMin: 45, folgaMin: 15, vagas: 1, antecedenciaDias: 1, janelaDias: 45, festaImpede: true, margemFestaMin: 60, recado: null, codigoConvite: 'x', revisao: 2, periodos: [{ dia: 2, inicio: '14:00', fim: '18:00' }], diasFechados: [], ...m });
function horarios(gestao: boolean, falha: unknown = null, enviar: (u: string, c: unknown) => Promise<unknown> = async () => config({ revisao: 3 }), m: Record<string, unknown> = {}) {
  const d = falha ? null : { hoje: '2027-01-11', pagina: 'https://exemplo.test/b/x/visita', gestao, lista: ['VISITA', 'DEGUSTACAO'].map((tipo) => ({ unidade: { id: null, nome: '' }, tipo, configuracao: config({ tipo, ...m }), livres: [{ data: '2027-01-12', inicio: '14:00', fim: '14:45' }] })) };
  return carregarComponente('components/visitas/HorariosVisita.tsx', {
    'next/link': { default: 'a' }, 'next/navigation': { useRouter: () => ({}) }, '../admin/marketing/comum': { useMarketing: () => ({ dados: d, falha, recarregar() {}, setDados() {} }), enviarMarketing: enviar },
    '../admin/marketing/protecao-saida': { useProtecaoDeSaida: () => ({ pendente: null }) }, '@/lib/visitas/regras': regras, './usar-visitas': { API_VISITAS: '/api/admin/visitas' }, './textos': textos, './visitas.module.css': cssFalso,
  });
}

test('horários: só a Gestão muda; os demais veem tudo desativado e sem botão de salvar', () => {
  const leitor = horarios(false).render(); assert.equal(achar(leitor, 'fieldset').props.disabled, true); assert.ok(!talvez(leitor, 'button', 'Salvar horários')); assert.match(texto(leitor), /Só a Gestão muda os horários/);
  assert.equal(elementos(leitor).find((e) => e.type === 'input' && e.props.type === 'checkbox')!.props.disabled, true);
  const dona = horarios(true).render(); assert.equal(achar(dona, 'fieldset').props.disabled, false); assert.equal(achar(dona, 'button', 'Salvar horários').props.disabled, true, 'nada mudou');
  assert.ok(elementos(dona).some((e) => e.type === 'option' && e.props.value === 45 && texto(e) === 'próximos 45 dias'), 'valor salvo fora da lista continua escolhível');
});

test('horários: o link copiado é o da página; o da degustação leva o convite; desligado, não aparece', () => {
  const links = (c: ReturnType<typeof horarios>) => elementos(c.render()).filter((e) => e.type === 'a' && e.props.target === '_blank').map((e) => e.props.href), c = horarios(true);
  assert.deepEqual(links(c), ['https://exemplo.test/b/x/visita']); assert.ok(achar(c.render(), 'button', 'Copiar link da visita'));
  (achar(c.render(), 'button', 'Degustação').props.onClick as (e: unknown) => void)({ currentTarget: null });
  assert.deepEqual(links(c), ['https://exemplo.test/b/x/visita#convite=x']); assert.ok(achar(c.render(), 'button', 'Copiar link da degustação'));
  assert.deepEqual(links(horarios(true, null, undefined, { ativa: false })), []);
});

test('horários: salvar manda a revisão lida, sem o código do convite; erro do servidor aparece', async () => {
  const enviados: Array<Record<string, unknown>> = [], c = horarios(true, null, async (_u, x) => { enviados.push(x as Record<string, unknown>); throw new Error('Os horários foram alterados por outra pessoa.'); });
  (elementos(c.render()).find((e) => e.type === 'input' && e.props.type === 'checkbox')!.props.onChange as (e: unknown) => void)({ target: { checked: false } });
  const alterada = c.render(); assert.match(texto(alterada), /Salve para ver os horários com as mudanças/);
  (achar(alterada, 'form').props.onSubmit as (e: unknown) => void)({ preventDefault() {} }); await tique(); await tique();
  assert.equal(enviados[0].revisao, 2); assert.equal(enviados[0].ativa, false); assert.ok(!('codigoConvite' in enviados[0])); assert.match(texto(c.render()), /alterados por outra pessoa/);
});

test('horários: recado para a família é opcional, com limite, e vai junto ao salvar', async () => {
  const enviados: Array<Record<string, unknown>> = [], c = horarios(true, null, async (_u, x) => { enviados.push(x as Record<string, unknown>); throw new Error('parou'); });
  const campo = () => achar(c.render(), 'textarea').props;
  assert.deepEqual([campo().value, campo().maxLength], ['', 200]);
  (campo().onChange as (e: unknown) => void)({ target: { value: 'Entrada pela lateral.' } }); assert.equal(campo().value, 'Entrada pela lateral.');
  (achar(c.render(), 'form').props.onSubmit as (e: unknown) => void)({ preventDefault() {} }); await tique(); await tique();
  assert.equal(enviados[0].recado, 'Entrada pela lateral.');
  for (const vazio of ['', ' \n ']) {
    (campo().onChange as (e: unknown) => void)({ target: { value: vazio } });
    assert.equal(achar(c.render(), 'button', 'Salvar horários').props.disabled, true, 'sem texto volta ao salvo');
  }
});

test('horários: conferência antes de enviar e estados de erro', () => {
  const erro = (horarios(true).modulo.erroDosHorarios as (c: unknown) => string);
  assert.equal(erro(config()), ''); assert.match(erro(config({ periodos: [{ dia: 2, inicio: '14:00', fim: '14:30' }] })), /^Terça: o período precisa caber uma visita de 45 minutos/);
  assert.match(erro(config({ periodos: [{ dia: 2, inicio: '', fim: '' }] })), /preencha/); assert.match(erro(config({ periodos: [{ dia: 2, inicio: '09:00', fim: '12:00' }, { dia: 2, inicio: '11:00', fim: '13:00' }] })), /não pode entrar no outro/);
  assert.match(erro(config({ periodos: [] })), /pelo menos um dia/); assert.equal(erro(config({ periodos: [], ativa: false })), '');
  assert.match(texto(horarios(true, { status: 503, codigo: 'VISITAS_INDISPONIVEIS' }).render()), /ainda não estão disponíveis/);
  assert.ok(achar(horarios(true, { status: 500, codigo: null }).render(), 'button', 'Tentar de novo'));
});

// ---- Leitura no funil e na Agenda -------------------------------------------------------------------------------------------------------

test('funil e Agenda não pedem nada quando o menu não tem visitas; com visitas, leem uma vez', async () => {
  for (const [permissoes, pedidos] of [[null, 0], [{ visitas: null }, 0], [{}, 0], [{ visitas: 0 }, 1]] as const) {
    let n = 0; const antes = { document: globalThis.document, window: globalThis.window };
    Object.assign(globalThis, { document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }, window: { addEventListener() {}, removeEventListener() {} } });
    try {
      const c = carregarComponente('components/visitas/usar-visitas.ts', { '@/lib/http/admin-fetch': { adminFetch: async () => { n++; return { ok: true, status: 200, json: async () => ({ ok: true, data: dados([visita()]) }) }; } }, '../admin/PermissoesAdmin': { usePermissoesAdmin: () => permissoes } });
      assert.deepEqual(c.render('useVisitasDoPainel'), []); c.efeitos(); await new Promise((r) => setTimeout(r, 5)); await tique();
      assert.equal(n, pedidos); assert.equal((c.render('useVisitasDoPainel') as Visita[]).length, pedidos); c.desmontar();
    } finally { Object.assign(globalThis, antes); }
  }
});
