import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carregarComponente } from '../../../../components/admin/teste-componente.ts';
import * as core from '../core.ts';
import { motivoSeguro } from '../motivo-falha.ts';
import * as ent from './entendimento.ts';
import { lerContexto } from './contexto.ts';
import * as tipos from './tipos.ts';
import * as inicial from './configuracao-inicial.ts';

/**
 * Empresa que ainda não salvou a configuração do atendimento: o Wall-e usa o nome DELA (cadastro), nunca o nome de
 * outra empresa. Vale para "Testar o Wall-e" e para a sugestão ao atendente. Sem banco: executor dublê.
 */
type Consulta = { sql: string; valores: unknown[] };
function servico(consultas: Consulta[], nomes: Record<string, string>, empresa: string, salva: unknown = null) {
  const tx = { query: async (sql: string, valores: unknown[] = []) => {
    consultas.push({ sql, valores });
    if (/FROM empresas/.test(sql)) return { rows: nomes[valores[0] as string] === undefined ? [] : [{ nome: nomes[valores[0] as string] }] };
    if (/SELECT contexto/.test(sql)) return { rows: [{ contexto: {} }] };
    if (/SELECT texto/.test(sql)) return { rows: [{ texto: 'Oi, boa tarde' }] };
    return { rows: [] };
  } };
  return {
    acessoAtendimento: async (_s: unknown, work: (t: unknown, e: string) => unknown) => work(tx, empresa),
    tem082: async () => true,
    configuracao: async () => salva,
  };
}
const NOMES = { e1: 'Buffet Arco-Íris', e2: 'Outra Casa' };
const comuns = { '../core.ts': core, '../configuracao.ts': { ambienteAtendimento: () => 'staging' }, './entendimento.ts': ent, './tipos.ts': tipos, './configuracao-inicial.ts': inicial };

async function nomeNoTeste(empresa: string, consultas: Consulta[], salva: unknown = null) {
  const m = carregarComponente('lib/whatsapp/atendimento/walle/teste.ts', { ...comuns, '../motivo-falha.ts': { motivoSeguro }, '../service.ts': servico(consultas, NOMES, empresa, salva) }).modulo as typeof import('./teste.ts');
  let config: core.ConfiguracaoAtendimento | undefined;
  await m.testarWallE({} as never, 'Oi, boa tarde', { responder: async (e: { config: core.ConfiguracaoAtendimento }) => { config = e.config; return { saidas: [{ texto: 'Olá', anexo: null, fontes: [] }], contexto: {}, passagem: null }; } } as never);
  return config!;
}
async function nomeNaSugestao(empresa: string, consultas: Consulta[], salva: unknown = null) {
  let config: core.ConfiguracaoAtendimento | undefined;
  const m = carregarComponente('lib/whatsapp/atendimento/walle/sugestao.ts', { ...comuns, '../service.ts': servico(consultas, NOMES, empresa, salva), './contexto.ts': { lerContexto }, './entendimento.ts': { entenderPorRegras: () => ({}) },
    './fontes-postgres.ts': { catalogosWallE: async () => ({ pacotes: [], perguntas: [], prontas: [] }), fontesPostgres: () => ({}) },
    './resolver.ts': { resolverWallE: async (e: { config: core.ConfiguracaoAtendimento }) => { config = e.config; return { saidas: [], contexto: {}, passagem: null }; } } }).modulo as typeof import('./sugestao.ts');
  await m.sugerirResposta({} as never, 'c1');
  return config!;
}

for (const [onde, ler] of [['Testar o Wall-e', nomeNoTeste], ['sugestão ao atendente', nomeNaSugestao]] as const) {
  test(`${onde}: sem configuração salva, usa o nome da própria empresa, lido só dela, e continua desligado`, async () => {
    const consultas: Consulta[] = [];
    const c = await ler('e1', consultas);
    assert.equal(c.nome, 'Buffet Arco-Íris'); assert.equal(c.ativo, false); assert.deepEqual(c.perguntas, []);
    assert.deepEqual(consultas.filter((q) => /FROM empresas/.test(q.sql)).map((q) => q.valores), [['e1']]);
    assert.equal((await ler('e2', [])).nome, 'Outra Casa');
  });
  test(`${onde}: com configuração salva, vale o nome salvo e o cadastro nem é lido`, async () => {
    const consultas: Consulta[] = [];
    const salva = { ativo: true, nome: 'Nome Salvo', perguntas: [], limites: { respostasPor24h: 5 } };
    assert.deepEqual(await ler('e1', consultas, salva), salva);
    assert.equal(consultas.some((q) => /FROM empresas/.test(q.sql)), false);
  });
  test(`${onde}: empresa sem nome no cadastro não recebe o nome de outra`, async () => {
    assert.equal(core.daEmpresa((await ler('sem-cadastro', [])).nome), 'da nossa empresa');
  });
}
