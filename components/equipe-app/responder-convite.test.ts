import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarComponente, cssFalso, elementos, texto, tique } from '../admin/teste-componente.ts';

// B2b (26/12/2026): a pessoa responde ao convite dentro do aplicativo, pela sessão (servidor da B1b). Componente real, sem DOM.
type Resposta = { ok: true; data: unknown } | { ok: false; erro: string; status: number };
const TERMOS = 'a'.repeat(64);
const aberta = (extra: object = {}): Resposta => ({ ok: true, data: { situacao: 'ABERTA', termos: TERMOS, ...extra } });

function montar(respostas: Resposta[]) {
  const pedidos: { url: string; corpo: Record<string, unknown> }[] = [], avisos: string[] = [];
  const c = carregarComponente('components/equipe-app/ResponderConvite.tsx', {
    '@/components/acesso/token': { postarPublico: async (url: string, corpo: Record<string, unknown>) => { pedidos.push({ url, corpo }); return respostas.shift() ?? new Promise(() => {}); } },
    './AppEquipe.module.css': cssFalso });
  const tela = () => c.render('ResponderConvite', { ofertaId: 'of-1', aoResponder: () => avisos.push('respondeu'), aoPerderAcesso: () => avisos.push('sem acesso') });
  const esperar = async () => { for (let k = 0; k < 8; k += 1) { tela(); c.efeitos(); await tique(); } };
  const botoes = () => elementos(tela()).filter(e => e.type === 'button').map(texto);
  const clicar = async (rotulo: string) => {
    const b = elementos(tela()).find(e => e.type === 'button' && texto(e) === rotulo); assert.ok(b, `botão ${rotulo} (há: ${botoes().join(' | ')})`);
    (b.props.onClick as () => void)(); await esperar();
  };
  const abrir = async () => { tela(); c.efeitos(); await new Promise(r => setTimeout(r, 1)); await esperar(); };
  return { pedidos, avisos, tela, botoes, clicar, abrir, ler: () => texto(tela()), alerta: () => elementos(tela()).filter(e => e.props.role === 'alert').map(texto) };
}

test('abre pedindo "ver" e aceita com os termos recebidos', async () => {
  const m = montar([aberta(), { ok: true, data: { situacao: 'ACEITA' } }]);
  assert.match(m.ler(), /Conferindo o convite/); assert.deepEqual(m.botoes(), [], 'sem botões antes de conferir');
  await m.abrir();
  assert.deepEqual(m.botoes(), ['Aceitar convite', 'Não posso']); assert.match(m.ler(), /Recusar não prejudica seus próximos convites/);
  await m.clicar('Aceitar convite');
  assert.deepEqual(m.pedidos, [{ url: '/equipe-app/api/convite', corpo: { acao: 'ver', ofertaId: 'of-1' } }, { url: '/equipe-app/api/convite', corpo: { acao: 'aceitar', ofertaId: 'of-1', termos: TERMOS } }]);
  assert.match(m.ler(), /Combinado! Você está na equipe/); assert.deepEqual(m.botoes(), []); assert.deepEqual(m.avisos, ['respondeu']);
});

test('"Não posso" pede confirmação; Voltar não manda nada; Sim, recusar manda os termos', async () => {
  const m = montar([aberta(), { ok: true, data: { situacao: 'RECUSADA' } }]);
  await m.abrir(); await m.clicar('Não posso');
  assert.match(m.ler(), /Recusar este convite\?/); assert.deepEqual(m.botoes(), ['Sim, recusar', 'Voltar']);
  await m.clicar('Voltar'); assert.equal(m.pedidos.length, 1); assert.deepEqual(m.botoes(), ['Aceitar convite', 'Não posso']);
  await m.clicar('Não posso'); await m.clicar('Sim, recusar');
  assert.deepEqual(m.pedidos[1].corpo, { acao: 'recusar', ofertaId: 'of-1', termos: TERMOS });
  assert.match(m.ler(), /Pronto, você recusou/); assert.deepEqual(m.avisos, ['respondeu']);
});

test('chamada: avisa que fica quem aceitar primeiro; vagas cheias: o botão diz lista de espera', async () => {
  let m = montar([aberta({ chamada: true, cheia: false })]); await m.abrir();
  assert.match(m.ler(), /fica com a vaga quem aceitar primeiro/);
  m = montar([aberta({ chamada: true, cheia: true })]); await m.abrir();
  assert.match(m.ler(), /As vagas já foram preenchidas/); assert.deepEqual(m.botoes(), ['Aceitar e entrar na lista de espera', 'Não posso']);
  m = montar([aberta({ chamada: true, cheia: false, reaberto: true })]); await m.abrir();
  assert.match(m.ler(), /Abriu uma vaga e você estava em primeiro/);
});

test('menor em turno da noite: mostra o aviso e só deixa recusar', async () => {
  const m = montar([aberta({ menorNoturno: true, aviso: 'Este turno passa das 22h.' })]); await m.abrir();
  assert.match(m.ler(), /Este turno passa das 22h/); assert.deepEqual(m.botoes(), ['Não posso']);
});

test('aceitou com as vagas cheias: entra na espera e pode sair dela com confirmação', async () => {
  const m = montar([aberta({ chamada: true, cheia: true }), { ok: true, data: { situacao: 'ESPERA', mensagem: 'Você ficou na lista de espera.', termos: 'b'.repeat(64) } },
    { ok: true, data: { situacao: 'RECUSADA', saiuDaEspera: true } }]);
  await m.abrir(); await m.clicar('Aceitar e entrar na lista de espera');
  assert.match(m.ler(), /Você está na lista de espera/); await m.clicar('Sair da lista de espera'); await m.clicar('Sim, sair');
  assert.deepEqual(m.pedidos[2].corpo, { acao: 'recusar', ofertaId: 'of-1', termos: 'b'.repeat(64) }, 'usa os termos da espera');
  assert.match(m.ler(), /Você saiu da lista de espera/); assert.deepEqual(m.avisos, ['respondeu', 'respondeu']);
});

test('convite que já não vale: mostra a mensagem do servidor', async () => {
  const m = montar([aberta(), { ok: true, data: { situacao: 'INDISPONIVEL', mensagem: 'Esta vaga já foi preenchida.' } }]);
  await m.abrir(); await m.clicar('Aceitar convite');
  assert.match(m.ler(), /Não deu para responder/); assert.match(m.ler(), /Esta vaga já foi preenchida/); assert.deepEqual(m.botoes(), []);
});

test('404 ao abrir: convite indisponível, sem avisar resposta', async () => {
  const m = montar([{ ok: false, erro: 'Convite não encontrado.', status: 404 }]); await m.abrir();
  assert.match(m.ler(), /Este convite não está mais disponível/); assert.deepEqual(m.avisos, []);
});

test('503 (servidor sem a resposta pela conta): volta o texto de responder pelo link', async () => {
  const m = montar([{ ok: false, erro: 'Por enquanto, responda pelo link que o buffet mandou.', status: 503 }]); await m.abrir();
  assert.match(m.ler(), /Abra a mensagem que o buffet mandou com o link/); assert.deepEqual(m.botoes(), []);
});

test('401: a sessão acabou e o aplicativo é avisado', async () => {
  const m = montar([aberta(), { ok: false, erro: 'Entre de novo.', status: 401 }]); await m.abrir(); await m.clicar('Aceitar convite');
  assert.deepEqual(m.avisos, ['sem acesso']);
});

test('sem conexão ao abrir: erro com Tentar de novo; ao responder: erro e os botões ficam', async () => {
  const m = montar([{ ok: false, erro: 'Falha de conexão. Tente novamente.', status: 0 }, aberta(), { ok: false, erro: 'Falha de conexão. Tente novamente.', status: 0 }]);
  await m.abrir(); assert.deepEqual(m.alerta(), ['Falha de conexão. Tente novamente.']);
  await m.clicar('Tentar de novo'); assert.deepEqual(m.botoes(), ['Aceitar convite', 'Não posso']);
  await m.clicar('Aceitar convite'); assert.deepEqual(m.alerta(), ['Falha de conexão. Tente novamente.']); assert.deepEqual(m.botoes(), ['Aceitar convite', 'Não posso']);
  assert.deepEqual(m.avisos, []);
});
