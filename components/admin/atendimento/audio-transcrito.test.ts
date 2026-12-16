import assert from 'node:assert/strict';
import test from 'node:test';
import { carregarComponente, cssFalso, elementos, texto, tique } from '../teste-componente.ts';
import * as acessoTela from '../../../lib/whatsapp/atendimento/acesso-tela.ts';
import * as identificacao from '../../../lib/whatsapp/atendimento/identificacao.ts';
import * as encerramento from '../../../lib/whatsapp/atendimento/encerramento.ts';

// Wall-e A1: a entrada de áudio transcrita aparece no histórico com o selo "Transcrito de áudio"; as outras, sem selo.
// Tela real renderizada sem DOM; API simulada; dados sintéticos.
const agora = new Date().toISOString();
const msg = (id: string, extra: Record<string, unknown>) => ({ id, conversa_id: 'c1', direcao: 'ENTRADA', estado: 'PROCESSADA', criada_em: agora, humana: false, midia_tipo: null, midia_url: null, ...extra });
const DADOS = {
  usuarioId: 'u', configuracao: { ativo: true, nome: 'Kidmais', perguntas: [], limites: { respostasPor24h: 20 } }, automacaoDisponivel: true, podeConfigurar: false,
  canal: { ambiente: 'staging', receptor: true, recepcao: true, envio: true }, ia: { ia: true, orcamento: true },
  conversas: [{ id: 'c1', empresa_id: 'e', ambiente: 'staging', contato: '5561900000101', contato_final: '0101', estado: 'IA', responsavel_id: null,
    responsavel_nome: null, nao_contatar: false, versao: 4, ultima_entrada_em: agora, atualizada_em: agora,
    interesse: { data: null, convidados: null }, nome_perfil: null, cadastro: { situacao: 'SEM_CADASTRO' } }],
  mensagens: [
    msg('m1', { texto: 'Quero uma festa no dia 14 para 50 crianças', transcrita: true }),
    msg('m2', { texto: 'Texto digitado pelo cliente', transcrita: false }),
    msg('m3', { texto: null }), // áudio não transcrito (ou sem a 144): sem texto e sem selo
  ],
};

test('A1 tela: só a entrada transcrita leva o selo "Transcrito de áudio"; áudio sem texto continua com o aviso de conteúdo sem texto', async () => {
  const adminFetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: DADOS }) });
  const h = carregarComponente('components/admin/atendimento/AtendimentoWhatsapp.tsx', {
    'next/link': { default: (p: { children?: unknown }) => p.children },
    '@/lib/http/admin-fetch': { adminFetch },
    './atendimento.module.css': cssFalso,
    './MensagensProntas': { GerenciarMensagensProntas: () => null, MensagensProntas: () => null },
    '@/lib/whatsapp/atendimento/encerramento': encerramento,
    '@/lib/whatsapp/atendimento/identificacao': identificacao,
    '@/lib/whatsapp/atendimento/acesso-tela': acessoTela,
  });
  globalThis.window = { setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => undefined } as never;
  globalThis.document = { hidden: false } as never;
  let arvore: unknown = h.render();
  const ciclo = async () => { h.efeitos(); await new Promise(r => setTimeout(r, 5)); await tique(); arvore = h.render(); h.efeitos(); arvore = h.render(); };
  await ciclo();
  (elementos(arvore).find(e => e.type === 'button' && /0101/.test(texto(e)))!.props.onClick as () => void)();
  await ciclo();
  const artigos = elementos(arvore).filter(e => e.type === 'article');
  assert.equal(artigos.length, 3);
  const selos = (a: unknown) => elementos(a).filter(e => e.type === 'span' && texto(e) === 'Transcrito de áudio');
  assert.deepEqual(artigos.map(a => selos(a).length), [1, 0, 0]);
  assert.match(texto(artigos[0]), /Quero uma festa no dia 14 para 50 crianças/);
  assert.match(texto(artigos[2]), /Conteúdo sem texto/);
});

test('162 tela: a conversa mostra a origem comprovada, mesmo sem negociação; sem chegada, nenhuma linha', async () => {
  const meta = { tipo: 'ANUNCIO_META', anuncioId: '120200000000000162', campanhaGoogleId: null, campanhaNome: null, recebidaEm: agora };
  // A resposta da conversa anterior ainda na tela: a origem dela não aparece na que acabou de ser aberta.
  for (const [chegada, aparece] of [[null, false], [{ ...meta, conversaId: 'outra' }, false], [{ ...meta, conversaId: 'c1' }, true]] as const) {
    const adminFetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { ...DADOS, chegada } }) });
    const h = carregarComponente('components/admin/atendimento/AtendimentoWhatsapp.tsx', {
      'next/link': { default: (p: { children?: unknown }) => p.children }, '@/lib/http/admin-fetch': { adminFetch }, './atendimento.module.css': cssFalso,
      './MensagensProntas': { GerenciarMensagensProntas: () => null, MensagensProntas: () => null }, '@/lib/whatsapp/atendimento/encerramento': encerramento,
      '@/lib/whatsapp/atendimento/identificacao': identificacao, '@/lib/whatsapp/atendimento/acesso-tela': acessoTela,
    });
    globalThis.window = { setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => undefined } as never;
    globalThis.document = { hidden: false } as never;
    let arvore: unknown = h.render();
    const ciclo = async () => { h.efeitos(); await new Promise(r => setTimeout(r, 5)); await tique(); arvore = h.render(); h.efeitos(); arvore = h.render(); };
    await ciclo();
    (elementos(arvore).find(e => e.type === 'button' && /0101/.test(texto(e)))!.props.onClick as () => void)();
    await ciclo();
    if (aparece) assert.match(texto(arvore), /Origem comprovada: Anúncio da Meta \(Facebook ou Instagram\), anúncio 120200000000000162, em /);
    else assert.doesNotMatch(texto(arvore), /Origem comprovada/);
  }
});

// Wall-e A1 r3 (Astra r2, P2): formato REAL do GET /api/admin/atendimento: a lista de conversas não traz `passagem`; o
// motivo da conversa selecionada chega em wallE.resumo.passagem (resumoDaConversa). A tela lê a origem dali.
const resumoCom = (origem?: 'AUDIO_NAO_TRANSCRITO') => ({
  interesse: [], data: null, horario: null, convidados: null, pacote: null, unidade: null, tema: null, enviados: [], correcoes: 0,
  passagem: { motivo: 'SEM_RESPOSTA_AUTOMATICA', em: agora, coletado: { data: null, turno: null, convidados: null, pacote: null, unidade: null, tema: null },
    enviados: [], pendentes: [], ultimaMensagem: '', motivoTexto: 'Sem resposta automática', motivosTexto: ['Sem resposta automática'], ...(origem ? { origem } : {}) },
});
async function textoDoResumo(conversaExtra: Record<string, unknown>, resumo: unknown) {
  const dados = { ...DADOS, conversas: [{ ...DADOS.conversas[0], estado: 'AGUARDANDO_HUMANO', ...conversaExtra }], wallE: { disponivel: true, conversaId: 'c1', resumo } };
  const adminFetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: dados }) });
  const h = carregarComponente('components/admin/atendimento/AtendimentoWhatsapp.tsx', {
    'next/link': { default: (p: { children?: unknown }) => p.children },
    '@/lib/http/admin-fetch': { adminFetch },
    './atendimento.module.css': cssFalso,
    './MensagensProntas': { GerenciarMensagensProntas: () => null, MensagensProntas: () => null },
    '@/lib/whatsapp/atendimento/encerramento': encerramento,
    '@/lib/whatsapp/atendimento/identificacao': identificacao,
    '@/lib/whatsapp/atendimento/acesso-tela': acessoTela,
  });
  globalThis.window = { setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => undefined } as never;
  globalThis.document = { hidden: false } as never;
  let arvore: unknown = h.render();
  const ciclo = async () => { h.efeitos(); await new Promise(r => setTimeout(r, 5)); await tique(); arvore = h.render(); h.efeitos(); arvore = h.render(); };
  await ciclo();
  (elementos(arvore).find(e => e.type === 'button' && /0101/.test(texto(e)))!.props.onClick as () => void)();
  await ciclo();
  (elementos(arvore).find(e => e.type === 'button' && texto(e) === 'Resumo')!.props.onClick as () => void)();
  await ciclo();
  const aside = elementos(arvore).find(e => e.type === 'aside' && e.props.id === 'resumo-conversa');
  assert.ok(aside, 'resumo aberto');
  return texto(aside);
}
test('A1 r3 tela: "Áudio não transcrito" vem de resumo.passagem.origem (a conversa da lista não traz passagem)', async () => {
  assert.match(await textoDoResumo({}, resumoCom('AUDIO_NAO_TRANSCRITO')), /Passado para a equipe:.*Áudio não transcrito\. Nenhuma resposta automática foi enviada para esta entrada\./);
  // Outras passagens: os motivos de sempre. Uma `passagem` solta na conversa da lista não muda nada (a tela não a lê).
  const generico = await textoDoResumo({ passagem: { origem: 'AUDIO_NAO_TRANSCRITO' } }, resumoCom());
  assert.match(generico, /Passado para a equipe:.*Sem resposta automática/);
  assert.doesNotMatch(generico, /Áudio não transcrito/);
});
