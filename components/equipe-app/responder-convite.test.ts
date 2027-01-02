import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarComponente, cssFalso, elementos, texto, tique, type Elemento } from '../admin/teste-componente.ts';

// B2b (26/12/2026): a pessoa responde ao convite dentro do aplicativo, pela sessão (servidor da B1b). Componente real, sem DOM.
type Resposta = { ok: true; data: unknown } | { ok: false; erro: string; status: number };
const TERMOS = 'a'.repeat(64);
const aberta = (extra: object = {}): Resposta => ({ ok: true, data: { situacao: 'ABERTA', termos: TERMOS, ...extra } });

// Relógio controlado: cada clique do teste passa 1 s (a pausa de "Sim, …" não atrapalha); `tocarJunto` não passa tempo (toque duplo).
const agoraReal = Date.now;
let agora = 1_000_000;
test.beforeEach(() => { Date.now = () => agora; });
test.afterEach(() => { Date.now = agoraReal; });

function montar(respostas: Resposta[]) {
  const pedidos: { url: string; corpo: Record<string, unknown> }[] = [], avisos: string[] = [], envios: boolean[] = [], falhas: unknown[] = [];
  const c = carregarComponente('components/equipe-app/ResponderConvite.tsx', {
    '@/components/acesso/token': { postarPublico: async (url: string, corpo: Record<string, unknown>) => { pedidos.push({ url, corpo }); return respostas.shift() ?? new Promise(() => {}); } },
    './AppEquipe.module.css': cssFalso });
  let montado = true;
  const tela = () => c.render('ResponderConvite', { ofertaId: 'of-1', aoResponder: () => avisos.push('respondeu'), aoPerderAcesso: () => avisos.push('sem acesso'), aoEnviar: (sim: boolean) => envios.push(sim), aoFalharFora: (f: unknown) => falhas.push(f) });
  const esperar = async () => { for (let k = 0; k < 8; k += 1) { tela(); c.efeitos(); await tique(); } };
  const botoes = () => elementos(tela()).filter(e => e.type === 'button').map(texto);
  const botao = (rotulo: string) => { const b = elementos(tela()).find(e => e.type === 'button' && texto(e) === rotulo); assert.ok(b, `botão ${rotulo} (há: ${botoes().join(' | ')})`); return b; };
  const clicar = async (rotulo: string) => { agora += 1_000; (botao(rotulo).props.onClick as () => void)(); await esperar(); };
  const tocarJunto = async (rotulo: string) => { (botao(rotulo).props.onClick as () => void)(); await esperar(); };
  const sair = () => { if (montado) { c.desmontar(); montado = false; } };
  const abrir = async () => { tela(); c.efeitos(); await new Promise(r => setTimeout(r, 1)); await esperar(); };
  return { c, pedidos, avisos, envios, falhas, tela, botoes, botao, clicar, tocarJunto, sair, abrir, esperar, ler: () => texto(tela()), alerta: () => elementos(tela()).filter(e => e.props.role === 'alert').map(texto) };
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

test('404 ao abrir: convite indisponível, e o aplicativo relê (tira o prazo e a contagem)', async () => {
  const m = montar([{ ok: false, erro: 'Convite não encontrado.', status: 404 }]); await m.abrir();
  assert.match(m.ler(), /Este convite não está mais disponível/); assert.deepEqual(m.avisos, ['respondeu']);
});

test('"ver" que já volta respondido (outro aparelho): mostra o resultado e o aplicativo relê; aberto ou em espera, não relê', async () => {
  let m = montar([{ ok: true, data: { situacao: 'ACEITA' } }]); await m.abrir();
  assert.match(m.ler(), /Combinado! Você está na equipe/); assert.deepEqual(m.avisos, ['respondeu']);
  m = montar([{ ok: true, data: { situacao: 'ESPERA', mensagem: 'Na espera.', termos: TERMOS } }]); await m.abrir(); assert.deepEqual(m.avisos, []);
  m = montar([aberta()]); await m.abrir(); assert.deepEqual(m.avisos, []);
});

test('toque duplo em "Não posso" não recusa: "Sim, recusar" espera um instante; depois funciona', async () => {
  const m = montar([aberta({ menorNoturno: true, aviso: 'Turno da noite.' }), { ok: true, data: { situacao: 'RECUSADA' } }]); await m.abrir();
  await m.clicar('Não posso'); await m.tocarJunto('Sim, recusar');
  assert.equal(m.pedidos.length, 1, 'o segundo toque não manda recusar'); assert.match(m.ler(), /Recusar este convite\?/);
  await m.clicar('Sim, recusar'); assert.deepEqual(m.pedidos[1].corpo, { acao: 'recusar', ofertaId: 'of-1', termos: TERMOS });
});

test('Enter repetido: os botões da confirmação não reaproveitam o botão de "Não posso" e o foco vai à pergunta', async () => {
  const m = montar([aberta(), { ok: true, data: { situacao: 'ESPERA', mensagem: 'Na espera.', termos: TERMOS } }]); await m.abrir();
  const chaves = () => elementos(m.tela()).filter(e => e.type === 'button').map(e => (e as unknown as { key: string | null }).key);
  assert.deepEqual(chaves(), ['aceitar', 'nao']);
  await m.clicar('Não posso'); assert.deepEqual(chaves(), ['sim', 'voltar']);
  const pergunta = elementos(m.tela()).find(e => e.type === 'p' && texto(e) === 'Recusar este convite?')!;
  assert.equal(pergunta.props.tabIndex, -1); const alvo = { focou: 0, focus() { this.focou += 1; } };
  (pergunta.props.ref as { current: unknown }).current = alvo; await m.clicar('Voltar'); await m.clicar('Não posso');
  assert.equal(alvo.focou, 1, 'abrir a confirmação leva o foco à pergunta');
});

test('voltar no meio do aceite: a resposta chega depois e o aplicativo relê mesmo assim', async () => {
  let soltar!: (r: Resposta) => void; const pendente = new Promise<Resposta>(r => { soltar = r; });
  const m = montar([aberta(), pendente as unknown as Resposta]); await m.abrir();
  (m.botao('Aceitar convite').props.onClick as () => void)(); m.sair();
  soltar({ ok: true, data: { situacao: 'ACEITA' } }); await tique(); await tique();
  assert.deepEqual(m.avisos, ['respondeu']);
});

test('região viva única, sempre no mesmo lugar; o resultado não se repete nela', async () => {
  const m = montar([aberta(), { ok: true, data: { situacao: 'INDISPONIVEL', mensagem: 'Esta vaga já foi preenchida.' } }]);
  const vivas = () => elementos(m.tela()).filter(e => e.props.role === 'status');
  assert.equal(vivas().length, 1); assert.equal(texto(vivas()[0]), '');
  await m.abrir(); await m.clicar('Aceitar convite');
  assert.equal(vivas().length, 1); assert.equal(texto(vivas()[0]), 'Esta vaga já foi preenchida.');
  const raiz = m.tela() as { props: { children: unknown[] } }; assert.equal((raiz.props.children[1] as { props: { role: string } }).props.role, 'status', 'segundo filho fixo');
});

test('503 (servidor sem a resposta pela conta): volta o texto de responder pelo link', async () => {
  const m = montar([{ ok: false, erro: 'Por enquanto, responda pelo link que o buffet mandou.', status: 503 }]); await m.abrir();
  assert.match(m.ler(), /Abra a mensagem que o buffet mandou com o link/); assert.deepEqual(m.botoes(), []);
});

test('401: o aplicativo é avisado e a mensagem fica à vista (se a sessão ainda vale, a tela não fica parada)', async () => {
  let m = montar([aberta(), { ok: false, erro: 'Entre de novo.', status: 401 }]); await m.abrir(); await m.clicar('Aceitar convite');
  assert.deepEqual(m.avisos, ['sem acesso']); assert.deepEqual(m.alerta(), ['Entre de novo.']);
  m = montar([{ ok: false, erro: 'Entre de novo.', status: 401 }]); await m.abrir();
  assert.deepEqual(m.avisos, ['sem acesso']); assert.deepEqual(m.alerta(), ['Entre de novo.']); assert.doesNotMatch(m.ler(), /Conferindo/);
});

test('sem conexão ao abrir: erro com Tentar de novo; ao responder: erro e os botões ficam', async () => {
  const m = montar([{ ok: false, erro: 'Falha de conexão. Tente novamente.', status: 0 }, aberta(), { ok: false, erro: 'Falha de conexão. Tente novamente.', status: 0 }]);
  await m.abrir(); assert.deepEqual(m.alerta(), ['Falha de conexão. Tente novamente.']);
  assert.equal(texto(elementos(m.tela()).find(e => e.props.role === 'status')), '', 'a falha ao abrir é lida uma vez só, pelo alerta');
  await m.clicar('Tentar de novo'); assert.deepEqual(m.botoes(), ['Aceitar convite', 'Não posso']);
  await m.clicar('Aceitar convite'); assert.deepEqual(m.alerta(), ['Falha de conexão. Tente novamente.']); assert.deepEqual(m.botoes(), ['Aceitar convite', 'Não posso']);
  assert.deepEqual(m.avisos, []);
});

test('"Voltar" na confirmação devolve o foco ao botão que a abriu ("Não posso" e "Sair da lista de espera")', async () => {
  const m = montar([aberta(), { ok: true, data: { situacao: 'ESPERA', mensagem: 'Na espera.', termos: TERMOS } }]); await m.abrir();
  const alvo = { focou: 0, focus() { this.focou += 1; } };
  (m.botao('Não posso').props.ref as { current: unknown }).current = alvo;
  await m.clicar('Não posso'); assert.equal(alvo.focou, 0, 'abrir a confirmação leva o foco à pergunta, não ao botão');
  await m.clicar('Voltar'); assert.equal(alvo.focou, 1, 'Voltar devolve o foco a "Não posso"');
  await m.clicar('Aceitar convite'); const sair = { focou: 0, focus() { this.focou += 1; } };
  (m.botao('Sair da lista de espera').props.ref as { current: unknown }).current = sair;
  await m.clicar('Sair da lista de espera'); await m.clicar('Voltar'); assert.equal(sair.focou, 1, 'Voltar devolve o foco a "Sair da lista de espera"');
});

test('resposta a caminho: avisa o aplicativo ao enviar e quando a resposta chega (dando certo ou não); abrir não avisa', async () => {
  const m = montar([aberta(), { ok: false, erro: 'Falha de conexão. Tente novamente.', status: 0 }, { ok: true, data: { situacao: 'ACEITA' } }]); await m.abrir();
  assert.deepEqual(m.envios, [], 'o "ver" não é resposta');
  await m.clicar('Aceitar convite'); assert.deepEqual(m.envios, [true, false]);
  let soltar!: (r: Resposta) => void; const m2 = montar([aberta(), new Promise<Resposta>(r => { soltar = r; }) as unknown as Resposta]); await m2.abrir();
  (m2.botao('Aceitar convite').props.onClick as () => void)(); await tique();
  assert.deepEqual(m2.envios, [true], 'enquanto a resposta não chega, o aplicativo segura o detalhe');
  soltar({ ok: true, data: { situacao: 'ACEITA' } }); await tique(); await tique();
  assert.deepEqual(m2.envios, [true, false]); assert.deepEqual(m2.avisos, ['respondeu']);
  await m.clicar('Aceitar convite'); assert.deepEqual(m.envios, [true, false, true, false]);
});

// Teste de staging de 28/12/2026 (P2): a pessoa tocou "Sim, recusar" e saiu da tela antes da resposta; o 429 se perdia sem aviso.
test('saiu da tela antes da resposta e o envio falhou: o aplicativo é avisado, com a ação e o motivo', async () => {
  const soltar: Array<(r: Resposta) => void> = [];
  const pendente = () => new Promise<Resposta>(r => { soltar.push(r); }) as unknown as Resposta;
  const LIMITE = 'Muitas tentativas em pouco tempo. Aguarde um pouco e tente novamente.';
  // Recusa com 429.
  let m = montar([aberta(), pendente()]); await m.abrir(); await m.clicar('Não posso');
  agora += 1_000; (m.botao('Sim, recusar').props.onClick as () => void)(); m.sair();
  soltar.shift()!({ ok: false, erro: LIMITE, status: 429 }); await tique(); await tique();
  assert.deepEqual(m.falhas, [{ acao: 'recusar', mensagem: LIMITE }]); assert.deepEqual(m.avisos, [], 'o servidor não decidiu nada');
  // Aceite sem rede.
  m = montar([aberta(), pendente()]); await m.abrir();
  (m.botao('Aceitar convite').props.onClick as () => void)(); m.sair();
  soltar.shift()!({ ok: false, erro: 'Falha de conexão. Tente novamente.', status: 0 }); await tique(); await tique();
  assert.deepEqual(m.falhas, [{ acao: 'aceitar', mensagem: 'Falha de conexão. Tente novamente.' }]);
  // Saída da lista de espera com erro do servidor.
  m = montar([{ ok: true, data: { situacao: 'ESPERA', mensagem: 'Na espera.', termos: TERMOS } }, pendente()]); await m.abrir();
  await m.clicar('Sair da lista de espera'); agora += 1_000; (m.botao('Sim, sair').props.onClick as () => void)(); m.sair();
  soltar.shift()!({ ok: false, erro: 'Não foi possível concluir agora.', status: 500 }); await tique(); await tique();
  assert.deepEqual(m.falhas, [{ acao: 'sair', mensagem: 'Não foi possível concluir agora.' }]);
  // Sessão acabou: relê (vai para a entrada) e avisa, caso a conta ainda esteja aberta.
  m = montar([aberta(), pendente()]); await m.abrir();
  (m.botao('Aceitar convite').props.onClick as () => void)(); m.sair();
  soltar.shift()!({ ok: false, erro: 'Seu acesso terminou.', status: 401 }); await tique(); await tique();
  assert.deepEqual(m.avisos, ['sem acesso']); assert.deepEqual(m.falhas, [{ acao: 'aceitar', mensagem: 'Seu acesso terminou.' }]);
});

test('sem falha a avisar: resposta que deu certo, convite que saiu (404) ou erro com a pessoa ainda na tela', async () => {
  const soltar: Array<(r: Resposta) => void> = [];
  const pendente = () => new Promise<Resposta>(r => { soltar.push(r); }) as unknown as Resposta;
  let m = montar([aberta(), pendente()]); await m.abrir();
  (m.botao('Aceitar convite').props.onClick as () => void)(); m.sair();
  soltar.shift()!({ ok: false, erro: 'Convite não encontrado.', status: 404 }); await tique(); await tique();
  assert.deepEqual([m.falhas, m.avisos], [[], ['respondeu']], '404: o convite saiu e o aplicativo relê, sem aviso de falha');
  m = montar([aberta(), pendente()]); await m.abrir();
  (m.botao('Aceitar convite').props.onClick as () => void)(); m.sair();
  soltar.shift()!({ ok: true, data: { situacao: 'ACEITA' } }); await tique(); await tique();
  assert.deepEqual(m.falhas, []);
  m = montar([aberta(), { ok: false, erro: 'Muitas tentativas.', status: 429 }]); await m.abrir(); await m.clicar('Aceitar convite');
  assert.deepEqual(m.falhas, [], 'na tela, o erro aparece nela mesma'); assert.deepEqual(m.alerta(), ['Muitas tentativas.']);
});

// Teste de fala de 02/01/2027 (Narrador, staging): "Você ficou na lista de espera." e, logo depois, "Você está na lista de espera".
const tituloDe = (m: ReturnType<typeof montar>) => elementos(m.tela()).find(e => e.type === 'h2')! as Elemento & { key: string | null };
const cartaoDe = (m: ReturnType<typeof montar>) => elementos(m.tela()).find(e => e.type === 'section')! as Elemento & { key: string | null };
const viva = (m: ReturnType<typeof montar>) => texto(elementos(m.tela()).find(e => e.props.role === 'status'));

test('leitor de tela (02/01): cada resultado é lido uma vez: o foco lê o título e a área só diz o que o título não diz', async () => {
  const casos: Array<[object, string, string]> = [
    [{ situacao: 'ACEITA' }, 'Combinado! Você está na equipe', ''],
    [{ situacao: 'RECUSADA' }, 'Pronto, você recusou', ''],
    [{ situacao: 'RECUSADA', saiuDaEspera: true }, 'Você saiu da lista de espera', 'O buffet já vê sua resposta.'],
    [{ situacao: 'ESPERA', mensagem: 'A vaga já foi preenchida: você ficou na lista de espera.', termos: TERMOS }, 'Você está na lista de espera', ''],
    [{ situacao: 'INDISPONIVEL', mensagem: 'Esta vaga já foi preenchida.' }, 'Não deu para responder', 'Esta vaga já foi preenchida.'],
    [{ situacao: 'INDISPONIVEL', mensagem: 'Este turno passa das 22h.', menorNoturno: true }, 'Não dá para aceitar este convite', 'Este turno passa das 22h.'],
    [{ situacao: 'NAO_CONFIRMADO', mensagem: 'Não foi possível confirmar agora.' }, 'Não deu para responder', 'Não foi possível confirmar agora.'],
  ];
  for (const [data, titulo, naArea] of casos) {
    let soltar!: (r: Resposta) => void;
    const m = montar([aberta(), new Promise<Resposta>(r => { soltar = r; }) as unknown as Resposta]); await m.abrir();
    (m.botao('Aceitar convite').props.onClick as () => void)(); await tique(); await tique();
    soltar({ ok: true, data }); await tique(); await tique();
    // O título do resultado já está na tela; o foco é dado no efeito seguinte.
    const h = tituloDe(m); assert.equal(texto(h), titulo); assert.equal(h.props.tabIndex, -1);
    const alvo = { focou: 0, focus() { this.focou += 1; } }; (h.props.ref as { current: unknown }).current = alvo;
    await m.esperar();
    assert.equal(alvo.focou, 1, titulo + ': o foco lê o título uma vez'); assert.equal(viva(m), naArea, titulo);
  }
});

test('"Tentar de novo" (02/01): o foco vai ao título do cartão antes de o botão sumir, e o título é o mesmo durante e depois da tentativa', async () => {
  const FALHA: Resposta = { ok: false, erro: 'Falha de conexão. Tente novamente.', status: 0 };
  const fins: Array<[Resposta, string[]]> = [[FALHA, ['Tentar de novo']], [aberta(), ['Aceitar convite', 'Não posso']], [{ ok: false, erro: 'x', status: 503 }, []]];
  for (const [fim, botoes] of fins) {
    let soltar!: (r: Resposta) => void;
    const m = montar([FALHA, new Promise<Resposta>(r => { soltar = r; }) as unknown as Resposta]);
    const alvo = { focou: 0, focus() { this.focou += 1; } };
    const mesmo = (quando: string) => { const cartao = cartaoDe(m), h = elementos(cartao).find(e => e.type === 'h2')! as Elemento & { key: string | null }; assert.equal(texto(h), 'Para responder', quando); assert.equal(h.props.tabIndex, -1, quando); assert.ok(h.props.ref, quando);
      // Mesma posição e mesma chave: o React mantém o elemento, e o foco com ele.
      assert.equal(cartao.key, null, quando); assert.equal(h.key, null, quando); assert.equal(([cartao.props.children].flat() as unknown[])[0], h, quando); return h.props.ref as { current: unknown }; };
    const ref = mesmo('lendo'); ref.current = alvo;
    await m.abrir(); assert.equal(mesmo('falhou'), ref); assert.equal(alvo.focou, 0, 'a primeira abertura não mexe no foco');
    (m.botao('Tentar de novo').props.onClick as () => void)();
    assert.equal(alvo.focou, 1, 'no toque, antes de a tela trocar'); await m.esperar();
    assert.match(m.ler(), /Conferindo o convite/); assert.equal(mesmo('tentando'), ref); assert.deepEqual(m.alerta(), [], 'o erro antigo sai');
    soltar(fim); await m.esperar();
    assert.equal(mesmo('depois'), ref); assert.deepEqual(m.botoes(), botoes); assert.equal(alvo.focou, 1, 'o foco não é dado de novo');
    assert.deepEqual(m.alerta(), fim === FALHA ? ['Falha de conexão. Tente novamente.'] : []); assert.equal(viva(m), '');
  }
});

test('"Tentar de novo" (02/01): o erro repetido nasce de novo como alerta; resultado que chega na nova tentativa tem título novo, para o foco ser lido', async () => {
  const FALHA: Resposta = { ok: false, erro: 'Falha de conexão. Tente novamente.', status: 0 };
  const m = montar([FALHA, { ok: true, data: { situacao: 'ACEITA' } }]); await m.abrir();
  const chave = (papel: string) => (elementos(m.tela()).find(e => e.props.role === papel) as unknown as { key: string | null }).key;
  assert.equal(chave('alert'), 'erro', 'o parágrafo "Conferindo o convite…" não vira o alerta');
  await m.clicar('Tentar de novo');
  assert.equal(texto(tituloDe(m)), 'Combinado! Você está na equipe'); assert.equal(cartaoDe(m).key, 'resultado-ACEITA');
});
