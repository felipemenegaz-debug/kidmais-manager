/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';
// Gerador MANUAL da política da trava "termos fora da URL". Fora de script npm e fora do CI.
// Cada declaração abaixo é uma decisão revisada (tipo e motivo). O gerador só a aperta contra o inventário: uma exceção por
// função, operação, chave e método, com marca do trecho aprovado. Uma reprovação pede revisão: regenerar não é a correção.
// Uso: node scripts/termos-fora-da-url.gerar.cjs   (reescreve a política; revise o diff, que mostra tipo, motivo e trecho)
const fs = require('node:fs'), path = require('node:path');
const { analisar, avaliar, novoPrograma, validarPolitica } = require('./termos-fora-da-url.nucleo.cjs');

// Classe do valor, pela auditoria das origens. Chave permitida não prova o valor: é classificação revisada, não certificado.
const CLASSES = {
  ID: 'alvoId campanhaId clienteId configuracaoId contratoId conversaId conviteId empresaId estabelecimentoId fechamentoId festaId geracao id importacaoId interessada rascunho salao siteId tabelaId unidadeId versaoId',
  ENUM: 'alvoTipo aviso codigoPeriodo contexto estado filtro motivo origem recurso secao situacao status tab tela tipo visao',
  NUMERO: 'ajuste convidados duracao limit offset pagina',
  DATA_HORA: 'ate data de fim inicio',
  FLAG: 'arquivadas arte baixar criada download gerenciar imprimir incluirCancelados incluirImportados incluirInativos nova opcoes pendentes',
  OPACO: 'cursor protocolo',
  POR_LOCAL: 'periodo',
};
const classes = {};
for (const [c, ks] of Object.entries(CLASSES)) for (const k of ks.split(' ')) classes[k] = c;
const operacionais = Object.keys(classes).sort();
// P3-R5-04: periodo é enum no fluxo público e UUID na prévia de edição. O teste exige que todo uso esteja num destes locais,
// e o validador público da volta aos salões segue só com almoco|noite.
const classesPorLocal = {
  periodo: {
    ENUM: [
      'components/disponibilidade/DisponibilidadePublica.tsx', 'components/fechamento/FechamentoWizard.tsx',
      'components/fechamento/salao-preferido.ts', 'components/saloes/ConhecaSaloes.tsx',
    ],
    ID: [
      'app/api/admin/contratos/versoes/[versaoId]/edicao/route.ts', 'components/admin/EdicaoFesta.tsx',
    ],
  },
};
const construtoresFechados = [{ nome: 'parametrosDaVoltaAosSaloes', arq: 'components/fechamento/salao-preferido.ts' }];

const D = [];
const d = (tipo, motivo, arq, op, resto = {}) => D.push({ tipo, motivo, arq, op, ...resto });
const ds = (tipo, motivo, arq, op, escopo, chaves) => { for (const chave of chaves) d(tipo, motivo, arq, op, { escopo, chave }); };

// Dívidas nomeadas: seguem visíveis aqui até a frente própria.
const P2R5 = 'Dívida: página de contratos, frente P2-R5-01; sai na composição';
d('DIVIDA', P2R5, 'components/admin/contrato-url.ts', 'ESCRITA', { escopo: 'urlDaLista', chave: 'busca' });
d('DIVIDA', P2R5, 'components/admin/contrato-url.ts', 'LEITURA', { escopo: 'listaDaUrl', chave: 'busca' });
for (const escopo of ['urlDaSelecao', 'urlDaLista']) d('DIVIDA', P2R5, 'components/admin/contrato-url.ts', 'COPIA', { escopo });
for (const escopo of ['ContratoAdmin', 'fecharMenu', 'abrirVersao', 'fecharConsulta']) d('DIVIDA', P2R5, 'components/admin/ContratoAdmin.tsx', 'COPIA', { escopo });
d('DIVIDA', 'Dívida: reescrita de domínio, GLOBAL no B-23', 'proxy.ts', 'COPIA', { escopo: 'proxy' });
ds('DIVIDA', 'Dívida D-QS-6: campanha e UTM', 'lib/marketing/utm.ts', 'ESCRITA', 'destinoComUtm', ['utm_source', 'utm_medium', 'utm_campaign', 'kc']);
d('DIVIDA', 'Dívida D-QS-6: campanha', 'components/marketing/site/SitePublicoPagina.tsx', 'ESCRITA', { escopo: 'SitePublicoPagina', chave: 'kc' });
d('DIVIDA', 'Dívida D-QS-6: campanha', 'lib/marketing/site/rotas-publicas.ts', 'COPIA', { escopo: 'respostaCliqueCampanha' });
d('DIVIDA', 'Dívida D-QS-6: saída pública ao WhatsApp', 'lib/marketing/site/rotas-publicas.ts', 'ESCRITA', { escopo: 'respostaWhatsapp', chave: 'text' });
d('DIVIDA', 'Dívida D-QS-6: saída pública ao WhatsApp', 'lib/site/configuracao.ts', 'ESCRITA', { escopo: 'linkWhatsApp', chave: 'text' });
d('DIVIDA', 'Dívida D-QS-6: compartilhar convite pelo WhatsApp', 'components/convites/ConviteEditor.tsx', 'ESCRITA', { escopo: 'ConviteEditor', chave: 'text' });
ds('DIVIDA', 'Dívida D-QS-6: mapa do convite', 'components/convites/ConvitePublico.tsx', 'ESCRITA', 'ConvitePublico', ['api', 'query']);
ds('DIVIDA', 'Dívida: legenda em query de POST', 'components/admin/SalaoApresentacao.tsx', 'ESCRITA', 'enviarFoto', ['legenda', 'versao']);
d('DIVIDA', 'Dívida: legenda em query de POST, leitura no servidor', 'app/api/admin/configuracoes/saloes/[id]/fotos/route.ts', 'COPIA', { escopo: 'POST' });
d('DIVIDA', 'Dívida: linkEmail recebe assunto do chamador', 'lib/site/configuracao.ts', 'ESCRITA', { escopo: 'linkEmail', chave: 'subject' });
d('DIVIDA', 'Dívida D-QS-7: adicionais com código derivado do nome livre, na prévia', 'components/admin/EdicaoFesta.tsx', 'ESCRITA', { escopo: 'EdicaoFesta', chave: 'adicionais' });
d('DIVIDA', 'Dívida D-QS-7: leitura da prévia de adicionais', 'app/api/admin/contratos/versoes/[versaoId]/edicao/route.ts', 'LEITURA', { escopo: 'GET', chave: 'adicionais' });
d('DIVIDA', 'Dívida D-QS-7: acao livre vinda da query e reemitida', 'components/desenvolvedor/Atividade.tsx', 'LEITURA', { escopo: 'Atividade', chave: 'acao' });
d('DIVIDA', 'Dívida D-QS-7: acao livre vinda da query e reemitida', 'components/desenvolvedor/Atividade.tsx', 'ESCRITA', { escopo: 'Atividade', chave: 'acao' });
d('DIVIDA', 'Dívida D-QS-7: acao no formato [A-Z0-9_], sem enum', 'app/api/desenvolvedor/auditoria/route.ts', 'LEITURA', { escopo: 'GET', chave: 'acao' });

// Discriminador literal em local revisado.
const ACAO = 'Discriminador literal da tela, sem valor livre';
d('ENUM_PONTUAL', ACAO, 'components/admin/ListaContratos.tsx', 'ESCRITA', { escopo: 'ListaContratos', chave: 'acao' });
d('ENUM_PONTUAL', ACAO, 'components/clientes/ClientesPage.tsx', 'ESCRITA', { escopo: 'ClientesPage', chave: 'acao' });
d('ENUM_PONTUAL', ACAO, 'app/clientes/page.tsx', 'LEITURA', { escopo: 'Page', chave: 'acao' });
d('ENUM_PONTUAL', ACAO, 'app/fechamento/page.tsx', 'ESCRITA', { escopo: 'FechamentoPage', chave: 'acao' });
const DOC = 'Enum tabela|contrato da tela de importação, não documento de pessoa';
d('ENUM_PONTUAL', DOC, 'components/admin/ImportarDocumentos.tsx', 'ESCRITA', { escopo: 'ImportarDocumentos', chave: 'documento' });
d('ENUM_PONTUAL', DOC, 'app/admin/configuracoes/importar-documentos/page.tsx', 'LEITURA', { escopo: 'Page', chave: 'documento' });
for (const arq of ['app/admin/configuracoes/importar-tabela/page.tsx', 'app/admin/configuracoes/modelo-contrato/page.tsx']) d('ENUM_PONTUAL', DOC, arq, 'ESCRITA', { escopo: 'Page', chave: 'documento' });
d('ENUM_PONTUAL', DOC, 'components/admin/PacotesAdmin.tsx', 'ESCRITA', { escopo: 'PacotesAdmin', chave: 'documento' });
d('ENUM_PONTUAL', DOC, 'components/admin/ContratoAdmin.tsx', 'ESCRITA', { escopo: 'avisoFonteDocumento', chave: 'documento' });
for (const [arq, escopo] of [['components/admin/ArrependimentoLegal.tsx', 'ArrependimentoLegal'], ['lib/suporte/canais.ts', 'canaisSuporte']]) d('ENUM_PONTUAL', 'Assunto fixo em mailto', arq, 'ESCRITA', { escopo, chave: 'subject' });

// Contrato externo: protocolo de terceiro. "Protocolo" não significa "sem sensibilidade".
const O = 'lib/integracoes/oauth/servico.ts', R = 'lib/integracoes/oauth/rotas.ts', M = 'lib/whatsapp/meta-client.ts';
ds('CONTRATO_EXTERNO', 'Protocolo OAuth do canal MCP', O, 'LEITURA', 'iniciarAutorizacao', ['client_id', 'code_challenge', 'code_challenge_method', 'redirect_uri', 'resource', 'response_type', 'scope', 'state']);
ds('CONTRATO_EXTERNO', 'Protocolo OAuth do canal MCP', O, 'LEITURA', 'trocarToken', ['code_verifier', 'grant_type', 'resource']);
ds('CONTRATO_EXTERNO', 'Protocolo OAuth do canal MCP', O, 'ESCRITA', 'redirecionarErro', ['error', 'state']);
ds('CONTRATO_EXTERNO', 'Protocolo OAuth do canal MCP', O, 'ESCRITA', 'comIss', ['iss']);
ds('CONTRATO_EXTERNO', 'Pedido opaco kmp_, formato validado', O, 'ESCRITA', 'iniciarAutorizacao', ['pedido']);
ds('CONTRATO_EXTERNO', 'Protocolo OAuth do canal MCP', R, 'LEITURA', 'atenderAutorizacao', ['client_id']);
d('CONTRATO_EXTERNO', 'Repassa ao serviço OAuth, sem URL nova', R, 'COPIA', { escopo: 'atenderAutorizacao' });
ds('CONTRATO_EXTERNO', 'OAuth da Meta. Segredos em query seguem como dívida nomeada', M, 'ESCRITA', 'trocarCodigoEValidarAtivos', ['access_token', 'client_id', 'client_secret', 'code', 'input_token']);
for (const escopo of ['wabaPertenceAoNegocio', 'lerNumerosDaWaba', 'negocioDonoDaWaba']) d('CONTRATO_EXTERNO', 'Graph API da Meta', M, 'ESCRITA', { escopo, chave: 'fields' });
ds('CONTRATO_EXTERNO', 'Verificação de webhook da Meta', 'lib/integracoes/meta/webhook.ts', 'LEITURA', 'verificarWebhookMeta', ['hub.challenge', 'hub.mode', 'hub.verify_token']);
for (const escopo of ['listarCobrancasPorReferencia', 'buscarClientePorReferencia', 'listarAssinaturasPorReferencia']) d('CONTRATO_EXTERNO', 'API Asaas; referência interna, sem nome', 'lib/assinatura/asaas.ts', 'ESCRITA', { escopo, chave: 'externalReference' });
d('CONTRATO_EXTERNO', 'Pedido opaco kmp_', 'components/admin/ConsentimentoAssistente.tsx', 'ESCRITA', { escopo: 'ConsentimentoAssistente', chave: 'pedido' });
d('CONTRATO_EXTERNO', 'Pedido opaco kmp_', 'app/api/admin/mcp/consentimento/route.ts', 'LEITURA', { escopo: 'GET', chave: 'pedido' });
d('CONTRATO_EXTERNO', 'Pedido opaco kmp_', 'app/admin/conexoes-ia/autorizar/page.tsx', 'LEITURA', { escopo: 'Page', chave: 'pedido' });

// Corpo: só com destino BODY comprovado pela análise, ou leitura de corpo recebido.
ds('CORPO', 'Corpo do envio à Gupshup', 'lib/identidade/delivery/gupshup.sender.ts', 'ESCRITA', 'criarGupshupSender', ['channel', 'destination', 'source', 'src.name', 'template']);
ds('CORPO', 'Corpo do envio à Gupshup', 'lib/whatsapp/atendimento/transporte.ts', 'ESCRITA', 'enviarMensagem', ['channel', 'destination', 'message', 'source', 'src.name']);
ds('CORPO_RECEBIDO', 'Corpo recebido da Gupshup, não é URL', 'lib/integracoes/gupshup/parser.ts', 'LEITURA', 'decodeGupshupBody', ['app', 'message', 'payload', 'timestamp', 'type', 'version']);
d('CORPO_RECEBIDO', 'Corpo recebido da Gupshup, não é URL', 'lib/integracoes/gupshup/parser.ts', 'COPIA', { escopo: 'decodeGupshupBody' });
d('CORPO_RECEBIDO', 'Corpo recebido da Gupshup, chaves do próprio corpo', 'lib/integracoes/gupshup/parser.ts', 'LEITURA', { escopo: 'decodeGupshupBody', naoResolvida: true });
ds('CORPO_RECEBIDO', 'Corpo recebido do pedido de token OAuth', R, 'LEITURA', 'atenderToken', ['client_id']);
d('CORPO_RECEBIDO', 'Corpo recebido do pedido de token OAuth', R, 'COPIA', { escopo: 'atenderToken' });

// Retorno interno com destino validado.
d('RETORNO', 'Só caminho, sem query', 'components/desenvolvedor/cliente.ts', 'ESCRITA', { escopo: 'resultado', chave: 'voltar' });
d('RETORNO', 'Só caminho, sem query', 'lib/desenvolvedor/pagina.ts', 'ESCRITA', { escopo: 'exigirDesenvolvedorNaPagina', chave: 'voltar' });
ds('RETORNO', 'Pedido opaco em formato exato', 'lib/http/retorno-login.ts', 'ESCRITA', 'loginComRetorno', ['pedido', 'voltar']);
d('RETORNO', 'Pedido opaco em formato exato', 'lib/http/retorno-login.ts', 'LEITURA', { escopo: 'loginComRetorno', chave: 'pedido' });
d('RETORNO', 'Só repassa a loginComRetorno, que lê pedido', 'lib/http/retorno-login.ts', 'COPIA', { escopo: 'loginDestaPagina' });
d('RETORNO', 'Destino validado por destinoAposLogin', 'app/admin/login/page.tsx', 'LEITURA', { escopo: 'destinoSeguro', chave: 'voltar' });
d('RETORNO', 'Retorno interno com ids de contrato e versão', 'lib/festas/apresentacao.ts', 'ESCRITA', { escopo: 'linksContratoDaFesta', chave: 'returnTo' });
d('RETORNO', 'Validado por retornoFestaSeguro', 'components/admin/ContratoAdmin.tsx', 'LEITURA', { escopo: 'atualizar', chave: 'returnTo' });
d('RETORNO', 'Token lido do fragmento, não da query. Token segue sensível', 'components/acesso/token.ts', 'LEITURA', { escopo: 'lerTokenDoFragmento', chave: 't' });

// Trechos revisados, por marca.
for (const [arq, escopo] of [['lib/integracoes/mcp/config.ts', 'urlsMcp'], ['lib/integracoes/oauth/cimd.ts', 'urlCimdAceita'], ['lib/whatsapp/atendimento/walle/link-disponibilidade.ts', 'linkDisponibilidadePublica'], ['lib/fechamentos/rota-publica.ts', 'enderecoPublicoAbsoluto'], ['lib/contratos/acesso-publico/liberacao.ts', 'linkAcesso'], ['lib/whatsapp/atendimento/prontas-link.ts', 'origemHttps'], ['lib/whatsapp/configuracao.ts', 'configuracaoWhatsappPublica'], ['app/api/admin/configuracoes/whatsapp/demo-ativos/route.ts', 'POST']])
  d('VALIDACAO', 'Só testa se há query, para recusar', arq, 'COPIA', { escopo });
d('COMPARACAO', 'Guarda de saída: compara e preserva a query preexistente. Não saneia', 'components/admin/modelo-contrato/protegerSaida.ts', 'COPIA', {});
d('COMPARACAO', 'Guarda de saída: compara e restaura a URL do histórico. Preserva query preexistente, não saneia', 'components/admin/marketing/protecao-saida.ts', 'COPIA', {});
d('LEITURA_POR_ESTADO', 'Lê a query por helpers e guarda em estado, sem reescrever URL; lista fechada conferida por leitura', 'components/saloes/ConhecaSaloes.tsx', 'COPIA', { escopo: 'ConhecaSaloes' });
d('CHAVE_CALCULADA', 'Laço de cinco chaves literais operacionais, para a API de salões', 'components/saloes/ConhecaSaloes.tsx', 'ESCRITA', { escopo: 'ConhecaSaloes', naoResolvida: true });
d('CHAVE_CALCULADA', 'Mesmo laço de chaves literais', 'components/saloes/ConhecaSaloes.tsx', 'LEITURA', { escopo: 'ConhecaSaloes', naoResolvida: true });
d('CHAVE_CALCULADA', 'Chaves escolhidas pelos dois chamadores de agendaAdmin, que entram na marca: inicio, fim, data e pacote (dívida D-QS-7)', 'components/admin/FechamentoAdminWizard.tsx', 'ESCRITA', { escopo: 'FechamentoAdminWizard', naoResolvida: true });
d('CHAVE_CALCULADA', 'Laço de parâmetros únicos do OAuth', O, 'LEITURA', { escopo: 'iniciarAutorizacao', naoResolvida: true });
d('CHAVE_CALCULADA', 'Laço de parâmetros únicos do OAuth', O, 'LEITURA', { escopo: 'trocarToken', naoResolvida: true });
d('CHAVE_CALCULADA', 'Campos fechados de CAMPOS_UTM e kc', 'lib/marketing/utm.ts', 'LEITURA', { escopo: 'valores', naoResolvida: true });
for (const arq of ['app/s/[slug]/page.tsx', 'app/sd/[host]/page.tsx']) d('CHAVE_CALCULADA', 'Entrega searchParams à captura de campanha, que lê chaves fechadas', arq, 'LEITURA', { escopo: 'Page', naoResolvida: true });
d('LEITURA_POR_HELPER', 'Passa a query só ao destino da recusa, que usa o construtor fechado', 'components/fechamento/FechamentoWizard.tsx', 'COPIA', { escopo: 'finalizar', helpers: [{ nome: 'destinoDaRecusaDoSalao', arq: 'components/fechamento/salao-preferido.ts' }] });
d('LEITURA_POR_HELPER', 'Entrega a query só à captura de campanha, que lê chaves fechadas', 'lib/marketing/site/rotas-publicas.ts', 'COPIA', { escopo: 'respostaWhatsapp', helpers: [{ nome: 'capturarCampanha', arq: 'lib/marketing/utm.ts' }] });

// Valor com origem em texto livre: fora da lista global, por local.
const SLUG = 'Dívida D-QS-8: código público da empresa, derivado do nome livre ou informado. Não prova ser marca, nem exclui nome de pessoa';
d('DIVIDA', SLUG, 'lib/fechamentos/rota-publica.ts', 'ESCRITA', { escopo: 'apiPublica', chave: 'empresa' });
d('DIVIDA', SLUG, 'lib/comercial/cotacao-publica.ts', 'LEITURA', { escopo: 'codigoEmpresaDoPedido', chave: 'empresa' });
d('DIVIDA', SLUG, 'lib/http/limite-publico.ts', 'LEITURA', { chave: 'empresa' });
d('DIVIDA', SLUG, 'app/api/fechamentos/tabela-pacotes/route.ts', 'LEITURA', { chave: 'empresa' });
const PAC = 'Dívida D-QS-7: código de pacote pode ser informado na criação e passa em [A-Z][A-Z0-9_]+, inclusive nome';
d('DIVIDA', PAC, 'components/fechamento/FechamentoWizard.tsx', 'ESCRITA', { chave: 'pacote' });
d('DIVIDA', PAC, 'components/admin/FechamentoAdminWizard.tsx', 'ESCRITA', { chave: 'pacote' });
d('DIVIDA', PAC, 'app/api/fechamentos/catalogo/route.ts', 'LEITURA', { chave: 'pacote' });
d('DIVIDA', PAC, 'app/api/fechamentos/adicionais/route.ts', 'LEITURA', { chave: 'pacote' });
d('DIVIDA', PAC, 'app/api/admin/fechamentos/adicionais/route.ts', 'LEITURA', { chave: 'pacote' });
d('DIVIDA', PAC, 'app/api/admin/disponibilidade/route.ts', 'LEITURA', { chave: 'pacote' });
d('ID_POR_LOCAL', 'Prévia: pacote é o UUID do pacote da versão, validado por z.uuid no servidor', 'components/admin/EdicaoFesta.tsx', 'ESCRITA', { escopo: 'EdicaoFesta', chave: 'pacote' });
d('ID_POR_LOCAL', 'Prévia: UUID validado aqui', 'app/api/admin/contratos/versoes/[versaoId]/edicao/route.ts', 'LEITURA', { escopo: 'GET', chave: 'pacote' });
d('ENUM_PONTUAL', 'Código literal do pacote da consulta de pizza', 'components/fechamento/AdicionaisPizzaConsulta.tsx', 'ESCRITA', { chave: 'pacote' });

// Cópias vistas pela detecção por origem aberta.
d('CORPO_RECEBIDO', 'Corpo recebido do token OAuth, entregue ao servidor OAuth; não vira URL', O, 'COPIA', { escopo: 'trocarToken' });
d('CHAVE_CALCULADA', 'Repassa parâmetros à leitura privada, que recebe só CAMPOS_UTM e kc', 'lib/marketing/utm.ts', 'COPIA', { escopo: 'capturarCampanha' });
d('LEITURA_POR_HELPER', 'Entrega a query só à leitura do motivo, que devolve texto fixo', 'components/saloes/saloes-tela.ts', 'COPIA', { escopo: 'textoAvisoSalao', helpers: [{ nome: 'motivoDaRecusa', arq: 'components/saloes/saloes-tela.ts' }] });
d('NAO_URL', 'SQL: "chave=" depois de interpolação, não é URL', 'lib/whatsapp/atendimento/prontas-servico.ts', 'ESCRITA', { escopo: 'arquivarPronta', chave: 'atualizada_por' });

// Desta frente: recusa do GET antigo. Detecta presença para responder 410, sem ler valor. Que responda 410 é contrato da rota.
const RECUSA = 'Detecta presença para responder 410; não lê valor';
d('RECUSA_LEGADA', RECUSA, 'app/api/admin/convites/biblioteca/route.ts', 'LEITURA', { escopo: 'GET', chave: 'busca' });
d('RECUSA_LEGADA', 'festas=true segue sendo o discriminador da recusa', 'app/api/admin/convites/biblioteca/route.ts', 'LEITURA', { escopo: 'GET', chave: 'festas' });
d('RECUSA_LEGADA', RECUSA, 'app/api/admin/clientes/route.ts', 'LEITURA', { escopo: 'GET', chave: 'q' });
d('RECUSA_LEGADA', RECUSA, 'app/api/admin/atendimento/privacidade/route.ts', 'LEITURA', { escopo: 'GET', chave: 'contato' });
d('RECUSA_LEGADA', RECUSA, 'app/api/desenvolvedor/empresas/route.ts', 'LEITURA', { chave: 'busca' });
d('RECUSA_LEGADA', RECUSA, 'app/api/desenvolvedor/interessadas/route.ts', 'LEITURA', { chave: 'busca' });
// A página da ajuda não usa parâmetro: qualquer query volta ao endereço limpo no servidor. Só conta as chaves, sem ler valor.
d('LIMPEZA_LEGADA', 'Conta as chaves só para redirecionar ao endereço limpo; nenhum valor é lido nem reemitido', 'app/admin/ajuda/page.tsx', 'LEITURA', { escopo: 'Ajuda', metodo: 'pagina', naoResolvida: true });
const VOLTA = [{ nome: 'parametrosDaVoltaAosSaloes', arq: 'components/fechamento/salao-preferido.ts' }];
d('LEITURA_POR_HELPER', 'Passa a query só ao construtor fechado', 'components/fechamento/FechamentoWizard.tsx', 'COPIA', { escopo: 'FechamentoWizard', helpers: VOLTA });
d('LEITURA_POR_HELPER', 'Passa a query só ao construtor fechado', 'components/fechamento/FechamentoWizard.tsx', 'COPIA', { escopo: 'linkTrocarSalao', helpers: VOLTA });
d('LEITURA_POR_HELPER', 'Passa a query só ao construtor fechado, com o destino enviado por sobreposição', 'components/fechamento/salao-preferido.ts', 'COPIA', { escopo: 'destinoDaRecusaDoSalao', helpers: VOLTA });

// Aperta contra o inventário.
const programa = novoPrograma();
const ocorrencias = analisar(programa, construtoresFechados);
const opera = new Set(operacionais);
const mapa = new Map();
const declaraUsada = new Set();
for (const o of ocorrencias) {
  if (o.op === 'FORM_GET' || o.op === 'ACESSO_INDIRETO') continue;
  if ((o.op === 'ESCRITA' || o.op === 'LEITURA') && o.chave && opera.has(o.chave)) continue;
  const i = D.findIndex((e) => e.arq === o.arq && e.op === o.op && (e.escopo === undefined || e.escopo === o.escopo)
    && (o.chave !== undefined ? e.chave === o.chave : true) && (o.naoResolvida !== undefined ? e.naoResolvida === true : true));
  if (i < 0) continue;
  const e = D[i];
  if (o.op === 'COPIA' && e.helpers && !(o.usos ?? []).every((u) => u.chamada?.forma === 'FUNCAO_EXPORTADA' && e.helpers.some((h) => h.nome === u.chamada.nome && h.arq === u.chamada.arq))) continue;
  declaraUsada.add(i);
  const t = { tipo: e.tipo, motivo: e.motivo, arq: o.arq, escopo: o.escopo, op: o.op };
  if (o.chave !== undefined) t.chave = o.chave;
  if (o.naoResolvida !== undefined) t.naoResolvida = true;
  if (o.op !== 'COPIA') t.metodo = o.metodo;
  if (e.tipo === 'CORPO' && o.op === 'ESCRITA') { if (o.destino !== 'BODY') { console.error('CORPO sem BODY', o.arq, o.chave); continue; } t.destino = 'BODY'; }
  if (e.helpers) t.helpers = e.helpers;
  const k = JSON.stringify(t);
  if (!mapa.has(k)) mapa.set(k, t);
  const x = mapa.get(k);
  x.marcas ??= [];
  const m = x.marcas.find((y) => y.a === o.assinatura);
  if (m) m.n += 1; else x.marcas.push({ a: o.assinatura, n: 1, t: o.trecho.slice(0, 120) });
}
const politica = { operacionais, classes, classesPorLocal, construtoresFechados, excecoes: [...mapa.values()] };
fs.writeFileSync(path.join(__dirname, 'termos-fora-da-url.politica.json'), `${JSON.stringify(politica, null, 1)}\n`);

const av = avaliar(ocorrencias, politica);
const porTipo = {};
for (const e of politica.excecoes) porTipo[e.tipo] = (porTipo[e.tipo] ?? 0) + 1;
const porOp = {};
for (const o of ocorrencias) porOp[o.op] = (porOp[o.op] ?? 0) + 1;
console.log(JSON.stringify({
  ocorrencias: ocorrencias.length, porOp, operacionais: operacionais.length, excecoes: politica.excecoes.length,
  marcas: politica.excecoes.reduce((s, e) => s + e.marcas.length, 0), porTipo, errosPolitica: validarPolitica(politica),
  declaracoesSemOcorrencia: D.filter((_, i) => !declaraUsada.has(i)).map((e) => `${e.tipo} ${e.arq} ${e.op} ${e.escopo ?? ''} ${e.chave ?? ''}`),
  semUso: av.semUso.length, orfas: av.orfas.length,
  falhas: av.falhas.map((o) => ({ arq: `${o.arq}:${o.linha}`, escopo: o.escopo, op: o.op, chave: o.chave, naoResolvida: o.naoResolvida, metodo: o.metodo, excesso: o.excesso, trecho: o.trecho?.slice(0, 150) })),
}, null, 1));
