import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { motivoParaConferir } from '../../../../components/admin/pix-a-confirmar-texto.ts';
import { carregarModulo } from '../../../acessos/teste-carregador.ts';
import { MENSAGENS_RECUSA } from './mensagens.ts';
import type * as Familia from './familia.ts';

/**
 * C2 (21/12/2026): rotas e telas do Pix das parcelas pela conta do Asaas do buffet. Sem banco: forma das respostas,
 * mensagens e regras das telas. As regras com banco estão em baixa-pix.postgres.test.ts.
 */
const ler = (f: string) => readFileSync(f, 'utf8');

const { MENSAGENS_EMISSAO_FAMILIA } = carregarModulo('lib/pagamentos/pix/parcela/familia.ts', {
  'pagamentos/pix/parcela/banco': {}, 'pagamentos/pix/parcela/conexao': {}, 'pagamentos/pix/parcela/elegibilidade': {},
}) as unknown as typeof Familia;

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
    assert.match(MENSAGENS_RECUSA[m], /^Não foi possível confirmar agora/);
  for (const texto of Object.values(MENSAGENS_RECUSA)) assert.doesNotMatch(texto, /[A-Z]{3,}_[A-Z]/, 'sem código cru');
});

test('mensagens da família: todo motivo de emissão tem texto e status; nada técnico para o cliente', () => {
  const motivos = ['EMISSAO_DESLIGADA', 'EMISSAO_SUSPENSA', 'PIX_INDISPONIVEL', 'PIX_NAO_CONECTADO', 'PARCELA_NAO_ENCONTRADA', 'PARCELA_SEM_SALDO',
    'PIX_EM_ANDAMENTO', 'PIX_EM_CONFERENCIA', 'CONTRATANTE_SEM_DOCUMENTO', 'PROVEDOR_RECUSOU'];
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
  assert.match(tela, /p\.pixModo !== "ASAAS" && !p\.emConfirmacao \? <JaPaguei/);
  assert.match(tela, /Pague pelo QR ou pelo copia e cola\. Assim que o Pix cair, o buffet é avisado automaticamente\./);
  assert.match(tela, /Recebemos seu Pix\. O buffet está confirmando\. Você não precisa fazer mais nada\./);
  assert.match(tela, /p\.pix && !p\.emConfirmacao \? <button/);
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
});

test('tela do Financeiro: faixa só com linhas, confirmação de um passo e selo na tabela', () => {
  const faixa = ler('components/admin/PixAConfirmar.tsx');
  assert.match(faixa, /\/api\/admin\/financeiro\/pix-a-confirmar/);
  assert.match(faixa, /Confirmar este Pix\?/);
  assert.match(faixa, /Já conferi/);
  assert.match(faixa, /Não foi possível confirmar agora/);
  const telas = ler('components/admin/FinanceiroTelas.tsx');
  assert.match(telas, /!amostra && <PixAConfirmar /);
  assert.match(telas, /Pix a confirmar<\/span>/);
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
