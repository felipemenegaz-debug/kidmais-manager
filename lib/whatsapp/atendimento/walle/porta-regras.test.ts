import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carregarComponente } from '../../../../components/admin/teste-componente.ts';
import { motivoSeguro } from '../motivo-falha.ts';

/**
 * Proteção final: em modo regras (WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO=regras) a porta do Wall-e NUNCA chama o modelo,
 * mesmo que tenha sido montada com ele (a composition root não monta; esta é a segunda barreira, conferida a cada uso).
 * Sem banco nem rede: catálogos, fontes e resolvedor são dublês que só registram de onde veio o entendimento.
 */
function carregarPorta(regras: () => boolean) {
  const registro: { origem: string[] } = { origem: [] };
  const modulo = carregarComponente('lib/whatsapp/atendimento/walle/porta.ts', {
    '../../../db/postgres.ts': { db: () => ({ query: async () => { throw new Error('banco proibido no teste'); } }) },
    '../../../clientes/repositories/cliente.repository': { buscarClientesPorContatoExato: async () => [] },
    '../../../fechamentos/contratacoes.ts': { listarContratacoes: async () => [] },
    '../core.ts': { ocultarDadosPessoais: (t: string) => t, dadoSensivel: (t: string) => /alergia/.test(t) },
    '../configuracao.ts': { entendimentoSoRegras: regras },
    '../multiempresa.ts': { direitoAtendimentoWhatsApp: async () => { throw new Error('banco proibido no teste'); } },
    '../motivo-falha.ts': { motivoSeguro },
    '../prontas-link.ts': { resolverLinkFechamento: async () => ({ ok: false }) },
    './contexto.ts': { lerContexto: (c: unknown) => (c ?? {}) },
    './entendimento.ts': {
      ESQUEMA_JSON_MODELO: {}, esquemaModelo: { parse: (v: unknown) => v },
      entenderPorRegras: () => ({ origem: 'regras', sinais: {} }),
      revalidarEntendimento: () => ({ origem: 'modelo', sinais: {} }),
      juntarSinais: (a: unknown) => a,
    },
    './fontes-postgres.ts': { catalogosWallE: async () => ({}), fontesPostgres: () => ({}) },
    './link-disponibilidade.ts': { ambienteDoLink: () => ({}), linkDisponibilidadeDaEmpresa: async () => ({ ok: false }) },
    './resolver.ts': { resolverWallE: async (e: { entendimento: { origem: string } }) => { registro.origem.push(e.entendimento.origem); return { saidas: [], contexto: {}, passagem: null }; } },
  }).modulo as typeof import('./porta.ts');
  return { modulo, registro };
}
const entrada = { empresa: 'e', ambiente: 'staging', contato: '5561900000000', texto: 'quanto custa?', historico: [], contexto: {}, config: { ativo: true, nome: 'Buffet', perguntas: [], limites: { respostasPor24h: 20 } }, hoje: '2026-10-09', agora: '2026-10-09T12:00:00.000Z' } as never;

test('modo regras: a porta do Wall-e ignora o modelo montado; fora do modo regras, o modelo é usado e revalidado', async () => {
  let regras = true, chamadas = 0;
  const { modulo, registro } = carregarPorta(() => regras);
  const entender = async () => { chamadas++; return {} as never; };
  const porta = modulo.criarPortaWallE(entender);
  await porta.responder(entrada);
  assert.equal(chamadas, 0, 'regras: modelo não chamado');
  assert.deepEqual(registro.origem, ['regras']);
  // O modo é conferido a cada uso (não só ao montar a porta).
  regras = false;
  await porta.responder(entrada);
  assert.equal(chamadas, 1, 'modelo: chamado uma vez');
  assert.deepEqual(registro.origem, ['regras', 'modelo']);
  regras = true;
  await porta.responder(entrada);
  assert.equal(chamadas, 1, 'de volta ao modo regras: nenhuma chamada nova');
  assert.deepEqual(registro.origem, ['regras', 'modelo', 'regras']);
  // D1: fora do modo regras, mensagem com dado de saúde também não vai ao modelo (entende pelas regras).
  regras = false;
  await porta.responder({ ...(entrada as object), texto: 'meu filho tem alergia a amendoim, o bolo tem?' } as never);
  assert.equal(chamadas, 1, 'saúde: nenhuma chamada nova');
  assert.deepEqual(registro.origem, ['regras', 'modelo', 'regras', 'regras']);
});

test('Astra r3 (R-5, P2-2): sem direito comercial (inclusive a piloto) a porta não chama o modelo; com direito, chama', async () => {
  const { modulo, registro } = carregarPorta(() => false);
  let chamadas = 0; const consultados: string[] = []; let direito = false;
  const entender = async () => { chamadas++; return {} as never; };
  const porta = modulo.criarPortaWallE(entender, { direitoModelo: async (empresa) => { consultados.push(empresa); return direito; } });
  await porta.responder(entrada);
  assert.equal(chamadas, 0, 'sem direito: modelo não chamado');
  assert.deepEqual(registro.origem, ['regras']);
  direito = true;
  await porta.responder(entrada);
  assert.equal(chamadas, 1, 'com direito: modelo chamado');
  assert.deepEqual(registro.origem, ['regras', 'modelo']);
  assert.deepEqual(consultados, ['e', 'e'], 'o direito é conferido a cada mensagem, da empresa dona');
  // Saúde continua fora do modelo antes de qualquer consulta ao direito.
  await porta.responder({ ...(entrada as object), texto: 'tem alergia a amendoim?' } as never);
  assert.equal(chamadas, 1);
  assert.deepEqual(consultados, ['e', 'e']);
});

test('Astra r3 (R-5, P2-2): direitoModeloAtendimento nega o modelo quando a leitura comercial falha', async () => {
  const { modulo } = carregarPorta(() => false);
  assert.equal(await modulo.direitoModeloAtendimento('e'), false);
});

test('20/11: falha do modelo não derruba o Wall-e: registra só o código do motivo e segue pelas regras', async () => {
  const { modulo, registro } = carregarPorta(() => false);
  const avisos: unknown[][] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => { avisos.push(args); };
  try {
    const porta = modulo.criarPortaWallE(async () => { throw new Error('ATENDIMENTO_MODELO_INDISPONIVEL:SEM_CHAVE'); });
    await porta.responder(entrada);
    // Erro com texto livre (poderia trazer trecho do cliente): só o tipo do erro vai ao log.
    const porta2 = modulo.criarPortaWallE(async () => { throw new TypeError('falhou ao ler quanto custa? 61 99999-0000'); });
    await porta2.responder(entrada);
  } finally { console.warn = original; }
  assert.deepEqual(registro.origem, ['regras', 'regras'], 'as duas mensagens seguiram pelas regras');
  assert.equal(avisos.length, 2);
  // 6b-2d: uma linha só do logger, com o código em `falha`.
  assert.deepEqual(avisos, [
    ['[Atendimento WhatsApp] modelo do Wall-e falhou - seguindo pelas regras {"falha":"ATENDIMENTO_MODELO_INDISPONIVEL:SEM_CHAVE"}'],
    ['[Atendimento WhatsApp] modelo do Wall-e falhou - seguindo pelas regras {"falha":"ERRO_TypeError"}'],
  ]);
  assert.ok(!JSON.stringify(avisos).includes('quanto custa'), 'o texto do cliente nunca vai ao log');
});

test('motivoSeguro: códigos passam; texto livre vira o tipo do erro', () => {
  assert.equal(motivoSeguro(new Error('ATENDIMENTO_ORCAMENTO_SEM_TETO_EMPRESA')), 'ATENDIMENTO_ORCAMENTO_SEM_TETO_EMPRESA');
  assert.equal(motivoSeguro(new Error('ATENDIMENTO_MODELO_INDISPONIVEL:USO_NAO_REGISTRADO')), 'ATENDIMENTO_MODELO_INDISPONIVEL:USO_NAO_REGISTRADO');
  assert.equal(motivoSeguro(new SyntaxError('Unexpected token q in JSON: quero festa')), 'ERRO_SyntaxError');
  assert.equal(motivoSeguro('texto solto'), 'ERRO_string');
  assert.equal(motivoSeguro(undefined), 'ERRO_undefined');
});

/**
 * U2r 7b (V2, unidade): no regime de várias unidades (catálogo com `emRegime`) a porta não chama o modelo nem o direito ao
 * modelo, não procura o link público nem o do contrato e entende pelas regras ('REGRAS'), na porta normal e na sem efeito.
 * As fontes entregues ao resolvedor ficam sobre um executor que recusa qualquer ida. Fora do regime, o modelo é chamado.
 */
function carregarPortaRegime(emRegime: boolean) {
  const reg = { origem: [] as string[], banco: 0, transacoes: 0, link: 0, linkContrato: 0, fontesEx: [] as Array<{ query: (s: string) => Promise<unknown> }>, opcoesFontes: [] as Array<Record<string, unknown>> };
  const catalogo = { pacotes: [{ codigo: 'COMPLETA', nome: 'Completa' }], unidades: [], unidadesAgenda: [], turnos: [], perguntas: [], itensBuffet: [], hoje: '2026-10-09', ...(emRegime ? { emRegime: true } : {}) };
  const executor = { query: async () => { reg.banco++; throw new Error('banco proibido no teste'); } };
  const modulo = carregarComponente('lib/whatsapp/atendimento/walle/porta.ts', {
    '../../../db/postgres.ts': { db: () => executor, withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => { reg.transacoes++; return fn({ query: async () => ({ rows: [] }) }); } },
    '../../../clientes/repositories/cliente.repository': { buscarClientesPorContatoExato: async () => { reg.linkContrato++; return []; } },
    '../../../fechamentos/contratacoes.ts': { listarContratacoes: async () => { reg.linkContrato++; return []; } },
    '../core.ts': { ocultarDadosPessoais: (t: string) => t, dadoSensivel: () => false },
    '../configuracao.ts': { entendimentoSoRegras: () => false },
    '../multiempresa.ts': { direitoAtendimentoWhatsApp: async () => { throw new Error('banco proibido no teste'); } },
    '../motivo-falha.ts': { motivoSeguro },
    '../prontas-link.ts': { resolverLinkFechamento: async () => { reg.linkContrato++; return { ok: false }; } },
    './contexto.ts': { lerContexto: (c: unknown) => (c ?? {}) },
    './entendimento.ts': {
      ESQUEMA_JSON_MODELO: {}, esquemaModelo: { parse: (v: unknown) => v },
      entenderPorRegras: () => ({ origem: 'regras', sinais: {} }),
      revalidarEntendimento: () => ({ origem: 'modelo', sinais: {} }),
      juntarSinais: (a: unknown) => a,
    },
    './fontes-postgres.ts': { catalogosWallE: async () => catalogo, fontesPostgres: (ex: { query: (s: string) => Promise<unknown> }, o: Record<string, unknown>) => { reg.fontesEx.push(ex); reg.opcoesFontes.push(o); return {}; } },
    './link-disponibilidade.ts': { ambienteDoLink: () => ({}), linkDisponibilidadeDaEmpresa: async () => { reg.link++; return { ok: true, link: 'https://kidmais.example.test/d' }; } },
    './resolver.ts': { resolverWallE: async (e: { entendimento: { origem: string } }) => { reg.origem.push(e.entendimento.origem); return { saidas: [], contexto: {}, passagem: null }; } },
  }).modulo as typeof import('./porta.ts');
  return { modulo, reg };
}

test('U2r 7b V2: no regime a porta não chama o modelo nem o direito, nem procura links; entende pelas regras', async () => {
  for (const semEfeito of [false, true]) {
    const { modulo, reg } = carregarPortaRegime(true);
    let modelo = 0, direito = 0;
    const porta = modulo.criarPortaWallE(async () => { modelo++; return {} as never; }, { semEfeito, direitoModelo: async () => { direito++; return true; } });
    const r = await porta.responder(entrada);
    const nome = semEfeito ? 'sem efeito' : 'normal';
    assert.equal(modelo, 0, `${nome}: modelo não chamado`);
    assert.equal(direito, 0, `${nome}: direito ao modelo não consultado`);
    assert.equal(r.entendidoPor, 'REGRAS', nome);
    assert.deepEqual(reg.origem, ['regras'], nome);
    assert.equal(reg.link, 0, `${nome}: link público não procurado`);
    assert.equal(reg.linkContrato, 0, `${nome}: link do contrato não procurado`);
    // Só o catálogo passou pelo banco: na sem efeito, uma transação (somente leitura) só para ele; na normal, nenhuma.
    assert.equal(reg.transacoes, semEfeito ? 1 : 0, nome);
    assert.equal(reg.opcoesFontes.length, 1, nome);
    assert.equal(reg.opcoesFontes[0].linkDisponibilidade, null, nome);
    assert.equal(await (reg.opcoesFontes[0].linkContratoProprio as () => Promise<unknown>)(), null, nome);
    await assert.rejects(reg.fontesEx[0].query('SELECT 1'), /WALLE_REGIME_SEM_LEITURA/, `${nome}: as fontes recusam qualquer ida`);
    assert.equal(reg.banco, 0, nome);
    if (semEfeito) assert.deepEqual({ titulosProntas: r.titulosProntas, nomesPacotes: r.nomesPacotes }, { titulosProntas: {}, nomesPacotes: { COMPLETA: 'Completa' } });
    else assert.equal('titulosProntas' in r, false);
  }
  // Fora do regime (mesmo dublê, sem a marca): o modelo e o link são usados, como hoje.
  const { modulo, reg } = carregarPortaRegime(false);
  let modelo = 0;
  const porta = modulo.criarPortaWallE(async () => { modelo++; return {} as never; });
  const r = await porta.responder(entrada);
  assert.equal(modelo, 1);
  assert.equal(r.entendidoPor, 'MODELO');
  assert.deepEqual(reg.origem, ['modelo']);
  assert.equal(reg.link, 1);
});
