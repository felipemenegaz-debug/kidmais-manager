import test from 'node:test';
import assert from 'node:assert/strict';
import { acessoPublicoInstalado, autorizarTokenAcesso, comRetrySerializacao, liberacaoDoDesafio, reativarLiberacao, revogarLiberacao, type TokenAcesso } from './liberacoes.ts';
import { criarContratoAcessoToken, validarContratoAcessoToken } from '../services/acesso-token.ts';
import { rotuloAcessoPublico } from '../../../components/admin/contrato-tela.ts';
import { ANCORA_101 } from './inventario-101.ts';

/** tx falso: 101 instalada ou não; liberações da versão e o desafio gravado. */
function tx(o: { instalada?: boolean; tabelas?: number; problemas?: string[]; ancora?: string; liberacoes?: Array<Record<string, unknown>>; desafio?: Record<string, unknown> | null }) {
  const sqls: string[] = [];
  return { sqls, query: async (sql: string) => {
    sqls.push(sql);
    if (/to_regclass/.test(sql)) return { rows: [{ n: o.tabelas ?? (o.instalada === false ? 0 : 4) }] };
    if (/to_regprocedure/.test(sql)) return { rows: o.ancora === '' ? [] : [{ def: o.ancora ?? ANCORA_101 }] };
    if (/AS problema/.test(sql)) return { rows: (o.problemas ?? []).map((problema) => ({ problema })) };
    if (/INSERT INTO (public.)?contrato_liberacoes/.test(sql)) return { rows: [{ id: 'novo' }] };
    if (/FROM (public.)?contrato_liberacoes/.test(sql)) return { rows: o.liberacoes ?? [] };
    if (/FROM (public.)?contrato_acesso_desafios/.test(sql)) return { rows: o.desafio ? [o.desafio] : [] };
    return { rows: [] };
  } } as unknown as { sqls: string[]; query: never };
}
const L = (id: string, x: Record<string, unknown> = {}) => ({ id, revogado_em: null, encerrada_em: null, motivo_encerramento: null, geracao: 1, ...x });
const T = (x: Partial<TokenAcesso> = {}): TokenAcesso => ({ v: 2, contratoId: 'c', versaoId: 'v', validacaoId: 'val', liberacaoId: 'L1', ...x });
const D = (x: Record<string, unknown> = {}) => ({ contrato_id: 'c', versao_id: 'v', liberacao_id: 'L1', finalidade: 'ACEITE', ...x });
const negado = /Não foi possível validar o acesso/;

test('autorização: sem a 101 nada a conferir (v1 e v2 valem); com a 101 v1 só vale sem nenhuma liberação', async () => {
  assert.equal(await autorizarTokenAcesso(tx({ instalada: false }) as never, T(), 'ACEITE'), null);
  assert.equal(await autorizarTokenAcesso(tx({ instalada: false }) as never, T({ v: 1 }), 'ACEITE'), null);
  assert.equal(await autorizarTokenAcesso(tx({}) as never, T({ v: 1, liberacaoId: undefined }), 'LEITURA'), null, 'legado sem linhas');
  await assert.rejects(autorizarTokenAcesso(tx({ liberacoes: [L('L1')] }) as never, T({ v: 1, liberacaoId: undefined }), 'LEITURA'), negado, 'v1 com linhas');
});

test('autorização: desafio gravado precisa bater; revogada nunca; L2 não reativa L1; ACEITE só ativa e só desafio de ACEITE', async () => {
  const ativa = [L('L1')];
  assert.equal(await autorizarTokenAcesso(tx({ liberacoes: ativa, desafio: D() }) as never, T(), 'ACEITE'), 'L1');
  await assert.rejects(autorizarTokenAcesso(tx({ liberacoes: ativa, desafio: null }) as never, T(), 'LEITURA'), negado, 'sem desafio');
  await assert.rejects(autorizarTokenAcesso(tx({ liberacoes: ativa, desafio: D({ liberacao_id: 'L9' }) }) as never, T(), 'LEITURA'), negado, 'token adulterado');
  await assert.rejects(autorizarTokenAcesso(tx({ liberacoes: [L('L1', { revogado_em: 'x' }), L('L2', { geracao: 2 })], desafio: D() }) as never, T(), 'LEITURA'), negado, 'L1 revogada, L2 ativa');
  const assinada = [L('L1', { encerrada_em: 'x', motivo_encerramento: 'ASSINADA' })];
  assert.equal(await autorizarTokenAcesso(tx({ liberacoes: assinada, desafio: D() }) as never, T(), 'LEITURA'), 'L1', 'consulta depois de assinar');
  await assert.rejects(autorizarTokenAcesso(tx({ liberacoes: assinada, desafio: D() }) as never, T(), 'ACEITE'), negado, 'assinada não aceita de novo');
  await assert.rejects(autorizarTokenAcesso(tx({ liberacoes: [L('L1', { encerrada_em: 'x', motivo_encerramento: 'DESCARTADA' })], desafio: D() }) as never, T(), 'LEITURA'), negado, 'descartada');
  await assert.rejects(autorizarTokenAcesso(tx({ liberacoes: ativa, desafio: D({ finalidade: 'CONSULTA' }) }) as never, T(), 'ACEITE'), negado, 'desafio só de consulta');
});

test('liberação do desafio: ACEITE → ativa; CONSULTA → encerrada por ASSINADA; legado sem linhas → nula; sem alvo → negado', async () => {
  assert.equal(await liberacaoDoDesafio(tx({ liberacoes: [L('L1', { revogado_em: 'x' }), L('L2')] }) as never, 'v', 'ACEITE'), 'L2');
  assert.equal(await liberacaoDoDesafio(tx({ liberacoes: [L('L1', { encerrada_em: 'x', motivo_encerramento: 'ASSINADA' })] }) as never, 'v', 'CONSULTA'), 'L1');
  assert.equal(await liberacaoDoDesafio(tx({ liberacoes: [] }) as never, 'v', 'ACEITE'), null);
  await assert.rejects(liberacaoDoDesafio(tx({ liberacoes: [L('L1', { revogado_em: 'x' })] }) as never, 'v', 'ACEITE'), negado);
});

test('retry do 40001/40P01: repete a transação no máximo 3 vezes; outro erro sobe na hora; esgotado responde 409 recuperável', async () => {
  let n = 0;
  assert.equal(await comRetrySerializacao(async () => { if (++n < 3) throw Object.assign(new Error('pai mudou'), { code: '40001' }); return 'ok'; }), 'ok');
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(comRetrySerializacao(async () => { n++; throw Object.assign(new Error('x'), { code: '40P01' }); }), (e: { code?: string; httpStatus?: number }) => e.code === 'ACESSO_PUBLICO_CONCORRENCIA' && e.httpStatus === 409);
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(comRetrySerializacao(async () => { n++; throw Object.assign(new Error('violação'), { code: '23514' }); }), /violação/);
  assert.equal(n, 1, 'erro que não é de serialização não se repete');
});

test('token v2: carrega a liberação (ou nula); v1 continua sendo lido; liberação de tipo errado é recusada', () => {
  const antes = process.env.IDENTIDADE_OTP_PEPPER; process.env.IDENTIDADE_OTP_PEPPER = 'p'.repeat(32);
  try {
    const t2 = criarContratoAcessoToken({ contratoId: 'c', versaoId: 'v', validacaoId: 'val', liberacaoId: 'L1' });
    assert.equal(validarContratoAcessoToken(t2, { contratoId: 'c' }).liberacaoId, 'L1');
    assert.equal(validarContratoAcessoToken(criarContratoAcessoToken({ contratoId: 'c', versaoId: 'v', validacaoId: 'val', liberacaoId: null }), { contratoId: 'c' }).liberacaoId, null);
  } finally { if (antes === undefined) delete process.env.IDENTIDADE_OTP_PEPPER; else process.env.IDENTIDADE_OTP_PEPPER = antes; }
});

test('tela: texto do link — suspenso, enviado, não confirmado, aberto, identidade; legado e sem 101 não mostram nada', () => {
  const base = { instalado: true as const, liberacao: { id: 'L', geracao: 1, ativa: true, revogada: false, encerrada: null, liberadaEm: 'x' }, envio: null, eventos: [] as string[] };
  assert.equal(rotuloAcessoPublico({ instalado: false }), null);
  assert.equal(rotuloAcessoPublico({ ...base, liberacao: null }), null);
  assert.deepEqual(rotuloAcessoPublico(base), { texto: 'Link liberado, ainda não enviado', suspenso: false, podeEnviar: false, geracao: 1 });
  assert.equal(rotuloAcessoPublico({ ...base, envioDisponivel: true })?.podeEnviar, true);
  assert.match(rotuloAcessoPublico({ ...base, envio: { estado: 'ACEITO', despachado_em: 'x', resultado_em: 'x', aceito_em: 'x' }, eventos: ['ABERTURA', 'IDENTIDADE_COMPROVADA'] })!.texto, /^Link enviado pelo WhatsApp · aberto pelo cliente · identidade confirmada$/);
  assert.equal(rotuloAcessoPublico({ ...base, envio: { estado: 'INCERTO', despachado_em: 'x', resultado_em: 'x', aceito_em: null } })!.texto, 'Envio não confirmado');
  const suspenso = rotuloAcessoPublico({ ...base, liberacao: { ...base.liberacao, ativa: false, revogada: true } });
  assert.equal(suspenso?.suspenso, true); assert.equal(suspenso?.podeEnviar, false); assert.equal(suspenso?.geracao, 1, 'reativar manda a geração revogada');
  // F3-R3: link anterior à 101 (sem linha) aparece e pode ser suspenso com a geração 0; não envia pelo painel.
  assert.deepEqual(rotuloAcessoPublico({ instalado: true, legado: true, liberacao: null, envio: null, eventos: [] }), { texto: 'Link liberado ao cliente', suspenso: false, podeEnviar: false, geracao: 0 });
  // F3-R5: envio vencido derivado na leitura.
  assert.equal(rotuloAcessoPublico({ ...base, envio: { estado: 'ABANDONADO', vencido: true, despachado_em: null, resultado_em: null, aceito_em: null } })!.texto, 'Envio não concluído');
});

test('detector (F3-R2): nenhuma tabela = legado; quatro tabelas exigem o contrato estrutural inteiro; parcial ou adulterado = erro; vale para a transação', async () => {
  const legado = tx({ instalada: false });
  assert.equal(await acessoPublicoInstalado(legado as never), false);
  assert.equal(legado.sqls.length, 1, 'legado: uma consulta só');
  await assert.rejects(acessoPublicoInstalado(tx({ tabelas: 2 }) as never), /incompleta/, 'parte das tabelas');
  await assert.rejects(acessoPublicoInstalado(tx({ problemas: ['gatilho ausente ou desativado: kidmais101_liberacao_upd'] }) as never), /incompleta/, 'gatilho desativado');
  await assert.rejects(acessoPublicoInstalado(tx({ ancora: '' }) as never), /incompleta/, 'função de definições ausente');
  await assert.rejects(acessoPublicoInstalado(tx({ ancora: 'adulterada' }) as never), /incompleta/, 'função de definições adulterada');
  const semAncora = tx({ ancora: 'adulterada' });
  await assert.rejects(acessoPublicoInstalado(semAncora as never));
  assert.ok(!semAncora.sqls.some((q) => /AS problema/.test(q)), 'a função adulterada nunca é chamada');
  const integro = tx({});
  assert.equal(await acessoPublicoInstalado(integro as never), true);
  assert.equal(await acessoPublicoInstalado(integro as never), true);
  assert.equal(integro.sqls.length, 3, 'conferido uma vez por executor (tabelas, âncora, definições)');
});

test('geração esperada (F3-R1): suspender/reativar só a geração que a tela mostrou; ação antiga recusada sem escrever', async () => {
  const p = { empresaId: 'e', contratoId: 'c', versaoId: 'v', usuarioId: 'u', motivo: 'motivo' };
  const mudou = /O link mudou desde que a tela foi aberta/;
  const ativaG2 = [L('L1', { revogado_em: 'x' }), L('L2', { geracao: 2 })];
  const t1 = tx({ liberacoes: ativaG2 });
  await assert.rejects(revogarLiberacao(t1 as never, { ...p, geracaoEsperada: 1 }), mudou, 'tela antiga (geração 1) não suspende a 2');
  assert.ok(!t1.sqls.some((q) => /UPDATE contrato_liberacoes|INSERT/.test(q)), 'nada gravado');
  assert.equal((await revogarLiberacao(tx({ liberacoes: ativaG2 }) as never, { ...p, geracaoEsperada: 2 })).liberacaoId, 'L2');
  await assert.rejects(revogarLiberacao(tx({ liberacoes: [] }) as never, { ...p, geracaoEsperada: 1 }), mudou, 'legado só com a geração 0');
  assert.equal((await revogarLiberacao(tx({ liberacoes: [] }) as never, { ...p, geracaoEsperada: 0 })).legado, true);
  await assert.rejects(revogarLiberacao(tx({ liberacoes: [L('L1', { revogado_em: 'x' })] }) as never, { ...p, geracaoEsperada: 0 }), mudou, 'legado já suspenso');
  await assert.rejects(reativarLiberacao(tx({ liberacoes: ativaG2 }) as never, { ...p, geracaoEsperada: 1 }), mudou, 'reativar antigo com a 2 ativa');
  await assert.rejects(reativarLiberacao(tx({ liberacoes: [L('L1')] }) as never, { ...p, geracaoEsperada: 1 }), mudou, 'nada a reativar');
  assert.deepEqual(await reativarLiberacao(tx({ liberacoes: [L('L1', { revogado_em: 'x' })] }) as never, { ...p, geracaoEsperada: 1 }), { id: 'novo', geracao: 2 });
});
