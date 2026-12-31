import test from 'node:test';
import assert from 'node:assert/strict';
import { contar, REGRA_SUGERIDA, type Marcacao, type Regra } from './domain.ts';
import { chaveDaCancelada, chaveDaFila, lerFila, type Chegada, type Guarda } from './fila.ts';
import { criarMotor, montarVisao, perdeAoSair, type DadosDaPorta, type Pedidos, type Resposta } from './motor.ts';

const FESTA = '00000000-0000-4000-8000-0000000000f1', FAMILIA = '00000000-0000-4000-8000-0000000000a1';
const MIN = 60_000;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const espera = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r)); };

/** Servidor de mentira com a regra que importa: o mesmo id grava uma vez, com hora própria e rede que cai antes ou depois de gravar. */
function cenario({ regra = {}, situacaoRegra = 'CONFIRMADA' as DadosDaPorta['regra']['situacao'], desvio = 0 }: { regra?: Partial<Regra>; situacaoRegra?: DadosDaPorta['regra']['situacao']; desvio?: number } = {}) {
  let agora = Date.parse('2027-01-16T18:00:00Z'), proximo = 1;
  const abre = new Date(agora - 60 * MIN).toISOString(), fecha = new Date(agora + 600 * MIN).toISOString();
  const s = { rede: 'ok' as 'ok' | 'caida' | 'perde-resposta', usuario: 'u1' as string | null, recusas: [] as Array<{ codigo: string; erro: string }>, recusaLeitura: null as { codigo: string; erro: string } | null, postFora: false, sessaoRecusada: false, leituraCai: false, leituras: 0, seguraLeitura: null as Promise<void> | null, noEnvio: null as (() => void) | null, seguraEnvio: null as Promise<void> | null, gravadas: [] as Array<Marcacao & { id: string; chave: string | null; nome: string | null; aparelho: string; em: number }>,
    desfeitas: new Map<string, string | null>(), pedidos: [] as Array<Record<string, unknown>>, situacaoRegra, regra: { ...REGRA_SUGERIDA, ...regra }, guardaFalha: false };
  /** Como em pedidos.ts: toda leitura e escrita leva a sessão confirmada por último, e o servidor recusa se o login já é outro. */
  let daPagina: string | null = null;
  const guardado = new Map<string, string>();
  const guarda: Guarda = { chaves: () => [...guardado.keys()], ler: k => guardado.get(k) ?? null, gravar: (k, v) => { if (s.guardaFalha) return false; guardado.set(k, v); return true; }, apagar: k => { guardado.delete(k); } };
  const dados = (): DadosDaPorta => {
    const validas = s.gravadas.filter(g => !s.desfeitas.has(g.id));
    return { festaId: FESTA, agora: new Date(agora + desvio).toISOString(), festa: { nome: 'Festa', data: '2027-01-16', inicio: '15:00', fim: '19:00', salao: null },
      porta: { situacao: 'ABERTA', abre, fecha }, pode: { marcar: true, definirRegra: false }, temConvite: true, regra: { situacao: s.situacaoRegra, regra: s.regra, revisao: 1 }, idadeTravada: false,
      contagem: contar(validas, s.regra, 30), itens: [{ chave: `f:${FAMILIA}`, nome: 'Família Castro', situacao: 'CONFIRMADA', adultos: 2, criancas: 2 }],
      chegadas: s.gravadas.map(({ em, ...g }) => ({ ...g, marcadoEm: new Date(em).toISOString(), desfeita: s.desfeitas.has(g.id) ? { em: new Date(agora).toISOString(), motivo: s.desfeitas.get(g.id)! } : null })), repetidas: [] };
  };
  const rede = <T,>(fazer: () => Resposta<T>): Resposta<T> => { if (s.rede === 'caida') return { tipo: 'rede' }; const r = s.usuario && s.usuario === daPagina ? fazer() : { tipo: 'sessao' as const }; return s.rede === 'perde-resposta' ? { tipo: 'rede' } : r; };
  const pedidos: Pedidos = {
    sessao: async () => s.sessaoRecusada ? { tipo: 'sessao' } : s.rede === 'caida' ? { tipo: 'rede' } : s.usuario ? { tipo: 'ok', data: { usuarioId: daPagina = s.usuario } } : { tipo: 'sessao' },
    ler: async () => { s.leituras++; if (s.leituraCai) return { tipo: 'rede' }; const r = rede(() => s.recusaLeitura ? { tipo: 'recusa', ...s.recusaLeitura } : { tipo: 'ok', data: structuredClone(dados()) }); await s.seguraLeitura; return r; },
    comandar: async corpo => { s.noEnvio?.(); const segura = s.seguraEnvio, r: Resposta<unknown> = s.postFora ? { tipo: 'fora' } : rede(() => {
      s.pedidos.push(corpo);
      const recusa = s.recusaLeitura ?? s.recusas.shift();
      if (recusa) return { tipo: 'recusa', ...recusa };
      const c = corpo as unknown as Chegada & { id: string; aparelho: string; haSegundos: number; chegadaId: string; motivo: string | null };
      if ((corpo.acao) === 'desfazer') { s.desfeitas.set(c.chegadaId, c.motivo); return { tipo: 'ok', data: null }; }
      if (!s.gravadas.some(g => g.id === c.id)) s.gravadas.push({ tipo: c.tipo, adultos: c.adultos, criancas: c.criancas, criancasGratis: 'criancasGratis' in c ? c.criancasGratis : 0, babas: 'babas' in c ? c.babas : 0,
        aniversariantes: c.tipo === 'CASA' ? c.aniversariantes : 0, id: c.id, aparelho: c.aparelho, chave: c.tipo === 'FAMILIA' ? `f:${c.familiaId}` : null, nome: c.tipo === 'SEM_CONVITE' ? c.nome : null, em: agora + desvio - c.haSegundos * 1000 });
      return { tipo: 'ok', data: null };
    }); await segura; return r; },
  };
  const abrir = (festaId = FESTA) => criarMotor({ festaId, pedidos, guarda, agora: () => agora, uuid: () => id(proximo++) });
  return { s, guardado, guarda, abrir, passar: (ms: number) => { agora += ms; }, agora: () => agora,
    ver: (m: ReturnType<typeof abrir>) => montarVisao(m.estado(), m.estado().dados!, m.aparelho, agora), filaGuardada: () => [...guardado.keys()].filter(k => k.startsWith('kidmais-porta:')) };
}
const familia = (parte: Partial<Extract<Chegada, { tipo: 'FAMILIA' }>> = {}): Chegada => ({ acao: 'marcar', tipo: 'FAMILIA', familiaId: FAMILIA, adultos: 2, criancas: 2, criancasGratis: 1, babas: 0, criancaGratisMeses: 71, ...parte });

test('com internet: marca, envia uma vez, some da fila e o total não muda no caminho', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar();
  const totais: number[] = []; m.assinar(() => totais.push(c.ver(m).contagem.pagantes));
  m.marcar(familia());
  assert.equal(c.ver(m).contagem.pagantes, 3, 'conta na hora, antes da resposta');
  await espera();
  assert.deepEqual([...new Set(totais)], [3]);
  assert.deepEqual([c.s.gravadas.length, m.estado().fila.length, c.filaGuardada().length, c.ver(m).aEnviar], [1, 0, 0, 0]);
});

test('30 minutos sem internet: nada se perde, nem reabrindo a página; cada marcação entra uma vez, com a hora certa', async () => {
  const c = cenario({ desvio: 5 * MIN }); let m = c.abrir(); await m.atualizar();
  c.s.rede = 'caida'; const inicio = c.agora();
  for (let n = 0; n < 30; n++) { m.marcar(familia({ criancas: 0, criancasGratis: 0, adultos: 1 })); await espera(); c.passar(MIN); await m.atualizar(); }
  assert.deepEqual([m.estado().rede, c.ver(m).aEnviar, c.ver(m).contagem.pagantes, c.s.gravadas.length], ['sem-internet', 30, 30, 0]);
  assert.equal(c.filaGuardada().length, 30);
  // A sessão vence, a pessoa entra de novo e a página é outra.
  c.s.usuario = null; c.s.rede = 'ok'; await m.atualizar();
  assert.deepEqual([m.estado().rede, c.filaGuardada().length], ['sessao', 30]);
  c.s.usuario = 'u1'; m = c.abrir(); await m.atualizar(); await espera();
  assert.deepEqual([c.s.gravadas.length, c.filaGuardada().length, c.ver(m).contagem.pagantes, m.estado().rede], [30, 0, 30, 'ok']);
  assert.deepEqual(c.s.gravadas.map(g => g.em), Array.from({ length: 30 }, (_, n) => inicio + 5 * MIN + n * MIN));
});

test('resposta perdida depois de gravar: reenvia o mesmo id e não soma de novo; desfazer vai atrás em vez de sumir', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar();
  c.s.rede = 'perde-resposta'; const a = m.marcar(familia()); await espera();
  assert.deepEqual([c.s.gravadas.length, c.ver(m).contagem.pagantes, c.ver(m).aEnviar], [1, 3, 1]);
  m.desfazer(a, 'CONTEI_ERRADO');
  assert.equal(c.ver(m).contagem.pagantes, 0);
  c.s.rede = 'ok'; await m.atualizar(); await espera();
  assert.deepEqual([c.s.gravadas.length, c.s.desfeitas.get(a), c.ver(m).contagem.pagantes, m.estado().fila.length], [1, 'CONTEI_ERRADO', 0, 0]);
});

test('desfazer: o que nunca saiu é cancelado no aparelho; na hora não pede motivo, depois ou sem internet pede', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar();
  c.s.rede = 'caida'; m.caiu();
  const a = m.marcar(familia()); await espera();
  assert.equal(m.precisaDeMotivo(a), false); m.desfazer(a, null);
  c.s.rede = 'ok'; await m.atualizar();
  assert.deepEqual([c.s.pedidos.length, c.filaGuardada().length], [0, 0]);
  const b = m.marcar(familia()); await espera();
  assert.equal(m.precisaDeMotivo(b), false); m.caiu(); assert.equal(m.precisaDeMotivo(b), true); await m.atualizar();
  c.passar(59_000); assert.equal(m.precisaDeMotivo(b), false); c.passar(2_000); assert.equal(m.precisaDeMotivo(b), true);
  // Dois toques no Desfazer: um pedido só.
  m.desfazer(b, 'FAMILIA_ERRADA'); m.desfazer(b, 'FAMILIA_ERRADA'); await espera();
  assert.equal(c.s.pedidos.filter(p => p.acao === 'desfazer').length, 1); assert.equal(c.ver(m).contagem.pessoas, 0);
});

test('MOTIVO_OBRIGATORIO volta para a pessoa e a marcação continua contando até ela escolher', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar();
  const a = m.marcar(familia()); await espera();
  c.s.recusas.push({ codigo: 'MOTIVO_OBRIGATORIO', erro: 'Escolha o motivo.' }); m.desfazer(a, null); await espera();
  assert.deepEqual([c.ver(m).atencao.map(i => i.situacao), c.ver(m).contagem.pagantes], [['MOTIVO'], 3]);
  m.desfazer(a, 'CONTEI_ERRADO'); await espera();
  assert.deepEqual([c.ver(m).atencao.length, c.s.desfeitas.get(a), c.ver(m).contagem.pagantes], [0, 'CONTEI_ERRADO', 0]);
});

test('idade mudou: a marcação sai da conta, pede conferência e volta com o mesmo id e a hora da primeira', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar();
  c.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'A idade mudou.' });
  const quando = c.agora(), a = m.marcar(familia()); await espera();
  assert.deepEqual([c.ver(m).atencao.map(i => i.id), c.ver(m).contagem.pessoas], [[a], 0]);
  c.passar(5 * MIN); const b = m.corrigir(a, familia({ criancaGratisMeses: 59, criancasGratis: 0 })); await espera();
  assert.equal(a, b);
  assert.deepEqual([c.s.gravadas.map(g => [g.id, g.em]), c.ver(m).atencao.length, c.ver(m).contagem.pagantes], [[[a, quando]], 0, 4]);
});

test('recusa definitiva sai da conta e fica à vista até ser tirada; o desfazer dela sai junto e o resto da fila segue', async () => {
  for (const codigo of ['PORTA_FECHADA', 'ENVIO_VENCIDO', 'LIMITE_ATINGIDO', 'CONVIDADO_NAO_ENCONTRADO', 'DADOS_INVALIDOS', 'MARCACAO_JA_USADA']) {
    const c = cenario(), m = c.abrir(); await m.atualizar();
    c.s.rede = 'caida'; m.caiu(); const a = m.marcar(familia()); m.marcar(familia({ criancas: 0, criancasGratis: 0 })); await espera();
    c.s.recusas.push({ codigo, erro: 'Não.' }); c.s.rede = 'ok'; await m.atualizar(); await espera();
    assert.deepEqual([c.ver(m).atencao.map(i => [i.id, i.situacao]), c.ver(m).contagem.pagantes, c.s.gravadas.length], [[[a, 'RECUSADA']], 2, 1], codigo);
    m.descartar(a); assert.deepEqual([c.ver(m).atencao.length, c.filaGuardada().length], [0, 0], codigo);
  }
});

test('regra pendente, sem permissão, assinatura e recusa sem código: a marcação espera e entra quando o servidor aceitar', async () => {
  for (const codigo of ['REGRA_PENDENTE', 'SEM_PERMISSAO', 'ACESSO_COMERCIAL', '']) {
    const c = cenario(), m = c.abrir(); await m.atualizar();
    c.s.recusas.push({ codigo: codigo || (null as unknown as string), erro: 'Agora não.' }); m.marcar(familia()); await espera();
    assert.deepEqual([c.ver(m).aEnviar, c.ver(m).contagem.pagantes, m.estado().espera, c.ver(m).atencao.length], [1, 3, codigo ? 'Agora não.' : null, 0], codigo);
    await m.atualizar(); await espera();
    assert.deepEqual([c.ver(m).aEnviar, c.s.gravadas.length, m.estado().espera], [0, 1, null], codigo);
  }
});

test('já desfeita em outro aparelho encerra o pedido; chegada que não existe é descartada', async () => {
  for (const codigo of ['JA_DESFEITA', 'CHEGADA_NAO_ENCONTRADA']) {
    const c = cenario(), m = c.abrir(); await m.atualizar();
    const a = m.marcar(familia()); await espera();
    c.s.recusas.push({ codigo, erro: 'x' }); m.desfazer(a, null); await espera();
    assert.deepEqual([m.estado().fila.length, c.filaGuardada().length], [0, 0], codigo);
  }
});

test('nome de quem veio sem convite nunca é gravado no aparelho; fila de outra pessoa não é enviada nem mostrada', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar();
  c.s.rede = 'caida'; m.marcar({ acao: 'marcar', tipo: 'SEM_CONVITE', nome: 'Rosa Sigilosa', adultos: 1, criancas: 0, criancasGratis: 0, babas: 0, criancaGratisMeses: 71 }); await espera();
  assert.equal(c.ver(m).marcas[0].nome, 'Rosa Sigilosa');
  assert.doesNotMatch(JSON.stringify([...c.guardado]), /Rosa|Castro/);
  c.s.rede = 'ok'; c.s.usuario = 'u2'; const outra = c.abrir(); await outra.atualizar(); await espera();
  assert.deepEqual([c.s.gravadas.length, outra.estado().fila.length, outra.estado().deOutraPessoa, c.filaGuardada().length], [0, 0, 1, 1]);
  await m.atualizar(); assert.deepEqual([m.estado().rede, c.s.gravadas.length], ['sessao', 0], 'a página antiga não envia com o login novo');
});

test('duas abas: item enviado ou cancelado na outra sai daqui; item novo de lá aparece aqui', async () => {
  const c = cenario(), a = c.abrir(), b = c.abrir(); await a.atualizar(); await b.atualizar();
  c.s.rede = 'caida'; const x = a.marcar(familia()); await espera();
  const chave = chaveDaFila(FESTA, 'u1', x);
  b.outraAba(chave, c.guardado.get(chave)!); assert.equal(c.ver(b).contagem.pagantes, 3);
  a.desfazer(x, null); b.outraAba(chave, null); assert.deepEqual([c.ver(b).contagem.pagantes, b.estado().fila.length], [0, 0]);
  b.outraAba('outra-chave', 'x'); b.outraAba(null, null);
});

test('navegador que não guarda avisa e continua marcando; item estragado é apagado; marcação antiga de outra festa sai em 7 dias', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar();
  c.s.guardaFalha = true; c.s.rede = 'caida'; m.marcar(familia()); await espera();
  assert.deepEqual([m.estado().semGuarda, c.ver(m).aEnviar], [true, 1]);
  const d = cenario(); d.guardado.set(`kidmais-porta:${FESTA}:u1:x`, '{'); d.guardado.set('de-outra-tela', 'fica');
  const velho = { id: id(900), aparelho: id(901), em: d.agora() - 8 * 24 * 60 * MIN, comando: familia(), situacao: 'ESPERA', tentada: false, erro: null };
  d.guardado.set(chaveDaFila(id(77), 'u1', velho.id), JSON.stringify(velho));
  assert.deepEqual([lerFila(d.guarda, FESTA, 'u1', d.agora()).itens.length, [...d.guardado.keys()]], [0, ['de-outra-tela']]);
});

test('sistema fora do ar não vira sem internet nem perde a tela; primeira leitura sem rede explica e tenta de novo', async () => {
  const c = cenario(); c.s.rede = 'caida'; const m = c.abrir(); await m.atualizar();
  assert.match(m.estado().erro!.texto, /Sem internet/); assert.equal(m.estado().dados, null);
  c.s.rede = 'ok'; await m.atualizar();
  assert.deepEqual([m.estado().erro, m.estado().rede, Boolean(m.estado().dados)], [null, 'ok', true]);
});

test('recusa da leitura ou entrada vencida fecha a tela e guarda a fila; a leitura seguinte autorizada reabre e envia', async () => {
  for (const codigo of ['FESTA_CANCELADA', 'SEM_PERMISSAO', 'PORTA_DESLIGADA', 'sessao']) {
    const c = cenario(), m = c.abrir(); await m.atualizar();
    c.s.rede = 'caida'; m.caiu(); m.marcar(familia()); await espera(); c.s.rede = 'ok';
    if (codigo === 'sessao') c.s.usuario = null; else { c.s.recusaLeitura = { codigo, erro: 'Fechada.' }; }
    await m.atualizar();
    assert.deepEqual([m.estado().dados, Boolean(m.estado().erro), c.filaGuardada().length, c.s.gravadas.length], [null, true, 1, 0], codigo);
    c.s.usuario = 'u1'; c.s.recusaLeitura = null; await m.atualizar(); await espera();
    assert.deepEqual([m.estado().erro, c.ver(m).contagem.pagantes, c.s.gravadas.length, c.filaGuardada().length], [null, 3, 1, 0], codigo);
  }
});

test('envio que falha não impede abrir a tela nem ver os outros aparelhos; a falha e a fila continuam à vista', async () => {
  const c = cenario(); let m = c.abrir(); await m.atualizar(); c.s.rede = 'caida'; m.marcar(familia()); await espera();
  c.s.rede = 'ok'; c.s.postFora = true; m = c.abrir(); await m.atualizar();
  assert.deepEqual([Boolean(m.estado().dados), m.estado().rede, c.ver(m).aEnviar], [true, 'fora', 1]);
  c.s.gravadas.push({ tipo: 'SEM_CONVITE', adultos: 2, criancas: 0, criancasGratis: 0, babas: 0, aniversariantes: 0, id: id(500), aparelho: id(501), chave: null, nome: null, em: c.agora() });
  await m.atualizar(); assert.deepEqual([c.ver(m).contagem.pagantes, m.estado().rede], [5, 'fora']);
  c.s.postFora = false; await m.atualizar(); assert.deepEqual([c.ver(m).aEnviar, m.estado().rede, c.s.gravadas.length], [0, 'ok', 2]);
});

test('desfeita enquanto era enviada e recusada pela idade: não volta para conferir', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar();
  c.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' }); let a = '';
  c.s.noEnvio = () => { c.s.noEnvio = null; m.desfazer(a, null); };
  a = m.marcar(familia()); await espera();
  assert.deepEqual([c.ver(m).atencao.length, m.estado().fila.length, c.filaGuardada().length, c.s.gravadas.length], [0, 0, 0, 0]);
});

test('duas abas na mesma pendência de idade: confirma nas duas e grava uma vez; pendência resolvida lá não vira outra marcação', async () => {
  for (const avisada of [false, true]) {
    const c = cenario(), a = c.abrir(); await a.atualizar();
    c.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' }); const x = a.marcar(familia()); await espera();
    const b = c.abrir(); await b.atualizar(); assert.equal(c.ver(b).atencao.length, 1);
    const nova = familia({ criancaGratisMeses: 59, criancasGratis: 0 });
    assert.equal(a.corrigir(x, nova), x); await espera();
    if (avisada) b.outraAba(chaveDaFila(FESTA, 'u1', x), null);
    assert.equal(b.corrigir(x, nova), null); await espera();
    assert.deepEqual([c.s.gravadas.length, c.ver(b).contagem.pessoas, c.ver(b).atencao.length], [1, 4, 0]);
    // As duas ao mesmo tempo, antes de qualquer resposta.
    const d = cenario(), e = d.abrir(); await e.atualizar(); d.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' }); const y = e.marcar(familia()); await espera();
    const f = d.abrir(); await f.atualizar(); e.corrigir(y, nova); f.corrigir(y, nova); await espera();
    assert.deepEqual([d.s.gravadas.length, d.filaGuardada().length], [1, 0]);
  }
});

test('duas abas: cancelada numa enquanto a outra envia, com o aviso do navegador atrasado, termina desfeita', async () => {
  // A segunda aba ainda não sabe que a primeira começou: lê do aparelho e manda desfazer.
  const c = cenario(), a = c.abrir(); await a.atualizar(); c.s.rede = 'caida'; const x = a.marcar(familia()); await espera();
  const b = c.abrir(); c.s.rede = 'ok'; c.s.postFora = true; await b.atualizar(); c.s.postFora = false;
  a.desfazer(x, null); await a.atualizar(); await espera();
  assert.deepEqual([c.s.desfeitas.has(x), c.ver(a).contagem.pessoas], [true, 0]);
  // Leitura velha na segunda: ela cancela achando que nunca saiu; a que enviou vê a marca e desfaz.
  const d = cenario(), e = d.abrir(); await e.atualizar(); let y = '';
  d.s.noEnvio = () => { d.s.noEnvio = null; d.guarda.gravar(chaveDaCancelada(FESTA, 'u1', y), String(d.agora())); d.guarda.apagar(chaveDaFila(FESTA, 'u1', y)); };
  y = e.marcar(familia()); await espera();
  assert.deepEqual([d.s.gravadas.length, d.s.desfeitas.has(y), d.ver(e).contagem.pessoas, d.filaGuardada().length], [1, true, 0, 0]);
  // O aviso chega depois de a marcação já ter sido lida de volta.
  const g = cenario(), h = g.abrir(); await h.atualizar(); const z = h.marcar(familia()); await espera(); h.outraAba(chaveDaCancelada(FESTA, 'u1', z), '1'); await espera();
  assert.deepEqual([g.s.desfeitas.has(z), g.ver(h).contagem.pessoas], [true, 0]);
  // Cancelada antes de qualquer envio: não sai.
  const j = cenario(), k = j.abrir(); await k.atualizar(); j.s.rede = 'caida'; const w = k.marcar(familia()); await espera(); const l = j.abrir(); j.s.rede = 'caida'; await l.atualizar();
  k.desfazer(w, null); j.s.rede = 'ok'; await k.atualizar(); await l.atualizar(); assert.deepEqual([j.s.pedidos.length, j.s.gravadas.length], [0, 0]);
});

test('endereço da festa com maiúsculas usa a mesma fila; marca de cancelamento antiga sai em 7 dias', async () => {
  const c = cenario(), alta = c.abrir(FESTA.toUpperCase()); await alta.atualizar(); c.s.rede = 'caida'; alta.marcar(familia()); await espera();
  c.s.rede = 'ok'; const m = c.abrir(); await m.atualizar(); await espera(); assert.equal(c.s.gravadas.length, 1);
  c.guarda.gravar(chaveDaCancelada(FESTA, 'u1', id(1)), String(c.agora() - 8 * 24 * 60 * MIN)); c.guarda.gravar(chaveDaCancelada(FESTA, 'u1', id(2)), String(c.agora()));
  lerFila(c.guarda, FESTA, 'u1', c.agora()); assert.deepEqual([...c.guardado.keys()].filter(k => k.includes('cancelada')), [chaveDaCancelada(FESTA, 'u1', id(2))]);
});

test('envio que descobre a festa cancelada ou a porta desligada fecha a tela na hora, mesmo se a rede cair em seguida, e não gasta a fila', async () => {
  for (const codigo of ['PORTA_DESLIGADA', 'FESTA_CANCELADA', 'FESTA_NAO_ENCONTRADA']) {
    const c = cenario(), m = c.abrir(); await m.atualizar();
    // O pedido chega e é recusado; toda leitura depois dele cai.
    c.s.leituraCai = true; c.s.recusas.push({ codigo, erro: 'Fechada.' }); m.marcar(familia()); m.marcar(familia()); await espera(); await m.atualizar();
    assert.equal(c.s.pedidos.length, 1, codigo);
    assert.deepEqual([m.estado().dados, m.estado().erro?.codigo, c.filaGuardada().length, m.estado().fila.every(i => i.situacao === 'ESPERA')], [null, codigo, 2, true], codigo);
  }
  const c = cenario(), m = c.abrir(); await m.atualizar();
  c.s.noEnvio = () => { c.s.noEnvio = null; c.s.recusaLeitura = { codigo: 'FESTA_CANCELADA', erro: 'Cancelada.' }; };
  m.marcar(familia()); await espera(); const n = c.s.pedidos.length;
  // Reabre a página com a festa ainda cancelada: lê, é recusada e não envia nada.
  const b = c.abrir(); await b.atualizar(); await b.atualizar();
  assert.deepEqual([c.s.pedidos.length, b.estado().dados, b.estado().fila.map(i => i.situacao)], [n, null, ['ESPERA']]);
  c.s.recusaLeitura = null; await b.atualizar(); await espera(); assert.deepEqual([c.s.gravadas.length, c.filaGuardada().length], [1, 0]);
});

test('sobrou só a marca de cancelamento e o servidor tem a chegada: desfaz ao reabrir; desistir do desfazer não volta a pedir', async () => {
  const c = cenario(); let m = c.abrir(); await m.atualizar(); const x = m.marcar(familia()); await espera();
  c.guarda.gravar(chaveDaCancelada(FESTA, 'u1', x), String(c.agora()));
  m = c.abrir(); await m.atualizar(); await espera();
  assert.deepEqual([c.s.desfeitas.has(x), c.ver(m).contagem.pessoas, m.estado().fila.length], [true, 0, 0]);
  const y = m.marcar(familia()); await espera(); c.guarda.gravar(chaveDaCancelada(FESTA, 'u1', y), String(c.agora()));
  c.s.recusas.push({ codigo: 'MOTIVO_OBRIGATORIO', erro: 'x' }); await m.atualizar(); await espera();
  const p = c.ver(m).atencao; assert.deepEqual(p.map(i => i.situacao), ['MOTIVO']); m.descartar(p[0].id); await m.atualizar(); await espera();
  assert.deepEqual([c.s.desfeitas.has(y), c.ver(m).contagem.pessoas, m.estado().fila.length], [false, 4, 0]);
});

test('tirar da lista numa aba não apaga a pendência que a outra já corrigiu', async () => {
  const c = cenario(), a = c.abrir(); await a.atualizar(); c.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' }); const x = a.marcar(familia()); await espera();
  const b = c.abrir(); await b.atualizar(); c.s.rede = 'caida'; a.corrigir(x, familia({ criancaGratisMeses: 59, criancasGratis: 0 })); await espera();
  b.descartar(x); assert.equal(c.filaGuardada().length, 1); assert.deepEqual([c.ver(b).atencao.length, c.ver(b).aEnviar], [0, 1]);
  c.s.rede = 'ok'; await a.atualizar(); await espera(); assert.equal(c.s.gravadas.length, 1);
});

test('fila grande: a leitura dos outros aparelhos entra no meio do envio', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar(); c.s.rede = 'caida'; for (let n = 0; n < 20; n++) m.marcar(familia({ adultos: 1, criancas: 0, criancasGratis: 0 })); await espera();
  c.s.rede = 'ok'; const antes = c.s.leituras; c.s.noEnvio = () => c.passar(2000); await m.atualizar(); await espera();
  assert.ok(c.s.leituras - antes >= 3, String(c.s.leituras - antes)); assert.deepEqual([c.s.gravadas.length, c.ver(m).contagem.pagantes, c.filaGuardada().length], [20, 20, 0]);
});

test('entrada recusada ao confirmar a regra fecha a tela na hora, mesmo sem rede depois', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar(); c.s.sessaoRecusada = true;
  const p = m.confirmarRegra(REGRA_SUGERIDA, 1); c.s.rede = 'caida'; assert.equal((await p).ok, false); c.s.sessaoRecusada = false; await espera();
  assert.equal(m.estado().dados, null);
});

test('leitura pedida antes de a tela fechar não traz os nomes de volta, e o envio em curso para', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar();
  let soltar = () => {}; c.s.seguraLeitura = new Promise(r => { soltar = r; }); const volta = m.atualizar(); await espera();
  c.s.sessaoRecusada = true; await m.confirmarRegra(REGRA_SUGERIDA, 1); assert.equal(m.estado().dados, null);
  c.s.leituraCai = true; soltar(); await volta; await espera();
  assert.deepEqual([m.estado().dados, m.estado().rede], [null, 'sessao']);
  // Com fila: a recusa chega no meio de um envio; o pedido seguinte não sai.
  const d = cenario(), n = d.abrir(); await n.atualizar(); d.s.rede = 'caida'; n.marcar(familia()); n.marcar(familia()); await espera(); d.s.rede = 'ok';
  let regra: Promise<unknown> | null = null; d.s.noEnvio = () => { d.s.noEnvio = null; d.s.sessaoRecusada = true; regra = n.confirmarRegra(REGRA_SUGERIDA, 1); };
  await n.atualizar(); await regra; await espera(); assert.ok(d.s.pedidos.length <= 1, String(d.s.pedidos.length)); assert.equal(n.estado().dados, null); assert.equal(n.estado().fila.length >= 1, true);
});

test('navegador que falhou em guardar uma marcação ainda respeita o que a outra aba corrigiu em outra', async () => {
  const c = cenario(), a = c.abrir(); await a.atualizar(); c.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' }); const x = a.marcar(familia()); await espera();
  const b = c.abrir(); await b.atualizar(); c.s.rede = 'caida';
  c.s.guardaFalha = true; const y = b.marcar(familia()); await espera(); c.s.guardaFalha = false;
  assert.deepEqual([b.estado().semGuarda, perdeAoSair(b.estado()), b.estado().soNaMemoria.has(y)], [true, 1, true]);
  a.corrigir(x, familia({ criancaGratisMeses: 59, criancasGratis: 0 })); await espera();
  b.descartar(x); assert.ok(c.guardado.has(chaveDaFila(FESTA, 'u1', x, 1))); assert.equal(b.estado().fila.find(i => i.id === x)?.situacao, 'ESPERA');
  // A que só está na memória continua podendo ser cancelada, e enviada não se perde mais ao sair.
  c.s.rede = 'ok'; await b.atualizar(); await espera(); assert.deepEqual([perdeAoSair(b.estado()), c.s.gravadas.length], [0, 2]);
  const d = cenario(), e = d.abrir(); await e.atualizar(); d.s.rede = 'caida'; d.s.guardaFalha = true; const z = e.marcar(familia()); await espera(); e.desfazer(z, null);
  assert.deepEqual([e.estado().fila.length, perdeAoSair(e.estado())], [0, 0]);
});

test('pendência que o navegador não guardou é tirada da lista; a versão antiga no aparelho não engana', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar(); c.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' });
  c.s.noEnvio = () => { c.s.guardaFalha = true; }; const x = m.marcar(familia()); await espera();
  assert.deepEqual([c.ver(m).atencao.map(i => i.id), perdeAoSair(m.estado())], [[x], 1]);
  m.descartar(x); assert.deepEqual([m.estado().fila.length, c.filaGuardada().length], [0, 0]);
});

test('duas abas recuperam a mesma marca de cancelamento: um pedido só, e desistir tira tudo', async () => {
  const c = cenario(), a = c.abrir(); await a.atualizar(); const x = a.marcar(familia()); await espera(); const b = c.abrir(); await b.atualizar();
  c.guarda.gravar(chaveDaCancelada(FESTA, 'u1', x), String(c.agora()));
  for (let n = 0; n < 2; n++) c.s.recusas.push({ codigo: 'MOTIVO_OBRIGATORIO', erro: 'x' });
  await Promise.all([a.atualizar(), b.atualizar()]); await espera();
  assert.equal(new Set([...a.estado().fila, ...b.estado().fila].map(i => i.id)).size, 1); assert.equal(c.filaGuardada().length, 1);
  a.descartar(a.estado().fila[0].id); assert.deepEqual([a.estado().fila.length, c.filaGuardada().length], [0, 0]);
});

test('outra pessoa entrou no mesmo navegador: a tela fechada não reabre com o login dela', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar(); c.s.usuario = 'u2';
  await m.confirmarRegra(REGRA_SUGERIDA, 1); await espera(); await m.atualizar(); await espera();
  assert.deepEqual([m.estado().dados, m.estado().rede], [null, 'sessao']);
  c.s.usuario = 'u1'; await m.atualizar(); assert.ok(m.estado().dados, 'volta para quem a abriu');
  // O login muda entre a confirmação da sessão e a leitura: o servidor recusa, e nada de u2 aparece.
  const d = cenario(), n = d.abrir(); await n.atualizar(); d.s.usuario = null; await n.atualizar(); assert.equal(n.estado().dados, null);
  d.s.usuario = 'u1'; const volta = n.atualizar(); d.s.usuario = 'u2'; await volta; await espera();
  assert.deepEqual([n.estado().dados, n.estado().rede], [null, 'sessao']);
});

test('tirada da lista no mesmo instante em que a outra aba corrige: a correção tem chave própria e fica', async () => {
  const c = cenario(), a = c.abrir(); await a.atualizar(); c.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' }); const x = a.marcar(familia()); await espera();
  const b = c.abrir(), chave = chaveDaFila(FESTA, 'u1', x), corrigida = chaveDaFila(FESTA, 'u1', x, 1); await b.atualizar(); c.s.rede = 'caida';
  // A corrige entre a leitura e a exclusão de B.
  const apagar = c.guarda.apagar; c.guarda.apagar = k => { c.guarda.apagar = apagar; a.corrigir(x, familia({ criancaGratisMeses: 59, criancasGratis: 0 })); apagar(k); };
  b.descartar(x); assert.deepEqual([c.guardado.has(chave), c.guardado.has(corrigida)], [false, true]);
  // A fecha antes de receber qualquer aviso: reaberta, a marcação continua lá.
  const f = c.abrir(); c.s.rede = 'ok'; c.s.postFora = true; await f.atualizar(); assert.equal(c.ver(f).aEnviar, 1); c.s.postFora = false; c.s.rede = 'caida';
  a.outraAba(chave, null); b.outraAba(corrigida, c.guardado.get(corrigida)!); await espera(); assert.deepEqual([c.ver(a).aEnviar, c.ver(b).aEnviar], [1, 1]);
  // Entra uma vez, com o que foi corrigido.
  c.s.rede = 'ok'; const d = c.abrir(); await d.atualizar(); await a.atualizar(); await b.atualizar(); await espera();
  assert.deepEqual([c.s.gravadas.length, c.s.gravadas[0].criancasGratis, c.filaGuardada().length], [1, 0, 0]);
  // Cancelada de propósito na outra aba depois de corrigida: não volta.
  c.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' }); const y = a.marcar(familia()); await espera(); c.s.rede = 'caida'; a.corrigir(y, familia({ criancasGratis: 0 })); await espera();
  const e = c.abrir(); c.s.rede = 'ok'; c.s.postFora = true; await e.atualizar(); c.s.rede = 'caida';
  c.guarda.gravar(chaveDaCancelada(FESTA, 'u1', y), String(c.agora())); c.guarda.apagar(chaveDaFila(FESTA, 'u1', y, 1)); a.outraAba(chaveDaFila(FESTA, 'u1', y, 1), null);
  assert.equal(c.filaGuardada().length, 0);
});

test('o navegador não guarda a correção e a outra aba tira a pendência: a chegada continua e entra quando a rede volta', async () => {
  const c = cenario(), a = c.abrir(); await a.atualizar(); c.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' }); const x = a.marcar(familia()); await espera();
  const b = c.abrir(), chave = chaveDaFila(FESTA, 'u1', x), velho = c.guardado.get(chave)!; await b.atualizar();
  c.s.rede = 'caida'; c.s.guardaFalha = true; a.corrigir(x, familia({ criancasGratis: 0 })); await espera();
  b.descartar(x); a.outraAba(chave, velho); a.outraAba(chave, null); a.outraAba(chave, null); await espera();
  assert.deepEqual([c.filaGuardada().length, c.ver(a).aEnviar, perdeAoSair(a.estado())], [0, 1, 1]);
  c.s.guardaFalha = false; a.outraAba(chave, null); assert.deepEqual([c.filaGuardada().length, perdeAoSair(a.estado())], [1, 0], 'guarda assim que o navegador deixa');
  await espera(); c.s.rede = 'ok'; await a.atualizar(); await espera(); assert.deepEqual([c.s.gravadas.length, c.s.gravadas[0].criancasGratis, c.filaGuardada().length], [1, 0, 0]);
});

test('a página fecha entre guardar a versão corrigida e apagar a antiga: reabre com a corrigida, uma vez só', async () => {
  const c = cenario(), a = c.abrir(); await a.atualizar(); c.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' }); const x = a.marcar(familia()); await espera();
  const chave = chaveDaFila(FESTA, 'u1', x), velho = c.guardado.get(chave)!; c.s.rede = 'caida'; a.corrigir(x, familia({ criancasGratis: 0 })); await espera(); c.guardado.set(chave, velho);
  assert.equal(lerFila(c.guarda, FESTA, 'u1', c.agora()).itens.length, 1); assert.equal(lerFila(c.guarda, FESTA, 'u2', c.agora()).deOutraPessoa, 1);
  c.s.rede = 'ok'; const b = c.abrir(); await b.atualizar(); await espera(); assert.deepEqual([c.s.gravadas.length, c.s.gravadas[0].criancasGratis, c.filaGuardada().length], [1, 0, 0]);
});

test('aviso atrasado da outra aba não desfaz a correção que só está na memória', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar(); c.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' }); const x = m.marcar(familia()); await espera();
  const chave = chaveDaFila(FESTA, 'u1', x), velho = c.guardado.get(chave)!; c.s.rede = 'caida'; c.s.guardaFalha = true; m.corrigir(x, familia({ criancasGratis: 0 })); await espera();
  m.outraAba(chave, velho); assert.deepEqual([m.estado().fila[0].situacao, perdeAoSair(m.estado())], ['ESPERA', 1]);
  // Guardada, o aviso com a versão antiga também não vale: conta o que está no aparelho.
  const d = cenario(), n = d.abrir(); await n.atualizar(); d.s.recusas.push({ codigo: 'IDADE_MUDOU', erro: 'x' }); const y = n.marcar(familia()); await espera();
  const k = chaveDaFila(FESTA, 'u1', y), antigo = d.guardado.get(k)!; d.s.rede = 'caida'; n.corrigir(y, familia({ criancasGratis: 0 })); await espera(); n.outraAba(k, antigo); assert.equal(n.estado().fila[0].situacao, 'ESPERA');
});

test('duas abas criam o desfazer da mesma marca ao mesmo tempo: mesmo pedido, e desistir numa limpa o aparelho', async () => {
  const c = cenario(), a = c.abrir(); await a.atualizar(); const x = a.marcar(familia()); await espera(); const b = c.abrir(); await b.atualizar();
  c.guarda.gravar(chaveDaCancelada(FESTA, 'u1', x), String(c.agora())); for (let n = 0; n < 2; n++) c.s.recusas.push({ codigo: 'MOTIVO_OBRIGATORIO', erro: 'x' });
  // B procura o pedido, não acha, e A grava o dela antes de B gravar.
  const gravar = c.guarda.gravar; let vez = 0; c.guarda.gravar = (k, v) => { if (k.startsWith('kidmais-porta:') && vez++ === 0) a.outraAba(chaveDaCancelada(FESTA, 'u1', x), '1'); return gravar(k, v); };
  await b.atualizar(); await a.atualizar(); await espera();
  assert.deepEqual([c.filaGuardada().length, a.estado().fila[0].id, new Set([...a.estado().fila, ...b.estado().fila].map(i => i.id)).size], [1, b.estado().fila[0].id, 1]);
  assert.match(a.estado().fila[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  a.descartar(a.estado().fila[0].id); assert.equal(c.filaGuardada().length, 0); b.outraAba(chaveDaFila(FESTA, 'u1', b.estado().fila[0].id), null); assert.equal(b.estado().fila.length, 0);
});

test('resposta de envio que chega depois da troca de login não reabre a tela com os dados da outra pessoa', async () => {
  const c = cenario(), m = c.abrir(); await m.atualizar();
  let soltar = () => {}; c.s.seguraEnvio = new Promise(r => { soltar = r; });
  m.marcar(familia()); await espera(); assert.equal(c.s.gravadas.length, 1, 'gravou, e a resposta ainda não voltou');
  c.s.usuario = 'u2'; await m.confirmarRegra(REGRA_SUGERIDA, 1); assert.deepEqual([m.estado().dados, m.estado().rede], [null, 'sessao']);
  soltar(); await espera(); assert.deepEqual([m.estado().dados, m.estado().rede, c.filaGuardada().length], [null, 'sessao', 0]);
  await m.atualizar(); assert.equal(m.estado().dados, null);
  c.s.usuario = 'u1'; await m.atualizar(); assert.equal(c.ver(m).contagem.pagantes, 3, 'quem abriu volta e vê a chegada uma vez');
});

test('recusa de idade atrasada não derruba a chegada que a outra aba já corrigiu', async () => {
  const c = cenario(), a = c.abrir(), b = c.abrir(); await a.atualizar(); await b.atualizar();
  c.s.rede = 'caida'; const x = a.marcar(familia()); await espera(); const chave = chaveDaFila(FESTA, 'u1', x);
  b.outraAba(chave, c.guardado.get(chave)!); await espera(); c.s.rede = 'ok';
  const idade = { codigo: 'IDADE_MUDOU', erro: 'A idade mudou.' }; c.s.recusas.push(idade, idade);
  let soltar = () => {}; c.s.seguraEnvio = new Promise(r => { soltar = r; }); const volta = a.atualizar(); await espera(); c.s.seguraEnvio = null;
  await b.atualizar(); assert.equal(b.estado().fila[0].situacao, 'IDADE');
  c.s.rede = 'caida'; b.corrigir(x, familia({ criancasGratis: 0 })); await espera();
  const nova = chaveDaFila(FESTA, 'u1', x, 1); a.outraAba(nova, c.guardado.get(nova)!); a.outraAba(chave, null);
  soltar(); await volta; await espera(); assert.equal(a.estado().fila[0].situacao, 'ESPERA');
  c.s.rede = 'ok'; const depois = c.abrir(); await depois.atualizar(); assert.deepEqual([c.s.gravadas.length, c.ver(depois).contagem.pagantes, c.filaGuardada().length], [1, 4, 0]);
});
