import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { motivoParaConferir } from '../../../../components/admin/pix-a-confirmar-texto.ts';
import { criarUltimaLeitura, estadoPorParcela, pixProntoNaParcela } from '../../../../components/admin/pix-a-confirmar-estado.ts';
import { carregarModulo } from '../../../acessos/teste-carregador.ts';
import { MOTIVOS_AREA_FAMILIA_INDISPONIVEL } from '../../../log/eventos.ts';
import { MENSAGENS_RECUSA } from './mensagens.ts';
import type * as Familia from './familia.ts';

/**
 * C2 (21/12/2026): rotas e telas do Pix das parcelas pela conta do Asaas do buffet. Sem banco: forma das respostas,
 * mensagens e regras das telas. As regras com banco estão em baixa-pix.postgres.test.ts.
 */
const ler = (f: string) => readFileSync(f, 'utf8');

const FAMILIA = carregarModulo('lib/pagamentos/pix/parcela/familia.ts', {
  'pagamentos/pix/parcela/banco': {}, 'pagamentos/pix/parcela/conexao': {}, 'pagamentos/pix/parcela/elegibilidade': {},
}) as unknown as typeof Familia;
const { MENSAGENS_EMISSAO_FAMILIA } = FAMILIA;

test('estado da conexão: nunca lê nem devolve a credencial cifrada', () => {
  const conexao = ler('lib/pagamentos/pix/parcela/conexao.ts');
  const i = conexao.indexOf('export async function estadoConexaoPix(');
  assert.ok(i >= 0);
  const corpo = conexao.slice(i, conexao.indexOf('\n}\n', i));
  assert.doesNotMatch(corpo, /COLUNAS_CONEXAO|conexaoAtiva\(|credencial/i, 'o estado da tela não toca na credencial');
  const rota = ler('app/api/admin/configuracoes/pix/provedor/route.ts');
  assert.match(rota, /exigirApiAdminCrmDisponivel\(request\)/);
  assert.match(rota, /estadoConexaoPix\(/);
  // A resposta do conectar não devolve código, token nem endereço do aviso (o webhook fica fora da C2).
  const semComentarios = rota.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(semComentarios, /webhook|token\s*:|codigo\s*:/i);
  assert.match(semComentarios, /conectada: true, ambiente/);
  assert.doesNotMatch(rota, /console\./);
});

test('rota Pix a confirmar: clique com token da sessão; recusa vira mensagem curta, nunca o motivo cru', () => {
  const rota = ler('app/api/admin/financeiro/pix-a-confirmar/route.ts');
  assert.match(rota, /exigirApiAdminCrmDisponivel\(request\)/);
  assert.match(rota, /confirmarRecebimentoPix\(/);
  assert.match(rota, /jaConferi\(/);
  assert.match(rota, /token: tokenAdmin\(request\)/);
  assert.match(rota, /MENSAGENS_RECUSA\[/);
  assert.doesNotMatch(rota, /empresaId/, 'a empresa vem só da sessão');
});

test('mensagens de recusa: cobrem todos os motivos e as de diferença pedem nova conferência', () => {
  const motivos = ['INDISPONIVEL', 'NAO_ENCONTRADA', 'JA_RESOLVIDA', 'REVISAO_MUDOU', 'NAO_PRONTO', 'NAO_CONFERIR', 'OBSERVACAO_DIFERENTE',
    'COBRANCA_MUDOU', 'AVISO_NOVO', 'AVISO_PENDENTE', 'OUTRA_LINHA_ABERTA', 'PARCELA_MUDOU', 'SALDO_MUDOU', 'CREDITO_JA_REGISTRADO', 'ASSINATURA_NECESSARIA'];
  assert.deepEqual(Object.keys(MENSAGENS_RECUSA).sort(), [...motivos].sort());
  for (const m of ['COBRANCA_MUDOU', 'SALDO_MUDOU', 'PARCELA_MUDOU', 'AVISO_NOVO', 'OBSERVACAO_DIFERENTE'] as const)
    assert.match(MENSAGENS_RECUSA[m], /O aviso passou para "Precisa conferir" e nada foi registrado\.$/);
  for (const texto of Object.values(MENSAGENS_RECUSA)) assert.doesNotMatch(texto, /[A-Z]{3,}_[A-Z]/, 'sem código cru');
});

test('mensagens da família: todo motivo de emissão tem texto e status; nada técnico para o cliente', () => {
  const motivos = ['EMISSAO_DESLIGADA', 'EMISSAO_SUSPENSA', 'PIX_INDISPONIVEL', 'PIX_NAO_CONECTADO', 'PARCELA_NAO_ENCONTRADA', 'PARCELA_SEM_SALDO',
    'PIX_EM_ANDAMENTO', 'PIX_EM_CONFERENCIA', 'CONTRATANTE_SEM_DOCUMENTO', 'PROVEDOR_RECUSOU', 'ACESSO_ENCERRADO'];
  assert.deepEqual(Object.keys(MENSAGENS_EMISSAO_FAMILIA).sort(), [...motivos].sort());
  for (const [texto, status] of Object.values(MENSAGENS_EMISSAO_FAMILIA)) {
    assert.ok(status >= 400 && status < 600);
    assert.doesNotMatch(texto, /Asaas|provedor|[A-Z]{3,}_[A-Z]/, 'o cliente não vê nome do provedor nem código');
  }
  assert.equal(MENSAGENS_EMISSAO_FAMILIA.PIX_EM_CONFERENCIA[0], 'Recebemos seu Pix. O buffet está confirmando.');
  assert.equal(MENSAGENS_EMISSAO_FAMILIA.PARCELA_NAO_ENCONTRADA[1], 404);
});

test('família, modo ASAAS: o GET não monta o QR estático e o POST não devolve recebedor nem chave (D-TL-1)', () => {
  const rota = ler('app/b/[empresa]/minha-festa/api/pix/route.ts');
  const inicioPost = rota.indexOf('export const POST');
  const get = rota.slice(0, inicioPost);
  const post = rota.slice(inicioPost);
  assert.match(get, /modoPixDaEmpresa\(/);
  assert.match(get, /PIX_PELA_COBRANCA/);
  assert.match(post, /origemPublicaValida\(/);
  assert.match(post, /limitarAcaoDaSessao\(/);
  assert.match(post, /marcarUso: false/);
  const i = post.indexOf('ok: true, modo: "ASAAS"');
  assert.ok(i > 0);
  const sucessoAsaas = post.slice(i, post.indexOf('});', i));
  assert.doesNotMatch(sucessoAsaas, /recebedor|chave/i);
});

test('tela da família: modo ASAAS pede a cobrança, sem chave; "Já paguei" some; em confirmação avisa e esconde o botão', () => {
  const tela = ler('components/area-familia/AreaFamilia.tsx');
  assert.match(tela, /modo === "ASAAS" \? await pedirCobranca\(\)/);
  assert.match(tela, /modo !== "ASAAS" && !p\.cobrancaAberta && !emConfirmacao \? <JaPaguei/);
  assert.match(tela, /Pague pelo QR ou pelo copia e cola\. Assim que o Pix cair, o buffet é avisado automaticamente\./);
  assert.match(tela, /Recebemos seu Pix\. O buffet está confirmando\. Você não precisa fazer mais nada\./);
  assert.match(tela, /p\.pix && !emConfirmacao \? <button/);
  // Revisão da Fable (r1): clique repetido não faz outro pedido; "já recebido" não é erro; recebedor sem chave é o buffet.
  assert.match(tela, /if \(emCurso\.current === parcelaId\) return;/);
  assert.match(tela, /codigo === "PIX_RECEBIDO_A_CONFIRMAR"\) \{ setRecebidos/);
  assert.match(tela, /\{reais\(pix\.valorCentavos\)\} para \{marca\.nome\}\./);
  // A chave só aparece quando a resposta traz recebedor (modo CHAVE).
  assert.match(tela, /pix\.recebedor\s*\n?\s*\? <p className=\{styles\.texto\}>\{reais\(pix\.valorCentavos\)\} para \{pix\.recebedor\.nome\} \(chave/);
});

test('tela do Perfil: chave do Asaas como senha, apagada depois do envio; só Gestão vê os botões; sem aviso de webhook', () => {
  const tela = ler('components/admin/PerfilBaixaAsaas.tsx');
  assert.match(tela, /type="password"/);
  assert.match(tela, /reautenticarSessao/);
  assert.match(tela, /finally[\s\S]{0,120}setCredencial\(''\)/);
  assert.match(tela, /podeGerir/);
  assert.match(tela, /Conferência automática/);
  assert.doesNotMatch(tela, /localStorage|sessionStorage|console\./);
  assert.match(ler('components/admin/PerfilEmpresa.tsx'), /<PerfilBaixaAsaas \/>/);
  // Sem a 166 no ambiente: nenhum cartão, em vez de um texto técnico para todos os buffets.
  assert.match(tela, /if \(estado && !estado\.instalado\) return null;/);
});

test('tela do Financeiro: faixa só com linhas, confirmação de um passo e selo na tabela', () => {
  const faixa = ler('components/admin/PixAConfirmar.tsx');
  assert.match(faixa, /\/api\/admin\/financeiro\/pix-a-confirmar/);
  assert.match(faixa, /Confirmar este Pix\?/);
  assert.match(faixa, /Já conferi/);
  assert.match(faixa, /Não foi possível confirmar agora/);
  // Diálogos modais de verdade e aviso de sucesso fora da faixa (que some com o último Pix).
  assert.match(faixa, /role=\{papel\} aria-modal="true"/);
  assert.match(faixa, /evento\.key === 'Escape'/);
  assert.ok(faixa.indexOf('{aviso && ') < faixa.indexOf('{linhas.length > 0 && '));
  const telas = ler('components/admin/FinanceiroTelas.tsx');
  assert.match(telas, /aoMudar=\{\(\) => carregar\(\{ silencioso: true \}\)\}/);
  assert.match(telas, /acao: travada \? undefined/);
  assert.match(telas, /includes\(item\.status\) && !travada \? \(\) => setPixParcela/);
  // Revisão do Astra (r3): estado junto da parcela; faixa incompleta ou releitura que falhou nunca liberam a baixa manual.
  assert.match(telas, /pixProntoNaParcela\(naFaixa, item\.pixAConfirmar\)/);
  assert.match(telas, /setPixAConfirmar\(estadoPorParcela\(linhas\)\)/);
  assert.equal(telas.split('leituras.comecar()').length, 3, 'as duas leituras da tela disputam a mesma vez');
  assert.match(faixa, /catch \{[\s\S]*?await aoMudar\(\);\s*await ler\(\);/, 'resposta perdida relê tabela e faixa');
  assert.match(telas, /const travada = pixPronto \|\| desatualizado !== null;/);
  assert.match(telas, /desatualizado === 'falhou' && <p/);
  assert.ok(faixa.indexOf('const atualizou = await aoMudar()') < faixa.indexOf('await ler();'));
  assert.match(telas, /!amostra && <PixAConfirmar /);
  assert.match(telas, /Pix a confirmar<\/span>/);
});

test('tabela: duas cobranças na mesma parcela, PRONTO vence em qualquer ordem e trava a baixa manual', () => {
  const pronto = { parcelaId: 'p', tipo: 'PRONTO' as const, sugestao: {} };
  const conferir = { parcelaId: 'p', tipo: 'CONFERIR' as const, sugestao: null };
  assert.equal(estadoPorParcela([pronto, conferir]).get('p'), 'PRONTO');
  assert.equal(estadoPorParcela([conferir, pronto]).get('p'), 'PRONTO');
  assert.equal(estadoPorParcela([{ ...pronto, sugestao: null }]).get('p'), 'CONFERIR');
  assert.deepEqual([pixProntoNaParcela('CONFERIR', 'PRONTO'), pixProntoNaParcela('PRONTO', null), pixProntoNaParcela(undefined, 'PRONTO')], [true, true, true]);
  assert.deepEqual([pixProntoNaParcela('CONFERIR', 'CONFERIR'), pixProntoNaParcela(undefined, null)], [false, false]);
});

test('releituras fora de ordem: a resposta antiga que chega por último não vale', async () => {
  const leituras = criarUltimaLeitura();
  let saldo = 'inicial';
  const ler = async (resposta: Promise<string>) => { const valendo = leituras.comecar(); const r = await resposta; if (valendo()) saldo = r; };
  let soltar = (_: string) => {};
  const antiga = ler(new Promise((r) => { soltar = r; }));
  await ler(Promise.resolve('depois da baixa'));
  soltar('antes da baixa');
  await antiga;
  assert.equal(saldo, 'depois da baixa');
});

test('faixa desmontada não publica no mapa da tabela: nem a leitura retida, nem a que começar depois', async () => {
  const mapa: string[] = [];
  const faixa = () => {
    const leituras = criarUltimaLeitura();
    return { leituras, ler: async (resposta: Promise<string>) => { const valendo = leituras.comecar(); const r = await resposta; if (valendo()) mapa.push(r); } };
  };
  const antiga = faixa();
  antiga.leituras.montar();
  let soltar = (_: string) => {};
  const retida = antiga.ler(new Promise((r) => { soltar = r; }));
  antiga.leituras.encerrar();
  const nova = faixa();
  nova.leituras.montar();
  await nova.ler(Promise.resolve('sem a linha confirmada'));
  soltar('PRONTO velho');
  await retida;
  await antiga.ler(Promise.resolve('PRONTO velho')); // resolver() retomou depois do await, já desmontada
  assert.deepEqual(mapa, ['sem a linha confirmada']);
  // Montada de novo (StrictMode), a mesma instância volta a publicar.
  antiga.leituras.montar();
  await antiga.ler(Promise.resolve('leitura nova'));
  assert.deepEqual(mapa, ['sem a linha confirmada', 'leitura nova']);
  // Ligação na tela: o efeito monta e a limpeza dele encerra; toda publicação passa por valendo().
  const tela = readFileSync('components/admin/PixAConfirmar.tsx', 'utf8');
  assert.match(tela, /leituras\.montar\(\);[\s\S]*?return \(\) => leituras\.encerrar\(\);/);
  assert.equal(tela.match(/aplicar\(r\)/g)?.length, tela.match(/if \(valendo\(\)\) aplicar\(r\)/g)?.length);
});

test('rota Pix a confirmar, handler real: revisão zero é pedido inválido (400), sem chamar o serviço', async () => {
  const chamadas: unknown[] = [];
  const { POST } = carregarModulo('app/api/admin/financeiro/pix-a-confirmar/route.ts', {
    'http/api-response': { jsonNoStore: (c: unknown) => Response.json(c), apiErrorResponse: (e: { status?: number }) => Response.json({}, { status: e.status ?? 500 }) },
    'http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({}), tokenAdmin: () => 't' }, 'acessos/http': { contextoDaRequisicao: () => ({}) },
    'comercial/pacotes-admin': { PacoteAdminError: class extends Error { status: number; constructor(_c: string, m: string, s: number) { super(m); this.status = s; } } },
    'pagamentos/pix/parcela/banco': { depsPadrao: () => ({}) }, 'pagamentos/pix/parcela/log': {}, 'pagamentos/pix/parcela/mensagens': { MENSAGENS_RECUSA },
    'log/rota': { rota: (_: string, f: unknown) => f },
    'pagamentos/pix/parcela/confirmacao': { jaConferi: async (...a: unknown[]) => { chamadas.push(a[2]); return { ok: true, reutilizado: false }; } },
  }) as unknown as { POST: (r: unknown) => Promise<Response> };
  const pedir = async (revisao: number) => (await POST({ json: async () => ({ acao: 'ja-conferi', linhaId: '00000000-0000-4000-8000-000000000001', revisao }) })).status;
  assert.equal(await pedir(0), 400);
  assert.equal(chamadas.length, 0);
  assert.equal(await pedir(1), 200);
});

test('motivo para conferir: frase humana, nunca o código cru; sempre pede para ver no Asaas', () => {
  assert.equal(motivoParaConferir(['pay_1:RECEIVED:10000:DEVOLUCAO_1']), 'O Asaas mostra uma devolução neste pagamento. Veja no Asaas antes de dar baixa.');
  assert.equal(motivoParaConferir(['pay_1:RECEIVED:10000:EXCLUIDA']), 'A cobrança aparece como apagada no Asaas. Veja no Asaas antes de dar baixa.');
  assert.equal(motivoParaConferir(['pay_1:RECEIVED:10000:NAO_PIX']), 'Este pagamento não foi feito por Pix. Veja no Asaas antes de dar baixa.');
  assert.match(motivoParaConferir(['ID_DE_OUTRA_COBRANCA:pay_2']), /^O pagamento aponta para outra cobrança\./);
  assert.match(motivoParaConferir(['CONFIRMACAO_RECUSADA:SALDO_MUDOU']), /^O Asaas mostrou uma informação diferente/);
  assert.match(motivoParaConferir(['LISTA_LONGA']), /^O iA\.Fest não conseguiu concluir sozinho\./);
  assert.match(motivoParaConferir([]), /^O iA\.Fest não conseguiu concluir sozinho\. Veja no Asaas antes de dar baixa\.$/);
  // Devolução vence as outras evidências da mesma linha.
  assert.match(motivoParaConferir(['LEITURA_CONTRADIZ:x', 'pay_1:RECEIVED:1:DEVOLUCAO_2']), /^O Asaas mostra uma devolução/);
  for (const e of [['pay_1:RECEIVED:1:DEVOLUCAO_2'], ['AVISO:x'], ['pay_9:DIVERGENTE']]) assert.doesNotMatch(motivoParaConferir(e), /pay_|_[A-Z]/);
});

/** Executa o POST da família com a emissão respondendo `motivo`; devolve a resposta e os motivos registrados. */
async function postDaFamilia(motivo: string) {
  const registrados: string[] = [];
  const acessos: boolean[] = [];
  let sessaoViva = true;
  const responderArea = (corpo: unknown, status = 200) => Response.json(corpo, { status });
  const sessao = { sessaoId: 's1', empresaId: 'e1' };
  const { POST } = carregarModulo('app/b/[empresa]/minha-festa/api/pix/route.ts', {
    'area-familia/acesso': { lerSessao: async () => (sessaoViva ? sessao : null) },
    'area-familia/http': {
      areaFamiliaLigada: () => true, origemPublicaValida: () => true, pepperIdentidade: () => 'p', limitarAcaoDaSessao: async () => null,
      lerCorpoJson: async () => ({ parcela: '00000000-0000-4000-8000-000000000001' }), responderArea,
      indisponivelArea: (m: string, corpo: unknown, status = 503) => { registrados.push(m); return responderArea(corpo, status); },
    },
    'area-familia/varias-festas': { raizDaSessao: async () => 's1' },
    'area-familia/leitura': { contratoDaSessao: async () => ({ contratoId: 'c1' }) },
    'area-familia/tokens': { CODIGO_EMPRESA_AREA: /./, nomeCookieArea: () => 'c' },
    'db/postgres': { db: () => ({}), withTransaction: async (f: (tx: unknown) => unknown) => f({}) },
    'log/registro': { registrar: () => { throw new Error('não deveria cair no catch'); } },
    'log/rota': { rota: (_: string, f: unknown) => f },
    'financeiro/calculos': {}, 'pagamentos/pix/recebimento': {}, 'pagamentos/pix/parcela/conexao': { travarEmpresaParaPix: async () => undefined }, 'pagamentos/pix/parcela/log': {},
    'pagamentos/pix/parcela/banco': { depsPadrao: () => ({}) }, 'pagamentos/pix/parcela/elegibilidade': {},
    'pagamentos/pix/parcela/familia': { ...FAMILIA, prepararPixDaFamilia: async () => ({ modo: 'ASAAS', parcelaId: 'p1' }) },
    'pagamentos/pix/parcela/emissao': {
      emitirPixDaParcela: async (_d: unknown, _e: string, _p: string, acesso: (tx: unknown) => Promise<boolean>) => {
        acessos.push(await acesso({}));
        sessaoViva = false;
        acessos.push(await acesso({}));
        return { ok: false, motivo };
      },
    },
  }) as unknown as { POST: (r: unknown, c: unknown) => Promise<Response> };
  const r = await POST({ cookies: { get: () => ({ value: 't' }) } }, { params: Promise.resolve({ empresa: 'buffet' }) });
  return { status: r.status, corpo: await r.json() as { codigo: string }, registrados, acessos };
}

test('família, handler real: 503 registra um motivo fixo, 409 não registra; a emissão recebe a releitura do acesso', async () => {
  const suspensa = await postDaFamilia('EMISSAO_SUSPENSA');
  assert.deepEqual([suspensa.status, suspensa.registrados], [503, ['EMISSAO_SUSPENSA']]);
  assert.deepEqual(suspensa.acessos, [true, false], 'sessão encerrada durante a emissão é vista');
  const andamento = await postDaFamilia('PIX_EM_ANDAMENTO');
  assert.deepEqual([andamento.status, andamento.registrados], [409, []]);
  const encerrada = await postDaFamilia('ACESSO_ENCERRADO');
  assert.deepEqual([encerrada.status, encerrada.corpo.codigo, encerrada.registrados], [401, 'SESSAO_ENCERRADA', []]);
  // Toda recusa 503 tem motivo na lista fechada do log; nenhuma outra tem.
  for (const [motivo, [, status]] of Object.entries(MENSAGENS_EMISSAO_FAMILIA)) {
    const m = FAMILIA.motivoIndisponivelDaEmissao(motivo as never);
    assert.equal(m !== null, status === 503, motivo);
    if (m) assert.ok((MOTIVOS_AREA_FAMILIA_INDISPONIVEL as readonly string[]).includes(m), m);
  }
});

test('rota do provedor, handler real: simulador só por configuração do servidor local; desconectar leva a versão vista', async () => {
  const chamadas: unknown[][] = [];
  const rodar = async (env: Record<string, string>, corpo: unknown) => {
    const { POST } = carregarModulo('app/api/admin/configuracoes/pix/provedor/route.ts', {
      'http/api-response': { jsonNoStore: (c: unknown) => Response.json(c), apiErrorResponse: (e: { status?: number }) => Response.json({}, { status: e.status ?? 500 }) },
      'http/admin-crm-api': { exigirApiAdminCrmDisponivel: async () => ({}) }, 'acessos/http': { contextoDaRequisicao: () => ({}) },
      'comercial/pacotes-admin': { PacoteAdminError: class extends Error { status: number; constructor(_c: string, m: string, s: number) { super(m); this.status = s; } } },
      'pagamentos/pix/parcela/banco': { depsPadrao: () => ({ env }) }, 'pagamentos/pix/parcela/log': {}, 'log/rota': { rota: (_: string, f: unknown) => f },
      'pagamentos/pix/parcela/conexao': {
        conectarProvedorPix: async (...a: unknown[]) => { chamadas.push(['conectar', a[3]]); return { ambiente: 'LOCAL', codigoWebhook: 'nao-pode-sair', tokenWebhook: 'nao-pode-sair' }; },
        desconectarProvedorPix: async (...a: unknown[]) => { chamadas.push(['desconectar', a[4]]); return { cobrancasParaCancelar: 0, cobrancasAntigas: 0 }; },
      },
    }) as unknown as { POST: (r: unknown) => Promise<Response> };
    const r = await POST({ json: async () => corpo, nextUrl: new URL('https://x.test/') });
    return { status: r.status, texto: await r.text() };
  };
  const conectar = { acao: 'conectar', credencial: 'credencial-sintetica' };
  const local = await rodar({ NODE_ENV: 'production', PIX_PROVEDOR_FALSO_PERMITIDO: 'on' }, conectar);
  assert.doesNotMatch(local.texto, /nao-pode-sair/);
  await rodar({ NODE_ENV: 'development' }, conectar);
  await rodar({ NODE_ENV: 'production', PIX_PROVEDOR_FALSO_PERMITIDO: 'on', RENDER: 'true' }, conectar);
  assert.deepEqual(chamadas.map(([, e]) => (e as { provedor: string }).provedor), ['FALSO', 'ASAAS', 'ASAAS'], 'sem configuração ou num deploy: Asaas');
  assert.equal((await rodar({}, { ...conectar, provedor: 'FALSO' })).status, 400, 'o pedido não escolhe o provedor');
  assert.equal((await rodar({}, { acao: 'desconectar' })).status, 400, 'sem a versão vista na tela, recusa');
  assert.equal(chamadas.length, 3);
  await rodar({}, { acao: 'desconectar', versao: 2 });
  assert.deepEqual(chamadas[3], ['desconectar', 2]);
});

test('releitura: frases da cobrança encerrada e da já confirmada, e o aviso de cobranças em aberto ao desconectar', () => {
  assert.equal(motivoParaConferir(['pay_1:RECEIVED:10000'], 'CANCELADA'), 'Entrou um Pix numa cobrança antiga, que já está encerrada aqui. Veja no Asaas antes de dar baixa.');
  assert.match(motivoParaConferir(['pay_1:REFUNDED:10000:DEVOLUCAO_1'], 'CANCELADA'), /^O Asaas mostra uma devolução/);
  assert.match(motivoParaConferir(['pay_1:RECEIVED:10000'], 'ATIVA'), /^O iA\.Fest não conseguiu concluir sozinho/);
  assert.match(motivoParaConferir(['pay_1:REFUND_IN_PROGRESS:10000'], 'PAGA'), /^Este Pix já foi confirmado aqui, mas o Asaas mostra uma devolução/);
  assert.match(motivoParaConferir(['pay_1:SEM_PAGAMENTO'], 'PAGA'), /^Este Pix já foi confirmado aqui, mas o Asaas mostra algo diferente/);
  const tela = readFileSync(new URL('../../../../components/admin/PerfilBaixaAsaas.tsx', import.meta.url), 'utf8');
  assert.match(tela, /avisoPagaveis\(json\.data\?\.cobrancasAposentadas \?\? 0, json\.data\?\.cobrancasAntigas \?\? 0, true\)/);
  assert.match(tela, /avisoPagaveis\(conexao\?\.cobrancasAbertas \?\? 0, conexao\?\.cobrancasAntigas \?\? 0, false\)/);
  assert.match(motivoParaConferir(['AVISO:evt_1', 'pay_1:RECEIVED:10000'], 'CANCELADA'), /^Entrou um Pix numa cobrança antiga/);
  assert.match(motivoParaConferir(['pay_1:CONFIRMED:10000'], 'CANCELADA'), /^O Asaas mostra um pagamento numa cobrança antiga/);
  assert.match(motivoParaConferir(['pay_1:RECEIVED:9000:DEVOLUCAO_ILEGIVEL'], 'PAGA'), /mostra algo diferente/);
  assert.match(motivoParaConferir(['pay_1:CHARGEBACK_REQUESTED:10000:DEVOLUCAO_1'], 'PAGA'), /em disputa.*devolução já está registrada/);
  assert.doesNotMatch(motivoParaConferir(['pay_1:CHARGEBACK_DISPUTE:10000'], 'PAGA'), /devolução/);
  assert.match(motivoParaConferir(['pay_1:AWAITING_CHARGEBACK_REVERSAL:10000:DEVOLUCAO_1'], 'CANCELADA'), /em disputa/);
  assert.doesNotMatch(motivoParaConferir(['pay_1:RECEIVED:9000:DEVOLUCAO_ILEGIVEL'], 'ATIVA'), /devolução/);
  assert.match(motivoParaConferir(['AVISO:evt_1'], 'CANCELADA'), /^O iA\.Fest não conseguiu concluir sozinho/);
});

test('aviso no contrato e na festa: usa a lista filtrada, a mesma frase, só leva à lista e fica acima das abas', () => {
  const aviso = ler('components/admin/AvisoPixContrato.tsx');
  assert.match(aviso, /pix-a-confirmar\?limite=100&contrato=/);
  assert.match(aviso, /motivoParaConferir\(l\.evidencias, l\.cobrancaEstado\)/);
  assert.match(aviso, /href="\/admin\/financeiro\/contas-receber"/);
  assert.doesNotMatch(aviso, /method:|<button/, 'o aviso não resolve nada');
  const contrato = ler('components/admin/ContratoAdmin.tsx');
  assert.ok(contrato.indexOf('<AvisoPixContrato contratoId={cid} />') > 0 && contrato.indexOf('<AvisoPixContrato contratoId={cid} />') < contrato.indexOf('role="tablist" aria-label="Conteúdo do contrato"'));
  const festa = ler('components/festas/FestaConsole.tsx');
  assert.ok(festa.indexOf('<AvisoPixContrato') > 0 && festa.indexOf('<AvisoPixContrato') < festa.indexOf('aria-label="Seções da Festa"'));
});

test('valor devolvido no aviso: com número só quando a última leitura provou; sem ele, o texto de sempre', () => {
  const uma = ['VALOR_DEVOLVIDO:1:921', 'pay_1:RECEIVED:1000:DEVOLUCAO_1'];
  assert.equal(motivoParaConferir(uma, 'PAGA'),
    'Este Pix já foi confirmado aqui, mas o Asaas mostra uma devolução de R$ 9,21. Veja no Asaas e confira se o estorno já está registrado na parcela com esse valor.');
  assert.equal(motivoParaConferir(uma), 'O Asaas mostra uma devolução de R$ 9,21 neste pagamento. Veja no Asaas antes de dar baixa.');
  assert.match(motivoParaConferir(['VALOR_DEVOLVIDO:2:5000', 'pay_1:RECEIVED:10000:DEVOLUCAO_2', 'pay_1:RECEIVED:10000:DEVOLUCAO_1'], 'PAGA'), /mostra 2 devoluções, que somam R\$ 50,00\. /);
  for (const estado of [undefined, 'CANCELADA']) assert.equal(motivoParaConferir(['VALOR_DEVOLVIDO:2:5000', 'pay_1:RECEIVED:10000:DEVOLUCAO_2'], estado),
    'O Asaas mostra 2 devoluções neste pagamento, que somam R$ 50,00. Veja no Asaas antes de dar baixa.');
  for (const marca of [[], ['VALOR_DEVOLVIDO:1:'], ['VALOR_DEVOLVIDO:0:921'], ['VALOR_DEVOLVIDO:1:9.21']]) {
    const e = [...marca, 'pay_1:RECEIVED:1000:DEVOLUCAO_1'];
    assert.equal(motivoParaConferir(e, 'PAGA'), 'Este Pix já foi confirmado aqui, mas o Asaas mostra uma devolução. Veja no Asaas e confira se o estorno já está registrado na parcela.');
    assert.equal(motivoParaConferir(e), 'O Asaas mostra uma devolução neste pagamento. Veja no Asaas antes de dar baixa.');
  }
  assert.doesNotMatch(motivoParaConferir(['VALOR_DEVOLVIDO:1:921', 'pay_1:CHARGEBACK_REQUESTED:1000:DEVOLUCAO_1']), /R\$/, 'a disputa vem antes');
  assert.doesNotMatch(motivoParaConferir(['VALOR_DEVOLVIDO:1:921', 'pay_1:CHARGEBACK_REQUESTED:1000:DEVOLUCAO_1'], 'PAGA'), /R\$/);
  for (const estado of [undefined, 'PAGA', 'CANCELADA']) assert.equal(motivoParaConferir(['VALOR_DEVOLVIDO:1:921', 'AVISO:x'], estado), motivoParaConferir(['AVISO:x'], estado), 'sem devolução na linha');
  for (const estado of ['CANCELADA', 'EXPIRADA']) assert.match(motivoParaConferir(uma, estado), /^O Asaas mostra uma devolução de R\$ 9,21 neste pagamento\./);
});
