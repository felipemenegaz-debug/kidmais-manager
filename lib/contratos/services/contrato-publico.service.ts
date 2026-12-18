import { MARCA_CONTRATO_NEUTRA, marcaDoContratoNaTransacao, type MarcaContrato } from '../marca-contrato';
import { TEXTO_ASSINADO_EM_PAPEL, textoClienteAssinouEmPapel, versaoClienteAssinouEmPapel, versaoConferenciaImportada } from '../assinatura-papel';
import { lerMarcaComPrazo } from '../marca-com-prazo';
import { papelClienteInstalado } from '../papel-cliente-instalado';
import { bloquearAgendaFormalizacao, garantirFestaFormalizada } from '../../festas/formalizacao';
import { validarAmbienteFesta } from '../../festas/ambiente';
import { verificarVendaDoGatilho } from '../../pagamentos/services/confirmacao-venda-gatilho';
import { criarPlanoFinanceiroAutomatico, dataCivilBrasilia, planoFinanceiroAutomaticoLigado } from '../../pagamentos/services/plano-automatico-assinatura';
import { normalizarCpf } from "../../clientes/repositories/normalizers";
import { normalizarCnpj } from "../../cadastro/cnpj";
import { classificarDocumentoIdentidade, documentoDoSnapshot, mesmoDocumento } from "../../identidade/documento";
import {
  buscarClienteCanonicoPorId,
  registrarAuditoria,
  registrarEventoHistorico,
} from "../../clientes/repositories";
import type { DbExecutor } from "../../db/contracts";
import { conexaoDescartavelDoPool, db, withTransaction } from "../../db/postgres";
import { edicaoDaVersao } from './administrativo.service';
import { adquirirDocumentoParaLeitura, documentoParaLeitura, materializarDocumento, versaoPublicaId, concluirFluxoCliente } from './fluxo-publico';
import { lerDocumento } from '../storage/postgres';
import {
  buscarFechamentoPorIdParaAtualizacao,
  marcarFechamentoContratoAssinado,
} from "../../fechamentos/repositories";
import {
  buscarValidacaoPorTokenHash,
  type ValidacaoIdentidadeRecord,
} from "../../identidade/repositories";
import {
  consultarCpfPublico,
  criarIdentityServiceComAmbiente,
  hashProvaIdentidadeToken,
  IdentityServiceError,
  type IdentityOtpSender,
} from "../../identidade/services";
import {
  buscarContratoPorId,
  buscarVersaoCorrente,
  buscarVersaoPorId,
  marcarContratoAssinado,
  marcarVersaoContratoAssinada,
  salaoDoSnapshot,
  type ContratoRecord,
  type ContratoVersaoRecord,
} from "../repositories";
import {
  aceiteDoTemplatePermitido,
  contratoOficialDisponivelParaVersao,
  gerarResumoContratacaoPdfDaVersao,
} from "./documento.service";
import { criarContratoAcessoToken, validarContratoAcessoToken } from "./acesso-token";
import { ContratoServiceError } from "./errors";
import type {
  AssinarContratoPublicoInput,
  ContratoPublicoRequestContext,
} from "./models";
import { empresaDoContrato, travarConfiguracaoAgenda } from '../../agenda/trava-configuracao';
import { conferirDestinoDoAceite, lerFontesDoAceite, resolverReservaNoAceite } from "../reservas/aceite";
import { prazosParaCliente } from '../reservas/leitura-tela';
import { comprovantesDoContextoPublico, contratoComAssinaturasDaVersao } from './contrato-com-assinaturas';
import { horarioParaCliente } from '../reservas/situacao';

function acessoNegado(): never {
  throw new ContratoServiceError(
    "CONTRATO_ACESSO_NAO_AUTORIZADO",
    "Não foi possível validar o acesso a este Contrato.",
    404,
  );
}

async function carregarContratoComVersao(
  contratoId: string,
  customDb?: DbExecutor,
  forUpdate = false,
  acessoToken?: string,
): Promise<{ contrato: ContratoRecord; versao: ContratoVersaoRecord }> {
  if(forUpdate){
    const initial=await buscarContratoPorId(contratoId,customDb);
    if(initial)await buscarFechamentoPorIdParaAtualizacao(initial.fechamentoId,customDb??db());
  }
  const contrato = await buscarContratoPorId(
    contratoId,
    customDb,
    { forUpdate },
  );

  if (!contrato) {
    throw new ContratoServiceError(
      "CONTRATO_NAO_ENCONTRADO",
      "Contrato não encontrado.",
      404,
    );
  }

  const escolhida=acessoToken?validarContratoAcessoToken(acessoToken,{contratoId}).versaoId:await versaoPublicaId(contratoId,customDb);
  const versao = escolhida?await buscarVersaoPorId(escolhida,customDb,{forUpdate}):await buscarVersaoCorrente(
    contrato.id,
    customDb,
    { forUpdate },
  );

  if (!versao) {
    throw new ContratoServiceError(
      "DADOS_CONTRATUAIS_INCONSISTENTES",
      "Contrato encontrado sem versão corrente.",
      409,
    );
  }

  if (versao.contratoId !== contrato.id) acessoNegado();
  const edicao=await edicaoDaVersao(versao.id,customDb);
  if(edicao?.estado==='CANCELADA')throw new ContratoServiceError('VERSAO_CONTRATO_DIVERGENTE','Esta versão foi encerrada. Existe uma revisão mais recente; aguarde a liberação do novo acesso pelo buffet.',409);
  if(edicao && !['AGUARDANDO_CLIENTE','CONCLUIDA'].includes(edicao.estado))acessoNegado();
  if (!edicao && versao.numeroVersao !== contrato.versaoAtual) {
    throw new ContratoServiceError(
      "DADOS_CONTRATUAIS_INCONSISTENTES",
      "A versão corrente não corresponde à versão atual do Contrato.",
      409,
      {
        versaoAtualContrato: contrato.versaoAtual,
        numeroVersaoCorrente: versao.numeroVersao,
      },
    );
  }

  return { contrato, versao };
}

async function clienteCanonicoDaVersao(
  versao: ContratoVersaoRecord,
  customDb?: DbExecutor,
) {
  const cliente = await buscarClienteCanonicoPorId(
    versao.snapshot.contratante.clienteId,
    customDb,
  );

  if (!cliente) {
    throw new ContratoServiceError(
      "DADOS_CONTRATUAIS_INCONSISTENTES",
      "O Cliente associado à versão contratual não está disponível.",
      409,
    );
  }

  if ('revisaoOperacional' in versao.snapshot &&
      (cliente.id !== versao.snapshot.contratante.clienteId ||
       normalizarCpf(cliente.cpf) !== normalizarCpf(versao.snapshot.contratante.cpf) ||
       // PJ: o CNPJ é a identidade; PF: nenhum dos dois lados tem CNPJ.
       (normalizarCnpj(cliente.cnpj) || null) !== (normalizarCnpj(versao.snapshot.contratante.cnpj) || null))) {
    throw new ContratoServiceError('DADOS_CONTRATUAIS_INCONSISTENTES',
      'A identidade do contratante mudou. Cancele a proposta e prepare uma nova versão.', 409);
  }

  return cliente;
}

function provaAindaValida(record: ValidacaoIdentidadeRecord) {
  if (!record.provaExpiraEm) return false;
  const expira = new Date(record.provaExpiraEm).getTime();
  return Number.isFinite(expira) && expira > Date.now();
}

async function validarProvaParaLeitura(
  provaToken: string,
  acessoToken: string,
  contrato: ContratoRecord,
  versao: ContratoVersaoRecord,
  customDb?: DbExecutor,
) {
  const token = provaToken.trim();
  if (token.length < 32) acessoNegado();

  const acesso = validarContratoAcessoToken(acessoToken, {
    contratoId: contrato.id,
    versaoId: versao.id,
  });

  const validacao = await buscarValidacaoPorTokenHash(
    hashProvaIdentidadeToken(token),
    customDb,
  );

  if (
    !validacao ||
    validacao.id !== acesso.validacaoId ||
    validacao.finalidade !== "CONTRATO_ACEITE"
  ) acessoNegado();
  if (!provaAindaValida(validacao)) acessoNegado();

  const statusPermitido =
    validacao.status === "CONFIRMADA" ||
    (
      validacao.status === "CONSUMIDA" &&
      validacao.consumidoPorContratoVersaoId === versao.id
    );

  if (!statusPermitido) acessoNegado();

  const [clienteProva, clienteVersao] = await Promise.all([
    buscarClienteCanonicoPorId(validacao.clienteId, customDb),
    clienteCanonicoDaVersao(versao, customDb),
  ]);

  if (!clienteProva || clienteProva.id !== clienteVersao.id) acessoNegado();

  return {
    validacao,
    cliente: clienteVersao,
  };
}

export async function consultarAcessoContrato(input: {
  contratoId: string;
  cpf: string;
}) {
  const { contrato, versao } = await carregarContratoComVersao(input.contratoId);
  // R2-1: documento informado == documento congelado (CPF na PF, CNPJ na PJ). O CPF do representante não abre nada.
  const informado = classificarDocumentoIdentidade(input.cpf);
  if (!mesmoDocumento(informado, documentoDoSnapshot(versao.snapshot.contratante))) acessoNegado();

  // Escopo = o cliente canônico do próprio contrato: o documento nunca identifica cadastro de outra empresa.
  const clienteContrato = await clienteCanonicoDaVersao(versao);
  const consulta = await consultarCpfPublico(informado!.valor, { clienteId: clienteContrato.id });
  if (consulta.situacao === "NOVO_CLIENTE") acessoNegado();

  return {
    contratoId: contrato.id,
    status: contrato.status,
    situacao: consulta.situacao,
    canais: consulta.canais,
  };
}

export async function iniciarDesafioContrato(
  input: {
    contratoId: string;
    cpf: string;
    canal: "WHATSAPP" | "EMAIL";
  },
  enviarOtp: IdentityOtpSender,
) {
  const acesso = await consultarAcessoContrato({
    contratoId: input.contratoId,
    cpf: input.cpf,
  });

  if (acesso.situacao !== "CLIENTE_EXISTENTE") acessoNegado();
  if (!acesso.canais.some((item) => item.canal === input.canal)) {
    // Reserva por e-mail (P3 do Astra, 12/11): EMAIL fora dos canais do cadastro tem a mesma recusa do fechamento.
    if (input.canal === "EMAIL") {
      throw new IdentityServiceError(
        "CANAL_INDISPONIVEL",
        "O canal selecionado não está disponível para este cadastro.",
        400,
        { canal: input.canal },
      );
    }
    acessoNegado();
  }

  const { contrato, versao } = await carregarContratoComVersao(input.contratoId);
  const identity = criarIdentityServiceComAmbiente(enviarOtp);
  const desafio = await identity.iniciarDesafio({
    cpf: input.cpf,
    canal: input.canal,
    finalidade: "CONTRATO_ACEITE",
    escopo: { clienteId: (await clienteCanonicoDaVersao(versao)).id },
  });

  return {
    ...desafio,
    acessoToken: criarContratoAcessoToken({
      contratoId: contrato.id,
      versaoId: versao.id,
      validacaoId: desafio.validacaoId,
    }),
  };
}

/**
 * Botão "Não recebeu? Receber por e-mail" do contrato: o acesso do desafio do WhatsApp prova que este navegador
 * iniciou a validação deste contrato; o código novo vai para o e-mail do cadastro e o acesso passa a apontar para ele.
 */
export async function receberCodigoContratoPorEmail(
  input: { contratoId: string; acessoToken: string },
  enviarOtp: IdentityOtpSender,
) {
  const { contrato, versao } = await carregarContratoComVersao(input.contratoId);
  const acesso = validarContratoAcessoToken(input.acessoToken, {
    contratoId: contrato.id,
    versaoId: versao.id,
  });
  const identity = criarIdentityServiceComAmbiente(enviarOtp);
  const desafio = await identity.receberCodigoPorEmail(acesso.validacaoId);

  return {
    ...desafio,
    acessoToken: criarContratoAcessoToken({
      contratoId: contrato.id,
      versaoId: versao.id,
      validacaoId: desafio.validacaoId,
    }),
  };
}

/** Contrato histórico assinado em papel: não há documento eletrônico nem aceite eletrônico a oferecer. */
function contratoEmPapel(): never {
  throw new ContratoServiceError('CONTRATO_ASSINADO_EM_PAPEL', 'Este contrato foi assinado em papel. Não há documento nem assinatura eletrônica; o original fica com o buffet.', 409);
}

export async function obterContextoContratoPublico(input: {
  contratoId: string;
  provaToken: string;
  acessoToken: string;
}) {
  const { contrato, versao } = await carregarContratoComVersao(input.contratoId,undefined,false,input.acessoToken);
  await validarProvaParaLeitura(input.provaToken, input.acessoToken, contrato, versao);
  const comprovantes = await comprovantesDoContextoPublico(db(), versao.id);
  return montarContextoContratoPublico(contrato, versao, comprovantes, documentoParaLeitura, await lerMarcaComPrazo(conexaoDescartavelDoPool, (tx) => marcaDoContratoNaTransacao(tx, contrato.id)),
    await assinaturaPapelClientePublica(versao),
    // F4b (21.5): prazo da reserva da versão liberada (e o do sinal no mesmo destino), só leitura.
    contrato.status === 'AGUARDANDO_ASSINATURA' ? horarioParaCliente(await prazosParaCliente(db(), contrato.id, versao.id)) : null,
    versao.status === 'ASSINADA' && await contratoComAssinaturasDaVersao(db(), versao.id) !== null);
}

/**
 * 124 — DTO público do papel assinado pelo cliente: SÓ a data civil declarada (coluna explícita). Nunca bytes, sha,
 * tamanho, tipo, observação nem quem registrou; a cópia só sai pela rota administrativa da Gestão. Também é a fonte da
 * área da família (lib/area-familia/leitura.ts), na transação dela. Sem a 124 aplicada a tabela não é citada.
 */
export async function assinaturaPapelClientePublica(versao: { id: string; aceiteMetodo?: string | null }, exec: DbExecutor = db()): Promise<{ data: string } | null> {
  if (!versaoClienteAssinouEmPapel(versao)) return null;
  if (!await papelClienteInstalado(exec)) return null;
  const linha = (await exec.query<{ data_declarada: string }>('SELECT data_declarada::text FROM contrato_assinaturas_papel WHERE contrato_versao_id=$1', [versao.id])).rows[0];
  return linha ? { data: linha.data_declarada } : null;
}

/**
 * Contexto da página pública a partir do contrato e da versão já carregados e provados. Contrato histórico (papel):
 * sem documento eletrônico, sem aceite e sem comprovante; o resumo é gerado do snapshot como ele é.
 */
export async function montarContextoContratoPublico(
  contrato: { id: string; status: string; assinadoEm: string | null },
  versao: Awaited<ReturnType<typeof carregarContratoComVersao>>["versao"],
  comprovantes: Array<{ id: string; parte: string; nome: string; assinado_em: string }>,
  lerDocumento: typeof documentoParaLeitura = documentoParaLeitura,
  marca: MarcaContrato = MARCA_CONTRATO_NEUTRA,
  assinaturaPapelCliente: { data: string } | null = null,
  /** F4b (D-F4-5): só o texto do prazo do horário; nada de ids. Null sem reserva aberta da versão. */
  horario: { vencida: boolean; texto: string } | null = null,
  /** 164: existe o arquivo único (contrato aceito + datas das assinaturas). O id não vai à página. */
  contratoComAssinaturas = false,
) {
  const resumo = gerarResumoContratacaoPdfDaVersao(versao, marca);
  // Contrato histórico assinado em papel: sem documento eletrônico, sem aceite e sem comprovante (nada fictício).
  const papel = versaoConferenciaImportada(versao);
  const oficial = papel ? { disponivel: false, modeloCodigo: null, templateVersao: null, homologadoParaProducao: false } : contratoOficialDisponivelParaVersao(versao);
  let contratoOficial = oficial.disponivel
    ? await lerDocumento(versao)
    : null;
  // 072: contrato no padrão da empresa — o PDF revisado fica guardado na versão; vale mesmo sem modelo oficial Kidmais
  // para o pacote. Sem documento guardado, segue indisponível como antes.
  if (!papel && !contratoOficial) contratoOficial = await lerDocumento(versao).catch(() => null);
  const modeloOficial: { disponivel: boolean; modeloCodigo: string | null; templateVersao: number | null; homologadoParaProducao: boolean } =
    !oficial.disponivel && contratoOficial
      ? { disponivel: true, modeloCodigo: contratoOficial.modeloCodigo, templateVersao: contratoOficial.templateVersao, homologadoParaProducao: contratoOficial.documento.homologadoParaProducao }
      : oficial;

  return {
    contrato: {
      id: contrato.id,
      status: contrato.status,
      assinadoEm: contrato.assinadoEm,
    },
    comprovantes: papel ? [] : comprovantes,
    contratoComAssinaturas: !papel && contratoComAssinaturas,
    versao: {
      id: versao.id,
      numero: versao.numeroVersao,
      status: versao.status,
      snapshotHash: versao.snapshotHash,
      resumo: {
        templateVersao: resumo.templateVersao,
        pdfHash: resumo.pdfHash,
      },
      contratoOficial: {
        disponivel: modeloOficial.disponivel,
        modeloCodigo: contratoOficial?.modeloCodigo ?? modeloOficial.modeloCodigo,
        templateVersao: contratoOficial?.templateVersao ?? modeloOficial.templateVersao,
        pdfHash: contratoOficial?.pdfHash ?? null,
        homologadoParaProducao: contratoOficial?.documento.homologadoParaProducao ?? false,
      },
      documentoTemplateVersao: contratoOficial?.templateVersao ?? null,
      documentoPdfHash: contratoOficial?.pdfHash ?? null,
      documentoHomologadoParaProducao: contratoOficial?.documento.homologadoParaProducao ?? false,
      assinadoEm: versao.assinadoEm,
    },
    evento: {
      data: versao.snapshot.evento.data,
      horarioInicio: versao.snapshot.evento.horarioInicio,
      horarioFim: versao.snapshot.evento.horarioFim,
      pacote: versao.snapshot.evento.pacote.nome,
      pacoteCodigo: versao.snapshot.evento.pacote.codigo,
      aniversariante: versao.snapshot.aniversariante.nome,
      valorFinalContrato: versao.snapshot.comercial.valorFinalContrato,
      // S-E (plano S-E/S-D rev. 4.1): só o NOME do salão fixado (V3); id e configuração da agenda não vão à página.
      salao: salaoDoSnapshot(versao.snapshot)?.nome ?? null,
    },
    // 124: papel do cliente mantém documento e comprovante do buffet; só acrescenta a data civil declarada.
    assinatura: papel
      ? { tipo: 'PAPEL' as const, texto: TEXTO_ASSINADO_EM_PAPEL }
      : assinaturaPapelCliente
        ? { tipo: 'PAPEL_CLIENTE' as const, texto: textoClienteAssinouEmPapel(assinaturaPapelCliente.data) }
        : { tipo: 'ELETRONICA' as const, texto: null },
    assinaturaPapelCliente: assinaturaPapelCliente ? { data: assinaturaPapelCliente.data } : null,
    horario: papel || contrato.status !== 'AGUARDANDO_ASSINATURA' ? null : horario,
    marca,
    aceitePermitido:
      !papel &&
      modeloOficial.disponivel &&
      aceiteDoTemplatePermitido({
        disponivel: modeloOficial.disponivel,
        homologadoParaProducao: modeloOficial.homologadoParaProducao,
      }) &&
      versao.status === "ATIVA",
  };
}

export async function gerarPdfContratoPublico(input: {
  contratoId: string;
  provaToken: string;
  acessoToken: string;
}) {
  const { contrato, versao } = await carregarContratoComVersao(input.contratoId,undefined,false,input.acessoToken);
  await validarProvaParaLeitura(input.provaToken, input.acessoToken, contrato, versao);
  if (versaoConferenciaImportada(versao)) contratoEmPapel();
  const documento = await documentoParaLeitura(versao);

  return {
    contrato,
    versao,
    // Marca opcional (só o nome do arquivo): mesmo orçamento curto do contexto, para não segurar a abertura.
    marca: await lerMarcaComPrazo(conexaoDescartavelDoPool, (tx) => marcaDoContratoNaTransacao(tx, contrato.id)),
    ...documento,
  };
}

/** O contrato aceito com as datas das assinaturas, da versão provada pelo cliente. */
export async function lerContratoComAssinaturasPublico(input: { contratoId: string; provaToken: string; acessoToken: string }) {
  const { contrato, versao } = await carregarContratoComVersao(input.contratoId, undefined, false, input.acessoToken);
  await validarProvaParaLeitura(input.provaToken, input.acessoToken, contrato, versao);
  if (versaoConferenciaImportada(versao)) contratoEmPapel();
  const id = await contratoComAssinaturasDaVersao(db(), versao.id);
  if (!id) throw new ContratoServiceError('COMPROVANTE_NAO_ENCONTRADO', 'O contrato com as assinaturas não está disponível para esta versão. Abra o contrato e os comprovantes.', 404);
  const documento = await lerDocumento(id);
  return {
    pdf: documento.conteudo_pdf, pdfHash: documento.pdf_hash, numeroVersao: versao.numeroVersao,
    marca: await lerMarcaComPrazo(conexaoDescartavelDoPool, (tx) => marcaDoContratoNaTransacao(tx, contrato.id)),
  };
}

export async function lerComprovantePublico(input:{contratoId:string;provaToken:string;acessoToken:string;documentoId:string}){
  const {contrato,versao}=await carregarContratoComVersao(input.contratoId,undefined,false,input.acessoToken);
  await validarProvaParaLeitura(input.provaToken,input.acessoToken,contrato,versao);
  const vinculo=await db().query('SELECT id FROM contrato_assinaturas WHERE contrato_versao_id=$1 AND comprovante_documento_id=$2',[versao.id,input.documentoId]);
  // A prova já valeu: documento fora desta versão é só indisponível, sem derrubar a leitura do cliente.
  if(!vinculo.rows[0])throw new ContratoServiceError('COMPROVANTE_NAO_ENCONTRADO','Este comprovante não está disponível para esta versão do Contrato.',404);
  return lerDocumento(input.documentoId);
}

/**
 * D1 — PDF do contrato no Admin: `adquirir` faz TODAS as consultas no `tx` da prova de tenant (contrato,
 * versão corrente, edição e documento persistido); `renderizar` roda depois do commit, só em memória.
 */
async function contratoComVersaoDoFechamento(fechamentoId: string, tx: DbExecutor) {
  const { buscarContratoPorFechamentoId } = await import("../repositories");
  const contrato = await buscarContratoPorFechamentoId(fechamentoId, tx);
  if (!contrato) {
    throw new ContratoServiceError(
      "CONTRATO_NAO_ENCONTRADO",
      "Contrato ainda não gerado para este Fechamento.",
      404,
    );
  }
  const versao = await buscarVersaoCorrente(contrato.id, tx);
  if (!versao) {
    throw new ContratoServiceError(
      "DADOS_CONTRATUAIS_INCONSISTENTES",
      "Contrato encontrado sem versão corrente.",
      409,
    );
  }
  return { contrato, versao };
}

export async function adquirirPdfContratoAdmin(fechamentoId: string, tx: DbExecutor) {
  const { contrato, versao } = await contratoComVersaoDoFechamento(fechamentoId, tx);
  return { contrato, versao, documento: await adquirirDocumentoParaLeitura(versao, tx) };
}

export function renderizarPdfContratoAdmin(dados: Awaited<ReturnType<typeof adquirirPdfContratoAdmin>>) {
  return { contrato: dados.contrato, versao: dados.versao, ...materializarDocumento(dados.documento) };
}

export async function gerarResumoContratoPublico(input: {
  contratoId: string;
  provaToken: string;
  acessoToken: string;
}) {
  const { contrato, versao } = await carregarContratoComVersao(input.contratoId,undefined,false,input.acessoToken);
  await validarProvaParaLeitura(input.provaToken, input.acessoToken, contrato, versao);
  // Marca opcional: vencido o orçamento, o Resumo sai neutro em vez de segurar a tela.
  const marca = await lerMarcaComPrazo(conexaoDescartavelDoPool, (tx) => marcaDoContratoNaTransacao(tx, contrato.id));
  const documento = gerarResumoContratacaoPdfDaVersao(versao, marca);
  return { contrato, versao, marca, ...documento };
}

/** D1 — Resumo em PDF no Admin: consultas no `tx` da prova; renderização depois do commit, só em memória. */
export async function adquirirResumoContratoAdmin(fechamentoId: string, tx: DbExecutor) {
  const dados = await contratoComVersaoDoFechamento(fechamentoId, tx);
  return { ...dados, marca: await marcaDoContratoNaTransacao(tx, dados.contrato.id) };
}

export function renderizarResumoContratoAdmin(dados: Awaited<ReturnType<typeof adquirirResumoContratoAdmin>>) {
  return { ...dados, ...gerarResumoContratacaoPdfDaVersao(dados.versao, dados.marca) };
}

export async function assinarContratoPublico(
  input: AssinarContratoPublicoInput,
  enviarOtp: IdentityOtpSender,
  context: ContratoPublicoRequestContext = {},
) {
  const identity = criarIdentityServiceComAmbiente(enviarOtp);

  return withTransaction(async (tx) => {
    // Liberar agenda com mais de um salão (rev. 3): empresa → configuração da agenda → resto como hoje.
    const empresa = await empresaDoContrato(tx, input.contratoId);
    if (empresa) await travarConfiguracaoAgenda(tx, empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const { contrato, versao } = await carregarContratoComVersao(
      input.contratoId,
      tx,
      true,
      input.acessoToken,
    );

    if (versaoConferenciaImportada(versao)) contratoEmPapel();
    if (
      versao.id !== input.versaoId ||
      versao.snapshotHash !== input.snapshotHash
    ) {
      throw new ContratoServiceError(
        "VERSAO_CONTRATO_DIVERGENTE",
        "A versão exibida não é mais a versão corrente do Contrato.",
        409,
        {
          versaoAtualId: versao.id,
          numeroVersaoAtual: versao.numeroVersao,
        },
      );
    }

    const edicao=await edicaoDaVersao(versao.id,tx);
    const documento = await documentoParaLeitura(versao,tx);
    if (documento.pdfHash !== input.documentoPdfHash) {
      throw new ContratoServiceError(
        "DOCUMENTO_CONTRATO_DIVERGENTE",
        "O documento exibido não corresponde mais ao documento corrente.",
        409,
      );
    }

    const acesso = validarContratoAcessoToken(input.acessoToken, {
      contratoId: contrato.id,
      versaoId: versao.id,
    });
    const tokenHash = hashProvaIdentidadeToken(input.provaToken.trim());

    // Retry legítimo após commit: mesma prova, mesma versão e mesmo documento.
    if (contrato.status === "ASSINADO" && versao.status === "ASSINADA") {
      const validacaoAnterior = await buscarValidacaoPorTokenHash(tokenHash, tx);
      if (
        validacaoAnterior?.id === acesso.validacaoId &&
        validacaoAnterior.finalidade === "CONTRATO_ACEITE" &&
        validacaoAnterior.status === "CONSUMIDA" &&
        validacaoAnterior.consumidoPorContratoVersaoId === versao.id &&
        versao.documentoPdfHash === documento.pdfHash
      ) {
        await validarAmbienteFesta(tx);
        const festa = await garantirFestaFormalizada(tx, contrato.id, versao.id, context, 'RETRY');
        return {
          ...festa,
          contrato,
          versao,
          fechamentoStatus: "CONTRATO_ASSINADO" as const,
          reutilizado: true,
        };
      }

      throw new ContratoServiceError(
        "CONTRATO_JA_ASSINADO",
        "Este Contrato já foi assinado.",
        409,
      );
    }

    if (!aceiteDoTemplatePermitido({
      disponivel: true,
      homologadoParaProducao: documento.documento.homologadoParaProducao,
    })) {
      throw new ContratoServiceError(
        "TEMPLATE_CONTRATUAL_NAO_HOMOLOGADO",
        "O template contratual atual ainda não está liberado para aceite neste ambiente.",
        409,
      );
    }

    if ((!edicao && contrato.status !== "AGUARDANDO_ASSINATURA") || versao.status !== "ATIVA" || (edicao && edicao.estado!=='AGUARDANDO_CLIENTE')) {
      throw new ContratoServiceError(
        "STATUS_CONTRATO_NAO_PERMITE_ASSINATURA",
        "O estado atual do Contrato não permite assinatura.",
        409,
        { contratoStatus: contrato.status, versaoStatus: versao.status },
      );
    }

    const fechamento = await buscarFechamentoPorIdParaAtualizacao(
      contrato.fechamentoId,
      tx,
    );
    if (!fechamento) {
      throw new ContratoServiceError(
        "FECHAMENTO_NAO_ENCONTRADO",
        "O Fechamento associado ao Contrato não foi encontrado.",
        404,
      );
    }

    if (fechamento.status !== "AGUARDANDO_CONTRATO" && !(edicao && contrato.status==='ASSINADO' && ['CONTRATO_ASSINADO','AGUARDANDO_PAGAMENTO','CONFIRMADO'].includes(fechamento.status))) {
      throw new ContratoServiceError(
        "STATUS_FECHAMENTO_NAO_PERMITE_CONTRATO",
        "O estado atual do Fechamento não permite concluir a assinatura do Contrato.",
        409,
        { statusAtual: fechamento.status },
      );
    }

    await validarProvaParaLeitura(
      input.provaToken,
      input.acessoToken,
      contrato,
      versao,
      tx,
    );

    if (!edicao) throw new ContratoServiceError('STATUS_CONTRATO_NAO_PERMITE_ASSINATURA', 'Fluxo legado exige revisão antes da formalização automática.', 409);
    // F4a (21.30.4, 21.34.3), só para a versão com linha própria na 146 (chave ligada ou desligada): A1 antes da 019,
    // sem C e sem data; A2 sob D(X), E* = R. Divergência = 409 antes de consumir a prova (a prova continua válida).
    const versaoDoAceite = { id: versao.id, contratoId: contrato.id, fechamentoId: contrato.fechamentoId, snapshot: versao.snapshot,
      proposta: edicao.dados_fonte.revisaoInicial ?? null };
    const aceiteDaReserva = await lerFontesDoAceite(tx, versaoDoAceite);
    await validarAmbienteFesta(tx);
    await conferirDestinoDoAceite(tx, aceiteDaReserva, versaoDoAceite);
    if (edicao.dados_fonte.revisaoInicial) {
      // A proposta inicial ainda não ocupa o fechamento. Seu destino é revalidado
      // ao aplicar os dados assinados, sob o mesmo lock da formalização 019.
      await tx.query('SELECT public.kidmais019_bloquear_contrato($1::uuid)', [contrato.id]);
    } else await bloquearAgendaFormalizacao(tx, contrato.id, versao.id, { caminho: 'FORMALIZACAO_PRE_ASSINATURA', origem: 'ACEITE_PUBLICO' });

    const prova = await identity.consumirProvaParaContrato(
      input.provaToken,
      versao.id,
      tx,
    );

    const clienteVersao = await clienteCanonicoDaVersao(versao, tx);
    if (prova.clienteId !== clienteVersao.id) acessoNegado();

    const versaoAssinada = await marcarVersaoContratoAssinada(
      {
        versaoId: versao.id,
        documentoTemplateVersao: documento.templateVersao,
        documentoPdfHash: documento.pdfHash,
        aceiteMetodo: "OTP",
      },
      tx,
    );
    if (!versaoAssinada) {
      throw new ContratoServiceError(
        "STATUS_CONTRATO_NAO_PERMITE_ASSINATURA",
        "A versão contratual não pôde ser marcada como assinada.",
        409,
      );
    }

    if(edicao)await concluirFluxoCliente(tx,versaoAssinada,acesso.validacaoId,context);
    const contratoAssinado = edicao?await buscarContratoPorId(contrato.id,tx):await marcarContratoAssinado(contrato.id, tx);
    if (!contratoAssinado) {
      throw new ContratoServiceError(
        "STATUS_CONTRATO_NAO_PERMITE_ASSINATURA",
        "O Contrato não pôde ser marcado como assinado.",
        409,
      );
    }

    const fechamentoAssinado = fechamento.status==='AGUARDANDO_CONTRATO'?await marcarFechamentoContratoAssinado(
      fechamento.id,
      tx,
    ):fechamento;
    if (!fechamentoAssinado) {
      throw new ContratoServiceError(
        "STATUS_FECHAMENTO_NAO_PERMITE_CONTRATO",
        "O Fechamento não pôde avançar para CONTRATO_ASSINADO.",
        409,
      );
    }

    await garantirFestaFormalizada(tx, contrato.id, versaoAssinada.id, context);
    // F4a (21.30.4, 21.32.3): destino já gravado (concluirFluxoCliente e festa), antes do COMMIT: converte ou solta a
    // reserva aberta; destino diferente do da própria linha = erro interno e a transação volta, inclusive a prova.
    await resolverReservaNoAceite(tx, versaoDoAceite);
    // Canal do código que provou a identidade: o aceite com código pelo e-mail (reserva) fica explícito na trilha.
    const aceiteCanal = prova.canal ?? null;
    const reservaEmail = aceiteCanal === "EMAIL";

    await registrarEventoHistorico(
      {
        clienteId: clienteVersao.id,
        tipoEvento: "CONTRATO_ASSINADO",
        origem: "CONTRATO_PUBLICO",
        entidadeTipo: "CONTRATO",
        entidadeId: contrato.id,
        detalhe: reservaEmail
          ? `Contrato V${versao.numeroVersao} aceito eletronicamente por código enviado por e-mail.`
          : `Contrato V${versao.numeroVersao} aceito eletronicamente por OTP.`,
        metadata: {
          contratoId: contrato.id,
          contratoVersaoId: versao.id,
          numeroVersao: versao.numeroVersao,
          snapshotHash: versao.snapshotHash,
          documentoPdfHash: documento.pdfHash,
          documentoTemplateVersao: documento.templateVersao,
          metodo: "OTP",
          aceiteCanal,
          reservaEmail,
        },
        critico: true,
      },
      tx,
    );

    await registrarAuditoria(
      {
        clienteId: clienteVersao.id,
        atorTipo: "CLIENTE",
        acao: "CONTRATO_ACEITO_CLIENTE",
        entidadeTipo: "CONTRATO_VERSAO",
        entidadeId: versao.id,
        dadosAntes: {
          contratoStatus: contrato.status,
          versaoStatus: versao.status,
          fechamentoStatus: fechamento.status,
        },
        dadosDepois: {
          contratoStatus: contratoAssinado.status,
          versaoStatus: versaoAssinada.status,
          fechamentoStatus: fechamentoAssinado.status,
          snapshotHash: versao.snapshotHash,
          documentoPdfHash: documento.pdfHash,
          documentoTemplateVersao: documento.templateVersao,
          aceiteMetodo: "OTP",
          // R2-1: documento usado na prova (o do snapshot, conferido no acesso).
          aceiteTipoDocumento: versao.snapshot.contratante.tipoPessoa === "PJ" ? "CNPJ" : "CPF",
          validacaoId: prova.validacaoId,
          aceiteCanal,
          reservaEmail,
        },
        origem: "CONTRATO_PUBLICO",
        requestId: context.requestId ?? null,
        ip: context.ip ?? null,
        userAgent: context.userAgent ?? null,
      },
      tx,
    );

    // Plano financeiro automático (D-FA): só na primeira formalização (o fechamento estava em AGUARDANDO_CONTRATO), depois
    // do histórico e da auditoria da assinatura, sob as travas já seguras (empresa → configuração → fechamento → contrato →
    // versão). Isolado em SAVEPOINT: recusa ou erro não impede a assinatura. A resposta mantém o status da assinatura.
    if (fechamento.status === 'AGUARDANDO_CONTRATO' && planoFinanceiroAutomaticoLigado()) {
      await criarPlanoFinanceiroAutomatico(tx, {
        fechamentoId: fechamento.id,
        dataReferencia: dataCivilBrasilia(versaoAssinada.assinadoEm ?? new Date()),
        gatilho: 'ASSINATURA_OTP',
      }, context);
    }

    if (empresa) await verificarVendaDoGatilho(tx, { empresaId: empresa, fechamentoId: fechamento.id, gatilho: 'ASSINATURA_OTP' }, {
      requestId: context.requestId, ip: context.ip, userAgent: context.userAgent,
    });

    return {
      contrato: contratoAssinado,
      versao: versaoAssinada,
      fechamentoStatus: fechamentoAssinado.status,
      reutilizado: false,
    };
  });
}
