import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Client } from 'pg';
import { conectarDescartavel, encerrarDescartavel, semTransacaoExplicita } from '../comercial/postgres-descartavel.ts';
import { cenario, dia, id, representante } from '../../scripts/integracao-importados-test-support.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import type { DbExecutor } from '../db/contracts.ts';
import { SONDAGEM_AGENDA_UNIDADES } from '../db/sondagens-catalogo.ts';
import { carregarComBanco, cliente, comercial, executor, fechamento } from '../marketing/harness-postgres.ts';
import type { SessaoMeuPedido } from './acesso-pedido.ts';
import { rotuloMotivo } from './apresentacao-admin.ts';

/**
 * U2r passo 4 (LOCAL 02/12/2026): invariante I4, no regime de várias unidades a pré-reserva fica só na principal (unidade
 * nula). Seções 16 e 17 do plano (u2r-plano-tecnico.md). Modelo descartável 131 (tem a 062 e a pré-reserva, não tem a
 * 139); a suíte instala 133, 138, 139 e 140 dentro de uma transação desfeita e põe a empresa no regime por fixture (guarda
 * da 139 desligada só no INSERT e religada, tgenabled conferido).
 *  16.3 itens 1–6 e critérios 28 e 29: serviços reais (listagem, aceite, Pix, desistência e confirmação da Gestão), com o
 *  retrato por id de aceites, recebimentos, situações, auditorias e ocupações conferido depois de CADA chamada (item 8).
 *  16.3 item 7: inércia contra as cópias fixas de 6cfcafea (blob conferido), sem e com a 139, fora do regime: mesmas
 *  respostas e erros; as idas iguais, mais a sondagem (e a função da 139, quando instalada) num bloco só e na posição
 *  declarada, só nas requisições com unidade que chegam à decisão.
 */
const ler = (f: string) => readFileSync(f, 'utf8');
const BASE = [
  'database/checks/20261123_133_precheck.sql', 'database/migrations/20261123_133_ocupacoes_por_empresa.sql', 'database/checks/20261123_133_postcheck.sql',
  'database/checks/20261130_138_precheck.sql', 'database/migrations/20261130_138_unidades_liberacao.sql', 'database/checks/20261130_138_postcheck.sql',
  'database/checks/20261130_139_precheck.sql', 'database/migrations/20261130_139_unidades_regime.sql', 'database/checks/20261130_139_postcheck.sql',
  'database/checks/20261130_140_precheck.sql', 'database/migrations/20261130_140_unidades_composicao.sql', 'database/checks/20261130_140_postcheck.sql',
].map(ler);
const ANTERIOR = {
  meuPedido: 'lib/pre-reserva/meu-pedido-anterior-6cfcafea.ts.txt',
  confirmacao: 'lib/pre-reserva/confirmacao-anterior-6cfcafea.ts.txt',
  apresentacao: 'lib/pre-reserva/apresentacao-familia-anterior-6cfcafea.ts.txt',
};
const BLOBS: Record<string, string> = {
  [ANTERIOR.meuPedido]: '2138c2e9db399fa5a083111a0928c2c2dd8377f8', // git rev-parse 6cfcafea:lib/pre-reserva/meu-pedido.ts
  [ANTERIOR.confirmacao]: 'b433d2174059f5999e869361e2865336adeb24b6', // git rev-parse 6cfcafea:lib/pre-reserva/confirmacao.ts
  [ANTERIOR.apresentacao]: '1d6d8e08b2ea622a30e36c262d4000ae2ed0b9aa', // git rev-parse 6cfcafea:lib/pre-reserva/apresentacao-familia.ts
};
const PEPPER = 'pepper-sintetico-u2r-p4';
const HABILITAR = `INSERT INTO agenda_062_unidades_habilitacao (empresa_id, estabelecimento_id, habilitada_por, habilitada_papel, motivo_habilitacao)
  VALUES ($1::uuid, $2::uuid, $3::uuid, 'REPRESENTANTE_AUTORIZADO', 'Prova U2r p4')`;
const EM_REGIME = /^SELECT public\.kidmais139_em_regime\(\$1::uuid\) AS em_regime$/;
const TEXTO_PIX_REGIME = 'A pré-reserva não está disponível para este pedido.';
const TEXTO_GESTAO_I4 = 'Pedido fora da situação exigida para garantir o horário';
const AMBIENTE = { KIDMAIS_DEPLOY_ENV: 'local', ASSINATURA_SOMENTE_LEITURA_DIAS: '60', COTACAO_PUBLICA_POR_EMPRESA: 'true' };

type MeuPedido = typeof import('./meu-pedido.ts');
type Confirmacao = typeof import('./confirmacao.ts');
type Servicos = { meu: MeuPedido; gestao: Confirmacao };
type Tenant = Awaited<ReturnType<typeof representante>>;
type Lista = Awaited<ReturnType<MeuPedido['listarMeuPedido']>>;
type Oferta = Lista[number]['oferta'];

/** Blob do git sobre o texto em LF: com core.autocrlf=true o checkout no Windows vem em CRLF e o hash tem de bater igual. */
function blob(arquivo: string) {
  const conteudo = Buffer.from(readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
  return createHash('sha1').update(`blob ${conteudo.length}\0`).update(conteudo).digest('hex');
}
/**
 * Serviços novos com `montarPixDoAceite` instrumentado (o módulo real, só contado): o GET recusado no regime não pode
 * montar QR nem copia e cola antes da recusa, e o GET permitido monta exatamente uma vez.
 */
function carregarServicos(a: Client, antigo: false): Servicos & { pixMontados: () => number };
function carregarServicos(a: Client, antigo: true): Servicos;
function carregarServicos(a: Client, antigo: boolean): Servicos & { pixMontados?: () => number } {
  const cache = new Map();
  if (!antigo) {
    let montados = 0;
    const real = carregarComBanco('lib/pre-reserva/apresentacao-familia.ts', a, () => null, {}, cache) as typeof import('./apresentacao-familia.ts');
    const contada = { ...real, montarPixDoAceite: (...args: Parameters<typeof real.montarPixDoAceite>) => { montados++; return real.montarPixDoAceite(...args); } };
    const extras = { 'pre-reserva/apresentacao-familia': contada };
    return {
      meu: carregarComBanco('lib/pre-reserva/meu-pedido.ts', a, () => null, extras, cache) as MeuPedido,
      gestao: carregarComBanco('lib/pre-reserva/confirmacao.ts', a, () => null, extras, cache) as Confirmacao,
      pixMontados: () => montados,
    };
  }
  for (const [arquivo, esperado] of Object.entries(BLOBS)) assert.equal(blob(arquivo), esperado, `cópia fixa alterada: ${arquivo}`);
  const apresentacao = carregarComBanco(ANTERIOR.apresentacao, a, () => null, {}, cache);
  const extras = { 'pre-reserva/apresentacao-familia': apresentacao };
  return {
    meu: carregarComBanco(ANTERIOR.meuPedido, a, () => null, extras, cache) as MeuPedido,
    gestao: carregarComBanco(ANTERIOR.confirmacao, a, () => null, extras, cache) as Confirmacao,
  };
}

/**
 * 177 (22/12/2026): a leitura dos pedidos traz também a conta de tabela, para o Pix à vista que soma com o desconto do dia.
 * É a única diferença aceita em relação à cópia fixa: o trecho exato, no máximo uma vez por ida e só na leitura dos pedidos.
 */
const CONTA_DE_TABELA = `,
    f.valor_pacote_base AS "valorPacoteBase", f.valor_desconto_pacote AS "valorDescontoPacote", f.valor_adicionais AS "valorAdicionais"`;
function semContaDeTabela(sql: string) {
  const partes = sql.split(CONTA_DE_TABELA);
  if (partes.length === 1) return sql;
  assert.equal(partes.length, 2, 'conta de tabela uma vez por ida');
  assert.match(partes[0], /f\.condicao_pagamento AS "condicaoPagamento"$/);
  assert.match(partes[1], /^\s+FROM fechamentos f\n/);
  return partes.join('');
}

async function instalarBase(a: Client) {
  await a.query('SET CONSTRAINTS ALL IMMEDIATE');
  await a.query('SET CONSTRAINTS ALL DEFERRED');
  for (const sql of BASE) await a.query(semTransacaoExplicita(sql));
}
async function entrarNoRegime(a: Client, empresa: string, principal: string, b: string, ator: string) {
  await a.query('ALTER TABLE empresa_unidades_regime DISABLE TRIGGER kidmais_139_guarda');
  await a.query(`INSERT INTO empresa_unidades_regime (empresa_id, principal_id, b_id, criado_por, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Fixture U2r p4')`,
    [empresa, principal, b, ator]);
  await a.query('ALTER TABLE empresa_unidades_regime ENABLE TRIGGER kidmais_139_guarda');
  assert.equal((await a.query("SELECT tgenabled FROM pg_trigger WHERE tgname = 'kidmais_139_guarda'")).rows[0].tgenabled, 'O', 'guarda da 139 religada');
  assert.equal((await a.query('SELECT public.kidmais139_em_regime($1::uuid) AS r', [empresa])).rows[0].r, true);
}
async function ligarPiloto(a: Client, empresa: string, gestor: string) {
  await a.query(`INSERT INTO pre_reserva_configuracoes(empresa_id,habilitada,sinal_centavos,atualizado_por) VALUES($1,true,10000,$2)`, [empresa, gestor]);
  await a.query(`INSERT INTO empresa_pix_recebimento(empresa_id,tipo_chave,chave,nome_recebedor,cidade_recebedor,atualizado_por)
    VALUES($1,'EMAIL','sinal@example.test','Buffet Teste','Sao Paulo',$2)`, [empresa, gestor]);
}
/** Sessão de Meu pedido com o mesmo vínculo de contato que a entrada por código grava (acesso-pedido.ts). */
async function sessaoDe(a: Client, empresa: string, clienteId: string): Promise<SessaoMeuPedido> {
  const r = (await a.query(`SELECT whatsapp, to_char(atualizado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS alterado
    FROM clientes WHERE id=$1`, [clienteId])).rows[0];
  const contato = createHmac('sha256', PEPPER).update('meu-pedido:contato:v1|')
    .update(JSON.stringify([empresa, clienteId, 'w', String(r.whatsapp).trim(), r.alterado])).digest('base64url');
  return { empresaId: empresa, clienteId, expiraEm: Date.now() + 15 * 60_000, canal: 'w', contato };
}
async function comAmbiente(corpo: () => Promise<void>) {
  const anteriores = Object.keys(AMBIENTE).map((k) => [k, process.env[k]] as const);
  Object.assign(process.env, AMBIENTE);
  try { await corpo(); } finally {
    for (const [k, v] of anteriores) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}
async function comTransacao(corpo: (a: Client) => Promise<void>) {
  const a = await conectarDescartavel();
  try {
    await a.query('BEGIN');
    await comAmbiente(() => corpo(a));
  } finally {
    await a.query('ROLLBACK').catch(() => undefined);
    await encerrarDescartavel(a);
  }
}
function contado(a: Client) {
  const sql: string[] = [];
  const base = executor(a);
  const tx: DbExecutor = { query(texto, valores) { sql.push(texto); return base.query(texto, valores); } };
  return { tx, sql };
}
const corpoAceite = (o: Oferta) => {
  assert.ok(o.disponivel, `oferta indisponível: ${JSON.stringify(o)}`);
  return { termosVersao: o.termos.versao, versaoOferta: o.versaoOferta };
};
const erroDe = (e: unknown) => {
  const x = e as { code?: string; message?: string; httpStatus?: number };
  return { codigo: x.code, mensagem: x.message, status: x.httpStatus };
};

/** Empresa com unidades habilitadas, piloto ligado e Gestão (representante). */
async function empresaComUnidades(a: Client, n: number) {
  const c = await cenario(a, n);
  const gestor = await representante(a, c);
  for (const u of c.unidades) await a.query(HABILITAR, [c.empresa, u, gestor.usuarioId]);
  await ligarPiloto(a, c.empresa, gestor.usuarioId);
  await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
  await a.query('SELECT 1 FROM empresas WHERE id=$1 FOR UPDATE', [c.empresa]);
  return { ...c, gestor, base: await comercial(a, c.empresa) };
}
async function pedidoEm(a: Client, e: Awaited<ReturnType<typeof empresaComUnidades>>, titular: string, dias: number, unidade: string | null) {
  const p = await fechamento(a, e.empresa, e.base, titular, { data: dia(dias), status: 'AGUARDANDO_CONTRATO' });
  if (unidade) await a.query('UPDATE fechamentos SET estabelecimento_id=$2 WHERE id=$1', [p, unidade]);
  // A 062 preenche a unidade quando a empresa tem uma só agendável; as fixtures usam duas para manter a nula.
  assert.equal((await a.query('SELECT estabelecimento_id::text AS u FROM fechamentos WHERE id=$1', [p])).rows[0].u, unidade, 'unidade do pedido');
  return p;
}
async function bloquear(a: Client, empresa: string, unidade: string | null, data: string, autor: string) {
  return id(a, `INSERT INTO bloqueios_agenda(data,dia_inteiro,motivo,empresa_id,estabelecimento_id,criado_por_usuario_id)
    VALUES($1,true,'Prova U2r p4',$2,$3,$4) RETURNING id::text AS id`, [data, empresa, unidade, autor]);
}

/**
 * Retrato por id de tudo o que a pré-reserva grava para os pedidos dados: aceites (empresa, pedido, sequência),
 * recebimentos e situações (referência), auditorias da pré-reserva (id) e ocupações projetadas (pedido, origem).
 */
async function retrato(a: Client, pedidos: string[]) {
  const linhas = new Map<string, unknown>();
  const ac = await a.query(`SELECT empresa_id::text AS e, fechamento_id::text AS f, sequencia, estabelecimento_id::text AS u, salao_id::text AS s,
      sinal_centavos AS sinal, recebedor, chave_pix AS chave, termos_versao AS tv, aceito_em::text AS em
    FROM pre_reserva_aceites WHERE fechamento_id = ANY($1::uuid[])`, [pedidos]);
  for (const r of ac.rows) linhas.set(`aceite:${r.f}:${r.sequencia}`, r);
  const rc = await a.query(`SELECT r.empresa_id::text AS e, r.fechamento_id::text AS f, r.end_to_end_id AS ref, r.aceite_sequencia AS seq,
      r.valor_centavos::text AS valor, r.sinal_garantido_centavos::text AS garantido, r.garantia_ate::text AS ate, r.motivo_sem_garantia AS motivo,
      r.encerramento, s.garantia, s.dinheiro
    FROM pre_reserva_recebimentos r JOIN pre_reserva_situacoes s USING (empresa_id, end_to_end_id) WHERE r.fechamento_id = ANY($1::uuid[])`, [pedidos]);
  for (const r of rc.rows) linhas.set(`recebimento:${r.ref}`, r);
  const au = await a.query(`SELECT id::text AS id, acao, entidade_id::text AS f, dados_depois->>'movimento' AS movimento FROM auditoria
    WHERE origem='PRE_RESERVA' AND entidade_id = ANY($1::uuid[])`, [pedidos]);
  for (const r of au.rows) linhas.set(`auditoria:${r.id}`, r);
  const oc = await a.query(`SELECT o.fechamento_id::text AS f, o.origem, o.estabelecimento_id::text AS u
    FROM fechamentos f CROSS JOIN LATERAL kidmais062_ocupacoes_escopo(f.data_evento, f.data_evento) o
    WHERE f.id = ANY($1::uuid[]) AND o.fechamento_id = f.id`, [pedidos]);
  for (const r of oc.rows) linhas.set(`ocupacao:${r.f}:${r.origem}`, r);
  return linhas;
}
/**
 * Confere o retrato depois de uma chamada: toda linha anterior continua presente (ausente falha como "apagada", nunca
 * passa por alterada) e igual, salvo as chaves em `mudam`; as novas são exatamente `novas` (prefixos de chave).
 */
function conferir(antes: Map<string, unknown>, depois: Map<string, unknown>, caso: string,
  opcoes: { novas?: string[]; mudam?: string[]; somem?: string[] } = {}) {
  for (const [k, v] of antes) {
    if ((opcoes.somem ?? []).includes(k)) { assert.ok(!depois.has(k), `${caso}: ${k} deveria sair`); continue; }
    assert.ok(depois.has(k), `${caso}: ${k} apagado`);
    if (!(opcoes.mudam ?? []).includes(k)) assert.deepEqual(depois.get(k), v, `${caso}: ${k} mudou`);
  }
  const novas = [...depois.keys()].filter((k) => !antes.has(k)).sort();
  const esperadas = [...(opcoes.novas ?? [])].sort();
  assert.equal(novas.length, esperadas.length, `${caso}: linhas novas ${JSON.stringify(novas)} × ${JSON.stringify(esperadas)}`);
  novas.forEach((k, i) => assert.ok(k.startsWith(esperadas[i]), `${caso}: linha nova ${k} × ${esperadas[i]}`));
  return depois;
}

test('U2r passo 4: pré-reserva só na principal no regime (I4)', { timeout: 300_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== 'kidmais_pacotes_v1_descartavel') {
    t.skip('PostgreSQL descartável sem opt-in');
    return;
  }

  await t.test('16.3 itens 1–6 e 8, critérios 28 e 29: regime pela fixture, retrato por id depois de cada chamada', async () => {
    await comTransacao(async (a) => {
      await instalarBase(a);
      const { meu, gestao, pixMontados } = carregarServicos(a, false);
      const devolucao = carregarComBanco('lib/pre-reserva/devolucao.ts', a, () => null) as typeof import('./devolucao.ts');
      const tx = executor(a);
      const E = await empresaComUnidades(a, 2);
      const [principal, B] = E.unidades;
      const C = await empresaComUnidades(a, 1);
      const [U] = C.unidades;
      const t1 = await cliente(a, E.empresa, 'Titular misto', '11999990001');
      const t2 = await cliente(a, E.empresa, 'Titular em B', '11999990002');
      const tc = await cliente(a, C.empresa, 'Titular controle', '11999990003');
      // T1 (critério 29): principal elegível, aceite pendente em B e garantia em B anterior ao regime.
      const pPrincipal = await pedidoEm(a, E, t1, 90, null);
      const pAceite = await pedidoEm(a, E, t1, 91, B);
      const pGarantia = await pedidoEm(a, E, t1, 92, B);
      // T2 (itens 1–3 e critério 28): oferta guardada, aceite pendente e renovação depois de devolução, todos em B.
      const pOferta = await pedidoEm(a, E, t2, 93, B);
      const pAceite2 = await pedidoEm(a, E, t2, 94, B);
      const pDevol = await pedidoEm(a, E, t2, 95, B);
      // Controle fora do regime (item 6 e conflito real do item 4).
      const pC = await pedidoEm(a, C, tc, 96, U);
      const pCConflito = await pedidoEm(a, C, tc, 97, U);
      const todos = [pPrincipal, pAceite, pGarantia, pOferta, pAceite2, pDevol, pC, pCConflito];
      const [s1, s2, sc] = [await sessaoDe(a, E.empresa, t1), await sessaoDe(a, E.empresa, t2), await sessaoDe(a, C.empresa, tc)];
      const listar = async (s: SessaoMeuPedido) => new Map((await meu.listarMeuPedido(tx, s.empresaId, s, PEPPER)).map((p) => [p.id, p]));
      const aceitar = (s: SessaoMeuPedido, p: string, o: Oferta | ReturnType<typeof corpoAceite>) =>
        meu.aceitarOfertaMeuPedido(tx, s.empresaId, s, p, 'versaoOferta' in o && 'termosVersao' in o ? o : corpoAceite(o as Oferta), PEPPER);
      /** GET do Pix com a contagem de montagens: `montagens` é quantas vezes o QR pode ser montado nesta chamada (0 ou 1). */
      const pix = async (s: SessaoMeuPedido, p: string, montagens = 1) => {
        const antes = pixMontados();
        try { return await meu.pixMeuPedido(tx, s.empresaId, s, p, PEPPER); } finally {
          assert.equal(pixMontados() - antes, montagens, `montarPixDoAceite no GET do Pix de ${p}`);
        }
      };
      const desistir = (s: SessaoMeuPedido, p: string) => meu.desistirMeuPedido(tx, s.empresaId, s, p, PEPPER);
      const confirmar = (g: Tenant, p: string, ref: string, valor: number, seq: number) =>
        gestao.confirmarSinal(tx, g, p, { referencia: ref, valorCentavos: valor, aceiteSequencia: seq });
      let foto = await retrato(a, todos);
      const depois = async (caso: string, opcoes?: Parameters<typeof conferir>[3]) => { foto = conferir(foto, await retrato(a, todos), caso, opcoes); };

      // ---- Antes do regime: B agendável, agenda livre, prazo, recebedor completo, termos vigentes. ----
      const antesT2 = await listar(s2);
      await depois('listar T2 antes do regime');
      const ofertaGuardada = antesT2.get(pOferta)!.oferta;
      assert.ok(ofertaGuardada.disponivel, 'oferta real em B antes do regime');
      const aceite2 = await aceitar(s2, pAceite2, antesT2.get(pAceite2)!.oferta);
      await depois('aceite pAceite2', { novas: [`aceite:${pAceite2}:1`, 'auditoria:'] });
      const pixValido = await pix(s2, pAceite2);
      assert.equal(pixValido.aceiteSequencia, aceite2.sequencia);
      assert.ok(pixValido.copiaECola.length > 20 && pixValido.qrSvg.startsWith('<svg'));
      await depois('pix pAceite2 antes do regime');
      const antesT1 = await listar(s1);
      await depois('listar T1 antes do regime');
      const aceite1 = await aceitar(s1, pAceite, antesT1.get(pAceite)!.oferta);
      await depois('aceite pAceite', { novas: [`aceite:${pAceite}:1`, 'auditoria:'] });
      assert.equal((await pix(s1, pAceite)).aceiteSequencia, 1, 'Pix válido do aceite pendente de T1 antes do regime');
      await depois('pix pAceite antes do regime');
      const aceiteG = await aceitar(s1, pGarantia, antesT1.get(pGarantia)!.oferta);
      await depois('aceite pGarantia', { novas: [`aceite:${pGarantia}:1`, 'auditoria:'] });
      const refG = 'E1234567820261202000000000000001';
      const garantiaHistorica = await confirmar(E.gestor, pGarantia, refG, aceiteG.sinalCentavos, 1);
      assert.ok(garantiaHistorica.garantiaAte && garantiaHistorica.motivo === null, 'garantia em B antes do regime');
      await depois('confirmar pGarantia antes do regime', { novas: [`recebimento:${refG}`, 'auditoria:', `ocupacao:${pGarantia}:PRE_RESERVA`] });
      // pDevol: recebido sem garantia (bloqueio real), devolvido por inteiro; a renovação fica disponível antes do regime.
      const aceiteD = await aceitar(s2, pDevol, antesT2.get(pDevol)!.oferta);
      await depois('aceite pDevol', { novas: [`aceite:${pDevol}:1`, 'auditoria:'] });
      const bloqueioD = await bloquear(a, E.empresa, B, dia(95), E.gestor.usuarioId);
      const refD = 'E1234567820261202000000000000002';
      assert.deepEqual(await confirmar(E.gestor, pDevol, refD, aceiteD.sinalCentavos, 1), { garantiaAte: null, motivo: 'HORARIO_INDISPONIVEL' });
      await depois('confirmar pDevol com bloqueio', { novas: [`recebimento:${refD}`, 'auditoria:'] });
      await a.query('UPDATE bloqueios_agenda SET ativo=false WHERE id=$1', [bloqueioD]);
      await devolucao.assumirDevolucao(tx, E.gestor, refD);
      const { rows: [agoraD] } = await a.query(`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS instante`);
      await devolucao.confirmarDevolucao(tx, E.gestor, refD, {
        referencia: 'saida-u2r-p4', valorCentavos: aceiteD.sinalCentavos, devolvidoEm: agoraD.instante, extratoConferido: true,
      });
      foto = await retrato(a, todos);
      assert.equal((foto.get(`recebimento:${refD}`) as { dinheiro: string }).dinheiro, 'DEVOLVIDO');
      const renovacao = (await listar(s2)).get(pDevol)!;
      await depois('listar T2 com renovação');
      assert.ok(renovacao.oferta.disponivel && renovacao.preReserva.novoAceiteNecessario, 'renovação em B antes do regime');
      const versaoRenovacao = corpoAceite(renovacao.oferta);

      // ---- Entrada no regime (fixture do dono, guarda religada). ----
      await entrarNoRegime(a, E.empresa, principal, B, E.usuario);
      foto = await retrato(a, todos);

      // Item 1: listar T2; oferta e ação de Pix indisponíveis para todos os pedidos em B; nenhuma escrita.
      const noRegimeT2 = await listar(s2);
      await depois('item 1: listar T2 no regime');
      for (const p of [pOferta, pAceite2, pDevol]) {
        const lido = noRegimeT2.get(p)!;
        assert.deepEqual(lido.oferta, { disponivel: false, motivo: 'HORARIO_INDISPONIVEL' }, `item 1: oferta de ${p}`);
        assert.equal(lido.preReserva.aguardandoConferencia, false, `item 1: Pix de ${p}`);
        assert.equal(lido.preReserva.mensagemConferencia, null);
        assert.equal(lido.preReserva.prazoSinal, null);
        assert.equal(lido.preReserva.novoAceiteNecessario, false);
      }
      assert.equal(noRegimeT2.get(pAceite2)!.preReserva.aceite?.sequencia, 1, 'item 1: o aceite histórico continua visível');
      assert.deepEqual(noRegimeT2.get(pDevol)!.preReserva.dinheiro.map((d) => d.situacao), ['DEVOLVIDO'], 'item 1: dinheiro devolvido visível');

      // Item 2: POST do aceite com a versão guardada e na renovação depois de devolução: 409, nada gravado.
      for (const [p, dados, caso] of [[pOferta, corpoAceite(ofertaGuardada), 'oferta guardada'], [pDevol, versaoRenovacao, 'renovação']] as const) {
        await assert.rejects(aceitar(s2, p, dados), (e) => {
          assert.deepEqual(erroDe(e), { codigo: 'HORARIO_INDISPONIVEL', mensagem: 'A oferta de pré-reserva não está disponível para este pedido.', status: 409 });
          return true;
        }, `item 2: ${caso}`);
        await depois(`item 2: aceite ${caso}`);
      }
      assert.deepEqual([...foto.keys()].filter((k) => k.startsWith(`aceite:${pDevol}:`) || k.startsWith(`aceite:${pOferta}:`)), [`aceite:${pDevol}:1`]);

      // Item 3: GET do Pix do aceite antigo: 409 antes do QR e do copia e cola; nada muda.
      for (const [s, p] of [[s2, pAceite2], [s1, pAceite]] as const) {
        let resposta: unknown = null;
        await assert.rejects(pix(s, p, 0).then((r) => { resposta = r; }), (e) => {
          assert.deepEqual(erroDe(e), { codigo: 'HORARIO_INDISPONIVEL', mensagem: TEXTO_PIX_REGIME, status: 409 });
          return true;
        }, 'item 3');
        assert.equal(resposta, null);
        await depois(`item 3: Pix ${p}`);
      }

      // Critério 28: desistência em B com aceite pendente e depois de devolução integral; resposta = releitura do GET.
      for (const p of [pAceite2, pDevol]) {
        const r = await desistir(s2, p);
        await depois(`critério 28: desistência ${p}`);
        const relido = (await listar(s2)).get(p)!;
        await depois(`critério 28: releitura ${p}`);
        assert.deepEqual(r.preReserva, relido.preReserva, `critério 28: ${p}`);
        assert.equal(r.preReserva.aguardandoConferencia, false);
        assert.equal(r.preReserva.novoAceiteNecessario, false);
      }

      // Critério 29: listagem mista de T1 numa chamada; antes e depois de cada GET, aceites, recebimentos e auditorias iguais.
      const misto = await listar(s1);
      await depois('critério 29: listar T1 no regime');
      assert.ok(misto.get(pPrincipal)!.oferta.disponivel, 'critério 29: oferta da principal disponível');
      assert.equal(misto.get(pAceite)!.preReserva.aguardandoConferencia, false, 'critério 29: sem Pix em B');
      assert.deepEqual(misto.get(pAceite)!.oferta, { disponivel: false, motivo: 'HORARIO_INDISPONIVEL' });
      const historica = misto.get(pGarantia)!;
      assert.equal(historica.preReserva.garantia?.situacao, 'ATIVA');
      assert.equal(new Date(historica.preReserva.garantia!.ate!).getTime(), new Date(garantiaHistorica.garantiaAte!).getTime(), 'critério 29: vencimento');
      assert.deepEqual(historica.preReserva.dinheiro.map((d) => [d.situacao, d.valorCentavos]), [['EM_GARANTIA', aceiteG.sinalCentavos]]);
      assert.deepEqual(historica.oferta, { disponivel: false, motivo: 'GARANTIA_EXISTENTE' });

      // Item 4: Gestão confirma o dinheiro recebido em B: sem garantia, PEDIDO_INELEGIVEL, A_DEVOLVER, sem ocupação.
      const ref4 = 'E1234567820261202000000000000004';
      const r4 = await confirmar(E.gestor, pAceite, ref4, aceite1.sinalCentavos, 1);
      assert.deepEqual(r4, { garantiaAte: null, motivo: 'PEDIDO_INELEGIVEL' });
      assert.equal(rotuloMotivo(r4.motivo!), TEXTO_GESTAO_I4, 'item 4: texto que a Gestão recebe');
      await depois('item 4: confirmar em B', { novas: [`recebimento:${ref4}`, 'auditoria:'] });
      assert.deepEqual(foto.get(`recebimento:${ref4}`), {
        e: E.empresa, f: pAceite, ref: ref4, seq: 1, valor: String(aceite1.sinalCentavos), garantido: null, ate: null,
        motivo: 'PEDIDO_INELEGIVEL', encerramento: null, garantia: 'SEM_GARANTIA', dinheiro: 'A_DEVOLVER',
      });
      assert.equal([...foto.values()].filter((v) => (v as { acao?: string; movimento?: string }).acao === 'PRE_RESERVA_SINAL_CONFIRMADO'
        && (v as { movimento?: string }).movimento === ref4).length, 1, 'item 4: uma auditoria');
      assert.ok(![...foto.keys()].some((k) => k.startsWith(`ocupacao:${pAceite}:`)), 'item 4: nenhuma ocupação');
      assert.deepEqual(await confirmar(E.gestor, pAceite, ref4, aceite1.sinalCentavos, 1), r4, 'item 4: mesma referência');
      await depois('item 4: repetição');
      const releitura29 = (await listar(s1)).get(pAceite)!;
      await depois('critério 29: releitura depois da confirmação');
      assert.deepEqual(releitura29.preReserva.dinheiro.map((d) => [d.situacao, d.valorCentavos]), [['A_DEVOLVER', aceite1.sinalCentavos]]);
      assert.equal(releitura29.preReserva.aguardandoConferencia, false);

      // Item 5: principal (unidade nula no fechamento e no aceite): oferta, aceite, Pix, confirmação com garantia e ocupação.
      const ofertaP = (await listar(s1)).get(pPrincipal)!.oferta;
      await depois('item 5: listar');
      const aceiteP = await aceitar(s1, pPrincipal, ofertaP);
      await depois('item 5: aceite', { novas: [`aceite:${pPrincipal}:1`, 'auditoria:'] });
      assert.equal((foto.get(`aceite:${pPrincipal}:1`) as { u: string | null }).u, null);
      assert.equal((await a.query('SELECT estabelecimento_id FROM fechamentos WHERE id=$1', [pPrincipal])).rows[0].estabelecimento_id, null);
      const pixP = await pix(s1, pPrincipal);
      assert.equal(pixP.aceiteSequencia, aceiteP.sequencia);
      await depois('item 5: Pix');
      const ref5 = 'E1234567820261202000000000000005';
      const r5 = await confirmar(E.gestor, pPrincipal, ref5, aceiteP.sinalCentavos, aceiteP.sequencia);
      assert.ok(r5.garantiaAte && r5.motivo === null, 'item 5: garantia na principal');
      await depois('item 5: confirmar', { novas: [`recebimento:${ref5}`, 'auditoria:', `ocupacao:${pPrincipal}:PRE_RESERVA`] });
      assert.deepEqual(foto.get(`ocupacao:${pPrincipal}:PRE_RESERVA`), { f: pPrincipal, origem: 'PRE_RESERVA', u: null });
      const recP = foto.get(`recebimento:${ref5}`) as { garantido: string; ate: string; garantia: string; dinheiro: string };
      assert.deepEqual([recP.garantido, recP.garantia, recP.dinheiro], [String(aceiteP.sinalCentavos), 'ATIVA', 'EM_GARANTIA']);
      assert.equal(new Date(recP.ate).getTime(), new Date(r5.garantiaAte).getTime());

      // Continua possível desistir da garantia histórica ativa em B (critério 28).
      const desistenciaG = await desistir(s1, pGarantia);
      await depois('critério 28: desistência da garantia histórica em B', { novas: ['auditoria:'], mudam: [`recebimento:${refG}`], somem: [`ocupacao:${pGarantia}:PRE_RESERVA`] });
      assert.equal(desistenciaG.preReserva.garantia?.situacao, 'DESISTENCIA');
      assert.deepEqual(desistenciaG.preReserva.dinheiro.map((d) => d.situacao), ['A_DEVOLVER']);
      assert.deepEqual(desistenciaG.preReserva, (await listar(s1)).get(pGarantia)!.preReserva);
      await depois('critério 28: releitura da garantia histórica');

      // Item 6: empresa de controle fora do regime, pedido na própria unidade: tudo como hoje, unidade persistida.
      const listaC = await listar(sc);
      await depois('item 6: listar');
      const aceiteC = await aceitar(sc, pC, listaC.get(pC)!.oferta);
      await depois('item 6: aceite', { novas: [`aceite:${pC}:1`, 'auditoria:'] });
      assert.equal((foto.get(`aceite:${pC}:1`) as { u: string }).u, U);
      assert.equal((await listar(sc)).get(pC)!.preReserva.aguardandoConferencia, true);
      await depois('item 6: releitura');
      assert.equal((await pix(sc, pC)).aceiteSequencia, aceiteC.sequencia);
      await depois('item 6: Pix');
      const ref6 = 'E1234567820261202000000000000006';
      const r6 = await confirmar(C.gestor, pC, ref6, aceiteC.sinalCentavos, 1);
      assert.ok(r6.garantiaAte && r6.motivo === null);
      await depois('item 6: confirmar', { novas: [`recebimento:${ref6}`, 'auditoria:', `ocupacao:${pC}:PRE_RESERVA`] });
      assert.deepEqual(foto.get(`ocupacao:${pC}:PRE_RESERVA`), { f: pC, origem: 'PRE_RESERVA', u: U });
      // Controle do item 4: conflito real fora do regime continua HORARIO_INDISPONIVEL.
      const listaCC = await listar(sc);
      await depois('item 4 controle: listar');
      const aceiteCC = await aceitar(sc, pCConflito, listaCC.get(pCConflito)!.oferta);
      await depois('item 4 controle: aceite', { novas: [`aceite:${pCConflito}:1`, 'auditoria:'] });
      await bloquear(a, C.empresa, U, dia(97), C.gestor.usuarioId);
      const ref4c = 'E1234567820261202000000000000007';
      assert.deepEqual(await confirmar(C.gestor, pCConflito, ref4c, aceiteCC.sinalCentavos, 1), { garantiaAte: null, motivo: 'HORARIO_INDISPONIVEL' });
      await depois('item 4 controle: confirmar', { novas: [`recebimento:${ref4c}`, 'auditoria:'] });
    });
  });

  /**
   * Item 7: cópias fixas de 6cfcafea × código novo, na mesma transação (SAVEPOINT desfeito entre as duas versões). `extra`:
   * idas novas esperadas (0; ou o bloco sondagem + função da 139); `proxima`: a ida que vem logo depois do bloco.
   */
  for (const comBase of [false, true]) {
    await t.test(`16.3 item 7: inércia fora do regime ${comBase ? 'com' : 'sem'} a 139`, async () => {
      await comTransacao(async (a) => {
        if (comBase) await instalarBase(a);
        const novo = carregarServicos(a, false);
        const antigo = carregarServicos(a, true);
        const bloco = comBase ? 2 : 1;
        const X = await empresaComUnidades(a, 2);
        const [U] = X.unidades;
        const tu = await cliente(a, X.empresa, 'Com unidade', '11999990011');
        const tn = await cliente(a, X.empresa, 'Sem unidade', '11999990012');
        const pu = [await pedidoEm(a, X, tu, 100, U), await pedidoEm(a, X, tu, 101, U), await pedidoEm(a, X, tu, 102, U)];
        const pn = [await pedidoEm(a, X, tn, 103, null), await pedidoEm(a, X, tn, 104, null)];
        const su = await sessaoDe(a, X.empresa, tu);
        const sn = await sessaoDe(a, X.empresa, tn);
        const medidas: string[] = [];
        let n = 0;
        const normalizar = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) =>
          typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x) ? 'instante' : x));
        const rodar = async (s: Servicos, chamada: (s: Servicos, tx: DbExecutor) => Promise<unknown>) => {
          const { tx, sql } = contado(a);
          try { return { r: { ok: normalizar(await chamada(s, tx)) }, sql }; } catch (e) { return { r: { erro: erroDe(e) }, sql }; }
        };
        const comparar = async (caso: string, chamada: (s: Servicos, tx: DbExecutor) => Promise<unknown>, extra: boolean, proxima?: RegExp) => {
          const sp = `inercia_${++n}`;
          await a.query(`SAVEPOINT ${sp}`);
          const velho = await rodar(antigo, chamada);
          await a.query(`ROLLBACK TO SAVEPOINT ${sp}`);
          const bruto = await rodar(novo, chamada);
          const atual = { r: bruto.r, sql: bruto.sql.map(semContaDeTabela) };
          await a.query(`RELEASE SAVEPOINT ${sp}`);
          assert.deepEqual(atual.r, velho.r, `${caso}: resposta`);
          const k = extra ? bloco : 0;
          assert.equal(atual.sql.length, velho.sql.length + k, `${caso}: idas ${velho.sql.length} → ${atual.sql.length}`);
          let i = 0;
          while (i < velho.sql.length && atual.sql[i] === velho.sql[i]) i++;
          if (k) {
            assert.equal(atual.sql[i], SONDAGEM_AGENDA_UNIDADES, `${caso}: sondagem na posição ${i}`);
            if (bloco === 2) assert.match(atual.sql[i + 1], EM_REGIME, `${caso}: função da 139`);
            if (proxima) assert.match(atual.sql[i + k], proxima, `${caso}: ida seguinte`);
            else assert.equal(i + k, atual.sql.length, `${caso}: bloco no fim`);
          }
          assert.deepEqual(atual.sql.slice(i + k), velho.sql.slice(i), `${caso}: demais idas e ordem`);
          medidas.push(`${caso}: ${velho.sql.length} → ${atual.sql.length}`);
          return atual.r as { ok?: unknown; erro?: unknown };
        };
        const ACEITES = /FROM pre_reserva_aceites a/;
        const TRAVA_DATA = /pg_locks/; // exigirTravaConfiguracao, primeira ida de adquirirLockConfirmacaoAgenda
        const listarCom = (s: SessaoMeuPedido) => (x: Servicos, tx: DbExecutor) => x.meu.listarMeuPedido(tx, X.empresa, s, PEPPER);
        const aceitarCom = (s: SessaoMeuPedido, p: string, dados: { termosVersao: string; versaoOferta: string }) =>
          (x: Servicos, tx: DbExecutor) => x.meu.aceitarOfertaMeuPedido(tx, X.empresa, s, p, dados, PEPPER);
        const pixCom = (s: SessaoMeuPedido, p: string) => (x: Servicos, tx: DbExecutor) => x.meu.pixMeuPedido(tx, X.empresa, s, p, PEPPER);
        const desistirCom = (s: SessaoMeuPedido, p: string) => (x: Servicos, tx: DbExecutor) => x.meu.desistirMeuPedido(tx, X.empresa, s, p, PEPPER);
        const confirmarCom = (p: string, ref: string, valor: number, seq: number, acao?: string) => (x: Servicos, tx: DbExecutor) =>
          x.gestao.confirmarSinal(tx, X.gestor, p, { referencia: ref, valorCentavos: valor, aceiteSequencia: seq, ...(acao ? { acao } : {}) });
        type Item = { id: string; oferta: Oferta };
        const ofertas = async (s: SessaoMeuPedido, caso: string, extra: boolean) =>
          new Map(((await comparar(caso, listarCom(s), extra, ACEITES)).ok as Item[]).map((p) => [p.id, p.oferta]));

        // Listagem com vários pedidos: +bloco uma vez com unidade; 0 sem unidade.
        const ou = await ofertas(su, 'listar 3 pedidos com unidade', true);
        const on = await ofertas(sn, 'listar 2 pedidos sem unidade', false);
        const dadosU = corpoAceite(ou.get(pu[0])!);
        await comparar('aceite com termos antigos', aceitarCom(su, pu[0], { ...dadosU, termosVersao: 'antiga' }), false);
        await comparar('aceite com versão errada', aceitarCom(su, pu[0], { ...dadosU, versaoOferta: 'x' }), true, TRAVA_DATA);
        await comparar('pix sem aceite (unidade)', pixCom(su, pu[0]), false);
        const aceito = (await comparar('aceite com unidade', aceitarCom(su, pu[0], dadosU), true, TRAVA_DATA)).ok as { sequencia: number; sinalCentavos: number };
        assert.equal(aceito.sequencia, 1);
        await comparar('aceite repetido com unidade', aceitarCom(su, pu[0], dadosU), true, TRAVA_DATA);
        const aceitoN = (await comparar('aceite sem unidade', aceitarCom(sn, pn[0], corpoAceite(on.get(pn[0])!)), false)).ok as { sinalCentavos: number };
        await comparar('pix com unidade', pixCom(su, pu[0]), true);
        await comparar('pix sem unidade', pixCom(sn, pn[0]), false);
        await comparar('listar com aceite pendente', listarCom(su), true, ACEITES);
        await comparar('desistência com aceite pendente (unidade)', desistirCom(su, pu[0]), true, /./);
        await comparar('desistência sem unidade', desistirCom(sn, pn[0]), false);
        const ref = 'E1234567820261202000000000000010';
        await comparar('confirmação: aceite mudou', confirmarCom(pu[0], ref, aceito.sinalCentavos, 9), false);
        await comparar('confirmação: valor divergente', confirmarCom(pu[0], ref, aceito.sinalCentavos + 1, 1), false);
        const conf = (await comparar('confirmação com unidade', confirmarCom(pu[0], ref, aceito.sinalCentavos, 1), true, TRAVA_DATA)).ok as { garantiaAte: string; motivo: null };
        assert.ok(conf.garantiaAte && conf.motivo === null);
        await comparar('confirmação repetida', confirmarCom(pu[0], ref, aceito.sinalCentavos, 1), false);
        await comparar('pix depois da garantia', pixCom(su, pu[0]), false);
        await comparar('listar com garantia', listarCom(su), true, ACEITES);
        await comparar('desistência da garantia (unidade)', desistirCom(su, pu[0]), true, /./);
        await comparar('confirmação sem unidade', confirmarCom(pn[0], 'E1234567820261202000000000000011', aceitoN.sinalCentavos, 1), false);
        // Conflito real: bloqueio na unidade, recebido sem garantia, HORARIO_INDISPONIVEL nas duas versões.
        const aceito2 = (await comparar('aceite com unidade 2', aceitarCom(su, pu[1], corpoAceite(ou.get(pu[1])!)), true, TRAVA_DATA)).ok as { sinalCentavos: number };
        await bloquear(a, X.empresa, U, dia(101), X.gestor.usuarioId);
        const sem = (await comparar('confirmação com bloqueio', confirmarCom(pu[1], 'E1234567820261202000000000000012', aceito2.sinalCentavos, 1), true, TRAVA_DATA)).ok;
        assert.deepEqual(sem, { garantiaAte: null, motivo: 'HORARIO_INDISPONIVEL' });
        await comparar('listar com recebimento sem garantia', listarCom(su), true, ACEITES);
        await comparar('desistência depois de recebimento sem garantia', desistirCom(su, pu[1]), true, /./);
        // Piloto desligado: o Pix do aceite continua válido; a oferta e o aceite recusam como hoje.
        const aceito3 = (await comparar('aceite com unidade 3', aceitarCom(su, pu[2], corpoAceite(ou.get(pu[2])!)), true, TRAVA_DATA)).ok as { sequencia: number };
        await a.query('UPDATE pre_reserva_configuracoes SET habilitada=false WHERE empresa_id=$1', [X.empresa]);
        await comparar('listar com piloto desligado', listarCom(su), true, ACEITES);
        const pixDesligado = (await comparar('pix com piloto desligado', pixCom(su, pu[2]), true)).ok as { aceiteSequencia: number };
        assert.equal(pixDesligado.aceiteSequencia, aceito3.sequencia);
        const recusa = await comparar('aceite com piloto desligado', aceitarCom(su, pu[2], corpoAceite(ou.get(pu[2])!)), true);
        assert.equal((recusa.erro as { codigo: string }).codigo, 'PILOTO_DESLIGADO');
        await comparar('listar sem unidade com piloto desligado', listarCom(sn), false);
        console.log(`[u2r-p4 idas ${comBase ? 'com' : 'sem'} a 139] ${medidas.join(' | ')}`);
      });
    });
  }
});
