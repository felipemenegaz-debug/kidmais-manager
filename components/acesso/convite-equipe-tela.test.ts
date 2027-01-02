import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { carregarComponente, cssFalso, elementos, texto, tique, type Elemento } from '../admin/teste-componente.ts';
import * as mensagem from '../../lib/equipe/convites-mensagem.ts';

/**
 * Página pública do convite da equipe (M02-F2, r2): nada é pedido ao servidor ao abrir (os detalhes só saem no POST
 * "ver", feito pelo botão), aceitar e recusar levam os termos vistos, a compensação vazia aparece como "sem compensação",
 * a região viva é fixa e o convite que já não vale mostra a mensagem do servidor.
 */
type Resposta = { ok: true; data: unknown } | { ok: false; erro: string; status: number };
const ABERTA = {
  situacao: 'ABERTA', buffet: 'Buffet Sintético', nome: 'Ana', funcao: 'Monitor', tarefas: 'Recreação', inicio: '2027-06-05T15:00', fim: '2027-06-05T19:00',
  local: { estabelecimento: 'Unidade Centro', salao: 'Salão Azul' }, valorCentavos: 18000, compensacaoCentavos: null, prazo: '2027-06-04T12:00', termos: 'a'.repeat(64),
};

function montar(respostas: Resposta[]) {
  const chamadas: Array<Record<string, unknown>> = [];
  const t = carregarComponente('app/acesso/equipe/page.tsx', {
    'next/link': { default: 'a' },
    '@/components/admin/admin.module.css': cssFalso,
    '@/lib/equipe/convites-mensagem': mensagem,
    '@/components/acesso/token': {
      useTokenDoFragmento: () => 'T'.repeat(43),
      postarPublico: async (_url: string, corpo: Record<string, unknown>) => { chamadas.push(corpo); return respostas.shift()!; },
    },
  });
  return { t, chamadas, render: () => t.render('default') };
}
const botao = (arvore: unknown, rotulo: string) => elementos(arvore).find(e => e.type === 'button' && texto(e) === rotulo);
const viva = (arvore: unknown) => elementos(arvore).find(e => e.props['aria-live'] === 'polite')!;

test('abrir a página não chama o servidor; "Ver convite" faz o POST ver e mostra os detalhes', async () => {
  const m = montar([{ ok: true, data: ABERTA }]);
  let a = m.render(); m.t.efeitos(); await tique();
  a = m.render(); m.t.efeitos(); await tique();
  assert.equal(m.chamadas.length, 0, 'nenhum POST antes da ação explícita');
  assert.match(texto(a), /Você recebeu um convite para trabalhar em uma festa/);
  assert.doesNotMatch(texto(a), /Buffet Sintético|Monitor|180/, 'sem detalhes antes de "Ver convite"');
  assert.ok(viva(a), 'região viva presente desde a entrada');
  const aviso = elementos(a).find(e => e.props.href === '/privacidade#profissionais');
  assert.equal(aviso && texto(aviso), 'Veja como cuidamos dos seus dados', 'D-EF-8: o aviso de privacidade aparece antes de ver o convite');

  await (botao(a, 'Ver convite')!.props.onClick as () => Promise<void>)();
  assert.deepEqual(m.chamadas, [{ acao: 'ver', segredo: 'T'.repeat(43) }]);
  a = m.render();
  assert.match(texto(a), /Buffet Sintético/);
  assert.match(texto(a), /Unidade Centro · Salão Azul/, 'separador " · " entre unidade e salão');
  assert.doesNotMatch(texto(a), / — /);
  assert.match(texto(a), /sem compensação/, 'compensação vazia = "sem compensação"');
  assert.doesNotMatch(texto(a), /R\$ 0|sem compensação combinada/);
  const titulo = elementos(a).find(e => e.type === 'h3' && texto(e) === 'Detalhes do convite');
  assert.ok(titulo && titulo.props.tabIndex === -1 && titulo.props.ref, 'título dos detalhes recebe o foco');
  assert.equal(texto(viva(a)), '', 'a região viva não repete o título em foco');
  assert.equal(elementos(a).filter(e => e.props['aria-live']).length, 1, 'uma região viva só, fixa');
});

test('aceitar leva os termos vistos; convite que já não vale mostra a mensagem do servidor', async () => {
  const m = montar([
    { ok: true, data: ABERTA },
    { ok: true, data: { situacao: 'INDISPONIVEL', mensagem: 'Esta vaga já foi preenchida.' } },
  ]);
  m.render(); m.t.efeitos(); await tique();
  await (botao(m.render(), 'Ver convite')!.props.onClick as () => Promise<void>)();
  await (botao(m.render(), 'Aceitar')!.props.onClick as () => Promise<void>)();
  assert.deepEqual(m.chamadas[1], { acao: 'aceitar', segredo: 'T'.repeat(43), termos: 'a'.repeat(64) });
  const a = m.render();
  assert.match(texto(a), /Esta vaga já foi preenchida\./);
  assert.equal(texto(viva(a)), '', 'o texto recebe o foco; a região não repete');
  assert.doesNotMatch(texto(a), /Ana|Monitor/, 'detalhes saem da tela');
});

test('recusar pede confirmação e então envia com os termos; resposta RECUSADA', async () => {
  const m = montar([{ ok: true, data: ABERTA }, { ok: true, data: { situacao: 'RECUSADA' } }]);
  m.render(); m.t.efeitos(); await tique();
  await (botao(m.render(), 'Ver convite')!.props.onClick as () => Promise<void>)();
  (botao(m.render(), 'Recusar')!.props.onClick as () => void)();
  assert.equal(m.chamadas.length, 1, 'tocar em Recusar só pede confirmação');
  await (botao(m.render(), 'Sim, recusar')!.props.onClick as () => Promise<void>)();
  assert.deepEqual(m.chamadas[1], { acao: 'recusar', segredo: 'T'.repeat(43), termos: 'a'.repeat(64) });
  assert.match(texto(m.render()), /Convite recusado/);
});

test('título da aba sem travessão (Fable r1 P3)', () => {
  const layout = readFileSync(path.join(process.cwd(), 'app/acesso/equipe/layout.tsx'), 'utf8');
  assert.match(layout, /title: 'Convite de trabalho · iA\.Fest'/);
  assert.doesNotMatch(layout, /\u2014/);
});

test('r3 (Fable P3): valor com centavos, rótulo (dt) menor que a resposta (dd) e a pergunta da recusa na própria linha', async () => {
  const m = montar([{ ok: true, data: { ...ABERTA, valorCentavos: 18050, compensacaoCentavos: 5000 } }]);
  m.render(); m.t.efeitos(); await tique();
  await (botao(m.render(), 'Ver convite')!.props.onClick as () => Promise<void>)();
  let a = m.render();
  assert.match(texto(a), /R\$\s180,50/, 'valor com centavos');
  assert.match(texto(a), /R\$\s50,00/, 'compensação com centavos');
  const dts = elementos(a).filter(e => e.type === 'dt'), dds = elementos(a).filter(e => e.type === 'dd');
  assert.ok(dts.length >= 5 && dts.length === dds.length);
  for (const e of dts) assert.ok(Number((e.props.style as { opacity?: number })?.opacity) < 1, 'dt mais leve: ' + texto(e));
  for (const e of dds) assert.equal((e.props.style as { fontWeight?: number })?.fontWeight, 600, 'dd em destaque: ' + texto(e));
  (botao(a, 'Recusar')!.props.onClick as () => void)();
  a = m.render();
  const p = elementos(a).filter(e => e.type === 'p');
  const pergunta = p.findIndex(e => texto(e) === 'Recusar este convite?');
  assert.ok(pergunta >= 0, 'a pergunta é um parágrafo só dela');
  const linhaBotoes = p[pergunta + 1];
  assert.ok(elementos(linhaBotoes).some(e => e.type === 'button' && texto(e) === 'Sim, recusar'), 'botões no parágrafo seguinte');
  assert.doesNotMatch(texto(linhaBotoes), /Recusar este convite\?/);
});

/** O que se anuncia sozinho quando a tela muda: toda área role=status, role=alert ou aria-live, com texto. */
const falas = (arvore: unknown) => elementos(arvore)
  .filter(e => e.props.role === 'status' || e.props.role === 'alert' || e.props['aria-live'])
  .map(e => texto(e)).filter(Boolean);

test('leitor de tela (02/01): cada resultado é dito uma vez só (pelo foco no texto ou, na espera, pela região fixa) e continua visível na tela', async () => {
  const espera = 'As vagas já foram preenchidas. Você ficou na lista de espera.';
  const casos: Array<{ data: Record<string, unknown>; fala: string }> = [
    { data: { situacao: 'ACEITA' }, fala: 'Pronto! Você aceitou o convite. O buffet já vê sua confirmação.' },
    { data: { situacao: 'RECUSADA' }, fala: 'Convite recusado. Obrigado por responder.' },
    { data: { situacao: 'RECUSADA', saiuDaEspera: true }, fala: 'Você saiu da lista de espera. Obrigado por avisar.' },
    { data: { situacao: 'ESPERA', mensagem: espera, termos: 'a'.repeat(64) }, fala: espera },
    { data: { situacao: 'INDISPONIVEL', mensagem: 'Esta vaga já foi preenchida.' }, fala: 'Esta vaga já foi preenchida.' },
    { data: { situacao: 'NAO_CONFIRMADO', mensagem: 'Não foi possível confirmar.' }, fala: 'Não foi possível confirmar.' },
  ];
  for (const { data, fala } of casos) {
    const m = montar([{ ok: true, data: ABERTA }, { ok: true, data }]);
    m.render(); m.t.efeitos(); await tique();
    await (botao(m.render(), 'Ver convite')!.props.onClick as () => Promise<void>)();
    await (botao(m.render(), 'Aceitar')!.props.onClick as () => Promise<void>)();
    const a = m.render(), caso = JSON.stringify(data);
    const noFoco = elementos(a).filter(e => e.type === 'p' && e.props.ref && e.props.tabIndex === -1).map(e => texto(e));
    assert.deepEqual([...falas(a), ...noFoco], [fala], 'uma fala só: ' + caso);
    assert.equal(texto(viva(a)), data.situacao === 'ESPERA' ? fala : '', 'a região só fala na espera, em que o foco fica no título: ' + caso);
    assert.ok(elementos(a).some(e => e.type === 'p' && !e.props['aria-live'] && texto(e) === fala), 'a frase também aparece na tela: ' + caso);
  }
});

test('leitor de tela (02/01): ao abrir os detalhes só o título em foco fala; erro de envio é um alerta só', async () => {
  const m = montar([{ ok: true, data: ABERTA }, { ok: false, erro: 'Sem conexão. Tente de novo.', status: 503 }]);
  m.render(); m.t.efeitos(); await tique();
  await (botao(m.render(), 'Ver convite')!.props.onClick as () => Promise<void>)();
  assert.deepEqual(falas(m.render()), [], 'o título "Detalhes do convite" recebe o foco e já é lido');
  await (botao(m.render(), 'Aceitar')!.props.onClick as () => Promise<void>)();
  assert.deepEqual(falas(m.render()), ['Sem conexão. Tente de novo.']);
});

/** Desenha a tela e roda os efeitos com um alvo por elemento com ref; `focos` guarda, em ordem, o que recebeu o foco. */
function comFoco(respostas: Resposta[]) {
  const m = montar(respostas), focos: string[] = [];
  let usadas = new Set<{ current: unknown }>();
  const tela = () => {
    const a = m.render(), agora = new Set<{ current: unknown }>();
    for (const e of elementos(a)) {
      const ref = e.props.ref as { current: unknown } | undefined;
      if (!ref) continue;
      ref.current = { focus: () => { if (!e.props.disabled) focos.push(texto(e)); } }; agora.add(ref);
    }
    for (const ref of usadas) if (!agora.has(ref)) ref.current = null;
    usadas = agora; m.t.efeitos();
    return a;
  };
  const clicar = async (rotulo: string) => {
    const b: Elemento | undefined = botao(tela(), rotulo); assert.ok(b, 'botão ' + rotulo);
    focos.length = 0;
    const envio = (b.props.onClick as () => unknown)();
    tela(); await envio; await tique();
    return tela();
  };
  return { ...m, tela, clicar, focos };
}

test('foco (02/01): cada resultado final recebe o foco, que fica num texto focável; a lista de espera segue no título dela', async () => {
  const casos: Array<[Record<string, unknown>, string]> = [
    [{ situacao: 'ACEITA' }, 'Pronto! Você aceitou o convite. O buffet já vê sua confirmação.'],
    [{ situacao: 'INDISPONIVEL', mensagem: 'Esta vaga já foi preenchida.' }, 'Esta vaga já foi preenchida.'],
    [{ situacao: 'NAO_CONFIRMADO', mensagem: 'Não foi possível confirmar.' }, 'Não foi possível confirmar.'],
    [{ situacao: 'ESPERA', mensagem: 'Você ficou na lista de espera.', termos: 'a'.repeat(64) }, 'Lista de espera'],
  ];
  for (const [data, alvo] of casos) {
    const m = comFoco([{ ok: true, data: ABERTA }, { ok: true, data }]);
    await m.clicar('Ver convite');
    assert.deepEqual(m.focos, ['Detalhes do convite']);
    const a = await m.clicar('Aceitar');
    assert.deepEqual(m.focos, [alvo]);
    assert.ok(elementos(a).some(e => e.props.ref && e.props.tabIndex === -1 && texto(e) === alvo), 'alvo focável: ' + alvo);
  }
});

test('foco (02/01): "Recusar" leva à pergunta, "Voltar" devolve ao botão e "Sim, recusar" leva ao resultado', async () => {
  const m = comFoco([{ ok: true, data: ABERTA }, { ok: true, data: { situacao: 'RECUSADA' } }]);
  await m.clicar('Ver convite');
  await m.clicar('Recusar'); assert.deepEqual(m.focos, ['Recusar este convite?']);
  await m.clicar('Voltar'); assert.deepEqual(m.focos, ['Recusar']);
  await m.clicar('Recusar'); assert.deepEqual(m.focos, ['Recusar este convite?']);
  await m.clicar('Sim, recusar'); assert.deepEqual(m.focos, ['Convite recusado. Obrigado por responder.']);

  const e = comFoco([{ ok: true, data: { situacao: 'ESPERA', mensagem: 'Na espera.', termos: 'a'.repeat(64) } }, { ok: true, data: { situacao: 'RECUSADA', saiuDaEspera: true } }]);
  await e.clicar('Ver convite'); assert.deepEqual(e.focos, ['Lista de espera']);
  await e.clicar('Sair da lista de espera'); assert.deepEqual(e.focos, ['Sair da lista de espera?']);
  await e.clicar('Voltar'); assert.deepEqual(e.focos, ['Sair da lista de espera']);
  await e.clicar('Sair da lista de espera'); await e.clicar('Sim, sair');
  assert.deepEqual(e.focos, ['Você saiu da lista de espera. Obrigado por avisar.']);
});

test('foco (02/01): se o envio falha, o foco volta ao botão tocado, também na segunda falha com o mesmo erro', async () => {
  const falha: Resposta = { ok: false, erro: 'Sem conexão. Tente de novo.', status: 503 };
  const m = comFoco([falha, falha, { ok: true, data: ABERTA }, falha, falha]);
  m.tela(); assert.deepEqual(m.focos, [], 'abrir a página não mexe no foco');
  await m.clicar('Ver convite'); assert.deepEqual(m.focos, ['Ver convite']);
  await m.clicar('Ver convite'); assert.deepEqual(m.focos, ['Ver convite'], 'segunda falha igual');
  await m.clicar('Ver convite'); assert.deepEqual(m.focos, ['Detalhes do convite']);
  await m.clicar('Aceitar'); assert.deepEqual(m.focos, ['Aceitar']);
  await m.clicar('Recusar'); await m.clicar('Sim, recusar'); assert.deepEqual(m.focos, ['Sim, recusar']);
});
