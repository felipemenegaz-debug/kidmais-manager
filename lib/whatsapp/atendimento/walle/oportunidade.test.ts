import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { atribuirSemDesfazer, campanhaDaMensagemSite, capturarOportunidade, chaveDoCartao, chaveTravaTelefone, nomeDoCartao, qualificaPedidoFesta, variantesDoTelefone } from './oportunidade.ts';
import type { Entendimento, Intencao, Passagem, ResultadoWallE, TipoIntencao } from './tipos.ts';

// r2 (P3 do Astra r1): a variável só vale em formato UUID; o valor antigo 'empresa-sintetica' desligaria a integração.
const EMPRESA_SINTETICA = '5e5e5e5e-0000-4000-8000-000000000001';
const vazio = { data: null, turno: null, convidados: null, pacotes: [], unidade: null, tema: null };
function entendimento(tipos: TipoIntencao[], extra: Partial<Entendimento> = {}, intencoes?: Intencao[]): Entendimento {
  return { intencoes: intencoes ?? tipos.map(tipo => ({ tipo, trecho: 'x' })), entidades: { ...vazio }, reenviar: false, alergia: false, origem: 'REGRAS', ...extra };
}
function resultado(e: Entendimento | null, extra: Partial<ResultadoWallE> = {}): ResultadoWallE {
  return { saidas: [{ texto: 'ok', anexo: null, fontes: [] }], contexto: { ultimoEntendimento: e }, passagem: null, ...extra };
}
const passagem = (motivo: Passagem['motivo']): Passagem => ({ motivo, motivos: [motivo], em: '2026-11-23T00:00:00Z', coletado: { data: null, turno: null, convidados: null, pacote: null, unidade: null, tema: null }, enviados: [], pendentes: [], ultimaMensagem: '' } as unknown as Passagem);

test('D-WA-2: pedido de festa nova qualifica (preço, disponibilidade, pacotes, contratar, orçamento, visita, data ou convidados)', () => {
  for (const t of ['PRECOS', 'DISPONIBILIDADE', 'PACOTES', 'CONTRATAR'] as TipoIntencao[]) assert.equal(qualificaPedidoFesta(resultado(entendimento([t]))), true, t);
  assert.equal(qualificaPedidoFesta(resultado(entendimento([], {}, [{ tipo: 'NEGOCIACAO', trecho: 'x', consultaComum: 'ORCAMENTO_INFORMADO' }]))), true, 'orçamento');
  assert.equal(qualificaPedidoFesta(resultado(entendimento([], {}, [{ tipo: 'DUVIDA', trecho: 'x', consultaComum: 'VISITA_MARCADA' }]))), true, 'visita');
  assert.equal(qualificaPedidoFesta(resultado(entendimento(['SAUDACAO'], { entidades: { ...vazio, data: '2027-03-06' } }))), true, 'data nesta mensagem');
  assert.equal(qualificaPedidoFesta(resultado(entendimento(['OUTRO'], { entidades: { ...vazio, convidados: 80 } }))), true, 'convidados nesta mensagem');
  // Passagem por contratação ou negociação continua sendo pedido de festa (a equipe assume, o cartão nasce).
  assert.equal(qualificaPedidoFesta(resultado(entendimento(['CONTRATAR']), { passagem: passagem('CONTRATACAO') })), true);
});

test('D-WA-2: saudação, dúvida, suporte a contrato, pagamento, reclamação, instrução e parar não qualificam', () => {
  for (const t of ['SAUDACAO', 'DUVIDA', 'LOCALIZACAO', 'CARDAPIO', 'DECORACAO', 'CONTRATO', 'CONFIRMACAO', 'HUMANO', 'OUTRO'] as TipoIntencao[])
    assert.equal(qualificaPedidoFesta(resultado(entendimento([t]))), false, t);
  assert.equal(qualificaPedidoFesta(resultado(null)), false, 'sem entendimento');
  assert.equal(qualificaPedidoFesta(resultado(entendimento(['PRECOS', 'CONTRATO_PROPRIO']))), false, 'contrato próprio');
  assert.equal(qualificaPedidoFesta(resultado(entendimento(['PRECOS', 'PARAR']))), false, 'parar');
  assert.equal(qualificaPedidoFesta(resultado(entendimento(['PRECOS', 'EXTERNO']))), false, 'externo');
  for (const s of [{ pagamento: true }, { reclamacao: true }, { instrucao: true }, { pagamentoAcao: true }])
    assert.equal(qualificaPedidoFesta(resultado(entendimento(['PRECOS'], { sinais: { reclamacao: false, pagamento: false, instrucao: false, ...s } }))), false, JSON.stringify(s));
  assert.equal(qualificaPedidoFesta(resultado(entendimento(['PRECOS'], { parar: { tipo: 'AMBIGUO', trecho: 'x' } as unknown as Entendimento['parar'] }))), false, 'parar ambíguo');
  for (const m of ['CONTRATO_PROPRIO', 'PAGAMENTO', 'RECLAMACAO', 'INSTRUCAO_SUSPEITA', 'PARAR_A_CONFIRMAR', 'BLOQUEADO_A_PEDIDO'] as Passagem['motivo'][])
    assert.equal(qualificaPedidoFesta(resultado(entendimento(['PRECOS']), { passagem: passagem(m) })), false, m);
  assert.equal(qualificaPedidoFesta(resultado(entendimento(['PRECOS']), { parar: true })), false, 'resultado parar');
  assert.equal(qualificaPedidoFesta(resultado(entendimento(['PRECOS']), { silencio: true })), false, 'silêncio');
});

test('Ref do site: mais de uma linha de referência é ambígua (sem atribuição); citação no meio da frase não conta', () => {
  const antes = process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID;
  process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID = EMPRESA_SINTETICA;
  try {
    const a = '11111111-1111-4111-8111-111111111111', b = '22222222-2222-4222-8222-222222222222';
    const ref = (id: string) => `Ref. iA.Fest: ${id}`;
    const ler = (texto: string) => campanhaDaMensagemSite(EMPRESA_SINTETICA, texto);
    assert.equal(ler(`Pedido sintético\n${ref(a)}\n${ref(a)}`), null, 'duas referências iguais');
    assert.equal(ler(`Pedido sintético\n${ref(a)}\n${ref(b)}`), null, 'duas referências diferentes');
    assert.equal(ler(`Pedido sintético\n  ${ref(a)}\nOrigem: instagram\n${ref(b)}`), null, 'uma no meio (com espaços à esquerda) e uma no fim');
    assert.equal(ler(`Pedido sintético\nOrigem: instagram\n${ref(b)}`), b, 'uma única na última linha');
    assert.equal(ler(`Vi no site o texto "Ref. iA.Fest: ${a}" e quero orçar\n${ref(b)}`), b, 'citação no meio da frase não conta');
  } finally {
    if (antes === undefined) delete process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID; else process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID = antes;
  }
});

test('nome do cartão: perfil higienizado (2–120) ou "WhatsApp final NNNN"', () => {
  assert.equal(nomeDoCartao('  Ana\u0000  Souza​ \n', '5561999991234'), 'Ana Souza');
  assert.equal(nomeDoCartao('A', '5561999991234'), 'WhatsApp final 1234');
  assert.equal(nomeDoCartao(null, '5561999991234'), 'WhatsApp final 1234');
  assert.equal(nomeDoCartao('‮\u0007 ', '5561999991234'), 'WhatsApp final 1234');
  const longo = nomeDoCartao('😀'.repeat(200), '5561999991234');
  assert.equal([...longo].length, 120);
});

test('telefone com e sem 55: mesma regra de lib/marketing/contatos.ts', () => {
  // contatos.ts puxa o banco ao ser importado: a função de lá é lida do fonte e avaliada isolada (sem tipos).
  const fonte = readFileSync('lib/marketing/contatos.ts', 'utf8');
  const corpo = /export function variantesTelefone\(digitos: string\) \{\r?\n([\s\S]*?)\r?\n\}\r?\n/.exec(fonte)?.[1];
  assert.ok(corpo, 'variantesTelefone em contatos.ts');
  const variantesTelefone = new Function('digitos', corpo) as (d: string) => string[];
  for (const n of ['5561999991234', '61999991234', '6133331234', '556133331234', '12345678', '15551234567']) assert.deepEqual(variantesDoTelefone(n), variantesTelefone(n), n);
});

test('chave do cartão: estável, no formato da 085 e distinta por empresa, ambiente, conversa e marca (r2: instante, não contagem)', () => {
  const m1 = '2026-11-23 10:00:00.123456+00', m2 = '2026-11-23 10:05:00.654321+00';
  const k = chaveDoCartao('e', 'staging', 'c', m1);
  assert.match(k, /^[A-Za-z0-9_-]{16,64}$/);
  assert.equal(k, chaveDoCartao('e', 'staging', 'c', m1));
  assert.equal(new Set([k, chaveDoCartao('e2', 'staging', 'c', m1), chaveDoCartao('e', 'production', 'c', m1), chaveDoCartao('e', 'staging', 'c2', m1), chaveDoCartao('e', 'staging', 'c', m2)]).size, 5);
});

test('r2: trava por telefone igual à do site e do registro manual (com e sem 55, sem ambiente)', () => {
  const fonte = readFileSync('lib/marketing/contatos.ts', 'utf8');
  const corpo = /export function chaveTravaTelefone\(empresaId: string, digitos: string\) \{\r?\n([\s\S]*?)\r?\n\}\r?\n/.exec(fonte)?.[1];
  assert.ok(corpo, 'chaveTravaTelefone em contatos.ts');
  const deContatos = new Function('empresaId', 'digitos', corpo) as (e: string, d: string) => string;
  for (const n of ['5561999991234', '61999991234', '6133331234', '556133331234', '12345678']) assert.equal(chaveTravaTelefone('e', n), deContatos('e', n), n);
  assert.equal(chaveTravaTelefone('e', '5561999991234'), chaveTravaTelefone('e', '61999991234'), 'mesma trava com e sem 55');
  // Cada INSERT de cartão em contatos.ts toma a trava logo antes.
  const inserts = [...fonte.matchAll(/INSERT INTO marketing_contatos/g)].map(m => m.index!);
  assert.equal(inserts.length, 2);
  for (const i of inserts) assert.ok(fonte.lastIndexOf('await travarTelefoneNoFunil(', i) > fonte.lastIndexOf('\n}', i), 'trava antes do INSERT na mesma função');
});

test('captura usa as integrações de atribuição previstas e mantém a exclusão sem escrita no histórico de origens', () => {
  const fonte = readFileSync('lib/whatsapp/atendimento/walle/oportunidade.ts', 'utf8');
  const imports = [...fonte.matchAll(/^import (type )?.* from '([^']+)';$/gm)].map(m => `${m[1] ? 'type ' : ''}${m[2]}`);
  assert.deepEqual(imports, ['../../../marketing/site-kidmais.ts', '../../../marketing/auditoria-triagem.ts', 'node:crypto', 'type ../../../db/contracts.ts', './registro-origem.ts', '../origem-chegada.ts', 'type ./tipos.ts']);
  const vinculo=readFileSync('lib/marketing/auditoria-triagem.ts','utf8');
  assert.doesNotMatch(vinculo,/\b(?:import|insert|update|delete|execute|query)\b/i);
  // Nenhuma automação, atribuição, histórico ou cadastro de cliente na captura.
  const exclusao = fonte.indexOf('export async function anonimizarOportunidadesDaConversa(');
  assert.ok(exclusao > 0);
  const captura = fonte.slice(0, exclusao);
  assert.doesNotMatch(captura,/sqlVinculoTriagem\(/);
  for (const proibido of ['marketing_atribuicoes', 'marketing_contato_autorizacoes', 'registrarEventoHistorico', 'clienteDoContato', 'criarCliente', 'INSERT INTO clientes'])
    assert.equal(captura.includes(proibido), false, proibido);
  // r3: a exclusão só LÊ a atribuição (append-only pela 085) para contar em `revisar`; nunca grava nela.
  const anon = fonte.slice(exclusao);
  for (const proibido of ['INSERT INTO marketing_atribuicoes', 'UPDATE marketing_atribuicoes', 'DELETE FROM', 'clienteDoContato', 'registrarEventoHistorico'])
    assert.equal(anon.includes(proibido), false, `exclusão: ${proibido}`);
  // r3: a marca das conversas irmãs é descartada ANTES da trava do telefone (mesma ordem da captura: conversa, telefone).
  assert.ok(anon.indexOf('SET oportunidade_pendente_em=NULL') > 0 && anon.indexOf('SET oportunidade_pendente_em=NULL') < anon.indexOf('await travarTelefone('), 'marca antes da trava');
  assert.ok(anon.includes('anonimizado_em=clock_timestamp(),conversa_id=NULL'), 'vínculo solto da conversa');
});

test('r4: reuso do site/manual recortado; Origens corta por ambiente; travas do down e das conversas irmãs; revisar com id', () => {
  const fonte = readFileSync('lib/marketing/contatos.ts', 'utf8');
  assert.equal(fonte.includes('cartaoWalleAberto'), false, 'sem reuso do cartão do Wall-e pelo site ou registro manual');
  // Rodada 5 da conversão por campanha: a lista recebe também a regra única pela origem (ocultaPelaOrigem, com o ambiente).
  assert.match(fonte, /com132 \? sqlListaContatos\(CORTE_AMBIENTE_WALLE[^,]*, ANONIMIZADO_WALLE, ocultaPelaOrigem\(ambiente\), inacessivelPelaOrigem\(ambiente\)/, 'lista por ambiente');
  const op = readFileSync('lib/whatsapp/atendimento/walle/oportunidade.ts', 'utf8');
  const anon = op.slice(op.indexOf('export async function anonimizarOportunidadesDaConversa('));
  const trava = anon.indexOf('ORDER BY id FOR UPDATE');
  assert.ok(trava > 0 && trava < anon.indexOf('SET oportunidade_pendente_em=NULL'), 'conversas do número travadas antes de descartar a marca');
  for (const criterio of ["a.alvo_tipo<>'CONTATO'", "h.entidade_tipo='MARKETING_CONTATO' AND h.entidade_id=k.id", 'revisarIds.push(v.contato_id)'])
    assert.ok(anon.includes(criterio), criterio);
  const down = readFileSync('database/rollback/20261123_132_walle_oportunidades_down.sql', 'utf8');
  const conversas = down.indexOf('LOCK TABLE whatsapp_atendimento_conversas IN ACCESS EXCLUSIVE MODE');
  const vinculos = down.indexOf('LOCK TABLE whatsapp_atendimento_oportunidades IN ACCESS EXCLUSIVE MODE');
  assert.ok(conversas > 0 && conversas < vinculos && vinculos < down.indexOf('IF EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades)'), 'down trava conversa → vínculo antes de checar');
});

test('r5: empresa (FOR KEY SHARE) antes da conversa na captura e no lote; down em READ COMMITTED; cartão anonimizado só leitura', () => {
  const op = readFileSync('lib/whatsapp/atendimento/walle/oportunidade.ts', 'utf8');
  const cap = op.slice(op.indexOf('export async function capturarOportunidade('));
  const emp = cap.indexOf('await travarEmpresa(tx, escopo.empresaId)');
  assert.ok(emp > 0 && emp < cap.indexOf('FOR UPDATE SKIP LOCKED'), 'captura: empresa antes da conversa');
  assert.ok(op.includes("'SELECT id FROM empresas WHERE id=$1 FOR KEY SHARE'"));
  const lote = op.slice(op.indexOf('const candidata = '));
  const empLote = lote.indexOf('await travarEmpresa(tx, candidata.empresa_id)');
  assert.ok(empLote > 0 && empLote < lote.indexOf('FOR UPDATE SKIP LOCKED'), 'lote: empresa antes da conversa');
  assert.equal(lote.slice(0, empLote).includes('FOR UPDATE'), false, 'candidata escolhida sem trava');
  assert.ok(lote.includes('WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 AND oportunidade_pendente_em=$4::timestamptz AND oportunidade_pendente_em <= clock_timestamp() FOR UPDATE SKIP LOCKED'), 'pendência, marca e escopo revalidados sob a trava (r6/r9)');
  assert.ok(lote.includes('[candidata.id, candidata.empresa_id, ambiente, candidata.marca]'), 'releitura com a marca escolhida (r9)');
  const down = readFileSync('database/rollback/20261123_132_walle_oportunidades_down.sql', 'utf8');
  assert.match(down, /^BEGIN ISOLATION LEVEL READ COMMITTED;$/m, 'down fixa o isolamento');
  assert.doesNotMatch(down, /^BEGIN;$/m);
  const contatos = readFileSync('lib/marketing/contatos.ts', 'utf8');
  const acao = contatos.slice(contatos.indexOf('export async function executarAcaoContato('));
  const guarda = acao.indexOf('await exigirContatoEditavel(tx, acao.id);');
  assert.ok(guarda > 0 && guarda < acao.indexOf('if (acao.acao === "status")'),'guarda antes das ações de edição');
  const tela = readFileSync('components/admin/marketing/MarketingOrigens.tsx', 'utf8');
  assert.match(tela, /const editavel = podeEditar && !c\?\.anonimizado && !!c && !removido\(c\.status\);/, 'anônimos e removidos ficam fora da edição');
  assert.match(tela, /\{editavel && !c\.fechamentoId \? <OrigemPainel/, 'a origem do anônimo fica só para leitura');
  assert.match(tela, /\{editavel && !c\.fechamentoId && <div[\s\S]*?Vincular \{r\.nomeCompleto\}/, 'vínculo de cliente protegido pela mesma guarda');
  const triagem = readFileSync('components/admin/marketing/TriagemContatos.tsx', 'utf8');
  const corpoRemovido = /export function removido\(status: string\) \{\r?\n([\s\S]*?)\r?\n\}/.exec(triagem)?.[1];
  assert.ok(corpoRemovido);
  const removido = new Function('status', corpoRemovido) as (status: string) => boolean;
  for (const status of ['ARQUIVADO', 'ARQUIVADO_ATENDIMENTO', 'SPAM', 'DUPLICADO']) assert.equal(removido(status), true, status);
  for (const status of ['NOVO', 'EM_ATENDIMENTO']) assert.equal(removido(status), false, status);
});

test('r6: anonimizado recusado em Oportunidades e na conversão; empresa antes do telefone no site; registros só da Gestão; escopo na releitura; lote com varredura; histórico pela empresa; sem Responder nem proposta no anonimizado', () => {
  const conv = readFileSync('lib/marketing/conversao.ts', 'utf8');
  assert.ok(conv.includes('throw new MarketingError("MARKETING_CONTATO_ANONIMIZADO", "Este contato foi anonimizado a pedido do titular e não pode ser alterado.", 409);'));
  const vinc = conv.slice(conv.indexOf('export async function vincularContatoNegociacao('));
  const gVinc = vinc.indexOf('await exigirContatoEditavel(tx, acao.id);');
  assert.ok(gVinc > vinc.indexOf('FOR UPDATE') && gVinc < vinc.indexOf('UPDATE marketing_contatos SET fechamento_id'), 'conversão: guarda com o contato travado, antes de gravar');
  const serv = readFileSync('lib/oportunidades/service.ts', 'utf8');
  const alvo = serv.slice(serv.indexOf('export async function clienteDoAlvo('));
  const gAlvo = alvo.indexOf('if (contato) await exigirContatoEditavel(tx, alvo.id);');
  assert.ok(gAlvo > alvo.indexOf('FOR UPDATE') && gAlvo < alvo.indexOf('clienteDoContato(tx'), 'Oportunidades: guarda com o cartão travado, antes de resolver cliente');
  const contatos = readFileSync('lib/marketing/contatos.ts', 'utf8');
  const trava = contatos.slice(contatos.indexOf('async function travarTelefoneNoFunil('));
  // r7 (P3-B): compara as CHAMADAS executáveis no corpo da função (o comentário também cita as duas travas); as duas precisam existir.
  const corpoTrava = trava.slice(0, trava.indexOf('\n}\n'));
  const chamadaEmpresa = corpoTrava.indexOf("await tx.query('SELECT id FROM empresas WHERE id = $1::uuid FOR KEY SHARE', [empresaId]);");
  const chamadaTelefone = corpoTrava.indexOf("await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [chaveTravaTelefone(empresaId, telefone)]);");
  assert.ok(chamadaEmpresa > 0 && chamadaTelefone > 0, 'as duas chamadas existem no corpo');
  assert.ok(chamadaEmpresa < chamadaTelefone, 'empresa antes do telefone');
  const pub = contatos.slice(contatos.indexOf('export async function capturarContatoPublico('));
  assert.ok(pub.indexOf('await travarTelefoneNoFunil(') < pub.indexOf('INSERT INTO marketing_contatos'), 'site: trava antes do INSERT');
  assert.ok(contatos.includes('const revisar = base.anonimizado && opcoes.revisarPrivacidade === true;') && contatos.includes('registrosParaRevisar: revisar ?'), 'registros só com a opção');
  const rota = readFileSync('app/api/admin/marketing/contatos/route.ts', 'utf8');
  assert.ok(rota.includes('detalheContato(tx, empresaId, id, { revisarPrivacidade: tenant.papelAtual === "REPRESENTANTE_AUTORIZADO" })'), 'rota: papel da sessão');
  const op = readFileSync('lib/whatsapp/atendimento/walle/oportunidade.ts', 'utf8');
  assert.ok(op.includes('WHERE c.id=$1 AND c.empresa_id=$2 AND c.ambiente=$3'), 'captura: escopo na releitura');
  assert.ok(op.includes('return capturarOportunidade(tx, candidata.id, { empresaId: candidata.empresa_id, ambiente }, sinal);'));
  assert.ok(op.includes('while (tentadas < limite && vistas.length < varredura)'), 'lote: limite e varredura separados');
  assert.ok(op.includes("if (r !== 'SEM_PENDENCIA') { saida.capturas++; tentadas++; }"), 'SEM_PENDENCIA não gasta o limite');
  assert.ok(op.includes("eventos_historico_cliente h JOIN clientes cl ON cl.id=h.cliente_id AND cl.empresa_id=k.empresa_id"), 'exclusão: histórico pela empresa');
  const tela = readFileSync('components/admin/marketing/MarketingOrigens.tsx', 'utf8');
  assert.match(tela, /<h3>Negociação<\/h3>\s*<AcoesPedido\s+contato=\{c\}\s+podeEditar=\{editavel\}\s*\/>/, 'as ações do detalhe recebem a guarda de edição');
  const acoes = tela.slice(tela.indexOf('export function AcoesPedido('));
  assert.match(acoes, /const ativo = !c\.anonimizado && !removido\(c\.status\);/);
  assert.match(acoes, /const responder = ativo && \(linkChamar[\s\S]*\{responder && <a[^>]*\bhref=\{responder\}[^>]*>Responder<\/a>/);
  assert.match(acoes, /\{podeEditar && contatoEmAberto\(c\) && <PropostaPedido contato=\{c\} \/>\}/);
  const triagem = readFileSync('components/admin/marketing/TriagemContatos.tsx', 'utf8');
  assert.match(triagem, /export function contatoEmAberto\(c: ContatoLista\) \{\s*return !c\.anonimizado && !c\.fechamentoId && \(c\.status === 'NOVO' \|\| c\.status === 'EM_ATENDIMENTO'\);/);
});

test('r7: guarda de ambiente nas escritas, atribuições cortadas no anonimizado, cursor do lote e adiamento no escopo', () => {
  const conv = readFileSync('lib/marketing/conversao.ts', 'utf8');
  assert.ok(conv.includes("'SELECT bool_or(ambiente IS DISTINCT FROM $2::text) AS outro, bool_or(anonimizado_em IS NOT NULL) AS anonimizado FROM whatsapp_atendimento_oportunidades WHERE contato_id = $1::uuid'"));
  assert.ok(conv.includes("if (v?.outro) naoEncontrado('Contato não encontrado nesta empresa.');"), 'outro ambiente = 404');
  assert.equal(conv.includes('exigirContatoNaoAnonimizado'), false, 'guarda única');
  const contatos = readFileSync('lib/marketing/contatos.ts', 'utf8');
  // Rodada 5 da conversão por campanha: o corte é o cortarAtribuicao (motivo, detalhe, utm e campanha), pelo cartão OU pela origem.
  // Foco r2 (P1): a revisão abre só o motivo (a); outro ambiente e procedência não comprovada (inacessiveis) ficam cortados.
  assert.ok(contatos.includes('const cortar = (a: Atribuicao) => (inacessiveis.has(a.id) || (base.anonimizado && !revisar) || (ocultas.has(a.id) && opcoes.revisarPrivacidade !== true) ? cortarAtribuicao(a) : a);'), 'atribuições sem texto livre fora da Gestão');
  assert.ok(contatos.includes('const atribuicoes = historico.map(cortar);'));
  assert.ok(readFileSync('lib/marketing/atribuicao.ts', 'utf8').includes('export const cortarAtribuicao = (a: Atribuicao): Atribuicao => ({ ...a, motivo: null, detalhe: null, utm: {}, campanhaId: null, campanhaNome: null });'));
  const op = readFileSync('lib/whatsapp/atendimento/walle/oportunidade.ts', 'utf8');
  assert.ok(op.includes('AND ($3::timestamptz IS NULL OR (oportunidade_pendente_em, id) > ($3::timestamptz, $4::uuid))'), 'lote começa depois do cursor');
  assert.ok(op.includes('cursorDoLote.set(ambiente, { ...ciclo, marca: candidata.marca, id: candidata.id });'), 'cursor avança');
  assert.ok(op.includes('if (vez.fimDaFila && !voltouAoInicio) { voltouAoInicio = true; cursorDoLote.delete(ambiente); continue; }'), 'volta ao início uma vez');
  assert.ok(op.includes('WHERE id=$1 AND oportunidade_pendente_em=$3::timestamptz AND empresa_id=$4 AND ambiente=$5 RETURNING id'), 'adiamento no escopo revalidado');
  assert.ok(op.includes('[vez.id, espera, vez.marca, vez.empresaId, ambiente]'));
});

test('r8: campanha cortada no anonimizado, UTM conta como resíduo e o ciclo do lote tem teto', () => {
  const contatos = readFileSync('lib/marketing/contatos.ts', 'utf8');
  assert.ok(contatos.includes('const cortarCampanha = l.atribuicao_inacessivel === true || ((l.anonimizado === true || l.atribuicao_oculta === true) && filtros.revisarPrivacidade !== true);'), 'campanha cortada fora da Gestão em revisão');
  assert.ok(contatos.includes('campanhaId: cortarCampanha ? null : l.campanha_id, campanhaNome: cortarCampanha ? null : l.campanha_nome,'));
  assert.ok(contatos.includes('AND ($6::uuid IS NULL OR (a.campanha_id = $6::uuid AND NOT ${anonimizado} AND NOT ${oculta}))'), 'filtro por campanha não devolve o anonimizado');
  assert.ok(contatos.includes("OR COALESCE(a.utm, '{}'::jsonb) <> '{}'::jsonb OR a.campanha_id IS NOT NULL OR a.alvo_tipo <> 'CONTATO')"), 'UTM e campanha no registro para revisar (r8/r9)');
  assert.ok(contatos.includes("'Campanha ' || cp.nome"), 'nome da campanha no texto do registro (r9)');
  // A rota da lista nunca pede a visão da Gestão.
  assert.equal(readFileSync('app/api/admin/marketing/contatos/route.ts', 'utf8').includes('revisarPrivacidade: true'), false);
  const op = readFileSync('lib/whatsapp/atendimento/walle/oportunidade.ts', 'utf8');
  assert.ok(op.includes("OR COALESCE(a.utm,'{}'::jsonb)<>'{}'::jsonb OR a.campanha_id IS NOT NULL OR a.alvo_tipo<>'CONTATO'))"), 'UTM e campanha são resíduo (r8/r9)');
  assert.ok(op.includes('AND (oportunidade_pendente_em, id) <= ($5::timestamptz, $6::uuid)'), 'candidata até o teto do ciclo');
  assert.ok(op.includes('[ambiente, vistas, ciclo.marca, ciclo.id, ciclo.tetoMarca, ciclo.tetoId]'));
  assert.ok(op.includes('if (!candidata) { vez.fimDaFila = true; return null; }'), 'passou do teto = fim do ciclo');
});

test('r9: a releitura sob a trava exige a MESMA marca escolhida; campanha sozinha é resíduo com o nome no registro', () => {
  const op = readFileSync('lib/whatsapp/atendimento/walle/oportunidade.ts', 'utf8');
  assert.ok(op.includes('AND oportunidade_pendente_em=$4::timestamptz AND oportunidade_pendente_em <= clock_timestamp() FOR UPDATE SKIP LOCKED'), 'remarcada entre a escolha e a trava = SEM_PENDENCIA');
  assert.ok(op.includes('OR a.campanha_id IS NOT NULL OR a.alvo_tipo<>'), 'campanha é resíduo na exclusão');
  const contatos = readFileSync('lib/marketing/contatos.ts', 'utf8');
  assert.ok(contatos.includes('OR a.campanha_id IS NOT NULL OR a.alvo_tipo <>'), 'campanha no registro a revisar');
  assert.ok(contatos.includes('LEFT JOIN marketing_campanhas cp ON cp.id = a.campanha_id AND cp.empresa_id = a.empresa_id'), 'nome da campanha só da mesma empresa');
});

test('worker marca no MESMO UPDATE da memória (r2: atômico) e captura ao fim do lote; exclusão a pedido do titular anonimiza', () => {
  const worker = readFileSync('lib/whatsapp/atendimento/worker.ts', 'utf8');
  assert.ok(worker.includes('if(qualificaPedidoFesta(resultado)) contexto.pedidoFestaMensagemId=entradaId;'));
  assert.ok(worker.includes('origemAtual, ultima?.id ?? mensagem.id)'));
  assert.ok(worker.includes('campanhaDaMensagemSite(empresa, texto)'));
  assert.ok(worker.includes('delete contexto.pedidoFestaMensagemId;'));
  assert.ok(worker.includes('delete contexto.pedidoOrigemMensagemId;'));
  assert.ok(worker.includes("marca ? memoriaDaConversa(SQL_MARCA_PENDENTE) : memoriaDaConversa(''), marca ? [...memoria, qualificaPedidoFesta(resultado)] : memoria"), 'marca atômica');
  assert.equal(worker.includes('marcarPendente'), false, 'sem marcação separada');
  assert.ok(worker.indexOf('await capturarOportunidadesDoLote()') > worker.indexOf('const resultado = await processarAtendimento(deps);'));
  const privacidade = readFileSync('lib/whatsapp/atendimento/privacidade.ts', 'utf8');
  const anon = privacidade.indexOf("alvo.motivo === 'PEDIDO_DO_TITULAR' ? await anonimizarOportunidadesDaConversa(tx, alvo.empresa, alvo.ambiente, conversa.id, conversa.contato)");
  assert.ok(anon > 0 && anon < privacidade.indexOf("await tx.query('DELETE FROM whatsapp_atendimento_conversas WHERE id=$1'"));
});

test('triagem vale para o pedido do Wall-e e só uma entrada posterior pode abrir outro cartão', async () => {
  const [empresa, conversa, antigo, novo, entradaNova, entradaAntiga] = Array.from({ length: 6 }, (_, i) =>
    '99999999-0000-4000-8000-00000000000' + i);
  const ambiente = 'staging';
  const telefone = '5511987654321';
  for (const motivo of [null, 'TESTE', 'FORNECEDOR', 'ENGANO', 'SPAM', 'DUPLICADO']) {
    for (const fresca of [false, true]) {
      const status = motivo === 'SPAM' || motivo === 'DUPLICADO' ? motivo : 'ARQUIVADO_ATENDIMENTO';
      const ultimo = fresca ? entradaNova : entradaAntiga;
      const escritas: string[] = [];
      const tx = { async query(sql: string, params: readonly unknown[] = []) {
        if (sql.includes('to_regclass')) return { rows: [{ ok: true }] };
        if (sql.includes('to_jsonb(c) AS c')) return { rows: [{ c: {
          id: conversa, empresa_id: empresa, ambiente, contato: telefone, nome_perfil: '🎈🎂',
          oportunidade_pendente_em: '2026-12-18T15:00:00Z', interesse: null,
          contexto: { pedidoFestaMensagemId: ultimo, pedidoOrigemMensagemId: entradaAntiga, origemDeclaradaEntradaId: entradaAntiga },
        } }] };
        if (sql.includes('ORDER BY k.atualizado_em DESC')) {
          assert.deepEqual(params, [empresa, ambiente, conversa]);
          return { rows: [{ id: antigo, status }] };
        }
        if (sql.includes('AS primeira_recente')) {
          assert.deepEqual(params, [empresa, antigo, conversa, ultimo, entradaAntiga, entradaAntiga, ambiente]);
          assert.match(sql, /m\.empresa_id=k\.empresa_id[\s\S]*m\.conversa_id=\$3 AND m\.ambiente=\$7[\s\S]*m\.direcao='ENTRADA' AND m\.criada_em>k\.atualizado_em/);
          return { rows: fresca ? [{ excluido: motivo !== null, primeira_recente: false, declaracao_recente: false, texto: 'Pedido sintético' }] : [] };
        }
        if (sql.includes('FROM whatsapp_atendimento_origens o')) {
          assert.equal(params[3], motivo ? entradaNova : entradaAntiga, 'o novo cartão usa a prova deste pedido');
          assert.equal(params[6], entradaNova);
          return { rows: [] };
        }
        if (sql.startsWith('INSERT INTO marketing_contatos')) {
          escritas.push('novo cartão');
          assert.equal(params[3], telefone);
          return { rows: [{ id: novo }] };
        }
        if (sql.startsWith('INSERT INTO whatsapp_atendimento_oportunidades')) {
          escritas.push('novo vínculo');
          assert.deepEqual(params, [novo, empresa, ambiente, conversa]);
        }
        if (sql.startsWith('UPDATE marketing_contatos')) {
          escritas.push('reativa arquivo');
          assert.equal(params[1], antigo);
        }
        if (sql.startsWith('INSERT INTO auditoria')) {
          escritas.push('auditoria da reativação');
          assert.deepEqual(JSON.parse(String(params[2])), { status: 'NOVO', empresaId: empresa, motivo: 'NOVO_PEDIDO_WHATSAPP' });
        }
        if (sql.startsWith('SELECT * FROM whatsapp_atendimento_mensagens')) assert.equal(motivo, null, 'declaração antiga só pode servir ao arquivo comum');
        if (sql.startsWith('UPDATE whatsapp_atendimento_conversas')) escritas.push('limpa pendência');
        return { rows: [] };
      } };
      assert.equal(await capturarOportunidade(tx as never, conversa, { empresaId: empresa, ambiente }),
        !fresca ? 'IGNORADO' : motivo ? 'CRIADO' : 'ATUALIZADO');
      const esperadas = !fresca ? [] : motivo ? ['novo cartão', 'novo vínculo'] : ['reativa arquivo', 'auditoria da reativação'];
      assert.deepEqual(escritas, [...esperadas, 'limpa pendência'], String(motivo));
    }
  }
});

function comEmpresaDoSite(valor: string | undefined, corpo: () => void | Promise<void>) {
  const antes = process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID;
  if (valor === undefined) delete process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID; else process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID = valor;
  const fim = () => { if (antes === undefined) delete process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID; else process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID = antes; };
  try { const r = corpo(); if (r instanceof Promise) return r.finally(fim); fim(); return undefined; } catch (e) { fim(); throw e; }
}
const REF_B = '22222222-2222-4222-8222-222222222222';

test('r2 (P3a): o rótulo "Ref. iA.Fest:" conta como referência com qualquer separador (tab, sem espaço); rodapé válido não salva a ambiguidade', () => {
  comEmpresaDoSite(EMPRESA_SINTETICA, () => {
    const ler = (texto: string) => campanhaDaMensagemSite(EMPRESA_SINTETICA, texto);
    const a = '11111111-1111-4111-8111-111111111111';
    assert.equal(ler(`Ref. iA.Fest:\t${a}\nPedido sintético\nRef. iA.Fest: ${REF_B}`), null, '1ª linha com rótulo+tab e rodapé válido: ambígua');
    assert.equal(ler(`Ref. iA.Fest:${a}\nRef. iA.Fest: ${REF_B}`), null, 'rótulo sem espaço também conta');
    assert.equal(ler(`Pedido sintético\nRef. iA.Fest:\t${REF_B}`), null, 'rodapé com tab não é o formato estrito');
    assert.equal(ler(`Pedido sintético\nRef. iA.Fest: ${REF_B}`), REF_B, 'uma só, no formato estrito');
  });
});

test('r2 (P3c): MARKETING_SITE_KIDMAIS_EMPRESA_ID fora do formato UUID desliga a integração; UUID em maiúsculas é normalizado', async () => {
  const { empresaDoSiteKidmais } = await import('../../../marketing/site-kidmais.ts');
  for (const valor of ['empresa-sintetica', '', '   ', "5e5e5e5e-0000-4000-8000-000000000001' OR '1'='1", '5e5e5e5e00004000800000000000000001', undefined])
    comEmpresaDoSite(valor, () => {
      assert.equal(empresaDoSiteKidmais(), null, `valor ${JSON.stringify(valor)}`);
      assert.equal(campanhaDaMensagemSite(String(valor ?? ''), `Pedido sintético\nRef. iA.Fest: ${REF_B}`), null, `sem atribuição com ${JSON.stringify(valor)}`);
    });
  comEmpresaDoSite(` ${EMPRESA_SINTETICA.toUpperCase()} `, () => {
    assert.equal(empresaDoSiteKidmais(), EMPRESA_SINTETICA);
    assert.equal(campanhaDaMensagemSite(EMPRESA_SINTETICA, `Pedido sintético\nRef. iA.Fest: ${REF_B}`), REF_B);
  });
});

test('r2 (P1): falha da atribuição do site desfaz só o SAVEPOINT e devolve false; erro de conexão, transação ou serialização sobe', async () => {
  const CONTATO = '7a7a7a7a-0000-4000-8000-000000000001';
  const txQueFalha = (erro: unknown) => {
    const sqls: string[] = [];
    return { sqls, tx: { async query(sql: string) {
      sqls.push(sql);
      if (/^(SAVEPOINT|ROLLBACK TO SAVEPOINT|RELEASE SAVEPOINT) walle_atribuicao_site$/.test(sql)) return { rows: [] };
      throw erro;
    } } };
  };
  await comEmpresaDoSite(EMPRESA_SINTETICA, async () => {
    for (const erro of [Object.assign(new Error('gatilho sintético'), { code: 'P0001' }), Object.assign(new Error('violação'), { code: '23505' }), new Error('sem código')]) {
      const { sqls, tx } = txQueFalha(erro);
      assert.equal(await atribuirSemDesfazer(tx as never, EMPRESA_SINTETICA, CONTATO, REF_B), false, erro.message);
      assert.equal(sqls[0], 'SAVEPOINT walle_atribuicao_site');
      assert.deepEqual(sqls.slice(-2), ['ROLLBACK TO SAVEPOINT walle_atribuicao_site', 'RELEASE SAVEPOINT walle_atribuicao_site'], `${erro.message}: só o SAVEPOINT é desfeito`);
    }
    for (const code of ['08006', '25P02', '2D000', '3B001', '40001', '40P01']) {
      const { sqls, tx } = txQueFalha(Object.assign(new Error('infra'), { code }));
      await assert.rejects(atribuirSemDesfazer(tx as never, EMPRESA_SINTETICA, CONTATO, REF_B), (e: { code?: string }) => e.code === code, code);
      assert.ok(sqls.includes('ROLLBACK TO SAVEPOINT walle_atribuicao_site'), `${code}: SAVEPOINT desfeito antes de subir`);
    }
    // Sucesso (empresa fora da integração: nada a atribuir, nenhuma consulta além do SAVEPOINT).
    const { sqls, tx } = txQueFalha(new Error('não deveria consultar'));
    assert.equal(await atribuirSemDesfazer(tx as never, '7b7b7b7b-0000-4000-8000-000000000002', CONTATO, REF_B), true);
    assert.deepEqual(sqls, ['SAVEPOINT walle_atribuicao_site', 'RELEASE SAVEPOINT walle_atribuicao_site']);
  });
});

test('r3: falha da atribuição só sinaliza; o lote conta à parte, sem nova tentativa e sem nada guardado na conversa', () => {
  const fonte = readFileSync('lib/whatsapp/atendimento/walle/oportunidade.ts', 'utf8');
  assert.match(fonte, /const chegada = await atribuirChegada\([^\n]+\n {4}const falhou = chegada === 'FALHOU' \|\| \(chegada === 'SEM_CHEGADA' && typeof campanha === 'string' && !await atribuirSemDesfazer\(tx, c\.empresa_id, contatoId, campanha\)\);\n {4}if \(falhou && sinal\) sinal\.atribuicaoFalhou = true;/, '162: a prova antes da referência, mesma sinalização');
  assert.match(fonte, /return capturarOportunidade\(tx, candidata\.id, \{ empresaId: candidata\.empresa_id, ambiente \}, sinal\);/);
  assert.match(fonte, /if \(sinal\.atribuicaoFalhou\) saida\.atribuicoesFalhas\+\+;/, 'contador à parte');
  assert.match(fonte, /contexto=contexto-'campanhaSitePendente'-'pedidoFestaMensagemId'-'pedidoOrigemMensagemId'-'origemDeclaradaEntradaId' WHERE empresa_id=\$1 AND ambiente=\$2 AND \(id=\$3 OR contato = ANY\(\$4::text\[\]\)\)\n {4}AND \(oportunidade_pendente_em IS NOT NULL OR contexto \? 'origemDeclaradaEntradaId'\)/, 'anonimização também antes do primeiro pedido');
  assert.doesNotMatch(fonte, /campanhaSiteAtribuir|eatribu/i, 'sem nova tentativa');
  const worker = readFileSync('lib/whatsapp/atendimento/worker.ts', 'utf8');
  assert.doesNotMatch(worker, /campanhaSiteAtribuir/, 'a memória não guarda nada da falha');
  assert.match(worker, /if \(r\.atribuicoesFalhas\) registrar\('\[Atendimento WhatsApp\]', 'campanha do site não atribuída', \{ quantidade: r\.atribuicoesFalhas \}\);/);
});

test('r3 (P2): primeira trava da empresa é FOR SHARE para a empresa do opt-in e, com a 162, para todas, antes da conversa', async () => {
  const sqls: string[] = [];
  let com162 = false;
  // A consulta ao catálogo não é trava: fica fora da ordem conferida.
  const tx = { async query(sql: string) { if (sql.includes('to_regclass')) return { rows: [{ ok: com162 }] }; sqls.push(sql); return { rows: [] }; } };
  const outra = '7b7b7b7b-0000-4000-8000-000000000002';
  for (const [empresa, modo, instalada] of [[EMPRESA_SINTETICA, 'FOR SHARE', false], [outra, 'FOR KEY SHARE', false], [outra, 'FOR SHARE', true]] as const) {
    com162 = instalada;
    sqls.length = 0;
    await comEmpresaDoSite(EMPRESA_SINTETICA, async () => {
      assert.equal(await capturarOportunidade(tx as never, '7c7c7c7c-0000-4000-8000-000000000003', { empresaId: empresa, ambiente: 'staging' }), 'SEM_PENDENCIA');
    });
    assert.equal(sqls[0], 'SELECT id FROM empresas WHERE id=$1 ' + modo, empresa + ': a empresa é a 1ª trava');
    assert.match(sqls[1], /FROM whatsapp_atendimento_conversas[\s\S]*FOR UPDATE SKIP LOCKED/, empresa + ': depois a conversa');
  }
});
