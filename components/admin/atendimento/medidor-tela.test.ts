import assert from 'node:assert/strict';
import test from 'node:test';
import { situacaoTeto } from '../../../lib/whatsapp/atendimento/teto-mensal.ts';
import type { UsoDoMes } from '../../../lib/whatsapp/atendimento/uso-mes.ts';
import * as acessoTela from '../../../lib/whatsapp/atendimento/acesso-tela.ts';
import * as encerramento from '../../../lib/whatsapp/atendimento/encerramento.ts';
import * as identificacao from '../../../lib/whatsapp/atendimento/identificacao.ts';
import { carregarComponente, cssFalso, elementos, texto, tique } from '../teste-componente.ts';

// F2 do Wall-e no Essencial (29/12/2026): medidor, faixas e motivo do silêncio nas telas reais, sem DOM.
const uso = (usadas: number, divisao: UsoDoMes['divisao'] = { walle: usadas - 10, equipe: 10, apagadas: 0 }): UsoDoMes => ({ ...situacaoTeto(usadas, 1000, '2027-03'), divisao });
const agora = new Date('2027-03-24T12:00:00-03:00');
function medidor(nome: 'MedidorUso' | 'UsoDoMesDetalhe', props: object) {
  return carregarComponente('components/admin/atendimento/MedidorUso.tsx', { 'next/link': { default: (p: { children?: unknown }) => p.children }, './atendimento.module.css': cssFalso }).render(nome, { agora, ...props });
}

test('medidor: normal, aviso em 80% e pausa em 100%', () => {
  let filas = 0; const verFila = () => { filas++; };
  const normal = medidor('MedidorUso', { uso: uso(300), esperando: 2, verFila });
  assert.match(texto(normal), /300 de 1\.000 mensagens em marçoWall-e 290 · Equipe pelo painel 10/);
  assert.equal(elementos(normal).some(e => e.props['data-estado']), false, 'sem faixa abaixo de 80%');
  const aviso = medidor('MedidorUso', { uso: uso(812), esperando: 2, verFila });
  assert.match(texto(aviso), /Faltam 188 mensagens\. No ritmo atual, acabam por volta de 29 de março\.Ao chegar a 1\.000, o Wall-e para/);
  assert.equal(elementos(aviso).some(e => e.type === 'button'), false);
  const fim = medidor('MedidorUso', { uso: uso(1000), esperando: 2, verFila });
  assert.match(texto(fim), /O Wall-e está pausado até 1º de abril\..*2 conversas esperam a equipe\. Responda pelo celular, que não conta no limite\. Por aqui, a Meta pode cobrar do buffet\./);
  const acima = medidor('MedidorUso', { uso: uso(1037), esperando: 0, verFila });
  assert.match(texto(acima), /1\.037 de 1\.000 mensagens em março · limite atingido/, 'acima do limite o total continua, como no Resultado');
  (elementos(fim).find(e => e.type === 'button')!.props.onClick as () => void)();
  assert.equal(filas, 1);
  assert.equal(elementos(medidor('MedidorUso', { uso: uso(1000), esperando: 0, verFila })).some(e => e.type === 'button'), false, 'ninguém esperando: sem o botão');
});

test('medidor: mês novo avisa que o Wall-e voltou, só na primeira semana e só se há conversas paradas pelo limite', () => {
  const ver = (voltam: number, dia: string, usadas = 4) => texto(medidor('MedidorUso', { uso: { ...uso(usadas, null), mes: '2027-04' }, agora: new Date(`${dia}T12:00:00-03:00`), esperando: 3, voltam, verFila: () => {} }));
  assert.match(ver(3, '2027-04-02'), /Mês novo: o Wall-e voltou\.3 conversas pararam pelo limite\. O Wall-e volta a cada uma quando a família escrever de novo\./);
  assert.match(ver(1, '2027-04-02'), /1 conversa parou pelo limite/);
  for (const t of [ver(0, '2027-04-02'), ver(3, '2027-04-09'), ver(3, '2027-04-02', 1000)]) assert.doesNotMatch(t, /Mês novo/);
});

test('uso do mês: divisão, apagadas e o que conta; sem divisão confiável mostra só o total', () => {
  const t = texto(medidor('UsoDoMesDetalhe', { uso: uso(300, { walle: 250, equipe: 40, apagadas: 10 }) }));
  assert.match(t, /300 de 1\.000 mensagens.*Wall-e: 250Equipe pelo painel: 40Já apagadas do histórico: 10/);
  assert.match(t, /Resposta da equipe pelo celularNão conta/);
  const sem = texto(medidor('UsoDoMesDetalhe', { uso: uso(300, null) }));
  assert.match(sem, /Wall-e e equipe pelo painel somados/);
  assert.doesNotMatch(sem, /Wall-e: \d/);
});

test('Atendimento: motivo no cartão, no filtro e na conversa; devolver travado no limite; dados antigos abrem', async () => {
  const em = new Date().toISOString(), mes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
  const conversa = (id: string, final: string, estado: string, extra: object = {}) => ({ id, empresa_id: 'e', ambiente: 'staging', contato: `55619000${final}`, contato_final: final, estado, responsavel_id: estado === 'HUMANO' ? 'u' : null, responsavel_nome: null,
    nao_contatar: false, versao: 1, ultima_entrada_em: em, atualizada_em: em, interesse: { data: null, convidados: null }, nome_perfil: null, cadastro: { situacao: 'SEM_CADASTRO' }, ...extra });
  const montar = async (extra: object) => {
    const dados = { usuarioId: 'u', mensagens: [], configuracao: { ativo: true, nome: 'B', perguntas: [], limites: { respostasPor24h: 20 }, wallE: { ativo: true } }, automacaoDisponivel: true, podeConfigurar: true,
      canal: { ambiente: 'staging', receptor: true, recepcao: true, envio: true }, ia: { ia: true, orcamento: true }, wallE: { disponivel: true, conversaId: null, resumo: null },
      conversas: [conversa('c1', '0101', 'IA'), conversa('c2', '0202', 'AGUARDANDO_HUMANO', { silencio: { motivos: ['NEGOCIACAO'], origem: null, limite: null, causa: null, pausaPedida: false, respostaVencida: false } })], ...extra };
    const h = carregarComponente('components/admin/atendimento/AtendimentoWhatsapp.tsx', { 'next/link': { default: (p: { children?: unknown }) => p.children },
      '@/lib/http/admin-fetch': { adminFetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: dados }) }) }, './atendimento.module.css': cssFalso, './MensagensProntas': { MensagensProntas: () => null },
      '@/lib/whatsapp/atendimento/encerramento': encerramento, '@/lib/whatsapp/atendimento/identificacao': identificacao, '@/lib/whatsapp/atendimento/acesso-tela': acessoTela });
    globalThis.window = { setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => undefined } as never;
    globalThis.document = { hidden: false } as never;
    let arvore: unknown = h.render();
    const ciclo = async () => { h.efeitos(); await new Promise(r => setTimeout(r, 5)); await tique(); arvore = h.render(); h.efeitos(); arvore = h.render(); };
    await ciclo();
    const botao = (r: RegExp) => elementos(arvore).find(e => e.type === 'button' && r.test(texto(e)));
    return { ciclo, botao, arvore: () => arvore };
  };
  const antigo = await montar({});
  assert.ok(antigo.botao(/0202.*Pediu desconto ou condição especial/), 'motivo no cartão');
  assert.doesNotMatch(texto(antigo.botao(/0101/)), /limite|desligado/, 'a que o Wall-e atende não tem motivo');
  (antigo.botao(/^Wall-e quieto/)!.props.onClick as () => void)(); await antigo.ciclo();
  assert.ok(antigo.botao(/0202/)); assert.equal(antigo.botao(/0101/), undefined, 'o filtro só traz as paradas');
  (antigo.botao(/0202/)!.props.onClick as () => void)(); await antigo.ciclo();
  assert.match(texto(antigo.arvore()), /Por que o Wall-e está quieto: ?Pediu desconto ou condição especial\. Desconto fora da tabela/);
  assert.equal(antigo.botao(/Devolver ao Wall-e/)!.props.disabled, false);
  const limite = await montar({ uso: { ...uso(1000), mes } });
  assert.ok(limite.botao(/0101.*Limite de 1\.000 mensagens do mês atingido/));
  (limite.botao(/0202/)!.props.onClick as () => void)(); await limite.ciclo();
  assert.equal(limite.botao(/Devolver ao Wall-e/)!.props.disabled, true);
  assert.match(texto(limite.arvore()), /Devolver ao Wall-e indisponível: o limite do mês acabou/);
  const parada = await montar({ uso: { ...uso(1000), mes }, conversas: [conversa('c3', '0303', 'AGUARDANDO_HUMANO', { silencio: { motivos: ['LIMITE_MENSAL'], origem: null, limite: { causa: 'MES_ATINGIDO', total: 1000, mes }, causa: null, pausaPedida: false, respostaVencida: false } })] });
  (parada.botao(/0303/)!.props.onClick as () => void)(); await parada.ciclo();
  assert.match(texto(parada.arvore()), /Por que o Wall-e está quieto: ?Limite de 1\.000/);
  assert.doesNotMatch(texto(parada.arvore()), /Devolver ao Wall-e indisponível/, 'o motivo já diz: não repete');
  const anterior = new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 7), limiteAntigo = { motivos: ['LIMITE_MENSAL'], origem: null, limite: { causa: 'MES_ATINGIDO', total: 1000, mes: anterior }, causa: null, pausaPedida: false, respostaVencida: false };
  const celular = { em: new Date(Date.now() - 86_400_000).toISOString(), ate: new Date(Date.now() + 6 * 86_400_000).toISOString() };
  const noCelular = await montar({ conversas: [conversa('c4', '0404', 'IA', { silencio: { motivos: [], origem: null, limite: null, causa: null, pausaPedida: false, respostaVencida: false, celular } }), conversa('c5', '0505', 'IA')] });
  assert.match(texto(noCelular.botao(/0404/)), /Equipe no celular.*A equipe respondeu pelo celular em \d\d\/\d\d/);
  (noCelular.botao(/0404/)!.props.onClick as () => void)(); await noCelular.ciclo();
  assert.equal(noCelular.botao(/Devolver ao Wall-e/)!.props.disabled, false, 'pode devolver antes do prazo');
  (noCelular.botao(/0505/)!.props.onClick as () => void)(); await noCelular.ciclo();
  assert.equal(noCelular.botao(/Devolver ao Wall-e/)!.props.disabled, true, 'com o Wall-e atendendo não há o que devolver');
  const virada = await montar({ uso: { ...uso(4, null), mes }, conversas: [conversa('c6', '0606', 'AGUARDANDO_HUMANO', { silencio: limiteAntigo }), conversa('c7', '0707', 'AGUARDANDO_HUMANO', { silencio: { ...limiteAntigo, celular } })] });
  assert.equal(elementos(virada.arvore()).find(e => 'voltam' in e.props)!.props.voltam, 1, 'a que a equipe respondeu pelo celular ainda não volta: fora da faixa');
  const desligado = (podeConfigurar: boolean) => montar({ podeConfigurar, configuracao: { ativo: false, nome: 'B', perguntas: [], limites: { respostasPor24h: 20 }, wallE: { ativo: true } } });
  for (const [pode, esperado] of [[true, /Ligar o Wall-e/], [false, /Peça à Gestão para ligar/]] as const) {
    const t = await desligado(pode); (t.botao(/0101/)!.props.onClick as () => void)(); await t.ciclo();
    assert.match(texto(t.arvore()), esperado);
  }
});
